use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};
use vrcx_0_application_core::{ConfigStore, MemoryConfigStore, RuntimeAuthScope};
use vrcx_0_contracts::vrchat_api::{vrchat_response, VrchatResponse};

use super::types::{
    AddAccountCancelInput, AddAccountDevicePollInput, AddAccountStartInput, AddAccountState,
    AddAccountVerifyInput,
};
use super::AddAccountSession;
use crate::auth::test_support::MemoryAuthSessionCookies;
use crate::auth::{
    record_login_success, AuthCredentialStore, AuthSessionCookies, LoginApi, LoginApiFuture,
    LoginRemoteOperation, LoginSuccessRecordInput, SavedCredentialRecordMode, TwoFactorMethod,
};

const OWNER_ID: &str = "usr_owner";
const OWNER_COOKIES: &str = "auth=owner-session";
const NEW_ACCOUNT_COOKIES: &str = "auth=account-b";

struct FakeLoginApi {
    responses: Mutex<VecDeque<std::result::Result<VrchatResponse, String>>>,
    calls: Mutex<Vec<String>>,
    cookie_sink: Option<Arc<dyn AuthSessionCookies>>,
    cookie_writes: Mutex<Vec<(String, String)>>,
}

impl FakeLoginApi {
    fn new(responses: Vec<(i32, Value)>) -> Self {
        Self {
            responses: Mutex::new(
                responses
                    .into_iter()
                    .map(|(status, body)| Ok(vrchat_response(status, body.to_string())))
                    .collect(),
            ),
            calls: Mutex::new(Vec::new()),
            cookie_sink: None,
            cookie_writes: Mutex::new(Vec::new()),
        }
    }

    fn with_cookie_sink(mut self, cookies: Arc<dyn AuthSessionCookies>) -> Self {
        self.cookie_sink = Some(cookies);
        self
    }

    /// 模拟服务端在该请求成功后下发 Set-Cookie。
    fn write_cookies_on(mut self, operation: &str, cookies: &str) -> Self {
        self.cookie_writes
            .get_mut()
            .unwrap()
            .push((operation.to_string(), cookies.to_string()));
        self
    }

    fn call_names(&self) -> Vec<String> {
        self.calls.lock().unwrap().clone()
    }
}

impl LoginApi for FakeLoginApi {
    fn execute(&self, operation: LoginRemoteOperation) -> LoginApiFuture<'_> {
        Box::pin(async move {
            let name = operation_name(&operation);
            self.calls.lock().unwrap().push(name.to_string());
            let write = self
                .cookie_writes
                .lock()
                .unwrap()
                .iter()
                .find(|(operation, _)| operation == name)
                .map(|(_, cookies)| cookies.clone());
            if let (Some(cookies), Some(sink)) = (write, self.cookie_sink.as_ref()) {
                sink.set(&cookies)?;
            }
            let next = self
                .responses
                .lock()
                .unwrap()
                .pop_front()
                .expect("test queued too few fake responses");
            next.map_err(vrcx_0_application_core::Error::Custom)
        })
    }
}

fn operation_name(operation: &LoginRemoteOperation) -> &'static str {
    match operation {
        LoginRemoteOperation::Config { .. } => "config",
        LoginRemoteOperation::CurrentUser { .. } => "current_user",
        LoginRemoteOperation::BasicLogin { .. } => "basic_login",
        LoginRemoteOperation::VerifyTotp { .. } => "verify_totp",
        LoginRemoteOperation::VerifyEmailOtp { .. } => "verify_email_otp",
        LoginRemoteOperation::VerifyOtp { .. } => "verify_otp",
        LoginRemoteOperation::DeviceCode { .. } => "device_code",
        LoginRemoteOperation::DeviceStatus { .. } => "device_status",
    }
}

fn owner_user() -> Value {
    json!({ "id": OWNER_ID, "displayName": "Account A" })
}

fn new_account_user() -> Value {
    json!({
        "id": "usr_b",
        "displayName": "Account B",
        "username": "account_b",
        "iconUrl": "https://example.test/icon.png",
    })
}

fn device_code_body(expires_in: u64) -> Value {
    json!({
        "deviceCode": "dev_1",
        "verificationUrlComplete": "https://vrchat.com/home/device?code=ABCD",
        "interval": 5,
        "expiresIn": expires_in
    })
}

struct TestEnv {
    config: Arc<MemoryConfigStore>,
    active_cookies: Arc<MemoryAuthSessionCookies>,
    isolated_cookies: Arc<MemoryAuthSessionCookies>,
    auth_scope: RuntimeAuthScope,
}

/// 构造一个“账号 A 已登录且活跃”的环境：主 cookie jar 有 A 的会话，
/// lastUserLoggedIn 指向 A，auth_scope 投影到 A；隔离 jar 为空。
fn logged_in_owner_env() -> TestEnv {
    let config = Arc::new(MemoryConfigStore::default());
    let active_cookies = Arc::new(MemoryAuthSessionCookies::default());
    active_cookies.set(OWNER_COOKIES).unwrap();
    record_login_success(
        config.as_ref(),
        active_cookies.as_ref(),
        LoginSuccessRecordInput {
            user: owner_user().into(),
            login_params: json!({ "username": "owner@example.test", "password": "owner-secret" })
                .into(),
            stored_login_params: None,
            record: SavedCredentialRecordMode::WithPassword,
        },
    )
    .unwrap();
    let auth_scope = RuntimeAuthScope::new();
    auth_scope.set_identity(OWNER_ID, "Account A", "https://api.vrchat.cloud/api/1");

    TestEnv {
        config,
        active_cookies,
        isolated_cookies: Arc::new(MemoryAuthSessionCookies::default()),
        auth_scope,
    }
}

fn add_account_session(api: Arc<dyn LoginApi>, env: &TestEnv) -> AddAccountSession {
    let isolated: Arc<dyn AuthSessionCookies> = env.isolated_cookies.clone();
    let config: Arc<dyn AuthCredentialStore> = env.config.clone();
    AddAccountSession::new(api, isolated, config)
}

fn password_start(username: &str, password: &str, save_credentials: bool) -> AddAccountStartInput {
    AddAccountStartInput::Password {
        username: username.into(),
        password: password.into(),
        save_credentials,
    }
}

fn verify_input(attempt_id: &str, method: TwoFactorMethod, code: &str) -> AddAccountVerifyInput {
    AddAccountVerifyInput {
        attempt_id: attempt_id.into(),
        method,
        code: code.into(),
    }
}

fn assert_owner_session_untouched(env: &TestEnv) {
    assert_eq!(env.active_cookies.get(), OWNER_COOKIES);
    let snapshot = env.auth_scope.snapshot();
    assert_eq!(snapshot.current_user_id, OWNER_ID);
    assert_eq!(snapshot.endpoint, "https://api.vrchat.cloud/api/1");
    assert!(snapshot.active);
}

fn saved_credential<'a>(
    snapshot: &'a crate::auth::SavedAuthSnapshot,
    user_id: &str,
) -> &'a crate::auth::SavedCredentialSnapshot {
    snapshot
        .saved_credentials_list
        .iter()
        .find(|credential| credential.user.id == user_id)
        .expect("account is listed in saved credentials")
}

#[tokio::test]
async fn password_login_adds_the_account_without_touching_the_active_session() {
    let env = logged_in_owner_env();
    let api = Arc::new(
        FakeLoginApi::new(vec![(200, json!({})), (200, new_account_user())])
            .with_cookie_sink(env.isolated_cookies.clone())
            .write_cookies_on("basic_login", NEW_ACCOUNT_COOKIES),
    );
    let session = add_account_session(api.clone(), &env);

    let state = session
        .start(password_start("b@example.test", "b-secret", true))
        .await;

    let AddAccountState::Success { account, snapshot } = state else {
        panic!("expected Success, got {state:?}");
    };
    assert_eq!(account.user.id, "usr_b");
    assert_eq!(account.user.display_name.as_deref(), Some("Account B"));
    assert!(account.has_login_credentials, "密码应写入凭据");
    assert!(account.has_cookies, "隔离 jar 的 cookies 应写入凭据");
    assert_eq!(account.endpoint, "https://api.vrchat.cloud/api/1");

    // 新账号与仍然活跃的账号 A 都在列表里，lastUserLoggedIn 仍指向 A。
    assert!(snapshot
        .saved_credentials_list
        .iter()
        .any(|credential| credential.user.id == OWNER_ID));
    let new_account = saved_credential(&snapshot, "usr_b");
    assert!(new_account.has_login_credentials);
    assert!(new_account.has_cookies);
    assert_eq!(snapshot.last_user_logged_in.as_deref(), Some(OWNER_ID));

    // B 的 cookies 落在隔离 jar，绝不会覆盖主会话 cookie；A 的活跃会话投影不变。
    assert_eq!(env.isolated_cookies.get(), NEW_ACCOUNT_COOKIES);
    assert_owner_session_untouched(&env);
    assert_eq!(api.call_names(), ["config", "basic_login"]);

    // 桌面：成功路径显式写入 accountRealtime_<userId> = true。
    // 安卓：**不写键** —— 键缺失 = 温备轮询照跑 + 第二通道按平台默认关闭（省电档）。
    // 显式写 false 会被温备 worker 当「按账号停用」整轮跳过（聚合列表里没有它的好友）。
    let seeded = env
        .config
        .get_raw("accountRealtime_usr_b")
        .expect("read raw realtime switch");
    if crate::accounts::account_realtime_channel_default_enabled() {
        assert_eq!(seeded.as_deref(), Some("true"));
    } else {
        assert_eq!(seeded, None);
    }
    // 已有账号的键没有被顺手改写（仍是默认 false）。
    assert!(!env
        .config
        .get_bool(&format!("accountRealtime_{OWNER_ID}"), false)
        .expect("read owner realtime switch"));
}

#[tokio::test]
async fn password_login_without_saving_credentials_lists_the_account_without_secrets() {
    let env = logged_in_owner_env();
    let api = Arc::new(
        FakeLoginApi::new(vec![(200, json!({})), (200, new_account_user())])
            .with_cookie_sink(env.isolated_cookies.clone())
            .write_cookies_on("basic_login", NEW_ACCOUNT_COOKIES),
    );
    let session = add_account_session(api, &env);

    let state = session
        .start(password_start("b@example.test", "b-secret", false))
        .await;

    let AddAccountState::Success { account, snapshot } = state else {
        panic!("expected Success, got {state:?}");
    };
    assert!(!account.has_login_credentials);
    assert!(!account.has_cookies);
    assert_eq!(
        saved_credential(&snapshot, "usr_b").login_params.username,
        "b@example.test"
    );
    assert_eq!(snapshot.last_user_logged_in.as_deref(), Some(OWNER_ID));
    assert_owner_session_untouched(&env);
}

#[tokio::test]
async fn two_factor_retry_reuses_the_attempt_and_then_adds_the_account() {
    let env = logged_in_owner_env();
    let api = Arc::new(
        FakeLoginApi::new(vec![
            (200, json!({})),
            (
                200,
                json!({ "requiresTwoFactorAuth": ["totp", "emailOtp"] }),
            ),
            (400, json!({ "error": { "message": "Invalid code" } })),
            (200, json!({})),
            (200, new_account_user()),
        ])
        .with_cookie_sink(env.isolated_cookies.clone())
        .write_cookies_on("verify_totp", NEW_ACCOUNT_COOKIES),
    );
    let session = add_account_session(api.clone(), &env);

    let state = session
        .start(password_start("b@example.test", "b-secret", true))
        .await;
    let AddAccountState::TwoFactorRequired {
        attempt_id,
        methods,
        ..
    } = state
    else {
        panic!("expected TwoFactorRequired, got {state:?}");
    };
    assert!(!attempt_id.is_empty());
    assert_eq!(methods.len(), 2);

    // 错误验证码：回到同一个 attempt，可继续输入。
    let retry = session
        .verify_two_factor(verify_input(&attempt_id, TwoFactorMethod::Totp, "000000"))
        .await;
    let AddAccountState::TwoFactorRequired {
        attempt_id: retry_attempt_id,
        error: Some(error),
        ..
    } = retry
    else {
        panic!("expected retryable TwoFactorRequired, got {retry:?}");
    };
    assert_eq!(retry_attempt_id, attempt_id);
    assert_eq!(error, "2FA verification failed with HTTP 400");

    let success = session
        .verify_two_factor(verify_input(&attempt_id, TwoFactorMethod::Totp, "123456"))
        .await;
    let AddAccountState::Success { account, snapshot } = success else {
        panic!("expected Success, got {success:?}");
    };
    assert_eq!(account.user.id, "usr_b");
    assert!(account.has_login_credentials);
    assert!(account.has_cookies);
    assert_eq!(snapshot.last_user_logged_in.as_deref(), Some(OWNER_ID));
    assert_owner_session_untouched(&env);
    assert_eq!(
        api.call_names(),
        [
            "config",
            "basic_login",
            "verify_totp",
            "verify_totp",
            "current_user"
        ]
    );
}

#[tokio::test]
async fn stale_two_factor_responses_do_not_take_over_the_active_attempt() {
    let env = logged_in_owner_env();
    let api = Arc::new(FakeLoginApi::new(vec![
        (200, json!({})),
        (200, json!({ "requiresTwoFactorAuth": ["totp"] })),
    ]));
    let session = add_account_session(api.clone(), &env);

    let state = session
        .start(password_start("b@example.test", "b-secret", true))
        .await;
    let AddAccountState::TwoFactorRequired { attempt_id, .. } = state else {
        panic!("expected TwoFactorRequired, got {state:?}");
    };

    let stale = session
        .verify_two_factor(verify_input(
            "stale-attempt",
            TwoFactorMethod::Totp,
            "123456",
        ))
        .await;
    let AddAccountState::TwoFactorRequired {
        attempt_id: current_attempt_id,
        ..
    } = stale
    else {
        panic!("expected the active challenge to stay, got {stale:?}");
    };
    assert_eq!(current_attempt_id, attempt_id);
    assert_eq!(api.call_names(), ["config", "basic_login"]);
}

#[tokio::test(start_paused = true)]
async fn device_code_add_flow_polls_approval_and_lists_the_account() {
    let env = logged_in_owner_env();
    let api = Arc::new(FakeLoginApi::new(vec![
        (200, json!({})),
        (200, device_code_body(300)),
        (
            400,
            json!({ "error": { "message": "authorization_pending" } }),
        ),
        (200, json!({ "user": new_account_user() })),
        (200, new_account_user()),
    ]));
    let session = add_account_session(api.clone(), &env);

    let state = session.start(AddAccountStartInput::DeviceCode).await;
    let AddAccountState::DeviceCode {
        attempt_id,
        verification_url,
        ..
    } = &state
    else {
        panic!("expected DeviceCode, got {state:?}");
    };
    assert_eq!(verification_url, "https://vrchat.com/home/device?code=ABCD");

    let state = session
        .poll_device(AddAccountDevicePollInput {
            attempt_id: attempt_id.clone(),
        })
        .await;

    let AddAccountState::Success { account, snapshot } = state else {
        panic!("expected Success, got {state:?}");
    };
    // 设备批准方式不保存密码/cookies（沿用既有 saved credentials 语义），
    // 但账号必须出现在列表里，供阶段②温备同步。
    assert_eq!(account.user.id, "usr_b");
    assert!(!account.has_login_credentials);
    assert!(!account.has_cookies);
    assert!(snapshot
        .saved_credentials_list
        .iter()
        .any(|credential| credential.user.id == "usr_b"));
    assert_eq!(snapshot.last_user_logged_in.as_deref(), Some(OWNER_ID));
    assert_owner_session_untouched(&env);
    assert_eq!(
        api.call_names(),
        [
            "config",
            "device_code",
            "device_status",
            "device_status",
            "current_user"
        ]
    );
}

#[tokio::test]
async fn cancel_clears_the_isolated_jar_and_voids_the_attempt() {
    let env = logged_in_owner_env();
    let api = Arc::new(FakeLoginApi::new(vec![
        (200, json!({})),
        (200, json!({ "requiresTwoFactorAuth": ["totp"] })),
    ]));
    let session = add_account_session(api.clone(), &env);

    let state = session
        .start(password_start("b@example.test", "b-secret", true))
        .await;
    let AddAccountState::TwoFactorRequired { attempt_id, .. } = state else {
        panic!("expected TwoFactorRequired, got {state:?}");
    };
    env.isolated_cookies.set("auth=half-authenticated").unwrap();

    let cancelled = session
        .cancel(AddAccountCancelInput {
            attempt_id: attempt_id.clone(),
        })
        .await;
    assert!(matches!(cancelled, AddAccountState::Cancelled));
    assert!(env.isolated_cookies.get().is_empty());
    assert_owner_session_untouched(&env);

    // 被取消的 attempt 不能再被使用。
    let after_cancel = session
        .verify_two_factor(verify_input(&attempt_id, TwoFactorMethod::Totp, "123456"))
        .await;
    assert!(matches!(after_cancel, AddAccountState::Cancelled));
}

#[tokio::test]
async fn a_new_attempt_supersedes_the_previous_one() {
    let env = logged_in_owner_env();
    let api = Arc::new(FakeLoginApi::new(vec![
        (200, json!({})),
        (200, json!({ "requiresTwoFactorAuth": ["totp"] })),
        (200, json!({})),
        (200, new_account_user()),
    ]));
    let session = add_account_session(api.clone(), &env);

    let first = session
        .start(password_start("b@example.test", "b-secret", true))
        .await;
    let AddAccountState::TwoFactorRequired { attempt_id, .. } = first else {
        panic!("expected TwoFactorRequired, got {first:?}");
    };

    let second = session
        .start(password_start("b@example.test", "b-secret", true))
        .await;
    let AddAccountState::Success { account, .. } = second else {
        panic!("expected Success, got {second:?}");
    };
    assert_eq!(account.user.id, "usr_b");

    // 旧 attempt 已被新的尝试取代。
    let stale = session
        .verify_two_factor(verify_input(&attempt_id, TwoFactorMethod::Totp, "123456"))
        .await;
    assert!(matches!(stale, AddAccountState::Cancelled));
    assert_owner_session_untouched(&env);
}

#[tokio::test]
async fn invalid_credentials_fail_without_writing_credentials_and_clear_the_jar() {
    let env = logged_in_owner_env();
    let api = Arc::new(FakeLoginApi::new(vec![
        (200, json!({})),
        (
            401,
            json!({ "error": { "message": "Invalid Username/Email or Password" } }),
        ),
    ]));
    let session = add_account_session(api, &env);

    let state = session
        .start(password_start("b@example.test", "wrong", true))
        .await;

    let AddAccountState::Failed { reason, .. } = state else {
        panic!("expected Failed, got {state:?}");
    };
    assert_eq!(reason, "Invalid Username/Email or Password");
    assert!(env.isolated_cookies.get().is_empty());
    assert_eq!(
        env.config.get_string("lastUserLoggedIn", "").unwrap(),
        OWNER_ID
    );
    let snapshot = crate::auth::saved_snapshot(env.config.as_ref()).unwrap();
    assert!(!snapshot
        .saved_credentials_list
        .iter()
        .any(|credential| credential.user.id == "usr_b"));
    assert_owner_session_untouched(&env);
}
