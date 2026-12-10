use serde_json::json;

use super::test_support::test_db;
use super::*;
use crate::game_log::{
    get_previous_instances_by_group_id, get_previous_instances_by_world_id,
    get_previous_instances_by_world_id_for_owners, GameLogJoinLeaveEntry, GameLogLocationEntry,
};
use crate::ownership::OwnerId;

fn write_location(
    db: &DatabaseService,
    owner: &OwnerId,
    created_at: &str,
    location: &str,
    world_id: &str,
    world_name: &str,
    group_name: &str,
    time: i64,
) {
    write_game_log_batch(
        db,
        owner,
        &GameLogWriteBatch {
            locations: vec![GameLogLocationEntry {
                created_at: created_at.into(),
                location: location.into(),
                world_id: world_id.into(),
                world_name: world_name.into(),
                time,
                group_name: group_name.into(),
            }],
            ..GameLogWriteBatch::default()
        },
    )
    .unwrap();
}

fn write_join(
    db: &DatabaseService,
    owner: &OwnerId,
    created_at: &str,
    display_name: &str,
    user_id: &str,
    location: &str,
) {
    write_game_log_batch(
        db,
        owner,
        &GameLogWriteBatch {
            join_leave: vec![GameLogJoinLeaveEntry {
                created_at: created_at.into(),
                event_type: "OnPlayerJoined".into(),
                display_name: display_name.into(),
                location: location.into(),
                user_id: user_id.into(),
                world_name: String::new(),
                time: 0,
            }],
            ..GameLogWriteBatch::default()
        },
    )
    .unwrap();
}

#[test]
fn previous_instances_by_group_id_merges_two_accounts() {
    let test_db = test_db("owner-scope-group").unwrap();
    let owner_a = OwnerId::new("usr_owner_a");
    let owner_b = OwnerId::new("usr_owner_b");

    write_location(
        &test_db.db,
        &owner_a,
        "2026-05-14T08:00:00Z",
        "wrld_alpha:inst-a~group(grp_alpha)",
        "wrld_alpha",
        "Alpha World",
        "Group Alpha",
        60_000,
    );
    write_location(
        &test_db.db,
        &owner_b,
        "2026-05-14T08:30:00Z",
        "wrld_alpha:inst-a~group(grp_alpha)",
        "wrld_alpha",
        "Alpha World",
        "Group Alpha",
        30_000,
    );
    write_location(
        &test_db.db,
        &owner_b,
        "2026-05-14T09:00:00Z",
        "wrld_alpha:inst-b~group(grp_alpha)",
        "wrld_alpha",
        "Alpha World",
        "Group Alpha",
        90_000,
    );
    // 另一个分组的行不能串进来。
    write_location(
        &test_db.db,
        &owner_b,
        "2026-05-14T10:00:00Z",
        "wrld_beta:inst-c~group(grp_beta)",
        "wrld_beta",
        "Beta World",
        "Group Beta",
        10_000,
    );

    // 旧路径：单账号只看到自己的行。
    let single = get_previous_instances_by_group_id(&test_db.db, &owner_a, "grp_alpha").unwrap();
    assert_eq!(single.len(), 1);
    assert_eq!(single[0].location, "wrld_alpha:inst-a~group(grp_alpha)");
    assert_eq!(single[0].time, 60_000);

    let merged = get_previous_instances_by_group_id_for_owners(
        &test_db.db,
        &[owner_a, owner_b],
        "grp_alpha",
    )
    .unwrap();
    assert_eq!(merged.len(), 2);
    // 输出顺序沿用 SQL 的 id DESC（后写入的实例在前）。
    assert_eq!(merged[0].location, "wrld_alpha:inst-b~group(grp_alpha)");
    assert_eq!(merged[0].time, 90_000);
    // 同一实例在两个账号下的时长相加（60s + 30s）。
    assert_eq!(merged[1].location, "wrld_alpha:inst-a~group(grp_alpha)");
    assert_eq!(merged[1].time, 90_000);
}

#[test]
fn game_log_lookup_rows_for_owners_merges_accounts_and_legacy_rows() {
    let test_db = test_db("owner-scope-lookup").unwrap();
    let owner_a = OwnerId::new("usr_owner_a");
    let owner_b = OwnerId::new("usr_owner_b");

    write_join(
        &test_db.db,
        &owner_a,
        "2026-05-14T08:00:00Z",
        "Alice",
        "usr_alice",
        "wrld_alpha:inst-a",
    );
    write_join(
        &test_db.db,
        &owner_b,
        "2026-05-14T09:00:00Z",
        "Bob",
        "usr_bob",
        "wrld_beta:inst-b",
    );
    // 旧库未归属的历史行（owner_id = 0）在多账号合流里只出现一次。
    write_join(
        &test_db.db,
        &OwnerId::default(),
        "2026-05-14T07:00:00Z",
        "Legacy",
        "usr_legacy",
        "wrld_legacy:inst",
    );

    let query: GameLogQuery = serde_json::from_value(json!({
        "kind": "lookupRows",
        "params": { "maxRows": 10 }
    }))
    .unwrap();
    let rows =
        match game_log_query_for_owners(&test_db.db, &[owner_a.clone(), owner_b], query).unwrap() {
            GameLogQueryOutput::LookupRows(rows) => rows,
            other => panic!("expected lookup rows, got {other:?}"),
        };
    assert_eq!(
        rows.iter()
            .map(|row| row.user_id.as_deref().unwrap_or_default())
            .collect::<Vec<_>>(),
        vec!["usr_bob", "usr_alice", "usr_legacy"]
    );

    // 单账号旧路径仍然只看到自己的行。
    let single_query: GameLogQuery = serde_json::from_value(json!({
        "kind": "lookupRows",
        "params": { "maxRows": 10 }
    }))
    .unwrap();
    let single_rows = match game_log_query(&test_db.db, &owner_a, single_query).unwrap() {
        GameLogQueryOutput::LookupRows(rows) => rows,
        other => panic!("expected lookup rows, got {other:?}"),
    };
    assert_eq!(
        single_rows
            .iter()
            .filter(|row| row.r#type == "OnPlayerJoined")
            .map(|row| row.user_id.as_deref().unwrap_or_default())
            .collect::<Vec<_>>(),
        vec!["usr_alice", "usr_legacy"]
    );
}

#[test]
fn previous_instances_by_world_id_merges_two_accounts() {
    let test_db = test_db("owner-scope-world").unwrap();
    let owner_a = OwnerId::new("usr_owner_a");
    let owner_b = OwnerId::new("usr_owner_b");

    write_location(
        &test_db.db,
        &owner_a,
        "2026-05-14T08:00:00Z",
        "wrld_alpha:inst-a",
        "wrld_alpha",
        "Alpha World",
        "",
        60_000,
    );
    write_location(
        &test_db.db,
        &owner_b,
        "2026-05-14T09:00:00Z",
        "wrld_alpha:inst-b",
        "wrld_alpha",
        "Alpha World",
        "",
        30_000,
    );
    // 另一个世界的行不能串进来。
    write_location(
        &test_db.db,
        &owner_b,
        "2026-05-14T10:00:00Z",
        "wrld_beta:inst-c",
        "wrld_beta",
        "Beta World",
        "",
        10_000,
    );

    let single = get_previous_instances_by_world_id(&test_db.db, &owner_a, "wrld_alpha").unwrap();
    assert_eq!(single.len(), 1);
    assert_eq!(single[0].location, "wrld_alpha:inst-a");

    let merged = get_previous_instances_by_world_id_for_owners(
        &test_db.db,
        &[owner_a, owner_b],
        "wrld_alpha",
    )
    .unwrap();
    assert_eq!(
        merged
            .iter()
            .map(|row| (row.location.as_str(), row.time))
            .collect::<Vec<_>>(),
        vec![("wrld_alpha:inst-b", 30_000), ("wrld_alpha:inst-a", 60_000)]
    );
}
