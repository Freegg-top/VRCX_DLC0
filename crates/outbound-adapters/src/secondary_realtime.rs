//! 多账号阶段③+：非活跃账号第二实时 WS 通道的 outbound 适配器。
//!
//! - [`VrchatSecondaryRealtimeRemote`]：每次（重）连都现开一个**隔离 Web
//!   客户端**（独立 cookie jar），恢复该账号 saved cookies 快照后直连
//!   `pipeline.vrchat.cloud`；绝不读写主会话的 cookie 存储，也**不**发布主
//!   会话的 `realtimeWsStatus`，避免影响主通道状态。
//! - [`LocalSecondaryRealtimeStore`]：把好友事件批次写进该账号自己的
//!   `{prefix}_*` 分表（复用实时链路的 `write_realtime_batch`）。

use std::collections::HashSet;
use std::sync::Arc;
use std::time::Duration;

use futures_util::StreamExt;
use serde_json::Value;
use tokio::sync::watch;
use vrcx_0_application::accounts::{
    FriendPresenceStateRow, SecondaryGroupInstancesFuture, SecondaryRealtimeAccount,
    SecondaryRealtimeFriendRosterFuture, SecondaryRealtimeFuture, SecondaryRealtimeProfileFuture,
    SecondaryRealtimeRemote, SecondaryRealtimeRosterRow, SecondaryRealtimeStore,
    SECONDARY_ROSTER_PAGE_SIZE,
};
use vrcx_0_application_core::{Error, Result, WebClient};
use vrcx_0_application_realtime::{
    RealtimeMessageSink, RealtimeSessionContext, RealtimeStore, RealtimeTransportTermination,
    RealtimeWsStatus,
};
use vrcx_0_contracts::realtime::RealtimePersistenceBatch;
use vrcx_0_contracts::vrchat_api::{VrchatJsonResponse, VrchatScope};
use vrcx_0_core::realtime::{RealtimeMessageParseOutcome, RealtimeMessageParser};
use vrcx_0_core::OwnerId;
use vrcx_0_vrchat_client::realtime::{
    auth_token_from_response, build_transport_url, classify_websocket_frame, connect_websocket,
    heartbeat, Error as RealtimeTransportError, RealtimeFrame, HEARTBEAT_INTERVAL,
};

use crate::realtime_store::FriendPresenceStateSink;

const AUTH_BOOTSTRAP_TIMEOUT: Duration = Duration::from_secs(30);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
/// 全量好友名册的最大翻页数（防异常响应导致无限翻页）：50 条/页 × 60 页。
const SECONDARY_ROSTER_MAX_PAGES: usize = 60;

/// 第二通道的隔离 WS 连接工厂。
pub struct VrchatSecondaryRealtimeRemote {
    web: Arc<WebClient>,
}

impl VrchatSecondaryRealtimeRemote {
    pub fn new(web: Arc<WebClient>) -> Self {
        Self { web }
    }
}

impl SecondaryRealtimeRemote for VrchatSecondaryRealtimeRemote {
    fn run(
        &self,
        account: SecondaryRealtimeAccount,
        sink: Arc<dyn RealtimeMessageSink>,
        generation: u64,
        cancel_rx: watch::Receiver<u64>,
    ) -> SecondaryRealtimeFuture {
        // 每次连接都从全新的隔离客户端开始：空 jar、不写回主会话 cookie 存储。
        let Some(isolated) = self.web.isolated_client() else {
            return Box::pin(async move {
                unexpected_exit(
                    "the current web transport does not support isolated clients, so secondary realtime cannot run"
                        .into(),
                    None,
                )
            });
        };
        isolated.clear_cookies();
        if let Err(error) = isolated.set_cookies(&account.cookies) {
            return Box::pin(async move {
                unexpected_exit(format!("restore saved account cookies: {error}"), None)
            });
        }
        let session =
            RealtimeSessionContext::new(account.user_id, account.endpoint, account.websocket);
        Box::pin(run_secondary_transport(
            Arc::new(isolated),
            session,
            sink,
            generation,
            cancel_rx,
        ))
    }

    fn fetch_user_profile(
        &self,
        account: SecondaryRealtimeAccount,
        user_id: String,
    ) -> SecondaryRealtimeProfileFuture {
        let web = Arc::clone(&self.web);
        Box::pin(async move {
            // 与 WS 连接同一条隔离路径：现开空 jar 客户端并恢复该账号的
            // cookie 快照。共享 jar 属于活跃会话，第二通道的 REST 绝不借用。
            let isolated = web.isolated_client().ok_or_else(|| {
                Error::Custom(
                    "the current web transport does not support isolated clients, so secondary realtime profile fetch cannot run"
                        .into(),
                )
            })?;
            isolated.clear_cookies();
            isolated.set_cookies(&account.cookies)?;
            let (_, request) =
                vrcx_0_vrchat_protocol::users::user_get_input(account.endpoint, user_id)?;
            let response = isolated.execute_api(request, VrchatScope::Vrchat).await?;
            let json = VrchatJsonResponse::parse(response.status, &response.data);
            // 401 / 429 / 5xx 都带状态码返回给调用方：第二通道只记日志，
            // 不做重试（下一个 WS 事件会重新触发），与主通道补拉一致。
            if let Some(failure) = json.failure_or("secondary realtime getUser failed") {
                return Err(Error::from(failure));
            }
            match json.json {
                Value::Object(_) => Ok(json.json),
                _ => Err(Error::Custom(format!(
                    "secondary realtime getUser returned a non-object payload (HTTP {})",
                    response.status
                ))),
            }
        })
    }

    fn group_instances(&self, account: SecondaryRealtimeAccount) -> SecondaryGroupInstancesFuture {
        let web = Arc::clone(&self.web);
        Box::pin(async move {
            // 同一账号的隔离客户端：现开空 jar + 恢复 cookie 快照。
            let isolated = web.isolated_client().ok_or_else(|| {
                Error::Custom(
                    "the current web transport does not support isolated clients, so secondary realtime group instances cannot run"
                        .into(),
                )
            })?;
            isolated.clear_cookies();
            isolated.set_cookies(&account.cookies)?;
            // 直接复用主通道的群组实例 REST 形态与组信息富化（含 `authorized`
            // 判定所需字段），只是 Web 客户端换成该账号自己的隔离会话。
            let remote = crate::VrchatBackgroundGroupRemote::new(Arc::new(isolated));
            vrcx_0_application::game::refresh_group_instances_for_scope(
                &remote,
                &account.endpoint,
                &account.user_id,
            )
            .await
        })
    }

    fn friend_roster(
        &self,
        account: SecondaryRealtimeAccount,
    ) -> SecondaryRealtimeFriendRosterFuture {
        let web = Arc::clone(&self.web);
        Box::pin(async move {
            // 与 WS 连接 / 档案补拉同一条隔离路径：现开空 jar 客户端并恢复
            // 该账号的 cookie 快照，绝不借用活跃会话的共享 jar。
            let isolated = web.isolated_client().ok_or_else(|| {
                Error::Custom(
                    "the current web transport does not support isolated clients, so secondary realtime friend roster cannot run"
                        .into(),
                )
            })?;
            isolated.clear_cookies();
            isolated.set_cookies(&account.cookies)?;
            // 与主会话同一 API 口径（`fetch_all_friends`）：每页 n=50、offset
            // 分页；`offline=false` 与 `offline=true` 两段都拉。VRChat 对
            // `offline=true` 的语义在不同文档版本里有歧义（“包含离线”vs
            // “仅离线”），两段合并按 user id 去重、在线段优先，两种语义都成立。
            let mut seen = HashSet::new();
            let mut rows = Vec::new();
            for offline in [false, true] {
                let mut offset = 0_i32;
                for _ in 0..SECONDARY_ROSTER_MAX_PAGES {
                    let request = vrcx_0_vrchat_protocol::friends::friends_get_input(
                        account.endpoint.clone(),
                        offline,
                        SECONDARY_ROSTER_PAGE_SIZE,
                        offset,
                    );
                    let response = isolated.execute_api(request, VrchatScope::Vrchat).await?;
                    let json = VrchatJsonResponse::parse(response.status, &response.data);
                    // 401 / 403 / 429 都带状态码返回：调用方只记日志、不重试
                    // （下一轮温备兜底）；WS 的认证状态由 supervisor 自己判定。
                    if let Some(failure) =
                        json.failure_or("secondary realtime friend roster fetch failed")
                    {
                        return Err(Error::from(failure));
                    }
                    let Value::Array(page) = json.json else {
                        return Err(Error::Custom(format!(
                            "secondary realtime friend roster returned a non-array payload (HTTP {})",
                            response.status
                        )));
                    };
                    let page_len = page.len();
                    for entry in page {
                        let Some(user_id) = entry
                            .get("id")
                            .and_then(Value::as_str)
                            .map(str::trim)
                            .filter(|user_id| !user_id.is_empty())
                        else {
                            continue;
                        };
                        if !seen.insert(user_id.to_string()) {
                            continue;
                        }
                        rows.push(entry);
                    }
                    if page_len < SECONDARY_ROSTER_PAGE_SIZE as usize {
                        break;
                    }
                    offset = offset.saturating_add(SECONDARY_ROSTER_PAGE_SIZE);
                }
            }
            Ok(rows)
        })
    }
}

enum SecondaryConnectionError {
    AuthFailure {
        reason: String,
        status_code: Option<i32>,
    },
    Other(String),
}

impl From<Error> for SecondaryConnectionError {
    fn from(error: Error) -> Self {
        Self::Other(error.to_string())
    }
}

impl From<RealtimeTransportError> for SecondaryConnectionError {
    fn from(error: RealtimeTransportError) -> Self {
        match error {
            RealtimeTransportError::AuthFailure {
                reason,
                status_code,
            } => Self::AuthFailure {
                reason,
                status_code,
            },
            error => Self::Other(error.to_string()),
        }
    }
}

async fn run_secondary_transport(
    web: Arc<WebClient>,
    session: RealtimeSessionContext,
    sink: Arc<dyn RealtimeMessageSink>,
    generation: u64,
    mut cancel_rx: watch::Receiver<u64>,
) -> RealtimeTransportTermination {
    // 取消检查以 watch 值是否仍等于本代 generation 为准。
    let is_cancelled = |cancel_rx: &watch::Receiver<u64>| *cancel_rx.borrow() != generation;
    if is_cancelled(&cancel_rx) {
        return RealtimeTransportTermination::Stopped;
    }
    sink.handle_realtime_transport_status(generation, 0, &session, RealtimeWsStatus::Connecting);

    let Some(auth) = wait_or_cancelled(
        tokio::time::timeout(
            AUTH_BOOTSTRAP_TIMEOUT,
            fetch_auth_token(web.as_ref(), &session.endpoint),
        ),
        &mut cancel_rx,
        generation,
    )
    .await
    else {
        return RealtimeTransportTermination::Stopped;
    };
    let token = match auth {
        Err(_) => {
            return unexpected_exit("auth transport bootstrap timed out".into(), None);
        }
        Ok(Err(SecondaryConnectionError::AuthFailure {
            reason,
            status_code,
        })) => {
            sink.handle_realtime_transport_status(
                generation,
                0,
                &session,
                RealtimeWsStatus::AuthFailure,
            );
            return RealtimeTransportTermination::AuthExpired {
                reason,
                status_code,
            };
        }
        Ok(Err(SecondaryConnectionError::Other(reason))) => {
            return unexpected_exit(reason, None);
        }
        Ok(Ok(token)) => token,
    };
    if is_cancelled(&cancel_rx) {
        return RealtimeTransportTermination::Stopped;
    }

    let url = match build_transport_url(&session.websocket, &token) {
        Ok(url) => url,
        Err(error) => return unexpected_exit(error.reason(), None),
    };
    let options = web.realtime_connection_options();
    let Some(connected) = wait_or_cancelled(
        tokio::time::timeout(CONNECT_TIMEOUT, connect_websocket(&url, &options)),
        &mut cancel_rx,
        generation,
    )
    .await
    else {
        return RealtimeTransportTermination::Stopped;
    };
    let mut stream = match connected {
        Err(_) => return unexpected_exit("websocket connect timed out".into(), None),
        Ok(Err(RealtimeTransportError::AuthFailure {
            reason,
            status_code,
        })) => {
            sink.handle_realtime_transport_status(
                generation,
                0,
                &session,
                RealtimeWsStatus::AuthFailure,
            );
            return RealtimeTransportTermination::AuthExpired {
                reason,
                status_code,
            };
        }
        Ok(Err(error)) => return unexpected_exit(error.reason(), None),
        Ok(Ok(stream)) => stream,
    };
    if is_cancelled(&cancel_rx) {
        return RealtimeTransportTermination::Stopped;
    }

    sink.handle_realtime_transport_status(generation, 0, &session, RealtimeWsStatus::Connected);
    tracing::info!(
        user_id = %session.user_id,
        generation,
        "secondary realtime websocket connected"
    );

    let mut parser = RealtimeMessageParser::default();
    let connected_at = tokio::time::Instant::now();
    let mut last_inbound_at = connected_at;
    let termination = loop {
        if last_inbound_at.elapsed() >= HEARTBEAT_INTERVAL {
            if let Err(reason) = heartbeat(&mut stream, last_inbound_at).await {
                break unexpected_exit(reason, Some(connected_at.elapsed().as_secs()));
            }
        }
        let read_timeout = HEARTBEAT_INTERVAL
            .saturating_sub(last_inbound_at.elapsed())
            .max(Duration::from_millis(1));
        tokio::select! {
            changed = cancel_rx.changed() => {
                if changed.is_err() || is_cancelled(&cancel_rx) {
                    break RealtimeTransportTermination::Stopped;
                }
            }
            frame = tokio::time::timeout(read_timeout, stream.next()) => {
                let Ok(frame) = frame else {
                    continue;
                };
                let Some(frame) = frame else {
                    break unexpected_exit(
                        "websocket stream ended".into(),
                        Some(connected_at.elapsed().as_secs()),
                    );
                };
                let frame = match frame {
                    Ok(frame) => frame,
                    Err(error) => {
                        break unexpected_exit(
                            format!("websocket read: {error}"),
                            Some(connected_at.elapsed().as_secs()),
                        );
                    }
                };
                last_inbound_at = tokio::time::Instant::now();
                match classify_websocket_frame(frame) {
                    RealtimeFrame::Text(text) => {
                        let received_at = chrono::Utc::now().to_rfc3339();
                        match parser.parse_text(&text, received_at) {
                            RealtimeMessageParseOutcome::Duplicate => {}
                            RealtimeMessageParseOutcome::Invalid { error } => {
                                tracing::debug!(
                                    user_id = %session.user_id,
                                    raw_len = text.len(),
                                    error = %error,
                                    "secondary realtime websocket message parse failed"
                                );
                            }
                            RealtimeMessageParseOutcome::Valid(payload) => {
                                sink.handle_realtime_ws_message(
                                    generation,
                                    0,
                                    &session,
                                    &payload,
                                );
                            }
                        }
                    }
                    RealtimeFrame::Close(close) => {
                        break unexpected_exit(
                            format!("websocket closed: {close}"),
                            Some(connected_at.elapsed().as_secs()),
                        );
                    }
                    RealtimeFrame::Other => {}
                }
            }
        }
    };
    sink.handle_realtime_transport_status(generation, 0, &session, RealtimeWsStatus::Disconnected);
    termination
}

async fn fetch_auth_token(
    web: &WebClient,
    endpoint: &str,
) -> std::result::Result<String, SecondaryConnectionError> {
    // saved cookies 快照里通常已经带 auth cookie（与主通道一致，优先直用）。
    if let Some(token) = web.auth_cookie_value() {
        return Ok(token);
    }
    let fetch = web.fetch_realtime_auth_token(endpoint).await?;
    auth_token_from_response(fetch.response.status, &fetch.response.data)
        .map_err(SecondaryConnectionError::from)
}

fn unexpected_exit(reason: String, connected_secs: Option<u64>) -> RealtimeTransportTermination {
    RealtimeTransportTermination::UnexpectedExit {
        reason,
        connected_secs,
    }
}

/// 等待连接步骤完成；通道被关闭时立即放弃（不必等 15s 连接超时）。
async fn wait_or_cancelled<F>(
    future: F,
    cancel_rx: &mut watch::Receiver<u64>,
    generation: u64,
) -> Option<F::Output>
where
    F: std::future::Future,
{
    tokio::select! {
        output = future => Some(output),
        _ = wait_until_cancelled(cancel_rx, generation) => None,
    }
}

async fn wait_until_cancelled(cancel_rx: &mut watch::Receiver<u64>, generation: u64) {
    loop {
        if *cancel_rx.borrow() != generation {
            return;
        }
        if cancel_rx.changed().await.is_err() {
            return;
        }
    }
}

/// 第二通道落库适配器：复用实时链路的 owner 分表写入。
///
/// 生产装配只传一个 [`RealtimeStore`]（`PersistenceRealtimeStore`），它同时
/// 实现 [`FriendPresenceStateSink`]；泛型构造让宿主不必感知在场快照端口。
pub struct LocalSecondaryRealtimeStore {
    realtime: Arc<dyn RealtimeStore>,
    presence: Arc<dyn FriendPresenceStateSink>,
}

impl LocalSecondaryRealtimeStore {
    pub fn new<T>(realtime: Arc<T>) -> Self
    where
        T: RealtimeStore + FriendPresenceStateSink + 'static,
    {
        let realtime_store: Arc<dyn RealtimeStore> = realtime.clone();
        let presence: Arc<dyn FriendPresenceStateSink> = realtime;
        Self {
            realtime: realtime_store,
            presence,
        }
    }
}

impl SecondaryRealtimeStore for LocalSecondaryRealtimeStore {
    fn friend_roster(&self, owner_user_id: &str) -> Result<Vec<SecondaryRealtimeRosterRow>> {
        Ok(self
            .realtime
            .friend_log_current_list(owner_user_id)?
            .into_iter()
            .map(|row| SecondaryRealtimeRosterRow {
                user_id: row.user_id,
                display_name: row.display_name,
                trust_level: row.trust_level,
                friend_number: row.friend_number,
                profile_json: row.profile_json,
            })
            .collect())
    }

    fn write_batch(&self, owner_user_id: &OwnerId, batch: &RealtimePersistenceBatch) -> Result<()> {
        self.realtime.write_realtime_batch(owner_user_id, batch)?;
        Ok(())
    }

    fn write_friend_presence_states(
        &self,
        owner_user_id: &str,
        rows: &[FriendPresenceStateRow],
    ) -> Result<()> {
        self.presence
            .write_friend_presence_states(owner_user_id, rows)
    }

    fn friend_online_since_ms(
        &self,
        owner_user_id: &str,
    ) -> Result<std::collections::HashMap<String, i64>> {
        self.presence.friend_online_since_ms(owner_user_id)
    }
}

#[cfg(test)]
mod tests {
    use vrcx_0_application_realtime::RealtimeWsStatus;

    #[test]
    fn secondary_ws_status_spellings_are_stable() {
        // 第二通道不发布主 backend ws status，但状态回调值保持与主通道一致。
        assert_eq!(RealtimeWsStatus::Connected.as_str(), "connected");
        assert_eq!(RealtimeWsStatus::AuthFailure.as_str(), "authFailure");
    }
}
