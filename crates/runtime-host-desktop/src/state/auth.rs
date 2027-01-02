use vrcx_0_application_core::RuntimeOperationStatus;

use vrcx_0_application::auth::{
    AddAccountCancelInput, AddAccountDevicePollInput, AddAccountStartInput, AddAccountState,
    AddAccountVerifyInput, AutoLoginOutcome, AutoLoginStartInput, LoginSessionCancelInput,
    LoginSessionEnd, LoginSessionRespondInput, LoginSessionStartInput, LoginSessionState,
    SavedAuthSnapshot,
};
use vrcx_0_composition::Result;

use super::DesktopRuntimeHostState;

impl DesktopRuntimeHostState {
    /// 读取当前内部会话的 auth scope；没有会话时返回结构化的
    /// `NoActiveSession`（不是普通命令失败），前端可据此渲染空状态。
    pub fn require_active_scope(
        &self,
        requirement: &str,
    ) -> Result<vrcx_0_application_core::RuntimeAuthScopeSnapshot> {
        let scope = self.auth_scope_snapshot();
        if scope.active && !scope.current_user_id.trim().is_empty() {
            Ok(scope)
        } else {
            Err(vrcx_0_composition::Error::NoActiveSession(format!(
                "{requirement} requires an authenticated session."
            )))
        }
    }

    pub fn saved_auth_snapshot(&self) -> Result<SavedAuthSnapshot> {
        Ok(vrcx_0_application::auth::saved_snapshot(
            self.runtime.desktop_assembly().auth_credentials(),
        )?)
    }

    pub fn delete_saved_credential(&self, user_id: String) -> Result<SavedAuthSnapshot> {
        Ok(vrcx_0_application::auth::delete_saved_credential(
            self.runtime.desktop_assembly().auth_credentials(),
            user_id,
        )?)
    }

    pub fn clear_saved_password(&self, user_id: String) -> Result<SavedAuthSnapshot> {
        Ok(vrcx_0_application::auth::clear_saved_password(
            self.runtime.desktop_assembly().auth_credentials(),
            user_id,
        )?)
    }

    pub async fn start_login_session(&self, input: LoginSessionStartInput) -> LoginSessionState {
        let diagnostics = self.runtime.desktop_assembly().diagnostics();
        diagnostics.record_command(
            "app__vrchat_auth_session_start",
            RuntimeOperationStatus::Running,
            "Starting a VRChat login session.",
        );
        let result = self.runtime.start_login_session(input).await;
        diagnostics.record_command(
            "app__vrchat_auth_session_start",
            RuntimeOperationStatus::Ok,
            format!("status={result:?}"),
        );
        result
    }

    pub async fn start_auto_login(&self, input: AutoLoginStartInput) -> Result<AutoLoginOutcome> {
        let diagnostics = self.runtime.desktop_assembly().diagnostics();
        diagnostics.record_command(
            "app__vrchat_auth_auto_login_start",
            RuntimeOperationStatus::Running,
            "Starting an automatic VRChat login attempt.",
        );
        let result = self.runtime.start_auto_login(input).await;
        match &result {
            Ok(outcome) => diagnostics.record_command(
                "app__vrchat_auth_auto_login_start",
                RuntimeOperationStatus::Ok,
                format!("status={outcome:?}"),
            ),
            Err(error) => diagnostics.record_command(
                "app__vrchat_auth_auto_login_start",
                RuntimeOperationStatus::Error,
                error.to_string(),
            ),
        }
        result
    }

    pub async fn respond_login_session(
        &self,
        input: LoginSessionRespondInput,
    ) -> LoginSessionState {
        self.runtime.respond_login_session(input).await
    }

    pub async fn cancel_login_session(&self, input: LoginSessionCancelInput) -> LoginSessionState {
        self.runtime.cancel_login_session(input).await
    }

    pub async fn end_login_session(
        &self,
        input: LoginSessionEnd,
    ) -> Result<Option<SavedAuthSnapshot>> {
        self.runtime.end_login_session(input).await
    }

    /// 进入示例账号会话（无网络登录，本地虚构数据）。
    pub fn enter_demo_account(&self) -> Result<LoginSessionState> {
        self.runtime.enter_demo_account()
    }

    /// 退出示例账号会话（回到没有会话的状态）。
    pub fn exit_demo_account(&self) -> Result<SavedAuthSnapshot> {
        self.runtime.exit_demo_account()
    }

    /// 添加账号：独立登录通道，不结束也不切换当前活跃会话。
    pub async fn start_add_account(&self, input: AddAccountStartInput) -> AddAccountState {
        let diagnostics = self.runtime.desktop_assembly().diagnostics();
        diagnostics.record_command(
            "app__account_add_start",
            RuntimeOperationStatus::Running,
            "Starting an add-account login attempt.",
        );
        let result = self.runtime.start_add_account(input).await;
        diagnostics.record_command(
            "app__account_add_start",
            RuntimeOperationStatus::Ok,
            format!("status={result:?}"),
        );
        result
    }

    pub async fn verify_add_account_two_factor(
        &self,
        input: AddAccountVerifyInput,
    ) -> AddAccountState {
        self.runtime.verify_add_account_two_factor(input).await
    }

    pub async fn poll_add_account_device_code(
        &self,
        input: AddAccountDevicePollInput,
    ) -> AddAccountState {
        self.runtime.poll_add_account_device_code(input).await
    }

    pub async fn cancel_add_account(&self, input: AddAccountCancelInput) -> AddAccountState {
        self.runtime.cancel_add_account(input).await
    }

    pub fn active_owner_id(&self) -> Option<vrcx_0_core::OwnerId> {
        let auth_scope = self.runtime.desktop_assembly().auth_scope().snapshot();
        auth_scope
            .active
            .then(|| vrcx_0_core::OwnerId::new(auth_scope.current_user_id))
    }

    pub fn auth_scope_snapshot(&self) -> vrcx_0_application_core::RuntimeAuthScopeSnapshot {
        self.runtime.desktop_assembly().auth_scope().snapshot()
    }

    /// 内部会话状态：谁在提供会话 / 哪些账号在线（无会话时 active = None）。
    pub fn runtime_session_state(
        &self,
    ) -> Result<vrcx_0_application::accounts::RuntimeSessionState> {
        self.runtime.runtime_session_state()
    }
}
