use std::path::PathBuf;

use super::{friend_presence_state_list, friend_presence_state_upsert, FriendPresenceSnapshotRow};
use crate::database::DatabaseService;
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

fn database(name: &str) -> (TestDir, DatabaseService) {
    let dir = TestDir::new(name);
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3")).unwrap();
    (dir, db)
}

fn row(
    user_id: &str,
    state: &str,
    location: &str,
    platform: &str,
    updated_at: &str,
) -> FriendPresenceSnapshotRow {
    FriendPresenceSnapshotRow {
        user_id: user_id.into(),
        state: state.into(),
        location: location.into(),
        platform: platform.into(),
        updated_at: updated_at.into(),
    }
}

#[test]
fn presence_snapshot_round_trips_all_three_states() -> Result<(), Error> {
    let (_dir, db) = database("presence-snapshot-roundtrip");
    friend_presence_state_upsert(
        &db,
        "usr_owner",
        &[
            row("usr_web", "active", "", "web", "2026-12-11T00:00:00+00:00"),
            row(
                "usr_game",
                "online",
                "wrld_a:1",
                "standalonewindows",
                "2026-12-11T00:00:01+00:00",
            ),
            row("usr_off", "offline", "", "", "2026-12-11T00:00:02+00:00"),
        ],
    )?;

    let rows = friend_presence_state_list(&db, "usr_owner")?;
    assert_eq!(rows.len(), 3);
    let row_of = |user_id: &str| {
        rows.iter()
            .find(|row| row.user_id == user_id)
            .unwrap_or_else(|| panic!("row for {user_id}"))
    };
    assert_eq!(row_of("usr_web").state, "active");
    assert_eq!(row_of("usr_web").platform, "web");
    assert_eq!(row_of("usr_game").state, "online");
    assert_eq!(row_of("usr_game").location, "wrld_a:1");
    assert_eq!(row_of("usr_off").state, "offline");
    Ok(())
}

#[test]
fn presence_snapshot_is_monotonic_and_older_observations_are_ignored() -> Result<(), Error> {
    let (_dir, db) = database("presence-snapshot-monotonic");
    friend_presence_state_upsert(
        &db,
        "usr_owner",
        &[row(
            "usr_friend",
            "offline",
            "",
            "",
            "2026-12-11T00:00:05+00:00",
        )],
    )?;
    // 后完成的一次刷新带着更早的观察时间：不能把已离线的好友盖回在线。
    friend_presence_state_upsert(
        &db,
        "usr_owner",
        &[row(
            "usr_friend",
            "online",
            "wrld_a:1",
            "standalonewindows",
            "2026-12-11T00:00:01+00:00",
        )],
    )?;
    let rows = friend_presence_state_list(&db, "usr_owner")?;
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].state, "offline");
    assert_eq!(rows[0].location, "");

    // 更新的观察时间可以覆盖。
    friend_presence_state_upsert(
        &db,
        "usr_owner",
        &[row(
            "usr_friend",
            "online",
            "wrld_b:2",
            "standalonewindows",
            "2026-12-11T00:00:06+00:00",
        )],
    )?;
    let rows = friend_presence_state_list(&db, "usr_owner")?;
    assert_eq!(rows[0].state, "online");
    assert_eq!(rows[0].location, "wrld_b:2");
    Ok(())
}

#[test]
fn presence_snapshot_skips_blank_rows_and_empty_batches() -> Result<(), Error> {
    let (_dir, db) = database("presence-snapshot-blank");
    friend_presence_state_upsert(&db, "usr_owner", &[])?;
    friend_presence_state_upsert(
        &db,
        "usr_owner",
        &[
            row("  ", "online", "", "web", "2026-12-11T00:00:00+00:00"),
            row("usr_friend", "  ", "", "web", "2026-12-11T00:00:00+00:00"),
        ],
    )?;
    assert!(friend_presence_state_list(&db, "usr_owner")?.is_empty());
    Ok(())
}

#[test]
fn presence_snapshot_is_scoped_to_the_account_prefix() -> Result<(), Error> {
    let (_dir, db) = database("presence-snapshot-scope");
    friend_presence_state_upsert(
        &db,
        "usr_owner",
        &[row(
            "usr_friend",
            "active",
            "",
            "web",
            "2026-12-11T00:00:00+00:00",
        )],
    )?;
    assert!(friend_presence_state_list(&db, "usr_other_owner")?.is_empty());
    Ok(())
}
