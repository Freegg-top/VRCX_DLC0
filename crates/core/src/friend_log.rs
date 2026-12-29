use crate::text::first_non_empty;
use crate::trust::trust_level_changed;

#[derive(Clone, Copy, Debug)]
pub struct FriendLogUpsertInput<'a> {
    pub target_user_id: &'a str,
    pub display_name: &'a str,
    pub trust_level: &'a str,
    pub friend_number: i64,
    /// 名册头像 URL（缩略图尺寸）；空串表示本次没有头像信息，保留已有值。
    pub avatar_url: &'a str,
    /// 好友档案子集 JSON（`friend_profile_json` 的产品）；None / 空串表示
    /// 本次事件没有档案信息，保留已有值。
    pub profile_json: Option<&'a str>,
    pub force_history: bool,
}

#[derive(Clone, Copy, Debug)]
pub struct FriendLogCurrent<'a> {
    pub display_name: &'a str,
    pub trust_level: &'a str,
    pub friend_number: i64,
    pub avatar_url: &'a str,
    pub profile_json: Option<&'a str>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FriendLogEntryType {
    Friend,
    Unfriend,
    FriendRequest,
    CancelFriendRequest,
    DisplayName,
    TrustLevel,
}

impl FriendLogEntryType {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Friend => "Friend",
            Self::Unfriend => "Unfriend",
            Self::FriendRequest => "FriendRequest",
            Self::CancelFriendRequest => "CancelFriendRequest",
            Self::DisplayName => "DisplayName",
            Self::TrustLevel => "TrustLevel",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FriendLogHistoryPlan {
    pub entry_type: FriendLogEntryType,
    pub previous_display_name: String,
    pub previous_trust_level: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FriendLogUpsertPlan {
    pub user_id: String,
    pub display_name: String,
    pub trust_level: String,
    pub friend_number: i64,
    /// 合并后的名册头像 URL：入参为空串时沿用已有值（空串不覆盖）。
    pub avatar_url: String,
    /// 合并后的档案 JSON：入参为 None / 空串时沿用已有值（空不覆盖）。
    pub profile_json: Option<String>,
    pub history: Vec<FriendLogHistoryPlan>,
}

pub fn plan_friend_log_upsert<E>(
    entry: FriendLogUpsertInput<'_>,
    existing: Option<FriendLogCurrent<'_>>,
    next_friend_number: impl FnOnce() -> Result<i64, E>,
) -> Result<Option<FriendLogUpsertPlan>, E> {
    let user_id = entry.target_user_id.trim();
    if user_id.is_empty() {
        return Ok(None);
    }
    // 序号以库内值为准：已有行不允许被事件载荷 / 内存临时序号改写
    // （`$friendNumber` 会被实时投影、WS 补丁一路带下来，过去的
    // `entry.friend_number > 0` 优先规则会让内存临时序号反复盖掉库里的
    // 官方好友序）。只有新行才接受传入值，否则分配新序号。
    let friend_number = match existing {
        Some(existing) => existing.friend_number,
        None if entry.friend_number > 0 => entry.friend_number,
        None => next_friend_number()?,
    };
    let existing_display_name = existing.map_or("", |existing| existing.display_name.trim());
    let entry_display_name = entry.display_name.trim();
    let display_name = if !entry_display_name.is_empty() && entry_display_name != "Unknown" {
        entry_display_name
    } else if !existing_display_name.is_empty() && existing_display_name != "Unknown" {
        existing_display_name
    } else {
        "Unknown"
    };
    let existing_trust_level = existing.map_or("", |existing| existing.trust_level.trim());
    let trust_level = first_non_empty([entry.trust_level, existing_trust_level, "Visitor"]);
    // 头像与展示名同理：空串不覆盖已有值，避免没有头像信息的数据源
    // （例如旧事件 / 精简补丁）把已知头像清空成黑头像。
    let existing_avatar_url = existing.map_or("", |existing| existing.avatar_url);
    let avatar_url = first_non_empty([entry.avatar_url, existing_avatar_url]);
    // 档案 JSON 同款语义：本次没有档案信息（None / 空白）时沿用已有值，
    // 避免状态 / 资料补丁把整份档案快照清空。
    let profile_json = entry
        .profile_json
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .or_else(|| {
            existing
                .and_then(|existing| existing.profile_json.map(str::to_string))
                .filter(|value| !value.trim().is_empty())
        });
    let history_row = |entry_type, previous_display_name: &str, previous_trust_level: &str| {
        FriendLogHistoryPlan {
            entry_type,
            previous_display_name: previous_display_name.to_string(),
            previous_trust_level: previous_trust_level.to_string(),
        }
    };
    let mut history = Vec::new();
    if existing.is_some() {
        let renamed = !existing_display_name.is_empty()
            && existing_display_name != "Unknown"
            && display_name != "Unknown"
            && display_name != existing_display_name;
        if renamed {
            history.push(history_row(
                FriendLogEntryType::DisplayName,
                existing_display_name,
                "",
            ));
        }
        if trust_level_changed(existing_trust_level, trust_level) {
            history.push(history_row(
                FriendLogEntryType::TrustLevel,
                "",
                existing_trust_level,
            ));
        }
        if entry.force_history {
            history.push(history_row(FriendLogEntryType::Friend, "", ""));
        }
    } else {
        history.push(history_row(FriendLogEntryType::Friend, "", ""));
    }
    Ok(Some(FriendLogUpsertPlan {
        user_id: user_id.to_string(),
        display_name: display_name.to_string(),
        trust_level: trust_level.to_string(),
        friend_number,
        avatar_url: avatar_url.to_string(),
        profile_json,
        history,
    }))
}

#[cfg(test)]
mod tests;
