use std::path::PathBuf;
use std::time::Duration;

use vrcx_0_application::auth::{
    AuthenticatedRuntimePhase, AutoLoginOutcome, AutoLoginStartInput, LoginSessionState,
};
use vrcx_0_application_core::{BackendRuntimeAuthStatus, BackendRuntimePhase};
use vrcx_0_core::demo_account::{demo_account_build_enabled, DEMO_ACCOUNT_USER_ID};
use vrcx_0_platform::app_paths::{AppDataDirResolution, AppDataDirSource};

use super::RuntimeHostState;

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
            "vrcx-0-demo-flow-{name}-{}-{nonce}",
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

fn headless_state(dir: &TestDir) -> RuntimeHostState {
    let app_data = dir.path.join("app-data");
    std::fs::create_dir_all(&app_data).unwrap();
    RuntimeHostState::new(crate::RuntimeHostOptions {
        realtime_origin: "http://localhost:9000".into(),
        launched_from_autostart: false,
        app_data_dir: AppDataDirResolution {
            current_dir: app_data.clone(),
            default_dir: app_data.clone(),
            persisted_dir: None,
            cli_dir: Some(app_data),
            source: AppDataDirSource::Cli,
        },
        app_version: "0.0.0-test".into(),
        profile: crate::RuntimeHostProfile::HeadlessData,
        database_maintenance_cache_dir: None,
        task_executor: None,
    })
    .expect("headless runtime state")
}

#[tokio::test]
async fn demo_account_enters_and_exits_without_network() {
    let dir = TestDir::new("enter-exit");
    let state = headless_state(&dir);
    let _ = state.start_headless_backend_runtime(None).await;

    let entered = state.enter_demo_account().expect("enter demo account");
    let LoginSessionState::Authenticated { session, snapshot } = entered else {
        panic!("demo enter must return an authenticated session");
    };
    assert_eq!(session.user_id, DEMO_ACCOUNT_USER_ID);
    let snapshot = snapshot.expect("demo snapshot");
    assert_eq!(
        snapshot.last_user_logged_in.as_deref(),
        Some(DEMO_ACCOUNT_USER_ID)
    );
    assert!(snapshot
        .saved_credentials_list
        .iter()
        .any(|credential| credential.user.id == DEMO_ACCOUNT_USER_ID
            && !credential.has_login_credentials
            && !credential.has_cookies));

    let scope = state.auth_scope_snapshot();
    assert!(scope.active);
    assert_eq!(scope.current_user_id, DEMO_ACCOUNT_USER_ID);
    let projection = state.authenticated_session_projection();
    assert_eq!(
        projection
            .session
            .as_ref()
            .map(|value| value.user_id.as_str()),
        Some(DEMO_ACCOUNT_USER_ID)
    );
    let runtime_snapshot = state.snapshot_backend_runtime();
    assert_eq!(runtime_snapshot.phase, BackendRuntimePhase::Running);
    assert_eq!(
        runtime_snapshot.auth_status,
        BackendRuntimeAuthStatus::Authenticated
    );

    // 装配后的 WebClient 走示例装饰器：示例会话下实时通道被禁用。
    assert!(state.web_client().realtime_connection_options().disabled);

    // 启动后台基线：好友名册 / 收藏 / 实时步骤都应基于内置数据完成。
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    let mut phase_snapshot = state.authenticated_runtime().snapshot();
    while phase_snapshot.phase == AuthenticatedRuntimePhase::Starting
        && tokio::time::Instant::now() < deadline
    {
        tokio::time::sleep(Duration::from_millis(20)).await;
        phase_snapshot = state.authenticated_runtime().snapshot();
    }
    assert_eq!(
        phase_snapshot.phase,
        AuthenticatedRuntimePhase::Ready,
        "demo authenticated runtime did not become ready: {phase_snapshot:?}"
    );
    assert!(phase_snapshot.friend_baseline_revision > 0);
    assert!(
        phase_snapshot.friends.detail.contains("12"),
        "friend baseline should report 12 demo friends: {}",
        phase_snapshot.friends.detail
    );
    let favorites = phase_snapshot
        .favorites_baseline
        .as_ref()
        .expect("favorites baseline");
    assert!(!favorites.stale);
    // 实时通道不连网，但会话（含好友名册）要装进实时运行时：前端的好友列表读的是它。
    assert!(phase_snapshot.realtime_transport.is_some());
    assert_eq!(
        phase_snapshot.realtime.detail,
        "Realtime transport connected."
    );
    let friend_snapshot = state
        .realtime_runtime()
        .friend_snapshot()
        .expect("demo friend roster installed in the realtime runtime");
    assert_eq!(
        friend_snapshot.friends_by_id.len(),
        12,
        "the friend panel reads the realtime roster, so it must hold the 12 demo friends"
    );

    // 前端加载 / 刷新好友列表走的是这个基线命令：示例会话就绪后它仍应返回完整的 12 人名册。
    let refreshed = vrcx_0_application_realtime::build_synced_friend_roster_baseline(
        state.authenticated_runtime().social_baseline_deps(),
        state.realtime_runtime(),
        vrcx_0_application_realtime::SocialFriendRosterBaselineInput {
            user_id: DEMO_ACCOUNT_USER_ID.to_string(),
            endpoint: friend_snapshot.endpoint.clone(),
            websocket: friend_snapshot.websocket.clone(),
            current_user_snapshot: vrcx_0_core::json::RawJson(
                vrcx_0_core::demo_account::demo_current_user_json(),
            ),
            is_first_load: false,
        },
    )
    .await
    .expect("demo roster baseline after ready");
    assert!(!refreshed.output.stale, "{}", refreshed.output.detail);
    let refreshed_snapshot = refreshed
        .output
        .snapshot
        .expect("fresh demo roster snapshot");
    assert_eq!(
        refreshed_snapshot.friends_by_id.len(),
        12,
        "roster ids after refresh: {:?}",
        refreshed_snapshot.friends_by_id.keys().collect::<Vec<_>>()
    );

    // 对照：只带编号和昵称的简化版用户信息也不能让名册变少（后端以接口返回的好友名单为准）。
    let minimal = vrcx_0_application_realtime::build_synced_friend_roster_baseline(
        state.authenticated_runtime().social_baseline_deps(),
        state.realtime_runtime(),
        vrcx_0_application_realtime::SocialFriendRosterBaselineInput {
            user_id: DEMO_ACCOUNT_USER_ID.to_string(),
            endpoint: friend_snapshot.endpoint.clone(),
            websocket: friend_snapshot.websocket.clone(),
            current_user_snapshot: vrcx_0_core::json::RawJson(serde_json::json!({
                "id": DEMO_ACCOUNT_USER_ID,
                "displayName": "示例用户 · 星野",
                "username": "demo_user"
            })),
            is_first_load: false,
        },
    )
    .await
    .expect("demo roster baseline with a minimal user snapshot");
    assert_eq!(minimal.output.count, 12, "{}", minimal.output.detail);

    let friends = vrcx_0_persistence::friends::friend_log_current_list(
        state.database().as_ref(),
        DEMO_ACCOUNT_USER_ID.to_string(),
    )
    .expect("demo friend seed");
    assert_eq!(friends.len(), 12);

    let exited = state.exit_demo_account().expect("exit demo account");
    assert_eq!(exited.last_user_logged_in, None);
    assert!(exited
        .saved_credentials_list
        .iter()
        .any(|credential| credential.user.id == DEMO_ACCOUNT_USER_ID));
    assert!(!state.auth_scope_snapshot().active);
    assert!(!state.web_client().realtime_connection_options().disabled);
    assert!(state.authenticated_session_projection().session.is_none());
    assert!(
        state.realtime_runtime().friend_snapshot().is_none(),
        "leaving the demo account must clear its roster from the realtime runtime"
    );
    let runtime_snapshot = state.snapshot_backend_runtime();
    assert_eq!(runtime_snapshot.phase, BackendRuntimePhase::Running);
    assert_eq!(
        runtime_snapshot.auth_status,
        BackendRuntimeAuthStatus::SignedOut
    );
}

#[tokio::test]
async fn auto_login_for_demo_account_enters_demo_session() {
    let dir = TestDir::new("auto-login");
    let state = headless_state(&dir);
    let _ = state.start_headless_backend_runtime(None).await;

    if !demo_account_build_enabled() {
        // 官方构建（未设置 VRCX_DEMO_ACCOUNT=1）：示例账号的自动登录快捷分支关闭，
        // 按普通账号处理。先把示例账号标成离线，避免普通路径发起真实网络探测。
        state
            .runtime_context
            .config_store()
            .set_bool("accountRealtime_usr_demo_0001", false)
            .expect("mark demo account offline");
        let outcome = state
            .start_auto_login(AutoLoginStartInput {
                user_id: DEMO_ACCOUNT_USER_ID.into(),
            })
            .await
            .expect("demo auto-login");
        assert!(
            matches!(
                outcome,
                AutoLoginOutcome::Session(LoginSessionState::Cancelled)
            ),
            "unexpected demo auto-login outcome without build flag: {outcome:?}"
        );
        assert!(!state.auth_scope_snapshot().active);
        return;
    }

    let outcome = state
        .start_auto_login(AutoLoginStartInput {
            user_id: DEMO_ACCOUNT_USER_ID.into(),
        })
        .await
        .expect("demo auto-login");
    match outcome {
        AutoLoginOutcome::Session(LoginSessionState::Authenticated { session, .. }) => {
            assert_eq!(session.user_id, DEMO_ACCOUNT_USER_ID);
        }
        other => panic!("unexpected demo auto-login outcome: {other:?}"),
    }
    assert!(state.auth_scope_snapshot().active);
    assert_eq!(
        state.auth_scope_snapshot().current_user_id,
        DEMO_ACCOUNT_USER_ID
    );
    state.exit_demo_account().expect("exit demo account");
}
