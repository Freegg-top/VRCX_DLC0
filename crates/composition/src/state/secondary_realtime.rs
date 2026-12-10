use std::sync::Arc;

use vrcx_0_application::accounts::{
    AccountMultiAccountSettings, AccountPresence, AccountPresenceState, AccountRealtimeSettings,
    AccountSyncStatus, SecondaryRealtimeAccountStatus, SecondaryRealtimeRuntime,
};
use vrcx_0_application_core::Error as ApplicationError;
use vrcx_0_core::location::parse_location;

use crate::{Error, Result};

use super::RuntimeHostState;

impl RuntimeHostState {
    /// 第二实时通道句柄（命令层读取状态 / 开关）。
    pub fn secondary_realtime_handle(&self) -> Option<Arc<SecondaryRealtimeRuntime>> {
        self.runtime_context.secondary_realtime_runtime()
    }

    /// 单账号「在线」开关（configs `accountRealtime_<userId>`，键缺失 = 默认在线）。
    pub fn account_realtime_settings(
        &self,
        owner_user_id: &str,
    ) -> Result<AccountRealtimeSettings> {
        let Some(runtime) = self.secondary_realtime_handle() else {
            return Ok(AccountRealtimeSettings {
                owner_user_id: vrcx_0_core::OwnerId::new(owner_user_id.trim()),
                enabled: false,
            });
        };
        Ok(runtime.settings(owner_user_id)?)
    }

    /// 打开 / 关闭单账号「在线」开关；开关即时生效。
    ///
    /// 内部会话是纯技术管道，因此这里还要做两件事：
    /// - 关闭的账号正好在提供内部会话 → 轮换到下一个在线账号，没有候选则置空；
    /// - 打开账号时还没有内部会话（首次使用 / 全部下线）→ 把这个账号
    ///   （或按 order 的在线账号）静默提升为内部会话提供者。
    pub async fn set_account_realtime_enabled(
        &self,
        owner_user_id: &str,
        enabled: bool,
    ) -> Result<AccountRealtimeSettings> {
        let Some(runtime) = self.secondary_realtime_handle() else {
            return Err(Error::Application(ApplicationError::Custom(
                "account realtime is unavailable on this host".into(),
            )));
        };
        let owner_user_id = owner_user_id.trim().to_string();
        let settings = runtime.set_enabled(&owner_user_id, enabled)?;
        if enabled {
            if !self.auth_scope_snapshot().active {
                self.ensure_internal_session_for_online_accounts(Some(&owner_user_id))
                    .await;
            }
        } else {
            let outcome = self
                .rotate_internal_session_after_account_offline(&owner_user_id)
                .await;
            match &outcome {
                super::session_rotation::InternalSessionRotationOutcome::Rotated { user_id } => {
                    tracing::info!(user_id = %user_id, "internal session rotated to another online account");
                }
                super::session_rotation::InternalSessionRotationOutcome::Emptied { reason } => {
                    tracing::info!(reason, "internal session is now empty");
                }
                _ => {}
            }
            // 最终对账（幂等兜底）：任何残余窗口（第二次离线撞上轮换、
            // 认证期间候选被关闭）都不能让内部会话停在已离线的账号上。
            self.reconcile_internal_session_after_account_offline(
                "no online account remains; ending the internal session",
            )
            .await;
        }
        // 活跃账号永远走主通道：按对账规则停掉它可能刚启动的第二通道
        // （开关保留，等它变成非活跃账号后再启动）。
        if let Some(session) = self.authenticated_session_projection().session {
            runtime.reconcile(Some(&session.user_id));
        }
        Ok(settings)
    }

    /// 概览命令使用的账号第二通道状态；没有运行时的主机降级为 idle。
    pub fn account_realtime_statuses(
        &self,
        owner_user_ids: &[String],
    ) -> Result<Vec<SecondaryRealtimeAccountStatus>> {
        let Some(runtime) = self.secondary_realtime_handle() else {
            return Ok(owner_user_ids
                .iter()
                .map(|owner_user_id| SecondaryRealtimeAccountStatus {
                    owner_user_id: owner_user_id.clone(),
                    sync_status: AccountSyncStatus::Idle,
                    last_connected_at: None,
                })
                .collect());
        };
        Ok(runtime.account_statuses(owner_user_ids)?)
    }

    /// 多账号总开关（configs `multiAccountEnabled`，默认开）。
    pub fn multi_account_settings(&self) -> Result<AccountMultiAccountSettings> {
        let enabled = if let Some(runtime) = self.secondary_realtime_handle() {
            runtime.multi_account_enabled()?
        } else if let Some(warm_sync) = self.runtime_context.warm_sync_runtime() {
            warm_sync.multi_account_enabled()?
        } else {
            true
        };
        Ok(AccountMultiAccountSettings { enabled })
    }

    /// 写入多账号总开关并立即对账：
    ///
    /// - false → 停掉所有第二通道（温备 worker 下一轮自动跳过）；
    /// - true → 按当前会话恢复已开启账号的通道。
    ///
    /// 主会话永远不受影响。
    pub fn set_multi_account_enabled(&self, enabled: bool) -> Result<AccountMultiAccountSettings> {
        if let Some(runtime) = self.secondary_realtime_handle() {
            runtime.set_multi_account_enabled(enabled)?;
        }
        if let Some(warm_sync) = self.runtime_context.warm_sync_runtime() {
            warm_sync.set_multi_account_enabled(enabled)?;
        }
        if let Some(runtime) = self.secondary_realtime_handle() {
            let active_user_id = self
                .authenticated_session_projection()
                .session
                .map(|session| session.user_id);
            runtime.reconcile(active_user_id.as_deref());
        }
        self.multi_account_settings()
    }

    /// 每个已保存账号的实时在场快照（多账号聚合卡）。
    ///
    /// - 活跃账号取主 realtime runtime 的 currentUser 投影；
    /// - 非活跃账号取各自第二通道的内存快照（通道未连接 = offline）；
    /// - 没有通道 / 没有凭据的账号 = offline + 空字段。
    pub fn account_presences(&self) -> Result<Vec<AccountPresence>> {
        let snapshot =
            vrcx_0_application::auth::saved_snapshot(self.runtime_context.auth_credentials())?;
        let active_user_id = self
            .authenticated_session_projection()
            .session
            .map(|session| session.user_id);
        let current_user = self.realtime_runtime().current_user_snapshot();
        let secondary = self.secondary_realtime_handle();
        Ok(aggregate_account_presences(
            snapshot
                .saved_credentials_list
                .iter()
                .map(|credential| credential.user.id.trim()),
            active_user_id.as_deref(),
            current_user.as_ref(),
            |owner_user_id| {
                secondary
                    .as_ref()
                    .and_then(|runtime| runtime.presence_snapshot(owner_user_id))
            },
        ))
    }
}

/// 聚合「活跃 + 副号 + 无通道」三类账号的在场快照（纯函数，便于测试）。
fn aggregate_account_presences<'a>(
    owner_user_ids: impl Iterator<Item = &'a str>,
    active_user_id: Option<&str>,
    current_user: Option<&serde_json::Value>,
    mut secondary_presence: impl FnMut(
        &str,
    )
        -> Option<vrcx_0_application_realtime::SecondaryPresenceSnapshot>,
) -> Vec<AccountPresence> {
    owner_user_ids
        .map(|owner_user_id| {
            if Some(owner_user_id) == active_user_id {
                return presence_from_current_user_snapshot(owner_user_id, current_user);
            }
            secondary_presence(owner_user_id)
                .map(|presence| presence_from_secondary_snapshot(owner_user_id, &presence))
                .unwrap_or_else(|| offline_presence(owner_user_id))
        })
        .collect()
}

fn offline_presence(owner_user_id: &str) -> AccountPresence {
    AccountPresence {
        owner_user_id: vrcx_0_core::OwnerId::new(owner_user_id),
        state: AccountPresenceState::Offline,
        status_description: String::new(),
        location: String::new(),
        world_id: None,
        world_name: None,
    }
}

/// 活跃账号：从主 realtime runtime 的 currentUser 投影提取。
fn presence_from_current_user_snapshot(
    owner_user_id: &str,
    snapshot: Option<&serde_json::Value>,
) -> AccountPresence {
    let Some(snapshot) = snapshot.filter(|snapshot| {
        snapshot.get("id").and_then(serde_json::Value::as_str) == Some(owner_user_id)
    }) else {
        // 活跃会话存在但投影还没建立：按在线兜底（登录态本身即在线证据）。
        return AccountPresence {
            owner_user_id: vrcx_0_core::OwnerId::new(owner_user_id),
            state: AccountPresenceState::Online,
            status_description: String::new(),
            location: String::new(),
            world_id: None,
            world_name: None,
        };
    };
    let text = |key: &str| {
        snapshot
            .get(key)
            .and_then(serde_json::Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string()
    };
    let location = text("location");
    let world_id = {
        let explicit = text("worldId");
        if explicit.is_empty() {
            parse_location(&location).world_id
        } else {
            explicit
        }
    };
    let world_name = text("worldName");
    let state = AccountPresenceState::from_pipeline_state(&text("state"))
        // 有活跃会话即在线；currentUser 投影里没有 state 字段时按 online 兜底。
        .unwrap_or(AccountPresenceState::Online);
    if state == AccountPresenceState::Offline {
        // offline 账号不携带位置（与「无通道 = offline 空字段」保持一致）。
        return AccountPresence {
            owner_user_id: vrcx_0_core::OwnerId::new(owner_user_id),
            state,
            status_description: text("statusDescription"),
            location: String::new(),
            world_id: None,
            world_name: None,
        };
    }
    AccountPresence {
        owner_user_id: vrcx_0_core::OwnerId::new(owner_user_id),
        state,
        status_description: text("statusDescription"),
        location,
        world_id: (!world_id.is_empty()).then_some(world_id),
        world_name: (!world_name.is_empty()).then_some(world_name),
    }
}

/// 副账号：从第二通道的自身用户事件快照提取。
fn presence_from_secondary_snapshot(
    owner_user_id: &str,
    presence: &vrcx_0_application_realtime::SecondaryPresenceSnapshot,
) -> AccountPresence {
    let state = AccountPresenceState::from_pipeline_state(&presence.state)
        .unwrap_or(AccountPresenceState::Online);
    let status_description = presence.status_description.trim().to_string();
    if state == AccountPresenceState::Offline {
        return AccountPresence {
            owner_user_id: vrcx_0_core::OwnerId::new(owner_user_id),
            state,
            status_description,
            location: String::new(),
            world_id: None,
            world_name: None,
        };
    }
    let world_id = presence.world_id.trim().to_string();
    let world_name = presence.world_name.trim().to_string();
    AccountPresence {
        owner_user_id: vrcx_0_core::OwnerId::new(owner_user_id),
        state,
        status_description,
        location: presence.location.trim().to_string(),
        world_id: (!world_id.is_empty()).then_some(world_id),
        world_name: (!world_name.is_empty()).then_some(world_name),
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{
        aggregate_account_presences, offline_presence, presence_from_current_user_snapshot,
        presence_from_secondary_snapshot,
    };
    use vrcx_0_application::accounts::AccountPresenceState;
    use vrcx_0_application_realtime::SecondaryPresenceSnapshot;

    #[test]
    fn aggregation_covers_active_secondary_and_missing_channels() {
        let current_user = json!({
            "id": "usr_active",
            "state": "online",
            "location": "wrld_1:1"
        });
        let presences = aggregate_account_presences(
            ["usr_active", "usr_other", "usr_no_channel"].into_iter(),
            Some("usr_active"),
            Some(&current_user),
            |owner_user_id| {
                (owner_user_id == "usr_other").then(|| SecondaryPresenceSnapshot {
                    state: "online".into(),
                    status: "active".into(),
                    status_description: "secondary".into(),
                    location: "wrld_2:2".into(),
                    world_id: "wrld_2".into(),
                    world_name: "World Two".into(),
                })
            },
        );

        assert_eq!(presences.len(), 3);
        assert_eq!(presences[0].owner_user_id.as_str(), "usr_active");
        assert_eq!(presences[0].state, AccountPresenceState::Online);
        assert_eq!(presences[0].location, "wrld_1:1");

        assert_eq!(presences[1].owner_user_id.as_str(), "usr_other");
        assert_eq!(presences[1].state, AccountPresenceState::Online);
        assert_eq!(presences[1].status_description, "secondary");
        assert_eq!(presences[1].world_id.as_deref(), Some("wrld_2"));

        // 没有通道的账号 = offline + 空字段。
        assert_eq!(presences[2].owner_user_id.as_str(), "usr_no_channel");
        assert_eq!(presences[2].state, AccountPresenceState::Offline);
        assert!(presences[2].location.is_empty());
        assert_eq!(presences[2].world_id, None);
        assert_eq!(presences[2].world_name, None);
    }

    #[test]
    fn offline_presence_has_empty_fields() {
        let presence = offline_presence("usr_other");
        assert_eq!(presence.state, AccountPresenceState::Offline);
        assert!(presence.status_description.is_empty());
        assert!(presence.location.is_empty());
        assert_eq!(presence.world_id, None);
        assert_eq!(presence.world_name, None);
    }

    #[test]
    fn active_account_presence_reads_the_current_user_projection() {
        let snapshot = json!({
            "id": "usr_self",
            "state": "active",
            "statusDescription": "AFK",
            "location": "wrld_1:1234~region(us)",
            "worldId": "",
            "worldName": "Cool World"
        });

        let presence = presence_from_current_user_snapshot("usr_self", Some(&snapshot));

        assert_eq!(presence.state, AccountPresenceState::Online);
        assert_eq!(presence.status_description, "AFK");
        assert_eq!(presence.location, "wrld_1:1234~region(us)");
        assert_eq!(presence.world_id.as_deref(), Some("wrld_1"));
        assert_eq!(presence.world_name.as_deref(), Some("Cool World"));
    }

    #[test]
    fn active_account_presence_falls_back_to_online_when_the_projection_is_missing() {
        let presence = presence_from_current_user_snapshot("usr_self", None);
        assert_eq!(presence.state, AccountPresenceState::Online);
        assert_eq!(presence.world_id, None);
    }

    #[test]
    fn secondary_account_presence_maps_pipeline_state() {
        let presence = presence_from_secondary_snapshot(
            "usr_other",
            &SecondaryPresenceSnapshot {
                state: "idle".into(),
                status: "join me".into(),
                status_description: "brb".into(),
                location: "wrld_2:2".into(),
                world_id: "wrld_2".into(),
                world_name: "World Two".into(),
            },
        );
        assert_eq!(presence.state, AccountPresenceState::Idle);
        assert_eq!(presence.status_description, "brb");
        assert_eq!(presence.location, "wrld_2:2");
        assert_eq!(presence.world_id.as_deref(), Some("wrld_2"));
        assert_eq!(presence.world_name.as_deref(), Some("World Two"));
    }

    #[test]
    fn offline_secondary_presence_drops_location_fields() {
        let presence = presence_from_secondary_snapshot(
            "usr_other",
            &SecondaryPresenceSnapshot {
                state: "offline".into(),
                status: "active".into(),
                status_description: "still here".into(),
                location: "offline:offline".into(),
                world_id: "wrld_2".into(),
                world_name: "World Two".into(),
            },
        );
        assert_eq!(presence.state, AccountPresenceState::Offline);
        assert_eq!(presence.status_description, "still here");
        assert!(presence.location.is_empty());
        assert_eq!(presence.world_id, None);
        assert_eq!(presence.world_name, None);
    }
}
