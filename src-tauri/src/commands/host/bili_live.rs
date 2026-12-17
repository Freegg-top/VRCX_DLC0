#![allow(non_snake_case)]

//! B 站直播间：直播流地址查询与直播弹幕实时通道。
//!
//! - `bili__live_play_url`：查询直播流地址（HLS m3u8 主/备用线路）。
//! - `bili__live_room_info`：查询直播间与主播信息（昵称、头像、粉丝数等）。
//! - `bili__live_danmaku_start` / `bili__live_danmaku_stop`：为每个直播间维护
//!   一条 WebSocket 弹幕连接，后台任务把协议解析后的 JSON 事件通过 Tauri 事件
//!   `bili-live-danmaku` 发给界面；同一房间重复 start 幂等。
//!
//! 连接核心 [`run_live_danmaku_core`] 不依赖 `AppHandle`：只接收房间号、cookie、
//! 事件发送端和取消信号，方便在测试里直接验证。HTTP / WebSocket 都直连 B 站
//! （国内站点不需要代理），cookie 只放请求头，不写日志。

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use futures::{SinkExt, StreamExt};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};
use thirdparty_api::bili::{
    classify_response, cookie_value, cookies_to_header, encode_query, merge_cookies,
    parse_cookie_header, wbi_keys_from_nav, wbi_signed_query,
};
use thirdparty_api::bili_live::{
    build_danmaku_auth_body, encode_client_packet, expand_live_packet, live_popularity_event,
    live_reconnect_delay, live_status_event, map_live_command_values, map_live_play_url,
    map_live_room_info, parse_live_auth_reply, parse_live_danmu_info, parse_live_popularity,
    parse_live_room_uid, split_live_packets, validate_live_qn, validate_live_room_id,
    LIVE_MAX_CONSECUTIVE_FAILURES, LIVE_OP_AUTH, LIVE_OP_AUTH_REPLY, LIVE_OP_HEARTBEAT,
    LIVE_OP_HEARTBEAT_REPLY, LIVE_OP_MESSAGE,
};
use tokio::net::TcpStream;
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};
use tokio_util::sync::CancellationToken;

use super::bili_api::{
    bad_request, cookie_header_value, read_cookie_pairs, request_live_data, BILI_ACCEPT,
    BILI_API_BASE_URL, BILI_LIVE_API_BASE_URL, BILI_LIVE_REFERER, BILI_REFERER, BILI_USER_AGENT,
};
use crate::error::AppError;
use crate::state::{AppState, BiliLiveDanmakuTask};

const LIVE_DANMAKU_EVENT: &str = "bili-live-danmaku";
const LIVE_HTTP_CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const LIVE_HTTP_TIMEOUT: Duration = Duration::from_secs(20);
const LIVE_WS_CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const LIVE_AUTH_SEND_TIMEOUT: Duration = Duration::from_secs(5);
const LIVE_AUTH_REPLY_TIMEOUT: Duration = Duration::from_secs(10);
const LIVE_HEARTBEAT_INTERVAL: Duration = Duration::from_secs(30);
const LIVE_HEARTBEAT_SEND_TIMEOUT: Duration = Duration::from_secs(5);
const LIVE_CLOSE_ON_CANCEL_TIMEOUT: Duration = Duration::from_millis(200);
const LIVE_STOP_WAIT_TIMEOUT: Duration = Duration::from_millis(800);
const LIVE_HEARTBEAT_BODY: &[u8] = b"[object Object]";

type LiveWebSocket = WebSocketStream<MaybeTlsStream<TcpStream>>;

// ---------------------------------------------------------------------------
// Tauri 命令
// ---------------------------------------------------------------------------

#[tauri::command]
#[specta::specta]
pub async fn bili__live_play_url(
    app_handle: AppHandle,
    room_id: i64,
    qn: Option<i64>,
) -> Result<Value, AppError> {
    let room_id = validate_live_room_id(room_id).map_err(bad_request)?;
    let qn = validate_live_qn(qn).map_err(bad_request)?;
    let mut pairs = read_cookie_pairs(&app_handle).await?;
    let mut params: Vec<(String, String)> = vec![
        ("cid".to_string(), room_id.to_string()),
        ("platform".to_string(), "h5".to_string()),
    ];
    if let Some(qn) = qn {
        params.push(("qn".to_string(), qn.to_string()));
    }
    let query = encode_query(&params);
    let data = request_live_data(
        &app_handle,
        &format!("/room/v1/Room/playUrl?{query}"),
        &mut pairs,
    )
    .await?;
    map_live_play_url(&data)
        .map_err(|message| AppError::Custom(format!("bili:bad_response: {message}")))
}

/// 查询直播间与主播信息：先按房间号拿 `room_id` / `uid` / `live_status`，
/// 再用 `uid` 查主播的昵称、头像、粉丝数、认证说明与粉丝牌名称。
#[tauri::command]
#[specta::specta]
pub async fn bili__live_room_info(app_handle: AppHandle, room_id: i64) -> Result<Value, AppError> {
    let room_id = validate_live_room_id(room_id).map_err(bad_request)?;
    let mut pairs = read_cookie_pairs(&app_handle).await?;
    let query = encode_query(&[("room_id".to_string(), room_id.to_string())]);
    let room_data = request_live_data(
        &app_handle,
        &format!("/room/v1/Room/get_info?{query}"),
        &mut pairs,
    )
    .await?;
    let uid = parse_live_room_uid(&room_data)
        .map_err(|message| AppError::Custom(format!("bili:bad_response: {message}")))?;
    let query = encode_query(&[("uid".to_string(), uid.to_string())]);
    let master_data = request_live_data(
        &app_handle,
        &format!("/live_user/v1/Master/info?{query}"),
        &mut pairs,
    )
    .await?;
    map_live_room_info(&room_data, &master_data)
        .map_err(|message| AppError::Custom(format!("bili:bad_response: {message}")))
}

#[tauri::command]
#[specta::specta]
pub async fn bili__live_danmaku_start(app_handle: AppHandle, room_id: i64) -> Result<(), AppError> {
    let room_id = validate_live_room_id(room_id).map_err(bad_request)?;
    // 先登记、再去读 cookie 和连接：紧接着到达的 stop 才一定能找到并取消这次任务
    // （否则「刚进直播间就返回」时 stop 可能先被处理，留下一条没人停的连接）。
    let state = app_handle.state::<AppState>();
    let mut tasks = state
        .bili_live_danmaku()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some(task) = tasks.get(&room_id) {
        if !task.join.inner().is_finished() {
            return Ok(());
        }
    }
    tasks.remove(&room_id);
    let cancel = CancellationToken::new();
    let task_cancel = cancel.clone();
    let task_app = app_handle.clone();
    let join = tauri::async_runtime::spawn(async move {
        run_live_danmaku_task(task_app, room_id, task_cancel).await;
    });
    tasks.insert(room_id, BiliLiveDanmakuTask { cancel, join });
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn bili__live_danmaku_stop(app_handle: AppHandle, room_id: i64) -> Result<(), AppError> {
    let room_id = validate_live_room_id(room_id).map_err(bad_request)?;
    let state = app_handle.state::<AppState>();
    let task = {
        let mut tasks = state
            .bili_live_danmaku()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        tasks.remove(&room_id)
    };
    let Some(BiliLiveDanmakuTask { cancel, mut join }) = task else {
        return Ok(());
    };
    cancel.cancel();
    if tokio::time::timeout(LIVE_STOP_WAIT_TIMEOUT, &mut join)
        .await
        .is_err()
    {
        join.abort();
        let _ = tokio::time::timeout(Duration::from_millis(100), &mut join).await;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// 后台任务：核心连接 + 事件转发到 Tauri
// ---------------------------------------------------------------------------

async fn run_live_danmaku_task(app: AppHandle, room_id: i64, cancel: CancellationToken) {
    // cookie 在任务里读：读失败就按匿名连接，不让通道因此起不来。
    let cookie = match read_cookie_pairs(&app).await {
        Ok(pairs) => cookie_header_value(&pairs),
        Err(_) => None,
    };
    let (sender, mut receiver) = mpsc::unbounded_channel::<Value>();
    let core_cancel = cancel.clone();
    let core = run_live_danmaku_core(room_id, cookie, sender, core_cancel);
    let emit_cancel = cancel.clone();
    let forward = async move {
        while let Some(event) = receiver.recv().await {
            // stop 之后不再发该房间的任何事件（包括队列里尚未转发的）。
            if emit_cancel.is_cancelled() {
                continue;
            }
            if let Err(error) = app.emit(LIVE_DANMAKU_EVENT, event) {
                tracing::debug!(%error, "failed to emit bilibili live danmaku event");
            }
        }
    };
    let _ = tokio::join!(core, forward);
}

enum LiveSessionOutcome {
    Cancelled,
    Failed { reason: String, connected: bool },
}

enum LiveConnectError {
    Cancelled,
    Failed(String),
}

/// 直播弹幕连接核心：不依赖 `AppHandle`，只通过 channel 发送事件。
/// 断线后按 1/2/4/8/16/30 秒退避重连，每次重连重新取 token；
/// 连续失败 30 次后发 `failed` 并结束。
async fn run_live_danmaku_core(
    room_id: i64,
    cookie: Option<String>,
    sender: mpsc::UnboundedSender<Value>,
    cancel: CancellationToken,
) {
    let client = match build_live_http_client() {
        Ok(client) => client,
        Err(reason) => {
            let _ = sender.send(live_status_event(room_id, "failed", Some(&reason)));
            return;
        }
    };
    let mut failures: u32 = 0;
    loop {
        if cancel.is_cancelled() {
            return;
        }
        let _ = sender.send(live_status_event(room_id, "connecting", None));
        let outcome = run_live_danmaku_session(room_id, &cookie, &client, &sender, &cancel).await;
        match outcome {
            LiveSessionOutcome::Cancelled => return,
            LiveSessionOutcome::Failed { reason, connected } => {
                if cancel.is_cancelled() {
                    return;
                }
                if connected {
                    failures = 0;
                }
                failures = failures.saturating_add(1);
                if failures >= LIVE_MAX_CONSECUTIVE_FAILURES {
                    let message = format!("连续失败 {LIVE_MAX_CONSECUTIVE_FAILURES} 次: {reason}");
                    let _ = sender.send(live_status_event(room_id, "failed", Some(&message)));
                    return;
                }
                let _ = sender.send(live_status_event(room_id, "reconnecting", Some(&reason)));
                let delay = live_reconnect_delay(failures);
                tokio::select! {
                    _ = cancel.cancelled() => return,
                    _ = tokio::time::sleep(delay) => {}
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// HTTP：获取 live token（nav wbi 密钥 + getDanmuInfo）
// ---------------------------------------------------------------------------

struct LiveDanmakuAuth {
    uid: i64,
    token: String,
    ws_urls: Vec<String>,
}

fn build_live_http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(BILI_USER_AGENT)
        .connect_timeout(LIVE_HTTP_CONNECT_TIMEOUT)
        .timeout(LIVE_HTTP_TIMEOUT)
        .redirect(reqwest::redirect::Policy::limited(5))
        .build()
        .map_err(|error| format!("创建直播 HTTP 客户端失败: {error}"))
}

async fn fetch_live_json(
    client: &reqwest::Client,
    url: &str,
    referer: &str,
    cookie: Option<&str>,
) -> Result<Value, String> {
    let mut request = client
        .get(url)
        .header("User-Agent", BILI_USER_AGENT)
        .header("Referer", referer)
        .header("Accept", BILI_ACCEPT);
    if let Some(cookie) = cookie.map(str::trim).filter(|value| !value.is_empty()) {
        request = request.header("Cookie", cookie);
    }
    let response = request
        .send()
        .await
        .map_err(|error| format!("请求失败: {error}"))?;
    let status = response.status();
    let body = response
        .text()
        .await
        .map_err(|error| format!("读取响应失败: {error}"))?;
    if status.as_u16() == 412 {
        return Err("HTTP 412 请求被拦截".to_string());
    }
    let json: Value = serde_json::from_str(&body)
        .map_err(|error| format!("响应 JSON 解析失败 (HTTP {status}): {error}"))?;
    Ok(json)
}

/// 匿名请求也尽量带上 buvid3/buvid4（与网页端一致，降低被风控概率；
/// 取不到不影响后续请求）。
async fn ensure_live_buvid(client: &reqwest::Client, cookie: &mut Option<String>) {
    let mut pairs = cookie
        .as_deref()
        .map(parse_cookie_header)
        .unwrap_or_default();
    let has_buvid = |name: &str| {
        pairs
            .iter()
            .any(|(key, value)| key == name && !value.trim().is_empty())
    };
    if has_buvid("buvid3") && has_buvid("buvid4") {
        return;
    }
    let Ok(json) = fetch_live_json(
        client,
        &format!("{BILI_API_BASE_URL}/x/frontend/finger/spi"),
        BILI_REFERER,
        cookie.as_deref(),
    )
    .await
    else {
        return;
    };
    let Some(data) = json.get("data") else {
        return;
    };
    let mut updates: Vec<(String, String)> = Vec::new();
    if let Some(value) = data
        .get("b_3")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        updates.push(("buvid3".to_string(), value.to_string()));
    }
    if let Some(value) = data
        .get("b_4")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        updates.push(("buvid4".to_string(), value.to_string()));
    }
    if updates.is_empty() {
        return;
    }
    pairs = merge_cookies(&pairs, &updates);
    let header = cookies_to_header(&pairs);
    *cookie = (!header.trim().is_empty()).then_some(header);
}

async fn fetch_live_danmaku_auth(
    client: &reqwest::Client,
    room_id: i64,
    cookie: &Option<String>,
) -> Result<LiveDanmakuAuth, String> {
    let mut cookie = cookie
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned);
    ensure_live_buvid(client, &mut cookie).await;
    let cookie_pairs = cookie
        .as_deref()
        .map(parse_cookie_header)
        .unwrap_or_default();
    let logged_in = cookie_pairs
        .iter()
        .any(|(name, value)| name == "SESSDATA" && !value.trim().is_empty());
    let nav_url = format!("{BILI_API_BASE_URL}/x/web-interface/nav");
    let nav = fetch_live_json(client, &nav_url, BILI_REFERER, cookie.as_deref()).await?;
    // 未登录时 nav 返回 code:-101，但 data.wbi_img 仍然可用。
    let (img_key, sub_key) =
        wbi_keys_from_nav(&nav).ok_or_else(|| "nav 响应缺少 WBI 密钥".to_string())?;
    let uid = if logged_in {
        let nav_mid = nav.pointer("/data/mid").and_then(|value| {
            value
                .as_i64()
                .or_else(|| value.as_str().and_then(|text| text.trim().parse().ok()))
        });
        let cookie_mid = cookie_value(&cookie_pairs, "DedeUserID")
            .and_then(|value| value.trim().parse::<i64>().ok());
        nav_mid.or(cookie_mid).unwrap_or(0)
    } else {
        0
    };
    let wts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs() as i64)
        .unwrap_or(0);
    let params = vec![("id", room_id.to_string()), ("type", "0".to_string())];
    let query = wbi_signed_query(&params, &img_key, &sub_key, wts);
    let url = format!("{BILI_LIVE_API_BASE_URL}/xlive/web-room/v1/index/getDanmuInfo?{query}");
    let json = fetch_live_json(client, &url, BILI_LIVE_REFERER, cookie.as_deref()).await?;
    let data = classify_response(&json).map_err(|error| error.formatted_message())?;
    let endpoint = parse_live_danmu_info(data)?;
    Ok(LiveDanmakuAuth {
        uid,
        token: endpoint.token,
        ws_urls: endpoint.ws_urls,
    })
}

// ---------------------------------------------------------------------------
// WebSocket 会话
// ---------------------------------------------------------------------------

async fn connect_live_websocket(
    urls: &[String],
    cancel: &CancellationToken,
) -> Result<LiveWebSocket, LiveConnectError> {
    // 与桌面启动流程一致；在单元测试等未走 bootstrap 的场景下也保证 rustls
    // 有进程级默认 CryptoProvider（重复安装会返回 Err，忽略即可）。
    let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
    let mut last_error = "没有可用的 WebSocket 地址".to_string();
    for url in urls {
        if cancel.is_cancelled() {
            return Err(LiveConnectError::Cancelled);
        }
        let mut request = match url.as_str().into_client_request() {
            Ok(request) => request,
            Err(error) => {
                last_error = format!("WebSocket 地址无效: {error}");
                continue;
            }
        };
        if let Ok(value) = HeaderValue::from_str(BILI_USER_AGENT) {
            request.headers_mut().insert("User-Agent", value);
        }
        if let Ok(value) = HeaderValue::from_str("https://live.bilibili.com") {
            request.headers_mut().insert("Origin", value);
        }
        let connect = tokio::time::timeout(
            LIVE_WS_CONNECT_TIMEOUT,
            tokio_tungstenite::connect_async(request),
        );
        let result = tokio::select! {
            _ = cancel.cancelled() => return Err(LiveConnectError::Cancelled),
            result = connect => result,
        };
        match result {
            Ok(Ok((stream, _response))) => return Ok(stream),
            Ok(Err(error)) => last_error = format!("连接失败: {error}"),
            Err(_) => last_error = "连接超时".to_string(),
        }
    }
    Err(LiveConnectError::Failed(last_error))
}

async fn run_live_danmaku_session(
    room_id: i64,
    cookie: &Option<String>,
    client: &reqwest::Client,
    sender: &mpsc::UnboundedSender<Value>,
    cancel: &CancellationToken,
) -> LiveSessionOutcome {
    let auth = tokio::select! {
        _ = cancel.cancelled() => return LiveSessionOutcome::Cancelled,
        result = fetch_live_danmaku_auth(client, room_id, cookie) => result,
    };
    let auth = match auth {
        Ok(auth) => auth,
        Err(reason) => {
            return LiveSessionOutcome::Failed {
                reason: format!("获取 token 失败: {reason}"),
                connected: false,
            };
        }
    };
    if cancel.is_cancelled() {
        return LiveSessionOutcome::Cancelled;
    }
    let stream = match connect_live_websocket(&auth.ws_urls, cancel).await {
        Ok(stream) => stream,
        Err(LiveConnectError::Cancelled) => return LiveSessionOutcome::Cancelled,
        Err(LiveConnectError::Failed(reason)) => {
            return LiveSessionOutcome::Failed {
                reason,
                connected: false,
            };
        }
    };
    let (mut write, mut read) = stream.split();
    let auth_body = build_danmaku_auth_body(auth.uid, room_id, &auth.token);
    let auth_packet = encode_client_packet(LIVE_OP_AUTH, 1, auth_body.as_bytes());
    enum AuthSendOutcome {
        Ok,
        Cancelled,
        Failed(String),
    }
    let send_auth = tokio::select! {
        _ = cancel.cancelled() => AuthSendOutcome::Cancelled,
        result = tokio::time::timeout(
            LIVE_AUTH_SEND_TIMEOUT,
            write.send(Message::Binary(auth_packet.into())),
        ) => match result {
            Ok(Ok(())) => AuthSendOutcome::Ok,
            Ok(Err(error)) => AuthSendOutcome::Failed(format!("发送认证包失败: {error}")),
            Err(_) => AuthSendOutcome::Failed("发送认证包超时".to_string()),
        },
    };
    match send_auth {
        AuthSendOutcome::Ok => {}
        AuthSendOutcome::Cancelled => return LiveSessionOutcome::Cancelled,
        AuthSendOutcome::Failed(reason) => {
            return LiveSessionOutcome::Failed {
                reason,
                connected: false,
            };
        }
    }

    let mut authenticated = false;
    let mut heartbeat = tokio::time::interval_at(
        tokio::time::Instant::now() + LIVE_HEARTBEAT_INTERVAL,
        LIVE_HEARTBEAT_INTERVAL,
    );
    heartbeat.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let auth_deadline = tokio::time::Instant::now() + LIVE_AUTH_REPLY_TIMEOUT;
    let mut sequence: u32 = 2;

    let outcome = 'session: loop {
        tokio::select! {
            _ = cancel.cancelled() => break 'session LiveSessionOutcome::Cancelled,
            _ = tokio::time::sleep_until(auth_deadline), if !authenticated => {
                break 'session LiveSessionOutcome::Failed {
                    reason: "认证回复超时".to_string(),
                    connected: false,
                };
            }
            _ = heartbeat.tick(), if authenticated => {
                let packet = encode_client_packet(LIVE_OP_HEARTBEAT, sequence, LIVE_HEARTBEAT_BODY);
                sequence = sequence.wrapping_add(1);
                let send = tokio::select! {
                    _ = cancel.cancelled() => break 'session LiveSessionOutcome::Cancelled,
                    result = tokio::time::timeout(
                        LIVE_HEARTBEAT_SEND_TIMEOUT,
                        write.send(Message::Binary(packet.into())),
                    ) => result,
                };
                match send {
                    Ok(Ok(())) => {}
                    Ok(Err(error)) => {
                        break 'session LiveSessionOutcome::Failed {
                            reason: format!("心跳发送失败: {error}"),
                            connected: true,
                        };
                    }
                    Err(_) => {
                        break 'session LiveSessionOutcome::Failed {
                            reason: "心跳发送超时".to_string(),
                            connected: true,
                        };
                    }
                }
            }
            frame = read.next() => {
                match frame {
                    None => {
                        break 'session LiveSessionOutcome::Failed {
                            reason: "WebSocket 连接已关闭".to_string(),
                            connected: authenticated,
                        };
                    }
                    Some(Err(error)) => {
                        break 'session LiveSessionOutcome::Failed {
                            reason: format!("WebSocket 读取失败: {error}"),
                            connected: authenticated,
                        };
                    }
                    Some(Ok(message)) => match message {
                        Message::Binary(bytes) => {
                            if let Some(reason) =
                                handle_live_ws_bytes(room_id, bytes.as_ref(), &mut authenticated, sender)
                            {
                                break 'session LiveSessionOutcome::Failed {
                                    reason,
                                    connected: authenticated,
                                };
                            }
                        }
                        Message::Text(text) => {
                            let bytes = text.as_str().as_bytes();
                            if bytes.first() == Some(&b'{') {
                                if let Ok(command) = serde_json::from_slice::<Value>(bytes) {
                                    for event in map_live_command_values(room_id, &[command]) {
                                        let _ = sender.send(event);
                                    }
                                }
                            } else if let Some(reason) =
                                handle_live_ws_bytes(room_id, bytes, &mut authenticated, sender)
                            {
                                break 'session LiveSessionOutcome::Failed {
                                    reason,
                                    connected: authenticated,
                                };
                            }
                        }
                        Message::Ping(payload) => {
                            let send = tokio::select! {
                                _ = cancel.cancelled() => break 'session LiveSessionOutcome::Cancelled,
                                result = tokio::time::timeout(
                                    LIVE_HEARTBEAT_SEND_TIMEOUT,
                                    write.send(Message::Pong(payload)),
                                ) => result,
                            };
                            if let Ok(Err(error)) = send {
                                break 'session LiveSessionOutcome::Failed {
                                    reason: format!("发送 Pong 失败: {error}"),
                                    connected: authenticated,
                                };
                            }
                        }
                        Message::Pong(_) => {}
                        Message::Close(frame) => {
                            let reason = match frame {
                                Some(frame) => format!(
                                    "服务器关闭连接 (code {}, {})",
                                    frame.code, frame.reason
                                ),
                                None => "服务器关闭连接".to_string(),
                            };
                            break 'session LiveSessionOutcome::Failed {
                                reason,
                                connected: authenticated,
                            };
                        }
                        Message::Frame(_) => {}
                    },
                }
            }
        }
    };

    if matches!(&outcome, LiveSessionOutcome::Cancelled) {
        let _ = tokio::time::timeout(
            LIVE_CLOSE_ON_CANCEL_TIMEOUT,
            write.send(Message::Close(None)),
        )
        .await;
    }
    outcome
}

/// 处理一个 WebSocket 消息里的所有包；认证失败返回错误原因。
fn handle_live_ws_bytes(
    room_id: i64,
    bytes: &[u8],
    authenticated: &mut bool,
    sender: &mpsc::UnboundedSender<Value>,
) -> Option<String> {
    for packet in split_live_packets(bytes) {
        match packet.op {
            LIVE_OP_HEARTBEAT_REPLY => {
                if let Some(popularity) = parse_live_popularity(&packet.body) {
                    let _ = sender.send(live_popularity_event(room_id, popularity));
                }
            }
            LIVE_OP_AUTH_REPLY => match parse_live_auth_reply(&packet.body) {
                Ok(()) => {
                    if !*authenticated {
                        *authenticated = true;
                        let _ = sender.send(live_status_event(room_id, "connected", None));
                    }
                }
                Err(reason) => return Some(reason),
            },
            LIVE_OP_MESSAGE => {
                let leaves = expand_live_packet(&packet);
                let commands: Vec<Value> = leaves
                    .iter()
                    .filter_map(|leaf| serde_json::from_slice::<Value>(&leaf.body).ok())
                    .collect();
                if commands.is_empty() {
                    continue;
                }
                for event in map_live_command_values(room_id, &commands) {
                    let _ = sender.send(event);
                }
            }
            _ => {}
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;
    use std::time::Instant;

    use super::*;

    async fn fetch_live_room_for_test(client: &reqwest::Client) -> Option<i64> {
        let json = fetch_live_json(
            client,
            "https://api.live.bilibili.com/room/v1/area/getRoomList?parent_area_id=2&sort_type=online&page=1&page_size=5",
            BILI_LIVE_REFERER,
            None,
        )
        .await
        .ok()?;
        let data = json.get("data")?.as_array()?;
        data.iter().find_map(|room| {
            let room_id = room.get("roomid").and_then(|value| {
                value
                    .as_i64()
                    .or_else(|| value.as_str().and_then(|text| text.trim().parse().ok()))
            })?;
            let live_status = room.get("live_status").and_then(Value::as_i64).unwrap_or(1);
            (live_status == 1 && room_id > 0).then_some(room_id)
        })
    }

    /// 真机连一条正在直播的房间约 10 秒，只打印事件类型计数与状态变化，
    /// 不打印弹幕正文；最后验证取消信号能在 1 秒内让任务退出。
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "network: connects to a live bilibili room for ~10 seconds"]
    async fn live_danmaku_connects_receives_danmu_and_cancels_quickly() {
        let client = build_live_http_client().expect("build http client");
        let room_id = fetch_live_room_for_test(&client).await.unwrap_or(5236391);
        let (sender, mut receiver) = mpsc::unbounded_channel::<Value>();
        let cancel = CancellationToken::new();
        let task_cancel = cancel.clone();
        let handle = tokio::spawn(async move {
            run_live_danmaku_core(room_id, None, sender, task_cancel).await;
        });

        let mut counts: BTreeMap<String, usize> = BTreeMap::new();
        let mut statuses: Vec<String> = Vec::new();
        let mut danmaku_items = 0usize;
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                break;
            }
            match tokio::time::timeout(remaining, receiver.recv()).await {
                Ok(Some(event)) => {
                    let kind = event
                        .get("kind")
                        .and_then(Value::as_str)
                        .unwrap_or("unknown")
                        .to_string();
                    if kind == "status" {
                        let status = event
                            .get("status")
                            .and_then(Value::as_str)
                            .unwrap_or("unknown");
                        let message = event.get("message").and_then(Value::as_str);
                        statuses.push(match message {
                            Some(message) => format!("{status}({message})"),
                            None => status.to_string(),
                        });
                    }
                    if kind == "danmaku" {
                        if let Some(items) = event.get("items").and_then(Value::as_array) {
                            danmaku_items += items.len();
                        }
                    }
                    *counts.entry(kind).or_insert(0) += 1;
                }
                Ok(None) => break,
                Err(_) => break,
            }
        }

        println!("room_id={room_id}");
        println!("event_counts={counts:?}");
        println!("status_transitions={statuses:?}");
        println!("danmaku_items={danmaku_items}");

        let cancel_started = Instant::now();
        cancel.cancel();
        let exited = tokio::time::timeout(Duration::from_secs(1), handle).await;
        let cancel_elapsed = cancel_started.elapsed();
        println!("cancel_exit_ms={}", cancel_elapsed.as_millis());

        assert!(exited.is_ok(), "live danmaku task did not exit within 1s");
        assert!(
            statuses.iter().any(|status| status == "connected"),
            "live danmaku task never reached connected"
        );
        assert!(danmaku_items > 0, "no danmaku items received in 10s");
        assert!(cancel_elapsed < Duration::from_secs(1));
    }
}
