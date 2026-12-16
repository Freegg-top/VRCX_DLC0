//! 每个已保存账号的本地数据量摘要（多账号阶段①读侧）。
//!
//! 这是设计内的显式跨 owner 聚合：`account_overview_list` 只接受调用方给出的
//! 账号列表，并逐个查询该账号自己的 `{prefix}_*` 表；这些表按账号分表、本身
//! 没有 `owner_id` 列，因此不存在"少加 owner_id 过滤"的问题（owner_scoped_queries
//! ratchet 只审计带 `owner_id` 列的表）。除计数外不读取其他账号的业务行。

use vrcx_0_contracts::account::{AccountFriendEntry, AccountOverview, AccountSyncStatus};
use vrcx_0_core::OwnerId;

use crate::activity::parse_activity_time_ms;
use crate::common::{normalize_text, now_iso, row_i64, ParamsBuilder};
use crate::database::DatabaseService;
use crate::realtime::{ensure_realtime_tables, normalize_user_table_prefix};
use crate::Error;

pub fn account_overview_list(
    db: &DatabaseService,
    owner_user_ids: &[OwnerId],
) -> Result<Vec<AccountOverview>, Error> {
    let mut overviews = Vec::new();
    for owner_user_id in owner_user_ids {
        let user_id = normalize_text(owner_user_id.as_str());
        if user_id.is_empty() {
            continue;
        }
        overviews.push(account_overview_get(db, &user_id)?);
    }
    Ok(overviews)
}

pub fn account_overview_get(
    db: &DatabaseService,
    owner_user_id: &str,
) -> Result<AccountOverview, Error> {
    let owner_user_id = normalize_text(owner_user_id);
    let user_prefix = normalize_user_table_prefix(&owner_user_id)?;
    ensure_realtime_tables(db, &user_prefix)?;
    // 轻量 COUNT：好友名册行数、七张 feed 表的总条数、v1/v2 未读通知数。
    // v1 未读 = seen 0 且未过期且**有编号**；v2 未读 = seen 0 且未过期（空 expires_at 视为长期有效）。
    // 没有编号的 v1 行（老库里 id 为空的群组身份变更等）不计入：所有已读写入都按 id 定位，
    // 这样的行永远没法被标记，算进未读只会让「未读 N」清不掉。
    let sql = format!(
        "SELECT \
         (SELECT COUNT(*) FROM {user_prefix}_friend_log_current), \
         (SELECT COUNT(*) FROM {user_prefix}_feed_gps) \
         + (SELECT COUNT(*) FROM {user_prefix}_feed_status) \
         + (SELECT COUNT(*) FROM {user_prefix}_feed_bio) \
         + (SELECT COUNT(*) FROM {user_prefix}_feed_avatar) \
         + (SELECT COUNT(*) FROM {user_prefix}_feed_online_offline) \
         + (SELECT COUNT(*) FROM {user_prefix}_feed_group) \
         + (SELECT COUNT(*) FROM {user_prefix}_feed_mutual), \
         (SELECT COUNT(*) FROM {user_prefix}_notifications \
          WHERE COALESCE(seen, 0) = 0 AND COALESCE(expired, 0) = 0 \
            AND id IS NOT NULL AND trim(id) <> '') \
         + (SELECT COUNT(*) FROM {user_prefix}_notifications_v2 \
          WHERE COALESCE(seen, 0) = 0 \
            AND (expires_at IS NULL OR expires_at = '' OR expires_at > @now))"
    );
    let row = db
        .execute(&sql, &ParamsBuilder::new().set("now", now_iso()).build())?
        .into_iter()
        .next()
        .ok_or_else(|| Error::Database("Account overview count query returned no row.".into()))?;
    Ok(AccountOverview {
        owner_user_id: OwnerId::new(owner_user_id),
        friend_count: row_i64(&row, 0),
        feed_count: row_i64(&row, 1),
        unread_notification_count: row_i64(&row, 2),
        // 温备同步状态由 worker 侧富化（本层只做本地数据量统计）。
        last_synced_at: None,
        sync_status: AccountSyncStatus::Idle,
    })
}

#[cfg(test)]
mod tests;

/// 非活跃账号的好友名册行（user_id + display_name + 头像 URL + 档案子集 +
/// 最后已知在场，多账号好友归属与合流显示用）。
/// 与 `account_overview_list` 同款显式跨 owner 聚合：只按调用方给出的
/// 账号读取其自己的 `{prefix}_friend_log_current`。
///
/// 在场字段的取数路径（`{prefix}_friend_log_current` 本身**没有**在数列，
/// 只有 user_id / display_name / trust_level / friend_number / avatar_url /
/// profile_json）：
/// - `state` / `location` / `lastSeenAt`：优先取该账号自己的
///   `{prefix}_friend_presence_state`（第二通道连接时的全量名册刷新、WS 在场
///   变化与温备对账写入的三档快照 `online` / `active` / `offline`）。它是
///   「最近一次被观察到的真实在场」，能表达 `active`（在线但不在游戏里），
///   也能纠正「好友在离线期间上下线」造成的落库快照停滞；
/// - 快照行缺失、或该好友的 `{prefix}_feed_online_offline` 最近一条事件比快照
///   更晚（旧库 / 只写了事件的路径）时，回退到事件回放：`type` 归一化成小写，
///   位置取最后已知位置（最后状态是离线时不给位置，避免误导 UI）；
/// - `lastSeenAt`：快照的观察时间，或最近一条在线/离线动态的 `created_at`。
/// - `onlineSinceMs`：当前这次在线会话的起点（epoch 毫秒）。只有最终档是在场
///   且最近一条在场事件本身就是 `Online` 时给出（见 [`current_online_since_ms`]）；
///   离线 / 无事件 / 起点未知一律 None，前端回退到最后活跃时间。
///
/// 档案字段（签名 / 头像框 / 铭牌特效 / 资料特效 / 横幅 / 图标 / 徽章）来自
/// `profile_json`，由 `AccountFriendEntry::apply_profile_json` 平铺；解析失败
/// 整组保持 None，不影响在场字段与名册本身。
///
/// 信任等级来自 `trust_level` 列（温备同步 / 主通道 upsert 写入，词表与
/// VRChat 用户档案一致）。列缺失由 `ensure_realtime_tables` 的幂等迁移补上，
/// NULL / 空串统一归一成 None（前端按「未知」处理）。
pub fn account_friend_roster_rows(
    db: &DatabaseService,
    owner_user_id: &str,
) -> Result<Vec<AccountFriendEntry>, Error> {
    let owner_user_id = normalize_text(owner_user_id);
    if owner_user_id.is_empty() {
        return Ok(Vec::new());
    }
    let user_prefix = normalize_user_table_prefix(&owner_user_id)?;
    ensure_realtime_tables(db, &user_prefix)?;
    // 头像 / 档案列由 ALTER 补列，旧库可能为 NULL，统一兜底成空串 / None。
    // 在场子查询按 (user_id, created_at) 索引取每人最近一行；同一时间戳用
    // 自增 id 决胜，保证结果稳定。在场快照表按 user_id LEFT JOIN（缺失 = 回退事件回放）。
    let sql = format!(
        "SELECT c.user_id, COALESCE(c.display_name, ''), COALESCE(c.avatar_url, ''), \
         (SELECT o.type FROM {user_prefix}_feed_online_offline o WHERE o.user_id = c.user_id ORDER BY COALESCE(julianday(o.created_at), 0) DESC, o.id DESC LIMIT 1), \
         (SELECT o.created_at FROM {user_prefix}_feed_online_offline o WHERE o.user_id = c.user_id ORDER BY COALESCE(julianday(o.created_at), 0) DESC, o.id DESC LIMIT 1), \
         (SELECT g.location FROM {user_prefix}_feed_gps g WHERE g.user_id = c.user_id ORDER BY COALESCE(julianday(g.created_at), 0) DESC, g.id DESC LIMIT 1), \
         (SELECT g.created_at FROM {user_prefix}_feed_gps g WHERE g.user_id = c.user_id ORDER BY COALESCE(julianday(g.created_at), 0) DESC, g.id DESC LIMIT 1), \
         p.state, p.location, p.updated_at, \
         COALESCE(c.trust_level, ''), \
         c.profile_json, \
         COALESCE(c.friend_number, 0) \
         FROM {user_prefix}_friend_log_current c \
         LEFT JOIN {user_prefix}_friend_presence_state p ON p.user_id = c.user_id \
         WHERE c.user_id != ''"
    );
    Ok(db
        .execute(&sql, &ParamsBuilder::new().build())?
        .into_iter()
        .filter_map(|row| {
            let user_id = row.first()?.as_str().map(str::to_string)?;
            if user_id.is_empty() {
                return None;
            }
            let display_name = row
                .get(1)
                .and_then(|value| value.as_str().map(str::to_string))
                .unwrap_or_default();
            let avatar_url = row
                .get(2)
                .and_then(|value| value.as_str().map(str::to_string))
                .unwrap_or_default();
            let text_column = |index: usize| {
                row.get(index)
                    .and_then(|value| value.as_str())
                    .map(str::trim)
                    .filter(|value| !value.is_empty())
                    .map(str::to_string)
            };
            let feed_state = text_column(3).map(|value| value.to_ascii_lowercase());
            let feed_created_at = text_column(4);
            let gps_location = text_column(5);
            let gps_created_at = text_column(6);
            let snapshot_state = text_column(7).map(|value| value.to_ascii_lowercase());
            let snapshot_location = text_column(8);
            let snapshot_updated_at = text_column(9);
            let trust_level = text_column(10);
            let (state, location, last_seen_at) = prefer_presence_snapshot(
                feed_state.clone(),
                feed_created_at.clone(),
                gps_location,
                gps_created_at,
                snapshot_state,
                snapshot_location,
                snapshot_updated_at,
            );
            // 在线起点：把「最近一条在场事件」的时间透出给前端排序用。
            // 只有最近事件本身是 Online 时它才是这次会话的起点（见
            // [`current_online_since_ms`]），其余情况一律 None。
            let online_since_ms = current_online_since_ms(
                state.as_deref(),
                feed_state.as_deref(),
                feed_created_at.as_deref(),
            );
            let mut entry = AccountFriendEntry {
                user_id,
                display_name,
                avatar_url,
                friend_number: row_i64(&row, 12),
                trust_level,
                state,
                location,
                last_seen_at,
                online_since_ms,
                // 档案字段先置 None，下面按 profile_json 平铺。
                status: None,
                status_description: None,
                icon_frame: None,
                nameplate_effect: None,
                profile_effect: None,
                banner_url: None,
                banner_type: None,
                banner_color: None,
                icon_url: None,
                badges: None,
                age_verified: None,
                allow_avatar_copying: None,
            };
            entry.apply_profile_json(row.get(11).and_then(|value| value.as_str()));
            Some(entry)
        })
        .collect())
}

/// 名册行的在场三字段：快照优先，事件回放兜底。
///
/// 快照（`{prefix}_friend_presence_state`）是「最近一次被观察到的真实在场」，
/// 能表达 `active`，并由写入侧保证单调（更旧的观察不会覆盖更新的行）。
/// 但旧库 / 只写事件的路径可能让最近一条 Online/Offline 事件比快照更晚
/// （例如这一版之前落库的历史），此时事件回放才是更新的观察——按时间戳取新者。
///
/// 位置：`online` 档取「快照位置」与「最新 GPS 位置」中更晚的一份（快照是
/// 连接时 API 的原样位置，GPS 是 WS / 温备落的位置事件；两者都可能更旧）；
/// `active`（web 在线）与 `offline` 不给位置——前者的 API 位置本来就是空，
/// 后者是下线后的旧位置，都会让 UI 误以为好友还在某个实例里。
fn prefer_presence_snapshot(
    feed_state: Option<String>,
    feed_created_at: Option<String>,
    gps_location: Option<String>,
    gps_created_at: Option<String>,
    snapshot_state: Option<String>,
    snapshot_location: Option<String>,
    snapshot_updated_at: Option<String>,
) -> (Option<String>, Option<String>, Option<String>) {
    let feed_observation = feed_created_at.as_deref().and_then(parse_activity_time_ms);
    let snapshot_observation = snapshot_updated_at
        .as_deref()
        .and_then(parse_activity_time_ms);
    let use_snapshot = match (snapshot_state.as_deref(), feed_state.as_deref()) {
        (Some(_), None) => true,
        // 时间戳缺失 / 解析失败：保守取快照（它由更晚引入的写入路径维护）。
        (Some(_), Some(_)) => match (snapshot_observation, feed_observation) {
            (Some(snapshot_ms), Some(feed_ms)) => snapshot_ms >= feed_ms,
            _ => true,
        },
        (None, _) => false,
    };
    let state = if use_snapshot {
        snapshot_state
    } else {
        feed_state
    };
    let location = match state.as_deref() {
        Some("offline") | Some("active") => None,
        Some("online") => newest_location(
            snapshot_updated_at.as_deref(),
            snapshot_location,
            gps_created_at.as_deref(),
            gps_location,
        ),
        // 没有在场记录的旧数据保留历史行为：位置照旧回放 GPS（前端 presence
        // 为 null 时不会消费它）。
        _ => gps_location,
    };
    let last_seen_at = if use_snapshot {
        snapshot_updated_at
    } else {
        feed_created_at
    };
    (state, location, last_seen_at)
}

/// 当前这次在线会话的起点（epoch 毫秒）。
///
/// `state` 是名册行最终采用的在场档（快照优先 / 事件回放兜底）；
/// `latest_event` / `latest_event_at` 是该好友最近一条 Online/Offline 事件
/// （不论最终档取自哪一路）。只有**最终档是在场（`online` / `active`）且最近
/// 一条事件本身就是 `Online`** 时，那条事件的 `created_at` 才是这次会话的
/// 起点：最新事件是 `Offline` 时，更早的 Online 时间属于上一次会话（本账号
/// 离线期间好友上下线过时尤其明显），拿它当起点会把「在线时长」算成上次
/// 上线以来的时长。
///
/// 起点取自最近事件而非「更早的某次 Online」还保证了：快照把幽灵在线纠正
/// 为离线的行不会把旧 Online 时间透出去。
fn current_online_since_ms(
    state: Option<&str>,
    latest_event: Option<&str>,
    latest_event_at: Option<&str>,
) -> Option<i64> {
    if !matches!(state, Some("online" | "active")) {
        return None;
    }
    if !latest_event.is_some_and(|value| value.eq_ignore_ascii_case("online")) {
        return None;
    }
    latest_event_at.and_then(parse_activity_time_ms)
}

/// 温备在线状态对账用的「名册里每个好友的当前在场状态」快照。
///
/// 与 [`account_friend_roster_rows`] 同一套回放语义：`{prefix}_feed_online_offline`
/// 里该好友最近一条记录就是当前状态（温备只用事件纠正状态，前端与名册读侧
/// 都按「最近一条事件」解释）：
/// - `state`：最近一条事件的 `type`（`Online` / `Offline`，原样返回）；
/// - `online_since`：最近一条 **Online** 事件的 `created_at`。温备据此给
///   Offline 事件补「在线时长」（主通道 Offline entry 的 `time` 语义相同）；
/// - `last_location`：最后已知位置 —— 最近 Online 事件的位置与最新
///   `feed_gps` 位置里更晚的那个。主通道的 Offline 事件上报的是「下线时
///   仍持有的位置」，而好友在线期间换过实例时只有 GPS 表里那份是最新的。
///
/// 只返回 `{prefix}_friend_log_current` 名册里的好友：对账不碰名册外的
/// 历史行（已删除好友的旧事件不该被复活成新事件）。
pub fn account_friend_presence_states(
    db: &DatabaseService,
    owner_user_id: &str,
) -> Result<Vec<AccountFriendPresenceState>, Error> {
    let owner_user_id = normalize_text(owner_user_id);
    if owner_user_id.is_empty() {
        return Ok(Vec::new());
    }
    let user_prefix = normalize_user_table_prefix(&owner_user_id)?;
    ensure_realtime_tables(db, &user_prefix)?;
    // 六个标量子查询按 (user_id, created_at) 索引取每个好友的最近一行；
    // 同一时间戳用自增 id 决胜（与名册读侧一致）。
    let sql = format!(
        "SELECT c.user_id, \
         (SELECT o.type FROM {user_prefix}_feed_online_offline o WHERE o.user_id = c.user_id ORDER BY COALESCE(julianday(o.created_at), 0) DESC, o.id DESC LIMIT 1), \
         (SELECT o.created_at FROM {user_prefix}_feed_online_offline o WHERE o.user_id = c.user_id AND o.type = 'Online' ORDER BY COALESCE(julianday(o.created_at), 0) DESC, o.id DESC LIMIT 1), \
         (SELECT o.location FROM {user_prefix}_feed_online_offline o WHERE o.user_id = c.user_id AND o.type = 'Online' ORDER BY COALESCE(julianday(o.created_at), 0) DESC, o.id DESC LIMIT 1), \
         (SELECT g.created_at FROM {user_prefix}_feed_gps g WHERE g.user_id = c.user_id ORDER BY COALESCE(julianday(g.created_at), 0) DESC, g.id DESC LIMIT 1), \
         (SELECT g.location FROM {user_prefix}_feed_gps g WHERE g.user_id = c.user_id ORDER BY COALESCE(julianday(g.created_at), 0) DESC, g.id DESC LIMIT 1) \
         FROM {user_prefix}_friend_log_current c WHERE c.user_id != '' ORDER BY c.user_id ASC"
    );
    Ok(db
        .execute(&sql, &ParamsBuilder::new().build())?
        .into_iter()
        .filter_map(|row| {
            let user_id = row.first()?.as_str().map(str::to_string)?;
            if user_id.is_empty() {
                return None;
            }
            let text_column = |index: usize| {
                row.get(index)
                    .and_then(|value| value.as_str())
                    .map(str::trim)
                    .filter(|value| !value.is_empty())
                    .map(str::to_string)
            };
            let state = text_column(1);
            let online_since = text_column(2);
            let online_location = text_column(3);
            let last_gps_at = text_column(4);
            let last_gps_location = text_column(5);
            Some(AccountFriendPresenceState {
                user_id,
                state,
                online_since: online_since.clone(),
                last_location: newest_location(
                    online_since.as_deref(),
                    online_location,
                    last_gps_at.as_deref(),
                    last_gps_location,
                ),
            })
        })
        .collect())
}

/// 名册里一个好友的在场状态快照（[`account_friend_presence_states`] 的行）。
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct AccountFriendPresenceState {
    pub user_id: String,
    /// 最近一条 Online/Offline 事件的类型（原样 `Online` / `Offline`）。
    pub state: Option<String>,
    /// 最近一条 Online 事件的 `created_at`（Offline 事件的在线时长起点）。
    pub online_since: Option<String>,
    /// 最后已知位置（最近 Online 事件位置与最新 GPS 位置里更晚的那个）。
    pub last_location: Option<String>,
}

/// 名册内好友「当前这次在线会话的起点」（epoch 毫秒，`user_id → 起点`）。
///
/// 连接时的全量名册刷新投影用：REST 好友行只说明「现在在线」，不带起点；
/// 库里该好友最近一条 `{prefix}_feed_online_offline` 事件仍是 `Online` 时，
/// 那条事件的 `created_at` 就是当前会话的起点（与
/// [`account_friend_roster_rows`] 透出的 `onlineSinceMs` 同一判定，见
/// [`current_online_since_ms`]）。
///
/// 最新事件是 `Offline`（期间下过线）/ 没有事件 / 时间戳无法解析的行不出现在
/// 结果里，调用方按「起点未知」处理（保持投影里的 `onlineSinceMs: null`）。
/// 只读 `{prefix}_friend_log_current` 名册里的好友（已删除好友的历史事件不算）。
pub fn account_friend_online_since_ms(
    db: &DatabaseService,
    owner_user_id: &str,
) -> Result<std::collections::HashMap<String, i64>, Error> {
    let owner_user_id = normalize_text(owner_user_id);
    if owner_user_id.is_empty() {
        return Ok(std::collections::HashMap::new());
    }
    let user_prefix = normalize_user_table_prefix(&owner_user_id)?;
    ensure_realtime_tables(db, &user_prefix)?;
    // 按名册逐行取最近一条在场事件（与 `account_friend_presence_states`
    // 同一套「(user_id, created_at) 索引 + 自增 id 决胜」写法），只有它本身
    // 是 Online 时那条事件的 created_at 才是当前会话起点。
    let sql = format!(
        "SELECT c.user_id, \
         (SELECT o.type FROM {user_prefix}_feed_online_offline o WHERE o.user_id = c.user_id \
          ORDER BY COALESCE(julianday(o.created_at), 0) DESC, o.id DESC LIMIT 1), \
         (SELECT o.created_at FROM {user_prefix}_feed_online_offline o WHERE o.user_id = c.user_id \
          ORDER BY COALESCE(julianday(o.created_at), 0) DESC, o.id DESC LIMIT 1) \
         FROM {user_prefix}_friend_log_current c WHERE c.user_id != ''"
    );
    Ok(db
        .execute(&sql, &ParamsBuilder::new().build())?
        .into_iter()
        .filter_map(|row| {
            let user_id = row
                .first()
                .and_then(|value| value.as_str())
                .map(str::trim)
                .filter(|value| !value.is_empty())?;
            let latest_event = row.get(1).and_then(|value| value.as_str())?;
            if !latest_event.trim().eq_ignore_ascii_case("online") {
                return None;
            }
            let created_at = row.get(2).and_then(|value| value.as_str())?;
            Some((user_id.to_string(), parse_activity_time_ms(created_at)?))
        })
        .collect())
}

/// 取「最近 Online 事件位置」与「最新 GPS 位置」中时间更晚的那个。
///
/// 时间戳解析失败时优先 Online 事件位置：它是最近一次状态变化的依据，
/// 而 GPS 行可能是更早一次在线会话遗留的。
fn newest_location(
    online_at: Option<&str>,
    online_location: Option<String>,
    gps_at: Option<&str>,
    gps_location: Option<String>,
) -> Option<String> {
    match (online_location, gps_location) {
        (Some(online), Some(gps)) => {
            let online_ms = online_at
                .and_then(parse_activity_time_ms)
                .unwrap_or(i64::MIN);
            let gps_ms = gps_at.and_then(parse_activity_time_ms).unwrap_or(i64::MIN);
            Some(if gps_ms > online_ms { gps } else { online })
        }
        (Some(online), None) => Some(online),
        (None, gps) => gps,
    }
}
