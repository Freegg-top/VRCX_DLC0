//! 移动端同步状态（前端「上次同步时间」/ 前后台指示用）。
//!
//! 口径是「宿主的同步闸门状态 + 最近一次补拉时间」，不是业务数据本身：
//! - `background` / `maintenanceSuspended` / `realtimeSuspended`：当前是否在
//!   后台暂停态（退后台会同时暂停维护循环、主 WS、副账号第二通道）；
//! - `lastBackgroundAt` / `lastForegroundAt`：最近一次前后台切换时间（RFC3339）；
//! - `lastCatchUpAt`：最近一次回前台补拉完成时间（社交基线 + 温备）。
//!
//! 单个账号的「数据同步到什么时候」仍由 `app__account_overview_list` 的
//! `lastSyncedAt` / `syncStatus`（温备 worker）给出，本结构只补充移动端专属的
//! 前后台信息。

use std::sync::Mutex;
use std::time::Instant;

use serde::Serialize;
use specta::Type;

/// 前后台切换与补拉的时间戳（进程级）。
#[derive(Default)]
struct SyncTimeline {
    last_background_at: Option<String>,
    last_foreground_at: Option<String>,
    last_catch_up_at: Option<String>,
    /// 退后台的单调时间：回前台时据此判断「刚退出去又回来」不值得补拉。
    background_since: Option<Instant>,
}

static TIMELINE: Mutex<SyncTimeline> = Mutex::new(SyncTimeline {
    last_background_at: None,
    last_foreground_at: None,
    last_catch_up_at: None,
    background_since: None,
});

/// 回前台时，后台停留不足这个时长就跳过 REST 补拉（只恢复 WS）。
///
/// 系统对话框 / 通知栏下拉这类短暂的焦点丢失会触发一次「后台 → 前台」循环，
/// 每次都拉一遍好友 / 收藏明显浪费；5 秒以内的往返当作抖动。
pub(crate) const CATCH_UP_MIN_BACKGROUND: std::time::Duration = std::time::Duration::from_secs(5);

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct MobileSyncStatus {
    /// 当前是否处于后台（暂停态）。
    pub background: bool,
    /// 后台维护循环（12 个周期任务）是否暂停。
    pub maintenance_suspended: bool,
    /// 主实时 WS 是否暂停。
    pub realtime_suspended: bool,
    pub last_background_at: Option<String>,
    pub last_foreground_at: Option<String>,
    pub last_catch_up_at: Option<String>,
}

fn now_rfc3339() -> String {
    chrono::Utc::now().to_rfc3339()
}

fn lock_timeline() -> std::sync::MutexGuard<'static, SyncTimeline> {
    TIMELINE
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// 记录退后台，返回后台停留的起点（供回前台判断是否补拉）。
pub(crate) fn record_background() -> Option<Instant> {
    let mut timeline = lock_timeline();
    timeline.last_background_at = Some(now_rfc3339());
    timeline.background_since = Some(Instant::now());
    timeline.background_since
}

/// 记录回前台，返回「后台停留了多久」（没有退后台记录时为 `None`）。
pub(crate) fn record_foreground() -> Option<std::time::Duration> {
    let mut timeline = lock_timeline();
    timeline.last_foreground_at = Some(now_rfc3339());
    timeline
        .background_since
        .take()
        .map(|since| since.elapsed())
}

pub(crate) fn record_catch_up() {
    lock_timeline().last_catch_up_at = Some(now_rfc3339());
}

/// 当前状态快照（`app__mobile_sync_status_get`）。
pub(crate) fn snapshot(background: bool) -> MobileSyncStatus {
    let timeline = lock_timeline();
    MobileSyncStatus {
        background,
        maintenance_suspended:
            vrcx_0_application::social::SocialMaintenanceRuntime::maintenance_suspended(),
        realtime_suspended: vrcx_0_application_realtime::RealtimeHostRuntime::transport_suspended(),
        last_background_at: timeline.last_background_at.clone(),
        last_foreground_at: timeline.last_foreground_at.clone(),
        last_catch_up_at: timeline.last_catch_up_at.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn background_foreground_round_trip_tracks_the_dwell_time() {
        assert!(record_background().is_some());
        let dwell = record_foreground();
        assert!(dwell.is_some(), "a recorded background must report a dwell");
        // 没有新的退后台记录时，再回前台不产生停留时长。
        assert!(record_foreground().is_none());

        let status = snapshot(false);
        assert!(status.last_background_at.is_some());
        assert!(status.last_foreground_at.is_some());
        assert!(!status.background);

        record_catch_up();
        assert!(snapshot(false).last_catch_up_at.is_some());
    }
}
