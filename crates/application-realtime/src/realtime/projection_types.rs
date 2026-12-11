use serde::Serialize;
use vrcx_0_contracts::RuntimeEventPayload;
use vrcx_0_core::friends::FriendRecord;
use vrcx_0_core::json::{RawJson, RawJsonObject};
use vrcx_0_core::presence::PresenceEntry;

use crate::FriendLocationTime;

#[derive(Clone, Debug, Default, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RealtimeUserProjection {
    pub users: Vec<RawJson>,
}

#[derive(Clone, Debug, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FriendProjectionPatch {
    pub user_id: String,
    pub record: FriendRecord,
    pub presence: PresenceEntry,
}

#[derive(Clone, Debug, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FriendProjection {
    pub generation: u64,
    pub baseline_revision: u64,
    /// 投影归属的账号（多账号：主通道 = 活跃会话，第二通道 = 该通道账号）。
    ///
    /// 好友投影历史上没有 owner 维度，前端只能按「当前活跃账号」解释；
    /// 多账号并行在线后同一事件流里会混入多个账号的名册，必须由载荷自述归属。
    /// 旧载荷 / 测试构造缺省为空串（serde default），读侧按全局事件处理。
    #[serde(default)]
    pub owner_user_id: String,
    #[serde(default)]
    pub patches: Vec<FriendProjectionPatch>,
    #[serde(default)]
    pub removals: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub location_time_snapshot: Option<Vec<FriendLocationTime>>,
    /// 好友日志历史表新增了行（驱动前端红点 / 好友日志页刷新）。
    ///
    /// 名册行的头像 / 档案更新不算：持久层没有写历史行时这里必须为 false。
    pub friend_log_changed: bool,
}

impl FriendProjection {
    pub fn new(generation: u64, baseline_revision: u64) -> Self {
        Self {
            generation,
            baseline_revision,
            owner_user_id: String::new(),
            patches: Vec::new(),
            removals: Vec::new(),
            location_time_snapshot: None,
            friend_log_changed: false,
        }
    }

    /// 标注投影归属账号（多账号发射点用；owner 未知时保持空串）。
    pub fn with_owner_user_id(mut self, owner_user_id: &str) -> Self {
        self.owner_user_id = owner_user_id.trim().to_string();
        self
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RealtimeNotificationUpsert {
    pub notification: RawJson,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub insert_defaults: Option<RawJson>,
    pub notify_menu: bool,
    pub deliver_runtime: bool,
    pub run_automation: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RealtimeNotificationProjection {
    pub generation: u64,
    /// 投影归属的账号（多账号：主通道 = 活跃会话，第二通道 = 该通道账号）。
    ///
    /// 与好友投影同理：通知面板按 owner 分流，缺省空串 = 旧载荷 / 全局事件。
    #[serde(default)]
    pub owner_user_id: String,
    #[serde(default)]
    pub upserts: Vec<RealtimeNotificationUpsert>,
    #[serde(default)]
    pub expired_ids: Vec<String>,
    #[serde(default)]
    pub seen_ids: Vec<String>,
    pub clear_menu_if_no_unseen: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum RealtimeEntryCorrectionStream {
    Feed,
    Notification,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RealtimeEntryCorrectionFields {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub display_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub world_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub display_location: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RealtimeEntryCorrection {
    pub stream: RealtimeEntryCorrectionStream,
    pub id: String,
    pub fields: RealtimeEntryCorrectionFields,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RealtimeCurrentUserProjection {
    pub generation: u64,
    pub patch: RawJsonObject,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub game_state_patch: Option<RawJsonObject>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RealtimeInstanceClosedProjection {
    pub generation: u64,
    pub notification: RawJson,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum RealtimeInstanceQueueKind {
    Update,
    Ready,
    Left,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RealtimeInstanceQueueProjection {
    pub generation: u64,
    pub kind: RealtimeInstanceQueueKind,
    pub instance_location: String,
    pub world_id: String,
    pub world_name: String,
    pub position: i64,
    pub queue_size: i64,
    pub received_at: String,
}

impl RuntimeEventPayload for FriendProjection {
    const EVENT_NAME: &'static str = "realtimeFriendProjection";
}

impl RuntimeEventPayload for RealtimeUserProjection {
    const EVENT_NAME: &'static str = "realtimeUserProjection";
}

impl RuntimeEventPayload for RealtimeNotificationProjection {
    const EVENT_NAME: &'static str = "realtimeNotificationProjection";
}

impl RuntimeEventPayload for RealtimeEntryCorrection {
    const EVENT_NAME: &'static str = "realtimeEntryCorrection";
}

impl RuntimeEventPayload for RealtimeCurrentUserProjection {
    const EVENT_NAME: &'static str = "realtimeCurrentUserProjection";
}

impl RuntimeEventPayload for RealtimeInstanceClosedProjection {
    const EVENT_NAME: &'static str = "realtimeInstanceClosedProjection";
}

impl RuntimeEventPayload for RealtimeInstanceQueueProjection {
    const EVENT_NAME: &'static str = "realtimeInstanceQueueProjection";
}
