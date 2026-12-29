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

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};

use vrcx_0_application_core::{ConfigStore, Result, RuntimeAuthScope};
use vrcx_0_application_realtime::RealtimeHostRuntime;
use vrcx_0_contracts::vrchat_api::{VrchatRequest, VrchatResponse, VrchatScope};
use vrcx_0_core::OwnerId;

pub use avatars::AvatarListByUserQuery;

use super::VrchatApiRuntime;
use crate::accounts::{acting_target, ActingAccountClient};
use crate::media::MediaUploadPreprocessor;
use crate::social::{PrintFavoritesStore, ProfileBioStore, UserNoteStore};

#[derive(Clone)]
pub struct VrchatRemoteFacade {
    api: VrchatApiRuntime,
    media_upload: Arc<dyn MediaUploadPreprocessor>,
    prints: Arc<dyn PrintFavoritesStore>,
    profile_bio: Arc<dyn ProfileBioStore>,
    user_notes: Arc<dyn UserNoteStore>,
    realtime: Arc<RealtimeHostRuntime>,
    auth_scope: RuntimeAuthScope,
    acting: Arc<dyn ActingAccountClient>,
    /// 配置存储（免费商店失败列表等旧版配置键）；宿主未装配时相关命令明确报错。
    config: Option<Arc<dyn ConfigStore>>,
    /// 免费商店物品的会话内去重（旧版 `shownFreeListingIds`）：键 = 账号 id。
    ///
    /// 旧版是进程内 Set，重启后会重新提示；这里保持同样的口径，
    /// 但按账号分桶以适配多账号（同进程内不同账号互不影响）。
    shown_free_listing_ids: Arc<Mutex<HashMap<String, HashSet<String>>>>,
}

impl VrchatRemoteFacade {
    pub fn new(
        api: VrchatApiRuntime,
        media_upload: Arc<dyn MediaUploadPreprocessor>,
        prints: Arc<dyn PrintFavoritesStore>,
        profile_bio: Arc<dyn ProfileBioStore>,
        user_notes: Arc<dyn UserNoteStore>,
        realtime: Arc<RealtimeHostRuntime>,
        auth_scope: RuntimeAuthScope,
        acting: Arc<dyn ActingAccountClient>,
    ) -> Self {
        Self {
            api,
            media_upload,
            prints,
            profile_bio,
            user_notes,
            realtime,
            auth_scope,
            acting,
            config: None,
            shown_free_listing_ids: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// 装配配置存储端口（免费商店检查 / 失败列表持久化）。
    pub fn with_config_store(mut self, config: Arc<dyn ConfigStore>) -> Self {
        self.config = Some(config);
        self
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

    use vrcx_0_application_core::{
        ConfigStore, MemoryConfigStore, RemoteMutationGate, RuntimeAuthScope,
    };
    use vrcx_0_application_realtime::test_support::{runtime_with_active_session, TestDir};
    use vrcx_0_contracts::vrchat_api::{VrchatRequest, VrchatScope};
    use vrcx_0_contracts::VrchatResponse;
    use vrcx_0_core::OwnerId;

    use crate::accounts::{ActingAccountClient, ActingAccountFuture};
    use crate::media::MediaUploadPreprocessor;
    use crate::remote::{
        MediaAssetUploadRequest, VrchatApiFuture, VrchatApiPort, VrchatApiRuntime,
    };
    use crate::social::{PrintFavoritesStore, ProfileBioRecord, ProfileBioStore, UserNoteStore};
    use vrcx_0_contracts::memos::UserNoteOutput;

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

    struct StubApiPort {
        requests: Mutex<Vec<VrchatRequest>>,
        handler: Box<dyn Fn(&VrchatRequest) -> VrchatResponse + Send + Sync>,
    }

    impl VrchatApiPort for StubApiPort {
        fn execute(
            &self,
            _command: String,
            _detail: String,
            input: VrchatRequest,
            _scope: VrchatScope,
        ) -> VrchatApiFuture<'_> {
            self.requests.lock().unwrap().push(input.clone());
            let response = (self.handler)(&input);
            Box::pin(async move { Ok(response) })
        }
    }

    struct StubActing {
        requests: Mutex<Vec<(String, VrchatRequest)>>,
        handler: Box<dyn Fn(&VrchatRequest) -> VrchatResponse + Send + Sync>,
    }

    impl ActingAccountClient for StubActing {
        fn send<'a>(
            &'a self,
            acting_user_id: &'a OwnerId,
            request: VrchatRequest,
            _scope: VrchatScope,
        ) -> ActingAccountFuture<'a> {
            self.requests
                .lock()
                .unwrap()
                .push((acting_user_id.as_str().to_string(), request.clone()));
            let response = (self.handler)(&request);
            Box::pin(async move { Ok(response) })
        }

        fn endpoint(&self, _acting_user_id: &OwnerId) -> vrcx_0_application_core::Result<String> {
            Ok("https://api.example.test/api/1".into())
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

    /// 按 owner 分表的打印收藏（验证 acting 读到的是副号自己的行）。
    struct PerUserPrintFavorites {
        users: Vec<(&'static str, &'static [&'static str])>,
        reads: Mutex<Vec<String>>,
    }

    impl PerUserPrintFavorites {
        fn new(users: Vec<(&'static str, &'static [&'static str])>) -> Self {
            Self {
                users,
                reads: Mutex::new(Vec::new()),
            }
        }
    }

    impl PrintFavoritesStore for PerUserPrintFavorites {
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
            user_id: &str,
        ) -> vrcx_0_application_core::Result<Option<serde_json::Value>> {
            self.reads.lock().unwrap().push(user_id.to_string());
            Ok(self
                .users
                .iter()
                .find(|(owner, _)| *owner == user_id)
                .map(|(_, ids)| serde_json::json!(ids)))
        }
        fn write_favorite_ids(
            &self,
            _user_id: &str,
            _ids: &serde_json::Value,
        ) -> vrcx_0_application_core::Result<()> {
            Ok(())
        }
    }

    struct EmptyUserNotes;

    impl UserNoteStore for EmptyUserNotes {
        fn list(&self, _owner: &OwnerId) -> vrcx_0_application_core::Result<Vec<UserNoteOutput>> {
            Ok(Vec::new())
        }
        fn sync(
            &self,
            _owner: &OwnerId,
            _remote: &[UserNoteOutput],
            _removed: &[UserNoteOutput],
        ) -> vrcx_0_application_core::Result<()> {
            Ok(())
        }
        fn save(
            &self,
            _owner: &OwnerId,
            _note: &UserNoteOutput,
        ) -> vrcx_0_application_core::Result<()> {
            Ok(())
        }
    }

    struct EmptyProfileBio;

    impl ProfileBioStore for EmptyProfileBio {
        fn checked_user_ids(
            &self,
            _owner: &OwnerId,
            _checked_since: &str,
        ) -> vrcx_0_application_core::Result<std::collections::HashSet<String>> {
            Ok(std::collections::HashSet::new())
        }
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
        fixture_with_prints(name, Arc::new(EmptyPrintFavorites))
    }

    fn fixture_with_prints(name: &str, prints: Arc<dyn PrintFavoritesStore>) -> Fixture {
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
            prints,
            Arc::new(EmptyProfileBio),
            Arc::new(EmptyUserNotes),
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

    fn fixture_with_stub(
        name: &str,
        handler: impl Fn(&VrchatRequest) -> VrchatResponse + Send + Sync + 'static,
        config: Arc<MemoryConfigStore>,
    ) -> (TestDir, VrchatRemoteFacade, Arc<StubApiPort>) {
        let (dir, runtime, _) = runtime_with_active_session(name).expect("realtime test runtime");
        let auth_scope = RuntimeAuthScope::new();
        auth_scope.set("usr_main", "https://api.vrchat.cloud/api/1");
        let port = Arc::new(StubApiPort {
            requests: Mutex::new(Vec::new()),
            handler: Box::new(handler),
        });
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
            Arc::new(EmptyUserNotes),
            Arc::clone(runtime.runtime()),
            auth_scope,
            acting,
        )
        .with_config_store(config);
        (dir, facade, port)
    }

    fn fixture_with_acting_stub(
        name: &str,
        handler: impl Fn(&VrchatRequest) -> VrchatResponse + Send + Sync + 'static,
        config: Arc<MemoryConfigStore>,
    ) -> (
        TestDir,
        VrchatRemoteFacade,
        Arc<RecordingApiPort>,
        Arc<StubActing>,
    ) {
        let (dir, runtime, _) = runtime_with_active_session(name).expect("realtime test runtime");
        let auth_scope = RuntimeAuthScope::new();
        auth_scope.set("usr_main", "https://api.vrchat.cloud/api/1");
        let port = Arc::new(RecordingApiPort::default());
        let acting = Arc::new(StubActing {
            requests: Mutex::new(Vec::new()),
            handler: Box::new(handler),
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
            Arc::new(EmptyUserNotes),
            Arc::clone(runtime.runtime()),
            auth_scope,
            acting.clone(),
        )
        .with_config_store(config);
        (dir, facade, port, acting)
    }

    #[tokio::test]
    async fn free_store_check_fetches_shelves_purchases_and_persisted_failures() {
        let config = Arc::new(MemoryConfigStore::default());
        config
            .set_json(
                "VRCX_failedFreeListingIds_usr_main",
                &serde_json::json!(["prod_failed"]),
            )
            .unwrap();
        let handler = |request: &VrchatRequest| -> VrchatResponse {
            let path = request.path.as_deref().unwrap_or_default();
            let data = match path {
                "economy/store/shelves" => serde_json::json!([{
                    "id": "shl_1",
                    "listings": [
                        {
                            "id": "prod_free",
                            "active": true,
                            "priceTokens": 0,
                            "vrcPlusDiscountPrice": null,
                            "productIds": []
                        },
                        {
                            "id": "prod_owned",
                            "active": true,
                            "priceTokens": 0,
                            "productIds": []
                        },
                        {
                            "id": "prod_failed",
                            "active": true,
                            "priceTokens": 0,
                            "productIds": []
                        },
                        {
                            "id": "prod_paid",
                            "active": true,
                            "priceTokens": 10,
                            "productIds": []
                        }
                    ]
                }])
                .to_string(),
                "economy/purchases" => serde_json::json!([{
                    "purchaseActive": true,
                    "buyerId": "usr_main",
                    "listingId": "prod_owned",
                    "products": []
                }])
                .to_string(),
                _ if path.starts_with("profile/") => serde_json::json!({
                    "id": "usr_main",
                    "tags": ["system_supporter"]
                })
                .to_string(),
                _ => "{}".to_string(),
            };
            VrchatResponse { status: 200, data }
        };
        let (_dir, facade, port) =
            fixture_with_stub("facade-free-store-check", handler, Arc::clone(&config));

        let first = facade.free_store_listings_check(None).await.unwrap();
        assert_eq!(first.owner_user_id.as_str(), "usr_main");
        assert!(first.vrc_plus);
        assert_eq!(first.listings.len(), 1);
        assert_eq!(
            first.listings[0].get("id").and_then(|id| id.as_str()),
            Some("prod_free")
        );

        // 3 个货架请求 + 1 页 purchases + 1 次 VRC+ profile。
        let requests = port.requests.lock().unwrap();
        assert_eq!(requests.len(), 5);
        assert_eq!(
            requests
                .iter()
                .filter(|request| request.path.as_deref() == Some("economy/store/shelves"))
                .count(),
            3
        );
        assert!(requests.iter().any(|request| {
            request.path.as_deref() == Some("economy/purchases")
                && request
                    .query_params
                    .as_ref()
                    .and_then(|params| params.get("buyerId"))
                    == Some(&serde_json::json!("usr_main"))
        }));
        drop(requests);

        // 失败列表按旧版配置键持久化（去重 + 忽略空 id）。
        let added = facade
            .add_free_store_listing_failures(
                vec!["prod_free".into(), "prod_extra".into(), " ".into()],
                None,
            )
            .unwrap();
        assert_eq!(added, 2);
        assert_eq!(
            config
                .get_json("VRCX_failedFreeListingIds_usr_main", serde_json::json!([]))
                .unwrap(),
            serde_json::json!(["prod_failed", "prod_free", "prod_extra"])
        );

        // 会话内去重：同一进程里第二次检查不会重复返回。
        let second = facade.free_store_listings_check(None).await.unwrap();
        assert!(second.listings.is_empty());
    }

    #[tokio::test]
    async fn free_store_check_with_acting_identity_uses_the_isolated_client_and_owner_keys() {
        let config = Arc::new(MemoryConfigStore::default());
        config
            .set_json(
                "VRCX_failedFreeListingIds_usr_other",
                &serde_json::json!(["prod_blocked"]),
            )
            .unwrap();
        let handler = |request: &VrchatRequest| -> VrchatResponse {
            let path = request.path.as_deref().unwrap_or_default();
            let data = match path {
                "economy/store/shelves" => serde_json::json!([{
                    "id": "shl_other",
                    "listings": [
                        {
                            "id": "prod_free_other",
                            "active": true,
                            "priceTokens": 0,
                            "vrcPlusDiscountPrice": null,
                            "productIds": []
                        },
                        {
                            "id": "prod_blocked",
                            "active": true,
                            "priceTokens": 0,
                            "productIds": []
                        },
                        {
                            "id": "prod_owned_other",
                            "active": true,
                            "priceTokens": 0,
                            "productIds": []
                        }
                    ]
                }])
                .to_string(),
                "economy/purchases" => serde_json::json!([{
                    "purchaseActive": true,
                    "buyerId": "usr_other",
                    "listingId": "prod_owned_other",
                    "products": []
                }])
                .to_string(),
                _ if path.starts_with("profile/") => serde_json::json!({
                    "id": "usr_other",
                    "tags": []
                })
                .to_string(),
                _ => "{}".to_string(),
            };
            VrchatResponse { status: 200, data }
        };
        let (_dir, facade, port, acting) = fixture_with_acting_stub(
            "facade-free-store-check-acting",
            handler,
            Arc::clone(&config),
        );
        let owner = OwnerId::new("usr_other");

        let output = facade
            .free_store_listings_check(Some(&owner))
            .await
            .unwrap();
        assert_eq!(output.owner_user_id.as_str(), "usr_other");
        assert!(!output.vrc_plus);
        assert_eq!(output.listings.len(), 1);
        assert_eq!(
            output.listings[0].get("id").and_then(|id| id.as_str()),
            Some("prod_free_other")
        );

        // 主会话零请求；全部走副账号隔离客户端，且 buyerId 锁定为副账号。
        assert!(port.requests.lock().unwrap().is_empty());
        let requests = acting.requests.lock().unwrap();
        assert_eq!(requests.len(), 5);
        assert!(requests
            .iter()
            .all(|(acting_id, _)| acting_id == "usr_other"));
        assert!(requests.iter().any(|(_, request)| {
            request.path.as_deref() == Some("economy/purchases")
                && request
                    .query_params
                    .as_ref()
                    .and_then(|params| params.get("buyerId"))
                    == Some(&serde_json::json!("usr_other"))
        }));
        drop(requests);

        // 失败列表写到副账号自己的旧版配置键。
        facade
            .add_free_store_listing_failures(vec!["prod_free_other".into()], Some(&owner))
            .unwrap();
        assert_eq!(
            config
                .get_json("VRCX_failedFreeListingIds_usr_other", serde_json::json!([]))
                .unwrap(),
            serde_json::json!(["prod_blocked", "prod_free_other"])
        );
        assert_eq!(
            config
                .get_json("VRCX_failedFreeListingIds_usr_main", serde_json::json!([]))
                .unwrap(),
            serde_json::json!([])
        );
    }

    #[tokio::test]
    async fn calendar_discover_with_acting_identity_uses_the_isolated_client() {
        let fixture = fixture("facade-calendar-discover-acting");
        let owner = OwnerId::new("usr_other");
        fixture
            .facade
            .discover_calendars(Default::default(), Some(&owner))
            .await
            .unwrap();
        // 缺省身份仍然走主会话（零回归）。
        fixture
            .facade
            .discover_calendars(Default::default(), None)
            .await
            .unwrap();

        assert_eq!(fixture.port.requests.lock().unwrap().len(), 1);
        let requests = fixture.acting.requests.lock().unwrap();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].0, "usr_other");
        assert_eq!(requests[0].1.path.as_deref(), Some("calendar/discover"));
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
    async fn store_shelves_with_acting_identity_uses_the_isolated_client() {
        let fixture = fixture("facade-store-shelves-acting");
        let owner = OwnerId::new("usr_other");
        fixture
            .facade
            .store_shelves("esto_1".into(), Some(&owner))
            .await
            .unwrap();
        // 缺省身份仍然走主会话（零回归）。
        fixture
            .facade
            .store_shelves("esto_1".into(), None)
            .await
            .unwrap();

        assert_eq!(fixture.port.requests.lock().unwrap().len(), 1);
        let requests = fixture.acting.requests.lock().unwrap();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].0, "usr_other");
        assert_eq!(requests[0].1.path.as_deref(), Some("economy/store/shelves"));
    }

    #[tokio::test]
    async fn purchase_listing_with_acting_identity_uses_the_isolated_client() {
        let fixture = fixture("facade-purchase-listing-acting");
        let owner = OwnerId::new("usr_other");
        fixture
            .facade
            .purchase_listing("prod_1".into(), 0, 1, Some(&owner))
            .await
            .unwrap();
        fixture
            .facade
            .purchase_listing("prod_1".into(), 0, 1, None)
            .await
            .unwrap();

        assert_eq!(fixture.port.requests.lock().unwrap().len(), 1);
        let requests = fixture.acting.requests.lock().unwrap();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].0, "usr_other");
        assert_eq!(
            requests[0].1.path.as_deref(),
            Some("economy/purchase/listing")
        );
        assert_eq!(requests[0].1.method.as_deref(), Some("POST"));
    }

    #[tokio::test]
    async fn acting_purchases_and_balance_lock_the_owner_identity() {
        let fixture = fixture("facade-store-account-data-acting");
        let owner = OwnerId::new("usr_other");

        fixture
            .facade
            .economy_purchases("usr_main".into(), 50, 0, Some(&owner))
            .await
            .unwrap();
        fixture
            .facade
            .economy_balance("usr_main".into(), Some(&owner))
            .await
            .unwrap();

        assert!(fixture.port.requests.lock().unwrap().is_empty());
        let requests = fixture.acting.requests.lock().unwrap();
        assert_eq!(requests.len(), 2);
        assert_eq!(requests[0].0, "usr_other");
        assert_eq!(
            requests[0]
                .1
                .query_params
                .as_ref()
                .and_then(|params| params.get("buyerId")),
            Some(&serde_json::json!("usr_other"))
        );
        assert_eq!(
            requests[1].1.path.as_deref(),
            Some("user/usr%5Fother/economy/balance")
        );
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

    #[tokio::test]
    async fn media_asset_upload_with_acting_identity_uses_the_isolated_client() {
        let fixture = fixture("facade-asset-upload-acting");
        let owner = OwnerId::new("usr_other");
        fixture
            .facade
            .upload_media_asset(MediaAssetUploadRequest::Gallery {
                image_data: "base64".into(),
                acting_user_id: Some(owner.clone()),
            })
            .await
            .unwrap();
        // 缺省身份仍然走主会话（零回归）。
        fixture
            .facade
            .upload_media_asset(MediaAssetUploadRequest::Gallery {
                image_data: "base64".into(),
                acting_user_id: None,
            })
            .await
            .unwrap();

        assert_eq!(fixture.port.requests.lock().unwrap().len(), 1);
        let requests = fixture.acting.requests.lock().unwrap();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].0, "usr_other");
        assert_eq!(requests[0].1.path.as_deref(), Some("file/image"));
    }

    #[tokio::test]
    async fn prints_with_acting_identity_uses_the_isolated_client() {
        let fixture = fixture("facade-prints-acting");
        let owner = OwnerId::new("usr_other");
        fixture
            .facade
            .prints("usr_main".into(), 10, Some(&owner))
            .await
            .unwrap();
        // 缺省身份仍然走主会话（零回归）。
        fixture
            .facade
            .prints("usr_main".into(), 10, None)
            .await
            .unwrap();

        assert_eq!(fixture.port.requests.lock().unwrap().len(), 1);
        let requests = fixture.acting.requests.lock().unwrap();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].0, "usr_other");
        assert!(requests[0]
            .1
            .path
            .as_deref()
            .unwrap_or_default()
            .contains("prints"));
    }

    #[tokio::test]
    async fn user_inventory_item_with_acting_identity_uses_the_isolated_client() {
        let fixture = fixture("facade-inventory-item-acting");
        let owner = OwnerId::new("usr_other");
        fixture
            .facade
            .user_inventory_item("usr_other".into(), "inv_item".into(), Some(&owner))
            .await
            .unwrap();

        assert!(fixture.port.requests.lock().unwrap().is_empty());
        let requests = fixture.acting.requests.lock().unwrap();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].0, "usr_other");
    }

    #[tokio::test]
    async fn delete_print_checks_the_acting_favorites_and_uses_the_isolated_client() {
        let store = Arc::new(PerUserPrintFavorites::new(vec![
            ("usr_main", &["prnt_fav"][..]),
            ("usr_other", &[][..]),
        ]));
        let fixture = fixture_with_prints("facade-delete-print-acting", store.clone());
        let owner = OwnerId::new("usr_other");

        // 主号收藏了该打印：主会话删除必须被拦住。
        let blocked = fixture.facade.delete_print("prnt_fav".into(), None).await;
        assert!(blocked.is_err());
        assert!(fixture.acting.requests.lock().unwrap().is_empty());

        // 副号没收藏：以副号身份可以删除，且请求走隔离客户端。
        fixture
            .facade
            .delete_print("prnt_fav".into(), Some(&owner))
            .await
            .unwrap();
        assert!(fixture.port.requests.lock().unwrap().is_empty());
        let requests = fixture.acting.requests.lock().unwrap();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].0, "usr_other");
    }

    #[tokio::test]
    async fn print_favorites_are_read_per_acting_owner() {
        let store = Arc::new(PerUserPrintFavorites::new(vec![
            ("usr_main", &["prnt_main"][..]),
            ("usr_other", &["prnt_sub"][..]),
        ]));
        let fixture = fixture_with_prints("facade-print-favorites-acting", store.clone());
        let owner = OwnerId::new("usr_other");
        let same_as_active = OwnerId::new("usr_main");

        let main = fixture.facade.print_favorites(None).unwrap();
        assert_eq!(main.favorite_ids, vec!["prnt_main".to_string()]);

        let acting = fixture.facade.print_favorites(Some(&owner)).unwrap();
        assert_eq!(acting.favorite_ids, vec!["prnt_sub".to_string()]);

        // 指向活跃账号本身 = 主会话（零回归）。
        let active = fixture
            .facade
            .print_favorites(Some(&same_as_active))
            .unwrap();
        assert_eq!(active.favorite_ids, vec!["prnt_main".to_string()]);

        assert_eq!(
            store.reads.lock().unwrap().as_slice(),
            ["usr_main", "usr_other", "usr_main"]
        );
    }

    #[tokio::test]
    async fn info_push_without_acting_identity_stays_on_the_main_session() {
        let fixture = fixture("facade-info-push-main");
        fixture
            .facade
            .info_push(Default::default(), None)
            .await
            .unwrap();
        fixture
            .facade
            .info_push_content("inf_1".into(), Default::default(), None)
            .await
            .unwrap();

        let requests = fixture.port.requests.lock().unwrap();
        assert_eq!(requests.len(), 2);
        assert_eq!(requests[0].path.as_deref(), Some("infoPush"));
        assert_eq!(
            requests[1].path.as_deref(),
            Some("infoPush/inf%5F1/content")
        );
        assert!(fixture.acting.requests.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn info_push_with_acting_identity_uses_the_isolated_client() {
        let fixture = fixture("facade-info-push-acting");
        let owner = OwnerId::new("usr_other");
        fixture
            .facade
            .info_push(Default::default(), Some(&owner))
            .await
            .unwrap();
        fixture
            .facade
            .info_push_content("inf_1".into(), Default::default(), Some(&owner))
            .await
            .unwrap();

        assert!(fixture.port.requests.lock().unwrap().is_empty());
        let requests = fixture.acting.requests.lock().unwrap();
        assert_eq!(requests.len(), 2);
        assert_eq!(requests[0].0, "usr_other");
        assert_eq!(requests[0].1.path.as_deref(), Some("infoPush"));
        assert_eq!(requests[1].0, "usr_other");
    }

    #[tokio::test]
    async fn instance_announce_with_acting_identity_uses_the_isolated_client() {
        use vrcx_0_contracts::vrchat_requests::InstanceAnnouncementRequest;

        let fixture = fixture("facade-instance-announce-acting");
        let owner = OwnerId::new("usr_other");
        let params = InstanceAnnouncementRequest {
            title: None,
            message: "hello".into(),
            image_id: None,
            image_version: None,
        };
        fixture
            .facade
            .instance_announce(
                "wrld_1:12345~hidden(usr_main)".into(),
                params.clone(),
                Some(&owner),
            )
            .await
            .unwrap();
        // 缺省身份仍然走主会话（零回归）。
        fixture
            .facade
            .instance_announce("wrld_1:12345~hidden(usr_main)".into(), params, None)
            .await
            .unwrap();

        assert_eq!(fixture.port.requests.lock().unwrap().len(), 1);
        let requests = fixture.acting.requests.lock().unwrap();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].0, "usr_other");
        assert_eq!(requests[0].1.method.as_deref(), Some("POST"));
        assert_eq!(
            requests[0].1.path.as_deref(),
            Some("instances/wrld_1:12345~hidden(usr_main)/announce")
        );
    }

    #[tokio::test]
    async fn user_report_with_acting_identity_uses_the_isolated_client() {
        let fixture = fixture("facade-user-report-acting");
        let owner = OwnerId::new("usr_other");
        fixture
            .facade
            .report_user(
                "usr_target".into(),
                "behavior".into(),
                "harassment".into(),
                "details".into(),
                Some(&owner),
            )
            .await
            .unwrap();
        // 缺省身份仍然走主会话（零回归）。
        fixture
            .facade
            .report_user(
                "usr_target".into(),
                "behavior".into(),
                "harassment".into(),
                "details".into(),
                None,
            )
            .await
            .unwrap();

        assert_eq!(fixture.port.requests.lock().unwrap().len(), 1);
        let requests = fixture.acting.requests.lock().unwrap();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].0, "usr_other");
        assert_eq!(requests[0].1.method.as_deref(), Some("POST"));
        assert_eq!(requests[0].1.path.as_deref(), Some("moderationReports"));
    }

    #[tokio::test]
    async fn moderation_reports_with_acting_identity_queries_the_acting_owner() {
        let fixture = fixture("facade-moderation-reports-acting");
        let owner = OwnerId::new("usr_other");
        // 动作身份下调用方传的 currentUserId 被忽略（聚焦副号 = 副号的举报记录）。
        fixture
            .facade
            .moderation_reports("usr_main".into(), 0, false, None, Some(&owner))
            .await
            .unwrap();
        // 缺省身份仍然用调用方传的 currentUserId + 主会话（零回归）。
        fixture
            .facade
            .moderation_reports("usr_main".into(), 0, false, None, None)
            .await
            .unwrap();

        let main_requests = fixture.port.requests.lock().unwrap();
        assert_eq!(main_requests.len(), 1);
        assert_eq!(
            main_requests[0]
                .query_params
                .as_ref()
                .and_then(|params| params.get("reportingUserId"))
                .and_then(|value| value.as_str()),
            Some("usr_main")
        );

        let requests = fixture.acting.requests.lock().unwrap();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].0, "usr_other");
        assert_eq!(requests[0].1.path.as_deref(), Some("moderationReports"));
        assert_eq!(
            requests[0]
                .1
                .query_params
                .as_ref()
                .and_then(|params| params.get("reportingUserId"))
                .and_then(|value| value.as_str()),
            Some("usr_other")
        );
    }
}
