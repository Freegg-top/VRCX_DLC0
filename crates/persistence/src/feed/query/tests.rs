use std::path::PathBuf;

use vrcx_0_contracts::feed_live::FeedLiveEntry;

use super::{
    feed_latest_query, feed_rows_page_query, feed_rows_query, feed_rows_query_interruptible,
    feed_search_query, merge_feed_rows_with_live, FeedCursorInput, FeedFilter,
    FeedLatestQueryInput, FeedLiveEntryInput, FeedLiveQueryParts, FeedQueryMode,
    FeedReadModelOutput, FeedRowOutput, FeedRowsQueryInput, FeedSearchQueryInput,
};
use crate::database::DatabaseService;
use crate::feed::test_support::{seed_feed_avatar_row, seed_feed_bio_row, seed_feed_gps_rows};
use crate::ownership::OwnerId;
use crate::realtime::{write_realtime_batch, RealtimePersistenceBatch};

fn gps_entry(created_at: &str, user_id: &str, display_name: &str, location: &str) -> FeedLiveEntry {
    FeedLiveEntry::Gps {
        created_at: created_at.into(),
        user_id: user_id.into(),
        display_name: display_name.into(),
        location: location.into(),
        world_name: String::new(),
        previous_location: String::new(),
        time: 0,
        group_name: String::new(),
        world_id: None,
        display_location: None,
        owner_user_id: String::new(),
    }
}

fn gps_world_entry(
    created_at: &str,
    user_id: &str,
    display_name: &str,
    location: &str,
    world_name: &str,
) -> FeedLiveEntry {
    let mut entry = gps_entry(created_at, user_id, display_name, location);
    entry.set_world_name(world_name.into());
    entry
}

fn status_entry(
    created_at: &str,
    user_id: &str,
    display_name: &str,
    status: &str,
) -> FeedLiveEntry {
    FeedLiveEntry::Status {
        created_at: created_at.into(),
        user_id: user_id.into(),
        display_name: display_name.into(),
        status: status.into(),
        status_description: String::new(),
        previous_status: String::new(),
        previous_status_description: String::new(),
        owner_user_id: String::new(),
    }
}

fn friend_entry(created_at: &str, user_id: &str, display_name: &str) -> FeedLiveEntry {
    FeedLiveEntry::Friend {
        created_at: created_at.into(),
        user_id: user_id.into(),
        display_name: display_name.into(),
        owner_user_id: String::new(),
    }
}

fn live(sequence: i64, entry: FeedLiveEntry) -> FeedLiveEntryInput {
    FeedLiveEntryInput { sequence, entry }
}

fn persisted_row(row_id: i64, source_rank: i64, entry: FeedLiveEntry) -> FeedRowOutput {
    FeedRowOutput {
        row_id: Some(row_id),
        source_rank: Some(source_rank),
        ..FeedRowOutput::from(&entry)
    }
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

#[derive(Default)]
struct MergeCase {
    rows: Vec<FeedRowOutput>,
    current_user_id: String,
    owner_user_ids: Option<Vec<OwnerId>>,
    filters: Vec<FeedFilter>,
    search: String,
    date_from: String,
    date_to: String,
    favorites_only: bool,
    favorite_user_ids: Vec<String>,
    scoped_user_ids: Vec<String>,
    excluded_user_ids: Vec<String>,
    location_hidden_user_ids: Vec<String>,
    live_entries: Vec<FeedLiveEntryInput>,
    min_live_sequence: i64,
    max_rows: i64,
}

fn merge_case(input: MergeCase) -> FeedReadModelOutput {
    let context = FeedLiveQueryParts {
        current_user_id: &input.current_user_id,
        owner_user_ids: input.owner_user_ids.as_deref(),
        filters: &input.filters,
        search: &input.search,
        date_from: &input.date_from,
        date_to: &input.date_to,
        favorites_only: input.favorites_only,
        favorite_user_ids: &input.favorite_user_ids,
        scoped_user_ids: &input.scoped_user_ids,
        excluded_user_ids: &input.excluded_user_ids,
        location_hidden_user_ids: &input.location_hidden_user_ids,
        max_rows: input.max_rows,
    };
    merge_feed_rows_with_live(
        input.rows,
        &input.live_entries,
        input.min_live_sequence,
        context,
    )
}

#[test]
fn live_mutual_events_for_the_same_owner_and_time_keep_distinct_pairs() {
    // 同一玩家 A、同一时间戳的两条成对事件（A↔B、A↔C）不得被内容键合并。
    let output = merge_case(MergeCase {
        rows: Vec::new(),
        current_user_id: "usr_self".into(),
        owner_user_ids: None,
        filters: Vec::new(),
        search: String::new(),
        date_from: String::new(),
        date_to: String::new(),
        favorites_only: false,
        favorite_user_ids: Vec::new(),
        scoped_user_ids: Vec::new(),
        excluded_user_ids: Vec::new(),
        location_hidden_user_ids: Vec::new(),
        live_entries: vec![
            live(
                1,
                mutual_start_entry("2026-05-20T00:00:00Z", "usr_a", "usr_b"),
            ),
            live(
                2,
                mutual_start_entry("2026-05-20T00:00:00Z", "usr_a", "usr_c"),
            ),
        ],
        min_live_sequence: 0,
        max_rows: 10,
    });

    let mut pairs = output
        .rows
        .iter()
        .map(|row| {
            format!(
                "{}:{}",
                row.user_id.as_deref().unwrap_or_default(),
                row.friend_id.as_deref().unwrap_or_default()
            )
        })
        .collect::<Vec<_>>();
    pairs.sort();
    assert_eq!(
        pairs,
        vec!["usr_a:usr_b".to_string(), "usr_a:usr_c".to_string()]
    );
}

#[test]
fn live_feed_ignores_friend_relationship_events_without_active_filters() {
    let output = merge_case(MergeCase {
        rows: Vec::new(),
        current_user_id: "usr_self".into(),
        owner_user_ids: None,
        filters: Vec::new(),
        search: String::new(),
        date_from: String::new(),
        date_to: String::new(),
        favorites_only: false,
        favorite_user_ids: Vec::new(),
        scoped_user_ids: Vec::new(),
        excluded_user_ids: Vec::new(),
        location_hidden_user_ids: Vec::new(),
        live_entries: vec![
            live(
                1,
                friend_entry("2026-05-15T00:00:00Z", "usr_friend", "Friend"),
            ),
            live(
                2,
                gps_entry(
                    "2026-05-15T00:00:01Z",
                    "usr_friend",
                    "Friend",
                    "wrld_1:instance",
                ),
            ),
        ],
        min_live_sequence: 0,
        max_rows: 10,
    });

    assert_eq!(output.max_sequence, 2);
    assert_eq!(output.rows.len(), 1);
    assert_eq!(output.rows[0].r#type.as_deref(), Some("GPS"));
}

#[test]
fn user_scope_drops_live_entries_and_existing_rows_outside_the_scope() {
    let output = merge_case(MergeCase {
        rows: vec![
            FeedRowOutput::from(&gps_entry(
                "2026-05-15T00:00:00Z",
                "usr_scoped",
                "Scoped",
                "wrld_1:instance",
            )),
            FeedRowOutput::from(&gps_entry(
                "2026-05-15T00:00:01Z",
                "usr_other",
                "Other",
                "wrld_2:instance",
            )),
        ],
        current_user_id: "usr_self".into(),
        owner_user_ids: None,
        filters: Vec::new(),
        search: String::new(),
        date_from: String::new(),
        date_to: String::new(),
        favorites_only: false,
        favorite_user_ids: Vec::new(),
        scoped_user_ids: vec!["usr_scoped".into()],
        excluded_user_ids: Vec::new(),
        location_hidden_user_ids: Vec::new(),
        live_entries: vec![
            live(
                1,
                gps_entry(
                    "2026-05-15T00:00:02Z",
                    "usr_other",
                    "Other",
                    "wrld_3:instance",
                ),
            ),
            live(
                2,
                gps_entry(
                    "2026-05-15T00:00:03Z",
                    "usr_scoped",
                    "Scoped",
                    "wrld_4:instance",
                ),
            ),
        ],
        min_live_sequence: 0,
        max_rows: 10,
    });

    assert_eq!(output.max_sequence, 2);
    let user_ids = output
        .rows
        .iter()
        .map(|row| row.user_id.as_deref().unwrap_or_default())
        .collect::<Vec<_>>();
    assert_eq!(user_ids, vec!["usr_scoped", "usr_scoped"]);
}

#[test]
fn merged_rows_carry_every_live_entry_field() {
    let output = merge_case(MergeCase {
        rows: Vec::new(),
        current_user_id: "usr_self".into(),
        owner_user_ids: None,
        filters: Vec::new(),
        search: String::new(),
        date_from: String::new(),
        date_to: String::new(),
        favorites_only: false,
        favorite_user_ids: Vec::new(),
        scoped_user_ids: Vec::new(),
        excluded_user_ids: Vec::new(),
        location_hidden_user_ids: Vec::new(),
        live_entries: vec![live(
            1,
            FeedLiveEntry::Gps {
                created_at: "2026-05-15T00:00:00Z".into(),
                user_id: "usr_friend".into(),
                display_name: "Friend".into(),
                location: "wrld_1:instance".into(),
                world_name: "World".into(),
                previous_location: String::new(),
                time: 1500,
                group_name: String::new(),
                world_id: None,
                display_location: None,
                owner_user_id: String::new(),
            },
        )],
        min_live_sequence: 0,
        max_rows: 10,
    });

    assert_eq!(output.rows.len(), 1);
    let row = &output.rows[0];
    assert_eq!(row.user_id.as_deref(), Some("usr_friend"));
    assert_eq!(row.display_name.as_deref(), Some("Friend"));
    assert_eq!(row.created_at.as_deref(), Some("2026-05-15T00:00:00Z"));
    assert_eq!(row.world_name.as_deref(), Some("World"));
    assert_eq!(row.time, Some(1500));
}

#[test]
fn persisted_rows_with_matching_content_identity_remain_distinct() {
    let output = merge_case(MergeCase {
        rows: vec![
            persisted_row(
                1,
                40,
                status_entry("2026-05-15T00:00:00Z", "usr_friend", "", "active"),
            ),
            persisted_row(
                2,
                40,
                status_entry("2026-05-15T00:00:00Z", "usr_friend", "", "join me"),
            ),
        ],
        current_user_id: "usr_self".into(),
        max_rows: 10,
        ..MergeCase::default()
    });

    assert_eq!(output.rows.len(), 2);
    assert_eq!(output.rows[0].row_id, Some(1));
    assert_eq!(output.rows[1].row_id, Some(2));
}

#[test]
fn live_row_replaces_the_same_persisted_feed_entry() {
    let output = merge_case(MergeCase {
        rows: vec![persisted_row(
            1,
            60,
            gps_entry("2026-05-15T00:00:00Z", "usr_friend", "", "wrld_1:instance"),
        )],
        current_user_id: "usr_self".into(),
        live_entries: vec![live(
            1,
            gps_entry("2026-05-15T00:00:00Z", "usr_friend", "", "wrld_1:instance"),
        )],
        max_rows: 10,
        ..MergeCase::default()
    });

    assert_eq!(output.rows.len(), 1);
    assert_eq!(output.rows[0].row_id, None);
    assert_eq!(output.max_sequence, 1);
}

#[test]
fn latest_query_keeps_persisted_rows_when_live_rows_fill_the_page() -> Result<(), crate::Error> {
    let dir = TestDir::new("feed-latest-persisted-cursor");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    write_realtime_batch(
        &db,
        &OwnerId::new("usr_self"),
        &RealtimePersistenceBatch {
            feed_entries: vec![gps_world_entry(
                "2026-05-15T00:00:00Z",
                "usr_persisted",
                "Persisted",
                "wrld_1:persisted",
                "Persisted World",
            )],
            ..RealtimePersistenceBatch::default()
        },
    )?;

    let output = feed_latest_query(
        &db,
        FeedLatestQueryInput {
            user_id: "usr_self".into(),
            owner_user_ids: None,
            filters: vec![FeedFilter::Gps],
            favorite_user_ids: Vec::new(),
            scoped_user_ids: Vec::new(),
            excluded_user_ids: Vec::new(),
            location_hidden_user_ids: Vec::new(),
            favorites_only: false,
            max_rows: 1,
        },
        vec![live(
            1,
            gps_entry("2026-05-15T00:01:00Z", "usr_live", "", "wrld_1:live"),
        )],
        1,
        true,
    )?;

    assert_eq!(
        output
            .rows
            .iter()
            .map(|row| (row.user_id.as_deref(), row.row_id.is_some()))
            .collect::<Vec<_>>(),
        vec![(Some("usr_live"), false), (Some("usr_persisted"), true)]
    );
    assert!(output.persisted_has_more);
    assert_eq!(
        output
            .persisted_cursor
            .as_ref()
            .map(|cursor| cursor.created_at.as_str()),
        Some("2026-05-15T00:00:00Z")
    );
    Ok(())
}

#[test]
fn search_query_pages_through_matches_with_its_persisted_cursor() -> Result<(), crate::Error> {
    let dir = TestDir::new("feed-search-persisted-cursor");
    let db = DatabaseService::new(&dir.path.join("VRCX-0.sqlite3"))?;
    write_realtime_batch(
        &db,
        &OwnerId::new("usr_self"),
        &RealtimePersistenceBatch {
            feed_entries: vec![
                gps_world_entry("2026-05-15T00:00:00Z", "usr_a", "A", "wrld_1:a", "Lake"),
                gps_world_entry("2026-05-15T00:00:01Z", "usr_b", "B", "wrld_2:b", "Other"),
                gps_world_entry("2026-05-15T00:00:02Z", "usr_c", "C", "wrld_1:c", "Lake"),
                gps_world_entry("2026-05-15T00:00:03Z", "usr_d", "D", "wrld_1:d", "Lake"),
            ],
            ..RealtimePersistenceBatch::default()
        },
    )?;

    let first = feed_search_query(
        &db,
        FeedSearchQueryInput {
            user_id: "usr_self".into(),
            owner_user_ids: None,
            search: "Lake".into(),
            filters: vec![FeedFilter::Gps],
            favorite_user_ids: Vec::new(),
            scoped_user_ids: Vec::new(),
            excluded_user_ids: Vec::new(),
            location_hidden_user_ids: Vec::new(),
            favorites_only: false,
            date_from: String::new(),
            date_to: String::new(),
            max_rows: 2,
        },
        Vec::new(),
        0,
        true,
    )?;
    assert_eq!(
        first
            .rows
            .iter()
            .map(|row| row.user_id.as_deref())
            .collect::<Vec<_>>(),
        vec![Some("usr_d"), Some("usr_c")]
    );
    assert!(first.persisted_has_more);

    let next = feed_rows_query(
        &db,
        FeedRowsQueryInput {
            user_id: "usr_self".into(),
            owner_user_ids: None,
            mode: FeedQueryMode::Search,
            search: "Lake".into(),
            filters: vec![FeedFilter::Gps],
            vip_list: Vec::new(),
            scoped_user_ids: Vec::new(),
            excluded_user_ids: Vec::new(),
            location_hidden_user_ids: Vec::new(),
            max_entries: 2,
            date_from: String::new(),
            date_to: String::new(),
            cursor: first.persisted_cursor,
        },
    )?;
    assert_eq!(
        next.iter()
            .map(|row| row.user_id.as_deref())
            .collect::<Vec<_>>(),
        vec![Some("usr_a")]
    );
    Ok(())
}

#[test]
fn search_page_keeps_every_persisted_row_and_drops_live_rows_older_than_the_page(
) -> Result<(), crate::Error> {
    let dir = TestDir::new("feed-search-live-page-boundary");
    let db = DatabaseService::new(&dir.path.join("VRCX-0.sqlite3"))?;
    write_realtime_batch(
        &db,
        &OwnerId::new("usr_self"),
        &RealtimePersistenceBatch {
            feed_entries: vec![
                gps_world_entry("2026-05-15T00:00:01Z", "usr_a", "A", "wrld_1:a", "Lake"),
                gps_world_entry("2026-05-15T00:00:02Z", "usr_b", "B", "wrld_1:b", "Lake"),
                gps_world_entry("2026-05-15T00:00:03Z", "usr_c", "C", "wrld_1:c", "Lake"),
            ],
            ..RealtimePersistenceBatch::default()
        },
    )?;

    let output = feed_search_query(
        &db,
        FeedSearchQueryInput {
            user_id: "usr_self".into(),
            owner_user_ids: None,
            search: "Lake".into(),
            filters: vec![FeedFilter::Gps],
            favorite_user_ids: Vec::new(),
            scoped_user_ids: Vec::new(),
            excluded_user_ids: Vec::new(),
            location_hidden_user_ids: Vec::new(),
            favorites_only: false,
            date_from: String::new(),
            date_to: String::new(),
            max_rows: 2,
        },
        vec![
            live(
                1,
                gps_world_entry("2026-05-15T00:00:00Z", "usr_old", "Old", "wrld_1:o", "Lake"),
            ),
            live(
                2,
                gps_world_entry("2026-05-15T00:00:05Z", "usr_new", "New", "wrld_1:n", "Lake"),
            ),
        ],
        2,
        true,
    )?;

    assert_eq!(
        output
            .rows
            .iter()
            .map(|row| row.user_id.as_deref())
            .collect::<Vec<_>>(),
        vec![Some("usr_new"), Some("usr_c"), Some("usr_b")]
    );
    assert_eq!(
        output
            .persisted_cursor
            .as_ref()
            .map(|cursor| cursor.created_at.as_str()),
        Some("2026-05-15T00:00:02Z")
    );
    assert!(output.persisted_has_more);
    Ok(())
}

#[test]
fn location_hidden_users_drop_only_their_gps_rows() -> Result<(), crate::Error> {
    let dir = TestDir::new("feed-location-hidden-users");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    write_realtime_batch(
        &db,
        &OwnerId::new("usr_self"),
        &RealtimePersistenceBatch {
            feed_entries: vec![
                gps_entry("2026-05-15T00:00:00Z", "usr_hidden", "Hidden", "wrld_1:a"),
                status_entry("2026-05-15T00:00:01Z", "usr_hidden", "Hidden", "busy"),
                gps_entry("2026-05-15T00:00:02Z", "usr_other", "Other", "wrld_1:b"),
            ],
            ..RealtimePersistenceBatch::default()
        },
    )?;

    let output = feed_latest_query(
        &db,
        FeedLatestQueryInput {
            user_id: "usr_self".into(),
            owner_user_ids: None,
            filters: Vec::new(),
            favorite_user_ids: Vec::new(),
            scoped_user_ids: Vec::new(),
            excluded_user_ids: Vec::new(),
            location_hidden_user_ids: vec!["usr_hidden".into()],
            favorites_only: false,
            max_rows: 10,
        },
        vec![
            live(
                1,
                gps_entry("2026-05-15T00:01:00Z", "usr_hidden", "Hidden", "wrld_1:c"),
            ),
            live(
                2,
                status_entry("2026-05-15T00:01:01Z", "usr_hidden", "Hidden", "active"),
            ),
        ],
        2,
        true,
    )?;

    let rows = output
        .rows
        .iter()
        .map(|row| {
            (
                row.user_id.as_deref().unwrap_or_default(),
                row.r#type.as_deref().unwrap_or_default(),
            )
        })
        .collect::<Vec<_>>();
    assert_eq!(
        rows,
        vec![
            ("usr_hidden", "Status"),
            ("usr_other", "GPS"),
            ("usr_hidden", "Status"),
        ]
    );
    Ok(())
}

#[test]
fn lookup_feed_pagination_uses_the_same_date_order_as_its_cursor() -> Result<(), crate::Error> {
    let dir = TestDir::new("feed-lookup-rowid");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;

    write_realtime_batch(
        &db,
        &OwnerId::new("usr_self"),
        &RealtimePersistenceBatch {
            feed_entries: vec![
                gps_world_entry(
                    "2026-05-15T00:10:00Z",
                    "usr_newer_created",
                    "newer-created",
                    "wrld_1:newer",
                    "Newer Created",
                ),
                gps_world_entry(
                    "2026-05-15T00:00:00Z",
                    "usr_later_inserted",
                    "later-inserted",
                    "wrld_1:later",
                    "Later Inserted",
                ),
            ],
            ..RealtimePersistenceBatch::default()
        },
    )?;

    let first_page = feed_rows_query(
        &db,
        FeedRowsQueryInput {
            user_id: "usr_self".into(),
            owner_user_ids: None,
            mode: FeedQueryMode::Lookup,
            search: String::new(),
            filters: vec![FeedFilter::Gps],
            vip_list: Vec::new(),
            scoped_user_ids: Vec::new(),
            excluded_user_ids: Vec::new(),
            location_hidden_user_ids: Vec::new(),
            max_entries: 1,
            date_from: String::new(),
            date_to: String::new(),
            cursor: None,
        },
    )?;

    assert_eq!(first_page.len(), 1);
    assert_eq!(first_page[0].display_name.as_deref(), Some("newer-created"));

    let second_page = feed_rows_query(
        &db,
        FeedRowsQueryInput {
            user_id: "usr_self".into(),
            owner_user_ids: None,
            mode: FeedQueryMode::Lookup,
            search: String::new(),
            filters: vec![FeedFilter::Gps],
            vip_list: Vec::new(),
            scoped_user_ids: Vec::new(),
            excluded_user_ids: Vec::new(),
            location_hidden_user_ids: Vec::new(),
            max_entries: 1,
            date_from: String::new(),
            date_to: String::new(),
            cursor: Some(FeedCursorInput {
                created_at: first_page[0].created_at.clone().unwrap(),
                source_rank: first_page[0].source_rank.unwrap(),
                row_id: first_page[0].row_id.unwrap(),
            }),
        },
    )?;

    assert_eq!(second_page.len(), 1);
    assert_eq!(
        second_page[0].display_name.as_deref(),
        Some("later-inserted")
    );
    Ok(())
}

#[test]
fn world_id_search_honors_the_date_window() -> Result<(), crate::Error> {
    let dir = TestDir::new("feed-search-world-date-window");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    write_realtime_batch(
        &db,
        &OwnerId::new("usr_self"),
        &RealtimePersistenceBatch {
            feed_entries: vec![
                gps_world_entry(
                    "2026-05-01T00:00:00Z",
                    "usr_old",
                    "Old",
                    "wrld_target:old",
                    "Target",
                ),
                gps_world_entry(
                    "2026-05-20T00:00:00Z",
                    "usr_new",
                    "New",
                    "wrld_target:new",
                    "Target",
                ),
            ],
            ..RealtimePersistenceBatch::default()
        },
    )?;

    let rows = feed_rows_query_interruptible(
        &db,
        FeedRowsQueryInput {
            user_id: "usr_self".into(),
            owner_user_ids: None,
            mode: FeedQueryMode::Search,
            search: "wrld_target".into(),
            filters: vec![FeedFilter::Gps],
            vip_list: Vec::new(),
            scoped_user_ids: Vec::new(),
            excluded_user_ids: Vec::new(),
            location_hidden_user_ids: Vec::new(),
            max_entries: 10,
            date_from: "2026-05-10T00:00:00Z".into(),
            date_to: String::new(),
            cursor: None,
        },
        || false,
    )?;

    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].user_id.as_deref(), Some("usr_new"));
    Ok(())
}

#[test]
fn private_avatar_search_applies_dates_to_every_match_branch() -> Result<(), crate::Error> {
    let dir = TestDir::new("feed-search-private-avatar-date-window");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    seed_feed_avatar_row(
        &db,
        "usr_self",
        (
            "2026-05-01T00:00:00Z",
            "usr_old",
            "Private Collector",
            "usr_old",
            "Old Avatar",
        ),
    )?;
    seed_feed_avatar_row(
        &db,
        "usr_self",
        (
            "2026-05-20T00:00:00Z",
            "usr_new",
            "New",
            "usr_new",
            "New Avatar",
        ),
    )?;

    let rows = feed_rows_query_interruptible(
        &db,
        FeedRowsQueryInput {
            user_id: "usr_self".into(),
            owner_user_ids: None,
            mode: FeedQueryMode::Search,
            search: "private".into(),
            filters: vec![FeedFilter::Avatar],
            vip_list: Vec::new(),
            scoped_user_ids: Vec::new(),
            excluded_user_ids: Vec::new(),
            location_hidden_user_ids: Vec::new(),
            max_entries: 10,
            date_from: "2026-05-10T00:00:00Z".into(),
            date_to: String::new(),
            cursor: None,
        },
        || false,
    )?;

    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].user_id.as_deref(), Some("usr_new"));
    Ok(())
}

#[test]
fn date_window_preserves_millisecond_boundaries() -> Result<(), crate::Error> {
    let dir = TestDir::new("feed-millisecond-date-window");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    write_realtime_batch(
        &db,
        &OwnerId::new("usr_self"),
        &RealtimePersistenceBatch {
            feed_entries: vec![
                status_entry(
                    "2026-05-20T00:00:00.000Z",
                    "usr_milliseconds",
                    "Milliseconds",
                    "active",
                ),
                status_entry("2026-05-20T00:00:00Z", "usr_seconds", "Seconds", "active"),
                status_entry(
                    "2026-05-20T00:00:00+00:00",
                    "usr_offset",
                    "Offset",
                    "active",
                ),
                status_entry("2026-05-20T00:00:00.500Z", "usr_later", "Later", "active"),
            ],
            ..RealtimePersistenceBatch::default()
        },
    )?;

    let rows = feed_rows_query_interruptible(
        &db,
        FeedRowsQueryInput {
            user_id: "usr_self".into(),
            owner_user_ids: None,
            mode: FeedQueryMode::Lookup,
            search: String::new(),
            filters: vec![FeedFilter::Status],
            vip_list: Vec::new(),
            scoped_user_ids: Vec::new(),
            excluded_user_ids: Vec::new(),
            location_hidden_user_ids: Vec::new(),
            max_entries: 10,
            date_from: "2026-05-20T00:00:00.000Z".into(),
            date_to: "2026-05-20T00:00:00.000Z".into(),
            cursor: None,
        },
        || false,
    )?;

    assert_eq!(rows.len(), 3);
    assert!(rows
        .iter()
        .all(|row| row.user_id.as_deref() != Some("usr_later")));

    let newest = feed_rows_query_interruptible(
        &db,
        FeedRowsQueryInput {
            user_id: "usr_self".into(),
            owner_user_ids: None,
            mode: FeedQueryMode::Lookup,
            search: String::new(),
            filters: vec![FeedFilter::Status],
            vip_list: Vec::new(),
            scoped_user_ids: Vec::new(),
            excluded_user_ids: Vec::new(),
            location_hidden_user_ids: Vec::new(),
            max_entries: 1,
            date_from: String::new(),
            date_to: String::new(),
            cursor: None,
        },
        || false,
    )?;
    assert_eq!(newest[0].user_id.as_deref(), Some("usr_later"));
    Ok(())
}

#[test]
fn search_matches_previous_values_and_escapes_like_wildcards() -> Result<(), crate::Error> {
    let dir = TestDir::new("feed-search-previous-literal");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    for row in [
        (
            "2026-05-20T00:00:00.000Z",
            "usr_previous",
            "Previous",
            "new value",
            "removed needle",
        ),
        (
            "2026-05-19T00:00:00.000Z",
            "usr_percent",
            "Percent",
            "100% literal",
            "old",
        ),
        (
            "2026-05-18T00:00:00.000Z",
            "usr_other",
            "Other",
            "ordinary text",
            "old",
        ),
    ] {
        seed_feed_bio_row(&db, "usr_self", row)?;
    }

    let search = |text: &str| {
        feed_rows_query(
            &db,
            FeedRowsQueryInput {
                user_id: "usr_self".into(),
                owner_user_ids: None,
                mode: FeedQueryMode::Search,
                search: text.into(),
                filters: vec![FeedFilter::Bio],
                vip_list: Vec::new(),
                scoped_user_ids: Vec::new(),
                excluded_user_ids: Vec::new(),
                location_hidden_user_ids: Vec::new(),
                max_entries: 10,
                date_from: String::new(),
                date_to: String::new(),
                cursor: None,
            },
        )
    };

    let previous = search("removed needle")?;
    assert_eq!(previous.len(), 1);
    assert_eq!(previous[0].user_id.as_deref(), Some("usr_previous"));

    let literal_percent = search("%")?;
    assert_eq!(literal_percent.len(), 1);
    assert_eq!(literal_percent[0].user_id.as_deref(), Some("usr_percent"));
    Ok(())
}

fn lookup_page(
    db: &DatabaseService,
    max_entries: i64,
    cursor: Option<FeedCursorInput>,
) -> Result<Vec<FeedRowOutput>, crate::Error> {
    feed_rows_query(
        db,
        FeedRowsQueryInput {
            user_id: "usr_self".into(),
            owner_user_ids: None,
            mode: FeedQueryMode::Lookup,
            search: String::new(),
            filters: Vec::new(),
            vip_list: Vec::new(),
            scoped_user_ids: Vec::new(),
            excluded_user_ids: Vec::new(),
            location_hidden_user_ids: Vec::new(),
            max_entries,
            date_from: String::new(),
            date_to: String::new(),
            cursor,
        },
    )
}

fn cursor_after(row: &FeedRowOutput) -> FeedCursorInput {
    FeedCursorInput {
        created_at: row.created_at.clone().unwrap(),
        source_rank: row.source_rank.unwrap(),
        row_id: row.row_id.unwrap(),
    }
}

#[test]
fn cursor_pagination_walks_same_timestamp_rows_across_tables_in_full_page_order(
) -> Result<(), crate::Error> {
    let dir = TestDir::new("feed-cursor-ties");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    let tie = "2026-05-15T00:10:00Z";
    seed_feed_bio_row(
        &db,
        "usr_self",
        (tie, "usr_bio", "bio-20", "new bio", "old bio"),
    )?;
    seed_feed_avatar_row(
        &db,
        "usr_self",
        (tie, "usr_avatar", "avatar-30", "usr_owner", "Avatar"),
    )?;
    write_realtime_batch(
        &db,
        &OwnerId::new("usr_self"),
        &RealtimePersistenceBatch {
            feed_entries: vec![
                status_entry(tie, "usr_status", "status-40", "join me"),
                gps_entry(tie, "usr_gps_a", "gps-60-a", "wrld_1:a"),
                gps_entry(tie, "usr_gps_b", "gps-60-b", "wrld_1:b"),
                gps_entry("2026-05-15T00:00:00Z", "usr_older", "older", "wrld_1:c"),
            ],
            ..RealtimePersistenceBatch::default()
        },
    )?;

    let full_page: Vec<String> = lookup_page(&db, 10, None)?
        .into_iter()
        .filter_map(|row| row.display_name)
        .collect();
    assert_eq!(
        full_page,
        [
            "gps-60-b",
            "gps-60-a",
            "status-40",
            "avatar-30",
            "bio-20",
            "older"
        ]
    );

    let mut walked = Vec::new();
    let mut cursor = None;
    loop {
        let page = lookup_page(&db, 1, cursor.take())?;
        let Some(row) = page.into_iter().next() else {
            break;
        };
        cursor = Some(cursor_after(&row));
        walked.push(row.display_name.unwrap());
    }
    assert_eq!(walked, full_page);
    Ok(())
}

#[test]
#[ignore = "500k-row feed baseline fixture; run with --ignored --nocapture"]
fn deep_cursor_page_costs_the_same_as_the_first_page_on_the_baseline_fixture(
) -> Result<(), crate::Error> {
    let dir = TestDir::new("feed-baseline");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    seed_feed_gps_rows(&db, "usr_self", 500_000)?;
    let deep_row = db.execute(
        "SELECT created_at FROM usrself_feed_gps WHERE id = 1000",
        &Default::default(),
    )?;
    let deep_cursor = FeedCursorInput {
        created_at: deep_row[0][0].as_str().unwrap().to_string(),
        source_rank: 60,
        row_id: 1000,
    };

    let started = std::time::Instant::now();
    let first_page = lookup_page(&db, 100, None)?;
    let first_page_elapsed = started.elapsed();
    let started = std::time::Instant::now();
    let deep_page = lookup_page(&db, 100, Some(deep_cursor))?;
    let deep_page_elapsed = started.elapsed();
    println!("first page {first_page_elapsed:?}, deep page {deep_page_elapsed:?}");

    assert_eq!(first_page.len(), 100);
    assert_eq!(deep_page.len(), 100);
    assert_eq!(deep_page[0].row_id, Some(999));
    assert!(deep_page_elapsed < std::time::Duration::from_millis(20));
    Ok(())
}

fn group_change_entry(
    created_at: &str,
    user_id: &str,
    display_name: &str,
    group_id: &str,
    group_name: &str,
    change_type: &str,
) -> FeedLiveEntry {
    FeedLiveEntry::GroupChange {
        created_at: created_at.into(),
        user_id: user_id.into(),
        display_name: display_name.into(),
        group_id: group_id.into(),
        group_name: group_name.into(),
        change_type: change_type.into(),
        owner_user_id: String::new(),
    }
}

#[test]
fn group_change_rows_persist_and_read_back_across_query_modes() -> Result<(), crate::Error> {
    let dir = TestDir::new("feed-group-change");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    write_realtime_batch(
        &db,
        &OwnerId::new("usr_self"),
        &RealtimePersistenceBatch {
            feed_entries: vec![
                group_change_entry(
                    "2026-05-20T00:00:01Z",
                    "usr_watched",
                    "Watched",
                    "grp_alpha",
                    "Alpha Club",
                    "joined",
                ),
                group_change_entry(
                    "2026-05-20T00:00:02Z",
                    "usr_watched",
                    "Watched",
                    "grp_beta",
                    "Beta Club",
                    "left",
                ),
                gps_entry("2026-05-20T00:00:03Z", "usr_watched", "Watched", "wrld_1:1"),
            ],
            ..RealtimePersistenceBatch::default()
        },
    )?;

    let query = |mode: FeedQueryMode, search: &str, filters: Vec<FeedFilter>| {
        feed_rows_query(
            &db,
            FeedRowsQueryInput {
                user_id: "usr_self".into(),
                owner_user_ids: None,
                mode,
                search: search.into(),
                filters,
                vip_list: Vec::new(),
                scoped_user_ids: Vec::new(),
                excluded_user_ids: Vec::new(),
                location_hidden_user_ids: Vec::new(),
                max_entries: 10,
                date_from: String::new(),
                date_to: String::new(),
                cursor: None,
            },
        )
    };

    // Lookup：无过滤默认包含群组变化；显式 GroupChange 过滤只剩群组行。
    let all = query(FeedQueryMode::Lookup, "", vec![])?;
    assert_eq!(all.len(), 3);
    let groups_only = query(FeedQueryMode::Lookup, "", vec![FeedFilter::GroupChange])?;
    assert_eq!(groups_only.len(), 2);
    let joined = groups_only
        .iter()
        .find(|row| row.change_type.as_deref() == Some("joined"))
        .expect("joined row survives the round-trip");
    assert_eq!(joined.r#type.as_deref(), Some("GroupChange"));
    assert_eq!(joined.location.as_deref(), Some("grp_alpha"));
    assert_eq!(joined.group_name.as_deref(), Some("Alpha Club"));
    let left = groups_only
        .iter()
        .find(|row| row.change_type.as_deref() == Some("left"))
        .expect("left row survives the round-trip");
    assert_eq!(left.location.as_deref(), Some("grp_beta"));

    // 搜索：按玩家名与群组名都可命中。
    assert_eq!(query(FeedQueryMode::Search, "alpha club", vec![])?.len(), 1);
    assert_eq!(query(FeedQueryMode::Search, "watched", vec![])?.len(), 3);

    // 实例搜索：grp_ 前缀按 group_id 命中群组变化行。
    let by_group_id = query(FeedQueryMode::Search, "grp_beta", vec![])?;
    assert_eq!(by_group_id.len(), 1);
    assert_eq!(by_group_id[0].location.as_deref(), Some("grp_beta"));
    assert_eq!(by_group_id[0].change_type.as_deref(), Some("left"));
    Ok(())
}

#[test]
fn live_group_change_entries_convert_into_unified_rows() {
    let entry = group_change_entry(
        "2026-05-20T00:00:01Z",
        "usr_watched",
        "Watched",
        "grp_alpha",
        "Alpha Club",
        "joined",
    );
    let row = FeedRowOutput::from(&entry);
    assert_eq!(row.r#type.as_deref(), Some("GroupChange"));
    assert_eq!(row.user_id.as_deref(), Some("usr_watched"));
    assert_eq!(row.display_name.as_deref(), Some("Watched"));
    assert_eq!(row.location.as_deref(), Some("grp_alpha"));
    assert_eq!(row.group_name.as_deref(), Some("Alpha Club"));
    assert_eq!(row.change_type.as_deref(), Some("joined"));
}

fn mutual_friend_entry(
    created_at: &str,
    user_id: &str,
    display_name: &str,
    friend_id: &str,
    friend_display_name: &str,
) -> FeedLiveEntry {
    FeedLiveEntry::MutualFriend {
        created_at: created_at.into(),
        user_id: user_id.into(),
        display_name: display_name.into(),
        friend_id: friend_id.into(),
        friend_display_name: friend_display_name.into(),
        owner_user_id: String::new(),
    }
}

#[test]
fn mutual_friend_rows_persist_and_read_back_across_query_modes() -> Result<(), crate::Error> {
    let dir = TestDir::new("feed-mutual-friend");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    write_realtime_batch(
        &db,
        &OwnerId::new("usr_self"),
        &RealtimePersistenceBatch {
            feed_entries: vec![
                mutual_friend_entry(
                    "2026-05-20T00:00:01Z",
                    "usr_watched",
                    "Watched",
                    "usr_friend",
                    "Friend",
                ),
                mutual_friend_entry(
                    "2026-05-20T00:00:02Z",
                    "usr_watched",
                    "Watched",
                    "usr_other",
                    "Other Friend",
                ),
                // GPS 行属于另一个玩家：用于验证 user 维度的排除过滤。
                gps_entry("2026-05-20T00:00:03Z", "usr_player", "Player", "wrld_1:1"),
            ],
            ..RealtimePersistenceBatch::default()
        },
    )?;

    let query = |mode: FeedQueryMode, search: &str, filters: Vec<FeedFilter>| {
        feed_rows_query(
            &db,
            FeedRowsQueryInput {
                user_id: "usr_self".into(),
                owner_user_ids: None,
                mode,
                search: search.into(),
                filters,
                vip_list: Vec::new(),
                scoped_user_ids: Vec::new(),
                excluded_user_ids: Vec::new(),
                location_hidden_user_ids: Vec::new(),
                max_entries: 10,
                date_from: String::new(),
                date_to: String::new(),
                cursor: None,
            },
        )
    };

    // Lookup：无过滤（默认视图）也返回共同好友行（2026-12-13 起默认可见，
    // 前端已支持四类共同好友动态）。
    let all = query(FeedQueryMode::Lookup, "", vec![])?;
    assert_eq!(all.len(), 3);
    assert_eq!(
        all.iter()
            .filter(|row| row.r#type.as_deref() == Some("MutualFriend"))
            .count(),
        2
    );
    let mutuals_only = query(FeedQueryMode::Lookup, "", vec![FeedFilter::MutualFriend])?;
    assert_eq!(mutuals_only.len(), 2);
    let row = mutuals_only
        .iter()
        .find(|row| row.friend_id.as_deref() == Some("usr_friend"))
        .expect("mutual row survives the round-trip");
    assert_eq!(row.r#type.as_deref(), Some("MutualFriend"));
    assert_eq!(row.user_id.as_deref(), Some("usr_watched"));
    assert_eq!(row.display_name.as_deref(), Some("Watched"));
    assert_eq!(row.friend_id.as_deref(), Some("usr_friend"));
    assert_eq!(row.friend_display_name.as_deref(), Some("Friend"));
    // location 列承载 friend_id：对齐统一行搜索/跳转路径。
    assert_eq!(row.location.as_deref(), Some("usr_friend"));
    // GroupChange 过滤不包含共同好友行，反之亦然。
    let groups_only = query(FeedQueryMode::Lookup, "", vec![FeedFilter::GroupChange])?;
    assert_eq!(groups_only.len(), 0);
    // 只请求 MutualFriendshipStart 时不会带出其它三类共同好友事件。
    let start_only = query(
        FeedQueryMode::Lookup,
        "",
        vec![FeedFilter::MutualFriendshipStart],
    )?;
    assert_eq!(start_only.len(), 0);

    // 搜索：无过滤同样返回共同好友行（默认视图可见）。
    assert_eq!(query(FeedQueryMode::Search, "watched", vec![])?.len(), 2);
    assert_eq!(query(FeedQueryMode::Search, "player", vec![])?.len(), 1);
    assert_eq!(
        query(FeedQueryMode::Search, "other friend", vec![])?.len(),
        1
    );
    assert_eq!(query(FeedQueryMode::Search, "usr_other", vec![])?.len(), 1);
    // 搜索：显式请求时按关注玩家名、好友名与好友 id 都可命中。
    let mutual_filter = vec![FeedFilter::MutualFriend];
    assert_eq!(
        query(FeedQueryMode::Search, "watched", mutual_filter.clone())?.len(),
        2
    );
    assert_eq!(
        query(FeedQueryMode::Search, "other friend", mutual_filter.clone())?.len(),
        1
    );
    assert_eq!(
        query(FeedQueryMode::Search, "usr_other", mutual_filter)?.len(),
        1
    );
    // 排除关注玩家后全部共同好友行消失。
    let excluded = feed_rows_query(
        &db,
        FeedRowsQueryInput {
            user_id: "usr_self".into(),
            owner_user_ids: None,
            mode: FeedQueryMode::Lookup,
            filters: vec![FeedFilter::MutualFriend],
            excluded_user_ids: vec!["usr_watched".into()],
            ..feed_rows_lookup_base()
        },
    )?;
    assert_eq!(excluded.len(), 0);
    Ok(())
}

fn feed_rows_lookup_base() -> FeedRowsQueryInput {
    FeedRowsQueryInput {
        user_id: "usr_self".into(),
        owner_user_ids: None,
        mode: FeedQueryMode::Lookup,
        search: String::new(),
        filters: Vec::new(),
        vip_list: Vec::new(),
        scoped_user_ids: Vec::new(),
        excluded_user_ids: Vec::new(),
        location_hidden_user_ids: Vec::new(),
        max_entries: 10,
        date_from: String::new(),
        date_to: String::new(),
        cursor: None,
    }
}

#[test]
fn live_mutual_friend_entries_convert_into_unified_rows() {
    let entry = mutual_friend_entry(
        "2026-05-20T00:00:01Z",
        "usr_watched",
        "Watched",
        "usr_friend",
        "Friend",
    );
    let row = FeedRowOutput::from(&entry);
    assert_eq!(row.r#type.as_deref(), Some("MutualFriend"));
    assert_eq!(row.user_id.as_deref(), Some("usr_watched"));
    assert_eq!(row.display_name.as_deref(), Some("Watched"));
    assert_eq!(row.location.as_deref(), Some("usr_friend"));
    assert_eq!(row.friend_id.as_deref(), Some("usr_friend"));
    assert_eq!(row.friend_display_name.as_deref(), Some("Friend"));
}

fn mutual_start_entry(created_at: &str, a: &str, b: &str) -> FeedLiveEntry {
    FeedLiveEntry::MutualFriendshipStart {
        created_at: created_at.into(),
        user_id: a.into(),
        display_name: format!("name-{a}"),
        friend_id: b.into(),
        friend_display_name: format!("name-{b}"),
        owner_user_id: String::new(),
    }
}

fn mutual_end_entry(created_at: &str, a: &str, b: &str) -> FeedLiveEntry {
    FeedLiveEntry::MutualFriendshipEnd {
        created_at: created_at.into(),
        user_id: a.into(),
        display_name: format!("name-{a}"),
        friend_id: b.into(),
        friend_display_name: format!("name-{b}"),
        owner_user_id: String::new(),
    }
}

fn mutual_opt_out_entry(created_at: &str, a: &str) -> FeedLiveEntry {
    FeedLiveEntry::MutualOptOut {
        created_at: created_at.into(),
        user_id: a.into(),
        display_name: format!("name-{a}"),
        owner_user_id: String::new(),
    }
}

#[test]
fn all_four_mutual_event_types_are_visible_by_default_and_filterable() -> Result<(), crate::Error> {
    let dir = TestDir::new("feed-mutual-event-types");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    write_realtime_batch(
        &db,
        &OwnerId::new("usr_self"),
        &RealtimePersistenceBatch {
            feed_entries: vec![
                mutual_friend_entry(
                    "2026-05-20T00:00:01Z",
                    "usr_watched",
                    "Watched",
                    "usr_friend",
                    "Friend",
                ),
                mutual_start_entry("2026-05-20T00:00:02Z", "usr_a", "usr_b"),
                mutual_end_entry("2026-05-20T00:00:03Z", "usr_c", "usr_d"),
                mutual_opt_out_entry("2026-05-20T00:00:04Z", "usr_e"),
            ],
            ..RealtimePersistenceBatch::default()
        },
    )?;

    let query = |filters: Vec<FeedFilter>| {
        feed_rows_query(
            &db,
            FeedRowsQueryInput {
                filters,
                ..feed_rows_lookup_base()
            },
        )
    };

    // 默认视图放行四类。
    let mut types = query(Vec::new())?
        .into_iter()
        .filter_map(|row| row.r#type)
        .collect::<Vec<_>>();
    types.sort();
    assert_eq!(
        types,
        vec![
            "MutualFriend".to_string(),
            "MutualFriendshipEnd".to_string(),
            "MutualFriendshipStart".to_string(),
            "MutualOptOut".to_string(),
        ]
    );

    // 显式过滤只返回被请求的类别。
    let starts = query(vec![FeedFilter::MutualFriendshipStart])?;
    assert_eq!(starts.len(), 1);
    assert_eq!(starts[0].r#type.as_deref(), Some("MutualFriendshipStart"));
    assert_eq!(starts[0].user_id.as_deref(), Some("usr_a"));
    assert_eq!(starts[0].display_name.as_deref(), Some("name-usr_a"));
    assert_eq!(starts[0].friend_id.as_deref(), Some("usr_b"));
    assert_eq!(starts[0].friend_display_name.as_deref(), Some("name-usr_b"));
    assert_eq!(starts[0].location.as_deref(), Some("usr_b"));

    let ends = query(vec![FeedFilter::MutualFriendshipEnd])?;
    assert_eq!(ends.len(), 1);
    assert_eq!(ends[0].r#type.as_deref(), Some("MutualFriendshipEnd"));
    assert_eq!(ends[0].friend_id.as_deref(), Some("usr_d"));

    let opt_outs = query(vec![FeedFilter::MutualOptOut])?;
    assert_eq!(opt_outs.len(), 1);
    assert_eq!(opt_outs[0].r#type.as_deref(), Some("MutualOptOut"));
    assert_eq!(opt_outs[0].user_id.as_deref(), Some("usr_e"));
    // MutualOptOut 只有一方：friend 列与 location 为空。
    assert_eq!(opt_outs[0].friend_id, None);
    assert_eq!(opt_outs[0].friend_display_name, None);
    assert_eq!(opt_outs[0].location, None);

    // 同时请求多类时按并集返回。
    let pair = query(vec![
        FeedFilter::MutualFriendshipStart,
        FeedFilter::MutualOptOut,
    ])?;
    assert_eq!(pair.len(), 2);
    Ok(())
}

#[test]
fn owner_scoped_latest_query_unions_accounts_and_tags_each_row() -> Result<(), crate::Error> {
    let dir = TestDir::new("feed-owner-merge-latest");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    write_realtime_batch(
        &db,
        &OwnerId::new("usr_self"),
        &RealtimePersistenceBatch {
            feed_entries: vec![gps_world_entry(
                "2026-05-15T00:00:00Z",
                "usr_self_friend",
                "Self Friend",
                "wrld_1:self",
                "Self World",
            )],
            ..RealtimePersistenceBatch::default()
        },
    )?;
    write_realtime_batch(
        &db,
        &OwnerId::new("usr_other"),
        &RealtimePersistenceBatch {
            feed_entries: vec![gps_world_entry(
                "2026-05-15T00:00:02Z",
                "usr_other_friend",
                "Other Friend",
                "wrld_1:other",
                "Other World",
            )],
            ..RealtimePersistenceBatch::default()
        },
    )?;

    let output = feed_latest_query(
        &db,
        FeedLatestQueryInput {
            user_id: "usr_self".into(),
            owner_user_ids: Some(vec![OwnerId::new("usr_self"), OwnerId::new("usr_other")]),
            filters: vec![FeedFilter::Gps],
            favorite_user_ids: Vec::new(),
            scoped_user_ids: Vec::new(),
            excluded_user_ids: Vec::new(),
            location_hidden_user_ids: Vec::new(),
            favorites_only: false,
            max_rows: 10,
        },
        Vec::new(),
        0,
        true,
    )?;

    assert_eq!(output.rows.len(), 2);
    assert_eq!(output.rows[0].user_id.as_deref(), Some("usr_other_friend"));
    assert_eq!(output.rows[0].owner_user_id.as_deref(), Some("usr_other"));
    assert_eq!(output.rows[1].user_id.as_deref(), Some("usr_self_friend"));
    assert_eq!(output.rows[1].owner_user_id.as_deref(), Some("usr_self"));
    // 合流查询现在返回跨账号游标：row_id 是全局编码 id，可直接交给
    // `app__feed_rows_query` 翻页（真实 id 在 source_row_id 上）。
    let cursor = output
        .persisted_cursor
        .expect("merged latest query returns the global cursor");
    assert_eq!(cursor.source_rank, super::FEED_GPS_SOURCE_RANK);
    // 账号位次按 user id 降序：usr_self > usr_other，所以 usr_self 是位次 0。
    assert_eq!(
        cursor.row_id,
        super::feed_global_row_id(0, 2, output.rows[1].source_row_id.unwrap())
    );
    assert!(!output.persisted_has_more);
    Ok(())
}

#[test]
fn owner_scoped_rows_query_sorts_across_accounts() -> Result<(), crate::Error> {
    let dir = TestDir::new("feed-owner-merge-rows");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    for (owner_user_id, created_at, user_id) in [
        ("usr_self", "2026-05-15T00:00:03Z", "usr_newest_self"),
        ("usr_other", "2026-05-15T00:00:01Z", "usr_oldest_other"),
    ] {
        write_realtime_batch(
            &db,
            &OwnerId::new(owner_user_id),
            &RealtimePersistenceBatch {
                feed_entries: vec![gps_world_entry(
                    created_at,
                    user_id,
                    user_id,
                    "wrld_1:instance",
                    "World",
                )],
                ..RealtimePersistenceBatch::default()
            },
        )?;
    }

    let rows = feed_rows_query(
        &db,
        FeedRowsQueryInput {
            user_id: "usr_self".into(),
            owner_user_ids: Some(vec![OwnerId::new("usr_self"), OwnerId::new("usr_other")]),
            mode: FeedQueryMode::Lookup,
            search: String::new(),
            filters: vec![FeedFilter::Gps],
            vip_list: Vec::new(),
            scoped_user_ids: Vec::new(),
            excluded_user_ids: Vec::new(),
            location_hidden_user_ids: Vec::new(),
            max_entries: 10,
            date_from: String::new(),
            date_to: String::new(),
            cursor: None,
        },
    )?;

    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].user_id.as_deref(), Some("usr_newest_self"));
    assert_eq!(rows[0].owner_user_id.as_deref(), Some("usr_self"));
    assert_eq!(rows[1].user_id.as_deref(), Some("usr_oldest_other"));
    assert_eq!(rows[1].owner_user_id.as_deref(), Some("usr_other"));
    Ok(())
}

#[test]
fn single_account_rows_still_carry_no_owner_tag() -> Result<(), crate::Error> {
    let dir = TestDir::new("feed-single-owner-tag");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    write_realtime_batch(
        &db,
        &OwnerId::new("usr_self"),
        &RealtimePersistenceBatch {
            feed_entries: vec![gps_world_entry(
                "2026-05-15T00:00:00Z",
                "usr_friend",
                "Friend",
                "wrld_1:instance",
                "World",
            )],
            ..RealtimePersistenceBatch::default()
        },
    )?;

    let rows = feed_rows_query(
        &db,
        FeedRowsQueryInput {
            user_id: "usr_self".into(),
            owner_user_ids: None,
            mode: FeedQueryMode::Lookup,
            search: String::new(),
            filters: vec![FeedFilter::Gps],
            vip_list: Vec::new(),
            scoped_user_ids: Vec::new(),
            excluded_user_ids: Vec::new(),
            location_hidden_user_ids: Vec::new(),
            max_entries: 10,
            date_from: String::new(),
            date_to: String::new(),
            cursor: None,
        },
    )?;

    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].owner_user_id, None);
    Ok(())
}

#[test]
fn live_owner_gate_drops_accounts_outside_the_requested_scope() {
    let mut other_entry = gps_entry(
        "2026-05-15T00:00:02Z",
        "usr_other_friend",
        "Other Friend",
        "wrld_1:other",
    );
    other_entry.set_owner_user_id("usr_other".into());
    let mut self_entry = gps_entry(
        "2026-05-15T00:00:01Z",
        "usr_self_friend",
        "Self Friend",
        "wrld_1:self",
    );
    self_entry.set_owner_user_id("usr_self".into());

    let output = merge_case(MergeCase {
        current_user_id: "usr_self".into(),
        owner_user_ids: Some(vec![OwnerId::new("usr_self")]),
        live_entries: vec![live(1, other_entry), live(2, self_entry)],
        max_rows: 10,
        ..MergeCase::default()
    });

    assert_eq!(output.rows.len(), 1);
    assert_eq!(output.rows[0].user_id.as_deref(), Some("usr_self_friend"));
}

#[test]
fn owner_scoped_keys_keep_same_event_from_two_accounts_distinct() {
    let mut self_entry = gps_entry(
        "2026-05-15T00:00:00Z",
        "usr_friend",
        "Friend",
        "wrld_1:instance",
    );
    self_entry.set_owner_user_id("usr_self".into());
    let mut other_entry = self_entry.clone();
    other_entry.set_owner_user_id("usr_other".into());

    let output = merge_case(MergeCase {
        rows: vec![
            persisted_row(1, 60, self_entry.clone()),
            persisted_row(2, 60, other_entry.clone()),
        ],
        current_user_id: "usr_self".into(),
        owner_user_ids: Some(vec![OwnerId::new("usr_self"), OwnerId::new("usr_other")]),
        live_entries: vec![live(1, self_entry)],
        max_rows: 10,
        ..MergeCase::default()
    });

    // 同一事件在 A 的实时流里会替换 A 的持久化行，但不能把 B 的持久化行一起去重。
    assert_eq!(output.rows.len(), 2);
    assert_eq!(output.rows[0].row_id, None);
    let owners = output
        .rows
        .iter()
        .map(|row| row.owner_user_id.as_deref().unwrap_or_default())
        .collect::<Vec<_>>();
    assert_eq!(owners, vec!["usr_self", "usr_other"]);
}

fn merged_identity(row: &FeedRowOutput) -> (String, String, Option<i64>) {
    (
        row.user_id.clone().unwrap_or_default(),
        row.owner_user_id.clone().unwrap_or_default(),
        row.source_row_id,
    )
}

fn merged_gps_entry(created_at: &str, user_id: &str) -> FeedLiveEntry {
    gps_world_entry(created_at, user_id, user_id, "wrld_1:instance", "World")
}

fn merged_page_query(
    cursor: Option<FeedCursorInput>,
    max_entries: i64,
    owner_user_ids: Option<Vec<OwnerId>>,
) -> FeedRowsQueryInput {
    FeedRowsQueryInput {
        user_id: "usr_acct_a".into(),
        owner_user_ids,
        mode: FeedQueryMode::Lookup,
        search: String::new(),
        filters: vec![FeedFilter::Gps, FeedFilter::Status],
        vip_list: Vec::new(),
        scoped_user_ids: Vec::new(),
        excluded_user_ids: Vec::new(),
        location_hidden_user_ids: Vec::new(),
        max_entries,
        date_from: String::new(),
        date_to: String::new(),
        cursor,
    }
}

fn merged_owner_scope() -> Option<Vec<OwnerId>> {
    Some(vec![OwnerId::new("usr_acct_a"), OwnerId::new("usr_acct_b")])
}

/// 两个账号的 row id 各自从 1 开始（跨账号必然撞号），并且在 03Z 上同时存在
/// 三种最容易漏行/重复的边界：
/// - 同类别（GPS rank 60）跨账号并列；
/// - 同账号同类别连续多行（真实 id 2 / 3）；
/// - 同时间戳不同类别（GPS 60 → Status 40）。
///
/// 每页 2 行的游标翻页结果必须与「一次取全」的行序列完全相同。
#[test]
fn owner_merged_cursor_pages_colliding_row_ids_without_gaps_or_repeats() -> Result<(), crate::Error>
{
    let dir = TestDir::new("feed-owner-merge-cursor");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    // A 的 gps 表 row id：1=05Z, 2=03Z, 3=03Z, 4=01Z；status 表 row id 1=03Z。
    write_realtime_batch(
        &db,
        &OwnerId::new("usr_acct_a"),
        &RealtimePersistenceBatch {
            feed_entries: vec![
                merged_gps_entry("2026-06-01T00:00:05Z", "usr_a_05"),
                merged_gps_entry("2026-06-01T00:00:03Z", "usr_a_03_first"),
                merged_gps_entry("2026-06-01T00:00:03Z", "usr_a_03_second"),
                merged_gps_entry("2026-06-01T00:00:01Z", "usr_a_01"),
                status_entry("2026-06-01T00:00:03Z", "usr_a_status", "A Status", "active"),
            ],
            ..RealtimePersistenceBatch::default()
        },
    )?;
    // B 的 gps 表 row id：1=04Z, 2=03Z, 3=02Z —— 与 A 的 1/2/3 撞号。
    write_realtime_batch(
        &db,
        &OwnerId::new("usr_acct_b"),
        &RealtimePersistenceBatch {
            feed_entries: vec![
                merged_gps_entry("2026-06-01T00:00:04Z", "usr_b_04"),
                merged_gps_entry("2026-06-01T00:00:03Z", "usr_b_03"),
                merged_gps_entry("2026-06-01T00:00:02Z", "usr_b_02"),
            ],
            ..RealtimePersistenceBatch::default()
        },
    )?;

    let all = feed_rows_page_query(&db, merged_page_query(None, 100, merged_owner_scope()))?;
    assert!(!all.has_more);
    let expected: Vec<(String, String, Option<i64>)> = vec![
        ("usr_a_05".into(), "usr_acct_a".into(), Some(1)),
        ("usr_b_04".into(), "usr_acct_b".into(), Some(1)),
        ("usr_b_03".into(), "usr_acct_b".into(), Some(2)),
        ("usr_a_03_second".into(), "usr_acct_a".into(), Some(3)),
        ("usr_a_03_first".into(), "usr_acct_a".into(), Some(2)),
        ("usr_a_status".into(), "usr_acct_a".into(), Some(1)),
        ("usr_b_02".into(), "usr_acct_b".into(), Some(3)),
        ("usr_a_01".into(), "usr_acct_a".into(), Some(4)),
    ];
    assert_eq!(
        all.rows.iter().map(merged_identity).collect::<Vec<_>>(),
        expected
    );

    // 撞号的真实 row id 必须编码成（按全局序）互不相同的排序键：同一个账号
    // 的不同类别表可以有相同的真实 id（如 GPS id1 / Status id1），但它们
    // 的 source_rank 不同，所以 (created_at, source_rank, 编码 id) 仍然唯一。
    let mut sort_keys = std::collections::BTreeSet::new();
    for row in &all.rows {
        let encoded = row.row_id.unwrap();
        assert!(
            sort_keys.insert((
                row.created_at.clone().unwrap_or_default(),
                row.source_rank.unwrap_or_default(),
                encoded
            )),
            "duplicate merged feed sort key: {encoded}"
        );
        let owner_rank = usize::from(row.owner_user_id.as_deref() == Some("usr_acct_a"));
        assert_eq!(
            encoded,
            super::feed_global_row_id(owner_rank, 2, row.source_row_id.unwrap())
        );
        assert_eq!(
            super::feed_global_row_id_decode(encoded, 2),
            (owner_rank, row.source_row_id.unwrap())
        );
    }
    // 不同账号的同号行必须落到不同高位区间（B 是 user id 更大的账号，位次 0）。
    let b_row = all
        .rows
        .iter()
        .find(|row| row.user_id.as_deref() == Some("usr_b_03"))
        .expect("usr_b_03 row");
    let a_row = all
        .rows
        .iter()
        .find(|row| row.user_id.as_deref() == Some("usr_a_03_first"))
        .expect("usr_a_03_first row");
    assert_eq!(a_row.source_row_id, b_row.source_row_id);
    assert_ne!(a_row.row_id, b_row.row_id);
    assert_eq!(b_row.row_id.unwrap() / (1_i64 << 32), 1);
    assert_eq!(a_row.row_id.unwrap() / (1_i64 << 32), 0);

    let mut paged = Vec::new();
    let mut cursor = None;
    let mut pages = 0;
    loop {
        let page = feed_rows_page_query(
            &db,
            merged_page_query(cursor.clone(), 2, merged_owner_scope()),
        )?;
        pages += 1;
        assert!(pages <= 10, "cursor paging did not terminate");
        paged.extend(page.rows.iter().map(merged_identity));
        if !page.has_more {
            assert_eq!(page.rows.len(), 2, "last page should end with two rows");
            break;
        }
        assert_eq!(page.rows.len(), 2);
        cursor = Some(
            page.cursor
                .clone()
                .expect("a non-final page must return the global cursor"),
        );
    }
    assert_eq!(pages, 4);
    assert_eq!(paged, expected);

    // 越界游标（最后一行的全局游标）再查一次必须为空且没有更早的行。
    let tail = feed_rows_page_query(
        &db,
        merged_page_query(
            Some(FeedCursorInput {
                created_at: "2026-06-01T00:00:01Z".into(),
                source_rank: super::FEED_GPS_SOURCE_RANK,
                row_id: all.rows.last().unwrap().row_id.unwrap(),
            }),
            2,
            merged_owner_scope(),
        ),
    )?;
    assert!(tail.rows.is_empty());
    assert!(!tail.has_more);
    Ok(())
}

/// 单账号分页零回归：真实 row id、无 owner 标记、无 source_row_id，
/// 且分页结果与旧 API（`feed_rows_query`）逐行一致。
#[test]
fn single_account_page_keeps_real_row_ids_and_no_owner_tags() -> Result<(), crate::Error> {
    let dir = TestDir::new("feed-single-page");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    write_realtime_batch(
        &db,
        &OwnerId::new("usr_acct_a"),
        &RealtimePersistenceBatch {
            feed_entries: vec![
                merged_gps_entry("2026-06-02T00:00:01Z", "usr_one"),
                merged_gps_entry("2026-06-02T00:00:02Z", "usr_two"),
                merged_gps_entry("2026-06-02T00:00:03Z", "usr_three"),
            ],
            ..RealtimePersistenceBatch::default()
        },
    )?;

    let page = feed_rows_page_query(&db, merged_page_query(None, 2, None))?;
    assert_eq!(page.rows.len(), 2);
    assert!(page.has_more);
    assert_eq!(page.rows[0].row_id, Some(3));
    assert_eq!(page.rows[1].row_id, Some(2));
    for row in &page.rows {
        assert_eq!(row.owner_user_id, None);
        assert_eq!(row.source_row_id, None);
    }
    let cursor = page.cursor.expect("single-account page keeps its cursor");
    assert_eq!(cursor.row_id, 2);
    assert_eq!(cursor.source_rank, super::FEED_GPS_SOURCE_RANK);

    let legacy = feed_rows_query(&db, merged_page_query(None, 2, None))?;
    assert_eq!(legacy.len(), page.rows.len());
    for (legacy_row, page_row) in legacy.iter().zip(page.rows.iter()) {
        assert_eq!(legacy_row.row_id, page_row.row_id);
        assert_eq!(legacy_row.source_rank, page_row.source_rank);
        assert_eq!(legacy_row.created_at, page_row.created_at);
        assert_eq!(legacy_row.user_id, page_row.user_id);
        assert_eq!(legacy_row.r#type, page_row.r#type);
        assert_eq!(legacy_row.owner_user_id, page_row.owner_user_id);
        assert_eq!(legacy_row.source_row_id, page_row.source_row_id);
    }
    Ok(())
}

#[test]
fn merged_row_ids_sort_like_owner_rank_ascending_then_row_id_descending() {
    let owners = 2;
    let mut ids = vec![
        super::feed_global_row_id(1, owners, 5),
        super::feed_global_row_id(1, owners, 9),
        super::feed_global_row_id(0, owners, 5),
        super::feed_global_row_id(0, owners, 9),
    ];
    ids.sort_unstable_by(|left, right| right.cmp(left));
    let decoded = ids
        .iter()
        .map(|id| super::feed_global_row_id_decode(*id, owners))
        .collect::<Vec<_>>();
    assert_eq!(decoded, vec![(0, 9), (0, 5), (1, 9), (1, 5)]);

    // 全局 id 必须落在 JS 安全整数范围内。
    let largest = super::feed_global_row_id(0, 64, 100_000_000);
    assert!(largest > 0 && largest < (1_i64 << 53));
}

#[test]
fn merged_columns_only_replace_the_row_id_and_append_source_row_id() {
    let base = super::feed_base_columns();
    let merged = super::feed_merged_columns();
    let base_rest = base
        .strip_prefix("id, ")
        .expect("base columns start with the row id");
    assert!(merged.starts_with("id + owner_id_base AS id, "));
    assert!(merged.ends_with(", id AS source_row_id"));
    // 其余列顺序保持不变，行映射器的位置索引才能复用。
    assert!(merged.contains(base_rest));
}

/// 合流首页的 `persisted_has_more` 必须是真实语义（后端多取一行探测），
/// 否则前端在「首页刚好装满」时会误以为没有更早数据而不翻页。
#[test]
fn owner_scoped_latest_query_reports_whether_older_rows_exist() -> Result<(), crate::Error> {
    let dir = TestDir::new("feed-owner-merge-has-more");
    let db = DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3"))?;
    write_realtime_batch(
        &db,
        &OwnerId::new("usr_acct_a"),
        &RealtimePersistenceBatch {
            feed_entries: vec![
                merged_gps_entry("2026-06-03T00:00:04Z", "usr_a_newest"),
                merged_gps_entry("2026-06-03T00:00:02Z", "usr_a_older"),
            ],
            ..RealtimePersistenceBatch::default()
        },
    )?;
    write_realtime_batch(
        &db,
        &OwnerId::new("usr_acct_b"),
        &RealtimePersistenceBatch {
            feed_entries: vec![
                merged_gps_entry("2026-06-03T00:00:03Z", "usr_b_newest"),
                merged_gps_entry("2026-06-03T00:00:01Z", "usr_b_older"),
            ],
            ..RealtimePersistenceBatch::default()
        },
    )?;

    let output = feed_latest_query(
        &db,
        FeedLatestQueryInput {
            user_id: "usr_acct_a".into(),
            owner_user_ids: merged_owner_scope(),
            filters: vec![FeedFilter::Gps],
            favorite_user_ids: Vec::new(),
            scoped_user_ids: Vec::new(),
            excluded_user_ids: Vec::new(),
            location_hidden_user_ids: Vec::new(),
            favorites_only: false,
            max_rows: 2,
        },
        Vec::new(),
        0,
        true,
    )?;

    assert_eq!(output.rows.len(), 2);
    assert!(output.persisted_has_more);
    assert_eq!(
        output
            .rows
            .iter()
            .map(|row| row.user_id.clone().unwrap_or_default())
            .collect::<Vec<_>>(),
        vec!["usr_a_newest".to_string(), "usr_b_newest".to_string()]
    );
    let cursor = output
        .persisted_cursor
        .expect("merged latest query keeps its global cursor");
    assert_eq!(cursor.row_id, output.rows[1].row_id.unwrap());
    Ok(())
}

#[test]
fn resolved_world_name_replaces_only_the_matching_row_stored_with_a_world_id(
) -> Result<(), crate::Error> {
    let dir = TestDir::new("world-name-write-back");
    let db = DatabaseService::new(&dir.path.join("VRCX-0.sqlite3"))?;
    let owner = OwnerId::new("usr_self");
    let created_at = "2026-12-25T10:00:00.000Z";
    let online = FeedLiveEntry::Online {
        created_at: created_at.into(),
        user_id: "usr_online".into(),
        display_name: "Online".into(),
        location: "wrld_a:1".into(),
        world_name: "wrld_a".into(),
        group_name: String::new(),
        time: None,
        world_id: None,
        display_location: None,
        owner_user_id: String::new(),
    };
    write_realtime_batch(
        &db,
        &owner,
        &RealtimePersistenceBatch {
            feed_entries: vec![
                gps_world_entry(created_at, "usr_friend", "Friend", "wrld_a:1", "wrld_a"),
                gps_world_entry(
                    "2026-12-25T09:00:00.000Z",
                    "usr_friend",
                    "Friend",
                    "wrld_a:1",
                    "wrld_a",
                ),
                gps_world_entry(
                    created_at,
                    "usr_named",
                    "Named",
                    "wrld_a:1",
                    "Recorded Name",
                ),
                online,
            ],
            ..Default::default()
        },
    )?;

    for user_id in ["usr_friend", "usr_named", "usr_online"] {
        crate::feed::feed_world_name_update(
            &db,
            &owner,
            user_id,
            created_at,
            "wrld_a:1",
            "Resolved World",
        )?;
    }

    let names = feed_rows_query(
        &db,
        FeedRowsQueryInput {
            user_id: "usr_self".into(),
            owner_user_ids: None,
            mode: FeedQueryMode::Lookup,
            search: String::new(),
            filters: Vec::new(),
            vip_list: Vec::new(),
            scoped_user_ids: Vec::new(),
            excluded_user_ids: Vec::new(),
            location_hidden_user_ids: Vec::new(),
            max_entries: 10,
            date_from: String::new(),
            date_to: String::new(),
            cursor: None,
        },
    )?
    .into_iter()
    .map(|row| {
        (
            row.user_id.unwrap_or_default(),
            row.created_at.unwrap_or_default(),
            row.world_name.unwrap_or_default(),
        )
    })
    .collect::<std::collections::BTreeSet<_>>();
    assert_eq!(
        names,
        [
            ("usr_friend", created_at, "Resolved World"),
            ("usr_friend", "2026-12-25T09:00:00.000Z", "wrld_a"),
            ("usr_named", created_at, "Recorded Name"),
            ("usr_online", created_at, "Resolved World"),
        ]
        .map(|(user, at, name)| (user.to_string(), at.to_string(), name.to_string()))
        .into()
    );
    Ok(())
}
