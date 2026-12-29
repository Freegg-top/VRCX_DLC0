use crate::derived_keys;
use std::collections::HashMap;

use compact_str::CompactString;
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use serde_json::{Map, Value};

use crate::text::first_non_empty;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StateBucket {
    Online,
    Active,
    Offline,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct OptionalCompactString(Option<Option<CompactString>>);

impl OptionalCompactString {
    pub fn null() -> Self {
        Self(Some(None))
    }

    pub fn is_missing(&self) -> bool {
        self.0.is_none()
    }

    pub fn is_null(&self) -> bool {
        matches!(self.0, Some(None))
    }

    pub fn as_str(&self) -> Option<&str> {
        self.0.as_ref().and_then(Option::as_deref)
    }
}

impl From<&str> for OptionalCompactString {
    fn from(value: &str) -> Self {
        Self(Some(Some(value.into())))
    }
}

impl Serialize for OptionalCompactString {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        match &self.0 {
            Some(Some(value)) => serializer.serialize_str(value),
            None | Some(None) => serializer.serialize_none(),
        }
    }
}

impl<'de> Deserialize<'de> for OptionalCompactString {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        Option::<CompactString>::deserialize(deserializer).map(|value| Self(Some(value)))
    }
}

impl StateBucket {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Online => "online",
            Self::Active => "active",
            Self::Offline => "offline",
        }
    }

    pub fn from_exact(value: &str) -> Option<Self> {
        match value {
            "online" => Some(Self::Online),
            "active" => Some(Self::Active),
            "offline" => Some(Self::Offline),
            _ => None,
        }
    }

    pub fn normalize(value: &str) -> Option<Self> {
        Self::from_exact(value.trim().to_ascii_lowercase().as_str())
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FriendRecord {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    #[specta(type = String)]
    pub display_name: CompactString,
    #[serde(default)]
    pub username: String,
    #[serde(default, alias = "last_platform")]
    #[specta(type = String)]
    pub last_platform: CompactString,
    #[serde(default)]
    #[specta(type = String)]
    pub status: CompactString,
    #[serde(default)]
    #[specta(type = String)]
    pub status_description: CompactString,
    #[serde(default)]
    pub icon_url: String,
    #[serde(
        rename = "date_joined",
        skip_serializing_if = "OptionalCompactString::is_missing",
        default
    )]
    #[specta(optional, type = Option<String>)]
    pub date_joined: OptionalCompactString,
    #[serde(
        rename = "last_activity",
        skip_serializing_if = "OptionalCompactString::is_missing",
        default
    )]
    #[specta(optional, type = Option<String>)]
    pub last_activity: OptionalCompactString,
    #[serde(
        rename = "last_login",
        skip_serializing_if = "OptionalCompactString::is_missing",
        default
    )]
    #[specta(optional, type = Option<String>)]
    pub last_login: OptionalCompactString,
    #[serde(
        rename = "last_mobile",
        skip_serializing_if = "OptionalCompactString::is_missing",
        default
    )]
    #[specta(optional, type = Option<String>)]
    pub last_mobile: OptionalCompactString,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl FriendRecord {
    pub fn normalized(mut self, fallback_user_id: &str) -> Option<Self> {
        self.id = normalize_user_id(first_non_empty([self.id.as_str(), fallback_user_id]));
        if self.id.is_empty() {
            return None;
        }
        Some(self)
    }

    pub fn is_placeholder(&self) -> bool {
        self.extra
            .get(derived_keys::PROFILE_SOURCE)
            .and_then(Value::as_str)
            == Some("placeholder")
    }

    pub fn display_name_or_id(&self) -> String {
        first_non_empty([
            self.display_name.as_str(),
            self.username.as_str(),
            self.id.as_str(),
        ])
        .to_string()
    }

    /// 名册头像 URL：优先 WS 原始缩略图字段，其次全尺寸，最后渲染用的
    /// `iconUrl`（VRChat 服务端给出的缩略图 / 资料图）。
    ///
    /// 返回空串表示该记录没有头像信息；持久化层对空串保留已有值。
    pub fn avatar_url(&self) -> &str {
        first_non_empty([
            self.extra
                .get(AVATAR_THUMBNAIL_URL_KEY)
                .and_then(Value::as_str)
                .unwrap_or_default(),
            self.extra
                .get(AVATAR_IMAGE_URL_KEY)
                .and_then(Value::as_str)
                .unwrap_or_default(),
            self.icon_url.as_str(),
        ])
    }
}

/// 好友 / 用户 JSON 里的头像字段。
///
/// 列表渲染（`userImage` → `iconUrl`）走的是缩略图尺寸，因此名册落库也用
/// `currentAvatarThumbnailImageUrl`，保证与非活跃账号的简行头像同源。
pub const AVATAR_THUMBNAIL_URL_KEY: &str = "currentAvatarThumbnailImageUrl";
pub const AVATAR_IMAGE_URL_KEY: &str = "currentAvatarImageUrl";

/// 从用户 JSON 提取名册头像 URL（缩略图 → 全尺寸 → iconUrl，空串表示未知）。
pub fn avatar_url_from_value(value: &Value) -> &str {
    first_non_empty([
        value
            .get(AVATAR_THUMBNAIL_URL_KEY)
            .and_then(Value::as_str)
            .unwrap_or_default(),
        value
            .get(AVATAR_IMAGE_URL_KEY)
            .and_then(Value::as_str)
            .unwrap_or_default(),
        value
            .get("iconUrl")
            .and_then(Value::as_str)
            .unwrap_or_default(),
    ])
}

/// 名册快照要保留的好友档案字段（字符串类，驼峰键，与前端
/// `FRIEND_PROFILE_STRING_FIELDS` 同名）。落库时序列化进
/// `{prefix}_friend_log_current.profile_json`，非活跃账号的好友行离线渲染用。
pub const FRIEND_PROFILE_STRING_KEYS: &[&str] = &[
    "status",
    "statusDescription",
    "iconFrame",
    "nameplateEffect",
    "profileEffect",
    "bannerUrl",
    "bannerType",
    "bannerColor",
    "iconUrl",
];

/// 名册快照要保留的好友档案布尔字段（驼峰键，同前端
/// `FRIEND_PROFILE_BOOLEAN_FIELDS`）。
pub const FRIEND_PROFILE_BOOLEAN_KEYS: &[&str] = &["ageVerified", "allowAvatarCopying"];

/// 名册快照要保留的勋章数组键（原样保存载荷里的徽章对象数组）。
pub const FRIEND_PROFILE_BADGES_KEY: &str = "badges";

/// 从好友 JSON（WS 载荷 / REST 名册行 / 资料行）提取档案子集并序列化。
///
/// 只取 [`FRIEND_PROFILE_STRING_KEYS`] / [`FRIEND_PROFILE_BOOLEAN_KEYS`] /
/// [`FRIEND_PROFILE_BADGES_KEY`]，类型不符或空串的字段直接跳过（不写
/// `null`）：名册读出侧把缺键当「未知」，由前端保留或清空该字段。
/// 一个字段都没提到时返回 None——持久化层对 None 保留旧值，不会清空。
pub fn friend_profile_json(value: &Value) -> Option<String> {
    let object = value.as_object()?;
    let mut profile = Map::new();
    for key in FRIEND_PROFILE_STRING_KEYS {
        if let Some(text) = object.get(*key).and_then(Value::as_str) {
            if !text.trim().is_empty() {
                profile.insert((*key).to_string(), Value::String(text.to_string()));
            }
        }
    }
    for key in FRIEND_PROFILE_BOOLEAN_KEYS {
        if let Some(flag) = object.get(*key).and_then(Value::as_bool) {
            profile.insert((*key).to_string(), Value::Bool(flag));
        }
    }
    if let Some(badges) = object
        .get(FRIEND_PROFILE_BADGES_KEY)
        .and_then(Value::as_array)
    {
        if !badges.is_empty() {
            profile.insert(
                FRIEND_PROFILE_BADGES_KEY.to_string(),
                Value::Array(badges.clone()),
            );
        }
    }
    if profile.is_empty() {
        return None;
    }
    serde_json::to_string(&Value::Object(profile)).ok()
}

/// 从好友记录（WS patch 合并后的内存档案 / REST 好友对象）提取档案子集。
///
/// 内存记录里 `status` / `statusDescription` / `iconUrl` 是命名字段，其余档案
/// 字段在 `extra` 里；整体序列化后走 [`friend_profile_json`] 统一取键，
/// 保证 WS / 温备 / 基线三条写入路径的键集完全一致。
pub fn friend_profile_json_from_record(record: &FriendRecord) -> Option<String> {
    let value = serde_json::to_value(record).ok()?;
    friend_profile_json(&value)
}

pub const FRIEND_PRESENCE_KEYS: &[&str] = &[
    "state",
    "location",
    "travelingToLocation",
    "worldId",
    "instanceId",
    "travelingToWorld",
    "travelingToInstance",
    "platform",
    "pendingOffline",
    "locationUpdatedAt",
    "travelingToTime",
    derived_keys::LOCATION_PROJECTION,
    derived_keys::TRAVELING_TO_LOCATION_PROJECTION,
    derived_keys::LOCATION_UPDATED_AT,
    derived_keys::LOCATION_TAG,
    derived_keys::PREVIOUS_LOCATION,
    derived_keys::PREVIOUS_LOCATION_UPDATED_AT,
    derived_keys::TRAVELING_TO_TIME,
];

#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct FriendBaselinePresence {
    pub state: CompactString,
    pub location: String,
    pub traveling_to_location: String,
    pub platform: CompactString,
    /// 内部回填：库里该好友「当前这次在线会话」的起点（epoch 毫秒）。
    ///
    /// 不是 VRChat 的原始字段，也不进任何前端契约：基线同步时从
    /// `{prefix}_feed_online_offline` 读一次（最近一条仍是 `Online` 才有值），
    /// 附在这里随基线进入 realtime，用来给内部 `OnlineState` 回填确切起点。
    /// `None` 表示没有确切记录（没有事件 / 最近一条是 Offline / 时间戳解析不了），
    /// 基线归约 / 视图会用基线构建时刻作为下界起点并标记
    /// `online_since_lower_bound = true`。
    #[serde(skip)]
    pub online_since_ms: Option<i64>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(try_from = "Map<String, Value>")]
pub struct FriendBaselineEntry {
    pub record: FriendRecord,
    pub presence: FriendBaselinePresence,
}

impl TryFrom<Map<String, Value>> for FriendBaselineEntry {
    type Error = serde_json::Error;

    fn try_from(mut user: Map<String, Value>) -> Result<Self, Self::Error> {
        let presence = FRIEND_PRESENCE_KEYS
            .iter()
            .filter_map(|key| user.remove_entry(*key))
            .collect();
        Ok(Self {
            presence: serde_json::from_value(Value::Object(presence))?,
            record: serde_json::from_value(Value::Object(user))?,
        })
    }
}

impl FriendBaselineEntry {
    pub fn normalized(self, fallback_user_id: &str) -> Option<Self> {
        Some(Self {
            record: self.record.normalized(fallback_user_id)?,
            presence: self.presence,
        })
    }
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct FriendRosterBaseline {
    pub current_user_id: String,
    pub endpoint: String,
    pub websocket: String,
    pub friends_by_id: HashMap<String, FriendBaselineEntry>,
}

impl FriendRosterBaseline {
    pub fn normalized(mut self) -> Self {
        self.current_user_id = normalize_user_id(&self.current_user_id);
        self.endpoint = self.endpoint.trim().to_string();
        self.websocket = self.websocket.trim().to_string();
        self.friends_by_id = self
            .friends_by_id
            .into_iter()
            .filter_map(|(user_id, entry)| {
                let normalized_user_id = normalize_user_id(&user_id);
                entry
                    .normalized(&normalized_user_id)
                    .map(|entry| (entry.record.id.clone(), entry))
            })
            .collect();
        self
    }
}

pub fn normalize_user_id(value: &str) -> String {
    value.trim().to_string()
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq, specta::Type)]
pub enum UserStatus {
    #[serde(rename = "active")]
    Active,
    #[serde(rename = "join me")]
    JoinMe,
    #[serde(rename = "ask me")]
    AskMe,
    #[serde(rename = "busy")]
    Busy,
    #[serde(rename = "offline")]
    Offline,
}

impl UserStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Active => "active",
            Self::JoinMe => "join me",
            Self::AskMe => "ask me",
            Self::Busy => "busy",
            Self::Offline => "offline",
        }
    }

    pub fn normalize(value: &str) -> Option<Self> {
        match normalize_user_status(value).as_str() {
            "active" => Some(Self::Active),
            "join me" => Some(Self::JoinMe),
            "ask me" => Some(Self::AskMe),
            "busy" => Some(Self::Busy),
            "offline" => Some(Self::Offline),
            _ => None,
        }
    }
}

pub fn normalize_user_status(value: &str) -> String {
    let status = value.trim().to_ascii_lowercase();
    match status.as_str() {
        "joinme" => "join me".to_string(),
        "askme" => "ask me".to_string(),
        "offline:offline" => "offline".to_string(),
        _ if status.starts_with("offline ") => "offline".to_string(),
        _ => status,
    }
}

pub fn meaningful_display_name(
    display_name: &str,
    username: &str,
    user_id: &str,
) -> Option<String> {
    let user_id = user_id.trim();
    for candidate in [display_name, username] {
        let candidate = candidate.trim();
        if !candidate.is_empty()
            && candidate != user_id
            && candidate != "Unknown"
            && !candidate.starts_with("usr_")
        {
            return Some(candidate.to_string());
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::{
        avatar_url_from_value, friend_profile_json, friend_profile_json_from_record,
        meaningful_display_name, FriendBaselineEntry, FriendBaselinePresence, FriendRecord,
        FriendRosterBaseline, FRIEND_PRESENCE_KEYS, FRIEND_PROFILE_BADGES_KEY,
        FRIEND_PROFILE_BOOLEAN_KEYS, FRIEND_PROFILE_STRING_KEYS,
    };
    use serde_json::{json, Value};

    #[test]
    fn avatar_url_prefers_the_thumbnail_and_falls_back_size_by_size() {
        let value = json!({
            "currentAvatarThumbnailImageUrl": " https://images.example/thumb.png ",
            "currentAvatarImageUrl": "https://images.example/full.png",
            "iconUrl": "https://images.example/icon.png"
        });
        assert_eq!(
            avatar_url_from_value(&value),
            "https://images.example/thumb.png"
        );

        let value = json!({
            "currentAvatarImageUrl": "https://images.example/full.png",
            "iconUrl": "https://images.example/icon.png"
        });
        assert_eq!(
            avatar_url_from_value(&value),
            "https://images.example/full.png"
        );

        let value = json!({"iconUrl": "https://images.example/icon.png"});
        assert_eq!(
            avatar_url_from_value(&value),
            "https://images.example/icon.png"
        );

        let value = json!({"currentAvatarThumbnailImageUrl": "  "});
        assert_eq!(avatar_url_from_value(&value), "");
    }

    #[test]
    fn friend_record_avatar_url_reads_extra_before_the_named_icon_url() {
        let record: FriendRecord = serde_json::from_value(json!({
            "id": "usr_friend",
            "iconUrl": "https://images.example/icon.png",
            "currentAvatarThumbnailImageUrl": "https://images.example/thumb.png"
        }))
        .unwrap();
        assert_eq!(record.avatar_url(), "https://images.example/thumb.png");

        let record: FriendRecord = serde_json::from_value(json!({
            "id": "usr_friend",
            "iconUrl": "https://images.example/icon.png"
        }))
        .unwrap();
        assert_eq!(record.avatar_url(), "https://images.example/icon.png");
    }

    #[test]
    fn friend_record_owns_icon_url_as_a_named_field() {
        let record: FriendRecord = serde_json::from_value(json!({
            "id": "usr_friend",
            "iconUrl": "https://api.vrchat.cloud/api/1/image/file_icon/1/256",
            "iconFrame": "invt_frame"
        }))
        .unwrap();

        assert_eq!(
            record.icon_url,
            "https://api.vrchat.cloud/api/1/image/file_icon/1/256"
        );
        assert!(!record.extra.contains_key("iconUrl"));
        assert_eq!(
            record.extra.get("iconFrame"),
            Some(&Value::String("invt_frame".into()))
        );

        let serialized = serde_json::to_value(&record).unwrap();
        assert_eq!(
            serialized["iconUrl"],
            "https://api.vrchat.cloud/api/1/image/file_icon/1/256"
        );
    }

    #[test]
    fn friend_profile_json_keeps_only_the_roster_profile_subset() {
        let value = json!({
            "id": "usr_friend",
            "displayName": "Friend",
            "status": "join me",
            "statusDescription": "signature",
            "iconFrame": "invt_frame",
            "nameplateEffect": "invt_nameplate",
            "profileEffect": "invt_profile",
            "bannerUrl": "https://images.example/banner.png",
            "bannerType": "image",
            "bannerColor": "ff8800",
            "iconUrl": "https://images.example/icon.png",
            "ageVerified": true,
            "allowAvatarCopying": false,
            "badges": [{ "badgeId": "bdg_1", "shownBadge": true }],
            "bio": "not part of the roster subset",
            "tags": ["system_trust_known"]
        });

        let profile: serde_json::Value =
            serde_json::from_str(&friend_profile_json(&value).expect("profile")).unwrap();
        assert_eq!(profile["status"], json!("join me"));
        assert_eq!(profile["statusDescription"], json!("signature"));
        assert_eq!(profile["iconFrame"], json!("invt_frame"));
        assert_eq!(profile["nameplateEffect"], json!("invt_nameplate"));
        assert_eq!(profile["profileEffect"], json!("invt_profile"));
        assert_eq!(
            profile["bannerUrl"],
            json!("https://images.example/banner.png")
        );
        assert_eq!(profile["bannerType"], json!("image"));
        assert_eq!(profile["bannerColor"], json!("ff8800"));
        assert_eq!(profile["iconUrl"], json!("https://images.example/icon.png"));
        assert_eq!(profile["ageVerified"], json!(true));
        assert_eq!(profile["allowAvatarCopying"], json!(false));
        assert_eq!(
            profile["badges"],
            json!([{ "badgeId": "bdg_1", "shownBadge": true }])
        );
        // 只保留白名单键，bio / tags 这类载荷字段不落库。
        let mut keys = profile
            .as_object()
            .unwrap()
            .keys()
            .cloned()
            .collect::<Vec<_>>();
        keys.sort();
        let mut expected = FRIEND_PROFILE_STRING_KEYS
            .iter()
            .chain(FRIEND_PROFILE_BOOLEAN_KEYS.iter())
            .map(|key| key.to_string())
            .chain(std::iter::once(FRIEND_PROFILE_BADGES_KEY.to_string()))
            .collect::<Vec<_>>();
        expected.sort();
        assert_eq!(keys, expected);
    }

    #[test]
    fn friend_profile_json_skips_blank_and_wrong_types() {
        // 空串 / null / 类型不符都不落库；bool 认得真值，坏类型跳过。
        assert_eq!(
            friend_profile_json(&json!({
                "status": "",
                "statusDescription": null,
                "bannerColor": 42,
                "ageVerified": "yes",
                "badges": "not-an-array"
            })),
            None
        );
        // 全空载荷同样不产 JSON（持久化层据此保留旧值）。
        assert_eq!(friend_profile_json(&json!({})), None);
        assert_eq!(friend_profile_json(&Value::Null), None);
    }

    #[test]
    fn friend_profile_json_from_record_reads_named_and_extra_fields() {
        let record: FriendRecord = serde_json::from_value(json!({
            "id": "usr_friend",
            "displayName": "Friend",
            "status": "active",
            "statusDescription": "hi",
            "iconUrl": "https://images.example/icon.png",
            "bannerUrl": "https://images.example/banner.png",
            "iconFrame": "invt_frame"
        }))
        .unwrap();

        let profile: serde_json::Value =
            serde_json::from_str(&friend_profile_json_from_record(&record).expect("profile"))
                .unwrap();
        assert_eq!(profile["status"], json!("active"));
        assert_eq!(profile["statusDescription"], json!("hi"));
        assert_eq!(profile["iconUrl"], json!("https://images.example/icon.png"));
        assert_eq!(
            profile["bannerUrl"],
            json!("https://images.example/banner.png")
        );
        assert_eq!(profile["iconFrame"], json!("invt_frame"));

        // 没有任何档案字段的记录不产 JSON。
        assert_eq!(
            friend_profile_json_from_record(&FriendRecord::default()),
            None
        );
    }

    #[test]
    fn normalizes_baseline_friend_records() {
        let baseline = FriendRosterBaseline {
            current_user_id: " usr_self ".into(),
            endpoint: " https://api.example.test ".into(),
            websocket: " wss://ws.example.test ".into(),
            friends_by_id: [(
                " usr_friend ".to_string(),
                FriendBaselineEntry {
                    record: FriendRecord {
                        display_name: "Friend".into(),
                        ..FriendRecord::default()
                    },
                    presence: FriendBaselinePresence {
                        state: "online".into(),
                        ..FriendBaselinePresence::default()
                    },
                },
            )]
            .into_iter()
            .collect(),
        }
        .normalized();

        assert_eq!(baseline.current_user_id, "usr_self");
        assert_eq!(baseline.endpoint, "https://api.example.test");
        assert_eq!(baseline.websocket, "wss://ws.example.test");
        let friend = baseline.friends_by_id.get("usr_friend").unwrap();
        assert_eq!(friend.record.id, "usr_friend");
        assert_eq!(friend.record.display_name_or_id(), "Friend");
        assert_eq!(friend.presence.state, "online");
    }

    #[test]
    fn baseline_entry_moves_presence_out_of_the_record() {
        let entry: FriendBaselineEntry = serde_json::from_value(json!({
            "id": "usr_friend",
            "displayName": "Friend",
            "state": "online",
            "location": "wrld_a:1",
            "travelingToLocation": "wrld_b:2",
            "worldId": "wrld_a",
            "instanceId": "1",
            "platform": "standalonewindows",
            "$location": { "tag": "wrld_a:1" },
            "last_platform": "android",
            "futureField": "preserved"
        }))
        .unwrap();

        assert_eq!(
            entry.presence,
            FriendBaselinePresence {
                state: "online".into(),
                location: "wrld_a:1".into(),
                traveling_to_location: "wrld_b:2".into(),
                platform: "standalonewindows".into(),
                // `#[serde(skip)]`：从 VRChat 原始 JSON 反序列化出来的基线不带起点。
                online_since_ms: None,
            }
        );
        assert_eq!(entry.record.last_platform, "android");
        let serialized = serde_json::to_value(&entry.record).unwrap();
        for key in FRIEND_PRESENCE_KEYS {
            assert!(serialized.get(*key).is_none(), "{key} leaked");
        }
        assert_eq!(serialized["futureField"], "preserved");
    }

    #[test]
    fn baseline_entry_rejects_non_string_presence_like_the_record_did() {
        assert!(serde_json::from_value::<FriendBaselineEntry>(json!({
            "id": "usr_friend",
            "state": 1
        }))
        .is_err());
    }

    #[test]
    fn compact_friend_fields_keep_string_serialization_and_unknown_fields() {
        let status_description = "a status description longer than twenty-four bytes";
        let record: FriendRecord = serde_json::from_value(json!({
            "id": "usr_friend",
            "displayName": "Friend",
            "last_platform": "android",
            "status": "join me",
            "statusDescription": status_description,
            "futureField": "preserved"
        }))
        .unwrap();

        let serialized = serde_json::to_value(record).unwrap();
        assert_eq!(serialized["displayName"], "Friend");
        assert_eq!(serialized["lastPlatform"], "android");
        assert_eq!(serialized["status"], "join me");
        assert_eq!(serialized["statusDescription"], status_description);
        assert_eq!(serialized["futureField"], "preserved");
    }

    #[test]
    fn compact_friend_dates_preserve_missing_null_and_string_states() {
        let record: FriendRecord = serde_json::from_value(json!({
            "id": "usr_friend",
            "date_joined": "2026-01-01",
            "last_activity": "2026-01-02T03:04:05.000Z",
            "last_login": null,
            "futureField": "preserved"
        }))
        .unwrap();

        assert_eq!(record.date_joined.as_str(), Some("2026-01-01"));
        assert_eq!(
            record.last_activity.as_str(),
            Some("2026-01-02T03:04:05.000Z")
        );
        assert!(record.last_login.is_null());
        assert!(record.last_mobile.is_missing());
        assert!(!record.extra.contains_key("date_joined"));
        assert!(!record.extra.contains_key("last_activity"));
        assert!(!record.extra.contains_key("last_login"));

        let serialized = serde_json::to_value(record).unwrap();
        assert_eq!(serialized["date_joined"], "2026-01-01");
        assert_eq!(serialized["last_activity"], "2026-01-02T03:04:05.000Z");
        assert_eq!(serialized["last_login"], Value::Null);
        assert!(serialized.get("last_mobile").is_none());
        assert_eq!(serialized["futureField"], "preserved");
    }

    #[test]
    fn meaningful_display_name_skips_placeholders() {
        assert_eq!(
            meaningful_display_name("Nagisa", "naginagi", "usr_1"),
            Some("Nagisa".to_string())
        );
        assert_eq!(
            meaningful_display_name("  ", "naginagi", "usr_1"),
            Some("naginagi".to_string())
        );
        assert_eq!(meaningful_display_name("Unknown", "", "usr_1"), None);
        assert_eq!(meaningful_display_name("usr_1", "", "usr_1"), None);
        assert_eq!(meaningful_display_name("usr_other", "", "usr_1"), None);
        assert_eq!(meaningful_display_name("", "", "usr_1"), None);
    }
}

#[cfg(test)]
mod state_bucket_tests {
    use super::*;

    #[test]
    fn from_exact_matches_only_lowercase_known_values() {
        assert_eq!(StateBucket::from_exact("online"), Some(StateBucket::Online));
        assert_eq!(StateBucket::from_exact("active"), Some(StateBucket::Active));
        assert_eq!(
            StateBucket::from_exact("offline"),
            Some(StateBucket::Offline)
        );
        assert_eq!(StateBucket::from_exact("Online"), None);
        assert_eq!(StateBucket::from_exact(""), None);
    }

    #[test]
    fn normalize_trims_and_lowercases_before_matching() {
        assert_eq!(
            StateBucket::normalize(" Online "),
            Some(StateBucket::Online)
        );
        assert_eq!(StateBucket::normalize("ACTIVE"), Some(StateBucket::Active));
        assert_eq!(StateBucket::normalize("sleeping"), None);
    }

    #[test]
    fn as_str_round_trips_through_normalize() {
        for bucket in [
            StateBucket::Online,
            StateBucket::Active,
            StateBucket::Offline,
        ] {
            assert_eq!(StateBucket::normalize(bucket.as_str()), Some(bucket));
        }
    }
}

#[cfg(test)]
mod user_status_tests {
    use super::*;

    #[test]
    fn normalize_resolves_the_five_known_statuses() {
        assert_eq!(UserStatus::normalize("active"), Some(UserStatus::Active));
        assert_eq!(UserStatus::normalize("joinme"), Some(UserStatus::JoinMe));
        assert_eq!(UserStatus::normalize("Ask Me"), Some(UserStatus::AskMe));
        assert_eq!(UserStatus::normalize("busy"), Some(UserStatus::Busy));
        assert_eq!(
            UserStatus::normalize("offline:offline"),
            Some(UserStatus::Offline)
        );
        assert_eq!(UserStatus::normalize("sleeping"), None);
    }

    #[test]
    fn as_str_round_trips_through_normalize() {
        for status in [
            UserStatus::Active,
            UserStatus::JoinMe,
            UserStatus::AskMe,
            UserStatus::Busy,
            UserStatus::Offline,
        ] {
            assert_eq!(UserStatus::normalize(status.as_str()), Some(status));
        }
    }

    #[test]
    fn serde_accepts_only_supported_wire_values() {
        assert_eq!(
            serde_json::from_value::<UserStatus>(serde_json::json!("join me")).unwrap(),
            UserStatus::JoinMe
        );
        assert!(serde_json::from_value::<UserStatus>(serde_json::json!("future")).is_err());
    }
}
