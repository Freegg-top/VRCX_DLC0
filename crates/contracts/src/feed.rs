use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use vrcx_0_core::text::normalize_text;
use vrcx_0_core::OwnerId;

use crate::feed_live::FeedLiveEntry;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum FeedQueryMode {
    Search,
    Lookup,
    Instance,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, specta::Type)]
pub enum FeedFilter {
    #[serde(rename = "GPS")]
    Gps,
    Status,
    Bio,
    Avatar,
    Online,
    Offline,
    GroupChange,
    MutualFriend,
    /// 我的两个好友成为好友（VRCX_DLC 原版 mutualSyncCoordinator
    /// `FriendshipStart` 语义）。serde 名与动态行 type 字面一致。
    MutualFriendshipStart,
    /// 我的两个好友解除好友（`FriendshipEnd` 语义）。
    MutualFriendshipEnd,
    /// 好友关闭共同好友展示（mutual 端点 403/404，`MutualOptOut` 语义）。
    MutualOptOut,
}

/// Feed 翻页游标（`created_at DESC, source_rank DESC, row_id DESC` 的同一组键）。
///
/// - 单账号查询（`owner_user_ids` 为 `None`/空）：`row_id` 就是该账号表的真实
///   row id，语义与历史实现逐字节一致。
/// - 合流查询（`owner_user_ids` 为 `Some(非空)`）：`row_id` 是**全局编码 id**
///   `(owner_count - 1 - owner_rank) * 2^32 + source_row_id`，位次按账号 user id
///   **降序**（与 SQL 的 `owner_user_id DESC` 对齐），因此
///   `created_at DESC, source_rank DESC, owner_user_id DESC, row_id DESC`
///   等价于编码 id 降序；游标跨账号唯一且稳定，前端沿用
///   `{createdAt, sourceRank, rowId}` 三元组即可不漏不重。
///   真实行列在 `FeedRowOutput.source_row_id` 上（单账号为 `None`）。
#[derive(Clone, Debug, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FeedCursorInput {
    pub created_at: String,
    pub source_rank: i64,
    pub row_id: i64,
}

#[derive(Clone, Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FeedRowsQueryInput {
    pub user_id: String,
    /// 多账号合流查询：`None` 或空列表保持单账号（`user_id` 自己的表）语义；
    /// `Some(非空)` 时对列表内每个账号的独立表做 UNION，再按时间倒序合并。
    /// 合流行的 `owner_user_id` 会带上各行的账号归属（单账号模式仍为 `None`）。
    ///
    /// 合流模式承担跨账号翻页：`cursor` 用 [`FeedCursorInput`] 的全局编码
    /// `row_id`，翻页时把上一页返回的 `cursor` 原样传回即可（同一份账号列表
    /// 必须保持一致，位次按账号 user id 排序，与传入顺序无关）。
    #[serde(default)]
    pub owner_user_ids: Option<Vec<OwnerId>>,
    pub mode: FeedQueryMode,
    #[serde(default)]
    pub search: String,
    #[serde(default)]
    pub filters: Vec<FeedFilter>,
    #[serde(default)]
    pub vip_list: Vec<String>,
    #[serde(default)]
    pub scoped_user_ids: Vec<String>,
    #[serde(default)]
    pub excluded_user_ids: Vec<String>,
    #[serde(default)]
    pub location_hidden_user_ids: Vec<String>,
    pub max_entries: i64,
    #[serde(default)]
    pub date_from: String,
    #[serde(default)]
    pub date_to: String,
    #[serde(default)]
    pub cursor: Option<FeedCursorInput>,
}

#[derive(Clone, Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FeedLatestQueryInput {
    pub user_id: String,
    /// 多账号合流查询：`None` 或空列表保持单账号语义；`Some(非空)` 时合并列表内
    /// 各账号的持久化动态，并让实时匹配门只放行这些账号（`None` = 仅当前账号）。
    ///
    /// 合流模式返回的 `persisted_cursor` / `persisted_has_more` 同样是跨账号的
    /// 全局游标（编码同一套全局 row id），可直接交给 `app__feed_rows_query` 翻页。
    #[serde(default)]
    pub owner_user_ids: Option<Vec<OwnerId>>,
    #[serde(default)]
    pub filters: Vec<FeedFilter>,
    #[serde(default)]
    pub favorite_user_ids: Vec<String>,
    #[serde(default)]
    pub scoped_user_ids: Vec<String>,
    #[serde(default)]
    pub excluded_user_ids: Vec<String>,
    #[serde(default)]
    pub location_hidden_user_ids: Vec<String>,
    #[serde(default)]
    pub favorites_only: bool,
    pub max_rows: i64,
}

#[derive(Clone, Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FeedSearchQueryInput {
    pub user_id: String,
    /// 多账号合流查询：`None` 或空列表保持单账号语义；`Some(非空)` 时合并列表内
    /// 各账号的持久化动态，并让实时匹配门只放行这些账号（`None` = 仅当前账号）。
    #[serde(default)]
    pub owner_user_ids: Option<Vec<OwnerId>>,
    #[serde(default)]
    pub search: String,
    #[serde(default)]
    pub filters: Vec<FeedFilter>,
    #[serde(default)]
    pub favorite_user_ids: Vec<String>,
    #[serde(default)]
    pub scoped_user_ids: Vec<String>,
    #[serde(default)]
    pub excluded_user_ids: Vec<String>,
    #[serde(default)]
    pub location_hidden_user_ids: Vec<String>,
    #[serde(default)]
    pub favorites_only: bool,
    #[serde(default)]
    pub date_from: String,
    #[serde(default)]
    pub date_to: String,
    pub max_rows: i64,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedLiveEntryInput {
    pub sequence: i64,
    pub entry: FeedLiveEntry,
}

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FeedReadModelOutput {
    pub rows: Vec<FeedRowOutput>,
    pub max_sequence: i64,
    pub persisted_cursor: Option<FeedCursorInput>,
    pub persisted_has_more: bool,
}

/// `app__feed_rows_query` 的一页结果。
///
/// 合流查询（`owner_user_ids` 非空）只需要一次请求：`cursor` 是跨账号的全局
/// 游标，`has_more` 由后端多取一行探测（不靠「本页是否装满」猜）。
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FeedRowsPageOutput {
    pub rows: Vec<FeedRowOutput>,
    /// 本页最后一行的游标；没有行时为 `None`。
    pub cursor: Option<FeedCursorInput>,
    /// 是否还有更早的行（同一查询条件下）。
    pub has_more: bool,
}

#[derive(Clone, Debug, Default, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FeedRowOutput {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub row_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_rank: Option<i64>,
    #[serde(rename = "created_at")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub display_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub r#type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub location: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub world_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub previous_location: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub time: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub group_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status_description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub previous_status: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub previous_status_description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bio: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub previous_bio: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub owner_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatar_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current_avatar_image_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current_avatar_thumbnail_image_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current_avatar_tags: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub previous_owner_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub previous_avatar_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub previous_current_avatar_image_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub previous_current_avatar_thumbnail_image_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub previous_current_avatar_tags: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub owner_user_id: Option<String>,
    /// 合流查询专用：该行在自己账号表里的真实 row id。
    ///
    /// 合流行的 `row_id` 是跨账号的全局编码 id（见 [`FeedCursorInput`]），
    /// 需要真实 id 时读这里。单账号查询恒为 `None`，旧输出不变。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_row_id: Option<i64>,
    /// 群组变化（type = "GroupChange"）专用：`"joined"` / `"left"`。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub change_type: Option<String>,
    /// 共同好友事件（type = "MutualFriend"）专用：刚与关注玩家成为好友的我的好友。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub friend_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub friend_display_name: Option<String>,
}

pub struct FeedLiveQueryMatcher {
    current_user_id: String,
    /// 实时匹配的 owner 门：`None` = 只放行当前账号（旧语义）；
    /// `Some` = 只放行列表内账号的实时条目（多账号合流）。
    owner_user_ids: Option<HashSet<String>>,
    filters: Vec<FeedFilter>,
    search: String,
    date_from: String,
    date_to: String,
    favorites_only: bool,
    favorite_user_ids: HashSet<String>,
    scoped_user_ids: HashSet<String>,
    excluded_user_ids: HashSet<String>,
    location_hidden_user_ids: HashSet<String>,
    max_rows: Option<usize>,
}

#[derive(Clone, Copy)]
pub struct FeedLiveQueryParts<'a> {
    pub current_user_id: &'a str,
    /// 实时匹配关注的账号列表：`None`/空 = 仅当前账号；`Some` = 列表内账号。
    pub owner_user_ids: Option<&'a [OwnerId]>,
    pub filters: &'a [FeedFilter],
    pub search: &'a str,
    pub date_from: &'a str,
    pub date_to: &'a str,
    pub favorites_only: bool,
    pub favorite_user_ids: &'a [String],
    pub scoped_user_ids: &'a [String],
    pub excluded_user_ids: &'a [String],
    pub location_hidden_user_ids: &'a [String],
    pub max_rows: i64,
}

impl FeedLiveQueryMatcher {
    pub fn for_latest(query: &FeedLatestQueryInput) -> Self {
        Self::from_parts(FeedLiveQueryParts {
            current_user_id: &query.user_id,
            owner_user_ids: query.owner_user_ids.as_deref(),
            filters: &query.filters,
            search: "",
            date_from: "",
            date_to: "",
            favorites_only: query.favorites_only,
            favorite_user_ids: &query.favorite_user_ids,
            scoped_user_ids: &query.scoped_user_ids,
            excluded_user_ids: &query.excluded_user_ids,
            location_hidden_user_ids: &query.location_hidden_user_ids,
            max_rows: query.max_rows,
        })
    }

    pub fn for_search(query: &FeedSearchQueryInput) -> Self {
        Self::from_parts(FeedLiveQueryParts {
            current_user_id: &query.user_id,
            owner_user_ids: query.owner_user_ids.as_deref(),
            filters: &query.filters,
            search: &query.search,
            date_from: &query.date_from,
            date_to: &query.date_to,
            favorites_only: query.favorites_only,
            favorite_user_ids: &query.favorite_user_ids,
            scoped_user_ids: &query.scoped_user_ids,
            excluded_user_ids: &query.excluded_user_ids,
            location_hidden_user_ids: &query.location_hidden_user_ids,
            max_rows: query.max_rows,
        })
    }

    pub fn from_parts(parts: FeedLiveQueryParts<'_>) -> Self {
        Self {
            current_user_id: normalize_text(parts.current_user_id),
            owner_user_ids: normalize_owner_ids(parts.owner_user_ids),
            filters: parts.filters.to_vec(),
            search: parts.search.to_string(),
            date_from: parts.date_from.to_string(),
            date_to: parts.date_to.to_string(),
            favorites_only: parts.favorites_only,
            favorite_user_ids: normalize_user_ids(parts.favorite_user_ids),
            scoped_user_ids: normalize_user_ids(parts.scoped_user_ids),
            excluded_user_ids: normalize_user_ids(parts.excluded_user_ids),
            location_hidden_user_ids: normalize_user_ids(parts.location_hidden_user_ids),
            max_rows: (parts.max_rows > 0).then_some(parts.max_rows as usize),
        }
    }

    pub fn matches(&self, entry: &FeedLiveEntry) -> bool {
        let Some(entry_filter) = entry.filter() else {
            return false;
        };

        if !self.matches_owner(entry.owner_user_id()) {
            return false;
        }
        // 共同好友四类（MutualFriend / MutualFriendshipStart /
        // MutualFriendshipEnd / MutualOptOut）与其它类别一致：空过滤（默认
        // 视图）全部放行，只有显式过滤时才按类别裁剪。持久化侧
        // `feed_filter_flags` 保持同样语义。
        if !self.filters.is_empty() && !self.filters.contains(&entry_filter) {
            return false;
        }

        let user_id = entry.user_id();
        if self.favorites_only && (user_id.is_empty() || !self.favorite_user_ids.contains(user_id))
        {
            return false;
        }
        if !self.scoped_user_ids.is_empty() && !self.scoped_user_ids.contains(user_id) {
            return false;
        }
        if !user_id.is_empty() && self.excluded_user_ids.contains(user_id) {
            return false;
        }
        if entry_filter == FeedFilter::Gps
            && !user_id.is_empty()
            && self.location_hidden_user_ids.contains(user_id)
        {
            return false;
        }

        let created_at = entry.created_at();
        if !self.date_from.trim().is_empty()
            && !created_at.is_empty()
            && created_at < self.date_from.as_str()
        {
            return false;
        }
        if !self.date_to.trim().is_empty()
            && !created_at.is_empty()
            && created_at > self.date_to.as_str()
        {
            return false;
        }

        feed_search_matches(entry, &self.search)
    }

    pub fn max_rows(&self) -> Option<usize> {
        self.max_rows
    }

    /// 条目 owner 是否在本次查询关注的账号范围内。
    ///
    /// - `owner_user_ids = None`：只放行当前账号（空 owner 视为旧缓存条目，宽容放行）。
    /// - `owner_user_ids = Some`：只放行列表内账号；空 owner 的旧条目仅当当前账号
    ///   也在列表内时放行（读取侧对旧数据保持宽容）。
    pub fn matches_owner(&self, owner_user_id: &str) -> bool {
        let owner_user_id = owner_user_id.trim();
        match self.owner_user_ids.as_ref() {
            None => owner_user_id.is_empty() || owner_user_id == self.current_user_id.as_str(),
            Some(owner_user_ids) => {
                if owner_user_id.is_empty() {
                    owner_user_ids.contains(self.current_user_id.as_str())
                } else {
                    owner_user_ids.contains(owner_user_id)
                }
            }
        }
    }

    pub fn matches_user_scope(&self, user_id: &str) -> bool {
        (self.scoped_user_ids.is_empty() || self.scoped_user_ids.contains(user_id))
            && (user_id.is_empty() || !self.excluded_user_ids.contains(user_id))
    }
}

fn normalize_user_ids(user_ids: &[String]) -> HashSet<String> {
    user_ids
        .iter()
        .map(normalize_text)
        .filter(|user_id| !user_id.is_empty())
        .collect()
}

/// 规范化 owner 列表：去空白、去空值、去重；空列表等价于 `None`（单账号语义）。
fn normalize_owner_ids(owner_user_ids: Option<&[OwnerId]>) -> Option<HashSet<String>> {
    let owners = owner_user_ids
        .into_iter()
        .flatten()
        .map(|owner_user_id| normalize_text(owner_user_id.as_str()))
        .filter(|owner_user_id| !owner_user_id.is_empty())
        .collect::<HashSet<_>>();
    (!owners.is_empty()).then_some(owners)
}

fn feed_search_matches(entry: &FeedLiveEntry, search: &str) -> bool {
    let query = search.trim().to_uppercase();
    if query.is_empty() {
        return true;
    }

    if let Some(owner_id) = entry.avatar_owner_id() {
        let user_id = entry.user_id();
        if !user_id.is_empty()
            && !owner_id.is_empty()
            && ((query == "PRIVATE" && user_id == owner_id)
                || (query == "PUBLIC" && user_id != owner_id))
        {
            return true;
        }
    }

    if (query.starts_with("WRLD_") || query.starts_with("GRP_"))
        && entry.location().to_uppercase().contains(&query)
    {
        return true;
    }

    entry
        .search_fields()
        .iter()
        .any(|value| value.to_uppercase().contains(&query))
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WorldFriendVisitsOutput {
    pub friend_count: i64,
    pub last_visited_at: String,
    pub friends: Vec<WorldFriendVisitRow>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WorldFriendVisitRow {
    pub user_id: String,
    pub display_name: String,
    pub visit_count: i64,
    pub last_visited_at: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WorldRecentFriendCountRow {
    pub world_id: String,
    pub friend_count: i64,
}
