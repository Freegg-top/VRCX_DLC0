mod auth;
mod avatars;
mod economy;
mod favorites;
mod instances;
mod media;
mod notifications;
mod search;
mod tools;
mod users;

use std::sync::Arc;

use vrcx_0_application_core::{Result, RuntimeAuthScope};
use vrcx_0_application_realtime::RealtimeHostRuntime;
use vrcx_0_contracts::vrchat_api::{VrchatRequest, VrchatResponse, VrchatScope};
use vrcx_0_core::OwnerId;

pub use avatars::AvatarListByUserQuery;

use super::VrchatApiRuntime;
use crate::accounts::{acting_target, ActingAccountClient};
use crate::media::MediaUploadPreprocessor;
use crate::social::{PrintFavoritesStore, ProfileBioStore};

#[derive(Clone)]
pub struct VrchatRemoteFacade {
    api: VrchatApiRuntime,
    media_upload: Arc<dyn MediaUploadPreprocessor>,
    prints: Arc<dyn PrintFavoritesStore>,
    profile_bio: Arc<dyn ProfileBioStore>,
    realtime: Arc<RealtimeHostRuntime>,
    auth_scope: RuntimeAuthScope,
    acting: Arc<dyn ActingAccountClient>,
}

impl VrchatRemoteFacade {
    pub fn new(
        api: VrchatApiRuntime,
        media_upload: Arc<dyn MediaUploadPreprocessor>,
        prints: Arc<dyn PrintFavoritesStore>,
        profile_bio: Arc<dyn ProfileBioStore>,
        realtime: Arc<RealtimeHostRuntime>,
        auth_scope: RuntimeAuthScope,
        acting: Arc<dyn ActingAccountClient>,
    ) -> Self {
        Self {
            api,
            media_upload,
            prints,
            profile_bio,
            realtime,
            auth_scope,
            acting,
        }
    }

    async fn execute(
        &self,
        command: &str,
        detail: impl Into<String>,
        request: VrchatRequest,
        scope: VrchatScope,
    ) -> Result<VrchatResponse> {
        self.api.execute(command, detail, request, scope).await
    }

    /// 按动作身份执行：缺省 / 与活跃账号相同 → 主会话（零回归）；
    /// 其他已保存账号 → 该账号的隔离客户端。
    async fn execute_as(
        &self,
        command: &str,
        detail: impl Into<String>,
        request: VrchatRequest,
        scope: VrchatScope,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<VrchatResponse> {
        let active_user_id = self.auth_scope.snapshot().current_user_id;
        match acting_target(acting_user_id, &active_user_id) {
            Some(owner) => self.acting.send(owner, request, scope).await,
            None => self.execute(command, detail, request, scope).await,
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use vrcx_0_application_core::{RemoteMutationGate, RuntimeAuthScope};
    use vrcx_0_application_realtime::test_support::{runtime_with_active_session, TestDir};
    use vrcx_0_contracts::vrchat_api::{VrchatRequest, VrchatScope};
    use vrcx_0_contracts::VrchatResponse;
    use vrcx_0_core::OwnerId;

    use crate::accounts::{ActingAccountClient, ActingAccountFuture};
    use crate::media::MediaUploadPreprocessor;
    use crate::remote::{VrchatApiFuture, VrchatApiPort, VrchatApiRuntime};
    use crate::social::{PrintFavoritesStore, ProfileBioRecord, ProfileBioStore};

    use super::VrchatRemoteFacade;

    #[derive(Default)]
    struct RecordingApiPort {
        requests: Mutex<Vec<VrchatRequest>>,
    }

    impl VrchatApiPort for RecordingApiPort {
        fn execute(
            &self,
            _command: String,
            _detail: String,
            input: VrchatRequest,
            _scope: VrchatScope,
        ) -> VrchatApiFuture<'_> {
            self.requests.lock().unwrap().push(input);
            Box::pin(async {
                Ok(VrchatResponse {
                    status: 200,
                    data: "{}".into(),
                })
            })
        }
    }

    struct FakeActing {
        requests: Mutex<Vec<(String, VrchatRequest)>>,
    }

    impl ActingAccountClient for FakeActing {
        fn send<'a>(
            &'a self,
            acting_user_id: &'a OwnerId,
            request: VrchatRequest,
            _scope: VrchatScope,
        ) -> ActingAccountFuture<'a> {
            self.requests
                .lock()
                .unwrap()
                .push((acting_user_id.as_str().to_string(), request));
            Box::pin(async {
                Ok(VrchatResponse {
                    status: 200,
                    data: "{}".into(),
                })
            })
        }

        fn endpoint(&self, _acting_user_id: &OwnerId) -> vrcx_0_application_core::Result<String> {
            Ok("https://api.example.test/api/1".into())
        }
    }

    struct PassthroughMediaUpload;

    impl MediaUploadPreprocessor for PassthroughMediaUpload {
        fn prepare(&self, input: VrchatRequest) -> vrcx_0_application_core::Result<VrchatRequest> {
            Ok(input)
        }
    }

    struct EmptyPrintFavorites;

    impl PrintFavoritesStore for EmptyPrintFavorites {
        fn auto_delete_enabled(&self) -> vrcx_0_application_core::Result<bool> {
            Ok(false)
        }
        fn auto_delete_limit(&self) -> vrcx_0_application_core::Result<String> {
            Ok("60".into())
        }
        fn legacy_favorite_ids(&self) -> vrcx_0_application_core::Result<serde_json::Value> {
            Ok(serde_json::json!([]))
        }
        fn favorite_ids(
            &self,
            _user_id: &str,
        ) -> vrcx_0_application_core::Result<Option<serde_json::Value>> {
            Ok(None)
        }
        fn write_favorite_ids(
            &self,
            _user_id: &str,
            _ids: &serde_json::Value,
        ) -> vrcx_0_application_core::Result<()> {
            Ok(())
        }
    }

    struct EmptyProfileBio;

    impl ProfileBioStore for EmptyProfileBio {
        fn last_seen(
            &self,
            _owner: &OwnerId,
            _user_id: &str,
        ) -> vrcx_0_application_core::Result<Option<ProfileBioRecord>> {
            Ok(None)
        }
        fn record(
            &self,
            _owner: &OwnerId,
            _user_id: &str,
            _record: &ProfileBioRecord,
        ) -> vrcx_0_application_core::Result<()> {
            Ok(())
        }
        fn mark_checked(
            &self,
            _owner: &OwnerId,
            _user_id: &str,
            _checked_at: &str,
        ) -> vrcx_0_application_core::Result<()> {
            Ok(())
        }
        fn next_stale_friend(
            &self,
            _owner: &OwnerId,
            _checked_before: &str,
        ) -> vrcx_0_application_core::Result<Option<String>> {
            Ok(None)
        }
        fn observe_self_bio(
            &self,
            _owner: &OwnerId,
            _bio: &str,
            _observed_at: &str,
        ) -> vrcx_0_application_core::Result<()> {
            Ok(())
        }
    }

    struct Fixture {
        _dir: TestDir,
        facade: VrchatRemoteFacade,
        port: Arc<RecordingApiPort>,
        acting: Arc<FakeActing>,
    }

    fn fixture(name: &str) -> Fixture {
        let (dir, runtime, _) = runtime_with_active_session(name).expect("realtime test runtime");
        let auth_scope = RuntimeAuthScope::new();
        auth_scope.set("usr_main", "https://api.vrchat.cloud/api/1");
        let port = Arc::new(RecordingApiPort::default());
        let acting = Arc::new(FakeActing {
            requests: Mutex::new(Vec::new()),
        });
        let api = VrchatApiRuntime::new(
            auth_scope.clone(),
            Arc::new(RemoteMutationGate::default()),
            port.clone(),
        );
        let facade = VrchatRemoteFacade::new(
            api,
            Arc::new(PassthroughMediaUpload),
            Arc::new(EmptyPrintFavorites),
            Arc::new(EmptyProfileBio),
            Arc::clone(runtime.runtime()),
            auth_scope,
            acting.clone(),
        );
        Fixture {
            _dir: dir,
            facade,
            port,
            acting,
        }
    }

    #[tokio::test]
    async fn search_without_acting_identity_stays_on_the_main_session() {
        let fixture = fixture("facade-search-main");
        fixture
            .facade
            .search_users(Default::default(), None)
            .await
            .unwrap();

        assert_eq!(fixture.port.requests.lock().unwrap().len(), 1);
        assert!(fixture.acting.requests.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn search_with_acting_identity_uses_the_isolated_client() {
        let fixture = fixture("facade-search-acting");
        let owner = OwnerId::new("usr_other");
        fixture
            .facade
            .search_users(Default::default(), Some(&owner))
            .await
            .unwrap();

        assert!(fixture.port.requests.lock().unwrap().is_empty());
        let requests = fixture.acting.requests.lock().unwrap();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].0, "usr_other");
    }

    #[tokio::test]
    async fn media_with_acting_identity_uses_the_isolated_client() {
        let fixture = fixture("facade-media-acting");
        let owner = OwnerId::new("usr_other");
        fixture
            .facade
            .media_files(Default::default(), Some(&owner))
            .await
            .unwrap();

        assert!(fixture.port.requests.lock().unwrap().is_empty());
        let requests = fixture.acting.requests.lock().unwrap();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].0, "usr_other");
        assert!(requests[0]
            .1
            .path
            .as_deref()
            .unwrap_or_default()
            .contains("file"));
    }
}
