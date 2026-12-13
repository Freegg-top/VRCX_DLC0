use std::future::Future;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use moka::future::Cache;
use vrcx_0_application_core::{RuntimeAuthScope, RuntimeAuthScopeSnapshot};
use vrcx_0_contracts::vrchat_api::{VrchatResponse, VrchatScope};
use vrcx_0_core::vrchat_endpoints::{default_vrchat_api_endpoint, normalize_vrchat_api_endpoint};
use vrcx_0_vrchat_protocol::avatars::avatar_moderations_get_input;

use crate::accounts::ActingRequest;
use crate::scope_gate::ScopeGate;
use vrcx_0_application_core::{Error, Result};

const GATE: ScopeGate = ScopeGate::new("Avatar moderation query");

const AVATAR_MODERATION_CACHE_CAPACITY: u64 = 4;
const AVATAR_MODERATION_CACHE_TTL: Duration = Duration::from_secs(30 * 60);

#[derive(Clone, Debug, Hash, PartialEq, Eq)]
struct AvatarModerationCacheKey {
    auth_generation: u64,
    current_user_id: String,
    endpoint: String,
    revision: u64,
}

#[derive(Clone)]
pub struct AvatarModerationRuntime {
    cache: Cache<AvatarModerationCacheKey, Arc<VrchatResponse>>,
    revision: Arc<AtomicU64>,
}

#[derive(Clone, Copy)]
pub struct AvatarModerationDeps<'a> {
    pub(crate) remote: &'a dyn super::AvatarRemote,
    pub auth_scope: &'a RuntimeAuthScope,
    /// 动作身份（多账号）：`Some` = 用该账号的隔离客户端取数（跳过主会话缓存）。
    pub(crate) acting: Option<ActingRequest<'a>>,
}

impl<'a> AvatarModerationDeps<'a> {
    pub fn new(remote: &'a dyn super::AvatarRemote, auth_scope: &'a RuntimeAuthScope) -> Self {
        Self {
            remote,
            auth_scope,
            acting: None,
        }
    }

    /// 装配动作身份：`actingUserId` 指向其他已保存账号时以它的隔离客户端取数。
    /// 缺省不装配 = 主会话（零回归）。
    pub fn with_acting(mut self, acting: ActingRequest<'a>) -> Self {
        self.acting = Some(acting);
        self
    }
}

impl AvatarModerationRuntime {
    pub fn new() -> Self {
        Self {
            cache: Cache::builder()
                .max_capacity(AVATAR_MODERATION_CACHE_CAPACITY)
                .time_to_live(AVATAR_MODERATION_CACHE_TTL)
                .build(),
            revision: Arc::new(AtomicU64::new(0)),
        }
    }

    fn cache_key(&self, scope: &RuntimeAuthScopeSnapshot) -> AvatarModerationCacheKey {
        AvatarModerationCacheKey {
            auth_generation: scope.generation,
            current_user_id: scope.current_user_id.clone(),
            endpoint: normalize_vrchat_api_endpoint(Some(&scope.endpoint)),
            revision: self.revision.load(Ordering::SeqCst),
        }
    }

    async fn resolve<F, Fut>(
        &self,
        key: AvatarModerationCacheKey,
        load: F,
    ) -> Result<VrchatResponse>
    where
        F: FnOnce() -> Fut,
        Fut: Future<Output = Result<VrchatResponse>>,
    {
        let response = self
            .cache
            .try_get_with(key.clone(), async move { load().await.map(Arc::new) })
            .await
            .map_err(|error| Error::Custom(error.to_string()))?;
        if !(200..300).contains(&response.status) {
            self.cache.invalidate(&key).await;
        }
        Ok((*response).clone())
    }

    pub fn invalidate(&self) {
        self.revision.fetch_add(1, Ordering::SeqCst);
        self.cache.invalidate_all();
    }
}

impl Default for AvatarModerationRuntime {
    fn default() -> Self {
        Self::new()
    }
}

pub async fn get_avatar_moderations(
    runtime: &AvatarModerationRuntime,
    deps: AvatarModerationDeps<'_>,
    command: &str,
    detail: impl Into<String>,
) -> Result<VrchatResponse> {
    let detail = detail.into();
    // 动作身份（多账号）：`actingUserId` 指向其他已保存账号时用该账号的隔离客户端
    // 直接取数 —— 列表是「谁提交的」名单，绝不能落到活跃会话账号；主会话缓存
    // （按会话 generation 建键）与 scope 校验也只对主会话成立。
    if let Some(acting) = deps.acting {
        let request = avatar_moderations_get_input(acting.endpoint()?);
        return acting.send(request, VrchatScope::Vrchat).await;
    }
    let scope = deps.auth_scope.snapshot();
    if !scope.active || scope.current_user_id.trim().is_empty() {
        let endpoint = default_vrchat_api_endpoint();
        return deps.remote.moderations(&endpoint, command, &detail).await;
    }
    let key = runtime.cache_key(&scope);
    let request_endpoint = scope.endpoint.clone();
    let response = runtime
        .resolve(key, move || async move {
            deps.remote
                .moderations(&request_endpoint, command, &detail)
                .await
        })
        .await?;
    GATE.ensure_matches(deps.auth_scope, &scope)?;
    Ok(response)
}

pub async fn execute_avatar_moderation_mutation(
    deps: &super::AvatarRemoteMutationDeps<'_>,
    command: &str,
    detail: String,
    mutation: super::AvatarRemoteMutation,
) -> Result<VrchatResponse> {
    let response = super::execute_avatar_remote_mutation(deps, command, detail, mutation).await?;
    if (200..300).contains(&response.status) {
        deps.avatar_moderation.invalidate();
    }
    Ok(response)
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};

    use tokio::sync::Notify;

    use super::*;

    fn scope(generation: u64) -> RuntimeAuthScopeSnapshot {
        RuntimeAuthScopeSnapshot {
            current_user_id: "usr_self".into(),
            endpoint: "https://api.example.test/api/1".into(),
            generation,
            active: true,
        }
    }

    fn response(status: i32, data: &str) -> VrchatResponse {
        VrchatResponse {
            status,
            data: data.into(),
        }
    }

    #[tokio::test]
    async fn reuses_successful_response_until_mutation_invalidation() {
        let runtime = AvatarModerationRuntime::new();
        let calls = Arc::new(AtomicUsize::new(0));

        for expected in [1, 1] {
            let calls = Arc::clone(&calls);
            let actual = runtime
                .resolve(runtime.cache_key(&scope(7)), move || async move {
                    let count = calls.fetch_add(1, Ordering::SeqCst) + 1;
                    Ok(response(200, &count.to_string()))
                })
                .await
                .unwrap();
            assert_eq!(actual.data, expected.to_string());
        }

        runtime.invalidate();
        let calls_after_invalidation = Arc::clone(&calls);
        let actual = runtime
            .resolve(runtime.cache_key(&scope(7)), move || async move {
                let count = calls_after_invalidation.fetch_add(1, Ordering::SeqCst) + 1;
                Ok(response(200, &count.to_string()))
            })
            .await
            .unwrap();

        assert_eq!(actual.data, "2");
        assert_eq!(calls.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn does_not_cache_unsuccessful_response() {
        let runtime = AvatarModerationRuntime::new();
        let calls = Arc::new(AtomicUsize::new(0));

        for _ in 0..2 {
            let calls = Arc::clone(&calls);
            runtime
                .resolve(runtime.cache_key(&scope(7)), move || async move {
                    calls.fetch_add(1, Ordering::SeqCst);
                    Ok(response(500, "failure"))
                })
                .await
                .unwrap();
        }

        assert_eq!(calls.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn concurrent_queries_share_one_loader() {
        let runtime = AvatarModerationRuntime::new();
        let calls = Arc::new(AtomicUsize::new(0));
        let release = Arc::new(Notify::new());
        let first_runtime = runtime.clone();
        let first_calls = Arc::clone(&calls);
        let first_release = Arc::clone(&release);
        let first = tokio::spawn(async move {
            first_runtime
                .resolve(first_runtime.cache_key(&scope(7)), move || async move {
                    first_calls.fetch_add(1, Ordering::SeqCst);
                    first_release.notified().await;
                    Ok(response(200, "first"))
                })
                .await
        });

        while calls.load(Ordering::SeqCst) == 0 {
            tokio::task::yield_now().await;
        }
        let second_runtime = runtime.clone();
        let second_calls = Arc::clone(&calls);
        let second = tokio::spawn(async move {
            second_runtime
                .resolve(second_runtime.cache_key(&scope(7)), move || async move {
                    second_calls.fetch_add(1, Ordering::SeqCst);
                    Ok(response(200, "second"))
                })
                .await
        });
        tokio::task::yield_now().await;
        release.notify_waiters();

        assert_eq!(first.await.unwrap().unwrap().data, "first");
        assert_eq!(second.await.unwrap().unwrap().data, "first");
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn separates_auth_generations() {
        let runtime = AvatarModerationRuntime::new();
        let calls = Arc::new(AtomicUsize::new(0));

        for generation in [7, 8] {
            let calls = Arc::clone(&calls);
            runtime
                .resolve(runtime.cache_key(&scope(generation)), move || async move {
                    calls.fetch_add(1, Ordering::SeqCst);
                    Ok(response(200, "ok"))
                })
                .await
                .unwrap();
        }

        assert_eq!(calls.load(Ordering::SeqCst), 2);
    }

    #[derive(Default)]
    struct RecordingAvatarRemote {
        requests: std::sync::Mutex<Vec<String>>,
    }

    impl crate::avatars::AvatarRemote for RecordingAvatarRemote {
        fn moderations<'a>(
            &'a self,
            endpoint: &'a str,
            _command: &'a str,
            _detail: &'a str,
        ) -> crate::avatars::AvatarRemoteFuture<'a, VrchatResponse> {
            self.requests
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .push(endpoint.to_string());
            Box::pin(async { Ok(response(200, "main")) })
        }

        fn my_avatar_page<'a>(
            &'a self,
            _endpoint: &'a str,
            _page_size: i32,
            _offset: i32,
        ) -> crate::avatars::AvatarRemoteFuture<'a, Vec<serde_json::Value>> {
            Box::pin(async { Ok(Vec::new()) })
        }

        fn mutate<'a>(
            &'a self,
            _endpoint: &'a str,
            _command: &'a str,
            _detail: &'a str,
            _mutation: crate::avatars::AvatarRemoteMutation,
        ) -> crate::avatars::AvatarRemoteFuture<'a, VrchatResponse> {
            Box::pin(async { Ok(response(200, "mutated")) })
        }
    }

    #[derive(Default)]
    struct RecordingActing {
        requests: std::sync::Mutex<Vec<(String, String)>>,
    }

    impl crate::accounts::ActingAccountClient for RecordingActing {
        fn send<'a>(
            &'a self,
            acting_user_id: &'a vrcx_0_core::OwnerId,
            request: vrcx_0_contracts::vrchat_api::VrchatRequest,
            _scope: VrchatScope,
        ) -> crate::accounts::ActingAccountFuture<'a> {
            self.requests
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .push((
                    acting_user_id.as_str().to_string(),
                    request.path.unwrap_or_default(),
                ));
            Box::pin(async { Ok(response(200, "acting")) })
        }

        fn endpoint(
            &self,
            _acting_user_id: &vrcx_0_core::OwnerId,
        ) -> vrcx_0_application_core::Result<String> {
            Ok("https://api.other.test/api/1".into())
        }
    }

    #[tokio::test]
    async fn acting_identity_reads_the_owners_list_with_the_isolated_client() {
        let runtime = AvatarModerationRuntime::new();
        let remote = RecordingAvatarRemote::default();
        let acting = RecordingActing::default();
        let auth_scope = RuntimeAuthScope::new();
        auth_scope.set("usr_self", "https://api.example.test/api/1");
        let owner = vrcx_0_core::OwnerId::new("usr_other");

        let result = get_avatar_moderations(
            &runtime,
            AvatarModerationDeps::new(&remote, &auth_scope).with_acting(ActingRequest {
                client: &acting,
                owner: &owner,
            }),
            "app__vrchat_avatar_moderations_get",
            "Getting avatar moderations.",
        )
        .await
        .unwrap();

        // 动作身份绝不能落到会话账号（也就不会碰主会话缓存）。
        assert_eq!(result.data, "acting");
        assert!(remote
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
        assert_eq!(requests[0].1, "auth/user/avatarmoderations");
    }

    #[tokio::test]
    async fn missing_identity_still_reads_the_main_session() {
        let runtime = AvatarModerationRuntime::new();
        let remote = RecordingAvatarRemote::default();
        let auth_scope = RuntimeAuthScope::new();
        auth_scope.set("usr_self", "https://api.example.test/api/1");

        let result = get_avatar_moderations(
            &runtime,
            AvatarModerationDeps::new(&remote, &auth_scope),
            "app__vrchat_avatar_moderations_get",
            "Getting avatar moderations.",
        )
        .await
        .unwrap();

        assert_eq!(result.data, "main");
        assert_eq!(
            remote
                .requests
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .len(),
            1
        );
    }
}
