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
use thirdparty_api::netease_client::{
    album_card_from_item, album_info_from_response, album_request_path, artist_albums_request_body,
    artist_albums_request_path, artist_info_from_response, artist_request_path, clamp_limit,
    clamp_required_limit, comment_from_item, comments_request_path, cover_data_url,
    is_allowed_cover_url, item_ids, lyric_lines_from_response, lyric_lines_request_path,
    missing_track_ids, new_albums_request_body, new_songs_area_id, new_songs_request_body,
    normalize_area, normalize_cover_url, normalize_playlist_order, normalize_search_kind,
    ordered_tracks, playlist_card_from_item, playlist_categories_from_response,
    playlist_info_from_playlist, playlist_track_ids, recommend_playlists_request_body,
    response_message, search_by_from_response, search_by_request_body, search_suggest_request_path,
    search_suggestions_from_response, song_detail_batches, song_url_item_usable,
    song_url_level_candidates, song_url_request_body, song_url_result, top_playlists_request_body,
    toplist_card_from_item, track_fee_from_detail, tracks_from_values, validate_track_ids,
    ARTIST_ALBUMS_LIMIT_MAX, COVER_MAX_BYTES, NEW_ALBUMS_LIMIT_MAX, NEW_SONGS_LIMIT_DEFAULT,
    NEW_SONGS_LIMIT_MAX, PLAYLIST_INFO_MAX_TRACKS, RECOMMEND_PLAYLIST_LIMIT_DEFAULT,
    RECOMMEND_PLAYLIST_LIMIT_MAX, SEARCH_BY_LIMIT_DEFAULT, SEARCH_BY_LIMIT_MAX,
    SONG_COMMENTS_LIMIT_DEFAULT, SONG_COMMENTS_LIMIT_MAX, TOP_PLAYLISTS_LIMIT_MAX,
    TRACK_DETAIL_MAX_IDS,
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

/// 网易云图床有些地址是不加密的 http，在软件内置网页里加载不出来：统一换成 https。
fn secure_image_url(url: &str) -> String {
    match url.strip_prefix("http://") {
        Some(rest) => format!("https://{rest}"),
        None => url.to_string(),
    }
}

fn session_json(account: &NeteaseAccount) -> Value {
    json!({
        "loggedIn": true,
        "uid": account.uid,
        "nickname": account.nickname.clone(),
        "avatarUrl": secure_image_url(&account.avatar_url),
        "vipType": account.vip_type,
    })
}

fn song_json(song: &SongSummary) -> Value {
    json!({
        "id": song.id,
        "name": &song.name,
        "artists": &song.artists,
        "album": &song.album,
        "picUrl": secure_image_url(&song.pic_url),
        "durationMs": song.duration_ms,
    })
}

fn playlist_json(summary: &PlaylistSummary) -> Value {
    json!({
        "id": summary.id,
        "name": &summary.name,
        "coverImgUrl": secure_image_url(&summary.cover_img_url),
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

//------------------------------------------------------------------------------
// 只读客户端接口（歌曲详情、播放地址、发现、搜索、歌手 / 专辑、评论、歌词、封面）

#[tauri::command]
#[specta::specta]
pub async fn netease__track_detail(
    app_handle: AppHandle,
    ids: Vec<i64>,
) -> Result<Value, AppError> {
    let ids = validate_track_ids(&ids).map_err(|message| netease_custom_error(message))?;
    let json = send_json_with_session(
        &app_handle,
        "POST",
        "/api/v3/song/detail",
        Some(song_detail_request_body(&ids)),
    )
    .await?;
    let classified = classify_value(&json)?;
    let songs = classified
        .get("songs")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    Ok(json!({ "tracks": ordered_tracks(&songs, &ids) }))
}

#[tauri::command]
#[specta::specta]
pub async fn netease__song_url(
    app_handle: AppHandle,
    id: i64,
    level: Option<String>,
) -> Result<Value, AppError> {
    if id <= 0 {
        return Err(netease_custom_error("song id is invalid"));
    }
    let requested_level = level.unwrap_or_default();
    let mut last_item: Option<Value> = None;
    let mut last_message: Option<String> = None;
    // 请求的音质 → exhigh → standard；拿不到地址时响应里的 code 可能不是 200，
    // 这里不走 classify，直接按约定分类返回，避免整个命令报错。
    for candidate in song_url_level_candidates(&requested_level) {
        let body = song_url_request_body(id, candidate);
        let json = match send_json_with_session(
            &app_handle,
            "POST",
            "/api/song/enhance/player/url/v1",
            Some(body),
        )
        .await
        {
            Ok(json) => json,
            Err(_) => continue,
        };
        if let Some(message) = response_message(&json) {
            last_message = Some(message);
        }
        let Some(item) = json
            .get("data")
            .and_then(Value::as_array)
            .and_then(|entries| entries.first())
            .cloned()
        else {
            continue;
        };
        if song_url_item_usable(&item) {
            return Ok(song_url_result(Some(&item), id, None, None));
        }
        if let Some(message) = response_message(&item) {
            last_message = Some(message);
        }
        last_item = Some(item);
    }
    // 所有音质都没拿到：用歌曲详情里的 fee 区分 vip / copyright。
    let mut fallback_fee = last_item
        .as_ref()
        .and_then(|item| item.get("fee"))
        .and_then(Value::as_i64);
    if fallback_fee.is_none() {
        if let Ok(detail_json) = send_json_with_session(
            &app_handle,
            "POST",
            "/api/v3/song/detail",
            Some(song_detail_request_body(&[id])),
        )
        .await
        {
            fallback_fee = track_fee_from_detail(&detail_json, id);
        }
    }
    Ok(song_url_result(
        last_item.as_ref(),
        id,
        fallback_fee,
        last_message.as_deref(),
    ))
}

#[tauri::command]
#[specta::specta]
pub async fn netease__personal_fm(app_handle: AppHandle) -> Result<Value, AppError> {
    let session = read_stored_session(&app_handle).await?;
    if session.cookie.is_none() {
        return Err(not_logged_in("netease account is not logged in"));
    }
    let json = send_json_with_session(
        &app_handle,
        "POST",
        "/api/v1/radio/get",
        Some(String::new()),
    )
    .await?;
    let classified = classify_value(&json)?;
    let items = classified
        .get("data")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let ids = item_ids(&items);
    let tracks = if ids.is_empty() {
        Vec::new()
    } else {
        // 私人 FM 的条目是旧字段形状，按 id 取一次歌曲详情统一成新结构。
        let detail_ids: Vec<i64> = ids.iter().copied().take(TRACK_DETAIL_MAX_IDS).collect();
        match send_json_with_session(
            &app_handle,
            "POST",
            "/api/v3/song/detail",
            Some(song_detail_request_body(&detail_ids)),
        )
        .await
        {
            Ok(detail_json) => {
                let songs = classify_value(&detail_json)
                    .ok()
                    .and_then(|detail| detail.get("songs"))
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                let ordered = ordered_tracks(&songs, &detail_ids);
                if ordered.is_empty() {
                    tracks_from_values(&items)
                } else {
                    ordered
                }
            }
            Err(_) => tracks_from_values(&items),
        }
    };
    let remaining = classified
        .get("remaining")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    Ok(json!({ "tracks": tracks, "remaining": remaining }))
}

#[tauri::command]
#[specta::specta]
pub async fn netease__recommend_playlists(
    app_handle: AppHandle,
    limit: Option<u32>,
) -> Result<Value, AppError> {
    let limit = clamp_limit(
        limit,
        RECOMMEND_PLAYLIST_LIMIT_DEFAULT,
        RECOMMEND_PLAYLIST_LIMIT_MAX,
    );
    let json = send_json_with_session(
        &app_handle,
        "POST",
        "/api/personalized/playlist",
        Some(recommend_playlists_request_body(limit)),
    )
    .await?;
    let classified = classify_value(&json)?;
    let playlists: Vec<Value> = classified
        .get("result")
        .and_then(Value::as_array)
        .map(|items| items.iter().map(playlist_card_from_item).collect())
        .unwrap_or_default();
    Ok(json!({ "playlists": playlists }))
}

#[tauri::command]
#[specta::specta]
pub async fn netease__new_albums(
    app_handle: AppHandle,
    area: Option<String>,
    offset: u32,
    limit: u32,
) -> Result<Value, AppError> {
    let area = normalize_area(area.as_deref());
    let limit = clamp_required_limit(limit, NEW_ALBUMS_LIMIT_MAX);
    let json = send_json_with_session(
        &app_handle,
        "POST",
        "/api/album/new",
        Some(new_albums_request_body(area, offset, limit)),
    )
    .await?;
    let classified = classify_value(&json)?;
    let albums: Vec<Value> = classified
        .get("albums")
        .and_then(Value::as_array)
        .map(|items| items.iter().map(album_card_from_item).collect())
        .unwrap_or_default();
    let total = classified
        .get("total")
        .and_then(Value::as_u64)
        .unwrap_or(albums.len() as u64);
    let more = classified
        .get("more")
        .and_then(Value::as_bool)
        .unwrap_or((offset as u64 + albums.len() as u64) < total);
    Ok(json!({ "albums": albums, "total": total, "more": more }))
}

#[tauri::command]
#[specta::specta]
pub async fn netease__new_songs(
    app_handle: AppHandle,
    area: Option<String>,
    limit: Option<u32>,
) -> Result<Value, AppError> {
    let limit = clamp_limit(limit, NEW_SONGS_LIMIT_DEFAULT, NEW_SONGS_LIMIT_MAX) as usize;
    let area_id = new_songs_area_id(area.as_deref());
    let json = send_json_with_session(
        &app_handle,
        "POST",
        "/api/v1/discovery/new/songs",
        Some(new_songs_request_body(area_id, limit as u32)),
    )
    .await?;
    let classified = classify_value(&json)?;
    let data = classified
        .get("data")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    // 接口固定返回 100 首，条数按 limit 截断。
    let tracks = tracks_from_values(&data[..data.len().min(limit)]);
    Ok(json!({ "tracks": tracks }))
}

#[tauri::command]
#[specta::specta]
pub async fn netease__toplists(app_handle: AppHandle) -> Result<Value, AppError> {
    let json = send_json_with_session(
        &app_handle,
        "POST",
        "/api/toplist/detail",
        Some(String::new()),
    )
    .await?;
    let classified = classify_value(&json)?;
    let lists: Vec<Value> = classified
        .get("list")
        .and_then(Value::as_array)
        .map(|items| items.iter().map(toplist_card_from_item).collect())
        .unwrap_or_default();
    Ok(json!({ "lists": lists }))
}

#[tauri::command]
#[specta::specta]
pub async fn netease__playlist_categories(app_handle: AppHandle) -> Result<Value, AppError> {
    // 实测 /api/playlist/catlist、/api/playlist/list/detail、/api/playlist/hot 都是 404，
    // 只有 /api/playlist/tags 匿名可用（返回 tags[] 与 categories 映射）。
    let json = send_json_with_session(&app_handle, "GET", "/api/playlist/tags", None).await?;
    let classified = classify_value(&json)?;
    Ok(playlist_categories_from_response(classified))
}

#[tauri::command]
#[specta::specta]
pub async fn netease__top_playlists(
    app_handle: AppHandle,
    category: String,
    order: Option<String>,
    offset: u32,
    limit: u32,
) -> Result<Value, AppError> {
    let category = category.trim().to_string();
    let order = normalize_playlist_order(order.as_deref());
    let limit = clamp_required_limit(limit, TOP_PLAYLISTS_LIMIT_MAX);
    let json = send_json_with_session(
        &app_handle,
        "POST",
        "/api/playlist/list",
        Some(top_playlists_request_body(&category, order, offset, limit)),
    )
    .await?;
    let classified = classify_value(&json)?;
    let playlists: Vec<Value> = classified
        .get("playlists")
        .and_then(Value::as_array)
        .map(|items| items.iter().map(playlist_card_from_item).collect())
        .unwrap_or_default();
    let total = classified
        .get("total")
        .and_then(Value::as_u64)
        .unwrap_or(playlists.len() as u64);
    let more = classified
        .get("more")
        .and_then(Value::as_bool)
        .unwrap_or((offset as u64 + playlists.len() as u64) < total);
    Ok(json!({ "playlists": playlists, "total": total, "more": more }))
}

#[tauri::command]
#[specta::specta]
pub async fn netease__playlist_info(app_handle: AppHandle, id: i64) -> Result<Value, AppError> {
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
    if json.get("code").and_then(Value::as_i64) == Some(404) {
        return Err(netease_custom_error("playlist not found"));
    }
    let classified = classify_value(&json)?;
    let playlist = classified
        .get("playlist")
        .filter(|value| !value.is_null())
        .ok_or_else(|| netease_custom_error("playlist not found"))?;
    let mut info = playlist_info_from_playlist(playlist);
    if info.get("id").and_then(Value::as_i64) == Some(0) {
        info["id"] = json!(id);
    }
    let track_ids = playlist_track_ids(playlist);
    // 首批详情最多 500 首：先拿歌单自带的 tracks，不够的按 id 分批补详情。
    let wanted: Vec<i64> = track_ids
        .iter()
        .copied()
        .take(PLAYLIST_INFO_MAX_TRACKS)
        .collect();
    let mut songs: Vec<Value> = playlist
        .get("tracks")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let missing = missing_track_ids(&songs, &wanted);
    for batch in song_detail_batches(&missing) {
        let detail_json = send_json_with_session(
            &app_handle,
            "POST",
            "/api/v3/song/detail",
            Some(song_detail_request_body(&batch)),
        )
        .await?;
        let detail = classify_value(&detail_json)?;
        if let Some(entries) = detail.get("songs").and_then(Value::as_array) {
            songs.extend(entries.iter().cloned());
        }
    }
    info["tracks"] = json!(ordered_tracks(&songs, &wanted));
    Ok(info)
}

#[tauri::command]
#[specta::specta]
pub async fn netease__search_by(
    app_handle: AppHandle,
    kind: String,
    keyword: String,
    limit: Option<u32>,
    offset: Option<u32>,
) -> Result<Value, AppError> {
    let kind = normalize_search_kind(&kind).map_err(|message| netease_custom_error(message))?;
    let keyword = keyword.trim();
    if keyword.is_empty() {
        return Ok(json!({ "items": [], "total": 0, "more": false }));
    }
    let limit = clamp_limit(limit, SEARCH_BY_LIMIT_DEFAULT, SEARCH_BY_LIMIT_MAX);
    let offset = offset.unwrap_or(0);
    let json = send_json_with_session(
        &app_handle,
        "POST",
        "/api/search/get",
        Some(search_by_request_body(kind, keyword, limit, offset)),
    )
    .await?;
    let classified = classify_value(&json)?;
    Ok(search_by_from_response(kind, classified, offset))
}

#[tauri::command]
#[specta::specta]
pub async fn netease__search_suggest(
    app_handle: AppHandle,
    keyword: String,
) -> Result<Value, AppError> {
    let keyword = keyword.trim();
    if keyword.is_empty() {
        return Ok(json!({ "suggestions": [] }));
    }
    let path = search_suggest_request_path(keyword);
    let json = send_json_with_session(&app_handle, "GET", &path, None).await?;
    let classified = classify_value(&json)?;
    Ok(json!({
        "suggestions": search_suggestions_from_response(classified),
    }))
}

#[tauri::command]
#[specta::specta]
pub async fn netease__artist(app_handle: AppHandle, id: i64) -> Result<Value, AppError> {
    if id <= 0 {
        return Err(netease_custom_error("artist id is invalid"));
    }
    let path = artist_request_path(id);
    let json = send_json_with_session(&app_handle, "GET", &path, None).await?;
    if json.get("code").and_then(Value::as_i64) == Some(404) {
        return Err(netease_custom_error("artist not found"));
    }
    let classified = classify_value(&json)?;
    artist_info_from_response(classified).ok_or_else(|| netease_custom_error("artist not found"))
}

#[tauri::command]
#[specta::specta]
pub async fn netease__artist_albums(
    app_handle: AppHandle,
    id: i64,
    offset: u32,
    limit: u32,
) -> Result<Value, AppError> {
    if id <= 0 {
        return Err(netease_custom_error("artist id is invalid"));
    }
    let limit = clamp_required_limit(limit, ARTIST_ALBUMS_LIMIT_MAX);
    let path = artist_albums_request_path(id);
    let json = send_json_with_session(
        &app_handle,
        "POST",
        &path,
        Some(artist_albums_request_body(offset, limit)),
    )
    .await?;
    if json.get("code").and_then(Value::as_i64) == Some(404) {
        return Err(netease_custom_error("artist not found"));
    }
    let classified = classify_value(&json)?;
    let albums: Vec<Value> = classified
        .get("hotAlbums")
        .and_then(Value::as_array)
        .map(|items| items.iter().map(album_card_from_item).collect())
        .unwrap_or_default();
    let more = classified
        .get("more")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    Ok(json!({ "albums": albums, "more": more }))
}

#[tauri::command]
#[specta::specta]
pub async fn netease__album(app_handle: AppHandle, id: i64) -> Result<Value, AppError> {
    if id <= 0 {
        return Err(netease_custom_error("album id is invalid"));
    }
    let path = album_request_path(id);
    let json = send_json_with_session(&app_handle, "GET", &path, None).await?;
    if json.get("code").and_then(Value::as_i64) == Some(404) {
        return Err(netease_custom_error("album not found"));
    }
    let classified = classify_value(&json)?;
    album_info_from_response(classified).ok_or_else(|| netease_custom_error("album not found"))
}

#[tauri::command]
#[specta::specta]
pub async fn netease__song_comments(
    app_handle: AppHandle,
    id: i64,
    page: u32,
    limit: Option<u32>,
) -> Result<Value, AppError> {
    if id <= 0 {
        return Err(netease_custom_error("song id is invalid"));
    }
    let page = page.max(1);
    let limit = clamp_limit(limit, SONG_COMMENTS_LIMIT_DEFAULT, SONG_COMMENTS_LIMIT_MAX);
    let offset = (page - 1).saturating_mul(limit);
    let path = comments_request_path(id, limit, offset);
    let json = send_json_with_session(&app_handle, "GET", &path, None).await?;
    let classified = classify_value(&json)?;
    let comments: Vec<Value> = classified
        .get("comments")
        .and_then(Value::as_array)
        .map(|items| items.iter().map(comment_from_item).collect())
        .unwrap_or_default();
    // 热门评论只有第一页才带。
    let hot: Vec<Value> = if page == 1 {
        classified
            .get("hotComments")
            .and_then(Value::as_array)
            .map(|items| items.iter().map(comment_from_item).collect())
            .unwrap_or_default()
    } else {
        Vec::new()
    };
    let total = classified.get("total").and_then(Value::as_u64).unwrap_or(0);
    let more = classified
        .get("more")
        .and_then(Value::as_bool)
        .unwrap_or((offset as u64 + comments.len() as u64) < total);
    Ok(json!({
        "total": total,
        "hot": hot,
        "comments": comments,
        "more": more,
    }))
}

#[tauri::command]
#[specta::specta]
pub async fn netease__lyric_lines(app_handle: AppHandle, id: i64) -> Result<Value, AppError> {
    if id <= 0 {
        return Err(netease_custom_error("song id is invalid"));
    }
    let path = lyric_lines_request_path(id);
    let json = send_json_with_session(&app_handle, "GET", &path, None).await?;
    let classified = classify_value(&json)?;
    Ok(lyric_lines_from_response(classified))
}

#[tauri::command]
#[specta::specta]
pub async fn netease__cover_data_url(
    app_handle: AppHandle,
    url: String,
) -> Result<String, AppError> {
    let url = normalize_cover_url(&url).map_err(|message| netease_custom_error(message))?;
    // 走桌面壳同一套代理配置下载原始字节（不经过内置网页，避免跨域限制）。
    let proxy_url = app_handle
        .state::<AppState>()
        .runtime_host()
        .web_client()
        .proxy_url()
        .map(str::to_string);
    let client = super::media_transfer::build_download_client(proxy_url.as_deref())?;
    let response = tokio::time::timeout(
        NETEASE_REQUEST_TIMEOUT,
        client
            .get(&url)
            .header(reqwest::header::USER_AGENT, NETEASE_USER_AGENT)
            .header(reqwest::header::ACCEPT, "image/*,*/*;q=0.8")
            .send(),
    )
    .await
    .map_err(|_| AppError::WebClient("Netease cover request timed out.".into()))?
    .map_err(|error| AppError::WebClient(error.to_string()))?;
    let status = response.status();
    if !status.is_success() {
        return Err(netease_custom_error(format!(
            "cover request failed with HTTP {}",
            status.as_u16()
        )));
    }
    // 重定向后的最终地址也必须在允许的域名内。
    if !is_allowed_cover_url(response.url().as_str()) {
        return Err(netease_custom_error("cover redirect host is not allowed"));
    }
    if let Some(length) = response.content_length() {
        if length > COVER_MAX_BYTES as u64 {
            return Err(netease_custom_error(format!(
                "cover image is too large ({length} > {COVER_MAX_BYTES} bytes)"
            )));
        }
    }
    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .map(ToOwned::to_owned);
    let bytes = tokio::time::timeout(NETEASE_REQUEST_TIMEOUT, response.bytes())
        .await
        .map_err(|_| AppError::WebClient("Netease cover response timed out.".into()))?
        .map_err(|error| AppError::WebClient(error.to_string()))?;
    cover_data_url(content_type.as_deref(), &bytes).map_err(|message| netease_custom_error(message))
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;
    use std::time::Duration;

    use super::NETEASE_USER_AGENT;
    use serde_json::Value;
    use thirdparty_api::netease_client::{
        album_card_from_item, album_info_from_response, artist_info_from_response,
        comment_from_item, lyric_lines_from_response, new_songs_request_body,
        playlist_card_from_item, playlist_categories_from_response, playlist_info_from_playlist,
        playlist_track_ids, search_by_from_response, search_by_request_body,
        search_suggest_request_path, search_suggestions_from_response, song_url_result,
        toplist_card_from_item, track_from_item, tracks_from_values, SearchKind,
    };

    /// 只打印字段名与数量，不打印响应正文（真实接口核对用）。
    fn shape(value: &Value, depth: usize) -> String {
        match value {
            Value::Null => "null".to_string(),
            Value::Bool(_) => "bool".to_string(),
            Value::Number(_) => "number".to_string(),
            Value::String(_) => "string".to_string(),
            Value::Array(items) => {
                if items.is_empty() {
                    return "[]".to_string();
                }
                if depth >= 2 {
                    return format!("[{} items]", items.len());
                }
                if items.iter().all(Value::is_object) {
                    let mut keys = BTreeSet::new();
                    for item in items.iter().take(20) {
                        if let Some(map) = item.as_object() {
                            keys.extend(map.keys().cloned());
                        }
                    }
                    format!(
                        "[{} x {{{}}}]",
                        items.len(),
                        keys.into_iter().collect::<Vec<_>>().join(",")
                    )
                } else {
                    format!("[{} x {}]", items.len(), shape(&items[0], depth + 1))
                }
            }
            Value::Object(map) => {
                if depth >= 2 {
                    return format!("{{{}}}", map.keys().cloned().collect::<Vec<_>>().join(","));
                }
                let entries = map
                    .iter()
                    .take(24)
                    .map(|(key, value)| format!("{key}: {}", shape(value, depth + 1)))
                    .collect::<Vec<_>>();
                format!("{{{}}}", entries.join(", "))
            }
        }
    }

    fn test_client() -> reqwest::Client {
        reqwest::Client::builder()
            .user_agent(NETEASE_USER_AGENT)
            .timeout(Duration::from_secs(20))
            .build()
            .expect("build test http client")
    }

    async fn send_json(
        client: &reqwest::Client,
        label: &str,
        method: &str,
        path: &str,
        form: Option<&str>,
    ) -> Value {
        let mut request = client
            .request(
                reqwest::Method::from_bytes(method.as_bytes()).expect("http method"),
                format!("https://music.163.com{path}"),
            )
            .header(reqwest::header::REFERER, "https://music.163.com/")
            .header(reqwest::header::ORIGIN, "https://music.163.com")
            .header(reqwest::header::ACCEPT, "application/json, text/plain, */*");
        if let Some(form) = form {
            request = request
                .header(
                    reqwest::header::CONTENT_TYPE,
                    "application/x-www-form-urlencoded",
                )
                .body(form.to_string());
        }
        let response = tokio::time::timeout(Duration::from_secs(20), request.send())
            .await
            .unwrap_or_else(|_| panic!("{label}: request timed out"))
            .unwrap_or_else(|error| panic!("{label}: request failed: {error}"));
        let status = response.status();
        let text = response
            .text()
            .await
            .unwrap_or_else(|error| panic!("{label}: read body failed: {error}"));
        assert!(
            status.is_success(),
            "{label}: HTTP {status}: {}",
            text.chars().take(120).collect::<String>()
        );
        let json: Value = serde_json::from_str(&text)
            .unwrap_or_else(|error| panic!("{label}: invalid JSON: {error}"));
        println!("{label}: {}", shape(&json, 0));
        json
    }

    /// 匿名可用接口的真实返回结构核对：打印字段名 / 数量，并用纯映射函数验证。
    #[tokio::test]
    #[ignore = "network: hits anonymous NetEase endpoints"]
    async fn live_anonymous_endpoints_match_client_mappers() {
        let client = test_client();

        // 歌曲详情（新字段形状）
        let json = send_json(
            &client,
            "track_detail",
            "POST",
            "/api/v3/song/detail",
            Some(&thirdparty_api::netease::song_detail_request_body(&[
                3462903358,
            ])),
        )
        .await;
        let songs = json["songs"].as_array().expect("songs array");
        assert_eq!(songs.len(), 1);
        let track = track_from_item(&songs[0]);
        println!(
            "track_detail -> id={} name={:?} keys={:?}",
            track["id"],
            track["name"],
            songs[0]
                .as_object()
                .map(|map| map.keys().cloned().collect::<Vec<_>>())
                .unwrap_or_default()
        );
        assert_eq!(track["name"], "成全");

        // 播放地址（standard）
        let json = send_json(
            &client,
            "song_url",
            "POST",
            "/api/song/enhance/player/url/v1",
            Some("ids=[3462903358]&level=standard&encodeType=mp3"),
        )
        .await;
        let item = &json["data"][0];
        let result = song_url_result(Some(item), 3462903358, None, None);
        println!(
            "song_url -> reason={} code={} br={} level={:?} type={:?} url_len={}",
            result["reason"],
            result["code"],
            result["br"],
            result["level"],
            result["type"],
            result["url"].as_str().map(str::len).unwrap_or(0)
        );
        assert_eq!(result["reason"], "ok");
        assert!(result["url"].as_str().is_some_and(|url| !url.is_empty()));

        // 推荐歌单
        let json = send_json(
            &client,
            "recommend_playlists",
            "POST",
            "/api/personalized/playlist",
            Some("limit=3"),
        )
        .await;
        let cards: Vec<_> = json["result"]
            .as_array()
            .expect("result array")
            .iter()
            .map(playlist_card_from_item)
            .collect();
        println!(
            "recommend_playlists -> {} cards, first={:?}",
            cards.len(),
            cards.first().map(|card| (
                &card["id"],
                &card["name"],
                &card["cover"],
                &card["creatorName"]
            ))
        );
        assert_eq!(cards.len(), 3);
        assert!(cards[0]["id"].as_i64().unwrap() > 0);

        // 新碟上架
        let json = send_json(
            &client,
            "new_albums",
            "POST",
            "/api/album/new",
            Some("area=ALL&offset=0&limit=3&total=true"),
        )
        .await;
        let albums: Vec<_> = json["albums"]
            .as_array()
            .expect("albums array")
            .iter()
            .map(album_card_from_item)
            .collect();
        println!(
            "new_albums -> total={} albums={} first={:?}",
            json["total"],
            albums.len(),
            albums
                .first()
                .map(|album| (&album["name"], &album["artist"], &album["songCount"]))
        );
        assert_eq!(albums.len(), 3);
        assert!(json["total"].as_u64().unwrap_or(0) > 0);
        assert!(albums[0]["artist"]["name"]
            .as_str()
            .is_some_and(|name| !name.is_empty()));

        // 新歌速递（华语）
        let json = send_json(
            &client,
            "new_songs",
            "POST",
            "/api/v1/discovery/new/songs",
            Some(&new_songs_request_body("7", 5)),
        )
        .await;
        let data = json["data"].as_array().expect("data array");
        let tracks = tracks_from_values(&data[..data.len().min(5)]);
        println!(
            "new_songs -> raw={} taken={} first={:?}",
            data.len(),
            tracks.len(),
            tracks
                .first()
                .map(|track| (&track["name"], &track["durationMs"], &track["fee"]))
        );
        assert_eq!(tracks.len(), 5);
        assert!(tracks[0]["id"].as_i64().unwrap() > 0);
        assert!(tracks[0]["durationMs"].as_i64().unwrap() > 0);

        // 排行榜
        let json = send_json(&client, "toplists", "POST", "/api/toplist/detail", Some("")).await;
        let lists: Vec<_> = json["list"]
            .as_array()
            .expect("list array")
            .iter()
            .map(toplist_card_from_item)
            .collect();
        println!(
            "toplists -> {} lists, first={:?}",
            lists.len(),
            lists
                .first()
                .map(|list| (&list["name"], &list["updateFrequency"]))
        );
        assert!(lists.len() > 10);
        assert!(!lists[0]["name"].as_str().unwrap_or("").is_empty());

        // 歌单分类（/api/playlist/tags）
        let json = send_json(
            &client,
            "playlist_categories",
            "GET",
            "/api/playlist/tags",
            None,
        )
        .await;
        let categories = playlist_categories_from_response(&json);
        println!(
            "playlist_categories -> categories={} hot={} hot_sample={:?}",
            categories["categories"]
                .as_array()
                .map(Vec::len)
                .unwrap_or(0),
            categories["hot"].as_array().map(Vec::len).unwrap_or(0),
            categories["hot"]
                .as_array()
                .map(|items| items.iter().take(6).collect::<Vec<_>>())
                .unwrap_or_default()
        );
        assert!(!categories["categories"].as_array().unwrap().is_empty());
        assert!(!categories["hot"].as_array().unwrap().is_empty());

        // 分类歌单（热门）
        let json = send_json(
            &client,
            "top_playlists",
            "POST",
            "/api/playlist/list",
            Some(&thirdparty_api::netease_client::top_playlists_request_body(
                "摇滚", "hot", 0, 3,
            )),
        )
        .await;
        let playlists: Vec<_> = json["playlists"]
            .as_array()
            .expect("playlists array")
            .iter()
            .map(playlist_card_from_item)
            .collect();
        println!(
            "top_playlists -> total={} more={} count={} first={:?}",
            json["total"],
            json["more"],
            playlists.len(),
            playlists
                .first()
                .map(|card| (&card["name"], &card["creatorName"]))
        );
        assert_eq!(playlists.len(), 3);
        assert!(json["total"].as_u64().unwrap_or(0) > 0);

        // 歌单信息
        let json = send_json(
            &client,
            "playlist_info",
            "POST",
            "/api/v6/playlist/detail",
            Some(&thirdparty_api::netease::playlist_detail_request_body(
                19723756,
            )),
        )
        .await;
        let playlist = &json["playlist"];
        let track_ids = playlist_track_ids(playlist);
        let info = playlist_info_from_playlist(playlist);
        println!(
            "playlist_info -> id={} name={:?} trackCount={} trackIds={} tracks_in_response={} shareCount={}",
            info["id"],
            info["name"],
            info["trackCount"],
            track_ids.len(),
            playlist["tracks"].as_array().map(Vec::len).unwrap_or(0),
            info["shareCount"]
        );
        assert_eq!(info["id"], 19723756);
        assert_eq!(track_ids.len(), 100);
        assert_eq!(playlist["tracks"].as_array().map(Vec::len), Some(100));

        // 搜索（四种类型）
        for (kind, label) in [
            (SearchKind::Track, "search_by_track"),
            (SearchKind::Playlist, "search_by_playlist"),
            (SearchKind::Artist, "search_by_artist"),
            (SearchKind::Album, "search_by_album"),
        ] {
            let json = send_json(
                &client,
                label,
                "POST",
                "/api/search/get",
                Some(&search_by_request_body(kind, "周杰伦", 2, 0)),
            )
            .await;
            let result = search_by_from_response(kind, &json, 0);
            println!(
                "{label} -> items={} total={} more={} first_keys={:?}",
                result["items"].as_array().map(Vec::len).unwrap_or(0),
                result["total"],
                result["more"],
                result["items"]
                    .as_array()
                    .and_then(|items| items.first())
                    .and_then(Value::as_object)
                    .map(|map| map.keys().cloned().collect::<Vec<_>>())
                    .unwrap_or_default()
            );
            assert_eq!(result["items"].as_array().map(Vec::len), Some(2));
            assert!(result["total"].as_u64().unwrap_or(0) > 0);
        }

        // 搜索建议
        let path = search_suggest_request_path("周杰伦");
        let json = send_json(&client, "search_suggest", "GET", &path, None).await;
        let suggestions = search_suggestions_from_response(&json);
        println!(
            "search_suggest -> result_keys={:?} suggestions={} sample={:?}",
            json["result"]
                .as_object()
                .map(|map| map.keys().cloned().collect::<Vec<_>>())
                .unwrap_or_default(),
            suggestions.len(),
            suggestions.iter().take(3).collect::<Vec<_>>()
        );
        assert!(!suggestions.is_empty());
        assert!(suggestions.iter().all(|item| !item.is_empty()));

        // 歌手
        let json = send_json(&client, "artist", "GET", "/api/v1/artist/6452", None).await;
        let info = artist_info_from_response(&json).expect("artist info");
        println!(
            "artist -> id={} name={:?} trackCount={} hotTracks={} alias={:?}",
            info["id"],
            info["name"],
            info["trackCount"],
            info["hotTracks"].as_array().map(Vec::len).unwrap_or(0),
            info["alias"]
        );
        assert_eq!(info["id"], 6452);
        assert!(!info["hotTracks"].as_array().unwrap().is_empty());

        // 歌手专辑
        let json = send_json(
            &client,
            "artist_albums",
            "POST",
            "/api/artist/albums/6452",
            Some("offset=0&limit=3"),
        )
        .await;
        let albums: Vec<_> = json["hotAlbums"]
            .as_array()
            .expect("hotAlbums array")
            .iter()
            .map(album_card_from_item)
            .collect();
        println!(
            "artist_albums -> albums={} more={} first={:?}",
            albums.len(),
            json["more"],
            albums
                .first()
                .map(|album| (&album["name"], &album["artist"]))
        );
        assert_eq!(albums.len(), 3);
        assert_eq!(json["more"], true);

        // 专辑
        let json = send_json(&client, "album", "GET", "/api/v1/album/18905", None).await;
        let info = album_info_from_response(&json).expect("album info");
        println!(
            "album -> id={} name={:?} company={:?} tracks={} first={:?}",
            info["id"],
            info["name"],
            info["company"],
            info["tracks"].as_array().map(Vec::len).unwrap_or(0),
            info["tracks"]
                .as_array()
                .and_then(|tracks| tracks.first())
                .map(|track| (&track["name"], &track["durationMs"]))
        );
        assert_eq!(info["id"], 18905);
        assert_eq!(info["tracks"].as_array().map(Vec::len), Some(11));

        // 评论（第一页带热门评论）
        let json = send_json(
            &client,
            "song_comments_page1",
            "GET",
            "/api/v1/resource/comments/R_SO_4_186016?limit=2&offset=0",
            None,
        )
        .await;
        let comments: Vec<_> = json["comments"]
            .as_array()
            .expect("comments array")
            .iter()
            .map(comment_from_item)
            .collect();
        let hot: Vec<_> = json["hotComments"]
            .as_array()
            .map(|items| items.iter().map(comment_from_item).collect())
            .unwrap_or_default();
        println!(
            "song_comments -> total={} more={} comments={} hot={} first={:?}",
            json["total"],
            json["more"],
            comments.len(),
            hot.len(),
            comments.first().map(|comment| (
                &comment["id"],
                &comment["user"]["nickname"],
                &comment["likedCount"]
            ))
        );
        assert_eq!(comments.len(), 2);
        assert!(json["total"].as_u64().unwrap_or(0) > 0);
        assert!(!hot.is_empty());

        // 逐行歌词（含逐字 yrc 的真实歌曲）
        let json = send_json(
            &client,
            "lyric_lines",
            "GET",
            "/api/song/lyric?id=1824045033&lv=1&tv=1&yv=1",
            None,
        )
        .await;
        let lines = lyric_lines_from_response(&json);
        let lines = lines["lines"].as_array().expect("lines array");
        let with_words = lines.iter().filter(|line| !line["words"].is_null()).count();
        println!(
            "lyric_lines -> top_keys={:?} lines={} with_words={} first={:?}",
            json.as_object()
                .map(|map| map.keys().cloned().collect::<Vec<_>>())
                .unwrap_or_default(),
            lines.len(),
            with_words,
            lines
                .first()
                .map(|line| (&line["timeMs"], &line["text"], &line["translation"]))
        );
        assert!(!lines.is_empty());
        assert!(with_words > 0);
        assert_eq!(lines[0]["timeMs"], 0);

        // 封面（匿名可取，检查 Content-Type 与大小限制）
        let cover_url = "https://p1.music.126.net/KEyTobXu64eE_5XKe1Wtsw==/109951174306188045.jpg?param=100y100";
        let response = client.get(cover_url).send().await.expect("cover request");
        let status = response.status();
        let content_type = response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .map(ToOwned::to_owned);
        let bytes = response.bytes().await.expect("cover bytes");
        let data_url =
            thirdparty_api::netease_client::cover_data_url(content_type.as_deref(), &bytes)
                .expect("cover data url");
        println!(
            "cover -> status={} content_type={:?} bytes={} data_url_len={}",
            status.as_u16(),
            content_type,
            bytes.len(),
            data_url.len()
        );
        assert!(status.is_success());
        assert!(data_url.starts_with("data:image/"));
    }
}
