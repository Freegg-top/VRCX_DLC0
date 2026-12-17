//! 网易云网页接口的纯逻辑：扫码登录状态、登录 cookie 整理、请求参数与响应映射。
//!
//! 桌面壳里的 Tauri 命令只负责发请求和读写本地配置，这里不碰网络，方便单测。

use std::fmt;

use base64::Engine as _;
use serde_json::Value;

const NETEASE_BASE_URL: &str = "https://music.163.com";
const LOGIN_COOKIE_PREFIX: &str = "os=pc; appver=2.9.7";
const SONG_URL_LEVELS: [&str; 5] = ["standard", "higher", "exhigh", "lossless", "hires"];
const DEFAULT_SONG_URL_LEVEL: &str = "exhigh";

//------------------------------------------------------------------------------
// 扫码登录状态

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum QrLoginStatus {
    Waiting,
    Scanned,
    Confirmed,
    Expired,
    Unknown(i64),
}

impl QrLoginStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Waiting => "waiting",
            Self::Scanned => "scanned",
            Self::Confirmed => "confirmed",
            Self::Expired => "expired",
            Self::Unknown(_) => "unknown",
        }
    }
}

pub fn qr_status_from_response(code: i64) -> QrLoginStatus {
    match code {
        801 => QrLoginStatus::Waiting,
        802 => QrLoginStatus::Scanned,
        803 => QrLoginStatus::Confirmed,
        // 网易云旧版过期码是 800，线上也见过 400，两个都当过期处理。
        400 | 800 => QrLoginStatus::Expired,
        other => QrLoginStatus::Unknown(other),
    }
}

//------------------------------------------------------------------------------
// Cookie 整理

/// 从若干 `Set-Cookie` 头（或服务端返回的整段 cookie 字符串）里取指定 cookie 的值。
/// 只返回值本身；同名多次出现时取最后一个非空值。
pub fn extract_cookie(set_cookie_headers: &[String], name: &str) -> Option<String> {
    let name = name.trim();
    let mut found = None;
    for header in set_cookie_headers {
        for segment in header.split(';') {
            let Some((key, value)) = segment.trim().split_once('=') else {
                continue;
            };
            if key.trim() == name {
                let value = value.trim();
                if !value.is_empty() {
                    found = Some(value.to_string());
                }
            }
        }
    }
    found
}

pub fn cookie_header(music_u: Option<&str>) -> String {
    match music_u.map(str::trim).filter(|value| !value.is_empty()) {
        Some(value) => format!("{LOGIN_COOKIE_PREFIX}; MUSIC_U={value}"),
        None => LOGIN_COOKIE_PREFIX.to_string(),
    }
}

//------------------------------------------------------------------------------
// 错误分类

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NeteaseApiErrorKind {
    NotLoggedIn,
    NoCopyright,
    VipOnly,
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NeteaseApiError {
    pub code: i64,
    pub message: String,
    pub kind: NeteaseApiErrorKind,
}

impl NeteaseApiError {
    /// 给桌面壳拼 `AppError` 用的稳定前缀。
    pub fn prefix(&self) -> &'static str {
        match self.kind {
            NeteaseApiErrorKind::NotLoggedIn => "netease:not_logged_in",
            NeteaseApiErrorKind::NoCopyright => "netease:no_copyright",
            NeteaseApiErrorKind::VipOnly => "netease:vip_only",
            NeteaseApiErrorKind::Other => "netease:error",
        }
    }
}

impl fmt::Display for NeteaseApiError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "{}: {}", self.prefix(), self.message)
    }
}

impl std::error::Error for NeteaseApiError {}

fn json_code(json: &Value) -> Option<i64> {
    match json.get("code") {
        Some(Value::Number(number)) => number
            .as_i64()
            .or_else(|| number.as_u64().and_then(|value| i64::try_from(value).ok())),
        Some(Value::String(text)) => text.trim().parse().ok(),
        _ => None,
    }
}

fn server_message(json: &Value) -> Option<String> {
    for key in ["message", "msg", "error"] {
        if let Some(text) = json.get(key).and_then(Value::as_str) {
            let text = text.trim();
            if !text.is_empty() {
                return Some(text.to_string());
            }
        }
    }
    None
}

fn error_for_code(json: &Value, code: i64, kind: NeteaseApiErrorKind) -> NeteaseApiError {
    let fallback = match kind {
        NeteaseApiErrorKind::NotLoggedIn => "not logged in".to_string(),
        NeteaseApiErrorKind::NoCopyright => "no copyright".to_string(),
        NeteaseApiErrorKind::VipOnly => "VIP only".to_string(),
        NeteaseApiErrorKind::Other => format!("server returned code {code}"),
    };
    NeteaseApiError {
        code,
        message: server_message(json).unwrap_or(fallback),
        kind,
    }
}

/// 检查响应里的 `code`：200 或没有 code 字段视为成功，其余按错误分类并保留服务端消息。
pub fn classify(json: &Value) -> Result<&Value, NeteaseApiError> {
    let Some(code) = json_code(json) else {
        return Ok(json);
    };
    match code {
        200 => Ok(json),
        301 | 302 => Err(error_for_code(json, code, NeteaseApiErrorKind::NotLoggedIn)),
        404 => Err(error_for_code(json, code, NeteaseApiErrorKind::NoCopyright)),
        104853 => Err(error_for_code(json, code, NeteaseApiErrorKind::VipOnly)),
        _ => Err(error_for_code(json, code, NeteaseApiErrorKind::Other)),
    }
}

//------------------------------------------------------------------------------
// 账号信息

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NeteaseAccount {
    pub uid: i64,
    pub nickname: String,
    pub avatar_url: String,
    pub vip_type: i64,
}

fn value_i64(value: Option<&Value>) -> Option<i64> {
    match value? {
        Value::Number(number) => number
            .as_i64()
            .or_else(|| number.as_u64().and_then(|value| i64::try_from(value).ok())),
        Value::String(text) => text.trim().parse().ok(),
        _ => None,
    }
}

fn value_u64(value: Option<&Value>) -> Option<u64> {
    match value? {
        Value::Number(number) => number
            .as_u64()
            .or_else(|| number.as_i64().and_then(|value| u64::try_from(value).ok()))
            .or_else(|| {
                number
                    .as_f64()
                    .filter(|value| value.is_finite() && *value >= 0.0)
                    .map(|value| value.round() as u64)
            }),
        Value::String(text) => text.trim().parse().ok(),
        _ => None,
    }
}

fn value_str(value: Option<&Value>) -> String {
    value
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("")
        .to_string()
}

/// 解析 `/api/nuser/account/get`：code 200 且 `account` 存在才算登录，
/// `account: null` 和 code 301/302 一样按未登录处理。
pub fn account_from_response(json: &Value) -> Result<NeteaseAccount, NeteaseApiError> {
    let classified = classify(json)?;
    let account = classified.get("account").filter(|value| !value.is_null());
    let profile = classified.get("profile").filter(|value| !value.is_null());
    let Some(account) = account else {
        return Err(NeteaseApiError {
            code: json_code(json).unwrap_or(301),
            message: server_message(json).unwrap_or_else(|| "not logged in".to_string()),
            kind: NeteaseApiErrorKind::NotLoggedIn,
        });
    };
    let uid = value_i64(account.get("id"))
        .or_else(|| value_i64(account.get("userId")))
        .or_else(|| profile.and_then(|value| value_i64(value.get("userId"))))
        .unwrap_or(0);
    if uid <= 0 {
        return Err(NeteaseApiError {
            code: json_code(json).unwrap_or(0),
            message: "account id is missing".to_string(),
            kind: NeteaseApiErrorKind::NotLoggedIn,
        });
    }
    let nickname = profile
        .map(|value| value_str(value.get("nickname")))
        .filter(|value| !value.is_empty())
        .or_else(|| {
            profile
                .map(|value| value_str(value.get("userName")))
                .filter(|value| !value.is_empty())
        })
        .or_else(|| {
            account
                .get("userName")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(ToOwned::to_owned)
        })
        .unwrap_or_default();
    let avatar_url = profile
        .map(|value| value_str(value.get("avatarUrl")))
        .filter(|value| !value.is_empty())
        .or_else(|| {
            account
                .get("avatarUrl")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(ToOwned::to_owned)
        })
        .unwrap_or_default();
    let vip_type = profile
        .and_then(|value| value_i64(value.get("vipType")))
        .or_else(|| {
            account
                .get("vipType")
                .and_then(|value| value_i64(Some(value)))
        })
        .unwrap_or(0);
    Ok(NeteaseAccount {
        uid,
        nickname,
        avatar_url,
        vip_type,
    })
}

//------------------------------------------------------------------------------
// 请求参数

/// 校验音质等级；不认识的等级退回 `exhigh`，避免服务端直接报参数错误。
pub fn normalize_song_url_level(level: &str) -> &'static str {
    let level = level.trim().to_ascii_lowercase();
    SONG_URL_LEVELS
        .iter()
        .copied()
        .find(|candidate| *candidate == level)
        .unwrap_or(DEFAULT_SONG_URL_LEVEL)
}

pub fn song_urls_request_body(ids: &[i64], level: &str) -> String {
    let level = normalize_song_url_level(level);
    let ids = ids.iter().map(i64::to_string).collect::<Vec<_>>().join(",");
    format!("ids=[{ids}]&level={level}&encodeType=aac")
}

pub fn search_request_body(keyword: &str, limit: u32, offset: u32) -> String {
    url::form_urlencoded::Serializer::new(String::new())
        .append_pair("s", keyword)
        .append_pair("type", "1")
        .append_pair("limit", &limit.to_string())
        .append_pair("offset", &offset.to_string())
        .finish()
}

pub fn qr_poll_request_body(unikey: &str) -> String {
    url::form_urlencoded::Serializer::new(String::new())
        .append_pair("key", unikey)
        .append_pair("type", "1")
        .finish()
}

pub fn user_playlist_request_body(uid: i64) -> String {
    format!("uid={uid}&limit=1000&offset=0")
}

pub fn playlist_detail_request_body(id: i64) -> String {
    format!("id={id}&n=1000")
}

pub fn song_detail_request_body(ids: &[i64]) -> String {
    let payload = Value::Array(
        ids.iter()
            .map(|id| serde_json::json!({ "id": id.to_string() }))
            .collect(),
    )
    .to_string();
    url::form_urlencoded::Serializer::new(String::new())
        .append_pair("c", &payload)
        .finish()
}

pub fn lyric_request_path(id: i64) -> String {
    format!("/api/song/lyric?id={id}&lv=1&tv=1")
}

pub fn qr_login_url(unikey: &str) -> String {
    let query = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("codekey", unikey)
        .finish();
    format!("{NETEASE_BASE_URL}/login?{query}")
}

//------------------------------------------------------------------------------
// 歌单

/// 把用户歌单拆成（自建，收藏）。收藏歌单的 `creator.userId` 不是自己；
/// 缺 creator 时退回 `subscribed` 标记。
pub fn playlist_split(playlist: &[Value], own_uid: i64) -> (Vec<Value>, Vec<Value>) {
    let mut created = Vec::new();
    let mut collected = Vec::new();
    for item in playlist {
        let creator_uid = value_i64(item.pointer("/creator/userId"));
        let subscribed = item
            .get("subscribed")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let is_collected = match creator_uid {
            Some(uid) => uid != own_uid,
            None => subscribed,
        };
        if is_collected {
            collected.push(item.clone());
        } else {
            created.push(item.clone());
        }
    }
    (created, collected)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlaylistSummary {
    pub id: i64,
    pub name: String,
    pub cover_img_url: String,
    pub track_count: u32,
    pub creator_nickname: String,
    pub subscribed: bool,
}

pub fn playlist_summary(item: &Value, own_uid: i64) -> PlaylistSummary {
    let creator_uid = value_i64(item.pointer("/creator/userId"));
    let subscribed = item
        .get("subscribed")
        .and_then(Value::as_bool)
        .unwrap_or_else(|| creator_uid.is_some_and(|uid| uid != own_uid));
    PlaylistSummary {
        id: value_i64(item.get("id")).unwrap_or(0),
        name: value_str(item.get("name")),
        cover_img_url: value_str(item.get("coverImgUrl")),
        track_count: value_u64(item.get("trackCount"))
            .unwrap_or(0)
            .min(u32::MAX as u64) as u32,
        creator_nickname: value_str(item.pointer("/creator/nickname")),
        subscribed,
    }
}

//------------------------------------------------------------------------------
// 歌词

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Lyric {
    pub original: String,
    pub translation: String,
}

/// 歌词正文不做 trim：LRC 文本里的空行/换行由前端解析器处理。
pub fn parse_lyric(json: &Value) -> Lyric {
    Lyric {
        original: json
            .pointer("/lrc/lyric")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
        translation: json
            .pointer("/tlyric/lyric")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
    }
}

//------------------------------------------------------------------------------
// 歌曲

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SongSummary {
    pub id: i64,
    pub name: String,
    pub artists: Vec<String>,
    pub album: String,
    pub pic_url: String,
    pub duration_ms: u64,
}

fn artists_from(item: &Value) -> Vec<String> {
    for key in ["artists", "ar", "artist"] {
        match item.get(key) {
            Some(Value::Array(entries)) => {
                let names = entries
                    .iter()
                    .filter_map(|entry| match entry {
                        Value::String(name) => Some(name.trim().to_string()),
                        Value::Object(_) => entry
                            .get("name")
                            .and_then(Value::as_str)
                            .map(|name| name.trim().to_string()),
                        _ => None,
                    })
                    .filter(|name| !name.is_empty())
                    .collect::<Vec<_>>();
                if !names.is_empty() {
                    return names;
                }
            }
            Some(Value::String(name)) if !name.trim().is_empty() => {
                return vec![name.trim().to_string()];
            }
            _ => {}
        }
    }
    Vec::new()
}

fn album_from(item: &Value) -> (String, String) {
    let mut name = String::new();
    let mut pic_url = String::new();
    for key in ["album", "al"] {
        match item.get(key) {
            Some(Value::Object(map)) => {
                if name.is_empty() {
                    name = map
                        .get("name")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .unwrap_or("")
                        .to_string();
                }
                if pic_url.is_empty() {
                    pic_url = map
                        .get("picUrl")
                        .or_else(|| map.get("img1v1Url"))
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .unwrap_or("")
                        .to_string();
                }
            }
            Some(Value::String(text)) if name.is_empty() => name = text.trim().to_string(),
            _ => {}
        }
    }
    if pic_url.is_empty() {
        pic_url = value_str(item.get("picUrl"));
    }
    (name, pic_url)
}

/// 搜索 / 歌单详情 / 每日推荐的字段名略有差异（`artists` vs `ar`、`album` vs `al`、
/// `duration` vs `dt`），统一走容错映射。
fn song_from_item(item: &Value) -> SongSummary {
    let (album, pic_url) = album_from(item);
    let duration_ms = value_u64(item.get("duration"))
        .filter(|value| *value > 0)
        .or_else(|| value_u64(item.get("dt")).filter(|value| *value > 0))
        .unwrap_or(0);
    SongSummary {
        id: value_i64(item.get("id")).unwrap_or(0),
        name: value_str(item.get("name")),
        artists: artists_from(item),
        album,
        pic_url,
        duration_ms,
    }
}

pub fn song_from_search_item(item: &Value) -> SongSummary {
    song_from_item(item)
}

pub fn song_from_playlist_track(item: &Value) -> SongSummary {
    song_from_item(item)
}

pub fn song_from_daily(item: &Value) -> SongSummary {
    song_from_item(item)
}

//------------------------------------------------------------------------------
// 二维码 PNG 渲染

/// 把二维码模块矩阵（行优先，true 为黑）放大成灰度像素，并留白色静区。
/// 实际边长是 (模块数 + 2*静区) 的整数倍，且不小于 `min_size`。
pub fn qr_gray_image(
    modules: &[bool],
    module_count: u32,
    min_size: u32,
    quiet_zone: u32,
) -> (u32, u32, Vec<u8>) {
    if module_count == 0 || modules.len() != (module_count as usize) * (module_count as usize) {
        return (0, 0, Vec::new());
    }
    let total_modules = module_count + quiet_zone * 2;
    let scale = min_size.max(1).div_ceil(total_modules).max(1);
    let size = total_modules * scale;
    let mut pixels = vec![255u8; (size as usize) * (size as usize)];
    for y in 0..module_count {
        for x in 0..module_count {
            if !modules[(y * module_count + x) as usize] {
                continue;
            }
            let left = (x + quiet_zone) * scale;
            let top = (y + quiet_zone) * scale;
            for py in top..top + scale {
                let row = (py as usize) * (size as usize);
                for px in left..left + scale {
                    pixels[row + px as usize] = 0;
                }
            }
        }
    }
    (size, size, pixels)
}

const PNG_SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];

fn adler32(data: &[u8]) -> u32 {
    let mut a: u32 = 1;
    let mut b: u32 = 0;
    for &byte in data {
        a = (a + byte as u32) % 65521;
        b = (b + a) % 65521;
    }
    (b << 16) | a
}

fn crc32(data: &[u8]) -> u32 {
    let mut crc = 0xffff_ffffu32;
    for &byte in data {
        crc ^= byte as u32;
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xedb8_8320 & mask);
        }
    }
    !crc
}

fn push_png_chunk(out: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    out.extend_from_slice(kind);
    out.extend_from_slice(data);
    let mut crc_input = Vec::with_capacity(4 + data.len());
    crc_input.extend_from_slice(kind);
    crc_input.extend_from_slice(data);
    out.extend_from_slice(&crc32(&crc_input).to_be_bytes());
}

/// zlib 头 + 不压缩的 stored deflate 块。二维码图只有几十 KB，不值得为此引入压缩依赖。
fn zlib_store(data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(data.len() + data.len() / 65535 * 5 + 8);
    out.extend_from_slice(&[0x78, 0x01]);
    if data.is_empty() {
        out.extend_from_slice(&[0x01, 0x00, 0x00, 0xff, 0xff]);
    } else {
        let mut chunks = data.chunks(65535).peekable();
        while let Some(chunk) = chunks.next() {
            let is_last = chunks.peek().is_none();
            out.push(if is_last { 0x01 } else { 0x00 });
            let len = chunk.len() as u16;
            out.extend_from_slice(&len.to_le_bytes());
            out.extend_from_slice(&(!len).to_le_bytes());
            out.extend_from_slice(chunk);
        }
    }
    out.extend_from_slice(&adler32(data).to_be_bytes());
    out
}

/// 把 8 位灰度像素编码成 PNG（filter 0 + stored deflate）。
pub fn encode_png_gray(width: u32, height: u32, pixels: &[u8]) -> Vec<u8> {
    if width == 0 || height == 0 || pixels.len() != (width as usize) * (height as usize) {
        return Vec::new();
    }
    let row_len = width as usize;
    let mut raw = Vec::with_capacity((row_len + 1) * height as usize);
    for row in pixels.chunks_exact(row_len) {
        raw.push(0);
        raw.extend_from_slice(row);
    }
    let compressed = zlib_store(&raw);

    let mut png = Vec::with_capacity(compressed.len() + 64);
    png.extend_from_slice(&PNG_SIGNATURE);
    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&width.to_be_bytes());
    ihdr.extend_from_slice(&height.to_be_bytes());
    ihdr.extend_from_slice(&[8, 0, 0, 0, 0]);
    push_png_chunk(&mut png, b"IHDR", &ihdr);
    push_png_chunk(&mut png, b"IDAT", &compressed);
    push_png_chunk(&mut png, b"IEND", &[]);
    png
}

pub fn png_data_url(png: &[u8]) -> String {
    use base64::engine::general_purpose::STANDARD;
    format!("data:image/png;base64,{}", STANDARD.encode(png))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn qr_status_maps_known_codes_and_keeps_unknown_code() {
        assert_eq!(qr_status_from_response(801), QrLoginStatus::Waiting);
        assert_eq!(qr_status_from_response(802), QrLoginStatus::Scanned);
        assert_eq!(qr_status_from_response(803), QrLoginStatus::Confirmed);
        assert_eq!(qr_status_from_response(400), QrLoginStatus::Expired);
        assert_eq!(qr_status_from_response(800), QrLoginStatus::Expired);
        assert_eq!(qr_status_from_response(999), QrLoginStatus::Unknown(999));
        assert_eq!(QrLoginStatus::Waiting.as_str(), "waiting");
        assert_eq!(QrLoginStatus::Unknown(999).as_str(), "unknown");
    }

    #[test]
    fn extract_cookie_reads_set_cookie_and_combined_cookie_strings() {
        let headers = vec![
            "MUSIC_U=first; Path=/; HttpOnly".to_string(),
            "__csrf=token; Path=/".to_string(),
            "MUSIC_U=second=value; Path=/; Max-Age=999".to_string(),
        ];
        assert_eq!(
            extract_cookie(&headers, "MUSIC_U").as_deref(),
            Some("second=value")
        );
        assert_eq!(extract_cookie(&headers, "__csrf").as_deref(), Some("token"));
        assert_eq!(
            extract_cookie(&["MUSIC_U=; Path=/".to_string()], "MUSIC_U"),
            None
        );
        assert_eq!(extract_cookie(&["other=1".to_string()], "MUSIC_U"), None);
        assert_eq!(
            extract_cookie(&["__csrf=x; MUSIC_U=abc".to_string()], "MUSIC_U").as_deref(),
            Some("abc")
        );
    }

    #[test]
    fn cookie_header_adds_base_cookies_and_optional_music_u() {
        assert_eq!(cookie_header(None), "os=pc; appver=2.9.7");
        assert_eq!(cookie_header(Some("  ")), "os=pc; appver=2.9.7");
        assert_eq!(
            cookie_header(Some("abc=def")),
            "os=pc; appver=2.9.7; MUSIC_U=abc=def"
        );
    }

    #[test]
    fn account_parsing_reads_profile_and_rejects_logged_out_responses() {
        let json = json!({
            "code": 200,
            "account": { "id": 12345, "userName": "a" },
            "profile": {
                "userId": 12345,
                "nickname": "小明",
                "avatarUrl": "https://example/a.jpg",
                "vipType": 11
            }
        });
        let account = account_from_response(&json).unwrap();
        assert_eq!(account.uid, 12345);
        assert_eq!(account.nickname, "小明");
        assert_eq!(account.avatar_url, "https://example/a.jpg");
        assert_eq!(account.vip_type, 11);

        let null_account = json!({"code": 200, "account": null, "profile": null});
        let error = account_from_response(&null_account).unwrap_err();
        assert_eq!(error.kind, NeteaseApiErrorKind::NotLoggedIn);
        assert_eq!(error.prefix(), "netease:not_logged_in");

        let not_logged = json!({"code": 301, "message": "未登录"});
        let error = account_from_response(&not_logged).unwrap_err();
        assert_eq!(error.code, 301);
        assert_eq!(error.message, "未登录");
        assert_eq!(error.kind, NeteaseApiErrorKind::NotLoggedIn);
    }

    #[test]
    fn classify_accepts_success_and_maps_error_codes_with_messages() {
        assert!(classify(&json!({"code": 200, "data": []})).is_ok());
        assert!(classify(&json!({"songs": []})).is_ok());

        let error = classify(&json!({"code": 301, "msg": "需要登录"})).unwrap_err();
        assert_eq!(error.kind, NeteaseApiErrorKind::NotLoggedIn);
        assert_eq!(error.message, "需要登录");
        assert_eq!(error.prefix(), "netease:not_logged_in");

        let error = classify(&json!({"code": 302})).unwrap_err();
        assert_eq!(error.kind, NeteaseApiErrorKind::NotLoggedIn);
        assert_eq!(error.message, "not logged in");

        let error = classify(&json!({"code": 404})).unwrap_err();
        assert_eq!(error.kind, NeteaseApiErrorKind::NoCopyright);
        assert_eq!(error.message, "no copyright");
        assert_eq!(error.prefix(), "netease:no_copyright");

        let error = classify(&json!({"code": 104853})).unwrap_err();
        assert_eq!(error.kind, NeteaseApiErrorKind::VipOnly);
        assert_eq!(error.prefix(), "netease:vip_only");

        let error = classify(&json!({"code": 500, "message": "boom"})).unwrap_err();
        assert_eq!(error.kind, NeteaseApiErrorKind::Other);
        assert_eq!(error.message, "boom");
        assert_eq!(error.prefix(), "netease:error");

        let error = classify(&json!({"code": 500})).unwrap_err();
        assert_eq!(error.message, "server returned code 500");
    }

    #[test]
    fn song_urls_body_encodes_ids_and_falls_back_to_exhigh_for_invalid_level() {
        assert_eq!(
            song_urls_request_body(&[1, 2], "lossless"),
            "ids=[1,2]&level=lossless&encodeType=aac"
        );
        assert_eq!(
            song_urls_request_body(&[1], "not-a-level"),
            "ids=[1]&level=exhigh&encodeType=aac"
        );
        assert_eq!(
            song_urls_request_body(&[1], " HIGHER "),
            "ids=[1]&level=higher&encodeType=aac"
        );
        assert_eq!(
            song_urls_request_body(&[], "standard"),
            "ids=[]&level=standard&encodeType=aac"
        );
        assert_eq!(normalize_song_url_level("hires"), "hires");
        assert_eq!(normalize_song_url_level(""), "exhigh");
    }

    #[test]
    fn search_body_percent_encodes_keyword_and_keeps_paging_fields() {
        let body = search_request_body("周杰伦 晴天", 30, 0);
        let pairs: Vec<(String, String)> = url::form_urlencoded::parse(body.as_bytes())
            .into_owned()
            .collect();
        assert_eq!(
            pairs,
            vec![
                ("s".to_string(), "周杰伦 晴天".to_string()),
                ("type".to_string(), "1".to_string()),
                ("limit".to_string(), "30".to_string()),
                ("offset".to_string(), "0".to_string()),
            ]
        );
    }

    #[test]
    fn other_request_builders_encode_form_fields() {
        let pairs: Vec<(String, String)> =
            url::form_urlencoded::parse(qr_poll_request_body("abc123").as_bytes())
                .into_owned()
                .collect();
        assert_eq!(
            pairs,
            vec![
                ("key".to_string(), "abc123".to_string()),
                ("type".to_string(), "1".to_string()),
            ]
        );
        assert_eq!(user_playlist_request_body(42), "uid=42&limit=1000&offset=0");
        assert_eq!(playlist_detail_request_body(7), "id=7&n=1000");
        assert_eq!(lyric_request_path(7), "/api/song/lyric?id=7&lv=1&tv=1");
        assert_eq!(
            qr_login_url("abc123"),
            "https://music.163.com/login?codekey=abc123"
        );

        let body = song_detail_request_body(&[11, 22]);
        let pairs: Vec<(String, String)> = url::form_urlencoded::parse(body.as_bytes())
            .into_owned()
            .collect();
        assert_eq!(pairs.len(), 1);
        assert_eq!(pairs[0].0, "c");
        assert_eq!(pairs[0].1, r#"[{"id":"11"},{"id":"22"}]"#);
    }

    #[test]
    fn playlist_split_uses_creator_uid_and_falls_back_to_subscribed() {
        let playlist = vec![
            json!({"id": 1, "creator": {"userId": 100}, "subscribed": false}),
            json!({"id": 2, "creator": {"userId": 200}, "subscribed": true}),
            json!({"id": 3, "creator": {"userId": 100}, "subscribed": true}),
            json!({"id": 4, "subscribed": true}),
            json!({"id": 5}),
        ];
        let (created, collected) = playlist_split(&playlist, 100);
        let ids = |items: &[Value]| {
            items
                .iter()
                .map(|item| item["id"].as_i64().unwrap())
                .collect::<Vec<_>>()
        };
        assert_eq!(ids(&created), vec![1, 3, 5]);
        assert_eq!(ids(&collected), vec![2, 4]);
    }

    #[test]
    fn playlist_summary_maps_fields_and_infers_subscribed() {
        let item = json!({
            "id": 2,
            "name": "别人的歌单",
            "coverImgUrl": "https://c.example/cover.jpg",
            "trackCount": 12,
            "creator": {"userId": 200, "nickname": "别人"},
            "subscribed": true
        });
        let summary = playlist_summary(&item, 100);
        assert_eq!(summary.id, 2);
        assert_eq!(summary.name, "别人的歌单");
        assert_eq!(summary.cover_img_url, "https://c.example/cover.jpg");
        assert_eq!(summary.track_count, 12);
        assert_eq!(summary.creator_nickname, "别人");
        assert!(summary.subscribed);

        let inferred = playlist_summary(
            &json!({"id": 3, "name": "自己的", "creator": {"userId": 100}}),
            100,
        );
        assert!(!inferred.subscribed);
    }

    #[test]
    fn lyric_parsing_keeps_original_and_translation() {
        let json = json!({
            "code": 200,
            "lrc": {"lyric": "[00:00.00]hello\n"},
            "tlyric": {"lyric": "[00:00.00]你好\n"}
        });
        let lyric = parse_lyric(&json);
        assert_eq!(lyric.original, "[00:00.00]hello\n");
        assert_eq!(lyric.translation, "[00:00.00]你好\n");

        let empty = parse_lyric(&json!({"code": 200}));
        assert_eq!(
            empty,
            Lyric {
                original: String::new(),
                translation: String::new(),
            }
        );
    }

    #[test]
    fn song_mapping_handles_search_shape() {
        let item = json!({
            "id": 186016,
            "name": "晴天",
            "artists": [{"id": 6452, "name": "周杰伦"}],
            "album": {"id": 18905, "name": "叶惠美", "picUrl": "https://p1/album.jpg"},
            "duration": 269000
        });
        let song = song_from_search_item(&item);
        assert_eq!(song.id, 186016);
        assert_eq!(song.name, "晴天");
        assert_eq!(song.artists, vec!["周杰伦"]);
        assert_eq!(song.album, "叶惠美");
        assert_eq!(song.pic_url, "https://p1/album.jpg");
        assert_eq!(song.duration_ms, 269000);
    }

    #[test]
    fn song_mapping_handles_playlist_track_shape() {
        let item = json!({
            "id": 186016,
            "name": "晴天",
            "ar": [{"id": 6452, "name": "周杰伦"}, {"id": 1, "name": "方文山"}],
            "al": {"id": 18905, "name": "叶惠美", "picUrl": "https://p2/album.jpg"},
            "dt": 269000
        });
        let song = song_from_playlist_track(&item);
        assert_eq!(song.id, 186016);
        assert_eq!(song.artists, vec!["周杰伦", "方文山"]);
        assert_eq!(song.album, "叶惠美");
        assert_eq!(song.pic_url, "https://p2/album.jpg");
        assert_eq!(song.duration_ms, 269000);

        // 旧版歌单接口字段。
        let legacy = json!({
            "id": 1,
            "name": "旧格式",
            "artists": [{"name": "歌手"}],
            "album": {"name": "专辑"},
            "duration": 1000
        });
        let song = song_from_playlist_track(&legacy);
        assert_eq!(song.artists, vec!["歌手"]);
        assert_eq!(song.album, "专辑");
        assert_eq!(song.duration_ms, 1000);
        assert_eq!(song.pic_url, "");
    }

    #[test]
    fn song_mapping_handles_daily_shape_and_falls_back_to_top_level_pic() {
        let item = json!({
            "id": 123,
            "name": "推荐曲",
            "ar": [{"name": "歌手A"}, {"name": "歌手B"}],
            "al": {"name": "专辑A", "picUrl": "https://p3/a.jpg"},
            "dt": 180500
        });
        let song = song_from_daily(&item);
        assert_eq!(song.id, 123);
        assert_eq!(song.name, "推荐曲");
        assert_eq!(song.artists, vec!["歌手A", "歌手B"]);
        assert_eq!(song.album, "专辑A");
        assert_eq!(song.pic_url, "https://p3/a.jpg");
        assert_eq!(song.duration_ms, 180500);

        let legacy = json!({
            "id": 456,
            "name": "老每日推荐",
            "artists": [{"name": "歌手C"}],
            "album": {"name": "专辑C"},
            "duration": 90000,
            "picUrl": "https://p4/c.jpg"
        });
        let song = song_from_daily(&legacy);
        assert_eq!(song.pic_url, "https://p4/c.jpg");
        assert_eq!(song.artists, vec!["歌手C"]);
    }

    #[test]
    fn qr_gray_image_scales_modules_with_white_quiet_zone() {
        // 2x2 模块：对角线为黑；静区 1，最小边长 8 -> 总模块 4，放大 2 倍，边长 8。
        let (width, height, pixels) = qr_gray_image(&[true, false, false, true], 2, 8, 1);
        assert_eq!((width, height), (8, 8));
        let pixel = |x: usize, y: usize| pixels[y * 8 + x];
        assert_eq!(pixel(0, 0), 255);
        assert_eq!(pixel(2, 2), 0);
        assert_eq!(pixel(3, 3), 0);
        assert_eq!(pixel(4, 2), 255);
        assert_eq!(pixel(4, 4), 0);
        assert_eq!(pixel(5, 5), 0);
        assert_eq!(pixel(6, 6), 255);
        assert_eq!(pixel(7, 7), 255);

        assert_eq!(qr_gray_image(&[], 0, 8, 1), (0, 0, Vec::new()));
        assert_eq!(qr_gray_image(&[true], 2, 8, 1), (0, 0, Vec::new()));
    }

    fn png_chunks(png: &[u8]) -> Vec<(String, Vec<u8>)> {
        assert_eq!(&png[..8], &PNG_SIGNATURE);
        let mut position = 8;
        let mut chunks = Vec::new();
        while position < png.len() {
            let length =
                u32::from_be_bytes(png[position..position + 4].try_into().unwrap()) as usize;
            let kind = std::str::from_utf8(&png[position + 4..position + 8])
                .unwrap()
                .to_string();
            let data = png[position + 8..position + 8 + length].to_vec();
            let crc = u32::from_be_bytes(
                png[position + 8 + length..position + 12 + length]
                    .try_into()
                    .unwrap(),
            );
            let crc_input = &png[position + 4..position + 8 + length];
            assert_eq!(crc, crc32(crc_input));
            chunks.push((kind, data));
            position += 12 + length;
        }
        assert_eq!(position, png.len());
        chunks
    }

    fn decode_stored_zlib(zlib: &[u8]) -> Vec<u8> {
        assert_eq!(&zlib[..2], &[0x78, 0x01]);
        let mut position = 2;
        let mut out = Vec::new();
        loop {
            let header = zlib[position];
            position += 1;
            let length = u16::from_le_bytes([zlib[position], zlib[position + 1]]) as usize;
            let nlength = u16::from_le_bytes([zlib[position + 2], zlib[position + 3]]);
            assert_eq!(nlength, !(length as u16));
            position += 4;
            out.extend_from_slice(&zlib[position..position + length]);
            position += length;
            if header & 1 == 1 {
                break;
            }
        }
        let expected = u32::from_be_bytes([
            zlib[position],
            zlib[position + 1],
            zlib[position + 2],
            zlib[position + 3],
        ]);
        assert_eq!(expected, adler32(&out));
        assert_eq!(position + 4, zlib.len());
        out
    }

    #[test]
    fn png_encoder_produces_valid_gray_png() {
        let pixels = [0u8, 255, 255, 0];
        let png = encode_png_gray(2, 2, &pixels);
        let chunks = png_chunks(&png);
        assert_eq!(
            chunks
                .iter()
                .map(|(kind, _)| kind.as_str())
                .collect::<Vec<_>>(),
            vec!["IHDR", "IDAT", "IEND"]
        );
        assert_eq!(chunks[0].1, vec![0, 0, 0, 2, 0, 0, 0, 2, 8, 0, 0, 0, 0]);
        let raw = decode_stored_zlib(&chunks[1].1);
        assert_eq!(raw, vec![0, 0, 255, 0, 255, 0]);
        assert!(chunks[2].1.is_empty());

        assert!(encode_png_gray(0, 2, &[]).is_empty());
        assert!(encode_png_gray(2, 2, &[0, 1, 2]).is_empty());
    }

    #[test]
    fn png_data_url_uses_base64_data_url_prefix() {
        assert_eq!(png_data_url(b"abc"), "data:image/png;base64,YWJj");
    }
}
