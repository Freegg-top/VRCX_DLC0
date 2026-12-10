#![allow(non_snake_case)]

use tauri::State;
use vrcx_0_application::social::{UserDialogTabCountsInput, UserDialogTabCountsOutput};
use vrcx_0_core::OwnerId;

use crate::error::AppError;
use crate::state::AppState;

/// 资料卡页签计数。
///
/// `actingUserId` 为 Some(其他已保存账号) 时以该账号的隔离客户端取数
/// （缓存键含动作账号）；缺省 / 空 / 与会话账号相同 = 主会话（零回归）。
#[tauri::command]
#[specta::specta]
pub async fn app__user_dialog_tab_counts_get(
    state: State<'_, AppState>,
    input: UserDialogTabCountsInput,
    acting_user_id: Option<OwnerId>,
) -> Result<UserDialogTabCountsOutput, AppError> {
    Ok(state
        .runtime_host()
        .user_dialog_tab_counts(input, acting_user_id)
        .await?)
}
