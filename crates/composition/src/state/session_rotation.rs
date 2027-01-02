//! 内部会话轮换 + 无会话优雅降级（多账号最终形态）。
//!
//! 内部会话是纯技术管道：为实时主通道 / 后台 tick 提供凭据，不绑定账号、
//! 可轮换、可为空。所有账号平级：每个账号的「在线」开关是 configs
//! `accountRealtime_<userId>`（键缺失 = 默认在线），内部会话由其中一个
//! 在线账号提供，其余在线账号走第二实时通道。
//!
//! 轮换状态机（关闭正在提供会话的账号时触发）：
//!
//! ```text
//! disabled(active) ──> 候选 = 按账号 order 的下一个在线账号
//!    ├─ 有候选 ──> 静默认证（保存的 cookies / 密码）
//!    │              ├─ 成功 ──> start_authenticated_runtime_session（auth_scope 换代）
//!    │              └─ 失败 ──> 链式尝试下一个候选
//!    ├─ 全部失败 / 没有候选 ──> 结束内部会话（auth_scope 置空，主通道停止）
//!    └─ 轮换期间会话被登录/登出替换 ──> 放弃（Superseded）
//! ```
//!
//! 置空后应用继续运行：`BackendRuntimePhase::Running` + `SignedOut`，
//! 读路径（feed / 名册 / 账号概览）继续按 owner 分表返回历史数据；
//! 写路径返回结构化的 [`crate::Error::NoActiveSession`]。
//!
//! 账号 order 取前端持久化的 configs `accountOrder`（JSON 数组）；缺失 /
//! 未知账号按 saved credentials 快照顺序补齐。

use std::collections::HashSet;

use futures_util::future::BoxFuture;
use serde_json::Value;
use vrcx_0_application::accounts::{account_realtime_enabled, RuntimeSessionState};
use vrcx_0_application::auth::{
    saved_credential_session_data, AuthenticatedRuntimeSession, NonInteractiveAuthError,
};
use vrcx_0_application_core::{
    BackendRuntimePhase, BackendRuntimeSnapshot, BackendRuntimeTelemetryKind,
};

use crate::Result;

use super::RuntimeHostState;

/// 账号 order 的 configs 键（前端账号注册表持久化，JSON 字符串数组）。
pub const ACCOUNT_ORDER_CONFIG_KEY: &str = "accountOrder";

/// 单次轮换的终态（仅用于日志 / 测试；命令层不把它暴露给前端）。
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum InternalSessionRotationOutcome {
    /// 被关闭的账号不是当前内部会话提供者，无需轮换。
    NotRequired,
    /// 已把内部会话切换到另一个在线账号。
    Rotated { user_id: String },
    /// 没有可用候选 / 候选全部认证失败：内部会话置空。
    Emptied { reason: String },
    /// 轮换期间会话已被其他操作（登录 / 登出）替换，放弃本次轮换。
    Superseded,
    /// 读取候选（saved credentials / configs）失败：保留现状，避免误杀会话。
    Failed { reason: String },
}

/// 候选链的认证结果。
enum CandidateAuthentication {
    Authenticated(AuthenticatedRuntimeSession),
    Exhausted { last_error: Option<String> },
}

/// 按账号 order 计算「在线且需要参与内部会话」的候选顺序。
///
/// - `account_order` 中已知、在线且不是 `exclude` 的账号排在最前；
/// - 其余已保存账号按快照顺序补齐（去重）；
/// - 空串 / 重复 / 未知账号忽略。
pub(super) fn ordered_online_account_candidates(
    saved_user_ids: &[String],
    account_order: &[String],
    mut is_online: impl FnMut(&str) -> bool,
    exclude: &str,
) -> Vec<String> {
    let exclude = exclude.trim();
    let saved = saved_user_ids
        .iter()
        .map(|user_id| user_id.trim())
        .filter(|user_id| !user_id.is_empty())
        .collect::<HashSet<_>>();
    let mut seen = HashSet::new();
    let mut ordered = Vec::new();
    let push = |user_id: &str,
                seen: &mut HashSet<String>,
                ordered: &mut Vec<String>,
                is_online: &mut dyn FnMut(&str) -> bool| {
        if user_id == exclude
            || vrcx_0_core::is_demo_account(user_id)
            || !saved.contains(user_id)
            || !is_online(user_id)
        {
            return;
        }
        if seen.insert(user_id.to_string()) {
            ordered.push(user_id.to_string());
        }
    };
    for user_id in account_order {
        push(user_id.trim(), &mut seen, &mut ordered, &mut is_online);
    }
    for user_id in saved_user_ids {
        push(user_id.trim(), &mut seen, &mut ordered, &mut is_online);
    }
    ordered
}

/// 链式认证：按顺序尝试候选，第一个成功即返回；全部失败返回最后一个错误。
///
/// 抽成独立函数便于单元测试「凭据过期 → 链式下一个」的回归路径。
async fn authenticate_first_candidate<'a, F>(
    candidates: &[String],
    mut authenticate: F,
) -> CandidateAuthentication
where
    F: FnMut(
        String,
    ) -> BoxFuture<
        'a,
        std::result::Result<AuthenticatedRuntimeSession, NonInteractiveAuthError>,
    >,
{
    let mut last_error = None;
    for candidate in candidates {
        match authenticate(candidate.clone()).await {
            Ok(session) => return CandidateAuthentication::Authenticated(session),
            Err(error) => {
                // 凭据过期 / 交互要求 / 网络失败：记录后继续尝试下一个候选。
                tracing::warn!(
                    user_id = %candidate,
                    error = ?error,
                    "internal session candidate authentication failed; trying the next online account"
                );
                last_error = Some(format!("{error:?}"));
            }
        }
    }
    CandidateAuthentication::Exhausted { last_error }
}

impl RuntimeHostState {
    /// 内部会话的 auth scope 快照（auth_scope 是内部会话的真值）。
    pub fn auth_scope_snapshot(&self) -> vrcx_0_application_core::RuntimeAuthScopeSnapshot {
        self.runtime_context.auth_scope.snapshot()
    }

    /// 在线账号 id（按账号 order）；无会话 / 首次使用时也照样返回。
    pub fn online_account_ids(&self) -> Result<Vec<String>> {
        let saved_user_ids = self.saved_credential_user_ids()?;
        Ok(ordered_online_account_candidates(
            &saved_user_ids,
            &self.account_order_ids(),
            |user_id| self.is_account_online(user_id),
            "",
        ))
    }

    /// 内部会话状态（`app__runtime_session_state`）：
    /// 谁在提供会话 / 哪些账号在线。
    pub fn runtime_session_state(&self) -> Result<RuntimeSessionState> {
        let active_account_user_id = self
            .authenticated_session_projection()
            .session
            .map(|session| session.user_id.trim().to_string())
            .filter(|user_id| !user_id.is_empty());
        Ok(RuntimeSessionState {
            active_account_user_id,
            online_account_ids: self.online_account_ids()?,
        })
    }

    /// 关闭某个账号的在线开关后调用：如果它是内部会话提供者，就轮换到
    /// 下一个在线账号；没有候选 / 全部失败则把会话置空。
    ///
    /// 这是用户显式发起的离线写操作：拿不到轮换锁时必须排队等待，不能像
    /// 只读路径那样直接跳过——否则「短时间内连续关闭两个账号」时后到的
    /// 离线会被丢弃，内部会话会错误地停在已离线的账号上。
    pub(super) async fn rotate_internal_session_after_account_offline(
        &self,
        disabled_user_id: &str,
    ) -> InternalSessionRotationOutcome {
        let disabled_user_id = disabled_user_id.trim();
        if disabled_user_id.is_empty() {
            return InternalSessionRotationOutcome::NotRequired;
        }
        // 先观察一次（只用于区分「本来就不是提供者」和「等待期间被替换」），
        // 不在这里早退：并发的轮换正在认证时，后到的离线写操作必须等它
        // 结束，再按最新作用域重新判断。
        let observed = self.auth_scope_snapshot();
        let _guard = self.session_rotation.lock().await;
        // 拿到锁后重新确认目标会话没有变化。
        let expected = self.auth_scope_snapshot();
        if !expected.active || expected.current_user_id != disabled_user_id {
            // 被关闭的账号在等待期间丢掉了提供者身份（或其他轮换已先完成）。
            return if observed.active && observed.current_user_id == disabled_user_id {
                InternalSessionRotationOutcome::Superseded
            } else {
                InternalSessionRotationOutcome::NotRequired
            };
        }

        let candidates = match self.online_account_candidates(disabled_user_id) {
            Ok(candidates) => candidates,
            Err(error) => {
                tracing::warn!(
                    error = %error,
                    "failed to read internal session rotation candidates; keeping the current session"
                );
                return InternalSessionRotationOutcome::Failed {
                    reason: error.to_string(),
                };
            }
        };

        // 逐候选：先查在线（跳过已关）→ 静默认证 → 再查在线 → 代际复查
        // → 安装。认证期间用户可能把候选也设为离线，绝不能把已离线的账号
        // 安装成内部会话；凭据过期等失败继续尝试下一个在线账号。
        let mut last_error: Option<String> = None;
        for candidate in &candidates {
            if !self.is_account_online(candidate) {
                tracing::info!(
                    user_id = %candidate,
                    "internal session candidate is offline; skipping it"
                );
                continue;
            }
            let session = match self.authenticate_online_candidate(candidate).await {
                Ok(session) => session,
                Err(error) => {
                    tracing::warn!(
                        user_id = %candidate,
                        error = ?error,
                        "internal session candidate authentication failed; trying the next online account"
                    );
                    last_error = Some(format!("{error:?}"));
                    continue;
                }
            };
            // 认证完成时账号可能已被用户关闭：以最新开关为准，跳过它。
            if !self.is_account_online(&session.user_id) {
                tracing::info!(
                    user_id = %session.user_id,
                    "internal session candidate went offline while authenticating; trying the next online account"
                );
                last_error = Some(format!(
                    "account {} went offline during silent authentication",
                    session.user_id
                ));
                continue;
            }
            // 认证期间可能有用户手动登录 / 登出：只有目标会话没变才安装。
            if !self.auth_scope_snapshot().generation_matches(&expected) {
                return InternalSessionRotationOutcome::Superseded;
            }
            let user_id = session.user_id.clone();
            return match self.start_authenticated_runtime_session(session) {
                Ok(_) => InternalSessionRotationOutcome::Rotated { user_id },
                Err(error) => {
                    let reason = format!("failed to install the rotated internal session: {error}");
                    tracing::warn!(error = %error, user_id = %user_id, "internal session rotation install failed");
                    self.end_internal_session(&reason);
                    InternalSessionRotationOutcome::Emptied { reason }
                }
            };
        }

        // 候选链耗尽（没有剩余在线账号 / 全部认证失败 / 认证期间下线）：空壳。
        if !self.auth_scope_snapshot().generation_matches(&expected) {
            return InternalSessionRotationOutcome::Superseded;
        }
        let reason = last_error.map_or_else(
            || "no online account remains to provide the internal session".to_string(),
            |error| format!("no online account could provide the internal session: {error}"),
        );
        self.end_internal_session(&reason);
        InternalSessionRotationOutcome::Emptied { reason }
    }

    /// 没有内部会话时（首次使用 / 全部下线后重新开启某个账号），
    /// 尝试把一个在线账号提升为内部会话提供者。
    ///
    /// `preferred` 优先（用户刚打开开关的账号），失败后按账号 order 链式尝试。
    pub(super) async fn ensure_internal_session_for_online_accounts(
        &self,
        preferred: Option<&str>,
    ) {
        if self.auth_scope_snapshot().active {
            return;
        }
        let Ok(_guard) = self.session_rotation.try_lock() else {
            return;
        };
        if self.auth_scope_snapshot().active {
            return;
        }
        let candidates = match self.online_account_candidates_with_preferred(preferred) {
            Ok(candidates) => candidates,
            Err(error) => {
                tracing::warn!(error = %error, "failed to read online account candidates");
                return;
            }
        };
        if candidates.is_empty() {
            return;
        }
        match authenticate_first_candidate(&candidates, |candidate| {
            Box::pin(async move { self.authenticate_online_candidate(&candidate).await })
        })
        .await
        {
            CandidateAuthentication::Authenticated(session) => {
                if self.auth_scope_snapshot().active {
                    // 认证期间已经有会话了（用户手动登录）：不抢占。
                    return;
                }
                if let Err(error) = self.start_authenticated_runtime_session(session) {
                    tracing::warn!(
                        error = %error,
                        "failed to promote an online account into the internal session"
                    );
                }
            }
            CandidateAuthentication::Exhausted { last_error } => {
                tracing::warn!(
                    last_error = ?last_error,
                    "no online account could be promoted into the internal session; staying in the empty state"
                );
            }
        }
    }

    /// 启动链静默恢复：按账号 order 逐个静默认证在线账号。
    ///
    /// - `Ok(None)`：没有在线账号（首次使用 / 全部下线）→ 调用方初始化空壳；
    /// - `Ok(Some(Ok(session)))`：第一个可用账号；
    /// - `Ok(Some(Err(error)))`：在线账号全部认证失败（保留原始错误类别）；
    /// - `Err(error)`：读取 saved credentials / configs 失败。
    #[allow(clippy::type_complexity)]
    pub(super) async fn authenticate_first_online_account(
        &self,
    ) -> Result<Option<std::result::Result<AuthenticatedRuntimeSession, NonInteractiveAuthError>>>
    {
        // 上次是示例账号时保持无会话空壳：由前端的启动自动登录分支直接进入
        // 示例会话，后台不尝试用真实凭据登录其他账号。
        let saved =
            vrcx_0_application::auth::saved_snapshot(self.runtime_context.auth_credentials())?;
        if saved
            .last_user_logged_in
            .as_deref()
            .is_some_and(vrcx_0_core::is_demo_account)
        {
            tracing::info!(
                "startup background auth skipped because the last account is the demo account"
            );
            return Ok(None);
        }
        let candidates = self.online_account_candidates("")?;
        if candidates.is_empty() {
            return Ok(None);
        }
        let outcome = authenticate_first_candidate(&candidates, |candidate| {
            Box::pin(async move { self.authenticate_online_candidate(&candidate).await })
        })
        .await;
        Ok(Some(match outcome {
            CandidateAuthentication::Authenticated(session) => Ok(session),
            CandidateAuthentication::Exhausted { last_error } => {
                Err(NonInteractiveAuthError::Failed(last_error.unwrap_or_else(
                    || "No online account could be authenticated.".into(),
                )))
            }
        }))
    }

    /// 初始化「无会话空壳」：服务继续运行，auth 状态为 SignedOut。
    ///
    /// 不阻塞启动、不 panic；前端据 `authenticatedSessionProjection = None`
    /// 进入空状态。
    pub(super) fn start_empty_runtime_session(&self, reason: &str) -> BackendRuntimeSnapshot {
        // 首次启动时通常已经是空的；只有存在残留会话时才走完整清理。
        if self.auth_scope_snapshot().active
            || self.authenticated_session_projection().session.is_some()
        {
            self.clear_backend_authenticated_session(reason);
        }
        self.mark_runtime_running_without_session(reason)
    }

    async fn authenticate_online_candidate(
        &self,
        user_id: &str,
    ) -> std::result::Result<AuthenticatedRuntimeSession, NonInteractiveAuthError> {
        if vrcx_0_core::is_demo_account(user_id) {
            return Err(NonInteractiveAuthError::Failed(
                "The demo account does not use VRChat credentials.".into(),
            ));
        }
        // 测试专用：用可控 Future 替换真实静默认证，模拟认证期间的并发操作。
        #[cfg(test)]
        let authenticate_override = self
            .authenticate_candidate_override
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone();
        #[cfg(test)]
        if let Some(authenticate) = authenticate_override {
            return authenticate(user_id.to_string()).await;
        }
        let endpoint =
            saved_credential_session_data(self.runtime_context.auth_credentials(), user_id)
                .ok()
                .flatten()
                .map(|data| data.endpoint)
                .unwrap_or_default();
        self.authenticate_non_interactive_for_saved_user(user_id, &endpoint)
            .await
    }

    fn online_account_candidates(&self, exclude: &str) -> Result<Vec<String>> {
        let saved_user_ids = self.saved_credential_user_ids()?;
        Ok(ordered_online_account_candidates(
            &saved_user_ids,
            &self.account_order_ids(),
            |user_id| self.is_account_online(user_id),
            exclude,
        ))
    }

    fn online_account_candidates_with_preferred(
        &self,
        preferred: Option<&str>,
    ) -> Result<Vec<String>> {
        let mut candidates = self.online_account_candidates("")?;
        let Some(preferred) = preferred
            .map(str::trim)
            .filter(|user_id| !user_id.is_empty())
        else {
            return Ok(candidates);
        };
        let Some(index) = candidates.iter().position(|user_id| user_id == preferred) else {
            return Ok(candidates);
        };
        if index > 0 {
            let preferred = candidates.remove(index);
            candidates.insert(0, preferred);
        }
        Ok(candidates)
    }

    fn saved_credential_user_ids(&self) -> Result<Vec<String>> {
        let snapshot =
            vrcx_0_application::auth::saved_snapshot(self.runtime_context.auth_credentials())?;
        Ok(snapshot
            .saved_credentials_list
            .iter()
            .map(|credential| credential.user.id.trim().to_string())
            .filter(|user_id| !user_id.is_empty())
            .collect())
    }

    fn account_order_ids(&self) -> Vec<String> {
        let value = self
            .runtime_context
            .config_store()
            .get_json(ACCOUNT_ORDER_CONFIG_KEY, Value::Array(Vec::new()))
            .unwrap_or(Value::Array(Vec::new()));
        value
            .as_array()
            .map(|items| {
                items
                    .iter()
                    .filter_map(Value::as_str)
                    .map(str::trim)
                    .filter(|user_id| !user_id.is_empty())
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default()
    }

    /// 该账号的「在线」开关是否为 true（键缺失 = 默认在线）。
    pub(super) fn is_account_online(&self, user_id: &str) -> bool {
        match account_realtime_enabled(self.runtime_context.config_store().as_ref(), user_id) {
            Ok(enabled) => enabled,
            Err(error) => {
                tracing::warn!(
                    error = %error,
                    user_id = %user_id,
                    "failed to read the account online switch; treating it as offline"
                );
                false
            }
        }
    }

    /// 「无在线账号 ⇒ 内部会话为空」的最终对账（幂等兜底）。
    ///
    /// 与轮换共用同一把锁：先等正在进行的轮换结束，再做最终判定，避免
    /// 「轮换刚把离线账号装回会话」这类残余窗口。读取失败时保留现状。
    pub(super) async fn reconcile_internal_session_after_account_offline(&self, reason: &str) {
        let _guard = self.session_rotation.lock().await;
        if !self.auth_scope_snapshot().active {
            return;
        }
        match self.online_account_ids() {
            Ok(online) if online.is_empty() => {
                tracing::info!(reason, "no account is online; ending the internal session");
                self.end_internal_session(reason);
            }
            Ok(_) => {}
            Err(error) => {
                tracing::warn!(
                    error = %error,
                    "failed to reconcile the internal session after an account went offline"
                );
            }
        }
    }

    /// 结束内部会话（只终止技术管道）：
    /// - auth_scope / 会话投影 / 主 WS / 后台 tick 的会话上下文清空；
    /// - saved credentials、`lastUserLoggedIn`、前端持久数据保持不变；
    /// - 全局 cookie jar 清空，避免后续 REST 落到失败候选的凭据上；
    /// - 后端保持 Running（应用继续运行，只是没有新数据）。
    fn end_internal_session(&self, reason: &str) {
        self.runtime_context.auth_cookies.clear_everywhere();
        self.runtime_context.auth_cookies.save();
        self.clear_backend_authenticated_session(reason);
        self.mark_runtime_running_without_session(reason);
    }

    /// 结束示例会话：同样清空认证作用域与会话投影，但不触碰全局 cookie jar，
    /// 避免影响其他真实账号的持久化数据。
    pub(super) fn end_demo_session(&self, reason: &str) {
        self.clear_backend_authenticated_session(reason);
        self.mark_runtime_running_without_session(reason);
    }

    fn mark_runtime_running_without_session(&self, reason: &str) -> BackendRuntimeSnapshot {
        // 无会话空壳：auth 状态固定为 SignedOut（即使启动链刚刚走过
        // Authenticating，也不能让快照停在「正在认证」）。
        self.backend_runtime.clear_authentication();
        let snapshot = self.backend_runtime.set_phase(BackendRuntimePhase::Running);
        self.emit_backend_runtime_telemetry_snapshot(
            BackendRuntimeTelemetryKind::AuthCleared,
            reason,
            snapshot.clone(),
        );
        self.start_social_maintenance_loops();
        self.start_profile_maintenance_loops();
        snapshot
    }
}

#[cfg(test)]
mod tests {
    use super::{
        ordered_online_account_candidates, CandidateAuthentication, InternalSessionRotationOutcome,
    };
    use std::sync::{Arc, Mutex};

    use vrcx_0_application::auth::{AuthenticatedRuntimeSession, NonInteractiveAuthError};

    fn ids(values: &[&str]) -> Vec<String> {
        values.iter().map(|value| value.to_string()).collect()
    }

    #[test]
    fn candidates_follow_the_account_order_then_the_saved_snapshot() {
        let saved = ids(&["usr_a", "usr_b", "usr_c", "usr_d"]);
        let order = ids(&["usr_c", "usr_unknown", "usr_a"]);

        // d 下线（键为 false），unknown 不在已保存列表里。
        let candidates =
            ordered_online_account_candidates(&saved, &order, |user_id| user_id != "usr_d", "");

        assert_eq!(candidates, ids(&["usr_c", "usr_a", "usr_b"]));
    }

    #[test]
    fn candidates_exclude_the_disabled_account_and_are_deduplicated() {
        let saved = std::vec!["usr_a".to_string(), "usr_b".to_string()];
        let order = std::vec!["usr_b".to_string(), "usr_b".to_string()];

        let candidates = ordered_online_account_candidates(&saved, &order, |_| true, "usr_a");

        assert_eq!(candidates, ids(&["usr_b"]));
    }

    #[test]
    fn an_empty_online_set_produces_no_candidates() {
        let saved = ids(&["usr_a", "usr_b"]);

        let candidates = ordered_online_account_candidates(&saved, &[], |_| false, "");

        assert!(candidates.is_empty());
    }

    #[test]
    fn rotation_outcome_is_explicit_about_degradation() {
        // 纯枚举的契约自检：置空态必须带原因，方便日志定位。
        let emptied = InternalSessionRotationOutcome::Emptied {
            reason: "no online account".into(),
        };
        assert!(matches!(
            emptied,
            InternalSessionRotationOutcome::Emptied { .. }
        ));
    }

    fn session(user_id: &str) -> AuthenticatedRuntimeSession {
        AuthenticatedRuntimeSession::from_user(
            serde_json::json!({ "id": user_id, "displayName": user_id }),
            "https://api.vrchat.cloud/api/1".into(),
            "wss://pipeline.vrchat.cloud".into(),
        )
    }

    #[tokio::test]
    async fn chain_falls_through_expired_credentials_to_the_next_candidate() {
        let attempted = Arc::new(Mutex::new(Vec::new()));
        let candidates = ids(&["usr_b", "usr_c"]);

        let outcome = super::authenticate_first_candidate(&candidates, |candidate| {
            let attempted = Arc::clone(&attempted);
            Box::pin(async move {
                attempted
                    .lock()
                    .unwrap_or_else(|error| error.into_inner())
                    .push(candidate.clone());
                if candidate == "usr_b" {
                    // 候选凭据过期：链式继续尝试下一个在线账号。
                    Err(NonInteractiveAuthError::SessionInvalidated {
                        user_id: candidate,
                        reason: "expired".into(),
                        status_code: Some(401),
                    })
                } else {
                    Ok(session(&candidate))
                }
            })
        })
        .await;

        assert!(matches!(
            outcome,
            CandidateAuthentication::Authenticated(session) if session.user_id == "usr_c"
        ));
        assert_eq!(
            *attempted.lock().unwrap(),
            ids(&["usr_b", "usr_c"]),
            "expired credentials must not stop the chain"
        );
    }

    #[tokio::test]
    async fn chain_reports_exhaustion_when_every_candidate_fails() {
        let candidates = ids(&["usr_b", "usr_c"]);

        let outcome = super::authenticate_first_candidate(&candidates, |candidate| {
            Box::pin(async move {
                Err(NonInteractiveAuthError::SessionInvalidated {
                    user_id: candidate,
                    reason: "expired".into(),
                    status_code: Some(401),
                })
            })
        })
        .await;

        assert!(matches!(
            outcome,
            CandidateAuthentication::Exhausted {
                last_error: Some(_)
            }
        ));
    }

    #[test]
    fn online_switch_missing_defaults_to_online() {
        // 纯函数层只关心「是否在线」由调用方判定；这里用默认在线的判定
        // 验证键缺失时的候选集合与账号 order 一致。
        let saved = ids(&["usr_a", "usr_b"]);
        let order = ids(&["usr_b", "usr_a"]);

        let candidates = ordered_online_account_candidates(&saved, &order, |_| true, "");

        assert_eq!(candidates, ids(&["usr_b", "usr_a"]));
    }

    // ── 真实 RuntimeHostState 的定向集成测试 ───────────────────────────
    // Headless 数据档不需要桌面扩展，可以用临时目录直接构造完整运行时。

    struct TestDir {
        path: std::path::PathBuf,
    }

    impl TestDir {
        fn new(name: &str) -> Self {
            let nonce = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let path = std::env::temp_dir().join(format!(
                "vrcx-0-session-rotation-{name}-{}-{nonce}",
                std::process::id()
            ));
            std::fs::create_dir_all(&path).unwrap();
            Self { path }
        }
    }

    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.path);
        }
    }

    fn headless_state(dir: &TestDir) -> crate::RuntimeHostState {
        use vrcx_0_platform::app_paths::{AppDataDirResolution, AppDataDirSource};

        let app_data = dir.path.join("app-data");
        std::fs::create_dir_all(&app_data).unwrap();
        crate::RuntimeHostState::new(crate::RuntimeHostOptions {
            realtime_origin: "http://localhost:9000".into(),
            launched_from_autostart: false,
            app_data_dir: AppDataDirResolution {
                current_dir: app_data.clone(),
                default_dir: app_data.clone(),
                persisted_dir: None,
                cli_dir: Some(app_data),
                source: AppDataDirSource::Cli,
            },
            app_version: "0.0.0-test".into(),
            profile: crate::RuntimeHostProfile::HeadlessData,
            database_maintenance_cache_dir: None,
            task_executor: None,
        })
        .expect("headless runtime state")
    }

    fn seed_saved_credentials(state: &crate::RuntimeHostState, user_ids: &[&str]) {
        let credentials = user_ids
            .iter()
            .map(|user_id| {
                (
                    user_id.to_string(),
                    serde_json::json!({
                        "user": { "id": user_id, "displayName": user_id, "username": user_id },
                        "loginParams": {
                            "username": user_id,
                            "endpoint": "https://api.vrchat.cloud/api/1",
                            "websocket": "wss://pipeline.vrchat.cloud"
                        }
                    }),
                )
            })
            .collect::<serde_json::Map<_, _>>();
        state
            .runtime_context
            .config_store()
            .set_string(
                "savedCredentials",
                &serde_json::to_string(&credentials).unwrap(),
            )
            .unwrap();
    }

    #[tokio::test]
    async fn headless_startup_without_online_accounts_initializes_an_empty_shell() {
        let dir = TestDir::new("empty-shell");
        let state = headless_state(&dir);

        let snapshot = state
            .start_headless_backend_runtime(None)
            .await
            .expect("startup must not block when no account is online");

        assert_eq!(
            snapshot.phase,
            vrcx_0_application_core::BackendRuntimePhase::Running
        );
        assert_eq!(
            snapshot.auth_status,
            vrcx_0_application_core::BackendRuntimeAuthStatus::SignedOut
        );
        assert!(!state.auth_scope_snapshot().active);
        assert!(state.authenticated_session_projection().session.is_none());
        let session_state = state.runtime_session_state().expect("session state");
        assert_eq!(session_state.active_account_user_id, None);
        assert!(session_state.online_account_ids.is_empty());
    }

    #[tokio::test]
    async fn auto_login_for_an_offline_account_does_not_resurrect_it() {
        let dir = TestDir::new("auto-login-offline");
        let state = headless_state(&dir);
        seed_saved_credentials(&state, &["usr_a"]);
        state
            .runtime_context
            .config_store()
            .set_bool("accountRealtime_usr_a", false)
            .unwrap();

        let outcome = state
            .start_auto_login(vrcx_0_application::auth::AutoLoginStartInput {
                user_id: "usr_a".into(),
            })
            .await
            .expect("auto-login must degrade instead of failing");

        assert!(
            matches!(
                outcome,
                vrcx_0_application::auth::AutoLoginOutcome::Session(
                    vrcx_0_application::auth::LoginSessionState::Cancelled
                )
            ),
            "an offline account must not be automatically restored"
        );
        assert!(!state.auth_scope_snapshot().active);
    }

    #[tokio::test]
    async fn rotation_without_online_candidates_empties_the_session_without_touching_credentials() {
        let dir = TestDir::new("rotation-empty");
        let state = headless_state(&dir);
        seed_saved_credentials(&state, &["usr_a", "usr_b"]);
        // usr_a 是内部会话提供者（被关闭）；usr_b 已经显式下线。
        state
            .runtime_context
            .config_store()
            .set_bool("accountRealtime_usr_b", false)
            .unwrap();
        state
            .runtime_context
            .config_store()
            .set_string("accountOrder", r#"["usr_a","usr_b"]"#)
            .unwrap();
        state
            .runtime_context
            .auth_scope
            .set("usr_a", "https://api.vrchat.cloud/api/1");

        let outcome = state
            .rotate_internal_session_after_account_offline("usr_a")
            .await;

        assert!(
            matches!(
                outcome,
                super::InternalSessionRotationOutcome::Emptied { .. }
            ),
            "unexpected rotation outcome: {outcome:?}"
        );
        assert!(!state.auth_scope_snapshot().active);
        assert!(state.authenticated_session_projection().session.is_none());
        // 应用继续运行：空壳仍是 Running / SignedOut。
        let snapshot = state.snapshot_backend_runtime();
        assert_eq!(
            snapshot.phase,
            vrcx_0_application_core::BackendRuntimePhase::Running
        );
        assert_eq!(
            snapshot.auth_status,
            vrcx_0_application_core::BackendRuntimeAuthStatus::SignedOut
        );
        // 凭据与 lastUserLoggedIn 都不受影响（只结束技术会话）。
        let saved =
            vrcx_0_application::auth::saved_snapshot(state.runtime_context.auth_credentials())
                .expect("saved credentials");
        assert_eq!(saved.saved_credentials_list.len(), 2);
        let session_state = state.runtime_session_state().expect("session state");
        assert_eq!(session_state.active_account_user_id, None);
        assert_eq!(session_state.online_account_ids, ids(&["usr_a"]));
    }

    #[tokio::test]
    async fn disabling_a_non_session_account_does_not_rotate() {
        let dir = TestDir::new("rotation-not-required");
        let state = headless_state(&dir);
        seed_saved_credentials(&state, &["usr_a", "usr_b"]);
        state
            .runtime_context
            .auth_scope
            .set("usr_a", "https://api.vrchat.cloud/api/1");

        let outcome = state
            .rotate_internal_session_after_account_offline("usr_b")
            .await;

        assert!(matches!(
            outcome,
            super::InternalSessionRotationOutcome::NotRequired
        ));
        let scope = state.auth_scope_snapshot();
        assert!(scope.active);
        assert_eq!(scope.current_user_id, "usr_a");
    }

    /// 回归：A 离线、B 的静默认证挂起期间 B 也被关闭。
    ///
    /// 认证成功后必须复查在线开关，不能把已离线的 B 安装成内部会话；
    /// 最终必须回到空壳（Running / SignedOut）。
    #[tokio::test]
    async fn account_going_offline_during_authentication_empties_the_internal_session() {
        let dir = TestDir::new("offline-during-auth");
        let state = headless_state(&dir);
        seed_saved_credentials(&state, &["usr_a", "usr_b"]);
        // 用户先把 A 设为离线（A 是内部会话提供者），触发轮换。
        state
            .runtime_context
            .config_store()
            .set_bool("accountRealtime_usr_a", false)
            .unwrap();
        state
            .runtime_context
            .config_store()
            .set_string("accountOrder", r#"["usr_a","usr_b"]"#)
            .unwrap();
        state
            .runtime_context
            .auth_scope
            .set("usr_a", "https://api.vrchat.cloud/api/1");

        // B 的静默认证挂起在可控 Future 上：测试放行前不会返回。
        let auth_started = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let release_auth = Arc::new(tokio::sync::Notify::new());
        {
            let auth_started = Arc::clone(&auth_started);
            let release_auth = Arc::clone(&release_auth);
            *state
                .authenticate_candidate_override
                .lock()
                .unwrap_or_else(|error| error.into_inner()) =
                Some(Arc::new(move |user_id: String| {
                    let auth_started = Arc::clone(&auth_started);
                    let release_auth = Arc::clone(&release_auth);
                    Box::pin(async move {
                        auth_started.store(true, std::sync::atomic::Ordering::Release);
                        release_auth.notified().await;
                        Ok(session(&user_id))
                    })
                }));
        }

        let rotation = state.rotate_internal_session_after_account_offline("usr_a");
        // 认证挂起期间用户把 B 也设为离线：这次调用必须排队等轮换锁，
        // 不能被 NotRequired / Busy 丢弃。
        let disable_b = async {
            while !auth_started.load(std::sync::atomic::Ordering::Acquire) {
                tokio::task::yield_now().await;
            }
            state.set_account_realtime_enabled("usr_b", false).await
        };
        // 开关写入后放行认证：认证成功但 B 已离线，不能安装成会话。
        let release = async {
            while state.is_account_online("usr_b") {
                tokio::task::yield_now().await;
            }
            release_auth.notify_one();
        };
        let (outcome, disable_result, ()) = tokio::join!(rotation, disable_b, release);

        assert!(
            matches!(
                outcome,
                super::InternalSessionRotationOutcome::Emptied { .. }
            ),
            "unexpected rotation outcome: {outcome:?}"
        );
        let settings = disable_result.expect("disabling the account must succeed");
        assert!(!settings.enabled);
        // 最终空壳：Running / SignedOut，无会话、无在线账号。
        assert!(!state.auth_scope_snapshot().active);
        assert!(state.authenticated_session_projection().session.is_none());
        let snapshot = state.snapshot_backend_runtime();
        assert_eq!(
            snapshot.phase,
            vrcx_0_application_core::BackendRuntimePhase::Running
        );
        assert_eq!(
            snapshot.auth_status,
            vrcx_0_application_core::BackendRuntimeAuthStatus::SignedOut
        );
        let session_state = state.runtime_session_state().expect("session state");
        assert_eq!(session_state.active_account_user_id, None);
        assert!(session_state.online_account_ids.is_empty());
    }

    /// 回归：第二次离线调用撞上正在进行的轮换时，必须等锁而不是直接丢弃。
    ///
    /// 等待结束后按最新状态完成（这里已无在线账号），最终不变量成立：
    /// 无在线账号 ⇒ 会话为空。
    #[tokio::test]
    async fn second_offline_call_waits_for_the_rotation_instead_of_being_dropped() {
        let dir = TestDir::new("rotation-waits-for-lock");
        let state = headless_state(&dir);
        seed_saved_credentials(&state, &["usr_a", "usr_b"]);
        state
            .runtime_context
            .config_store()
            .set_bool("accountRealtime_usr_a", false)
            .unwrap();
        state
            .runtime_context
            .config_store()
            .set_bool("accountRealtime_usr_b", false)
            .unwrap();
        state
            .runtime_context
            .config_store()
            .set_string("accountOrder", r#"["usr_a","usr_b"]"#)
            .unwrap();
        state
            .runtime_context
            .auth_scope
            .set("usr_a", "https://api.vrchat.cloud/api/1");

        // 模拟「第一次轮换正在认证」：锁被占用时第二次离线调用进入。
        let guard = state.session_rotation.lock().await;
        let first = state.rotate_internal_session_after_account_offline("usr_a");
        let second = state.rotate_internal_session_after_account_offline("usr_b");
        tokio::pin!(first, second);
        // 两次调用都必须等待，而不是 Busy / NotRequired 地直接返回。
        assert!(
            tokio::time::timeout(std::time::Duration::from_millis(50), &mut first)
                .await
                .is_err(),
            "the rotation must wait for the session rotation lock"
        );
        assert!(
            tokio::time::timeout(std::time::Duration::from_millis(50), &mut second)
                .await
                .is_err(),
            "a second offline write must wait for the session rotation lock"
        );
        drop(guard);
        let (first_outcome, second_outcome) = tokio::join!(first, second);

        assert!(
            matches!(
                first_outcome,
                super::InternalSessionRotationOutcome::Emptied { .. }
            ),
            "unexpected first rotation outcome: {first_outcome:?}"
        );
        assert!(
            matches!(
                second_outcome,
                super::InternalSessionRotationOutcome::NotRequired
                    | super::InternalSessionRotationOutcome::Superseded
            ),
            "unexpected second rotation outcome: {second_outcome:?}"
        );
        // 最终不变量：无在线账号 ⇒ 内部会话为空（Running / SignedOut）。
        assert!(!state.auth_scope_snapshot().active);
        assert!(state.authenticated_session_projection().session.is_none());
        let snapshot = state.snapshot_backend_runtime();
        assert_eq!(
            snapshot.phase,
            vrcx_0_application_core::BackendRuntimePhase::Running
        );
        assert_eq!(
            snapshot.auth_status,
            vrcx_0_application_core::BackendRuntimeAuthStatus::SignedOut
        );
        let session_state = state.runtime_session_state().expect("session state");
        assert_eq!(session_state.active_account_user_id, None);
        assert!(session_state.online_account_ids.is_empty());
    }

    /// 最终对账兜底：还有在线账号时不能误杀会话；全部离线时必须置空（幂等）。
    #[tokio::test]
    async fn final_reconciliation_only_ends_the_session_when_no_account_is_online() {
        let dir = TestDir::new("offline-reconcile");
        let state = headless_state(&dir);
        seed_saved_credentials(&state, &["usr_a", "usr_b"]);
        state
            .runtime_context
            .auth_scope
            .set("usr_a", "https://api.vrchat.cloud/api/1");
        state
            .runtime_context
            .config_store()
            .set_bool("accountRealtime_usr_b", false)
            .unwrap();

        // A 仍在线（键缺失 = 默认在线）：对账不能误杀内部会话。
        state
            .reconcile_internal_session_after_account_offline("test-reconcile")
            .await;
        assert!(state.auth_scope_snapshot().active);

        // 残余窗口：A 的开关也被写为离线，但会话还停在 A 上。
        state
            .runtime_context
            .config_store()
            .set_bool("accountRealtime_usr_a", false)
            .unwrap();
        state
            .reconcile_internal_session_after_account_offline("test-reconcile")
            .await;
        assert!(!state.auth_scope_snapshot().active);
        assert!(state.authenticated_session_projection().session.is_none());

        // 幂等：再对账一次不改变终态。
        state
            .reconcile_internal_session_after_account_offline("test-reconcile")
            .await;
        assert!(!state.auth_scope_snapshot().active);
    }
}
