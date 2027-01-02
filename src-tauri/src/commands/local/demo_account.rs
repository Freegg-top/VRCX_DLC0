#![allow(non_snake_case)]

use tauri::State;

use crate::error::AppError;
use crate::state::AppState;
use vrcx_0_application::auth::{LoginFailureKind, LoginSessionState, SavedAuthSnapshot};

/// 进入示例账号会话：注册占位账号 + 准备本地虚构数据 + 切换认证作用域。
/// 不登录 VRChat，也不发起任何网络请求。
///
/// 示例账号只在内部测试构建（`VRCX_DEMO_ACCOUNT=1`）里提供；官方构建直接返回失败，
/// 不注册占位凭据、不写示例数据。
#[tauri::command(async)]
#[specta::specta]
pub fn app__demo_account_enter(state: State<'_, AppState>) -> Result<LoginSessionState, AppError> {
    if !vrcx_0_core::demo_account::demo_account_build_enabled() {
        return Ok(LoginSessionState::Failed {
            reason: "示例账号只在内部测试版本里提供。".to_string(),
            kind: LoginFailureKind::Other,
            snapshot: None,
        });
    }
    state
        .runtime_host()
        .enter_demo_account()
        .map_err(AppError::from)
}

/// 退出示例账号会话，回到没有会话的状态（保留账号列表与真实账号数据）。
#[tauri::command(async)]
#[specta::specta]
pub fn app__demo_account_exit(state: State<'_, AppState>) -> Result<SavedAuthSnapshot, AppError> {
    state
        .runtime_host()
        .exit_demo_account()
        .map_err(AppError::from)
}
