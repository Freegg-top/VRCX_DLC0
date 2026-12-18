//! 网易云只读客户端的纯逻辑：参数校验、请求路径 / 表单构造、响应映射、歌词解析。
//!
//! 和 `netease.rs` 的分工：`netease.rs` 是扫码登录 / 搜索 / 歌单 / 播放地址 /
//! 歌词的早期接口，这里放扩展出来的只读客户端接口（歌曲详情、搜索建议、发现、
//! 歌手、专辑、评论、逐行歌词、封面 data URL）。同样不碰网络，方便单测。

use std::collections::{HashMap, HashSet};

use base64::Engine as _;
use serde_json::{json, Value};

use crate::netease::normalize_song_url_level;

/// 歌曲详情单次最多请求的 id 数。
pub const TRACK_DETAIL_MAX_IDS: usize = 500;
/// 补歌曲详情时每批最多的 id 数（网易云接口对大批量 id 有限制）。
pub const SONG_DETAIL_BATCH_MAX: usize = 300;
/// 歌单信息首批最多给出的歌曲详情数。
pub const PLAYLIST_INFO_MAX_TRACKS: usize = 500;
/// 封面 data URL 允许的最大图片字节数（512KB）。
pub const COVER_MAX_BYTES: usize = 512 * 1024;

pub const RECOMMEND_PLAYLIST_LIMIT_DEFAULT: u32 = 10;
pub const RECOMMEND_PLAYLIST_LIMIT_MAX: u32 = 30;
pub const NEW_ALBUMS_LIMIT_MAX: u32 = 50;
pub const NEW_SONGS_LIMIT_DEFAULT: u32 = 20;
pub const NEW_SONGS_LIMIT_MAX: u32 = 100;
pub const TOP_PLAYLISTS_LIMIT_MAX: u32 = 50;
pub const ARTIST_ALBUMS_LIMIT_MAX: u32 = 50;
pub const SEARCH_BY_LIMIT_DEFAULT: u32 = 30;
pub const SEARCH_BY_LIMIT_MAX: u32 = 100;
pub const SONG_COMMENTS_LIMIT_DEFAULT: u32 = 20;
pub const SONG_COMMENTS_LIMIT_MAX: u32 = 100;

//------------------------------------------------------------------------------
// JSON 取值（防御式：缺失或类型不对时给默认值）

fn j_i64(value: Option<&Value>) -> Option<i64> {
    match value? {
        Value::Number(number) => number
            .as_i64()
            .or_else(|| number.as_u64().and_then(|value| i64::try_from(value).ok()))
            .or_else(|| {
                number
                    .as_f64()
                    .filter(|value| value.is_finite())
                    .map(|value| value as i64)
            }),
        Value::String(text) => text.trim().parse().ok(),
        _ => None,
    }
}

fn j_u64(value: Option<&Value>) -> Option<u64> {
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

fn j_str(value: Option<&Value>) -> String {
    value
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("")
        .to_string()
}

fn non_empty_str(value: Option<&Value>) -> Option<String> {
    value
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(ToOwned::to_owned)
}

fn j_array<'a>(value: Option<&'a Value>) -> &'a [Value] {
    value
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[])
}

fn first_i64(item: &Value, keys: &[&str]) -> Option<i64> {
    keys.iter().find_map(|key| j_i64(item.get(*key)))
}

fn first_u64(item: &Value, keys: &[&str]) -> Option<u64> {
    keys.iter().find_map(|key| j_u64(item.get(*key)))
}

fn push_unique(out: &mut Vec<String>, text: String) {
    if !text.is_empty() && !out.contains(&text) {
        out.push(text);
    }
}

fn string_list_from_value(value: Option<&Value>) -> Vec<String> {
    let mut out = Vec::new();
    for entry in j_array(value) {
        if let Some(text) = entry.as_str() {
            push_unique(&mut out, text.trim().to_string());
        }
    }
    out
}

fn string_list_from_keys(item: &Value, keys: &[&str]) -> Vec<String> {
    let mut out = Vec::new();
    for key in keys {
        for entry in j_array(item.get(*key)) {
            if let Some(text) = entry.as_str() {
                push_unique(&mut out, text.trim().to_string());
            }
        }
    }
    out
}

fn id_name_object(value: Option<&Value>) -> Value {
    let map = value.filter(|value| value.is_object());
    json!({
        "id": map.and_then(|value| j_i64(value.get("id"))).unwrap_or(0).max(0),
        "name": map.map(|value| j_str(value.get("name"))).unwrap_or_default(),
    })
}

//------------------------------------------------------------------------------
// 参数校验与归一化

/// 校验歌曲详情请求的 id 列表：1–500 个、全部 > 0；重复 id 去重并保持传入顺序。
pub fn validate_track_ids(ids: &[i64]) -> Result<Vec<i64>, String> {
    if ids.is_empty() {
        return Err("track ids is empty".to_string());
    }
    if ids.len() > TRACK_DETAIL_MAX_IDS {
        return Err(format!(
            "too many track ids ({} > {TRACK_DETAIL_MAX_IDS})",
            ids.len()
        ));
    }
    if let Some(invalid) = ids.iter().find(|id| **id <= 0) {
        return Err(format!("song id is invalid: {invalid}"));
    }
    let mut seen = HashSet::new();
    Ok(ids.iter().copied().filter(|id| seen.insert(*id)).collect())
}

/// `limit` 的可选参数版：null 用默认值，0 或超过上限都收进 1..=max。
pub fn clamp_limit(limit: Option<u32>, default: u32, max: u32) -> u32 {
    limit.unwrap_or(default).clamp(1, max.max(1))
}

/// `limit` 的必填参数版：0 或超过上限都收进 1..=max。
pub fn clamp_required_limit(limit: u32, max: u32) -> u32 {
    limit.clamp(1, max.max(1))
}

const AREAS: [&str; 5] = ["ALL", "ZH", "EA", "KR", "JP"];

/// 新碟 / 新歌的地区参数：不认识的值一律当 `ALL`。
pub fn normalize_area(area: Option<&str>) -> &'static str {
    let Some(area) = area else {
        return "ALL";
    };
    let area = area.trim().to_ascii_uppercase();
    AREAS
        .iter()
        .copied()
        .find(|candidate| *candidate == area)
        .unwrap_or("ALL")
}

/// 新歌速递接口的地区 id：0 全部、7 华语、96 欧美、16 韩国、8 日本。
pub fn new_songs_area_id(area: Option<&str>) -> &'static str {
    match normalize_area(area) {
        "ZH" => "7",
        "EA" => "96",
        "KR" => "16",
        "JP" => "8",
        _ => "0",
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SearchKind {
    Track,
    Playlist,
    Artist,
    Album,
}

impl SearchKind {
    pub fn search_type(self) -> &'static str {
        match self {
            Self::Track => "1",
            Self::Playlist => "1000",
            Self::Artist => "100",
            Self::Album => "10",
        }
    }
}

/// 搜索类型：只接受约定里的四种，其它值按参数错误返回。
pub fn normalize_search_kind(kind: &str) -> Result<SearchKind, String> {
    match kind.trim().to_ascii_lowercase().as_str() {
        "track" => Ok(SearchKind::Track),
        "playlist" => Ok(SearchKind::Playlist),
        "artist" => Ok(SearchKind::Artist),
        "album" => Ok(SearchKind::Album),
        other => Err(format!("unsupported search kind: {other}")),
    }
}

/// 分类歌单排序：`new` 之外（含 null / 不认识的）都按 `hot`。
pub fn normalize_playlist_order(order: Option<&str>) -> &'static str {
    match order
        .map(str::trim)
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "new" => "new",
        _ => "hot",
    }
}

//------------------------------------------------------------------------------
// 请求路径与表单

/// 歌曲详情（`/api/v3/song/detail`）的 `c=[{"id":...}]` 表单由
/// `netease::song_detail_request_body` 构造，这里只负责分批。
pub fn song_detail_batches(ids: &[i64]) -> Vec<Vec<i64>> {
    ids.chunks(SONG_DETAIL_BATCH_MAX)
        .map(<[i64]>::to_vec)
        .collect()
}

/// 播放地址请求表单：`ids=[id]&level=...&encodeType=mp3`。
pub fn song_url_request_body(id: i64, level: &str) -> String {
    let level = normalize_song_url_level(level);
    format!("ids=[{id}]&level={level}&encodeType=mp3")
}

/// 播放地址的音质尝试顺序：请求的音质 → exhigh → standard（去重）。
pub fn song_url_level_candidates(level: &str) -> Vec<&'static str> {
    let requested = normalize_song_url_level(level);
    let mut candidates = Vec::with_capacity(3);
    for candidate in [requested, "exhigh", "standard"] {
        if !candidates.contains(&candidate) {
            candidates.push(candidate);
        }
    }
    candidates
}

pub fn recommend_playlists_request_body(limit: u32) -> String {
    format!("limit={limit}")
}

pub fn new_albums_request_body(area: &str, offset: u32, limit: u32) -> String {
    format!("area={area}&offset={offset}&limit={limit}&total=true")
}

pub fn new_songs_request_body(area_id: &str, limit: u32) -> String {
    format!("areaId={area_id}&limit={limit}")
}

pub fn top_playlists_request_body(category: &str, order: &str, offset: u32, limit: u32) -> String {
    let mut serializer = url::form_urlencoded::Serializer::new(String::new());
    serializer.append_pair("cat", category);
    serializer.append_pair("order", order);
    serializer.append_pair("offset", &offset.to_string());
    serializer.append_pair("limit", &limit.to_string());
    serializer.append_pair("total", "true");
    serializer.finish()
}

pub fn search_by_request_body(kind: SearchKind, keyword: &str, limit: u32, offset: u32) -> String {
    let mut serializer = url::form_urlencoded::Serializer::new(String::new());
    serializer.append_pair("s", keyword);
    serializer.append_pair("type", kind.search_type());
    serializer.append_pair("limit", &limit.to_string());
    serializer.append_pair("offset", &offset.to_string());
    serializer.finish()
}

/// 搜索建议：实测参数名是 `s`（不是 `keyword`），GET 可用。
pub fn search_suggest_request_path(keyword: &str) -> String {
    let mut serializer = url::form_urlencoded::Serializer::new(String::new());
    serializer.append_pair("s", keyword);
    serializer.append_pair("type", "1");
    serializer.append_pair("limit", "10");
    format!("/api/search/suggest/keyword?{}", serializer.finish())
}

pub fn artist_request_path(id: i64) -> String {
    format!("/api/v1/artist/{id}")
}

pub fn artist_albums_request_path(id: i64) -> String {
    format!("/api/artist/albums/{id}")
}

pub fn artist_albums_request_body(offset: u32, limit: u32) -> String {
    format!("offset={offset}&limit={limit}")
}

pub fn album_request_path(id: i64) -> String {
    format!("/api/v1/album/{id}")
}

/// 歌曲评论：真实 threadId 是 `R_SO_4_{id}`（`A_SOLO_` 会返回 400）。
pub fn comments_request_path(id: i64, limit: u32, offset: u32) -> String {
    format!("/api/v1/resource/comments/R_SO_4_{id}?limit={limit}&offset={offset}")
}

/// 逐行歌词：带 `yv=1` 才返回逐字歌词 `yrc`，且必须是 GET `/api/song/lyric`
///（POST `/api/song/lyric/v1` 返回的是 JSON 逐字格式，与约定的括号格式不同）。
pub fn lyric_lines_request_path(id: i64) -> String {
    format!("/api/song/lyric?id={id}&lv=1&tv=1&yv=1")
}

//------------------------------------------------------------------------------
// 歌曲映射

fn artists_from_item(item: &Value) -> Vec<Value> {
    let mut artists = Vec::new();
    for key in ["ar", "artists", "artist"] {
        let Some(entries) = item.get(key).and_then(Value::as_array) else {
            continue;
        };
        let mut parsed = Vec::new();
        for entry in entries {
            match entry {
                Value::Object(_) => {
                    let id = j_i64(entry.get("id")).unwrap_or(0).max(0);
                    let name = j_str(entry.get("name"));
                    if id > 0 || !name.is_empty() {
                        parsed.push(json!({ "id": id, "name": name }));
                    }
                }
                Value::String(name) => {
                    let name = name.trim();
                    if !name.is_empty() {
                        parsed.push(json!({ "id": 0, "name": name }));
                    }
                }
                _ => {}
            }
        }
        if !parsed.is_empty() {
            artists = parsed;
            break;
        }
    }
    // 约定的歌曲结构要求歌手至少一项；缺失时给占位，界面侧会按 id/name 过滤掉。
    if artists.is_empty() {
        artists.push(json!({ "id": 0, "name": "" }));
    }
    artists
}

/// 专辑信息 + 封面地址。兼容新字段 `al` 和旧字段 `album`。
fn album_from_item(item: &Value) -> (i64, String, String) {
    let mut id = 0;
    let mut name = String::new();
    let mut cover = String::new();
    for key in ["al", "album"] {
        match item.get(key) {
            Some(Value::Object(map)) => {
                if id == 0 {
                    id = j_i64(map.get("id")).unwrap_or(0).max(0);
                }
                if name.is_empty() {
                    name = j_str(map.get("name"));
                }
                if cover.is_empty() {
                    cover = non_empty_str(map.get("picUrl"))
                        .or_else(|| non_empty_str(map.get("coverImgUrl")))
                        .unwrap_or_default();
                }
            }
            Some(Value::String(text)) if name.is_empty() => name = text.trim().to_string(),
            _ => {}
        }
    }
    if cover.is_empty() {
        cover = non_empty_str(item.get("picUrl"))
            .or_else(|| non_empty_str(item.get("coverImgUrl")))
            .unwrap_or_default();
    }
    (id, name, cover)
}

/// 把任意一种歌曲对象（新形状 `ar/al/dt`、旧形状 `artists/album/duration`、
/// 搜索 / 新歌 / 私人 FM 的混合字段）映射成约定的 `NeteaseTrack`。
pub fn track_from_item(item: &Value) -> Value {
    let id = j_i64(item.get("id")).unwrap_or(0).max(0);
    let name = j_str(item.get("name"));
    let alias = string_list_from_keys(item, &["alia", "alias", "tns", "transNames"]);
    let artists = artists_from_item(item);
    let (album_id, album_name, cover) = album_from_item(item);
    let duration_ms = first_u64(item, &["dt", "duration", "durationMs"])
        .filter(|value| *value > 0)
        .unwrap_or(0);
    let fee = j_i64(item.get("fee"))
        .or_else(|| j_i64(item.pointer("/privilege/fee")))
        .unwrap_or(-1);
    let mv_id = first_i64(item, &["mv", "mvid", "mvId"]).unwrap_or(0).max(0);
    let pop = first_i64(item, &["pop", "popularity", "score"])
        .unwrap_or(0)
        .clamp(0, 100);
    json!({
        "id": id,
        "name": name,
        "alias": alias,
        "artists": artists,
        "album": { "id": album_id, "name": album_name },
        "cover": cover,
        "durationMs": duration_ms,
        "fee": fee,
        "mvId": mv_id,
        "pop": pop,
    })
}

pub fn tracks_from_values(items: &[Value]) -> Vec<Value> {
    items.iter().map(track_from_item).collect()
}

/// 按给定 id 顺序输出歌曲：查不到的 id 不出现（用于歌曲详情、歌单首批详情）。
pub fn ordered_tracks(songs: &[Value], ids: &[i64]) -> Vec<Value> {
    let mut by_id: HashMap<i64, Value> = HashMap::new();
    for song in songs {
        let track = track_from_item(song);
        let id = track.get("id").and_then(Value::as_i64).unwrap_or(0);
        if id > 0 {
            by_id.entry(id).or_insert(track);
        }
    }
    ids.iter().filter_map(|id| by_id.get(id).cloned()).collect()
}

/// `ids` 里还没出现在 `songs` 中的 id（保持顺序、去重），用来补请求详情。
pub fn missing_track_ids(songs: &[Value], ids: &[i64]) -> Vec<i64> {
    let existing: HashSet<i64> = songs
        .iter()
        .filter_map(|song| j_i64(song.get("id")))
        .filter(|id| *id > 0)
        .collect();
    let mut seen = HashSet::new();
    ids.iter()
        .copied()
        .filter(|id| *id > 0 && !existing.contains(id) && seen.insert(*id))
        .collect()
}

/// 从条目数组里取正数 id（去重、保持顺序），私人 FM 用。
pub fn item_ids(items: &[Value]) -> Vec<i64> {
    let mut seen = HashSet::new();
    let mut ids = Vec::new();
    for item in items {
        if let Some(id) = j_i64(item.get("id")).filter(|id| *id > 0) {
            if seen.insert(id) {
                ids.push(id);
            }
        }
    }
    ids
}

//------------------------------------------------------------------------------
// 歌单 / 专辑 / 歌手 / 排行榜 / 评论映射

pub fn playlist_card_from_item(item: &Value) -> Value {
    let cover = non_empty_str(item.get("coverImgUrl"))
        .or_else(|| non_empty_str(item.get("picUrl")))
        .or_else(|| non_empty_str(item.get("cover")))
        .unwrap_or_default();
    json!({
        "id": j_i64(item.get("id")).unwrap_or(0).max(0),
        "name": j_str(item.get("name")),
        "cover": cover,
        "trackCount": j_u64(item.get("trackCount")).unwrap_or(0),
        "playCount": j_u64(item.get("playCount")).unwrap_or(0),
        "creatorName": j_str(item.pointer("/creator/nickname")),
    })
}

fn album_artist(item: &Value) -> Value {
    if let Some(artist) = item.get("artist").filter(|value| value.is_object()) {
        return id_name_object(Some(artist));
    }
    for key in ["artists", "ar"] {
        if let Some(first) = item
            .get(key)
            .and_then(Value::as_array)
            .and_then(|entries| entries.first())
        {
            if first.is_object() {
                return id_name_object(Some(first));
            }
        }
    }
    id_name_object(None)
}

pub fn album_card_from_item(item: &Value) -> Value {
    let cover = non_empty_str(item.get("picUrl"))
        .or_else(|| non_empty_str(item.get("coverImgUrl")))
        .or_else(|| non_empty_str(item.get("cover")))
        .unwrap_or_default();
    let song_count = first_u64(item, &["size", "songCount", "trackCount"]).unwrap_or(0);
    json!({
        "id": j_i64(item.get("id")).unwrap_or(0).max(0),
        "name": j_str(item.get("name")),
        "cover": cover,
        "artist": album_artist(item),
        "publishTime": j_i64(item.get("publishTime")).unwrap_or(0).max(0),
        "songCount": song_count,
    })
}

pub fn artist_card_from_item(item: &Value) -> Value {
    json!({
        "id": j_i64(item.get("id")).unwrap_or(0).max(0),
        "name": j_str(item.get("name")),
        "cover": non_empty_str(item.get("picUrl"))
            .or_else(|| non_empty_str(item.get("cover")))
            .unwrap_or_default(),
        "albumCount": first_u64(item, &["albumSize", "albumCount"]).unwrap_or(0),
        "mvCount": first_u64(item, &["mvSize", "mvCount"]).unwrap_or(0),
        "alias": string_list_from_keys(item, &["alias", "alia"]),
    })
}

pub fn toplist_card_from_item(item: &Value) -> Value {
    json!({
        "id": j_i64(item.get("id")).unwrap_or(0).max(0),
        "name": j_str(item.get("name")),
        "cover": non_empty_str(item.get("coverImgUrl"))
            .or_else(|| non_empty_str(item.get("cover")))
            .unwrap_or_default(),
        "updateFrequency": j_str(item.get("updateFrequency")),
        "description": j_str(item.get("description")),
    })
}

pub fn comment_from_item(item: &Value) -> Value {
    let id = first_i64(item, &["commentId", "id"]).unwrap_or(0).max(0);
    let user = item.get("user");
    json!({
        "id": id,
        "content": item.get("content").and_then(Value::as_str).unwrap_or(""),
        "time": j_i64(item.get("time")).unwrap_or(0).max(0),
        "likedCount": j_i64(item.get("likedCount")).unwrap_or(0).max(0),
        "user": {
            "id": first_i64(user.unwrap_or(&Value::Null), &["userId", "id"]).unwrap_or(0).max(0),
            "nickname": j_str(user.and_then(|value| value.get("nickname"))),
            "avatar": non_empty_str(user.and_then(|value| value.get("avatarUrl")))
                .or_else(|| non_empty_str(user.and_then(|value| value.get("avatar"))))
                .unwrap_or_default(),
        },
    })
}

/// `/api/playlist/tags`：`categories` 是 `{ "0": "语种", ... }` 映射，`tags` 里
/// `hot == true` 的是热门分类（按接口返回顺序）。
pub fn playlist_categories_from_response(json: &Value) -> Value {
    let mut categories: Vec<(i64, String)> = json
        .get("categories")
        .and_then(Value::as_object)
        .map(|map| {
            map.iter()
                .filter_map(|(key, value)| {
                    let id = key.trim().parse::<i64>().ok()?;
                    let name = j_str(Some(value));
                    (!name.is_empty()).then_some((id, name))
                })
                .collect()
        })
        .unwrap_or_default();
    categories.sort_by_key(|(id, _)| *id);
    let categories: Vec<Value> = categories
        .into_iter()
        .map(|(id, name)| json!({ "id": id, "name": name }))
        .collect();

    let mut hot = Vec::new();
    for tag in j_array(json.get("tags")) {
        let is_hot = tag.get("hot").and_then(Value::as_bool).unwrap_or(false);
        if is_hot {
            push_unique(&mut hot, j_str(tag.get("name")));
        }
    }
    json!({ "categories": categories, "hot": hot })
}

/// 歌单的全部歌曲 id（按歌单顺序；`trackIds` 缺失时退回 `tracks`）。
pub fn playlist_track_ids(playlist: &Value) -> Vec<i64> {
    let mut ids = Vec::new();
    for entry in j_array(playlist.get("trackIds")) {
        let id = match entry {
            Value::Object(_) => j_i64(entry.get("id")),
            _ => j_i64(Some(entry)),
        };
        if let Some(id) = id.filter(|id| *id > 0) {
            ids.push(id);
        }
    }
    if ids.is_empty() {
        for track in j_array(playlist.get("tracks")) {
            if let Some(id) = j_i64(track.get("id")).filter(|id| *id > 0) {
                ids.push(id);
            }
        }
    }
    ids
}

/// 歌单头部信息（不含 `tracks` 详情，由调用方按 `trackIds` 补齐后填入）。
pub fn playlist_info_from_playlist(playlist: &Value) -> Value {
    let track_ids = playlist_track_ids(playlist);
    let declared_track_count = j_u64(playlist.get("trackCount"))
        .filter(|count| *count > 0)
        .unwrap_or(track_ids.len() as u64);
    let creator_id = j_i64(playlist.pointer("/creator/userId"))
        .or_else(|| j_i64(playlist.pointer("/creator/id")))
        .unwrap_or(0)
        .max(0);
    json!({
        "id": j_i64(playlist.get("id")).unwrap_or(0).max(0),
        "name": j_str(playlist.get("name")),
        "cover": non_empty_str(playlist.get("coverImgUrl"))
            .or_else(|| non_empty_str(playlist.get("cover")))
            .unwrap_or_default(),
        "description": j_str(playlist.get("description")),
        "creator": {
            "id": creator_id,
            "nickname": j_str(playlist.pointer("/creator/nickname")),
        },
        "tags": string_list_from_value(playlist.get("tags")),
        "trackCount": declared_track_count,
        "playCount": j_u64(playlist.get("playCount")).unwrap_or(0),
        "subscribedCount": j_u64(playlist.get("subscribedCount")).unwrap_or(0),
        "shareCount": j_u64(playlist.get("shareCount")).unwrap_or(0),
        "trackIds": track_ids,
        "tracks": [],
    })
}

/// `/api/v1/artist/{id}` 的 `artist` + `hotSongs`；没有 `artist` 返回 None。
pub fn artist_info_from_response(json: &Value) -> Option<Value> {
    let artist = json.get("artist").filter(|value| value.is_object())?;
    let track_count = first_u64(artist, &["musicSize", "trackCount"]).unwrap_or(0);
    Some(json!({
        "id": j_i64(artist.get("id")).unwrap_or(0).max(0),
        "name": j_str(artist.get("name")),
        "cover": non_empty_str(artist.get("picUrl"))
            .or_else(|| non_empty_str(artist.get("cover")))
            .unwrap_or_default(),
        "briefDesc": j_str(artist.get("briefDesc")),
        "alias": string_list_from_keys(artist, &["alias", "alia"]),
        "trackCount": track_count,
        "hotTracks": tracks_from_values(j_array(json.get("hotSongs"))),
    }))
}

/// `/api/v1/album/{id}` 的 `album` + `songs`；没有 `album` 返回 None。
pub fn album_info_from_response(json: &Value) -> Option<Value> {
    let album = json.get("album").filter(|value| value.is_object())?;
    let mut songs = j_array(json.get("songs"));
    if songs.is_empty() {
        songs = j_array(album.get("songs"));
    }
    Some(json!({
        "id": j_i64(album.get("id")).unwrap_or(0).max(0),
        "name": j_str(album.get("name")),
        "cover": non_empty_str(album.get("picUrl"))
            .or_else(|| non_empty_str(album.get("cover")))
            .unwrap_or_default(),
        "artist": album_artist(album),
        "publishTime": j_i64(album.get("publishTime")).unwrap_or(0).max(0),
        "company": j_str(album.get("company")),
        "description": j_str(album.get("description")),
        "tracks": tracks_from_values(songs),
    }))
}

/// `/api/search/get` 的按类型结果（`result.songs/playlists/artists/albums`）。
pub fn search_by_from_response(kind: SearchKind, json: &Value, offset: u32) -> Value {
    let result = json
        .get("result")
        .filter(|value| value.is_object())
        .unwrap_or(json);
    let (items_key, total_key) = match kind {
        SearchKind::Track => ("songs", "songCount"),
        SearchKind::Playlist => ("playlists", "playlistCount"),
        SearchKind::Artist => ("artists", "artistCount"),
        SearchKind::Album => ("albums", "albumCount"),
    };
    let raw_items = j_array(result.get(items_key));
    let items: Vec<Value> = match kind {
        SearchKind::Track => tracks_from_values(raw_items),
        SearchKind::Playlist => raw_items.iter().map(playlist_card_from_item).collect(),
        SearchKind::Artist => raw_items.iter().map(artist_card_from_item).collect(),
        SearchKind::Album => raw_items.iter().map(album_card_from_item).collect(),
    };
    let total = j_u64(result.get(total_key)).unwrap_or(items.len() as u64);
    let has_more = result.get("hasMore").and_then(Value::as_bool);
    let more = has_more.unwrap_or((offset as u64 + items.len() as u64) < total);
    json!({ "items": items, "total": total, "more": more })
}

/// 搜索建议：真实字段是 `result.allMatch[]`（同时兼容 `allMatches`）。
pub fn search_suggestions_from_response(json: &Value) -> Vec<String> {
    let result = json
        .get("result")
        .filter(|value| value.is_object())
        .unwrap_or(json);
    let list = result
        .get("allMatch")
        .and_then(Value::as_array)
        .or_else(|| result.get("allMatches").and_then(Value::as_array));
    let mut suggestions = Vec::new();
    for entry in list.map(Vec::as_slice).unwrap_or(&[]) {
        push_unique(&mut suggestions, j_str(entry.get("keyword")));
    }
    suggestions
}

//------------------------------------------------------------------------------
// 播放地址

fn free_trial_ms(info: Option<&Value>) -> Option<(i64, i64)> {
    // `freeTrialInfo` 为 null / 缺失时不是试听；存在（对象）就按试听处理。
    let map = info?.as_object()?;
    let start = trial_bound_ms(map.get("startMs"), map.get("start"));
    let end = trial_bound_ms(map.get("endMs"), map.get("end"));
    Some((start, end))
}

fn trial_bound_ms(ms_value: Option<&Value>, seconds_value: Option<&Value>) -> i64 {
    if let Some(ms) = j_i64(ms_value) {
        return ms.max(0);
    }
    match j_i64(seconds_value) {
        // 网易云的 freeTrialInfo 用秒（例如 { start: 0, end: 30 }）；异常大值按毫秒兜底。
        Some(value) if value >= 100_000 => value.max(0),
        Some(value) => value.max(0) * 1000,
        None => 0,
    }
}

/// 单条播放地址是否可用：`code == 200` 且有非空 `url`（试听片段也算可用）。
pub fn song_url_item_usable(item: &Value) -> bool {
    j_i64(item.get("code")) == Some(200) && non_empty_str(item.get("url")).is_some()
}

/// 响应顶层的 `msg` / `message`（拿不到播放地址时的说明）。
pub fn response_message(json: &Value) -> Option<String> {
    non_empty_str(json.get("msg")).or_else(|| non_empty_str(json.get("message")))
}

/// 按约定构造 `netease__song_url` 的返回项。
///
/// `item` 是最后一次尝试的 `data[0]`；`fallback_fee` 是歌曲详情里的 fee
///（播放地址响应里没有 fee 时用来判断 vip / copyright）。
pub fn song_url_result(
    item: Option<&Value>,
    requested_id: i64,
    fallback_fee: Option<i64>,
    message_fallback: Option<&str>,
) -> Value {
    let id = item
        .and_then(|value| j_i64(value.get("id")))
        .filter(|value| *value > 0)
        .unwrap_or(requested_id);
    let url = item
        .map(|value| j_str(value.get("url")))
        .unwrap_or_default();
    let br = item.and_then(|value| j_u64(value.get("br"))).unwrap_or(0);
    let level = item
        .map(|value| j_str(value.get("level")))
        .unwrap_or_default();
    let kind = item
        .map(|value| j_str(value.get("type")))
        .unwrap_or_default();
    let size = item.and_then(|value| j_u64(value.get("size"))).unwrap_or(0);
    let code = item.and_then(|value| j_i64(value.get("code"))).unwrap_or(0);
    let usable = item.is_some_and(song_url_item_usable);

    if usable {
        let trial = item.and_then(|value| free_trial_ms(value.get("freeTrialInfo")));
        let (reason, free_trial) = match trial {
            Some((start_ms, end_ms)) => ("trial", json!({ "startMs": start_ms, "endMs": end_ms })),
            None => ("ok", Value::Null),
        };
        return json!({
            "id": id,
            "url": url,
            "br": br,
            "level": level,
            "type": kind,
            "size": size,
            "code": code,
            "reason": reason,
            "freeTrial": free_trial,
            "message": Value::Null,
        });
    }

    let fee = item
        .and_then(|value| j_i64(value.get("fee")))
        .or(fallback_fee);
    let reason = match fee {
        Some(1) | Some(4) => "vip",
        // 约定里 fee = -1 表示未知，不当作「有版权但拿不到」。
        Some(value) if value >= 0 => "copyright",
        _ => "unknown",
    };
    let message = item
        .map(|value| response_message(value))
        .flatten()
        .or_else(|| {
            message_fallback
                .map(str::trim)
                .filter(|text| !text.is_empty())
                .map(ToOwned::to_owned)
        });
    json!({
        "id": id,
        "url": url,
        "br": br,
        "level": level,
        "type": kind,
        "size": size,
        "code": code,
        "reason": reason,
        "freeTrial": Value::Null,
        "message": message,
    })
}

/// 从歌曲详情响应里取指定歌曲的 fee（播放地址拿不到时判断原因用）。
pub fn track_fee_from_detail(json: &Value, id: i64) -> Option<i64> {
    let songs = j_array(json.get("songs"));
    let song = songs
        .iter()
        .find(|song| j_i64(song.get("id")) == Some(id))
        .or_else(|| songs.first())?;
    j_i64(song.get("fee")).or_else(|| j_i64(song.pointer("/privilege/fee")))
}

//------------------------------------------------------------------------------
// 歌词解析（LRC + 翻译 + 逐字 yrc）

#[derive(Debug, Clone, PartialEq, Eq)]
struct LrcLine {
    time_ms: i64,
    text: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct YrcWord {
    start_ms: i64,
    duration_ms: i64,
    text: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct YrcLine {
    start_ms: i64,
    text: String,
    words: Vec<YrcWord>,
}

/// 逐字歌词与普通歌词行的时间可能差几百毫秒到一两秒，按文字匹配后限制最大偏差。
const YRC_MATCH_MAX_DIFF_MS: i64 = 10_000;
/// 翻译行与原文行时间通常完全一致，给一点容差。
const TRANSLATION_MATCH_TOLERANCE_MS: i64 = 150;

fn parse_lrc_timestamp(tag: &str) -> Option<i64> {
    let tag = tag.trim();
    let (minutes_text, rest) = tag.split_once(':')?;
    let minutes = minutes_text.trim().parse::<i64>().ok()?;
    if minutes < 0 {
        return None;
    }
    let (seconds_text, fraction_text) =
        match rest.find(|character| character == '.' || character == ':') {
            Some(index) => (&rest[..index], Some(&rest[index + 1..])),
            None => (rest, None),
        };
    let seconds = seconds_text.trim().parse::<i64>().ok()?;
    if seconds < 0 {
        return None;
    }
    let fraction_ms = match fraction_text {
        Some(fraction) => {
            let fraction = fraction.trim();
            if fraction.is_empty() || !fraction.chars().all(|character| character.is_ascii_digit())
            {
                return None;
            }
            let mut digits = fraction.chars().take(3).collect::<String>();
            while digits.len() < 3 {
                digits.push('0');
            }
            digits.parse::<i64>().ok()?
        }
        None => 0,
    };
    Some(minutes * 60_000 + seconds * 1_000 + fraction_ms)
}

/// 解析 LRC：支持一行多个时间标签、`[mm:ss.xxx]` / `[mm:ss]`、跳过元数据与空行。
fn parse_lrc(text: &str) -> Vec<LrcLine> {
    let mut lines = Vec::new();
    for raw in text.lines() {
        let mut rest = raw
            .trim_start_matches('\u{feff}')
            .trim_end_matches('\r')
            .trim_start();
        let mut times = Vec::new();
        loop {
            let Some(after_open) = rest.strip_prefix('[') else {
                break;
            };
            let Some(close) = after_open.find(']') else {
                break;
            };
            let Some(time_ms) = parse_lrc_timestamp(&after_open[..close]) else {
                // 元数据标签（[ar:...] 等）：整行忽略；已有时间标签时停止解析。
                if times.is_empty() {
                    rest = "";
                }
                break;
            };
            times.push(time_ms);
            rest = &after_open[close + 1..];
        }
        if times.is_empty() {
            continue;
        }
        let text = rest.trim();
        if text.is_empty() {
            continue;
        }
        for time_ms in times {
            lines.push(LrcLine {
                time_ms,
                text: text.to_string(),
            });
        }
    }
    lines
}

fn parse_yrc_pair(input: &str) -> Option<(i64, i64)> {
    let mut parts = input.split(',');
    let first = parts.next()?.trim().parse::<i64>().ok()?;
    let second = parts.next()?.trim().parse::<i64>().ok()?;
    Some((first, second))
}

/// 解析一个词段 `(起始毫秒,持续毫秒,标记)`，返回 (起始, 持续, 消耗字节数)。
fn parse_yrc_segment(input: &str) -> Option<(i64, i64, usize)> {
    let rest = input.strip_prefix('(')?;
    let close = rest.find(')')?;
    let inside = &rest[..close];
    let mut parts = inside.split(',');
    let start = parts.next()?.trim().parse::<i64>().ok()?;
    let duration = parts.next()?.trim().parse::<i64>().ok()?;
    // 第三段标记如果存在也必须是数字，避免把歌词正文里的 "(123,abc)" 当词段。
    if let Some(flag) = parts.next() {
        if flag.trim().parse::<i64>().is_err() {
            return None;
        }
    }
    if parts.next().is_some() {
        return None;
    }
    Some((start, duration, 1 + close + 1))
}

/// 解析 yrc 逐字歌词：每行 `[起始毫秒,持续毫秒](词起始,词持续,标记)字…歌词文字`。
fn parse_yrc(text: &str) -> Vec<YrcLine> {
    let mut lines = Vec::new();
    for raw in text.lines() {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        let Some(rest) = line.strip_prefix('[') else {
            continue;
        };
        let Some(close) = rest.find(']') else {
            continue;
        };
        let Some((start_ms, _duration_ms)) = parse_yrc_pair(&rest[..close]) else {
            continue;
        };
        let body = &rest[close + 1..];

        // 收集所有合法词段：(段在 body 里的起点, 词起点, 词时长, 文字起点)。
        let mut segments: Vec<(usize, i64, i64, usize)> = Vec::new();
        let mut cursor = 0usize;
        while cursor < body.len() {
            let Some(relative_open) = body[cursor..].find('(') else {
                break;
            };
            let open = cursor + relative_open;
            let Some((word_start, word_duration, consumed)) = parse_yrc_segment(&body[open..])
            else {
                cursor = open + 1;
                continue;
            };
            segments.push((open, word_start, word_duration, open + consumed));
            cursor = open + consumed;
        }

        if segments.is_empty() {
            let text = body.trim();
            if !text.is_empty() {
                lines.push(YrcLine {
                    start_ms,
                    text: text.to_string(),
                    words: Vec::new(),
                });
            }
            continue;
        }

        let mut words = Vec::new();
        let mut line_text = String::new();
        for (index, (_, word_start, word_duration, text_start)) in segments.iter().enumerate() {
            let text_end = segments
                .get(index + 1)
                .map(|(open, ..)| *open)
                .unwrap_or(body.len());
            if *text_start > text_end || *text_start > body.len() {
                continue;
            }
            let word_text = &body[*text_start..text_end];
            line_text.push_str(word_text);
            if !word_text.is_empty() {
                words.push(YrcWord {
                    start_ms: *word_start,
                    duration_ms: *word_duration,
                    text: word_text.to_string(),
                });
            }
        }
        let trimmed = line_text.trim();
        if trimmed.is_empty() && words.is_empty() {
            continue;
        }
        lines.push(YrcLine {
            start_ms,
            text: trimmed.to_string(),
            words,
        });
    }
    lines
}

fn normalize_for_match(text: &str) -> String {
    text.chars()
        .filter(|character| !character.is_whitespace())
        .collect()
}

/// 按文字找最接近的逐字歌词行（时间相差不超过阈值），命中后消费掉该行。
fn match_yrc_line(
    text: &str,
    time_ms: i64,
    yrc_lines: &[YrcLine],
    used: &mut [bool],
) -> Option<usize> {
    let target = normalize_for_match(text);
    if target.is_empty() {
        return None;
    }
    let mut best: Option<(usize, i64)> = None;
    for (index, line) in yrc_lines.iter().enumerate() {
        if used[index] || line.words.is_empty() {
            continue;
        }
        if normalize_for_match(&line.text) != target {
            continue;
        }
        let diff = (line.start_ms - time_ms).abs();
        if diff > YRC_MATCH_MAX_DIFF_MS {
            continue;
        }
        if best.map_or(true, |(_, best_diff)| diff < best_diff) {
            best = Some((index, diff));
        }
    }
    let (index, _) = best?;
    used[index] = true;
    Some(index)
}

fn take_translation(time_ms: i64, translations: &[LrcLine], used: &mut [bool]) -> String {
    if let Some(index) = (0..translations.len())
        .find(|index| !used[*index] && translations[*index].time_ms == time_ms)
    {
        used[index] = true;
        return translations[index].text.clone();
    }
    let mut best: Option<(usize, i64)> = None;
    for (index, translation) in translations.iter().enumerate() {
        if used[index] {
            continue;
        }
        let diff = (translation.time_ms - time_ms).abs();
        if diff <= TRANSLATION_MATCH_TOLERANCE_MS
            && best.map_or(true, |(_, best_diff)| diff < best_diff)
        {
            best = Some((index, diff));
        }
    }
    match best {
        Some((index, _)) => {
            used[index] = true;
            translations[index].text.clone()
        }
        None => String::new(),
    }
}

/// 把 `lrc`（逐行）、`tlyric`（翻译）、`yrc`（逐字）对齐成约定的 `lines[]`：
/// 原文行按 timeMs 升序；翻译按时间对齐；逐字按行文字匹配，没有则为 null。
pub fn lyric_lines_from_response(json: &Value) -> Value {
    let lrc_text = json
        .pointer("/lrc/lyric")
        .and_then(Value::as_str)
        .unwrap_or("");
    let tlyric_text = json
        .pointer("/tlyric/lyric")
        .and_then(Value::as_str)
        .unwrap_or("");
    let yrc_text = json
        .pointer("/yrc/lyric")
        .and_then(Value::as_str)
        .unwrap_or("");

    let lrc_lines = parse_lrc(lrc_text);
    let yrc_lines = parse_yrc(yrc_text);
    let translations = parse_lrc(tlyric_text);

    let drafts: Vec<(i64, String, Option<usize>)> = if !lrc_lines.is_empty() {
        let mut used = vec![false; yrc_lines.len()];
        lrc_lines
            .iter()
            .map(|line| {
                let yrc_index = match_yrc_line(&line.text, line.time_ms, &yrc_lines, &mut used);
                (line.time_ms, line.text.clone(), yrc_index)
            })
            .collect()
    } else {
        // 没有 LRC 原文时退回逐字歌词（JSON 格式的 yrc 解析不出来，会自然为空）。
        yrc_lines
            .iter()
            .enumerate()
            .map(|(index, line)| (line.start_ms, line.text.clone(), Some(index)))
            .collect()
    };

    let mut translation_used = vec![false; translations.len()];
    let mut lines: Vec<Value> = Vec::with_capacity(drafts.len());
    for (time_ms, text, yrc_index) in &drafts {
        let translation = take_translation(*time_ms, &translations, &mut translation_used);
        let words = yrc_index.and_then(|index| {
            let words = &yrc_lines[index].words;
            if words.is_empty() {
                None
            } else {
                Some(
                    words
                        .iter()
                        .map(|word| {
                            json!({
                                "startMs": word.start_ms,
                                "durationMs": word.duration_ms,
                                "text": word.text,
                            })
                        })
                        .collect::<Vec<_>>(),
                )
            }
        });
        lines.push(json!({
            "timeMs": time_ms,
            "text": text,
            "translation": translation,
            "words": match words {
                Some(words) => Value::Array(words),
                None => Value::Null,
            },
        }));
    }
    lines.sort_by_key(|line| line.get("timeMs").and_then(Value::as_i64).unwrap_or(0));
    json!({ "lines": lines })
}

//------------------------------------------------------------------------------
// 封面 data URL

/// 只允许 `*.music.126.net` 与 `*.music.163.com` 的 http(s) 地址。
pub fn is_allowed_cover_url(url: &str) -> bool {
    let Ok(parsed) = url::Url::parse(url.trim()) else {
        return false;
    };
    if !matches!(parsed.scheme(), "http" | "https") {
        return false;
    }
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let host = host.to_ascii_lowercase();
    host.ends_with(".music.126.net") || host.ends_with(".music.163.com")
}

pub fn normalize_cover_url(url: &str) -> Result<String, String> {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return Err("cover url is empty".to_string());
    }
    if !is_allowed_cover_url(trimmed) {
        return Err("cover url host is not allowed".to_string());
    }
    Ok(trimmed.to_string())
}

fn cover_mime(content_type: Option<&str>, bytes: &[u8]) -> Option<String> {
    if let Some(content_type) = content_type {
        let base = content_type
            .split(';')
            .next()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        if let Some((kind, subtype)) = base.split_once('/') {
            if kind == "image"
                && !subtype.is_empty()
                && subtype
                    .chars()
                    .all(|character| character.is_ascii_alphanumeric() || "+-.".contains(character))
            {
                return Some(base);
            }
        }
    }
    // 响应头不是图片类型时按文件头兜底。
    if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        return Some("image/png".to_string());
    }
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        return Some("image/jpeg".to_string());
    }
    if bytes.starts_with(b"GIF8") {
        return Some("image/gif".to_string());
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some("image/webp".to_string());
    }
    None
}

/// 把封面字节编码成 data URL：按响应的 Content-Type 判断类型，超过 512KB 报错。
pub fn cover_data_url(content_type: Option<&str>, bytes: &[u8]) -> Result<String, String> {
    if bytes.is_empty() {
        return Err("cover image is empty".to_string());
    }
    if bytes.len() > COVER_MAX_BYTES {
        return Err(format!(
            "cover image is too large ({} > {COVER_MAX_BYTES} bytes)",
            bytes.len()
        ));
    }
    let mime = cover_mime(content_type, bytes)
        .ok_or_else(|| "cover content type is not an image".to_string())?;
    Ok(format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn form_pairs(body: &str) -> Vec<(String, String)> {
        url::form_urlencoded::parse(body.as_bytes())
            .into_owned()
            .collect()
    }

    // ---- 参数校验 ----

    #[test]
    fn track_ids_validation_enforces_count_positive_and_dedupes() {
        assert_eq!(validate_track_ids(&[3, 1, 3, 2]).unwrap(), vec![3, 1, 2]);
        assert!(validate_track_ids(&[]).is_err());
        assert!(validate_track_ids(&[1, 0]).is_err());
        assert!(validate_track_ids(&[-5]).is_err());
        let too_many = vec![1i64; TRACK_DETAIL_MAX_IDS + 1];
        let error = validate_track_ids(&too_many).unwrap_err();
        assert!(error.contains("too many"));
        // 500 个 id 全部合法；重复 500 个也一样先看原始数量。
        let max = (1..=TRACK_DETAIL_MAX_IDS as i64).collect::<Vec<_>>();
        assert_eq!(
            validate_track_ids(&max).unwrap().len(),
            TRACK_DETAIL_MAX_IDS
        );
    }

    #[test]
    fn limit_clamping_pulls_values_into_range() {
        assert_eq!(clamp_limit(None, 10, 30), 10);
        assert_eq!(clamp_limit(Some(0), 10, 30), 1);
        assert_eq!(clamp_limit(Some(5), 10, 30), 5);
        assert_eq!(clamp_limit(Some(31), 10, 30), 30);
        assert_eq!(clamp_limit(Some(u32::MAX), 20, 100), 100);
        assert_eq!(clamp_required_limit(0, 50), 1);
        assert_eq!(clamp_required_limit(50, 50), 50);
        assert_eq!(clamp_required_limit(60, 50), 50);
    }

    #[test]
    fn area_normalization_maps_known_values_and_falls_back_to_all() {
        assert_eq!(normalize_area(None), "ALL");
        assert_eq!(normalize_area(Some("")), "ALL");
        assert_eq!(normalize_area(Some(" all ")), "ALL");
        assert_eq!(normalize_area(Some("zh")), "ZH");
        assert_eq!(normalize_area(Some("EA")), "EA");
        assert_eq!(normalize_area(Some("kr")), "KR");
        assert_eq!(normalize_area(Some("JP")), "JP");
        assert_eq!(normalize_area(Some("US")), "ALL");

        assert_eq!(new_songs_area_id(None), "0");
        assert_eq!(new_songs_area_id(Some("ALL")), "0");
        assert_eq!(new_songs_area_id(Some("ZH")), "7");
        assert_eq!(new_songs_area_id(Some("EA")), "96");
        assert_eq!(new_songs_area_id(Some("KR")), "16");
        assert_eq!(new_songs_area_id(Some("JP")), "8");
        assert_eq!(new_songs_area_id(Some("oops")), "0");
    }

    #[test]
    fn search_kind_accepts_only_the_four_contract_values() {
        assert_eq!(normalize_search_kind("track").unwrap(), SearchKind::Track);
        assert_eq!(
            normalize_search_kind(" Playlist ").unwrap(),
            SearchKind::Playlist
        );
        assert_eq!(normalize_search_kind("artist").unwrap(), SearchKind::Artist);
        assert_eq!(normalize_search_kind("ALBUM").unwrap(), SearchKind::Album);
        assert!(normalize_search_kind("song").is_err());
        assert!(normalize_search_kind("").is_err());
        assert!(normalize_search_kind("video").is_err());
        assert_eq!(SearchKind::Track.search_type(), "1");
        assert_eq!(SearchKind::Playlist.search_type(), "1000");
        assert_eq!(SearchKind::Artist.search_type(), "100");
        assert_eq!(SearchKind::Album.search_type(), "10");
    }

    #[test]
    fn playlist_order_only_recognizes_new() {
        assert_eq!(normalize_playlist_order(None), "hot");
        assert_eq!(normalize_playlist_order(Some("")), "hot");
        assert_eq!(normalize_playlist_order(Some("hot")), "hot");
        assert_eq!(normalize_playlist_order(Some("HOT")), "hot");
        assert_eq!(normalize_playlist_order(Some("new")), "new");
        assert_eq!(normalize_playlist_order(Some(" NEW ")), "new");
        assert_eq!(normalize_playlist_order(Some("weird")), "hot");
    }

    // ---- 请求构造 ----

    #[test]
    fn song_url_body_and_level_candidates_follow_contract() {
        assert_eq!(
            song_url_request_body(3462903358, "standard"),
            "ids=[3462903358]&level=standard&encodeType=mp3"
        );
        assert_eq!(
            song_url_request_body(7, "lossless"),
            "ids=[7]&level=lossless&encodeType=mp3"
        );
        assert_eq!(
            song_url_request_body(7, "bogus"),
            "ids=[7]&level=exhigh&encodeType=mp3"
        );
        assert_eq!(
            song_url_level_candidates("lossless"),
            vec!["lossless", "exhigh", "standard"]
        );
        assert_eq!(song_url_level_candidates(""), vec!["exhigh", "standard"]);
        assert_eq!(
            song_url_level_candidates("unknown"),
            vec!["exhigh", "standard"]
        );
        assert_eq!(
            song_url_level_candidates("standard"),
            vec!["standard", "exhigh"]
        );
        assert_eq!(
            song_url_level_candidates("hires"),
            vec!["hires", "exhigh", "standard"]
        );
    }

    #[test]
    fn request_bodies_and_paths_match_measured_endpoints() {
        assert_eq!(recommend_playlists_request_body(10), "limit=10");
        assert_eq!(
            new_albums_request_body("JP", 10, 50),
            "area=JP&offset=10&limit=50&total=true"
        );
        assert_eq!(new_songs_request_body("96", 20), "areaId=96&limit=20");
        assert_eq!(artist_request_path(6452), "/api/v1/artist/6452");
        assert_eq!(artist_albums_request_path(6452), "/api/artist/albums/6452");
        assert_eq!(artist_albums_request_body(0, 50), "offset=0&limit=50");
        assert_eq!(album_request_path(18905), "/api/v1/album/18905");
        assert_eq!(
            comments_request_path(3462903358, 20, 40),
            "/api/v1/resource/comments/R_SO_4_3462903358?limit=20&offset=40"
        );
        assert_eq!(
            lyric_lines_request_path(3462903358),
            "/api/song/lyric?id=3462903358&lv=1&tv=1&yv=1"
        );

        let pairs = form_pairs(&top_playlists_request_body("摇滚", "hot", 0, 30));
        assert_eq!(
            pairs,
            vec![
                ("cat".to_string(), "摇滚".to_string()),
                ("order".to_string(), "hot".to_string()),
                ("offset".to_string(), "0".to_string()),
                ("limit".to_string(), "30".to_string()),
                ("total".to_string(), "true".to_string()),
            ]
        );

        let pairs = form_pairs(&search_by_request_body(
            SearchKind::Playlist,
            "周杰伦 晴天",
            30,
            0,
        ));
        assert_eq!(
            pairs,
            vec![
                ("s".to_string(), "周杰伦 晴天".to_string()),
                ("type".to_string(), "1000".to_string()),
                ("limit".to_string(), "30".to_string()),
                ("offset".to_string(), "0".to_string()),
            ]
        );

        let path = search_suggest_request_path("周杰伦");
        let (base, query) = path.split_once('?').unwrap();
        assert_eq!(base, "/api/search/suggest/keyword");
        assert_eq!(
            form_pairs(query),
            vec![
                ("s".to_string(), "周杰伦".to_string()),
                ("type".to_string(), "1".to_string()),
                ("limit".to_string(), "10".to_string()),
            ]
        );
    }

    #[test]
    fn song_detail_batches_split_on_300_ids() {
        assert!(song_detail_batches(&[]).is_empty());
        assert_eq!(song_detail_batches(&[1, 2, 3]), vec![vec![1, 2, 3]]);
        let ids: Vec<i64> = (1..=650).collect();
        let batches = song_detail_batches(&ids);
        assert_eq!(batches.len(), 3);
        assert_eq!(batches[0].len(), 300);
        assert_eq!(batches[1].len(), 300);
        assert_eq!(batches[2].len(), 50);
        assert_eq!(batches[2][0], 601);
        assert_eq!(batches.iter().map(Vec::len).sum::<usize>(), 650);
    }

    // ---- 歌曲映射 ----

    #[test]
    fn track_mapping_handles_new_song_detail_shape() {
        // 真实响应片段（/api/v3/song/detail）。
        let item = json!({
            "id": 3462903358u64,
            "name": "成全",
            "ar": [{"id": 12641765, "name": "江辰", "tns": [], "alias": []}],
            "alia": [],
            "pop": 100,
            "fee": 8,
            "mv": 0,
            "al": {
                "id": 410612618,
                "name": "成全",
                "picUrl": "http://p1.music.126.net/KEyTobXu64eE_5XKe1Wtsw==/109951174306188045.jpg"
            },
            "dt": 220753
        });
        let track = track_from_item(&item);
        assert_eq!(track["id"], 3462903358i64);
        assert_eq!(track["name"], "成全");
        assert_eq!(track["alias"], json!([]));
        assert_eq!(track["artists"], json!([{"id": 12641765, "name": "江辰"}]));
        assert_eq!(track["album"], json!({"id": 410612618, "name": "成全"}));
        assert_eq!(
            track["cover"],
            "http://p1.music.126.net/KEyTobXu64eE_5XKe1Wtsw==/109951174306188045.jpg"
        );
        assert_eq!(track["durationMs"], 220753);
        assert_eq!(track["fee"], 8);
        assert_eq!(track["mvId"], 0);
        assert_eq!(track["pop"], 100);
    }

    #[test]
    fn track_mapping_handles_legacy_playlist_and_new_song_shapes() {
        // 旧歌单接口（/api/playlist/detail）字段：artists / album / duration / mvid。
        let legacy = json!({
            "name": "落幕曲",
            "id": 3462645337u64,
            "alias": [],
            "fee": 8,
            "duration": 129917,
            "mvid": 0,
            "popularity": 100,
            "artists": [{"name": "银河小鱼", "id": 122228398}],
            "album": {
                "name": "落幕曲",
                "id": 410478079,
                "picUrl": "http://p1.music.126.net/jxBitavrS48Vgwb84DcS2g==/109951174303020075.jpg"
            }
        });
        let track = track_from_item(&legacy);
        assert_eq!(track["id"], 3462645337i64);
        assert_eq!(
            track["artists"],
            json!([{"id": 122228398, "name": "银河小鱼"}])
        );
        assert_eq!(track["album"], json!({"id": 410478079, "name": "落幕曲"}));
        assert_eq!(track["durationMs"], 129917);
        assert_eq!(track["fee"], 8);
        assert_eq!(track["mvId"], 0);
        assert_eq!(track["pop"], 100);
        assert!(track["cover"].as_str().unwrap().contains("music.126.net"));

        // 搜索歌曲的形状：alias 数组、album 没有 picUrl、没有 popularity。
        let search = json!({
            "id": 509781655,
            "name": "想你就写信 (Live)",
            "alias": ["Another Alias"],
            "fee": 1,
            "duration": 238698,
            "mvid": 0,
            "artists": [{"id": 1, "name": "歌手A"}, {"id": 2, "name": "歌手B"}],
            "album": {"id": 3, "name": "专辑", "publishTime": 1, "size": 1}
        });
        let track = track_from_item(&search);
        assert_eq!(track["alias"], json!(["Another Alias"]));
        assert_eq!(track["cover"], "");
        assert_eq!(track["durationMs"], 238698);
        assert_eq!(track["fee"], 1);
        assert_eq!(track["pop"], 0);
        assert_eq!(track["mvId"], 0);
        assert_eq!(
            track["artists"],
            json!([{"id": 1, "name": "歌手A"}, {"id": 2, "name": "歌手B"}])
        );
    }

    #[test]
    fn track_mapping_collects_aliases_and_translated_names() {
        let item = json!({
            "id": 1,
            "name": "Song",
            "alia": ["别名", " alias "],
            "alias": ["别名", "Alias"],
            "tns": ["TranslatedTitle"],
            "al": {"id": 2, "name": "Album", "picUrl": ""},
            "ar": [{"id": 3, "name": "Artist"}],
            "dt": 1000,
            "fee": null,
            "privilege": {"fee": 0},
            "mv": 186025,
            "pop": 120
        });
        let track = track_from_item(&item);
        assert_eq!(
            track["alias"],
            json!(["别名", "alias", "Alias", "TranslatedTitle"])
        );
        assert_eq!(track["fee"], 0);
        assert_eq!(track["mvId"], 186025);
        assert_eq!(track["pop"], 100);
    }

    #[test]
    fn track_mapping_is_defensive_with_missing_or_wrong_types() {
        let track = track_from_item(&json!({}));
        assert_eq!(
            track,
            json!({
                "id": 0,
                "name": "",
                "alias": [],
                "artists": [{"id": 0, "name": ""}],
                "album": {"id": 0, "name": ""},
                "cover": "",
                "durationMs": 0,
                "fee": -1,
                "mvId": 0,
                "pop": 0
            })
        );

        let weird = json!({
            "id": "123",
            "name": 5,
            "artists": "oops",
            "album": 42,
            "duration": "1000",
            "fee": "8",
            "pop": -5
        });
        let track = track_from_item(&weird);
        assert_eq!(track["id"], 123);
        assert_eq!(track["name"], "");
        assert_eq!(track["artists"], json!([{"id": 0, "name": ""}]));
        assert_eq!(track["album"], json!({"id": 0, "name": ""}));
        assert_eq!(track["durationMs"], 1000);
        assert_eq!(track["fee"], 8);
        assert_eq!(track["pop"], 0);
    }

    #[test]
    fn ordered_tracks_follow_requested_ids_and_skip_missing() {
        let songs = vec![
            json!({"id": 2, "name": "B", "artists": [{"id": 1, "name": "X"}], "album": {"id": 1, "name": "A"}}),
            json!({"id": 1, "name": "A", "artists": [{"id": 1, "name": "X"}], "album": {"id": 1, "name": "A"}}),
            json!({"id": 4, "name": "D"}),
        ];
        let ordered = ordered_tracks(&songs, &[1, 2, 3]);
        let ids: Vec<i64> = ordered
            .iter()
            .map(|track| track["id"].as_i64().unwrap())
            .collect();
        assert_eq!(ids, vec![1, 2]);
        assert_eq!(ordered[0]["name"], "A");
        assert_eq!(ordered[1]["name"], "B");

        let missing = missing_track_ids(&songs, &[1, 2, 3, 3, 4, 5]);
        assert_eq!(missing, vec![3, 5]);
        assert_eq!(item_ids(&songs), vec![2, 1, 4]);
    }

    // ---- 歌单 / 专辑 / 歌手 / 排行榜 / 评论 ----

    #[test]
    fn playlist_card_maps_list_search_and_recommend_shapes() {
        // /api/playlist/list 真实字段。
        let listed = json!({
            "id": 6671216522u64,
            "name": "捡钱的Penny祢的歌单",
            "coverImgUrl": "http://p2.music.126.net/WsW5v606UdMxVzSWYWCvSw==/109951166327265012.jpg",
            "trackCount": 197,
            "playCount": 1775038,
            "creator": {"userId": 69204198, "nickname": "捡钱的Penny祢"}
        });
        assert_eq!(
            playlist_card_from_item(&listed),
            json!({
                "id": 6671216522i64,
                "name": "捡钱的Penny祢的歌单",
                "cover": "http://p2.music.126.net/WsW5v606UdMxVzSWYWCvSw==/109951166327265012.jpg",
                "trackCount": 197,
                "playCount": 1775038,
                "creatorName": "捡钱的Penny祢"
            })
        );

        // /api/personalized/playlist 没有 creator，封面字段是 picUrl。
        let recommended = json!({
            "id": 2511560749u64,
            "name": "雾色男声电台 耳畔的温柔告白",
            "picUrl": "https://p1.music.126.net/SjwHffWuZT-BhTp4qfalhw==/109951173640482847.jpg",
            "playCount": 46952048,
            "trackCount": 180
        });
        let card = playlist_card_from_item(&recommended);
        assert_eq!(
            card["cover"],
            "https://p1.music.126.net/SjwHffWuZT-BhTp4qfalhw==/109951173640482847.jpg"
        );
        assert_eq!(card["creatorName"], "");

        let empty = playlist_card_from_item(&json!({}));
        assert_eq!(
            empty,
            json!({"id": 0, "name": "", "cover": "", "trackCount": 0, "playCount": 0, "creatorName": ""})
        );
    }

    #[test]
    fn album_card_maps_new_album_and_search_shapes() {
        // /api/album/new 真实字段。
        let new_album = json!({
            "name": "风华",
            "id": 414654350,
            "size": 1,
            "artist": {"name": "洛天依", "id": 59655434},
            "publishTime": 1798732800000i64,
            "picUrl": "https://p2.music.126.net/IN3QCX2aiXnQiTLD1gFQdg==/109951174429568438.jpg"
        });
        assert_eq!(
            album_card_from_item(&new_album),
            json!({
                "id": 414654350,
                "name": "风华",
                "cover": "https://p2.music.126.net/IN3QCX2aiXnQiTLD1gFQdg==/109951174429568438.jpg",
                "artist": {"id": 59655434, "name": "洛天依"},
                "publishTime": 1798732800000i64,
                "songCount": 1
            })
        );

        // 搜索专辑：artist 对象存在，albumCount 在顶层 albumCount。
        let search_album = json!({
            "name": "Partners 拍档",
            "id": 18909,
            "size": 13,
            "artist": {"name": "周杰伦", "id": 6452},
            "artists": [{"name": "周杰伦", "id": 6452}],
            "publishTime": 1019750400000i64,
            "picUrl": "http://p1.music.126.net/fRplesEuiaRKFFcwU7q45w==/109951171358444757.jpg"
        });
        let card = album_card_from_item(&search_album);
        assert_eq!(card["artist"], json!({"id": 6452, "name": "周杰伦"}));
        assert_eq!(card["songCount"], 13);
        assert_eq!(card["publishTime"], 1019750400000i64);

        // 只有 artists 数组时取第一位。
        let artists_only = json!({
            "id": 7,
            "name": "Album",
            "artists": [{"id": 9, "name": "歌手"}, {"id": 10, "name": "歌手2"}],
            "picUrl": "https://p1.music.126.net/a.jpg",
            "size": 2,
            "publishTime": 123
        });
        assert_eq!(
            album_card_from_item(&artists_only)["artist"],
            json!({"id": 9, "name": "歌手"})
        );

        assert_eq!(
            album_card_from_item(&json!({})),
            json!({
                "id": 0, "name": "", "cover": "",
                "artist": {"id": 0, "name": ""}, "publishTime": 0, "songCount": 0
            })
        );
    }

    #[test]
    fn artist_card_merges_alias_fields_without_duplicates() {
        let item = json!({
            "id": 6452,
            "name": "周杰伦",
            "picUrl": "https://p2.music.126.net/NWv6PtSBkyWZzqbJVzBr7g==/109951169164936450.jpg",
            "alias": ["Jay Chou", "周董"],
            "alia": ["Jay Chou", "周董"],
            "albumSize": 46,
            "mvSize": 9
        });
        assert_eq!(
            artist_card_from_item(&item),
            json!({
                "id": 6452,
                "name": "周杰伦",
                "cover": "https://p2.music.126.net/NWv6PtSBkyWZzqbJVzBr7g==/109951169164936450.jpg",
                "albumCount": 46,
                "mvCount": 9,
                "alias": ["Jay Chou", "周董"]
            })
        );
        assert_eq!(
            artist_card_from_item(&json!({})),
            json!({"id": 0, "name": "", "cover": "", "albumCount": 0, "mvCount": 0, "alias": []})
        );
    }

    #[test]
    fn toplist_card_maps_real_fields() {
        let item = json!({
            "id": 19723756,
            "name": "飙升榜",
            "coverImgUrl": "https://p2.music.126.net/rIi7Qzy2i2Y_1QD7cd0MYA==/109951170048506929.jpg",
            "updateFrequency": "刚刚更新",
            "description": "云音乐中每天热度上升最快的100首单曲，每日更新。",
            "trackCount": 100
        });
        assert_eq!(
            toplist_card_from_item(&item),
            json!({
                "id": 19723756,
                "name": "飙升榜",
                "cover": "https://p2.music.126.net/rIi7Qzy2i2Y_1QD7cd0MYA==/109951170048506929.jpg",
                "updateFrequency": "刚刚更新",
                "description": "云音乐中每天热度上升最快的100首单曲，每日更新。"
            })
        );
    }

    #[test]
    fn comment_mapping_reads_nested_user_and_comment_id() {
        let item = json!({
            "commentId": 9697963033u64,
            "content": "这个冬天好冷",
            "time": 1795190485875i64,
            "likedCount": 18594,
            "user": {
                "userId": 123456,
                "nickname": "小明",
                "avatarUrl": "http://p1.music.126.net/avatar.jpg"
            }
        });
        assert_eq!(
            comment_from_item(&item),
            json!({
                "id": 9697963033i64,
                "content": "这个冬天好冷",
                "time": 1795190485875i64,
                "likedCount": 18594,
                "user": {
                    "id": 123456,
                    "nickname": "小明",
                    "avatar": "http://p1.music.126.net/avatar.jpg"
                }
            })
        );

        let sparse = comment_from_item(&json!({"commentId": 1}));
        assert_eq!(sparse["content"], "");
        assert_eq!(
            sparse["user"],
            json!({"id": 0, "nickname": "", "avatar": ""})
        );
    }

    #[test]
    fn playlist_categories_read_categories_map_and_hot_tags() {
        // /api/playlist/tags 真实响应的裁剪。
        let json = json!({
            "categories": {"0": "语种", "1": "风格", "2": "场景"},
            "tags": [
                {"name": "华语", "hot": true, "category": 0, "type": 1},
                {"name": "欧美", "hot": false, "category": 0, "type": 1},
                {"name": "夜晚", "hot": true, "category": 2, "type": 1},
                {"name": "学习", "hot": true, "category": 2, "type": 1},
                {"name": "夜晚", "hot": true, "category": 2, "type": 1},
                {"name": "", "hot": true},
                {"name": "缺 hot 字段"}
            ]
        });
        assert_eq!(
            playlist_categories_from_response(&json),
            json!({
                "categories": [
                    {"id": 0, "name": "语种"},
                    {"id": 1, "name": "风格"},
                    {"id": 2, "name": "场景"}
                ],
                "hot": ["华语", "夜晚", "学习"]
            })
        );
        assert_eq!(
            playlist_categories_from_response(&json!({"code": 200})),
            json!({"categories": [], "hot": []})
        );
        // 分类 id 可能是乱序键，按数字排序。
        let unsorted = playlist_categories_from_response(&json!({
            "categories": {"10": "十", "2": "二", "1": "一"}
        }));
        assert_eq!(
            unsorted["categories"],
            json!([{"id": 1, "name": "一"}, {"id": 2, "name": "二"}, {"id": 10, "name": "十"}])
        );
    }

    #[test]
    fn playlist_info_and_track_ids_map_playlist_detail() {
        // /api/v6/playlist/detail 真实字段裁剪。
        let playlist = json!({
            "id": 19723756,
            "name": "飙升榜",
            "coverImgUrl": "https://p1.music.126.net/rIi7Qzy2i2Y_1QD7cd0MYA==/109951170048506929.jpg",
            "description": "云音乐中每天热度上升最快的100首单曲，每日更新。",
            "creator": {"userId": 1, "nickname": "网易云音乐"},
            "tags": ["榜单", "流行"],
            "trackCount": 100,
            "playCount": 6542381568u64,
            "subscribedCount": 4238122,
            "shareCount": 538,
            "trackIds": [{"id": 3462903358u64, "v": 4}, {"id": 186016, "v": 3}],
            "tracks": [{"id": 3462903358u64, "name": "成全"}]
        });
        assert_eq!(playlist_track_ids(&playlist), vec![3462903358, 186016]);
        let info = playlist_info_from_playlist(&playlist);
        assert_eq!(info["id"], 19723756);
        assert_eq!(info["name"], "飙升榜");
        assert_eq!(
            info["description"],
            "云音乐中每天热度上升最快的100首单曲，每日更新。"
        );
        assert_eq!(info["creator"], json!({"id": 1, "nickname": "网易云音乐"}));
        assert_eq!(info["tags"], json!(["榜单", "流行"]));
        assert_eq!(info["trackCount"], 100);
        assert_eq!(info["playCount"], 6542381568u64);
        assert_eq!(info["subscribedCount"], 4238122);
        assert_eq!(info["shareCount"], 538);
        assert_eq!(info["trackIds"], json!([3462903358i64, 186016]));
        assert_eq!(info["tracks"], json!([]));

        // trackIds 缺失时退回 tracks，trackCount 也随之为实际数量。
        let fallback = playlist_info_from_playlist(&json!({
            "id": 5,
            "name": "无 trackIds",
            "tracks": [{"id": 11}, {"id": 12}]
        }));
        assert_eq!(fallback["trackIds"], json!([11, 12]));
        assert_eq!(fallback["trackCount"], 2);
        // trackIds 里可能是纯数字。
        let numeric = playlist_track_ids(&json!({"trackIds": [7, 8]}));
        assert_eq!(numeric, vec![7, 8]);
    }

    #[test]
    fn artist_info_maps_artist_and_hot_songs() {
        let json = json!({
            "artist": {
                "id": 6452,
                "name": "周杰伦",
                "picUrl": "https://p1.music.126.net/NWv6PtSBkyWZzqbJVzBr7g==/109951169164936450.jpg",
                "briefDesc": "周杰伦（Jay Chou）……",
                "alias": ["Jay Chou", "周董"],
                "musicSize": 591,
                "albumSize": 49,
                "mvSize": 9
            },
            "hotSongs": [
                {
                    "id": 210049,
                    "name": "布拉格广场",
                    "ar": [{"id": 7219, "name": "蔡依林"}, {"id": 6452, "name": "周杰伦"}],
                    "al": {"id": 21349, "name": "看我72变", "picUrl": "https://p1.music.126.net/8D2Pd7EuvGboMyE2xWc47A==/109951172453712030.jpg"},
                    "alia": ["单元剧《上班女郎》主题曲"],
                    "dt": 294600,
                    "fee": 1,
                    "mv": 186025,
                    "pop": 100
                }
            ],
            "more": true,
            "code": 200
        });
        let info = artist_info_from_response(&json).unwrap();
        assert_eq!(info["id"], 6452);
        assert_eq!(info["name"], "周杰伦");
        assert_eq!(
            info["cover"],
            "https://p1.music.126.net/NWv6PtSBkyWZzqbJVzBr7g==/109951169164936450.jpg"
        );
        assert_eq!(info["briefDesc"], "周杰伦（Jay Chou）……");
        assert_eq!(info["alias"], json!(["Jay Chou", "周董"]));
        assert_eq!(info["trackCount"], 591);
        let hot = info["hotTracks"].as_array().unwrap();
        assert_eq!(hot.len(), 1);
        assert_eq!(hot[0]["id"], 210049);
        assert_eq!(hot[0]["name"], "布拉格广场");
        assert_eq!(hot[0]["durationMs"], 294600);
        assert_eq!(hot[0]["mvId"], 186025);
        assert_eq!(hot[0]["fee"], 1);
        assert_eq!(hot[0]["alias"], json!(["单元剧《上班女郎》主题曲"]));
        assert_eq!(
            hot[0]["artists"],
            json!([{"id": 7219, "name": "蔡依林"}, {"id": 6452, "name": "周杰伦"}])
        );

        assert!(artist_info_from_response(&json!({"code": 404})).is_none());
        assert!(artist_info_from_response(&json!({"artist": null})).is_none());
    }

    #[test]
    fn album_info_maps_album_and_songs() {
        let json = json!({
            "resourceState": true,
            "album": {
                "id": 18905,
                "name": "叶惠美",
                "picUrl": "https://p1.music.126.net/ZGffiDQZrGj5s_hnR1CNbg==/109951165566379710.jpg",
                "publishTime": 1059580800000i64,
                "company": "索尼音乐",
                "description": "2003年最被期待的专辑",
                "artist": {"id": 6452, "name": "周杰伦"},
                "artists": [{"id": 6452, "name": "周杰伦"}],
                "songs": []
            },
            "songs": [
                {
                    "id": 186014,
                    "name": "以父之名",
                    "ar": [{"id": 6452, "name": "周杰伦"}],
                    "al": {"id": 18905, "name": "叶惠美", "picUrl": "https://p1.music.126.net/ZGffiDQZrGj5s_hnR1CNbg==/109951165566379710.jpg"},
                    "alia": [],
                    "dt": 342000,
                    "mv": 154071,
                    "fee": 0,
                    "pop": 100
                }
            ],
            "code": 200
        });
        let info = album_info_from_response(&json).unwrap();
        assert_eq!(info["id"], 18905);
        assert_eq!(info["name"], "叶惠美");
        assert_eq!(
            info["cover"],
            "https://p1.music.126.net/ZGffiDQZrGj5s_hnR1CNbg==/109951165566379710.jpg"
        );
        assert_eq!(info["artist"], json!({"id": 6452, "name": "周杰伦"}));
        assert_eq!(info["publishTime"], 1059580800000i64);
        assert_eq!(info["company"], "索尼音乐");
        assert_eq!(info["description"], "2003年最被期待的专辑");
        let tracks = info["tracks"].as_array().unwrap();
        assert_eq!(tracks.len(), 1);
        assert_eq!(tracks[0]["id"], 186014);
        assert_eq!(tracks[0]["name"], "以父之名");
        assert_eq!(tracks[0]["mvId"], 154071);
        assert_eq!(tracks[0]["durationMs"], 342000);

        assert!(album_info_from_response(&json!({"code": 404})).is_none());
        assert!(album_info_from_response(&json!({"album": null})).is_none());
    }

    #[test]
    fn search_by_maps_each_kind_and_total_more() {
        let track_json = json!({
            "result": {
                "songs": [
                    {
                        "id": 509781655,
                        "name": "想你就写信 (Live)",
                        "alias": [],
                        "fee": 1,
                        "duration": 238698,
                        "mvid": 0,
                        "artists": [{"id": 1, "name": "歌手"}],
                        "album": {"id": 2, "name": "专辑"}
                    }
                ],
                "hasMore": true,
                "songCount": 275
            },
            "code": 200
        });
        let result = search_by_from_response(SearchKind::Track, &track_json, 0);
        assert_eq!(result["total"], 275);
        assert_eq!(result["more"], true);
        assert_eq!(result["items"].as_array().unwrap().len(), 1);
        assert_eq!(result["items"][0]["name"], "想你就写信 (Live)");

        let playlist_json = json!({
            "result": {
                "playlists": [{
                    "id": 6792103822u64,
                    "name": "周杰伦-Jay",
                    "coverImgUrl": "http://p1.music.126.net/x.jpg",
                    "trackCount": 146,
                    "playCount": 35771568,
                    "creator": {"nickname": "作者"}
                }],
                "hasMore": true,
                "playlistCount": 462
            }
        });
        let result = search_by_from_response(SearchKind::Playlist, &playlist_json, 0);
        assert_eq!(result["total"], 462);
        assert_eq!(result["more"], true);
        assert_eq!(
            result["items"][0],
            json!({
                "id": 6792103822i64,
                "name": "周杰伦-Jay",
                "cover": "http://p1.music.126.net/x.jpg",
                "trackCount": 146,
                "playCount": 35771568,
                "creatorName": "作者"
            })
        );

        let artist_json = json!({
            "result": {
                "artists": [{
                    "id": 6452,
                    "name": "周杰伦",
                    "picUrl": "https://p2.music.126.net/a.jpg",
                    "alias": ["Jay Chou"],
                    "alia": ["Jay Chou"],
                    "albumSize": 46,
                    "musicSize": 591,
                    "mvSize": 9
                }],
                "hasMore": true,
                "artistCount": 83
            }
        });
        let result = search_by_from_response(SearchKind::Artist, &artist_json, 0);
        assert_eq!(result["total"], 83);
        assert_eq!(result["items"][0]["albumCount"], 46);
        assert_eq!(result["items"][0]["mvCount"], 9);
        assert_eq!(result["items"][0]["alias"], json!(["Jay Chou"]));

        // 专辑搜索没有 hasMore，按 offset + 条数 < total 推算。
        let album_json = json!({
            "result": {
                "albums": [{
                    "id": 18909,
                    "name": "Partners 拍档",
                    "picUrl": "http://p1.music.126.net/b.jpg",
                    "publishTime": 1019750400000i64,
                    "size": 13,
                    "artist": {"id": 6452, "name": "周杰伦"}
                }],
                "albumCount": 592
            }
        });
        let result = search_by_from_response(SearchKind::Album, &album_json, 0);
        assert_eq!(result["total"], 592);
        assert_eq!(result["more"], true);
        assert_eq!(
            result["items"][0]["artist"],
            json!({"id": 6452, "name": "周杰伦"})
        );
        assert_eq!(result["items"][0]["songCount"], 13);

        let last_page = search_by_from_response(
            SearchKind::Album,
            &json!({
                "result": {"albums": [{"id": 1}], "albumCount": 1}
            }),
            0,
        );
        assert_eq!(last_page["more"], false);
    }

    #[test]
    fn search_suggestions_read_all_match_and_fallback_keys() {
        let json = json!({
            "result": {
                "allMatch": [
                    {"keyword": "周杰伦", "type": 1},
                    {"keyword": "周杰伦歌单", "type": 1},
                    {"keyword": " 周杰伦 ", "type": 1},
                    {"keyword": "", "type": 1},
                    {"keyword": "周杰伦枫", "type": 1}
                ]
            },
            "code": 200
        });
        assert_eq!(
            search_suggestions_from_response(&json),
            vec!["周杰伦", "周杰伦歌单", "周杰伦枫"]
        );
        let fallback = json!({"result": {"allMatches": [{"keyword": "成全"}]}});
        assert_eq!(search_suggestions_from_response(&fallback), vec!["成全"]);
        assert!(search_suggestions_from_response(&json!({"code": 400})).is_empty());
    }

    // ---- 播放地址 ----

    #[test]
    fn song_url_result_maps_success_response() {
        // /api/song/enhance/player/url/v1 真实响应片段。
        let item = json!({
            "id": 3462903358u64,
            "url": "http://m801.music.126.net/20261217223730/06801d4ca5691a224ea.mp3",
            "br": 128000,
            "size": 3533229,
            "code": 200,
            "type": "mp3",
            "fee": 8,
            "freeTrialInfo": null,
            "level": "standard",
            "message": null
        });
        assert!(song_url_item_usable(&item));
        assert_eq!(
            song_url_result(Some(&item), 3462903358, None, None),
            json!({
                "id": 3462903358i64,
                "url": "http://m801.music.126.net/20261217223730/06801d4ca5691a224ea.mp3",
                "br": 128000,
                "level": "standard",
                "type": "mp3",
                "size": 3533229,
                "code": 200,
                "reason": "ok",
                "freeTrial": null,
                "message": null
            })
        );
    }

    #[test]
    fn song_url_result_marks_trial_and_converts_seconds_to_ms() {
        let item = json!({
            "id": 42,
            "url": "http://m801.music.126.net/trial.mp3",
            "br": 128000,
            "size": 1000,
            "code": 200,
            "type": "mp3",
            "fee": 1,
            "level": "standard",
            "freeTrialInfo": {"start": 0, "end": 30},
            "message": "试听"
        });
        let result = song_url_result(Some(&item), 42, None, None);
        assert_eq!(result["reason"], "trial");
        assert_eq!(result["freeTrial"], json!({"startMs": 0, "endMs": 30000}));
        assert_eq!(result["url"], "http://m801.music.126.net/trial.mp3");
        assert_eq!(result["message"], Value::Null);

        // 已是毫秒的值不再放大。
        let ms_item = json!({
            "id": 43,
            "url": "http://m801.music.126.net/trial.mp3",
            "code": 200,
            "freeTrialInfo": {"startMs": 1000, "endMs": 60000}
        });
        assert_eq!(
            song_url_result(Some(&ms_item), 43, None, None)["freeTrial"],
            json!({"startMs": 1000, "endMs": 60000})
        );
    }

    #[test]
    fn song_url_result_classifies_failures_by_fee_and_message() {
        let vip_item = json!({
            "id": 42,
            "url": "",
            "br": 0,
            "size": 0,
            "code": 404,
            "fee": 4,
            "level": "lossless",
            "type": "flac",
            "msg": "无版权"
        });
        assert!(!song_url_item_usable(&vip_item));
        let result = song_url_result(Some(&vip_item), 42, None, None);
        assert_eq!(result["reason"], "vip");
        assert_eq!(result["code"], 404);
        assert_eq!(result["message"], "无版权");
        assert_eq!(result["freeTrial"], Value::Null);
        assert_eq!(result["level"], "lossless");

        // fee 1 也是 VIP；fee 8 归为版权；响应顶部 msg 作为兜底说明。
        let fee_one = song_url_result(Some(&json!({"code": 404, "fee": 1})), 1, None, Some("抱歉"));
        assert_eq!(fee_one["reason"], "vip");
        assert_eq!(fee_one["message"], "抱歉");

        let copyright = json!({
            "id": 7,
            "url": "",
            "code": 200,
            "fee": 8,
            "message": null
        });
        let result = song_url_result(Some(&copyright), 7, Some(1), Some("top msg"));
        assert_eq!(result["reason"], "copyright");
        assert_eq!(result["message"], "top msg");

        // 没有 item 且没有 fee：unknown。
        let unknown = song_url_result(None, 99, None, None);
        assert_eq!(unknown["id"], 99);
        assert_eq!(unknown["url"], "");
        assert_eq!(unknown["br"], 0);
        assert_eq!(unknown["level"], "");
        assert_eq!(unknown["type"], "");
        assert_eq!(unknown["size"], 0);
        assert_eq!(unknown["code"], 0);
        assert_eq!(unknown["reason"], "unknown");
        assert_eq!(unknown["freeTrial"], Value::Null);
        assert_eq!(unknown["message"], Value::Null);

        // item 没有 fee 时用歌曲详情的 fee 兜底。
        let fallback = song_url_result(Some(&json!({"code": 404})), 5, Some(4), None);
        assert_eq!(fallback["reason"], "vip");

        // fee = -1 是「未知」，不能算 copyright。
        let unknown_fee = song_url_result(Some(&json!({"code": 404, "fee": -1})), 6, None, None);
        assert_eq!(unknown_fee["reason"], "unknown");
        let unknown_fallback =
            song_url_result(Some(&json!({"code": 404, "fee": -1})), 6, Some(-1), None);
        assert_eq!(unknown_fallback["reason"], "unknown");
    }

    #[test]
    fn response_message_reads_msg_or_message() {
        assert_eq!(
            response_message(&json!({"msg": " 出错了 "})),
            Some("出错了".to_string())
        );
        assert_eq!(
            response_message(&json!({"message": "boom"})),
            Some("boom".to_string())
        );
        assert_eq!(response_message(&json!({"msg": "", "message": null})), None);
        assert_eq!(response_message(&json!({})), None);
    }

    #[test]
    fn track_fee_from_detail_finds_song_or_first_entry() {
        let json = json!({
            "songs": [
                {"id": 1, "fee": 8},
                {"id": 2, "fee": 1}
            ]
        });
        assert_eq!(track_fee_from_detail(&json, 2), Some(1));
        assert_eq!(track_fee_from_detail(&json, 1), Some(8));
        assert_eq!(track_fee_from_detail(&json, 99), Some(8));
        assert_eq!(track_fee_from_detail(&json!({"songs": []}), 1), None);
        assert_eq!(
            track_fee_from_detail(&json!({"songs": [{"id": 3, "privilege": {"fee": 4}}]}), 3),
            Some(4)
        );
    }

    // ---- 歌词 ----

    #[test]
    fn lrc_parser_handles_timestamps_metadata_and_multi_tags() {
        let lines = parse_lrc(
            "[ar:周杰伦]\n\
             [ti:晴天]\n\
             [00:00.000] 作词 : 周杰伦\r\n\
             [00:01.000][00:02.50]重复行\n\
             [00:08.140]\n\
             [01:02.3]一分零二\n\
             [02:00]整分",
        );
        assert_eq!(
            lines,
            vec![
                LrcLine {
                    time_ms: 0,
                    text: "作词 : 周杰伦".to_string()
                },
                LrcLine {
                    time_ms: 1000,
                    text: "重复行".to_string()
                },
                LrcLine {
                    time_ms: 2500,
                    text: "重复行".to_string()
                },
                LrcLine {
                    time_ms: 62300,
                    text: "一分零二".to_string()
                },
                LrcLine {
                    time_ms: 120000,
                    text: "整分".to_string()
                },
            ]
        );
        assert!(parse_lrc("").is_empty());
    }

    #[test]
    fn yrc_parser_splits_words_and_keeps_bracket_text() {
        let lines = parse_yrc(
            "[0,0](0,0,0) 作词 : 唐恬\n\
             [6800,4850](6800,480,0)出(7280,480,0)品(7760,480,0)：\n\
             [14090,1870](14090,40,0)月(14130,300,0)光\n\
             [20000,1000]只有文字\n\
             [20000,1000](20000,500,0)括号(测试)(20500,500,0)后",
        );
        assert_eq!(lines.len(), 5);
        assert_eq!(lines[0].start_ms, 0);
        assert_eq!(lines[0].text, "作词 : 唐恬");
        assert_eq!(lines[0].words.len(), 1);
        assert_eq!(lines[0].words[0].text, " 作词 : 唐恬");

        assert_eq!(lines[1].text, "出品：");
        assert_eq!(lines[1].words.len(), 3);
        assert_eq!(lines[1].words[1].start_ms, 7280);
        assert_eq!(lines[1].words[1].duration_ms, 480);
        assert_eq!(lines[1].words[1].text, "品");

        assert_eq!(lines[2].start_ms, 14090);
        assert_eq!(lines[2].text, "月光");

        assert_eq!(lines[3].text, "只有文字");
        assert!(lines[3].words.is_empty());

        // 歌词正文里的 "(测试)" 不是合法词段，仍留在文字里。
        assert_eq!(lines[4].text, "括号(测试)后");
        assert_eq!(lines[4].words.len(), 2);
        assert_eq!(lines[4].words[0].text, "括号(测试)");
        assert_eq!(lines[4].words[1].text, "后");
    }

    #[test]
    fn lyric_lines_align_translation_and_words_with_real_samples() {
        // 真实响应形状裁剪（/api/song/lyric?id=...&lv=1&tv=1&yv=1）。
        let json = json!({
            "lrc": {
                "lyric": "[00:00.000] 作词 : 周杰伦\n[00:01.000] 作曲 : 周杰伦\n[00:28.150] 故事的小黄花\n[00:32.380] 从出生那年就飘着\n"
            },
            "tlyric": {
                "lyric": "[00:00.950]\n[00:28.150]The little yellow flower\n[00:32.530]Drifting since the year I was born\n"
            },
            "yrc": {
                "lyric": "[0,0](0,0,0) 作词 : 周杰伦\n[0,0](0,0,0) 作曲 : 周杰伦\n[28480,2500](28480,480,0)故(28960,480,0)事(29440,480,0)的(29920,480,0)小(30400,480,0)黄(30880,480,0)花\n"
            },
            "code": 200
        });
        let result = lyric_lines_from_response(&json);
        let lines = result["lines"].as_array().unwrap();
        assert_eq!(lines.len(), 4);
        assert_eq!(lines[0]["timeMs"], 0);
        assert_eq!(lines[0]["text"], "作词 : 周杰伦");
        assert_eq!(lines[0]["translation"], "");
        assert_eq!(lines[0]["words"].as_array().unwrap().len(), 1);
        assert_eq!(
            lines[0]["words"][0],
            json!({"startMs": 0, "durationMs": 0, "text": " 作词 : 周杰伦"})
        );

        assert_eq!(lines[1]["timeMs"], 1000);
        assert_eq!(lines[1]["translation"], "");
        assert_eq!(lines[1]["words"].as_array().unwrap().len(), 1);

        // yrc 行时间 28480 与 lrc 的 28150 不完全一致，按文字对齐。
        assert_eq!(lines[2]["timeMs"], 28150);
        assert_eq!(lines[2]["text"], "故事的小黄花");
        assert_eq!(lines[2]["translation"], "The little yellow flower");
        let words = lines[2]["words"].as_array().unwrap();
        assert_eq!(words.len(), 6);
        assert_eq!(
            words[0],
            json!({"startMs": 28480, "durationMs": 480, "text": "故"})
        );
        assert_eq!(
            words[5],
            json!({"startMs": 30880, "durationMs": 480, "text": "花"})
        );

        assert_eq!(lines[3]["timeMs"], 32380);
        assert_eq!(
            lines[3]["translation"],
            "Drifting since the year I was born"
        );
        assert_eq!(lines[3]["words"], Value::Null);
    }

    #[test]
    fn lyric_lines_without_yrc_leave_words_null_and_sort_by_time() {
        let json = json!({
            "lrc": {"lyric": "[00:05.00]第二行\n[00:01.00]第一行\n"},
            "tlyric": {"lyric": "[00:05.00]Second\n"},
            "code": 200
        });
        let result = lyric_lines_from_response(&json);
        let lines = result["lines"].as_array().unwrap();
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0]["timeMs"], 1000);
        assert_eq!(lines[0]["text"], "第一行");
        assert_eq!(lines[0]["translation"], "");
        assert_eq!(lines[0]["words"], Value::Null);
        assert_eq!(lines[1]["timeMs"], 5000);
        assert_eq!(lines[1]["text"], "第二行");
        assert_eq!(lines[1]["translation"], "Second");
        assert_eq!(lines[1]["words"], Value::Null);
    }

    #[test]
    fn lyric_lines_ignore_json_yrc_and_fall_back_when_lrc_missing() {
        // POST /api/song/lyric/v1 会把 yrc 变成 JSON 行：解析不出逐字，退化成 lrc 普通歌词。
        let json = json!({
            "lrc": {"lyric": "[00:10.00]普通歌词\n"},
            "yrc": {"lyric": "{\"t\":0,\"c\":[{\"tx\":\"作词: \"}]}\n"},
            "code": 200
        });
        let lines = lyric_lines_from_response(&json)["lines"].clone();
        assert_eq!(lines.as_array().unwrap().len(), 1);
        assert_eq!(lines[0]["words"], Value::Null);

        // 没有 lrc 时从 yrc 构造行。
        let yrc_only = json!({
            "yrc": {"lyric": "[1000,500](1000,500,0)你(1500,500,0)好\n"},
            "tlyric": {"lyric": "[00:01.00]Hello\n"},
            "code": 200
        });
        let lines = lyric_lines_from_response(&yrc_only)["lines"].clone();
        assert_eq!(lines[0]["timeMs"], 1000);
        assert_eq!(lines[0]["text"], "你好");
        assert_eq!(lines[0]["translation"], "Hello");
        assert_eq!(lines[0]["words"].as_array().unwrap().len(), 2);
    }

    // ---- 封面 data URL ----

    #[test]
    fn cover_url_validation_only_allows_music_hosts() {
        assert!(is_allowed_cover_url(
            "https://p1.music.126.net/KEyTobXu64eE_5XKe1Wtsw==/109951174306188045.jpg?param=100y100"
        ));
        assert!(is_allowed_cover_url("http://p2.music.126.net/a.jpg"));
        assert!(is_allowed_cover_url("https://p1.music.163.com/a.jpg"));
        assert!(!is_allowed_cover_url("https://music.126.net/a.jpg"));
        assert!(!is_allowed_cover_url("https://evilmusic.126.net/a.jpg"));
        assert!(!is_allowed_cover_url(
            "https://p1.music.126.net.evil.com/a.jpg"
        ));
        assert!(!is_allowed_cover_url("https://example.com/a.jpg"));
        assert!(!is_allowed_cover_url("ftp://p1.music.126.net/a.jpg"));
        assert!(!is_allowed_cover_url("data:image/png;base64,AAAA"));
        assert!(!is_allowed_cover_url(""));
        assert!(normalize_cover_url("  https://p1.music.126.net/a.jpg  ").is_ok());
        assert!(normalize_cover_url("https://example.com/a.jpg").is_err());
    }

    #[test]
    fn cover_data_url_uses_content_type_and_enforces_size_limit() {
        let png = [0x89u8, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
        let data_url = cover_data_url(Some("image/png; charset=binary"), &png).unwrap();
        assert!(data_url.starts_with("data:image/png;base64,"));

        // 实测 CDN 返回 image/jpg（非标准但浏览器可用）。
        let jpeg = [0xffu8, 0xd8, 0xff, 0xe0];
        let data_url = cover_data_url(Some("image/jpg"), &jpeg).unwrap();
        assert!(data_url.starts_with("data:image/jpg;base64,"));

        // Content-Type 缺失或不是图片时按文件头兜底。
        let data_url = cover_data_url(None, &png).unwrap();
        assert!(data_url.starts_with("data:image/png;base64,"));
        let data_url = cover_data_url(Some("application/octet-stream"), &jpeg).unwrap();
        assert!(data_url.starts_with("data:image/jpeg;base64,"));
        assert!(cover_data_url(Some("application/json"), b"{}").is_err());
        assert!(cover_data_url(Some("text/html"), b"<html>").is_err());

        assert!(cover_data_url(Some("image/png"), &[]).is_err());
        let too_large = vec![0u8; COVER_MAX_BYTES + 1];
        let error = cover_data_url(Some("image/png"), &too_large).unwrap_err();
        assert!(error.contains("too large"));
        let exact = vec![0u8; COVER_MAX_BYTES];
        assert!(cover_data_url(Some("image/png"), &exact).is_ok());
    }
}
