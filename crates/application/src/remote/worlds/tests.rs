use std::sync::{Arc, Mutex};

use vrcx_0_application_core::{RemoteMutationGate, RuntimeAuthScope};
use vrcx_0_contracts::vrchat_api::VrchatResponse;

use super::{
    WorldRemoteFuture, WorldRemoteOperation, WorldRemotePort, WorldRemoteRuntime, WorldRemoteScope,
    WorldResponseProjectionPort,
};

#[derive(Default)]
struct RecordingPort {
    calls: Mutex<Vec<(WorldRemoteScope, WorldRemoteOperation)>>,
}

#[derive(Default)]
struct RecordingProjection {
    responses: Mutex<Vec<VrchatResponse>>,
}

impl WorldResponseProjectionPort for RecordingProjection {
    fn hydrate(&self, response: &VrchatResponse) {
        self.responses.lock().unwrap().push(response.clone());
    }
}

impl WorldRemotePort for RecordingPort {
    fn execute(
        &self,
        scope: WorldRemoteScope,
        operation: WorldRemoteOperation,
    ) -> WorldRemoteFuture<'_> {
        self.calls.lock().unwrap().push((scope, operation));
        Box::pin(async {
            Ok(VrchatResponse {
                status: 200,
                data: r#"{"id":"wrld_test"}"#.into(),
            })
        })
    }
}

#[tokio::test]
async fn read_delegates_semantic_input_without_authenticated_scope() {
    let port = Arc::new(RecordingPort::default());
    let projection = Arc::new(RecordingProjection::default());
    let runtime = WorldRemoteRuntime::new(
        RuntimeAuthScope::new(),
        Arc::new(RemoteMutationGate::default()),
        port.clone(),
        projection.clone(),
    );

    runtime
        .list_by_user(
            " usr_test ".into(),
            50,
            100,
            super::WorldSearchSort::Updated,
            super::QueryOrder::Descending,
            super::ReleaseStatusFilter::All,
        )
        .await
        .unwrap();

    let calls = port.calls.lock().unwrap();
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0].0, WorldRemoteScope::Public);
    assert_eq!(
        calls[0].1,
        WorldRemoteOperation::ListByUser {
            user_id: "usr_test".into(),
            n: 50,
            offset: 100,
            sort: super::WorldSearchSort::Updated,
            order: super::QueryOrder::Descending,
            release_status: super::ReleaseStatusFilter::All,
        }
    );
    assert!(projection.responses.lock().unwrap().is_empty());
}

#[tokio::test]
async fn mutation_requires_authentication_before_calling_the_port() {
    let port = Arc::new(RecordingPort::default());
    let projection = Arc::new(RecordingProjection::default());
    let runtime = WorldRemoteRuntime::new(
        RuntimeAuthScope::new(),
        Arc::new(RemoteMutationGate::default()),
        port.clone(),
        projection.clone(),
    );

    let error = runtime.delete("wrld_test".into()).await.unwrap_err();

    assert_eq!(
        error.to_string(),
        "VRChat mutation requires an authenticated session."
    );
    assert!(port.calls.lock().unwrap().is_empty());
    assert!(projection.responses.lock().unwrap().is_empty());
}

#[tokio::test]
async fn mutation_passes_captured_identity_to_the_port() {
    let auth_scope = RuntimeAuthScope::new();
    auth_scope.set("usr_current", "https://api.example.test/api/1");
    let port = Arc::new(RecordingPort::default());
    let projection = Arc::new(RecordingProjection::default());
    let runtime = WorldRemoteRuntime::new(
        auth_scope,
        Arc::new(RemoteMutationGate::default()),
        port.clone(),
        projection.clone(),
    );

    runtime.publish(" wrld_test ".into()).await.unwrap();

    let calls = port.calls.lock().unwrap();
    assert_eq!(calls.len(), 1);
    assert_eq!(
        calls[0].0,
        WorldRemoteScope::Authenticated {
            current_user_id: "usr_current".into(),
            endpoint: "https://api.example.test/api/1".into(),
        }
    );
    assert_eq!(
        calls[0].1,
        WorldRemoteOperation::Publish {
            world_id: "wrld_test".into(),
        }
    );
    assert_eq!(projection.responses.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn rating_set_is_an_authenticated_mutation_that_does_not_hydrate_the_world() {
    let auth_scope = RuntimeAuthScope::new();
    auth_scope.set("usr_current", "https://api.example.test/api/1");
    let port = Arc::new(RecordingPort::default());
    let projection = Arc::new(RecordingProjection::default());
    let runtime = WorldRemoteRuntime::new(
        auth_scope,
        Arc::new(RemoteMutationGate::default()),
        port.clone(),
        projection.clone(),
    );

    runtime
        .rating_set(" wrld_test ".into(), Some(super::WorldRatingValue::Like))
        .await
        .unwrap();

    let calls = port.calls.lock().unwrap();
    assert_eq!(calls.len(), 1);
    assert!(matches!(calls[0].0, WorldRemoteScope::Authenticated { .. }));
    assert_eq!(
        calls[0].1,
        WorldRemoteOperation::RatingSet {
            world_id: "wrld_test".into(),
            value: Some(super::WorldRatingValue::Like),
        }
    );
    assert!(projection.responses.lock().unwrap().is_empty());
}

fn tags_input() -> super::WorldTagsUpdateInput {
    super::WorldTagsUpdateInput {
        world_id: " wrld_test ".into(),
        existing_tags: vec![
            "author_tag_old".into(),
            "content_custom".into(),
            "content_horror".into(),
            "debug_allowed".into(),
            "feature_emoji_disabled".into(),
            "admin_only".into(),
        ],
        existing_disabled_prop_abilities: vec!["player_movement".into(), "future_ability".into()],
        author_tags: "alpha, beta".into(),
        content_tags: String::new(),
        avatar_scaling_disabled: true,
        focus_view_disabled: false,
        debug_allowed: true,
        content_horror: false,
        content_gore: false,
        content_violence: false,
        content_adult: true,
        content_sex: false,
        emoji: true,
        stickers: false,
        pedestals: true,
        prints: true,
        drones: true,
        props: true,
        third_person: false,
        prop_movement: false,
    }
}

#[test]
fn tag_plan_matches_the_legacy_dialog_and_keeps_unknown_tags() {
    let (tags, abilities) = super::plan_world_tags(&tags_input());

    assert_eq!(
        tags,
        vec![
            "author_tag_alpha".to_string(),
            "author_tag_beta".to_string(),
            "content_custom".to_string(),
            "admin_only".to_string(),
            "content_adult".to_string(),
            "debug_allowed".to_string(),
            "feature_avatar_scaling_disabled".to_string(),
            "feature_stickers_disabled".to_string(),
            "feature_third_person_view_disabled".to_string(),
        ]
    );
    assert_eq!(
        abilities,
        vec!["future_ability".to_string(), "player_movement".to_string()]
    );
}

#[test]
fn tag_plan_respects_explicit_clears_and_deduplicates() {
    let mut input = tags_input();
    input.author_tags = "alpha, alpha, ".into();
    input.content_tags = "custom, horror, ".into();
    input.existing_tags = vec!["content_custom".into()];
    input.existing_disabled_prop_abilities = vec!["player_movement".into(), "a".into(), "a".into()];
    input.prop_movement = true;
    input.avatar_scaling_disabled = false;
    input.debug_allowed = false;
    input.content_adult = false;
    input.stickers = true;
    input.third_person = true;

    let (tags, abilities) = super::plan_world_tags(&input);

    assert_eq!(
        tags,
        vec!["author_tag_alpha".to_string(), "content_custom".to_string()]
    );
    assert_eq!(abilities, vec!["a".to_string()]);
}

#[tokio::test]
async fn save_tags_rejects_an_empty_world_id_before_any_request() {
    let auth_scope = RuntimeAuthScope::new();
    auth_scope.set("usr_current", "https://api.example.test/api/1");
    let port = Arc::new(RecordingPort::default());
    let runtime = WorldRemoteRuntime::new(
        auth_scope,
        Arc::new(RemoteMutationGate::default()),
        port.clone(),
        Arc::new(RecordingProjection::default()),
    );
    let mut input = tags_input();
    input.world_id = "  ".into();

    let error = runtime.save_tags(input, None).await.unwrap_err();

    assert_eq!(error.to_string(), "VrchatWorldTagsSet requires worldId.");
    assert!(port.calls.lock().unwrap().is_empty());
}

#[tokio::test]
async fn save_tags_uses_the_main_session_by_default() {
    let auth_scope = RuntimeAuthScope::new();
    auth_scope.set("usr_current", "https://api.example.test/api/1");
    let port = Arc::new(RecordingPort::default());
    let projection = Arc::new(RecordingProjection::default());
    let runtime = WorldRemoteRuntime::new(
        auth_scope,
        Arc::new(RemoteMutationGate::default()),
        port.clone(),
        projection.clone(),
    );

    let output = runtime.save_tags(tags_input(), None).await.unwrap();

    assert_eq!(output.response.status, 200);
    assert!(output.tags.contains(&"author_tag_alpha".to_string()));
    let calls = port.calls.lock().unwrap();
    assert_eq!(calls.len(), 1);
    let WorldRemoteOperation::Save { world_id, params } = &calls[0].1 else {
        panic!("expected a world save operation");
    };
    assert_eq!(world_id, "wrld_test");
    assert_eq!(params.id, "wrld_test");
    assert_eq!(
        params.tags.as_deref().unwrap().first().map(String::as_str),
        Some("author_tag_alpha")
    );
    assert_eq!(
        params.disabled_prop_abilities.as_deref(),
        Some(&["future_ability".to_string(), "player_movement".to_string()][..])
    );
    assert_eq!(projection.responses.lock().unwrap().len(), 1);
}

struct FakeActing {
    calls: Mutex<Vec<(String, vrcx_0_contracts::vrchat_api::VrchatRequest)>>,
}

impl crate::accounts::ActingAccountClient for FakeActing {
    fn send<'a>(
        &'a self,
        acting_user_id: &'a vrcx_0_core::OwnerId,
        request: vrcx_0_contracts::vrchat_api::VrchatRequest,
        _scope: vrcx_0_contracts::vrchat_api::VrchatScope,
    ) -> crate::accounts::ActingAccountFuture<'a> {
        self.calls
            .lock()
            .unwrap()
            .push((acting_user_id.as_str().to_string(), request));
        Box::pin(async {
            Ok(VrchatResponse {
                status: 200,
                data: r#"{"id":"wrld_test"}"#.into(),
            })
        })
    }

    fn endpoint(
        &self,
        _acting_user_id: &vrcx_0_core::OwnerId,
    ) -> vrcx_0_application_core::Result<String> {
        Ok("https://api.other.test/api/1".into())
    }
}

#[tokio::test]
async fn save_tags_with_another_account_uses_the_isolated_client() {
    let auth_scope = RuntimeAuthScope::new();
    auth_scope.set("usr_current", "https://api.example.test/api/1");
    let port = Arc::new(RecordingPort::default());
    let acting = Arc::new(FakeActing {
        calls: Mutex::new(Vec::new()),
    });
    let runtime = WorldRemoteRuntime::new(
        auth_scope,
        Arc::new(RemoteMutationGate::default()),
        port.clone(),
        Arc::new(RecordingProjection::default()),
    )
    .with_acting(acting.clone());

    let owner = vrcx_0_core::OwnerId::new("usr_other");
    let output = runtime.save_tags(tags_input(), Some(&owner)).await.unwrap();

    assert_eq!(output.response.status, 200);
    assert!(
        port.calls.lock().unwrap().is_empty(),
        "main session must not be touched"
    );
    let calls = acting.calls.lock().unwrap();
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0].0, "usr_other");
    assert_eq!(calls[0].1.method.as_deref(), Some("PUT"));
    assert_eq!(calls[0].1.path.as_deref(), Some("worlds/wrld%5Ftest"));
    assert_eq!(
        calls[0].1.endpoint.as_deref(),
        Some("https://api.other.test/api/1")
    );
    let body = calls[0].1.body.as_json().unwrap();
    assert_eq!(body["id"], "wrld_test");
    assert_eq!(body["tags"][0], "author_tag_alpha");
    assert_eq!(
        body["disabledPropAbilities"],
        serde_json::json!(["future_ability", "player_movement"])
    );
    assert!(body.get("name").is_none());
    assert!(body.get("urlList").is_none());
}

#[tokio::test]
async fn save_tags_for_the_active_account_stays_on_the_main_session() {
    let auth_scope = RuntimeAuthScope::new();
    auth_scope.set("usr_current", "https://api.example.test/api/1");
    let port = Arc::new(RecordingPort::default());
    let acting = Arc::new(FakeActing {
        calls: Mutex::new(Vec::new()),
    });
    let runtime = WorldRemoteRuntime::new(
        auth_scope,
        Arc::new(RemoteMutationGate::default()),
        port.clone(),
        Arc::new(RecordingProjection::default()),
    )
    .with_acting(acting.clone());

    let owner = vrcx_0_core::OwnerId::new("usr_current");
    runtime.save_tags(tags_input(), Some(&owner)).await.unwrap();

    assert_eq!(port.calls.lock().unwrap().len(), 1);
    assert!(acting.calls.lock().unwrap().is_empty());
}
