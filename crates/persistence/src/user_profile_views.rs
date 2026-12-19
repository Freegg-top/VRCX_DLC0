//! 玩家资料卡本地查看计数（全局 `user_profile_views` 表）。
//!
//! 表不分账号、按 VRChat 用户 id 存：每次打开玩家资料对话框调用
//! [`user_profile_view_record`]，首次写入一行（计数 1），之后在同一行上
//! 递增 `view_count` 并刷新 `last_viewed_at`，`first_viewed_at` 保持不变。

use vrcx_0_contracts::realtime::UserProfileViewRecord;

use crate::common::{normalize_text, now_iso, row_i64, row_string, ParamsBuilder};
use crate::database::schema::ensure_global_store_tables;
use crate::database::DatabaseService;
use crate::Error;

const UPSERT_VIEW_SQL: &str = "INSERT INTO user_profile_views \
    (user_id, view_count, first_viewed_at, last_viewed_at) \
    VALUES (@user_id, 1, @viewed_at, @viewed_at) \
    ON CONFLICT(user_id) DO UPDATE SET \
    view_count = view_count + 1, \
    last_viewed_at = excluded.last_viewed_at";

const SELECT_VIEW_SQL: &str = "SELECT user_id, view_count, first_viewed_at, last_viewed_at \
    FROM user_profile_views WHERE user_id = @user_id LIMIT 1";

fn row_to_record(row: &[serde_json::Value]) -> UserProfileViewRecord {
    UserProfileViewRecord {
        user_id: row_string(row, 0),
        view_count: row_i64(row, 1),
        first_viewed_at: row_string(row, 2),
        last_viewed_at: row_string(row, 3),
    }
}

/// 记录一次玩家资料卡查看，返回落库后的计数行。
///
/// 空 / 空白用户 id 直接忽略：返回 `Ok(None)` 且不写任何行。
/// 写入与回读在同一个写事务内完成，保证并发调用下计数与返回行一致。
pub fn user_profile_view_record(
    db: &DatabaseService,
    user_id: &str,
) -> Result<Option<UserProfileViewRecord>, Error> {
    let user_id = normalize_text(user_id);
    if user_id.is_empty() {
        return Ok(None);
    }
    ensure_global_store_tables(db)?;
    let viewed_at = now_iso();
    db.write_transaction(|tx| {
        tx.execute_non_query(
            UPSERT_VIEW_SQL,
            &ParamsBuilder::new()
                .set("user_id", user_id.clone())
                .set("viewed_at", viewed_at)
                .build(),
        )?;
        Ok(tx
            .execute(
                SELECT_VIEW_SQL,
                &ParamsBuilder::new().set("user_id", user_id).build(),
            )?
            .first()
            .map(|row| row_to_record(row)))
    })
}

/// 读取某位玩家的本地查看计数；空 / 空白用户 id 或尚无记录时返回 `Ok(None)`。
pub fn user_profile_view_get(
    db: &DatabaseService,
    user_id: &str,
) -> Result<Option<UserProfileViewRecord>, Error> {
    let user_id = normalize_text(user_id);
    if user_id.is_empty() {
        return Ok(None);
    }
    ensure_global_store_tables(db)?;
    Ok(db
        .execute(
            SELECT_VIEW_SQL,
            &ParamsBuilder::new().set("user_id", user_id).build(),
        )?
        .first()
        .map(|row| row_to_record(row)))
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;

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
                "vrcx-0-user-profile-views-{name}-{}-{nonce}",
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

    fn test_db(name: &str) -> (TestDir, DatabaseService) {
        let dir = TestDir::new(name);
        let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3")).unwrap();
        (dir, db)
    }

    #[test]
    fn first_view_records_count_one_with_timestamps() {
        let (_dir, db) = test_db("first");

        let row = user_profile_view_record(&db, "  usr_a  ")
            .unwrap()
            .expect("recorded row");
        assert_eq!(row.user_id, "usr_a");
        assert_eq!(row.view_count, 1);
        assert!(!row.first_viewed_at.is_empty());
        assert!(!row.last_viewed_at.is_empty());
        assert_eq!(row.first_viewed_at, row.last_viewed_at);
        assert!(row.first_viewed_at.ends_with('Z'));
        assert!(row.first_viewed_at.contains('.'));
    }

    #[test]
    fn repeated_views_increment_count_and_keep_first_viewed_at() {
        let (_dir, db) = test_db("increment");

        let first = user_profile_view_record(&db, "usr_a")
            .unwrap()
            .expect("first row");
        let second = user_profile_view_record(&db, "usr_a")
            .unwrap()
            .expect("second row");

        assert_eq!(second.user_id, "usr_a");
        assert_eq!(second.view_count, 2);
        assert_eq!(second.first_viewed_at, first.first_viewed_at);
        assert!(second.last_viewed_at >= first.last_viewed_at);

        let got = user_profile_view_get(&db, "usr_a")
            .unwrap()
            .expect("stored row");
        assert_eq!(got, second);
    }

    #[test]
    fn unknown_user_and_empty_ids_return_none() {
        let (_dir, db) = test_db("empty");

        assert!(user_profile_view_get(&db, "usr_missing").unwrap().is_none());
        assert!(user_profile_view_record(&db, "").unwrap().is_none());
        assert!(user_profile_view_record(&db, "   ").unwrap().is_none());
        assert!(user_profile_view_get(&db, "").unwrap().is_none());
        assert!(user_profile_view_get(&db, "  ").unwrap().is_none());

        user_profile_view_record(&db, "usr_a").unwrap();
        assert!(user_profile_view_record(&db, " \t\n ").unwrap().is_none());
        assert!(user_profile_view_get(&db, "usr_a").unwrap().is_some());

        let rows = db
            .execute(
                "SELECT COUNT(*) FROM user_profile_views",
                &Default::default(),
            )
            .unwrap();
        assert_eq!(row_i64(&rows[0], 0), 1);
    }

    #[test]
    fn fifty_sequential_views_count_to_fifty() {
        let (_dir, db) = test_db("fifty");

        let mut last = None;
        for _ in 0..50 {
            last = user_profile_view_record(&db, "usr_a").unwrap();
        }

        let last = last.expect("recorded row");
        assert_eq!(last.view_count, 50);
        assert_eq!(
            user_profile_view_get(&db, "usr_a")
                .unwrap()
                .expect("stored row")
                .view_count,
            50
        );
    }
}
