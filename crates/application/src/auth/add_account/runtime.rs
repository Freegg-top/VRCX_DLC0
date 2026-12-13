use std::sync::{Arc, Mutex};

use chrono::Utc;
use serde_json::{json, Value};
use tokio::sync::{Mutex as AsyncMutex, Notify, OwnedMutexGuard};
use tokio::time::Instant;
use vrcx_0_contracts::vrchat_api::VrchatResponse;
use vrcx_0_core::vrchat_endpoints::default_vrchat_api_endpoint;
use vrcx_0_vrchat_protocol::auth::device_login::VrchatDeviceAuthorization;

use crate::auth::login_session::{
    complete_device_login, respond_to_challenge, start_device_login, start_gui_basic_login,
    AuthSessionCookies, LoginApi, LoginFailureKind, LoginRemoteOperation, LoginSessionState,
};
use crate::auth::{
    record_login_success_preserving_last_user, wait_for_device_approval, AuthCredentialStore,
    AuthenticatedRuntimeSession, DeviceApprovalOutcome, LoginSuccessRecordInput,
    SavedCredentialRecordMode, SavedCredentialUser, TwoFactorMethod,
};

use super::types::{
    AddAccountCancelInput, AddAccountDevicePollInput, AddAccountStartInput, AddAccountState,
    AddAccountVerifyInput, AddedAccount,
};

/// 添加账号始终使用 VRChat 官方默认端点（调试版可被演示环境变量覆盖）；
/// 账号凭据会记录该端点，供后续切换/温备使用。
fn add_account_endpoint() -> String {
    default_vrchat_api_endpoint()
}

/// 登录成功后凭据的落盘策略（与主登录链的 LoginAttemptPolicy 语义一致，
/// 但不修改 `lastUserLoggedIn`，因此不会影响当前活跃账号）。
#[derive(Clone)]
enum AddAccountPolicy {
    Password {
        login_params: Value,
        save_credentials: bool,
    },
    Device,
}

struct ActiveChallenge {
    generation: u64,
    attempt_id: String,
    methods: Vec<TwoFactorMethod>,
    mode: TwoFactorMethod,
    error: Option<String>,
    policy: AddAccountPolicy,
}

struct ActiveDeviceApproval {
    generation: u64,
    attempt_id: String,
    device_code: String,
    interval: std::time::Duration,
    deadline: Instant,
    verification_url: String,
    expires_at: i64,
}

enum ActiveAttempt {
    Challenge(ActiveChallenge),
    Device(ActiveDeviceApproval),
}

impl ActiveAttempt {
    fn attempt_id(&self) -> &str {
        match self {
            Self::Challenge(challenge) => &challenge.attempt_id,
            Self::Device(device) => &device.attempt_id,
        }
    }

    fn state(&self) -> AddAccountState {
        match self {
            Self::Challenge(challenge) => AddAccountState::TwoFactorRequired {
                attempt_id: challenge.attempt_id.clone(),
                methods: challenge.methods.clone(),
                mode: challenge.mode.clone(),
                error: challenge.error.clone(),
            },
            Self::Device(device) => AddAccountState::DeviceCode {
                attempt_id: device.attempt_id.clone(),
                verification_url: device.verification_url.clone(),
                expires_at: device.expires_at,
            },
        }
    }
}

#[derive(Default)]
struct AddAccountSessionState {
    generation: u64,
    active: Option<ActiveAttempt>,
    inflight_attempt_id: Option<String>,
}

#[derive(Clone)]
struct AddAccountOperation {
    generation: u64,
    attempt_id: String,
}

/// 添加账号的独立登录通道。
///
/// 设计要点（对应架构清单 A 项）：
/// - 只使用构造时注入的 `LoginApi` / `AuthSessionCookies`（生产接线为独立 cookie jar 的隔离 Web 客户端），
///   绝不读写主会话的 cookie jar；
/// - 不产生任何 `LoginRuntimeTransition`，因此不触碰 auth_scope、会话投影、WS/实时/后台 tick；
/// - 成功后通过 `record_login_success_preserving_last_user` 写入 saved credentials（密码/cookies 走既有加密存储），
///   并保留 `lastUserLoggedIn` 指向仍在活跃的账号。
pub struct AddAccountSession {
    api: Arc<dyn LoginApi>,
    cookies: Arc<dyn AuthSessionCookies>,
    config: Arc<dyn AuthCredentialStore>,
    state: Mutex<AddAccountSessionState>,
    network_gate: Arc<AsyncMutex<()>>,
    superseded: Arc<Notify>,
}

impl AddAccountSession {
    pub fn new(
        api: Arc<dyn LoginApi>,
        cookies: Arc<dyn AuthSessionCookies>,
        config: Arc<dyn AuthCredentialStore>,
    ) -> Self {
        Self {
            api,
            cookies,
            config,
            state: Mutex::new(AddAccountSessionState::default()),
            network_gate: Arc::new(AsyncMutex::new(())),
            superseded: Arc::new(Notify::new()),
        }
    }

    /// 开始一次添加账号尝试。密码方式直接返回 Success / TwoFactorRequired / Failed；
    /// 设备批准方式返回 DeviceCode，由前端用 `poll_device` 轮询批准结果。
    pub async fn start(&self, input: AddAccountStartInput) -> AddAccountState {
        let operation = self.begin_operation();
        let _network = match self.acquire_network(&operation).await {
            Ok(guard) => guard,
            Err(state) => return state,
        };
        // 每次尝试都从空的隔离 cookie jar 开始，避免上一次添加尝试残留的会话 cookie 串号。
        self.cookies.clear();
        let (state, policy) = match input {
            AddAccountStartInput::Password {
                username,
                password,
                save_credentials,
            } => {
                let login_params = json!({
                    "username": username,
                    "password": password,
                });
                let endpoint = add_account_endpoint();
                let state =
                    start_gui_basic_login(self.api.as_ref(), endpoint.as_str(), username, password)
                        .await;
                (
                    state,
                    AddAccountPolicy::Password {
                        login_params,
                        save_credentials,
                    },
                )
            }
            AddAccountStartInput::DeviceCode => {
                let policy = AddAccountPolicy::Device;
                let endpoint = add_account_endpoint();
                match start_device_login(self.api.as_ref(), endpoint.as_str()).await {
                    Ok(authorization) => {
                        return self.install_device_approval(&operation, authorization);
                    }
                    Err(state) => (*state, policy),
                }
            }
        };
        self.install_state(&operation, state, policy)
    }

    /// 提交 2FA / OTP 验证码。验证失败可重试（状态回到 TwoFactorRequired 并携带 error）。
    pub async fn verify_two_factor(&self, input: AddAccountVerifyInput) -> AddAccountState {
        let (operation, challenge) = match self.take_challenge(&input.attempt_id) {
            Ok(active) => active,
            Err(state) => return state,
        };
        let _network = match self.acquire_network(&operation).await {
            Ok(guard) => guard,
            Err(state) => return state,
        };
        let endpoint = add_account_endpoint();
        let state = respond_to_challenge(
            self.api.as_ref(),
            endpoint.as_str(),
            challenge.methods,
            challenge.mode,
            input.method,
            input.code,
        )
        .await;
        self.install_state(&operation, state, challenge.policy)
    }

    /// 阻塞轮询设备批准结果（与主登录链的设备批准交互形态一致）。
    pub async fn poll_device(&self, input: AddAccountDevicePollInput) -> AddAccountState {
        let (operation, device) = match self.take_device(&input.attempt_id) {
            Ok(active) => active,
            Err(state) => return state,
        };
        let device_code = device.device_code.clone();
        let outcome = wait_for_device_approval(
            device.interval,
            device.deadline,
            self.superseded.as_ref(),
            || self.is_current(&operation),
            || self.poll_device_status(&operation, &device_code),
        )
        .await;
        let _network = match self.acquire_network(&operation).await {
            Ok(guard) => guard,
            Err(state) => return state,
        };
        let endpoint = add_account_endpoint();
        let state = match outcome {
            DeviceApprovalOutcome::Approved => {
                complete_device_login(self.api.as_ref(), endpoint.as_str()).await
            }
            DeviceApprovalOutcome::Expired => LoginSessionState::Failed {
                reason: "The QR code expired before the login was approved.".into(),
                kind: LoginFailureKind::DeviceCodeExpired,
                snapshot: None,
            },
            DeviceApprovalOutcome::Denied => LoginSessionState::Failed {
                reason: "The login was denied on the other device.".into(),
                kind: LoginFailureKind::DeviceDenied,
                snapshot: None,
            },
            DeviceApprovalOutcome::Failed(reason) => LoginSessionState::Failed {
                reason,
                kind: LoginFailureKind::Other,
                snapshot: None,
            },
            DeviceApprovalOutcome::Superseded => return AddAccountState::Cancelled,
        };
        self.install_state(&operation, state, AddAccountPolicy::Device)
    }

    /// 取消添加账号尝试；`attempt_id` 为空时取消当前所有尝试。隔离 cookie jar 会被清空。
    pub async fn cancel(&self, input: AddAccountCancelInput) -> AddAccountState {
        let operation = {
            let mut state = self.lock_state();
            let attempt_id = input.attempt_id.trim();
            let matches_active = !attempt_id.is_empty()
                && state
                    .active
                    .as_ref()
                    .is_some_and(|active| active.attempt_id() == attempt_id);
            let matches_inflight =
                !attempt_id.is_empty() && state.inflight_attempt_id.as_deref() == Some(attempt_id);
            if !attempt_id.is_empty() && !matches_active && !matches_inflight {
                return state
                    .active
                    .as_ref()
                    .map(ActiveAttempt::state)
                    .unwrap_or(AddAccountState::Cancelled);
            }
            state.generation = state.generation.wrapping_add(1);
            state.active = None;
            state.inflight_attempt_id = None;
            self.superseded.notify_waiters();
            AddAccountOperation {
                generation: state.generation,
                attempt_id: state.generation.to_string(),
            }
        };
        // 等网络门释放，确保取消返回时没有在途请求还会写入隔离 jar。
        let _network = self.acquire_network(&operation).await;
        self.cookies.clear();
        AddAccountState::Cancelled
    }

    fn begin_operation(&self) -> AddAccountOperation {
        let mut state = self.lock_state();
        state.generation = state.generation.wrapping_add(1);
        state.active = None;
        state.inflight_attempt_id = None;
        self.superseded.notify_waiters();
        AddAccountOperation {
            generation: state.generation,
            attempt_id: state.generation.to_string(),
        }
    }

    fn take_challenge(
        &self,
        attempt_id: &str,
    ) -> std::result::Result<(AddAccountOperation, ActiveChallenge), AddAccountState> {
        let mut state = self.lock_state();
        match state.active.take() {
            Some(ActiveAttempt::Challenge(challenge))
                if !attempt_id.is_empty() && challenge.attempt_id == attempt_id =>
            {
                state.inflight_attempt_id = Some(attempt_id.to_string());
                Ok((
                    AddAccountOperation {
                        generation: challenge.generation,
                        attempt_id: challenge.attempt_id.clone(),
                    },
                    challenge,
                ))
            }
            Some(active) => {
                let current = active.state();
                state.active = Some(active);
                Err(current)
            }
            None => Err(AddAccountState::Cancelled),
        }
    }

    fn take_device(
        &self,
        attempt_id: &str,
    ) -> std::result::Result<(AddAccountOperation, ActiveDeviceApproval), AddAccountState> {
        let mut state = self.lock_state();
        match state.active.take() {
            Some(ActiveAttempt::Device(device))
                if !attempt_id.is_empty() && device.attempt_id == attempt_id =>
            {
                state.inflight_attempt_id = Some(attempt_id.to_string());
                Ok((
                    AddAccountOperation {
                        generation: device.generation,
                        attempt_id: device.attempt_id.clone(),
                    },
                    device,
                ))
            }
            Some(active) => {
                let current = active.state();
                state.active = Some(active);
                Err(current)
            }
            None => Err(AddAccountState::Cancelled),
        }
    }

    fn install_state(
        &self,
        operation: &AddAccountOperation,
        state: LoginSessionState,
        policy: AddAccountPolicy,
    ) -> AddAccountState {
        let mut inner = self.lock_state();
        if inner.generation != operation.generation {
            return AddAccountState::Cancelled;
        }
        inner.inflight_attempt_id = None;
        match state {
            LoginSessionState::Authenticated { session, .. } => {
                // 写凭据涉及磁盘 IO，先释放会话状态锁。
                drop(inner);
                self.finish_authenticated(session, policy)
            }
            LoginSessionState::Challenge {
                methods,
                mode,
                error,
                ..
            } => {
                let attempt_id = operation.attempt_id.clone();
                inner.active = Some(ActiveAttempt::Challenge(ActiveChallenge {
                    generation: operation.generation,
                    attempt_id: attempt_id.clone(),
                    methods: methods.clone(),
                    mode: mode.clone(),
                    error: error.clone(),
                    policy,
                }));
                AddAccountState::TwoFactorRequired {
                    attempt_id,
                    methods,
                    mode,
                    error,
                }
            }
            LoginSessionState::Failed { reason, kind, .. } => {
                // 失败时清空隔离 jar，避免半成品会话残留到下一次尝试。
                self.cookies.clear();
                AddAccountState::Failed { reason, kind }
            }
            LoginSessionState::Cancelled | LoginSessionState::DeviceApproval { .. } => {
                AddAccountState::Cancelled
            }
        }
    }

    fn finish_authenticated(
        &self,
        session: AuthenticatedRuntimeSession,
        policy: AddAccountPolicy,
    ) -> AddAccountState {
        let input = match policy {
            AddAccountPolicy::Password {
                login_params,
                save_credentials,
            } => LoginSuccessRecordInput {
                user: session.current_user.clone(),
                login_params: login_params.into(),
                stored_login_params: None,
                record: if save_credentials {
                    SavedCredentialRecordMode::WithPassword
                } else {
                    SavedCredentialRecordMode::WithoutPassword
                },
            },
            AddAccountPolicy::Device => LoginSuccessRecordInput {
                user: session.current_user.clone(),
                login_params: Value::Null.into(),
                stored_login_params: None,
                record: SavedCredentialRecordMode::WithoutPassword,
            },
        };
        match record_login_success_preserving_last_user(
            self.config.as_ref(),
            self.cookies.as_ref(),
            input,
        ) {
            Ok(snapshot) => {
                // 桌面：显式写入单账号开关 `accountRealtime_<userId> = true`（历史行为
                // 不变；已有账号的键不受影响；多账号总开关关闭时对账仍会跳过，不会真的建连）。
                //
                // 安卓：**不写这个键**。键缺失 = 温备轮询照跑 + 第二通道按平台默认关闭
                // （省电档，见 `accounts::AccountSyncMode::PollingOnly`）。显式写 `false`
                // 会被温备 worker 当成「按账号停用」整轮跳过——2026-12-13 实测：加完第二个
                // 账号后聚合列表里始终没有它的好友。
                if crate::accounts::account_realtime_channel_default_enabled() {
                    let realtime_key = format!(
                        "{}{}",
                        crate::accounts::ACCOUNT_REALTIME_CONFIG_KEY_PREFIX,
                        session.user_id.trim()
                    );
                    if let Err(error) = self.config.set_bool(&realtime_key, true) {
                        tracing::warn!(
                            user_id = %session.user_id,
                            error = %error,
                            "failed to seed the new account realtime switch"
                        );
                    }
                }
                let account = snapshot
                    .saved_credentials_list
                    .iter()
                    .find(|credential| credential.user.id == session.user_id)
                    .map(|credential| AddedAccount {
                        user: credential.user.clone(),
                        has_login_credentials: credential.has_login_credentials,
                        has_cookies: credential.has_cookies,
                        endpoint: session.endpoint.clone(),
                    })
                    .unwrap_or_else(|| AddedAccount {
                        user: SavedCredentialUser {
                            id: session.user_id.clone(),
                            display_name: Some(session.display_name.clone()),
                            username: None,
                            icon_url: None,
                        },
                        has_login_credentials: false,
                        has_cookies: false,
                        endpoint: session.endpoint.clone(),
                    });
                AddAccountState::Success {
                    account: Box::new(account),
                    snapshot: Box::new(snapshot),
                }
            }
            Err(error) => AddAccountState::Failed {
                reason: error.to_string(),
                kind: LoginFailureKind::Other,
            },
        }
    }

    fn install_device_approval(
        &self,
        operation: &AddAccountOperation,
        authorization: VrchatDeviceAuthorization,
    ) -> AddAccountState {
        let mut inner = self.lock_state();
        if inner.generation != operation.generation {
            return AddAccountState::Cancelled;
        }
        let expires_at = authorization.expires_at_unix_millis(Utc::now().timestamp_millis());
        let device = ActiveDeviceApproval {
            generation: operation.generation,
            attempt_id: operation.attempt_id.clone(),
            device_code: authorization.device_code,
            interval: authorization.interval,
            deadline: Instant::now() + authorization.expires_in,
            verification_url: authorization.verification_url,
            expires_at,
        };
        let state = AddAccountState::DeviceCode {
            attempt_id: device.attempt_id.clone(),
            verification_url: device.verification_url.clone(),
            expires_at: device.expires_at,
        };
        inner.inflight_attempt_id = None;
        inner.active = Some(ActiveAttempt::Device(device));
        state
    }

    async fn poll_device_status(
        &self,
        operation: &AddAccountOperation,
        device_code: &str,
    ) -> std::result::Result<VrchatResponse, String> {
        let _network = Arc::clone(&self.network_gate).lock_owned().await;
        if !self.is_current(operation) {
            return Err("Add-account attempt was superseded.".into());
        }
        self.api
            .execute(LoginRemoteOperation::DeviceStatus {
                endpoint: add_account_endpoint(),
                device_code: device_code.to_string(),
            })
            .await
            .map_err(|error| error.to_string())
    }

    fn is_current(&self, operation: &AddAccountOperation) -> bool {
        self.lock_state().generation == operation.generation
    }

    async fn acquire_network(
        &self,
        operation: &AddAccountOperation,
    ) -> std::result::Result<OwnedMutexGuard<()>, AddAccountState> {
        let guard = Arc::clone(&self.network_gate).lock_owned().await;
        if !self.is_current(operation) {
            return Err(AddAccountState::Cancelled);
        }
        Ok(guard)
    }

    fn lock_state(&self) -> std::sync::MutexGuard<'_, AddAccountSessionState> {
        self.state.lock().unwrap_or_else(|error| error.into_inner())
    }
}
