//! 好友资料的「动作身份」批量水合。
//!
//! 聚焦非活跃账号时，`app__friend_profile_load_start` 会把该账号作为动作身份传进来：
//! 这里用该账号的隔离客户端（[`ActingAccountClient`]）逐个拉取好友档案，
//! 并写回该账号自己的 `{prefix}_friend_log_current` 分表；进度沿用
//! [`FriendProfileLoadStatusPayload`]（前端对话框不需要区分数据来源）。
//!
//! 缺省（`actingUserId` 缺省 / 与活跃账号相同）走 realtime 既有批量加载器，
//! 行为与改造前完全一致。

use std::sync::{Arc, Mutex};

use serde_json::Value;

use vrcx_0_application::accounts::{ActingAccountClient, ActingRequest};
use vrcx_0_application_core::{
    BackendRuntimeStatusPublisher, Error, FriendProfileBulkLoadStatus,
    FriendProfileLoadStatusPayload, Result, TaskSupervisor,
};
use vrcx_0_application_realtime::SocialMutationStore;
use vrcx_0_contracts::friend_log::{FriendLogCurrentEntryInput, FriendLogUpsertOptionsInput};
use vrcx_0_contracts::vrchat_api::VrchatScope;
use vrcx_0_core::OwnerId;
use vrcx_0_persistence::DatabaseService;

/// 动作身份的好友资料批量加载器（与 realtime 加载器互相独立）。
#[derive(Clone)]
pub struct FriendProfileActingLoadRuntime {
    publisher: BackendRuntimeStatusPublisher,
    store: Arc<dyn SocialMutationStore>,
    acting: Arc<dyn ActingAccountClient>,
    db: Arc<DatabaseService>,
    tasks: TaskSupervisor,
    state: Arc<Mutex<ActingLoadState>>,
}

#[derive(Default)]
struct ActingLoadState {
    payload: FriendProfileLoadStatusPayload,
    owner: Option<OwnerId>,
    cancel_requested: bool,
}

/// 从本地名册挑出需要水合的好友（缺少档案子集行 / 空对象）。
pub fn select_friend_profile_acting_targets(
    friends: Vec<vrcx_0_contracts::friend_log::FriendLogCurrentOutput>,
) -> (
    usize,
    Vec<vrcx_0_contracts::friend_log::FriendLogCurrentOutput>,
) {
    let total = friends.len();
    let targets = friends
        .into_iter()
        .filter(|row| {
            row.profile_json
                .as_deref()
                .is_none_or(profile_json_is_empty)
        })
        .collect();
    (total, targets)
}

fn profile_json_is_empty(value: &str) -> bool {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return true;
    }
    match serde_json::from_str::<Value>(trimmed) {
        Ok(Value::Object(map)) => map.is_empty(),
        Ok(Value::Null) => true,
        _ => false,
    }
}

/// 把 `users/{id}` 响应映射成名册行（保留原有的信任等级 / 好友序号）。
pub fn friend_log_entry_from_profile(
    row: &vrcx_0_contracts::friend_log::FriendLogCurrentOutput,
    profile: &Value,
) -> Option<FriendLogCurrentEntryInput> {
    let user_id = profile.get("id").and_then(Value::as_str)?.trim();
    if user_id.is_empty() {
        return None;
    }
    let display_name = profile
        .get("displayName")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| row.display_name.clone());
    let avatar_url = profile_avatar_url(profile)
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| row.avatar_url.clone());
    Some(FriendLogCurrentEntryInput {
        user_id: user_id.to_string(),
        display_name,
        trust_level: (!row.trust_level.trim().is_empty()).then(|| row.trust_level.clone()),
        friend_number: Value::from(row.friend_number),
        avatar_url,
        profile_json: Some(profile.to_string()),
    })
}

fn profile_avatar_url(profile: &Value) -> Option<String> {
    for key in [
        "currentAvatarThumbnailImageUrl",
        "currentAvatarImageUrl",
        "thumbnailImageUrl",
        "imageUrl",
        "profilePicOverrideThumbnail",
        "profilePicOverride",
    ] {
        if let Some(value) = profile.get(key).and_then(Value::as_str) {
            if !value.trim().is_empty() {
                return Some(value.trim().to_string());
            }
        }
    }
    None
}

impl FriendProfileActingLoadRuntime {
    pub fn new(
        publisher: BackendRuntimeStatusPublisher,
        store: Arc<dyn SocialMutationStore>,
        acting: Arc<dyn ActingAccountClient>,
        db: Arc<DatabaseService>,
        tasks: TaskSupervisor,
    ) -> Self {
        Self {
            publisher,
            store,
            acting,
            db,
            tasks,
            state: Arc::new(Mutex::new(ActingLoadState::default())),
        }
    }

    /// 以指定已保存账号身份启动一次批量水合。
    ///
    /// 与 realtime 加载器的区别：
    /// - 目标好友来自该账号自己的 `{prefix}_friend_log_current` 分表；
    /// - 每个 `users/{id}` 请求走该账号的隔离客户端（独立 cookie jar）；
    /// - 结果写回该账号的分表，绝不触碰活跃账号的数据。
    pub fn start(&self, owner: &OwnerId) -> Result<FriendProfileLoadStatusPayload> {
        if owner.is_empty() {
            return Err(Error::Custom(
                "Friend profile bulk load requires ownerUserId.".into(),
            ));
        }
        let acting = ActingRequest {
            client: self.acting.as_ref(),
            owner,
        };
        let endpoint = acting.endpoint()?;
        let friends = vrcx_0_persistence::friends::friend_log_current_list(
            self.db.as_ref(),
            owner.to_string(),
        )?;
        let (total, targets) = select_friend_profile_acting_targets(friends);
        if targets.is_empty() {
            // 没有需要水合的档案：直接返回完成态（不启动 worker）。
            let mut state = self.lock_state()?;
            if state.owner.as_ref() == Some(owner)
                && matches!(
                    state.payload.status,
                    FriendProfileBulkLoadStatus::Running | FriendProfileBulkLoadStatus::Cancelling
                )
            {
                return Ok(state.payload.clone());
            }
            let now = chrono::Utc::now().to_rfc3339();
            state.payload = FriendProfileLoadStatusPayload {
                run_id: state.payload.run_id.saturating_add(1),
                status: FriendProfileBulkLoadStatus::Completed,
                total: wire_count(total),
                processed: wire_count(total),
                loaded: 0,
                failed: 0,
                started_at: now.clone(),
                finished_at: Some(now),
            };
            state.owner = Some(owner.clone());
            state.cancel_requested = false;
            let payload = state.payload.clone();
            drop(state);
            self.publisher
                .publish_friend_profile_load_status(payload.clone());
            return Ok(payload);
        }

        let initial = {
            let mut state = self.lock_state()?;
            if state.owner.as_ref() == Some(owner)
                && matches!(
                    state.payload.status,
                    FriendProfileBulkLoadStatus::Running | FriendProfileBulkLoadStatus::Cancelling
                )
            {
                return Ok(state.payload.clone());
            }
            let pending = targets.len();
            let now = chrono::Utc::now().to_rfc3339();
            state.payload = FriendProfileLoadStatusPayload {
                run_id: state.payload.run_id.saturating_add(1),
                status: FriendProfileBulkLoadStatus::Running,
                total: wire_count(total),
                processed: wire_count(total.saturating_sub(pending)),
                loaded: 0,
                failed: 0,
                started_at: now,
                finished_at: None,
            };
            state.owner = Some(owner.clone());
            state.cancel_requested = false;
            state.payload.clone()
        };
        self.publisher
            .publish_friend_profile_load_status(initial.clone());

        let runtime = self.clone();
        let owner = owner.clone();
        let run_id = initial.run_id;
        self.tasks.spawn(async move {
            runtime.run(owner, endpoint, run_id, targets).await;
        });
        Ok(initial)
    }

    /// 取消正在运行的动作身份批量水合（空闲时是空操作）。
    pub fn cancel(&self) -> Result<FriendProfileLoadStatusPayload> {
        let mut state = self.lock_state()?;
        if state.payload.status == FriendProfileBulkLoadStatus::Running {
            state.payload.status = FriendProfileBulkLoadStatus::Cancelling;
            state.cancel_requested = true;
            let payload = state.payload.clone();
            drop(state);
            self.publisher
                .publish_friend_profile_load_status(payload.clone());
            return Ok(payload);
        }
        Ok(state.payload.clone())
    }

    fn lock_state(&self) -> Result<std::sync::MutexGuard<'_, ActingLoadState>> {
        self.state
            .lock()
            .map_err(|error| Error::Custom(format!("friend profile acting load lock: {error}")))
    }

    async fn run(
        &self,
        owner: OwnerId,
        endpoint: String,
        run_id: u64,
        targets: Vec<vrcx_0_contracts::friend_log::FriendLogCurrentOutput>,
    ) {
        let acting = ActingRequest {
            client: self.acting.as_ref(),
            owner: &owner,
        };
        for row in targets {
            if self.take_cancel_requested(run_id) {
                self.finish(run_id, FriendProfileBulkLoadStatus::Cancelled);
                return;
            }
            let outcome = match vrcx_0_vrchat_protocol::users::user_get_input(
                endpoint.clone(),
                row.user_id.clone(),
            ) {
                Ok((_, request)) => match acting.send(request, VrchatScope::Vrchat).await {
                    Ok(response) if (200..300).contains(&response.status) => {
                        match serde_json::from_str::<Value>(&response.data)
                            .ok()
                            .and_then(|profile| friend_log_entry_from_profile(&row, &profile))
                        {
                            Some(entry) => self.store.upsert_current_friend(
                                owner.as_str(),
                                entry,
                                FriendLogUpsertOptionsInput::default(),
                            ),
                            None => Err(Error::Custom(
                                "Friend profile response had no user id.".into(),
                            )),
                        }
                    }
                    Ok(response) => Err(Error::Custom(format!(
                        "Friend profile request failed with status {}.",
                        response.status
                    ))),
                    Err(error) => Err(error),
                },
                Err(error) => Err(Error::Custom(error.to_string())),
            };
            if !self.record_progress(run_id, outcome.is_ok()) {
                return;
            }
        }
        self.finish(run_id, FriendProfileBulkLoadStatus::Completed);
    }

    fn take_cancel_requested(&self, run_id: u64) -> bool {
        let Ok(state) = self.state.lock() else {
            return true;
        };
        state.payload.run_id != run_id
            || state.payload.status != FriendProfileBulkLoadStatus::Running
            || state.cancel_requested
    }

    /// 更新并发布进度；返回 false 表示这次运行已结束（被取消 / 被替换）。
    fn record_progress(&self, run_id: u64, loaded: bool) -> bool {
        let Ok(mut state) = self.state.lock() else {
            return false;
        };
        if state.payload.run_id != run_id
            || state.payload.status != FriendProfileBulkLoadStatus::Running
        {
            return false;
        }
        state.payload.processed = state.payload.processed.saturating_add(1);
        if loaded {
            state.payload.loaded = state.payload.loaded.saturating_add(1);
        } else {
            state.payload.failed = state.payload.failed.saturating_add(1);
        }
        let payload = state.payload.clone();
        drop(state);
        self.publisher.publish_friend_profile_load_status(payload);
        true
    }

    fn finish(&self, run_id: u64, status: FriendProfileBulkLoadStatus) {
        let Ok(mut state) = self.state.lock() else {
            return;
        };
        if state.payload.run_id != run_id {
            return;
        }
        state.payload.status = status;
        state.payload.finished_at = Some(chrono::Utc::now().to_rfc3339());
        state.cancel_requested = false;
        let payload = state.payload.clone();
        drop(state);
        self.publisher.publish_friend_profile_load_status(payload);
    }
}

/// `actingUserId` 缺省 / 与活跃账号相同时的动作身份解析（供命令层复用）。
pub fn acting_friend_profile_owner(
    acting_user_id: Option<&OwnerId>,
    active_user_id: &str,
) -> Result<Option<OwnerId>> {
    Ok(
        vrcx_0_application::accounts::acting_target(acting_user_id, active_user_id)
            .map(|owner| OwnerId::new(owner.as_str().to_string())),
    )
}

fn wire_count(value: usize) -> u32 {
    u32::try_from(value).unwrap_or(u32::MAX)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn row(
        user_id: &str,
        profile_json: Option<&str>,
    ) -> vrcx_0_contracts::friend_log::FriendLogCurrentOutput {
        vrcx_0_contracts::friend_log::FriendLogCurrentOutput {
            user_id: user_id.into(),
            display_name: format!("{user_id}-name"),
            trust_level: "Trusted User".into(),
            friend_number: 7,
            avatar_url: String::new(),
            profile_json: profile_json.map(str::to_string),
        }
    }

    #[test]
    fn targets_only_include_friends_without_a_profile_row() {
        let (total, targets) = select_friend_profile_acting_targets(vec![
            row("usr_a", None),
            row("usr_b", Some("{}")),
            row("usr_c", Some("{\"id\":\"usr_c\"}")),
        ]);

        assert_eq!(total, 3);
        assert_eq!(
            targets
                .iter()
                .map(|row| row.user_id.as_str())
                .collect::<Vec<_>>(),
            ["usr_a", "usr_b"]
        );
    }

    #[test]
    fn profile_rows_keep_the_local_trust_level_and_friend_number() {
        let row = row("usr_a", None);
        let entry = friend_log_entry_from_profile(
            &row,
            &json!({
                "id": "usr_a",
                "displayName": "Renamed",
                "currentAvatarThumbnailImageUrl": "https://example.test/a.png",
                "dateJoined": "2020-01-01T00:00:00Z"
            }),
        )
        .expect("profile row");

        assert_eq!(entry.user_id, "usr_a");
        assert_eq!(entry.display_name, "Renamed");
        assert_eq!(entry.trust_level.as_deref(), Some("Trusted User"));
        assert_eq!(entry.friend_number, json!(7));
        assert_eq!(entry.avatar_url, "https://example.test/a.png");
        assert!(entry
            .profile_json
            .as_deref()
            .unwrap_or_default()
            .contains("dateJoined"));
    }

    #[test]
    fn profile_rows_without_an_id_are_rejected() {
        let row = row("usr_a", None);
        assert!(friend_log_entry_from_profile(&row, &json!({ "displayName": "x" })).is_none());
    }

    #[test]
    fn active_owner_is_not_an_acting_identity() {
        assert_eq!(acting_friend_profile_owner(None, "usr_self").unwrap(), None);
        assert_eq!(
            acting_friend_profile_owner(Some(&OwnerId::new("usr_self")), "usr_self").unwrap(),
            None
        );
        assert_eq!(
            acting_friend_profile_owner(Some(&OwnerId::new("usr_other")), "usr_self")
                .unwrap()
                .as_ref()
                .map(OwnerId::as_str),
            Some("usr_other")
        );
    }
}
