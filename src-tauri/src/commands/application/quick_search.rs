#![allow(non_snake_case)]

use tauri::State;
use vrcx_0_application::social::{QuickSearchQueryInput, QuickSearchQueryOutput};
use vrcx_0_core::OwnerId;

use crate::{error::AppError, state::AppState};

/// 快速搜索。
///
/// `owner_user_ids` 为末位可选参数：None / 空 = 现状单账号（当前会话）；
/// Some(非空) = 按这些账号聚合本地好友名册与备注，远端来源仍只取活跃会话。
#[tauri::command]
#[specta::specta]
pub async fn app__quick_search_query(
    state: State<'_, AppState>,
    input: QuickSearchQueryInput,
    owner_user_ids: Option<Vec<OwnerId>>,
) -> Result<QuickSearchQueryOutput, AppError> {
    Ok(state
        .runtime_host()
        .quick_search(input, owner_user_ids)
        .await?)
}

#[tauri::command(async)]
#[specta::specta]
pub fn app__quick_search_working_set_invalidate(
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    state.runtime_host().invalidate_quick_search_working_set();
    Ok(())
}
