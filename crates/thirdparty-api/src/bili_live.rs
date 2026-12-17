//! B 站直播相关的纯逻辑：直播流地址映射、直播弹幕 WebSocket 协议
//! （包头编解码、压缩正文递归展开、命令到前端事件的映射）以及认证包正文构造。
//!
//! 这里不做任何 IO：HTTP 请求与 WebSocket 连接在桌面壳的直播命令模块里完成，
//! 方便用单元测试覆盖协议边界。

use std::io::Read;
use std::time::Duration;

use serde_json::{json, Map, Value};

use crate::bili::{classify_response, inflate_body};

/// 直播弹幕包固定 16 字节包头（全部大端）。
pub const LIVE_PACKET_HEADER_LEN: usize = 16;
/// 心跳包（客户端 -> 服务端）。
pub const LIVE_OP_HEARTBEAT: u32 = 2;
/// 心跳回复（服务端 -> 客户端），正文前 4 字节大端 uint32 是房间人气值。
pub const LIVE_OP_HEARTBEAT_REPLY: u32 = 3;
/// 普通业务包（服务端 -> 客户端），正文为 JSON 或其压缩数据。
pub const LIVE_OP_MESSAGE: u32 = 5;
/// 认证包（客户端 -> 服务端）。
pub const LIVE_OP_AUTH: u32 = 7;
/// 认证回复（服务端 -> 客户端），正文是 `{"code":0}`。
pub const LIVE_OP_AUTH_REPLY: u32 = 8;
/// 递归解压的最大层数，避免异常数据导致无限展开。
pub const LIVE_MAX_DECOMPRESS_DEPTH: u8 = 4;
/// `host_list` 不可用时的兜底弹幕服务器地址。
pub const LIVE_DANMAKU_FALLBACK_WS_URL: &str = "wss://broadcastlv.chat.bilibili.com:443/sub";
/// 连续失败达到该次数后停止重连。
pub const LIVE_MAX_CONSECUTIVE_FAILURES: u32 = 30;
/// 直播流地址接口返回空 `durl` 时的稳定错误文案。
pub const LIVE_PLAY_URL_EMPTY_ERROR: &str = "直播流地址为空（房间可能未开播）";

// ---------------------------------------------------------------------------
// 入参校验
// ---------------------------------------------------------------------------

/// 校验直播间号：必须是正整数。
pub fn validate_live_room_id(room_id: i64) -> Result<i64, String> {
    if room_id > 0 {
        Ok(room_id)
    } else {
        Err("roomId 必须大于 0".to_string())
    }
}

/// 校验可选画质代码：给了就必须大于 0。
pub fn validate_live_qn(qn: Option<i64>) -> Result<Option<i64>, String> {
    match qn {
        Some(value) if value <= 0 => Err("qn 必须大于 0".to_string()),
        other => Ok(other),
    }
}

// ---------------------------------------------------------------------------
// 直播流地址映射
// ---------------------------------------------------------------------------

fn json_i64(value: Option<&Value>) -> Option<i64> {
    match value? {
        Value::Number(number) => number
            .as_i64()
            .or_else(|| number.as_f64().filter(|v| v.is_finite()).map(|v| v as i64)),
        Value::String(text) => text.trim().parse::<i64>().ok(),
        _ => None,
    }
}

/// 把 `room/v1/Room/playUrl` 接口的 `data` 映射为前端契约结构：
/// `{ currentQn, qualities: [{ qn, desc }], urls: [...] }`。
///
/// 字段缺失或类型不对时做防御式跳过；`durl` 为空（或全是无效项）时返回错误。
pub fn map_live_play_url(data: &Value) -> Result<Value, String> {
    let current_qn = json_i64(data.get("current_quality")).unwrap_or(0);
    let qualities: Vec<Value> = data
        .get("quality_description")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    let object = item.as_object()?;
                    let qn = json_i64(object.get("qn"))?;
                    let desc = object
                        .get("desc")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|text| !text.is_empty())?;
                    Some(json!({ "qn": qn, "desc": desc }))
                })
                .collect()
        })
        .unwrap_or_default();
    let urls: Vec<Value> = data
        .get("durl")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    let object = item.as_object()?;
                    let url = object
                        .get("url")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|text| !text.is_empty())?;
                    Some(Value::String(url.to_string()))
                })
                .collect()
        })
        .unwrap_or_default();
    if urls.is_empty() {
        return Err(LIVE_PLAY_URL_EMPTY_ERROR.to_string());
    }
    Ok(json!({
        "currentQn": current_qn,
        "qualities": qualities,
        "urls": urls,
    }))
}

// ---------------------------------------------------------------------------
// 直播间与主播信息映射
// ---------------------------------------------------------------------------

/// 直播间信息里没有主播编号时的稳定错误文案。
pub const LIVE_ROOM_UID_MISSING_ERROR: &str = "直播间信息里没有主播编号";

/// 从 `room/v1/Room/get_info` 的 `data` 里取出主播 uid（用于后续查主播信息）。
/// 缺失、类型不对或非正数都视为拿不到 uid。
pub fn parse_live_room_uid(room_data: &Value) -> Result<i64, String> {
    json_i64(room_data.get("uid"))
        .filter(|uid| *uid > 0)
        .ok_or_else(|| LIVE_ROOM_UID_MISSING_ERROR.to_string())
}

/// 把 `room/v1/Room/get_info` 与 `live_user/v1/Master/info` 的 `data` 映射为
/// 前端契约结构：
/// `{ roomId, uid, liveStatus, uname, face, fans, officialDesc, medalName }`。
///
/// 第一个接口缺少 uid 时返回 [`LIVE_ROOM_UID_MISSING_ERROR`]；其余字段缺失或
/// 类型不对时数值按 0、可选字符串/数字按 null 处理，空字符串也按 null。
pub fn map_live_room_info(room_data: &Value, master_data: &Value) -> Result<Value, String> {
    let uid = parse_live_room_uid(room_data)?;
    let room_id = json_i64(room_data.get("room_id")).unwrap_or(0);
    let live_status = json_i64(room_data.get("live_status")).unwrap_or(0);
    let info = master_data.get("info");
    let uname = trimmed_string(info.and_then(|info| info.get("uname")));
    let face = trimmed_string(info.and_then(|info| info.get("face")));
    let fans = json_i64(master_data.get("follower_num"));
    let official_desc = trimmed_string(
        info.and_then(|info| info.get("official_verify"))
            .and_then(|verify| verify.get("desc")),
    );
    let medal_name = trimmed_string(master_data.get("medal_name"));
    Ok(json!({
        "roomId": room_id,
        "uid": uid,
        "liveStatus": live_status,
        "uname": uname,
        "face": face,
        "fans": fans,
        "officialDesc": official_desc,
        "medalName": medal_name,
    }))
}

// ---------------------------------------------------------------------------
// getDanmuInfo 响应解析
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LiveDanmuEndpoint {
    pub token: String,
    /// 按 `host_list` 顺序拼接的 `wss://<host>:<wss_port>/sub`，末尾追加兜底地址。
    pub ws_urls: Vec<String>,
}

/// 从 `getDanmuInfo` 响应（`classify_response` 取出的 `data`）读取 token 与 WS 地址。
pub fn parse_live_danmu_info(data: &Value) -> Result<LiveDanmuEndpoint, String> {
    let token = data
        .get("token")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|token| !token.is_empty())
        .ok_or_else(|| "getDanmuInfo 响应缺少 token".to_string())?;
    let mut ws_urls = Vec::new();
    if let Some(hosts) = data.get("host_list").and_then(Value::as_array) {
        for host in hosts {
            let Some(name) = host
                .get("host")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|name| !name.is_empty())
            else {
                continue;
            };
            let Some(port) = json_i64(host.get("wss_port"))
                .and_then(|port| u16::try_from(port).ok())
                .filter(|port| *port > 0)
            else {
                continue;
            };
            let url = format!("wss://{name}:{port}/sub");
            if !ws_urls.contains(&url) {
                ws_urls.push(url);
            }
        }
    }
    if !ws_urls
        .iter()
        .any(|url| url == LIVE_DANMAKU_FALLBACK_WS_URL)
    {
        ws_urls.push(LIVE_DANMAKU_FALLBACK_WS_URL.to_string());
    }
    Ok(LiveDanmuEndpoint {
        token: token.to_string(),
        ws_urls,
    })
}

/// 构造认证包正文 JSON（六个字段齐全）。
pub fn build_danmaku_auth_body(uid: i64, room_id: i64, token: &str) -> String {
    json!({
        "uid": uid,
        "roomid": room_id,
        "protover": 3,
        "platform": "web",
        "type": 2,
        "key": token,
    })
    .to_string()
}

// ---------------------------------------------------------------------------
// 包编解码
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LivePacket {
    pub version: u16,
    pub op: u32,
    pub sequence: u32,
    pub body: Vec<u8>,
}

/// 按 16 字节大端包头编码成完整包。
pub fn encode_live_packet(version: u16, op: u32, sequence: u32, body: &[u8]) -> Vec<u8> {
    let total_len = LIVE_PACKET_HEADER_LEN + body.len();
    let mut out = Vec::with_capacity(total_len);
    out.extend_from_slice(&(total_len as u32).to_be_bytes());
    out.extend_from_slice(&(LIVE_PACKET_HEADER_LEN as u16).to_be_bytes());
    out.extend_from_slice(&version.to_be_bytes());
    out.extend_from_slice(&op.to_be_bytes());
    out.extend_from_slice(&sequence.to_be_bytes());
    out.extend_from_slice(body);
    out
}

/// 客户端发出的认证 / 心跳包：协议版本 1。
pub fn encode_client_packet(op: u32, sequence: u32, body: &[u8]) -> Vec<u8> {
    encode_live_packet(1, op, sequence, body)
}

/// 解析一个包：不要求输入长度恰好等于包长，只按包头里的总长度截取正文。
pub fn parse_live_packet(bytes: &[u8]) -> Result<LivePacket, String> {
    if bytes.len() < LIVE_PACKET_HEADER_LEN {
        return Err(format!("packet too short: {} bytes", bytes.len()));
    }
    let total_len = u32::from_be_bytes(bytes[0..4].try_into().unwrap()) as usize;
    let header_len = u16::from_be_bytes(bytes[4..6].try_into().unwrap()) as usize;
    let version = u16::from_be_bytes(bytes[6..8].try_into().unwrap());
    let op = u32::from_be_bytes(bytes[8..12].try_into().unwrap());
    let sequence = u32::from_be_bytes(bytes[12..16].try_into().unwrap());
    if header_len < LIVE_PACKET_HEADER_LEN || total_len < header_len || total_len > bytes.len() {
        return Err(format!(
            "invalid packet header (total={total_len}, header={header_len}, available={})",
            bytes.len()
        ));
    }
    Ok(LivePacket {
        version,
        op,
        sequence,
        body: bytes[header_len..total_len].to_vec(),
    })
}

/// 把一个 WebSocket 消息里拼接的多个包按整包长度循环拆开；遇到损坏的尾部停止。
pub fn split_live_packets(bytes: &[u8]) -> Vec<LivePacket> {
    let mut packets = Vec::new();
    let mut offset = 0usize;
    while offset + LIVE_PACKET_HEADER_LEN <= bytes.len() {
        let total_len = u32::from_be_bytes(bytes[offset..offset + 4].try_into().unwrap()) as usize;
        if total_len < LIVE_PACKET_HEADER_LEN || offset + total_len > bytes.len() {
            break;
        }
        match parse_live_packet(&bytes[offset..offset + total_len]) {
            Ok(packet) => packets.push(packet),
            Err(_) => break,
        }
        offset += total_len;
    }
    packets
}

// ---------------------------------------------------------------------------
// 正文解压与递归展开
// ---------------------------------------------------------------------------

fn brotli_decompress(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let mut reader = brotli::Decompressor::new(bytes, 4096);
    let mut out = Vec::new();
    reader
        .read_to_end(&mut out)
        .map_err(|error| format!("brotli decompress failed: {error}"))?;
    Ok(out)
}

/// 按协议版本解压包正文：0/1 明文，2 zlib，3 brotli。
pub fn decompress_live_packet_body(version: u16, body: &[u8]) -> Result<Vec<u8>, String> {
    match version {
        0 | 1 => Ok(body.to_vec()),
        2 => inflate_body(body),
        3 => brotli_decompress(body),
        other => Err(format!("unsupported protocol version {other}")),
    }
}

/// 把一个包递归展开成明文包（版本 0/1）。版本 2/3 解压后按包头拆包并继续处理，
/// 递归深度限制为 [`LIVE_MAX_DECOMPRESS_DEPTH`]；解压或拆包失败的包被忽略。
pub fn expand_live_packet(packet: &LivePacket) -> Vec<LivePacket> {
    let mut output = Vec::new();
    let mut pending: Vec<(LivePacket, u8)> = vec![(packet.clone(), 0)];
    while let Some((current, depth)) = pending.pop() {
        if current.version == 0 || current.version == 1 {
            output.push(current);
            continue;
        }
        if depth >= LIVE_MAX_DECOMPRESS_DEPTH {
            continue;
        }
        let Ok(decoded) = decompress_live_packet_body(current.version, &current.body) else {
            continue;
        };
        let inner = split_live_packets(&decoded);
        for nested in inner.into_iter().rev() {
            pending.push((nested, depth + 1));
        }
    }
    output
}

/// 心跳回复正文前 4 字节的大端 uint32（人气值）。
pub fn parse_live_popularity(body: &[u8]) -> Option<u32> {
    let bytes: [u8; 4] = body.get(0..4)?.try_into().ok()?;
    Some(u32::from_be_bytes(bytes))
}

/// 解析认证回复正文 `{"code":0}`；非 0 返回带错误码的说明。
pub fn parse_live_auth_reply(body: &[u8]) -> Result<(), String> {
    let json: Value =
        serde_json::from_slice(body).map_err(|error| format!("auth reply json: {error}"))?;
    let code = json.get("code").and_then(Value::as_i64).unwrap_or(-1);
    if code == 0 {
        return Ok(());
    }
    let message = json
        .get("message")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .trim();
    if message.is_empty() {
        Err(format!("认证失败 (code {code})"))
    } else {
        Err(format!("认证失败 (code {code}): {message}"))
    }
}

// ---------------------------------------------------------------------------
// 命令 -> 前端事件映射
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub struct LiveDanmakuItem {
    pub text: String,
    pub mode: i64,
    pub size: i64,
    pub color: i64,
    pub uid: Option<i64>,
    pub uname: Option<String>,
    /// 仅醒目留言有；没有时序列化结果里不出现该字段。
    pub price: Option<i64>,
}

impl LiveDanmakuItem {
    fn to_value(&self) -> Value {
        let mut object = Map::new();
        object.insert("text".to_string(), Value::String(self.text.clone()));
        object.insert("mode".to_string(), json!(self.mode));
        object.insert("size".to_string(), json!(self.size));
        object.insert("color".to_string(), json!(self.color));
        object.insert(
            "uid".to_string(),
            self.uid.map(|uid| json!(uid)).unwrap_or(Value::Null),
        );
        object.insert(
            "uname".to_string(),
            self.uname.clone().map(Value::String).unwrap_or(Value::Null),
        );
        if let Some(price) = self.price {
            object.insert("price".to_string(), json!(price));
        }
        Value::Object(object)
    }
}

/// 取 `cmd` 冒号之前的部分（如 `DANMU_MSG:4:0:2:2:2:0` -> `DANMU_MSG`）。
pub fn live_command_name(command: &Value) -> &str {
    command
        .get("cmd")
        .and_then(Value::as_str)
        .map(|cmd| cmd.split(':').next().unwrap_or(cmd))
        .unwrap_or_default()
}

fn trimmed_string(value: Option<&Value>) -> Option<String> {
    value
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(ToOwned::to_owned)
}

fn map_danmu_msg(command: &Value) -> Option<LiveDanmakuItem> {
    let info = command.get("info")?.as_array()?;
    // 实测线上网页端 `info[1]` 直接是弹幕文字字符串；兼容旧文档里的
    // `info[1] = [文字]` 数组形状。
    let text = match info.get(1)? {
        Value::String(text) => text.as_str(),
        Value::Array(items) => items.first()?.as_str()?,
        _ => return None,
    };
    if text.trim().is_empty() {
        return None;
    }
    let meta = info.first()?.as_array()?;
    let mode = json_i64(meta.get(1)).unwrap_or(1);
    let size = json_i64(meta.get(2)).unwrap_or(25);
    let color = json_i64(meta.get(3)).unwrap_or(0xFF_FFFF) & 0xFF_FFFF;
    let user = info.get(2).and_then(Value::as_array);
    let uid = user
        .and_then(|fields| fields.first())
        .and_then(|v| json_i64(Some(v)));
    let uname = trimmed_string(user.and_then(|fields| fields.get(1)));
    Some(LiveDanmakuItem {
        text: text.to_string(),
        mode,
        size,
        color,
        uid,
        uname,
        price: None,
    })
}

fn map_super_chat(command: &Value) -> Option<LiveDanmakuItem> {
    let data = command.get("data")?;
    let text = data.get("message")?.as_str()?;
    if text.trim().is_empty() {
        return None;
    }
    let user = data.get("user_info");
    let uid = user
        .and_then(|info| info.get("uid"))
        .and_then(|value| json_i64(Some(value)));
    let uname = trimmed_string(user.and_then(|info| info.get("uname")));
    let price = data.get("price").and_then(|value| json_i64(Some(value)));
    Some(LiveDanmakuItem {
        text: text.to_string(),
        mode: 5,
        size: 25,
        color: 0xFF_FFFF,
        uid,
        uname,
        price,
    })
}

fn stream_event(room_id: i64, live: bool, message: Option<String>) -> Value {
    json!({
        "roomId": room_id,
        "kind": "stream",
        "live": live,
        "message": message,
    })
}

fn map_watched_change(room_id: i64, command: &Value) -> Option<Value> {
    let data = command.get("data")?;
    if !data.is_object() {
        return None;
    }
    let num = json_i64(data.get("num")).unwrap_or(0);
    let text_small = trimmed_string(data.get("text_small"));
    Some(json!({
        "roomId": room_id,
        "kind": "watched",
        "num": num,
        "textSmall": text_small,
    }))
}

/// 把一个解压批次里的所有命令值映射成前端事件：多条弹幕合成一个 `danmaku`
/// 事件，其余事件各自独立；未知命令被忽略。
pub fn map_live_command_values(room_id: i64, commands: &[Value]) -> Vec<Value> {
    let mut events = Vec::new();
    let mut danmaku = Vec::new();
    for command in commands {
        match live_command_name(command) {
            "DANMU_MSG" => {
                if let Some(item) = map_danmu_msg(command) {
                    danmaku.push(item);
                }
            }
            "SUPER_CHAT_MESSAGE" => {
                if let Some(item) = map_super_chat(command) {
                    danmaku.push(item);
                }
            }
            "WATCHED_CHANGE" => {
                if let Some(event) = map_watched_change(room_id, command) {
                    events.push(event);
                }
            }
            "LIVE" => events.push(stream_event(room_id, true, None)),
            "PREPARING" => events.push(stream_event(room_id, false, None)),
            "CUT_OFF" | "CUT_OFF_V2" | "WARNING" => {
                let message = trimmed_string(command.get("data").and_then(|data| data.get("msg")));
                events.push(stream_event(room_id, false, message));
            }
            _ => {}
        }
    }
    if !danmaku.is_empty() {
        let items: Vec<Value> = danmaku.iter().map(LiveDanmakuItem::to_value).collect();
        events.push(json!({
            "roomId": room_id,
            "kind": "danmaku",
            "items": items,
        }));
    }
    events
}

/// 解析一组已解压的普通包正文（明文 JSON），再映射为事件。
pub fn map_live_packet_bodies(room_id: i64, bodies: &[Vec<u8>]) -> Vec<Value> {
    let commands: Vec<Value> = bodies
        .iter()
        .filter_map(|body| serde_json::from_slice::<Value>(body).ok())
        .collect();
    map_live_command_values(room_id, &commands)
}

/// 状态事件：`connecting` / `connected` / `reconnecting` / `failed` / `stopped`。
pub fn live_status_event(room_id: i64, status: &str, message: Option<&str>) -> Value {
    json!({
        "roomId": room_id,
        "kind": "status",
        "status": status,
        "message": message,
    })
}

/// 人气值事件。
pub fn live_popularity_event(room_id: i64, popularity: u32) -> Value {
    json!({
        "roomId": room_id,
        "kind": "popularity",
        "popularity": popularity,
    })
}

/// 第 `failures` 次连续失败后的重连等待时间：1、2、4、8、16、30 秒，
/// 之后保持 30 秒（`failures` 从 1 开始）。
pub fn live_reconnect_delay(failures: u32) -> Duration {
    let seconds = match failures {
        0 | 1 => 1,
        2 => 2,
        3 => 4,
        4 => 8,
        5 => 16,
        _ => 30,
    };
    Duration::from_secs(seconds)
}

/// 提取 `getDanmuInfo` 响应里的 data（若传入完整响应则先取 `data`）。
pub fn live_response_data(json: &Value) -> Result<Value, String> {
    classify_response(json)
        .map(Clone::clone)
        .map_err(|error| error.formatted_message())
}

#[cfg(test)]
mod tests {
    use std::io::Write;

    use flate2::write::ZlibEncoder;
    use flate2::Compression;

    use super::*;

    fn zlib_compress(data: &[u8]) -> Vec<u8> {
        let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
        encoder.write_all(data).unwrap();
        encoder.finish().unwrap()
    }

    fn brotli_compress(data: &[u8]) -> Vec<u8> {
        let mut writer = brotli::CompressorWriter::new(Vec::new(), 4096, 5, 22);
        writer.write_all(data).unwrap();
        writer.into_inner()
    }

    fn plain_message(body: &str) -> Vec<u8> {
        encode_live_packet(0, LIVE_OP_MESSAGE, 1, body.as_bytes())
    }

    fn danmu_json(text: &str, uid: Value, uname: &str) -> Value {
        json!({
            "cmd": "DANMU_MSG",
            "info": [
                [0, 1, 25, 16777215, 1797502941048i64, 0, 0, "", 0, 0, 0, "", 0, "{}", "..."],
                [text],
                [uid, uname, 0, 0, 0, 10000, 1, ""]
            ]
        })
    }

    #[test]
    fn map_live_room_info_maps_normal_data() {
        let room_data = json!({
            "room_id": 1883358196i64,
            "uid": 3546687211572101i64,
            "live_status": 1,
            "title": "直播标题"
        });
        let master_data = json!({
            "info": {
                "uid": 3546687211572101i64,
                "uname": "CS-advent",
                "face": "https://i2.hdslb.com/bfs/face/example.jpg",
                "official_verify": {"type": -1, "desc": "bilibili 直播"},
                "gender": 1
            },
            "follower_num": 1711218,
            "room_id": 1883358196i64,
            "medal_name": "advent",
            "room_news": {"content": "", "ctime": "2026-01-22 21:35:33", "ctime_text": "1-22"},
            "exp": 0,
            "glory_count": 0
        });
        let mapped = map_live_room_info(&room_data, &master_data).unwrap();
        assert_eq!(
            mapped,
            json!({
                "roomId": 1883358196i64,
                "uid": 3546687211572101i64,
                "liveStatus": 1,
                "uname": "CS-advent",
                "face": "https://i2.hdslb.com/bfs/face/example.jpg",
                "fans": 1711218,
                "officialDesc": "bilibili 直播",
                "medalName": "advent"
            })
        );
        assert_eq!(parse_live_room_uid(&room_data), Ok(3546687211572101i64));

        // 字符串数字也能解析。
        let stringly =
            json!({"room_id": "1883358196", "uid": "3546687211572101", "live_status": "0"});
        let mapped = map_live_room_info(&stringly, &json!({})).unwrap();
        assert_eq!(mapped["roomId"], 1883358196i64);
        assert_eq!(mapped["uid"], 3546687211572101i64);
        assert_eq!(mapped["liveStatus"], 0);
    }

    #[test]
    fn map_live_room_info_defaults_when_fields_missing() {
        let room_data = json!({"uid": 42, "room_id": 7, "live_status": 2});
        let mapped = map_live_room_info(&room_data, &json!({})).unwrap();
        assert_eq!(
            mapped,
            json!({
                "roomId": 7,
                "uid": 42,
                "liveStatus": 2,
                "uname": null,
                "face": null,
                "fans": null,
                "officialDesc": null,
                "medalName": null
            })
        );

        // 第一个接口缺 room_id / live_status 时数值按 0。
        let partial_room = json!({"uid": 42});
        let mapped = map_live_room_info(&partial_room, &json!({"info": {}})).unwrap();
        assert_eq!(mapped["roomId"], 0);
        assert_eq!(mapped["liveStatus"], 0);
        assert_eq!(mapped["uname"], Value::Null);

        // 类型不对的可选字段按 null，不影响其它字段。
        let weird = json!({
            "info": {"uname": 123, "face": [], "official_verify": "nope"},
            "follower_num": "not-a-number",
            "medal_name": {"name": "x"}
        });
        let mapped = map_live_room_info(&room_data, &weird).unwrap();
        assert_eq!(mapped["uname"], Value::Null);
        assert_eq!(mapped["face"], Value::Null);
        assert_eq!(mapped["fans"], Value::Null);
        assert_eq!(mapped["officialDesc"], Value::Null);
        assert_eq!(mapped["medalName"], Value::Null);
    }

    #[test]
    fn map_live_room_info_treats_empty_strings_as_null() {
        let room_data = json!({"uid": 42, "room_id": 7, "live_status": 0});
        let master_data = json!({
            "info": {
                "uname": "   ",
                "face": "",
                "official_verify": {"type": -1, "desc": ""}
            },
            "follower_num": 0,
            "medal_name": ""
        });
        let mapped = map_live_room_info(&room_data, &master_data).unwrap();
        assert_eq!(
            mapped,
            json!({
                "roomId": 7,
                "uid": 42,
                "liveStatus": 0,
                "uname": null,
                "face": null,
                "fans": 0,
                "officialDesc": null,
                "medalName": null
            })
        );
    }

    #[test]
    fn map_live_room_info_errors_when_uid_missing() {
        let master_data = json!({"info": {"uname": "someone"}, "follower_num": 10});
        for room_data in [
            json!({"room_id": 7, "live_status": 1}),
            json!({"uid": 0, "room_id": 7, "live_status": 1}),
            json!({"uid": "not-a-number", "room_id": 7, "live_status": 1}),
            json!({"uid": null, "room_id": 7}),
            json!(null),
        ] {
            assert_eq!(
                parse_live_room_uid(&room_data),
                Err(LIVE_ROOM_UID_MISSING_ERROR.to_string())
            );
            assert_eq!(
                map_live_room_info(&room_data, &master_data).unwrap_err(),
                LIVE_ROOM_UID_MISSING_ERROR
            );
        }
    }

    #[test]
    fn map_live_play_url_keeps_order_and_skips_invalid_entries() {
        let data = json!({
            "current_quality": 4,
            "quality_description": [
                {"qn": 10000, "desc": "原画"},
                {"qn": "400", "desc": "蓝光"},
                {"qn": 250},
                {"desc": "无 qn"},
                {"qn": 80, "desc": ""},
                "bad"
            ],
            "durl": [
                {"url": "https://example.com/main.m3u8", "length": 0, "order": 1, "stream_type": 0, "p2p_type": 0},
                {"url": "https://example.com/backup.m3u8", "length": 0, "order": 2, "stream_type": 0, "p2p_type": 0},
                {"url": ""},
                {"length": 0}
            ]
        });
        let mapped = map_live_play_url(&data).unwrap();
        assert_eq!(
            mapped,
            json!({
                "currentQn": 4,
                "qualities": [
                    {"qn": 10000, "desc": "原画"},
                    {"qn": 400, "desc": "蓝光"}
                ],
                "urls": [
                    "https://example.com/main.m3u8",
                    "https://example.com/backup.m3u8"
                ]
            })
        );
    }

    #[test]
    fn map_live_play_url_errors_when_durl_empty_or_missing() {
        let empty = json!({"current_quality": 4, "quality_description": [], "durl": []});
        assert_eq!(
            map_live_play_url(&empty).unwrap_err(),
            LIVE_PLAY_URL_EMPTY_ERROR
        );
        let missing = json!({"current_quality": 4});
        assert_eq!(
            map_live_play_url(&missing).unwrap_err(),
            LIVE_PLAY_URL_EMPTY_ERROR
        );
        let invalid_only = json!({"durl": [{"url": 123}, {"nope": true}]});
        assert_eq!(
            map_live_play_url(&invalid_only).unwrap_err(),
            LIVE_PLAY_URL_EMPTY_ERROR
        );
    }

    #[test]
    fn validate_live_arguments_reject_non_positive() {
        assert_eq!(validate_live_room_id(5236391), Ok(5236391));
        assert!(validate_live_room_id(0).is_err());
        assert!(validate_live_room_id(-1).is_err());
        assert_eq!(validate_live_qn(None), Ok(None));
        assert_eq!(validate_live_qn(Some(80)), Ok(Some(80)));
        assert!(validate_live_qn(Some(0)).is_err());
        assert!(validate_live_qn(Some(-5)).is_err());
    }

    #[test]
    fn packet_encode_parse_and_split_round_trip() {
        let first = encode_live_packet(1, LIVE_OP_AUTH, 1, b"hello");
        assert_eq!(&first[0..4], &(16u32 + 5).to_be_bytes());
        assert_eq!(&first[4..6], &16u16.to_be_bytes());
        assert_eq!(&first[6..8], &1u16.to_be_bytes());
        assert_eq!(&first[8..12], &LIVE_OP_AUTH.to_be_bytes());
        assert_eq!(&first[12..16], &1u32.to_be_bytes());
        assert_eq!(&first[16..], b"hello");

        let parsed = parse_live_packet(&first).unwrap();
        assert_eq!(
            parsed,
            LivePacket {
                version: 1,
                op: LIVE_OP_AUTH,
                sequence: 1,
                body: b"hello".to_vec(),
            }
        );

        let second = plain_message("{\"cmd\":\"LIVE\"}");
        let third = encode_live_packet(0, LIVE_OP_HEARTBEAT_REPLY, 2, &[0, 0, 0, 7]);
        let mut combined = Vec::new();
        combined.extend_from_slice(&first);
        combined.extend_from_slice(&second);
        combined.extend_from_slice(&third);
        let packets = split_live_packets(&combined);
        assert_eq!(packets.len(), 3);
        assert_eq!(packets[0].op, LIVE_OP_AUTH);
        assert_eq!(packets[1].op, LIVE_OP_MESSAGE);
        assert_eq!(packets[2].op, LIVE_OP_HEARTBEAT_REPLY);
        assert_eq!(packets[2].body, vec![0, 0, 0, 7]);

        // 尾部不完整包被忽略，前面的包照常拆出。
        combined.push(0x00);
        assert_eq!(split_live_packets(&combined).len(), 3);
        assert!(parse_live_packet(&[0u8; 8]).is_err());
    }

    #[test]
    fn expand_live_packet_handles_brotli_with_plain_packets() {
        let json_one = danmu_json("first", json!(1), "a").to_string();
        let json_two = danmu_json("second", json!("2"), "b").to_string();
        let mut inner = Vec::new();
        inner.extend_from_slice(&plain_message(&json_one));
        inner.extend_from_slice(&plain_message(&json_two));
        let compressed = brotli_compress(&inner);
        let outer = LivePacket {
            version: 3,
            op: LIVE_OP_MESSAGE,
            sequence: 1,
            body: compressed,
        };
        let leaves = expand_live_packet(&outer);
        assert_eq!(leaves.len(), 2);
        assert!(leaves.iter().all(|packet| packet.version == 0));
        assert_eq!(leaves[0].body, json_one.into_bytes());
        assert_eq!(leaves[1].body, json_two.into_bytes());
    }

    #[test]
    fn expand_live_packet_handles_brotli_wrapping_zlib_packets() {
        let json_one = danmu_json("one", json!(1), "a").to_string();
        let json_two = danmu_json("two", json!(2), "b").to_string();
        let mut zlib_inner = Vec::new();
        zlib_inner.extend_from_slice(&plain_message(&json_one));
        zlib_inner.extend_from_slice(&plain_message(&json_two));
        let zlib_body = zlib_compress(&zlib_inner);
        let zlib_packet = encode_live_packet(2, LIVE_OP_MESSAGE, 1, &zlib_body);
        let compressed_outer = brotli_compress(&zlib_packet);
        let outer = LivePacket {
            version: 3,
            op: LIVE_OP_MESSAGE,
            sequence: 1,
            body: compressed_outer,
        };
        let leaves = expand_live_packet(&outer);
        assert_eq!(leaves.len(), 2);
        assert_eq!(leaves[0].body, json_one.into_bytes());
        assert_eq!(leaves[1].body, json_two.into_bytes());

        // 顶层 zlib 单独也能展开。
        let zlib_top = LivePacket {
            version: 2,
            op: LIVE_OP_MESSAGE,
            sequence: 1,
            body: zlib_body,
        };
        let zlib_leaves = expand_live_packet(&zlib_top);
        assert_eq!(zlib_leaves.len(), 2);
    }

    #[test]
    fn expand_live_packet_stops_at_depth_limit_and_ignores_bad_data() {
        // 5 层 brotli：最大展开 4 层，第 5 层前停止。
        let leaf = plain_message("{\"cmd\":\"LIVE\"}");
        let mut payload = leaf;
        for _ in 0..(LIVE_MAX_DECOMPRESS_DEPTH + 1) {
            let compressed = brotli_compress(&payload);
            payload = encode_live_packet(3, LIVE_OP_MESSAGE, 1, &compressed);
        }
        let outer = parse_live_packet(&payload).unwrap();
        assert!(expand_live_packet(&outer).is_empty());

        let bad = LivePacket {
            version: 3,
            op: LIVE_OP_MESSAGE,
            sequence: 1,
            body: b"not brotli".to_vec(),
        };
        assert!(expand_live_packet(&bad).is_empty());
    }

    #[test]
    fn map_danmu_msg_uses_live_layout_and_masks_color() {
        let command = json!({
            "cmd": "DANMU_MSG",
            "info": [
                [0, 1, 25, 16777215, 1797502941048i64, 0, 0, "", 0, 0, 0, "", 0, "{}", "..."],
                ["弹幕文字"],
                [319729848, "用户名", 0, 0, 0, 10000, 1, ""]
            ]
        });
        let events = map_live_command_values(5236391, &[command]);
        assert_eq!(
            events,
            vec![json!({
                "roomId": 5236391i64,
                "kind": "danmaku",
                "items": [{
                    "text": "弹幕文字",
                    "mode": 1,
                    "size": 25,
                    "color": 16777215,
                    "uid": 319729848,
                    "uname": "用户名"
                }]
            })]
        );
        let item = events[0]["items"][0].as_object().unwrap();
        assert!(!item.contains_key("price"));

        // 实测线上 `info[1]` 直接是字符串（不是数组）。
        let string_shape = json!({
            "cmd": "DANMU_MSG",
            "info": [
                [0, 1, 25, 16772431, 1797504384940i64, 0, 0, "", 0, 0, 0, "", 0, "{}", "…", 0, 1, 1234],
                "线上形状",
                [1660566747, "观众", 0, 0, 0, 10000, 1, ""]
            ]
        });
        let events = map_live_command_values(5236391, &[string_shape]);
        assert_eq!(events.len(), 1);
        assert_eq!(events[0]["items"][0]["text"], "线上形状");
        assert_eq!(events[0]["items"][0]["color"], 16772431);
        assert_eq!(events[0]["items"][0]["uid"], 1660566747);

        // 带后缀的 cmd、字符串 uid、颜色带 alpha 位（0x1F00FF00 & 0xFFFFFF = 0x00FF00）。
        let suffixed = json!({
            "cmd": "DANMU_MSG:4:0:2:2:2:0",
            "info": [
                [0, 4, 18, 0x1F00FF00u32, 1, 0, 0, "", 0, 0, 0, "", 0, "{}", "..."],
                ["彩色"],
                ["998877", "", 0, 0, 0, 0, 0, ""]
            ]
        });
        let events = map_live_command_values(5236391, &[suffixed]);
        let item = &events[0]["items"][0];
        assert_eq!(item["mode"], 4);
        assert_eq!(item["size"], 18);
        assert_eq!(item["color"], 0x00FF00);
        assert_eq!(item["uid"], 998877);
        assert_eq!(item["uname"], Value::Null);
    }

    #[test]
    fn empty_danmu_and_unknown_commands_are_ignored() {
        let empty = danmu_json("", json!(1), "a");
        let whitespace = danmu_json("   ", json!(1), "a");
        let unknown = json!({"cmd": "INTERACT_WORD_V2", "data": {"uid": 1}});
        let stop_live_list = json!({"cmd": "STOP_LIVE_ROOM_LIST", "data": {"room_id_list": [1]}});
        let events = map_live_command_values(1, &[empty, whitespace, unknown, stop_live_list]);
        assert!(events.is_empty());
    }

    #[test]
    fn super_chat_maps_to_danmaku_item_with_price() {
        let command = json!({
            "cmd": "SUPER_CHAT_MESSAGE",
            "data": {
                "message": "醒目留言",
                "price": 30,
                "user_info": {"uid": 12345, "uname": "老板"}
            }
        });
        let events = map_live_command_values(7, &[command]);
        assert_eq!(
            events,
            vec![json!({
                "roomId": 7,
                "kind": "danmaku",
                "items": [{
                    "text": "醒目留言",
                    "mode": 5,
                    "size": 25,
                    "color": 16777215,
                    "uid": 12345,
                    "uname": "老板",
                    "price": 30
                }]
            })]
        );

        // 没有 uid / price 时对应字段按约定给 null / 省略。
        let minimal = json!({
            "cmd": "SUPER_CHAT_MESSAGE",
            "data": {"message": "只有文字", "user_info": {"uname": "匿名"}}
        });
        let events = map_live_command_values(7, &[minimal]);
        let item = events[0]["items"][0].as_object().unwrap();
        assert_eq!(item["uid"], Value::Null);
        assert_eq!(item["uname"], "匿名");
        assert!(!item.contains_key("price"));
    }

    #[test]
    fn multiple_danmaku_in_one_batch_merge_into_single_event() {
        let commands = vec![
            danmu_json("第一条", json!(1), "a"),
            danmu_json("第二条", json!("2"), "b"),
            json!({"cmd": "WATCHED_CHANGE", "data": {"num": 22000, "text_small": "2.2万"}}),
        ];
        let events = map_live_command_values(9, &commands);
        assert_eq!(events.len(), 2);
        assert_eq!(
            events[0],
            json!({
                "roomId": 9,
                "kind": "watched",
                "num": 22000,
                "textSmall": "2.2万"
            })
        );
        assert_eq!(events[1]["kind"], "danmaku");
        let items = events[1]["items"].as_array().unwrap();
        assert_eq!(items.len(), 2);
        assert_eq!(items[0]["text"], "第一条");
        assert_eq!(items[1]["text"], "第二条");

        let missing_text =
            map_live_command_values(9, &[json!({"cmd": "WATCHED_CHANGE", "data": {"num": 5}})]);
        assert_eq!(
            missing_text,
            vec![json!({
                "roomId": 9,
                "kind": "watched",
                "num": 5,
                "textSmall": null
            })]
        );
    }

    #[test]
    fn stream_commands_map_to_stream_events() {
        let events = map_live_command_values(
            11,
            &[
                json!({"cmd": "LIVE"}),
                json!({"cmd": "PREPARING"}),
                json!({"cmd": "CUT_OFF", "data": {"msg": "直播已切断"}}),
                json!({"cmd": "CUT_OFF_V2", "data": {}}),
                json!({"cmd": "WARNING", "data": {"msg": "警告"}}),
            ],
        );
        assert_eq!(
            events,
            vec![
                json!({"roomId": 11, "kind": "stream", "live": true, "message": null}),
                json!({"roomId": 11, "kind": "stream", "live": false, "message": null}),
                json!({"roomId": 11, "kind": "stream", "live": false, "message": "直播已切断"}),
                json!({"roomId": 11, "kind": "stream", "live": false, "message": null}),
                json!({"roomId": 11, "kind": "stream", "live": false, "message": "警告"}),
            ]
        );
    }

    #[test]
    fn auth_body_has_all_six_fields() {
        let body = build_danmaku_auth_body(0, 5236391, "token-value");
        let parsed: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(parsed["uid"], 0);
        assert_eq!(parsed["roomid"], 5236391);
        assert_eq!(parsed["protover"], 3);
        assert_eq!(parsed["platform"], "web");
        assert_eq!(parsed["type"], 2);
        assert_eq!(parsed["key"], "token-value");
        assert_eq!(parsed.as_object().unwrap().len(), 6);

        let logged_in: Value =
            serde_json::from_str(&build_danmaku_auth_body(319729848, 5236391, "t")).unwrap();
        assert_eq!(logged_in["uid"], 319729848);
    }

    #[test]
    fn parse_live_danmu_info_reads_token_hosts_and_fallback() {
        let data = json!({
            "token": "abc",
            "host_list": [
                {"host": "host1.example", "port": 2244, "wss_port": 443, "ws_port": 2244},
                {"host": "host2.example", "wss_port": "8443"},
                {"host": "", "wss_port": 443},
                {"host": "bad-port.example", "wss_port": "x"}
            ]
        });
        let endpoint = parse_live_danmu_info(&data).unwrap();
        assert_eq!(endpoint.token, "abc");
        assert_eq!(
            endpoint.ws_urls,
            vec![
                "wss://host1.example:443/sub".to_string(),
                "wss://host2.example:8443/sub".to_string(),
                LIVE_DANMAKU_FALLBACK_WS_URL.to_string(),
            ]
        );

        let empty_hosts = parse_live_danmu_info(&json!({"token": "t", "host_list": []})).unwrap();
        assert_eq!(
            empty_hosts.ws_urls,
            vec![LIVE_DANMAKU_FALLBACK_WS_URL.to_string()]
        );
        assert!(parse_live_danmu_info(&json!({"host_list": []})).is_err());
        assert!(parse_live_danmu_info(&json!({"token": "  "})).is_err());
    }

    #[test]
    fn parse_popularity_and_auth_reply() {
        assert_eq!(parse_live_popularity(&[0, 0, 0x01, 0x02]), Some(258));
        assert_eq!(parse_live_popularity(&[1, 2, 3]), None);
        assert_eq!(parse_live_auth_reply(b"{\"code\":0}"), Ok(()));
        assert_eq!(
            parse_live_auth_reply(b"{\"code\":-101,\"message\":\"token expired\"}"),
            Err("认证失败 (code -101): token expired".to_string())
        );
        assert!(parse_live_auth_reply(b"{\"code\":2}")
            .unwrap_err()
            .contains("code 2"));
        assert!(parse_live_auth_reply(b"not json").is_err());
    }

    #[test]
    fn reconnect_delay_follows_backoff_sequence() {
        let delays: Vec<u64> = (0..=7)
            .map(|failures| live_reconnect_delay(failures).as_secs())
            .collect();
        assert_eq!(delays, vec![1, 1, 2, 4, 8, 16, 30, 30]);
        assert_eq!(LIVE_MAX_CONSECUTIVE_FAILURES, 30);
    }

    #[test]
    fn status_payload_shape() {
        assert_eq!(
            live_status_event(3, "reconnecting", Some("断开")),
            json!({
                "roomId": 3,
                "kind": "status",
                "status": "reconnecting",
                "message": "断开"
            })
        );
        assert_eq!(
            live_status_event(3, "connecting", None),
            json!({
                "roomId": 3,
                "kind": "status",
                "status": "connecting",
                "message": null
            })
        );
    }

    #[test]
    fn live_response_data_classifies_errors() {
        let ok = json!({"code": 0, "data": {"token": "t"}});
        assert_eq!(live_response_data(&ok).unwrap(), json!({"token": "t"}));
        let err = json!({"code": -412, "message": "blocked"});
        let message = live_response_data(&err).unwrap_err();
        assert!(message.starts_with("bili:blocked"));
    }
}
