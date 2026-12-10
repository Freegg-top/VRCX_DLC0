use std::collections::HashMap;

use serde_json::Value;
use vrcx_0_contracts::game_log::{
    GameLogEntryDeleteKind, GameLogPreviousInstanceGroupOutput, GameLogPreviousInstanceWorldOutput,
    GameLogWriteKind, PreviousInstanceEventRow, SessionEventRow, SessionLocationSegmentRow,
    SessionPlayerDurationRow,
};
use vrcx_0_contracts::game_log_query::{GameLogQuery, GameLogQueryOutput};
use vrcx_0_contracts::player_list::InstanceActivityRowOutput;
use vrcx_0_contracts::WorldSummaryOutput;
use vrcx_0_core::OwnerId;

use super::LocalDataStore;
use crate::Result;

impl LocalDataStore {
    pub fn game_log_entries_add(
        &self,
        owner: &OwnerId,
        kind: GameLogWriteKind,
        entries: Vec<Value>,
    ) -> Result<u64> {
        Ok(vrcx_0_persistence::game_log::game_log_entries_add(
            self.db.as_ref(),
            owner,
            kind,
            entries,
        )?)
    }

    pub fn game_log_entry_delete(
        &self,
        owner: &OwnerId,
        kind: GameLogEntryDeleteKind,
        entry: Value,
    ) -> Result<i64> {
        Ok(vrcx_0_persistence::game_log::game_log_entry_delete(
            self.db.as_ref(),
            owner,
            kind,
            entry,
        )?)
    }

    pub fn game_log_instance_delete(
        &self,
        owner: &OwnerId,
        location: String,
        event_ids: Vec<i64>,
    ) -> Result<i64> {
        Ok(vrcx_0_persistence::game_log::game_log_instance_delete(
            self.db.as_ref(),
            owner,
            location,
            event_ids,
        )?)
    }

    pub fn game_log_instance_delete_by_location(
        &self,
        owner: &OwnerId,
        location: String,
    ) -> Result<i64> {
        Ok(
            vrcx_0_persistence::game_log::game_log_instance_delete_by_location(
                self.db.as_ref(),
                owner,
                location,
            )?,
        )
    }

    pub fn game_log_query(
        &self,
        owner: &OwnerId,
        query: GameLogQuery,
    ) -> Result<GameLogQueryOutput> {
        Ok(vrcx_0_persistence::game_log::game_log_query(
            self.db.as_ref(),
            owner,
            query,
        )?)
    }

    /// 跨账号 game log 查询（全局 gamelog 表按 owner_id 列表合并）。
    pub fn game_log_query_for_owners(
        &self,
        owners: &[OwnerId],
        query: GameLogQuery,
    ) -> Result<GameLogQueryOutput> {
        Ok(vrcx_0_persistence::game_log::game_log_query_for_owners(
            self.db.as_ref(),
            owners,
            query,
        )?)
    }

    pub fn previous_instances_by_group_id(
        &self,
        owner: &OwnerId,
        group_id: String,
    ) -> Result<Vec<GameLogPreviousInstanceGroupOutput>> {
        Ok(
            vrcx_0_persistence::game_log::get_previous_instances_by_group_id(
                self.db.as_ref(),
                owner,
                &group_id,
            )?,
        )
    }

    /// 跨账号「往期实例」（group 维度，按 location 汇总时长）。
    pub fn previous_instances_by_group_id_for_owners(
        &self,
        owners: &[OwnerId],
        group_id: String,
    ) -> Result<Vec<GameLogPreviousInstanceGroupOutput>> {
        Ok(
            vrcx_0_persistence::game_log::get_previous_instances_by_group_id_for_owners(
                self.db.as_ref(),
                owners,
                &group_id,
            )?,
        )
    }

    pub fn previous_instances_by_world_id(
        &self,
        owner: &OwnerId,
        world_id: String,
    ) -> Result<Vec<GameLogPreviousInstanceWorldOutput>> {
        Ok(
            vrcx_0_persistence::game_log::get_previous_instances_by_world_id(
                self.db.as_ref(),
                owner,
                &world_id,
            )?,
        )
    }

    /// 跨账号「往期实例」（world 维度，按时间倒序合流）。
    pub fn previous_instances_by_world_id_for_owners(
        &self,
        owners: &[OwnerId],
        world_id: String,
    ) -> Result<Vec<GameLogPreviousInstanceWorldOutput>> {
        Ok(
            vrcx_0_persistence::game_log::get_previous_instances_by_world_id_for_owners(
                self.db.as_ref(),
                owners,
                &world_id,
            )?,
        )
    }

    pub fn instance_activity_dates_get(
        &self,
        owner: &OwnerId,
        user_id: String,
    ) -> Result<Vec<String>> {
        Ok(
            vrcx_0_persistence::player_list::instance_activity_dates_get(
                self.db.as_ref(),
                owner,
                user_id,
            )?,
        )
    }

    pub fn instance_activity_rows_get(
        &self,
        owner: &OwnerId,
        start_date: String,
        end_date: String,
    ) -> Result<Vec<InstanceActivityRowOutput>> {
        Ok(vrcx_0_persistence::player_list::instance_activity_rows_get(
            self.db.as_ref(),
            owner,
            start_date,
            end_date,
        )?)
    }

    pub fn world_summaries_get(
        &self,
        owner: &OwnerId,
        world_ids: Vec<String>,
    ) -> Result<HashMap<String, WorldSummaryOutput>> {
        Ok(vrcx_0_persistence::player_list::world_summaries_get(
            self.db.as_ref(),
            owner,
            world_ids,
        )?)
    }

    /// 跨账号的实例历史事件行（owner 列表合并）。
    pub fn previous_instance_events_for_owners(
        &self,
        owners: &[OwnerId],
        user_id: &str,
        date_from: &str,
        date_to: &str,
        limit: usize,
    ) -> Result<Vec<PreviousInstanceEventRow>> {
        Ok(
            vrcx_0_persistence::game_log::previous_instance_event_rows_query_for_owners(
                self.db.as_ref(),
                owners,
                user_id,
                date_from,
                date_to,
                limit,
            )?,
        )
    }

    /// 跨账号的会话分段（游标翻页）。
    pub fn session_location_segments_for_owners(
        &self,
        owners: &[OwnerId],
        before_id: Option<i64>,
        limit: i64,
    ) -> Result<Vec<SessionLocationSegmentRow>> {
        Ok(
            vrcx_0_persistence::game_log::get_session_location_segments_for_owners(
                self.db.as_ref(),
                owners,
                before_id,
                limit,
            )?,
        )
    }

    /// 跨账号的会话分段（日期范围）。
    pub fn session_location_segments_by_date_range_for_owners(
        &self,
        owners: &[OwnerId],
        after_date: &str,
        before_date: &str,
        limit: i64,
    ) -> Result<Vec<SessionLocationSegmentRow>> {
        Ok(
            vrcx_0_persistence::game_log::get_session_location_segments_by_date_range_for_owners(
                self.db.as_ref(),
                owners,
                after_date,
                before_date,
                limit,
            )?,
        )
    }

    /// 跨账号的会话事件（加入/离开 + 视频播放）。
    pub fn session_events_for_range_for_owners(
        &self,
        owners: &[OwnerId],
        after_date: &str,
        before_date: &str,
    ) -> Result<Vec<SessionEventRow>> {
        Ok(
            vrcx_0_persistence::game_log::get_session_events_for_range_for_owners(
                self.db.as_ref(),
                owners,
                after_date,
                before_date,
            )?,
        )
    }

    /// 跨账号的玩家时长行。
    pub fn session_player_duration_rows_for_owners(
        &self,
        owners: &[OwnerId],
        locations: &[String],
    ) -> Result<Vec<SessionPlayerDurationRow>> {
        Ok(
            vrcx_0_persistence::game_log::get_session_player_duration_rows_for_owners(
                self.db.as_ref(),
                owners,
                locations,
            )?,
        )
    }

    /// 跨账号的活动日期列表（并集去重）。
    pub fn instance_activity_dates_get_for_owners(
        &self,
        owners: &[OwnerId],
        user_id: String,
    ) -> Result<Vec<String>> {
        Ok(
            vrcx_0_persistence::player_list::instance_activity_dates_get_for_owners(
                self.db.as_ref(),
                owners,
                user_id,
            )?,
        )
    }

    /// 跨账号的好友活动行（去重合流，行携带来源账号）。
    pub fn instance_activity_rows_get_for_owners(
        &self,
        owners: &[OwnerId],
        start_date: String,
        end_date: String,
    ) -> Result<Vec<InstanceActivityRowOutput>> {
        Ok(
            vrcx_0_persistence::player_list::instance_activity_rows_get_for_owners(
                self.db.as_ref(),
                owners,
                start_date,
                end_date,
            )?,
        )
    }

    /// 跨账号的世界摘要（世界名回退取各账号最新日志行）。
    pub fn world_summaries_get_for_owners(
        &self,
        owners: &[OwnerId],
        world_ids: Vec<String>,
    ) -> Result<HashMap<String, WorldSummaryOutput>> {
        Ok(
            vrcx_0_persistence::player_list::world_summaries_get_for_owners(
                self.db.as_ref(),
                owners,
                world_ids,
            )?,
        )
    }
}
