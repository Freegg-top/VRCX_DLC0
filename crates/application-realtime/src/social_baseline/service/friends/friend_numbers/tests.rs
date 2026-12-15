use std::sync::Arc;

use vrcx_0_application_core::{ConfigStore, MemoryConfigStore, NoopWebClientPort, WebClient};
use vrcx_0_contracts::friend_log::FriendLogCurrentEntryInput;
use vrcx_0_contracts::vrchat_api::{VrchatRequest, VrchatResponse, VrchatScope};

use super::*;
use crate::test_store::TestRealtimeStore;

fn test_deps() -> (
    SocialBaselineDeps,
    Arc<TestRealtimeStore>,
    Arc<MemoryConfigStore>,
) {
    let store = Arc::new(TestRealtimeStore::default());
    let config = Arc::new(MemoryConfigStore::default());
    let deps = SocialBaselineDeps::new(
        Arc::clone(&store) as Arc<dyn RealtimeStore>,
        Arc::clone(&config) as Arc<dyn ConfigStore>,
        Arc::new(silent_remote_requests()),
        Arc::new(WebClient::new(NoopWebClientPort)),
        vrcx_0_application_core::RuntimeAuthScope::new(),
    );
    (deps, store, config)
}

/// 请求构造器：命令层只关心路径，这里给出最小可用的请求。
struct SilentRequests;

impl crate::RealtimeRemoteRequests for SilentRequests {
    fn current_user(&self, endpoint: String) -> Result<VrchatRequest> {
        Ok(request(endpoint, "auth/user"))
    }

    fn user(&self, endpoint: String, user_id: String) -> Result<(String, VrchatRequest)> {
        Ok((user_id.clone(), request(endpoint, "users")))
    }

    fn profile(&self, endpoint: String, _user_id: String) -> Result<(String, VrchatRequest)> {
        Ok((String::new(), request(endpoint, "profile")))
    }

    fn user_groups(&self, endpoint: String, _user_id: String) -> Result<(String, VrchatRequest)> {
        Ok((String::new(), request(endpoint, "groups")))
    }

    fn friend_status(&self, endpoint: String, _user_id: String) -> Result<(String, VrchatRequest)> {
        Ok((String::new(), request(endpoint, "status")))
    }

    fn favorite_limits(&self, endpoint: String) -> Result<VrchatRequest> {
        Ok(request(endpoint, "limits"))
    }

    fn favorites(&self, endpoint: String, _n: i32, _offset: i32) -> Result<VrchatRequest> {
        Ok(request(endpoint, "favorites"))
    }

    fn favorite_groups(&self, endpoint: String, _n: i32, _offset: i32) -> Result<VrchatRequest> {
        Ok(request(endpoint, "favorite-groups"))
    }

    fn friends(
        &self,
        endpoint: String,
        _offline: bool,
        _n: i32,
        _offset: i32,
    ) -> Result<VrchatRequest> {
        Ok(request(endpoint, "friends"))
    }

    fn world(&self, endpoint: String, world_id: String) -> Result<(String, VrchatRequest)> {
        Ok((world_id, request(endpoint, "world")))
    }

    fn group(&self, endpoint: String, _group_id: String) -> Result<VrchatRequest> {
        Ok(request(endpoint, "group"))
    }

    fn user_mutual_friends(
        &self,
        endpoint: String,
        _user_id: String,
        _n: i32,
        _offset: i32,
    ) -> Result<(String, VrchatRequest)> {
        Ok((String::new(), request(endpoint, "mutual")))
    }

    fn invite_send(
        &self,
        endpoint: String,
        _receiver_user_id: String,
        _body: Value,
    ) -> Result<(String, VrchatRequest)> {
        Ok((String::new(), request(endpoint, "invite")))
    }

    fn notification_hide(
        &self,
        endpoint: String,
        _notification_id: String,
        _version: i64,
        _notification_type: String,
        _sender_user_id: String,
    ) -> Result<(String, VrchatRequest)> {
        Ok((String::new(), request(endpoint, "hide")))
    }

    fn notification_respond(
        &self,
        endpoint: String,
        _notification_id: String,
        _response_type: String,
        _response_data: Value,
    ) -> Result<(String, VrchatRequest)> {
        Ok((String::new(), request(endpoint, "respond")))
    }
}

fn silent_remote_requests() -> SilentRequests {
    SilentRequests
}

fn request(endpoint: String, path: &str) -> VrchatRequest {
    VrchatRequest {
        endpoint: Some(endpoint),
        path: Some(path.to_string()),
        method: Some("GET".into()),
        ..Default::default()
    }
}

/// 用 fixed 载荷代替 `currentUser` 的发送器（与「聚焦副账号」同一条路径）。
fn current_user_sender(payload: String) -> BaselineActingSend {
    Arc::new(move |_request: VrchatRequest, _scope: VrchatScope| {
        let payload = payload.clone();
        Box::pin(async move {
            Ok(VrchatResponse {
                status: 200,
                data: payload,
            })
        })
            as std::pin::Pin<Box<dyn std::future::Future<Output = Result<VrchatResponse>> + Send>>
    })
}

fn current_user_payload(user_id: &str, friends: &[&str]) -> String {
    serde_json::json!({
        "id": user_id,
        "friends": friends,
        "onlineFriends": [],
        "activeFriends": [],
        "offlineFriends": [],
    })
    .to_string()
}

fn seed_roster(store: &TestRealtimeStore, user_id: &str, rows: &[(&str, &str, i64)]) {
    let entries = rows
        .iter()
        .map(
            |(friend_id, display_name, number)| FriendLogCurrentEntryInput {
                user_id: (*friend_id).to_string(),
                display_name: (*display_name).to_string(),
                trust_level: Some("Known".into()),
                friend_number: Value::from(*number),
                avatar_url: String::new(),
                profile_json: None,
            },
        )
        .collect();
    <TestRealtimeStore as RealtimeStore>::friend_log_replace_current(
        store,
        user_id,
        entries,
        vrcx_0_contracts::friend_log::FriendLogReplaceOptionsInput::default(),
    )
    .unwrap();
}

fn numbers(store: &TestRealtimeStore, user_id: &str) -> Vec<(String, i64)> {
    <TestRealtimeStore as RealtimeStore>::friend_log_current_list(store, user_id)
        .unwrap()
        .into_iter()
        .map(|row| (row.user_id, row.friend_number))
        .collect()
}

/// 名册读取顺序无关的断言口径（测试存储按写入顺序返回行）。
fn sorted_numbers(store: &TestRealtimeStore, user_id: &str) -> Vec<(String, i64)> {
    let mut rows = numbers(store, user_id);
    rows.sort();
    rows
}

fn pending_list(config: &MemoryConfigStore) -> Vec<String> {
    <MemoryConfigStore as ConfigStore>::get_json(
        config,
        FRIEND_NUMBER_REPAIR_PENDING_CONFIG_KEY,
        Value::Array(Vec::new()),
    )
    .unwrap()
    .as_array()
    .map(|values| {
        values
            .iter()
            .filter_map(Value::as_str)
            .map(str::to_string)
            .collect()
    })
    .unwrap_or_default()
}

#[test]
fn table_prefix_matches_the_persistence_rule() {
    assert_eq!(user_friend_table_prefix(" usr_self "), "usrself");
    assert_eq!(user_friend_table_prefix("usr-abc"), "usrabc");
    assert_eq!(user_friend_table_prefix("1abc"), "_1abc");
}

#[test]
fn snapshot_view_exposes_only_the_friends_array_order() {
    let view = CurrentUserSnapshotView::from_raw(&serde_json::json!({
        "id": "usr_self",
        "friends": ["usr_b", "usr_a"],
        "onlineFriends": ["usr_online"],
        "activeFriends": ["usr_active"],
        "offlineFriends": ["usr_a"],
    }));

    assert_eq!(
        view.friend_ids,
        vec!["usr_b".to_string(), "usr_a".to_string()]
    );
    // 名册顺序仍然带上分类数组里的补充 id（防御载荷不完整）。
    assert!(view.state_order_ids.contains(&"usr_online".to_string()));
}

#[test]
fn pending_flag_is_scoped_per_account_and_idempotent() {
    let config = MemoryConfigStore::default();
    assert!(!friend_number_repair_pending(&config, "usr_self"));

    record_friend_number_repair_pending(&config, "usr_self").unwrap();
    record_friend_number_repair_pending(&config, "usr_self").unwrap();
    record_friend_number_repair_pending(&config, "usr_other").unwrap();

    assert!(friend_number_repair_pending(&config, "usr_self"));
    assert!(friend_number_repair_pending(&config, "usr_other"));
    assert_eq!(
        pending_list(&config),
        vec!["usrother".to_string(), "usrself".to_string()]
    );

    clear_friend_number_repair_pending(&config, "usr_self").unwrap();
    assert!(!friend_number_repair_pending(&config, "usr_self"));
    assert!(friend_number_repair_pending(&config, "usr_other"));

    clear_friend_number_repair_pending(&config, "usr_other").unwrap();
    assert!(pending_list(&config).is_empty());
}

#[test]
fn recording_a_blank_account_is_rejected() {
    let config = MemoryConfigStore::default();

    assert!(record_friend_number_repair_pending(&config, "   ").is_err());
    assert!(pending_list(&config).is_empty());
}

#[test]
fn consume_without_the_flag_never_touches_numbers() {
    let (deps, store, config) = test_deps();
    seed_roster(
        &store,
        "usr_self",
        &[("usr_a", "Alice", 7), ("usr_b", "Bob", 3)],
    );

    consume_pending_friend_number_repair(
        deps.store.as_ref(),
        deps.config.as_ref(),
        "usr_self",
        &["usr_a".to_string(), "usr_b".to_string()],
    );

    assert_eq!(
        numbers(&store, "usr_self"),
        sorted_numbers(&store, "usr_self")
    );
    assert!(!friend_number_repair_pending(config.as_ref(), "usr_self"));
}

#[test]
fn consume_with_the_flag_repairs_and_clears_it() {
    let (deps, store, config) = test_deps();
    seed_roster(
        &store,
        "usr_self",
        &[("usr_a", "Alice", 7), ("usr_b", "Bob", 3)],
    );
    record_friend_number_repair_pending(config.as_ref(), "usr_self").unwrap();

    consume_pending_friend_number_repair(
        deps.store.as_ref(),
        deps.config.as_ref(),
        "usr_self",
        &["usr_a".to_string(), "usr_b".to_string()],
    );

    assert_eq!(
        numbers(&store, "usr_self"),
        vec![("usr_a".to_string(), 1), ("usr_b".to_string(), 2)]
    );
    assert!(!friend_number_repair_pending(config.as_ref(), "usr_self"));
}

#[test]
fn consume_for_another_account_leaves_this_account_alone() {
    let (deps, store, config) = test_deps();
    seed_roster(
        &store,
        "usr_self",
        &[("usr_a", "Alice", 7), ("usr_b", "Bob", 3)],
    );
    record_friend_number_repair_pending(config.as_ref(), "usr_other").unwrap();

    consume_pending_friend_number_repair(
        deps.store.as_ref(),
        deps.config.as_ref(),
        "usr_self",
        &["usr_a".to_string(), "usr_b".to_string()],
    );

    assert_eq!(
        numbers(&store, "usr_self"),
        sorted_numbers(&store, "usr_self")
    );
    assert!(friend_number_repair_pending(config.as_ref(), "usr_other"));
}

#[test]
fn a_failed_repair_keeps_the_flag_for_a_later_retry() {
    let (deps, store, config) = test_deps();
    seed_roster(
        &store,
        "usr_self",
        &[("usr_a", "Alice", 7), ("usr_b", "Bob", 3)],
    );
    record_friend_number_repair_pending(config.as_ref(), "usr_self").unwrap();
    store.set_fail_writes(true);

    consume_pending_friend_number_repair(
        deps.store.as_ref(),
        deps.config.as_ref(),
        "usr_self",
        &["usr_a".to_string(), "usr_b".to_string()],
    );
    store.set_fail_writes(false);

    assert_eq!(
        numbers(&store, "usr_self"),
        sorted_numbers(&store, "usr_self")
    );
    assert!(
        friend_number_repair_pending(config.as_ref(), "usr_self"),
        "a failed repair must keep the pending flag"
    );
}

#[tokio::test]
async fn manual_repair_renumbers_to_the_official_order_and_appends_leftovers() {
    let (deps, store, _config) = test_deps();
    seed_roster(
        &store,
        "usr_self",
        &[
            ("usr_a", "Alice", 5),
            ("usr_b", "Bob", 9),
            ("usr_c", "Carol", 3),
        ],
    );
    let send = current_user_sender(current_user_payload("usr_self", &["usr_c", "usr_b"]));

    let output = repair_friend_numbers(
        &deps,
        "usr_self",
        "https://api.vrchat.cloud/api/1",
        Some(send),
    )
    .await
    .unwrap();

    assert_eq!(
        output,
        FriendNumberRepairOutput {
            total: 3,
            renumbered: 2,
            appended: 1,
            // c(3→1)、b(9→2)、a(5→3) 三行都被改写。
            changed: 3,
            ordered_count: 2,
        }
    );
    assert_eq!(
        numbers(&store, "usr_self"),
        vec![
            ("usr_c".to_string(), 1),
            ("usr_b".to_string(), 2),
            ("usr_a".to_string(), 3),
        ]
    );
}

#[tokio::test]
async fn manual_repair_clears_a_leftover_pending_flag() {
    let (deps, store, config) = test_deps();
    seed_roster(
        &store,
        "usr_self",
        &[("usr_a", "Alice", 7), ("usr_b", "Bob", 3)],
    );
    record_friend_number_repair_pending(config.as_ref(), "usr_self").unwrap();
    let send = current_user_sender(current_user_payload("usr_self", &["usr_b", "usr_a"]));

    repair_friend_numbers(
        &deps,
        "usr_self",
        "https://api.vrchat.cloud/api/1",
        Some(send),
    )
    .await
    .unwrap();

    assert!(!friend_number_repair_pending(config.as_ref(), "usr_self"));
}

#[tokio::test]
async fn repair_refuses_an_incomplete_or_empty_friend_list() {
    let (deps, store, _config) = test_deps();
    seed_roster(
        &store,
        "usr_self",
        &[("usr_a", "Alice", 7), ("usr_b", "Bob", 3)],
    );

    let incomplete = current_user_sender(
        serde_json::json!({ "id": "usr_self", "onlineFriends": ["usr_a"] }).to_string(),
    );
    assert!(repair_friend_numbers(
        &deps,
        "usr_self",
        "https://api.vrchat.cloud/api/1",
        Some(incomplete),
    )
    .await
    .is_err());

    let empty = current_user_sender(current_user_payload("usr_self", &[]));
    assert!(repair_friend_numbers(
        &deps,
        "usr_self",
        "https://api.vrchat.cloud/api/1",
        Some(empty),
    )
    .await
    .is_err());

    // 整体失败，不做部分重编。
    assert_eq!(
        numbers(&store, "usr_self"),
        sorted_numbers(&store, "usr_self")
    );
}

#[tokio::test]
async fn repair_refuses_a_friend_list_of_another_account() {
    let (deps, store, _config) = test_deps();
    seed_roster(&store, "usr_self", &[("usr_a", "Alice", 7)]);
    let send = current_user_sender(current_user_payload("usr_someone_else", &["usr_a"]));

    let result = repair_friend_numbers(
        &deps,
        "usr_self",
        "https://api.vrchat.cloud/api/1",
        Some(send),
    )
    .await;

    assert!(result.is_err());
    assert_eq!(numbers(&store, "usr_self"), vec![("usr_a".to_string(), 7)]);
}

#[tokio::test]
async fn repair_requires_an_owner_user_id() {
    let (deps, store, _config) = test_deps();
    seed_roster(&store, "usr_self", &[("usr_a", "Alice", 7)]);
    let send = current_user_sender(current_user_payload("usr_self", &["usr_a"]));

    let result =
        repair_friend_numbers(&deps, "  ", "https://api.vrchat.cloud/api/1", Some(send)).await;

    assert!(result.is_err());
}

#[tokio::test]
async fn repair_without_an_acting_sender_fails_instead_of_using_a_stale_session() {
    let (deps, store, _config) = test_deps();
    seed_roster(&store, "usr_self", &[("usr_a", "Alice", 7)]);

    // NoopWebClient 不会返回 currentUser：整体报错，绝不半途改号。
    let result =
        repair_friend_numbers(&deps, "usr_self", "https://api.vrchat.cloud/api/1", None).await;

    assert!(result.is_err());
    assert_eq!(numbers(&store, "usr_self"), vec![("usr_a".to_string(), 7)]);
}

fn friend_record(id: &str, display_name: &str) -> vrcx_0_core::friends::FriendRecord {
    vrcx_0_core::friends::FriendRecord {
        id: id.to_string(),
        display_name: display_name.into(),
        ..Default::default()
    }
}

#[test]
fn roster_reconciliation_keeps_the_repaired_numbers() {
    let (deps, store, config) = test_deps();
    seed_roster(
        &store,
        "usr_self",
        &[
            ("usr_a", "Alice", 5),
            ("usr_b", "Bob", 9),
            ("usr_c", "Carol", 3),
        ],
    );
    record_friend_number_repair_pending(config.as_ref(), "usr_self").unwrap();
    consume_pending_friend_number_repair(
        deps.store.as_ref(),
        deps.config.as_ref(),
        "usr_self",
        &[
            "usr_b".to_string(),
            "usr_c".to_string(),
            "usr_a".to_string(),
        ],
    );
    assert_eq!(
        numbers(&store, "usr_self"),
        vec![
            ("usr_b".to_string(), 1),
            ("usr_c".to_string(), 2),
            ("usr_a".to_string(), 3),
        ]
    );

    // 基线随后的名册核对：改名那一行的 upsert 也必须沿用重编后的号，
    // 不能被「保号」之外的新号分配改掉。
    config
        .set_bool("friendLogInit_usr_self", true)
        .expect("init flag");
    let friends_by_id = std::collections::HashMap::from([
        ("usr_a".to_string(), friend_record("usr_a", "Alice")),
        ("usr_b".to_string(), friend_record("usr_b", "Bob Renamed")),
        ("usr_c".to_string(), friend_record("usr_c", "Carol")),
    ]);
    crate::social_baseline::service::friends::baseline::reconcile_friend_roster_records(
        deps.store.as_ref(),
        deps.config.as_ref(),
        "usr_self",
        &friends_by_id,
        Some(&[
            "usr_b".to_string(),
            "usr_c".to_string(),
            "usr_a".to_string(),
        ]),
        true,
        &crate::social_baseline::service::friends::FriendStatusVerdicts::default(),
    );

    assert_eq!(
        numbers(&store, "usr_self"),
        vec![
            ("usr_b".to_string(), 1),
            ("usr_c".to_string(), 2),
            ("usr_a".to_string(), 3),
        ]
    );
}

#[test]
fn first_time_roster_init_keeps_the_repaired_numbers() {
    let (deps, store, config) = test_deps();
    seed_roster(
        &store,
        "usr_self",
        &[("usr_a", "Alice", 5), ("usr_b", "Bob", 9)],
    );
    record_friend_number_repair_pending(config.as_ref(), "usr_self").unwrap();
    consume_pending_friend_number_repair(
        deps.store.as_ref(),
        deps.config.as_ref(),
        "usr_self",
        &["usr_b".to_string(), "usr_a".to_string()],
    );

    // 没有初始化键 → 走首次初始化（整表 replace）也必须保号。
    let friends_by_id = std::collections::HashMap::from([
        ("usr_a".to_string(), friend_record("usr_a", "Alice")),
        ("usr_b".to_string(), friend_record("usr_b", "Bob")),
        ("usr_new".to_string(), friend_record("usr_new", "Newcomer")),
    ]);
    crate::social_baseline::service::friends::baseline::reconcile_friend_roster_records(
        deps.store.as_ref(),
        deps.config.as_ref(),
        "usr_self",
        &friends_by_id,
        Some(&[
            "usr_b".to_string(),
            "usr_a".to_string(),
            "usr_new".to_string(),
        ]),
        true,
        &crate::social_baseline::service::friends::FriendStatusVerdicts::default(),
    );

    let by_id = sorted_numbers(&store, "usr_self");
    assert_eq!(
        by_id,
        vec![
            ("usr_a".to_string(), 2),
            ("usr_b".to_string(), 1),
            ("usr_new".to_string(), 3),
        ]
    );
}

#[test]
fn repair_owner_resolution_prefers_the_acting_account_and_rejects_missing_ids() {
    // 不指定动作身份：修活跃账号。
    let owner = resolve_repair_owner("usr_active", "").unwrap();
    assert_eq!(owner.as_str(), "usr_active");
    let owner = resolve_repair_owner("usr_active", "   ").unwrap();
    assert_eq!(owner.as_str(), "usr_active");
    // 指定了别的账号：只修它（凭据校验在动作身份适配器里）。
    let owner = resolve_repair_owner("usr_active", " usr_other ").unwrap();
    assert_eq!(owner.as_str(), "usr_other");
    // 指定账号 == 活跃账号：主会话路径，结果是同一个账号。
    let owner = resolve_repair_owner("usr_active", "usr_active").unwrap();
    assert_eq!(owner.as_str(), "usr_active");
    // 两个都拿不到：拒绝。
    assert!(resolve_repair_owner("", "").is_err());
    assert!(resolve_repair_owner("   ", "").is_err());
}

#[tokio::test]
async fn manual_repair_reports_only_the_rows_that_actually_moved() {
    let (deps, store, _config) = test_deps();
    // 大部分号已经正确，官方序只在尾部把 d/e 换了位置。
    seed_roster(
        &store,
        "usr_self",
        &[
            ("usr_a", "Alice", 1),
            ("usr_b", "Bob", 2),
            ("usr_c", "Carol", 3),
            ("usr_d", "Dave", 4),
            ("usr_e", "Eve", 5),
        ],
    );
    let send = current_user_sender(current_user_payload(
        "usr_self",
        &["usr_a", "usr_b", "usr_c", "usr_e", "usr_d"],
    ));

    let output = repair_friend_numbers(
        &deps,
        "usr_self",
        "https://api.vrchat.cloud/api/1",
        Some(send),
    )
    .await
    .unwrap();

    assert_eq!(output.total, 5);
    // 整段仍在官方序 1..=N 里。
    assert_eq!(output.renumbered, 5);
    assert_eq!(output.appended, 0);
    // 只有被换位的两行算「调整」。
    assert_eq!(output.changed, 2);
    assert_eq!(output.ordered_count, 5);
    assert_eq!(
        numbers(&store, "usr_self"),
        vec![
            ("usr_a".to_string(), 1),
            ("usr_b".to_string(), 2),
            ("usr_c".to_string(), 3),
            ("usr_e".to_string(), 4),
            ("usr_d".to_string(), 5),
        ]
    );
}

#[tokio::test]
async fn manual_repair_of_an_already_correct_roster_reports_zero_changes() {
    let (deps, store, _config) = test_deps();
    seed_roster(
        &store,
        "usr_self",
        &[
            ("usr_a", "Alice", 1),
            ("usr_b", "Bob", 2),
            ("usr_c", "Carol", 3),
        ],
    );
    let send = current_user_sender(current_user_payload(
        "usr_self",
        &["usr_a", "usr_b", "usr_c"],
    ));

    let output = repair_friend_numbers(
        &deps,
        "usr_self",
        "https://api.vrchat.cloud/api/1",
        Some(send),
    )
    .await
    .unwrap();

    assert_eq!(output.renumbered, 3);
    assert_eq!(output.appended, 0);
    assert_eq!(output.changed, 0);
}
