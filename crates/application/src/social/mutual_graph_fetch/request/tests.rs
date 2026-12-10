use std::sync::Mutex;

use serde_json::json;
use vrcx_0_application_realtime::test_support::runtime_with_active_session;
use vrcx_0_application_realtime::{RealtimeWsMessagePayload, SyntheticFriendEventOutcome};
use vrcx_0_contracts::vrchat_api::VrchatRequest;
use vrcx_0_contracts::vrchat_api::VrchatResponse;

use super::*;
use crate::remote::VrchatRequestFuture;
use crate::social::MutualGraphStore;

#[derive(Debug, PartialEq)]
struct GraphCommit {
    owner_user_id: String,
    friend_id: String,
    mutual_ids: Option<Vec<String>>,
    total_count: Option<usize>,
    opted_out: bool,
}

#[derive(Default)]
struct RecordingStore {
    commits: Mutex<Vec<GraphCommit>>,
}

impl MutualGraphStore for RecordingStore {
    fn friend_refresh_commit(
        &self,
        owner_user_id: String,
        friend_id: String,
        mutual_ids: Option<Vec<String>>,
        total_count: Option<usize>,
        opted_out: bool,
    ) -> Result<()> {
        self.commits.lock().unwrap().push(GraphCommit {
            owner_user_id,
            friend_id,
            mutual_ids,
            total_count,
            opted_out,
        });
        Ok(())
    }

    fn snapshot_get(&self, _owner_user_id: String) -> Result<MutualGraphSnapshotOutput> {
        panic!("list requests must not read the graph snapshot")
    }

    fn snapshot_commit(
        &self,
        _owner_user_id: String,
        _entries: Vec<MutualGraphSnapshotEntryInput>,
        _meta: Vec<MutualGraphMetaInput>,
    ) -> Result<()> {
        panic!("list requests must not replace the graph snapshot")
    }
}

struct ResponsePort<F> {
    status: i32,
    rows: Value,
    before_response: F,
    sent: Mutex<Vec<VrchatRequest>>,
}

impl<F: Fn() + Send + Sync> VrchatRequestPort for ResponsePort<F> {
    fn send(&self, input: VrchatRequest, _scope: VrchatScope) -> VrchatRequestFuture<'_> {
        self.sent.lock().unwrap().push(input);
        Box::pin(async {
            (self.before_response)();
            Ok(VrchatResponse {
                status: self.status,
                data: self.rows.to_string(),
            })
        })
    }
}

#[tokio::test]
async fn non_friend_and_pending_request_lists_only_backfill_after_friend_add() -> Result<()> {
    let (_dir, runtime, session) = runtime_with_active_session("mutual-list-pending")?;
    runtime.sync_friend_baseline(&session, HashMap::new())?;
    let store = RecordingStore::default();
    let remote = ResponsePort {
        status: 200,
        rows: json!([{ "id": "usr_mutual", "displayName": "Mutual" }]),
        before_response: || {},
        sent: Mutex::default(),
    };
    let deps = MutualGraphRequestDeps::new(&store, &remote, runtime.auth_scope());

    for pending in [false, true] {
        runtime.runtime().record_user_profile(
            &session.endpoint,
            &json!({
                "id": "usr_target",
                "displayName": "Target",
                "isFriend": false,
                "outgoingRequest": pending
            }),
        );
        let result = get_user_mutual_friends_list(
            deps,
            runtime.runtime(),
            UserMutualFriendsListInput {
                user_id: "usr_target".into(),
            },
            None,
        )
        .await?;
        assert_eq!(result.rows, vec![RawJson::from(remote.rows[0].clone())]);
        let sent = remote.sent.lock().unwrap().pop().unwrap();
        assert_eq!(sent.method.as_deref(), Some("GET"));
        assert_eq!(
            sent.path.as_deref(),
            Some("users/usr%5Ftarget/mutuals/friends")
        );
        assert_eq!(sent.endpoint.as_deref(), Some(session.endpoint.as_str()));
        assert!(!result.persisted);
        assert!(store.commits.lock().unwrap().is_empty());
    }

    runtime.handle_active_friend_ws_message_for_test(&RealtimeWsMessagePayload {
        json: json!({
            "type": "friend-add",
            "content": {
                "userId": "usr_target",
                "user": { "id": "usr_target", "displayName": "Target" }
            }
        }),
        raw: "{}".into(),
        received_at: "2026-08-30T00:00:00Z".into(),
    });
    let result = get_user_mutual_friends_list(
        deps,
        runtime.runtime(),
        UserMutualFriendsListInput {
            user_id: "usr_target".into(),
        },
        None,
    )
    .await?;
    assert!(result.persisted);
    assert_eq!(
        *store.commits.lock().unwrap(),
        vec![GraphCommit {
            owner_user_id: session.user_id,
            friend_id: "usr_target".into(),
            mutual_ids: Some(vec!["usr_mutual".into()]),
            total_count: Some(1),
            opted_out: false,
        }]
    );
    Ok(())
}

#[tokio::test]
async fn empty_non_friend_list_does_not_create_an_isolated_node() -> Result<()> {
    let (_dir, runtime, session) = runtime_with_active_session("mutual-list-empty")?;
    runtime.sync_friend_baseline(&session, HashMap::new())?;
    let store = RecordingStore::default();
    let remote = ResponsePort {
        status: 200,
        rows: json!([]),
        before_response: || {},
        sent: Mutex::default(),
    };
    let result = get_user_mutual_friends_list(
        MutualGraphRequestDeps::new(&store, &remote, runtime.auth_scope()),
        runtime.runtime(),
        UserMutualFriendsListInput {
            user_id: "usr_target".into(),
        },
        None,
    )
    .await?;
    assert!(result.rows.is_empty());
    assert!(!result.persisted);
    assert!(store.commits.lock().unwrap().is_empty());
    Ok(())
}

#[tokio::test]
async fn unavailable_lists_only_update_opt_out_metadata_for_current_friends() -> Result<()> {
    for status in [403, 404] {
        for is_friend in [false, true] {
            let (_dir, runtime, session) = runtime_with_active_session("mutual-list-opt-out")?;
            runtime.sync_friend_baseline(&session, HashMap::new())?;
            if is_friend {
                assert_eq!(
                    runtime.runtime().apply_synthetic_trusted_friend_add(
                        &OwnerId::new(&session.user_id),
                        &session.endpoint,
                        "usr_target",
                        json!({ "id": "usr_target", "displayName": "Target" }),
                        "2026-08-30T00:00:00Z".into(),
                    ),
                    SyntheticFriendEventOutcome::Applied
                );
            }
            let store = RecordingStore::default();
            let remote = ResponsePort {
                status,
                rows: json!({}),
                before_response: || {},
                sent: Mutex::default(),
            };
            let result = get_user_mutual_friends_list(
                MutualGraphRequestDeps::new(&store, &remote, runtime.auth_scope()),
                runtime.runtime(),
                UserMutualFriendsListInput {
                    user_id: "usr_target".into(),
                },
                None,
            )
            .await;
            assert!(result.is_err());
            let commits = store.commits.lock().unwrap();
            if is_friend {
                assert_eq!(
                    *commits,
                    vec![GraphCommit {
                        owner_user_id: session.user_id,
                        friend_id: "usr_target".into(),
                        mutual_ids: None,
                        total_count: None,
                        opted_out: true,
                    }]
                );
            } else {
                assert!(commits.is_empty());
            }
        }
    }
    Ok(())
}

#[tokio::test]
async fn friend_removed_during_list_request_is_not_backfilled() -> Result<()> {
    let (_dir, runtime, session) = runtime_with_active_session("mutual-list-unfriend")?;
    runtime.sync_friend_baseline(&session, HashMap::new())?;
    assert_eq!(
        runtime.runtime().apply_synthetic_trusted_friend_add(
            &OwnerId::new(&session.user_id),
            &session.endpoint,
            "usr_target",
            json!({ "id": "usr_target", "displayName": "Target" }),
            "2026-08-30T00:00:00Z".into(),
        ),
        SyntheticFriendEventOutcome::Applied
    );
    let store = RecordingStore::default();
    let remote = ResponsePort {
        status: 200,
        rows: json!([{ "id": "usr_mutual" }]),
        before_response: || {
            assert_eq!(
                runtime.runtime().apply_synthetic_friend_delete(
                    &OwnerId::new(&session.user_id),
                    &session.endpoint,
                    "usr_target",
                    "2026-08-30T00:00:01Z".into(),
                ),
                SyntheticFriendEventOutcome::Applied
            );
        },
        sent: Mutex::default(),
    };
    let result = get_user_mutual_friends_list(
        MutualGraphRequestDeps::new(&store, &remote, runtime.auth_scope()),
        runtime.runtime(),
        UserMutualFriendsListInput {
            user_id: "usr_target".into(),
        },
        None,
    )
    .await?;
    assert_eq!(result.rows.len(), 1);
    assert!(!result.persisted);
    assert!(store.commits.lock().unwrap().is_empty());
    Ok(())
}

struct ActingRefreshClient {
    calls: Mutex<Vec<(String, VrchatRequest)>>,
}

impl crate::accounts::ActingAccountClient for ActingRefreshClient {
    fn send<'a>(
        &'a self,
        acting_user_id: &'a OwnerId,
        request: VrchatRequest,
        _scope: VrchatScope,
    ) -> crate::accounts::ActingAccountFuture<'a> {
        self.calls
            .lock()
            .unwrap()
            .push((acting_user_id.as_str().to_string(), request));
        Box::pin(async {
            Ok(VrchatResponse {
                status: 200,
                data: json!([{ "id": "usr_mutual" }]).to_string(),
            })
        })
    }

    fn endpoint(&self, _acting_user_id: &OwnerId) -> Result<String> {
        Ok("https://api.example.test/api/1".into())
    }
}

#[tokio::test]
async fn friend_refresh_with_acting_identity_uses_the_isolated_client() -> Result<()> {
    let (_dir, runtime, _session) = runtime_with_active_session("mutual-refresh-acting")?;
    runtime
        .auth_scope()
        .set("usr_main", "https://api.vrchat.cloud/api/1");
    let store = RecordingStore::default();
    // 主会话端口收到任何请求都会暴露为 500。
    let remote = ResponsePort {
        status: 500,
        rows: json!({}),
        before_response: || {},
        sent: Mutex::default(),
    };
    let acting = ActingRefreshClient {
        calls: Mutex::new(Vec::new()),
    };
    let deps =
        MutualGraphRequestDeps::new(&store, &remote, runtime.auth_scope()).with_acting(&acting);

    let output = refresh_mutual_graph_friend(
        deps,
        MutualGraphFriendRefreshInput {
            owner_user_id: OwnerId::new("usr_other"),
            friend_id: "usr_friend".into(),
        },
    )
    .await?;

    assert_eq!(output.status, MutualGraphFriendRefreshStatus::Refreshed);
    assert!(remote.sent.lock().unwrap().is_empty());
    let calls = acting.calls.lock().unwrap();
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0].0, "usr_other");
    assert!(calls[0]
        .1
        .path
        .as_deref()
        .unwrap_or_default()
        .contains("mutual"));
    // 结果写副号自己的 owner 分表。
    let commits = store.commits.lock().unwrap();
    assert_eq!(commits.len(), 1);
    assert_eq!(commits[0].owner_user_id, "usr_other");
    assert_eq!(
        commits[0].mutual_ids.as_deref(),
        Some(["usr_mutual".to_string()].as_slice())
    );
    Ok(())
}

#[tokio::test]
async fn mutual_friends_list_with_acting_identity_uses_the_isolated_client() -> Result<()> {
    let (_dir, runtime, _session) = runtime_with_active_session("mutual-list-acting")?;
    runtime
        .auth_scope()
        .set("usr_main", "https://api.vrchat.cloud/api/1");
    let store = RecordingStore::default();
    let remote = ResponsePort {
        status: 500,
        rows: json!({}),
        before_response: || {},
        sent: Mutex::default(),
    };
    let acting = ActingRefreshClient {
        calls: Mutex::new(Vec::new()),
    };
    let deps =
        MutualGraphRequestDeps::new(&store, &remote, runtime.auth_scope()).with_acting(&acting);

    let result = get_user_mutual_friends_list(
        deps,
        runtime.runtime(),
        UserMutualFriendsListInput {
            user_id: "usr_target".into(),
        },
        Some(&OwnerId::new("usr_other")),
    )
    .await?;

    assert_eq!(
        result.rows,
        vec![RawJson::from(json!([{ "id": "usr_mutual" }])[0].clone())]
    );
    assert!(!result.persisted);
    assert!(store.commits.lock().unwrap().is_empty());
    assert!(remote.sent.lock().unwrap().is_empty());
    let calls = acting.calls.lock().unwrap();
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0].0, "usr_other");
    assert_eq!(
        calls[0].1.path.as_deref(),
        Some("users/usr%5Ftarget/mutuals/friends")
    );
    assert_eq!(
        calls[0].1.endpoint.as_deref(),
        Some("https://api.example.test/api/1")
    );
    Ok(())
}
