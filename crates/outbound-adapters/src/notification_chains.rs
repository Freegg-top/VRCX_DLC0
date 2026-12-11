use futures_util::future::BoxFuture;

use std::time::Duration;

use vrcx_0_application::accounts::ActingAccountClient;
use vrcx_0_application::media::{prepare_media_upload_request, MediaUploadPreprocessor};
use vrcx_0_application::social::{
    BoopNotificationRow, NotificationChainActions, NotificationChainRemoteCall,
    NotificationChainRemoteError,
};
use vrcx_0_application_core::{
    AuthenticatedMutationContext, RuntimeEventBus, WebClient, WorldCache,
};
use vrcx_0_application_realtime::RealtimeNotificationProjection;
use vrcx_0_contracts::vrchat_api::{VrchatRequest, VrchatScope};
use vrcx_0_core::text::normalize_text;
use vrcx_0_core::OwnerId;
use vrcx_0_persistence::DatabaseService;

const BOOP_DISMISS_QUERY_LIMIT: i64 = 50_000;
const NOTIFICATION_REMOTE_MUTATION_INTERVAL: Duration = Duration::from_millis(250);

/// 通知动作的执行范围。
///
/// - `Active`：主会话（`AuthenticatedMutationContext` + 会话 cookie），行为与
///   引入动作身份之前逐字节一致；
/// - `Acting`：另一个已保存账号（隔离客户端 + 该账号 saved credentials 的
///   端点），本地读写落该账号的 owner 分表。
enum NotificationActionScope<'a> {
    Active {
        mutation: AuthenticatedMutationContext<'a>,
        web: &'a WebClient,
    },
    Acting {
        client: &'a dyn ActingAccountClient,
        owner: OwnerId,
        endpoint: String,
    },
}

pub struct LocalNotificationChainActions<'a> {
    db: &'a DatabaseService,
    scope: NotificationActionScope<'a>,
    event_bus: &'a RuntimeEventBus,
    world_cache: &'a WorldCache,
    media_upload_preprocessor: &'a dyn MediaUploadPreprocessor,
}

impl<'a> LocalNotificationChainActions<'a> {
    pub fn new(
        db: &'a DatabaseService,
        web: &'a WebClient,
        mutation: AuthenticatedMutationContext<'a>,
        event_bus: &'a RuntimeEventBus,
        world_cache: &'a WorldCache,
        media_upload_preprocessor: &'a dyn MediaUploadPreprocessor,
    ) -> Self {
        Self {
            db,
            scope: NotificationActionScope::Active { mutation, web },
            event_bus,
            world_cache,
            media_upload_preprocessor,
        }
    }

    /// 以指定已保存账号执行通知动作。
    ///
    /// 端点从该账号 saved credentials 解析；账号不存在 / cookie 快照缺失时
    /// 直接返回 [`vrcx_0_application::accounts::ACTING_ACCOUNT_CREDENTIALS_EXPIRED`]，
    /// 绝不回落到主会话。
    pub fn new_as(
        db: &'a DatabaseService,
        acting: &'a dyn ActingAccountClient,
        owner_user_id: &OwnerId,
        event_bus: &'a RuntimeEventBus,
        world_cache: &'a WorldCache,
        media_upload_preprocessor: &'a dyn MediaUploadPreprocessor,
    ) -> vrcx_0_application_core::Result<Self> {
        let owner = OwnerId::new(normalize_text(owner_user_id.as_str()));
        if owner.is_empty() {
            return Err(vrcx_0_application_core::Error::Custom(
                "Notification action requires a non-empty acting user id.".into(),
            ));
        }
        let endpoint = acting.endpoint(&owner)?;
        Ok(Self {
            db,
            scope: NotificationActionScope::Acting {
                client: acting,
                owner,
                endpoint,
            },
            event_bus,
            world_cache,
            media_upload_preprocessor,
        })
    }

    /// 本地通知行归属的账号。
    fn owner_user_id(&self) -> &str {
        match &self.scope {
            NotificationActionScope::Active { mutation, .. } => {
                mutation.scope().current_user_id.as_str()
            }
            NotificationActionScope::Acting { owner, .. } => owner.as_str(),
        }
    }
}

impl NotificationChainActions for LocalNotificationChainActions<'_> {
    fn ensure_scope(&self, owner_user_id: &OwnerId, endpoint: &str) -> crate::Result<()> {
        let stale = || {
            crate::Error::Custom(
                "Notification action request is stale for the current auth scope.".into(),
            )
        };
        match &self.scope {
            NotificationActionScope::Active { mutation, .. } => {
                mutation.ensure_current()?;
                if mutation.scope().current_user_id != owner_user_id.as_str() {
                    return Err(stale());
                }
                if !endpoint.is_empty()
                    && vrcx_0_core::vrchat_endpoints::normalize_vrchat_api_endpoint(Some(endpoint))
                        != mutation.scope().endpoint
                {
                    return Err(stale());
                }
            }
            NotificationActionScope::Acting {
                owner,
                endpoint: acting_endpoint,
                ..
            } => {
                // 动作身份：owner 必须等于解析出的 acting 账号；不匹配即明确报错，
                // 绝不把请求静默落到别的账号。
                if owner.as_str() != normalize_text(owner_user_id.as_str()) {
                    return Err(stale());
                }
                if !endpoint.is_empty()
                    && vrcx_0_core::vrchat_endpoints::normalize_vrchat_api_endpoint(Some(endpoint))
                        != *acting_endpoint
                {
                    return Err(stale());
                }
            }
        }
        Ok(())
    }

    fn ensure_active_scope(&self, endpoint: &str) -> crate::Result<()> {
        match &self.scope {
            NotificationActionScope::Active { mutation, .. } => self.ensure_scope(
                &OwnerId::new(mutation.scope().current_user_id.clone()),
                endpoint,
            ),
            // 动作身份下不存在「活跃会话 scope」，按该账号自身校验端点。
            NotificationActionScope::Acting { owner, .. } => self.ensure_scope(owner, endpoint),
        }
    }

    fn execute_remote(
        &self,
        call: NotificationChainRemoteCall,
    ) -> BoxFuture<'_, Result<(), NotificationChainRemoteError>> {
        Box::pin(async move {
            let terminal = |error: &dyn ToString| NotificationChainRemoteError {
                message: error.to_string(),
                status: 0,
            };
            match &self.scope {
                NotificationActionScope::Active { mutation, web } => {
                    mutation
                        .wait_for_remote(NOTIFICATION_REMOTE_MUTATION_INTERVAL)
                        .await
                        .map_err(|error| terminal(&error))?;
                    let endpoint = mutation.scope().endpoint.clone();
                    let (request, scope) =
                        build_remote_call(call, endpoint, self.media_upload_preprocessor).map_err(
                            |message| NotificationChainRemoteError { message, status: 0 },
                        )?;
                    let response = web
                        .execute_api(request, scope)
                        .await
                        .map_err(|error| terminal(&error))?;
                    let parsed = vrcx_0_contracts::VrchatJsonResponse::from(&response);
                    if parsed.is_failure() {
                        return Err(NotificationChainRemoteError {
                            message: parsed.error_message_or("VRChat notification request failed"),
                            status: parsed.status,
                        });
                    }
                    mutation
                        .ensure_current()
                        .map_err(|error| terminal(&error))?;
                }
                NotificationActionScope::Acting {
                    client,
                    owner,
                    endpoint,
                } => {
                    let (request, scope) = build_remote_call(
                        call,
                        endpoint.clone(),
                        self.media_upload_preprocessor,
                    )
                    .map_err(|message| NotificationChainRemoteError { message, status: 0 })?;
                    // 隔离客户端内部按 250ms 节流，并在 401/403 时返回
                    // 「该账号凭据已过期，请重新登录」。
                    let response = client
                        .send(owner, request, scope)
                        .await
                        .map_err(|error| terminal(&error))?;
                    let parsed = vrcx_0_contracts::VrchatJsonResponse::from(&response);
                    if parsed.is_failure() {
                        return Err(NotificationChainRemoteError {
                            message: parsed.error_message_or("VRChat notification request failed"),
                            status: parsed.status,
                        });
                    }
                }
            }
            Ok(())
        })
    }

    fn resolve_world_name<'a>(&'a self, world_id: &'a str) -> BoxFuture<'a, Option<String>> {
        Box::pin(async move {
            match &self.scope {
                NotificationActionScope::Active { mutation, .. } => {
                    if mutation.ensure_current().is_err() {
                        return None;
                    }
                    let name = self
                        .world_cache
                        .resolve_name(&mutation.scope().endpoint, world_id)
                        .await;
                    mutation.ensure_current().ok().and(name)
                }
                NotificationActionScope::Acting { endpoint, .. } => {
                    self.world_cache.resolve_name(endpoint, world_id).await
                }
            }
        })
    }

    fn expire_local(&self, id: String) -> crate::Result<()> {
        match &self.scope {
            NotificationActionScope::Active { mutation, .. } => {
                mutation.ensure_current()?;
                vrcx_0_persistence::notifications::notification_expire(
                    self.db,
                    mutation.scope().current_user_id.clone(),
                    id,
                )
                .map_err(crate::Error::from)
            }
            NotificationActionScope::Acting { owner, .. } => {
                vrcx_0_persistence::notifications::notification_expire(
                    self.db,
                    owner.as_str().to_string(),
                    id,
                )
                .map_err(crate::Error::from)
            }
        }
    }

    fn query_boop_rows(&self) -> crate::Result<Vec<BoopNotificationRow>> {
        match &self.scope {
            NotificationActionScope::Active { mutation, .. } => {
                mutation.ensure_current()?;
                query_boop_rows_for(self.db, mutation.scope().current_user_id.as_str())
                    .map_err(crate::Error::from)
            }
            NotificationActionScope::Acting { owner, .. } => {
                query_boop_rows_for(self.db, owner.as_str()).map_err(crate::Error::from)
            }
        }
    }

    fn emit_expired(&self, expired_ids: Vec<String>) {
        self.event_bus.emit(RealtimeNotificationProjection {
            generation: 0,
            // 多账号：本地通知链只服务一个账号（活跃会话或动作身份），投影必须自述 owner。
            owner_user_id: self.owner_user_id().trim().to_string(),
            expired_ids,
            seen_ids: Vec::new(),
            clear_menu_if_no_unseen: true,
            ..RealtimeNotificationProjection::default()
        });
    }
}

/// 按端点与调用范围构造远端请求；错误压成可读字符串。
fn build_remote_call(
    call: NotificationChainRemoteCall,
    endpoint: String,
    media_upload_preprocessor: &dyn MediaUploadPreprocessor,
) -> std::result::Result<(VrchatRequest, VrchatScope), String> {
    let (request, scope) = match call {
        NotificationChainRemoteCall::HideNotification(target) => {
            let (_, request) =
                vrcx_0_vrchat_protocol::notifications::notification_hide_remote_input(
                    endpoint,
                    target.id,
                    target.version,
                    target.notification_type,
                    target.sender_user_id,
                )
                .map_err(|error| error.to_string())?;
            (request, VrchatScope::Vrchat)
        }
        NotificationChainRemoteCall::Respond {
            id,
            response_type,
            response_data,
        } => {
            let (_, request) = vrcx_0_vrchat_protocol::notifications::notification_respond_input(
                endpoint,
                id,
                response_type,
                response_data,
            )
            .map_err(|error| error.to_string())?;
            (request, VrchatScope::Vrchat)
        }
        NotificationChainRemoteCall::InviteResponse { id, response_slot } => {
            let (_, request) = vrcx_0_vrchat_protocol::notifications::invite_response_send_input(
                endpoint,
                id,
                response_slot,
            )
            .map_err(|error| error.to_string())?;
            (request, VrchatScope::Vrchat)
        }
        NotificationChainRemoteCall::InviteResponsePhoto {
            id,
            response_slot,
            image_data,
        } => {
            let (_, request) = vrcx_0_vrchat_protocol::notifications::invite_response_photo_input(
                endpoint,
                id,
                response_slot,
                image_data,
            )
            .map_err(|error| error.to_string())?;
            let request = prepare_media_upload_request(media_upload_preprocessor, request)
                .map_err(|error| error.to_string())?;
            (request, VrchatScope::VrchatMedia)
        }
        NotificationChainRemoteCall::InviteSend {
            receiver_user_id,
            params,
        } => {
            let (_, request) = vrcx_0_vrchat_protocol::notifications::invite_send_input(
                endpoint,
                receiver_user_id,
                params,
            )
            .map_err(|error| error.to_string())?;
            (request, VrchatScope::Vrchat)
        }
        NotificationChainRemoteCall::InviteSendPhoto {
            receiver_user_id,
            params,
            image_data,
        } => {
            let (_, request) = vrcx_0_vrchat_protocol::notifications::invite_photo_input(
                endpoint,
                receiver_user_id,
                params,
                image_data,
            )
            .map_err(|error| error.to_string())?;
            let request = prepare_media_upload_request(media_upload_preprocessor, request)
                .map_err(|error| error.to_string())?;
            (request, VrchatScope::VrchatMedia)
        }
        NotificationChainRemoteCall::BoopSend {
            user_id,
            emoji_id,
            inventory_item_id,
        } => {
            let (_, request) = vrcx_0_vrchat_protocol::notifications::boop_send_input(
                endpoint,
                user_id,
                emoji_id,
                inventory_item_id,
            )
            .map_err(|error| error.to_string())?;
            (request, VrchatScope::Vrchat)
        }
    };
    Ok((request, scope))
}

fn query_boop_rows_for(
    db: &DatabaseService,
    owner_user_id: &str,
) -> vrcx_0_persistence::Result<Vec<BoopNotificationRow>> {
    Ok(vrcx_0_persistence::notifications::notification_list_query(
        db,
        vrcx_0_persistence::notifications::NotificationListQueryInput {
            user_id: owner_user_id.to_string(),
            owner_user_ids: None,
            search: String::new(),
            filters: vec!["boop".into()],
            per_table_limit: BOOP_DISMISS_QUERY_LIMIT,
            limit: BOOP_DISMISS_QUERY_LIMIT,
            include_unseen: false,
            cursor: None,
        },
    )?
    .into_iter()
    .map(|row| BoopNotificationRow {
        id: row.id,
        version: row.version,
        notification_type: row.r#type,
        sender_user_id: row.sender_user_id,
        link: row.link,
        expired: row.expired,
    })
    .collect())
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use vrcx_0_application::accounts::ActingAccountFuture;
    use vrcx_0_contracts::notifications::NotificationRowsQueryInput;
    use vrcx_0_contracts::vrchat_api::VrchatRequest;

    use super::*;

    const ACTING_ENDPOINT: &str = "https://api.vrchat.cloud/api/1";

    struct FakeActing;

    impl ActingAccountClient for FakeActing {
        fn send<'a>(
            &'a self,
            _acting_user_id: &'a OwnerId,
            _request: VrchatRequest,
            _scope: VrchatScope,
        ) -> ActingAccountFuture<'a> {
            Box::pin(async move { panic!("these tests only exercise local scope checks") })
        }

        fn endpoint(&self, _acting_user_id: &OwnerId) -> vrcx_0_application_core::Result<String> {
            Ok(ACTING_ENDPOINT.into())
        }
    }

    struct NoopMediaUpload;

    impl MediaUploadPreprocessor for NoopMediaUpload {
        fn prepare(&self, input: VrchatRequest) -> vrcx_0_application_core::Result<VrchatRequest> {
            Ok(input)
        }
    }

    fn temp_db() -> DatabaseService {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "vrcx-0-notification-chains-{}-{nonce}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        DatabaseService::new(&dir.join("VRCX_DLC0.sqlite3")).unwrap()
    }

    fn acting_actions<'a>(
        db: &'a DatabaseService,
        acting: &'a FakeActing,
        event_bus: &'a RuntimeEventBus,
        world_cache: &'a WorldCache,
        media: &'a NoopMediaUpload,
        owner: &OwnerId,
    ) -> LocalNotificationChainActions<'a> {
        LocalNotificationChainActions::new_as(db, acting, owner, event_bus, world_cache, media)
            .unwrap()
    }

    fn rows(
        db: &DatabaseService,
        user_id: &str,
    ) -> vrcx_0_contracts::notifications::NotificationRowsOutput {
        vrcx_0_persistence::notifications::notification_rows_query(
            db,
            NotificationRowsQueryInput {
                user_id: user_id.into(),
                filters: Vec::new(),
                per_table_limit: 20,
                include_unseen: false,
            },
        )
        .unwrap()
    }

    #[test]
    fn acting_scope_requires_the_notification_owner_to_match_the_acting_account() {
        let db = temp_db();
        let acting = FakeActing;
        let event_bus = RuntimeEventBus::new();
        let world_cache = WorldCache::new(vrcx_0_application_core::MemoryWorldCachePort::default());
        let media = NoopMediaUpload;
        let owner = OwnerId::new("usr_other");
        let actions = acting_actions(&db, &acting, &event_bus, &world_cache, &media, &owner);

        assert!(actions
            .ensure_scope(&OwnerId::new(" usr_other "), "")
            .is_ok());
        assert_eq!(
            actions
                .ensure_scope(&OwnerId::new("usr_active"), "")
                .unwrap_err()
                .to_string(),
            "Notification action request is stale for the current auth scope."
        );
        assert!(actions
            .ensure_scope(&OwnerId::new("usr_other"), ACTING_ENDPOINT)
            .is_ok());
        assert!(actions
            .ensure_scope(
                &OwnerId::new("usr_other"),
                "https://stale.example.test/api/1"
            )
            .is_err());
    }

    #[test]
    fn acting_local_writes_only_touch_the_acting_owner_tables() {
        let db = temp_db();
        for (owner, v1_id, v2_id) in [
            ("usr_other", "other_v1", "other_v2"),
            ("usr_active", "active_v1", "active_v2"),
        ] {
            vrcx_0_persistence::notifications::notification_add_v1(
                &db,
                owner.into(),
                json!({
                    "id": v1_id,
                    "created_at": "2024-01-01T00:00:00.000Z",
                    "type": "boop",
                    "senderUserId": "usr_sender",
                }),
            )
            .unwrap();
            vrcx_0_persistence::notifications::notification_add_v2(
                &db,
                owner.into(),
                json!({
                    "id": v2_id,
                    "createdAt": "2024-01-01T00:00:00.000Z",
                    "expiresAt": "2999-01-01T00:00:00.000Z",
                    "type": "boop",
                    "link": "user:usr_sender",
                }),
            )
            .unwrap();
        }

        let acting = FakeActing;
        let event_bus = RuntimeEventBus::new();
        let world_cache = WorldCache::new(vrcx_0_application_core::MemoryWorldCachePort::default());
        let media = NoopMediaUpload;
        let owner = OwnerId::new("usr_other");
        let actions = acting_actions(&db, &acting, &event_bus, &world_cache, &media, &owner);

        let boop_rows = actions.query_boop_rows().unwrap();
        let mut boop_ids = boop_rows
            .iter()
            .map(|row| row.id.as_str())
            .collect::<Vec<_>>();
        boop_ids.sort_unstable();
        assert_eq!(boop_ids, ["other_v1", "other_v2"]);

        actions.expire_local("other_v1".into()).unwrap();
        actions.expire_local("other_v2".into()).unwrap();

        let other = rows(&db, "usr_other");
        assert_eq!(other.v1_rows[0].expired, 1);
        assert_eq!(other.v1_rows[0].seen, 1);
        assert_eq!(other.v2_rows[0].seen, 1);
        assert!(!other.v2_rows[0].expires_at.is_empty());

        let active = rows(&db, "usr_active");
        assert_eq!(active.v1_rows[0].expired, 0);
        assert_eq!(active.v1_rows[0].seen, 0);
        assert_eq!(active.v2_rows[0].seen, 0);
    }
}
