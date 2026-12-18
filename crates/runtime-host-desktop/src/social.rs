use std::sync::Arc;

use vrcx_0_application::accounts::{acting_target, ActingAccountClient};
use vrcx_0_application::social::{
    self as application, AuthenticatedRuntimeOrchestrator, ModerationSyncDeps,
    ModerationSyncMutationInput, ModerationSyncMutationOutput, ModerationSyncRefreshInput,
    ModerationSyncRefreshOutput, ModerationSyncRuntime, NotificationActionOutcome,
    NotificationBoopDismissInput, NotificationBoopReplyInput, NotificationHideExpireInput,
    NotificationInstanceInviteInput, NotificationInviteResponseInput,
    NotificationRequestInviteAcceptInput, NotificationRespondInput, RoomMutualCountsRuntime,
    SocialBaselineRefreshOutput, SocialFriendMutationInput, SocialFriendMutationOutcome,
    SocialFriendRequestAcceptInput, SocialFriendRequestCancelInput,
    SocialFriendRequestNotificationAcceptOutput, SocialMutationDeps, SocialUnfriendBatchInput,
    SocialUnfriendBatchResult,
};
use vrcx_0_application_core::{
    RemoteMutationGate, RuntimeAuthScope, RuntimeDiagnostics, RuntimeEventBus,
    RuntimeOperationStatus, RuntimeSyncEngine, WebClient, WorldCache,
};
use vrcx_0_application_realtime::{
    build_favorites_baseline, build_synced_friend_roster_baseline, RealtimeHostRuntime,
    SocialFavoritesBaselineInput, SocialFavoritesBaselineOutput, SocialFriendRosterBaselineInput,
    SocialFriendRosterBaselineOutput,
};
use vrcx_0_persistence::DatabaseService;

use crate::Result;

/// 收藏 baseline 的「副账号取数」发送器（与 application-realtime 的
/// `BaselineActingSend` 结构相同；该别名未从 crate 根导出，这里本地声明）。
type BaselineActingSend = Arc<
    dyn Fn(
            vrcx_0_contracts::vrchat_api::VrchatRequest,
            vrcx_0_contracts::vrchat_api::VrchatScope,
        ) -> std::pin::Pin<
            Box<
                dyn std::future::Future<
                        Output = vrcx_0_application_core::Result<
                            vrcx_0_contracts::vrchat_api::VrchatResponse,
                        >,
                    > + Send,
            >,
        > + Send
        + Sync,
>;

#[derive(Clone)]
pub struct DesktopSocialRuntime {
    pub(crate) db: Arc<DatabaseService>,
    pub(crate) realtime_store: Arc<vrcx_0_outbound_adapters::PersistenceRealtimeStore>,
    pub(crate) media_upload_adapter: vrcx_0_outbound_adapters::LocalMediaUploadAdapter,
    pub(crate) moderation_sync_store: vrcx_0_outbound_adapters::LocalModerationSyncStore,
    pub(crate) web: Arc<WebClient>,
    pub(crate) remote: vrcx_0_outbound_adapters::VrchatRequestAdapter,
    pub(crate) auth_scope: RuntimeAuthScope,
    pub(crate) remote_mutations: Arc<RemoteMutationGate>,
    pub(crate) realtime: Arc<RealtimeHostRuntime>,
    pub(crate) diagnostics: RuntimeDiagnostics,
    pub(crate) sync: RuntimeSyncEngine,
    pub(crate) event_bus: RuntimeEventBus,
    pub(crate) world_cache: Arc<WorldCache>,
    pub(crate) moderation_sync: ModerationSyncRuntime,
    pub(crate) authenticated: AuthenticatedRuntimeOrchestrator,
    /// 动作身份（多账号）：以指定已保存账号执行社交动作。
    pub(crate) acting: Arc<dyn ActingAccountClient>,
    /// 房内玩家共同好友计数：好友新增 / 删除后清空缓存（与主通道好友投影观察者
    /// 共用同一实例）。
    pub(crate) room_mutual_counts: RoomMutualCountsRuntime,
}

impl DesktopSocialRuntime {
    fn moderation_deps(&self) -> ModerationSyncDeps<'_> {
        ModerationSyncDeps::new(
            &self.moderation_sync_store,
            &self.remote,
            &self.auth_scope,
            self.remote_mutations.as_ref(),
            Some(self.acting.as_ref()),
        )
    }

    fn mutation_deps(&self) -> SocialMutationDeps<'_> {
        SocialMutationDeps::new(
            self.realtime_store.as_ref(),
            &self.remote,
            &self.auth_scope,
            &self.remote_mutations,
            &self.realtime,
            Some(self.acting.as_ref()),
        )
    }

    /// 解析动作身份：None / 与活跃账号相同 → 主会话路径（零回归）。
    fn acting_identity<'a>(
        &self,
        acting_user_id: Option<&'a vrcx_0_core::OwnerId>,
    ) -> Option<&'a vrcx_0_core::OwnerId> {
        acting_target(acting_user_id, &self.auth_scope.snapshot().current_user_id)
    }

    fn notification_actions(
        &self,
    ) -> Result<vrcx_0_outbound_adapters::LocalNotificationChainActions<'_>> {
        let mutation = vrcx_0_application_core::AuthenticatedMutationContext::capture(
            &self.auth_scope,
            &self.remote_mutations,
            "Notification action",
        )?;
        Ok(
            vrcx_0_outbound_adapters::LocalNotificationChainActions::new(
                self.db.as_ref(),
                self.web.as_ref(),
                mutation,
                &self.event_bus,
                self.world_cache.as_ref(),
                &self.media_upload_adapter,
            ),
        )
    }

    /// 以另一个已保存账号执行通知动作（不校验、也不改动主会话 scope）。
    fn notification_actions_as(
        &self,
        owner: &vrcx_0_core::OwnerId,
    ) -> Result<vrcx_0_outbound_adapters::LocalNotificationChainActions<'_>> {
        Ok(
            vrcx_0_outbound_adapters::LocalNotificationChainActions::new_as(
                self.db.as_ref(),
                self.acting.as_ref(),
                owner,
                &self.event_bus,
                self.world_cache.as_ref(),
                &self.media_upload_adapter,
            )?,
        )
    }

    pub fn record_baseline_refresh(
        &self,
        result: &vrcx_0_application_core::Result<SocialBaselineRefreshOutput>,
    ) {
        let command = "app__social_baseline_refresh";
        match result {
            Ok(output) => {
                let status = if output.stale {
                    RuntimeOperationStatus::Stale
                } else {
                    RuntimeOperationStatus::Ok
                };
                self.diagnostics.record_command(
                    command,
                    status,
                    format!(
                        "stale={} count={} friendLogChanged={}",
                        output.stale, output.friend_count, output.friend_log_changed
                    ),
                );
                self.sync.record(
                    "friends",
                    if output.stale {
                        RuntimeOperationStatus::Stale
                    } else {
                        RuntimeOperationStatus::Ready
                    },
                    if output.stale {
                        "Social baseline refresh skipped a stale request.".to_string()
                    } else {
                        format!("Social baseline refreshed {} friends.", output.friend_count)
                    },
                    0,
                );
            }
            Err(error) => {
                self.diagnostics.record_command(
                    command,
                    RuntimeOperationStatus::Error,
                    error.to_string(),
                );
                self.sync.record_failure("friends", error.to_string());
            }
        }
    }

    pub async fn favorites_baseline(
        &self,
        input: SocialFavoritesBaselineInput,
        acting_user_id: Option<vrcx_0_core::OwnerId>,
    ) -> Result<SocialFavoritesBaselineOutput> {
        let command = "app__social_favorites_baseline_get";
        self.diagnostics.record_command(
            command,
            RuntimeOperationStatus::Running,
            "Favorites baseline started.",
        );
        let acting = match self.acting_identity(acting_user_id.as_ref()) {
            Some(owner) => {
                let endpoint = self.acting.endpoint(owner)?;
                let client = Arc::clone(&self.acting);
                let send_owner = owner.clone();
                let send: BaselineActingSend = Arc::new(
                    move |request: vrcx_0_contracts::vrchat_api::VrchatRequest,
                          scope: vrcx_0_contracts::vrchat_api::VrchatScope|
                          -> std::pin::Pin<
                        Box<
                            dyn std::future::Future<
                                    Output = vrcx_0_application_core::Result<
                                        vrcx_0_contracts::vrchat_api::VrchatResponse,
                                    >,
                                > + Send,
                        >,
                    > {
                        let client = Arc::clone(&client);
                        let owner = send_owner.clone();
                        Box::pin(async move { client.send(&owner, request, scope).await })
                    },
                );
                Some((owner.clone(), endpoint, send))
            }
            None => None,
        };
        let result =
            build_favorites_baseline(self.authenticated.social_baseline_deps(), input, acting)
                .await;
        match &result {
            Ok(output) => {
                self.authenticated.update_favorites_baseline(output.clone());
                let status = if output.stale {
                    RuntimeOperationStatus::Stale
                } else {
                    RuntimeOperationStatus::Ok
                };
                let sync_status = if output.stale {
                    RuntimeOperationStatus::Stale
                } else {
                    RuntimeOperationStatus::Ready
                };
                self.diagnostics.record_command(
                    command,
                    status,
                    format!(
                        "user={} stale={} count={}",
                        output.user_id, output.stale, output.count
                    ),
                );
                self.sync.record(
                    "favorites",
                    sync_status,
                    if output.stale {
                        format!(
                            "Favorites baseline skipped stale request for {}.",
                            output.user_id
                        )
                    } else {
                        format!("Favorites baseline loaded for {}.", output.user_id)
                    },
                    0,
                );
            }
            Err(error) => {
                self.diagnostics.record_command(
                    command,
                    RuntimeOperationStatus::Error,
                    error.to_string(),
                );
                self.sync.record_failure("favorites", error.to_string());
            }
        }
        Ok(result?)
    }

    /// 解析老库序号恢复的目标账号。
    ///
    /// 空 / 与活跃账号相同走主会话；其他账号必须是已保存凭据（`acting.endpoint`
    /// 校验）——聚合态没有归属账号时直接拒绝。
    fn resolve_friend_number_restore_owner(
        &self,
        acting_user_id: Option<&vrcx_0_core::OwnerId>,
    ) -> Result<vrcx_0_core::OwnerId> {
        let scope = self.auth_scope.snapshot();
        let acting = acting_user_id.map(|owner| owner.as_str()).unwrap_or("");
        let owner =
            vrcx_0_application_realtime::resolve_repair_owner(&scope.current_user_id, acting)?;
        if owner.as_str() != scope.current_user_id.trim() {
            let _ = self.acting.endpoint(&owner)?;
        }
        Ok(owner)
    }

    /// 预览「从老版 VRCX 数据库恢复原始好友序号」：只读本地目标库与老库。
    pub fn friend_numbers_legacy_restore_preview(
        &self,
        acting_user_id: Option<vrcx_0_core::OwnerId>,
    ) -> Result<vrcx_0_application_realtime::FriendNumberLegacyRestorePreview> {
        let owner = self.resolve_friend_number_restore_owner(acting_user_id.as_ref())?;
        let deps = self.authenticated.social_baseline_deps();
        Ok(
            vrcx_0_application_realtime::preview_legacy_friend_number_restore(
                &deps,
                owner.as_str(),
            )?,
        )
    }

    /// 应用「从老版 VRCX 数据库恢复原始好友序号」：先备份目标库，再在单个
    /// 写事务里只改匹配行的 `friend_number` 并推进只增不减的计数器。
    pub fn friend_numbers_legacy_restore_apply(
        &self,
        acting_user_id: Option<vrcx_0_core::OwnerId>,
    ) -> Result<vrcx_0_application_realtime::FriendNumberLegacyRestoreResult> {
        let command = "app__friend_numbers_legacy_restore_apply";
        self.diagnostics.record_command(
            command,
            RuntimeOperationStatus::Running,
            "Friend number legacy restore started.",
        );
        let result =
            (|| -> Result<vrcx_0_application_realtime::FriendNumberLegacyRestoreResult> {
                let owner = self.resolve_friend_number_restore_owner(acting_user_id.as_ref())?;
                let deps = self.authenticated.social_baseline_deps();
                Ok(vrcx_0_application_realtime::restore_legacy_friend_numbers(
                    &deps,
                    owner.as_str(),
                )?)
            })();
        match &result {
            Ok(output) => {
                self.diagnostics.record_command(
                    command,
                    RuntimeOperationStatus::Ok,
                    format!(
                        "total={} changed={} keptTargetOnly={} reassigned={}",
                        output.total, output.changed, output.kept_target_only, output.reassigned
                    ),
                );
                self.sync.record(
                    "friends",
                    RuntimeOperationStatus::Ready,
                    format!(
                        "Friend numbers restored from legacy database: {} changed, {} reassigned.",
                        output.changed, output.reassigned
                    ),
                    0,
                );
            }
            Err(error) => {
                self.diagnostics.record_command(
                    command,
                    RuntimeOperationStatus::Error,
                    error.to_string(),
                );
                self.sync.record_failure("friends", error.to_string());
            }
        }
        result
    }

    pub async fn friend_roster_baseline(
        &self,
        input: SocialFriendRosterBaselineInput,
    ) -> Result<SocialFriendRosterBaselineOutput> {
        let command = "app__social_friend_roster_baseline_get";
        self.diagnostics.record_command(
            command,
            RuntimeOperationStatus::Running,
            "Friend roster baseline started.",
        );
        let result = build_synced_friend_roster_baseline(
            self.authenticated.social_baseline_deps(),
            &self.realtime,
            input,
        )
        .await
        .map(|baseline| baseline.output);
        match &result {
            Ok(output) => {
                let status = if output.stale {
                    RuntimeOperationStatus::Stale
                } else {
                    RuntimeOperationStatus::Ok
                };
                let sync_status = if output.stale {
                    RuntimeOperationStatus::Stale
                } else {
                    RuntimeOperationStatus::Ready
                };
                self.diagnostics.record_command(
                    command,
                    status,
                    format!(
                        "user={} stale={} count={}",
                        output.user_id, output.stale, output.count
                    ),
                );
                self.sync.record(
                    "friends",
                    sync_status,
                    if output.stale {
                        format!(
                            "Friend roster baseline skipped stale request for {}.",
                            output.user_id
                        )
                    } else {
                        format!("Friend roster baseline loaded for {}.", output.user_id)
                    },
                    0,
                );
            }
            Err(error) => {
                self.diagnostics.record_command(
                    command,
                    RuntimeOperationStatus::Error,
                    error.to_string(),
                );
                self.sync.record_failure("friends", error.to_string());
            }
        }
        Ok(result?)
    }

    pub async fn moderation_refresh(
        &self,
        input: ModerationSyncRefreshInput,
        acting_user_id: Option<vrcx_0_core::OwnerId>,
    ) -> Result<ModerationSyncRefreshOutput> {
        let command = "app__moderation_sync_refresh";
        self.diagnostics.record_command(
            command,
            RuntimeOperationStatus::Running,
            "Moderation snapshot refresh started.",
        );
        let result = application::refresh_player_moderations_as(
            &self.moderation_sync,
            self.moderation_deps(),
            input,
            acting_user_id,
        )
        .await;
        match &result {
            Ok(output) => {
                self.diagnostics.record_command(
                    command,
                    RuntimeOperationStatus::Ok,
                    format!(
                        "user={} remote={} local={}",
                        output.user_id, output.remote_count, output.local_count
                    ),
                );
                self.sync.record(
                    "moderation",
                    RuntimeOperationStatus::Ready,
                    format!(
                        "Moderation snapshot refreshed for {} with {} local rows.",
                        output.user_id, output.local_count
                    ),
                    0,
                );
            }
            Err(error) => {
                self.diagnostics.record_command(
                    command,
                    RuntimeOperationStatus::Error,
                    error.to_string(),
                );
                self.sync.record_failure("moderation", error.to_string());
            }
        }
        Ok(result?)
    }

    pub async fn moderation_update(
        &self,
        input: ModerationSyncMutationInput,
    ) -> Result<ModerationSyncMutationOutput> {
        let command = "app__moderation_sync_update";
        self.diagnostics.record_command(
            command,
            RuntimeOperationStatus::Running,
            "Moderation mutation started.",
        );
        let result = application::update_player_moderation(
            &self.moderation_sync,
            self.moderation_deps(),
            input,
        )
        .await;
        match &result {
            Ok(output) => {
                self.diagnostics.record_command(
                    command,
                    RuntimeOperationStatus::Ok,
                    format!(
                        "target={} type={} enabled={}",
                        output.target_user_id, output.r#type, output.enabled
                    ),
                );
                self.sync.record(
                    "moderation",
                    RuntimeOperationStatus::Ready,
                    format!(
                        "Moderation {} {} for {}.",
                        output.r#type,
                        if output.enabled {
                            "enabled"
                        } else {
                            "disabled"
                        },
                        output.target_user_id
                    ),
                    0,
                );
            }
            Err(error) => {
                self.diagnostics.record_command(
                    command,
                    RuntimeOperationStatus::Error,
                    error.to_string(),
                );
                self.sync.record_failure("moderation", error.to_string());
            }
        }
        Ok(result?)
    }

    fn record_mutation_outcome(
        &self,
        command: &str,
        result: &vrcx_0_application_core::Result<SocialFriendMutationOutcome>,
    ) {
        match result {
            Ok(outcome) => {
                self.diagnostics.record_command(
                    command,
                    RuntimeOperationStatus::Ok,
                    format!(
                        "target={} status={:?}",
                        outcome.target_user_id, outcome.status
                    ),
                );
                self.sync.record(
                    "socialMutation",
                    RuntimeOperationStatus::Ready,
                    format!("{command} completed for {}.", outcome.target_user_id),
                    0,
                );
            }
            Err(error) => {
                self.diagnostics.record_command(
                    command,
                    RuntimeOperationStatus::Error,
                    error.to_string(),
                );
                self.sync
                    .record_failure("socialMutation", error.to_string());
            }
        }
    }

    pub async fn unfriend(
        &self,
        input: SocialFriendMutationInput,
    ) -> Result<SocialFriendMutationOutcome> {
        let command = "app__social_unfriend";
        self.diagnostics.record_command(
            command,
            RuntimeOperationStatus::Running,
            format!("Unfriending {}.", input.target_user_id),
        );
        let acting_user_id = input.acting_user_id.clone();
        let result = run_friend_mutation_and_invalidate(
            &self.auth_scope,
            &self.room_mutual_counts,
            acting_user_id.as_ref(),
            || application::unfriend(self.mutation_deps(), input),
        )
        .await;
        self.record_mutation_outcome(command, &result);
        Ok(result?)
    }

    pub async fn unfriend_selection(
        &self,
        input: SocialUnfriendBatchInput,
    ) -> Result<SocialUnfriendBatchResult> {
        let command = "app__social_unfriend_selection";
        let target_count = input.targets.len();
        self.diagnostics.record_command(
            command,
            RuntimeOperationStatus::Running,
            format!("Unfriending {target_count} user(s)."),
        );
        let acting_user_id = input.acting_user_id.clone();
        let result = run_friend_mutation_and_invalidate(
            &self.auth_scope,
            &self.room_mutual_counts,
            acting_user_id.as_ref(),
            || application::unfriend_selection(self.mutation_deps(), input),
        )
        .await;
        match &result {
            Ok(output) => {
                self.diagnostics.record_command(
                    command,
                    RuntimeOperationStatus::Ok,
                    format!(
                        "succeeded={}, failed={}, localFailed={}",
                        output.succeeded, output.failed, output.local_failed
                    ),
                );
                self.sync.record(
                    "socialMutation",
                    RuntimeOperationStatus::Ready,
                    format!(
                        "{command} completed for {} user(s); {} failed.",
                        output.succeeded, output.failed
                    ),
                    0,
                );
            }
            Err(error) => {
                self.diagnostics.record_command(
                    command,
                    RuntimeOperationStatus::Error,
                    error.to_string(),
                );
                self.sync
                    .record_failure("socialMutation", error.to_string());
            }
        }
        Ok(result?)
    }

    pub async fn send_friend_request(
        &self,
        input: SocialFriendMutationInput,
    ) -> Result<SocialFriendMutationOutcome> {
        let command = "app__social_friend_request_send";
        self.diagnostics.record_command(
            command,
            RuntimeOperationStatus::Running,
            format!("Sending friend request to {}.", input.target_user_id),
        );
        let result = application::send_friend_request(self.mutation_deps(), input).await;
        self.record_mutation_outcome(command, &result);
        Ok(result?)
    }

    pub async fn cancel_friend_request(
        &self,
        input: SocialFriendRequestCancelInput,
    ) -> Result<SocialFriendMutationOutcome> {
        let command = "app__social_friend_request_cancel";
        self.diagnostics.record_command(
            command,
            RuntimeOperationStatus::Running,
            format!("Canceling friend request to {}.", input.target_user_id),
        );
        let result = application::cancel_friend_request(self.mutation_deps(), input).await;
        self.record_mutation_outcome(command, &result);
        Ok(result?)
    }

    pub async fn accept_friend_request_notification(
        &self,
        input: SocialFriendRequestAcceptInput,
    ) -> Result<SocialFriendRequestNotificationAcceptOutput> {
        let command = "app__social_friend_request_notification_accept";
        let target_user_id = input.target_user_id.clone();
        self.diagnostics.record_command(
            command,
            RuntimeOperationStatus::Running,
            format!("Accepting friend request from {target_user_id}."),
        );
        let acting_user_id = input.acting_user_id.clone();
        let result = run_friend_mutation_and_invalidate(
            &self.auth_scope,
            &self.room_mutual_counts,
            acting_user_id.as_ref(),
            || application::accept_friend_request_notification(self.mutation_deps(), input),
        )
        .await;
        match &result {
            Ok(output) => self.diagnostics.record_command(
                command,
                RuntimeOperationStatus::Ok,
                format!("target={target_user_id} status={:?}", output.status),
            ),
            Err(error) => self.diagnostics.record_command(
                command,
                RuntimeOperationStatus::Error,
                error.to_string(),
            ),
        }
        Ok(result?)
    }

    pub async fn hide_and_expire_notification(
        &self,
        input: NotificationHideExpireInput,
    ) -> Result<NotificationActionOutcome> {
        // 动作身份：缺省 / 与活跃账号相同 → 主会话（零回归）。
        if let Some(owner) = self.acting_identity(input.acting_user_id.as_ref()).cloned() {
            let actions = self.notification_actions_as(&owner)?;
            return Ok(application::hide_and_expire_notification(&actions, input).await?);
        }
        Ok(application::hide_and_expire_notification(&self.notification_actions()?, input).await?)
    }

    pub async fn accept_request_invite_notification(
        &self,
        input: NotificationRequestInviteAcceptInput,
    ) -> Result<NotificationActionOutcome> {
        if let Some(owner) = self.acting_identity(input.acting_user_id.as_ref()).cloned() {
            let actions = self.notification_actions_as(&owner)?;
            return Ok(application::accept_request_invite_notification(&actions, input).await?);
        }
        Ok(
            application::accept_request_invite_notification(&self.notification_actions()?, input)
                .await?,
        )
    }

    pub async fn send_instance_invite_notification(
        &self,
        input: NotificationInstanceInviteInput,
    ) -> Result<NotificationActionOutcome> {
        // 动作身份：以另一个已保存账号发送邀请（不写主会话本地通知）。
        let acting_user_id = self.acting_identity(input.acting_user_id.as_ref()).cloned();
        if let Some(acting_user_id) = acting_user_id {
            return Ok(application::send_instance_invite_notification_as(
                self.acting.as_ref(),
                &acting_user_id,
                input,
            )
            .await?);
        }
        Ok(
            application::send_instance_invite_notification(&self.notification_actions()?, input)
                .await?,
        )
    }

    pub async fn send_invite_response_notification(
        &self,
        input: NotificationInviteResponseInput,
    ) -> Result<NotificationActionOutcome> {
        if let Some(owner) = self.acting_identity(input.acting_user_id.as_ref()).cloned() {
            let actions = self.notification_actions_as(&owner)?;
            return Ok(application::send_invite_response_notification(&actions, input).await?);
        }
        Ok(
            application::send_invite_response_notification(&self.notification_actions()?, input)
                .await?,
        )
    }

    pub async fn dismiss_boop_notifications(
        &self,
        input: NotificationBoopDismissInput,
    ) -> Result<NotificationActionOutcome> {
        if let Some(owner) = self.acting_identity(input.acting_user_id.as_ref()).cloned() {
            let actions = self.notification_actions_as(&owner)?;
            return Ok(application::dismiss_boop_notifications(&actions, input).await?);
        }
        Ok(application::dismiss_boop_notifications(&self.notification_actions()?, input).await?)
    }

    pub async fn send_boop_reply_notification(
        &self,
        input: NotificationBoopReplyInput,
    ) -> Result<NotificationActionOutcome> {
        if let Some(owner) = self.acting_identity(input.acting_user_id.as_ref()).cloned() {
            let actions = self.notification_actions_as(&owner)?;
            return Ok(application::send_boop_reply_notification(&actions, input).await?);
        }
        Ok(application::send_boop_reply_notification(&self.notification_actions()?, input).await?)
    }

    pub async fn respond_and_expire_notification(
        &self,
        input: NotificationRespondInput,
    ) -> Result<NotificationActionOutcome> {
        if let Some(owner) = self.acting_identity(input.acting_user_id.as_ref()).cloned() {
            let actions = self.notification_actions_as(&owner)?;
            return Ok(application::respond_and_expire_notification(&actions, input).await?);
        }
        Ok(
            application::respond_and_expire_notification(&self.notification_actions()?, input)
                .await?,
        )
    }
}

/// 好友关系变更是否影响活跃账号的共同好友数：
/// 未指定动作身份（None）、空动作身份、或动作身份就是活跃账号本身 → 影响
/// （与 `acting_target` 口径一致：空 / 与活跃账号相同都按主会话处理）；
/// 以副账号身份操作 → 不影响活跃账号，跳过清空。
fn friend_mutation_changes_active_mutual_counts(
    auth_scope: &RuntimeAuthScope,
    acting_user_id: Option<&vrcx_0_core::OwnerId>,
) -> bool {
    let Some(acting_user_id) = acting_user_id else {
        return true;
    };
    if acting_user_id.as_str().trim().is_empty() {
        return true;
    }
    let active_user_id = auth_scope.snapshot().current_user_id;
    acting_user_id.as_str().trim() == active_user_id.trim()
}

/// 执行好友关系变更，并按结果清空活跃账号的共同好友计数缓存。
///
/// 不论变更返回成功还是失败都清空：远端可能已经改了好友关系、只是本地收尾
/// （如通知过期写库、批量分块后的后续校验）失败才返回 Err；多清一次的代价只是
/// 当前房间角标按 5 次/秒重新取一遍，漏清的代价是 15 分钟显示错误数字。
async fn run_friend_mutation_and_invalidate<T, F, Fut>(
    auth_scope: &RuntimeAuthScope,
    room_mutual_counts: &RoomMutualCountsRuntime,
    acting_user_id: Option<&vrcx_0_core::OwnerId>,
    mutation: F,
) -> T
where
    F: FnOnce() -> Fut,
    Fut: std::future::Future<Output = T>,
{
    let should_invalidate =
        friend_mutation_changes_active_mutual_counts(auth_scope, acting_user_id);
    let result = mutation().await;
    if should_invalidate {
        room_mutual_counts.invalidate_all();
    }
    result
}

#[cfg(test)]
mod tests {
    use std::collections::VecDeque;
    use std::pin::Pin;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};

    use vrcx_0_application::social::{
        RoomMutualCountsInput, RoomMutualCountsRuntime, RoomMutualCountsSource,
    };
    use vrcx_0_application_core::Error;
    use vrcx_0_core::OwnerId;

    use super::{friend_mutation_changes_active_mutual_counts, run_friend_mutation_and_invalidate};

    /// 按调用顺序弹出预设载荷的远端源，记录调用次数。
    struct ScriptedSource {
        responses: Mutex<VecDeque<(i32, String)>>,
        calls: AtomicUsize,
    }

    impl ScriptedSource {
        fn new(responses: Vec<(i32, String)>) -> Self {
            Self {
                responses: Mutex::new(responses.into_iter().collect()),
                calls: AtomicUsize::new(0),
            }
        }

        fn calls(&self) -> usize {
            self.calls.load(Ordering::SeqCst)
        }
    }

    impl RoomMutualCountsSource for ScriptedSource {
        fn mutual_counts<'a>(
            &'a self,
            _endpoint: &'a str,
            _user_id: &'a str,
        ) -> Pin<
            Box<
                dyn std::future::Future<Output = vrcx_0_application_core::Result<(i32, String)>>
                    + Send
                    + 'a,
            >,
        > {
            self.calls.fetch_add(1, Ordering::SeqCst);
            let next = self.responses.lock().unwrap().pop_front();
            Box::pin(std::future::ready(match next {
                Some(response) => Ok(response),
                None => Err(Error::Custom("script exhausted".into())),
            }))
        }
    }

    fn scope(active_user_id: &str) -> vrcx_0_application_core::RuntimeAuthScope {
        let scope = vrcx_0_application_core::RuntimeAuthScope::new();
        scope.set(active_user_id, "https://api.example.test/api/1/");
        scope
    }

    fn input(ids: &[&str]) -> RoomMutualCountsInput {
        RoomMutualCountsInput {
            user_ids: ids.iter().map(|id| id.to_string()).collect(),
        }
    }

    #[tokio::test]
    async fn failed_friend_mutation_still_clears_cached_mutual_counts() {
        let auth_scope = scope("usr_self");
        let runtime = RoomMutualCountsRuntime::new();
        let source = Arc::new(ScriptedSource::new(vec![
            (200, r#"{"friends":3,"groups":2}"#.into()),
            (200, r#"{"friends":5,"groups":1}"#.into()),
        ]));

        let first = runtime
            .get_room_mutual_counts(source.clone(), &auth_scope, input(&["usr_a"]))
            .await
            .unwrap();
        assert_eq!(first[0].friends, Some(3));
        assert_eq!(source.calls(), 1);

        // 远端已成功、本地收尾失败 → 整个变更返回 Err，缓存仍必须清空
        let result: vrcx_0_application_core::Result<()> =
            run_friend_mutation_and_invalidate(&auth_scope, &runtime, None, || async {
                Err(Error::Custom("local cleanup failed".into()))
            })
            .await;
        assert!(result.is_err());

        let second = runtime
            .get_room_mutual_counts(source.clone(), &auth_scope, input(&["usr_a"]))
            .await
            .unwrap();
        assert_eq!(second[0].friends, Some(5));
        assert_eq!(source.calls(), 2);
    }

    #[tokio::test]
    async fn acting_for_another_account_keeps_active_mutual_counts_cache() {
        let auth_scope = scope("usr_self");
        let runtime = RoomMutualCountsRuntime::new();
        let source = Arc::new(ScriptedSource::new(vec![
            (200, r#"{"friends":3,"groups":2}"#.into()),
            (200, r#"{"friends":5,"groups":1}"#.into()),
        ]));

        let first = runtime
            .get_room_mutual_counts(source.clone(), &auth_scope, input(&["usr_a"]))
            .await
            .unwrap();
        assert_eq!(first[0].friends, Some(3));

        // 副账号操作：不影响活跃账号的共同好友数，缓存保留
        let acting_other = OwnerId::new("usr_other");
        assert!(!friend_mutation_changes_active_mutual_counts(
            &auth_scope,
            Some(&acting_other)
        ));
        let outcome: vrcx_0_application_core::Result<()> = run_friend_mutation_and_invalidate(
            &auth_scope,
            &runtime,
            Some(&acting_other),
            || async { Ok(()) },
        )
        .await;
        assert!(outcome.is_ok());

        let cached = runtime
            .get_room_mutual_counts(source.clone(), &auth_scope, input(&["usr_a"]))
            .await
            .unwrap();
        assert_eq!(cached[0].friends, Some(3));
        assert_eq!(source.calls(), 1);

        // 动作身份就是活跃账号本身或是空值 → 按主会话处理，仍需清空
        let acting_self = OwnerId::new("usr_self");
        assert!(friend_mutation_changes_active_mutual_counts(
            &auth_scope,
            Some(&acting_self)
        ));
        let acting_empty = OwnerId::new("");
        assert!(friend_mutation_changes_active_mutual_counts(
            &auth_scope,
            Some(&acting_empty)
        ));
        let outcome: vrcx_0_application_core::Result<()> = run_friend_mutation_and_invalidate(
            &auth_scope,
            &runtime,
            Some(&acting_self),
            || async { Ok(()) },
        )
        .await;
        assert!(outcome.is_ok());

        let refreshed = runtime
            .get_room_mutual_counts(source.clone(), &auth_scope, input(&["usr_a"]))
            .await
            .unwrap();
        assert_eq!(refreshed[0].friends, Some(5));
        assert_eq!(source.calls(), 2);
    }
}
