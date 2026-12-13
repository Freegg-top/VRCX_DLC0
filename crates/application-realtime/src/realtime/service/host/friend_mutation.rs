use std::sync::Arc;

use serde_json::Value;
use vrcx_0_application_core::{Result, RuntimeVrchatAuthFailurePayload};
use vrcx_0_core::friends::FriendBaselineEntry;

use crate::realtime::friends::SyntheticFriendEvent;
use crate::realtime::{FriendProjection, RealtimeFriendApplyResult};

use super::fanout::FriendOutputApplyOutcome;
use super::state::{FriendLogMutation, FriendOwnerGuard, ScopedFriendLogMutation};
use super::RealtimeHostRuntime;
use vrcx_0_core::OwnerId;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SyntheticFriendEventOutcome {
    Applied,
    PersistFailed,
    MissingBaseline,
    TransportInactive,
    Ignored,
}

impl RealtimeHostRuntime {
    pub fn report_vrchat_auth_failure(&self, payload: RuntimeVrchatAuthFailurePayload) {
        self.deps
            .auth_scope
            .report_vrchat_auth_failure(&self.deps.event_bus, payload);
    }

    pub fn run_scoped_friend_log_removal<T>(
        &self,
        owner_user_id: &OwnerId,
        endpoint: &str,
        target_user_id: &str,
        mutation: impl FnOnce() -> Result<T>,
    ) -> Result<T> {
        self.run_friend_log_current_mutation_with_effect(
            mutation,
            Some(ScopedFriendLogMutation::new(
                owner_user_id,
                endpoint,
                FriendLogMutation::Remove {
                    user_id: target_user_id.trim().to_string(),
                },
            )),
        )
    }

    pub fn run_scoped_friend_log_upsert<T>(
        &self,
        owner_user_id: &OwnerId,
        endpoint: &str,
        entry: FriendBaselineEntry,
        mutation: impl FnOnce() -> Result<T>,
    ) -> Result<T> {
        self.run_friend_log_current_mutation_with_effect(
            mutation,
            Some(ScopedFriendLogMutation::new(
                owner_user_id,
                endpoint,
                FriendLogMutation::Upsert {
                    entry: Box::new(entry),
                },
            )),
        )
    }

    pub fn apply_synthetic_friend_delete(
        self: &Arc<Self>,
        expected_owner_user_id: &OwnerId,
        expected_endpoint: &str,
        target_user_id: &str,
        received_at: String,
    ) -> SyntheticFriendEventOutcome {
        let owner = self.lock_friend_owner();
        self.apply_synthetic_friend_event_with_owner(
            &owner,
            expected_owner_user_id,
            expected_endpoint,
            SyntheticFriendEvent::Delete {
                user_id: target_user_id.trim().to_string(),
            },
            received_at,
        )
    }

    pub fn apply_synthetic_trusted_friend_add(
        self: &Arc<Self>,
        expected_owner_user_id: &OwnerId,
        expected_endpoint: &str,
        target_user_id: &str,
        profile: Value,
        received_at: String,
    ) -> SyntheticFriendEventOutcome {
        let owner = self.lock_friend_owner();
        self.apply_synthetic_friend_event_with_owner(
            &owner,
            expected_owner_user_id,
            expected_endpoint,
            SyntheticFriendEvent::TrustedAdd {
                user_id: target_user_id.trim().to_string(),
                profile,
            },
            received_at,
        )
    }

    /// 兜底路径的实时名册补齐（`fallback_accept` 成功后调用）。
    ///
    /// 接受好友请求的兜底路径（通道未连接 / 没有基线 / 事件被忽略）只写了
    /// `{prefix}_friend_log_current`，正常路径那条 `realtimeFriendProjection`
    /// 没有发出，前端名册里不会出现这个新好友。这里补上同一份投影：
    /// - 内存里还留着该账号的名册 → 把好友并进名册，发带 patch 的投影
    ///   （与正常路径等价，前端零改动）；
    /// - 名册已随传输销毁 → 发一条只有 `friendLogChanged` 的投影（前端红点 /
    ///   名册重拉信号）；名册会在下一次基线同步时带上这个好友。
    ///
    /// 这里**不写库**：调用方已经用 `upsert_current_friend` 落过名册行与历史，
    /// 再走一遍 `apply_friend_output_owned` 会重复写历史。`friend_log_changed`
    /// 由调用方按持久层回报的 `history_count` 传入。
    pub fn emit_fallback_friend_added(
        self: &Arc<Self>,
        owner_user_id: &OwnerId,
        endpoint: &str,
        entry: &FriendBaselineEntry,
        friend_log_changed: bool,
    ) {
        let received_at = chrono::Utc::now().to_rfc3339();
        let profile = serde_json::to_value(&entry.record).unwrap_or(Value::Null);
        let mut projection = match self.friends.apply_scoped_synthetic_event(
            owner_user_id,
            endpoint,
            SyntheticFriendEvent::TrustedAdd {
                user_id: entry.record.id.clone(),
                profile,
            },
            &received_at,
        ) {
            RealtimeFriendApplyResult::Output(output) => {
                // 名册在内存里：friend_rev 已随这次 apply 推进，patch 带新 rev。
                output.projection
            }
            RealtimeFriendApplyResult::MissingBaseline | RealtimeFriendApplyResult::Ignored => {
                let (generation, baseline_revision) =
                    self.friends.roster_revision().unwrap_or((0, 0));
                FriendProjection::new(generation, baseline_revision)
                    .with_owner_user_id(owner_user_id.as_str())
            }
        };
        projection.friend_log_changed = friend_log_changed;
        self.emit_friend_projection(projection);
    }

    fn apply_synthetic_friend_event_with_owner(
        self: &Arc<Self>,
        owner: &FriendOwnerGuard<'_>,
        expected_owner_user_id: &OwnerId,
        expected_endpoint: &str,
        event: SyntheticFriendEvent,
        received_at: String,
    ) -> SyntheticFriendEventOutcome {
        if !self.is_transport_current() {
            self.friends.apply_scoped_synthetic_event(
                expected_owner_user_id,
                expected_endpoint,
                event,
                &received_at,
            );
            return SyntheticFriendEventOutcome::TransportInactive;
        }
        match self.friends.apply_scoped_synthetic_event(
            expected_owner_user_id,
            expected_endpoint,
            event,
            &received_at,
        ) {
            RealtimeFriendApplyResult::Output(output) => {
                match self.apply_friend_output_owned(owner, *output) {
                    FriendOutputApplyOutcome::Applied {
                        persistence_succeeded: true,
                    } => SyntheticFriendEventOutcome::Applied,
                    FriendOutputApplyOutcome::Applied {
                        persistence_succeeded: false,
                    }
                    | FriendOutputApplyOutcome::Stale => SyntheticFriendEventOutcome::PersistFailed,
                }
            }
            RealtimeFriendApplyResult::MissingBaseline => {
                SyntheticFriendEventOutcome::MissingBaseline
            }
            RealtimeFriendApplyResult::Ignored => SyntheticFriendEventOutcome::Ignored,
        }
    }

    fn is_transport_current(&self) -> bool {
        let Ok(state) = self.state.lock() else {
            return false;
        };
        state
            .connection
            .active_context
            .as_ref()
            .is_some_and(|active| {
                self.is_message_current_locked(
                    &state,
                    active.generation,
                    active.session_generation,
                    &active.session,
                )
            })
    }
}
