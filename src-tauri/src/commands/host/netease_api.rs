#![allow(non_snake_case)]

//! 网易云音乐网页接口客户端（扫码登录 / 搜索 / 歌单 / 每日推荐 / 播放地址 / 歌词）。
//!
//! 只调用 `music.163.com` 的 `/api/` 表单接口；`MUSIC_U` 手动拼 Cookie 头并走
//! 隔离 HTTP 客户端，避免和 VRChat 主会话的 cookie jar 互相污染。cookie 等同
//! 登录凭据，落盘走配置混淆白名单（`VRCX_neteaseSessionCookie`），任何日志都
//! 不打印 cookie 值。

use std::collections::{HashMap, HashSet};
use std::time::Duration;

use serde_json::{json, Value};
use tauri::{AppHandle, Manager};
use thirdparty_api::netease::{
    account_from_response, classify, cookie_header, encode_png_gray, extract_cookie,
    lyric_request_path, parse_lyric, playlist_detail_request_body, playlist_split,
    playlist_summary, png_data_url, qr_gray_image, qr_login_url, qr_poll_request_body,
    qr_status_from_response, search_request_body, song_detail_request_body, song_from_daily,
    song_from_playlist_track, song_from_search_item, song_urls_request_body,
    user_playlist_request_body, NeteaseAccount, NeteaseApiError, PlaylistSummary, QrLoginStatus,
    SongSummary,
};
use vrcx_0_contracts::external_api::ExternalWebExecuteRequest;
use vrcx_0_contracts::ConfigWriteEntry;

use crate::commands::blocking::run_blocking;
use crate::error::AppError;
use crate::state::AppState;

const NETEASE_API_BASE_URL: &str = "https://music.163.com";
const NETEASE_SESSION_COOKIE_CONFIG_KEY: &str = "VRCX_neteaseSessionCookie";
const NETEASE_SESSION_USERNAME_CONFIG_KEY: &str = "VRCX_neteaseSessionUsername";
const NETEASE_SESSION_UID_CONFIG_KEY: &str = "VRCX_neteaseSessionUid";
// 头像/会员类型只用于本地快速恢复界面，不参与任何鉴权。
const NETEASE_SESSION_AVATAR_CONFIG_KEY: &str = "VRCX_neteaseSessionAvatar";
const NETEASE_SESSION_VIP_TYPE_CONFIG_KEY: &str = "VRCX_neteaseSessionVipType";
const NETEASE_SESSION_COOKIE_NAME: &str = "MUSIC_U";
const NETEASE_REQUEST_TIMEOUT: Duration = Duration::from_secs(20);
const NETEASE_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

struct NeteaseHttpResponse {
    status: i32,
    data: String,
    set_cookies: Vec<String>,
}

struct StoredSession {
    cookie: Option<String>,
    nickname: Option<String>,
    uid: Option<i64>,
    avatar_url: Option<String>,
    vip_type: Option<i64>,
}

fn non_empty(value: String) -> Option<String> {
    let value = value.trim();
    (!value.is_empty()).then(|| value.to_string())
}

fn netease_error(error: NeteaseApiError) -> AppError {
    AppError::Custom(format!("{}: {}", error.prefix(), error.message))
}

fn netease_custom_error(message: impl Into<String>) -> AppError {
    AppError::Custom(format!("netease:error: {}", message.into()))
}

fn not_logged_in(message: &str) -> AppError {
    AppError::Custom(format!("netease:not_logged_in: {message}"))
}

fn classify_value(json: &Value) -> Result<&Value, AppError> {
    classify(json).map_err(netease_error)
}

async fn execute_netease_request(
    app_handle: &AppHandle,
    method: &str,
    path: &str,
    body: Option<String>,
    music_u: Option<&str>,
) -> Result<NeteaseHttpResponse, AppError> {
    // 隔离客户端：共享 jar 属于 VRChat 会话，不能混入网易云 cookie，也不能被
    // jar 自动带上其它账号的 cookie。
    let web = app_handle
        .state::<AppState>()
        .runtime_host()
        .web_client()
        .isolated_client()
        .ok_or_else(|| {
            AppError::WebClient("Netease API requires an isolated HTTP client.".into())
        })?;
    let mut headers = vec![
        (
            "Accept".to_string(),
            "application/json, text/plain, */*".to_string(),
        ),
        ("User-Agent".to_string(), NETEASE_USER_AGENT.to_string()),
        ("Referer".to_string(), "https://music.163.com/".to_string()),
        ("Origin".to_string(), "https://music.163.com".to_string()),
        // 只要 gzip：个别节点会把压缩方式标错，解压失败会让整次请求作废。
        ("Accept-Encoding".to_string(), "gzip".to_string()),
        ("Cookie".to_string(), cookie_header(music_u)),
    ];
    if body.is_some() {
        headers.push((
            "Content-Type".to_string(),
            "application/x-www-form-urlencoded".to_string(),
        ));
    }
    let mut attempt = 0;
    loop {
        attempt += 1;
        let mut request =
            ExternalWebExecuteRequest::new(format!("{NETEASE_API_BASE_URL}{path}"), method);
        request.headers = headers.clone();
        request.body = body.clone();
        request.follow_redirects = false;
        let result = tokio::time::timeout(
            NETEASE_REQUEST_TIMEOUT,
            web.execute_external_with_set_cookies(request),
        )
        .await
        .map_err(|_| AppError::WebClient("Netease API request timed out.".into()))?;
        match result {
            // 压缩内容偶发标错导致解压失败：这次响应不可用，原样再请求一次即可。
            Err(error)
                if attempt < 2 && error.to_string().contains("error decoding response body") =>
            {
                tokio::time::sleep(Duration::from_millis(400)).await;
                continue;
            }
            other => {
                let (status, data, set_cookies) = other?;
                if status < 0 {
                    return Err(AppError::WebClient(data));
                }
                tracing::debug!(
                    status,
                    body_len = data.len(),
                    set_cookie_count = set_cookies.len(),
                    "netease api response received"
                );
                return Ok(NeteaseHttpResponse {
                    status,
                    data,
                    set_cookies,
                });
            }
        }
    }
}

fn parse_json_body(response: &NeteaseHttpResponse) -> Result<Value, AppError> {
    serde_json::from_str::<Value>(&response.data).map_err(|error| {
        let snippet: String = response.data.chars().take(200).collect();
        netease_custom_error(format!(
            "HTTP {} invalid JSON response: {error}; body={snippet}",
            response.status
        ))
    })
}

async fn read_stored_session(app_handle: &AppHandle) -> Result<StoredSession, AppError> {
    let app_handle = app_handle.clone();
    run_blocking(
        "netease session read",
        move || -> Result<StoredSession, AppError> {
            let state = app_handle.state::<AppState>();
            let runtime_host = state.runtime_host();
            let cookie =
                non_empty(runtime_host.config_string(NETEASE_SESSION_COOKIE_CONFIG_KEY, ""));
            let nickname =
                non_empty(runtime_host.config_string(NETEASE_SESSION_USERNAME_CONFIG_KEY, ""));
            let uid = non_empty(runtime_host.config_string(NETEASE_SESSION_UID_CONFIG_KEY, ""))
                .and_then(|text| text.parse::<i64>().ok());
            let avatar_url =
                non_empty(runtime_host.config_string(NETEASE_SESSION_AVATAR_CONFIG_KEY, ""));
            let vip_type =
                non_empty(runtime_host.config_string(NETEASE_SESSION_VIP_TYPE_CONFIG_KEY, ""))
                    .and_then(|text| text.parse::<i64>().ok());
            Ok(StoredSession {
                cookie,
                nickname,
                uid,
                avatar_url,
                vip_type,
            })
        },
    )
    .await
}

async fn store_session(
    app_handle: &AppHandle,
    cookie: &str,
    account: &NeteaseAccount,
) -> Result<(), AppError> {
    let app_handle = app_handle.clone();
    let cookie = cookie.to_string();
    let account = account.clone();
    run_blocking("netease session store", move || -> Result<(), AppError> {
        let state = app_handle.state::<AppState>();
        state
            .runtime_host()
            .config_set_values(vec![
                ConfigWriteEntry {
                    key: NETEASE_SESSION_COOKIE_CONFIG_KEY.to_string(),
                    value: cookie,
                },
                ConfigWriteEntry {
                    key: NETEASE_SESSION_USERNAME_CONFIG_KEY.to_string(),
                    value: account.nickname,
                },
                ConfigWriteEntry {
                    key: NETEASE_SESSION_UID_CONFIG_KEY.to_string(),
                    value: account.uid.to_string(),
                },
                ConfigWriteEntry {
                    key: NETEASE_SESSION_AVATAR_CONFIG_KEY.to_string(),
                    value: account.avatar_url,
                },
                ConfigWriteEntry {
                    key: NETEASE_SESSION_VIP_TYPE_CONFIG_KEY.to_string(),
                    value: account.vip_type.to_string(),
                },
            ])
            .map_err(AppError::from)
    })
    .await
}

async fn store_cookie(app_handle: &AppHandle, cookie: String) -> Result<(), AppError> {
    let app_handle = app_handle.clone();
    run_blocking(
        "netease session cookie update",
        move || -> Result<(), AppError> {
            let state = app_handle.state::<AppState>();
            state
                .runtime_host()
                .config_set_values(vec![ConfigWriteEntry {
                    key: NETEASE_SESSION_COOKIE_CONFIG_KEY.to_string(),
                    value: cookie,
                }])
                .map_err(AppError::from)
        },
    )
    .await
}

async fn clear_session(app_handle: &AppHandle) -> Result<(), AppError> {
    let app_handle = app_handle.clone();
    run_blocking("netease logout", move || -> Result<(), AppError> {
        let state = app_handle.state::<AppState>();
        let runtime_host = state.runtime_host();
        runtime_host.config_remove_value(NETEASE_SESSION_COOKIE_CONFIG_KEY.to_string())?;
        runtime_host.config_remove_value(NETEASE_SESSION_USERNAME_CONFIG_KEY.to_string())?;
        runtime_host.config_remove_value(NETEASE_SESSION_UID_CONFIG_KEY.to_string())?;
        runtime_host.config_remove_value(NETEASE_SESSION_AVATAR_CONFIG_KEY.to_string())?;
        runtime_host.config_remove_value(NETEASE_SESSION_VIP_TYPE_CONFIG_KEY.to_string())?;
        Ok(())
    })
    .await
}

async fn apply_cookie_refresh(
    app_handle: &AppHandle,
    set_cookies: &[String],
) -> Result<(), AppError> {
    if let Some(cookie) = extract_cookie(set_cookies, NETEASE_SESSION_COOKIE_NAME) {
        store_cookie(app_handle, cookie).await?;
        tracing::debug!("netease session cookie refreshed from response");
    }
    Ok(())
}

async fn send_json_with_session(
    app_handle: &AppHandle,
    method: &str,
    path: &str,
    body: Option<String>,
) -> Result<Value, AppError> {
    let session = read_stored_session(app_handle).await?;
    let response =
        execute_netease_request(app_handle, method, path, body, session.cookie.as_deref()).await?;
    apply_cookie_refresh(app_handle, &response.set_cookies).await?;
    parse_json_body(&response)
}

fn session_json(account: &NeteaseAccount) -> Value {
    json!({
        "loggedIn": true,
        "uid": account.uid,
        "nickname": account.nickname.clone(),
        "avatarUrl": account.avatar_url.clone(),
        "vipType": account.vip_type,
    })
}

fn song_json(song: &SongSummary) -> Value {
    json!({
        "id": song.id,
        "name": &song.name,
        "artists": &song.artists,
        "album": &song.album,
        "picUrl": &song.pic_url,
        "durationMs": song.duration_ms,
    })
}

fn playlist_json(summary: &PlaylistSummary) -> Value {
    json!({
        "id": summary.id,
        "name": &summary.name,
        "coverImgUrl": &summary.cover_img_url,
        "trackCount": summary.track_count,
        "creatorNickname": &summary.creator_nickname,
        "subscribed": summary.subscribed,
    })
}

fn daily_song_items(json: &Value) -> Option<&[Value]> {
    json.pointer("/data/dailySongs")
        .and_then(Value::as_array)
        .or_else(|| json.get("recommend").and_then(Value::as_array))
        .or_else(|| json.pointer("/data/recommend").and_then(Value::as_array))
        .map(Vec::as_slice)
}

async fn fetch_daily_recommend(
    app_handle: &AppHandle,
    path: &str,
    cookie: &str,
) -> Result<Value, AppError> {
    let response = execute_netease_request(app_handle, "POST", path, None, Some(cookie)).await?;
    apply_cookie_refresh(app_handle, &response.set_cookies).await?;
    parse_json_body(&response)
}

#[tauri::command]
#[specta::specta]
pub async fn netease__session_get(app_handle: AppHandle) -> Result<Value, AppError> {
    // 只读本地配置、不发网络请求：界面可立即渲染，会话有效性由具体接口调用校验。
    let session = read_stored_session(&app_handle).await?;
    let logged_in = session.cookie.is_some();
    Ok(json!({
        "loggedIn": logged_in,
        "uid": if logged_in { session.uid.unwrap_or(0) } else { 0 },
        "nickname": if logged_in { session.nickname.unwrap_or_default() } else { String::new() },
        "avatarUrl": if logged_in { session.avatar_url.unwrap_or_default() } else { String::new() },
        "vipType": if logged_in { session.vip_type.unwrap_or(0) } else { 0 },
    }))
}

#[tauri::command]
#[specta::specta]
pub async fn netease__logout(app_handle: AppHandle) -> Result<(), AppError> {
    // 服务端没有可依赖的登出端点，本地删掉 cookie 即视为退出。
    clear_session(&app_handle).await
}

#[tauri::command]
#[specta::specta]
pub async fn netease__qr_new(app_handle: AppHandle) -> Result<Value, AppError> {
    let response = execute_netease_request(
        &app_handle,
        "POST",
        "/api/login/qrcode/unikey",
        Some("type=1".to_string()),
        None,
    )
    .await?;
    let json = parse_json_body(&response)?;
    let classified = classify_value(&json)?;
    let unikey = classified
        .get("unikey")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            netease_custom_error(format!(
                "QR unikey missing (code {})",
                classified.get("code").and_then(Value::as_i64).unwrap_or(0)
            ))
        })?
        .to_string();
    let login_url = qr_login_url(&unikey);
    let qr_image_data_url = tokio::task::spawn_blocking(move || -> Result<String, AppError> {
        let code = qrcode::QrCode::new(login_url.as_bytes())
            .map_err(|error| netease_custom_error(format!("QR encode failed: {error}")))?;
        let module_count = code.width() as u32;
        let modules = code
            .to_colors()
            .into_iter()
            .map(|color| color == qrcode::Color::Dark)
            .collect::<Vec<_>>();
        // qrcode 的 `image` feature 没把 `image` 暴露成壳的直接依赖，这里直接拿模块矩阵
        // 自己编码 8 位灰度 PNG（不压缩 deflate，二维码图很小）。
        let (width, height, pixels) = qr_gray_image(&modules, module_count, 220, 2);
        let png = encode_png_gray(width, height, &pixels);
        if png.is_empty() {
            return Err(netease_custom_error("QR image is empty"));
        }
        Ok(png_data_url(&png))
    })
    .await
    .map_err(|error| netease_custom_error(format!("QR render task failed: {error}")))??;
    Ok(json!({
        "unikey": unikey,
        "qrImageDataUrl": qr_image_data_url,
    }))
}

#[tauri::command]
#[specta::specta]
pub async fn netease__qr_poll(app_handle: AppHandle, unikey: String) -> Result<Value, AppError> {
    let unikey = unikey.trim().to_string();
    if unikey.is_empty() {
        return Err(netease_custom_error("unikey is empty"));
    }
    // 必须走 `/api/` 前缀：不带前缀的 `/login/qrcode/client/login` 会被 302 到 404 页。
    let response = execute_netease_request(
        &app_handle,
        "POST",
        "/api/login/qrcode/client/login",
        Some(qr_poll_request_body(&unikey)),
        None,
    )
    .await?;
    let json = parse_json_body(&response)?;
    let code = json
        .get("code")
        .and_then(Value::as_i64)
        .or_else(|| {
            json.get("code")
                .and_then(Value::as_str)
                .and_then(|text| text.parse().ok())
        })
        .unwrap_or(0);
    let status = qr_status_from_response(code);
    if status != QrLoginStatus::Confirmed {
        return Ok(json!({
            "status": status.as_str(),
            "code": code,
            "session": Value::Null,
        }));
    }
    let mut cookie = extract_cookie(&response.set_cookies, NETEASE_SESSION_COOKIE_NAME);
    if cookie.is_none() {
        // 少数版本把整段 cookie 放在响应体 `cookie` 字段里。
        if let Some(cookie_text) = json.get("cookie").and_then(Value::as_str) {
            cookie = extract_cookie(&[cookie_text.to_string()], NETEASE_SESSION_COOKIE_NAME);
        }
    }
    let Some(cookie) = cookie else {
        return Err(netease_custom_error(format!(
            "QR confirmed but {NETEASE_SESSION_COOKIE_NAME} cookie is missing"
        )));
    };
    // 先拿新 cookie 查资料，成功后再落盘，避免资料接口失败时留下半登录状态。
    let profile_response = execute_netease_request(
        &app_handle,
        "POST",
        "/api/nuser/account/get",
        Some(String::new()),
        Some(&cookie),
    )
    .await?;
    let profile_json = parse_json_body(&profile_response)?;
    let account = account_from_response(&profile_json).map_err(netease_error)?;
    let final_cookie = extract_cookie(&profile_response.set_cookies, NETEASE_SESSION_COOKIE_NAME)
        .unwrap_or(cookie);
    store_session(&app_handle, &final_cookie, &account).await?;
    tracing::debug!(uid = account.uid, "netease QR login confirmed");
    Ok(json!({
        "status": status.as_str(),
        "code": code,
        "session": session_json(&account),
    }))
}

#[tauri::command]
#[specta::specta]
pub async fn netease__search(
    app_handle: AppHandle,
    keyword: String,
    limit: Option<u32>,
    offset: Option<u32>,
) -> Result<Value, AppError> {
    let keyword = keyword.trim();
    if keyword.is_empty() {
        return Ok(json!({ "songs": [], "songCount": 0 }));
    }
    let body = search_request_body(keyword, limit.unwrap_or(30), offset.unwrap_or(0));
    let json = send_json_with_session(&app_handle, "POST", "/api/search/get", Some(body)).await?;
    let classified = classify_value(&json)?;
    let result = classified.get("result").unwrap_or(classified);
    let songs: Vec<Value> = result
        .get("songs")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .map(|item| song_json(&song_from_search_item(item)))
                .collect()
        })
        .unwrap_or_default();
    let song_count = result
        .get("songCount")
        .and_then(Value::as_u64)
        .unwrap_or(songs.len() as u64);
    Ok(json!({ "songs": songs, "songCount": song_count }))
}

#[tauri::command]
#[specta::specta]
pub async fn netease__my_playlists(app_handle: AppHandle) -> Result<Value, AppError> {
    let session = read_stored_session(&app_handle).await?;
    let Some(cookie) = session.cookie else {
        return Err(not_logged_in("netease account is not logged in"));
    };
    let uid = session
        .uid
        .filter(|uid| *uid > 0)
        .ok_or_else(|| not_logged_in("netease uid is missing"))?;
    let response = execute_netease_request(
        &app_handle,
        "POST",
        "/api/user/playlist",
        Some(user_playlist_request_body(uid)),
        Some(&cookie),
    )
    .await?;
    apply_cookie_refresh(&app_handle, &response.set_cookies).await?;
    let json = parse_json_body(&response)?;
    let classified = classify_value(&json)?;
    let playlist = classified
        .get("playlist")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let (created, collected) = playlist_split(&playlist, uid);
    let to_values = |items: &[Value]| -> Vec<Value> {
        items
            .iter()
            .map(|item| playlist_json(&playlist_summary(item, uid)))
            .collect()
    };
    Ok(json!({
        "created": to_values(&created),
        "collected": to_values(&collected),
    }))
}

#[tauri::command]
#[specta::specta]
pub async fn netease__playlist_detail(app_handle: AppHandle, id: i64) -> Result<Value, AppError> {
    if id <= 0 {
        return Err(netease_custom_error("playlist id is invalid"));
    }
    let json = send_json_with_session(
        &app_handle,
        "POST",
        "/api/v6/playlist/detail",
        Some(playlist_detail_request_body(id)),
    )
    .await?;
    let classified = classify_value(&json)?;
    let playlist = classified
        .get("playlist")
        .filter(|value| !value.is_null())
        .ok_or_else(|| netease_custom_error("playlist not found"))?;
    let playlist_id = playlist.get("id").and_then(Value::as_i64).unwrap_or(id);
    let name = playlist
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let cover_img_url = playlist
        .get("coverImgUrl")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let declared_track_count = playlist
        .get("trackCount")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let track_ids: Vec<i64> = playlist
        .get("trackIds")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.get("id").and_then(Value::as_i64))
                .collect()
        })
        .unwrap_or_default();
    let mut songs: Vec<SongSummary> = playlist
        .get("tracks")
        .and_then(Value::as_array)
        .map(|items| items.iter().map(song_from_playlist_track).collect())
        .unwrap_or_default();

    if !track_ids.is_empty() {
        let existing: HashSet<i64> = songs.iter().map(|song| song.id).collect();
        let missing: Vec<i64> = track_ids
            .iter()
            .copied()
            .filter(|track_id| !existing.contains(track_id))
            .collect();
        if !missing.is_empty() {
            let detail_json = send_json_with_session(
                &app_handle,
                "POST",
                "/api/v3/song/detail",
                Some(song_detail_request_body(&missing)),
            )
            .await?;
            let detail = classify_value(&detail_json)?;
            if let Some(detail_songs) = detail.get("songs").and_then(Value::as_array) {
                songs.extend(detail_songs.iter().map(song_from_playlist_track));
            }
        }
        // 按 trackIds 顺序输出；缺失详情的 id 不补空条目。
        let mut by_id: HashMap<i64, SongSummary> =
            songs.into_iter().map(|song| (song.id, song)).collect();
        let mut ordered = Vec::with_capacity(by_id.len());
        for track_id in &track_ids {
            if let Some(song) = by_id.remove(track_id) {
                ordered.push(song);
            }
        }
        let mut leftovers: Vec<SongSummary> = by_id.into_values().collect();
        leftovers.sort_by_key(|song| song.id);
        ordered.extend(leftovers);
        songs = ordered;
    }

    let tracks: Vec<Value> = songs.iter().map(song_json).collect();
    let track_count = if declared_track_count > 0 {
        declared_track_count
    } else {
        tracks.len() as u64
    };
    Ok(json!({
        "id": playlist_id,
        "name": name,
        "coverImgUrl": cover_img_url,
        "trackCount": track_count,
        "tracks": tracks,
    }))
}

#[tauri::command]
#[specta::specta]
pub async fn netease__daily_recommend(app_handle: AppHandle) -> Result<Value, AppError> {
    let session = read_stored_session(&app_handle).await?;
    let Some(cookie) = session.cookie else {
        return Err(not_logged_in("netease account is not logged in"));
    };
    let first =
        fetch_daily_recommend(&app_handle, "/api/v3/discovery/recommend/songs", &cookie).await;
    let json = match first {
        Ok(value) if daily_song_items(&value).is_some() => value,
        Ok(value) => {
            // v3 接口偶尔对老账号返回错误，回退旧接口；旧接口也没歌单就保留 v3 响应让
            // classify 暴露服务端错误。
            match fetch_daily_recommend(&app_handle, "/api/discovery/recommend/songs", &cookie)
                .await
            {
                Ok(fallback) if daily_song_items(&fallback).is_some() => fallback,
                Ok(_) | Err(_) => value,
            }
        }
        Err(error) => {
            match fetch_daily_recommend(&app_handle, "/api/discovery/recommend/songs", &cookie)
                .await
            {
                Ok(fallback) => fallback,
                Err(_) => return Err(error),
            }
        }
    };
    let classified = classify_value(&json)?;
    let songs: Vec<Value> = daily_song_items(classified)
        .unwrap_or(&[])
        .iter()
        .map(|item| song_json(&song_from_daily(item)))
        .collect();
    let date = chrono::Local::now().format("%Y-%m-%d").to_string();
    Ok(json!({ "date": date, "songs": songs }))
}

#[tauri::command]
#[specta::specta]
pub async fn netease__song_urls(
    app_handle: AppHandle,
    ids: Vec<i64>,
    level: Option<String>,
) -> Result<Value, AppError> {
    if ids.is_empty() {
        return Ok(Value::Array(Vec::new()));
    }
    let body = song_urls_request_body(&ids, level.as_deref().unwrap_or(""));
    let json = send_json_with_session(
        &app_handle,
        "POST",
        "/api/song/enhance/player/url/v1",
        Some(body),
    )
    .await?;
    let classified = classify_value(&json)?;
    let items: Vec<Value> = classified
        .get("data")
        .and_then(Value::as_array)
        .map(|entries| {
            entries
                .iter()
                .map(|item| {
                    json!({
                        "id": item.get("id").and_then(Value::as_i64).unwrap_or(0),
                        "url": item.get("url").and_then(Value::as_str).unwrap_or(""),
                        "br": item.get("br").and_then(Value::as_i64).unwrap_or(0),
                        "level": item.get("level").and_then(Value::as_str).unwrap_or(""),
                        "code": item.get("code").and_then(Value::as_i64).unwrap_or(0),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(Value::Array(items))
}

#[tauri::command]
#[specta::specta]
pub async fn netease__lyric(app_handle: AppHandle, id: i64) -> Result<Value, AppError> {
    if id <= 0 {
        return Err(netease_custom_error("song id is invalid"));
    }
    let path = lyric_request_path(id);
    let json = send_json_with_session(&app_handle, "GET", &path, None).await?;
    classify_value(&json)?;
    let lyric = parse_lyric(&json);
    Ok(json!({
        "original": lyric.original,
        "translation": lyric.translation,
    }))
}

#[tauri::command]
#[specta::specta]
pub async fn netease__export_cookie(app_handle: AppHandle) -> Result<String, AppError> {
    // 只交给本应用自己的本地界面，用于导入网站绑定的 cookie 输入框。
    let session = read_stored_session(&app_handle).await?;
    let Some(cookie) = session.cookie else {
        return Err(not_logged_in("netease account is not logged in"));
    };
    Ok(format!("{NETEASE_SESSION_COOKIE_NAME}={cookie}"))
}
