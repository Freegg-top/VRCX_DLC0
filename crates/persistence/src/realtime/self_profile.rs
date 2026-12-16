use crate::common::{affected_count, normalize_text, row_i64, row_string, ParamsBuilder};
use crate::database::{DatabaseService, DatabaseWriteTransaction};
use crate::Error;

use super::schema::{ensure_realtime_tables, normalize_user_table_prefix};
use super::types::{SelfProfileBioHistoryRow, SelfProfileObservation};

pub(crate) fn observe_self_profile_field(
    tx: &mut DatabaseWriteTransaction<'_>,
    user_prefix: &str,
    observation: &SelfProfileObservation,
) -> Result<u64, Error> {
    let field = observation.field.as_str();
    let previous_value = tx
        .execute(
            &format!(
                "SELECT value FROM {user_prefix}_self_profile_log WHERE field = @field ORDER BY id DESC LIMIT 1"
            ),
            &ParamsBuilder::new().set("field", field).build(),
        )?
        .first()
        .map(|row| row_string(row, 0));
    if previous_value.as_deref() == Some(observation.value.as_str()) {
        return Ok(0);
    }
    let previous_known = previous_value.is_some();
    tx.execute_non_query(
        &format!(
            "INSERT INTO {user_prefix}_self_profile_log (created_at, field, value, previous_value, previous_known)
             VALUES (@created_at, @field, @value, @previous_value, @previous_known)"
        ),
        &ParamsBuilder::new()
            .set("created_at", observation.observed_at.clone())
            .set("field", field)
            .set("value", observation.value.clone())
            .set("previous_value", previous_value.unwrap_or_default())
            .set("previous_known", previous_known)
            .build(),
    )
    .map(affected_count)
}

/// 自身 bio 变更历史（`field = 'bio'`，最新在前）。
///
/// `limit` 夹在 1..=200：调用方传 0 / 负数不该返回空历史，超大值也不该
/// 一次把整张日志表读出来。
pub fn self_profile_bio_history(
    db: &DatabaseService,
    owner_user_id: &str,
    limit: i64,
) -> Result<Vec<SelfProfileBioHistoryRow>, Error> {
    let owner_user_id = normalize_text(owner_user_id);
    if owner_user_id.is_empty() {
        return Ok(Vec::new());
    }
    let user_prefix = normalize_user_table_prefix(&owner_user_id)?;
    ensure_realtime_tables(db, &user_prefix)?;
    let limit = limit.clamp(1, 200);
    Ok(db
        .execute(
            &format!(
                "SELECT id, created_at, value, previous_value, previous_known FROM {user_prefix}_self_profile_log \
                 WHERE field = 'bio' ORDER BY created_at DESC, id DESC LIMIT @limit"
            ),
            &ParamsBuilder::new().set("limit", limit).build(),
        )?
        .iter()
        .map(|row| SelfProfileBioHistoryRow {
            id: row_i64(row, 0),
            created_at: row_string(row, 1),
            value: row_string(row, 2),
            previous_value: row_string(row, 3),
            previous_known: row_i64(row, 4) != 0,
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use crate::database::DatabaseService;
    use crate::ownership::OwnerId;
    use crate::realtime::write_realtime_batch;
    use vrcx_0_contracts::realtime::{
        RealtimePersistenceBatch, SelfProfileField, SelfProfileObservation,
    };

    use super::self_profile_bio_history;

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
                "vrcx-0-self-profile-{name}-{}-{nonce}",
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

    fn observation(
        observed_at: &str,
        field: SelfProfileField,
        value: &str,
    ) -> SelfProfileObservation {
        SelfProfileObservation {
            observed_at: observed_at.to_string(),
            field,
            value: value.to_string(),
        }
    }

    fn write_observations(db: &DatabaseService, observations: Vec<SelfProfileObservation>) {
        write_realtime_batch(
            db,
            &OwnerId::new("usr_owner"),
            &RealtimePersistenceBatch {
                self_profile_observations: observations,
                ..RealtimePersistenceBatch::default()
            },
        )
        .unwrap();
    }

    #[test]
    fn first_record_is_marked_without_a_known_previous_value() {
        let dir = TestDir::new("first-record");
        let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3")).unwrap();

        write_observations(
            &db,
            vec![observation(
                "2026-05-15T00:00:00Z",
                SelfProfileField::Bio,
                "first bio",
            )],
        );

        let rows = self_profile_bio_history(&db, "usr_owner", 50).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].value, "first bio");
        assert_eq!(rows[0].previous_value, "");
        assert!(!rows[0].previous_known);
        assert_eq!(rows[0].created_at, "2026-05-15T00:00:00Z");
    }

    #[test]
    fn changed_bio_keeps_the_previous_value_and_unchanged_values_write_nothing() {
        let dir = TestDir::new("changes");
        let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3")).unwrap();

        for (observed_at, bio) in [
            ("2026-05-15T00:00:00Z", "first bio"),
            ("2026-05-16T00:00:00Z", "first bio"),
            ("2026-05-17T00:00:00Z", "new bio"),
            ("2026-05-18T00:00:00Z", "new bio"),
        ] {
            write_observations(
                &db,
                vec![observation(observed_at, SelfProfileField::Bio, bio)],
            );
        }

        let rows = self_profile_bio_history(&db, "usr_owner", 50).unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].value, "new bio");
        assert_eq!(rows[0].previous_value, "first bio");
        assert!(rows[0].previous_known);
        assert_eq!(rows[0].created_at, "2026-05-17T00:00:00Z");
        assert_eq!(rows[1].value, "first bio");
        assert_eq!(rows[1].previous_value, "");
        assert!(!rows[1].previous_known);
    }

    #[test]
    fn history_returns_only_bio_rows_newest_first_with_the_limit_applied() {
        let dir = TestDir::new("history");
        let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3")).unwrap();

        write_observations(
            &db,
            vec![
                observation("2026-05-15T00:00:00Z", SelfProfileField::Status, "join me"),
                observation("2026-05-15T00:00:00Z", SelfProfileField::Bio, "bio 1"),
            ],
        );
        write_observations(
            &db,
            vec![observation(
                "2026-05-16T00:00:00Z",
                SelfProfileField::Bio,
                "bio 2",
            )],
        );
        write_observations(
            &db,
            vec![observation(
                "2026-05-17T00:00:00Z",
                SelfProfileField::Bio,
                "bio 3",
            )],
        );
        write_observations(
            &db,
            vec![
                observation(
                    "2026-05-18T00:00:00Z",
                    SelfProfileField::StatusDescription,
                    "signature",
                ),
                observation("2026-05-18T00:00:00Z", SelfProfileField::Bio, "bio 4"),
            ],
        );

        let all = self_profile_bio_history(&db, "usr_owner", 50).unwrap();
        assert_eq!(
            all.iter().map(|row| row.value.as_str()).collect::<Vec<_>>(),
            vec!["bio 4", "bio 3", "bio 2", "bio 1"]
        );
        assert!(all.iter().all(|row| row.id > 0));

        let limited = self_profile_bio_history(&db, "usr_owner", 2).unwrap();
        assert_eq!(
            limited
                .iter()
                .map(|row| row.value.as_str())
                .collect::<Vec<_>>(),
            vec!["bio 4", "bio 3"]
        );
        let clamped = self_profile_bio_history(&db, "usr_owner", 0).unwrap();
        assert_eq!(clamped.len(), 1);
        assert_eq!(clamped[0].value, "bio 4");
        assert!(self_profile_bio_history(&db, "  ", 50).unwrap().is_empty());
    }
}
