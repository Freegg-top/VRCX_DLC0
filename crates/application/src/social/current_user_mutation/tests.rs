use std::sync::{Arc, Mutex};

use vrcx_0_application_core::{
    CallRecorder, RemoteMutationGate, RuntimeAuthScope, RuntimeAuthScopeSnapshot,
};
use vrcx_0_contracts::vrchat_api::VrchatResponse;
use vrcx_0_core::OwnerId;

use super::{
    CurrentUserMutationFuture, CurrentUserMutationPort, CurrentUserMutationRequest,
    CurrentUserMutationRuntime, CurrentUserProfileUpdateRequest,
    CurrentUserQueryInvalidationFuture, CurrentUserUpdateRequest, ProfileBackgroundType,
    VrchatCurrentUserBadgeInput, VrchatCurrentUserProfileUpdateInput, VrchatCurrentUserTagsInput,
    VrchatCurrentUserUpdateInput,
};
use crate::social::{ProfileBioRecord, ProfileBioStore};

struct FakePort {
    response_status: i32,
    calls: CallRecorder<(RuntimeAuthScopeSnapshot, CurrentUserMutationRequest)>,
    invalidations: CallRecorder<RuntimeAuthScopeSnapshot>,
    switch_scope_during_execute: Option<RuntimeAuthScope>,
}

impl FakePort {
    fn new(response_status: i32) -> Self {
        Self {
            response_status,
            calls: CallRecorder::default(),
            invalidations: CallRecorder::default(),
            switch_scope_during_execute: None,
        }
    }
}

impl CurrentUserMutationPort for FakePort {
    fn execute<'a>(
        &'a self,
        scope: RuntimeAuthScopeSnapshot,
        request: CurrentUserMutationRequest,
    ) -> CurrentUserMutationFuture<'a> {
        Box::pin(async move {
            self.calls.record((scope, request));
            if let Some(auth_scope) = self.switch_scope_during_execute.as_ref() {
                auth_scope.set("usr_switched", "https://api.example.test/api/1");
            }
            Ok(VrchatResponse {
                status: self.response_status,
                data: "{}".to_string(),
            })
        })
    }

    fn invalidate_user_query<'a>(
        &'a self,
        scope: RuntimeAuthScopeSnapshot,
    ) -> CurrentUserQueryInvalidationFuture<'a> {
        Box::pin(async move {
            self.invalidations.record(scope);
        })
    }
}

fn runtime(port: Arc<FakePort>) -> (CurrentUserMutationRuntime, RuntimeAuthScope) {
    let auth_scope = RuntimeAuthScope::new();
    auth_scope.set("usr_current", "https://api.example.test/api/1");
    (
        CurrentUserMutationRuntime::new(
            auth_scope.clone(),
            Arc::new(RemoteMutationGate::default()),
            port,
        ),
        auth_scope,
    )
}

fn gradient_request() -> CurrentUserProfileUpdateRequest {
    CurrentUserProfileUpdateRequest {
        background_type: Some(ProfileBackgroundType::Gradient),
        background_gradient_bottom: Some("21385B".into()),
        background_gradient_top: Some("5d3f86".into()),
        ..Default::default()
    }
}

#[tokio::test]
async fn successful_profile_update_uses_captured_scope_and_invalidates_the_user_query() {
    let port = Arc::new(FakePort::new(200));
    let (runtime, _) = runtime(Arc::clone(&port));

    let response = runtime
        .update_profile(VrchatCurrentUserProfileUpdateInput {
            params: gradient_request(),
        })
        .await
        .unwrap();

    assert_eq!(response.status, 200);
    let calls = port.calls.snapshot();
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0].0.current_user_id, "usr_current");
    assert_eq!(
        calls[0].1,
        CurrentUserMutationRequest::Profile(gradient_request())
    );
    assert_eq!(port.invalidations.len(), 1);
}

#[tokio::test]
async fn non_success_response_does_not_invalidate_the_user_query() {
    let port = Arc::new(FakePort::new(400));
    let (runtime, _) = runtime(Arc::clone(&port));

    runtime
        .update_user(VrchatCurrentUserUpdateInput {
            params: CurrentUserUpdateRequest::default(),
            acting_user_id: None,
        })
        .await
        .unwrap();

    assert!(port.invalidations.is_empty());
}

#[tokio::test]
async fn badge_update_preserves_the_existing_no_invalidation_policy() {
    let port = Arc::new(FakePort::new(200));
    let (runtime, _) = runtime(Arc::clone(&port));

    runtime
        .update_badge(VrchatCurrentUserBadgeInput {
            badge_id: "bdg_test".into(),
            hidden: true,
            showcased: false,
        })
        .await
        .unwrap();

    assert_eq!(
        port.calls.snapshot()[0].1,
        CurrentUserMutationRequest::Badge {
            badge_id: "bdg_test".into(),
            hidden: true,
            showcased: false,
        }
    );
    assert!(port.invalidations.is_empty());
}

#[tokio::test]
async fn inactive_scope_rejects_mutation_before_calling_the_port() {
    let port = Arc::new(FakePort::new(200));
    let runtime = CurrentUserMutationRuntime::new(
        RuntimeAuthScope::new(),
        Arc::new(RemoteMutationGate::default()),
        Arc::clone(&port) as Arc<dyn CurrentUserMutationPort>,
    );

    let error = runtime
        .add_tags(VrchatCurrentUserTagsInput {
            tags: vec!["system_test".into()],
        })
        .await
        .unwrap_err();

    assert_eq!(
        error.to_string(),
        "Current-user tags mutation requires an authenticated session."
    );
    assert!(port.calls.is_empty());
}

#[tokio::test]
async fn scope_change_during_remote_call_rejects_result_and_skips_invalidation() {
    let auth_scope = RuntimeAuthScope::new();
    auth_scope.set("usr_current", "https://api.example.test/api/1");
    let port = Arc::new(FakePort {
        response_status: 200,
        calls: CallRecorder::default(),
        invalidations: CallRecorder::default(),
        switch_scope_during_execute: Some(auth_scope.clone()),
    });
    let runtime = CurrentUserMutationRuntime::new(
        auth_scope,
        Arc::new(RemoteMutationGate::default()),
        Arc::clone(&port) as Arc<dyn CurrentUserMutationPort>,
    );

    let error = runtime
        .remove_tags(VrchatCurrentUserTagsInput {
            tags: vec!["system_test".into()],
        })
        .await
        .unwrap_err();

    assert_eq!(
        error.to_string(),
        "Current-user tags mutation authentication scope changed."
    );
    assert!(port.invalidations.is_empty());
}

/// 动作身份：记录发送到隔离客户端的请求。
#[derive(Default)]
struct FakeActing {
    requests: std::sync::Mutex<Vec<(String, vrcx_0_contracts::vrchat_api::VrchatRequest)>>,
}

impl crate::accounts::ActingAccountClient for FakeActing {
    fn send<'a>(
        &'a self,
        acting_user_id: &'a vrcx_0_core::OwnerId,
        request: vrcx_0_contracts::vrchat_api::VrchatRequest,
        _scope: vrcx_0_contracts::vrchat_api::VrchatScope,
    ) -> crate::accounts::ActingAccountFuture<'a> {
        Box::pin(async move {
            self.requests
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .push((acting_user_id.as_str().to_string(), request));
            Ok(VrchatResponse {
                status: 200,
                data: "{}".into(),
            })
        })
    }

    fn endpoint(
        &self,
        _acting_user_id: &vrcx_0_core::OwnerId,
    ) -> vrcx_0_application_core::Result<String> {
        Ok("https://api.vrchat.cloud/api/1".into())
    }
}

fn status_update(acting_user_id: Option<&str>) -> VrchatCurrentUserUpdateInput {
    VrchatCurrentUserUpdateInput {
        params: CurrentUserUpdateRequest {
            status: Some(vrcx_0_core::friends::UserStatus::Busy),
            status_description: Some("moved".into()),
            ..Default::default()
        },
        acting_user_id: acting_user_id.map(vrcx_0_core::OwnerId::new),
    }
}

#[tokio::test]
async fn acting_identity_status_update_uses_the_isolated_client() {
    let port = Arc::new(FakePort::new(200));
    let (runtime, _) = runtime(Arc::clone(&port));
    let acting = Arc::new(FakeActing::default());
    let runtime = runtime.with_acting(acting.clone());

    let response = runtime
        .update_user(status_update(Some("usr_other")))
        .await
        .unwrap();

    assert_eq!(response.status, 200);
    assert!(
        port.calls.snapshot().is_empty(),
        "an acting identity must not touch the main session transport"
    );
    let requests = acting
        .requests
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    assert_eq!(requests.len(), 1);
    assert_eq!(requests[0].0, "usr_other");
    assert_eq!(
        requests[0].1.endpoint.as_deref(),
        Some("https://api.vrchat.cloud/api/1")
    );
    assert_eq!(requests[0].1.path.as_deref(), Some("users/usr%5Fother"));
}

#[tokio::test]
async fn missing_acting_identity_keeps_the_main_client_path() {
    let port = Arc::new(FakePort::new(200));
    let (runtime, _) = runtime(Arc::clone(&port));
    let acting = Arc::new(FakeActing::default());
    let runtime = runtime.with_acting(acting.clone());

    runtime.update_user(status_update(None)).await.unwrap();

    assert_eq!(port.calls.snapshot().len(), 1);
    assert!(acting
        .requests
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .is_empty());
}

#[tokio::test]
async fn acting_identity_equal_to_the_active_account_keeps_the_main_client_path() {
    let port = Arc::new(FakePort::new(200));
    let (runtime, _) = runtime(Arc::clone(&port));
    let acting = Arc::new(FakeActing::default());
    let runtime = runtime.with_acting(acting.clone());

    runtime
        .update_user(status_update(Some("usr_current")))
        .await
        .unwrap();

    assert_eq!(port.calls.snapshot().len(), 1);
    assert!(acting
        .requests
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .is_empty());
}

#[tokio::test]
async fn acting_identity_without_a_client_reports_unavailable() {
    let port = Arc::new(FakePort::new(200));
    let (runtime, _) = runtime(Arc::clone(&port));

    let error = runtime
        .update_user(status_update(Some("usr_other")))
        .await
        .unwrap_err();

    assert_eq!(
        error.to_string(),
        "acting account client is unavailable on this host."
    );
    assert!(port.calls.snapshot().is_empty());
}

#[derive(Default)]
struct RecordingProfileBioStore {
    observed: Mutex<Vec<(String, String, String)>>,
}

impl RecordingProfileBioStore {
    fn observed(&self) -> Vec<(String, String, String)> {
        self.observed
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone()
    }
}

impl ProfileBioStore for RecordingProfileBioStore {
    fn checked_user_ids(
        &self,
        _owner: &OwnerId,
        _checked_since: &str,
    ) -> vrcx_0_application_core::Result<std::collections::HashSet<String>> {
        Ok(std::collections::HashSet::new())
    }

    fn last_seen(
        &self,
        _owner: &OwnerId,
        _user_id: &str,
    ) -> vrcx_0_application_core::Result<Option<ProfileBioRecord>> {
        Ok(None)
    }

    fn record(
        &self,
        _owner: &OwnerId,
        _user_id: &str,
        _record: &ProfileBioRecord,
    ) -> vrcx_0_application_core::Result<()> {
        Ok(())
    }

    fn mark_checked(
        &self,
        _owner: &OwnerId,
        _user_id: &str,
        _checked_at: &str,
    ) -> vrcx_0_application_core::Result<()> {
        Ok(())
    }

    fn next_stale_friend(
        &self,
        _owner: &OwnerId,
        _checked_before: &str,
    ) -> vrcx_0_application_core::Result<Option<String>> {
        Ok(None)
    }

    fn observe_self_bio(
        &self,
        owner: &OwnerId,
        bio: &str,
        observed_at: &str,
    ) -> vrcx_0_application_core::Result<()> {
        self.observed
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .push((
                owner.as_str().to_string(),
                bio.to_string(),
                observed_at.to_string(),
            ));
        Ok(())
    }
}

#[tokio::test]
async fn successful_update_profile_with_a_bio_records_the_self_profile_bio() {
    let port = Arc::new(FakePort::new(200));
    let (runtime, _) = runtime(Arc::clone(&port));
    let bio_store = Arc::new(RecordingProfileBioStore::default());
    let runtime = runtime.with_profile_bio(bio_store.clone());

    let response = runtime
        .update_profile(VrchatCurrentUserProfileUpdateInput {
            params: CurrentUserProfileUpdateRequest {
                bio: Some("new bio".into()),
                ..Default::default()
            },
        })
        .await
        .unwrap();

    assert_eq!(response.status, 200);
    let observed = bio_store.observed();
    assert_eq!(observed.len(), 1);
    assert_eq!(observed[0].0, "usr_current");
    assert_eq!(observed[0].1, "new bio");
    assert!(!observed[0].2.is_empty());
}

#[tokio::test]
async fn failed_update_profile_does_not_record_a_bio_observation() {
    let port = Arc::new(FakePort::new(400));
    let (runtime, _) = runtime(Arc::clone(&port));
    let bio_store = Arc::new(RecordingProfileBioStore::default());
    let runtime = runtime.with_profile_bio(bio_store.clone());

    runtime
        .update_profile(VrchatCurrentUserProfileUpdateInput {
            params: CurrentUserProfileUpdateRequest {
                bio: Some("ignored".into()),
                ..Default::default()
            },
        })
        .await
        .unwrap();

    assert!(bio_store.observed().is_empty());
}
