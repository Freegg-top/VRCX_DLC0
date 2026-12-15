//! 好友序号（`friend_number`）从老版 VRCX 数据库恢复。
//!
//! 老库只读能力在 `vrcx-0-persistence` 的 `legacy_vrcx` / `friend_number_restore`；
//! 这里只做账号 id 校验后转发到存储端口。

use serde::{Deserialize, Serialize};
use vrcx_0_application_core::{Error, Result};

use super::super::{normalize_text, SocialBaselineDeps};

/// 从老版 VRCX 数据库恢复原始好友序号的预览结果（命令返回值）。
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FriendNumberLegacyRestorePreview {
    pub available: bool,
    pub reason: Option<String>,
    pub legacy_db_path: Option<String>,
    /// 老库当前名册里 user_id 与目标当前名册精确匹配的行数。
    pub matched: i64,
    /// 其中老库序号有效且与目标当前序号不同的行数。
    pub to_change: i64,
    /// 其中老库序号有效且与目标当前序号相同的行数。
    pub unchanged: i64,
    /// 目标有、老库没有（导入后新加的好友）。
    pub target_only: i64,
    /// 老库有、目标没有（已删好友，不复活）。
    pub legacy_only: i64,
    /// 老库里序号为空 / ≤0 / 非整数的行数。
    pub invalid_source: i64,
    /// 按老号恢复后会出现重复正序号的行数。
    pub conflicts: i64,
    pub current_max: i64,
    pub legacy_max: i64,
    pub history_max: i64,
    pub counter: i64,
}

/// 从老版 VRCX 数据库恢复原始好友序号的结果（命令返回值）。
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FriendNumberLegacyRestoreResult {
    pub total: i64,
    pub changed: i64,
    pub kept_target_only: i64,
    pub reassigned: i64,
    pub backup_path: Option<String>,
}

/// 解析操作目标账号：命令层「只能动自己账号的数据」的唯一判定点。
///
/// - `acting_user_id` 为空（前端不指定）→ 用活跃会话的账号；
/// - 指定了就只用它（后续动作身份适配器会拒绝未保存 / 凭据缺失的账号）；
/// - 两者都拿不到（账号 id 为空）直接拒绝——宁可不操作，也不能猜一个账号去动数据。
pub fn resolve_repair_owner(
    active_user_id: &str,
    acting_user_id: &str,
) -> Result<vrcx_0_core::OwnerId> {
    let acting_user_id = acting_user_id.trim();
    let owner = if acting_user_id.is_empty() {
        active_user_id.trim()
    } else {
        acting_user_id
    };
    if owner.is_empty() {
        return Err(Error::Custom(
            "Friend number repair requires an owner user id.".into(),
        ));
    }
    Ok(vrcx_0_core::OwnerId::new(owner))
}

/// 预览「从老版 VRCX 数据库恢复原始好友序号」：只读本地目标库与老库，不写数据。
pub fn preview_legacy_friend_number_restore(
    deps: &SocialBaselineDeps,
    user_id: &str,
) -> Result<FriendNumberLegacyRestorePreview> {
    let user_id = normalize_text(user_id);
    if user_id.is_empty() {
        return Err(Error::Custom(
            "Friend number legacy restore requires an owner user id.".into(),
        ));
    }
    deps.store.friend_number_legacy_restore_preview(&user_id)
}

/// 应用「从老版 VRCX 数据库恢复原始好友序号」：由持久层先备份目标库，再在
/// 单个写事务里只改匹配行的序号并推进计数器。老库不可用直接报错。
pub fn restore_legacy_friend_numbers(
    deps: &SocialBaselineDeps,
    user_id: &str,
) -> Result<FriendNumberLegacyRestoreResult> {
    let user_id = normalize_text(user_id);
    if user_id.is_empty() {
        return Err(Error::Custom(
            "Friend number legacy restore requires an owner user id.".into(),
        ));
    }
    deps.store.friend_number_legacy_restore_apply(&user_id)
}

#[cfg(test)]
mod tests;
