use std::{sync::Arc, time::Duration};

use serde::Serialize;
use vrcx_0_application_core::AvatarCache;
use vrcx_0_application_realtime::RealtimeHostRuntime;
use vrcx_0_contracts::vrchat_api::{VrchatResponse, VrchatScope};

use vrcx_0_application_core::{AuthenticatedMutationContext, Result};

use crate::accounts::ActingRequest;

const AVATAR_REMOTE_MUTATION_INTERVAL: Duration = Duration::from_millis(250);

pub struct AvatarRemoteMutationDeps<'a> {
    pub(crate) store: &'a dyn super::AvatarCacheStore,
    pub(crate) remote: &'a dyn super::AvatarRemote,
    pub realtime: &'a Arc<RealtimeHostRuntime>,
    pub avatar_cache: &'a Arc<AvatarCache>,
    pub avatar_moderation: &'a super::AvatarModerationRuntime,
    pub mutation: AuthenticatedMutationContext<'a>,
    /// 动作身份（多账号）：Some 时用该账号隔离客户端执行，跳过主会话 mutation gate。
    pub acting: Option<ActingRequest<'a>>,
}

impl<'a> AvatarRemoteMutationDeps<'a> {
    pub fn new(
        store: &'a dyn super::AvatarCacheStore,
        remote: &'a dyn super::AvatarRemote,
        realtime: &'a Arc<RealtimeHostRuntime>,
        avatar_cache: &'a Arc<AvatarCache>,
        avatar_moderation: &'a super::AvatarModerationRuntime,
        mutation: AuthenticatedMutationContext<'a>,
    ) -> Self {
        Self {
            store,
            remote,
            realtime,
            avatar_cache,
            avatar_moderation,
            mutation,
            acting: None,
        }
    }

    /// 装配动作身份：以指定已保存账号的隔离客户端执行。
    pub fn with_acting(mut self, acting: ActingRequest<'a>) -> Self {
        self.acting = Some(acting);
        self
    }
}

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AvatarSelectionMutationOutcome {
    pub applied: bool,
    pub response: VrchatResponse,
}

pub async fn execute_avatar_remote_mutation(
    deps: &AvatarRemoteMutationDeps<'_>,
    command: &str,
    detail: String,
    mutation: super::AvatarRemoteMutation,
) -> Result<VrchatResponse> {
    if let Some(acting) = deps.acting {
        return send_acting_avatar_mutation(&acting, mutation).await;
    }
    let endpoint = deps.mutation.scope().endpoint.clone();
    deps.mutation
        .run_after_wait(AVATAR_REMOTE_MUTATION_INTERVAL, || async move {
            deps.remote
                .mutate(&endpoint, command, &detail, mutation)
                .await
        })
        .await
}

/// 隔离客户端执行一次模型写操作。
///
/// 端点由 `ActingAccountClient` 重写；不经过主会话 mutation gate，
/// 也不触及主会话 cookie jar。`command` / `detail` 只用于主会话诊断，
/// 与既有 acting 路径（收藏 / 通知）一致，这里不重复记录。
async fn send_acting_avatar_mutation(
    acting: &ActingRequest<'_>,
    mutation: super::AvatarRemoteMutation,
) -> Result<VrchatResponse> {
    use vrcx_0_vrchat_protocol::avatars::{
        avatar_delete_input, avatar_impostor_create_input, avatar_impostor_delete_input,
        avatar_moderation_delete_input, avatar_moderation_send_input, avatar_save_input,
        avatar_select_fallback_input, avatar_select_input,
    };

    let endpoint = acting.endpoint()?;
    let request = match mutation {
        super::AvatarRemoteMutation::Select {
            avatar_id,
            fallback: false,
        } => avatar_select_input(endpoint, avatar_id)?.1,
        super::AvatarRemoteMutation::Select {
            avatar_id,
            fallback: true,
        } => avatar_select_fallback_input(endpoint, avatar_id)?.1,
        super::AvatarRemoteMutation::Save { avatar_id, params } => {
            avatar_save_input(endpoint, avatar_id, params)?.1
        }
        super::AvatarRemoteMutation::Delete { avatar_id } => {
            avatar_delete_input(endpoint, avatar_id)?.1
        }
        super::AvatarRemoteMutation::CreateImpostor { avatar_id } => {
            avatar_impostor_create_input(endpoint, avatar_id)?.1
        }
        super::AvatarRemoteMutation::DeleteImpostor { avatar_id } => {
            avatar_impostor_delete_input(endpoint, avatar_id)?.1
        }
        super::AvatarRemoteMutation::SendModeration { avatar_id } => {
            avatar_moderation_send_input(endpoint, avatar_id)?.1
        }
        super::AvatarRemoteMutation::DeleteModeration { avatar_id } => {
            avatar_moderation_delete_input(endpoint, avatar_id)?.1
        }
    };
    acting.send(request, VrchatScope::Vrchat).await
}

pub async fn select_avatar(
    deps: &AvatarRemoteMutationDeps<'_>,
    command: &str,
    detail: String,
    mutation: super::AvatarRemoteMutation,
) -> Result<AvatarSelectionMutationOutcome> {
    if let Some(acting) = deps.acting {
        // 隔离账号的切换不会刷新主会话的「当前模型」投影，applied 恒为 false。
        let response = send_acting_avatar_mutation(&acting, mutation).await?;
        return Ok(AvatarSelectionMutationOutcome {
            applied: false,
            response,
        });
    }
    let endpoint = deps.mutation.scope().endpoint.clone();
    let (expectation, response) = deps
        .mutation
        .run_after_wait(AVATAR_REMOTE_MUTATION_INTERVAL, || async move {
            let expectation = deps.realtime.capture_current_user_refresh_expectation();
            let response = deps
                .remote
                .mutate(&endpoint, command, &detail, mutation)
                .await?;
            Ok((expectation, response))
        })
        .await?;
    let mut applied = false;
    if let Some(expectation) = expectation {
        if (200..300).contains(&response.status) {
            if let Ok(snapshot) = serde_json::from_str::<serde_json::Value>(&response.data) {
                applied = deps
                    .realtime
                    .apply_current_user_refreshed_snapshot_if_sequence(
                        expectation,
                        snapshot,
                        serde_json::Value::Null,
                    );
            }
        }
    }
    Ok(AvatarSelectionMutationOutcome { applied, response })
}

pub async fn save_avatar(
    deps: &AvatarRemoteMutationDeps<'_>,
    command: &str,
    detail: String,
    mutation: super::AvatarRemoteMutation,
) -> Result<VrchatResponse> {
    let response = execute_avatar_remote_mutation(deps, command, detail, mutation).await?;
    // 主会话缓存只镜像活跃账号：以副账号身份保存时不写入。
    if deps.acting.is_none() && (200..300).contains(&response.status) {
        if let Ok(avatar) = serde_json::from_str::<serde_json::Value>(&response.data) {
            let scope = deps.mutation.scope();
            deps.avatar_cache
                .hydrate_from_payload(&scope.current_user_id, &scope.endpoint, avatar);
        }
    }
    Ok(response)
}

pub async fn delete_avatar(
    deps: &AvatarRemoteMutationDeps<'_>,
    avatar_id: String,
    command: &str,
    detail: String,
    mutation: super::AvatarRemoteMutation,
) -> Result<VrchatResponse> {
    let response = execute_avatar_remote_mutation(deps, command, detail, mutation).await?;
    // 主会话缓存只镜像活跃账号：以副账号身份删除时不清理。
    if deps.acting.is_none() && (200..300).contains(&response.status) {
        let scope = deps.mutation.scope();
        deps.avatar_cache
            .invalidate(&scope.current_user_id, &scope.endpoint, &avatar_id);
        if let Err(error) = deps.store.remove_cached_avatar(avatar_id.clone()) {
            tracing::warn!(avatar_id = %avatar_id, "Avatar cache cleanup failed: {error}");
        }
    }
    Ok(response)
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use vrcx_0_core::OwnerId;

    use super::*;
    use crate::accounts::ActingRequest;

    struct FakeActing {
        calls: Mutex<Vec<(String, String, Option<String>)>>,
    }

    impl crate::accounts::ActingAccountClient for FakeActing {
        fn send<'a>(
            &'a self,
            acting_user_id: &'a OwnerId,
            request: vrcx_0_contracts::vrchat_api::VrchatRequest,
            _scope: VrchatScope,
        ) -> crate::accounts::ActingAccountFuture<'a> {
            self.calls.lock().unwrap().push((
                acting_user_id.as_str().to_string(),
                request.path.unwrap_or_default(),
                request.method,
            ));
            Box::pin(async {
                Ok(VrchatResponse {
                    status: 200,
                    data: "{}".into(),
                })
            })
        }

        fn endpoint(&self, _acting_user_id: &OwnerId) -> Result<String> {
            Ok("https://api.example.test/api/1".into())
        }
    }

    #[tokio::test]
    async fn acting_avatar_mutation_uses_the_isolated_client() {
        let acting = FakeActing {
            calls: Mutex::new(Vec::new()),
        };
        let owner = OwnerId::new("usr_other");
        let request = ActingRequest {
            client: &acting,
            owner: &owner,
        };
        let response = send_acting_avatar_mutation(
            &request,
            super::super::AvatarRemoteMutation::Select {
                avatar_id: "avtr_1".into(),
                fallback: false,
            },
        )
        .await
        .unwrap();

        assert_eq!(response.status, 200);
        let calls = acting.calls.lock().unwrap();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].0, "usr_other");
        assert!(calls[0].1.contains("select"));
        assert_eq!(calls[0].2.as_deref(), Some("PUT"));
    }
}
