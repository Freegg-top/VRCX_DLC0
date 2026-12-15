use std::collections::HashMap;
use std::sync::Arc;

use serde_json::Value;
use vrcx_0_application_core::{ConfigStore, MemoryConfigStore, NoopWebClientPort, WebClient};
use vrcx_0_contracts::friend_log::FriendLogCurrentEntryInput;
use vrcx_0_contracts::vrchat_api::VrchatRequest;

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

fn numbers_by_id(store: &TestRealtimeStore, user_id: &str) -> HashMap<String, i64> {
    numbers(store, user_id).into_iter().collect()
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
