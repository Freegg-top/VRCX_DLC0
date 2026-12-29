use std::collections::HashMap;

use super::friend_profile::FriendProfileRefreshExpectation;
use super::test_support::*;
use super::*;
use vrcx_0_application_core::ConfigStore;
use vrcx_0_core::friends::{FriendBaselineEntry, FriendBaselinePresence, FriendRecord};
use vrcx_0_core::presence::PresenceView;
use vrcx_0_core::OwnerId;

#[test]
fn sync_friend_snapshot_debounces_online_to_offline() -> Result<()> {
    let (_dir, runtime, active_session) = runtime_with_active_session("baseline-projection")?;
    runtime.set_task_executor_for_test(DiscardTaskExecutor);
    let mut initial_friends = HashMap::new();
    initial_friends.insert(
        "usr_friend".to_string(),
        FriendBaselineEntry {
            record: FriendRecord {
                id: "usr_friend".to_string(),
                display_name: "Friend".into(),
                ..FriendRecord::default()
            },
            presence: FriendBaselinePresence {
                state: "online".into(),
                location: "wrld_old:123".to_string(),
                ..FriendBaselinePresence::default()
            },
        },
    );
    runtime.sync_friend_baseline(&active_session, initial_friends)?;
    let initial_events = runtime.runtime().deps.event_bus.take_events_for_test();
    let initial_projection = initial_events
        .iter()
        .find(|event| event.name == "realtimeFriendProjection")
        .expect("initial baseline should emit a friend projection");
    assert_eq!(
        initial_projection.payload["locationTimeSnapshot"][0]["userId"],
        "usr_friend"
    );
    assert_eq!(
        initial_projection.payload["locationTimeSnapshot"][0]["location"],
        "wrld_old:123"
    );
    assert!(initial_projection.payload["locationTimeSnapshot"][0]["sinceMs"].is_number());

    let mut refreshed_friends = HashMap::new();
    refreshed_friends.insert(
        "usr_friend".to_string(),
        FriendBaselineEntry {
            record: FriendRecord {
                id: "usr_friend".to_string(),
                display_name: "Friend".into(),
                ..FriendRecord::default()
            },
            presence: FriendBaselinePresence {
                state: "offline".into(),
                location: "offline".to_string(),
                ..FriendBaselinePresence::default()
            },
        },
    );
    let result = runtime
        .sync_friend_baseline(&active_session, refreshed_friends)?
        .result;

    let events = runtime.runtime().deps.event_bus.take_events_for_test();
    let projection = events
        .iter()
        .find(|event| event.name == "realtimeFriendProjection")
        .expect("baseline refresh should emit a friend projection");
    assert!(result.accepted);
    assert_eq!(result.baseline_revision, 1);
    assert_eq!(projection.payload["generation"], 7);
    assert_eq!(projection.payload["baselineRevision"], 1);
    assert_eq!(projection.payload["patches"].as_array().unwrap().len(), 1);
    assert_eq!(projection.payload["patches"][0]["userId"], "usr_friend");
    let view = &projection.payload["patches"][0]["presence"]["view"];
    assert_eq!(view["kind"], "pendingOffline");
    assert_eq!(view["place"]["location"]["tag"], "wrld_old:123");
    Ok(())
}

#[test]
fn sync_friend_snapshot_keeps_a_pending_offline_until_its_deadline() -> Result<()> {
    let (_dir, runtime, active_session) =
        runtime_with_active_session("baseline-confirmed-offline-feed")?;
    runtime.set_task_executor_for_test(DiscardTaskExecutor);
    let mut initial_friends = HashMap::new();
    initial_friends.insert(
        "usr_friend".to_string(),
        FriendBaselineEntry {
            record: FriendRecord {
                id: "usr_friend".to_string(),
                display_name: "Friend".into(),
                ..FriendRecord::default()
            },
            presence: FriendBaselinePresence {
                state: "online".into(),
                location: "wrld_old:123".to_string(),
                ..FriendBaselinePresence::default()
            },
        },
    );
    runtime.sync_friend_baseline(&active_session, initial_friends)?;

    let RealtimeFriendApplyResult::Output(pending_output) = runtime
        .runtime()
        .friends
        .apply_ws_message(&RealtimeWsMessagePayload {
            json: json!({
                "type": "friend-offline",
                "content": { "userId": "usr_friend" }
            }),
            raw: "{}".into(),
            received_at: "2026-05-15T00:00:00Z".into(),
        })
    else {
        panic!("friend-offline should produce an output");
    };
    runtime.runtime().apply_friend_output(*pending_output);
    runtime.runtime().deps.event_bus.take_events_for_test();
    let watermark = runtime.runtime().capture_friend_baseline_watermark()?;

    let mut refreshed_friends = HashMap::new();
    refreshed_friends.insert(
        "usr_friend".to_string(),
        FriendBaselineEntry {
            record: FriendRecord {
                id: "usr_friend".to_string(),
                display_name: "Friend Fresh Name".into(),
                ..FriendRecord::default()
            },
            presence: FriendBaselinePresence {
                state: "offline".into(),
                location: "offline".to_string(),
                ..FriendBaselinePresence::default()
            },
        },
    );
    runtime.runtime().sync_friend_snapshot_with_watermark(
        active_session.clone(),
        watermark,
        refreshed_friends.clone(),
        FriendStatusVerdicts::default(),
    )?;

    let events = runtime.runtime().deps.event_bus.take_events_for_test();
    let projection = events
        .iter()
        .find(|event| event.name == "realtimeFriendProjection")
        .expect("the refresh should emit a friend projection");
    assert_eq!(
        projection.payload["patches"][0]["presence"]["view"]["kind"],
        "pendingOffline"
    );
    assert_eq!(
        projection.payload["patches"][0]["record"]["displayName"],
        "Friend Fresh Name"
    );
    assert!(events
        .iter()
        .filter(|event| event.name == "realtimeFeedProjection")
        .flat_map(|event| event.payload["upserts"].as_array().unwrap())
        .all(|upsert| upsert["entry"]["type"] == "DisplayName"));

    let fired = runtime
        .runtime()
        .friends
        .wake("usr_friend", "2026-05-15T00:03:00Z")
        .expect("the pending offline finalizes at its deadline");
    runtime.runtime().apply_friend_output(fired);
    let events = runtime.runtime().deps.event_bus.take_events_for_test();
    let feed_projection = events
        .iter()
        .find(|event| event.name == "realtimeFeedProjection")
        .expect("the deadline should emit the Offline Feed projection");
    assert_eq!(
        feed_projection.payload["upserts"].as_array().unwrap().len(),
        1
    );
    assert_eq!(
        feed_projection.payload["upserts"][0]["entry"]["type"],
        "Offline"
    );
    assert_eq!(
        runtime
            .runtime()
            .friend_snapshot()
            .unwrap()
            .friends_by_id
            .get("usr_friend")
            .unwrap()
            .display_name,
        "Friend Fresh Name"
    );
    assert!(events.iter().all(|event| {
        event.name != "backendRuntimeTelemetry" || event.payload["kind"] != "gameLogPersisted"
    }));

    let repeated_watermark = runtime.runtime().capture_friend_baseline_watermark()?;
    runtime.runtime().sync_friend_snapshot_with_watermark(
        active_session.clone(),
        repeated_watermark,
        refreshed_friends,
        FriendStatusVerdicts::default(),
    )?;
    let repeated_events = runtime.runtime().deps.event_bus.take_events_for_test();
    assert!(repeated_events
        .iter()
        .all(|event| event.name != "realtimeFeedProjection"));
    let persisted_rows =
        runtime
            .database()
            .feed_rows(vrcx_0_contracts::feed::FeedRowsQueryInput {
                user_id: active_session.user_id,
                owner_user_ids: None,
                mode: vrcx_0_contracts::feed::FeedQueryMode::Lookup,
                search: String::new(),
                filters: vec![vrcx_0_contracts::feed::FeedFilter::Offline],
                vip_list: Vec::new(),
                scoped_user_ids: Vec::new(),
                excluded_user_ids: Vec::new(),
                location_hidden_user_ids: Vec::new(),
                max_entries: 10,
                date_from: String::new(),
                date_to: String::new(),
                cursor: None,
            })?;
    assert_eq!(persisted_rows.len(), 1);
    assert_eq!(persisted_rows[0].r#type.as_deref(), Some("Offline"));
    Ok(())
}

#[test]
fn host_watermark_preserves_pending_created_after_capture() -> Result<()> {
    for (state_bucket, location) in [("online", "wrld_old:123"), ("offline", "offline")] {
        let (_dir, runtime, active_session) =
            runtime_with_active_session(&format!("host-stale-watermark-{state_bucket}"))?;
        runtime.set_task_executor_for_test(DiscardTaskExecutor);
        runtime.sync_friend_baseline(
            &active_session,
            [(
                "usr_friend".to_string(),
                FriendBaselineEntry {
                    record: FriendRecord {
                        id: "usr_friend".to_string(),
                        display_name: "Friend".into(),
                        ..FriendRecord::default()
                    },
                    presence: FriendBaselinePresence {
                        state: "online".into(),
                        location: "wrld_old:123".to_string(),
                        ..FriendBaselinePresence::default()
                    },
                },
            )]
            .into_iter()
            .collect(),
        )?;
        let stale_watermark = runtime.runtime().capture_friend_baseline_watermark()?;
        let RealtimeFriendApplyResult::Output(pending_output) = runtime
            .runtime()
            .friends
            .apply_ws_message(&RealtimeWsMessagePayload {
                json: json!({
                    "type": "friend-offline",
                    "content": { "userId": "usr_friend" }
                }),
                raw: "{}".into(),
                received_at: "2026-05-15T00:00:00Z".into(),
            })
        else {
            panic!("friend-offline should produce an output");
        };
        assert!(
            pending_output.wake.is_some(),
            "friend-offline should schedule a timer"
        );
        runtime.runtime().apply_friend_output(*pending_output);
        runtime.runtime().deps.event_bus.take_events_for_test();

        runtime.runtime().sync_friend_snapshot_with_watermark(
            active_session.clone(),
            stale_watermark,
            [(
                "usr_friend".to_string(),
                FriendBaselineEntry {
                    record: FriendRecord {
                        id: "usr_friend".to_string(),
                        display_name: "Friend".into(),
                        ..FriendRecord::default()
                    },
                    presence: FriendBaselinePresence {
                        state: state_bucket.into(),
                        location: location.to_string(),
                        ..FriendBaselinePresence::default()
                    },
                },
            )]
            .into_iter()
            .collect(),
            FriendStatusVerdicts::default(),
        )?;

        let snapshot = runtime.runtime().friend_snapshot().unwrap();
        let view = &snapshot.presence_by_id["usr_friend"].view;
        assert_eq!(view.section().as_str(), "online");
        assert!(matches!(view, PresenceView::PendingOffline { .. }));
        assert!(runtime
            .runtime()
            .deps
            .event_bus
            .take_events_for_test()
            .iter()
            .all(|event| event.name != "realtimeFriendProjection"));
        let fired = runtime
            .runtime()
            .friends
            .wake("usr_friend", "2026-05-15T00:03:00Z")
            .expect("the original pending timer should remain active");
        assert_eq!(
            fired.persistence.feed_entries[0].to_json()["type"],
            "Offline"
        );
    }
    Ok(())
}

#[test]
fn host_watermark_preserves_online_cancellation_after_capture() -> Result<()> {
    let (_dir, runtime, active_session) =
        runtime_with_active_session("host-online-cancel-watermark")?;
    runtime.set_task_executor_for_test(DiscardTaskExecutor);
    runtime.sync_friend_baseline(
        &active_session,
        [(
            "usr_friend".to_string(),
            FriendBaselineEntry {
                record: FriendRecord {
                    id: "usr_friend".to_string(),
                    display_name: "Friend".into(),
                    ..FriendRecord::default()
                },
                presence: FriendBaselinePresence {
                    state: "online".into(),
                    location: "wrld_old:123".to_string(),
                    ..FriendBaselinePresence::default()
                },
            },
        )]
        .into_iter()
        .collect(),
    )?;
    let RealtimeFriendApplyResult::Output(pending_output) = runtime
        .runtime()
        .friends
        .apply_ws_message(&RealtimeWsMessagePayload {
            json: json!({
                "type": "friend-offline",
                "content": { "userId": "usr_friend" }
            }),
            raw: "{}".into(),
            received_at: "2026-05-15T00:00:00Z".into(),
        })
    else {
        panic!("friend-offline should produce an output");
    };
    assert!(
        pending_output.wake.is_some(),
        "friend-offline should schedule a timer"
    );
    runtime.runtime().apply_friend_output(*pending_output);
    let stale_watermark = runtime.runtime().capture_friend_baseline_watermark()?;
    let active = runtime
        .runtime()
        .state
        .lock()
        .unwrap()
        .connection
        .active_context
        .clone()
        .unwrap();
    runtime.runtime().handle_friend_ws_message(
        active.generation,
        active.session_generation,
        &active.session,
        &RealtimeWsMessagePayload {
            json: json!({
                "type": "friend-online",
                "content": {
                    "userId": "usr_friend",
                    "location": "wrld_new:456",
                    "user": {
                        "id": "usr_friend",
                        "displayName": "Friend",
                        "location": "wrld_new:456"
                    }
                }
            }),
            raw: "{}".into(),
            received_at: "2026-05-15T00:00:01Z".into(),
        },
    );
    runtime.runtime().deps.event_bus.take_events_for_test();

    let outcome = runtime.runtime().sync_friend_snapshot_with_watermark(
        active_session.clone(),
        stale_watermark,
        [(
            "usr_friend".to_string(),
            FriendBaselineEntry {
                record: FriendRecord {
                    id: "usr_friend".to_string(),
                    display_name: "Friend".into(),
                    ..FriendRecord::default()
                },
                presence: FriendBaselinePresence {
                    state: "offline".into(),
                    location: "offline".to_string(),
                    ..FriendBaselinePresence::default()
                },
            },
        )]
        .into_iter()
        .collect(),
        FriendStatusVerdicts::default(),
    )?;

    let snapshot = outcome.snapshot.expect("canonical friend snapshot");
    let view = &snapshot.presence_by_id["usr_friend"].view;
    assert!(outcome.result.accepted);
    assert_eq!(view.section().as_str(), "online");
    assert_eq!(
        view.place().expect("online place").location.tag,
        "wrld_new:456"
    );
    assert!(!matches!(view, PresenceView::PendingOffline { .. }));
    assert!(runtime
        .runtime()
        .deps
        .event_bus
        .take_events_for_test()
        .iter()
        .all(|event| event.name != "realtimeFriendProjection"));
    assert!(runtime
        .runtime()
        .friends
        .wake("usr_friend", "2026-05-15T00:03:00Z")
        .is_none());
    Ok(())
}

#[test]
fn causal_sync_returns_canonical_snapshot_after_newer_friend_delete() -> Result<()> {
    let (_dir, runtime, active_session) =
        runtime_with_active_session("canonical-after-friend-delete")?;
    let stale_friend = FriendBaselineEntry {
        record: FriendRecord {
            id: "usr_friend".to_string(),
            display_name: "Friend".into(),
            ..FriendRecord::default()
        },
        presence: FriendBaselinePresence {
            state: "online".into(),
            location: "wrld_old:123".to_string(),
            ..FriendBaselinePresence::default()
        },
    };
    runtime.sync_friend_baseline(
        &active_session,
        [("usr_friend".to_string(), stale_friend.clone())]
            .into_iter()
            .collect(),
    )?;
    runtime
        .database()
        .config
        .set_bool("friendLogInit_usr_self", true)?;
    write_realtime_batch(
        runtime.database(),
        &OwnerId::new(active_session.user_id.clone()),
        &RealtimePersistenceBatch {
            friend_log_upserts: vec![vrcx_0_contracts::realtime::FriendLogUpsert {
                target_user_id: "usr_friend".into(),
                display_name: "Friend".into(),
                trust_level: "Visitor".into(),
                friend_number: 1,
                created_at: "2026-05-15T00:00:00Z".into(),
                force_history: false,
                avatar_url: String::new(),
                profile_json: None,
            }],
            ..RealtimePersistenceBatch::default()
        },
    )?;
    let stale_watermark = runtime.runtime().capture_friend_baseline_watermark()?;
    let active = runtime
        .runtime()
        .state
        .lock()
        .unwrap()
        .connection
        .active_context
        .clone()
        .unwrap();
    runtime.runtime().handle_friend_ws_message(
        active.generation,
        active.session_generation,
        &active.session,
        &RealtimeWsMessagePayload {
            json: json!({
                "type": "friend-delete",
                "content": { "userId": "usr_friend" }
            }),
            raw: "{}".into(),
            received_at: "2026-05-15T00:00:01Z".into(),
        },
    );
    runtime.runtime().deps.event_bus.take_events_for_test();

    let outcome = runtime.runtime().sync_friend_snapshot_with_watermark(
        active_session.clone(),
        stale_watermark,
        [("usr_friend".to_string(), stale_friend)]
            .into_iter()
            .collect(),
        FriendStatusVerdicts::default(),
    )?;

    assert!(outcome.result.accepted);
    assert!(!outcome.friend_log_changed);
    assert!(!outcome
        .snapshot
        .expect("canonical friend snapshot")
        .friends_by_id
        .contains_key("usr_friend"));
    assert!(runtime
        .database()
        .friend_log_current_list(&active_session.user_id)?
        .is_empty());
    assert!(runtime
        .runtime()
        .deps
        .event_bus
        .take_events_for_test()
        .iter()
        .all(|event| event.name != "realtimeFriendProjection"));
    Ok(())
}

#[test]
fn causal_watermark_rejects_baseline_after_local_friend_log_mutation() -> Result<()> {
    let (_dir, runtime, active_session) =
        runtime_with_active_session("local-friend-log-watermark")?;
    let friend = FriendBaselineEntry {
        record: FriendRecord {
            id: "usr_friend".to_string(),
            display_name: "Friend".into(),
            ..FriendRecord::default()
        },
        presence: FriendBaselinePresence {
            state: "online".into(),
            ..FriendBaselinePresence::default()
        },
    };
    runtime.sync_friend_baseline(
        &active_session,
        [("usr_friend".to_string(), friend.clone())]
            .into_iter()
            .collect(),
    )?;
    write_realtime_batch(
        runtime.database(),
        &OwnerId::new(active_session.user_id.clone()),
        &RealtimePersistenceBatch {
            friend_log_upserts: vec![vrcx_0_contracts::realtime::FriendLogUpsert {
                target_user_id: "usr_friend".into(),
                display_name: "Friend".into(),
                trust_level: "Visitor".into(),
                friend_number: 1,
                created_at: "2026-05-15T00:00:00Z".into(),
                force_history: false,
                avatar_url: String::new(),
                profile_json: None,
            }],
            ..RealtimePersistenceBatch::default()
        },
    )?;
    let stale_watermark = runtime.runtime().capture_friend_baseline_watermark()?;
    runtime.runtime().run_friend_log_current_mutation(|| {
        runtime.database().friend_log_delete_current(
            &active_session.user_id,
            vec!["usr_friend".into()],
            Default::default(),
        )
    })?;

    let outcome = runtime.runtime().sync_friend_snapshot_with_watermark(
        active_session.clone(),
        stale_watermark,
        [("usr_friend".to_string(), friend)].into_iter().collect(),
        FriendStatusVerdicts::default(),
    )?;

    assert!(!outcome.result.accepted);
    assert!(outcome.snapshot.is_none());
    assert!(runtime
        .database()
        .friend_log_current_list(&active_session.user_id)?
        .is_empty());
    Ok(())
}

fn seed_numbered_friend_log_with_unfriended_top_number(
    runtime: &TestRealtimeHostRuntime,
) -> Result<()> {
    runtime
        .database()
        .config
        .set_bool("friendLogInit_usr_self", true)?;
    let upsert = |target_user_id: &str, friend_number| FriendLogUpsert {
        target_user_id: target_user_id.into(),
        display_name: "Friend".into(),
        trust_level: "Known".into(),
        friend_number,
        created_at: "2026-05-15T00:00:00Z".into(),
        force_history: false,
        avatar_url: String::new(),
        profile_json: None,
    };
    write_realtime_batch(
        runtime.database(),
        &OwnerId::new("usr_self"),
        &RealtimePersistenceBatch {
            friend_log_upserts: vec![upsert("usr_old", 3), upsert("usr_gone", 9)],
            ..RealtimePersistenceBatch::default()
        },
    )?;
    write_realtime_batch(
        runtime.database(),
        &OwnerId::new("usr_self"),
        &RealtimePersistenceBatch {
            friend_log_deletes: vec![vrcx_0_contracts::realtime::FriendLogDelete {
                target_user_id: "usr_gone".into(),
                created_at: "2026-05-16T00:00:00Z".into(),
            }],
            ..RealtimePersistenceBatch::default()
        },
    )?;
    Ok(())
}

fn api_ordered_friend(user_id: &str, api_order_number: i64) -> FriendBaselineEntry {
    FriendBaselineEntry {
        record: FriendRecord {
            id: user_id.into(),
            display_name: "Friend".into(),
            extra: [
                ("$trustLevel".into(), json!("Known")),
                ("$friendNumber".into(), json!(api_order_number)),
            ]
            .into_iter()
            .collect(),
            ..FriendRecord::default()
        },
        ..FriendBaselineEntry::default()
    }
}

fn roster_friend_number(runtime: &TestRealtimeHostRuntime, user_id: &str) -> Option<i64> {
    runtime
        .runtime()
        .friend_snapshot()?
        .friends_by_id
        .get(user_id)?
        .extra
        .get("$friendNumber")?
        .as_i64()
}

#[test]
fn baseline_shows_persisted_friend_numbers_instead_of_api_order() -> Result<()> {
    let (_dir, runtime, active_session) = runtime_with_active_session("persisted-friend-numbers")?;
    seed_numbered_friend_log_with_unfriended_top_number(&runtime)?;
    let watermark = runtime.runtime().capture_friend_baseline_watermark()?;

    let outcome = runtime.runtime().sync_friend_snapshot_with_watermark(
        active_session.clone(),
        watermark,
        [
            ("usr_old".to_string(), api_ordered_friend("usr_old", 1)),
            ("usr_new".to_string(), api_ordered_friend("usr_new", 2)),
        ]
        .into_iter()
        .collect(),
        verdict("usr_new", true),
    )?;

    let snapshot = outcome.snapshot.expect("canonical friend snapshot");
    assert_eq!(snapshot.friends_by_id["usr_old"].extra["$friendNumber"], 3);
    assert_eq!(snapshot.friends_by_id["usr_new"].extra["$friendNumber"], 10);
    let current = runtime
        .database()
        .friend_log_current_list(&active_session.user_id)?;
    let new_row = current.iter().find(|row| row.user_id == "usr_new").unwrap();
    assert_eq!(new_row.friend_number, 10);
    let projection = runtime
        .take_events_for_test()
        .into_iter()
        .find(|event| event.name == "realtimeFriendProjection")
        .expect("baseline should emit a friend projection");
    let new_patch = projection.payload["patches"]
        .as_array()
        .unwrap()
        .iter()
        .find(|patch| patch["userId"] == "usr_new")
        .expect("new friend patch");
    assert_eq!(new_patch["record"]["$friendNumber"], 10);
    Ok(())
}

#[test]
fn ws_friend_add_shows_the_number_assigned_by_the_friend_log() -> Result<()> {
    let (_dir, runtime, active_session) = runtime_with_active_session("ws-add-friend-number")?;
    seed_numbered_friend_log_with_unfriended_top_number(&runtime)?;
    runtime.sync_friend_baseline(
        &active_session,
        [("usr_old".to_string(), api_ordered_friend("usr_old", 1))]
            .into_iter()
            .collect(),
    )?;
    runtime.take_events_for_test();

    runtime.handle_active_friend_ws_message_for_test(&RealtimeWsMessagePayload {
        json: json!({
            "type": "friend-add",
            "content": {
                "userId": "usr_new",
                "user": { "id": "usr_new", "displayName": "New Friend" }
            }
        }),
        raw: "{}".into(),
        received_at: "2026-05-17T00:00:00Z".into(),
    });

    assert_eq!(roster_friend_number(&runtime, "usr_old"), Some(3));
    assert_eq!(roster_friend_number(&runtime, "usr_new"), Some(10));
    let projection = runtime
        .take_events_for_test()
        .into_iter()
        .find(|event| event.name == "realtimeFriendProjection")
        .expect("friend-add should emit a friend projection");
    assert_eq!(
        projection.payload["patches"][0]["record"]["$friendNumber"],
        10
    );
    Ok(())
}

fn no_verdicts() -> FriendStatusVerdicts {
    FriendStatusVerdicts::default()
}

fn verdict(user_id: &str, is_friend: bool) -> FriendStatusVerdicts {
    HashMap::from([(user_id.to_string(), is_friend)]).into()
}

fn seeded_friend_log(target_user_id: &str) -> Result<TestRealtimeStore> {
    let db = TestRealtimeStore::default();
    db.config.set_bool("friendLogInit_usr_self", true)?;
    write_realtime_batch(
        &db,
        &OwnerId::new("usr_self"),
        &RealtimePersistenceBatch {
            friend_log_upserts: vec![FriendLogUpsert {
                target_user_id: target_user_id.into(),
                display_name: "Friend".into(),
                trust_level: "Known".into(),
                friend_number: 1,
                created_at: "2026-05-15T00:00:00Z".into(),
                force_history: false,
                avatar_url: String::new(),
                profile_json: None,
            }],
            ..RealtimePersistenceBatch::default()
        },
    )?;
    Ok(db)
}

fn friend_log_history_count(
    db: &TestRealtimeStore,
    target_user_id: &str,
    entry_type: &str,
) -> Result<usize> {
    Ok(friend_log_history_query(
        db,
        FriendLogHistoryQueryInput {
            user_id: "usr_self".into(),
            target_user_id: target_user_id.into(),
            types: vec![entry_type.into()],
            ..Default::default()
        },
    )?
    .len())
}

fn roster(user_id: &str) -> HashMap<String, FriendRecord> {
    [(
        user_id.to_string(),
        FriendRecord {
            id: user_id.into(),
            display_name: "Friend".into(),
            extra: [("$trustLevel".into(), json!("Known"))]
                .into_iter()
                .collect(),
            ..FriendRecord::default()
        },
    )]
    .into_iter()
    .collect()
}

fn baseline_entries(
    records: HashMap<String, FriendRecord>,
) -> HashMap<String, FriendBaselineEntry> {
    records
        .into_iter()
        .map(|(user_id, record)| {
            (
                user_id,
                FriendBaselineEntry {
                    record,
                    ..FriendBaselineEntry::default()
                },
            )
        })
        .collect()
}

#[test]
fn relationship_candidates_cover_both_diff_directions_after_init() -> Result<()> {
    let db = seeded_friend_log("usr_dropped")?;
    let mut friends_by_id = roster("usr_new");
    friends_by_id.extend(roster("usr_self"));
    friends_by_id.insert(
        "usr_placeholder".to_string(),
        FriendRecord {
            id: "usr_placeholder".into(),
            extra: [("$profileSource".into(), json!("placeholder"))]
                .into_iter()
                .collect(),
            ..FriendRecord::default()
        },
    );

    let mut candidates = friend_log_relationship_candidates(
        &db,
        &db.config,
        "usr_self",
        &baseline_entries(friends_by_id),
    );
    candidates.sort();

    assert_eq!(candidates, vec!["usr_dropped", "usr_new"]);
    Ok(())
}

#[test]
fn relationship_candidates_stay_empty_before_friend_log_init() -> Result<()> {
    let db = TestRealtimeStore::default();

    assert!(friend_log_relationship_candidates(
        &db,
        &db.config,
        "usr_self",
        &baseline_entries(roster("usr_new"))
    )
    .is_empty());
    Ok(())
}

#[test]
fn reconcile_keeps_roster_dropout_until_friend_status_confirms_it() -> Result<()> {
    let db = Arc::new(seeded_friend_log("usr_friend")?);

    let outcome = reconcile_friend_roster_records(
        db.as_ref(),
        &db.config,
        "usr_self",
        &HashMap::new(),
        None,
        false,
        &no_verdicts(),
    );

    assert!(!outcome.changed);
    assert_eq!(friend_log_current_list(&*db, "usr_self".into())?.len(), 1);
    assert_eq!(friend_log_history_count(&db, "usr_friend", "Unfriend")?, 0);
    Ok(())
}

#[test]
fn reconcile_removes_roster_dropout_confirmed_as_unfriended() -> Result<()> {
    let db = Arc::new(seeded_friend_log("usr_friend")?);

    let outcome = reconcile_friend_roster_records(
        db.as_ref(),
        &db.config,
        "usr_self",
        &HashMap::new(),
        None,
        false,
        &verdict("usr_friend", false),
    );

    assert!(outcome.changed);
    assert!(friend_log_current_list(&*db, "usr_self".into())?.is_empty());
    assert_eq!(friend_log_history_count(&db, "usr_friend", "Unfriend")?, 1);
    Ok(())
}

#[test]
fn reconcile_holds_back_roster_arrival_until_friend_status_confirms_it() -> Result<()> {
    let db = Arc::new(seeded_friend_log("usr_friend")?);
    let mut friends_by_id = roster("usr_friend");
    friends_by_id.extend(roster("usr_new"));

    let outcome = reconcile_friend_roster_records(
        db.as_ref(),
        &db.config,
        "usr_self",
        &friends_by_id,
        None,
        false,
        &no_verdicts(),
    );

    assert!(!outcome.changed);
    assert_eq!(friend_log_current_list(&*db, "usr_self".into())?.len(), 1);
    assert_eq!(friend_log_history_count(&db, "usr_new", "Friend")?, 0);
    Ok(())
}

#[test]
fn reconcile_adds_roster_arrival_confirmed_as_friend() -> Result<()> {
    let db = Arc::new(seeded_friend_log("usr_friend")?);
    let mut friends_by_id = roster("usr_friend");
    friends_by_id.extend(roster("usr_new"));

    let outcome = reconcile_friend_roster_records(
        db.as_ref(),
        &db.config,
        "usr_self",
        &friends_by_id,
        None,
        false,
        &verdict("usr_new", true),
    );

    assert!(outcome.changed);
    assert!(
        outcome.history_changed,
        "confirmed roster arrival writes a Friend history row"
    );
    assert_eq!(friend_log_current_list(&*db, "usr_self".into())?.len(), 2);
    assert_eq!(friend_log_history_count(&db, "usr_new", "Friend")?, 1);
    Ok(())
}

#[test]
fn reconcile_records_display_name_change_for_existing_friend() -> Result<()> {
    let db = Arc::new(TestRealtimeStore::default());
    db.config.set_bool("friendLogInit_usr_self", true)?;
    write_realtime_batch(
        &*db,
        &OwnerId::new("usr_self"),
        &RealtimePersistenceBatch {
            friend_log_upserts: vec![FriendLogUpsert {
                target_user_id: "usr_friend".into(),
                display_name: "Old Name".into(),
                trust_level: "Known".into(),
                friend_number: 1,
                created_at: "2026-05-15T00:00:00Z".into(),
                force_history: false,
                avatar_url: String::new(),
                profile_json: None,
            }],
            ..RealtimePersistenceBatch::default()
        },
    )?;

    let friends_by_id: HashMap<String, FriendRecord> = [(
        "usr_friend".to_string(),
        FriendRecord {
            id: "usr_friend".into(),
            display_name: "New Name".into(),
            ..FriendRecord::default()
        },
    )]
    .into_iter()
    .collect();

    let outcome = reconcile_friend_roster_records(
        db.as_ref(),
        &db.config,
        "usr_self",
        &friends_by_id,
        None,
        false,
        &no_verdicts(),
    );
    assert!(outcome.changed);
    assert!(
        outcome.history_changed,
        "a meaningful rename writes a DisplayName history row"
    );
    assert_eq!(outcome.feed_entries.len(), 1);
    let rename = outcome.feed_entries[0].to_json();
    assert_eq!(rename["type"], "DisplayName");
    assert_eq!(rename["displayName"], "New Name");
    assert_eq!(rename["previousDisplayName"], "Old Name");
    assert_eq!(rename["friendNumber"], 1);
    assert!(
        !reconcile_friend_roster_records(
            db.as_ref(),
            &db.config,
            "usr_self",
            &friends_by_id,
            None,
            false,
            &no_verdicts(),
        )
        .changed
    );

    let current = friend_log_current_list(&*db, "usr_self".into())?;
    assert_eq!(current.len(), 1);
    assert_eq!(current[0].display_name, "New Name");
    assert_eq!(current[0].trust_level, "Known");
    assert_eq!(current[0].friend_number, 1);

    let history = friend_log_history_query(
        &db,
        FriendLogHistoryQueryInput {
            user_id: "usr_self".into(),
            target_user_id: String::new(),
            types: vec!["DisplayName".into()],
            ..Default::default()
        },
    )?;
    assert_eq!(history.len(), 1);
    assert_eq!(history[0].display_name, "New Name");
    assert_eq!(history[0].previous_display_name, "Old Name");
    Ok(())
}

#[test]
fn reconcile_records_profile_only_change_and_keeps_the_roster_snapshot() -> Result<()> {
    let db = Arc::new(TestRealtimeStore::default());
    db.config.set_bool("friendLogInit_usr_self", true)?;
    write_realtime_batch(
        &*db,
        &OwnerId::new("usr_self"),
        &RealtimePersistenceBatch {
            friend_log_upserts: vec![FriendLogUpsert {
                target_user_id: "usr_friend".into(),
                display_name: "Friend".into(),
                trust_level: "Known".into(),
                friend_number: 1,
                created_at: "2026-05-15T00:00:00Z".into(),
                force_history: false,
                avatar_url: String::new(),
                profile_json: None,
            }],
            ..RealtimePersistenceBatch::default()
        },
    )?;

    // 名字 / 信任 / 头像都没变，只有档案字段（横幅 / 签名）不同：
    // 仍然要重写名册行，否则非活跃账号看不到最新档案。
    // 种子 upsert 会写一条 Friend 历史；对账前后历史行数必须不变。
    let history_before = friend_log_history_query(
        &db,
        FriendLogHistoryQueryInput {
            user_id: "usr_self".into(),
            types: Vec::new(),
            ..Default::default()
        },
    )?
    .len();
    let friends_by_id: HashMap<String, FriendRecord> = [(
        "usr_friend".to_string(),
        FriendRecord {
            id: "usr_friend".into(),
            display_name: "Friend".into(),
            status: "join me".into(),
            status_description: "signature".into(),
            extra: [
                ("$trustLevel".into(), json!("Known")),
                (
                    "bannerUrl".into(),
                    json!("https://images.example/banner.png"),
                ),
            ]
            .into_iter()
            .collect(),
            ..FriendRecord::default()
        },
    )]
    .into_iter()
    .collect();

    let outcome = reconcile_friend_roster_records(
        db.as_ref(),
        &db.config,
        "usr_self",
        &friends_by_id,
        None,
        false,
        &no_verdicts(),
    );
    assert!(outcome.changed);
    assert!(
        !outcome.history_changed,
        "profile-only roster rewrites must not look like friend-log history"
    );
    assert!(outcome.feed_entries.is_empty(), "档案变化不产生动态");

    let current = friend_log_current_list(&*db, "usr_self".into())?;
    assert_eq!(current.len(), 1);
    let profile: serde_json::Value =
        serde_json::from_str(current[0].profile_json.as_deref().expect("profile json")).unwrap();
    assert_eq!(profile["status"], json!("join me"));
    assert_eq!(profile["statusDescription"], json!("signature"));
    assert_eq!(
        profile["bannerUrl"],
        json!("https://images.example/banner.png")
    );
    // 档案-only 对账不写历史行，好友日志页没有任何新增。
    assert_eq!(
        friend_log_history_query(
            &db,
            FriendLogHistoryQueryInput {
                user_id: "usr_self".into(),
                types: Vec::new(),
                ..Default::default()
            },
        )?
        .len(),
        history_before
    );

    // 同一份档案再次对账不再写库（避免每轮全量名册都刷一遍）。
    assert!(
        !reconcile_friend_roster_records(
            db.as_ref(),
            &db.config,
            "usr_self",
            &friends_by_id,
            None,
            false,
            &no_verdicts(),
        )
        .changed
    );
    Ok(())
}

#[test]
fn init_roster_records_persist_the_profile_snapshot() -> Result<()> {
    let db = Arc::new(TestRealtimeStore::default());
    // 未初始化：走 replace 全量重建路径。
    let friends_by_id: HashMap<String, FriendRecord> = [(
        "usr_friend".to_string(),
        FriendRecord {
            id: "usr_friend".into(),
            display_name: "Friend".into(),
            status: "active".into(),
            status_description: "signature".into(),
            extra: [
                ("$trustLevel".into(), json!("Known")),
                ("iconFrame".into(), json!("invt_frame")),
            ]
            .into_iter()
            .collect(),
            ..FriendRecord::default()
        },
    )]
    .into_iter()
    .collect();

    let outcome = reconcile_friend_roster_records(
        db.as_ref(),
        &db.config,
        "usr_self",
        &friends_by_id,
        None,
        false,
        &no_verdicts(),
    );
    assert!(outcome.changed);
    assert!(
        !outcome.history_changed,
        "first-time replace seeds profiles without writing history"
    );

    let current = friend_log_current_list(&*db, "usr_self".into())?;
    assert_eq!(current.len(), 1);
    let profile: serde_json::Value =
        serde_json::from_str(current[0].profile_json.as_deref().expect("profile json")).unwrap();
    assert_eq!(profile["status"], json!("active"));
    assert_eq!(profile["statusDescription"], json!("signature"));
    assert_eq!(profile["iconFrame"], json!("invt_frame"));
    Ok(())
}

#[test]
fn reconcile_records_and_projects_trust_only_change_once() -> Result<()> {
    let db = Arc::new(TestRealtimeStore::default());
    db.config.set_bool("friendLogInit_usr_self", true)?;
    write_realtime_batch(
        &*db,
        &OwnerId::new("usr_self"),
        &RealtimePersistenceBatch {
            friend_log_upserts: vec![FriendLogUpsert {
                target_user_id: "usr_friend".into(),
                display_name: "Friend".into(),
                trust_level: "Known User".into(),
                friend_number: 7,
                created_at: "2026-05-15T00:00:00Z".into(),
                force_history: false,
                avatar_url: String::new(),
                profile_json: None,
            }],
            ..RealtimePersistenceBatch::default()
        },
    )?;
    let friends_by_id = [(
        "usr_friend".to_string(),
        FriendRecord {
            id: "usr_friend".into(),
            display_name: "Friend".into(),
            extra: [("$trustLevel".into(), json!("Trusted User"))]
                .into_iter()
                .collect(),
            ..FriendRecord::default()
        },
    )]
    .into_iter()
    .collect();

    let outcome = reconcile_friend_roster_records(
        db.as_ref(),
        &db.config,
        "usr_self",
        &friends_by_id,
        None,
        false,
        &no_verdicts(),
    );
    assert!(outcome.changed);
    assert!(
        outcome.history_changed,
        "a trust-level change writes a TrustLevel history row"
    );
    assert_eq!(outcome.feed_entries.len(), 1);
    assert_eq!(outcome.feed_entries[0].to_json()["type"], "TrustLevel");
    assert_eq!(
        outcome.feed_entries[0].to_json()["trustLevel"],
        "Trusted User"
    );
    assert_eq!(
        outcome.feed_entries[0].to_json()["previousTrustLevel"],
        "Known User"
    );
    assert_eq!(outcome.feed_entries[0].to_json()["friendNumber"], 7);
    assert!(
        !reconcile_friend_roster_records(
            db.as_ref(),
            &db.config,
            "usr_self",
            &friends_by_id,
            None,
            false,
            &no_verdicts(),
        )
        .changed
    );

    let current = friend_log_current_list(&*db, "usr_self".into())?;
    assert_eq!(current[0].trust_level, "Trusted User");
    let history = friend_log_history_query(
        &db,
        FriendLogHistoryQueryInput {
            user_id: "usr_self".into(),
            target_user_id: "usr_friend".into(),
            types: vec!["TrustLevel".into()],
            ..Default::default()
        },
    )?;
    assert_eq!(history.len(), 1);
    assert_eq!(history[0].trust_level, "Trusted User");
    assert_eq!(history[0].previous_trust_level, "Known User");
    Ok(())
}

#[test]
fn reconcile_skips_placeholder_records() -> Result<()> {
    let db = Arc::new(TestRealtimeStore::default());
    db.config.set_bool("friendLogInit_usr_self", true)?;
    write_realtime_batch(
        &*db,
        &OwnerId::new("usr_self"),
        &RealtimePersistenceBatch {
            friend_log_upserts: vec![FriendLogUpsert {
                target_user_id: "usr_friend".into(),
                display_name: "Friend".into(),
                trust_level: "Trusted User".into(),
                friend_number: 7,
                created_at: "2026-05-15T00:00:00Z".into(),
                force_history: false,
                avatar_url: String::new(),
                profile_json: None,
            }],
            ..RealtimePersistenceBatch::default()
        },
    )?;
    let friends_by_id = [(
        "usr_friend".to_string(),
        FriendRecord {
            id: "usr_friend".into(),
            display_name: "usr_friend".into(),
            extra: [
                ("$trustLevel".into(), json!("Visitor")),
                ("$profileSource".into(), json!("placeholder")),
            ]
            .into_iter()
            .collect(),
            ..FriendRecord::default()
        },
    )]
    .into_iter()
    .collect();

    let outcome = reconcile_friend_roster_records(
        db.as_ref(),
        &db.config,
        "usr_self",
        &friends_by_id,
        None,
        false,
        &no_verdicts(),
    );

    assert!(!outcome.changed);
    assert!(outcome.feed_entries.is_empty());
    let current = friend_log_current_list(&*db, "usr_self".into())?;
    assert_eq!(current[0].trust_level, "Trusted User");
    let history = friend_log_history_query(
        &db,
        FriendLogHistoryQueryInput {
            user_id: "usr_self".into(),
            target_user_id: "usr_friend".into(),
            types: vec!["TrustLevel".into()],
            ..Default::default()
        },
    )?;
    assert!(history.is_empty());
    Ok(())
}

#[test]
fn init_seeds_placeholder_without_trust_and_reconcile_fills_it_silently() -> Result<()> {
    let db = Arc::new(TestRealtimeStore::default());
    let placeholder_roster: HashMap<String, FriendRecord> = [(
        "usr_friend".to_string(),
        FriendRecord {
            id: "usr_friend".into(),
            display_name: "Friend".into(),
            extra: [
                ("$trustLevel".into(), json!("Visitor")),
                ("$profileSource".into(), json!("placeholder")),
            ]
            .into_iter()
            .collect(),
            ..FriendRecord::default()
        },
    )]
    .into_iter()
    .collect();

    assert!(
        reconcile_friend_roster_records(
            db.as_ref(),
            &db.config,
            "usr_self",
            &placeholder_roster,
            None,
            false,
            &no_verdicts(),
        )
        .changed
    );
    let current = friend_log_current_list(&*db, "usr_self".into())?;
    assert_eq!(current[0].trust_level, "");

    let fetched_roster: HashMap<String, FriendRecord> = [(
        "usr_friend".to_string(),
        FriendRecord {
            id: "usr_friend".into(),
            display_name: "Friend".into(),
            extra: [("$trustLevel".into(), json!("Trusted User"))]
                .into_iter()
                .collect(),
            ..FriendRecord::default()
        },
    )]
    .into_iter()
    .collect();

    let outcome = reconcile_friend_roster_records(
        db.as_ref(),
        &db.config,
        "usr_self",
        &fetched_roster,
        None,
        false,
        &no_verdicts(),
    );
    assert!(outcome.changed);
    assert!(
        !outcome.history_changed,
        "filling a placeholder's trust silently is a roster-only change"
    );
    assert!(outcome.feed_entries.is_empty());
    let current = friend_log_current_list(&*db, "usr_self".into())?;
    assert_eq!(current[0].trust_level, "Trusted User");
    let history = friend_log_history_query(
        &db,
        FriendLogHistoryQueryInput {
            user_id: "usr_self".into(),
            target_user_id: "usr_friend".into(),
            types: vec![],
            ..Default::default()
        },
    )?;
    assert!(history.is_empty());
    Ok(())
}

#[test]
fn reconcile_updates_legacy_equivalent_trust_without_history_or_feed() -> Result<()> {
    let db = Arc::new(TestRealtimeStore::default());
    db.config.set_bool("friendLogInit_usr_self", true)?;
    write_realtime_batch(
        &*db,
        &OwnerId::new("usr_self"),
        &RealtimePersistenceBatch {
            friend_log_upserts: vec![FriendLogUpsert {
                target_user_id: "usr_friend".into(),
                display_name: "Friend".into(),
                trust_level: "Veteran User".into(),
                friend_number: 7,
                created_at: "2026-05-15T00:00:00Z".into(),
                force_history: false,
                avatar_url: String::new(),
                profile_json: None,
            }],
            ..RealtimePersistenceBatch::default()
        },
    )?;
    let friends_by_id = [(
        "usr_friend".to_string(),
        FriendRecord {
            id: "usr_friend".into(),
            display_name: "Friend".into(),
            extra: [("$trustLevel".into(), json!("Trusted User"))]
                .into_iter()
                .collect(),
            ..FriendRecord::default()
        },
    )]
    .into_iter()
    .collect();

    let outcome = reconcile_friend_roster_records(
        db.as_ref(),
        &db.config,
        "usr_self",
        &friends_by_id,
        None,
        false,
        &no_verdicts(),
    );

    assert!(outcome.changed);
    assert!(
        !outcome.history_changed,
        "legacy-equivalent trust updates rewrite the roster without history"
    );
    assert!(outcome.feed_entries.is_empty());
    let current = friend_log_current_list(&*db, "usr_self".into())?;
    assert_eq!(current[0].trust_level, "Trusted User");
    let history = friend_log_history_query(
        &db,
        FriendLogHistoryQueryInput {
            user_id: "usr_self".into(),
            target_user_id: "usr_friend".into(),
            types: vec!["TrustLevel".into()],
            ..Default::default()
        },
    )?;
    assert!(history.is_empty());
    Ok(())
}

#[test]
fn first_time_baseline_init_fills_current_roster_without_history_or_feed() -> Result<()> {
    let db = Arc::new(TestRealtimeStore::default());
    let friends_by_id: HashMap<String, FriendRecord> = [
        (
            "usr_a_friend".to_string(),
            FriendRecord {
                id: "usr_a_friend".into(),
                display_name: "A Friend".into(),
                extra: [("$trustLevel".into(), json!("Trusted User"))]
                    .into_iter()
                    .collect(),
                ..FriendRecord::default()
            },
        ),
        (
            "usr_b_friend".to_string(),
            FriendRecord {
                id: "usr_b_friend".into(),
                display_name: "B Friend".into(),
                ..FriendRecord::default()
            },
        ),
    ]
    .into_iter()
    .collect();

    assert!(!db.config.get_bool("friendLogInit_usr_self", false)?);

    let roster_order = ["usr_b_friend".to_string(), "usr_a_friend".to_string()];
    let outcome = reconcile_friend_roster_records(
        db.as_ref(),
        &db.config,
        "usr_self",
        &friends_by_id,
        Some(&roster_order),
        false,
        &no_verdicts(),
    );

    assert!(outcome.changed);
    assert!(
        !outcome.history_changed,
        "first-time initialization rebuilds the roster without writing history"
    );
    assert!(outcome.feed_entries.is_empty());
    assert!(friend_log_history_query(
        &db,
        FriendLogHistoryQueryInput {
            user_id: "usr_self".into(),
            target_user_id: String::new(),
            types: Vec::new(),
            ..Default::default()
        },
    )?
    .is_empty());

    let current = friend_log_current_list(&*db, "usr_self".into())?;
    assert_eq!(current.len(), 2);
    assert_eq!(current[0].user_id, "usr_b_friend");
    assert_eq!(current[0].friend_number, 1);
    assert_eq!(current[1].user_id, "usr_a_friend");
    assert_eq!(current[1].friend_number, 2);
    assert_eq!(current[1].trust_level, "Trusted User");
    assert!(db.config.get_bool("friendLogInit_usr_self", false)?);
    Ok(())
}

#[test]
fn first_time_baseline_init_failure_leaves_flag_unset_for_retry() -> Result<()> {
    let db = Arc::new(TestRealtimeStore::default());
    let friends_by_id: HashMap<String, FriendRecord> = [(
        "usr_friend".to_string(),
        FriendRecord {
            id: "usr_friend".into(),
            display_name: "Friend".into(),
            ..FriendRecord::default()
        },
    )]
    .into_iter()
    .collect();

    let failed_outcome = reconcile_friend_roster_records(
        db.as_ref(),
        &db.config,
        "usr!self",
        &friends_by_id,
        None,
        false,
        &no_verdicts(),
    );
    assert!(!failed_outcome.changed);
    assert!(!db.config.get_bool("friendLogInit_usr!self", false)?);

    let retried_outcome = reconcile_friend_roster_records(
        db.as_ref(),
        &db.config,
        "usr_self",
        &friends_by_id,
        None,
        false,
        &no_verdicts(),
    );
    assert!(retried_outcome.changed);
    assert!(db.config.get_bool("friendLogInit_usr_self", false)?);
    let current = friend_log_current_list(&*db, "usr_self".into())?;
    assert_eq!(current.len(), 1);
    Ok(())
}

#[test]
fn first_time_init_treats_friend_accepted_during_init_window_as_preexisting() -> Result<()> {
    let db = Arc::new(TestRealtimeStore::default());
    let friends_by_id: HashMap<String, FriendRecord> = [
        (
            "usr_established".to_string(),
            FriendRecord {
                id: "usr_established".into(),
                display_name: "Established".into(),
                ..FriendRecord::default()
            },
        ),
        (
            "usr_just_accepted".to_string(),
            FriendRecord {
                id: "usr_just_accepted".into(),
                display_name: "JustAccepted".into(),
                ..FriendRecord::default()
            },
        ),
    ]
    .into_iter()
    .collect();

    let outcome = reconcile_friend_roster_records(
        db.as_ref(),
        &db.config,
        "usr_self",
        &friends_by_id,
        None,
        false,
        &no_verdicts(),
    );

    assert!(outcome.changed);
    assert!(
        !outcome.history_changed,
        "friends accepted during the init window are treated as preexisting"
    );
    assert!(outcome.feed_entries.is_empty());
    let history = friend_log_history_query(
        &db,
        FriendLogHistoryQueryInput {
            user_id: "usr_self".into(),
            target_user_id: "usr_just_accepted".into(),
            types: vec!["Friend".into()],
            ..Default::default()
        },
    )?;
    assert!(history.is_empty());
    let current = friend_log_current_list(&*db, "usr_self".into())?;
    assert_eq!(current.len(), 2);
    Ok(())
}

#[test]
fn legacy_unprefixed_init_key_prevents_first_time_renumbering() -> Result<()> {
    let db = Arc::new(TestRealtimeStore::default());
    // 老 VRCX 库迁来的键没有 `VRCX_` 前缀：`config:friendloginit_*`，而规范键
    // `friendLogInit_*`（`config:vrcx_friendloginit_*`）不存在。
    db.config.set_bool("config:friendloginit_usr_self", true)?;
    assert!(!db.config.get_bool("friendLogInit_usr_self", false)?);
    seed_friend_numbers(&db, &[("usr_a", "A", 30), ("usr_b", "B", 98)])?;

    let friends_by_id = friend_records(&[("usr_a", "A"), ("usr_b", "B")]);
    // 官方好友序与库内序号顺序故意不同：初始化若被误判就会重排成 1..N。
    let roster_order = ["usr_b".to_string(), "usr_a".to_string()];
    let outcome = reconcile_friend_roster_records(
        db.as_ref(),
        &db.config,
        "usr_self",
        &friends_by_id,
        Some(&roster_order),
        false,
        &no_verdicts(),
    );

    assert!(
        !outcome.changed,
        "legacy init flag means the roster is already initialized: no rebuild"
    );
    // 规范键没有被写成 true：走的是对账路径，不是首次初始化。
    assert!(!db.config.get_bool("friendLogInit_usr_self", false)?);
    assert_friend_numbers(&db, &[("usr_a", 30), ("usr_b", 98)]);
    Ok(())
}

#[test]
fn first_time_init_keeps_stored_friend_numbers_and_numbers_only_new_friends() -> Result<()> {
    let db = Arc::new(TestRealtimeStore::default());
    // 老库名册的序号有洞；没有任何 friendLogInit 键 → 真正的首次初始化。
    seed_friend_numbers(&db, &[("usr_a", "A", 30), ("usr_b", "B", 98)])?;
    assert!(!db.config.get_bool("friendLogInit_usr_self", false)?);

    let friends_by_id = friend_records(&[
        ("usr_z_new", "Z New"),
        ("usr_b", "B"),
        ("usr_a", "A"),
        ("usr_a_new", "A New"),
    ]);
    // 官方好友序（`currentUser.friends`）决定新行分配顺序：z_new 在 a_new 前。
    let roster_order = [
        "usr_z_new".to_string(),
        "usr_b".to_string(),
        "usr_a".to_string(),
        "usr_a_new".to_string(),
    ];
    let outcome = reconcile_friend_roster_records(
        db.as_ref(),
        &db.config,
        "usr_self",
        &friends_by_id,
        Some(&roster_order),
        false,
        &no_verdicts(),
    );

    assert!(outcome.changed);
    assert!(db.config.get_bool("friendLogInit_usr_self", false)?);
    // 已有行保号；新行从 MAX(current, history)+1 起按官方序追加——
    // 不是 1..N，也不是 user_id 字典序（否则 usr_a_new 会排在 usr_z_new 前）。
    assert_friend_numbers(
        &db,
        &[
            ("usr_a", 30),
            ("usr_b", 98),
            ("usr_z_new", 99),
            ("usr_a_new", 100),
        ],
    );
    Ok(())
}

#[test]
fn realtime_upsert_cannot_rewrite_a_persisted_friend_number() -> Result<()> {
    let db = Arc::new(TestRealtimeStore::default());
    seed_friend_numbers(&db, &[("usr_a", "A", 30)])?;

    // 实时投影 / WS 事件带着内存临时序号进来（这里模拟成 3）：库内值优先。
    write_realtime_batch(
        db.as_ref(),
        &OwnerId::new("usr_self"),
        &RealtimePersistenceBatch {
            friend_log_upserts: vec![friend_log_upsert_record("usr_a", "A", 3)],
            ..RealtimePersistenceBatch::default()
        },
    )?;

    assert_friend_numbers(&db, &[("usr_a", 30)]);
    Ok(())
}

fn friend_log_upsert_record(
    user_id: &str,
    display_name: &str,
    friend_number: i64,
) -> FriendLogUpsert {
    FriendLogUpsert {
        target_user_id: user_id.into(),
        display_name: display_name.into(),
        trust_level: "Known User".into(),
        friend_number,
        created_at: "2026-06-01T00:00:00Z".into(),
        avatar_url: String::new(),
        profile_json: None,
        force_history: false,
    }
}

fn seed_friend_numbers(db: &TestRealtimeStore, friends: &[(&str, &str, i64)]) -> Result<()> {
    write_realtime_batch(
        db,
        &OwnerId::new("usr_self"),
        &RealtimePersistenceBatch {
            friend_log_upserts: friends
                .iter()
                .map(|(user_id, display_name, friend_number)| {
                    friend_log_upsert_record(user_id, display_name, *friend_number)
                })
                .collect(),
            ..RealtimePersistenceBatch::default()
        },
    )?;
    Ok(())
}

fn friend_records(friends: &[(&str, &str)]) -> HashMap<String, FriendRecord> {
    friends
        .iter()
        .map(|(user_id, display_name)| {
            (
                user_id.to_string(),
                FriendRecord {
                    id: (*user_id).into(),
                    display_name: (*display_name).into(),
                    extra: [(
                        vrcx_0_core::derived_keys::TRUST_LEVEL.to_string(),
                        json!("Known User"),
                    )]
                    .into_iter()
                    .collect(),
                    ..FriendRecord::default()
                },
            )
        })
        .collect()
}

fn assert_friend_numbers(db: &TestRealtimeStore, expected: &[(&str, i64)]) {
    let rows = friend_log_current_list(db, "usr_self".into()).expect("friend log rows");
    for (user_id, friend_number) in expected {
        let row = rows
            .iter()
            .find(|row| row.user_id == *user_id)
            .unwrap_or_else(|| panic!("missing roster row {user_id}"));
        assert_eq!(
            row.friend_number, *friend_number,
            "unexpected friend number for {user_id}"
        );
    }
}

#[test]
fn active_baseline_trust_change_fans_out_after_atomic_persistence() -> Result<()> {
    let (_dir, runtime, active_session) = runtime_with_active_session("active-baseline-trust")?;
    runtime
        .runtime()
        .deps
        .config
        .set_bool("friendLogInit_usr_self", true)?;
    write_realtime_batch(
        runtime.runtime().deps.store.as_ref(),
        &OwnerId::new("usr_self"),
        &RealtimePersistenceBatch {
            friend_log_upserts: vec![FriendLogUpsert {
                target_user_id: "usr_friend".into(),
                display_name: "Friend".into(),
                trust_level: "Known User".into(),
                friend_number: 7,
                created_at: "2026-05-15T00:00:00Z".into(),
                force_history: false,
                avatar_url: String::new(),
                profile_json: None,
            }],
            ..RealtimePersistenceBatch::default()
        },
    )?;
    let watermark = runtime.runtime().capture_friend_baseline_watermark()?;
    let friend = FriendBaselineEntry {
        record: FriendRecord {
            id: "usr_friend".into(),
            display_name: "Friend".into(),
            extra: [("$trustLevel".into(), json!("Trusted User"))]
                .into_iter()
                .collect(),
            ..FriendRecord::default()
        },
        presence: FriendBaselinePresence {
            state: "online".into(),
            ..FriendBaselinePresence::default()
        },
    };

    let outcome = runtime.runtime().sync_friend_snapshot_with_watermark(
        active_session.clone(),
        watermark,
        [("usr_friend".to_string(), friend)].into_iter().collect(),
        FriendStatusVerdicts::default(),
    )?;

    assert!(outcome.friend_log_changed);
    let events = runtime.runtime().deps.event_bus.take_events_for_test();
    let trust_entries = events
        .iter()
        .filter(|event| event.name == "realtimeFeedProjection")
        .flat_map(|event| event.payload["upserts"].as_array().into_iter().flatten())
        .map(|upsert| &upsert["entry"])
        .filter(|entry| entry["type"] == "TrustLevel")
        .collect::<Vec<_>>();
    assert_eq!(trust_entries.len(), 1);
    assert_eq!(trust_entries[0]["trustLevel"], "Trusted User");
    assert_eq!(trust_entries[0]["previousTrustLevel"], "Known User");
    Ok(())
}

#[test]
fn active_baseline_uses_runtime_feed_persistence_state() -> Result<()> {
    let (_dir, runtime, active_session) =
        runtime_with_active_session("active-baseline-feed-disabled")?;
    runtime
        .runtime()
        .deps
        .config
        .set_bool("friendLogInit_usr_self", true)?;
    write_realtime_batch(
        runtime.runtime().deps.store.as_ref(),
        &OwnerId::new("usr_self"),
        &RealtimePersistenceBatch {
            friend_log_upserts: vec![FriendLogUpsert {
                target_user_id: "usr_friend".into(),
                display_name: "Friend".into(),
                trust_level: "Known User".into(),
                friend_number: 7,
                created_at: "2026-05-15T00:00:00Z".into(),
                force_history: false,
                avatar_url: String::new(),
                profile_json: None,
            }],
            ..RealtimePersistenceBatch::default()
        },
    )?;
    runtime.runtime().set_feed_persistence_disabled(true)?;
    runtime
        .runtime()
        .deps
        .config
        .set_bool("feedPersistenceDisabled", false)?;
    let watermark = runtime.runtime().capture_friend_baseline_watermark()?;
    let friend = FriendBaselineEntry {
        record: FriendRecord {
            id: "usr_friend".into(),
            display_name: "Friend".into(),
            extra: [("$trustLevel".into(), json!("Trusted User"))]
                .into_iter()
                .collect(),
            ..FriendRecord::default()
        },
        presence: FriendBaselinePresence {
            state: "online".into(),
            ..FriendBaselinePresence::default()
        },
    };

    let outcome = runtime.runtime().sync_friend_snapshot_with_watermark(
        active_session.clone(),
        watermark,
        [("usr_friend".to_string(), friend)].into_iter().collect(),
        FriendStatusVerdicts::default(),
    )?;

    assert!(outcome.friend_log_changed);
    let events = runtime.runtime().deps.event_bus.take_events_for_test();
    assert!(events
        .iter()
        .filter(|event| event.name == "realtimeFeedProjection")
        .flat_map(|event| event.payload["upserts"].as_array().into_iter().flatten())
        .any(|upsert| upsert["entry"]["type"] == "TrustLevel"));
    assert!(feed_rows_query(
        runtime.database(),
        feed_lookup_input(active_session.user_id),
    )?
    .is_empty());
    assert_eq!(
        friend_log_current_list(runtime.database(), "usr_self".into(),)?[0].trust_level,
        "Trusted User"
    );
    Ok(())
}

#[test]
fn causal_watermark_rejects_superseded_baseline() -> Result<()> {
    let (_dir, runtime, active_session) = runtime_with_active_session("baseline-watermark")?;
    let friend = |display_name: &str| {
        [(
            "usr_friend".to_string(),
            FriendBaselineEntry {
                record: FriendRecord {
                    id: "usr_friend".to_string(),
                    display_name: display_name.into(),
                    ..FriendRecord::default()
                },
                presence: FriendBaselinePresence {
                    state: "online".into(),
                    location: "wrld_1:123".to_string(),
                    ..FriendBaselinePresence::default()
                },
            },
        )]
        .into_iter()
        .collect()
    };
    runtime.sync_friend_baseline(&active_session, friend("Initial"))?;
    let stale_watermark = runtime.runtime().capture_friend_baseline_watermark()?;
    runtime.sync_friend_baseline(&active_session, friend("Newer"))?;

    let result = runtime.runtime().sync_friend_snapshot_with_watermark(
        active_session.clone(),
        stale_watermark,
        friend("Stale"),
        FriendStatusVerdicts::default(),
    )?;

    assert!(!result.result.accepted);
    assert_eq!(result.result.baseline_revision, 1);
    assert_eq!(
        runtime
            .runtime()
            .friend_snapshot()
            .unwrap()
            .friends_by_id
            .get("usr_friend")
            .unwrap()
            .display_name,
        "Newer"
    );
    Ok(())
}

#[test]
fn causal_baseline_from_stopped_generation_is_not_cached() -> Result<()> {
    let (_dir, runtime, active_session) = runtime_with_active_session("stopped-watermark")?;
    runtime.sync_friend_baseline(&active_session, HashMap::new())?;
    let watermark = runtime.runtime().capture_friend_baseline_watermark()?;
    runtime.runtime().stop(RealtimeStopRequest {
        generation: Some(7),
        ..RealtimeStopRequest::default()
    });

    let result = runtime.runtime().sync_friend_snapshot_with_watermark(
        active_session.clone(),
        watermark,
        HashMap::new(),
        FriendStatusVerdicts::default(),
    )?;

    assert!(!result.result.accepted);
    assert!(runtime
        .runtime()
        .state
        .lock()
        .unwrap()
        .friend_baseline
        .queued
        .is_none());
    Ok(())
}

#[test]
fn stop_with_unavailable_local_game_context_skips_game_running_output() -> Result<()> {
    let (_dir, runtime, _) = runtime_with_unavailable_game_context_active_session(
        "stop-unavailable-local-game-context",
    )?;
    runtime.runtime().current_user.set_snapshot(
        "usr_self".into(),
        7,
        json!({
            "id": "usr_self",
            "currentAvatar": "avtr_current",
            "$previousAvatarSwapTime": 1_000
        }),
    );
    runtime.runtime().deps.event_bus.take_events_for_test();

    runtime.runtime().stop(RealtimeStopRequest {
        generation: Some(7),
        ..RealtimeStopRequest::default()
    });

    assert!(!runtime
        .runtime()
        .deps
        .event_bus
        .take_events_for_test()
        .iter()
        .any(|event| event.name == "realtimeCurrentUserProjection"));
    Ok(())
}

#[test]
fn sync_friend_snapshot_emits_projection_for_active_removals() -> Result<()> {
    let (_dir, runtime, active_session) = runtime_with_active_session("baseline-removal")?;
    let mut initial_friends = HashMap::new();
    initial_friends.insert(
        "usr_removed".to_string(),
        FriendBaselineEntry {
            record: FriendRecord {
                id: "usr_removed".to_string(),
                display_name: "Removed Friend".into(),
                ..FriendRecord::default()
            },
            presence: FriendBaselinePresence {
                state: "offline".into(),
                ..FriendBaselinePresence::default()
            },
        },
    );
    runtime.sync_friend_baseline(&active_session, initial_friends)?;
    assert_eq!(
        runtime.activity_sink_for_test().friend_user_ids(),
        vec!["usr_removed".to_string()]
    );
    assert!(runtime
        .runtime()
        .user_facts
        .get_user(&active_session.endpoint, "usr_removed")
        .is_some());
    runtime.runtime().deps.event_bus.take_events_for_test();

    let result = runtime
        .sync_friend_baseline(&active_session, HashMap::new())?
        .result;

    let events = runtime.runtime().deps.event_bus.take_events_for_test();
    let projection = events
        .iter()
        .find(|event| event.name == "realtimeFriendProjection")
        .expect("baseline removal should emit a friend projection");
    assert!(result.accepted);
    assert_eq!(result.baseline_revision, 1);
    assert!(projection.payload["patches"].as_array().unwrap().is_empty());
    assert_eq!(
        projection.payload["removals"].as_array().unwrap(),
        &vec![json!("usr_removed")]
    );
    assert!(projection.payload["locationTimeSnapshot"]
        .as_array()
        .unwrap()
        .is_empty());
    assert!(runtime
        .runtime()
        .friend_snapshot()
        .unwrap()
        .friends_by_id
        .is_empty());
    assert!(runtime
        .runtime()
        .user_facts
        .get_user(&active_session.endpoint, "usr_removed")
        .is_none());
    assert!(runtime
        .activity_sink_for_test()
        .friend_user_ids()
        .is_empty());
    Ok(())
}

#[test]
fn apply_friend_profile_refresh_updates_existing_friend_only() -> Result<()> {
    let (_dir, runtime, active_session) = runtime_with_active_session("profile-refresh")?;
    let mut friends_by_id = HashMap::new();
    friends_by_id.insert(
        "usr_friend".to_string(),
        FriendBaselineEntry {
            record: FriendRecord {
                id: "usr_friend".to_string(),
                display_name: "Friend".into(),
                ..FriendRecord::default()
            },
            presence: FriendBaselinePresence {
                state: "online".into(),
                location: "wrld_old:123".to_string(),
                ..FriendBaselinePresence::default()
            },
        },
    );
    runtime.sync_friend_baseline(&active_session, friends_by_id)?;

    let friend_rev = runtime
        .runtime()
        .friends
        .friend_rev_of(7, "usr_friend")
        .expect("friend should have a causal sequence");
    let updated = runtime.runtime().apply_friend_profile_refresh(
        active_session.endpoint.clone(),
        "usr_friend".into(),
        json!({
            "id": "usr_friend",
            "displayName": "Fresh Friend",
            "state": "online",
            "location": "wrld_fresh:456"
        }),
        FriendProfileRefreshExpectation {
            generation: 7,
            rev: friend_rev,
        },
    )?;
    let stranger_added = runtime.runtime().apply_friend_profile_refresh(
        active_session.endpoint.clone(),
        "usr_stranger".into(),
        json!({
            "id": "usr_stranger",
            "displayName": "Stranger",
            "state": "online"
        }),
        FriendProfileRefreshExpectation {
            generation: 7,
            rev: 0,
        },
    )?;

    let snapshot = runtime.runtime().friend_snapshot().unwrap();
    let friend = snapshot.friends_by_id.get("usr_friend").unwrap();
    assert!(updated);
    assert!(!stranger_added);
    assert_eq!(friend.display_name, "Fresh Friend");
    assert_eq!(
        snapshot.presence_by_id["usr_friend"]
            .view
            .place()
            .expect("online place")
            .location
            .tag,
        "wrld_fresh:456"
    );
    assert!(!snapshot.friends_by_id.contains_key("usr_stranger"));
    Ok(())
}

#[test]
fn friend_projection_clears_feed_entries_when_persistence_fails() -> Result<()> {
    let (_dir, runtime, active_session) =
        runtime_with_active_session("friend-persist-failure-clears-feed")?;
    let feed_entry = unwritable_feed_entry("2026-06-21T00:00:00.000Z");

    let mut output = RealtimeFriendOutput::from_projection(
        OwnerId::new(active_session.user_id.clone()),
        FriendProjection::new(7, 0),
    );
    output.persistence.feed_entries.push(feed_entry);
    runtime.runtime().apply_friend_output(output);

    let events = runtime.runtime().deps.event_bus.take_events_for_test();
    let _projection = events
        .iter()
        .find(|event| event.name == "realtimeFriendProjection")
        .expect("friend projection should still be emitted after persistence failure");
    assert!(events
        .iter()
        .all(|event| event.name != "realtimeFeedProjection"));
    Ok(())
}

#[test]
fn repeated_friend_delete_retries_after_persistence_failure_without_duplicate_feed() -> Result<()> {
    let (_dir, runtime, active_session) =
        runtime_with_active_session("friend-delete-persistence-retry")?;
    runtime.sync_friend_baseline(
        &active_session,
        [(
            "usr_friend".to_string(),
            FriendBaselineEntry {
                record: FriendRecord {
                    id: "usr_friend".into(),
                    display_name: "Friend".into(),
                    ..FriendRecord::default()
                },
                presence: FriendBaselinePresence {
                    state: "offline".into(),
                    ..FriendBaselinePresence::default()
                },
            },
        )]
        .into_iter()
        .collect(),
    )?;
    write_realtime_batch(
        runtime.runtime().deps.store.as_ref(),
        &OwnerId::new(active_session.user_id.clone()),
        &RealtimePersistenceBatch {
            friend_log_upserts: vec![FriendLogUpsert {
                target_user_id: "usr_friend".into(),
                display_name: "Friend".into(),
                trust_level: "Visitor".into(),
                friend_number: 1,
                created_at: "2026-05-15T00:00:00Z".into(),
                force_history: false,
                avatar_url: String::new(),
                profile_json: None,
            }],
            ..RealtimePersistenceBatch::default()
        },
    )?;
    runtime.runtime().deps.event_bus.take_events_for_test();
    let payload = RealtimeWsMessagePayload {
        json: json!({
            "type": "friend-delete",
            "content": { "userId": "usr_friend" }
        }),
        raw: "{}".into(),
        received_at: "2026-05-15T00:00:01Z".into(),
    };

    let RealtimeFriendApplyResult::Output(mut first) =
        runtime.runtime().friends.apply_ws_message(&payload)
    else {
        panic!("first friend-delete should produce an output");
    };
    first
        .persistence
        .feed_entries
        .push(unwritable_feed_entry("2026-05-15T00:00:01Z"));
    runtime.runtime().apply_friend_output(*first);

    assert_eq!(
        friend_log_current_list(
            runtime.runtime().deps.store.as_ref(),
            active_session.user_id.clone(),
        )?
        .len(),
        1
    );

    let RealtimeFriendApplyResult::Output(retry) =
        runtime.runtime().friends.apply_ws_message(&payload)
    else {
        panic!("repeated friend-delete should retry persistence");
    };
    assert_eq!(retry.persistence.friend_log_deletes.len(), 1);
    assert!(retry.persistence.feed_entries.is_empty());
    runtime.runtime().apply_friend_output(*retry);

    assert!(friend_log_current_list(
        runtime.runtime().deps.store.as_ref(),
        active_session.user_id,
    )?
    .is_empty());
    assert!(runtime
        .runtime()
        .deps
        .event_bus
        .take_events_for_test()
        .iter()
        .all(|event| event.name != "realtimeFeedProjection"));
    Ok(())
}

#[test]
fn disabled_feed_persistence_keeps_projection_and_other_batch_writes() -> Result<()> {
    let (_dir, runtime, active_session) =
        runtime_with_active_session("friend-feed-persistence-disabled")?;
    runtime.runtime().set_feed_persistence_disabled(true)?;
    let feed_entries = ["GPS", "Online", "Status"]
        .into_iter()
        .enumerate()
        .map(|(index, entry_type)| {
            feed_entry_of(entry_type, &format!("2026-06-21T00:00:0{index}.000Z"))
        })
        .collect::<Vec<_>>();
    let mut output = RealtimeFriendOutput::from_projection(
        OwnerId::new(active_session.user_id.clone()),
        FriendProjection::new(7, 0),
    );
    output.persistence.feed_entries = feed_entries;
    output.persistence.friend_log_upserts.push(FriendLogUpsert {
        target_user_id: "usr_friend".into(),
        display_name: "Friend".into(),
        trust_level: "Known User".into(),
        friend_number: 1,
        created_at: "2026-06-21T00:00:00.000Z".into(),
        force_history: false,
        avatar_url: String::new(),
        profile_json: None,
    });
    runtime.runtime().apply_friend_output(output);

    let events = runtime.runtime().deps.event_bus.take_events_for_test();
    let _projection = events
        .iter()
        .find(|event| event.name == "realtimeFriendProjection")
        .expect("disabled persistence should still emit the live projection");
    let feed_projection = events
        .iter()
        .find(|event| event.name == "realtimeFeedProjection")
        .expect("disabled persistence should still emit the live Feed projection");
    assert_eq!(
        feed_projection.payload["upserts"].as_array().unwrap().len(),
        3
    );
    assert_eq!(runtime.activity_sink_for_test().take_friend_updates(), 1);
    assert_eq!(
        friend_log_current_list(runtime.database(), active_session.user_id.clone(),)?.len(),
        1
    );
    assert!(feed_rows_query(
        runtime.database(),
        feed_lookup_input(active_session.user_id.clone()),
    )?
    .is_empty());

    runtime.runtime().set_feed_persistence_disabled(false)?;
    let enabled_entry = feed_entry_of("Online", "2026-06-21T00:00:10.000Z");
    let mut enabled_output = RealtimeFriendOutput::from_projection(
        OwnerId::new(active_session.user_id.clone()),
        FriendProjection::new(7, 0),
    );
    enabled_output.persistence.feed_entries.push(enabled_entry);
    runtime.runtime().apply_friend_output(enabled_output);

    let persisted = feed_rows_query(
        runtime.database(),
        feed_lookup_input(active_session.user_id),
    )?;
    assert_eq!(persisted.len(), 1);
    assert_eq!(persisted[0].r#type.as_deref(), Some("Online"));
    Ok(())
}

#[test]
fn emit_friend_log_changed_carries_the_active_baseline_scope() -> Result<()> {
    let (_dir, runtime, active_session) = runtime_with_active_session("friend-log-changed-scope")?;
    let mut friends = HashMap::new();
    friends.insert(
        "usr_friend".to_string(),
        FriendBaselineEntry {
            record: FriendRecord {
                id: "usr_friend".to_string(),
                display_name: "Friend".into(),
                ..FriendRecord::default()
            },
            presence: FriendBaselinePresence {
                state: "online".into(),
                location: "wrld_home:1".to_string(),
                ..FriendBaselinePresence::default()
            },
        },
    );
    runtime.sync_friend_baseline(&active_session, friends)?;
    let mut refreshed = HashMap::new();
    refreshed.insert(
        "usr_friend".to_string(),
        FriendBaselineEntry {
            record: FriendRecord {
                id: "usr_friend".to_string(),
                display_name: "Friend".into(),
                ..FriendRecord::default()
            },
            presence: FriendBaselinePresence {
                state: "offline".into(),
                location: "offline".to_string(),
                ..FriendBaselinePresence::default()
            },
        },
    );
    let refreshed_result = runtime.sync_friend_baseline(&active_session, refreshed)?;
    assert_eq!(refreshed_result.result.baseline_revision, 1);
    runtime.runtime().deps.event_bus.take_events_for_test();

    runtime.runtime().emit_friend_log_changed();

    let events = runtime.runtime().deps.event_bus.take_events_for_test();
    let projection = events
        .iter()
        .find(|event| event.name == "realtimeFriendProjection")
        .expect("friend log change should emit a friend projection");
    assert_eq!(projection.payload["friendLogChanged"], true);
    assert_eq!(projection.payload["generation"], 7);
    assert_eq!(projection.payload["baselineRevision"], 1);
    Ok(())
}

#[test]
fn baseline_persists_and_refreshes_roster_avatar_urls() -> Result<()> {
    let (_dir, runtime, active_session) = runtime_with_active_session("baseline-avatar")?;
    let friend_with_avatar = |avatar_url: Option<&str>| {
        let mut entry = api_ordered_friend("usr_friend", 1);
        if let Some(avatar_url) = avatar_url {
            entry
                .record
                .extra
                .insert("currentAvatarThumbnailImageUrl".into(), json!(avatar_url));
        }
        entry
    };
    let sync = |avatar_url: Option<&str>| -> Result<()> {
        let watermark = runtime.runtime().capture_friend_baseline_watermark()?;
        let outcome = runtime.runtime().sync_friend_snapshot_with_watermark(
            active_session.clone(),
            watermark,
            [("usr_friend".to_string(), friend_with_avatar(avatar_url))]
                .into_iter()
                .collect(),
            verdict("usr_friend", true),
        )?;
        assert!(outcome.result.accepted);
        Ok(())
    };

    // 首次基线初始化（friendLogInit 未置位）就要落头像，否则要等改名才会补。
    sync(Some("https://images.example/old.png"))?;
    let current = runtime
        .database()
        .friend_log_current_list(&active_session.user_id)?;
    assert_eq!(current[0].avatar_url, "https://images.example/old.png");

    // 只有头像变化（名字 / 信任等级不变）也会刷新名册行。
    sync(Some("https://images.example/new.png"))?;
    let current = runtime
        .database()
        .friend_log_current_list(&active_session.user_id)?;
    assert_eq!(current[0].avatar_url, "https://images.example/new.png");

    // 基线行没有头像字段时不触发撤头像。
    sync(None)?;
    let current = runtime
        .database()
        .friend_log_current_list(&active_session.user_id)?;
    assert_eq!(current[0].avatar_url, "https://images.example/new.png");
    Ok(())
}

#[test]
fn reconcile_records_avatar_only_change_without_history_change() -> Result<()> {
    let db = Arc::new(TestRealtimeStore::default());
    db.config.set_bool("friendLogInit_usr_self", true)?;
    write_realtime_batch(
        &*db,
        &OwnerId::new("usr_self"),
        &RealtimePersistenceBatch {
            friend_log_upserts: vec![FriendLogUpsert {
                target_user_id: "usr_friend".into(),
                display_name: "Friend".into(),
                trust_level: "Known".into(),
                friend_number: 1,
                created_at: "2026-05-15T00:00:00Z".into(),
                force_history: false,
                avatar_url: "https://images.example/old.png".into(),
                profile_json: None,
            }],
            ..RealtimePersistenceBatch::default()
        },
    )?;
    // 种子 upsert 会写一条 Friend 历史；对账前后历史行数必须不变。
    let history_count = |db: &TestRealtimeStore| -> Result<usize> {
        Ok(friend_log_history_query(
            db,
            FriendLogHistoryQueryInput {
                user_id: "usr_self".into(),
                types: Vec::new(),
                ..Default::default()
            },
        )?
        .len())
    };
    let history_before = history_count(&db)?;

    let friends_by_id: HashMap<String, FriendRecord> = [(
        "usr_friend".to_string(),
        FriendRecord {
            id: "usr_friend".into(),
            display_name: "Friend".into(),
            extra: [
                ("$trustLevel".into(), json!("Known")),
                (
                    "currentAvatarThumbnailImageUrl".into(),
                    json!("https://images.example/new.png"),
                ),
            ]
            .into_iter()
            .collect(),
            ..FriendRecord::default()
        },
    )]
    .into_iter()
    .collect();

    let outcome = reconcile_friend_roster_records(
        db.as_ref(),
        &db.config,
        "usr_self",
        &friends_by_id,
        None,
        false,
        &no_verdicts(),
    );
    assert!(
        outcome.changed,
        "avatar-only change still rewrites the roster row"
    );
    assert!(
        !outcome.history_changed,
        "avatar-only change must not look like friend-log history"
    );
    assert!(outcome.feed_entries.is_empty(), "头像变化不产生动态");

    let current = friend_log_current_list(&*db, "usr_self".into())?;
    assert_eq!(current.len(), 1);
    assert_eq!(current[0].avatar_url, "https://images.example/new.png");
    assert_eq!(history_count(&db)?, history_before);
    Ok(())
}

#[test]
fn pending_first_time_baseline_init_does_not_report_a_history_change() -> Result<()> {
    let (_dir, runtime, active_session) = runtime_with_active_session("pending-friend-log-init")?;
    runtime
        .runtime()
        .state
        .lock()
        .unwrap()
        .connection
        .active_context = None;
    let friends_by_id: HashMap<String, FriendBaselineEntry> = [(
        "usr_friend".to_string(),
        FriendBaselineEntry {
            record: FriendRecord {
                id: "usr_friend".into(),
                display_name: "Friend".into(),
                ..FriendRecord::default()
            },
            presence: FriendBaselinePresence {
                state: "online".into(),
                location: "wrld_home:1".into(),
                ..FriendBaselinePresence::default()
            },
        },
    )]
    .into_iter()
    .collect();
    let watermark = runtime.runtime().capture_friend_baseline_watermark()?;

    let outcome = runtime.runtime().sync_friend_snapshot_with_watermark(
        active_session.clone(),
        watermark,
        friends_by_id,
        FriendStatusVerdicts::default(),
    )?;

    assert!(outcome.result.accepted);
    assert!(
        !outcome.friend_log_changed,
        "first-time roster initialization writes no history and must not notify"
    );
    assert!(friend_log_history_query(
        runtime.database(),
        FriendLogHistoryQueryInput {
            user_id: "usr_self".into(),
            types: Vec::new(),
            ..Default::default()
        }
    )?
    .is_empty());
    assert!(runtime
        .runtime()
        .deps
        .config
        .get_bool("friendLogInit_usr_self", false)?);
    Ok(())
}

#[test]
fn friend_projection_flags_history_only_when_history_rows_were_written() -> Result<()> {
    let (_dir, runtime, active_session) = runtime_with_active_session("friend-log-history-flag")?;
    write_realtime_batch(
        runtime.runtime().deps.store.as_ref(),
        &OwnerId::new(active_session.user_id.clone()),
        &RealtimePersistenceBatch {
            friend_log_upserts: vec![FriendLogUpsert {
                target_user_id: "usr_friend".into(),
                display_name: "Friend".into(),
                trust_level: "Visitor".into(),
                friend_number: 1,
                created_at: "2026-05-15T00:00:00Z".into(),
                force_history: false,
                avatar_url: "https://images.example/old.png".into(),
                profile_json: None,
            }],
            ..RealtimePersistenceBatch::default()
        },
    )?;
    runtime.take_events_for_test();
    // 种子 upsert 本身写了一条 Friend 历史；后续头像-only / 改名都以它
    // 为基准比较增量。
    let history_count = |db: &TestRealtimeStore| -> Result<usize> {
        Ok(friend_log_history_query(
            db,
            FriendLogHistoryQueryInput {
                user_id: "usr_self".into(),
                types: Vec::new(),
                ..Default::default()
            },
        )?
        .len())
    };
    let history_before = history_count(runtime.database())?;
    assert_eq!(history_before, 1);

    let upsert = |display_name: &str, avatar_url: &str| FriendLogUpsert {
        target_user_id: "usr_friend".into(),
        display_name: display_name.into(),
        trust_level: "Visitor".into(),
        friend_number: 1,
        created_at: "2026-05-15T00:00:01Z".into(),
        force_history: false,
        avatar_url: avatar_url.into(),
        profile_json: None,
    };
    let mut avatar_only = RealtimeFriendOutput::from_projection(
        OwnerId::new(active_session.user_id.clone()),
        FriendProjection::new(7, 0),
    );
    avatar_only
        .persistence
        .friend_log_upserts
        .push(upsert("Friend", "https://images.example/new.png"));

    runtime.runtime().apply_friend_output(avatar_only);

    let events = runtime.take_events_for_test();
    let projection = events
        .iter()
        .find(|event| event.name == "realtimeFriendProjection")
        .expect("avatar-only update should still emit a roster projection");
    assert_eq!(
        projection.payload["friendLogChanged"], false,
        "avatar-only roster upsert must not flag a friend-log history change"
    );
    let current = runtime
        .database()
        .friend_log_current_list(&active_session.user_id)?;
    assert_eq!(current[0].avatar_url, "https://images.example/new.png");
    assert_eq!(
        history_count(runtime.database())?,
        history_before,
        "avatar-only roster upsert must not add history rows"
    );

    // 回归：有效改名会写 DisplayName 历史行，必须点亮红点。
    let mut rename = RealtimeFriendOutput::from_projection(
        OwnerId::new(active_session.user_id.clone()),
        FriendProjection::new(7, 0),
    );
    rename
        .persistence
        .friend_log_upserts
        .push(upsert("Renamed Friend", "https://images.example/new.png"));
    runtime.runtime().apply_friend_output(rename);

    let events = runtime.take_events_for_test();
    let projection = events
        .iter()
        .find(|event| event.name == "realtimeFriendProjection")
        .expect("rename should emit a roster projection");
    assert_eq!(projection.payload["friendLogChanged"], true);
    assert_eq!(
        friend_log_history_query(
            runtime.database(),
            FriendLogHistoryQueryInput {
                user_id: active_session.user_id.clone(),
                target_user_id: "usr_friend".into(),
                types: vec!["DisplayName".into()],
                ..Default::default()
            }
        )?
        .len(),
        1
    );
    assert_eq!(history_count(runtime.database())?, history_before + 1);

    // 回归：新增好友写 Friend 历史行，即使投影自己没置位也要点亮红点。
    let mut added = RealtimeFriendOutput::from_projection(
        OwnerId::new(active_session.user_id.clone()),
        FriendProjection::new(7, 0),
    );
    added.persistence.friend_log_upserts.push(FriendLogUpsert {
        target_user_id: "usr_new_friend".into(),
        display_name: "New Friend".into(),
        trust_level: "Visitor".into(),
        friend_number: 0,
        created_at: "2026-05-15T00:00:02Z".into(),
        force_history: false,
        avatar_url: String::new(),
        profile_json: None,
    });
    runtime.runtime().apply_friend_output(added);

    let events = runtime.take_events_for_test();
    let projection = events
        .iter()
        .find(|event| event.name == "realtimeFriendProjection")
        .expect("friend add should emit a roster projection");
    assert_eq!(projection.payload["friendLogChanged"], true);
    assert_eq!(
        friend_log_history_query(
            runtime.database(),
            FriendLogHistoryQueryInput {
                user_id: active_session.user_id,
                target_user_id: "usr_new_friend".into(),
                types: vec!["Friend".into()],
                ..Default::default()
            }
        )?
        .len(),
        1
    );
    Ok(())
}

#[test]
fn friend_projection_does_not_flag_history_when_persistence_fails() -> Result<()> {
    let (_dir, runtime, active_session) =
        runtime_with_active_session("friend-log-history-write-failed")?;
    runtime.take_events_for_test();

    // 新增好友本会写一条 Friend 历史，但批次里混入不可写条目让整批失败。
    let mut output = RealtimeFriendOutput::from_projection(
        OwnerId::new(active_session.user_id.clone()),
        FriendProjection::new(7, 0),
    );
    output.persistence.friend_log_upserts.push(FriendLogUpsert {
        target_user_id: "usr_new_friend".into(),
        display_name: "New Friend".into(),
        trust_level: "Visitor".into(),
        friend_number: 0,
        created_at: "2026-05-15T00:00:01Z".into(),
        force_history: false,
        avatar_url: String::new(),
        profile_json: None,
    });
    output
        .persistence
        .feed_entries
        .push(unwritable_feed_entry("2026-05-15T00:00:01Z"));

    runtime.runtime().apply_friend_output(output);

    let events = runtime.take_events_for_test();
    let projection = events
        .iter()
        .find(|event| event.name == "realtimeFriendProjection")
        .expect("friend projection should still be emitted after persistence failure");
    assert_eq!(
        projection.payload["friendLogChanged"], false,
        "a failed persistence batch writes no history and must not notify"
    );
    assert!(friend_log_history_query(
        runtime.database(),
        FriendLogHistoryQueryInput {
            user_id: active_session.user_id,
            types: Vec::new(),
            ..Default::default()
        }
    )?
    .is_empty());
    Ok(())
}

#[test]
fn friend_projection_flags_history_for_real_delete_only() -> Result<()> {
    let (_dir, runtime, active_session) =
        runtime_with_active_session("friend-delete-history-flag")?;
    runtime.sync_friend_baseline(
        &active_session,
        HashMap::from([(
            "usr_friend".to_string(),
            FriendBaselineEntry {
                record: FriendRecord {
                    id: "usr_friend".into(),
                    display_name: "Friend".into(),
                    ..FriendRecord::default()
                },
                presence: FriendBaselinePresence {
                    state: "offline".into(),
                    ..FriendBaselinePresence::default()
                },
            },
        )]),
    )?;
    runtime.take_events_for_test();
    let delete_payload = |user_id: &str, received_at: &str| RealtimeWsMessagePayload {
        json: json!({
            "type": "friend-delete",
            "content": { "userId": user_id }
        }),
        raw: "{}".into(),
        received_at: received_at.into(),
    };

    let RealtimeFriendApplyResult::Output(output) = runtime
        .runtime()
        .friends
        .apply_ws_message(&delete_payload("usr_friend", "2026-05-15T00:00:01Z"))
    else {
        panic!("friend-delete should produce an output");
    };
    runtime.runtime().apply_friend_output(*output);

    let events = runtime.take_events_for_test();
    let projection = events
        .iter()
        .find(|event| event.name == "realtimeFriendProjection")
        .expect("real delete should emit a roster projection");
    assert_eq!(projection.payload["friendLogChanged"], true);
    assert_eq!(
        friend_log_history_query(
            runtime.database(),
            FriendLogHistoryQueryInput {
                user_id: active_session.user_id.clone(),
                target_user_id: "usr_friend".into(),
                types: vec!["Unfriend".into()],
                ..Default::default()
            }
        )?
        .len(),
        1
    );

    // 未知用户删除：持久层不写历史行，因此也不能通知。
    let RealtimeFriendApplyResult::Output(output) = runtime
        .runtime()
        .friends
        .apply_ws_message(&delete_payload("usr_stranger", "2026-05-15T00:00:02Z"))
    else {
        panic!("unknown friend-delete should still produce an output");
    };
    runtime.runtime().apply_friend_output(*output);

    let events = runtime.take_events_for_test();
    let projection = events
        .iter()
        .find(|event| event.name == "realtimeFriendProjection")
        .expect("unknown delete should still emit a roster projection");
    assert_eq!(
        projection.payload["friendLogChanged"], false,
        "unknown friend-delete writes no history and must not notify"
    );
    assert!(friend_log_history_query(
        runtime.database(),
        FriendLogHistoryQueryInput {
            user_id: active_session.user_id,
            types: Vec::new(),
            ..Default::default()
        }
    )?
    .iter()
    .all(|row| row.user_id != "usr_stranger"));
    Ok(())
}

/// 排队基线（连接尚未建立时缓存的那份快照）要带上库里已知的在线起点，
/// 否则连接起来的第一帧 `onlineSinceMs` 仍然是 null。
#[test]
fn queued_baseline_carries_the_database_online_since() -> Result<()> {
    const DB_SINCE: i64 = 1_800_000_000_000;
    let (_dir, runtime, active_session) =
        runtime_with_active_session("baseline-online-since-queued")?;
    runtime
        .runtime()
        .state
        .lock()
        .unwrap()
        .connection
        .active_context = None;
    runtime.runtime().friends.clear();

    let mut friends_by_id = HashMap::new();
    friends_by_id.insert(
        "usr_friend".to_string(),
        FriendBaselineEntry {
            record: FriendRecord {
                id: "usr_friend".into(),
                display_name: "Friend".into(),
                ..FriendRecord::default()
            },
            presence: FriendBaselinePresence {
                state: "online".into(),
                location: "wrld_a:1".into(),
                online_since_ms: Some(DB_SINCE),
                ..FriendBaselinePresence::default()
            },
        },
    );

    let outcome = runtime.sync_friend_baseline(&active_session, friends_by_id)?;
    assert!(outcome.result.accepted);
    let snapshot = outcome.snapshot.expect("queued baseline snapshot");
    let PresenceView::Online {
        online_since_ms,
        online_since_lower_bound,
        ..
    } = &snapshot.presence_by_id["usr_friend"].view
    else {
        panic!("queued friend should be online");
    };
    assert_eq!(*online_since_ms, Some(DB_SINCE));
    assert!(!*online_since_lower_bound, "库内来的起点是确切起点");
    Ok(())
}
