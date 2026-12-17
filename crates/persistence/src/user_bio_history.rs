//! 任意玩家的 bio（简介）变更历史（全局 `user_bio_history` 表）。
//!
//! 与自身的 `{prefix}_self_profile_log` 不同：这张表不分账号、按 VRChat
//! 用户 id 存，覆盖好友 / 关注玩家 / 资料卡打开的任意玩家。写入由
//! [`record_user_bio_change`] 在观察到玩家 bio 的链路里尽力而为地调用：
//! 只有「首次见到」或「值真的变了（按 trim 后比较）」才新增一行，
//! 同一值重复观察不会产生重复记录。

use vrcx_0_contracts::realtime::UserBioHistoryRow;

use crate::common::{normalize_text, now_iso, row_i64, row_string, ParamsBuilder};
use crate::database::schema::ensure_global_store_tables;
use crate::database::{DatabaseService, DatabaseWriteTransaction};
use crate::Error;

const DEFAULT_LIST_LIMIT: i64 = 50;
const MAX_LIST_LIMIT: i64 = 200;

const LATEST_VALUE_SQL: &str =
    "SELECT value FROM user_bio_history WHERE user_id = @user_id ORDER BY id DESC LIMIT 1";

const INSERT_ROW_SQL: &str = "INSERT INTO user_bio_history \
    (user_id, value, previous_value, previous_known, created_at) \
    VALUES (@user_id, @value, @previous_value, @previous_known, @created_at)";

/// 记录一次玩家 bio 观察（尽力而为：失败只记 debug 日志，绝不拖垮调用方）。
///
/// - 空 bio / 空白 bio 直接忽略；
/// - 该玩家尚无历史时写入基线行（`previous_known = false`）；
/// - 最新一行与新 bio（trim 后）相同则不动；
/// - 否则写入变更行，`previous_value` 取最新一行的值（`previous_known = true`）。
pub fn record_user_bio_change(db: &DatabaseService, user_id: &str, new_bio: &str) {
    if let Err(error) = try_record_user_bio_change(db, user_id, new_bio) {
        tracing::debug!(user_id = %user_id, error = %error, "failed to record user bio change");
    }
}

fn try_record_user_bio_change(
    db: &DatabaseService,
    user_id: &str,
    new_bio: &str,
) -> Result<(), Error> {
    let user_id = normalize_text(user_id);
    let new_bio = normalize_text(new_bio);
    if user_id.is_empty() || new_bio.is_empty() {
        return Ok(());
    }
    ensure_global_store_tables(db)?;
    db.write_transaction(|tx| record_user_bio_change_tx(tx, &user_id, &new_bio))
}

/// 事务内的版本：调用方必须已在事务开始前确保全局表存在。
///
/// 返回错误由调用方决定是否吞掉（记录链路一律按 best-effort 处理）。
pub(crate) fn record_user_bio_change_tx(
    tx: &DatabaseWriteTransaction<'_>,
    user_id: &str,
    new_bio: &str,
) -> Result<(), Error> {
    let user_id = normalize_text(user_id);
    let new_bio = normalize_text(new_bio);
    if user_id.is_empty() || new_bio.is_empty() {
        return Ok(());
    }
    let latest = tx
        .execute(
            LATEST_VALUE_SQL,
            &ParamsBuilder::new().set("user_id", user_id.clone()).build(),
        )?
        .first()
        .map(|row| row_string(row, 0));
    if latest.as_deref() == Some(new_bio.as_str()) {
        return Ok(());
    }
    let (previous_value, previous_known) = match latest {
        Some(value) => (value, true),
        None => (String::new(), false),
    };
    tx.execute_non_query(
        INSERT_ROW_SQL,
        &ParamsBuilder::new()
            .set("user_id", user_id)
            .set("value", new_bio)
            .set("previous_value", previous_value)
            .set("previous_known", previous_known)
            .set("created_at", now_iso())
            .build(),
    )?;
    Ok(())
}

/// 任意玩家的 bio 变更历史，最新在前。
///
/// `limit <= 0` / `None` 使用默认值 50，上限夹在 200（与自身 bio 历史一致）。
pub fn user_bio_history_list(
    db: &DatabaseService,
    user_id: &str,
    limit: Option<i64>,
) -> Result<Vec<UserBioHistoryRow>, Error> {
    let user_id = normalize_text(user_id);
    if user_id.is_empty() {
        return Ok(Vec::new());
    }
    ensure_global_store_tables(db)?;
    let limit = match limit {
        Some(limit) if limit > 0 => limit.min(MAX_LIST_LIMIT),
        _ => DEFAULT_LIST_LIMIT,
    };
    Ok(db
        .execute(
            "SELECT id, created_at, value, previous_value, previous_known FROM user_bio_history \
             WHERE user_id = @user_id ORDER BY id DESC LIMIT @limit",
            &ParamsBuilder::new()
                .set("user_id", user_id)
                .set("limit", limit)
                .build(),
        )?
        .iter()
        .map(|row| UserBioHistoryRow {
            id: row_i64(row, 0),
            created_at: row_string(row, 1),
            value: row_string(row, 2),
            previous_value: row_string(row, 3),
            previous_known: row_i64(row, 4) != 0,
        })
        .collect())
}

/// 任意玩家的 bio 变更历史条数。
pub fn user_bio_history_count(db: &DatabaseService, user_id: &str) -> Result<i64, Error> {
    let user_id = normalize_text(user_id);
    if user_id.is_empty() {
        return Ok(0);
    }
    ensure_global_store_tables(db)?;
    Ok(db
        .execute(
            "SELECT COUNT(*) FROM user_bio_history WHERE user_id = @user_id",
            &ParamsBuilder::new().set("user_id", user_id).build(),
        )?
        .first()
        .map(|row| row_i64(row, 0))
        .unwrap_or(0))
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
                "vrcx-0-user-bio-history-{name}-{}-{nonce}",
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
    fn first_sighting_records_a_baseline_without_a_known_previous_value() {
        let (_dir, db) = test_db("baseline");

        record_user_bio_change(&db, "usr_a", "first bio");

        let rows = user_bio_history_list(&db, "usr_a", Some(50)).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].value, "first bio");
        assert_eq!(rows[0].previous_value, "");
        assert!(!rows[0].previous_known);
        assert!(rows[0].id > 0);
        assert!(rows[0].created_at.ends_with('Z'));
        assert!(rows[0].created_at.contains('.'));
        assert_eq!(user_bio_history_count(&db, "usr_a").unwrap(), 1);
    }

    #[test]
    fn the_same_bio_is_not_recorded_twice() {
        let (_dir, db) = test_db("same");

        record_user_bio_change(&db, "usr_a", "same bio");
        record_user_bio_change(&db, "usr_a", "same bio");
        record_user_bio_change(&db, "usr_a", "same bio");

        assert_eq!(user_bio_history_count(&db, "usr_a").unwrap(), 1);
        let rows = user_bio_history_list(&db, "usr_a", None).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].value, "same bio");
    }

    #[test]
    fn a_changed_bio_keeps_the_previous_value() {
        let (_dir, db) = test_db("changed");

        record_user_bio_change(&db, "usr_a", "old bio");
        record_user_bio_change(&db, "usr_a", "new bio");

        let rows = user_bio_history_list(&db, "usr_a", Some(50)).unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].value, "new bio");
        assert_eq!(rows[0].previous_value, "old bio");
        assert!(rows[0].previous_known);
        assert_eq!(rows[1].value, "old bio");
        assert_eq!(rows[1].previous_value, "");
        assert!(!rows[1].previous_known);
        assert!(rows[0].id > rows[1].id);
    }

    #[test]
    fn history_is_newest_first_and_limit_applies() {
        let (_dir, db) = test_db("order-limit");

        for bio in ["bio 1", "bio 2", "bio 3"] {
            record_user_bio_change(&db, "usr_a", bio);
        }

        let rows = user_bio_history_list(&db, "usr_a", Some(50)).unwrap();
        assert_eq!(
            rows.iter()
                .map(|row| row.value.as_str())
                .collect::<Vec<_>>(),
            vec!["bio 3", "bio 2", "bio 1"]
        );

        let limited = user_bio_history_list(&db, "usr_a", Some(2)).unwrap();
        assert_eq!(
            limited
                .iter()
                .map(|row| row.value.as_str())
                .collect::<Vec<_>>(),
            vec!["bio 3", "bio 2"]
        );

        assert_eq!(user_bio_history_count(&db, "usr_a").unwrap(), 3);
        assert!(user_bio_history_list(&db, "  ", Some(50))
            .unwrap()
            .is_empty());
        assert_eq!(user_bio_history_count(&db, "  ").unwrap(), 0);
    }

    #[test]
    fn empty_or_missing_limit_defaults_to_fifty() {
        let (_dir, db) = test_db("default-limit");

        for index in 1..=55 {
            record_user_bio_change(&db, "usr_a", &format!("bio {index}"));
        }

        assert_eq!(user_bio_history_count(&db, "usr_a").unwrap(), 55);
        assert_eq!(
            user_bio_history_list(&db, "usr_a", None).unwrap().len(),
            DEFAULT_LIST_LIMIT as usize
        );
        assert_eq!(
            user_bio_history_list(&db, "usr_a", Some(0)).unwrap().len(),
            DEFAULT_LIST_LIMIT as usize
        );
        assert_eq!(
            user_bio_history_list(&db, "usr_a", Some(-5)).unwrap().len(),
            DEFAULT_LIST_LIMIT as usize
        );
        assert_eq!(
            user_bio_history_list(&db, "usr_a", Some(55)).unwrap().len(),
            55
        );
    }

    #[test]
    fn whitespace_only_differences_are_ignored() {
        let (_dir, db) = test_db("whitespace");

        record_user_bio_change(&db, "usr_a", "hello");
        record_user_bio_change(&db, "usr_a", "  hello  ");
        record_user_bio_change(&db, "usr_a", "\thello\n");

        assert_eq!(user_bio_history_count(&db, "usr_a").unwrap(), 1);

        record_user_bio_change(&db, "usr_a", "  hello there  ");
        let rows = user_bio_history_list(&db, "usr_a", Some(50)).unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].value, "hello there");
        assert_eq!(rows[0].previous_value, "hello");
        assert!(rows[0].previous_known);
    }

    #[test]
    fn empty_bios_are_ignored() {
        let (_dir, db) = test_db("empty");

        record_user_bio_change(&db, "usr_a", "");
        record_user_bio_change(&db, "usr_a", "   ");
        record_user_bio_change(&db, "usr_a", "\n\t ");
        assert_eq!(user_bio_history_count(&db, "usr_a").unwrap(), 0);

        record_user_bio_change(&db, "usr_a", "kept");
        record_user_bio_change(&db, "usr_a", "  ");
        let rows = user_bio_history_list(&db, "usr_a", Some(50)).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].value, "kept");
    }

    #[test]
    fn users_have_independent_histories() {
        let (_dir, db) = test_db("independent");

        record_user_bio_change(&db, "usr_a", "a one");
        record_user_bio_change(&db, "usr_b", "b one");
        record_user_bio_change(&db, "usr_a", "a two");
        record_user_bio_change(&db, "usr_b", "b two");
        record_user_bio_change(&db, "usr_b", "b three");

        let rows_a = user_bio_history_list(&db, "usr_a", Some(50)).unwrap();
        let rows_b = user_bio_history_list(&db, "usr_b", Some(50)).unwrap();
        assert_eq!(
            rows_a
                .iter()
                .map(|row| row.value.as_str())
                .collect::<Vec<_>>(),
            vec!["a two", "a one"]
        );
        assert_eq!(
            rows_b
                .iter()
                .map(|row| row.value.as_str())
                .collect::<Vec<_>>(),
            vec!["b three", "b two", "b one"]
        );
        assert_eq!(rows_a[0].previous_value, "a one");
        assert_eq!(rows_b[0].previous_value, "b two");
        assert_eq!(user_bio_history_count(&db, "usr_a").unwrap(), 2);
        assert_eq!(user_bio_history_count(&db, "usr_b").unwrap(), 3);
        assert_eq!(user_bio_history_count(&db, "usr_missing").unwrap(), 0);
    }
}
