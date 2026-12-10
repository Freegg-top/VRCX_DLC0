#![allow(non_snake_case)]

use tauri::State;
use vrcx_0_contracts::mutual_graph::WatchedUserMutualFriendsOutput;

use crate::commands::blocking::run_blocking;
use crate::error::AppError;
use crate::state::AppState;

/// 关注玩家的共同好友快照（档案对话框「共同好友」页签数据通路）。
///
/// 目标是关注玩家时返回后台 mutual 比对得出的共同好友（我的好友），
/// 目标是我的好友时返回把该好友记为共同好友的关注玩家列表（双向可见）。
/// owner 由后端从活跃会话推导，不信任前端传参。
#[tauri::command]
#[specta::specta]
pub async fn app__watched_user_mutual_friends_get(
    state: State<'_, AppState>,
    user_id: String,
) -> Result<WatchedUserMutualFriendsOutput, AppError> {
    let local_data = state.runtime_host().local_data().clone();
    run_blocking("watched user mutual friends", move || {
        local_data.watched_user_mutual_friends(user_id)
    })
    .await
}
