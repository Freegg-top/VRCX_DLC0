use std::sync::Arc;

use serde_json::json;
use vrcx_0_contracts::social_aggregates::{FavoriteAction, FavoriteLocalInput};

use super::*;
use crate::favorites::test_support::{TestFavoriteRemote, TestFavoriteStore};
use crate::favorites::{
    FavoriteBulkRemoveItem, FavoriteBulkRemoveItemState, FavoriteBulkRemoveSource,
    FavoriteRemoteListInput, FavoriteRemoteMoveInput, FavoriteRemoteMoveOutput,
    FavoriteRemoteMoveStatus, FavoriteStore, FavoriteTransferInput, FavoriteTransferItem,
    FavoriteTransferLocation, FavoriteTransferMode, FavoriteTransferSource, FavoriteTransferTarget,
};
use vrcx_0_application_core::MemoryWorldCachePort;

struct Harness {
    coordinator: FavoriteMutationCoordinator,
    store: Arc<TestFavoriteStore>,
    event_bus: RuntimeEventBus,
    world_cache: Arc<WorldCache>,
}

fn harness(_name: &str) -> Harness {
    harness_with_remote(Arc::new(TestFavoriteRemote::default()))
}

fn harness_with_remote(remote: Arc<TestFavoriteRemote>) -> Harness {
    let store = Arc::new(TestFavoriteStore::default());
    let auth_scope = RuntimeAuthScope::new();
    auth_scope.set("usr_self", "https://api.vrchat.cloud/api/1");
    let event_bus = RuntimeEventBus::new();
    let world_cache = Arc::new(WorldCache::new(MemoryWorldCachePort::default()));
    let coordinator = FavoriteMutationCoordinator::new(
        Arc::clone(&store) as Arc<dyn FavoriteStore>,
        remote,
        FavoriteMutationRuntimeDeps::new(
            RuntimeDiagnostics::new(),
            RuntimeSyncEngine::new(),
            event_bus.clone(),
            auth_scope,
            Arc::new(RemoteMutationGate::default()),
            Arc::clone(&world_cache),
        ),
    );
    Harness {
        coordinator,
        store,
        event_bus,
        world_cache,
    }
}

fn local_group(harness: &Harness, kind: FavoriteEntityKind, name: &str) -> i64 {
    harness
        .store
        .create_group(Some(&OwnerId::new("usr_self")), kind, name)
        .unwrap()
        .id
}

fn assert_single_local_invalidation(event_bus: &RuntimeEventBus) {
    let events = event_bus.take_events_for_test();
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].name, "favoritesChanged");
    assert_eq!(
        events[0].payload,
        json!({
            "ownerUserId": "usr_self",
            "endpoint": "https://api.vrchat.cloud/api/1",
            "kind": "friend",
            "local": true,
            "remote": false,
            "changes": [],
            "requiresRefresh": true
        })
        .into()
    );
}

#[test]
fn local_mutation_persists_and_emits_one_exact_delta() {
    let harness = harness("local-delta");
    let close = local_group(&harness, FavoriteEntityKind::Friend, "Close");

    let affected = harness
        .coordinator
        .add_local(FavoriteEntityKind::Friend, "usr_friend".into(), close)
        .unwrap();

    assert_eq!(affected, 1);
    assert_eq!(
        harness
            .store
            .list(Some(&OwnerId::new("usr_self")), FavoriteEntityKind::Friend,)
            .unwrap()
            .len(),
        1
    );
    let events = harness.event_bus.take_events_for_test();
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].name, "favoritesChanged");
    assert_eq!(
        events[0].payload,
        json!({
            "ownerUserId": "usr_self",
            "endpoint": "https://api.vrchat.cloud/api/1",
            "kind": "friend",
            "local": true,
            "remote": false,
            "changes": [{
                "type": "localAdded",
                "kind": "friend",
                "entityId": "usr_friend",
                "groupId": close
            }],
            "requiresRefresh": false
        })
        .into()
    );
}

#[test]
fn tool_dry_run_does_not_persist_or_emit() {
    let harness = harness("tool-dry-run");

    let output = harness
        .coordinator
        .mutate_local(
            "MCP local favorite mutation",
            FavoriteLocalInput {
                kind: FavoriteEntityKind::Friend,
                entity_id: "usr_friend".into(),
                group: "Close".into(),
                action: FavoriteAction::Add,
                dry_run: true,
            },
        )
        .unwrap();

    assert_eq!(output.affected_rows, 0);
    assert!(harness
        .store
        .list(Some(&OwnerId::new("usr_self")), FavoriteEntityKind::Friend,)
        .unwrap()
        .is_empty());
    assert!(harness.event_bus.take_events_for_test().is_empty());
}

#[test]
fn tool_write_persists_and_emits_one_invalidation() {
    let harness = harness("tool-write");

    let output = harness
        .coordinator
        .mutate_local(
            "MCP local favorite mutation",
            FavoriteLocalInput {
                kind: FavoriteEntityKind::Friend,
                entity_id: "usr_friend".into(),
                group: "Close".into(),
                action: FavoriteAction::Add,
                dry_run: false,
            },
        )
        .unwrap();

    assert_eq!(output.affected_rows, 1);
    assert_single_local_invalidation(&harness.event_bus);
}

#[tokio::test]
async fn local_transfer_emits_once_with_exact_changed_sides() {
    let harness = harness("local-transfer");
    let source = local_group(&harness, FavoriteEntityKind::Friend, "Source");
    let target = local_group(&harness, FavoriteEntityKind::Friend, "Target");
    harness
        .store
        .add(
            Some(&OwnerId::new("usr_self")),
            FavoriteEntityKind::Friend,
            "usr_friend".into(),
            source,
        )
        .unwrap();

    let output = harness
        .coordinator
        .transfer_selection(FavoriteTransferSelectionInput {
            batches: vec![FavoriteTransferInput {
                kind: FavoriteEntityKind::Friend,
                mode: FavoriteTransferMode::Move,
                source: FavoriteTransferSource {
                    location: FavoriteTransferLocation::Local,
                    group: source.to_string(),
                },
                target: FavoriteTransferTarget {
                    location: FavoriteTransferLocation::Local,
                    group: target.to_string(),
                    favorite_type: None,
                },
                items: vec![FavoriteTransferItem {
                    key: "local:Source:usr_friend".into(),
                    entity_id: "usr_friend".into(),
                    entity: None,
                }],
            }],
        })
        .await
        .unwrap();

    assert_eq!(output.succeeded, 1);
    assert_eq!(output.failed, 0);
    assert!(output.local_changed);
    assert!(!output.remote_changed);
    let rows = harness
        .store
        .list(Some(&OwnerId::new("usr_self")), FavoriteEntityKind::Friend)
        .unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].group_name, "Target");
    assert_single_local_invalidation(&harness.event_bus);
}

#[tokio::test]
async fn local_bulk_remove_emits_once_with_exact_changed_sides() {
    let harness = harness("local-bulk-remove");
    let close = local_group(&harness, FavoriteEntityKind::Friend, "Close");
    harness
        .store
        .add(
            Some(&OwnerId::new("usr_self")),
            FavoriteEntityKind::Friend,
            "usr_friend".into(),
            close,
        )
        .unwrap();

    let output = harness
        .coordinator
        .remove_selection(FavoriteBulkRemoveInput {
            kind: FavoriteEntityKind::Friend,
            items: vec![FavoriteBulkRemoveItem {
                key: "local:Close:usr_friend".into(),
                source: FavoriteBulkRemoveSource::Local,
                entity_id: "usr_friend".into(),
                group_id: Some(close),
            }],
        })
        .await
        .unwrap();

    assert_eq!(output.succeeded, 1);
    assert_eq!(output.failed, 0);
    assert!(output.local_changed);
    assert!(!output.remote_changed);
    assert_single_local_invalidation(&harness.event_bus);
}

#[test]
fn import_completion_emits_only_for_successful_import_writes() {
    let harness = harness("import-completion");
    let scope = RuntimeAuthScopeSnapshot {
        current_user_id: "usr_self".into(),
        endpoint: "https://api.vrchat.cloud/api/1".into(),
        generation: 1,
        active: true,
    };
    let mut status = FavoriteImportStatus {
        operation: FavoriteImportOperation::Hydrate,
        kind: FavoriteEntityKind::Friend,
        succeeded: 1,
        ..FavoriteImportStatus::default()
    };

    harness.coordinator.complete_import(
        &scope.current_user_id,
        &scope.endpoint,
        &status,
        Some(FavoriteImportLocation::Local),
    );
    assert!(harness.event_bus.take_events_for_test().is_empty());

    status.operation = FavoriteImportOperation::Import;
    harness.coordinator.complete_import(
        &scope.current_user_id,
        &scope.endpoint,
        &status,
        Some(FavoriteImportLocation::Remote),
    );
    let events = harness.event_bus.take_events_for_test();
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].name, "favoritesChanged");
    assert_eq!(events[0].payload["local"], false);
    assert_eq!(events[0].payload["remote"], true);
    assert_eq!(events[0].payload["requiresRefresh"], true);
}

#[tokio::test]
async fn remote_group_clear_rejects_scope_replaced_while_request_is_in_flight() {
    let store = Arc::new(TestFavoriteStore::default());
    let auth_scope = RuntimeAuthScope::new();
    auth_scope.set("usr_self", "https://api.vrchat.cloud/api/1");
    let event_bus = RuntimeEventBus::new();
    let coordinator = FavoriteMutationCoordinator::new(
        Arc::clone(&store) as Arc<dyn FavoriteStore>,
        Arc::new(TestFavoriteRemote::replacing_scope_on_clear(
            auth_scope.clone(),
        )),
        FavoriteMutationRuntimeDeps::new(
            RuntimeDiagnostics::new(),
            RuntimeSyncEngine::new(),
            event_bus.clone(),
            auth_scope,
            Arc::new(RemoteMutationGate::default()),
            Arc::new(WorldCache::new(MemoryWorldCachePort::default())),
        ),
    );

    let error = coordinator
        .clear_remote_group(
            "Remote favorite mutation",
            FavoriteRemoteGroupClearInput {
                kind: vrcx_0_contracts::VrchatFavoriteType::World,
                group: "worlds1".into(),
            },
        )
        .await
        .unwrap_err();

    assert_eq!(
        error.to_string(),
        "Remote favorite mutation authentication scope changed."
    );
    assert!(event_bus.take_events_for_test().is_empty());
}

#[tokio::test]
async fn local_world_transfer_caches_the_world_through_the_world_cache_owner() {
    let harness = harness("local-world-transfer-cache");
    let source = local_group(&harness, FavoriteEntityKind::World, "Source");
    let target = local_group(&harness, FavoriteEntityKind::World, "Target");
    harness
        .store
        .add(
            Some(&OwnerId::new("usr_self")),
            FavoriteEntityKind::World,
            "wrld_transfer".into(),
            source,
        )
        .unwrap();

    let output = harness
        .coordinator
        .transfer_selection(FavoriteTransferSelectionInput {
            batches: vec![FavoriteTransferInput {
                kind: FavoriteEntityKind::World,
                mode: FavoriteTransferMode::Copy,
                source: FavoriteTransferSource {
                    location: FavoriteTransferLocation::Local,
                    group: source.to_string(),
                },
                target: FavoriteTransferTarget {
                    location: FavoriteTransferLocation::Local,
                    group: target.to_string(),
                    favorite_type: None,
                },
                items: vec![FavoriteTransferItem {
                    key: "local:Source:wrld_transfer".into(),
                    entity_id: "wrld_transfer".into(),
                    entity: Some(
                        json!({
                            "id": "wrld_transfer",
                            "name": "Transferred world",
                            "releaseStatus": "public",
                            "imageUrl": "https://example.test/world.png"
                        })
                        .into(),
                    ),
                }],
            }],
        })
        .await
        .unwrap();

    assert_eq!(output.succeeded, 1);
    assert_eq!(
        harness.world_cache.get_name("wrld_transfer").as_deref(),
        Some("Transferred world")
    );
}

fn world_move_remote(extra: Vec<serde_json::Value>) -> Arc<TestFavoriteRemote> {
    Arc::new(world_move_fixture(extra))
}

fn world_move_fixture(extra: Vec<serde_json::Value>) -> TestFavoriteRemote {
    let mut favorites = vec![
        json!({"type": "world", "favoriteId": "wrld_a", "tags": ["worlds1"]}),
        json!({"type": "world", "favoriteId": "wrld_b", "tags": ["worlds3"]}),
        json!({"type": "world", "favoriteId": "wrld_c", "tags": ["worlds2"]}),
        json!({"type": "avatar", "favoriteId": "avtr_x", "tags": ["avatars1"]}),
    ];
    favorites.extend(extra);
    TestFavoriteRemote::with_online_favorites(
        favorites,
        vec![
            json!({"name": "worlds1", "displayName": "Chill", "type": "world"}),
            json!({"name": "worlds2", "displayName": "Often", "type": "world"}),
            json!({"name": "worlds3", "displayName": "", "type": "world"}),
            json!({"name": "vrcPlusWorlds1", "displayName": "Often", "type": "vrcPlusWorld"}),
            json!({"name": "avatars1", "displayName": "Chill", "type": "avatar"}),
        ],
    )
}

fn world_move(entity_ids: &[&str], target_group: &str, dry_run: bool) -> FavoriteRemoteMoveInput {
    FavoriteRemoteMoveInput {
        kind: FavoriteEntityKind::World,
        entity_ids: entity_ids.iter().map(|id| id.to_string()).collect(),
        target_group: target_group.into(),
        dry_run,
    }
}

fn statuses(output: &FavoriteRemoteMoveOutput) -> Vec<(&str, FavoriteRemoteMoveStatus)> {
    output
        .items
        .iter()
        .map(|item| (item.entity_id.as_str(), item.status))
        .collect()
}

#[tokio::test]
async fn remote_move_batch_moves_from_each_source_and_skips_what_needs_no_move() {
    let remote = world_move_remote(Vec::new());
    let harness = harness_with_remote(Arc::clone(&remote));

    let output = harness
        .coordinator
        .move_remote(world_move(
            &["wrld_a", "wrld_b", "wrld_c", "wrld_missing", "wrld_a"],
            "WORLDS2",
            false,
        ))
        .await
        .unwrap();

    assert_eq!(output.target.name, "worlds2");
    assert_eq!(
        statuses(&output),
        vec![
            ("wrld_a", FavoriteRemoteMoveStatus::Moved),
            ("wrld_b", FavoriteRemoteMoveStatus::Moved),
            ("wrld_c", FavoriteRemoteMoveStatus::AlreadyInTarget),
            ("wrld_missing", FavoriteRemoteMoveStatus::NotFavorited),
        ]
    );
    assert_eq!(
        output.items[0]
            .source
            .as_ref()
            .map(|group| group.display_name.as_str()),
        Some("Chill")
    );
    assert_eq!(
        remote.remote_writes(),
        vec![
            "delete wrld_a",
            "add world wrld_a worlds2",
            "delete wrld_b",
            "add world wrld_b worlds2",
        ]
    );
    let events = harness.event_bus.take_events_for_test();
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].payload["remote"], true);
    assert_eq!(events[0].payload["local"], false);
}

#[tokio::test]
async fn remote_move_dry_run_previews_names_and_sources_without_writing() {
    let remote = world_move_remote(Vec::new());
    let harness = harness_with_remote(Arc::clone(&remote));
    harness
        .world_cache
        .store_from_payload(&json!({"id": "wrld_a", "name": "Sleepy Room"}))
        .unwrap();

    let output = harness
        .coordinator
        .move_remote(world_move(&["wrld_a", "wrld_c"], "Often", true))
        .await
        .unwrap_err();
    assert!(output.to_string().contains("Several"), "{output}");

    let output = harness
        .coordinator
        .move_remote(world_move(&["wrld_a", "wrld_c"], "worlds2", true))
        .await
        .unwrap();

    assert!(output.dry_run);
    assert_eq!(
        statuses(&output),
        vec![
            ("wrld_a", FavoriteRemoteMoveStatus::WouldMove),
            ("wrld_c", FavoriteRemoteMoveStatus::AlreadyInTarget),
        ]
    );
    assert_eq!(output.items[0].name.as_deref(), Some("Sleepy Room"));
    assert!(remote.remote_writes().is_empty());
    assert!(harness.event_bus.take_events_for_test().is_empty());
}

#[tokio::test]
async fn remote_move_rejects_a_batch_that_does_not_fit_the_target_group() {
    let filler = (0..99)
        .map(|index| {
            json!({"type": "world", "favoriteId": format!("wrld_fill{index}"), "tags": ["worlds2"]})
        })
        .collect();
    let remote = world_move_remote(filler);
    let harness = harness_with_remote(Arc::clone(&remote));

    let error = harness
        .coordinator
        .move_remote(world_move(&["wrld_a", "wrld_b"], "worlds2", false))
        .await
        .unwrap_err()
        .to_string();

    assert!(error.contains("0 free slots"), "{error}");
    assert!(remote.remote_writes().is_empty());
}

#[tokio::test]
async fn remote_move_names_the_tags_when_the_target_is_unknown_or_ambiguous() {
    let remote = world_move_remote(Vec::new());
    let harness = harness_with_remote(Arc::clone(&remote));

    let ambiguous = harness
        .coordinator
        .move_remote(world_move(&["wrld_a"], "often", false))
        .await
        .unwrap_err()
        .to_string();
    assert!(ambiguous.contains("worlds2"), "{ambiguous}");
    assert!(ambiguous.contains("vrcPlusWorlds1"), "{ambiguous}");

    let unknown = harness
        .coordinator
        .move_remote(world_move(&["wrld_a"], "Nope", false))
        .await
        .unwrap_err()
        .to_string();
    assert!(unknown.contains("worlds1 (\"Chill\")"), "{unknown}");
    assert!(!unknown.contains("avatars1"), "{unknown}");
    assert!(remote.remote_writes().is_empty());
}

#[tokio::test]
async fn remote_move_limits_the_batch_size() {
    let harness = harness_with_remote(world_move_remote(Vec::new()));
    let ids = (0..=crate::favorites::FAVORITE_REMOTE_MOVE_MAX_ITEMS)
        .map(|index| format!("wrld_{index}"))
        .collect::<Vec<_>>();
    let ids = ids.iter().map(String::as_str).collect::<Vec<_>>();

    let error = harness
        .coordinator
        .move_remote(world_move(&ids, "worlds2", true))
        .await
        .unwrap_err()
        .to_string();

    assert!(error.contains("at most"), "{error}");
}

#[tokio::test]
async fn remote_move_into_a_vrc_plus_group_uses_its_favorite_type() {
    let remote = world_move_remote(Vec::new());
    let harness = harness_with_remote(Arc::clone(&remote));

    harness
        .coordinator
        .move_remote(world_move(&["wrld_a"], "vrcPlusWorlds1", false))
        .await
        .unwrap();

    assert_eq!(
        remote.remote_writes(),
        vec!["delete wrld_a", "add vrcPlusWorld wrld_a vrcPlusWorlds1"]
    );
}

#[tokio::test]
async fn remote_listing_counts_every_group_and_names_uncached_worlds() {
    let harness = harness_with_remote(Arc::new(
        world_move_fixture(Vec::new()).and_favorite_worlds([(
            "worlds1",
            vec![json!({"id": "wrld_a", "name": "Sleepy Room"})],
        )]),
    ));
    harness
        .world_cache
        .store_from_payload(&json!({"id": "wrld_b", "name": "Night Lake"}))
        .unwrap();

    let listing = harness
        .coordinator
        .list_remote(FavoriteRemoteListInput {
            kind: FavoriteEntityKind::World,
            group: None,
        })
        .await
        .unwrap();
    let groups = listing
        .groups
        .iter()
        .map(|summary| (summary.group.name.as_str(), summary.count, summary.capacity))
        .collect::<Vec<_>>();
    assert_eq!(
        groups,
        vec![
            ("vrcPlusWorlds1", 0, 100),
            ("worlds1", 1, 100),
            ("worlds2", 1, 100),
            ("worlds3", 1, 100),
        ]
    );
    let names = listing
        .favorites
        .iter()
        .map(|entry| (entry.entity_id.as_str(), entry.name.as_deref()))
        .collect::<Vec<_>>();
    assert_eq!(
        names,
        vec![
            ("wrld_a", Some("Sleepy Room")),
            ("wrld_c", None),
            ("wrld_b", Some("Night Lake")),
        ]
    );

    let only = harness
        .coordinator
        .list_remote(FavoriteRemoteListInput {
            kind: FavoriteEntityKind::World,
            group: Some("worlds3".into()),
        })
        .await
        .unwrap();
    assert_eq!(only.favorites.len(), 1);
    assert_eq!(only.favorites[0].entity_id, "wrld_b");
    assert_eq!(only.favorites[0].name.as_deref(), Some("Night Lake"));
}

/// 动作身份端口：记录请求并为远程收藏写返回一个成功响应。
#[derive(Default)]
struct TestActing {
    calls: std::sync::Mutex<Vec<(String, String, String)>>,
}

impl TestActing {
    fn calls(&self) -> Vec<(String, String, String)> {
        self.calls
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone()
    }
}

impl crate::accounts::ActingAccountClient for TestActing {
    fn send<'a>(
        &'a self,
        acting_user_id: &'a OwnerId,
        request: vrcx_0_contracts::vrchat_api::VrchatRequest,
        _scope: vrcx_0_contracts::vrchat_api::VrchatScope,
    ) -> crate::accounts::ActingAccountFuture<'a> {
        let method = request
            .method
            .as_deref()
            .unwrap_or("GET")
            .trim()
            .to_uppercase();
        let path = request.path.clone().unwrap_or_default();
        self.calls
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .push((
                acting_user_id.as_str().to_string(),
                method.clone(),
                path.clone(),
            ));
        let data = if method == "GET" && path == "favorites" {
            "[]".to_string()
        } else if method == "GET" && path.contains("favoritelimits") {
            "{}".to_string()
        } else if method == "POST" {
            r#"{"id":"fvrt_test","favoriteId":"wrld_1"}"#.to_string()
        } else {
            "{}".to_string()
        };
        Box::pin(
            async move { Ok(vrcx_0_contracts::vrchat_api::VrchatResponse { status: 200, data }) },
        )
    }

    fn endpoint(&self, _acting_user_id: &OwnerId) -> vrcx_0_application_core::Result<String> {
        Ok("https://api.vrchat.cloud/api/1".into())
    }
}

/// 动作账号凭据过期：所有请求都返回统一错误。
struct ExpiredActing;

impl crate::accounts::ActingAccountClient for ExpiredActing {
    fn send<'a>(
        &'a self,
        _acting_user_id: &'a OwnerId,
        _request: vrcx_0_contracts::vrchat_api::VrchatRequest,
        _scope: vrcx_0_contracts::vrchat_api::VrchatScope,
    ) -> crate::accounts::ActingAccountFuture<'a> {
        Box::pin(async {
            Err(vrcx_0_application_core::Error::Custom(
                crate::accounts::ACTING_ACCOUNT_CREDENTIALS_EXPIRED.into(),
            ))
        })
    }

    fn endpoint(&self, _acting_user_id: &OwnerId) -> vrcx_0_application_core::Result<String> {
        Ok("https://api.vrchat.cloud/api/1".into())
    }
}

fn harness_with_acting(
    acting: Arc<dyn crate::accounts::ActingAccountClient>,
    remote: Arc<TestFavoriteRemote>,
) -> Harness {
    let store = Arc::new(TestFavoriteStore::default());
    let auth_scope = RuntimeAuthScope::new();
    auth_scope.set("usr_self", "https://api.vrchat.cloud/api/1");
    let event_bus = RuntimeEventBus::new();
    let world_cache = Arc::new(WorldCache::new(MemoryWorldCachePort::default()));
    let coordinator = FavoriteMutationCoordinator::new(
        Arc::clone(&store) as Arc<dyn FavoriteStore>,
        remote,
        FavoriteMutationRuntimeDeps::new(
            RuntimeDiagnostics::new(),
            RuntimeSyncEngine::new(),
            event_bus.clone(),
            auth_scope,
            Arc::new(RemoteMutationGate::default()),
            Arc::clone(&world_cache),
        )
        .with_acting(acting),
    );
    Harness {
        coordinator,
        store,
        event_bus,
        world_cache,
    }
}

#[tokio::test]
async fn remote_favorite_writes_can_act_as_another_saved_account() {
    let acting = Arc::new(TestActing::default());
    let remote = Arc::new(TestFavoriteRemote::default());
    let harness = harness_with_acting(
        Arc::clone(&acting) as Arc<dyn crate::accounts::ActingAccountClient>,
        Arc::clone(&remote),
    );

    let response = harness
        .coordinator
        .add_remote_as(
            "Remote favorite mutation",
            FavoriteRemoteAddInput {
                kind: vrcx_0_contracts::VrchatFavoriteType::World,
                entity_id: "wrld_1".into(),
                tags: "worlds1".into(),
            },
            Some(&OwnerId::new("usr_other")),
        )
        .await
        .expect("acting favorite add");
    assert_eq!(response.status, 200);
    let calls = acting.calls();
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0].0, "usr_other");
    assert_eq!(calls[0].1, "POST");
    assert_eq!(calls[0].2, "favorites");
    assert!(
        remote.remote_writes().is_empty(),
        "动作身份写不能走共享主会话客户端"
    );

    let events = harness.event_bus.take_events_for_test();
    assert!(
        events.iter().any(|event| {
            event.name == "favoritesChanged"
                && event.payload["ownerUserId"] == "usr_other"
                && event.payload["remote"] == json!(true)
                && event.payload["changes"][0]["type"] == json!("remoteAdded")
        }),
        "变更投影必须归到动作账号名下"
    );
}

#[tokio::test]
async fn acting_identity_equal_to_the_active_account_keeps_the_main_session_path() {
    let acting = Arc::new(TestActing::default());
    let remote = Arc::new(TestFavoriteRemote::default());
    let harness = harness_with_acting(
        Arc::clone(&acting) as Arc<dyn crate::accounts::ActingAccountClient>,
        Arc::clone(&remote),
    );

    harness
        .coordinator
        .add_remote_as(
            "Remote favorite mutation",
            FavoriteRemoteAddInput {
                kind: vrcx_0_contracts::VrchatFavoriteType::World,
                entity_id: "wrld_1".into(),
                tags: "worlds1".into(),
            },
            Some(&OwnerId::new("usr_self")),
        )
        .await
        .expect("main session favorite add");
    assert!(acting.calls().is_empty(), "与活跃账号相同必须零回归");
    assert_eq!(remote.remote_writes().len(), 1);
}

#[tokio::test]
async fn bulk_remove_can_act_as_another_saved_account() {
    let acting = Arc::new(TestActing::default());
    let remote = Arc::new(TestFavoriteRemote::default());
    let harness = harness_with_acting(
        Arc::clone(&acting) as Arc<dyn crate::accounts::ActingAccountClient>,
        Arc::clone(&remote),
    );
    let owner = OwnerId::new("usr_other");
    let group = harness
        .store
        .create_group(Some(&owner), FavoriteEntityKind::Friend, "Other")
        .unwrap();
    harness
        .store
        .add(
            Some(&owner),
            FavoriteEntityKind::Friend,
            "usr_friend".into(),
            group.id,
        )
        .unwrap();

    let output = harness
        .coordinator
        .remove_selection_as(
            FavoriteBulkRemoveInput {
                kind: FavoriteEntityKind::Friend,
                items: vec![
                    FavoriteBulkRemoveItem {
                        key: "local:Other:usr_friend".into(),
                        source: FavoriteBulkRemoveSource::Local,
                        entity_id: "usr_friend".into(),
                        group_id: Some(group.id),
                    },
                    FavoriteBulkRemoveItem {
                        key: "remote:usr_remote".into(),
                        source: FavoriteBulkRemoveSource::Remote,
                        entity_id: "usr_remote".into(),
                        group_id: None,
                    },
                ],
            },
            Some(&owner),
        )
        .await
        .expect("acting bulk remove");

    assert_eq!(output.owner_user_id.as_str(), "usr_other");
    assert_eq!((output.succeeded, output.failed), (2, 0));
    assert!(output.local_changed);
    assert!(output.remote_changed);
    assert!(
        harness
            .store
            .list(Some(&owner), FavoriteEntityKind::Friend)
            .unwrap()
            .is_empty(),
        "本地删除必须落动作账号的 owner 分表"
    );
    let calls = acting.calls();
    assert!(
        calls.iter().any(|(owner, method, path)| {
            owner == "usr_other" && method == "DELETE" && path == "favorites/usr%5Fremote"
        }),
        "acting calls: {calls:?}"
    );
    assert!(
        remote.remote_writes().is_empty(),
        "动作身份远端写不能走共享主会话客户端"
    );
    let events = harness.event_bus.take_events_for_test();
    assert!(
        events.iter().any(|event| {
            event.name == "favoritesChanged"
                && event.payload["ownerUserId"] == "usr_other"
                && event.payload["local"] == json!(true)
                && event.payload["remote"] == json!(true)
        }),
        "变更投影必须归到动作账号名下"
    );
}

#[tokio::test]
async fn bulk_remove_aborts_remaining_items_when_acting_credentials_expire() {
    let harness = harness_with_acting(
        Arc::new(ExpiredActing),
        Arc::new(TestFavoriteRemote::default()),
    );

    let output = harness
        .coordinator
        .remove_selection_as(
            FavoriteBulkRemoveInput {
                kind: FavoriteEntityKind::Friend,
                items: vec![
                    FavoriteBulkRemoveItem {
                        key: "remote:usr_a".into(),
                        source: FavoriteBulkRemoveSource::Remote,
                        entity_id: "usr_a".into(),
                        group_id: None,
                    },
                    FavoriteBulkRemoveItem {
                        key: "remote:usr_b".into(),
                        source: FavoriteBulkRemoveSource::Remote,
                        entity_id: "usr_b".into(),
                        group_id: None,
                    },
                ],
            },
            Some(&OwnerId::new("usr_other")),
        )
        .await
        .expect("acting bulk remove result");

    assert_eq!(output.items[0].state, FavoriteBulkRemoveItemState::Failed);
    assert_eq!(
        output.items[1].state,
        FavoriteBulkRemoveItemState::NotAttempted
    );
    assert_eq!(
        output.items[1].message,
        crate::accounts::ACTING_ACCOUNT_CREDENTIALS_EXPIRED
    );
    assert_eq!(
        output.last_error.as_deref(),
        Some(crate::accounts::ACTING_ACCOUNT_CREDENTIALS_EXPIRED)
    );
}

#[tokio::test]
async fn transfer_selection_can_act_as_another_saved_account() {
    let acting = Arc::new(TestActing::default());
    let remote = Arc::new(TestFavoriteRemote::default());
    let harness = harness_with_acting(
        Arc::clone(&acting) as Arc<dyn crate::accounts::ActingAccountClient>,
        Arc::clone(&remote),
    );
    let owner = OwnerId::new("usr_other");
    let source = harness
        .store
        .create_group(Some(&owner), FavoriteEntityKind::Friend, "Source")
        .unwrap();
    harness
        .store
        .add(
            Some(&owner),
            FavoriteEntityKind::Friend,
            "usr_friend".into(),
            source.id,
        )
        .unwrap();

    let output = harness
        .coordinator
        .transfer_selection_as(
            FavoriteTransferSelectionInput {
                batches: vec![FavoriteTransferInput {
                    kind: FavoriteEntityKind::Friend,
                    mode: FavoriteTransferMode::Move,
                    source: FavoriteTransferSource {
                        location: FavoriteTransferLocation::Local,
                        group: source.id.to_string(),
                    },
                    target: FavoriteTransferTarget {
                        location: FavoriteTransferLocation::Remote,
                        group: "friends1".into(),
                        favorite_type: None,
                    },
                    items: vec![FavoriteTransferItem {
                        key: "local:Source:usr_friend".into(),
                        entity_id: "usr_friend".into(),
                        entity: None,
                    }],
                }],
            },
            Some(&owner),
        )
        .await
        .expect("acting transfer");

    assert_eq!(output.succeeded, 1);
    assert_eq!(output.failed, 0);
    assert!(output.local_changed);
    assert!(output.remote_changed);
    assert!(
        harness
            .store
            .list(Some(&owner), FavoriteEntityKind::Friend)
            .unwrap()
            .is_empty(),
        "本地源条目必须从动作账号的 owner 分表删除"
    );
    let calls = acting.calls();
    assert!(
        calls
            .iter()
            .any(|(owner, method, path)| owner == "usr_other"
                && method == "GET"
                && path == "favorites"),
        "线上收藏预检必须走动作账号"
    );
    assert!(
        calls
            .iter()
            .any(|(owner, method, path)| owner == "usr_other"
                && method == "POST"
                && path == "favorites"),
        "远端添加必须走动作账号的隔离客户端"
    );
    assert!(
        remote.remote_writes().is_empty(),
        "动作身份远端写不能走共享主会话客户端"
    );
    let events = harness.event_bus.take_events_for_test();
    assert!(
        events.iter().any(|event| {
            event.name == "favoritesChanged"
                && event.payload["ownerUserId"] == "usr_other"
                && event.payload["local"] == json!(true)
                && event.payload["remote"] == json!(true)
        }),
        "变更投影必须归到动作账号名下"
    );
}

#[tokio::test]
async fn acting_selection_with_the_active_identity_keeps_the_main_session_path() {
    let acting = Arc::new(TestActing::default());
    let remote = Arc::new(TestFavoriteRemote::default());
    let harness = harness_with_acting(
        Arc::clone(&acting) as Arc<dyn crate::accounts::ActingAccountClient>,
        Arc::clone(&remote),
    );
    let source = local_group(&harness, FavoriteEntityKind::Friend, "Source");
    let target = local_group(&harness, FavoriteEntityKind::Friend, "Target");
    harness
        .store
        .add(
            Some(&OwnerId::new("usr_self")),
            FavoriteEntityKind::Friend,
            "usr_friend".into(),
            source,
        )
        .unwrap();

    let output = harness
        .coordinator
        .transfer_selection_as(
            FavoriteTransferSelectionInput {
                batches: vec![FavoriteTransferInput {
                    kind: FavoriteEntityKind::Friend,
                    mode: FavoriteTransferMode::Move,
                    source: FavoriteTransferSource {
                        location: FavoriteTransferLocation::Local,
                        group: source.to_string(),
                    },
                    target: FavoriteTransferTarget {
                        location: FavoriteTransferLocation::Local,
                        group: target.to_string(),
                        favorite_type: None,
                    },
                    items: vec![FavoriteTransferItem {
                        key: "local:Source:usr_friend".into(),
                        entity_id: "usr_friend".into(),
                        entity: None,
                    }],
                }],
            },
            Some(&OwnerId::new("usr_self")),
        )
        .await
        .expect("main session transfer");

    assert_eq!(output.succeeded, 1);
    assert!(acting.calls().is_empty(), "与活跃账号相同必须零回归");
    assert!(remote.remote_writes().is_empty());
    assert_single_local_invalidation(&harness.event_bus);
}

#[test]
fn local_favorite_writes_can_target_another_account_owner_scope() {
    let harness = harness("local-owner-scope");
    let owner_other = OwnerId::new("usr_other");
    let group_other = harness
        .store
        .create_group(Some(&owner_other), FavoriteEntityKind::Friend, "Other")
        .unwrap()
        .id;
    // 活跃账号自己的同名分组不应被使用。
    let group_self = local_group(&harness, FavoriteEntityKind::Friend, "Self");

    harness
        .coordinator
        .add_local_for_owner(
            FavoriteEntityKind::Friend,
            "usr_friend".into(),
            group_other,
            Some(&owner_other),
        )
        .expect("local add under another owner");
    assert_eq!(
        harness
            .store
            .list(Some(&owner_other), FavoriteEntityKind::Friend)
            .unwrap()
            .len(),
        1
    );
    assert!(harness
        .store
        .list(Some(&OwnerId::new("usr_self")), FavoriteEntityKind::Friend)
        .unwrap()
        .is_empty());
    assert!(harness
        .store
        .list_custom_order(Some(&owner_other), FavoriteEntityKind::Friend)
        .unwrap()
        .iter()
        .all(|row| row.group_id != group_self));

    let events = harness.event_bus.take_events_for_test();
    assert!(events.iter().any(|event| {
        event.name == "favoritesChanged"
            && event.payload["ownerUserId"] == "usr_other"
            && event.payload["local"] == json!(true)
    }));
}
