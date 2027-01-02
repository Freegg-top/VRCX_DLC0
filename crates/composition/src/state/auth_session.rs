use std::sync::Arc;

use super::{
    AuthenticatedRuntimeSession, AutoLoginOutcome, AutoLoginStartInput, BackendRuntimeSnapshot,
    LoginRuntimeTransition, LoginSessionCancelInput, LoginSessionEnd, LoginSessionEndRequest,
    LoginSessionRespondInput, LoginSessionStartInput, LoginSessionState, NonInteractiveAuthError,
    Result, RuntimeHostState, RuntimeRealtimeTransportEpoch, SavedAuthSnapshot,
};
use vrcx_0_application::auth::LoginFailureKind;

impl RuntimeHostState {
    fn apply_login_transition(
        &self,
        transition: LoginRuntimeTransition,
    ) -> std::result::Result<(), String> {
        match transition {
            LoginRuntimeTransition::Authenticating => {
                self.begin_frontend_authentication();
                Ok(())
            }
            LoginRuntimeTransition::Authenticated(session) => self
                .start_authenticated_runtime_session(session)
                .map(|_| ())
                .map_err(|error| error.to_string()),
            LoginRuntimeTransition::Unauthenticated(reason) => {
                self.clear_backend_authenticated_session(reason);
                Ok(())
            }
        }
    }

    pub async fn start_login_session(&self, input: LoginSessionStartInput) -> LoginSessionState {
        self.web.clear_vrchat_config_snapshot();
        self.runtime_context
            .login_session
            .start(
                Arc::clone(&self.runtime_context.login_api),
                self.runtime_context.auth_cookies.as_ref(),
                self.runtime_context.auth_credentials.as_ref(),
                input,
                &|transition| self.apply_login_transition(transition),
            )
            .await
    }

    pub async fn start_auto_login(&self, input: AutoLoginStartInput) -> Result<AutoLoginOutcome> {
        self.web.clear_vrchat_config_snapshot();
        let requested_user_id = input.user_id.trim().to_string();
        if vrcx_0_core::demo_account::demo_account_build_enabled()
            && vrcx_0_core::is_demo_account(&requested_user_id)
        {
            // 示例账号没有 VRChat 凭据：直接进入示例会话，绝不做网络登录。
            // 仅内部测试构建（VRCX_DEMO_ACCOUNT=1）启用该快捷分支；官方构建走普通路径。
            return Ok(match self.enter_demo_account_inner() {
                Ok(state) => AutoLoginOutcome::Session(state),
                Err(error) => AutoLoginOutcome::Session(LoginSessionState::Failed {
                    reason: error.to_string(),
                    kind: LoginFailureKind::Other,
                    snapshot: None,
                }),
            });
        }
        if !requested_user_id.is_empty() && !self.is_account_online(&requested_user_id) {
            // 用户点名的账号已经下线（「在线」开关为 false）：内部会话是纯
            // 技术管道，按账号 order 静默认证第一个在线账号；没有在线账号
            // 则返回 Cancelled（前端进入空状态，应用继续运行）。
            return Ok(self.auto_login_via_online_accounts().await);
        }
        self.runtime_context
            .login_session
            .auto_login_start(
                Arc::clone(&self.runtime_context.login_api),
                self.runtime_context.auth_cookies.as_ref(),
                self.runtime_context.auth_credentials.as_ref(),
                input,
                &|transition| self.apply_login_transition(transition),
            )
            .await
            .map_err(Into::into)
    }

    /// 自动登录降级：点名的账号已下线时，静默认证第一个在线账号。
    ///
    /// 只发生在启动自动恢复路径；手动登录 / 添加账号不受影响（登录成功
    /// 会把自己的「在线」开关写回 true）。
    async fn auto_login_via_online_accounts(&self) -> AutoLoginOutcome {
        let session = match self.authenticate_first_online_account().await {
            Ok(Some(Ok(session))) => session,
            Ok(Some(Err(error))) => {
                let reason = match error {
                    NonInteractiveAuthError::InteractionRequired(reason) => reason,
                    NonInteractiveAuthError::SessionInvalidated { reason, .. } => reason,
                    NonInteractiveAuthError::Failed(reason) => reason,
                };
                tracing::warn!(
                    reason,
                    "no online account could be authenticated for auto-login"
                );
                return AutoLoginOutcome::Session(LoginSessionState::Failed {
                    reason,
                    kind: LoginFailureKind::Other,
                    snapshot: None,
                });
            }
            Ok(None) => {
                tracing::info!("auto-login skipped because no account is online");
                return AutoLoginOutcome::Session(LoginSessionState::Cancelled);
            }
            Err(error) => {
                return AutoLoginOutcome::Session(LoginSessionState::Failed {
                    reason: error.to_string(),
                    kind: LoginFailureKind::Other,
                    snapshot: None,
                });
            }
        };
        let snapshot = vrcx_0_application::auth::saved_snapshot(
            self.runtime_context.auth_credentials.as_ref(),
        )
        .ok()
        .map(Box::new);
        match self.start_authenticated_runtime_session(session.clone()) {
            Ok(_) => {
                AutoLoginOutcome::Session(LoginSessionState::Authenticated { session, snapshot })
            }
            Err(error) => AutoLoginOutcome::Session(LoginSessionState::Failed {
                reason: error.to_string(),
                kind: LoginFailureKind::Other,
                snapshot,
            }),
        }
    }

    fn enter_demo_account_inner(&self) -> Result<LoginSessionState> {
        self.web.clear_vrchat_config_snapshot();
        let entered = vrcx_0_application::auth::enter_demo_account(
            self.runtime_context.auth_credentials(),
            self.demo_seed.as_ref(),
        )?;
        let snapshot = Box::new(entered.snapshot);
        self.begin_frontend_authentication();
        // 示例账号不携带真实会话的 cookie。
        self.runtime_context.auth_cookies.clear_auth();
        self.runtime_context.auth_cookies.save();
        match self.start_authenticated_runtime_session(entered.session.clone()) {
            Ok(_) => Ok(LoginSessionState::Authenticated {
                session: entered.session,
                snapshot: Some(snapshot),
            }),
            Err(error) => {
                self.clear_backend_authenticated_session(error.to_string());
                Ok(LoginSessionState::Failed {
                    reason: error.to_string(),
                    kind: LoginFailureKind::Other,
                    snapshot: Some(snapshot),
                })
            }
        }
    }

    /// 进入示例账号会话：注册占位账号、准备本地示例数据并切换认证作用域；
    /// 不执行任何网络登录。
    pub fn enter_demo_account(&self) -> Result<LoginSessionState> {
        self.enter_demo_account_inner()
    }

    /// 退出示例账号会话，回到没有会话的状态（保留账号列表条目与其他账号数据）。
    pub fn exit_demo_account(&self) -> Result<SavedAuthSnapshot> {
        let snapshot =
            vrcx_0_application::auth::leave_demo_account(self.runtime_context.auth_credentials())?;
        let active_demo = {
            let scope = self.auth_scope_snapshot();
            scope.active && vrcx_0_core::is_demo_account(&scope.current_user_id)
        };
        if active_demo {
            self.end_demo_session("Demo account session ended.");
        }
        Ok(snapshot)
    }

    pub async fn respond_login_session(
        &self,
        input: LoginSessionRespondInput,
    ) -> LoginSessionState {
        self.runtime_context
            .login_session
            .respond_and_transition(
                input,
                self.runtime_context.auth_cookies.as_ref(),
                self.runtime_context.auth_credentials.as_ref(),
                &|transition| self.apply_login_transition(transition),
            )
            .await
    }

    pub async fn cancel_login_session(&self, input: LoginSessionCancelInput) -> LoginSessionState {
        self.runtime_context
            .login_session
            .cancel(
                input.attempt_id,
                self.runtime_context.auth_cookies.as_ref(),
                &|transition| self.apply_login_transition(transition),
            )
            .await
    }

    pub async fn end_login_session(
        &self,
        kind: LoginSessionEnd,
    ) -> Result<Option<SavedAuthSnapshot>> {
        let user_id = match &kind {
            LoginSessionEnd::Logout => self
                .authenticated_session_projection()
                .session
                .map(|session| session.user_id)
                .unwrap_or_default(),
            LoginSessionEnd::Invalidated {
                expected_user_id, ..
            } => expected_user_id.clone(),
        };
        self.runtime_context
            .login_session
            .end_session(
                self.runtime_context.auth_cookies.as_ref(),
                self.runtime_context.auth_credentials.as_ref(),
                LoginSessionEndRequest { user_id, kind },
                &|kind| self.login_session_invalidation_matches(kind),
                &|transition| self.apply_login_transition(transition),
            )
            .await
            .map_err(Into::into)
    }

    fn login_session_invalidation_matches(&self, kind: &LoginSessionEnd) -> bool {
        if matches!(kind, LoginSessionEnd::Logout) {
            return true;
        }
        let Some(session) = self.authenticated_session_projection().session else {
            return false;
        };
        let active = self
            .authenticated_runtime
            .snapshot()
            .realtime_transport
            .map(|transport| RuntimeRealtimeTransportEpoch {
                client_run_id: transport.client_run_id,
                generation: transport.generation,
                session_generation: transport.session_generation,
            });
        kind.matches_invalidation(
            &session.user_id,
            session.auth_scope_generation,
            active.as_ref(),
        )
    }

    /// 用某个已保存账号的凭据做静默认证（内部会话轮换 / 启动恢复共用）。
    pub(super) async fn authenticate_non_interactive_for_saved_user(
        &self,
        user_id: &str,
        endpoint: &str,
    ) -> std::result::Result<AuthenticatedRuntimeSession, NonInteractiveAuthError> {
        self.runtime_context
            .noninteractive_auth
            .authenticate_saved_user(user_id, endpoint)
            .await
    }

    pub(super) fn clear_invalid_non_interactive_auth_session(
        &self,
        user_id: &str,
        reason: &str,
    ) -> BackendRuntimeSnapshot {
        self.runtime_context
            .noninteractive_auth
            .clear_invalid_saved_session(user_id);
        self.runtime_context.auth_scope.set("", "");
        self.clear_backend_authenticated_session(reason)
    }
}

pub struct CliTwoFactorChoice {
    pub method: String,
    pub code: String,
}

pub trait CliLoginPrompt: Send + Sync + 'static {
    fn prompt_username(&self) -> std::io::Result<String>;
    fn prompt_password(&self) -> std::io::Result<String>;
    fn prompt_two_factor(&self, methods: &[String]) -> std::io::Result<CliTwoFactorChoice>;
}

async fn run_blocking_prompt<T, F>(f: F) -> std::result::Result<T, NonInteractiveAuthError>
where
    F: FnOnce() -> std::io::Result<T> + Send + 'static,
    T: Send + 'static,
{
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|error| NonInteractiveAuthError::Failed(error.to_string()))?
        .map_err(|error| NonInteractiveAuthError::Failed(error.to_string()))
}

impl RuntimeHostState {
    pub(super) async fn authenticate_cli_interactive(
        &self,
        prompt: Arc<dyn CliLoginPrompt>,
    ) -> std::result::Result<AuthenticatedRuntimeSession, NonInteractiveAuthError> {
        let prompt_username = Arc::clone(&prompt);
        let username = run_blocking_prompt(move || prompt_username.prompt_username()).await?;

        let prompt_password = Arc::clone(&prompt);
        let password = run_blocking_prompt(move || prompt_password.prompt_password()).await?;

        let mut state = self
            .start_login_session(LoginSessionStartInput::Basic {
                username,
                password,
                save_credentials: false,
            })
            .await;

        loop {
            let (attempt_id, methods) = match &state {
                LoginSessionState::Authenticated { session, .. } => return Ok(session.clone()),
                LoginSessionState::Failed { reason, .. } => {
                    return Err(NonInteractiveAuthError::Failed(reason.clone()));
                }
                LoginSessionState::Cancelled | LoginSessionState::DeviceApproval { .. } => {
                    return Err(NonInteractiveAuthError::Failed(
                        "Login was cancelled.".into(),
                    ));
                }
                LoginSessionState::Challenge {
                    attempt_id,
                    methods,
                    ..
                } => (
                    attempt_id.clone(),
                    methods
                        .iter()
                        .map(|method| method.as_str().to_string())
                        .collect::<Vec<_>>(),
                ),
            };

            let prompt_2fa = Arc::clone(&prompt);
            let choice =
                run_blocking_prompt(move || prompt_2fa.prompt_two_factor(&methods)).await?;
            state = self
                .respond_login_session(LoginSessionRespondInput {
                    attempt_id,
                    method: choice.method.into(),
                    code: choice.code,
                })
                .await;

            if let LoginSessionState::Challenge {
                error: Some(reason),
                ..
            } = &state
            {
                return Err(NonInteractiveAuthError::Failed(reason.clone()));
            }
        }
    }
}
