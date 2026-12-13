use std::sync::Arc;

use vrcx_0_application::accounts::{
    AccountMultiAccountSettings, AccountPresence, AccountPresenceState, AccountRealtimeSettings,
    AccountSyncMode, AccountSyncStatus, SecondaryRealtimeAccountStatus, SecondaryRealtimeRuntime,
};
use vrcx_0_application_core::Error as ApplicationError;
use vrcx_0_application_realtime::SecondaryPresenceSnapshot;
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

    /// 单账号同步档位（实时 / 仅轮询 / 停用），读 `accountRealtime_<userId>` 的原始状态。
    ///
    /// 没有第二通道运行时的主机（桌面 CLI / 记录器）降级为「停用」——它们本来就不
    /// 维护多账号同步。
    pub fn account_sync_mode(&self, owner_user_id: &str) -> Result<AccountSyncMode> {
        let Some(runtime) = self.secondary_realtime_handle() else {
            return Ok(AccountSyncMode::Off);
        };
        Ok(runtime.account_sync_mode(owner_user_id)?)
    }

    /// 写单账号同步档位并即时生效。
    ///
    /// - 实时 / 停用两档复用 [`Self::set_account_realtime_enabled`]（含内部会话
    ///   轮换：停用正在提供内部会话的账号会让位给下一个在线账号）；
    /// - 仅轮询（安卓省电档）= **删键**：温备 worker 仍把它当在线账号（键缺失 =
    ///   在线），只停掉该账号的第二通道；内部会话不受影响。
    pub async fn set_account_sync_mode(
        &self,
        owner_user_id: &str,
        mode: AccountSyncMode,
    ) -> Result<AccountSyncMode> {
        match mode {
            AccountSyncMode::Realtime => {
                self.set_account_realtime_enabled(owner_user_id, true)
                    .await?;
            }
            AccountSyncMode::Off => {
                self.set_account_realtime_enabled(owner_user_id, false)
                    .await?;
            }
            AccountSyncMode::PollingOnly => {
                let Some(runtime) = self.secondary_realtime_handle() else {
                    return Err(Error::Application(ApplicationError::Custom(
                        "account realtime is unavailable on this host".into(),
                    )));
                };
                let owner_user_id = owner_user_id.trim().to_string();
                runtime.set_account_sync_mode(&owner_user_id, mode)?;
                // 活跃账号永远走主通道：按对账规则停掉它可能刚启动的第二通道。
                if let Some(session) = self.authenticated_session_projection().session {
                    runtime.reconcile(Some(&session.user_id));
                }
                // 刚切到省电档（或从「停用」恢复）：立刻跑一轮单账号温备同步，
                // 否则聚合列表要等下一个 15 分钟轮次才出现这个账号的数据。
                // fire-and-forget；失败静默——下一轮常规同步兜底。
                if let Some(warm_sync) = self.runtime_context.warm_sync_runtime() {
                    let user_id = owner_user_id.clone();
                    tokio::spawn(async move {
                        if let Some(outcome) = warm_sync.sync_saved_account_now(&user_id).await {
                            tracing::info!(user_id = %user_id, ?outcome, "polling-only warm sync finished");
                        }
                    });
                }
            }
        }
        Ok(mode)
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
    presence_without_decoration(
        owner_user_id,
        AccountPresenceState::Offline,
        String::new(),
        String::new(),
        None,
        None,
    )
}

/// 组装一条不带档案字段的在场快照（装扮 / 信任全部 None = 前端按缺失处理）。
fn presence_without_decoration(
    owner_user_id: &str,
    state: AccountPresenceState,
    status_description: String,
    location: String,
    world_id: Option<String>,
    world_name: Option<String>,
) -> AccountPresence {
    AccountPresence {
        owner_user_id: vrcx_0_core::OwnerId::new(owner_user_id),
        state,
        status_description,
        location,
        world_id,
        world_name,
        trust_level: None,
        tags: None,
        icon_frame: None,
        nameplate_effect: None,
        profile_effect: None,
        banner_url: None,
        banner_type: None,
        banner_color: None,
        icon_url: None,
        badges: None,
    }
}

/// 把一份在场快照里的自卡档案字段（装扮 + 信任等级 / 标签）平铺到聚合卡。
///
/// 这些都是账号自己的资料属性，与在线状态无关：即使账号当前是 offline
/// （刚收到离线位置、通道还没断），已拉到的装扮与信任等级也应该继续显示。
fn apply_decoration(presence: &mut AccountPresence, decoration: &SecondaryPresenceSnapshot) {
    presence.trust_level = decoration.trust_level.clone();
    presence.tags = decoration.tags.clone();
    presence.icon_frame = decoration.icon_frame.clone();
    presence.nameplate_effect = decoration.nameplate_effect.clone();
    presence.profile_effect = decoration.profile_effect.clone();
    presence.banner_url = decoration.banner_url.clone();
    presence.banner_type = decoration.banner_type.clone();
    presence.banner_color = decoration.banner_color.clone();
    presence.icon_url = decoration.icon_url.clone();
    presence.badges = decoration
        .badges
        .as_ref()
        .map(|badges| badges.iter().map(|badge| badge.clone().0).collect());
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
        return presence_without_decoration(
            owner_user_id,
            AccountPresenceState::Online,
            String::new(),
            String::new(),
            None,
            None,
        );
    };
    // 自卡档案（装扮 + 信任档）来自 currentUser 快照（登录 / 刷新时的完整用户
    // 对象）。与副账号的第二通道补拉共用同一份提取规则，两条通道的自卡表现
    // 保持一致；快照里没有 tags 时信任档保持 None（不误算成 Visitor）。
    let mut decoration = SecondaryPresenceSnapshot::default();
    decoration.apply_self_profile_value(snapshot);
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
    let mut presence = if state == AccountPresenceState::Offline {
        // offline 账号不携带位置（与「无通道 = offline 空字段」保持一致）。
        presence_without_decoration(
            owner_user_id,
            state,
            text("statusDescription"),
            String::new(),
            None,
            None,
        )
    } else {
        presence_without_decoration(
            owner_user_id,
            state,
            text("statusDescription"),
            location,
            (!world_id.is_empty()).then_some(world_id),
            (!world_name.is_empty()).then_some(world_name),
        )
    };
    apply_decoration(&mut presence, &decoration);
    presence
}

/// 副账号：从第二通道的自身用户事件快照提取。
fn presence_from_secondary_snapshot(
    owner_user_id: &str,
    presence: &vrcx_0_application_realtime::SecondaryPresenceSnapshot,
) -> AccountPresence {
    let state = AccountPresenceState::from_pipeline_state(&presence.state)
        .unwrap_or(AccountPresenceState::Online);
    let status_description = presence.status_description.trim().to_string();
    let mut account = if state == AccountPresenceState::Offline {
        presence_without_decoration(
            owner_user_id,
            state,
            status_description,
            String::new(),
            None,
            None,
        )
    } else {
        let world_id = presence.world_id.trim().to_string();
        let world_name = presence.world_name.trim().to_string();
        presence_without_decoration(
            owner_user_id,
            state,
            status_description,
            presence.location.trim().to_string(),
            (!world_id.is_empty()).then_some(world_id),
            (!world_name.is_empty()).then_some(world_name),
        )
    };
    // 装扮是资料属性：offline 也保留（账号仍连着，只是位置为离线）。
    apply_decoration(&mut account, presence);
    account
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
                    icon_frame: Some("frame_secondary".into()),
                    ..SecondaryPresenceSnapshot::default()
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
        // 聚合命令透传第二通道快照里的自卡装扮。
        assert_eq!(presences[1].icon_frame.as_deref(), Some("frame_secondary"));

        // 没有通道的账号 = offline + 空字段。
        assert_eq!(presences[2].owner_user_id.as_str(), "usr_no_channel");
        assert_eq!(presences[2].state, AccountPresenceState::Offline);
        assert!(presences[2].location.is_empty());
        assert_eq!(presences[2].world_id, None);
        assert_eq!(presences[2].world_name, None);
        assert_eq!(presences[2].icon_frame, None);
    }

    #[test]
    fn offline_presence_has_empty_fields() {
        let presence = offline_presence("usr_other");
        assert_eq!(presence.state, AccountPresenceState::Offline);
        assert!(presence.status_description.is_empty());
        assert!(presence.location.is_empty());
        assert_eq!(presence.world_id, None);
        assert_eq!(presence.world_name, None);
        // 没有通道的账号拿不到档案：信任档保持未知（前端按灰色处理）。
        assert_eq!(presence.trust_level, None);
        assert_eq!(presence.tags, None);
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
                ..SecondaryPresenceSnapshot::default()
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
                ..SecondaryPresenceSnapshot::default()
            },
        );
        assert_eq!(presence.state, AccountPresenceState::Offline);
        assert_eq!(presence.status_description, "still here");
        assert!(presence.location.is_empty());
        assert_eq!(presence.world_id, None);
        assert_eq!(presence.world_name, None);
    }

    fn secondary_snapshot_with_decoration(state: &str) -> SecondaryPresenceSnapshot {
        SecondaryPresenceSnapshot {
            state: state.into(),
            status: "active".into(),
            status_description: "with look".into(),
            location: "wrld_2:2".into(),
            world_id: "wrld_2".into(),
            world_name: "World Two".into(),
            trust_level: Some("Trusted User".into()),
            tags: Some(vec!["system_trust_veteran".into()]),
            icon_frame: Some("frame_1".into()),
            nameplate_effect: Some("nameplate_1".into()),
            profile_effect: Some("effect_1".into()),
            banner_url: Some("https://images.example/banner.png".into()),
            banner_type: Some("userBanner".into()),
            banner_color: Some("112233".into()),
            icon_url: Some("https://images.example/icon.png".into()),
            badges: Some(vec![json!({ "badgeId": "bdg_1" }).into()]),
        }
    }

    #[test]
    fn secondary_presence_passes_the_decoration_through() {
        let presence = presence_from_secondary_snapshot(
            "usr_other",
            &secondary_snapshot_with_decoration("online"),
        );

        assert_eq!(presence.trust_level.as_deref(), Some("Trusted User"));
        assert_eq!(
            presence.tags,
            Some(vec!["system_trust_veteran".to_string()])
        );
        assert_eq!(presence.icon_frame.as_deref(), Some("frame_1"));
        assert_eq!(presence.nameplate_effect.as_deref(), Some("nameplate_1"));
        assert_eq!(presence.profile_effect.as_deref(), Some("effect_1"));
        assert_eq!(
            presence.banner_url.as_deref(),
            Some("https://images.example/banner.png")
        );
        assert_eq!(presence.banner_type.as_deref(), Some("userBanner"));
        assert_eq!(presence.banner_color.as_deref(), Some("112233"));
        assert_eq!(
            presence.icon_url.as_deref(),
            Some("https://images.example/icon.png")
        );
        assert_eq!(
            presence.badges.as_ref().and_then(|badges| badges.first()),
            Some(&json!({ "badgeId": "bdg_1" }))
        );

        // 契约序列化：camelCase 平铺（前端自卡直接读 presence.iconFrame）。
        let value = serde_json::to_value(&presence).expect("serialize account presence");
        assert_eq!(value["trustLevel"], json!("Trusted User"));
        assert_eq!(value["tags"], json!(["system_trust_veteran"]));
        assert_eq!(value["iconFrame"], json!("frame_1"));
        assert_eq!(value["nameplateEffect"], json!("nameplate_1"));
        assert_eq!(value["bannerColor"], json!("112233"));
        assert_eq!(value["badges"][0]["badgeId"], json!("bdg_1"));
    }

    #[test]
    fn offline_secondary_presence_keeps_the_decoration() {
        // 装扮是资料属性：账号刚收到离线位置、通道还在，自卡不该丢掉装扮。
        let presence = presence_from_secondary_snapshot(
            "usr_other",
            &secondary_snapshot_with_decoration("offline"),
        );
        assert_eq!(presence.state, AccountPresenceState::Offline);
        assert!(presence.location.is_empty());
        assert_eq!(presence.icon_frame.as_deref(), Some("frame_1"));
        assert_eq!(
            presence.banner_url.as_deref(),
            Some("https://images.example/banner.png")
        );
    }

    #[test]
    fn active_account_presence_extracts_the_decoration_from_the_current_user_snapshot() {
        let snapshot = json!({
            "id": "usr_self",
            "state": "online",
            "iconFrame": "frame_1",
            "nameplateEffect": "nameplate_1",
            "profileEffect": "effect_1",
            "bannerUrl": "https://images.example/banner.png",
            "bannerType": "userBanner",
            "bannerColor": "112233",
            "iconUrl": "https://images.example/icon.png",
            "badges": [{ "badgeId": "bdg_1" }]
        });

        let presence = presence_from_current_user_snapshot("usr_self", Some(&snapshot));

        assert_eq!(presence.icon_frame.as_deref(), Some("frame_1"));
        assert_eq!(presence.nameplate_effect.as_deref(), Some("nameplate_1"));
        assert_eq!(presence.profile_effect.as_deref(), Some("effect_1"));
        assert_eq!(
            presence.banner_url.as_deref(),
            Some("https://images.example/banner.png")
        );
        assert_eq!(presence.banner_type.as_deref(), Some("userBanner"));
        assert_eq!(presence.banner_color.as_deref(), Some("112233"));
        assert_eq!(
            presence.icon_url.as_deref(),
            Some("https://images.example/icon.png")
        );
        assert_eq!(
            presence.badges.as_ref().and_then(|badges| badges.first()),
            Some(&json!({ "badgeId": "bdg_1" }))
        );
    }

    #[test]
    fn active_account_presence_without_profile_fields_has_no_decoration() {
        // 旧投影 / 精简载荷里没有装扮键：保持 None 且不序列化，前端按缺失处理。
        let snapshot = json!({ "id": "usr_self", "state": "online" });
        let presence = presence_from_current_user_snapshot("usr_self", Some(&snapshot));
        assert_eq!(presence.icon_frame, None);
        assert_eq!(presence.badges, None);
        // 没有 tags 的载荷不得把信任档误算成 Visitor（保持未知）。
        assert_eq!(presence.trust_level, None);
        assert_eq!(presence.tags, None);

        let value = serde_json::to_value(&presence).expect("serialize account presence");
        assert!(value.get("iconFrame").is_none());
        assert!(value.get("bannerUrl").is_none());
        assert!(value.get("badges").is_none());
        assert!(value.get("trustLevel").is_none());
        assert!(value.get("tags").is_none());
    }

    #[test]
    fn active_account_presence_extracts_the_trust_level_from_the_current_user_snapshot() {
        // currentUser 快照（登录 / 刷新的完整用户对象）带 tags 时，自卡信任档同源。
        let snapshot = json!({
            "id": "usr_self",
            "state": "online",
            "tags": ["system_trust_veteran"],
            "developerType": "none"
        });

        let presence = presence_from_current_user_snapshot("usr_self", Some(&snapshot));
        assert_eq!(presence.trust_level.as_deref(), Some("Trusted User"));
        assert_eq!(
            presence.tags,
            Some(vec!["system_trust_veteran".to_string()])
        );
    }
}
