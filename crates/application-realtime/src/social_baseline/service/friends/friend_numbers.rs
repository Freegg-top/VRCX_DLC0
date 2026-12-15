//! 好友序号（`friend_number`）按添加好友先后重编 / 修复。
//!
//! 「添加先后」以应用记录的好友事件时间为准：取 `{prefix}_friend_log_history`
//! 里每个好友**最近一次** `Friend` 事件的 `created_at` 升序（被删过又重新
//! 加回时取最近一次，即当前这段好友关系的建立时间）。没有 `Friend` 事件
//! 记录的好友拿不到添加时间，用 `GET /auth/user` 的 `friends` 数组顺序兜底
//! （保留它们在好友数组里的相对位置）。
//!
//! 持久层只负责「给我一串有序 id，我把号改成 1..=N 并把名册里多出来的行接
//! 在后面」；这里负责拿好友集合、排出添加先后顺序后交给持久层。
//!
//! 只有手动修复命令会动号（用户在界面上明确要求重编）：旧库导入不再登记
//! 待修复、增量基线也不再自动重编——库里的号可能是用户自己认得的正确序号，
//! 历史版本冲掉号的事故已经证明「无条件整表重编」会毁数据。

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use vrcx_0_application_core::{Error, Result};

use super::super::{
    execute_vrchat_json_request, normalize_text, ActingBaselineContext, BaselineActingSend,
    SocialBaselineDeps,
};
use super::current_user_snapshot::CurrentUserSnapshotView;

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
    /// 本次拿到的官方好友集合长度（`currentUser.friends` 去重后的条目数）。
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

/// 按「添加好友先后」排序。
///
/// - 主序：`latest_friend_event_times` 是每个好友最近一次 `Friend` 事件时间；
///   有时间的好友按时间升序排，同一时间按 `/auth/user` 的 `friends` 数组位置
///   稳定排。
/// - 兜底：没有 Friend 事件（拿不到添加时间）的好友保留它们在 `friends`
///   数组里的相对位置，不把旧好友硬挪到队尾；全部拿不到时结果就是
///   `friends` 数组顺序。
fn order_by_friend_added_events(
    fallback_ids: &[String],
    latest_friend_event_times: &HashMap<String, String>,
) -> Vec<String> {
    let fallback_position: HashMap<&str, usize> = fallback_ids
        .iter()
        .enumerate()
        .map(|(index, friend_id)| (friend_id.as_str(), index))
        .collect();
    let mut timed: Vec<&String> = fallback_ids
        .iter()
        .filter(|friend_id| latest_friend_event_times.contains_key(friend_id.as_str()))
        .collect();
    timed.sort_by(|left, right| {
        let left_time = latest_friend_event_times
            .get(left.as_str())
            .map(String::as_str)
            .unwrap_or_default();
        let right_time = latest_friend_event_times
            .get(right.as_str())
            .map(String::as_str)
            .unwrap_or_default();
        left_time.cmp(right_time).then_with(|| {
            let left_position = fallback_position
                .get(left.as_str())
                .copied()
                .unwrap_or(usize::MAX);
            let right_position = fallback_position
                .get(right.as_str())
                .copied()
                .unwrap_or(usize::MAX);
            left_position.cmp(&right_position)
        })
    });

    let mut timed_iter = timed.into_iter();
    let mut ordered = Vec::with_capacity(fallback_ids.len());
    for friend_id in fallback_ids {
        if latest_friend_event_times.contains_key(friend_id.as_str()) {
            if let Some(next) = timed_iter.next() {
                ordered.push(next.clone());
            }
        } else {
            ordered.push(friend_id.clone());
        }
    }
    ordered
}

/// 拿好友集合与兜底顺序：`currentUser.friends` 数组。
///
/// `friends` 缺失（载荷不完整）或为空时整体报错——官方好友集合不完整时
/// 重编会把号钉到错的顺序上。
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

/// 手动修复入口：按添加好友先后（以应用记录的好友事件时间为准）重编
/// `user_id` 名册里的好友序号。
///
/// 官方好友集合（`/auth/user` 的 `friends`）缺失 / 为空 / 账号 id 对不上
/// 就整体报错，绝不做「部分重编」；主序取应用记录里每个好友最近一次
/// `Friend` 事件的时间，拿不到该来源的行用 `friends` 数组顺序兜底。
/// 库里多出来的行由持久层接在官方序之后。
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
    let (current_user_id, fallback_ids) =
        fetch_official_friend_order(deps, endpoint, acting).await?;
    let current_user_id = normalize_text(current_user_id);
    if !current_user_id.is_empty() && current_user_id != user_id {
        return Err(Error::Custom(format!(
            "Friend number repair refused: VRChat returned the friend list of {current_user_id}, not {user_id}."
        )));
    }

    let latest_friend_event_times = match deps.store.friend_log_latest_friend_event_times(&user_id)
    {
        Ok(times) => times,
        Err(error) => {
            tracing::warn!(
                "friend log event times read failed; falling back to the currentUser friends order: {error}"
            );
            HashMap::new()
        }
    };
    let ordered_ids = order_by_friend_added_events(&fallback_ids, &latest_friend_event_times);

    let renumbered = deps
        .store
        .friend_log_current_renumber(&user_id, &ordered_ids)?;
    Ok(FriendNumberRepairOutput {
        total: renumbered.total,
        renumbered: renumbered.renumbered,
        appended: renumbered.appended,
        changed: renumbered.changed,
        ordered_count: ordered_ids.len() as i64,
    })
}

#[cfg(test)]
mod tests;
