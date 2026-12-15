//! 好友序号（`friend_number`）按官方好友序重编 / 修复。
//!
//! 官方好友序 = `currentUser.friends` 数组的顺序（按添加好友先后），与
//! `CurrentUserSnapshotView::friend_ids` 完全同源。持久层只负责「给我一串
//! 有序 id，我把号改成 1..=N 并把名册里多出来的行接在后面」；这里负责
//! 拿官方序、决定什么时候可以动号。
//!
//! 什么时候可以动号（非常重要）：
//!
//! - 手动修复命令：用户在界面上明确要求重编，直接做；
//! - 自动修复：**只有**该账号在「待修复列表」里才做（旧库导入时由持久层的
//!   `legacy_vrcx::mark_friend_numbers_repair_pending` 登记）。
//!
//! 没有标记的账号绝不重编：库里的号可能是用户自己认得的正确序号，历史版本
//! 冲掉号的事故已经证明「无条件整表重编」会毁数据。

use serde::{Deserialize, Serialize};
use serde_json::Value;
use vrcx_0_application_core::{ConfigStore, Error, Result};

use super::super::{
    execute_vrchat_json_request, normalize_text, ActingBaselineContext, BaselineActingSend,
    SocialBaselineDeps,
};
use super::current_user_snapshot::CurrentUserSnapshotView;
use crate::RealtimeStore;

/// 待修复账号列表：机器级配置，值是账号表前缀的 JSON 数组。
///
/// 与持久层 `legacy_vrcx` 里的 `FRIEND_NUMBER_REPAIR_PENDING_CONFIG_KEY`
/// 指向同一行（`config:vrcx_friendnumberrepairpendingusers`）；这里用不带
/// `config:` 前缀的写法，走配置仓储默认的 `vrcx_` 归一化。
pub(crate) const FRIEND_NUMBER_REPAIR_PENDING_CONFIG_KEY: &str = "friendNumberRepairPendingUsers";

/// 持久层重编的计数回执（不做序列化，只在层间传递）。
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct FriendNumberRenumberOutput {
    pub total: i64,
    /// 落在官方序号段 `1..=N` 里的行数（=N），不是改动行数。
    pub renumbered: i64,
    pub appended: i64,
    /// 序号真正被改写的行数（`renumbered` 段 + `appended` 段里被重排的行）。
    pub changed: i64,
}

/// 一次好友序号修复的结果（命令返回值，前端要拿到它渲染结果提示）。
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FriendNumberRepairOutput {
    /// 名册总行数。
    pub total: i64,
    /// 落在官方好友序 `1..=N` 段里的行数（=N，通常等于好友总数）。
    /// 这是「官方序号段的行数」，不是改动行数。
    pub renumbered: i64,
    /// 不在官方好友序里、保留并接在 N 之后的行数。
    pub appended: i64,
    /// 序号真正被调整的行数：前端「调整了 N 位」应显示这个值。
    pub changed: i64,
    /// 本次拿到的官方好友序长度（`currentUser.friends` 的条目数）。
    pub ordered_count: i64,
}

/// 解析修复目标账号：命令层「只能修自己账号的数据」的唯一判定点。
///
/// - `acting_user_id` 为空（前端不指定）→ 用活跃会话的账号；
/// - 指定了就只用它（后续动作身份适配器会拒绝未保存 / 凭据缺失的账号）；
/// - 两者都拿不到（账号 id 为空）直接拒绝——宁可不修，也不能猜一个账号去改号。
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

/// 账号的好友名册表前缀，规则与持久层 `normalize_user_table_prefix` 一致：
/// 去掉 `-` / `_`，数字开头时补一个 `_`。旧库导入登记的就是这个形态。
pub(crate) fn user_friend_table_prefix(user_id: &str) -> String {
    let mut prefix = user_id.trim().replace(['-', '_'], "");
    if prefix
        .chars()
        .next()
        .map(|ch| ch.is_ascii_digit())
        .unwrap_or(false)
    {
        prefix = format!("_{prefix}");
    }
    prefix
}

fn read_pending_prefixes(config: &dyn ConfigStore) -> Vec<String> {
    match config.get_json(
        FRIEND_NUMBER_REPAIR_PENDING_CONFIG_KEY,
        Value::Array(Vec::new()),
    ) {
        Ok(value) => value
            .as_array()
            .map(|values| {
                values
                    .iter()
                    .filter_map(Value::as_str)
                    .map(|prefix| prefix.trim().to_string())
                    .filter(|prefix| !prefix.is_empty())
                    .collect()
            })
            .unwrap_or_default(),
        Err(error) => {
            tracing::warn!("friend number repair pending list read failed: {error}");
            Vec::new()
        }
    }
}

fn write_pending_prefixes(config: &dyn ConfigStore, prefixes: Vec<String>) -> Result<()> {
    if prefixes.is_empty() {
        return config.remove(FRIEND_NUMBER_REPAIR_PENDING_CONFIG_KEY);
    }
    config.set_json(
        FRIEND_NUMBER_REPAIR_PENDING_CONFIG_KEY,
        &Value::Array(prefixes.into_iter().map(Value::String).collect()),
    )
}

/// 该账号是否在「待按官方好友序重编」名单里。
pub(crate) fn friend_number_repair_pending(config: &dyn ConfigStore, user_id: &str) -> bool {
    let prefix = user_friend_table_prefix(user_id);
    !prefix.is_empty()
        && read_pending_prefixes(config)
            .iter()
            .any(|pending| pending == &prefix)
}

/// 登记一个待修复账号（旧库导入外的入口：测试与未来的一次性维护任务）。
pub fn record_friend_number_repair_pending(config: &dyn ConfigStore, user_id: &str) -> Result<()> {
    let prefix = user_friend_table_prefix(user_id);
    if prefix.is_empty() {
        return Err(Error::Custom(
            "Friend number repair requires an owner user id.".into(),
        ));
    }
    let mut prefixes = read_pending_prefixes(config);
    if !prefixes.iter().any(|pending| pending == &prefix) {
        prefixes.push(prefix);
        prefixes.sort();
        write_pending_prefixes(config, prefixes)?;
    }
    Ok(())
}

/// 消费掉该账号的待修复标记（重编成功后调用）。
pub(crate) fn clear_friend_number_repair_pending(
    config: &dyn ConfigStore,
    user_id: &str,
) -> Result<()> {
    let prefix = user_friend_table_prefix(user_id);
    if prefix.is_empty() {
        return Ok(());
    }
    let mut prefixes = read_pending_prefixes(config);
    let before = prefixes.len();
    prefixes.retain(|pending| pending != &prefix);
    if prefixes.len() == before {
        return Ok(());
    }
    write_pending_prefixes(config, prefixes)
}

/// 基线里消费待修复标记：有标记才重编，成功才清标记。
///
/// 失败只记日志、保留标记：下一轮基线（或用户手动修复）还会再试，
/// 绝不因为一次写库失败把「号已经乱了」的事实忘掉。
pub(crate) fn consume_pending_friend_number_repair(
    store: &dyn RealtimeStore,
    config: &dyn ConfigStore,
    user_id: &str,
    official_ids: &[String],
) {
    if official_ids.is_empty() || !friend_number_repair_pending(config, user_id) {
        return;
    }
    match store.friend_log_current_renumber(user_id, official_ids) {
        Ok(result) => {
            tracing::info!(
                user_id,
                total = result.total,
                renumbered = result.renumbered,
                appended = result.appended,
                changed = result.changed,
                "friend numbers repaired to the official friend order"
            );
            if let Err(error) = clear_friend_number_repair_pending(config, user_id) {
                tracing::warn!("friend number repair flag clear failed: {error}");
            }
        }
        Err(error) => {
            tracing::warn!("friend number repair failed, flag kept for a later retry: {error}")
        }
    }
}

/// 拿 `currentUser` 的官方好友序（`friends` 数组顺序）。
///
/// 与好友名册基线同一个 remote request + 同一套快照解析；`friends` 缺失
/// （载荷不完整）时报错——官方序不完整时重编会把号钉到错的顺序上。
pub async fn fetch_official_friend_order(
    deps: &SocialBaselineDeps,
    endpoint: &str,
    acting: Option<BaselineActingSend>,
) -> Result<(String, Vec<String>)> {
    let acting_context = acting.map(|send| ActingBaselineContext { send });
    let current_user = execute_vrchat_json_request(
        deps,
        acting_context.as_ref(),
        deps.remote_requests.current_user(endpoint.to_string())?,
    )
    .await?;
    let view = CurrentUserSnapshotView::from_raw(&current_user);
    if !view.has_friend_list {
        return Err(Error::Custom(
            "VRChat did not return a complete friend list; friend numbers were not repaired."
                .into(),
        ));
    }
    if view.friend_ids.is_empty() {
        return Err(Error::Custom(
            "VRChat returned an empty friend list; friend numbers were not repaired.".into(),
        ));
    }
    Ok((view.user_id, view.friend_ids))
}

/// 手动修复入口：按官方好友序重编 `user_id` 名册里的好友序号。
///
/// 拿不到官方好友序（请求失败 / `friends` 缺失 / 空列表）就整体报错，
/// 绝不做「部分重编」；账号 id 对不上（拿回来的是别的账号）同样拒绝。
pub async fn repair_friend_numbers(
    deps: &SocialBaselineDeps,
    user_id: &str,
    endpoint: &str,
    acting: Option<BaselineActingSend>,
) -> Result<FriendNumberRepairOutput> {
    let user_id = normalize_text(user_id);
    if user_id.is_empty() {
        return Err(Error::Custom(
            "Friend number repair requires an owner user id.".into(),
        ));
    }
    let (current_user_id, official_ids) =
        fetch_official_friend_order(deps, endpoint, acting).await?;
    let current_user_id = normalize_text(current_user_id);
    if !current_user_id.is_empty() && current_user_id != user_id {
        return Err(Error::Custom(format!(
            "Friend number repair refused: VRChat returned the friend list of {current_user_id}, not {user_id}."
        )));
    }

    let renumbered = deps
        .store
        .friend_log_current_renumber(&user_id, &official_ids)?;
    // 手动修复成功即视为已修复：把可能残留的自动修复标记一并清掉，
    // 免得下一轮基线再重编一次。
    if let Err(error) = clear_friend_number_repair_pending(deps.config.as_ref(), &user_id) {
        tracing::warn!("friend number repair flag clear failed: {error}");
    }
    Ok(FriendNumberRepairOutput {
        total: renumbered.total,
        renumbered: renumbered.renumbered,
        appended: renumbered.appended,
        changed: renumbered.changed,
        ordered_count: official_ids.len() as i64,
    })
}

#[cfg(test)]
mod tests;
