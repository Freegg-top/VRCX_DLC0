use std::path::PathBuf;

use vrcx_0_contracts::account::{AccountOverview, AccountSyncStatus};
use vrcx_0_core::OwnerId;

use super::{
    account_friend_online_since_ms, account_friend_presence_states, account_friend_roster_rows,
    account_overview_get, account_overview_list,
};
use crate::database::DatabaseService;
use crate::realtime::{ensure_realtime_tables, normalize_user_table_prefix};
use crate::Error;

struct TestDir {
    path: PathBuf,
}

impl TestDir {
    fn new(name: &str) -> Self {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path =
            std::env::temp_dir().join(format!("vrcx-0-{name}-{}-{nonce}", std::process::id()));
        std::fs::create_dir_all(&path).unwrap();
        Self { path }
    }
}

impl Drop for TestDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.path);
    }
}

fn seed_account_one(db: &DatabaseService, owner_user_id: &str) -> Result<(), Error> {
    let prefix = normalize_user_table_prefix(owner_user_id)?;
    ensure_realtime_tables(db, &prefix)?;
    for (user_id, display_name, friend_number, avatar_url) in [
        (
            "usr_friend_a",
            "Friend A",
            1,
            "https://images.example/friend-a-thumb.png",
        ),
        ("usr_friend_b", "Friend B", 2, ""),
    ] {
        db.execute_non_query(
            &format!(
                "INSERT INTO {prefix}_friend_log_current (user_id, display_name, trust_level, friend_number, avatar_url) VALUES (@user_id, @display_name, '', @friend_number, @avatar_url)"
            ),
            &crate::common::ParamsBuilder::new()
                .set("user_id", user_id)
                .set("display_name", display_name)
                .set("friend_number", friend_number)
                .set("avatar_url", avatar_url)
                .build(),
        )?;
    }
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_feed_gps (created_at, user_id, display_name, location) VALUES ('2026-05-20T00:00:00Z', 'usr_friend_a', 'Friend A', 'wrld_a:1')"
        ),
        &Default::default(),
    )?;
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_feed_status (created_at, user_id, display_name, status) VALUES ('2026-05-20T00:00:01Z', 'usr_friend_a', 'Friend A', 'active')"
        ),
        &Default::default(),
    )?;
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_feed_avatar (created_at, user_id, display_name, owner_id, avatar_name) VALUES ('2026-05-20T00:00:02Z', 'usr_friend_a', 'Friend A', 'usr_friend_a', 'Avatar')"
        ),
        &Default::default(),
    )?;
    // v1：一条未读、一条已读。
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_notifications (id, created_at, type, expired, seen) VALUES ('v1_unread', '2026-05-20T00:00:00Z', 'invite', 0, 0)"
        ),
        &Default::default(),
    )?;
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_notifications (id, created_at, type, expired, seen) VALUES ('v1_seen', '2026-05-20T00:00:01Z', 'invite', 0, 1)"
        ),
        &Default::default(),
    )?;
    // v2：一条未读且未过期、一条已读。
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_notifications_v2 (id, created_at, type, expires_at, seen) VALUES ('v2_unread', '2026-05-20T00:00:00Z', 'invite', '', 0)"
        ),
        &Default::default(),
    )?;
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_notifications_v2 (id, created_at, type, expires_at, seen) VALUES ('v2_seen', '2026-05-20T00:00:01Z', 'invite', '', 1)"
        ),
        &Default::default(),
    )?;
    Ok(())
}

fn seed_account_two(db: &DatabaseService, owner_user_id: &str) -> Result<(), Error> {
    let prefix = normalize_user_table_prefix(owner_user_id)?;
    ensure_realtime_tables(db, &prefix)?;
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_feed_online_offline (created_at, user_id, display_name, type) VALUES ('2026-05-20T00:00:00Z', 'usr_friend_c', 'Friend C', 'Offline')"
        ),
        &Default::default(),
    )?;
    Ok(())
}

#[test]
fn overview_counts_are_per_account_and_keep_empty_accounts_visible() -> Result<(), Error> {
    let dir = TestDir::new("account-overview");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    seed_account_one(&db, "usr_account_one")?;
    seed_account_two(&db, "usr_account_two")?;

    let overviews = account_overview_list(
        &db,
        &[
            OwnerId::new("usr_account_one"),
            OwnerId::new("usr_account_two"),
            OwnerId::new("usr_never_logged_in"),
        ],
    )?;
    assert_eq!(overviews.len(), 3);
    assert_eq!(
        overviews[0],
        AccountOverview {
            owner_user_id: OwnerId::new("usr_account_one"),
            friend_count: 2,
            feed_count: 3,
            unread_notification_count: 2,
            last_synced_at: None,
            sync_status: AccountSyncStatus::Idle,
        }
    );
    assert_eq!(
        overviews[1],
        AccountOverview {
            owner_user_id: OwnerId::new("usr_account_two"),
            friend_count: 0,
            feed_count: 1,
            unread_notification_count: 0,
            last_synced_at: None,
            sync_status: AccountSyncStatus::Idle,
        }
    );
    // 只有 saved credentials 里的账号才会查询；未登录过的新账号得到全零摘要，
    // 但不会被跳过（前端仍能看到这个账号的条目）。
    assert_eq!(overviews[2].owner_user_id.as_str(), "usr_never_logged_in");
    assert_eq!(overviews[2].friend_count, 0);
    assert_eq!(overviews[2].feed_count, 0);
    assert_eq!(overviews[2].unread_notification_count, 0);
    Ok(())
}

#[test]
fn overview_get_is_scoped_to_the_requested_account() -> Result<(), Error> {
    let dir = TestDir::new("account-overview-scope");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    seed_account_one(&db, "usr_account_one")?;

    let second = account_overview_get(&db, "usr_account_two")?;
    assert_eq!(second.friend_count, 0);
    assert_eq!(second.feed_count, 0);
    assert_eq!(second.unread_notification_count, 0);
    Ok(())
}

#[test]
fn unidentified_v1_notifications_never_count_as_unread() -> Result<(), Error> {
    let dir = TestDir::new("account-overview-unidentified");
    let db_path = dir.path.join("VRCX_DLC0.sqlite3");
    let db = DatabaseService::new(&db_path)?;
    seed_account_one(&db, "usr_account_one")?;
    let prefix = normalize_user_table_prefix("usr_account_one")?;
    // 老库遗留：没有编号、未读也未过期的 v1 行（群组身份变更）。
    for (index, created_at) in ["2026-07-01T00:00:00Z", "2026-10-03T00:00:00Z"]
        .into_iter()
        .enumerate()
    {
        let id = if index == 0 { "NULL" } else { "'   '" };
        db.execute_non_query(
            &format!(
                "INSERT INTO {prefix}_notifications (id, created_at, type, expired, seen) VALUES ({id}, '{created_at}', 'groupChange', 0, 0)"
            ),
            &Default::default(),
        )?;
    }

    // 计数口径：有编号的未读才算（v1 一条 + v2 一条）。
    let before = account_overview_get(&db, "usr_account_one")?;
    assert_eq!(before.unread_notification_count, 2);

    // 新进程：建表钩子把没有编号的行一次性标成已读，有编号的行原样保留。
    let reopened = DatabaseService::new(&db_path)?;
    let after = account_overview_get(&reopened, "usr_account_one")?;
    assert_eq!(after.unread_notification_count, 2);
    let remaining = reopened.execute(
        &format!(
            "SELECT COUNT(*) FROM {prefix}_notifications WHERE (id IS NULL OR trim(id) = '') AND COALESCE(seen, 0) = 0"
        ),
        &Default::default(),
    )?;
    assert_eq!(crate::common::row_i64(&remaining[0], 0), 0);
    let identified_unread = reopened.execute(
        &format!("SELECT COUNT(*) FROM {prefix}_notifications WHERE id = 'v1_unread' AND seen = 0"),
        &Default::default(),
    )?;
    assert_eq!(crate::common::row_i64(&identified_unread[0], 0), 1);
    Ok(())
}

#[test]
fn roster_rows_carry_the_stored_avatar_urls() -> Result<(), Error> {
    let dir = TestDir::new("account-roster-avatars");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    seed_account_one(&db, "usr_account_one")?;

    let rows = account_friend_roster_rows(&db, "usr_account_one")?;
    assert_eq!(rows.len(), 2);
    let friend_a = rows
        .iter()
        .find(|row| row.user_id == "usr_friend_a")
        .expect("friend a row");
    assert_eq!(friend_a.display_name, "Friend A");
    assert_eq!(
        friend_a.avatar_url,
        "https://images.example/friend-a-thumb.png"
    );
    let friend_b = rows
        .iter()
        .find(|row| row.user_id == "usr_friend_b")
        .expect("friend b row");
    assert_eq!(friend_b.avatar_url, "");

    // 不存在的账号惰性建表后返回空名册（不报错、不串账号）。
    assert!(account_friend_roster_rows(&db, "usr_other")?.is_empty());
    Ok(())
}

#[test]
fn roster_rows_carry_the_stored_friend_numbers() -> Result<(), Error> {
    let dir = TestDir::new("account-roster-friend-numbers");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    seed_account_one(&db, "usr_account_one")?;

    let rows = account_friend_roster_rows(&db, "usr_account_one")?;
    let number = |user_id: &str| {
        rows.iter()
            .find(|row| row.user_id == user_id)
            .unwrap_or_else(|| panic!("missing roster row {user_id}"))
            .friend_number
    };
    // 副账号名册直接透出库内好友序号（前端按它排「好友序号」）。
    assert_eq!(number("usr_friend_a"), 1);
    assert_eq!(number("usr_friend_b"), 2);
    Ok(())
}

#[test]
fn roster_rows_carry_the_stored_trust_level() -> Result<(), Error> {
    let dir = TestDir::new("account-roster-trust");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    seed_account_one(&db, "usr_account_one")?;
    let prefix = normalize_user_table_prefix("usr_account_one")?;
    // 温备 / 主通道 upsert 写入的信任等级（词表与 VRChat 档案一致）。
    db.execute_non_query(
        &format!(
            "UPDATE {prefix}_friend_log_current SET trust_level = 'Trusted User' WHERE user_id = 'usr_friend_a'"
        ),
        &Default::default(),
    )?;

    let rows = account_friend_roster_rows(&db, "usr_account_one")?;
    let friend_a = rows
        .iter()
        .find(|row| row.user_id == "usr_friend_a")
        .expect("friend a row");
    assert_eq!(friend_a.trust_level.as_deref(), Some("Trusted User"));
    // 种子行 trust_level 是空串：归一成 None（前端按「未知」处理）。
    let friend_b = rows
        .iter()
        .find(|row| row.user_id == "usr_friend_b")
        .expect("friend b row");
    assert_eq!(friend_b.trust_level, None);

    // 契约序列化：camelCase + 空值不进 JSON。
    let value = serde_json::to_value(friend_a).expect("serialize roster row");
    assert_eq!(value["trustLevel"], serde_json::json!("Trusted User"));
    let value = serde_json::to_value(friend_b).expect("serialize roster row");
    assert!(
        value.get("trustLevel").is_none(),
        "未知信任等级不序列化空值"
    );
    Ok(())
}

#[test]
fn legacy_roster_tables_without_trust_level_get_the_column_and_read_empty() -> Result<(), Error> {
    let dir = TestDir::new("account-roster-legacy-trust");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    // 更早的库 / 外部工具建的同伴表：friend_log_current 只有最少的几列，
    // 连 trust_level 都没有。读路径必须先幂等补列，不能整条名册报错。
    let prefix = normalize_user_table_prefix("usr_legacy_trust")?;
    db.execute_non_query(
        &format!(
            "CREATE TABLE {prefix}_friend_log_current (user_id TEXT PRIMARY KEY, display_name TEXT, friend_number INTEGER)"
        ),
        &Default::default(),
    )?;
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_friend_log_current (user_id, display_name, friend_number) VALUES ('usr_friend', 'Legacy Friend', 1)"
        ),
        &Default::default(),
    )?;

    let rows = account_friend_roster_rows(&db, "usr_legacy_trust")?;
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].display_name, "Legacy Friend");
    assert_eq!(rows[0].trust_level, None, "补列后旧行按未知处理");
    assert_eq!(rows[0].avatar_url, "");

    // 迁移后新写入的等级可正常带出；再跑一次迁移也必须幂等。
    db.execute_non_query(
        &format!(
            "UPDATE {prefix}_friend_log_current SET trust_level = 'Known User' WHERE user_id = 'usr_friend'"
        ),
        &Default::default(),
    )?;
    ensure_realtime_tables(&db, &prefix)?;
    let rows = account_friend_roster_rows(&db, "usr_legacy_trust")?;
    assert_eq!(rows[0].trust_level.as_deref(), Some("Known User"));
    let columns = db.execute(
        &format!("PRAGMA table_info({prefix}_friend_log_current)"),
        &Default::default(),
    )?;
    let trust_columns = columns
        .iter()
        .filter(|row| row.get(1).and_then(|value| value.as_str()) == Some("trust_level"))
        .count();
    assert_eq!(trust_columns, 1, "trust_level 只应有一列");
    Ok(())
}

#[test]
fn roster_rows_carry_the_last_known_presence_from_feed_tables() -> Result<(), Error> {
    let dir = TestDir::new("account-roster-presence");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    seed_account_one(&db, "usr_account_one")?;
    let prefix = normalize_user_table_prefix("usr_account_one")?;
    // friend_a：最后一条在线动态 + 更新的位置动态。
    for (created_at, entry_type, location) in [
        ("2026-05-20T00:10:00Z", "Online", "wrld_a:1"),
        ("2026-05-20T01:20:00Z", "Online", "wrld_b:2"),
    ] {
        db.execute_non_query(
            &format!(
                "INSERT INTO {prefix}_feed_online_offline (created_at, user_id, display_name, type, location) VALUES ('{created_at}', 'usr_friend_a', 'Friend A', '{entry_type}', '{location}')"
            ),
            &Default::default(),
        )?;
    }
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_feed_gps (created_at, user_id, display_name, location) VALUES ('2026-05-20T01:30:00Z', 'usr_friend_a', 'Friend A', 'wrld_b:3')"
        ),
        &Default::default(),
    )?;
    // friend_b：最后一条是离线动态——位置不再可信，必须给 None。
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_feed_online_offline (created_at, user_id, display_name, type, location) VALUES ('2026-05-20T02:00:00Z', 'usr_friend_b', 'Friend B', 'Online', 'wrld_c:1')"
        ),
        &Default::default(),
    )?;
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_feed_online_offline (created_at, user_id, display_name, type, location) VALUES ('2026-05-20T03:00:00Z', 'usr_friend_b', 'Friend B', 'Offline', 'offline')"
        ),
        &Default::default(),
    )?;

    let rows = account_friend_roster_rows(&db, "usr_account_one")?;
    let friend_a = rows
        .iter()
        .find(|row| row.user_id == "usr_friend_a")
        .expect("friend a row");
    assert_eq!(friend_a.state.as_deref(), Some("online"));
    assert_eq!(friend_a.location.as_deref(), Some("wrld_b:3"));
    assert_eq!(
        friend_a.last_seen_at.as_deref(),
        Some("2026-05-20T01:20:00Z"),
        "最后在场时间取最近一条在线/离线动态，而不是位置动态"
    );

    let friend_b = rows
        .iter()
        .find(|row| row.user_id == "usr_friend_b")
        .expect("friend b row");
    assert_eq!(friend_b.state.as_deref(), Some("offline"));
    assert_eq!(friend_b.location, None, "离线后不返回旧位置");
    assert_eq!(
        friend_b.last_seen_at.as_deref(),
        Some("2026-05-20T03:00:00Z")
    );
    Ok(())
}

#[test]
fn roster_rows_prefer_the_presence_snapshot_and_expose_the_active_bucket() -> Result<(), Error> {
    let dir = TestDir::new("account-roster-presence-snapshot");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    seed_account_one(&db, "usr_account_one")?;
    let prefix = normalize_user_table_prefix("usr_account_one")?;
    // 旧快照：friend_a / friend_b 都停在 Online 事件上（连接期间没变过）。
    for user_id in ["usr_friend_a", "usr_friend_b"] {
        db.execute_non_query(
            &format!(
                "INSERT INTO {prefix}_feed_online_offline (created_at, user_id, display_name, type, location) VALUES ('2026-05-20T00:10:00Z', '{user_id}', 'Friend', 'Online', 'wrld_old:1')"
            ),
            &Default::default(),
        )?;
    }
    // 连接时的全量刷新写下的快照：friend_a 是 web 的 active 档，
    // friend_b 已经被纠正为离线。
    crate::realtime::friend_presence_state_upsert(
        &db,
        "usr_account_one",
        &[
            crate::realtime::FriendPresenceSnapshotRow {
                user_id: "usr_friend_a".into(),
                state: "active".into(),
                location: String::new(),
                platform: "web".into(),
                updated_at: "2026-05-20T04:00:00Z".into(),
            },
            crate::realtime::FriendPresenceSnapshotRow {
                user_id: "usr_friend_b".into(),
                state: "offline".into(),
                location: String::new(),
                platform: String::new(),
                updated_at: "2026-05-20T04:00:00Z".into(),
            },
        ],
    )?;

    let rows = account_friend_roster_rows(&db, "usr_account_one")?;
    let friend_a = rows
        .iter()
        .find(|row| row.user_id == "usr_friend_a")
        .expect("friend a row");
    assert_eq!(
        friend_a.state.as_deref(),
        Some("active"),
        "快照能表达 active 档"
    );
    assert_eq!(friend_a.location, None, "active 档没有位置");
    assert_eq!(
        friend_a.last_seen_at.as_deref(),
        Some("2026-05-20T04:00:00Z"),
        "最后在场时间取快照的观察时间"
    );

    let friend_b = rows
        .iter()
        .find(|row| row.user_id == "usr_friend_b")
        .expect("friend b row");
    assert_eq!(
        friend_b.state.as_deref(),
        Some("offline"),
        "快照纠正了停在旧 Online 事件上的幽灵在线"
    );
    assert_eq!(friend_b.location, None);
    Ok(())
}

#[test]
fn roster_rows_keep_a_newer_feed_event_over_an_older_snapshot() -> Result<(), Error> {
    let dir = TestDir::new("account-roster-snapshot-vs-event");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    seed_account_one(&db, "usr_account_one")?;
    let prefix = normalize_user_table_prefix("usr_account_one")?;
    crate::realtime::friend_presence_state_upsert(
        &db,
        "usr_account_one",
        &[crate::realtime::FriendPresenceSnapshotRow {
            user_id: "usr_friend_a".into(),
            state: "offline".into(),
            location: String::new(),
            platform: String::new(),
            updated_at: "2026-05-20T04:00:00Z".into(),
        }],
    )?;
    // 快照之后才落库的在线事件（例如只写事件的路径）：事件更新，应以事件为准。
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_feed_online_offline (created_at, user_id, display_name, type, location) VALUES ('2026-05-20T05:00:00Z', 'usr_friend_a', 'Friend A', 'Online', 'wrld_new:1')"
        ),
        &Default::default(),
    )?;
    // 事件回放路径的位置取最新 GPS 行（既有语义），这里同步补一条更新的。
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_feed_gps (created_at, user_id, display_name, location) VALUES ('2026-05-20T05:00:00Z', 'usr_friend_a', 'Friend A', 'wrld_new:1')"
        ),
        &Default::default(),
    )?;

    let rows = account_friend_roster_rows(&db, "usr_account_one")?;
    let friend_a = rows
        .iter()
        .find(|row| row.user_id == "usr_friend_a")
        .expect("friend a row");
    assert_eq!(friend_a.state.as_deref(), Some("online"));
    assert_eq!(friend_a.location.as_deref(), Some("wrld_new:1"));
    assert_eq!(
        friend_a.last_seen_at.as_deref(),
        Some("2026-05-20T05:00:00Z")
    );
    Ok(())
}

#[test]
fn roster_rows_without_presence_history_keep_the_fields_empty() -> Result<(), Error> {
    let dir = TestDir::new("account-roster-no-presence");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    seed_account_one(&db, "usr_account_one")?;

    let rows = account_friend_roster_rows(&db, "usr_account_one")?;
    let friend_a = rows
        .iter()
        .find(|row| row.user_id == "usr_friend_a")
        .expect("friend a row");
    // 种子数据只有 GPS / Status / Avatar 动态，没有在线/离线记录。
    assert_eq!(friend_a.state, None);
    assert_eq!(friend_a.last_seen_at, None);
    assert_eq!(friend_a.online_since_ms, None);
    Ok(())
}

#[test]
fn roster_rows_expose_the_current_online_since_only_while_online() -> Result<(), Error> {
    let dir = TestDir::new("account-roster-online-since");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    seed_account_one(&db, "usr_account_one")?;
    let prefix = normalize_user_table_prefix("usr_account_one")?;
    // friend_a：上次离线后重新上线，最近一条事件就是 Online —— 它的时间就是
    // 当前这次在线会话的起点。
    for (created_at, entry_type) in [
        ("2026-05-20T00:10:00Z", "Offline"),
        ("2026-05-20T01:20:00Z", "Online"),
    ] {
        db.execute_non_query(
            &format!(
                "INSERT INTO {prefix}_feed_online_offline (created_at, user_id, display_name, type) VALUES ('{created_at}', 'usr_friend_a', 'Friend A', '{entry_type}')"
            ),
            &Default::default(),
        )?;
    }
    // friend_b：上线过又已离线 —— 最近的 Online 时间属于上一次会话，不能当
    // 本次起点（否则「在线时长」会从现在一直算到上次上线）。
    for (created_at, entry_type) in [
        ("2026-05-20T02:00:00Z", "Online"),
        ("2026-05-20T03:00:00Z", "Offline"),
    ] {
        db.execute_non_query(
            &format!(
                "INSERT INTO {prefix}_feed_online_offline (created_at, user_id, display_name, type) VALUES ('{created_at}', 'usr_friend_b', 'Friend B', '{entry_type}')"
            ),
            &Default::default(),
        )?;
    }

    let rows = account_friend_roster_rows(&db, "usr_account_one")?;
    let friend_a = rows
        .iter()
        .find(|row| row.user_id == "usr_friend_a")
        .expect("friend a row");
    assert_eq!(friend_a.state.as_deref(), Some("online"));
    assert_eq!(
        friend_a.online_since_ms,
        crate::activity::parse_activity_time_ms("2026-05-20T01:20:00Z"),
        "在线起点 = 最近一条 Online 事件的时间"
    );

    let friend_b = rows
        .iter()
        .find(|row| row.user_id == "usr_friend_b")
        .expect("friend b row");
    assert_eq!(friend_b.state.as_deref(), Some("offline"));
    assert_eq!(
        friend_b.online_since_ms, None,
        "离线行的旧 Online 时间不是当前起点"
    );
    // 载荷里是 camelCase 的 `onlineSinceMs`，None 直接省略（不写 null）。
    let value = serde_json::to_value(friend_a).expect("serialize friend a");
    assert_eq!(
        value["onlineSinceMs"],
        serde_json::json!(crate::activity::parse_activity_time_ms(
            "2026-05-20T01:20:00Z"
        ))
    );
    let value = serde_json::to_value(friend_b).expect("serialize friend b");
    assert!(value.get("onlineSinceMs").is_none());
    Ok(())
}

#[test]
fn roster_rows_do_not_reuse_a_previous_session_as_online_since() -> Result<(), Error> {
    let dir = TestDir::new("account-roster-online-since-stale");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    seed_account_one(&db, "usr_account_one")?;
    let prefix = normalize_user_table_prefix("usr_account_one")?;
    // friend_a：旧库最后一条事件是上一次会话的下线（Offline）；连接时的全量
    // 刷新写下了更新的 online 快照（好友在本账号离线期间重新上线）。我们知道
    // 「现在在线」，但不知道起点 —— 上次会话的旧时间必须保持 None，不能当
    // 本次起点（否则「在线时长」会从那次上线一直算到现在）。
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_feed_online_offline (created_at, user_id, display_name, type) VALUES ('2026-05-20T00:10:00Z', 'usr_friend_a', 'Friend A', 'Offline')"
        ),
        &Default::default(),
    )?;
    crate::realtime::friend_presence_state_upsert(
        &db,
        "usr_account_one",
        &[crate::realtime::FriendPresenceSnapshotRow {
            user_id: "usr_friend_a".into(),
            state: "online".into(),
            location: "wrld_a:1".into(),
            platform: "standalonewindows".into(),
            updated_at: "2026-05-20T05:00:00Z".into(),
        }],
    )?;

    let rows = account_friend_roster_rows(&db, "usr_account_one")?;
    let friend_a = rows
        .iter()
        .find(|row| row.user_id == "usr_friend_a")
        .expect("friend a row");
    assert_eq!(friend_a.state.as_deref(), Some("online"));
    assert_eq!(
        friend_a.online_since_ms, None,
        "最近一条事件是上一次会话的下线：本次在线起点未知，不能编造"
    );
    assert_eq!(
        friend_a.last_seen_at.as_deref(),
        Some("2026-05-20T05:00:00Z")
    );
    Ok(())
}

#[test]
fn online_since_map_only_covers_roster_friends_whose_latest_event_is_online() -> Result<(), Error> {
    let dir = TestDir::new("account-online-since-map");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    seed_account_one(&db, "usr_account_one")?;
    let prefix = normalize_user_table_prefix("usr_account_one")?;
    for (user_id, created_at, entry_type) in [
        // 名册内、最近事件 Online：应返回。
        ("usr_friend_a", "2026-05-20T01:20:00Z", "Online"),
        // 名册内、最近事件 Offline：旧 Online 不算本次起点。
        ("usr_friend_b", "2026-05-20T02:00:00Z", "Online"),
        ("usr_friend_b", "2026-05-20T03:00:00Z", "Offline"),
        // 名册外（已删除好友）的历史事件不得出现。
        ("usr_gone", "2026-05-20T04:00:00Z", "Online"),
    ] {
        db.execute_non_query(
            &format!(
                "INSERT INTO {prefix}_feed_online_offline (created_at, user_id, display_name, type) VALUES ('{created_at}', '{user_id}', 'Friend', '{entry_type}')"
            ),
            &Default::default(),
        )?;
    }

    let map = account_friend_online_since_ms(&db, "usr_account_one")?;
    assert_eq!(map.len(), 1, "只有最近事件仍是 Online 的名册好友");
    assert_eq!(
        map.get("usr_friend_a").copied(),
        crate::activity::parse_activity_time_ms("2026-05-20T01:20:00Z")
    );
    assert!(!map.contains_key("usr_friend_b"));
    assert!(!map.contains_key("usr_gone"));
    Ok(())
}

#[test]
fn legacy_roster_tables_gain_an_empty_avatar_column() -> Result<(), Error> {
    let dir = TestDir::new("account-roster-legacy");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    // 模拟升级前的库：friend_log_current 没有 avatar_url 列。
    let prefix = normalize_user_table_prefix("usr_legacy")?;
    db.execute_non_query(
        &format!(
            "CREATE TABLE {prefix}_friend_log_current (user_id TEXT PRIMARY KEY, display_name TEXT, trust_level TEXT, friend_number INTEGER)"
        ),
        &Default::default(),
    )?;
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_friend_log_current (user_id, display_name, trust_level, friend_number) VALUES ('usr_friend', 'Legacy Friend', 'Known', 1)"
        ),
        &Default::default(),
    )?;

    // 读路径会先做幂等迁移（ALTER 补列），旧行头像按空串返回。
    let rows = account_friend_roster_rows(&db, "usr_legacy")?;
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].display_name, "Legacy Friend");
    assert_eq!(rows[0].avatar_url, "");

    // 迁移后新写入的头像可正常带出。
    db.execute_non_query(
        &format!(
            "UPDATE {prefix}_friend_log_current SET avatar_url = 'https://images.example/migrated.png' WHERE user_id = 'usr_friend'"
        ),
        &Default::default(),
    )?;
    let rows = account_friend_roster_rows(&db, "usr_legacy")?;
    assert_eq!(rows[0].avatar_url, "https://images.example/migrated.png");
    Ok(())
}

#[test]
fn legacy_roster_tables_gain_a_nullable_profile_json_column_idempotently() -> Result<(), Error> {
    let dir = TestDir::new("account-roster-legacy-profile");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    // 升级前的库：friend_log_current 既没有头像也没有档案列。
    let prefix = normalize_user_table_prefix("usr_legacy_profile")?;
    db.execute_non_query(
        &format!(
            "CREATE TABLE {prefix}_friend_log_current (user_id TEXT PRIMARY KEY, display_name TEXT, trust_level TEXT, friend_number INTEGER)"
        ),
        &Default::default(),
    )?;
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_friend_log_current (user_id, display_name, trust_level, friend_number) VALUES ('usr_friend', 'Legacy Friend', 'Known', 1)"
        ),
        &Default::default(),
    )?;

    // 读路径先做幂等迁移（ALTER 补列）；旧行档案字段整组为 None。
    let rows = account_friend_roster_rows(&db, "usr_legacy_profile")?;
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].status, None);
    assert_eq!(rows[0].banner_url, None);
    assert_eq!(rows[0].badges, None);

    // 再跑一次迁移必须不报错（幂等），列仍然可用。
    ensure_realtime_tables(&db, &prefix)?;
    let columns = db.execute(
        &format!("PRAGMA table_info({prefix}_friend_log_current)"),
        &Default::default(),
    )?;
    let profile_columns = columns
        .iter()
        .filter(|row| row.get(1).and_then(|value| value.as_str()) == Some("profile_json"))
        .count();
    assert_eq!(profile_columns, 1, "profile_json 只应有一列");

    // 迁移后写入的档案可正常平铺读出。
    db.execute_non_query(
        &format!(
            "UPDATE {prefix}_friend_log_current SET profile_json = '{{\"status\":\"join me\",\"bannerColor\":\"ff8800\"}}' WHERE user_id = 'usr_friend'"
        ),
        &Default::default(),
    )?;
    let rows = account_friend_roster_rows(&db, "usr_legacy_profile")?;
    assert_eq!(rows[0].status.as_deref(), Some("join me"));
    assert_eq!(rows[0].banner_color.as_deref(), Some("ff8800"));
    Ok(())
}

#[test]
fn roster_rows_flatten_the_profile_json_snapshot() -> Result<(), Error> {
    let dir = TestDir::new("account-roster-profile");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    seed_account_one(&db, "usr_account_one")?;
    let prefix = normalize_user_table_prefix("usr_account_one")?;
    // 一份完整档案：字符串字段 + 布尔字段 + 徽章数组。
    let profile = serde_json::json!({
        "status": "join me",
        "statusDescription": "signature",
        "iconFrame": "invt_frame",
        "nameplateEffect": "invt_nameplate",
        "profileEffect": "invt_profile",
        "bannerUrl": "https://images.example/banner.png",
        "bannerType": "image",
        "bannerColor": "ff8800",
        "iconUrl": "https://images.example/icon.png",
        "badges": [{ "badgeId": "bdg_1", "shownBadge": true }],
        "ageVerified": true,
        "allowAvatarCopying": false
    })
    .to_string();
    db.execute_non_query(
        &format!(
            "UPDATE {prefix}_friend_log_current SET profile_json = @profile WHERE user_id = 'usr_friend_a'"
        ),
        &crate::common::ParamsBuilder::new()
            .set("profile", profile)
            .build(),
    )?;
    // 坏 JSON：整组档案字段置 None，不影响名册与其他行。
    db.execute_non_query(
        &format!(
            "UPDATE {prefix}_friend_log_current SET profile_json = '{{not-json' WHERE user_id = 'usr_friend_b'"
        ),
        &Default::default(),
    )?;

    let rows = account_friend_roster_rows(&db, "usr_account_one")?;
    let friend_a = rows
        .iter()
        .find(|row| row.user_id == "usr_friend_a")
        .expect("friend a row");
    assert_eq!(friend_a.status.as_deref(), Some("join me"));
    assert_eq!(friend_a.status_description.as_deref(), Some("signature"));
    assert_eq!(friend_a.icon_frame.as_deref(), Some("invt_frame"));
    assert_eq!(friend_a.nameplate_effect.as_deref(), Some("invt_nameplate"));
    assert_eq!(friend_a.profile_effect.as_deref(), Some("invt_profile"));
    assert_eq!(
        friend_a.banner_url.as_deref(),
        Some("https://images.example/banner.png")
    );
    assert_eq!(friend_a.banner_type.as_deref(), Some("image"));
    assert_eq!(friend_a.banner_color.as_deref(), Some("ff8800"));
    assert_eq!(
        friend_a.icon_url.as_deref(),
        Some("https://images.example/icon.png")
    );
    assert_eq!(
        friend_a.badges,
        Some(vec![
            serde_json::json!({ "badgeId": "bdg_1", "shownBadge": true })
        ])
    );
    assert_eq!(friend_a.age_verified, Some(true));
    assert_eq!(friend_a.allow_avatar_copying, Some(false));
    // 在场字段与档案字段互不影响。
    assert_eq!(friend_a.display_name, "Friend A");

    let friend_b = rows
        .iter()
        .find(|row| row.user_id == "usr_friend_b")
        .expect("friend b row");
    assert_eq!(friend_b.status, None);
    assert_eq!(friend_b.banner_url, None);
    assert_eq!(friend_b.badges, None);
    assert_eq!(friend_b.age_verified, None);
    assert_eq!(friend_b.display_name, "Friend B");
    Ok(())
}

#[test]
fn presence_states_replay_the_latest_event_and_the_newest_location() -> Result<(), Error> {
    let dir = TestDir::new("account-presence-states");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    seed_account_one(&db, "usr_account_one")?;
    let prefix = normalize_user_table_prefix("usr_account_one")?;
    // friend_a：先在线（旧位置），随后换实例（GPS 更新），仍是在线状态。
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_feed_online_offline (created_at, user_id, display_name, type, location) VALUES ('2026-05-20T00:10:00Z', 'usr_friend_a', 'Friend A', 'Online', 'wrld_a:1')"
        ),
        &Default::default(),
    )?;
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_feed_gps (created_at, user_id, display_name, location) VALUES ('2026-05-20T01:20:00Z', 'usr_friend_a', 'Friend A', 'wrld_b:2')"
        ),
        &Default::default(),
    )?;
    // friend_b：最后一段是离线；它的最后一次 Online 位置仍作为「最后已知位置」。
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_feed_online_offline (created_at, user_id, display_name, type, location) VALUES ('2026-05-20T02:00:00Z', 'usr_friend_b', 'Friend B', 'Online', 'wrld_c:1')"
        ),
        &Default::default(),
    )?;
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_feed_online_offline (created_at, user_id, display_name, type, location) VALUES ('2026-05-20T03:00:00Z', 'usr_friend_b', 'Friend B', 'Offline', 'wrld_c:1')"
        ),
        &Default::default(),
    )?;
    // 名册外的历史好友：对账不该看到它。
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_feed_online_offline (created_at, user_id, display_name, type, location) VALUES ('2026-05-20T04:00:00Z', 'usr_gone', 'Gone', 'Online', 'wrld_d:1')"
        ),
        &Default::default(),
    )?;

    let states = account_friend_presence_states(&db, "usr_account_one")?;

    assert_eq!(states.len(), 2, "只返回名册里的好友");
    let friend_a = states
        .iter()
        .find(|row| row.user_id == "usr_friend_a")
        .expect("friend a state");
    assert_eq!(friend_a.state.as_deref(), Some("Online"));
    assert_eq!(
        friend_a.online_since.as_deref(),
        Some("2026-05-20T00:10:00Z")
    );
    // 在线期间换过实例：最后已知位置取更新的 GPS 行。
    assert_eq!(friend_a.last_location.as_deref(), Some("wrld_b:2"));

    let friend_b = states
        .iter()
        .find(|row| row.user_id == "usr_friend_b")
        .expect("friend b state");
    assert_eq!(friend_b.state.as_deref(), Some("Offline"));
    assert_eq!(
        friend_b.online_since.as_deref(),
        Some("2026-05-20T02:00:00Z")
    );
    assert_eq!(friend_b.last_location.as_deref(), Some("wrld_c:1"));
    Ok(())
}

#[test]
fn presence_states_prefer_the_online_event_location_when_gps_is_older() -> Result<(), Error> {
    let dir = TestDir::new("account-presence-states-stale-gps");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    seed_account_one(&db, "usr_account_one")?;
    let prefix = normalize_user_table_prefix("usr_account_one")?;
    // 旧的 GPS 行（上一次在线会话遗留）不能压过更晚的 Online 事件位置。
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_feed_gps (created_at, user_id, display_name, location) VALUES ('2026-05-20T01:00:00Z', 'usr_friend_a', 'Friend A', 'wrld_old:1')"
        ),
        &Default::default(),
    )?;
    db.execute_non_query(
        &format!(
            "INSERT INTO {prefix}_feed_online_offline (created_at, user_id, display_name, type, location) VALUES ('2026-05-20T02:00:00Z', 'usr_friend_a', 'Friend A', 'Online', 'wrld_new:1')"
        ),
        &Default::default(),
    )?;

    let states = account_friend_presence_states(&db, "usr_account_one")?;
    let friend_a = states
        .iter()
        .find(|row| row.user_id == "usr_friend_a")
        .expect("friend a state");
    assert_eq!(friend_a.last_location.as_deref(), Some("wrld_new:1"));
    Ok(())
}

#[test]
fn presence_states_are_empty_for_friends_without_history() -> Result<(), Error> {
    let dir = TestDir::new("account-presence-states-empty");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    seed_account_one(&db, "usr_account_one")?;

    let states = account_friend_presence_states(&db, "usr_account_one")?;
    assert_eq!(states.len(), 2);
    assert!(states.iter().all(|row| row.state.is_none()));
    assert!(states.iter().all(|row| row.online_since.is_none()));
    // 种子数据里 friend_a 有一条 GPS 位置（没有在线/离线记录），
    // friend_b 完全没有位置历史。
    let friend_a = states
        .iter()
        .find(|row| row.user_id == "usr_friend_a")
        .expect("friend a state");
    assert_eq!(friend_a.last_location.as_deref(), Some("wrld_a:1"));
    let friend_b = states
        .iter()
        .find(|row| row.user_id == "usr_friend_b")
        .expect("friend b state");
    assert_eq!(friend_b.last_location, None);
    Ok(())
}

#[test]
fn roster_rows_take_the_newer_of_snapshot_and_gps_locations_for_online_friends() -> Result<(), Error>
{
    let dir = TestDir::new("account-roster-snapshot-location");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    seed_account_one(&db, "usr_account_one")?;
    // 旧的 GPS 行（离线前最后一次位置）不能压过连接刷新写下的新位置。
    crate::realtime::friend_presence_state_upsert(
        &db,
        "usr_account_one",
        &[crate::realtime::FriendPresenceSnapshotRow {
            user_id: "usr_friend_a".into(),
            state: "online".into(),
            location: "wrld_new:1".into(),
            platform: "standalonewindows".into(),
            updated_at: "2026-05-20T04:00:00Z".into(),
        }],
    )?;

    let rows = account_friend_roster_rows(&db, "usr_account_one")?;
    let friend_a = rows
        .iter()
        .find(|row| row.user_id == "usr_friend_a")
        .expect("friend a row");
    assert_eq!(friend_a.state.as_deref(), Some("online"));
    assert_eq!(
        friend_a.location.as_deref(),
        Some("wrld_new:1"),
        "快照位置比旧 GPS 行新"
    );

    // 反过来：WS / 温备之后落库的 GPS 行更新时，用它。
    db.execute_non_query(
        &format!(
            "INSERT INTO {}_feed_gps (created_at, user_id, display_name, location) VALUES ('2026-05-20T05:00:00Z', 'usr_friend_a', 'Friend A', 'wrld_newer:2')",
            normalize_user_table_prefix("usr_account_one")?
        ),
        &Default::default(),
    )?;
    let rows = account_friend_roster_rows(&db, "usr_account_one")?;
    let friend_a = rows
        .iter()
        .find(|row| row.user_id == "usr_friend_a")
        .expect("friend a row");
    assert_eq!(friend_a.location.as_deref(), Some("wrld_newer:2"));
    Ok(())
}
