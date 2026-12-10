use std::time::Duration;

use vrcx_0_core::text::normalize_text;

use serde_json::Value;
use vrcx_0_contracts::vrchat_api::{VrchatRequest, VrchatScope};
use vrcx_0_contracts::VrchatJsonResponse;
use vrcx_0_core::time::now_iso;
use vrcx_0_core::vrchat_endpoints::normalize_vrchat_api_endpoint;

use super::types::{
    LocalModerationInput, LocalModerationOutput, ModerationMutationType, ModerationSyncDeps,
    ModerationSyncMutationInput, ModerationSyncMutationOutput, ModerationSyncRefreshInput,
    ModerationSyncRefreshOutput, RemoteModerationInput, RemoteModerationRow,
};
use super::ModerationSyncRuntime;
use vrcx_0_application_core::{AuthenticatedMutationContext, Error, Result};
use vrcx_0_core::OwnerId;

const MODERATION_REMOTE_MUTATION_INTERVAL: Duration = Duration::from_millis(250);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum LocalPlayerModerationKind {
    Block,
    Mute,
}

impl LocalPlayerModerationKind {
    fn from_mutation_type(value: &ModerationMutationType) -> Option<Self> {
        match value {
            ModerationMutationType::Block => Some(Self::Block),
            ModerationMutationType::Mute => Some(Self::Mute),
            _ => None,
        }
    }
}

pub async fn refresh_player_moderations(
    runtime: &ModerationSyncRuntime,
    deps: ModerationSyncDeps<'_>,
    input: ModerationSyncRefreshInput,
) -> Result<ModerationSyncRefreshOutput> {
    refresh_player_moderations_as(runtime, deps, input, None).await
}

/// 多账号聚焦：`acting_user_id` 指向其他已保存账号时用该账号的隔离客户端
/// 拉取远端屏蔽 / 静音列表，并把快照写进该账号自己的 owner 分表。
///
/// 缺省 / 空值 / 与活跃账号相同 → 走原来的主会话路径（零回归）。
pub async fn refresh_player_moderations_as(
    runtime: &ModerationSyncRuntime,
    deps: ModerationSyncDeps<'_>,
    input: ModerationSyncRefreshInput,
    acting_user_id: Option<OwnerId>,
) -> Result<ModerationSyncRefreshOutput> {
    refresh_player_moderations_with_policy(runtime, deps, input, false, acting_user_id).await
}

pub async fn force_refresh_player_moderations(
    runtime: &ModerationSyncRuntime,
    deps: ModerationSyncDeps<'_>,
    input: ModerationSyncRefreshInput,
) -> Result<ModerationSyncRefreshOutput> {
    refresh_player_moderations_with_policy(runtime, deps, input, true, None).await
}

async fn refresh_player_moderations_with_policy(
    runtime: &ModerationSyncRuntime,
    deps: ModerationSyncDeps<'_>,
    input: ModerationSyncRefreshInput,
    force: bool,
    acting_user_id: Option<OwnerId>,
) -> Result<ModerationSyncRefreshOutput> {
    let active_user_id = deps.auth_scope.snapshot().current_user_id;
    let acting_owner =
        crate::accounts::acting_target(acting_user_id.as_ref(), &active_user_id).cloned();
    if let Some(owner) = acting_owner {
        let acting = deps
            .acting
            .ok_or_else(crate::accounts::acting_client_unavailable)?;
        let endpoint = normalize_endpoint(&acting.endpoint(&owner)?);
        let user_id = owner.as_str().to_string();
        let scope = deps.auth_scope.snapshot();
        let key = runtime.cache_key(&scope, &user_id, &endpoint);
        return runtime
            .resolve(key, force, move || async move {
                load_player_moderations(deps, user_id, endpoint, Some((acting, owner))).await
            })
            .await;
    }

    let user_id = normalize_text(input.user_id);
    if user_id.is_empty() {
        return Ok(ModerationSyncRefreshOutput {
            accepted: false,
            user_id,
            remote_count: 0,
            local_count: 0,
            rows: Vec::new(),
        });
    }
    let endpoint = normalize_endpoint(&input.endpoint);
    let scope = deps.auth_scope.snapshot();
    let key = runtime.cache_key(&scope, &user_id, &endpoint);
    runtime
        .resolve(key, force, move || async move {
            load_player_moderations(deps, user_id, endpoint, None).await
        })
        .await
}

async fn load_player_moderations(
    deps: ModerationSyncDeps<'_>,
    user_id: String,
    endpoint: String,
    acting: Option<(&dyn crate::accounts::ActingAccountClient, OwnerId)>,
) -> Result<ModerationSyncRefreshOutput> {
    let (remote_count, rows) = fetch_remote_moderations(&deps, &endpoint, acting.as_ref()).await?;
    // 动作身份：远端列表就是用该账号凭据拉到的，快照直接写进它的 owner
    // 分表（不再要求活跃会话的 auth scope 匹配）。
    let accepted = acting.is_some() || should_write_refresh_snapshot(&deps, &user_id, &endpoint);
    let local_count = if accepted {
        let local_inputs: Vec<RemoteModerationInput> = rows
            .iter()
            .map(RemoteModerationRow::to_local_input)
            .collect();
        deps.store
            .sync_snapshot(OwnerId::new(user_id.clone()), local_inputs)?
            .len()
    } else {
        0
    };

    Ok(ModerationSyncRefreshOutput {
        accepted,
        user_id,
        remote_count: crate::wire_count(remote_count),
        local_count: crate::wire_count(local_count),
        rows,
    })
}

pub async fn update_player_moderation(
    runtime: &ModerationSyncRuntime,
    deps: ModerationSyncDeps<'_>,
    input: ModerationSyncMutationInput,
) -> Result<ModerationSyncMutationOutput> {
    let target_user_id = normalize_text(input.target_user_id);
    let target_display_name = input.target_display_name.clone();
    let moderation_type = input.r#type;
    let r#type = moderation_type.as_str().to_string();
    if target_user_id.is_empty() || r#type.is_empty() {
        return Err(Error::Custom(
            "ModerationSyncUpdate requires targetUserId and type.".into(),
        ));
    }
    if input.enabled && !moderation_type.is_supported_enable() {
        return Err(Error::Custom(
            "ModerationSyncUpdate does not support enabling this moderation type.".into(),
        ));
    }

    // 动作身份：以另一个已保存账号执行屏蔽 / 禁言（隔离客户端），
    // 本地镜像写到该账号自己的 owner 分表。
    let acting_user_id = crate::accounts::acting_target(
        input.acting_user_id.as_ref(),
        &deps.auth_scope.snapshot().current_user_id,
    )
    .cloned();
    if let Some(acting_user_id) = acting_user_id {
        let Some(acting) = deps.acting else {
            return Err(crate::accounts::acting_client_unavailable());
        };
        let endpoint = acting.endpoint(&acting_user_id)?;
        let request = vrcx_0_vrchat_protocol::moderation::player_moderation_update_input(
            endpoint,
            input.enabled,
            target_user_id.clone(),
            r#type.clone(),
        );
        let response = acting
            .send(&acting_user_id, request, VrchatScope::Vrchat)
            .await?;
        let response = VrchatJsonResponse::from(&response);
        if let Some(failure) = response.failure_or("VRChat moderation request failed") {
            return Err(failure.into());
        }
        runtime.invalidate();
        let owner = OwnerId::new(acting_user_id.as_str().to_string());
        let local = apply_local_moderation_mirror(
            &deps,
            &owner,
            &moderation_type,
            &target_user_id,
            &target_display_name,
            input.enabled,
        )?;
        return Ok(ModerationSyncMutationOutput {
            owner_user_id: owner,
            target_user_id,
            r#type,
            enabled: input.enabled,
            local,
        });
    }

    let mutation = AuthenticatedMutationContext::capture(
        deps.auth_scope,
        deps.remote_mutations,
        "Moderation mutation",
    )?;
    let owner_user_id = mutation.scope().current_user_id.clone();

    execute_vrchat_mutation(
        &deps,
        &mutation,
        vrcx_0_vrchat_protocol::moderation::player_moderation_update_input(
            mutation.scope().endpoint.clone(),
            input.enabled,
            target_user_id.clone(),
            r#type.clone(),
        ),
    )
    .await?;
    runtime.invalidate();

    let local = apply_local_moderation_mirror(
        &deps,
        &OwnerId::new(owner_user_id.clone()),
        &moderation_type,
        &target_user_id,
        &target_display_name,
        input.enabled,
    )?;

    Ok(ModerationSyncMutationOutput {
        owner_user_id: OwnerId::new(owner_user_id),
        target_user_id,
        r#type,
        enabled: input.enabled,
        local,
    })
}

/// 本地 moderation 镜像（block / mute 位）写入 owner 分表。
fn apply_local_moderation_mirror(
    deps: &ModerationSyncDeps<'_>,
    owner: &OwnerId,
    moderation_type: &ModerationMutationType,
    target_user_id: &str,
    target_display_name: &str,
    enabled: bool,
) -> Result<Option<LocalModerationOutput>> {
    let Some(kind) = LocalPlayerModerationKind::from_mutation_type(moderation_type) else {
        return Ok(None);
    };
    let existing = deps.store.get(owner.clone(), target_user_id.to_string())?;
    let (block, mute) = resolve_local_moderation_state(existing.as_ref(), kind, enabled);
    let updated_at = now_iso();
    if block || mute {
        deps.store.set(
            owner.clone(),
            LocalModerationInput {
                user_id: target_user_id.to_string(),
                updated_at: updated_at.clone(),
                display_name: target_display_name.to_string(),
                block,
                mute,
            },
        )?;
        Ok(Some(LocalModerationOutput {
            user_id: target_user_id.to_string(),
            updated_at,
            display_name: target_display_name.to_string(),
            block,
            mute,
        }))
    } else {
        deps.store
            .delete(owner.clone(), target_user_id.to_string())?;
        Ok(Some(LocalModerationOutput {
            user_id: target_user_id.to_string(),
            updated_at,
            display_name: target_display_name.to_string(),
            block: false,
            mute: false,
        }))
    }
}

fn value_as_normalized_text(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(value)) => normalize_text(value),
        Some(Value::Null) | None => String::new(),
        Some(value) => normalize_text(value.to_string()),
    }
}

fn value_as_string_or_empty(value: Option<&Value>) -> String {
    value
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

fn normalize_endpoint(endpoint: &str) -> String {
    normalize_vrchat_api_endpoint(Some(endpoint))
}

async fn execute_vrchat_json_request(
    deps: &ModerationSyncDeps<'_>,
    acting: Option<(&dyn crate::accounts::ActingAccountClient, &OwnerId)>,
    request: VrchatRequest,
) -> Result<Value> {
    let response = match acting {
        // 副账号凭据失效时由 ActingAccountClient 统一返回
        // ACTING_ACCOUNT_CREDENTIALS_EXPIRED，这里原样透传。
        Some((client, owner)) => client.send(owner, request, VrchatScope::Vrchat).await?,
        None => deps.remote.send(request, VrchatScope::Vrchat).await?,
    };

    let response = VrchatJsonResponse::from(&response);
    if let Some(failure) = response.failure_or("VRChat moderation request failed") {
        return Err(failure.into());
    }

    Ok(response.json)
}

async fn execute_vrchat_mutation(
    deps: &ModerationSyncDeps<'_>,
    mutation: &AuthenticatedMutationContext<'_>,
    mut request: VrchatRequest,
) -> Result<Value> {
    mutation.apply_scope_to_request(&mut request);
    let response = mutation
        .run_after_wait(MODERATION_REMOTE_MUTATION_INTERVAL, || async {
            deps.remote.send(request, VrchatScope::Vrchat).await
        })
        .await?;

    let response = VrchatJsonResponse::from(&response);
    if let Some(failure) = response.failure_or("VRChat moderation request failed") {
        return Err(failure.into());
    }

    Ok(response.json)
}

fn normalize_remote_moderation_row(row: &Value) -> Option<RemoteModerationRow> {
    let record = row.as_object()?;
    let id = value_as_normalized_text(record.get("id"));
    let r#type = value_as_normalized_text(record.get("type"));
    let source_user_id = value_as_normalized_text(record.get("sourceUserId"));
    let target_user_id = value_as_normalized_text(record.get("targetUserId"));

    if id.is_empty() || r#type.is_empty() || target_user_id.is_empty() {
        return None;
    }

    Some(RemoteModerationRow {
        id,
        r#type,
        source_user_id,
        source_display_name: value_as_string_or_empty(record.get("sourceDisplayName")),
        target_user_id,
        target_display_name: value_as_string_or_empty(record.get("targetDisplayName")),
        created: value_as_string_or_empty(record.get("created")),
    })
}

fn normalize_remote_moderation_rows(json: &Value) -> Vec<RemoteModerationRow> {
    json.as_array()
        .map(|rows| {
            rows.iter()
                .filter_map(normalize_remote_moderation_row)
                .collect()
        })
        .unwrap_or_default()
}

/// 把 `GET auth/user/playermoderations` 的原始数组归一化为本地快照写入行。
///
/// 温备 worker 用该账号的隔离客户端拉同一份列表后，走与主通道完全相同的
/// `local_moderation_sync_snapshot` 语义（未知类型 / 空行被丢弃）。
pub fn remote_moderation_inputs(json: &Value) -> Vec<RemoteModerationInput> {
    normalize_remote_moderation_rows(json)
        .iter()
        .map(RemoteModerationRow::to_local_input)
        .collect()
}

async fn fetch_remote_moderations(
    deps: &ModerationSyncDeps<'_>,
    endpoint: &str,
    acting: Option<&(&dyn crate::accounts::ActingAccountClient, OwnerId)>,
) -> Result<(usize, Vec<RemoteModerationRow>)> {
    let json = execute_vrchat_json_request(
        deps,
        acting.map(|(client, owner)| (*client, owner)),
        vrcx_0_vrchat_protocol::moderation::player_moderations_get_input(normalize_endpoint(
            endpoint,
        )),
    )
    .await?;
    let remote_count = json.as_array().map_or(0, Vec::len);
    Ok((remote_count, normalize_remote_moderation_rows(&json)))
}

fn should_write_refresh_snapshot(
    deps: &ModerationSyncDeps<'_>,
    user_id: &str,
    endpoint: &str,
) -> bool {
    deps.auth_scope.matches(user_id, endpoint)
}

fn resolve_local_moderation_state(
    existing: Option<&LocalModerationOutput>,
    r#type: LocalPlayerModerationKind,
    enabled: bool,
) -> (bool, bool) {
    match r#type {
        LocalPlayerModerationKind::Block => (enabled, existing.is_some_and(|entry| entry.mute)),
        LocalPlayerModerationKind::Mute => (existing.is_some_and(|entry| entry.block), enabled),
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::sync::Mutex;

    use super::*;
    use crate::social::moderation_sync::{ModerationSyncMutationInput, ModerationSyncStore};
    use serde_json::json;
    use vrcx_0_application_core::{RemoteMutationGate, RuntimeAuthScope};

    /// 只记录本地 moderation 镜像的 fake store。
    #[derive(Default)]
    struct FakeModerationStore {
        rows: Mutex<HashMap<String, LocalModerationOutput>>,
        snapshot_owner: Mutex<Option<String>>,
    }

    impl FakeModerationStore {
        fn get_row(&self, owner: &str) -> Option<LocalModerationOutput> {
            self.rows
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .get(owner)
                .cloned()
        }

        fn snapshot_owner(&self) -> Option<String> {
            self.snapshot_owner
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .clone()
        }
    }

    impl ModerationSyncStore for FakeModerationStore {
        fn sync_snapshot(
            &self,
            owner: OwnerId,
            _rows: Vec<RemoteModerationInput>,
        ) -> Result<Vec<LocalModerationOutput>> {
            *self
                .snapshot_owner
                .lock()
                .unwrap_or_else(|error| error.into_inner()) = Some(owner.as_str().to_string());
            Ok(Vec::new())
        }

        fn get(&self, owner: OwnerId, _user_id: String) -> Result<Option<LocalModerationOutput>> {
            Ok(self.get_row(owner.as_str()))
        }

        fn set(&self, owner: OwnerId, entry: LocalModerationInput) -> Result<()> {
            self.rows
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .insert(
                    owner.as_str().to_string(),
                    LocalModerationOutput {
                        user_id: entry.user_id,
                        updated_at: entry.updated_at,
                        display_name: entry.display_name,
                        block: entry.block,
                        mute: entry.mute,
                    },
                );
            Ok(())
        }

        fn delete(&self, owner: OwnerId, _user_id: String) -> Result<()> {
            self.rows
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .remove(owner.as_str());
            Ok(())
        }
    }

    #[derive(Default)]
    struct FakeActing {
        requests: Mutex<Vec<(String, vrcx_0_contracts::vrchat_api::VrchatRequest)>>,
    }

    impl crate::accounts::ActingAccountClient for FakeActing {
        fn send<'a>(
            &'a self,
            acting_user_id: &'a OwnerId,
            request: vrcx_0_contracts::vrchat_api::VrchatRequest,
            _scope: vrcx_0_contracts::vrchat_api::VrchatScope,
        ) -> crate::accounts::ActingAccountFuture<'a> {
            Box::pin(async move {
                self.requests
                    .lock()
                    .unwrap_or_else(|error| error.into_inner())
                    .push((acting_user_id.as_str().to_string(), request));
                Ok(vrcx_0_contracts::vrchat_api::VrchatResponse {
                    status: 200,
                    data: "[]".into(),
                })
            })
        }

        fn endpoint(&self, _acting_user_id: &OwnerId) -> Result<String> {
            Ok("https://api.vrchat.cloud/api/1".into())
        }
    }

    /// 主会话远端 fake（动作身份不应触达它）。
    #[derive(Default)]
    struct FakeMainRemote {
        requests: Mutex<Vec<vrcx_0_contracts::vrchat_api::VrchatRequest>>,
    }

    impl crate::remote::VrchatRequestPort for FakeMainRemote {
        fn send(
            &self,
            input: vrcx_0_contracts::vrchat_api::VrchatRequest,
            _scope: vrcx_0_contracts::vrchat_api::VrchatScope,
        ) -> crate::remote::VrchatRequestFuture<'_> {
            Box::pin(async move {
                self.requests
                    .lock()
                    .unwrap_or_else(|error| error.into_inner())
                    .push(input);
                Ok(vrcx_0_contracts::vrchat_api::VrchatResponse {
                    status: 200,
                    data: "{}".into(),
                })
            })
        }
    }

    #[tokio::test]
    async fn acting_identity_block_uses_the_isolated_client_and_acting_owner_row() {
        let store = FakeModerationStore::default();
        let acting = FakeActing::default();
        let main = FakeMainRemote::default();
        let auth_scope = RuntimeAuthScope::new();
        auth_scope.set("usr_self", "https://api.vrchat.cloud/api/1");
        let mutation_gate = RemoteMutationGate::default();
        let runtime = ModerationSyncRuntime::new();
        let deps =
            ModerationSyncDeps::new(&store, &main, &auth_scope, &mutation_gate, Some(&acting));

        let output = update_player_moderation(
            &runtime,
            deps,
            ModerationSyncMutationInput {
                target_user_id: "usr_target".into(),
                target_display_name: "Target".into(),
                r#type: ModerationMutationType::Block,
                enabled: true,
                acting_user_id: Some(OwnerId::new("usr_other")),
            },
        )
        .await
        .unwrap();

        assert_eq!(output.owner_user_id.as_str(), "usr_other");
        assert!(output.local.as_ref().is_some_and(|row| row.block));
        assert!(main
            .requests
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .is_empty());
        let requests = acting
            .requests
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].0, "usr_other");
        assert_eq!(
            requests[0].1.path.as_deref(),
            Some("auth/user/playermoderations")
        );
        drop(requests);
        assert!(store
            .get_row("usr_other")
            .is_some_and(|row| row.block && !row.mute));
        assert!(store.get_row("usr_self").is_none());
    }

    #[tokio::test]
    async fn acting_refresh_fetches_with_the_acting_client_and_writes_its_owner_scope() {
        let store = FakeModerationStore::default();
        let acting = FakeActing::default();
        let main = FakeMainRemote::default();
        let auth_scope = RuntimeAuthScope::new();
        auth_scope.set("usr_self", "https://api.vrchat.cloud/api/1");
        let mutation_gate = RemoteMutationGate::default();
        let runtime = ModerationSyncRuntime::new();
        let deps =
            ModerationSyncDeps::new(&store, &main, &auth_scope, &mutation_gate, Some(&acting));

        let output = refresh_player_moderations_as(
            &runtime,
            deps,
            ModerationSyncRefreshInput {
                user_id: "usr_self".into(),
                endpoint: "https://api.vrchat.cloud/api/1".into(),
            },
            Some(OwnerId::new("usr_other")),
        )
        .await
        .unwrap();

        assert!(output.accepted);
        assert_eq!(output.user_id, "usr_other");
        assert_eq!(store.snapshot_owner().as_deref(), Some("usr_other"));
        assert!(main
            .requests
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .is_empty());
        let requests = acting
            .requests
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].0, "usr_other");
        assert_eq!(
            requests[0].1.path.as_deref(),
            Some("auth/user/playermoderations")
        );
    }

    #[test]
    fn normalizes_only_complete_remote_moderation_rows() {
        let rows = normalize_remote_moderation_rows(&json!([
            {
                "id": " mod_1 ",
                "type": " block ",
                "targetUserId": " usr_target ",
                "targetDisplayName": "Target",
                "created": "2026-05-16T00:00:00.000Z"
            },
            {
                "id": "mod_2",
                "type": "mute",
                "targetDisplayName": "Missing target"
            },
            {
                "type": "block",
                "targetUserId": "usr_missing_id"
            }
        ]));

        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].r#type, "block");
        assert_eq!(rows[0].target_user_id, "usr_target");
        assert_eq!(rows[0].target_display_name, "Target");
        assert_eq!(rows[0].created, "2026-05-16T00:00:00.000Z");
    }

    #[test]
    fn local_moderation_update_preserves_other_bit_when_not_supplied() {
        let existing = LocalModerationOutput {
            user_id: "usr_target".into(),
            updated_at: String::new(),
            display_name: String::new(),
            block: true,
            mute: true,
        };

        assert_eq!(
            resolve_local_moderation_state(
                Some(&existing),
                LocalPlayerModerationKind::Block,
                false,
            ),
            (false, true)
        );
        assert_eq!(
            resolve_local_moderation_state(Some(&existing), LocalPlayerModerationKind::Mute, false,),
            (true, false)
        );
        assert_eq!(
            resolve_local_moderation_state(Some(&existing), LocalPlayerModerationKind::Block, true,),
            (true, true)
        );
    }

    #[test]
    fn moderation_mutation_types_close_enables_but_preserve_unknown_deletes() {
        let known = ModerationMutationType::from("interactOff".to_string());
        assert!(known.is_supported_enable());
        assert_eq!(known.as_str(), "interactOff");

        let unknown = ModerationMutationType::from("futureModeration".to_string());
        assert!(!unknown.is_supported_enable());
        assert_eq!(unknown.as_str(), "futureModeration");
    }
}
