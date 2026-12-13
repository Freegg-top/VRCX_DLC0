use serde::{Deserialize, Serialize};
use vrcx_0_core::OwnerId;

/// 温备同步状态（多账号阶段②）。
///
/// - `idle`：没有正在进行的同步，且凭据可用（`last_synced_at` 可能为空，
///   表示该账号还没被后台 worker 同步过）。
/// - `syncing`：worker 正在为这个账号拉取数据（仅在 worker 运行期间出现）。
/// - `stale_credentials`：同步或实时连接时 VRChat 返回 401，账号的 cookie
///   快照已失效，需要用户重新登录该账号；worker / 实时通道会跳过该账号
///   直到凭据被更新。
/// - `realtime`：该账号已开启实时通道且当前 WS 连接在线（多账号阶段③+）。
/// - `logged_out`：用户对该账号执行「登出（保留凭据）」：`accountRealtime_<userId>`
///   被显式写为 false，温备 worker 与第二实时通道都跳过该账号（UI 按离线
///   展示）；saved credentials 保留，下次「设为在线」或重新登录后恢复。
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum AccountSyncStatus {
    #[default]
    Idle,
    Syncing,
    StaleCredentials,
    Realtime,
    LoggedOut,
}

/// 单个已保存账号的本地数据量摘要。
///
/// `app__account_overview_list` 对 saved credentials 里的每个账号各查一次
/// 自己的 `{prefix}_*` 表；这是显式的跨 owner 聚合（只做计数，不读取其他
/// 账号的业务行），与 owner_scoped_queries ratchet 的 owner_id 表无关。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AccountOverview {
    pub owner_user_id: OwnerId,
    /// 当前好友名册行数（`{prefix}_friend_log_current`）。
    pub friend_count: i64,
    /// 持久化动态总条数（`{prefix}_feed_*` 七张表之和）。
    pub feed_count: i64,
    /// 未读通知数（v1 + v2 中 `seen = 0` 且未过期的条目）。
    pub unread_notification_count: i64,
    /// 本账号最近一次温备同步成功的时间（RFC3339）；从未同步过为 None。
    pub last_synced_at: Option<String>,
    /// 温备同步 worker 给出的实时状态。
    pub sync_status: AccountSyncStatus,
}

/// 单个账号的「在线」开关（configs `accountRealtime_<userId>`）。
///
/// 所有账号平级：键缺失 = 默认在线（内部会话轮换按账号 order 选一个账号
/// 提供内部会话，其余在线账号各走自己的第二实时通道）；键为 false
/// = 该账号下线（历史数据照常可读，只是没有新数据）。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AccountRealtimeSettings {
    pub owner_user_id: OwnerId,
    pub enabled: bool,
}

/// 内部会话状态（`app__runtime_session_state`）。
///
/// 内部会话是纯技术管道：为实时主通道 / 后备后台 tick 提供凭据，
/// 不绑定账号、可轮换、可为空。前端用它区分「无会话空状态」与命令失败：
/// `active_account_user_id == null` 即没有账号在提供内部会话。
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeSessionState {
    /// 当前提供内部会话的账号；None = 无会话（首次使用 / 全部账号下线）。
    pub active_account_user_id: Option<String>,
    /// 在线账号 id（`accountRealtime_<userId>` 为 true 或键缺失），按账号 order。
    pub online_account_ids: Vec<String>,
}

/// 名册里的单个好友行（多账号好友合流显示用）。
///
/// `profileJson` 那一列存的是档案子集（见
/// [`vrcx_0_core::friends::friend_profile_json`]），读出时平铺到下面这些
/// 档案字段：非活跃（第二通道 / 温备）账号的好友行也能拿到「最后已知」
/// 的签名、头像框、铭牌 / 资料特效、横幅与徽章。字段为 None 表示该账号
/// 没有记录过（旧库 / 老事件），前端按「未知」处理。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AccountFriendEntry {
    pub user_id: String,
    pub display_name: String,
    /// 名册头像 URL（缩略图尺寸）；空串表示该账号未记录过头像。
    pub avatar_url: String,
    /// 该账号名册里的好友序号（`{prefix}_friend_log_current.friend_number`，
    /// 与主窗口「好友序号」同一来源、同一语义：添加好友时分配，库值优先）。
    ///
    /// 0 表示这一行没有序号（旧库 / 尚未初始化），前端按「未知」处理，
    /// 不要当成第一个好友。
    pub friend_number: i64,
    /// 最后已知信任等级（`Trusted User` / `Known User` / `User` /
    /// `New User` / `Visitor`，与 VRChat 用户档案的 `trustLevel` 同一词表）。
    ///
    /// 来自该账号自己的 `{prefix}_friend_log_current.trust_level`（温备同步 /
    /// 主通道 upsert 写入）。None 表示该账号没有记录过（旧库 / 老事件），
    /// 前端按「未知」处理；空串与 NULL 同样归一为 None。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trust_level: Option<String>,
    /// 最后已知在场状态：`online` / `offline`（由该账号自己的
    /// `{prefix}_feed_online_offline` 最近一条记录归一化）；
    /// 没有历史在场记录（离线账号从未同步过动态）时为 None。
    ///
    /// 这是「历史回放」而不是实时在场：只用于离线账号好友行展示
    /// 「最后已知状态」，在线账号的实时在场仍以实时投影为准。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub state: Option<String>,
    /// 最后已知位置（`wrld_xxx:instance`）；最后状态是离线 / 无记录时为 None。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub location: Option<String>,
    /// 最后已知在场变化时间（RFC3339，取最近一条在线/离线动态的 created_at）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_seen_at: Option<String>,
    /// 当前这次在线的起点（epoch 毫秒，`PresenceView::Online.online_since_ms`
    /// 同一语义与同一字段名）。
    ///
    /// 只在好友当前仍是在场档（`state` 为 `online` / `active`）且该账号记录
    /// 到的**最近一条在场事件就是 `Online`** 时给出：时间取那条事件的
    /// `created_at`。最新事件是 `Offline`（期间下过线，例如本账号离线期间
    /// 好友上下线过）或没有历史事件时为 None——更早的 Online 时间属于上一次
    /// 会话，当成本次起点会把「在线时长」算成上次上线以来的时长。
    ///
    /// None = 起点未知 / 离线，前端按「未知」处理并回退到最后活跃时间
    /// （`lastSeenAt` / `last_activity`），不要当成 0。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub online_since_ms: Option<i64>,
    /// 最后已知自定义状态（`join me` / `active` / `ask me` / `busy`）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    /// 最后已知状态签名。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status_description: Option<String>,
    /// 最后已知头像框（inventory template id）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon_frame: Option<String>,
    /// 最后已知铭牌特效（inventory template id）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub nameplate_effect: Option<String>,
    /// 最后已知资料页特效（inventory template id）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub profile_effect: Option<String>,
    /// 最后已知资料横幅图片 URL。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub banner_url: Option<String>,
    /// 最后已知横幅类型（`color` / `image` / `avatarBanner` 等）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub banner_type: Option<String>,
    /// 最后已知横幅纯色（六位十六进制，无 `#`）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub banner_color: Option<String>,
    /// 最后已知资料图（`iconUrl`，缩略图 / 资料图尺寸）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon_url: Option<String>,
    /// 最后已知勋章数组（原样保存 VRChat 载荷里的徽章对象；结构未知）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub badges: Option<Vec<serde_json::Value>>,
    /// 最后已知「已通过年龄验证」标记。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub age_verified: Option<bool>,
    /// 最后已知「允许拷贝形象」标记。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub allow_avatar_copying: Option<bool>,
}

impl AccountFriendEntry {
    /// 把名册行的 `profile_json` 平铺到档案字段。
    ///
    /// 解析失败 / 载荷不是对象 / 键为空都保持 None（整组置 None，绝不 panic）：
    /// 档案列可能来自旧版本或被外部写坏，宁可少显示也不能让名册读取失败。
    /// 空串与 null 同「未知」处理，避免前端把空签名当成「已清空」。
    pub fn apply_profile_json(&mut self, profile_json: Option<&str>) {
        let parsed = profile_json
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .and_then(|value| serde_json::from_str::<serde_json::Value>(value).ok());
        let object = parsed.as_ref().and_then(serde_json::Value::as_object);
        let string_field = |key: &str| -> Option<String> {
            object?
                .get(key)?
                .as_str()
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(str::to_string)
        };
        let bool_field = |key: &str| -> Option<bool> { object?.get(key)?.as_bool() };
        self.status = string_field("status");
        self.status_description = string_field("statusDescription");
        self.icon_frame = string_field("iconFrame");
        self.nameplate_effect = string_field("nameplateEffect");
        self.profile_effect = string_field("profileEffect");
        self.banner_url = string_field("bannerUrl");
        self.banner_type = string_field("bannerType");
        self.banner_color = string_field("bannerColor");
        self.icon_url = string_field("iconUrl");
        self.badges = object
            .and_then(|object| object.get("badges"))
            .and_then(serde_json::Value::as_array)
            .filter(|badges| !badges.is_empty())
            .cloned();
        self.age_verified = bool_field("ageVerified");
        self.allow_avatar_copying = bool_field("allowAvatarCopying");
    }
}

/// 单个账号的在场状态（聚合账号卡消费）。
///
/// 取值收敛为三态：`online` / `idle` / `offline`。pipeline 的 `active`
/// （在游戏中）与 `online`（在线但不在游戏）都归一为 `online`。
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "lowercase")]
pub enum AccountPresenceState {
    Online,
    Idle,
    #[default]
    Offline,
}

impl AccountPresenceState {
    /// 由 pipeline 的 `state` 原值归一化；空值 / 未知值返回 None，
    /// 由调用方结合「通道是否在线」决定兜底值。
    pub fn from_pipeline_state(value: &str) -> Option<Self> {
        match value.trim().to_ascii_lowercase().as_str() {
            "online" | "active" => Some(Self::Online),
            "idle" => Some(Self::Idle),
            "offline" | "offline:offline" => Some(Self::Offline),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Online => "online",
            Self::Idle => "idle",
            Self::Offline => "offline",
        }
    }
}

/// 单个账号的实时在场快照（多账号聚合卡）。
///
/// - 活跃账号取自主 realtime runtime 的 currentUser 投影；
/// - 非活跃账号取各自第二通道的内存快照；
/// - 没有通道 / 通道未连接时返回 `offline` + 空字段。
///
/// 装扮字段（iconFrame 起）来自账号自己的完整用户档案：副账号由第二通道
/// 连接后补拉 `GET /users/{self}`，活跃账号从 currentUser 快照提取。拉不到
/// （无通道 / 通道刚连上档案还没回来）时为 None，前端按缺失处理。
///
/// 信任字段（`trustLevel` / `tags`）同样来自这份完整档案：副账号的
/// `GET /users/{self}` 载荷带 `tags`，按与好友侧一致的规则折算成信任等级；
/// 活跃账号的 currentUser 快照带 `tags` 时也一并平铺。缺 tags 的裁剪载荷
/// 保持 None，前端按「未知」处理，不会误降级成 Visitor。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AccountPresence {
    pub owner_user_id: OwnerId,
    pub state: AccountPresenceState,
    pub status_description: String,
    pub location: String,
    pub world_id: Option<String>,
    pub world_name: Option<String>,
    /// 该账号自己的信任等级（`Trusted User` / `Known User` / `User` /
    /// `New User` / `Visitor`）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trust_level: Option<String>,
    /// 该账号自己的用户标签（`tags`，信任等级 / 官方认证标记的原始依据）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tags: Option<Vec<String>>,
    /// 头像框（inventory template id）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon_frame: Option<String>,
    /// 铭牌特效（inventory template id）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub nameplate_effect: Option<String>,
    /// 资料页特效（inventory template id）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub profile_effect: Option<String>,
    /// 资料横幅图片 URL。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub banner_url: Option<String>,
    /// 横幅类型（`color` / `image` / `avatarBanner` 等）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub banner_type: Option<String>,
    /// 横幅纯色（六位十六进制，无 `#`）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub banner_color: Option<String>,
    /// 资料图 URL（`iconUrl`）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon_url: Option<String>,
    /// 勋章数组（原样保存 VRChat 载荷里的徽章对象；结构未知）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub badges: Option<Vec<serde_json::Value>>,
}

/// 多账号总开关（configs `multiAccountEnabled`，默认开）。
///
/// 关闭后第二实时通道对账与温备同步 worker 都跳过（回到单账号模式），
/// 主会话永远不受影响。
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AccountMultiAccountSettings {
    pub enabled: bool,
}

/// 某账号的好友名册快照（多账号好友归属与合流显示，Rust-D）。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AccountFriendRoster {
    pub owner_user_id: OwnerId,
    /// 该账号好友名册的全部 user_id（兼容既有归属索引消费方）。
    pub friend_user_ids: Vec<String>,
    /// 名册行（含显示名，用于合流视图渲染非活跃账号独有的好友）。
    pub friends: Vec<AccountFriendEntry>,
}
