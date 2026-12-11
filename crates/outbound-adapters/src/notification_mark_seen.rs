use futures_util::future::BoxFuture;

use std::time::Duration;

use serde_json::Value;
use vrcx_0_application::accounts::ActingAccountClient;
use vrcx_0_application::social::{
    NotificationMarkSeenActions, NotificationMarkSeenBatchItem, NotificationRemoteActionError,
};
use vrcx_0_application_core::{AuthenticatedMutationContext, WebClient};
use vrcx_0_contracts::vrchat_api::VrchatScope;
use vrcx_0_core::text::normalize_text;
use vrcx_0_core::OwnerId;
use vrcx_0_persistence::notifications::NotificationRead;
use vrcx_0_persistence::DatabaseService;

const NOTIFICATION_REMOTE_MUTATION_INTERVAL: Duration = Duration::from_millis(250);

/// 通知已读的执行范围：主会话或动作身份（另一个已保存账号）。
enum MarkSeenScope<'a> {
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

pub struct LocalNotificationMarkSeenActions<'a> {
    db: &'a DatabaseService,
    scope: MarkSeenScope<'a>,
}

impl<'a> LocalNotificationMarkSeenActions<'a> {
    pub fn new(
        db: &'a DatabaseService,
        web: &'a WebClient,
        mutation: AuthenticatedMutationContext<'a>,
    ) -> Self {
        Self {
            db,
            scope: MarkSeenScope::Active { mutation, web },
        }
    }

    /// 以指定已保存账号标记已读：本地 v1 / v2 行都写该账号分表，远端请求
    /// 走该账号的隔离客户端。账号不存在 / 凭据缺失时明确报错，不回落到主会话。
    pub fn new_as(
        db: &'a DatabaseService,
        acting: &'a dyn ActingAccountClient,
        owner_user_id: &OwnerId,
    ) -> vrcx_0_application_core::Result<Self> {
        let owner = OwnerId::new(normalize_text(owner_user_id.as_str()));
        if owner.is_empty() {
            return Err(vrcx_0_application_core::Error::Custom(
                "Notification mark-seen requires a non-empty acting user id.".into(),
            ));
        }
        let endpoint = acting.endpoint(&owner)?;
        Ok(Self {
            db,
            scope: MarkSeenScope::Acting {
                client: acting,
                owner,
                endpoint,
            },
        })
    }
}

impl NotificationMarkSeenActions for LocalNotificationMarkSeenActions<'_> {
    fn commit_local(&self, items: &[NotificationMarkSeenBatchItem]) -> crate::Result<()> {
        let owner_user_id = match &self.scope {
            MarkSeenScope::Active { mutation, .. } => {
                mutation.ensure_current()?;
                mutation.scope().current_user_id.clone()
            }
            MarkSeenScope::Acting { owner, .. } => owner.as_str().to_string(),
        };
        vrcx_0_persistence::notifications::notification_mark_read_bulk(
            self.db,
            owner_user_id,
            items
                .iter()
                .map(|item| NotificationRead {
                    id: item.id.clone(),
                    version: item.version,
                })
                .collect(),
        )
        .map_err(crate::Error::from)
    }

    fn mark_remote<'a>(
        &'a self,
        item: &'a NotificationMarkSeenBatchItem,
    ) -> BoxFuture<'a, Result<(), NotificationRemoteActionError>> {
        Box::pin(async move {
            match &self.scope {
                MarkSeenScope::Active { mutation, web } => {
                    mutation
                        .wait_for_remote(NOTIFICATION_REMOTE_MUTATION_INTERVAL)
                        .await
                        .map_err(NotificationRemoteActionError::terminal)?;
                    let (_, _, request) =
                        vrcx_0_vrchat_protocol::notifications::notification_mark_seen_input(
                            mutation.scope().endpoint.clone(),
                            mutation.scope().current_user_id.clone(),
                            item.id.clone(),
                            item.version,
                        )
                        .map_err(NotificationRemoteActionError::terminal)?;
                    let response = web
                        .execute_api(request, VrchatScope::Vrchat)
                        .await
                        .map_err(NotificationRemoteActionError::terminal)?;
                    Ok(validate_mark_seen_response(&response)?)
                }
                MarkSeenScope::Acting {
                    client,
                    owner,
                    endpoint,
                } => {
                    let (_, _, request) =
                        vrcx_0_vrchat_protocol::notifications::notification_mark_seen_input(
                            endpoint.clone(),
                            owner.as_str().to_string(),
                            item.id.clone(),
                            item.version,
                        )
                        .map_err(NotificationRemoteActionError::terminal)?;
                    // 隔离客户端内部节流，401/403 统一返回「该账号凭据已过期，请重新登录」。
                    let response = client
                        .send(owner, request, VrchatScope::Vrchat)
                        .await
                        .map_err(NotificationRemoteActionError::terminal)?;
                    Ok(validate_mark_seen_response(&response)?)
                }
            }
        })
    }
}

fn validate_mark_seen_response(
    response: &vrcx_0_contracts::vrchat_api::VrchatResponse,
) -> Result<(), NotificationRemoteActionError> {
    let payload = serde_json::from_str::<Value>(&response.data)
        .unwrap_or_else(|_| Value::String(response.data.clone()));
    if response.status >= 400 || payload.get("error").is_some() {
        return Err(NotificationRemoteActionError::response(
            &payload,
            response.status,
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use vrcx_0_application::accounts::ActingAccountFuture;
    use vrcx_0_contracts::notifications::NotificationRowsQueryInput;
    use vrcx_0_contracts::vrchat_api::VrchatRequest;

    use super::*;

    struct FakeActing;

    impl ActingAccountClient for FakeActing {
        fn send<'a>(
            &'a self,
            _acting_user_id: &'a OwnerId,
            _request: VrchatRequest,
            _scope: VrchatScope,
        ) -> ActingAccountFuture<'a> {
            Box::pin(async move { panic!("commit_local must not send remote requests") })
        }

        fn endpoint(&self, _acting_user_id: &OwnerId) -> vrcx_0_application_core::Result<String> {
            Ok("https://api.vrchat.cloud/api/1".into())
        }
    }

    fn temp_db() -> DatabaseService {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "vrcx-0-notification-mark-seen-{}-{nonce}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        DatabaseService::new(&dir.join("VRCX_DLC0.sqlite3")).unwrap()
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
    fn acting_commit_local_marks_v1_and_v2_rows_only_for_the_acting_owner() {
        let db = temp_db();
        vrcx_0_persistence::notifications::notification_add_v1(
            &db,
            "usr_other".into(),
            json!({
                "id": "notif_v1",
                "created_at": "2024-01-01T00:00:00.000Z",
                "type": "invite",
                "senderUserId": "usr_sender",
            }),
        )
        .unwrap();
        vrcx_0_persistence::notifications::notification_add_v2(
            &db,
            "usr_other".into(),
            json!({
                "id": "notif_v2",
                "createdAt": "2024-01-01T00:00:00.000Z",
                "type": "boop",
            }),
        )
        .unwrap();

        let actions =
            LocalNotificationMarkSeenActions::new_as(&db, &FakeActing, &OwnerId::new("usr_other"))
                .unwrap();
        actions
            .commit_local(&[
                NotificationMarkSeenBatchItem {
                    id: "notif_v1".into(),
                    version: 1,
                },
                NotificationMarkSeenBatchItem {
                    id: "notif_v2".into(),
                    version: 2,
                },
            ])
            .unwrap();

        let other = rows(&db, "usr_other");
        assert_eq!(other.v1_rows.len(), 1);
        assert_eq!(other.v1_rows[0].seen, 1);
        assert_eq!(other.v2_rows.len(), 1);
        assert_eq!(other.v2_rows[0].seen, 1);

        // 主会话账号表没有被这次动作身份写入。
        let active = rows(&db, "usr_self");
        assert!(active.v1_rows.is_empty());
        assert!(active.v2_rows.is_empty());
    }

    #[test]
    fn acting_mark_seen_requires_a_non_empty_owner() {
        let db = temp_db();
        assert!(
            LocalNotificationMarkSeenActions::new_as(&db, &FakeActing, &OwnerId::new("   "),)
                .is_err()
        );
    }
}
