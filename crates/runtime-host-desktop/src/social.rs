use std::sync::Arc;

use vrcx_0_application::accounts::{acting_target, ActingAccountClient};
use vrcx_0_application::social::{
    self as application, AuthenticatedRuntimeOrchestrator, ModerationSyncDeps,
    ModerationSyncMutationInput, ModerationSyncMutationOutput, ModerationSyncRefreshInput,
    ModerationSyncRefreshOutput, ModerationSyncRuntime, NotificationActionOutcome,
    NotificationBoopDismissInput, NotificationBoopReplyInput, NotificationHideExpireInput,
    NotificationInstanceInviteInput, NotificationInviteResponseInput,
    NotificationRequestInviteAcceptInput, NotificationRespondInput, SocialBaselineRefreshOutput,
    SocialFriendMutationInput, SocialFriendMutationOutcome, SocialFriendRequestAcceptInput,
    SocialFriendRequestCancelInput, SocialFriendRequestNotificationAcceptOutput,
    SocialMutationDeps, SocialUnfriendBatchInput, SocialUnfriendBatchResult,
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

    /// 按 VRChat 官方好友序（`currentUser.friends` 的顺序）重编某个账号的好友序号。
    ///
    /// 动作身份：`actingUserId` 指向另一个已保存账号时用该账号的隔离客户端取
    /// `currentUser`，否则走主会话。只动目标账号自己的名册表。拿不到完整的官方
    /// 好友序整体报错，不做部分重编。
    pub async fn friend_numbers_repair(
        &self,
        acting_user_id: Option<vrcx_0_core::OwnerId>,
    ) -> Result<vrcx_0_application_realtime::FriendNumberRepairOutput> {
        let command = "app__friend_numbers_repair";
        self.diagnostics.record_command(
            command,
            RuntimeOperationStatus::Running,
            "Friend number repair started.",
        );
        let result = self.repair_friend_numbers(acting_user_id).await;
        match &result {
            Ok(output) => {
                self.diagnostics.record_command(
                    command,
                    RuntimeOperationStatus::Ok,
                    format!(
                        "total={} renumbered={} appended={} changed={} ordered={}",
                        output.total,
                        output.renumbered,
                        output.appended,
                        output.changed,
                        output.ordered_count
                    ),
                );
                self.sync.record(
                    "friends",
                    RuntimeOperationStatus::Ready,
                    format!(
                        "Friend numbers repaired: {} changed, {} appended.",
                        output.changed, output.appended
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
        Ok(result?)
    }

    async fn repair_friend_numbers(
        &self,
        acting_user_id: Option<vrcx_0_core::OwnerId>,
    ) -> Result<vrcx_0_application_realtime::FriendNumberRepairOutput> {
        let scope = self.auth_scope.snapshot();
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
        let (owner, endpoint, send) = match acting {
            Some((owner, endpoint, send)) => (owner, endpoint, Some(send)),
            // 主会话：用当前会话的账号与端点（与好友名册基线一致）。
            None => (
                vrcx_0_core::OwnerId::new(scope.current_user_id.clone()),
                scope.endpoint.clone(),
                None,
            ),
        };
        if owner.is_empty() {
            return Err(vrcx_0_application_core::Error::Custom(
                "Friend number repair requires an authenticated account.".into(),
            )
            .into());
        }
        vrcx_0_application_realtime::repair_friend_numbers(
            &self.authenticated.social_baseline_deps(),
            owner.as_str(),
            &endpoint,
            send,
        )
        .await
        .map_err(Into::into)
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
        let result = application::unfriend(self.mutation_deps(), input).await;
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
        let result = application::unfriend_selection(self.mutation_deps(), input).await;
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
        let result =
            application::accept_friend_request_notification(self.mutation_deps(), input).await;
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
