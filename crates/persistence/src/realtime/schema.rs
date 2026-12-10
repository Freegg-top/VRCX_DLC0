use crate::database::{schema::add_column_if_missing, DatabaseService};
use crate::Error;

pub fn ensure_realtime_tables(db: &DatabaseService, user_prefix: &str) -> Result<(), Error> {
    ensure_user_prefix(user_prefix)?;
    db.ensure_schema_once(&format!("realtime:{user_prefix}"), || {
        for sql in realtime_table_statements(user_prefix) {
            db.execute_non_query(&sql, &Default::default())?;
        }
        let notification_v1_table = format!("{user_prefix}_notifications");
        if add_column_if_missing(
            db,
            &notification_v1_table,
            "seen",
            "INTEGER NOT NULL DEFAULT 0",
        )? {
            db.execute_non_query(
                &format!("UPDATE {notification_v1_table} SET seen = 1 WHERE expired = 1"),
                &Default::default(),
            )?;
        }
        add_column_if_missing(db, &notification_v1_table, "location", "TEXT")?;
        // 名册头像（多账号合流简行渲染好友头像；温备/实时通道写入，2026-12-09）
        let roster_table = format!("{user_prefix}_friend_log_current");
        add_column_if_missing(db, &roster_table, "avatar_url", "TEXT")?;
        // 信任等级（名册读侧 `account_friend_roster_rows` / 第二通道基线都会读）：
        // 建表语句早已包含该列，这里再按幂等迁移兜底外部工具 / 更早版本建的
        // 同名表，避免读侧 SELECT 一个不存在的列直接报错。
        add_column_if_missing(db, &roster_table, "trust_level", "TEXT")?;
        // 好友档案子集（签名 / 头像框 / 铭牌特效 / 资料特效 / 横幅 / 图标 / 徽章，
        // JSON 一列存整组，避免为了几个展示字段把名册表加宽十列；2026-12-10）
        add_column_if_missing(db, &roster_table, "profile_json", "TEXT")?;
        Ok(())
    })
}

pub fn normalize_user_table_prefix(user_id: &str) -> Result<String, Error> {
    let normalized = user_id.trim().to_string();
    if normalized.is_empty() {
        return Err(Error::Database(
            "User table prefix requires a user id.".into(),
        ));
    }
    let mut user_prefix = normalized.replace(['-', '_'], "");
    if !user_prefix.chars().all(|ch| ch.is_ascii_alphanumeric()) {
        return Err(Error::Database(
            "User table prefix contains invalid characters.".into(),
        ));
    }
    if user_prefix
        .chars()
        .next()
        .map(|ch| ch.is_ascii_digit())
        .unwrap_or(false)
    {
        user_prefix = format!("_{user_prefix}");
    }
    ensure_user_prefix(&user_prefix)?;
    Ok(user_prefix)
}

fn ensure_user_prefix(user_prefix: &str) -> Result<(), Error> {
    let mut chars = user_prefix.chars();
    let Some(first) = chars.next() else {
        return Err(Error::Database("User table prefix is required.".into()));
    };
    if !(first.is_ascii_alphabetic() || first == '_') || !chars.all(|ch| ch.is_ascii_alphanumeric())
    {
        return Err(Error::Database(
            "User table prefix contains invalid characters.".into(),
        ));
    }
    Ok(())
}

fn realtime_table_statements(user_prefix: &str) -> Vec<String> {
    vec![
        format!("CREATE TABLE IF NOT EXISTS {user_prefix}_feed_gps (id INTEGER PRIMARY KEY, created_at TEXT, user_id TEXT, display_name TEXT, location TEXT, world_name TEXT, previous_location TEXT, time INTEGER, group_name TEXT)"),
        format!("CREATE INDEX IF NOT EXISTS {user_prefix}_feed_gps_user_created_idx ON {user_prefix}_feed_gps (user_id, created_at)"),
        format!("CREATE INDEX IF NOT EXISTS {user_prefix}_feed_gps_location_idx ON {user_prefix}_feed_gps (location)"),
        format!("CREATE INDEX IF NOT EXISTS {user_prefix}_feed_gps_created_id_idx ON {user_prefix}_feed_gps (created_at DESC, id DESC)"),
        format!("CREATE TABLE IF NOT EXISTS {user_prefix}_feed_status (id INTEGER PRIMARY KEY, created_at TEXT, user_id TEXT, display_name TEXT, status TEXT, status_description TEXT, previous_status TEXT, previous_status_description TEXT)"),
        format!("CREATE INDEX IF NOT EXISTS {user_prefix}_feed_status_created_id_idx ON {user_prefix}_feed_status (created_at DESC, id DESC)"),
        format!("CREATE TABLE IF NOT EXISTS {user_prefix}_feed_bio (id INTEGER PRIMARY KEY, created_at TEXT, user_id TEXT, display_name TEXT, bio TEXT, previous_bio TEXT)"),
        format!("CREATE INDEX IF NOT EXISTS {user_prefix}_feed_bio_created_id_idx ON {user_prefix}_feed_bio (created_at DESC, id DESC)"),
        format!("CREATE TABLE IF NOT EXISTS {user_prefix}_feed_avatar (id INTEGER PRIMARY KEY, created_at TEXT, user_id TEXT, display_name TEXT, owner_id TEXT, avatar_name TEXT, current_avatar_image_url TEXT, current_avatar_thumbnail_image_url TEXT, previous_current_avatar_image_url TEXT, previous_current_avatar_thumbnail_image_url TEXT)"),
        format!("CREATE INDEX IF NOT EXISTS {user_prefix}_feed_avatar_created_id_idx ON {user_prefix}_feed_avatar (created_at DESC, id DESC)"),
        format!("CREATE TABLE IF NOT EXISTS {user_prefix}_feed_online_offline (id INTEGER PRIMARY KEY, created_at TEXT, user_id TEXT, display_name TEXT, type TEXT, location TEXT, world_name TEXT, time INTEGER, group_name TEXT)"),
        format!("CREATE INDEX IF NOT EXISTS {user_prefix}_feed_online_offline_user_created_idx ON {user_prefix}_feed_online_offline (user_id, created_at)"),
        format!("CREATE INDEX IF NOT EXISTS {user_prefix}_feed_online_offline_created_id_idx ON {user_prefix}_feed_online_offline (created_at DESC, id DESC)"),
        format!("CREATE INDEX IF NOT EXISTS {user_prefix}_feed_online_offline_online_location_idx ON {user_prefix}_feed_online_offline (location) WHERE type = 'Online'"),
        // 群组成员变化动态（VRCX_DLC 原版 _feed_group 迁移语义）：
        // 24h 同键去重在 monitor 内存窗口完成，这里只负责落库与回读。
        format!("CREATE TABLE IF NOT EXISTS {user_prefix}_feed_group (id INTEGER PRIMARY KEY, created_at TEXT, user_id TEXT, display_name TEXT, group_id TEXT, group_name TEXT, change_type TEXT)"),
        format!("CREATE INDEX IF NOT EXISTS {user_prefix}_feed_group_user_created_idx ON {user_prefix}_feed_group (user_id, created_at)"),
        format!("CREATE INDEX IF NOT EXISTS {user_prefix}_feed_group_created_id_idx ON {user_prefix}_feed_group (created_at DESC, id DESC)"),
        // 关注玩家共同好友动态（VRCX_DLC 原版 mutualSyncCoordinator 迁移语义）：
        // user_id 为被关注玩家，friend_id 为刚建立好友关系的我的好友；
        // 去重在 monitor 内存基线完成，这里只负责落库与回读。
        format!("CREATE TABLE IF NOT EXISTS {user_prefix}_feed_mutual (id INTEGER PRIMARY KEY, created_at TEXT, user_id TEXT, display_name TEXT, friend_id TEXT, friend_display_name TEXT)"),
        format!("CREATE INDEX IF NOT EXISTS {user_prefix}_feed_mutual_user_created_idx ON {user_prefix}_feed_mutual (user_id, created_at)"),
        format!("CREATE INDEX IF NOT EXISTS {user_prefix}_feed_mutual_friend_created_idx ON {user_prefix}_feed_mutual (friend_id, created_at)"),
        format!("CREATE INDEX IF NOT EXISTS {user_prefix}_feed_mutual_created_id_idx ON {user_prefix}_feed_mutual (created_at DESC, id DESC)"),
        format!("CREATE TABLE IF NOT EXISTS {user_prefix}_self_profile_log (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL DEFAULT '', field TEXT NOT NULL DEFAULT '', value TEXT NOT NULL DEFAULT '', previous_value TEXT NOT NULL DEFAULT '')"),
        format!("CREATE INDEX IF NOT EXISTS {user_prefix}_self_profile_log_field_created_idx ON {user_prefix}_self_profile_log (field, created_at DESC, id DESC)"),
        format!("CREATE TABLE IF NOT EXISTS {user_prefix}_friend_log_current (user_id TEXT PRIMARY KEY, display_name TEXT, trust_level TEXT, friend_number INTEGER, avatar_url TEXT, profile_json TEXT)"),
        // 好友在场快照（副账号名册读侧的权威「最后已知状态」，三档
        // online / active / offline）。写入方：第二通道连接时的全量名册刷新、
        // 第二通道 WS 在场变化、温备对账；没有 owner_id 列（按账号前缀分表）。
        format!("CREATE TABLE IF NOT EXISTS {user_prefix}_friend_presence_state (user_id TEXT PRIMARY KEY, state TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '', platform TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '')"),
        format!("CREATE TABLE IF NOT EXISTS {user_prefix}_friend_log_history (id INTEGER PRIMARY KEY, created_at TEXT, type TEXT, user_id TEXT, display_name TEXT, previous_display_name TEXT, trust_level TEXT, previous_trust_level TEXT, friend_number INTEGER)"),
        format!("CREATE INDEX IF NOT EXISTS {user_prefix}_friend_log_history_user_id_idx ON {user_prefix}_friend_log_history (user_id)"),
        format!("CREATE INDEX IF NOT EXISTS {user_prefix}_friend_log_history_time_idx ON {user_prefix}_friend_log_history (COALESCE(julianday(created_at), 0) DESC, id DESC)"),
        format!("CREATE TABLE IF NOT EXISTS {user_prefix}_notifications (id TEXT PRIMARY KEY, created_at TEXT, type TEXT, sender_user_id TEXT, sender_username TEXT, receiver_user_id TEXT, message TEXT, world_id TEXT, world_name TEXT, image_url TEXT, invite_message TEXT, request_message TEXT, response_message TEXT, location TEXT, expired INTEGER, seen INTEGER NOT NULL DEFAULT 0)"),
        format!("CREATE INDEX IF NOT EXISTS {user_prefix}_notifications_created_id_idx ON {user_prefix}_notifications (created_at DESC, id DESC)"),
        format!("CREATE TABLE IF NOT EXISTS {user_prefix}_notifications_v2 (id TEXT PRIMARY KEY, created_at TEXT, updated_at TEXT, expires_at TEXT, type TEXT, link TEXT, link_text TEXT, message TEXT, title TEXT, image_url TEXT, seen INTEGER, sender_user_id TEXT, sender_username TEXT, data TEXT, responses TEXT, details TEXT)"),
        format!("CREATE INDEX IF NOT EXISTS {user_prefix}_notifications_v2_created_id_idx ON {user_prefix}_notifications_v2 (created_at DESC, id DESC)"),
        format!("CREATE INDEX IF NOT EXISTS {user_prefix}_notifications_v2_seen_created_id_idx ON {user_prefix}_notifications_v2 (seen, created_at DESC, id DESC)"),
        format!("CREATE INDEX IF NOT EXISTS {user_prefix}_notifications_v2_type_created_id_idx ON {user_prefix}_notifications_v2 (type, created_at DESC, id DESC)"),
        format!("CREATE TABLE IF NOT EXISTS {user_prefix}_app_notification_log (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, type TEXT NOT NULL, subject_id TEXT NOT NULL DEFAULT '', subject_name TEXT NOT NULL DEFAULT '', image_url TEXT NOT NULL DEFAULT '', message_key TEXT NOT NULL, message_params TEXT NOT NULL DEFAULT '{{}}')"),
        format!("CREATE INDEX IF NOT EXISTS {user_prefix}_app_notification_log_created_id_idx ON {user_prefix}_app_notification_log (created_at DESC, id DESC)"),
        format!("CREATE TABLE IF NOT EXISTS {user_prefix}_avatar_history (avatar_id TEXT PRIMARY KEY, created_at TEXT, time INTEGER)"),
        // Recorded since 2026-08-26; earlier visits only have the cumulative `_avatar_history.time`.
        format!("CREATE TABLE IF NOT EXISTS {user_prefix}_avatar_wear_log (id INTEGER PRIMARY KEY AUTOINCREMENT, avatar_id TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT NOT NULL, time INTEGER NOT NULL)"),
        format!("CREATE INDEX IF NOT EXISTS {user_prefix}_avatar_wear_log_ended_idx ON {user_prefix}_avatar_wear_log (ended_at)"),
        format!("CREATE INDEX IF NOT EXISTS {user_prefix}_avatar_wear_log_started_idx ON {user_prefix}_avatar_wear_log (started_at)"),
    ]
}
