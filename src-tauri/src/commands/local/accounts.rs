#![allow(non_snake_case)]

use std::collections::HashMap;

use tauri::State;

use crate::error::AppError;
use crate::state::AppState;
use vrcx_0_application::accounts::{
    AccountMultiAccountSettings, AccountPresence, AccountRealtimeSettings, AccountSyncStatus,
    RuntimeSessionState, SecondaryRealtimeAccountStatus, WarmSyncAccountStatus,
};
use vrcx_0_application::auth::SavedAuthSnapshot;
use vrcx_0_contracts::account::AccountOverview;
use vrcx_0_core::OwnerId;

/// 从 saved credentials 快照中提取要统计的账号列表（保持快照内的顺序）。
fn overview_owner_user_ids(snapshot: &SavedAuthSnapshot) -> Vec<OwnerId> {
    snapshot
        .saved_credentials_list
        .iter()
        .map(|credential| OwnerId::new(credential.user.id.clone()))
        .collect()
}

/// 把温备 worker 的实时状态并入概览条目（缺失的账号保持 idle / 从未同步）。
fn merge_warm_sync_statuses(
    overviews: &mut [AccountOverview],
    statuses: Vec<WarmSyncAccountStatus>,
) {
    let mut by_owner = statuses
        .into_iter()
        .map(|status| (status.owner_user_id.clone(), status))
        .collect::<HashMap<_, _>>();
    for overview in overviews {
        let Some(status) = by_owner.remove(overview.owner_user_id.as_str()) else {
            continue;
        };
        overview.last_synced_at = status.last_synced_at;
        overview.sync_status = status.sync_status;
    }
}

/// 把第二实时通道状态并入概览条目。
///
/// 在线（`realtime`）或认证被拒（`stale_credentials`）时覆盖温备状态；
/// 通道未连接（idle）时保留温备 worker 的 `syncing` 等瞬时状态；
/// `logged_out` 由温备侧（在线开关判定）给出，通道侧不会产生该状态。
fn merge_realtime_statuses(
    overviews: &mut [AccountOverview],
    statuses: Vec<SecondaryRealtimeAccountStatus>,
) {
    let mut by_owner = statuses
        .into_iter()
        .map(|status| (status.owner_user_id.clone(), status))
        .collect::<HashMap<_, _>>();
    for overview in overviews {
        let Some(status) = by_owner.remove(overview.owner_user_id.as_str()) else {
            continue;
        };
        match status.sync_status {
            AccountSyncStatus::Realtime | AccountSyncStatus::StaleCredentials => {
                overview.sync_status = status.sync_status;
            }
            AccountSyncStatus::Idle | AccountSyncStatus::Syncing | AccountSyncStatus::LoggedOut => {
            }
        }
    }
}

/// 每个已保存账号的本地数据量摘要（好友 / 动态 / 未读通知）+ 温备同步状态。
///
/// 账号范围来自 saved credentials；逐个账号查询其独立的 `{prefix}_*` 表，
/// 这是设计内的显式跨 owner 聚合（只做计数，不读取其他账号业务行）。
/// `lastSyncedAt` / `syncStatus` 来自温备同步 worker（持久化状态 + 内存实时状态）。
#[tauri::command]
#[specta::specta]
pub async fn app__account_overview_list(
    state: State<'_, AppState>,
) -> Result<Vec<AccountOverview>, AppError> {
    let snapshot = state.runtime_host().saved_auth_snapshot()?;
    let owner_user_ids = overview_owner_user_ids(&snapshot);
    let status_owner_user_ids = owner_user_ids
        .iter()
        .map(|owner_user_id| owner_user_id.as_str().to_string())
        .collect::<Vec<_>>();
    let local_data = state.runtime_host().local_data().clone();
    let warm_sync = state.runtime_host().warm_sync_handle();
    let secondary_realtime = state.runtime_host().secondary_realtime_handle();
    tauri::async_runtime::spawn_blocking(move || {
        let mut overviews = local_data.account_overview_list(owner_user_ids)?;
        let statuses = match warm_sync {
            Some(runtime) => runtime.account_statuses(&status_owner_user_ids)?,
            None => Vec::new(),
        };
        merge_warm_sync_statuses(&mut overviews, statuses);
        let realtime_statuses = match secondary_realtime {
            Some(runtime) => runtime.account_statuses(&status_owner_user_ids)?,
            None => Vec::new(),
        };
        merge_realtime_statuses(&mut overviews, realtime_statuses);
        Ok::<_, vrcx_0_composition::Error>(overviews)
    })
    .await
    .map_err(|error| AppError::Custom(format!("account overview task: {error}")))?
    .map_err(AppError::from)
}

/// 单账号「在线」开关（configs `accountRealtime_<userId>`，键缺失 = 默认在线）。
#[tauri::command]
#[specta::specta]
pub async fn app__account_realtime_settings_get(
    state: State<'_, AppState>,
    owner_user_id: String,
) -> Result<AccountRealtimeSettings, AppError> {
    Ok(state
        .runtime_host()
        .account_realtime_settings(&owner_user_id)?)
}

/// 打开/关闭单账号「在线」开关；关闭正在提供内部会话的账号时触发静默轮换，
/// 没有其他在线账号则把内部会话置空（应用继续运行）。
#[tauri::command]
#[specta::specta]
pub async fn app__account_realtime_settings_set(
    state: State<'_, AppState>,
    owner_user_id: String,
    enabled: bool,
) -> Result<AccountRealtimeSettings, AppError> {
    Ok(state
        .runtime_host()
        .set_account_realtime_enabled(&owner_user_id, enabled)
        .await?)
}

/// 内部会话状态：谁在提供会话 / 哪些账号在线。
///
/// `activeAccountUserId == null` 表示当前没有内部会话（首次使用 / 全部账号
/// 下线）；前端据此渲染空状态，而不是把空数据当成命令失败。
#[tauri::command]
#[specta::specta]
pub async fn app__runtime_session_state(
    state: State<'_, AppState>,
) -> Result<RuntimeSessionState, AppError> {
    Ok(state.runtime_host().runtime_session_state()?)
}

/// 每个已保存账号的实时在场快照（多账号聚合卡）。
///
/// 活跃账号取主 realtime runtime 的 currentUser 投影；非活跃账号取各自第二
/// 实时通道的内存快照；没有通道 / 未连接的账号返回 offline + 空字段。
#[tauri::command]
#[specta::specta]
pub async fn app__account_presence_list(
    state: State<'_, AppState>,
) -> Result<Vec<AccountPresence>, AppError> {
    Ok(state.runtime_host().account_presences()?)
}

/// 多账号总开关（configs `multiAccountEnabled`，默认开）。
#[tauri::command]
#[specta::specta]
pub async fn app__account_multi_account_settings_get(
    state: State<'_, AppState>,
) -> Result<AccountMultiAccountSettings, AppError> {
    Ok(state.runtime_host().multi_account_settings()?)
}

/// 打开/关闭多账号功能：关闭后第二实时通道与温备 worker 都跳过（单账号模式），
/// 主会话永远不受影响；开启后立即按当前会话恢复通道。
#[tauri::command]
#[specta::specta]
pub async fn app__account_multi_account_settings_set(
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<AccountMultiAccountSettings, AppError> {
    Ok(state.runtime_host().set_multi_account_enabled(enabled)?)
}

#[cfg(test)]
mod tests {
    use vrcx_0_application::accounts::{AccountSyncStatus, WarmSyncAccountStatus};
    use vrcx_0_application::auth::{
        SavedAuthAutoLoginStatus, SavedAuthSnapshot, SavedCredentialSnapshot, SavedCredentialUser,
        SavedLoginParamsSnapshot,
    };
    use vrcx_0_contracts::account::AccountOverview;
    use vrcx_0_core::OwnerId;

    use super::{
        merge_realtime_statuses, merge_warm_sync_statuses, overview_owner_user_ids,
        SecondaryRealtimeAccountStatus,
    };

    fn credential(user_id: &str) -> SavedCredentialSnapshot {
        SavedCredentialSnapshot {
            user: SavedCredentialUser {
                id: user_id.into(),
                display_name: None,
                username: None,
                icon_url: None,
            },
            login_params: SavedLoginParamsSnapshot {
                username: user_id.into(),
            },
            has_login_credentials: false,
            has_cookies: false,
        }
    }

    fn overview(user_id: &str) -> AccountOverview {
        AccountOverview {
            owner_user_id: OwnerId::new(user_id),
            friend_count: 0,
            feed_count: 0,
            unread_notification_count: 0,
            last_synced_at: None,
            sync_status: AccountSyncStatus::Idle,
        }
    }

    #[test]
    fn overview_owner_ids_follow_the_saved_credentials_order() {
        let snapshot = SavedAuthSnapshot {
            last_user_logged_in: Some("usr_second".into()),
            saved_credentials_list: vec![credential("usr_second"), credential("usr_first")],
            auto_login_delay_enabled: false,
            auto_login_delay_seconds: 0,
            auto_login_status: SavedAuthAutoLoginStatus::Available,
            auto_login_reason: String::new(),
        };
        let owner_user_ids = overview_owner_user_ids(&snapshot);
        assert_eq!(owner_user_ids.len(), 2);
        assert_eq!(owner_user_ids[0].as_str(), "usr_second");
        assert_eq!(owner_user_ids[1].as_str(), "usr_first");
    }

    #[test]
    fn overview_merges_warm_sync_status_per_owner() {
        let mut overviews = vec![overview("usr_synced"), overview("usr_untouched")];
        merge_warm_sync_statuses(
            &mut overviews,
            vec![WarmSyncAccountStatus {
                owner_user_id: "usr_synced".into(),
                last_synced_at: Some("2026-12-09T01:02:03Z".into()),
                sync_status: AccountSyncStatus::StaleCredentials,
            }],
        );

        assert_eq!(
            overviews[0].last_synced_at.as_deref(),
            Some("2026-12-09T01:02:03Z")
        );
        assert_eq!(
            overviews[0].sync_status,
            AccountSyncStatus::StaleCredentials
        );
        // 没有 worker 状态的账号保持默认：从未同步 / idle。
        assert_eq!(overviews[1].last_synced_at, None);
        assert_eq!(overviews[1].sync_status, AccountSyncStatus::Idle);
    }

    #[test]
    fn overview_merges_realtime_status_without_hiding_warm_sync_transients() {
        let mut overviews = vec![
            overview("usr_connected"),
            overview("usr_stale"),
            overview("usr_warm_syncing"),
            overview("usr_idle"),
        ];
        merge_warm_sync_statuses(
            &mut overviews,
            vec![WarmSyncAccountStatus {
                owner_user_id: "usr_warm_syncing".into(),
                last_synced_at: Some("2026-12-09T01:02:03Z".into()),
                sync_status: AccountSyncStatus::Syncing,
            }],
        );
        merge_realtime_statuses(
            &mut overviews,
            vec![
                SecondaryRealtimeAccountStatus {
                    owner_user_id: "usr_connected".into(),
                    sync_status: AccountSyncStatus::Realtime,
                    last_connected_at: Some("2026-12-09T02:00:00Z".into()),
                },
                SecondaryRealtimeAccountStatus {
                    owner_user_id: "usr_stale".into(),
                    sync_status: AccountSyncStatus::StaleCredentials,
                    last_connected_at: None,
                },
                // idle 不覆盖温备 worker 的瞬时状态。
                SecondaryRealtimeAccountStatus {
                    owner_user_id: "usr_warm_syncing".into(),
                    sync_status: AccountSyncStatus::Idle,
                    last_connected_at: None,
                },
            ],
        );

        assert_eq!(overviews[0].sync_status, AccountSyncStatus::Realtime);
        assert_eq!(
            overviews[1].sync_status,
            AccountSyncStatus::StaleCredentials
        );
        assert_eq!(overviews[2].sync_status, AccountSyncStatus::Syncing);
        assert_eq!(overviews[3].sync_status, AccountSyncStatus::Idle);
    }
}

/// 各账号的好友名册 id 快照（多账号好友行尾纹章的真实归属，Rust-D）。
/// 返回 saved credentials 里每个账号的好友 id 列表（读各自
/// `{prefix}_friend_log_current`，显式跨 owner 聚合只读 user_id 列）。
#[tauri::command]
#[specta::specta]
pub async fn app__account_friend_rosters(
    state: State<'_, AppState>,
) -> Result<Vec<vrcx_0_contracts::account::AccountFriendRoster>, AppError> {
    let snapshot = state.runtime_host().saved_auth_snapshot()?;
    let owner_user_ids = snapshot
        .saved_credentials_list
        .iter()
        .map(|credential| OwnerId::new(credential.user.id.clone()))
        .collect::<Vec<_>>();
    let local_data = state.runtime_host().local_data().clone();
    tauri::async_runtime::spawn_blocking(move || {
        local_data
            .account_friend_rosters(owner_user_ids)
            .map_err(vrcx_0_composition::Error::from)
    })
    .await
    .map_err(|error| AppError::Custom(format!("account friend rosters task: {error}")))?
    .map_err(AppError::from)
}
