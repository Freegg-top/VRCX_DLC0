//! B 站网页接口的纯逻辑：wbi 签名、扫码登录状态、登录 cookie 整理、
//! 弹幕 XML 解析、错误分类，以及扫码登录 PNG 的最小编码。

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use md5::{Digest, Md5};
use serde_json::{json, Value};

/// wbi 混淆表：把 (img_key + sub_key) 重排后取前 32 位作为 mixin_key。
const WBI_MIXIN_TABLE: [usize; 64] = [
    46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29,
    28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25,
    54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
];

/// 登录后需要持久化的 cookie 白名单；sid、buvid_fp 等其余 cookie 不落盘。
const LOGIN_COOKIE_NAMES: [&str; 7] = [
    "SESSDATA",
    "bili_jct",
    "DedeUserID",
    "DedeUserID__ckMd5",
    "buvid3",
    "buvid4",
    "ac_time_value",
];

const PNG_SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];

/// 从 nav 响应（完整 `{code, data}` 或已取出的 `data` 对象）提取 wbi 的
/// `(img_key, sub_key)`：取两个 URL 的文件名去扩展名。
pub fn wbi_keys_from_nav(nav_data: &Value) -> Option<(String, String)> {
    let data = nav_data.get("data").unwrap_or(nav_data);
    let wbi_img = data.get("wbi_img")?;
    let img_key = url_filename_stem(wbi_img.get("img_url")?.as_str()?)?;
    let sub_key = url_filename_stem(wbi_img.get("sub_url")?.as_str()?)?;
    Some((img_key, sub_key))
}

fn url_filename_stem(url: &str) -> Option<String> {
    let without_query = url.split(['?', '#']).next().unwrap_or(url);
    let filename = without_query.rsplit('/').next().unwrap_or(without_query);
    let stem = filename.split('.').next().unwrap_or(filename).trim();
    (!stem.is_empty()).then(|| stem.to_string())
}

/// `(img_key + sub_key)` 按 wbi 混淆表重排并取前 32 位。
pub fn wbi_mixin_key(img_key: &str, sub_key: &str) -> String {
    let combined = format!("{img_key}{sub_key}");
    let chars: Vec<char> = combined.chars().collect();
    WBI_MIXIN_TABLE
        .iter()
        .filter_map(|index| chars.get(*index).copied())
        .take(32)
        .collect()
}

/// 标准的 `application/x-www-form-urlencoded` 编码，按 key 升序排列。
pub fn encode_query(params: &[(String, String)]) -> String {
    let mut sorted: Vec<&(String, String)> = params.iter().collect();
    sorted.sort_by(|left, right| left.0.cmp(&right.0));
    let mut serializer = url::form_urlencoded::Serializer::new(String::new());
    for (key, value) in sorted {
        serializer.append_pair(key, value);
    }
    serializer.finish()
}

/// 计算 wbi 签名参数：原参数 + `wts` + `w_rid`（值里的 `!'()*` 按算法剔除）。
pub fn wbi_sign(
    params: &[(&str, String)],
    img_key: &str,
    sub_key: &str,
    wts: i64,
) -> Vec<(String, String)> {
    let mut signed: Vec<(String, String)> = params
        .iter()
        .filter(|(key, _)| *key != "wts" && *key != "w_rid")
        .map(|(key, value)| ((*key).to_string(), sanitize_wbi_value(value)))
        .collect();
    signed.push(("wts".to_string(), wts.to_string()));
    let query = encode_query(&signed);
    let mixin_key = wbi_mixin_key(img_key, sub_key);
    let mut payload = query.into_bytes();
    payload.extend_from_slice(mixin_key.as_bytes());
    signed.push(("w_rid".to_string(), md5_hex(&payload)));
    signed
}

/// 组装最终查询串：排序后的参数与 wts 在前，`w_rid` 附在末尾。
pub fn wbi_signed_query(
    params: &[(&str, String)],
    img_key: &str,
    sub_key: &str,
    wts: i64,
) -> String {
    let signed = wbi_sign(params, img_key, sub_key, wts);
    let Some((w_rid_key, w_rid_value)) = signed.last().cloned() else {
        return String::new();
    };
    let rest = &signed[..signed.len() - 1];
    let query = encode_query(rest);
    let rid = url::form_urlencoded::Serializer::new(String::new())
        .append_pair(&w_rid_key, &w_rid_value)
        .finish();
    if query.is_empty() {
        rid
    } else {
        format!("{query}&{rid}")
    }
}

fn sanitize_wbi_value(value: &str) -> String {
    value
        .chars()
        .filter(|ch| !matches!(ch, '!' | '\'' | '(' | ')' | '*'))
        .collect()
}

fn md5_hex(bytes: &[u8]) -> String {
    use std::fmt::Write as _;

    let digest = Md5::digest(bytes);
    let mut hex = String::with_capacity(digest.len() * 2);
    for byte in digest {
        let _ = write!(hex, "{byte:02x}");
    }
    hex
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum QrLoginStatus {
    Waiting,
    Scanned,
    Confirmed,
    Expired,
    Unknown(i64),
}

impl QrLoginStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Waiting => "waiting",
            Self::Scanned => "scanned",
            Self::Confirmed => "confirmed",
            Self::Expired => "expired",
            Self::Unknown(_) => "unknown",
        }
    }
}

/// 从 poll 响应的 `data` 读取扫码状态（不是顶层 `code`）。
///
/// 实测 86101 = 未扫码（等待）、86038 = 二维码已失效、86090 = 已扫码未确认、
/// 0 = 确认成功；86120 也按等待处理。
pub fn qr_status_from_poll(data: &Value) -> QrLoginStatus {
    match data.get("code").and_then(Value::as_i64) {
        Some(0) => QrLoginStatus::Confirmed,
        Some(86090) => QrLoginStatus::Scanned,
        Some(86101) | Some(86120) => QrLoginStatus::Waiting,
        Some(86038) => QrLoginStatus::Expired,
        Some(code) => QrLoginStatus::Unknown(code),
        None => QrLoginStatus::Unknown(-1),
    }
}

/// 把 cookie 键值对拼成请求头 `a=1; b=2`。
pub fn cookies_to_header(pairs: &[(String, String)]) -> String {
    pairs
        .iter()
        .filter_map(|(name, value)| {
            let name = name.trim();
            let value = value.trim();
            (!name.is_empty() && !value.is_empty()).then(|| format!("{name}={value}"))
        })
        .collect::<Vec<_>>()
        .join("; ")
}

/// 解析本地存储的 cookie 头字符串（`a=1; b=2`），忽略空项。
pub fn parse_cookie_header(header: &str) -> Vec<(String, String)> {
    header
        .split(';')
        .filter_map(|part| {
            let (name, value) = part.split_once('=')?;
            let name = name.trim();
            let value = value.trim();
            (!name.is_empty() && !value.is_empty()).then(|| (name.to_string(), value.to_string()))
        })
        .collect()
}

/// 合并 cookie：已有名字原地更新，新名字追加到末尾。
pub fn merge_cookies(
    base: &[(String, String)],
    updates: &[(String, String)],
) -> Vec<(String, String)> {
    let mut merged = base.to_vec();
    for (name, value) in updates {
        let name = name.trim();
        let value = value.trim();
        if name.is_empty() || value.is_empty() {
            continue;
        }
        if let Some((_, existing_value)) = merged.iter_mut().find(|(key, _)| key == name) {
            *existing_value = value.to_string();
        } else {
            merged.push((name.to_string(), value.to_string()));
        }
    }
    merged
}

pub fn cookie_value<'a>(pairs: &'a [(String, String)], name: &str) -> Option<&'a str> {
    pairs
        .iter()
        .find(|(key, _)| key == name)
        .map(|(_, value)| value.as_str())
}

/// 从多条 `Set-Cookie` 头里只挑出需要持久化的登录 cookie（去掉 Path 等属性）。
pub fn pick_login_cookies(set_cookie_headers: &[String]) -> Vec<(String, String)> {
    let mut picked: Vec<(String, String)> = Vec::new();
    for header in set_cookie_headers {
        let Some(first_part) = header.split(';').next() else {
            continue;
        };
        let Some((name, value)) = first_part.split_once('=') else {
            continue;
        };
        let name = name.trim();
        let value = value.trim();
        if name.is_empty() || value.is_empty() || !LOGIN_COOKIE_NAMES.contains(&name) {
            continue;
        }
        if let Some((_, existing_value)) = picked.iter_mut().find(|(key, _)| key == name) {
            *existing_value = value.to_string();
        } else {
            picked.push((name.to_string(), value.to_string()));
        }
    }
    picked
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BiliApiErrorKind {
    NotLoggedIn,
    Blocked,
    RiskControl,
    Other,
}

impl BiliApiErrorKind {
    pub fn from_code(code: i64) -> Self {
        match code {
            -101 => Self::NotLoggedIn,
            -412 => Self::Blocked,
            -352 | -509 | -799 => Self::RiskControl,
            _ => Self::Other,
        }
    }

    /// 错误消息的稳定前缀，界面据此分支。
    pub fn prefix(self) -> &'static str {
        match self {
            Self::NotLoggedIn => "bili:not_logged_in",
            Self::Blocked => "bili:blocked",
            Self::RiskControl => "bili:risk_control",
            Self::Other => "bili:api_error",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BiliApiError {
    pub code: i64,
    pub message: String,
    pub kind: BiliApiErrorKind,
}

impl BiliApiError {
    pub fn formatted_message(&self) -> String {
        let prefix = self.kind.prefix();
        let message = self.message.trim();
        if message.is_empty() {
            format!("{prefix} (code {})", self.code)
        } else {
            format!("{prefix}: {message} (code {})", self.code)
        }
    }
}

/// 解析 B 站统一响应 `{code, message, data}`：code 为 0 返回 `data`，否则给出分类错误。
pub fn classify_response(json: &Value) -> Result<&Value, BiliApiError> {
    let code = json.get("code").and_then(Value::as_i64).unwrap_or(-1);
    if code == 0 {
        return Ok(json.get("data").unwrap_or(&Value::Null));
    }
    let message = json
        .get("message")
        .or_else(|| json.get("msg"))
        .and_then(Value::as_str)
        .unwrap_or_default()
        .trim()
        .to_string();
    Err(BiliApiError {
        code,
        message,
        kind: BiliApiErrorKind::from_code(code),
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionSummary {
    pub logged_in: bool,
    pub uid: Option<i64>,
    pub uname: Option<String>,
    pub face: Option<String>,
    pub vip: bool,
    pub level: Option<i64>,
}

/// 从 nav 响应（完整响应或 `data` 对象）整理登录摘要；未登录时清空个人信息。
pub fn session_from_nav(nav: &Value) -> SessionSummary {
    let data = nav.get("data").unwrap_or(nav);
    let uid = data
        .get("mid")
        .and_then(Value::as_i64)
        .or_else(|| data.get("uid").and_then(Value::as_i64));
    let uname = non_empty_string(data.get("uname"));
    let face = non_empty_string(data.get("face"));
    let is_login = data.get("isLogin").and_then(Value::as_bool);
    let logged_in = is_login.unwrap_or_else(|| uid.is_some() && uname.is_some());
    if !logged_in {
        return SessionSummary {
            logged_in: false,
            uid: None,
            uname: None,
            face: None,
            vip: false,
            level: None,
        };
    }
    let vip = value_is_positive(data.get("vipStatus"))
        || data.get("vip").is_some_and(|vip| {
            value_is_positive(vip.get("status")) || value_is_positive(vip.get("vipStatus"))
        });
    let level = data
        .get("level_info")
        .and_then(|info| {
            info.get("current_level")
                .and_then(Value::as_i64)
                .or_else(|| info.get("level").and_then(Value::as_i64))
        })
        .or_else(|| data.get("level").and_then(Value::as_i64));
    SessionSummary {
        logged_in: true,
        uid,
        uname,
        face,
        vip,
        level,
    }
}

fn non_empty_string(value: Option<&Value>) -> Option<String> {
    value
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(ToOwned::to_owned)
}

fn value_is_positive(value: Option<&Value>) -> bool {
    match value {
        Some(Value::Bool(flag)) => *flag,
        Some(value) => value.as_i64().is_some_and(|number| number > 0),
        None => false,
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct DanmakuItem {
    pub time: f64,
    pub mode: i64,
    pub size: i64,
    pub color: i64,
    pub text: String,
}

/// 解析 `x/v1/dm/list.so` 的 XML：`<d p="time,mode,size,color,...">text</d>`。
pub fn parse_danmaku_xml(xml: &str) -> Vec<DanmakuItem> {
    let mut items = Vec::new();
    let mut cursor = 0usize;
    while let Some(relative) = xml[cursor..].find("<d") {
        let start = cursor + relative;
        let after_open = &xml[start + 2..];
        let Some(first) = after_open.chars().next() else {
            break;
        };
        if !(first.is_whitespace() || first == '>' || first == '/') {
            cursor = start + 2;
            continue;
        }
        let Some(tag_end_relative) = after_open.find('>') else {
            break;
        };
        let tag_end = start + 2 + tag_end_relative;
        let tag = &xml[start + 2..tag_end];
        let self_closing = tag.trim_end().ends_with('/');
        let (raw_text, next_cursor) = if self_closing {
            ("", tag_end + 1)
        } else {
            let text_start = tag_end + 1;
            let Some(close_relative) = xml[text_start..].find("</d>") else {
                break;
            };
            (
                &xml[text_start..text_start + close_relative],
                text_start + close_relative + 4,
            )
        };
        if let Some(p) = attribute_value(tag, "p") {
            if let Some(item) = parse_danmaku_p(p, raw_text) {
                items.push(item);
            }
        }
        cursor = next_cursor;
    }
    items
}

fn attribute_value<'a>(tag: &'a str, name: &str) -> Option<&'a str> {
    let mut search_from = 0usize;
    while let Some(relative) = tag[search_from..].find(name) {
        let position = search_from + relative;
        let before_ok = position == 0
            || tag[..position]
                .chars()
                .next_back()
                .is_some_and(|ch| ch.is_whitespace());
        let after = &tag[position + name.len()..];
        let after_trimmed = after.trim_start();
        if before_ok && after_trimmed.starts_with('=') {
            let value_part = after_trimmed[1..].trim_start();
            let quote = value_part.chars().next()?;
            if quote == '"' || quote == '\'' {
                let value = &value_part[1..];
                let end = value.find(quote)?;
                return Some(&value[..end]);
            }
            let end = value_part
                .find(|ch: char| ch.is_whitespace())
                .unwrap_or(value_part.len());
            return Some(&value_part[..end]);
        }
        search_from = position + name.len();
        if search_from >= tag.len() {
            break;
        }
    }
    None
}

fn parse_danmaku_p(p: &str, raw_text: &str) -> Option<DanmakuItem> {
    let mut fields = p.split(',');
    let time = fields.next()?.trim().parse::<f64>().ok()?;
    if !time.is_finite() {
        return None;
    }
    let mode = fields.next()?.trim().parse::<i64>().ok()?;
    let size = fields.next()?.trim().parse::<i64>().ok()?;
    let color = fields.next()?.trim().parse::<i64>().ok()?;
    Some(DanmakuItem {
        time,
        mode,
        size,
        color,
        text: unescape_xml(raw_text),
    })
}

/// 单遍反转义 XML 实体，避免 `&amp;lt;` 被二次解析成 `<`。
pub fn unescape_xml(input: &str) -> String {
    if !input.contains('&') {
        return input.to_string();
    }
    let mut output = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(amp) = rest.find('&') {
        output.push_str(&rest[..amp]);
        let after = &rest[amp + 1..];
        let Some(semi) = after.find(';') else {
            output.push('&');
            rest = after;
            continue;
        };
        if semi > 12 {
            output.push('&');
            rest = after;
            continue;
        }
        let entity = &after[..semi];
        let decoded = match entity {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            "nbsp" => Some('\u{00A0}'),
            _ if entity.starts_with("#x") || entity.starts_with("#X") => {
                u32::from_str_radix(&entity[2..], 16)
                    .ok()
                    .and_then(char::from_u32)
            }
            _ if entity.starts_with('#') => {
                entity[1..].parse::<u32>().ok().and_then(char::from_u32)
            }
            _ => None,
        };
        match decoded {
            Some(ch) => {
                output.push(ch);
                rest = &after[semi + 1..];
            }
            None => {
                output.push('&');
                rest = after;
            }
        }
    }
    output.push_str(rest);
    output
}

/// 解压 HTTP 响应体，按**实际字节**判断格式，不看响应头。
///
/// B 站弹幕接口把原始 deflate 流标成 `Content-Encoding: deflate`（按规范应是 zlib
/// 包装），HTTP 库照响应头解压必然失败（`incorrect header check`）。所以这类接口要用
/// 关闭自动解压的客户端取原始字节，再交给这里：gzip 魔数 → gzip；zlib 头 → zlib；
/// 其余按原始 deflate；首选失败再依次试另外两种。解不开时返回 Err，由调用方决定兜底。
pub fn inflate_body(bytes: &[u8]) -> Result<Vec<u8>, String> {
    use std::io::Read;

    use flate2::read::{DeflateDecoder, GzDecoder, ZlibDecoder};

    fn run(mut decoder: impl Read) -> Option<Vec<u8>> {
        let mut out = Vec::new();
        // 必须完整读完且不出错，半个结果不算成功。
        decoder.read_to_end(&mut out).ok()?;
        Some(out)
    }

    if bytes.is_empty() {
        return Ok(Vec::new());
    }
    let gzip = || run(GzDecoder::new(bytes));
    let zlib = || run(ZlibDecoder::new(bytes));
    let raw = || run(DeflateDecoder::new(bytes));
    let looks_gzip = bytes.starts_with(&[0x1f, 0x8b]);
    let looks_zlib =
        bytes.len() >= 2 && bytes[0] == 0x78 && u16::from_be_bytes([bytes[0], bytes[1]]) % 31 == 0;
    let attempts: [Option<Vec<u8>>; 3] = if looks_gzip {
        [gzip(), zlib(), raw()]
    } else if looks_zlib {
        [zlib(), gzip(), raw()]
    } else {
        [raw(), gzip(), zlib()]
    };
    attempts
        .into_iter()
        .flatten()
        .next()
        .ok_or_else(|| "response body is not decodable compressed data".to_string())
}

/// 把 8 位灰度像素编码成最小 PNG（不压缩，使用 stored deflate 块）。
/// 仅用于扫码登录二维码：`image` 不是壳的直接依赖，这里避免额外依赖。
pub fn encode_gray_png(width: u32, height: u32, pixels: &[u8]) -> Result<Vec<u8>, String> {
    if width == 0 || height == 0 {
        return Err("image dimensions must be non-zero".into());
    }
    let row_length = width as usize;
    let expected = row_length
        .checked_mul(height as usize)
        .ok_or_else(|| "image dimensions overflow".to_string())?;
    if pixels.len() != expected {
        return Err(format!(
            "pixel buffer length {} does not match {width}x{height}",
            pixels.len()
        ));
    }
    let mut scanlines = Vec::with_capacity((row_length + 1) * height as usize);
    for row in pixels.chunks_exact(row_length) {
        scanlines.push(0); // filter type 0 (None)
        scanlines.extend_from_slice(row);
    }
    let zlib = zlib_stored(&scanlines);
    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&width.to_be_bytes());
    ihdr.extend_from_slice(&height.to_be_bytes());
    ihdr.extend_from_slice(&[8, 0, 0, 0, 0]);
    let mut png = Vec::new();
    png.extend_from_slice(&PNG_SIGNATURE);
    push_png_chunk(&mut png, b"IHDR", &ihdr);
    push_png_chunk(&mut png, b"IDAT", &zlib);
    push_png_chunk(&mut png, b"IEND", &[]);
    Ok(png)
}

pub fn png_data_url(png: &[u8]) -> String {
    format!("data:image/png;base64,{}", B64.encode(png))
}

fn zlib_stored(data: &[u8]) -> Vec<u8> {
    let mut output = Vec::with_capacity(data.len() + data.len() / 0xFFFF * 5 + 16);
    output.push(0x78);
    output.push(0x01);
    if data.is_empty() {
        output.extend_from_slice(&[0x01, 0x00, 0x00, 0xFF, 0xFF]);
    } else {
        let mut offset = 0usize;
        while offset < data.len() {
            let length = (data.len() - offset).min(0xFFFF);
            let is_last = offset + length == data.len();
            output.push(if is_last { 0x01 } else { 0x00 });
            output.extend_from_slice(&(length as u16).to_le_bytes());
            output.extend_from_slice(&(!(length as u16)).to_le_bytes());
            output.extend_from_slice(&data[offset..offset + length]);
            offset += length;
        }
    }
    output.extend_from_slice(&adler32(data).to_be_bytes());
    output
}

fn push_png_chunk(output: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
    output.extend_from_slice(&(data.len() as u32).to_be_bytes());
    let crc_start = output.len();
    output.extend_from_slice(kind);
    output.extend_from_slice(data);
    let crc = crc32(&output[crc_start..]);
    output.extend_from_slice(&crc.to_be_bytes());
}

fn adler32(data: &[u8]) -> u32 {
    const MODULUS: u32 = 65521;
    let mut first = 1u32;
    let mut second = 0u32;
    for &byte in data {
        first = (first + u32::from(byte)) % MODULUS;
        second = (second + first) % MODULUS;
    }
    (second << 16) | first
}

fn crc32(data: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &byte in data {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            if crc & 1 != 0 {
                crc = (crc >> 1) ^ 0xEDB8_8320;
            } else {
                crc >>= 1;
            }
        }
    }
    !crc
}

/// 校验 BV 号：`BV` 开头 + 10 位字母数字，返回去空白后的值。
pub fn validate_bvid(bvid: &str) -> Result<String, String> {
    let trimmed = bvid.trim();
    let bytes = trimmed.as_bytes();
    let valid = bytes.len() == 12
        && bytes[0] == b'B'
        && bytes[1] == b'V'
        && bytes[2..].iter().all(|byte| byte.is_ascii_alphanumeric());
    if valid {
        Ok(trimmed.to_string())
    } else {
        Err("bvid 格式无效".to_string())
    }
}

pub fn validate_page(page: u32) -> Result<u32, String> {
    if page >= 1 {
        Ok(page)
    } else {
        Err("page 必须大于等于 1".to_string())
    }
}

/// 校验搜索关键词：去首尾空白后非空，且不超过 100 个字符。
pub fn validate_search_keyword(keyword: &str) -> Result<String, String> {
    let trimmed = keyword.trim();
    if trimmed.is_empty() {
        return Err("搜索关键词不能为空".to_string());
    }
    if trimmed.chars().count() > 100 {
        return Err("搜索关键词不能超过 100 个字符".to_string());
    }
    Ok(trimmed.to_string())
}

pub fn validate_mid(mid: i64) -> Result<i64, String> {
    if mid > 0 {
        Ok(mid)
    } else {
        Err("mid 必须大于 0".to_string())
    }
}

pub fn validate_area_id(area_id: i64) -> Result<i64, String> {
    if area_id >= 0 {
        Ok(area_id)
    } else {
        Err("areaId 不能为负数".to_string())
    }
}

/// 评论排序 -> 接口 `mode`：`hot`/默认 = 3（仅按热度），`new` = 2（仅按时间）。
pub fn comment_mode(sort: Option<&str>) -> Result<u32, String> {
    match sort.map(str::trim).unwrap_or_default() {
        "" | "hot" => Ok(3),
        "new" => Ok(2),
        other => Err(format!("不支持的评论排序方式 {other}")),
    }
}

/// 评论每页条数（`x/v2/reply/main` 的 `ps`）。
const COMMENT_PAGE_SIZE: u32 = 20;

/// 评论翻页参数 `next`：第一页传 0；热度排序传页码，时间排序传 `(page - 1) * 20` 偏移。
pub fn comment_next(mode: u32, page: u32) -> u32 {
    if page <= 1 {
        return 0;
    }
    if mode == 2 {
        (page - 1).saturating_mul(COMMENT_PAGE_SIZE)
    } else {
        page
    }
}

/// 直播排序白名单：默认按人气；空串也按默认人气处理（接口对空串返回空列表）。
pub fn live_room_sort(sort: Option<&str>) -> Result<&'static str, String> {
    match sort.map(str::trim).unwrap_or_default() {
        "" | "online" => Ok("online"),
        "live_time" => Ok("live_time"),
        other => Err(format!("不支持的直播排序方式 {other}")),
    }
}

/// 把时长（数字秒或 `MM:SS` / `HH:MM:SS` 文本）转成秒。
pub fn parse_duration_seconds(value: &Value) -> i64 {
    if let Some(number) = value.as_i64() {
        return number.max(0);
    }
    if let Some(number) = value.as_f64() {
        return number.max(0.0) as i64;
    }
    let Some(text) = value.as_str() else {
        return 0;
    };
    let text = text.trim();
    if text.is_empty() {
        return 0;
    }
    let mut total: i64 = 0;
    for part in text.split(':') {
        let Ok(number) = part.trim().parse::<i64>() else {
            return 0;
        };
        total = total.saturating_mul(60).saturating_add(number.max(0));
    }
    total
}

fn int_value(value: Option<&Value>) -> Option<i64> {
    match value? {
        Value::Number(number) => number.as_i64(),
        Value::String(text) => text.trim().parse::<i64>().ok(),
        _ => None,
    }
}

fn int_or(value: Option<&Value>, default: i64) -> i64 {
    int_value(value).unwrap_or(default)
}

fn str_value(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Number(number)) => number.to_string(),
        Some(Value::Bool(flag)) => flag.to_string(),
        _ => String::new(),
    }
}

/// 返回第一个非空字符串字段的原始值（不裁剪内容）。
fn first_str(values: &[Option<&Value>]) -> String {
    values
        .iter()
        .find_map(|value| {
            let text = str_value(*value);
            (!text.trim().is_empty()).then_some(text)
        })
        .unwrap_or_default()
}

fn unwrap_data(value: &Value) -> &Value {
    value
        .get("data")
        .filter(|inner| !inner.is_null())
        .unwrap_or(value)
}

/// 把 `x/v2/reply/main`（已取出的 `data`）映射为契约结构。
pub fn map_comments(data: &Value, page: u32) -> Value {
    let cursor = data.get("cursor");
    let count = int_or(cursor.and_then(|cursor| cursor.get("all_count")), 0)
        .max(int_or(data.pointer("/page/count"), 0));
    let replies: Vec<Value> = data
        .get("replies")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .map(|entry| map_comment_entry(entry, 1))
                .collect()
        })
        .unwrap_or_default();
    // 时间排序走旧的 `next` 翻页时 `is_end` 偶尔提前为 true，用总条数兜底判断。
    let has_more = if replies.is_empty() {
        false
    } else {
        match cursor
            .and_then(|cursor| cursor.get("is_end"))
            .and_then(Value::as_bool)
        {
            Some(true) => count > 0 && i64::from(page) * i64::from(COMMENT_PAGE_SIZE) < count,
            Some(false) => true,
            None => true,
        }
    };
    json!({
        "count": count,
        "hasMore": has_more,
        "replies": replies,
    })
}

fn map_comment_entry(entry: &Value, depth: u8) -> Value {
    let member = entry.get("member").unwrap_or(&Value::Null);
    let level = int_or(
        member
            .get("level_info")
            .and_then(|info| info.get("current_level"))
            .or_else(|| member.get("level")),
        0,
    );
    let mid = int_value(entry.get("mid"))
        .or_else(|| int_value(member.get("mid")))
        .unwrap_or(0);
    let content = match entry.get("content") {
        Some(Value::Object(object)) => str_value(object.get("message")),
        Some(Value::String(text)) => text.clone(),
        _ => String::new(),
    };
    let reply_count = int_value(entry.get("rcount"))
        .or_else(|| int_value(entry.get("count")))
        .unwrap_or(0);
    let nested: Vec<Value> = if depth > 0 {
        entry
            .get("replies")
            .and_then(Value::as_array)
            .map(|list| {
                list.iter()
                    .map(|reply| map_comment_entry(reply, depth - 1))
                    .collect()
            })
            .unwrap_or_default()
    } else {
        Vec::new()
    };
    json!({
        "rpid": int_or(entry.get("rpid").or_else(|| entry.get("rpid_str")), 0),
        "mid": mid,
        "author": str_value(member.get("uname")),
        "avatar": str_value(member.get("avatar")),
        "level": level,
        "content": content,
        "ctime": int_or(entry.get("ctime"), 0),
        "likes": int_or(entry.get("like"), 0),
        "replyCount": reply_count,
        "replies": nested,
    })
}

/// 把 `x/space/wbi/arc/search`（已取出的 `data`）映射为契约结构。
pub fn map_uploader_videos(data: &Value, mid: i64, page: u32, page_size: u32) -> Value {
    let page_info = data.get("page");
    let total = int_value(page_info.and_then(|value| value.get("count")));
    let pn = int_or(page_info.and_then(|value| value.get("pn")), i64::from(page)).max(1);
    let ps = int_or(
        page_info.and_then(|value| value.get("ps")),
        i64::from(page_size),
    )
    .max(1);
    let videos: Vec<Value> = data
        .pointer("/list/vlist")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .map(|video| {
                    let duration = video
                        .get("duration")
                        .or_else(|| video.get("length"))
                        .unwrap_or(&Value::Null);
                    let pubdate = video
                        .get("created")
                        .or_else(|| video.get("pubdate"))
                        .unwrap_or(&Value::Null);
                    let cover = video
                        .get("pic")
                        .or_else(|| video.get("cover"))
                        .unwrap_or(&Value::Null);
                    json!({
                        "bvid": str_value(video.get("bvid")),
                        "title": str_value(video.get("title")),
                        "cover": str_value(Some(cover)),
                        "duration": parse_duration_seconds(duration),
                        "play": int_or(video.get("play"), 0),
                        "danmaku": int_or(video.get("video_review"), 0),
                        "pubdate": int_or(Some(pubdate), 0),
                        "description": str_value(video.get("description")),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    let has_more = match total {
        Some(total) => !videos.is_empty() && pn.saturating_mul(ps) < total,
        None => !videos.is_empty(),
    };
    json!({
        "mid": mid,
        "total": total,
        "hasMore": has_more,
        "videos": videos,
    })
}

/// 把直播分区接口的 `data`（父分区数组）拍平成 `{areas: [...]}`。
pub fn map_live_areas(data: &Value) -> Value {
    let mut areas = Vec::new();
    if let Some(parents) = data.as_array() {
        for parent in parents {
            let parent_id = int_or(parent.get("id"), 0);
            areas.push(json!({
                "id": parent_id,
                "name": str_value(parent.get("name")),
                "parentId": Value::Null,
            }));
            if let Some(children) = parent.get("list").and_then(Value::as_array) {
                for child in children {
                    areas.push(json!({
                        "id": int_or(child.get("id"), 0),
                        "name": str_value(child.get("name")),
                        "parentId": int_or(child.get("parent_id"), parent_id),
                    }));
                }
            }
        }
    }
    json!({ "areas": areas })
}

/// 把直播房间列表接口的 `data` 映射为契约结构；请求时可多取 1 条判断 `hasMore`。
pub fn map_live_rooms(data: &Value, page_size: u32) -> Value {
    let items: &[Value] = data
        .as_array()
        .map(Vec::as_slice)
        .or_else(|| {
            data.get("list")
                .and_then(Value::as_array)
                .map(Vec::as_slice)
        })
        .unwrap_or(&[]);
    let limit = usize::try_from(page_size.max(1)).unwrap_or(usize::MAX);
    let has_more = items.len() > limit;
    let rooms: Vec<Value> = items
        .iter()
        .take(limit)
        .map(|room| {
            let cover = room
                .get("cover")
                .and_then(Value::as_str)
                .filter(|value| !value.trim().is_empty())
                .or_else(|| room.get("user_cover").and_then(Value::as_str))
                .or_else(|| room.get("system_cover").and_then(Value::as_str))
                .unwrap_or_default();
            let area_name = room
                .get("area_name")
                .and_then(Value::as_str)
                .filter(|value| !value.trim().is_empty())
                .or_else(|| room.get("area_v2_name").and_then(Value::as_str))
                .or_else(|| room.get("parent_name").and_then(Value::as_str))
                .unwrap_or_default();
            json!({
                "roomId": int_or(room.get("roomid").or_else(|| room.get("room_id")), 0),
                "title": str_value(room.get("title")),
                "uname": str_value(room.get("uname")),
                "cover": cover,
                "online": int_or(room.get("online"), 0),
                "areaName": area_name,
                "liveStatus": int_or(room.get("live_status"), 1),
            })
        })
        .collect();
    json!({
        "hasMore": has_more,
        "rooms": rooms,
    })
}

/// 去掉搜索结果里的 HTML 高亮标签（如 `<em class="keyword">...</em>`）
/// 并还原常见实体；不完整的 `<` 原样保留。
pub fn strip_html_tags(text: &str) -> String {
    let mut output = String::with_capacity(text.len());
    let mut index = 0usize;
    while index < text.len() {
        let Some(ch) = text[index..].chars().next() else {
            break;
        };
        if ch == '<' {
            let after = &text[index + 1..];
            let tag_like = after
                .chars()
                .next()
                .is_some_and(|next| next.is_ascii_alphabetic() || matches!(next, '/' | '!' | '?'));
            if tag_like {
                if let Some(close) = after.find('>') {
                    index += 1 + close + 1;
                    continue;
                }
            }
        }
        output.push(ch);
        index += ch.len_utf8();
    }
    unescape_xml(&output)
}

/// 在线人数等计数字段：兼容数字与字符串，空串或无效值按 0 处理。
fn parse_count(value: Option<&Value>) -> i64 {
    match value {
        Some(Value::Number(number)) => number
            .as_i64()
            .or_else(|| {
                number
                    .as_f64()
                    .filter(|value| value.is_finite())
                    .map(|value| value as i64)
            })
            .unwrap_or(0)
            .max(0),
        Some(Value::String(text)) => {
            let digits: String = text.chars().filter(char::is_ascii_digit).collect();
            digits.parse::<i64>().unwrap_or(0).max(0)
        }
        _ => 0,
    }
}

fn live_search_items(data: &Value) -> &[Value] {
    match data.get("result") {
        Some(Value::Array(items)) => items.as_slice(),
        Some(Value::Object(_)) => data
            .pointer("/result/live_room")
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or(&[]),
        _ => &[],
    }
}

/// 把直播间搜索接口（`x/web-interface/wbi/search/type?search_type=live_room`）
/// 的 `data` 映射为契约结构 `{hasMore, rooms}`。
pub fn map_live_search(data: &Value, page: u32) -> Value {
    let data = unwrap_data(data);
    let rooms: Vec<Value> = live_search_items(data)
        .iter()
        .filter(|item| item.is_object())
        .map(|item| {
            let cover = first_str(&[
                item.get("cover"),
                item.get("user_cover"),
                item.get("system_cover"),
                item.get("pic"),
            ]);
            let area_name = strip_html_tags(&first_str(&[
                item.get("cate_name"),
                item.get("area_name"),
                item.get("area_v2_name"),
                item.get("parent_name"),
            ]));
            json!({
                "roomId": int_value(item.get("roomid").or_else(|| item.get("room_id"))).unwrap_or(0),
                "title": strip_html_tags(&str_value(item.get("title"))),
                "uname": strip_html_tags(&str_value(item.get("uname"))),
                "cover": cover,
                "online": parse_count(item.get("online")),
                "areaName": area_name,
                "liveStatus": int_or(item.get("live_status"), 1),
            })
        })
        .collect();
    let current_page = int_value(data.get("page"))
        .unwrap_or(i64::from(page))
        .max(1);
    let num_pages = int_value(data.get("numPages"))
        .or_else(|| int_value(data.pointer("/pageinfo/live_room/numPages")))
        .or_else(|| int_value(data.pointer("/pageinfo/live_room/pages")));
    let num_results = int_value(data.get("numResults"))
        .or_else(|| int_value(data.pointer("/pageinfo/live_room/numResults")))
        .or_else(|| int_value(data.pointer("/pageinfo/live_room/total")));
    let page_size = int_value(data.get("pagesize")).or_else(|| int_value(data.get("page_size")));
    let has_more = if let Some(num_pages) = num_pages {
        current_page < num_pages
    } else if let (Some(num_results), Some(page_size)) = (num_results, page_size) {
        page_size > 0 && current_page.saturating_mul(page_size) < num_results
    } else {
        !rooms.is_empty()
    };
    json!({
        "hasMore": has_more,
        "rooms": rooms,
    })
}

/// 把动态流接口的 `data` 映射为契约结构。
pub fn map_dynamics(data: &Value) -> Value {
    let has_more = data
        .get("has_more")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let next_offset = data
        .get("offset")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned);
    let items: Vec<Value> = data
        .get("items")
        .and_then(Value::as_array)
        .map(|list| list.iter().map(map_dynamic_item).collect())
        .unwrap_or_default();
    json!({
        "hasMore": has_more,
        "nextOffset": next_offset,
        "items": items,
    })
}

fn map_dynamic_item(item: &Value) -> Value {
    let modules = item.get("modules").unwrap_or(&Value::Null);
    let author_module = modules.get("module_author").unwrap_or(&Value::Null);
    let dynamic = modules.get("module_dynamic").unwrap_or(&Value::Null);
    let module_stat = modules
        .get("module_stat")
        .or_else(|| item.get("module_stat"))
        .unwrap_or(&Value::Null);
    let stats = map_dynamic_stats(module_stat);
    let major = dynamic.get("major").unwrap_or(&Value::Null);
    let archive = major.get("archive").filter(|value| value.is_object());
    let opus = major.get("opus").filter(|value| value.is_object());
    let draw = major.get("draw").filter(|value| value.is_object());
    let article = major.get("article").filter(|value| value.is_object());

    let video = archive.map(|archive| {
        let duration = archive
            .get("duration_text")
            .or_else(|| archive.get("duration"))
            .unwrap_or(&Value::Null);
        json!({
            "bvid": str_value(archive.get("bvid")),
            "title": str_value(archive.get("title")),
            "cover": str_value(archive.get("cover")),
            "duration": parse_duration_seconds(duration),
        })
    });

    let mut images: Vec<String> = Vec::new();
    let mut visual_images = false;
    if let Some(draw) = draw {
        if let Some(items) = draw.get("items").and_then(Value::as_array) {
            for item in items {
                let src = str_value(item.get("src"));
                if !src.trim().is_empty() {
                    images.push(src);
                }
            }
        }
        visual_images = !images.is_empty();
    }
    if !visual_images {
        if let Some(opus) = opus {
            if let Some(pics) = opus.get("pics").and_then(Value::as_array) {
                let mut opus_images = Vec::new();
                for pic in pics {
                    let url = first_str(&[
                        pic.get("url"),
                        pic.get("src"),
                        pic.get("img_src"),
                        Some(pic),
                    ]);
                    if !url.trim().is_empty() {
                        opus_images.push(url);
                    }
                }
                visual_images = !opus_images.is_empty();
                images = opus_images;
            }
        }
    }
    if images.is_empty() {
        if let Some(article) = article {
            if let Some(covers) = article.get("covers").and_then(Value::as_array) {
                for cover in covers {
                    let url = str_value(Some(cover));
                    if !url.trim().is_empty() {
                        images.push(url);
                    }
                }
            }
        }
    }

    let mut text = first_str(&[dynamic.pointer("/desc/text")]);
    if text.trim().is_empty() {
        if let Some(opus) = opus {
            text = first_str(&[opus.pointer("/summary/text"), opus.get("title")]);
        }
    }
    if text.trim().is_empty() {
        if let Some(article) = article {
            text = first_str(&[article.get("title"), article.get("desc")]);
        }
    }

    let kind = if video.is_some() {
        "video"
    } else if visual_images {
        "image"
    } else if !text.trim().is_empty() {
        "text"
    } else {
        "other"
    };

    let author = json!({
        "mid": int_or(author_module.get("mid"), 0),
        "name": str_value(author_module.get("name")),
        "avatar": str_value(author_module.get("face")),
    });

    json!({
        "id": str_value(item.get("id_str")),
        "type": kind,
        "text": text,
        "timestamp": int_or(author_module.get("pub_ts"), 0),
        "author": author,
        "video": video,
        "images": images,
        "stats": stats,
    })
}

/// 读取动态统计项的数量：兼容任务约定的 `info` 字段与接口实际的 `count` 字段。
fn dynamic_stat_count(stat: Option<&Value>) -> i64 {
    let Some(stat) = stat else {
        return 0;
    };
    if let Some(info) = stat.get("info") {
        if let Some(value) = int_value(Some(info)) {
            return value.max(0);
        }
        if let Some(value) = int_value(info.get("count")) {
            return value.max(0);
        }
    }
    int_or(stat.get("count"), 0).max(0)
}

fn map_dynamic_stats(module_stat: &Value) -> Value {
    json!({
        "like": dynamic_stat_count(module_stat.get("like")),
        "comment": dynamic_stat_count(
            module_stat
                .get("comment")
                .or_else(|| module_stat.get("reply")),
        ),
        "forward": dynamic_stat_count(module_stat.get("forward")),
    })
}

fn map_actor(user: Option<&Value>) -> Option<Value> {
    let user = user.filter(|value| value.is_object())?;
    let name = first_str(&[
        user.get("nickname"),
        user.get("name"),
        user.get("uname"),
        user.get("account_info").and_then(|info| info.get("name")),
    ]);
    let avatar = first_str(&[
        user.get("avatar"),
        user.get("face"),
        user.get("account_info")
            .and_then(|info| info.get("pic_url")),
    ]);
    Some(json!({
        "mid": int_or(user.get("mid"), 0),
        "name": name,
        "avatar": avatar,
    }))
}

/// 未读汇总：`x/msgfeed/unread` + 私信未读数（可选，失败时传 None 降级为 0）。
pub fn map_unread(
    unread_data: Option<&Value>,
    private_unread_data: Option<&Value>,
) -> (Value, i64) {
    let unread = unread_data.map(unwrap_data).unwrap_or(&Value::Null);
    let reply = int_value(unread.get("reply"))
        .or_else(|| int_value(unread.get("recv_reply")))
        .unwrap_or(0)
        .max(0);
    let at = int_or(unread.get("at"), 0).max(0);
    let like = int_value(unread.get("like"))
        .or_else(|| int_value(unread.get("recv_like")))
        .unwrap_or(0)
        .max(0);
    let system = int_or(unread.get("sys_msg"), 0).max(0);
    let message = private_unread_data.map(private_message_unread).unwrap_or(0);
    let total = reply + at + like + message + system;
    (
        json!({
            "reply": reply,
            "at": at,
            "like": like,
            "message": message,
            "system": system,
        }),
        total,
    )
}

/// 未读私信数求和：`follow_unread + unfollow_unread`。
pub fn private_message_unread(data: &Value) -> i64 {
    let data = unwrap_data(data);
    if data.get("follow_unread").is_some() || data.get("unfollow_unread").is_some() {
        int_or(data.get("follow_unread"), 0).max(0) + int_or(data.get("unfollow_unread"), 0).max(0)
    } else {
        int_or(data.get("unread_count"), 0).max(0)
    }
}

/// 把 `x/msgfeed/{reply,at,like}` 的 `data` 映射为通知列表。
pub fn map_notifications(kind: &str, data: &Value) -> Vec<Value> {
    let data = unwrap_data(data);
    let items: &[Value] = data
        .get("items")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    items
        .iter()
        .filter(|entry| entry.is_object())
        .map(|entry| {
            let item = entry.get("item").unwrap_or(&Value::Null);
            let text = first_str(&[
                item.get("title"),
                item.get("source_content"),
                item.get("content"),
                item.get("desc"),
                entry.get("title"),
                entry.get("content"),
                entry.get("text"),
            ]);
            let timestamp = int_value(
                entry
                    .get("reply_time")
                    .or_else(|| entry.get("time"))
                    .or_else(|| entry.get("ctime")),
            );
            let actor = map_actor(entry.get("user").or_else(|| entry.get("actor")));
            json!({
                "type": kind,
                "text": text,
                "timestamp": timestamp,
                "actor": actor,
            })
        })
        .collect()
}

/// 把系统通知接口（`message.bilibili.com/x/sys-msg/query_notify_list`）的 `data` 映射为通知列表。
pub fn map_system_notifications(data: &Value) -> Vec<Value> {
    let data = unwrap_data(data);
    let items: &[Value] = data
        .as_array()
        .map(Vec::as_slice)
        .or_else(|| {
            data.get("items")
                .and_then(Value::as_array)
                .map(Vec::as_slice)
        })
        .or_else(|| {
            data.get("list")
                .and_then(Value::as_array)
                .map(Vec::as_slice)
        })
        .or_else(|| {
            data.get("notices")
                .and_then(Value::as_array)
                .map(Vec::as_slice)
        })
        .unwrap_or(&[]);
    items
        .iter()
        .filter(|entry| entry.is_object())
        .map(|entry| {
            let text = first_str(&[
                entry.get("title"),
                entry.get("content"),
                entry.get("text"),
                entry.get("summary"),
            ]);
            let timestamp = int_value(
                entry
                    .get("time")
                    .or_else(|| entry.get("ctime"))
                    .or_else(|| entry.get("ts"))
                    .or_else(|| entry.get("pub_time")),
            );
            let actor = map_actor(entry.get("user").or_else(|| entry.get("actor")));
            json!({
                "type": "system",
                "text": text,
                "timestamp": timestamp,
                "actor": actor,
            })
        })
        .collect()
}

/// 消息中心分类（对应 `bili__messages` 的 `category`）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MessageCategory {
    Reply,
    At,
    Like,
    System,
}

impl MessageCategory {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Reply => "reply",
            Self::At => "at",
            Self::Like => "like",
            Self::System => "system",
        }
    }

    /// `/x/msgfeed/*` 翻页时使用的时间参数名；系统通知走 `cursor`，没有时间参数。
    pub fn time_param(self) -> Option<&'static str> {
        match self {
            Self::Reply => Some("reply_time"),
            Self::At => Some("at_time"),
            Self::Like => Some("like_time"),
            Self::System => None,
        }
    }
}

/// 校验并归一化消息分类。
pub fn message_category(category: &str) -> Result<MessageCategory, String> {
    match category.trim() {
        "reply" => Ok(MessageCategory::Reply),
        "at" => Ok(MessageCategory::At),
        "like" => Ok(MessageCategory::Like),
        "system" => Ok(MessageCategory::System),
        other => Err(format!("不支持的消息分类 {other}")),
    }
}

/// 下一页游标：`/x/msgfeed/*` 用 `id` + 时间，系统通知用 `cursor`。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MessageCursor {
    Msgfeed { id: String, time: Option<i64> },
    System { cursor: String },
}

/// 从单页响应提取可用的下一页游标；已经到底或缺少游标时返回 None。
pub fn extract_message_cursor(category: MessageCategory, data: &Value) -> Option<MessageCursor> {
    let data = unwrap_data(data);
    match category {
        MessageCategory::System => system_message_entries(data).iter().rev().find_map(|entry| {
            let cursor = first_str(&[entry.get("cursor"), entry.get("last_cursor")]);
            (!cursor.trim().is_empty()).then_some(MessageCursor::System { cursor })
        }),
        MessageCategory::Like => {
            let cursor = data
                .pointer("/total/cursor")
                .filter(|value| value.is_object())
                .or_else(|| data.get("cursor").filter(|value| value.is_object()))?;
            msgfeed_cursor(cursor)
        }
        MessageCategory::Reply | MessageCategory::At => {
            let cursor = data.get("cursor").filter(|value| value.is_object())?;
            msgfeed_cursor(cursor)
        }
    }
}

fn msgfeed_cursor(cursor: &Value) -> Option<MessageCursor> {
    if cursor.get("is_end").and_then(Value::as_bool) == Some(true) {
        return None;
    }
    let id = first_str(&[cursor.get("id"), cursor.get("id_str")]);
    if id.trim().is_empty() {
        return None;
    }
    let time = int_value(cursor.get("time").or_else(|| cursor.get("reply_time")));
    Some(MessageCursor::Msgfeed { id, time })
}

/// 构造消息列表请求参数：基础参数 + 翻页游标（系统通知另带 `csrf`）。
pub fn message_query_params(
    category: MessageCategory,
    cursor: Option<&MessageCursor>,
    csrf: &str,
) -> Vec<(String, String)> {
    let mut params: Vec<(String, String)> = Vec::new();
    match category {
        MessageCategory::System => {
            params.push(("csrf".to_string(), csrf.trim().to_string()));
            params.push(("build".to_string(), "0".to_string()));
            params.push(("mobi_app".to_string(), "web".to_string()));
            if let Some(MessageCursor::System { cursor }) = cursor {
                params.push(("cursor".to_string(), cursor.clone()));
                params.push(("data_type".to_string(), "1".to_string()));
            }
        }
        _ => {
            params.push(("build".to_string(), "0".to_string()));
            params.push(("mobi_app".to_string(), "web".to_string()));
            params.push(("platform".to_string(), "web".to_string()));
            if let Some(MessageCursor::Msgfeed { id, time }) = cursor {
                params.push(("id".to_string(), id.clone()));
                if let (Some(time), Some(time_param)) = (time, category.time_param()) {
                    params.push((time_param.to_string(), time.to_string()));
                }
            }
        }
    }
    params
}

fn system_message_entries(data: &Value) -> &[Value] {
    if let Some(items) = data.as_array() {
        return items;
    }
    for key in ["items", "list", "notices", "system_notify_list"] {
        if let Some(items) = data.get(key).and_then(Value::as_array) {
            return items;
        }
    }
    &[]
}

fn message_entries<'a>(category: MessageCategory, data: &'a Value) -> &'a [Value] {
    match category {
        MessageCategory::System => system_message_entries(data),
        MessageCategory::Like => data
            .pointer("/total/items")
            .and_then(Value::as_array)
            .or_else(|| data.get("items").and_then(Value::as_array))
            .or_else(|| data.pointer("/latest/items").and_then(Value::as_array))
            .map(Vec::as_slice)
            .unwrap_or(&[]),
        MessageCategory::Reply | MessageCategory::At => data
            .get("items")
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or(&[]),
    }
}

/// 把消息列表接口的单页响应映射为 `{hasMore, items}`。
pub fn map_messages(category: MessageCategory, data: &Value) -> Value {
    let data = unwrap_data(data);
    let items: Vec<Value> = message_entries(category, data)
        .iter()
        .filter(|entry| entry.is_object())
        .map(|entry| map_message_item(category, entry))
        .collect();
    let has_more = extract_message_cursor(category, data).is_some();
    json!({
        "hasMore": has_more,
        "items": items,
    })
}

fn map_message_item(category: MessageCategory, entry: &Value) -> Value {
    json!({
        "id": first_str(&[entry.get("id"), entry.get("id_str")]),
        "type": category.as_str(),
        "text": map_message_text(entry),
        "timestamp": map_message_timestamp(category, entry),
        "actor": map_message_actor(entry),
        "target": map_message_target(category, entry),
        "count": map_message_count(category, entry),
    })
}

fn map_message_text(entry: &Value) -> String {
    let item = entry.get("item").unwrap_or(&Value::Null);
    first_str(&[
        item.get("title"),
        item.get("source_content"),
        item.get("content"),
        item.get("desc"),
        entry.get("title"),
        entry.get("content"),
        entry.get("text"),
        entry.get("summary"),
    ])
}

fn map_message_timestamp(category: MessageCategory, entry: &Value) -> Option<i64> {
    let primary = match category {
        MessageCategory::Reply => entry.get("reply_time"),
        MessageCategory::At => entry.get("at_time"),
        MessageCategory::Like => entry.get("like_time"),
        MessageCategory::System => entry.get("time_at"),
    };
    let value = primary
        .or_else(|| entry.get("reply_time"))
        .or_else(|| entry.get("at_time"))
        .or_else(|| entry.get("like_time"))
        .or_else(|| entry.get("time_at"))
        .or_else(|| entry.get("time"))
        .or_else(|| entry.get("ctime"))
        .or_else(|| entry.get("ts"))
        .or_else(|| entry.get("pub_time"));
    int_value(value).map(timestamp_to_seconds)
}

/// 统一时间戳到秒：系统通知 `time_at` 是毫秒，其余接口是秒。
fn timestamp_to_seconds(value: i64) -> i64 {
    if value > 100_000_000_000 {
        value / 1000
    } else {
        value
    }
}

fn map_message_actor(entry: &Value) -> Option<Value> {
    let user = entry
        .get("user")
        .filter(|value| value.is_object())
        .or_else(|| entry.get("actor").filter(|value| value.is_object()))
        .or_else(|| {
            entry
                .get("users")
                .and_then(Value::as_array)
                .and_then(|users| users.iter().find(|user| user.is_object()))
        });
    map_actor(user)
}

fn map_message_target(category: MessageCategory, entry: &Value) -> Option<Value> {
    if category == MessageCategory::System {
        return None;
    }
    let item = entry.get("item").filter(|value| value.is_object())?;
    let title = first_str(&[
        item.get("title"),
        item.get("desc"),
        item.get("detail_title"),
    ]);
    let bvid = message_target_bvid(item);
    let uri = first_str(&[item.get("uri"), item.get("native_uri")]);
    if title.trim().is_empty() && bvid.is_none() && uri.trim().is_empty() {
        return None;
    }
    Some(json!({
        "bvid": bvid,
        "title": title,
    }))
}

fn message_target_bvid(item: &Value) -> Option<String> {
    for value in [
        item.get("bvid"),
        item.get("target_bvid"),
        item.pointer("/target/bvid"),
    ] {
        let text = str_value(value);
        let trimmed = text.trim();
        if validate_bvid(trimmed).is_ok() {
            return Some(trimmed.to_string());
        }
    }
    for key in ["uri", "native_uri", "url"] {
        if let Some(text) = item.get(key).and_then(Value::as_str) {
            if let Some(bvid) = find_bvid_in_text(text) {
                return Some(bvid);
            }
        }
    }
    None
}

fn find_bvid_in_text(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    if bytes.len() < 12 {
        return None;
    }
    for start in 0..=bytes.len() - 12 {
        if bytes[start] == b'B'
            && bytes[start + 1] == b'V'
            && bytes[start + 2..start + 12]
                .iter()
                .all(|byte| byte.is_ascii_alphanumeric())
        {
            let end = start + 12;
            let boundary_ok = bytes
                .get(end)
                .is_none_or(|byte| !byte.is_ascii_alphanumeric());
            if boundary_ok {
                return text.get(start..end).map(ToOwned::to_owned);
            }
        }
    }
    None
}

fn map_message_count(category: MessageCategory, entry: &Value) -> Option<i64> {
    if category == MessageCategory::System {
        return None;
    }
    int_value(entry.get("counts").or_else(|| entry.get("count")))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn wbi_vector_matches_bilibili_reference() {
        let img_key = "7cd084941338484aae1ad9425b84077c";
        let sub_key = "4932caff0ff746eab6f01bf08b70ac45";
        assert_eq!(
            wbi_mixin_key(img_key, sub_key),
            "ea1db124af3c7062474693fa704f4ff8"
        );

        let params = vec![
            ("foo", "114".to_string()),
            ("bar", "514".to_string()),
            ("baz", "1919810".to_string()),
        ];
        let signed = wbi_sign(&params, img_key, sub_key, 1702204169);
        let w_rid = signed
            .iter()
            .find(|(key, _)| key == "w_rid")
            .map(|(_, value)| value.as_str());
        assert_eq!(w_rid, Some("6149fdadf571698ca7e6a567265cd0ee"));
        assert_eq!(
            wbi_signed_query(&params, img_key, sub_key, 1702204169),
            "bar=514&baz=1919810&foo=114&wts=1702204169&w_rid=6149fdadf571698ca7e6a567265cd0ee"
        );
    }

    #[test]
    fn encode_query_sorts_keys_and_uses_form_urlencoded() {
        let query = encode_query(&[
            ("b".to_string(), "hello world".to_string()),
            ("a".to_string(), "1/2=&".to_string()),
            ("c".to_string(), "中文*~".to_string()),
        ]);
        assert_eq!(
            query,
            "a=1%2F2%3D%26&b=hello+world&c=%E4%B8%AD%E6%96%87*%7E"
        );
    }

    #[test]
    fn wbi_sign_drops_forbidden_chars_and_replaces_existing_wts() {
        let params = vec![
            ("q", "a!b'c(d)e*f".to_string()),
            ("wts", "1".to_string()),
            ("w_rid", "stale".to_string()),
        ];
        let signed = wbi_sign(&params, "img", "sub", 42);
        assert_eq!(
            signed.iter().find(|(key, _)| key == "q").unwrap().1,
            "abcdef"
        );
        assert_eq!(signed.iter().filter(|(key, _)| key == "wts").count(), 1);
        assert_eq!(signed.iter().find(|(key, _)| key == "wts").unwrap().1, "42");
        assert_eq!(signed.last().unwrap().0, "w_rid");
        assert_eq!(signed.iter().filter(|(key, _)| key == "w_rid").count(), 1);
    }

    #[test]
    fn wbi_keys_from_nav_reads_full_response_and_data_object() {
        let nav = json!({
            "code": -101,
            "message": "账号未登录",
            "data": {
                "isLogin": false,
                "wbi_img": {
                    "img_url": "https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png",
                    "sub_url": "https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png"
                }
            }
        });
        let expected = (
            "7cd084941338484aae1ad9425b84077c".to_string(),
            "4932caff0ff746eab6f01bf08b70ac45".to_string(),
        );
        assert_eq!(wbi_keys_from_nav(&nav), Some(expected.clone()));
        assert_eq!(wbi_keys_from_nav(&nav["data"]), Some(expected));
        assert_eq!(wbi_keys_from_nav(&json!({"data": {}})), None);
    }

    #[test]
    fn qr_status_maps_known_codes_and_keeps_unknown_distinct() {
        assert_eq!(
            qr_status_from_poll(&json!({"code": 0})),
            QrLoginStatus::Confirmed
        );
        assert_eq!(
            qr_status_from_poll(&json!({"code": 86090})),
            QrLoginStatus::Scanned
        );
        assert_eq!(
            qr_status_from_poll(&json!({"code": 86101})),
            QrLoginStatus::Waiting
        );
        assert_eq!(
            qr_status_from_poll(&json!({"code": 86120})),
            QrLoginStatus::Waiting
        );
        assert_eq!(
            qr_status_from_poll(&json!({"code": 86038})),
            QrLoginStatus::Expired
        );
        assert_eq!(
            qr_status_from_poll(&json!({"code": 12345})),
            QrLoginStatus::Unknown(12345)
        );
        assert_eq!(qr_status_from_poll(&json!({})), QrLoginStatus::Unknown(-1));
        assert_eq!(QrLoginStatus::Waiting.as_str(), "waiting");
        assert_eq!(QrLoginStatus::Unknown(1).as_str(), "unknown");
    }

    #[test]
    fn cookie_header_and_pairs_round_trip() {
        let pairs = vec![
            ("SESSDATA".to_string(), "abc%2C123".to_string()),
            ("bili_jct".to_string(), "xyz".to_string()),
            ("empty".to_string(), String::new()),
        ];
        let header = cookies_to_header(&pairs);
        assert_eq!(header, "SESSDATA=abc%2C123; bili_jct=xyz");
        assert_eq!(
            parse_cookie_header(&header),
            vec![
                ("SESSDATA".to_string(), "abc%2C123".to_string()),
                ("bili_jct".to_string(), "xyz".to_string()),
            ]
        );
        assert_eq!(
            cookie_value(&parse_cookie_header(&header), "bili_jct"),
            Some("xyz")
        );
    }

    #[test]
    fn pick_login_cookies_keeps_only_allowlisted_names_and_drops_attributes() {
        let headers = vec![
            "SESSDATA=abc%2C123; Path=/; Domain=.bilibili.com; Expires=Wed, 01 Jan 2027 00:00:00 GMT; Secure; HttpOnly; SameSite=None".to_string(),
            "sid=ignored; Path=/".to_string(),
            "bili_jct=token=with=equals; Path=/".to_string(),
            "DedeUserID=12345; Path=/".to_string(),
            "DedeUserID__ckMd5=deadbeef; Path=/".to_string(),
            "buvid3=b3infoc; Path=/".to_string(),
            "buvid4=b4==; Path=/".to_string(),
            "ac_time_value=refresh; Path=/".to_string(),
            "buvid_fp=fp; Path=/".to_string(),
            "SESSDATA=; Path=/".to_string(),
        ];
        let picked = pick_login_cookies(&headers);
        assert_eq!(
            picked,
            vec![
                ("SESSDATA".to_string(), "abc%2C123".to_string()),
                ("bili_jct".to_string(), "token=with=equals".to_string()),
                ("DedeUserID".to_string(), "12345".to_string()),
                ("DedeUserID__ckMd5".to_string(), "deadbeef".to_string()),
                ("buvid3".to_string(), "b3infoc".to_string()),
                ("buvid4".to_string(), "b4==".to_string()),
                ("ac_time_value".to_string(), "refresh".to_string()),
            ]
        );
    }

    #[test]
    fn pick_login_cookies_last_value_wins_and_merge_updates_in_place() {
        let headers = vec![
            "SESSDATA=first; Path=/".to_string(),
            "SESSDATA=second; Path=/".to_string(),
        ];
        let updates = pick_login_cookies(&headers);
        assert_eq!(
            updates,
            vec![("SESSDATA".to_string(), "second".to_string())]
        );

        let base = vec![
            ("buvid3".to_string(), "old".to_string()),
            ("SESSDATA".to_string(), "old".to_string()),
        ];
        let merged = merge_cookies(
            &base,
            &[
                ("SESSDATA".to_string(), "new".to_string()),
                ("bili_jct".to_string(), "jct".to_string()),
            ],
        );
        assert_eq!(
            merged,
            vec![
                ("buvid3".to_string(), "old".to_string()),
                ("SESSDATA".to_string(), "new".to_string()),
                ("bili_jct".to_string(), "jct".to_string()),
            ]
        );
    }

    #[test]
    fn classify_response_maps_bilibili_codes() {
        let ok = json!({"code": 0, "message": "OK", "data": {"value": 1}});
        assert_eq!(classify_response(&ok).unwrap(), &json!({"value": 1}));

        let cases = [
            (-101, BiliApiErrorKind::NotLoggedIn, "bili:not_logged_in"),
            (-412, BiliApiErrorKind::Blocked, "bili:blocked"),
            (-352, BiliApiErrorKind::RiskControl, "bili:risk_control"),
            (-509, BiliApiErrorKind::RiskControl, "bili:risk_control"),
            (-799, BiliApiErrorKind::RiskControl, "bili:risk_control"),
            (-400, BiliApiErrorKind::Other, "bili:api_error"),
        ];
        for (code, kind, prefix) in cases {
            let json = json!({"code": code, "message": "请求失败"});
            let error = classify_response(&json).unwrap_err();
            assert_eq!(error.code, code);
            assert_eq!(error.message, "请求失败");
            assert_eq!(error.kind, kind);
            assert_eq!(error.kind.prefix(), prefix);
            assert!(error.formatted_message().starts_with(prefix));
            assert!(error.formatted_message().contains("请求失败"));
            assert!(error.formatted_message().contains(&code.to_string()));
        }
    }

    #[test]
    fn session_from_nav_reads_logged_in_profile_and_clears_logged_out() {
        let nav = json!({
            "code": 0,
            "message": "0",
            "data": {
                "isLogin": true,
                "mid": 123456,
                "uname": "测试用户",
                "face": "https://i0.hdslb.com/bfs/face/abc.jpg",
                "vipStatus": 1,
                "vip": {"type": 2, "status": 1},
                "level_info": {"current_level": 6, "current_min": 0}
            }
        });
        let session = session_from_nav(&nav);
        assert!(session.logged_in);
        assert_eq!(session.uid, Some(123456));
        assert_eq!(session.uname.as_deref(), Some("测试用户"));
        assert_eq!(
            session.face.as_deref(),
            Some("https://i0.hdslb.com/bfs/face/abc.jpg")
        );
        assert!(session.vip);
        assert_eq!(session.level, Some(6));
        assert_eq!(session_from_nav(&nav["data"]), session);

        let logged_out = json!({
            "code": -101,
            "message": "账号未登录",
            "data": {
                "isLogin": false,
                "wbi_img": {
                    "img_url": "https://i0.hdslb.com/bfs/wbi/x.png",
                    "sub_url": "https://i0.hdslb.com/bfs/wbi/y.png"
                }
            }
        });
        let session = session_from_nav(&logged_out);
        assert!(!session.logged_in);
        assert_eq!(session.uid, None);
        assert_eq!(session.uname, None);
        assert!(session.face.is_none());
        assert!(!session.vip);
        assert_eq!(session.level, None);

        let vip_from_status_only = json!({
            "data": {
                "isLogin": true,
                "mid": 7,
                "uname": "vip",
                "vip": {"status": 1},
                "level": 3
            }
        });
        let session = session_from_nav(&vip_from_status_only);
        assert!(session.vip);
        assert_eq!(session.level, Some(3));
    }

    #[test]
    fn parse_danmaku_xml_extracts_fields_and_unescapes_entities() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?><i><chatserver>chat.bilibili.com</chatserver><d p="12.345,1,25,16777215,1700000000,0,abc,123456">弹幕 &amp; &lt;测试&gt; &quot;引号&quot; &apos;单引号&apos; &#x1F600;</d><d p="65.5,5,18,16711680,1700000001,0,def,123457">第二条 &amp;lt; 保持字面</d><d p="bad,1,25,0,0,0,0,0">坏数据</d><d p="1,1,25,0,0,0,0,0"/></i>"#;
        let items = parse_danmaku_xml(xml);
        assert_eq!(items.len(), 3);
        assert_eq!(
            items[0],
            DanmakuItem {
                time: 12.345,
                mode: 1,
                size: 25,
                color: 16777215,
                text: "弹幕 & <测试> \"引号\" '单引号' 😀".to_string(),
            }
        );
        assert_eq!(
            items[1],
            DanmakuItem {
                time: 65.5,
                mode: 5,
                size: 18,
                color: 16711680,
                text: "第二条 &lt; 保持字面".to_string(),
            }
        );
        assert_eq!(items[2].text, "");
    }

    #[test]
    fn unescape_xml_handles_known_entities_and_unknown_literals() {
        assert_eq!(unescape_xml("&amp;&lt;&gt;&quot;&apos;"), "&<>\"'");
        assert_eq!(unescape_xml("a &unknown; b & c"), "a &unknown; b & c");
        assert_eq!(unescape_xml("&#65;&#x42;"), "AB");
        assert_eq!(unescape_xml("纯文本"), "纯文本");
    }

    #[test]
    fn gray_png_encoder_builds_valid_chunks_and_data_url() {
        assert_eq!(crc32(b"IEND"), 0xAE42_6082);
        assert_eq!(adler32(b"Wikipedia"), 0x11E6_0398);

        let pixels = vec![0u8, 255, 255, 0, 10, 20, 30, 40, 50];
        let png = encode_gray_png(3, 3, &pixels).unwrap();
        assert_eq!(&png[..8], &PNG_SIGNATURE);
        assert_eq!(&png[12..16], b"IHDR");
        assert_eq!(u32::from_be_bytes(png[16..20].try_into().unwrap()), 3);
        assert_eq!(u32::from_be_bytes(png[20..24].try_into().unwrap()), 3);
        assert_eq!(&png[24..29], &[8, 0, 0, 0, 0]);
        assert!(png.windows(4).any(|window| window == b"IDAT"));
        assert_eq!(&png[png.len() - 8..png.len() - 4], b"IEND");
        // stored deflate 块里应原样带着 filter=0 的扫描行
        let scanlines = [0u8, 0, 255, 255, 0, 0, 10, 20, 0, 30, 40, 50];
        assert!(png
            .windows(scanlines.len())
            .any(|window| window == scanlines));
        assert!(png_data_url(&png).starts_with("data:image/png;base64,"));

        assert!(encode_gray_png(0, 1, &[]).is_err());
        assert!(encode_gray_png(2, 2, &[0, 1, 2]).is_err());
    }

    #[test]
    fn inflate_body_handles_raw_deflate_mislabeled_as_deflate() {
        use std::io::Write;

        use flate2::write::{DeflateEncoder, GzEncoder, ZlibEncoder};
        use flate2::Compression;

        let text = br#"<?xml version="1.0"?><i><d p="1.0,1,25,16777215">hello</d></i>"#;
        let mut raw = Vec::new();
        DeflateEncoder::new(&mut raw, Compression::default())
            .write_all(text)
            .unwrap();
        let mut zlib = Vec::new();
        ZlibEncoder::new(&mut zlib, Compression::default())
            .write_all(text)
            .unwrap();
        let mut gzip = Vec::new();
        GzEncoder::new(&mut gzip, Compression::default())
            .write_all(text)
            .unwrap();

        assert_eq!(inflate_body(&raw).unwrap(), text);
        assert_eq!(inflate_body(&zlib).unwrap(), text);
        assert_eq!(inflate_body(&gzip).unwrap(), text);
        assert_eq!(inflate_body(&[]).unwrap(), Vec::<u8>::new());
        assert!(inflate_body(b"plain text, not compressed").is_err());
    }

    #[test]
    fn validation_and_sort_helpers_whitelist_inputs() {
        assert_eq!(
            validate_bvid(" BV1GJ411x7h7 "),
            Ok("BV1GJ411x7h7".to_string())
        );
        assert!(validate_bvid("av170001").is_err());
        assert!(validate_bvid("BV1GJ411x7h").is_err());
        assert!(validate_bvid("BV1GJ411x7h!").is_err());
        assert!(validate_bvid("").is_err());

        assert_eq!(validate_page(1), Ok(1));
        assert!(validate_page(0).is_err());
        assert_eq!(validate_mid(53456), Ok(53456));
        assert!(validate_mid(0).is_err());
        assert!(validate_mid(-1).is_err());
        assert_eq!(validate_area_id(0), Ok(0));
        assert_eq!(validate_area_id(86), Ok(86));
        assert!(validate_area_id(-1).is_err());

        assert_eq!(comment_mode(None), Ok(3));
        assert_eq!(comment_mode(Some("hot")), Ok(3));
        assert_eq!(comment_mode(Some("new")), Ok(2));
        assert_eq!(comment_mode(Some("")), Ok(3));
        assert!(comment_mode(Some("time")).is_err());
        assert_eq!(comment_next(3, 1), 0);
        assert_eq!(comment_next(3, 2), 2);
        assert_eq!(comment_next(3, 9), 9);
        assert_eq!(comment_next(2, 1), 0);
        assert_eq!(comment_next(2, 2), 20);
        assert_eq!(comment_next(2, 3), 40);

        assert_eq!(live_room_sort(None), Ok("online"));
        assert_eq!(live_room_sort(Some("")), Ok("online"));
        assert_eq!(live_room_sort(Some("online")), Ok("online"));
        assert_eq!(live_room_sort(Some("live_time")), Ok("live_time"));
        assert!(live_room_sort(Some("hot")).is_err());

        assert_eq!(parse_duration_seconds(&json!(90)), 90);
        assert_eq!(parse_duration_seconds(&json!("00:16")), 16);
        assert_eq!(parse_duration_seconds(&json!("14:25")), 865);
        assert_eq!(parse_duration_seconds(&json!("01:02:03")), 3723);
        assert_eq!(parse_duration_seconds(&json!("bad")), 0);
        assert_eq!(parse_duration_seconds(&Value::Null), 0);
    }

    #[test]
    fn map_comments_maps_replies_and_defaults() {
        let data = json!({
            "cursor": {"is_end": false, "all_count": 21235, "next": 2, "mode": 3},
            "replies": [
                {
                    "rpid": 327013377712i64,
                    "mid": 1756654725i64,
                    "ctime": 1797240226i64,
                    "like": 834,
                    "rcount": 34,
                    "content": {"message": "前排围观"},
                    "member": {
                        "uname": "DU_Sans",
                        "avatar": "https://i0.hdslb.com/bfs/face/abc.jpg",
                        "level_info": {"current_level": 5}
                    },
                    "replies": [
                        {
                            "rpid": 327013377713i64,
                            "mid": "42",
                            "ctime": 1797240300i64,
                            "like": 2,
                            "rcount": 0,
                            "content": {"message": "楼中楼"},
                            "member": {
                                "mid": "42",
                                "uname": "路人",
                                "avatar": "https://i0.hdslb.com/bfs/face/def.jpg",
                                "level_info": {"current_level": 3}
                            }
                        }
                    ]
                },
                {
                    "rpid": "1001",
                    "content": {"message": "缺字段"},
                    "member": {"uname": "无头像"}
                }
            ]
        });
        let out = map_comments(&data, 1);
        assert_eq!(out["count"], 21235);
        assert_eq!(out["hasMore"], true);
        let replies = out["replies"].as_array().unwrap();
        assert_eq!(replies.len(), 2);
        let first = &replies[0];
        assert_eq!(first["rpid"], 327013377712i64);
        assert_eq!(first["mid"], 1756654725i64);
        assert_eq!(first["author"], "DU_Sans");
        assert_eq!(first["avatar"], "https://i0.hdslb.com/bfs/face/abc.jpg");
        assert_eq!(first["level"], 5);
        assert_eq!(first["content"], "前排围观");
        assert_eq!(first["ctime"], 1797240226i64);
        assert_eq!(first["likes"], 834);
        assert_eq!(first["replyCount"], 34);
        let nested = first["replies"].as_array().unwrap();
        assert_eq!(nested.len(), 1);
        assert_eq!(nested[0]["rpid"], 327013377713i64);
        assert_eq!(nested[0]["mid"], 42);
        assert_eq!(nested[0]["author"], "路人");
        assert_eq!(nested[0]["replies"], json!([]));

        let second = &replies[1];
        assert_eq!(second["rpid"], 1001);
        assert_eq!(second["mid"], 0);
        assert_eq!(second["author"], "无头像");
        assert_eq!(second["avatar"], "");
        assert_eq!(second["level"], 0);
        assert_eq!(second["content"], "缺字段");
        assert_eq!(second["ctime"], 0);
        assert_eq!(second["likes"], 0);
        assert_eq!(second["replyCount"], 0);

        let empty = map_comments(
            &json!({"cursor": {"is_end": true, "all_count": 0}, "replies": null}),
            1,
        );
        assert_eq!(empty["count"], 0);
        assert_eq!(empty["hasMore"], false);
        assert_eq!(empty["replies"], json!([]));

        let fallback = map_comments(&json!({"page": {"count": 9}, "replies": [{"rpid": 1}]}), 1);
        assert_eq!(fallback["count"], 9);
        assert_eq!(fallback["hasMore"], true);

        // 时间排序旧翻页的 is_end 提前为 true 时，用总条数继续判断下一页。
        let early_end = map_comments(
            &json!({"cursor": {"is_end": true, "all_count": 100}, "replies": [{"rpid": 1}]}),
            2,
        );
        assert_eq!(early_end["hasMore"], true);
        let last_page = map_comments(
            &json!({"cursor": {"is_end": true, "all_count": 100}, "replies": [{"rpid": 1}]}),
            5,
        );
        assert_eq!(last_page["hasMore"], false);
    }

    #[test]
    fn map_uploader_videos_maps_vlist_duration_and_has_more() {
        let data = json!({
            "list": {
                "slist": [],
                "tlist": {},
                "vlist": [
                    {
                        "bvid": "BV1xx411c7mD",
                        "title": "测试视频",
                        "pic": "https://i0.hdslb.com/bfs/archive/a.jpg",
                        "length": "01:02:03",
                        "play": 12345,
                        "video_review": 67,
                        "created": 1700000000,
                        "description": "简介"
                    },
                    {
                        "bvid": "BV1yy411c7mE",
                        "title": "短片",
                        "pic": "https://i0.hdslb.com/bfs/archive/b.jpg",
                        "length": "00:16",
                        "play": 10,
                        "video_review": 1,
                        "pubdate": 1700000100,
                        "description": ""
                    }
                ]
            },
            "page": {"count": 100, "pn": 1, "ps": 2}
        });
        let out = map_uploader_videos(&data, 53456, 1, 2);
        assert_eq!(out["mid"], 53456);
        assert_eq!(out["total"], 100);
        assert_eq!(out["hasMore"], true);
        let videos = out["videos"].as_array().unwrap();
        assert_eq!(videos.len(), 2);
        assert_eq!(videos[0]["bvid"], "BV1xx411c7mD");
        assert_eq!(videos[0]["title"], "测试视频");
        assert_eq!(videos[0]["cover"], "https://i0.hdslb.com/bfs/archive/a.jpg");
        assert_eq!(videos[0]["duration"], 3723);
        assert_eq!(videos[0]["play"], 12345);
        assert_eq!(videos[0]["danmaku"], 67);
        assert_eq!(videos[0]["pubdate"], 1700000000);
        assert_eq!(videos[0]["description"], "简介");
        assert_eq!(videos[1]["duration"], 16);
        assert_eq!(videos[1]["pubdate"], 1700000100);

        let last_page = map_uploader_videos(
            &json!({
                "list": {"vlist": [{"bvid": "BV1xx411c7mD", "length": "00:01"}]},
                "page": {"count": 2, "pn": 1, "ps": 2}
            }),
            7,
            1,
            2,
        );
        assert_eq!(last_page["hasMore"], false);

        let unknown_total = map_uploader_videos(
            &json!({"list": {"vlist": [{"bvid": "BV1xx411c7mD"}]}}),
            7,
            1,
            30,
        );
        assert!(unknown_total["total"].is_null());
        assert_eq!(unknown_total["hasMore"], true);

        let empty = map_uploader_videos(
            &json!({"list": {"vlist": []}, "page": {"count": 100, "pn": 4, "ps": 30}}),
            7,
            4,
            30,
        );
        assert_eq!(empty["hasMore"], false);
    }

    #[test]
    fn map_live_areas_flattens_parents_children_with_numeric_ids() {
        let data = json!([
            {
                "id": 2,
                "name": "网游",
                "list": [
                    {"id": "86", "parent_id": "2", "name": "英雄联盟"},
                    {"id": "252", "parent_id": "2", "name": "逃离塔科夫"}
                ]
            },
            {
                "id": 3,
                "name": "手游",
                "list": [{"id": "35", "parent_id": "3", "name": "王者荣耀"}]
            }
        ]);
        let out = map_live_areas(&data);
        let areas = out["areas"].as_array().unwrap();
        assert_eq!(areas.len(), 5);
        assert_eq!(areas[0], json!({"id": 2, "name": "网游", "parentId": null}));
        assert_eq!(
            areas[1],
            json!({"id": 86, "name": "英雄联盟", "parentId": 2})
        );
        assert_eq!(
            areas[2],
            json!({"id": 252, "name": "逃离塔科夫", "parentId": 2})
        );
        assert_eq!(areas[3], json!({"id": 3, "name": "手游", "parentId": null}));
        assert_eq!(
            areas[4],
            json!({"id": 35, "name": "王者荣耀", "parentId": 3})
        );
    }

    #[test]
    fn map_live_rooms_maps_fields_defaults_and_has_more() {
        let room = |id: i64| {
            json!({
                "roomid": id,
                "uid": 8739477,
                "title": format!("房间{id}"),
                "uname": "主播",
                "online": 341468,
                "user_cover": "https://i0.hdslb.com/bfs/live/user.jpg",
                "cover": "https://i0.hdslb.com/bfs/live/cover.jpg",
                "area_name": "英雄联盟",
                "area_v2_name": "英雄联盟",
                "parent_name": "网游",
                "area_id": 86,
                "parent_id": 2
            })
        };
        let out = map_live_rooms(&json!([room(1), room(2), room(3)]), 2);
        assert_eq!(out["hasMore"], true);
        let rooms = out["rooms"].as_array().unwrap();
        assert_eq!(rooms.len(), 2);
        assert_eq!(
            rooms[0],
            json!({
                "roomId": 1,
                "title": "房间1",
                "uname": "主播",
                "cover": "https://i0.hdslb.com/bfs/live/cover.jpg",
                "online": 341468,
                "areaName": "英雄联盟",
                "liveStatus": 1
            })
        );

        let second = map_live_rooms(
            &json!({
                "list": [{
                    "roomid": 9,
                    "title": "t",
                    "uname": "u",
                    "cover": "",
                    "user_cover": "uc",
                    "online": 5,
                    "area_v2_name": "APEX英雄",
                    "live_status": 2
                }]
            }),
            30,
        );
        assert_eq!(second["hasMore"], false);
        assert_eq!(second["rooms"][0]["cover"], "uc");
        assert_eq!(second["rooms"][0]["areaName"], "APEX英雄");
        assert_eq!(second["rooms"][0]["liveStatus"], 2);
        assert_eq!(second["rooms"][0]["online"], 5);
    }

    #[test]
    fn validate_search_keyword_trims_and_enforces_length() {
        assert_eq!(validate_search_keyword("  原神  "), Ok("原神".to_string()));
        assert!(validate_search_keyword("").is_err());
        assert!(validate_search_keyword("   \t\n").is_err());
        let hundred: String = "词".repeat(100);
        assert_eq!(validate_search_keyword(&hundred), Ok(hundred));
        let hundred_one: String = "a".repeat(101);
        assert!(validate_search_keyword(&hundred_one).is_err());
    }

    #[test]
    fn strip_html_tags_removes_highlight_markup_and_decodes_entities() {
        assert_eq!(
            strip_html_tags(r#"<em class="keyword">MC</em> 1.16 极限服"#),
            "MC 1.16 极限服"
        );
        assert_eq!(
            strip_html_tags(r#"<em class="keyword">原神</em> &amp; 攻略"#),
            "原神 & 攻略"
        );
        assert_eq!(strip_html_tags("纯文本"), "纯文本");
        assert_eq!(strip_html_tags("a < b"), "a < b");
        assert_eq!(strip_html_tags("3 < 5 > 2"), "3 < 5 > 2");
    }

    #[test]
    fn map_live_search_maps_highlighted_titles_online_and_page_meta() {
        let data = json!({
            "seid": "123456",
            "page": 1,
            "pagesize": 40,
            "numResults": 1000,
            "numPages": 25,
            "result": [
                {
                    "type": "live_room",
                    "roomid": 23439130,
                    "title": "不知道冰达怎么抽？<em class=\"keyword\">原神</em> &amp; 攻略",
                    "uname": "<em class=\"keyword\">原神</em>主播",
                    "uface": "//i2.hdslb.com/bfs/face/x.jpg",
                    "cover": "//i0.hdslb.com/bfs/live-key-frame/keyframe.jpg",
                    "user_cover": "//i0.hdslb.com/bfs/live/new_room_cover/u.jpg",
                    "online": 9110,
                    "cate_name": "<em class=\"keyword\">原神</em>",
                    "live_status": 1
                },
                {
                    "type": "live_room",
                    "roomid": "24022841",
                    "title": "字符串在线人数",
                    "uname": "Langx919",
                    "pic": "//i0.hdslb.com/bfs/live/pic.jpg",
                    "online": "49592",
                    "area_name": "英雄联盟",
                    "live_status": 2
                },
                {
                    "type": "live_room",
                    "roomid": 3,
                    "title": "缺字段",
                    "online": "",
                    "cover": "",
                    "user_cover": "//i0.hdslb.com/bfs/live/user.jpg"
                },
                {}
            ]
        });
        let out = map_live_search(&data, 1);
        assert_eq!(out["hasMore"], true);
        let rooms = out["rooms"].as_array().unwrap();
        assert_eq!(rooms.len(), 4);
        assert_eq!(
            rooms[0],
            json!({
                "roomId": 23439130,
                "title": "不知道冰达怎么抽？原神 & 攻略",
                "uname": "原神主播",
                "cover": "//i0.hdslb.com/bfs/live-key-frame/keyframe.jpg",
                "online": 9110,
                "areaName": "原神",
                "liveStatus": 1
            })
        );
        assert_eq!(
            rooms[1],
            json!({
                "roomId": 24022841,
                "title": "字符串在线人数",
                "uname": "Langx919",
                "cover": "//i0.hdslb.com/bfs/live/pic.jpg",
                "online": 49592,
                "areaName": "英雄联盟",
                "liveStatus": 2
            })
        );
        assert_eq!(
            rooms[2],
            json!({
                "roomId": 3,
                "title": "缺字段",
                "uname": "",
                "cover": "//i0.hdslb.com/bfs/live/user.jpg",
                "online": 0,
                "areaName": "",
                "liveStatus": 1
            })
        );
        assert_eq!(
            rooms[3],
            json!({
                "roomId": 0,
                "title": "",
                "uname": "",
                "cover": "",
                "online": 0,
                "areaName": "",
                "liveStatus": 1
            })
        );

        // 页码决定 hasMore：最后一页（page == numPages）为 false。
        let last_page = map_live_search(&json!({"page": 25, "numPages": 25, "result": []}), 25);
        assert_eq!(last_page["hasMore"], false);
        assert_eq!(last_page["rooms"], json!([]));
        let beyond = map_live_search(&json!({"numPages": 25, "result": []}), 26);
        assert_eq!(beyond["hasMore"], false);

        // 旧文档结构：result 是对象、页数在 pageinfo.live_room。
        let object_result = map_live_search(
            &json!({
                "page": 1,
                "pageinfo": {"live_room": {"numPages": 2, "numResults": 40}},
                "result": {
                    "live_room": [{
                        "roomid": 10313,
                        "title": "<em class=\"keyword\">MC</em> 1.16 极限服",
                        "uname": "超心塞的十六",
                        "cover": "//i0.hdslb.com/bfs/live/cover.jpg",
                        "online": 34702,
                        "cate_name": "我的世界",
                        "live_status": 1
                    }],
                    "live_user": []
                }
            }),
            1,
        );
        assert_eq!(object_result["hasMore"], true);
        assert_eq!(object_result["rooms"].as_array().unwrap().len(), 1);
        assert_eq!(object_result["rooms"][0]["title"], "MC 1.16 极限服");
        assert_eq!(object_result["rooms"][0]["areaName"], "我的世界");
        assert_eq!(object_result["rooms"][0]["online"], 34702);

        // 没有 numPages 时用 pagesize 与 numResults 推算。
        let by_results = map_live_search(
            &json!({"page": 2, "pagesize": 40, "numResults": 100, "result": []}),
            2,
        );
        assert_eq!(by_results["hasMore"], true);
        let results_end = map_live_search(
            &json!({"page": 3, "pagesize": 40, "numResults": 100, "result": []}),
            3,
        );
        assert_eq!(results_end["hasMore"], false);

        // 兼容直接传入完整响应 `{code, data}`；空响应/null 安全退化。
        let full = map_live_search(
            &json!({
                "code": 0,
                "data": {"page": 1, "numPages": 1, "result": [{"roomid": 1, "title": "t", "online": 2}]}
            }),
            1,
        );
        assert_eq!(full["hasMore"], false);
        assert_eq!(full["rooms"][0]["roomId"], 1);
        let empty = map_live_search(&json!({"result": null}), 1);
        assert_eq!(empty["hasMore"], false);
        assert_eq!(empty["rooms"], json!([]));
        let null_data = map_live_search(&Value::Null, 1);
        assert_eq!(null_data["hasMore"], false);
        assert_eq!(null_data["rooms"], json!([]));
    }

    #[test]
    fn map_dynamics_maps_video_image_text_and_defaults() {
        let data = json!({
            "has_more": true,
            "offset": "966827503780888593",
            "items": [
                {
                    "id_str": "966873782060843027",
                    "type": "DYNAMIC_TYPE_AV",
                    "modules": {
                        "module_author": {
                            "mid": 123,
                            "name": "UP主",
                            "face": "https://i0.hdslb.com/bfs/face/a.jpg",
                            "pub_ts": 1700000000
                        },
                        "module_dynamic": {
                            "desc": null,
                            "major": {
                                "type": "MAJOR_TYPE_ARCHIVE",
                                "archive": {
                                    "bvid": "BV1xx411c7mD",
                                    "title": "视频标题",
                                    "cover": "https://i0.hdslb.com/bfs/archive/a.jpg",
                                    "duration_text": "04:24"
                                }
                            }
                        },
                        "module_stat": {
                            "like": {"info": 12},
                            "reply": {"info": 3},
                            "forward": {"info": 2}
                        }
                    }
                },
                {
                    "id_str": "966827503780888593",
                    "type": "DYNAMIC_TYPE_DRAW",
                    "modules": {
                        "module_author": {
                            "mid": 456,
                            "name": "画师",
                            "face": "https://i0.hdslb.com/bfs/face/b.jpg",
                            "pub_ts": 1700000100
                        },
                        "module_dynamic": {
                            "desc": {"text": "带图动态正文"},
                            "major": {
                                "type": "MAJOR_TYPE_DRAW",
                                "draw": {
                                    "items": [
                                        {"src": "https://i0.hdslb.com/bfs/new_dyn/1.jpg"},
                                        {"src": "https://i0.hdslb.com/bfs/new_dyn/2.jpg"}
                                    ]
                                }
                            }
                        }
                    }
                },
                {
                    "id_str": "966827503780888594",
                    "type": "DYNAMIC_TYPE_DRAW",
                    "modules": {
                        "module_author": {
                            "mid": 789,
                            "name": "图文",
                            "face": "",
                            "pub_ts": 1700000200
                        },
                        "module_dynamic": {
                            "desc": null,
                            "major": {
                                "type": "MAJOR_TYPE_OPUS",
                                "opus": {
                                    "title": null,
                                    "summary": {"text": "opus 正文"},
                                    "pics": [{"url": "https://i0.hdslb.com/bfs/new_dyn/opus.jpg"}]
                                }
                            }
                        },
                        "module_stat": {
                            "like": {"count": 7},
                            "comment": {"count": 4},
                            "forward": {"count": 1}
                        }
                    }
                },
                {
                    "id_str": "966827503780888595",
                    "type": "DYNAMIC_TYPE_WORD",
                    "modules": {
                        "module_author": {
                            "mid": 11,
                            "name": "文字",
                            "face": "",
                            "pub_ts": 1700000300
                        },
                        "module_dynamic": {"desc": {"text": "纯文字"}, "major": null}
                    }
                },
                {
                    "id_str": "966827503780888596",
                    "type": "DYNAMIC_TYPE_LIVE_RCMD",
                    "modules": {
                        "module_author": {
                            "mid": 22,
                            "name": "直播",
                            "face": "",
                            "pub_ts": 1700000400
                        },
                        "module_dynamic": {
                            "desc": null,
                            "major": {"type": "MAJOR_TYPE_LIVE", "live": {"id": 1, "title": "直播中"}}
                        }
                    }
                }
            ]
        });
        let out = map_dynamics(&data);
        assert_eq!(out["hasMore"], true);
        assert_eq!(out["nextOffset"], "966827503780888593");
        let items = out["items"].as_array().unwrap();
        assert_eq!(items.len(), 5);

        let video = &items[0];
        assert_eq!(video["id"], "966873782060843027");
        assert_eq!(video["type"], "video");
        assert_eq!(video["text"], "");
        assert_eq!(video["timestamp"], 1700000000);
        assert_eq!(
            video["author"],
            json!({
                "mid": 123,
                "name": "UP主",
                "avatar": "https://i0.hdslb.com/bfs/face/a.jpg"
            })
        );
        assert_eq!(
            video["video"],
            json!({
                "bvid": "BV1xx411c7mD",
                "title": "视频标题",
                "cover": "https://i0.hdslb.com/bfs/archive/a.jpg",
                "duration": 264
            })
        );
        assert_eq!(video["images"], json!([]));
        assert_eq!(
            video["stats"],
            json!({"like": 12, "comment": 3, "forward": 2})
        );

        let draw = &items[1];
        assert_eq!(draw["type"], "image");
        assert_eq!(draw["text"], "带图动态正文");
        assert_eq!(
            draw["images"],
            json!([
                "https://i0.hdslb.com/bfs/new_dyn/1.jpg",
                "https://i0.hdslb.com/bfs/new_dyn/2.jpg"
            ])
        );
        assert!(draw["video"].is_null());
        assert_eq!(
            draw["stats"],
            json!({"like": 0, "comment": 0, "forward": 0})
        );

        let opus = &items[2];
        assert_eq!(opus["type"], "image");
        assert_eq!(opus["text"], "opus 正文");
        assert_eq!(
            opus["images"],
            json!(["https://i0.hdslb.com/bfs/new_dyn/opus.jpg"])
        );
        assert_eq!(
            opus["stats"],
            json!({"like": 7, "comment": 4, "forward": 1})
        );

        let word = &items[3];
        assert_eq!(word["type"], "text");
        assert_eq!(word["text"], "纯文字");
        assert!(word["video"].is_null());
        assert_eq!(word["images"], json!([]));
        assert_eq!(
            word["stats"],
            json!({"like": 0, "comment": 0, "forward": 0})
        );

        let other = &items[4];
        assert_eq!(other["type"], "other");
        assert_eq!(other["text"], "");
        assert!(other["video"].is_null());

        let empty = map_dynamics(&json!({"has_more": false, "items": []}));
        assert_eq!(empty["hasMore"], false);
        assert!(empty["nextOffset"].is_null());
        assert_eq!(empty["items"], json!([]));
    }

    #[test]
    fn map_unread_and_notifications_map_counts_and_degrade_cleanly() {
        let unread = map_unread(
            Some(&json!({
                "at": 3,
                "reply": 4,
                "like": 10,
                "recv_like": 10,
                "recv_reply": 4,
                "sys_msg": 2,
                "chat": 0,
                "up": 1
            })),
            Some(
                &json!({"data": {"follow_unread": 6, "unfollow_unread": 1, "unfollow_push_msg": 0}}),
            ),
        );
        assert_eq!(
            unread.0,
            json!({"reply": 4, "at": 3, "like": 10, "message": 7, "system": 2})
        );
        assert_eq!(unread.1, 26);

        let degraded = map_unread(None, None);
        assert_eq!(
            degraded.0,
            json!({"reply": 0, "at": 0, "like": 0, "message": 0, "system": 0})
        );
        assert_eq!(degraded.1, 0);

        let reply_data = json!({
            "cursor": {"is_end": true, "id": 1, "time": 1749474709},
            "items": [
                {
                    "id": 823260581625886i64,
                    "user": {
                        "mid": 7,
                        "nickname": "回复者",
                        "avatar": "https://i0.hdslb.com/bfs/face/x.jpg"
                    },
                    "item": {"title": "回复了你的评论", "source_content": "内容"},
                    "reply_time": 1749474709
                },
                {"id": 2, "item": {"source_content": "无标题内容"}}
            ]
        });
        let reply = map_notifications("reply", &reply_data);
        assert_eq!(reply.len(), 2);
        assert_eq!(
            reply[0],
            json!({
                "type": "reply",
                "text": "回复了你的评论",
                "timestamp": 1749474709,
                "actor": {
                    "mid": 7,
                    "name": "回复者",
                    "avatar": "https://i0.hdslb.com/bfs/face/x.jpg"
                }
            })
        );
        assert_eq!(reply[1]["type"], "reply");
        assert_eq!(reply[1]["text"], "无标题内容");
        assert!(reply[1]["timestamp"].is_null());
        assert!(reply[1]["actor"].is_null());

        let system = map_system_notifications(&json!({
            "items": [
                {"title": "系统通知标题", "time": 1749474800},
                {
                    "content": "第二条",
                    "ctime": "1749474900",
                    "user": {"mid": 9, "name": "官方", "face": "https://i0.hdslb.com/bfs/face/o.jpg"}
                }
            ]
        }));
        assert_eq!(system.len(), 2);
        assert_eq!(
            system[0],
            json!({"type": "system", "text": "系统通知标题", "timestamp": 1749474800, "actor": null})
        );
        assert_eq!(system[1]["text"], "第二条");
        assert_eq!(system[1]["timestamp"], 1749474900);
        assert_eq!(
            system[1]["actor"],
            json!({"mid": 9, "name": "官方", "avatar": "https://i0.hdslb.com/bfs/face/o.jpg"})
        );

        assert_eq!(
            private_message_unread(&json!({"follow_unread": 2, "unfollow_unread": 5})),
            7
        );
        assert_eq!(private_message_unread(&json!({"unread_count": 3})), 3);
    }

    #[test]
    fn map_dynamics_stats_defaults_missing_module_stat_and_accepts_info_or_count() {
        let out = map_dynamics(&json!({
            "has_more": false,
            "items": [
                {
                    "id_str": "1",
                    "modules": {
                        "module_author": {"mid": 1, "name": "a", "face": "", "pub_ts": 1},
                        "module_dynamic": {"desc": {"text": "hi"}, "major": null}
                    }
                },
                {
                    "id_str": "2",
                    "modules": {
                        "module_author": {"mid": 2, "name": "b", "face": "", "pub_ts": 2},
                        "module_dynamic": {"desc": {"text": "hi"}, "major": null},
                        "module_stat": {
                            "like": {"info": "9"},
                            "comment": {},
                            "forward": {"info": {"count": 4}}
                        }
                    }
                }
            ]
        }));
        let items = out["items"].as_array().unwrap();
        assert_eq!(
            items[0]["stats"],
            json!({"like": 0, "comment": 0, "forward": 0})
        );
        assert_eq!(
            items[1]["stats"],
            json!({"like": 9, "comment": 0, "forward": 4})
        );
    }

    #[test]
    fn message_category_validation_and_query_params_cover_paging() {
        assert_eq!(message_category("reply"), Ok(MessageCategory::Reply));
        assert_eq!(message_category(" at "), Ok(MessageCategory::At));
        assert_eq!(message_category("like"), Ok(MessageCategory::Like));
        assert_eq!(message_category("system"), Ok(MessageCategory::System));
        assert!(message_category("").is_err());
        assert!(message_category("bogus").is_err());

        assert_eq!(MessageCategory::Reply.as_str(), "reply");
        assert_eq!(MessageCategory::Reply.time_param(), Some("reply_time"));
        assert_eq!(MessageCategory::At.time_param(), Some("at_time"));
        assert_eq!(MessageCategory::Like.time_param(), Some("like_time"));
        assert_eq!(MessageCategory::System.time_param(), None);

        let first: std::collections::HashMap<_, _> =
            message_query_params(MessageCategory::Reply, None, "csrf")
                .into_iter()
                .collect();
        assert_eq!(first.get("build").map(String::as_str), Some("0"));
        assert_eq!(first.get("mobi_app").map(String::as_str), Some("web"));
        assert_eq!(first.get("platform").map(String::as_str), Some("web"));
        assert!(!first.contains_key("id"));
        assert!(!first.contains_key("reply_time"));

        let cursor = MessageCursor::Msgfeed {
            id: "823260581625886".to_string(),
            time: Some(1749474709),
        };
        for (category, time_key) in [
            (MessageCategory::Reply, "reply_time"),
            (MessageCategory::At, "at_time"),
            (MessageCategory::Like, "like_time"),
        ] {
            let params: std::collections::HashMap<_, _> =
                message_query_params(category, Some(&cursor), "csrf")
                    .into_iter()
                    .collect();
            assert_eq!(
                params.get("id").map(String::as_str),
                Some("823260581625886")
            );
            assert_eq!(params.get(time_key).map(String::as_str), Some("1749474709"));
        }

        let system: std::collections::HashMap<_, _> = message_query_params(
            MessageCategory::System,
            Some(&MessageCursor::System {
                cursor: "1749474700000".to_string(),
            }),
            "csrf-token",
        )
        .into_iter()
        .collect();
        assert_eq!(system.get("csrf").map(String::as_str), Some("csrf-token"));
        assert_eq!(
            system.get("cursor").map(String::as_str),
            Some("1749474700000")
        );
        assert_eq!(system.get("data_type").map(String::as_str), Some("1"));

        let system_first: std::collections::HashMap<_, _> =
            message_query_params(MessageCategory::System, None, "csrf-token")
                .into_iter()
                .collect();
        assert!(!system_first.contains_key("cursor"));
        assert!(!system_first.contains_key("data_type"));
    }

    #[test]
    fn map_messages_reply_at_and_like_map_fields_and_cursors() {
        let reply_data = json!({
            "cursor": {"is_end": false, "id": 823260581625886i64, "time": 1749474709},
            "items": [
                {
                    "id": 823260581625887i64,
                    "user": {
                        "mid": 3546910497441845i64,
                        "fans": 0,
                        "nickname": "佘总累了",
                        "avatar": "https://i2.hdslb.com/bfs/face/e45c.jpg"
                    },
                    "item": {
                        "subject_id": 1073543151725051921i64,
                        "type": "reply",
                        "business_id": 1,
                        "business": "视频",
                        "title": "视频标题",
                        "uri": "https://www.bilibili.com/video/BV1GJ411x7h7/?spm_id_from=333",
                        "source_content": "60"
                    },
                    "counts": 1,
                    "is_multi": 0,
                    "reply_time": 1749474709
                }
            ],
            "last_view_at": 1749474724
        });
        let reply = map_messages(MessageCategory::Reply, &reply_data);
        assert_eq!(reply["hasMore"], true);
        let items = reply["items"].as_array().unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(
            items[0],
            json!({
                "id": "823260581625887",
                "type": "reply",
                "text": "视频标题",
                "timestamp": 1749474709,
                "actor": {
                    "mid": 3546910497441845i64,
                    "name": "佘总累了",
                    "avatar": "https://i2.hdslb.com/bfs/face/e45c.jpg"
                },
                "target": {"bvid": "BV1GJ411x7h7", "title": "视频标题"},
                "count": 1
            })
        );
        assert_eq!(
            extract_message_cursor(MessageCategory::Reply, &reply_data),
            Some(MessageCursor::Msgfeed {
                id: "823260581625886".to_string(),
                time: Some(1749474709)
            })
        );
        assert_eq!(
            extract_message_cursor(
                MessageCategory::Reply,
                &json!({"cursor": {"is_end": true, "id": 1, "time": 2}})
            ),
            None
        );

        let fallback = map_messages(
            MessageCategory::Reply,
            &json!({"items": [{"id": 3, "item": {"content": "仅有内容"}}]}),
        );
        assert_eq!(fallback["hasMore"], false);
        assert_eq!(
            fallback["items"][0],
            json!({
                "id": "3",
                "type": "reply",
                "text": "仅有内容",
                "timestamp": null,
                "actor": null,
                "target": null,
                "count": null
            })
        );

        let at_data = json!({
            "cursor": {"is_end": false, "id": 1001, "time": 1749474700},
            "items": [{
                "id": 1002,
                "user": {
                    "mid": 7,
                    "nickname": "艾特者",
                    "avatar": "https://i0.hdslb.com/bfs/face/a.jpg"
                },
                "item": {
                    "subject_id": 12345,
                    "type": "reply",
                    "business": "动态",
                    "title": "动态标题",
                    "uri": "https://www.bilibili.com/opus/12345",
                    "source_content": "@我"
                },
                "counts": 2,
                "at_time": 1749474600
            }]
        });
        let at = map_messages(MessageCategory::At, &at_data);
        assert_eq!(at["hasMore"], true);
        let items = at["items"].as_array().unwrap();
        assert_eq!(items[0]["type"], "at");
        assert_eq!(items[0]["text"], "动态标题");
        assert_eq!(items[0]["timestamp"], 1749474600);
        assert_eq!(
            items[0]["target"],
            json!({"bvid": null, "title": "动态标题"})
        );
        assert_eq!(items[0]["count"], 2);
        assert_eq!(
            extract_message_cursor(MessageCategory::At, &at_data),
            Some(MessageCursor::Msgfeed {
                id: "1001".to_string(),
                time: Some(1749474700)
            })
        );

        let like_data = json!({
            "latest": {
                "last_view_at": 1749474800,
                "items": [{
                    "id": 7001,
                    "users": [{"mid": 1, "nickname": "最新", "avatar": "a"}],
                    "item": {"title": "最新点赞"},
                    "counts": 1,
                    "like_time": 1749474790
                }]
            },
            "total": {
                "cursor": {"is_end": false, "id": 7000, "time": 1749474700},
                "items": [{
                    "id": 7002,
                    "users": [
                        {
                            "mid": 8,
                            "nickname": "点赞者",
                            "avatar": "https://i0.hdslb.com/bfs/face/b.jpg"
                        },
                        {
                            "mid": 9,
                            "nickname": "另一人",
                            "avatar": "https://i0.hdslb.com/bfs/face/c.jpg"
                        }
                    ],
                    "item": {
                        "subject_id": 999,
                        "type": "like",
                        "business": "视频",
                        "title": "被赞的视频",
                        "uri": "https://www.bilibili.com/video/BV1yy411c7mE?p=1"
                    },
                    "counts": 3,
                    "like_time": 1749474600
                }]
            }
        });
        let like = map_messages(MessageCategory::Like, &like_data);
        assert_eq!(like["hasMore"], true);
        let items = like["items"].as_array().unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(
            items[0],
            json!({
                "id": "7002",
                "type": "like",
                "text": "被赞的视频",
                "timestamp": 1749474600,
                "actor": {
                    "mid": 8,
                    "name": "点赞者",
                    "avatar": "https://i0.hdslb.com/bfs/face/b.jpg"
                },
                "target": {"bvid": "BV1yy411c7mE", "title": "被赞的视频"},
                "count": 3
            })
        );
        assert_eq!(
            extract_message_cursor(MessageCategory::Like, &like_data),
            Some(MessageCursor::Msgfeed {
                id: "7000".to_string(),
                time: Some(1749474700)
            })
        );
        assert_eq!(
            extract_message_cursor(
                MessageCategory::Like,
                &json!({"total": {"cursor": {"is_end": true, "id": 1, "time": 2}}})
            ),
            None
        );
    }

    #[test]
    fn map_messages_system_maps_items_and_has_null_fallbacks() {
        let system_data = json!([
            {
                "id": 1001,
                "cursor": "1749474800000",
                "title": "系统通知",
                "content": "{\"web\":\"内容\"}",
                "time_at": 1749474800000i64
            },
            {
                "id": 1002,
                "cursor": "1749474700000",
                "title": "",
                "content": "第二条系统消息",
                "time_at": "1749474700"
            }
        ]);
        let out = map_messages(MessageCategory::System, &system_data);
        assert_eq!(out["hasMore"], true);
        let items = out["items"].as_array().unwrap();
        assert_eq!(items.len(), 2);
        assert_eq!(
            items[0],
            json!({
                "id": "1001",
                "type": "system",
                "text": "系统通知",
                "timestamp": 1749474800i64,
                "actor": null,
                "target": null,
                "count": null
            })
        );
        assert_eq!(items[1]["id"], "1002");
        assert_eq!(items[1]["text"], "第二条系统消息");
        assert_eq!(items[1]["timestamp"], 1749474700);
        assert_eq!(
            extract_message_cursor(MessageCategory::System, &system_data),
            Some(MessageCursor::System {
                cursor: "1749474700000".to_string()
            })
        );

        let no_cursor = map_messages(
            MessageCategory::System,
            &json!([{"id": 7, "title": "无游标"}]),
        );
        assert_eq!(no_cursor["hasMore"], false);
        assert_eq!(no_cursor["items"][0]["timestamp"], Value::Null);
        assert_eq!(
            extract_message_cursor(MessageCategory::System, &json!([])),
            None
        );
    }
}
