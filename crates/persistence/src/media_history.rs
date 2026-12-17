//! 「视频/直播解析」历史记录表。
//!
//! 同一 `(kind, platform, item_key)` 在 24 小时窗口内重复解析只刷新原行，
//! 避免用户反复点解析把历史列表刷满。

use chrono::{Duration, SecondsFormat, Utc};
use serde_json::Value;
use vrcx_0_contracts::media_history::{MediaParseHistoryInput, MediaParseHistoryRow};

use crate::common::{normalize_text, row_i64, strict_row_i64, strict_row_string, ParamsBuilder};
use crate::database::DatabaseService;
use crate::Error;

const TABLE: &str = "media_parse_history";
const SCHEMA_KEY: &str = "media-parse-history";
const UPSERT_WINDOW_HOURS: i64 = 24;
const DEFAULT_LIST_LIMIT: i64 = 100;
const MAX_LIST_LIMIT: i64 = 500;

const SELECT_COLUMNS: &str =
    "id, created_at, kind, platform, item_key, input, title, owner, cover_url, extra";

fn ensure_media_parse_history_table(db: &DatabaseService) -> Result<(), Error> {
    db.ensure_schema_once(SCHEMA_KEY, || {
        db.execute_non_query(
            &format!(
                "CREATE TABLE IF NOT EXISTS {TABLE} (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    created_at TEXT NOT NULL,
                    kind TEXT NOT NULL,
                    platform TEXT NOT NULL,
                    item_key TEXT NOT NULL,
                    input TEXT NOT NULL,
                    title TEXT NOT NULL DEFAULT '',
                    owner TEXT NOT NULL DEFAULT '',
                    cover_url TEXT NOT NULL DEFAULT '',
                    extra TEXT NOT NULL DEFAULT ''
                )"
            ),
            &Default::default(),
        )?;
        db.execute_non_query(
            &format!(
                "CREATE INDEX IF NOT EXISTS {TABLE}_created_at_idx ON {TABLE} (created_at DESC, id DESC)"
            ),
            &Default::default(),
        )?;
        Ok(())
    })
}

fn normalize_kind(value: &str) -> Result<String, Error> {
    let kind = normalize_text(value).to_ascii_lowercase();
    match kind.as_str() {
        "video" | "live" => Ok(kind),
        _ => Err(Error::InvalidData(format!(
            "Unsupported media parse history kind: {value}"
        ))),
    }
}

fn normalize_platform(value: &str) -> Result<String, Error> {
    let platform = normalize_text(value).to_ascii_lowercase();
    match platform.as_str() {
        "bili" | "douyin" | "douyu" | "huya" => Ok(platform),
        _ => Err(Error::InvalidData(format!(
            "Unsupported media parse history platform: {value}"
        ))),
    }
}

fn row_from_row(row: &[Value]) -> Result<MediaParseHistoryRow, Error> {
    Ok(MediaParseHistoryRow {
        id: strict_row_i64(row, 0)?,
        created_at: strict_row_string(row, 1)?,
        kind: strict_row_string(row, 2)?,
        platform: strict_row_string(row, 3)?,
        item_key: strict_row_string(row, 4)?,
        input: strict_row_string(row, 5)?,
        title: strict_row_string(row, 6)?,
        owner: strict_row_string(row, 7)?,
        cover_url: strict_row_string(row, 8)?,
        extra: strict_row_string(row, 9)?,
    })
}

/// 最新在前。`limit <= 0` 用默认条数，过大的值裁剪到上限。
pub fn list(db: &DatabaseService, limit: i64) -> Result<Vec<MediaParseHistoryRow>, Error> {
    ensure_media_parse_history_table(db)?;
    let limit = if limit <= 0 {
        DEFAULT_LIST_LIMIT
    } else {
        limit.min(MAX_LIST_LIMIT)
    };
    db.execute(
        &format!(
            "SELECT {SELECT_COLUMNS} FROM {TABLE} ORDER BY created_at DESC, id DESC LIMIT @limit"
        ),
        &ParamsBuilder::new().set("limit", limit).build(),
    )?
    .iter()
    .map(|row| row_from_row(row))
    .collect()
}

/// 24 小时内同 `(kind, platform, item_key)` 命中则刷新该行（时间、字段），
/// 否则插入新行；返回落库后的完整行。
pub fn upsert(
    db: &DatabaseService,
    input: MediaParseHistoryInput,
) -> Result<MediaParseHistoryRow, Error> {
    ensure_media_parse_history_table(db)?;
    let kind = normalize_kind(&input.kind)?;
    let platform = normalize_platform(&input.platform)?;
    let item_key = normalize_text(&input.item_key);
    if item_key.is_empty() {
        return Err(Error::InvalidData(
            "Media parse history itemKey must not be empty.".into(),
        ));
    }
    let text_input = normalize_text(&input.input);
    let title = normalize_text(&input.title);
    let owner = normalize_text(&input.owner);
    let cover_url = normalize_text(&input.cover_url);
    let extra = normalize_text(&input.extra);

    let now = Utc::now();
    let created_at = now.to_rfc3339_opts(SecondsFormat::Millis, true);
    let cutoff =
        (now - Duration::hours(UPSERT_WINDOW_HOURS)).to_rfc3339_opts(SecondsFormat::Millis, true);

    let id = db.write_transaction(|tx| {
        let existing = tx.execute(
            &format!(
                "SELECT id FROM {TABLE}
                 WHERE kind = @kind AND platform = @platform AND item_key = @item_key
                   AND created_at >= @cutoff
                 ORDER BY created_at DESC, id DESC
                 LIMIT 1"
            ),
            &ParamsBuilder::new()
                .set("kind", kind.clone())
                .set("platform", platform.clone())
                .set("item_key", item_key.clone())
                .set("cutoff", cutoff.clone())
                .build(),
        )?;
        if let Some(row) = existing.first() {
            let id = row_i64(row, 0);
            tx.execute_non_query(
                &format!(
                    "UPDATE {TABLE}
                     SET created_at = @created_at, input = @input, title = @title,
                         owner = @owner, cover_url = @cover_url, extra = @extra
                     WHERE id = @id"
                ),
                &ParamsBuilder::new()
                    .set("created_at", created_at.clone())
                    .set("input", text_input.clone())
                    .set("title", title.clone())
                    .set("owner", owner.clone())
                    .set("cover_url", cover_url.clone())
                    .set("extra", extra.clone())
                    .set("id", id)
                    .build(),
            )?;
            return Ok(id);
        }
        tx.execute_non_query(
            &format!(
                "INSERT INTO {TABLE}
                    (created_at, kind, platform, item_key, input, title, owner, cover_url, extra)
                 VALUES
                    (@created_at, @kind, @platform, @item_key, @input, @title, @owner, @cover_url, @extra)"
            ),
            &ParamsBuilder::new()
                .set("created_at", created_at.clone())
                .set("kind", kind.clone())
                .set("platform", platform.clone())
                .set("item_key", item_key.clone())
                .set("input", text_input.clone())
                .set("title", title.clone())
                .set("owner", owner.clone())
                .set("cover_url", cover_url.clone())
                .set("extra", extra.clone())
                .build(),
        )?;
        let row = tx.execute("SELECT last_insert_rowid()", &Default::default())?;
        Ok(row.first().map(|row| row_i64(row, 0)).unwrap_or(0))
    })?;

    db.execute(
        &format!("SELECT {SELECT_COLUMNS} FROM {TABLE} WHERE id = @id LIMIT 1"),
        &ParamsBuilder::new().set("id", id).build(),
    )?
    .first()
    .map(|row| row_from_row(row))
    .transpose()?
    .ok_or_else(|| Error::Database("Media parse history row disappeared after upsert.".into()))
}

/// 删除单条记录，返回受影响行数。
pub fn remove(db: &DatabaseService, id: i64) -> Result<i64, Error> {
    ensure_media_parse_history_table(db)?;
    db.execute_non_query(
        &format!("DELETE FROM {TABLE} WHERE id = @id"),
        &ParamsBuilder::new().set("id", id).build(),
    )
}

/// 清空历史，返回删除的行数。
pub fn clear(db: &DatabaseService) -> Result<i64, Error> {
    ensure_media_parse_history_table(db)?;
    db.execute_non_query(&format!("DELETE FROM {TABLE}"), &Default::default())
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicU64, Ordering};

    use super::*;

    static NEXT_TEST_ID: AtomicU64 = AtomicU64::new(1);

    struct TestDatabase {
        _dir: TestDir,
        db: DatabaseService,
    }

    struct TestDir {
        path: std::path::PathBuf,
    }

    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.path);
        }
    }

    fn test_db(name: &str) -> TestDatabase {
        let path = std::env::temp_dir().join(format!(
            "vrcx-0-media-history-{name}-{}-{}",
            std::process::id(),
            NEXT_TEST_ID.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&path).unwrap();
        let db = DatabaseService::new(&path.join("VRCX_DLC0.sqlite3")).unwrap();
        TestDatabase {
            _dir: TestDir { path },
            db,
        }
    }

    fn input(kind: &str, platform: &str, item_key: &str, title: &str) -> MediaParseHistoryInput {
        MediaParseHistoryInput {
            kind: kind.into(),
            platform: platform.into(),
            item_key: item_key.into(),
            input: format!("https://example.com/{item_key}"),
            title: title.into(),
            owner: "UP".into(),
            cover_url: "https://example.com/cover.jpg".into(),
            extra: "{\"quality\":\"1080p\"}".into(),
        }
    }

    #[test]
    fn media_history_inserts_and_lists_newest_first() {
        let test = test_db("order");
        let first = upsert(&test.db, input("video", "bili", "BV1", "first")).unwrap();
        let second = upsert(&test.db, input("video", "douyin", "DY2", "second")).unwrap();
        let third = upsert(&test.db, input("live", "douyu", "123", "third")).unwrap();
        assert!(first.id > 0 && second.id > first.id && third.id > first.id);

        // 让排序不依赖同一毫秒内的写入顺序：直接钉死 created_at。
        test.db
            .execute_non_query(
                "UPDATE media_parse_history SET created_at = '2026-01-01T00:00:00.000Z' WHERE id = @id",
                &ParamsBuilder::new().set("id", first.id).build(),
            )
            .unwrap();
        test.db
            .execute_non_query(
                "UPDATE media_parse_history SET created_at = '2026-01-03T00:00:00.000Z' WHERE id = @id",
                &ParamsBuilder::new().set("id", second.id).build(),
            )
            .unwrap();
        test.db
            .execute_non_query(
                "UPDATE media_parse_history SET created_at = '2026-01-02T00:00:00.000Z' WHERE id = @id",
                &ParamsBuilder::new().set("id", third.id).build(),
            )
            .unwrap();

        let rows = list(&test.db, 10).unwrap();
        assert_eq!(
            rows.iter()
                .map(|row| row.item_key.as_str())
                .collect::<Vec<_>>(),
            vec!["DY2", "123", "BV1"]
        );
        assert_eq!(rows[0].title, "second");

        let limited = list(&test.db, 2).unwrap();
        assert_eq!(limited.len(), 2);
        assert_eq!(limited[0].item_key, "DY2");
    }

    #[test]
    fn media_history_upsert_dedupes_within_the_window() {
        let test = test_db("dedupe");
        let first = upsert(&test.db, input("video", "bili", "BV1abc", "old title")).unwrap();
        let mut changed = input("video", "bili", "BV1abc", "new title");
        changed.input = "BV1abc".into();
        let second = upsert(&test.db, changed).unwrap();

        assert_eq!(first.id, second.id);
        assert_eq!(second.title, "new title");
        assert_eq!(second.input, "BV1abc");
        let rows = list(&test.db, 10).unwrap();
        assert_eq!(rows.len(), 1);
    }

    #[test]
    fn media_history_upsert_inserts_new_row_for_different_key_or_old_rows() {
        let test = test_db("window");
        let old_created_at =
            (Utc::now() - Duration::hours(48)).to_rfc3339_opts(SecondsFormat::Millis, true);
        let stale = upsert(&test.db, input("video", "bili", "BV1old", "stale")).unwrap();
        test.db
            .execute_non_query(
                "UPDATE media_parse_history SET created_at = @created_at WHERE id = @id",
                &ParamsBuilder::new()
                    .set("created_at", old_created_at)
                    .set("id", stale.id)
                    .build(),
            )
            .unwrap();

        let refreshed = upsert(&test.db, input("video", "bili", "BV1old", "fresh")).unwrap();
        assert_ne!(stale.id, refreshed.id);
        assert_eq!(list(&test.db, 10).unwrap().len(), 2);

        let other_platform = upsert(&test.db, input("video", "douyin", "BV1old", "other")).unwrap();
        assert_ne!(other_platform.id, refreshed.id);
        assert_eq!(list(&test.db, 10).unwrap().len(), 3);
    }

    #[test]
    fn media_history_remove_and_clear_delete_rows() {
        let test = test_db("delete");
        let first = upsert(&test.db, input("video", "bili", "BV1", "one")).unwrap();
        let second = upsert(&test.db, input("video", "bili", "BV2", "two")).unwrap();

        assert_eq!(remove(&test.db, first.id).unwrap(), 1);
        assert_eq!(remove(&test.db, first.id).unwrap(), 0);
        let rows = list(&test.db, 10).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].id, second.id);

        assert_eq!(clear(&test.db).unwrap(), 1);
        assert!(list(&test.db, 10).unwrap().is_empty());
    }

    #[test]
    fn media_history_rejects_unknown_kind_or_platform() {
        let test = test_db("invalid");
        assert!(upsert(&test.db, input("audio", "bili", "x", "x")).is_err());
        assert!(upsert(&test.db, input("video", "youtube", "x", "x")).is_err());
        assert!(upsert(&test.db, input("video", "bili", "  ", "x")).is_err());
    }
}
