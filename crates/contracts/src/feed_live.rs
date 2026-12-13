use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::feed::{FeedFilter, FeedRowOutput};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(tag = "type")]
pub enum FeedLiveEntry {
    #[serde(rename_all = "camelCase")]
    Online {
        #[serde(rename = "created_at")]
        created_at: String,
        user_id: String,
        display_name: String,
        location: String,
        world_name: String,
        group_name: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        time: Option<i64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        world_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        display_location: Option<String>,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        owner_user_id: String,
    },
    #[serde(rename_all = "camelCase")]
    Offline {
        #[serde(rename = "created_at")]
        created_at: String,
        user_id: String,
        display_name: String,
        location: String,
        world_name: String,
        group_name: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        time: Option<i64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        world_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        display_location: Option<String>,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        owner_user_id: String,
    },
    #[serde(rename = "GPS", rename_all = "camelCase")]
    Gps {
        #[serde(rename = "created_at")]
        created_at: String,
        user_id: String,
        display_name: String,
        location: String,
        world_name: String,
        previous_location: String,
        time: i64,
        group_name: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        world_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        display_location: Option<String>,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        owner_user_id: String,
    },
    #[serde(rename_all = "camelCase")]
    Status {
        #[serde(rename = "created_at")]
        created_at: String,
        user_id: String,
        display_name: String,
        status: String,
        status_description: String,
        previous_status: String,
        previous_status_description: String,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        owner_user_id: String,
    },
    #[serde(rename_all = "camelCase")]
    Bio {
        #[serde(rename = "created_at")]
        created_at: String,
        user_id: String,
        display_name: String,
        bio: String,
        previous_bio: String,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        owner_user_id: String,
    },
    #[serde(rename_all = "camelCase")]
    Avatar {
        #[serde(rename = "created_at")]
        created_at: String,
        user_id: String,
        display_name: String,
        owner_id: String,
        previous_owner_id: String,
        avatar_name: String,
        previous_avatar_name: String,
        current_avatar_image_url: String,
        previous_current_avatar_image_url: String,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        owner_user_id: String,
    },
    #[serde(rename_all = "camelCase")]
    TrustLevel {
        #[serde(rename = "created_at")]
        created_at: String,
        user_id: String,
        display_name: String,
        trust_level: String,
        previous_trust_level: String,
        friend_number: i64,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        owner_user_id: String,
    },
    #[serde(rename_all = "camelCase")]
    DisplayName {
        #[serde(rename = "created_at")]
        created_at: String,
        user_id: String,
        display_name: String,
        previous_display_name: String,
        friend_number: i64,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        owner_user_id: String,
    },
    #[serde(rename_all = "camelCase")]
    Friend {
        #[serde(rename = "created_at")]
        created_at: String,
        user_id: String,
        display_name: String,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        owner_user_id: String,
    },
    #[serde(rename_all = "camelCase")]
    Unfriend {
        #[serde(rename = "created_at")]
        created_at: String,
        user_id: String,
        display_name: String,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        owner_user_id: String,
    },
    #[serde(rename_all = "camelCase")]
    OnPlayerJoining {
        #[serde(rename = "created_at")]
        created_at: String,
        user_id: String,
        display_name: String,
        location: String,
        traveling_to_location: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        world_name: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        world_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        display_location: Option<String>,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        owner_user_id: String,
    },
    #[serde(rename = "instance.closed", rename_all = "camelCase")]
    InstanceClosed {
        #[serde(rename = "created_at")]
        created_at: String,
        id: String,
        location: String,
        message: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        world_name: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        world_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        display_location: Option<String>,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        owner_user_id: String,
    },
    /// 玩家群组成员变化（VRCX_DLC 原版 groupChangeCoordinator 语义迁移）。
    ///
    /// `change_type` 为 `"joined"` / `"left"`：非好友视角区分不了主动退出与
    /// 群组被隐藏，消失一律报 `"left"`。`group_id` 落在统一行的 location
    /// 列，与既有 `grp_` 前缀的实例搜索/跳转路径对齐。
    #[serde(rename_all = "camelCase")]
    GroupChange {
        #[serde(rename = "created_at")]
        created_at: String,
        user_id: String,
        display_name: String,
        group_id: String,
        group_name: String,
        change_type: String,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        owner_user_id: String,
    },
    /// 关注玩家与我的好友建立好友关系（VRCX_DLC 原版 mutualSyncCoordinator 语义迁移）。
    ///
    /// `user_id` 为被关注的非好友玩家，`friend_id` 为刚与其成为好友的我的好友：
    /// 后台把关注玩家的 mutual 端点结果与我的好友名册比对，新出现的交集即
    /// 产出本事件（一条即双向语义：双方档案的共同好友都会包含对方）。
    #[serde(rename_all = "camelCase")]
    MutualFriend {
        #[serde(rename = "created_at")]
        created_at: String,
        user_id: String,
        display_name: String,
        friend_id: String,
        friend_display_name: String,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        owner_user_id: String,
    },
    /// 我的两个好友 A、B 成为了好友（VRCX_DLC 原版 mutualSyncCoordinator
    /// `FriendshipStart` 语义迁移）。
    ///
    /// `user_id` / `friend_id` 是**按字典序规范化**后的一对（A < B），并非
    /// 「列表所有者 / 对方」：Start/End 在 UI 上是双方对称事件，(A,B) 与
    /// (B,A) 必须落到同一个事件键才能当日去重。
    #[serde(rename_all = "camelCase")]
    MutualFriendshipStart {
        #[serde(rename = "created_at")]
        created_at: String,
        user_id: String,
        display_name: String,
        friend_id: String,
        friend_display_name: String,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        owner_user_id: String,
    },
    /// 我的两个好友 A、B 解除了好友关系（`FriendshipEnd` 语义迁移）。
    ///
    /// 仅当双方 mutual 数据都新鲜且都不含对方边时才产出（双方确认解除），
    /// 字段语义与 [`Self::MutualFriendshipStart`] 一致（字典序规范化的一对）。
    #[serde(rename_all = "camelCase")]
    MutualFriendshipEnd {
        #[serde(rename = "created_at")]
        created_at: String,
        user_id: String,
        display_name: String,
        friend_id: String,
        friend_display_name: String,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        owner_user_id: String,
    },
    /// 好友 A 关闭了「共同好友展示」（mutual 端点返回 403/404，
    /// `MutualOptOut` 语义迁移）。
    ///
    /// 只有 A 一方：`user_id` / `display_name` 即 A。首次抓取就 403 时只记
    /// meta、不产事件（从未见过非 opt-out 状态，不构成状态变化）。
    #[serde(rename_all = "camelCase")]
    MutualOptOut {
        #[serde(rename = "created_at")]
        created_at: String,
        user_id: String,
        display_name: String,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        owner_user_id: String,
    },
}

macro_rules! common_field {
    ($self:ident, $field:ident) => {
        match $self {
            FeedLiveEntry::Online { $field, .. }
            | FeedLiveEntry::Offline { $field, .. }
            | FeedLiveEntry::Gps { $field, .. }
            | FeedLiveEntry::Status { $field, .. }
            | FeedLiveEntry::Bio { $field, .. }
            | FeedLiveEntry::Avatar { $field, .. }
            | FeedLiveEntry::DisplayName { $field, .. }
            | FeedLiveEntry::TrustLevel { $field, .. }
            | FeedLiveEntry::Friend { $field, .. }
            | FeedLiveEntry::Unfriend { $field, .. }
            | FeedLiveEntry::OnPlayerJoining { $field, .. }
            | FeedLiveEntry::InstanceClosed { $field, .. }
            | FeedLiveEntry::GroupChange { $field, .. }
            | FeedLiveEntry::MutualFriend { $field, .. }
            | FeedLiveEntry::MutualFriendshipStart { $field, .. }
            | FeedLiveEntry::MutualFriendshipEnd { $field, .. }
            | FeedLiveEntry::MutualOptOut { $field, .. } => $field,
        }
    };
}

impl FeedLiveEntry {
    pub fn entry_type(&self) -> &'static str {
        match self {
            Self::Online { .. } => "Online",
            Self::Offline { .. } => "Offline",
            Self::Gps { .. } => "GPS",
            Self::Status { .. } => "Status",
            Self::Bio { .. } => "Bio",
            Self::Avatar { .. } => "Avatar",
            Self::TrustLevel { .. } => "TrustLevel",
            Self::DisplayName { .. } => "DisplayName",
            Self::Friend { .. } => "Friend",
            Self::Unfriend { .. } => "Unfriend",
            Self::OnPlayerJoining { .. } => "OnPlayerJoining",
            Self::InstanceClosed { .. } => "instance.closed",
            Self::GroupChange { .. } => "GroupChange",
            Self::MutualFriend { .. } => "MutualFriend",
            Self::MutualFriendshipStart { .. } => "MutualFriendshipStart",
            Self::MutualFriendshipEnd { .. } => "MutualFriendshipEnd",
            Self::MutualOptOut { .. } => "MutualOptOut",
        }
    }

    pub fn filter(&self) -> Option<FeedFilter> {
        match self {
            Self::Online { .. } => Some(FeedFilter::Online),
            Self::Offline { .. } => Some(FeedFilter::Offline),
            Self::Gps { .. } => Some(FeedFilter::Gps),
            Self::Status { .. } => Some(FeedFilter::Status),
            Self::Bio { .. } => Some(FeedFilter::Bio),
            Self::Avatar { .. } => Some(FeedFilter::Avatar),
            Self::GroupChange { .. } => Some(FeedFilter::GroupChange),
            Self::MutualFriend { .. } => Some(FeedFilter::MutualFriend),
            Self::MutualFriendshipStart { .. } => Some(FeedFilter::MutualFriendshipStart),
            Self::MutualFriendshipEnd { .. } => Some(FeedFilter::MutualFriendshipEnd),
            Self::MutualOptOut { .. } => Some(FeedFilter::MutualOptOut),
            Self::DisplayName { .. }
            | Self::TrustLevel { .. }
            | Self::Friend { .. }
            | Self::Unfriend { .. }
            | Self::OnPlayerJoining { .. }
            | Self::InstanceClosed { .. } => None,
        }
    }

    pub fn created_at(&self) -> &str {
        common_field!(self, created_at)
    }

    pub fn owner_user_id(&self) -> &str {
        common_field!(self, owner_user_id)
    }

    pub fn set_owner_user_id(&mut self, value: String) {
        *common_field!(self, owner_user_id) = value;
    }

    pub fn user_id(&self) -> &str {
        match self {
            Self::Online { user_id, .. }
            | Self::Offline { user_id, .. }
            | Self::Gps { user_id, .. }
            | Self::Status { user_id, .. }
            | Self::Bio { user_id, .. }
            | Self::Avatar { user_id, .. }
            | Self::DisplayName { user_id, .. }
            | Self::TrustLevel { user_id, .. }
            | Self::Friend { user_id, .. }
            | Self::Unfriend { user_id, .. }
            | Self::OnPlayerJoining { user_id, .. }
            | Self::GroupChange { user_id, .. }
            | Self::MutualFriend { user_id, .. }
            | Self::MutualFriendshipStart { user_id, .. }
            | Self::MutualFriendshipEnd { user_id, .. }
            | Self::MutualOptOut { user_id, .. } => user_id,
            Self::InstanceClosed { .. } => "",
        }
    }

    pub fn display_name(&self) -> &str {
        match self {
            Self::Online { display_name, .. }
            | Self::Offline { display_name, .. }
            | Self::Gps { display_name, .. }
            | Self::Status { display_name, .. }
            | Self::Bio { display_name, .. }
            | Self::Avatar { display_name, .. }
            | Self::DisplayName { display_name, .. }
            | Self::TrustLevel { display_name, .. }
            | Self::Friend { display_name, .. }
            | Self::Unfriend { display_name, .. }
            | Self::OnPlayerJoining { display_name, .. }
            | Self::GroupChange { display_name, .. }
            | Self::MutualFriend { display_name, .. }
            | Self::MutualFriendshipStart { display_name, .. }
            | Self::MutualFriendshipEnd { display_name, .. }
            | Self::MutualOptOut { display_name, .. } => display_name,
            Self::InstanceClosed { .. } => "",
        }
    }

    pub fn set_display_name(&mut self, value: String) {
        match self {
            Self::Online { display_name, .. }
            | Self::Offline { display_name, .. }
            | Self::Gps { display_name, .. }
            | Self::Status { display_name, .. }
            | Self::Bio { display_name, .. }
            | Self::Avatar { display_name, .. }
            | Self::DisplayName { display_name, .. }
            | Self::TrustLevel { display_name, .. }
            | Self::Friend { display_name, .. }
            | Self::Unfriend { display_name, .. }
            | Self::OnPlayerJoining { display_name, .. }
            | Self::GroupChange { display_name, .. }
            | Self::MutualFriend { display_name, .. }
            | Self::MutualFriendshipStart { display_name, .. }
            | Self::MutualFriendshipEnd { display_name, .. }
            | Self::MutualOptOut { display_name, .. } => *display_name = value,
            Self::InstanceClosed { .. } => {}
        }
    }

    pub fn location(&self) -> &str {
        match self {
            Self::Online { location, .. }
            | Self::Offline { location, .. }
            | Self::Gps { location, .. }
            | Self::OnPlayerJoining { location, .. }
            | Self::InstanceClosed { location, .. } => location,
            // 群组变化的 location 列承载 group_id：对齐 grp_ 前缀的实例
            // 搜索，并保证同轮多条群组动态的内容去重键互不相同。
            Self::GroupChange { group_id, .. } => group_id,
            // 共同好友事件的 location 列承载 friend_id：同轮多条共同好友
            // 事件的内容去重键互不相同，并支持按好友 id 搜索。
            Self::MutualFriend { friend_id, .. }
            | Self::MutualFriendshipStart { friend_id, .. }
            | Self::MutualFriendshipEnd { friend_id, .. } => friend_id,
            // MutualOptOut 只有一方（A 关闭展示），没有 B 可承载。
            Self::MutualOptOut { .. } => "",
            Self::Status { .. }
            | Self::Bio { .. }
            | Self::Avatar { .. }
            | Self::DisplayName { .. }
            | Self::TrustLevel { .. }
            | Self::Friend { .. }
            | Self::Unfriend { .. } => "",
        }
    }

    pub fn group_name(&self) -> &str {
        match self {
            Self::Online { group_name, .. }
            | Self::Offline { group_name, .. }
            | Self::Gps { group_name, .. } => group_name,
            Self::GroupChange { group_name, .. } => group_name,
            Self::MutualFriend { .. }
            | Self::MutualFriendshipStart { .. }
            | Self::MutualFriendshipEnd { .. }
            | Self::MutualOptOut { .. }
            | Self::Status { .. }
            | Self::Bio { .. }
            | Self::Avatar { .. }
            | Self::DisplayName { .. }
            | Self::TrustLevel { .. }
            | Self::Friend { .. }
            | Self::Unfriend { .. }
            | Self::OnPlayerJoining { .. }
            | Self::InstanceClosed { .. } => "",
        }
    }

    pub fn world_name(&self) -> &str {
        match self {
            Self::Online { world_name, .. }
            | Self::Offline { world_name, .. }
            | Self::Gps { world_name, .. } => world_name,
            Self::OnPlayerJoining { world_name, .. } | Self::InstanceClosed { world_name, .. } => {
                world_name.as_deref().unwrap_or_default()
            }
            Self::GroupChange { .. }
            | Self::MutualFriend { .. }
            | Self::MutualFriendshipStart { .. }
            | Self::MutualFriendshipEnd { .. }
            | Self::MutualOptOut { .. }
            | Self::Status { .. }
            | Self::Bio { .. }
            | Self::Avatar { .. }
            | Self::DisplayName { .. }
            | Self::TrustLevel { .. }
            | Self::Friend { .. }
            | Self::Unfriend { .. } => "",
        }
    }

    pub fn set_world_name(&mut self, value: String) {
        match self {
            Self::Online { world_name, .. }
            | Self::Offline { world_name, .. }
            | Self::Gps { world_name, .. } => *world_name = value,
            Self::OnPlayerJoining { world_name, .. } | Self::InstanceClosed { world_name, .. } => {
                *world_name = Some(value)
            }
            Self::GroupChange { .. }
            | Self::MutualFriend { .. }
            | Self::MutualFriendshipStart { .. }
            | Self::MutualFriendshipEnd { .. }
            | Self::MutualOptOut { .. }
            | Self::Status { .. }
            | Self::Bio { .. }
            | Self::Avatar { .. }
            | Self::DisplayName { .. }
            | Self::TrustLevel { .. }
            | Self::Friend { .. }
            | Self::Unfriend { .. } => {}
        }
    }

    pub fn world_id(&self) -> &str {
        match self {
            Self::Online { world_id, .. }
            | Self::Offline { world_id, .. }
            | Self::Gps { world_id, .. }
            | Self::OnPlayerJoining { world_id, .. }
            | Self::InstanceClosed { world_id, .. } => world_id.as_deref().unwrap_or_default(),
            Self::GroupChange { .. }
            | Self::MutualFriend { .. }
            | Self::MutualFriendshipStart { .. }
            | Self::MutualFriendshipEnd { .. }
            | Self::MutualOptOut { .. }
            | Self::Status { .. }
            | Self::Bio { .. }
            | Self::Avatar { .. }
            | Self::DisplayName { .. }
            | Self::TrustLevel { .. }
            | Self::Friend { .. }
            | Self::Unfriend { .. } => "",
        }
    }

    pub fn set_world_id(&mut self, value: String) {
        match self {
            Self::Online { world_id, .. }
            | Self::Offline { world_id, .. }
            | Self::Gps { world_id, .. }
            | Self::OnPlayerJoining { world_id, .. }
            | Self::InstanceClosed { world_id, .. } => *world_id = Some(value),
            Self::GroupChange { .. }
            | Self::MutualFriend { .. }
            | Self::MutualFriendshipStart { .. }
            | Self::MutualFriendshipEnd { .. }
            | Self::MutualOptOut { .. }
            | Self::Status { .. }
            | Self::Bio { .. }
            | Self::Avatar { .. }
            | Self::DisplayName { .. }
            | Self::TrustLevel { .. }
            | Self::Friend { .. }
            | Self::Unfriend { .. } => {}
        }
    }

    pub fn display_location(&self) -> Option<&str> {
        match self {
            Self::Online {
                display_location, ..
            }
            | Self::Offline {
                display_location, ..
            }
            | Self::Gps {
                display_location, ..
            }
            | Self::OnPlayerJoining {
                display_location, ..
            }
            | Self::InstanceClosed {
                display_location, ..
            } => display_location.as_deref(),
            Self::GroupChange { .. }
            | Self::MutualFriend { .. }
            | Self::MutualFriendshipStart { .. }
            | Self::MutualFriendshipEnd { .. }
            | Self::MutualOptOut { .. }
            | Self::Status { .. }
            | Self::Bio { .. }
            | Self::Avatar { .. }
            | Self::DisplayName { .. }
            | Self::TrustLevel { .. }
            | Self::Friend { .. }
            | Self::Unfriend { .. } => None,
        }
    }

    pub fn set_display_location(&mut self, value: String) {
        match self {
            Self::Online {
                display_location, ..
            }
            | Self::Offline {
                display_location, ..
            }
            | Self::Gps {
                display_location, ..
            }
            | Self::OnPlayerJoining {
                display_location, ..
            }
            | Self::InstanceClosed {
                display_location, ..
            } => *display_location = Some(value),
            Self::GroupChange { .. }
            | Self::MutualFriend { .. }
            | Self::MutualFriendshipStart { .. }
            | Self::MutualFriendshipEnd { .. }
            | Self::MutualOptOut { .. }
            | Self::Status { .. }
            | Self::Bio { .. }
            | Self::Avatar { .. }
            | Self::DisplayName { .. }
            | Self::TrustLevel { .. }
            | Self::Friend { .. }
            | Self::Unfriend { .. } => {}
        }
    }

    pub fn correction_id(&self) -> String {
        match self {
            Self::InstanceClosed { id, .. } => format!("id:{id}"),
            // 第 4 段对共同好友四类是 B（`location()` 承载 friend_id）：
            // MutualOptOut 没有 B，第 4 段为空。前端 `feedLiveMergeService` 的
            // `feedRowContentKey` / `feedRowCorrectionId` 对四类共同好友同样
            // 用 `friendId` 作为这一段（见 persistence 的 `feed_row_content_key`）。
            _ => format!(
                "{}:{}:{}:{}:",
                self.entry_type(),
                self.created_at(),
                self.user_id(),
                self.location()
            ),
        }
    }

    /// 跨账号去重键：在 `correction_id()` 的格式前加上 owner_user_id。
    ///
    /// 仅用于后端合流/去重（持久化合并行 vs 实时条目），防止不同账号在同一时刻
    /// 观察到同一事件时被误认为同一条。wire 上的 `correctionId` 保持
    /// `correction_id()` 的旧格式（前端 `feedLiveMergeService` 以该格式做
    /// patch 匹配），因此这里不替换旧键。owner 为空时退化为旧键，读取侧对
    /// 旧数据（无 owner 标记）保持宽容。
    pub fn owner_scoped_correction_id(&self) -> String {
        let owner_user_id = self.owner_user_id().trim();
        let correction_id = self.correction_id();
        if owner_user_id.is_empty() {
            correction_id
        } else {
            format!("{owner_user_id}|{correction_id}")
        }
    }

    pub fn search_fields(&self) -> Vec<&str> {
        match self {
            Self::Online {
                display_name,
                world_name,
                group_name,
                ..
            }
            | Self::Offline {
                display_name,
                world_name,
                group_name,
                ..
            }
            | Self::Gps {
                display_name,
                world_name,
                group_name,
                ..
            } => vec![display_name, world_name, group_name],
            Self::Status {
                display_name,
                status,
                status_description,
                previous_status,
                previous_status_description,
                ..
            } => vec![
                display_name,
                status,
                status_description,
                previous_status,
                previous_status_description,
            ],
            Self::Bio {
                display_name,
                bio,
                previous_bio,
                ..
            } => vec![display_name, bio, previous_bio],
            Self::Avatar {
                display_name,
                avatar_name,
                ..
            } => vec![display_name, avatar_name],
            Self::DisplayName {
                display_name,
                previous_display_name,
                ..
            } => vec![display_name, previous_display_name],
            Self::TrustLevel { display_name, .. }
            | Self::Friend { display_name, .. }
            | Self::Unfriend { display_name, .. } => vec![display_name],
            Self::OnPlayerJoining {
                display_name,
                world_name,
                ..
            } => vec![display_name, world_name.as_deref().unwrap_or_default()],
            Self::InstanceClosed {
                world_name,
                message,
                ..
            } => vec![world_name.as_deref().unwrap_or_default(), message],
            Self::GroupChange {
                display_name,
                group_name,
                ..
            } => vec![display_name, group_name],
            Self::MutualFriend {
                display_name,
                friend_display_name,
                ..
            }
            | Self::MutualFriendshipStart {
                display_name,
                friend_display_name,
                ..
            }
            | Self::MutualFriendshipEnd {
                display_name,
                friend_display_name,
                ..
            } => vec![display_name, friend_display_name],
            Self::MutualOptOut { display_name, .. } => vec![display_name],
        }
    }

    pub fn avatar_owner_id(&self) -> Option<&str> {
        match self {
            Self::Avatar { owner_id, .. } => Some(owner_id),
            _ => None,
        }
    }

    pub fn to_json(&self) -> Value {
        serde_json::to_value(self).expect("feed live entry is always serializable")
    }
}

impl From<&FeedLiveEntry> for FeedRowOutput {
    fn from(entry: &FeedLiveEntry) -> Self {
        let row = FeedRowOutput {
            created_at: optional_text(entry.created_at()),
            user_id: optional_text(entry.user_id()),
            display_name: optional_text(entry.display_name()),
            r#type: optional_text(entry.entry_type()),
            location: optional_text(entry.location()),
            world_name: optional_text(entry.world_name()),
            group_name: optional_text(entry.group_name()),
            owner_user_id: optional_text(entry.owner_user_id()),
            ..FeedRowOutput::default()
        };
        match entry {
            FeedLiveEntry::Online { time, .. } | FeedLiveEntry::Offline { time, .. } => {
                FeedRowOutput { time: *time, ..row }
            }
            FeedLiveEntry::Gps {
                previous_location,
                time,
                ..
            } => FeedRowOutput {
                previous_location: optional_text(previous_location),
                time: Some(*time),
                ..row
            },
            FeedLiveEntry::Status {
                status,
                status_description,
                previous_status,
                previous_status_description,
                ..
            } => FeedRowOutput {
                status: optional_text(status),
                status_description: optional_text(status_description),
                previous_status: optional_text(previous_status),
                previous_status_description: optional_text(previous_status_description),
                ..row
            },
            FeedLiveEntry::Bio {
                bio, previous_bio, ..
            } => FeedRowOutput {
                bio: optional_text(bio),
                previous_bio: optional_text(previous_bio),
                ..row
            },
            FeedLiveEntry::Avatar {
                owner_id,
                previous_owner_id,
                avatar_name,
                previous_avatar_name,
                current_avatar_image_url,
                previous_current_avatar_image_url,
                ..
            } => FeedRowOutput {
                owner_id: optional_text(owner_id),
                previous_owner_id: optional_text(previous_owner_id),
                avatar_name: optional_text(avatar_name),
                previous_avatar_name: optional_text(previous_avatar_name),
                current_avatar_image_url: optional_text(current_avatar_image_url),
                previous_current_avatar_image_url: optional_text(previous_current_avatar_image_url),
                ..row
            },
            FeedLiveEntry::DisplayName { .. }
            | FeedLiveEntry::TrustLevel { .. }
            | FeedLiveEntry::Friend { .. }
            | FeedLiveEntry::Unfriend { .. }
            | FeedLiveEntry::OnPlayerJoining { .. }
            | FeedLiveEntry::InstanceClosed { .. } => row,
            FeedLiveEntry::GroupChange {
                group_id,
                group_name,
                change_type,
                ..
            } => FeedRowOutput {
                location: optional_text(group_id),
                group_name: optional_text(group_name),
                change_type: optional_text(change_type),
                ..row
            },
            FeedLiveEntry::MutualFriend {
                friend_id,
                friend_display_name,
                ..
            } => FeedRowOutput {
                location: optional_text(friend_id),
                friend_id: optional_text(friend_id),
                friend_display_name: optional_text(friend_display_name),
                ..row
            },
            FeedLiveEntry::MutualFriendshipStart {
                friend_id,
                friend_display_name,
                ..
            }
            | FeedLiveEntry::MutualFriendshipEnd {
                friend_id,
                friend_display_name,
                ..
            } => FeedRowOutput {
                location: optional_text(friend_id),
                friend_id: optional_text(friend_id),
                friend_display_name: optional_text(friend_display_name),
                ..row
            },
            // MutualOptOut 只有一方，没有 friend 列。
            FeedLiveEntry::MutualOptOut { .. } => row,
        }
    }
}

fn optional_text(value: &str) -> Option<String> {
    (!value.is_empty()).then(|| value.to_string())
}
