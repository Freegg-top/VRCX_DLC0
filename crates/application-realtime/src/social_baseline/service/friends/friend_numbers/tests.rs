use std::collections::HashMap;
use std::sync::Arc;

use serde_json::Value;
use vrcx_0_application_core::{ConfigStore, MemoryConfigStore, NoopWebClientPort, WebClient};
use vrcx_0_contracts::friend_log::{FriendLogCurrentEntryInput, FriendLogHistoryEntryInput};
use vrcx_0_contracts::vrchat_api::{VrchatRequest, VrchatResponse, VrchatScope};

use super::*;
use crate::test_store::TestRealtimeStore;
use crate::RealtimeStore;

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

fn seed_friend_event(store: &TestRealtimeStore, user_id: &str, friend_id: &str, created_at: &str) {
    seed_friend_log_event(store, user_id, friend_id, "Friend", created_at);
}

fn seed_friend_log_event(
    store: &TestRealtimeStore,
    user_id: &str,
    friend_id: &str,
    entry_type: &str,
    created_at: &str,
) {
    <TestRealtimeStore as crate::SocialMutationStore>::add_friend_history(
        store,
        user_id,
        vec![FriendLogHistoryEntryInput {
            row_id: Value::Null,
            created_at: created_at.to_string(),
            r#type: entry_type.to_string(),
            user_id: friend_id.to_string(),
            display_name: String::new(),
            previous_display_name: String::new(),
            trust_level: String::new(),
            previous_trust_level: String::new(),
            friend_number: Value::Null,
        }],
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

fn numbers_by_id(store: &TestRealtimeStore, user_id: &str) -> HashMap<String, i64> {
    numbers(store, user_id).into_iter().collect()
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

#[tokio::test]
async fn manual_repair_renumbers_by_added_order_and_appends_leftovers() {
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
    // 好友数组兜底顺序故意与事件时间相反：主序应取最近一次 Friend 事件时间。
    seed_friend_event(&store, "usr_self", "usr_c", "2026-01-01T00:00:00.000Z");
    seed_friend_event(&store, "usr_self", "usr_b", "2026-02-01T00:00:00.000Z");
    let send = current_user_sender(current_user_payload("usr_self", &["usr_b", "usr_c"]));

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
async fn manual_repair_uses_latest_friend_event_and_falls_back_to_friends_array_order() {
    let (deps, store, _config) = test_deps();
    seed_roster(
        &store,
        "usr_self",
        &[
            ("usr_newest", "Newest", 4),
            ("usr_no_event", "NoEvent", 3),
            ("usr_oldest", "Oldest", 2),
            ("usr_readded", "Readded", 1),
        ],
    );
    // 被删过又重新加回：必须看「最近一次」Friend 事件（2025-06-01），不是旧的。
    seed_friend_event(
        &store,
        "usr_self",
        "usr_readded",
        "2024-01-01T00:00:00.000Z",
    );
    seed_friend_log_event(
        &store,
        "usr_self",
        "usr_readded",
        "Unfriend",
        "2024-06-01T00:00:00.000Z",
    );
    seed_friend_event(
        &store,
        "usr_self",
        "usr_readded",
        "2025-06-01T00:00:00.000Z",
    );
    seed_friend_event(&store, "usr_self", "usr_oldest", "2025-01-01T00:00:00.000Z");
    seed_friend_event(&store, "usr_self", "usr_newest", "2026-01-01T00:00:00.000Z");
    let send = current_user_sender(current_user_payload(
        "usr_self",
        &["usr_newest", "usr_no_event", "usr_oldest", "usr_readded"],
    ));

    repair_friend_numbers(
        &deps,
        "usr_self",
        "https://api.vrchat.cloud/api/1",
        Some(send),
    )
    .await
    .unwrap();

    // 有时刻的好友按时间排（oldest < readded < newest），填进它们在 friends
    // 数组里的位置；没有事件记录的 usr_no_event 留在数组原来的位置兜底。
    assert_eq!(
        numbers_by_id(&store, "usr_self"),
        HashMap::from([
            ("usr_oldest".to_string(), 1),
            ("usr_no_event".to_string(), 2),
            ("usr_readded".to_string(), 3),
            ("usr_newest".to_string(), 4),
        ])
    );
}

#[tokio::test]
async fn manual_repair_breaks_equal_friend_event_times_by_friends_array_order() {
    let (deps, store, _config) = test_deps();
    seed_roster(
        &store,
        "usr_self",
        &[("usr_a", "Alpha", 1), ("usr_b", "Beta", 2)],
    );
    // 同一批迁移留下的相同时间戳：按 friends 数组顺序稳定兜底，不看 user_id 字典序。
    seed_friend_event(&store, "usr_self", "usr_a", "2026-07-07T12:00:00.000Z");
    seed_friend_event(&store, "usr_self", "usr_b", "2026-07-07T12:00:00.000Z");
    let send = current_user_sender(current_user_payload("usr_self", &["usr_b", "usr_a"]));

    repair_friend_numbers(
        &deps,
        "usr_self",
        "https://api.vrchat.cloud/api/1",
        Some(send),
    )
    .await
    .unwrap();

    assert_eq!(
        numbers(&store, "usr_self"),
        vec![("usr_b".to_string(), 1), ("usr_a".to_string(), 2)]
    );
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
            ("usr_b", "Bob", 1),
            ("usr_c", "Carol", 2),
            ("usr_a", "Alice", 3),
        ],
    );
    config
        .set_bool("friendLogInit_usr_self", true)
        .expect("init flag");
    let friends_by_id = HashMap::from([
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
    let (deps, store, _config) = test_deps();
    seed_roster(
        &store,
        "usr_self",
        &[("usr_b", "Bob", 1), ("usr_a", "Alice", 2)],
    );

    // 没有初始化键 → 走首次初始化（整表 replace）也必须保号。
    let friends_by_id = HashMap::from([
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
fn initialized_roster_assigns_new_friends_in_roster_order() {
    let (deps, store, config) = test_deps();
    seed_roster(&store, "usr_self", &[("usr_existing", "Existing", 1)]);
    config
        .set_bool("friendLogInit_usr_self", true)
        .expect("init flag");
    let friends_by_id = HashMap::from([
        (
            "usr_existing".to_string(),
            friend_record("usr_existing", "Existing"),
        ),
        ("usr_a".to_string(), friend_record("usr_a", "Alpha")),
        ("usr_b".to_string(), friend_record("usr_b", "Beta")),
        ("usr_c".to_string(), friend_record("usr_c", "Carol")),
    ]);
    let verdicts =
        crate::social_baseline::service::friends::FriendStatusVerdicts::from(HashMap::from([
            ("usr_a".to_string(), true),
            ("usr_b".to_string(), true),
            ("usr_c".to_string(), true),
        ]));

    crate::social_baseline::service::friends::baseline::reconcile_friend_roster_records(
        deps.store.as_ref(),
        deps.config.as_ref(),
        "usr_self",
        &friends_by_id,
        Some(&[
            "usr_existing".to_string(),
            "usr_c".to_string(),
            "usr_a".to_string(),
            "usr_b".to_string(),
        ]),
        true,
        &verdicts,
    );

    // 同批新增多个好友时分到的号必须按 roster_order 递增（c→2、a→3、b→4），
    // 不能跟着 HashMap 遍历顺序随机排。
    assert_eq!(
        numbers_by_id(&store, "usr_self"),
        HashMap::from([
            ("usr_existing".to_string(), 1),
            ("usr_c".to_string(), 2),
            ("usr_a".to_string(), 3),
            ("usr_b".to_string(), 4),
        ])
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
    // 大部分号已经正确，好友数组顺序只在尾部把 d/e 换了位置。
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
