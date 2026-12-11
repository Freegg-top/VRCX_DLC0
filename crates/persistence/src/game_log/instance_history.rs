use crate::common::{normalize_text, row_i64, row_string};
use crate::database::DatabaseService;
use crate::ownership::{owner_id_filter, OwnerId};
use crate::Error;

use super::{ensure_game_log_tables, PreviousInstanceEventRow};

/// 单账号的实例历史事件行；多账号聚合见
/// [`previous_instance_event_rows_query_for_owners`]。
pub fn previous_instance_event_rows_query(
    db: &DatabaseService,
    owner_user_id: &OwnerId,
    user_id: &str,
    date_from: &str,
    date_to: &str,
    limit: usize,
) -> Result<Vec<PreviousInstanceEventRow>, Error> {
    previous_instance_event_rows_query_for_owners(
        db,
        std::slice::from_ref(owner_user_id),
        user_id,
        date_from,
        date_to,
        limit,
    )
}

/// 跨账号的实例历史事件行。
///
/// `gamelog_join_leave` / `gamelog_location` 是全局表（`owner_id` 列区分账号），
/// 多账号聚合就是把每个账号的 owner 字典 id 放进同一个 `IN` 列表；行按
/// (user_id, location, created_at, time, event_type) 天然唯一，直接按现有
/// `id` 升序合流交给上层分组（同实例的连续事件会落进同一个分组）。
pub fn previous_instance_event_rows_query_for_owners(
    db: &DatabaseService,
    owner_user_ids: &[OwnerId],
    user_id: &str,
    date_from: &str,
    date_to: &str,
    limit: usize,
) -> Result<Vec<PreviousInstanceEventRow>, Error> {
    ensure_game_log_tables(db)?;
    let user_id = normalize_text(user_id);
    if user_id.is_empty() {
        return Ok(Vec::new());
    }

    let owner_filter = owner_id_filter(db, owner_user_ids)?;
    let owner_clause = owner_filter.clause();
    let mut clauses = vec![
        format!("jl.{owner_clause}"),
        "jl.user_id = @user_id".to_string(),
    ];
    let mut params = owner_filter
        .params()
        .set("user_id", user_id)
        .set("limit", i64::try_from(limit).unwrap_or(i64::MAX));
    let date_from = normalize_text(date_from);
    let date_to = normalize_text(date_to);
    if !date_from.is_empty() {
        clauses.push("jl.created_at >= @date_from".to_string());
        params = params.set("date_from", date_from);
    }
    if !date_to.is_empty() {
        clauses.push("jl.created_at <= @date_to".to_string());
        params = params.set("date_to", date_to);
    }

    let rows = db.execute(
        &format!(
            "WITH scoped_events AS (
                 SELECT jl.created_at,
                        COALESCE(CAST(strftime('%s', jl.created_at) AS INTEGER) * 1000, 0) AS created_at_ts,
                        jl.location,
                        jl.time,
                        gl.world_name,
                        gl.group_name,
                        jl.id,
                        jl.type AS event_type
                 FROM gamelog_join_leave jl
                 INNER JOIN gamelog_location gl ON gl.id = (
                     SELECT gl2.id
                     FROM gamelog_location gl2
                     WHERE gl2.location = jl.location
                       AND gl2.{owner_clause}
                     ORDER BY gl2.id DESC
                     LIMIT 1
                 )
                 AND gl.{owner_clause}
                 WHERE {}
             ),
             lagged_events AS (
                 SELECT *,
                        LAG(id) OVER (ORDER BY id) AS previous_id,
                        LAG(location) OVER (ORDER BY id) AS previous_location,
                        LAG(created_at_ts) OVER (ORDER BY id) AS previous_created_at_ts,
                        LAG(event_type) OVER (ORDER BY id) AS previous_event_type
                 FROM scoped_events
             ),
             event_boundaries AS (
                 SELECT *,
                        CASE
                            WHEN previous_id IS NULL THEN 1
                            WHEN location != previous_location THEN 1
                            WHEN created_at_ts - previous_created_at_ts > 3600000
                                 AND NOT (
                                     previous_event_type = 'OnPlayerJoined'
                                     AND event_type = 'OnPlayerLeft'
                                 ) THEN 1
                            ELSE 0
                        END AS group_start
                 FROM lagged_events
             ),
             grouped_events AS (
                 SELECT *,
                        SUM(group_start) OVER (
                            ORDER BY id
                            ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
                        ) AS group_id
                 FROM event_boundaries
             ),
             selected_groups AS (
                 SELECT group_id
                 FROM grouped_events
                 GROUP BY group_id
                 ORDER BY group_id DESC
                 LIMIT @limit
             )
             SELECT created_at,
                    created_at_ts,
                    location,
                    time,
                    world_name,
                    group_name,
                    id,
                    event_type
             FROM grouped_events
             WHERE @limit = 0
                OR group_id IN (SELECT group_id FROM selected_groups)
             ORDER BY id ASC",
            clauses.join(" AND ")
        ),
        &params.build(),
    )?;

    Ok(rows
        .into_iter()
        .map(|row| PreviousInstanceEventRow {
            created_at: row_string(&row, 0),
            created_at_ts: row_i64(&row, 1),
            location: row_string(&row, 2),
            time: row_i64(&row, 3),
            world_name: row_string(&row, 4),
            group_name: row_string(&row, 5),
            event_id: row_i64(&row, 6),
            event_type: row_string(&row, 7),
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::game_log::{
        write_batch, GameLogJoinLeaveEntry, GameLogLocationEntry, GameLogWriteBatch,
    };

    struct TestDir {
        path: std::path::PathBuf,
    }

    impl TestDir {
        fn new(name: &str) -> Self {
            let nonce = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let path = std::env::temp_dir().join(format!(
                "vrcx-0-instance-history-{name}-{}-{nonce}",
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

    fn join_leave(created_at: &str, event_type: &str, location: &str) -> GameLogJoinLeaveEntry {
        GameLogJoinLeaveEntry {
            created_at: created_at.into(),
            event_type: event_type.into(),
            display_name: "Self".into(),
            location: location.into(),
            user_id: "usr_self".into(),
            world_name: String::new(),
            time: 0,
        }
    }

    fn location(created_at: &str, location: &str, world_name: &str) -> GameLogLocationEntry {
        GameLogLocationEntry {
            created_at: created_at.into(),
            location: location.into(),
            world_id: "wrld_a".into(),
            world_name: world_name.into(),
            time: 60_000,
            group_name: String::new(),
        }
    }

    #[test]
    fn previous_instance_events_merge_across_owners_in_id_order() -> Result<(), Error> {
        let dir = TestDir::new("multi-owner");
        let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
        write_batch(
            &db,
            &OwnerId::new("usr_a"),
            &GameLogWriteBatch {
                locations: vec![location("2026-07-01T10:00:00Z", "wrld_a:1", "World A")],
                join_leave: vec![
                    join_leave("2026-07-01T10:00:00Z", "OnPlayerJoined", "wrld_a:1"),
                    join_leave("2026-07-01T10:30:00Z", "OnPlayerLeft", "wrld_a:1"),
                ],
                ..GameLogWriteBatch::default()
            },
        )?;
        write_batch(
            &db,
            &OwnerId::new("usr_b"),
            &GameLogWriteBatch {
                locations: vec![location("2026-07-01T10:00:01Z", "wrld_a:1", "World A")],
                join_leave: vec![
                    join_leave("2026-07-01T10:05:00Z", "OnPlayerJoined", "wrld_a:1"),
                    join_leave("2026-07-01T10:40:00Z", "OnPlayerLeft", "wrld_a:1"),
                ],
                ..GameLogWriteBatch::default()
            },
        )?;

        let rows = previous_instance_event_rows_query_for_owners(
            &db,
            &[OwnerId::new("usr_a"), OwnerId::new("usr_b")],
            "usr_self",
            "",
            "",
            0,
        )?;
        assert_eq!(rows.len(), 4);
        // 合流后仍按全局 id 升序（写入顺序）。
        assert!(rows
            .windows(2)
            .all(|pair| pair[0].event_id < pair[1].event_id));
        assert_eq!(rows[0].created_at, "2026-07-01T10:00:00Z");
        assert_eq!(rows[2].created_at, "2026-07-01T10:05:00Z");
        assert_eq!(rows[3].event_type, "OnPlayerLeft");
        assert!(rows.iter().all(|row| row.world_name == "World A"));

        // 单账号入口只看自己的行（旧行为）。
        let single =
            previous_instance_event_rows_query(&db, &OwnerId::new("usr_a"), "usr_self", "", "", 0)?;
        assert_eq!(single.len(), 2);
        Ok(())
    }
}
