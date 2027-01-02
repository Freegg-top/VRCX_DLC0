//! 多账号阶段②：温备同步的 outbound 适配器。
//!
//! - [`VrchatWarmSyncRemote`]：每个账号现开一个**隔离 Web 客户端**（独立
//!   cookie jar），把该账号 saved credentials 里的 cookie 快照恢复进去，
//!   之后以该账号身份直接拉数据。绝不读写主会话的 cookie 存储。
//! - [`LocalWarmSyncStore`]：把名册差异 / 通知写进该账号自己的 `{prefix}_*`
//!   分表（复用实时链路的 `write_realtime_batch`，历史行为保持一致）。

use std::sync::Arc;

use chrono::Utc;
use vrcx_0_application::accounts::{
    FriendPresenceStateRow, WarmSyncAccount, WarmSyncFetch, WarmSyncFetchKind, WarmSyncFetchResult,
    WarmSyncFriendPresence, WarmSyncFriendRow, WarmSyncFriendState, WarmSyncFriendUpsert,
    WarmSyncNotificationWrite, WarmSyncRemote, WarmSyncSession, WarmSyncSessionFuture,
    WarmSyncStore,
};
use vrcx_0_application_core::{Error, WebClient};
use vrcx_0_contracts::feed_live::FeedLiveEntry;
use vrcx_0_contracts::realtime::{FriendLogDelete, FriendLogUpsert};
use vrcx_0_contracts::vrchat_api::{VrchatRequest, VrchatScope};
use vrcx_0_core::json::RawJson;
use vrcx_0_core::OwnerId;
use vrcx_0_persistence::friends::friend_log_current_list;
use vrcx_0_persistence::notifications::notification_friend_requests_sync;
use vrcx_0_persistence::realtime::{write_realtime_batch, RealtimePersistenceBatch};
use vrcx_0_persistence::DatabaseService;

use crate::Result;

/// 隔离会话：持有自己的 Web 客户端（空 jar + 恢复的账号 cookie）。
pub struct VrchatWarmSyncRemote {
    web: Arc<WebClient>,
}

impl VrchatWarmSyncRemote {
    pub fn new(web: Arc<WebClient>) -> Self {
        Self { web }
    }
}

struct VrchatWarmSyncSession {
    web: WebClient,
    endpoint: String,
}

impl WarmSyncRemote for VrchatWarmSyncRemote {
    fn open_session(&self, account: &WarmSyncAccount) -> Result<Arc<dyn WarmSyncSession>> {
        // 每次同步都从全新的隔离客户端开始：空 jar、不写回主会话 cookie 存储。
        let isolated = self.web.isolated_client().ok_or_else(|| {
            Error::Custom(
                "the current web transport does not support isolated clients, so warm account sync cannot run"
                    .into(),
            )
        })?;
        isolated.clear_cookies();
        isolated.set_cookies(&account.cookies)?;
        Ok(Arc::new(VrchatWarmSyncSession {
            web: isolated,
            endpoint: account.endpoint.clone(),
        }))
    }
}

impl WarmSyncSession for VrchatWarmSyncSession {
    fn fetch<'a>(&'a self, fetch: WarmSyncFetch) -> WarmSyncSessionFuture<'a> {
        Box::pin(async move {
            let request = build_request(&self.endpoint, fetch);
            let (response, retry_after) = self
                .web
                .execute_api_with_retry_after(request, VrchatScope::Vrchat)
                .await?;
            Ok(WarmSyncFetchResult {
                status: response.status,
                body: response.data,
                retry_after_seconds: retry_after,
            })
        })
    }
}

fn build_request(endpoint: &str, fetch: WarmSyncFetch) -> VrchatRequest {
    match fetch.kind {
        WarmSyncFetchKind::Friends => vrcx_0_vrchat_protocol::friends::friends_get_input(
            endpoint.to_string(),
            false,
            fetch.page_size,
            fetch.offset,
        ),
        WarmSyncFetchKind::FriendsOffline => vrcx_0_vrchat_protocol::friends::friends_get_input(
            endpoint.to_string(),
            true,
            fetch.page_size,
            fetch.offset,
        ),
        WarmSyncFetchKind::NotificationsV1 => {
            vrcx_0_vrchat_protocol::notifications::notifications_v1_get_input(
                endpoint.to_string(),
                fetch.page_size,
                fetch.offset,
            )
        }
        WarmSyncFetchKind::NotificationsV2 => {
            vrcx_0_vrchat_protocol::notifications::notifications_v2_get_input(
                endpoint.to_string(),
                fetch.page_size,
                fetch.offset,
            )
        }
        WarmSyncFetchKind::HiddenFriendRequests => {
            vrcx_0_vrchat_protocol::notifications::hidden_friend_requests_get_input(
                endpoint.to_string(),
                fetch.page_size,
                fetch.offset,
            )
        }
        WarmSyncFetchKind::PlayerModerations => {
            vrcx_0_vrchat_protocol::moderation::player_moderations_get_input(endpoint.to_string())
        }
        WarmSyncFetchKind::FavoriteWorlds => {
            vrcx_0_vrchat_protocol::favorites::favorite_worlds_get_input(
                endpoint.to_string(),
                fetch.page_size,
                fetch.offset,
                String::new(),
                String::new(),
                String::new(),
            )
        }
        WarmSyncFetchKind::FavoriteAvatars => {
            vrcx_0_vrchat_protocol::favorites::favorite_avatars_get_input(
                endpoint.to_string(),
                fetch.page_size,
                fetch.offset,
                String::new(),
            )
        }
    }
}

/// 温备同步的本地持久化适配器（只按 owner 写自己的分表）。
pub struct LocalWarmSyncStore {
    db: Arc<DatabaseService>,
    /// 收藏实体缓存（世界缓存是全局的，模型缓存按 user + endpoint 作用域）。
    ///
    /// 精简宿主可以不带缓存：此时收藏摘要写入直接跳过（其余分表照常）。
    world_cache: Option<Arc<vrcx_0_application_core::WorldCache>>,
    avatar_cache: Option<Arc<vrcx_0_application_core::AvatarCache>>,
}

impl LocalWarmSyncStore {
    pub fn new(db: Arc<DatabaseService>) -> Self {
        Self {
            db,
            world_cache: None,
            avatar_cache: None,
        }
    }

    pub fn with_caches(
        mut self,
        world_cache: Arc<vrcx_0_application_core::WorldCache>,
        avatar_cache: Arc<vrcx_0_application_core::AvatarCache>,
    ) -> Self {
        self.world_cache = Some(world_cache);
        self.avatar_cache = Some(avatar_cache);
        self
    }
}

impl WarmSyncStore for LocalWarmSyncStore {
    fn friend_roster(&self, owner_user_id: &str) -> Result<Vec<WarmSyncFriendRow>> {
        Ok(
            friend_log_current_list(&self.db, owner_user_id.to_string())?
                .into_iter()
                .map(|row| WarmSyncFriendRow {
                    user_id: row.user_id,
                    display_name: row.display_name,
                    trust_level: row.trust_level,
                    friend_number: row.friend_number,
                })
                .collect(),
        )
    }

    fn write_friend_roster(
        &self,
        owner_user_id: &str,
        upserts: &[WarmSyncFriendUpsert],
        deletes: &[String],
    ) -> Result<()> {
        if upserts.is_empty() && deletes.is_empty() {
            return Ok(());
        }
        let created_at = Utc::now().to_rfc3339();
        let batch = RealtimePersistenceBatch {
            friend_log_upserts: upserts
                .iter()
                .map(|entry| FriendLogUpsert {
                    target_user_id: entry.user_id.clone(),
                    display_name: entry.display_name.clone(),
                    trust_level: entry.trust_level.clone(),
                    friend_number: entry.friend_number,
                    created_at: created_at.clone(),
                    avatar_url: entry.avatar_url.clone(),
                    // 温备 REST 行提取出的档案子集：非活跃账号好友行离线
                    // 渲染签名 / 头像框 / 横幅 / 特效的唯一来源。
                    profile_json: entry.profile_json.clone(),
                    // 名册同步不强制写历史；改名 / 信任等级变化仍由 upsert 自行记录。
                    force_history: false,
                })
                .collect(),
            friend_log_deletes: deletes
                .iter()
                .map(|user_id| FriendLogDelete {
                    target_user_id: user_id.clone(),
                    created_at: created_at.clone(),
                })
                .collect(),
            ..RealtimePersistenceBatch::default()
        };
        write_realtime_batch(&self.db, &OwnerId::new(owner_user_id), &batch)?;
        Ok(())
    }

    fn friend_presence(&self, owner_user_id: &str) -> Result<Vec<WarmSyncFriendPresence>> {
        Ok(
            vrcx_0_persistence::account_overview::account_friend_presence_states(
                &self.db,
                owner_user_id,
            )?
            .into_iter()
            .map(|row| WarmSyncFriendPresence {
                state: WarmSyncFriendState::from_feed_type(row.state.as_deref()),
                user_id: row.user_id,
                online_since: row.online_since,
                last_location: row.last_location,
            })
            .collect(),
        )
    }

    fn write_friend_presence(&self, owner_user_id: &str, entries: &[FeedLiveEntry]) -> Result<()> {
        if entries.is_empty() {
            return Ok(());
        }
        let batch = RealtimePersistenceBatch {
            feed_entries: entries.to_vec(),
            ..RealtimePersistenceBatch::default()
        };
        write_realtime_batch(&self.db, &OwnerId::new(owner_user_id), &batch)?;
        Ok(())
    }

    fn write_friend_presence_states(
        &self,
        owner_user_id: &str,
        rows: &[FriendPresenceStateRow],
    ) -> Result<()> {
        // 与第二通道连接刷新同一张表、同一份单调写入路径：温备轮不会把
        // 副通道刚写下的新状态盖回旧值。
        Ok(vrcx_0_persistence::realtime::friend_presence_state_upsert(
            &self.db,
            owner_user_id,
            &rows
                .iter()
                .map(
                    |row| vrcx_0_persistence::realtime::FriendPresenceSnapshotRow {
                        user_id: row.user_id.clone(),
                        state: row.state.clone(),
                        location: row.location.clone(),
                        platform: row.platform.clone(),
                        updated_at: row.updated_at.clone(),
                    },
                )
                .collect::<Vec<_>>(),
        )?)
    }

    fn write_notifications(
        &self,
        owner_user_id: &str,
        write: WarmSyncNotificationWrite,
    ) -> Result<()> {
        notification_friend_requests_sync(
            &self.db,
            owner_user_id.to_string(),
            raw_json_values(write.visible_friend_requests),
            write.visible_complete,
            raw_json_values(write.hidden_friend_requests),
            write.hidden_complete,
        )?;
        let batch = RealtimePersistenceBatch {
            notification_v1_upserts: raw_json_values(write.notification_v1_upserts),
            notification_v2_upserts: raw_json_values(write.notification_v2_upserts),
            ..RealtimePersistenceBatch::default()
        };
        write_realtime_batch(&self.db, &OwnerId::new(owner_user_id), &batch)?;
        Ok(())
    }

    fn write_moderation(
        &self,
        owner_user_id: &str,
        rows: Vec<vrcx_0_application::social::RemoteModerationInput>,
    ) -> Result<()> {
        // 与主通道同一条权威快照写入路径：不在快照里的目标会被删除。
        vrcx_0_persistence::local_moderation::local_moderation_sync_snapshot(
            &self.db,
            OwnerId::new(owner_user_id),
            rows,
        )?;
        Ok(())
    }

    fn write_favorite_entities(
        &self,
        owner_user_id: &str,
        endpoint: &str,
        worlds: &[serde_json::Value],
        avatars: &[serde_json::Value],
    ) -> Result<()> {
        let (Some(world_cache), Some(avatar_cache)) =
            (self.world_cache.as_ref(), self.avatar_cache.as_ref())
        else {
            tracing::debug!(
                user_id = owner_user_id,
                "warm sync favorite entity cache is unavailable on this host; skipping"
            );
            return Ok(());
        };
        // 走与主通道收藏渲染同一条缓存策略（完整公开 / 私有世界才 upsert，
        // 模型只在缺摘要时补写），避免重复请求与缓存抖动。
        let write = |kind, entity: &serde_json::Value| {
            vrcx_0_application::favorites::persist_favorite_cache_snapshot(
                world_cache.as_ref(),
                avatar_cache.as_ref(),
                owner_user_id,
                endpoint,
                vrcx_0_application::favorites::FavoriteCacheSnapshotInput {
                    kind,
                    entity: RawJson::from(entity.clone()),
                    fallback_entity_id: String::new(),
                },
            )
        };
        for world in worlds {
            if let Err(error) = write(
                vrcx_0_application::favorites::FavoriteCacheKind::World,
                world,
            ) {
                tracing::debug!(
                    user_id = owner_user_id,
                    error = %error,
                    "warm sync favorite world cache write skipped"
                );
            }
        }
        for avatar in avatars {
            if let Err(error) = write(
                vrcx_0_application::favorites::FavoriteCacheKind::Avatar,
                avatar,
            ) {
                tracing::debug!(
                    user_id = owner_user_id,
                    error = %error,
                    "warm sync favorite avatar cache write skipped"
                );
            }
        }
        Ok(())
    }
}

fn raw_json_values(values: Vec<RawJson>) -> Vec<serde_json::Value> {
    values.into_iter().map(RawJson::into_value).collect()
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::sync::Mutex;

    use serde_json::Value;
    use vrcx_0_application_core::WebClientPort;
    use vrcx_0_contracts::external_api::{
        ExternalApiExecuteResponse, ExternalApiScope, ExternalHttpRequestInput,
        ExternalWebExecuteRequest,
    };
    use vrcx_0_contracts::vrchat_api::{vrchat_response, VrchatResponse};
    use vrcx_0_contracts::{RealtimeAuthTokenFetch, RealtimeConnectionOptions, WebExecuteRequest};

    use super::*;

    struct FakePort {
        isolation: Arc<FakePortIsolation>,
        cookies: Mutex<String>,
    }

    #[derive(Default)]
    struct FakePortIsolation {
        requests: Mutex<Vec<(String, HashMap<String, Value>)>>,
        isolated_clients: Mutex<usize>,
        isolated_cookies: Mutex<String>,
        main_requests: Mutex<usize>,
    }

    impl FakePort {
        fn new(isolation: Arc<FakePortIsolation>) -> Self {
            Self {
                isolation,
                cookies: Mutex::new("main-session-cookies".into()),
            }
        }
    }

    #[async_trait::async_trait]
    impl WebClientPort for FakePort {
        fn save_cookies(&self) {}
        fn proxy_url(&self) -> Option<String> {
            None
        }
        async fn fetch_image(&self, _url: &str) -> Result<Vec<u8>> {
            Err(Error::Custom("fake port".into()))
        }
        fn realtime_connection_options(&self) -> RealtimeConnectionOptions {
            RealtimeConnectionOptions {
                origin: String::new(),
                proxy_url: None,
                disabled: false,
            }
        }
        fn clear_cookies(&self) {
            self.cookies.lock().unwrap().clear();
        }
        fn clear_cookies_everywhere(&self) {
            self.clear_cookies();
        }
        fn clear_auth_cookies(&self) {
            self.clear_cookies();
        }
        fn cookie_diagnostics(&self) -> Value {
            Value::Null
        }
        fn auth_cookie_value(&self) -> Option<String> {
            None
        }
        fn get_cookies(&self) -> String {
            self.cookies.lock().unwrap().clone()
        }
        fn set_cookies(&self, b64: &str) -> Result<()> {
            *self.cookies.lock().unwrap() = b64.to_string();
            Ok(())
        }
        async fn execute(&self, _request: WebExecuteRequest) -> Result<(i32, String)> {
            Err(Error::Custom("fake port".into()))
        }
        async fn execute_external(
            &self,
            _request: ExternalWebExecuteRequest,
        ) -> Result<(i32, String)> {
            Err(Error::Custom("fake port".into()))
        }
        async fn execute_api(
            &self,
            _input: vrcx_0_contracts::VrchatRequest,
            _scope: VrchatScope,
        ) -> Result<VrchatResponse> {
            *self.isolation.main_requests.lock().unwrap() += 1;
            Err(Error::Custom(
                "warm sync must never execute on the main client".into(),
            ))
        }
        fn vrchat_config_snapshot(&self, _endpoint: &str) -> Option<VrchatResponse> {
            None
        }
        fn clear_vrchat_config_snapshot(&self) {}
        async fn fetch_realtime_auth_token(
            &self,
            _endpoint: &str,
        ) -> Result<RealtimeAuthTokenFetch> {
            Err(Error::Custom("fake port".into()))
        }
        async fn execute_external_api(
            &self,
            _input: ExternalHttpRequestInput,
            _scope: ExternalApiScope,
        ) -> Result<ExternalApiExecuteResponse> {
            Err(Error::Custom("fake port".into()))
        }
        async fn execute_external_api_limited(
            &self,
            _input: ExternalHttpRequestInput,
            _scope: ExternalApiScope,
            _max_response_bytes: usize,
        ) -> Result<ExternalApiExecuteResponse> {
            Err(Error::Custom("fake port".into()))
        }
        fn isolated_client(&self) -> Option<Arc<dyn WebClientPort>> {
            *self.isolation.isolated_clients.lock().unwrap() += 1;
            Some(Arc::new(FakeIsolatedPort {
                isolation: Arc::clone(&self.isolation),
                cookies: Mutex::new(String::new()),
            }))
        }
    }

    struct FakeIsolatedPort {
        isolation: Arc<FakePortIsolation>,
        cookies: Mutex<String>,
    }

    #[async_trait::async_trait]
    impl WebClientPort for FakeIsolatedPort {
        fn save_cookies(&self) {}
        fn proxy_url(&self) -> Option<String> {
            None
        }
        async fn fetch_image(&self, _url: &str) -> Result<Vec<u8>> {
            Err(Error::Custom("fake isolated port".into()))
        }
        fn realtime_connection_options(&self) -> RealtimeConnectionOptions {
            RealtimeConnectionOptions {
                origin: String::new(),
                proxy_url: None,
                disabled: false,
            }
        }
        fn clear_cookies(&self) {
            self.cookies.lock().unwrap().clear();
        }
        fn clear_cookies_everywhere(&self) {
            self.clear_cookies();
        }
        fn clear_auth_cookies(&self) {
            self.clear_cookies();
        }
        fn cookie_diagnostics(&self) -> Value {
            Value::Null
        }
        fn auth_cookie_value(&self) -> Option<String> {
            None
        }
        fn get_cookies(&self) -> String {
            self.cookies.lock().unwrap().clone()
        }
        fn set_cookies(&self, b64: &str) -> Result<()> {
            *self.cookies.lock().unwrap() = b64.to_string();
            Ok(())
        }
        async fn execute(&self, _request: WebExecuteRequest) -> Result<(i32, String)> {
            Err(Error::Custom("fake isolated port".into()))
        }
        async fn execute_external(
            &self,
            _request: ExternalWebExecuteRequest,
        ) -> Result<(i32, String)> {
            Err(Error::Custom("fake isolated port".into()))
        }
        async fn execute_api(
            &self,
            input: vrcx_0_contracts::VrchatRequest,
            _scope: VrchatScope,
        ) -> Result<VrchatResponse> {
            *self.isolation.isolated_cookies.lock().unwrap() = self.cookies.lock().unwrap().clone();
            self.isolation.requests.lock().unwrap().push((
                format!(
                    "{} {}",
                    input.method.unwrap_or_default(),
                    input.path.unwrap_or_default()
                ),
                input.query_params.unwrap_or_default(),
            ));
            Ok(vrchat_response(200, "[]".into()))
        }
        fn vrchat_config_snapshot(&self, _endpoint: &str) -> Option<VrchatResponse> {
            None
        }
        fn clear_vrchat_config_snapshot(&self) {}
        async fn fetch_realtime_auth_token(
            &self,
            _endpoint: &str,
        ) -> Result<RealtimeAuthTokenFetch> {
            Err(Error::Custom("fake isolated port".into()))
        }
        async fn execute_external_api(
            &self,
            _input: ExternalHttpRequestInput,
            _scope: ExternalApiScope,
        ) -> Result<ExternalApiExecuteResponse> {
            Err(Error::Custom("fake isolated port".into()))
        }
        async fn execute_external_api_limited(
            &self,
            _input: ExternalHttpRequestInput,
            _scope: ExternalApiScope,
            _max_response_bytes: usize,
        ) -> Result<ExternalApiExecuteResponse> {
            Err(Error::Custom("fake isolated port".into()))
        }
    }

    fn account(cookies: &str) -> WarmSyncAccount {
        WarmSyncAccount {
            user_id: "usr_warm".into(),
            endpoint: "https://api.example.test/api/1".into(),
            cookies: cookies.into(),
        }
    }

    #[test]
    fn friend_presence_round_trips_the_latest_events_and_the_offline_location() {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "vrcx-0-warm-sync-presence-{}-{nonce}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let db = Arc::new(DatabaseService::new(&dir.join("VRCX_DLC0.sqlite3")).unwrap());
        let store = LocalWarmSyncStore::new(Arc::clone(&db));
        store
            .write_friend_roster(
                "usr_owner",
                &[WarmSyncFriendUpsert {
                    user_id: "usr_friend".into(),
                    display_name: "Friend".into(),
                    trust_level: "Known".into(),
                    friend_number: 1,
                    avatar_url: String::new(),
                    profile_json: None,
                }],
                &[],
            )
            .unwrap();

        // 名册里还没有任何在场变化：状态留空（对账按「无记录」处理）。
        let states = store.friend_presence("usr_owner").unwrap();
        assert_eq!(states.len(), 1);
        assert_eq!(states[0].state, None);
        assert_eq!(states[0].last_location, None);

        store
            .write_friend_presence(
                "usr_owner",
                &[FeedLiveEntry::Online {
                    created_at: "2026-12-01T00:00:00Z".into(),
                    user_id: "usr_friend".into(),
                    display_name: "Friend".into(),
                    location: "wrld_a:1".into(),
                    world_name: "wrld_a".into(),
                    group_name: String::new(),
                    time: None,
                    world_id: None,
                    display_location: None,
                    owner_user_id: String::new(),
                }],
            )
            .unwrap();
        let states = store.friend_presence("usr_owner").unwrap();
        assert_eq!(states[0].state, Some(WarmSyncFriendState::Online));
        assert_eq!(
            states[0].online_since.as_deref(),
            Some("2026-12-01T00:00:00Z")
        );
        assert_eq!(states[0].last_location.as_deref(), Some("wrld_a:1"));

        // 补一条 Offline：最新状态翻转，最近一次 Online 时间仍作为时长起点保留。
        store
            .write_friend_presence(
                "usr_owner",
                &[FeedLiveEntry::Offline {
                    created_at: "2026-12-01T01:00:00Z".into(),
                    user_id: "usr_friend".into(),
                    display_name: "Friend".into(),
                    location: "wrld_a:1".into(),
                    world_name: "wrld_a".into(),
                    group_name: String::new(),
                    time: Some(3_600_000),
                    world_id: None,
                    display_location: None,
                    owner_user_id: String::new(),
                }],
            )
            .unwrap();
        let states = store.friend_presence("usr_owner").unwrap();
        assert_eq!(states[0].state, Some(WarmSyncFriendState::Offline));
        assert_eq!(
            states[0].online_since.as_deref(),
            Some("2026-12-01T00:00:00Z")
        );
        assert_eq!(states[0].last_location.as_deref(), Some("wrld_a:1"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn warm_sync_uses_an_isolated_client_and_restores_its_own_cookies() {
        let isolation = Arc::new(FakePortIsolation::default());
        let web = Arc::new(WebClient::new(FakePort::new(Arc::clone(&isolation))));
        let remote = VrchatWarmSyncRemote::new(Arc::clone(&web));

        let session = remote
            .open_session(&account("account-b-cookies"))
            .expect("open isolated session");
        let result = session
            .fetch(WarmSyncFetch {
                kind: WarmSyncFetchKind::Friends,
                page_size: 100,
                offset: 0,
            })
            .await
            .expect("fetch");
        assert_eq!(result.status, 200);

        // 请求只落在隔离客户端上，主客户端一次都没有被调用。
        assert_eq!(*isolation.main_requests.lock().unwrap(), 0);
        assert_eq!(*isolation.isolated_clients.lock().unwrap(), 1);
        // 隔离 jar 恢复的是该账号自己的 cookie 快照。
        assert_eq!(
            isolation.isolated_cookies.lock().unwrap().as_str(),
            "account-b-cookies"
        );
        assert_eq!(web.get_cookies(), "main-session-cookies");
        let requests = isolation.requests.lock().unwrap();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].0, "GET auth/user/friends");
        // 在线段请求 offline=false；离线段由下一个测试单独覆盖。
        assert_eq!(requests[0].1.get("offline"), Some(&Value::Bool(false)));
        assert_eq!(requests[0].1.get("n"), Some(&Value::from(100)));
    }

    #[tokio::test]
    async fn warm_sync_fetches_the_offline_segment_with_offline_true() {
        let isolation = Arc::new(FakePortIsolation::default());
        let web = Arc::new(WebClient::new(FakePort::new(Arc::clone(&isolation))));
        let remote = VrchatWarmSyncRemote::new(Arc::clone(&web));
        let session = remote.open_session(&account("account-b-cookies")).unwrap();

        session
            .fetch(WarmSyncFetch {
                kind: WarmSyncFetchKind::FriendsOffline,
                page_size: 100,
                offset: 200,
            })
            .await
            .expect("fetch");

        let requests = isolation.requests.lock().unwrap();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].0, "GET auth/user/friends");
        assert_eq!(requests[0].1.get("offline"), Some(&Value::Bool(true)));
        assert_eq!(requests[0].1.get("offset"), Some(&Value::from(200)));
    }

    #[tokio::test]
    async fn warm_sync_session_reuses_one_isolated_jar_across_pages() {
        let isolation = Arc::new(FakePortIsolation::default());
        let web = Arc::new(WebClient::new(FakePort::new(Arc::clone(&isolation))));
        let remote = VrchatWarmSyncRemote::new(Arc::clone(&web));
        let session = remote.open_session(&account("account-b-cookies")).unwrap();

        for offset in [0, 100] {
            session
                .fetch(WarmSyncFetch {
                    kind: WarmSyncFetchKind::NotificationsV2,
                    page_size: 100,
                    offset,
                })
                .await
                .expect("fetch");
        }

        assert_eq!(*isolation.isolated_clients.lock().unwrap(), 1);
        let requests = isolation.requests.lock().unwrap();
        assert_eq!(requests.len(), 2);
        assert!(requests
            .iter()
            .all(|(request, _)| request == "GET notifications"));
        assert_eq!(web.get_cookies(), "main-session-cookies");
    }

    #[test]
    fn write_friend_roster_persists_avatar_urls_and_blank_does_not_clear_them() {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "vrcx-0-warm-sync-avatar-{}-{nonce}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let db = Arc::new(DatabaseService::new(&dir.join("VRCX_DLC0.sqlite3")).unwrap());
        let store = LocalWarmSyncStore::new(Arc::clone(&db));
        let upsert = |avatar_url: &str| WarmSyncFriendUpsert {
            user_id: "usr_friend".into(),
            display_name: "Friend".into(),
            trust_level: "Known".into(),
            friend_number: 1,
            avatar_url: avatar_url.into(),
            profile_json: None,
        };
        let roster = || {
            vrcx_0_persistence::friends::friend_log_current_list(db.as_ref(), "usr_owner".into())
                .unwrap()
        };

        store
            .write_friend_roster(
                "usr_owner",
                &[upsert("https://images.example/thumb.png")],
                &[],
            )
            .unwrap();
        assert_eq!(roster()[0].avatar_url, "https://images.example/thumb.png");

        // 温备名册里没有头像字段时不覆盖已有头像。
        store
            .write_friend_roster("usr_owner", &[upsert("")], &[])
            .unwrap();
        assert_eq!(roster()[0].avatar_url, "https://images.example/thumb.png");

        // 有头像时覆盖。
        store
            .write_friend_roster(
                "usr_owner",
                &[upsert("https://images.example/new-thumb.png")],
                &[],
            )
            .unwrap();
        assert_eq!(
            roster()[0].avatar_url,
            "https://images.example/new-thumb.png"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn write_friend_roster_persists_profile_json_and_blank_does_not_clear_it() {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "vrcx-0-warm-sync-profile-{}-{nonce}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let db = Arc::new(DatabaseService::new(&dir.join("VRCX_DLC0.sqlite3")).unwrap());
        let store = LocalWarmSyncStore::new(Arc::clone(&db));
        let upsert = |profile_json: Option<&str>| WarmSyncFriendUpsert {
            user_id: "usr_friend".into(),
            display_name: "Friend".into(),
            trust_level: "Known".into(),
            friend_number: 1,
            avatar_url: String::new(),
            profile_json: profile_json.map(str::to_string),
        };
        let roster = || {
            vrcx_0_persistence::friends::friend_log_current_list(db.as_ref(), "usr_owner".into())
                .unwrap()
        };

        store
            .write_friend_roster(
                "usr_owner",
                &[upsert(Some(
                    r#"{"status":"join me","bannerUrl":"https://images.example/banner.png"}"#,
                ))],
                &[],
            )
            .unwrap();
        assert_eq!(
            roster()[0].profile_json.as_deref(),
            Some(r#"{"status":"join me","bannerUrl":"https://images.example/banner.png"}"#)
        );

        // 温备行没有档案信息时不覆盖已有档案快照。
        store
            .write_friend_roster("usr_owner", &[upsert(None)], &[])
            .unwrap();
        assert_eq!(
            roster()[0].profile_json.as_deref(),
            Some(r#"{"status":"join me","bannerUrl":"https://images.example/banner.png"}"#)
        );

        // 有档案时覆盖。
        store
            .write_friend_roster("usr_owner", &[upsert(Some(r#"{"status":"busy"}"#))], &[])
            .unwrap();
        assert_eq!(
            roster()[0].profile_json.as_deref(),
            Some(r#"{"status":"busy"}"#)
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[test]
fn presence_state_writes_reach_the_roster_read_model_as_active() {
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!(
        "vrcx-0-warm-sync-presence-state-{}-{nonce}",
        std::process::id()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    let db = Arc::new(DatabaseService::new(&dir.join("VRCX_DLC0.sqlite3")).unwrap());
    let store = LocalWarmSyncStore::new(Arc::clone(&db));
    store
        .write_friend_roster(
            "usr_owner",
            &[WarmSyncFriendUpsert {
                user_id: "usr_friend".into(),
                display_name: "Friend".into(),
                trust_level: "Known".into(),
                friend_number: 1,
                avatar_url: String::new(),
                profile_json: None,
            }],
            &[],
        )
        .unwrap();

    // 与第二通道连接刷新同一套写入：三档快照。
    store
        .write_friend_presence_states(
            "usr_owner",
            &[FriendPresenceStateRow {
                user_id: "usr_friend".into(),
                state: "active".into(),
                location: String::new(),
                platform: "web".into(),
                updated_at: "2026-12-11T00:00:00Z".into(),
            }],
        )
        .unwrap();

    let rows =
        vrcx_0_persistence::account_overview::account_friend_roster_rows(&db, "usr_owner").unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].state.as_deref(), Some("active"));
    assert_eq!(rows[0].location, None);
    assert_eq!(
        rows[0].last_seen_at.as_deref(),
        Some("2026-12-11T00:00:00Z")
    );
    let _ = std::fs::remove_dir_all(&dir);
}
