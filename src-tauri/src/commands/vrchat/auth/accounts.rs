#![allow(non_snake_case)]

use tauri::State;

use crate::error::AppError;
use crate::state::AppState;
use vrcx_0_application::auth::{
    AddAccountCancelInput, AddAccountDevicePollInput, AddAccountStartInput, AddAccountState,
    AddAccountVerifyInput,
};

// 添加账号通道：跑在独立 cookie jar 的隔离客户端上，
// 不结束、不切换当前活跃会话（WS/实时/后台 tick 全程不受影响）。

#[tauri::command]
#[specta::specta]
pub async fn app__account_add_start(
    state: State<'_, AppState>,
    input: AddAccountStartInput,
) -> Result<AddAccountState, AppError> {
    Ok(state.runtime_host().start_add_account(input).await)
}

#[tauri::command]
#[specta::specta]
pub async fn app__account_add_verify_2fa(
    state: State<'_, AppState>,
    input: AddAccountVerifyInput,
) -> Result<AddAccountState, AppError> {
    Ok(state
        .runtime_host()
        .verify_add_account_two_factor(input)
        .await)
}

#[tauri::command]
#[specta::specta]
pub async fn app__account_add_device_poll(
    state: State<'_, AppState>,
    input: AddAccountDevicePollInput,
) -> Result<AddAccountState, AppError> {
    Ok(state
        .runtime_host()
        .poll_add_account_device_code(input)
        .await)
}

#[tauri::command]
#[specta::specta]
pub async fn app__account_add_cancel(
    state: State<'_, AppState>,
    input: AddAccountCancelInput,
) -> Result<AddAccountState, AppError> {
    Ok(state.runtime_host().cancel_add_account(input).await)
}
