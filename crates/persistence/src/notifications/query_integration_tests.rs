use std::path::PathBuf;

use serde_json::json;

use super::types::AppNotification;
use super::{
    notification_add_v1, notification_add_v2, notification_delete,
    notification_friend_requests_sync, notification_has_unseen_action_required,
    notification_list_page_query, notification_list_query, notification_mark_read_bulk,
    NotificationListCursor, NotificationListItemOutput, NotificationListQueryInput,
    NotificationRead,
};
use crate::{DatabaseService, Error};

fn mark_read(db: &DatabaseService, user_id: &str, id: &str, version: i64) -> Result<(), Error> {
    notification_mark_read_bulk(
        db,
        user_id.into(),
        vec![NotificationRead {
            id: id.into(),
            version,
        }],
    )
}

struct TestDir {
    path: PathBuf,
}

impl TestDir {
    fn new(name: &str) -> Self {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!(
            "vrcx-0-notification-query-{name}-{}-{nonce}",
            std::process::id()
        ));
        std::fs::create_dir_all(&path).unwrap();
        Self { path }
    }
}

impl Drop for TestDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.path);
    }
}

fn test_db(name: &str) -> Result<(TestDir, DatabaseService), Error> {
    let dir = TestDir::new(name);
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    Ok((dir, db))
}

fn add_v1(
    db: &DatabaseService,
    user_id: &str,
    id: &str,
    created_at: &str,
    message: &str,
) -> Result<(), Error> {
    notification_add_v1(
        db,
        user_id.into(),
        json!({
            "id": id,
            "created_at": created_at,
            "type": "invite",
            "message": message,
            "senderUserId": "usr_sender_v1",
            "senderUsername": "Legacy Sender",
            "details": { "worldId": "wrld_v1" }
        }),
    )
}

fn add_v2(
    db: &DatabaseService,
    user_id: &str,
    id: &str,
    created_at: &str,
    seen: bool,
    expires_at: &str,
) -> Result<(), Error> {
    notification_add_v2(
        db,
        user_id.into(),
        json!({
            "id": id,
            "createdAt": created_at,
            "updatedAt": created_at,
            "expiresAt": expires_at,
            "type": "invite",
            "message": format!("message-{id}"),
            "title": format!("title-{id}"),
            "seen": seen,
            "senderUserId": "usr_sender_v2",
            "senderUsername": "Current Sender",
            "data": {},
            "responses": [],
            "details": { "worldId": "wrld_v2" }
        }),
    )
}

fn query(
    db: &DatabaseService,
    user_id: &str,
    per_table_limit: i64,
    limit: i64,
    include_unseen: bool,
) -> Result<Vec<NotificationListItemOutput>, Error> {
    notification_list_query(
        db,
        NotificationListQueryInput {
            user_id: user_id.into(),
            owner_user_ids: None,
            search: String::new(),
            filters: Vec::new(),
            per_table_limit,
            limit,
            include_unseen,
            cursor: None,
        },
    )
}

#[test]
fn cursor_pages_continue_after_the_last_row_without_overlap() -> Result<(), Error> {
    let (_dir, db) = test_db("cursor")?;
    let user_id = "usr_owner";
    add_v1(&db, user_id, "v1_a", "2026-09-05T00:00:00Z", "a")?;
    add_v2(&db, user_id, "v2_b", "2026-09-04T00:00:00Z", true, "")?;
    add_v1(&db, user_id, "v1_c", "2026-09-03T00:00:00Z", "c")?;
    add_v2(&db, user_id, "v2_d", "2026-09-03T00:00:00Z", true, "")?;
    add_v2(
        &db,
        user_id,
        "v2_old_unseen",
        "2026-09-01T00:00:00Z",
        false,
        "",
    )?;
    let page = |cursor: Option<NotificationListCursor>| {
        notification_list_query(
            &db,
            NotificationListQueryInput {
                user_id: user_id.into(),
                owner_user_ids: None,
                search: String::new(),
                filters: Vec::new(),
                per_table_limit: 2,
                limit: 2,
                include_unseen: true,
                cursor,
            },
        )
        .map(|rows| rows.into_iter().map(|row| row.id).collect::<Vec<_>>())
    };

    assert_eq!(page(None)?, ["v1_a", "v2_b"]);
    let next = |id: &str| {
        Some(NotificationListCursor {
            created_at: "2026-09-03T00:00:00Z".into(),
            owner_user_id: String::new(),
            id: id.into(),
        })
    };
    assert_eq!(
        page(Some(NotificationListCursor {
            created_at: "2026-09-04T00:00:00Z".into(),
            owner_user_id: String::new(),
            id: "v2_b".into(),
        }))?,
        ["v2_d", "v1_c"]
    );
    assert_eq!(page(next("v1_c"))?, ["v2_old_unseen"]);
    assert_eq!(page(next("v2_d"))?, ["v1_c", "v2_old_unseen"]);
    Ok(())
}

#[test]
fn merged_notification_list_keeps_original_v2_precedence_and_global_order() -> Result<(), Error> {
    let (_dir, db) = test_db("merge")?;
    let user_id = "usr_owner";
    add_v1(
        &db,
        user_id,
        "notif_shared",
        "2026-01-03T12:00:00Z",
        "legacy duplicate",
    )?;
    add_v2(
        &db,
        user_id,
        "notif_shared",
        "2026-01-01T10:00:00Z",
        true,
        "2099-01-01T00:00:00Z",
    )?;
    add_v1(
        &db,
        user_id,
        "notif_other",
        "2026-01-02T11:00:00Z",
        "legacy other",
    )?;

    let rows = query(&db, user_id, 10, 10, false)?;

    assert_eq!(
        rows.iter().map(|row| row.id.as_str()).collect::<Vec<_>>(),
        vec!["notif_other", "notif_shared"]
    );
    let shared = rows.iter().find(|row| row.id == "notif_shared").unwrap();
    assert_eq!(shared.version, 2);
    assert_eq!(shared.title, "title-notif_shared");
    assert_eq!(shared.sender_username, "Current Sender");
    Ok(())
}

#[test]
fn unseen_expansion_keeps_unexpired_rows_beyond_the_per_table_window() -> Result<(), Error> {
    let (_dir, db) = test_db("unseen")?;
    let user_id = "usr_owner";
    add_v2(
        &db,
        user_id,
        "seen-newest",
        "2026-03-03T00:00:00Z",
        true,
        "2099-01-01T00:00:00Z",
    )?;
    add_v2(
        &db,
        user_id,
        "unseen-older",
        "2026-03-02T00:00:00Z",
        false,
        "2099-01-01T00:00:00Z",
    )?;
    add_v2(
        &db,
        user_id,
        "unseen-expired",
        "2026-03-01T00:00:00Z",
        false,
        "2000-01-01T00:00:00Z",
    )?;

    assert_eq!(
        query(&db, user_id, 1, 10, false)?
            .iter()
            .map(|row| row.id.as_str())
            .collect::<Vec<_>>(),
        vec!["seen-newest"]
    );
    assert_eq!(
        query(&db, user_id, 1, 10, true)?
            .iter()
            .map(|row| row.id.as_str())
            .collect::<Vec<_>>(),
        vec!["seen-newest", "unseen-older"]
    );
    Ok(())
}

#[test]
fn notification_list_applies_final_limit_with_stable_id_ties() -> Result<(), Error> {
    let (_dir, db) = test_db("limit")?;
    let user_id = "usr_owner";
    for id in ["notif_a", "notif_c", "notif_b"] {
        add_v1(&db, user_id, id, "2026-04-01T00:00:00Z", "same timestamp")?;
    }

    let rows = query(&db, user_id, 10, 2, false)?;

    assert_eq!(
        rows.iter().map(|row| row.id.as_str()).collect::<Vec<_>>(),
        vec!["notif_c", "notif_b"]
    );
    Ok(())
}

#[test]
fn notification_tables_remain_scoped_to_the_requested_account() -> Result<(), Error> {
    let (_dir, db) = test_db("account-scope")?;
    add_v1(
        &db,
        "usr_owner_a",
        "notif_a",
        "2026-05-01T00:00:00Z",
        "owner a",
    )?;
    add_v1(
        &db,
        "usr_owner_b",
        "notif_b",
        "2026-05-02T00:00:00Z",
        "owner b",
    )?;

    let rows = query(&db, "usr_owner_a", 10, 10, true)?;

    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].id, "notif_a");
    Ok(())
}

#[test]
fn seen_v1_friend_request_stays_seen_when_remote_sync_keeps_it_active() -> Result<(), Error> {
    let (_dir, db) = test_db("v1-friend-request-seen-sync")?;
    let user_id = "usr_owner";
    let friend_request = json!({
        "id": "notif_friend_request",
        "createdAt": "2026-08-20T11:00:00Z",
        "type": "friendRequest",
        "senderUserId": "usr_sender",
        "senderUsername": "Sender"
    });
    notification_add_v1(&db, user_id.into(), friend_request.clone())?;
    mark_read(&db, user_id, "notif_friend_request", 1)?;

    notification_friend_requests_sync(
        &db,
        user_id.into(),
        vec![friend_request],
        true,
        Vec::new(),
        true,
    )?;

    let rows = query(&db, user_id, 10, 10, true)?;
    assert_eq!(rows.len(), 1);
    assert!(rows[0].seen);
    assert!(!rows[0].expired);
    Ok(())
}

#[test]
fn instance_closed_keeps_its_location_after_a_reload() -> Result<(), Error> {
    let (_dir, db) = test_db("instance-closed-location")?;
    let user_id = "usr_owner";
    notification_add_v1(
        &db,
        user_id.into(),
        json!({
            "id": "notif_instance_closed",
            "created_at": "2026-09-07T02:27:00Z",
            "type": "instance.closed",
            "location": "wrld_home:12345"
        }),
    )?;

    let rows = query(&db, user_id, 10, 10, true)?;
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].location, "wrld_home:12345");
    Ok(())
}

#[test]
fn app_notifications_list_with_their_message_key_and_can_be_deleted() -> Result<(), Error> {
    let (_dir, db) = test_db("app-notifications")?;
    let user_id = "usr_owner";
    crate::realtime::write_realtime_batch(
        &db,
        &crate::ownership::OwnerId::new(user_id),
        &crate::realtime::RealtimePersistenceBatch {
            app_notification_upserts: vec![AppNotification {
                id: "groupChange:grp_1:2026-10-30T00:00:00Z".into(),
                created_at: "2026-10-30T00:00:00Z".into(),
                r#type: "groupChange".into(),
                subject_id: "grp_1".into(),
                subject_name: "Club".into(),
                image_url: "https://example.test/icon.png".into(),
                message_key: "notifications.group_member_roles".into(),
                message_params: [("roles".to_string(), "Staff".to_string())].into(),
            }],
            ..Default::default()
        },
    )?;
    add_v1(
        &db,
        user_id,
        "legacy_invite",
        "2026-09-01T00:00:00Z",
        "invite",
    )?;

    let rows = query(&db, user_id, 10, 10, true)?;
    assert_eq!(rows.len(), 2);
    let app = &rows[0];
    assert_eq!(app.r#type, "groupChange");
    assert_eq!(app.sender_user_id, "grp_1");
    assert_eq!(app.sender_username, "Club");
    assert_eq!(
        app.details,
        json!({
            "messageKey": "notifications.group_member_roles",
            "messageParams": { "roles": "Staff" }
        })
    );

    let filtered = notification_list_query(
        &db,
        NotificationListQueryInput {
            user_id: user_id.into(),
            owner_user_ids: None,
            search: "club".into(),
            filters: vec!["groupChange".into()],
            per_table_limit: 10,
            limit: 10,
            include_unseen: true,
            cursor: None,
        },
    )?;
    assert_eq!(filtered.len(), 1);

    notification_delete(&db, user_id.into(), app.id.clone())?;
    assert_eq!(query(&db, user_id, 10, 10, true)?.len(), 1);
    Ok(())
}

#[test]
fn unseen_indicator_matches_frontend_action_required_rules() -> Result<(), Error> {
    let (_dir, db) = test_db("unseen-indicator")?;
    let user_id = "usr_owner";
    add_v1(
        &db,
        user_id,
        "legacy_invite",
        "2026-09-01T00:00:00Z",
        "invite",
    )?;
    assert!(!notification_has_unseen_action_required(&db, user_id)?);

    notification_add_v1(
        &db,
        user_id.into(),
        json!({
            "id": "friend_request",
            "createdAt": "2026-09-01T00:00:01Z",
            "type": "friendRequest",
            "senderUserId": "usr_sender"
        }),
    )?;
    assert!(notification_has_unseen_action_required(&db, user_id)?);

    mark_read(&db, user_id, "friend_request", 1)?;
    assert!(!notification_has_unseen_action_required(&db, user_id)?);

    add_v2(
        &db,
        user_id,
        "unseen_v2",
        "2026-09-01T00:00:02Z",
        false,
        "2099-01-01T00:00:00Z",
    )?;
    assert!(notification_has_unseen_action_required(&db, user_id)?);

    mark_read(&db, user_id, "unseen_v2", 2)?;
    add_v2(
        &db,
        user_id,
        "expired_v2",
        "2026-09-01T00:00:03Z",
        false,
        "2000-01-01T00:00:00Z",
    )?;
    assert!(!notification_has_unseen_action_required(&db, user_id)?);
    Ok(())
}

#[test]
fn notification_list_attaches_group_keys_only_to_groupable_rows() -> Result<(), Error> {
    let (_dir, db) = test_db("group-key")?;
    let user_id = "usr_owner";
    add_v1(&db, user_id, "notif_invite", "2026-01-02T12:00:00Z", "join")?;
    notification_add_v2(
        &db,
        user_id.into(),
        json!({
            "id": "notif_announcement",
            "createdAt": "2026-01-02T12:00:00Z",
            "type": "group.announcement",
            "seen": false,
            "senderUserId": "usr_admin",
            "data": { "groupId": "grp_club" },
            "responses": [],
            "details": {}
        }),
    )?;

    let rows = query(&db, user_id, 10, 10, true)?;
    let group_key = |id: &str| {
        rows.iter()
            .find(|row| row.id == id)
            .map(|row| row.group_key.clone())
    };

    assert_eq!(group_key("notif_invite"), Some(None));
    assert_eq!(
        group_key("notif_announcement"),
        Some(Some("group.announcement:grp_club".to_string()))
    );
    Ok(())
}

fn merged_owner_scope() -> Option<Vec<crate::ownership::OwnerId>> {
    Some(vec![
        crate::ownership::OwnerId::new("usr_alpha"),
        crate::ownership::OwnerId::new("usr_beta"),
    ])
}

fn merged_owner_query(
    user_id: &str,
    cursor: Option<NotificationListCursor>,
    limit: i64,
) -> NotificationListQueryInput {
    NotificationListQueryInput {
        user_id: user_id.into(),
        owner_user_ids: merged_owner_scope(),
        search: String::new(),
        filters: Vec::new(),
        per_table_limit: 10,
        limit,
        include_unseen: false,
        cursor,
    }
}

fn merged_identity(row: &NotificationListItemOutput) -> (String, String) {
    (row.owner_user_id.clone(), row.id.clone())
}

/// 两个账号上有同一 id 的通知（群公告会发给同一群的所有账号），并且
/// 「同一时间戳 + 同一 id + 不同账号」正好落在页边界上：游标不带账号位次
/// 就会漏行。逐页翻（每页 1 条 / 2 条）必须与一次取全的顺序完全一致。
#[test]
fn merged_notification_cursor_pages_shared_ids_across_accounts_without_gaps() -> Result<(), Error> {
    let (_dir, db) = test_db("merge-cursor")?;
    for (owner, id, created_at) in [
        // alpha 用毫秒格式，beta 用秒格式：两者毫秒相同，但字符串比较里
        // `…03Z` > `…03.000Z`。游标来自 alpha 的行，如果 SQL 粗筛用字符串
        // 比较，beta 同一毫秒的行会被挡在 SQL 之外（漏行）。
        ("usr_alpha", "notif_shared", "2026-09-10T00:00:03.000Z"),
        ("usr_alpha", "alpha_a", "2026-09-10T00:00:02Z"),
        ("usr_alpha", "alpha_b", "2026-09-10T00:00:01Z"),
        ("usr_beta", "notif_shared", "2026-09-10T00:00:03Z"),
        ("usr_beta", "beta_a", "2026-09-10T00:00:02Z"),
        ("usr_beta", "beta_b", "2026-09-10T00:00:00Z"),
    ] {
        add_v2(&db, owner, id, created_at, true, "2099-01-01T00:00:00Z")?;
    }

    let all = notification_list_page_query(&db, merged_owner_query("usr_alpha", None, 100))?;
    assert!(!all.has_more);
    let expected: Vec<(String, String)> = vec![
        ("usr_alpha".into(), "notif_shared".into()),
        ("usr_beta".into(), "notif_shared".into()),
        ("usr_alpha".into(), "alpha_a".into()),
        ("usr_beta".into(), "beta_a".into()),
        ("usr_alpha".into(), "alpha_b".into()),
        ("usr_beta".into(), "beta_b".into()),
    ];
    assert_eq!(
        all.items.iter().map(merged_identity).collect::<Vec<_>>(),
        expected
    );

    // 每页 1 条：页边界落在「同时间戳、同 id、不同账号」上。
    let mut paged = Vec::new();
    let mut cursor = None;
    let mut pages = 0;
    loop {
        let page = notification_list_page_query(&db, merged_owner_query("usr_alpha", cursor, 1))?;
        pages += 1;
        assert!(pages <= 10, "notification cursor paging did not terminate");
        paged.extend(page.items.iter().map(merged_identity));
        if !page.has_more {
            break;
        }
        let next = page
            .next_cursor
            .expect("a non-final page must return the global cursor");
        assert_eq!(next.owner_user_id, page.items.last().unwrap().owner_user_id);
        cursor = Some(next);
    }
    assert_eq!(pages, 6);
    assert_eq!(paged, expected);

    // 每页 2 条：存在「同时间戳、不同账号」的并列页边界。
    let mut paged = Vec::new();
    let mut cursor = None;
    let mut pages = 0;
    loop {
        let page = notification_list_page_query(&db, merged_owner_query("usr_alpha", cursor, 2))?;
        pages += 1;
        assert!(pages <= 10, "notification cursor paging did not terminate");
        paged.extend(page.items.iter().map(merged_identity));
        if !page.has_more {
            break;
        }
        cursor = page.next_cursor;
    }
    assert_eq!(pages, 3);
    assert_eq!(paged, expected);

    // 单账号路径零回归：不写 owner 标记，游标不带账号，语义与旧实现一致。
    let single = notification_list_page_query(
        &db,
        NotificationListQueryInput {
            user_id: "usr_alpha".into(),
            owner_user_ids: None,
            search: String::new(),
            filters: Vec::new(),
            per_table_limit: 10,
            limit: 2,
            include_unseen: false,
            cursor: None,
        },
    )?;
    assert_eq!(
        single
            .items
            .iter()
            .map(|row| row.id.as_str())
            .collect::<Vec<_>>(),
        ["notif_shared", "alpha_a"]
    );
    assert!(single.items.iter().all(|row| row.owner_user_id.is_empty()));
    assert!(single.has_more);
    let next = single.next_cursor.expect("single-account page cursor");
    assert_eq!(next.id, "alpha_a");
    assert!(next.owner_user_id.is_empty());
    Ok(())
}
