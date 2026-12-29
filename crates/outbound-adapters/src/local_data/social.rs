use chrono::{Duration, SecondsFormat, Utc};
use vrcx_0_contracts::feed::{WorldFriendVisitsOutput, WorldRecentFriendCountRow};
use vrcx_0_contracts::friend_groups::{FriendGroupSnapshotOutput, FriendGroupSnapshotSaveInput};
use vrcx_0_contracts::friend_log::{
    FriendLogCurrentOutput, FriendLogHistoryEntryInput, FriendLogHistoryOutput,
    FriendLogHistoryQueryInput,
};
use vrcx_0_contracts::friend_network::{
    FriendNetworkAnalysisOutput, FriendNetworkAnalysisSaveInput, FriendNetworkMetUserOutput,
};
use vrcx_0_contracts::hot_worlds::{HotWorldFriendDetailOutput, HotWorldOutput};
use vrcx_0_contracts::local_moderation::LocalModerationOutput;
use vrcx_0_contracts::mutual_graph::MutualGraphSnapshotOutput;
use vrcx_0_contracts::profile_bio::ProfileBioOutput;
use vrcx_0_contracts::realtime::{
    SelfProfileBioHistoryRow, UserBioHistoryRow, UserProfileViewRecord,
};
use vrcx_0_contracts::social_aggregates::{
    FriendWorldsOutput, FriendWorldsSort, ResolveUserInput, ResolvedUserRow,
};
use vrcx_0_contracts::watched_users::WatchedUser;
use vrcx_0_core::OwnerId;

use super::LocalDataStore;
use crate::Result;

impl LocalDataStore {
    pub fn friend_log_current_list(&self, user_id: String) -> Result<Vec<FriendLogCurrentOutput>> {
        Ok(vrcx_0_persistence::friends::friend_log_current_list(
            self.db.as_ref(),
            user_id,
        )?)
    }

    pub fn friend_log_history_delete(
        &self,
        user_id: String,
        entry: FriendLogHistoryEntryInput,
    ) -> Result<i64> {
        Ok(vrcx_0_persistence::friends::friend_log_history_delete(
            self.db.as_ref(),
            user_id,
            entry,
        )?)
    }

    pub fn friend_log_history_query(
        &self,
        query: FriendLogHistoryQueryInput,
    ) -> Result<Vec<FriendLogHistoryOutput>> {
        Ok(vrcx_0_persistence::friends::friend_log_history_query(
            self.db.as_ref(),
            query,
        )?)
    }

    pub fn world_friend_visits(
        &self,
        owner: &OwnerId,
        world_id: String,
    ) -> Result<WorldFriendVisitsOutput> {
        Ok(
            vrcx_0_persistence::social_aggregates::get_world_friend_visits(
                self.db.as_ref(),
                owner,
                &world_id,
            )?,
        )
    }

    pub fn seen_players_search(
        &self,
        owner: &OwnerId,
        name_query: String,
        limit: i64,
    ) -> Result<Vec<ResolvedUserRow>> {
        Ok(vrcx_0_persistence::social_aggregates::resolve_user_by_name(
            self.db.as_ref(),
            ResolveUserInput {
                owner_user_id: owner.clone(),
                name_query,
                limit: Some(limit),
                exclude_friends: true,
            },
        )?
        .rows)
    }

    pub fn world_recent_friend_counts(
        &self,
        owner: &OwnerId,
        world_ids: Vec<String>,
    ) -> Result<Vec<WorldRecentFriendCountRow>> {
        let since = (Utc::now() - Duration::days(7)).to_rfc3339_opts(SecondsFormat::Millis, true);
        Ok(
            vrcx_0_persistence::social_aggregates::get_world_recent_friend_counts(
                self.db.as_ref(),
                owner,
                &world_ids,
                &since,
            )?,
        )
    }

    /// 跨账号的「最近 7 天好友数」（各账号好友取并集去重）。
    pub fn world_recent_friend_counts_for_owners(
        &self,
        owners: &[OwnerId],
        world_ids: Vec<String>,
    ) -> Result<Vec<WorldRecentFriendCountRow>> {
        let since = (Utc::now() - Duration::days(7)).to_rfc3339_opts(SecondsFormat::Millis, true);
        Ok(
            vrcx_0_persistence::social_aggregates::get_world_recent_friend_counts_for_owners(
                self.db.as_ref(),
                owners,
                &world_ids,
                &since,
            )?,
        )
    }

    /// 「好友的世界」：按好友 × 世界聚合游玩时长与次数（owner 隔离）。
    pub fn friend_worlds(
        &self,
        owner: &OwnerId,
        user_id: String,
        sort: FriendWorldsSort,
    ) -> Result<FriendWorldsOutput> {
        Ok(vrcx_0_persistence::social_aggregates::get_friend_worlds(
            self.db.as_ref(),
            owner,
            &user_id,
            sort,
        )?)
    }

    /// 跨账号的「好友的世界」：逐账号聚合后按 world_id 合并（时长/次数求和）。
    pub fn friend_worlds_for_owners(
        &self,
        owners: &[OwnerId],
        user_id: String,
        sort: FriendWorldsSort,
    ) -> Result<FriendWorldsOutput> {
        Ok(
            vrcx_0_persistence::social_aggregates::get_friend_worlds_for_owners(
                self.db.as_ref(),
                owners,
                &user_id,
                sort,
            )?,
        )
    }

    pub fn local_moderation_get(
        &self,
        owner_user_id: OwnerId,
        user_id: String,
    ) -> Result<Option<LocalModerationOutput>> {
        Ok(vrcx_0_persistence::local_moderation::local_moderation_get(
            self.db.as_ref(),
            owner_user_id,
            user_id,
        )?)
    }

    pub fn mutual_graph_snapshot_get(&self, user_id: String) -> Result<MutualGraphSnapshotOutput> {
        Ok(vrcx_0_persistence::mutual_graph::mutual_graph_snapshot_get(
            self.db.as_ref(),
            user_id,
        )?)
    }

    pub fn local_moderation_list(
        &self,
        owner_user_id: OwnerId,
    ) -> Result<Vec<LocalModerationOutput>> {
        Ok(vrcx_0_persistence::local_moderation::local_moderation_list(
            self.db.as_ref(),
            owner_user_id,
        )?)
    }

    /// 跨账号屏蔽 / 静音聚合：各账号分表读取后按目标用户合并（标志取并集）。
    pub fn local_moderation_list_for_owners(
        &self,
        owner_user_ids: &[OwnerId],
    ) -> Result<Vec<LocalModerationOutput>> {
        Ok(
            vrcx_0_persistence::local_moderation::local_moderation_list_for_owners(
                self.db.as_ref(),
                owner_user_ids,
            )?,
        )
    }

    pub fn profile_bio_list(&self, owner_user_id: OwnerId) -> Result<Vec<ProfileBioOutput>> {
        Ok(vrcx_0_persistence::profile_bio::profile_bio_list(
            self.db.as_ref(),
            &owner_user_id,
        )?)
    }

    /// 自身 bio 变更历史（按账号分表，最新在前）。
    pub fn self_profile_bio_history(
        &self,
        owner_user_id: OwnerId,
        limit: i64,
    ) -> Result<Vec<SelfProfileBioHistoryRow>> {
        Ok(vrcx_0_persistence::realtime::self_profile_bio_history(
            self.db.as_ref(),
            owner_user_id.as_str(),
            limit,
        )?)
    }

    /// 任意玩家的 bio 变更历史（全局表，最新在前；`limit <= 0` / None 用默认 50）。
    pub fn user_bio_history_list(
        &self,
        user_id: String,
        limit: Option<i64>,
    ) -> Result<Vec<UserBioHistoryRow>> {
        Ok(vrcx_0_persistence::user_bio_history::user_bio_history_list(
            self.db.as_ref(),
            &user_id,
            limit,
        )?)
    }

    /// 任意玩家的 bio 变更历史条数。
    pub fn user_bio_history_count(&self, user_id: String) -> Result<i64> {
        Ok(
            vrcx_0_persistence::user_bio_history::user_bio_history_count(
                self.db.as_ref(),
                &user_id,
            )?,
        )
    }

    /// 记录一次玩家资料卡查看（首次插入，否则计数 +1 并刷新最近查看时间）。
    pub fn user_profile_view_record(
        &self,
        user_id: String,
    ) -> Result<Option<UserProfileViewRecord>> {
        Ok(
            vrcx_0_persistence::user_profile_views::user_profile_view_record(
                self.db.as_ref(),
                &user_id,
            )?,
        )
    }

    /// 读取玩家资料卡本地查看计数；从未查看过返回 None。
    pub fn user_profile_view_get(&self, user_id: String) -> Result<Option<UserProfileViewRecord>> {
        Ok(
            vrcx_0_persistence::user_profile_views::user_profile_view_get(
                self.db.as_ref(),
                &user_id,
            )?,
        )
    }

    /// 「好友的好友」日志池（按账号过滤的 gamelog 聚合）。
    pub fn friend_network_met_users(
        &self,
        owner_user_id: OwnerId,
    ) -> Result<Vec<FriendNetworkMetUserOutput>> {
        Ok(
            vrcx_0_persistence::friend_network::friend_network_met_users(
                self.db.as_ref(),
                owner_user_id,
            )?,
        )
    }

    /// 跨账号的「好友的好友」日志池（owner_id 列表合并）。
    pub fn friend_network_met_users_for_owners(
        &self,
        owner_user_ids: &[OwnerId],
    ) -> Result<Vec<FriendNetworkMetUserOutput>> {
        Ok(
            vrcx_0_persistence::friend_network::friend_network_met_users_for_owners(
                self.db.as_ref(),
                owner_user_ids,
            )?,
        )
    }

    /// 已持久化的「好友的好友」反查结果（按账号隔离）。
    pub fn friend_network_analysis_list(
        &self,
        owner_user_id: OwnerId,
    ) -> Result<Vec<FriendNetworkAnalysisOutput>> {
        Ok(
            vrcx_0_persistence::friend_network::friend_network_analysis_list(
                self.db.as_ref(),
                owner_user_id,
            )?,
        )
    }

    /// 跨账号的「好友的好友」反查结果（按 user_id 合并，最新结果优先）。
    pub fn friend_network_analysis_list_for_owners(
        &self,
        owner_user_ids: &[OwnerId],
    ) -> Result<Vec<FriendNetworkAnalysisOutput>> {
        Ok(
            vrcx_0_persistence::friend_network::friend_network_analysis_list_for_owners(
                self.db.as_ref(),
                owner_user_ids,
            )?,
        )
    }

    /// 保存一次反查结果；`last_fetched_at` 由后端写入。
    pub fn friend_network_analysis_save(
        &self,
        owner_user_id: OwnerId,
        input: FriendNetworkAnalysisSaveInput,
    ) -> Result<()> {
        Ok(
            vrcx_0_persistence::friend_network::friend_network_analysis_save(
                self.db.as_ref(),
                owner_user_id,
                input,
            )?,
        )
    }

    /// 「热门世界」榜单（按账号隔离，读 {prefix}_feed_gps 聚合）。
    pub fn hot_worlds(&self, owner_user_id: OwnerId, days: i64) -> Result<Vec<HotWorldOutput>> {
        Ok(vrcx_0_persistence::hot_worlds::hot_worlds(
            self.db.as_ref(),
            owner_user_id,
            days,
        )?)
    }

    /// 跨账号「热门世界」榜单（各账号分表 UNION ALL 后聚合）。
    pub fn hot_worlds_for_owners(
        &self,
        owner_user_ids: &[OwnerId],
        days: i64,
    ) -> Result<Vec<HotWorldOutput>> {
        Ok(vrcx_0_persistence::hot_worlds::hot_worlds_for_owners(
            self.db.as_ref(),
            owner_user_ids,
            days,
        )?)
    }

    /// 「热门世界」好友详情（某世界里访问过的好友名单）。
    pub fn hot_world_friend_detail(
        &self,
        owner_user_id: OwnerId,
        world_id: String,
        days: i64,
    ) -> Result<Vec<HotWorldFriendDetailOutput>> {
        Ok(vrcx_0_persistence::hot_worlds::hot_world_friend_detail(
            self.db.as_ref(),
            owner_user_id,
            &world_id,
            days,
        )?)
    }

    /// 跨账号「热门世界」好友详情（按 (账号, 好友) 分组）。
    pub fn hot_world_friend_detail_for_owners(
        &self,
        owner_user_ids: &[OwnerId],
        world_id: String,
        days: i64,
    ) -> Result<Vec<HotWorldFriendDetailOutput>> {
        Ok(
            vrcx_0_persistence::hot_worlds::hot_world_friend_detail_for_owners(
                self.db.as_ref(),
                owner_user_ids,
                &world_id,
                days,
            )?,
        )
    }

    /// 好友分组快照（按账号隔离）。
    pub fn friend_group_snapshot_list(
        &self,
        owner_user_id: OwnerId,
    ) -> Result<Vec<FriendGroupSnapshotOutput>> {
        Ok(
            vrcx_0_persistence::friend_groups::friend_group_snapshot_list(
                self.db.as_ref(),
                owner_user_id,
            )?,
        )
    }

    /// 跨账号好友分组快照（按 user_id 合并分组并集）。
    pub fn friend_group_snapshot_list_for_owners(
        &self,
        owner_user_ids: &[OwnerId],
    ) -> Result<Vec<FriendGroupSnapshotOutput>> {
        Ok(
            vrcx_0_persistence::friend_groups::friend_group_snapshot_list_for_owners(
                self.db.as_ref(),
                owner_user_ids,
            )?,
        )
    }

    /// 保存一份好友分组快照；`updated_at` 由后端写入。
    pub fn friend_group_snapshot_save(
        &self,
        owner_user_id: OwnerId,
        input: FriendGroupSnapshotSaveInput,
    ) -> Result<()> {
        Ok(
            vrcx_0_persistence::friend_groups::friend_group_snapshot_save(
                self.db.as_ref(),
                owner_user_id,
                input,
            )?,
        )
    }

    /// 关注的非好友玩家列表（按账号隔离）。
    pub fn watched_users_list(&self, owner_user_id: OwnerId) -> Result<Vec<WatchedUser>> {
        Ok(vrcx_0_persistence::watched_users::watched_users_list(
            self.db.as_ref(),
            owner_user_id,
        )?)
    }

    /// 跨账号关注列表（按 user_id 去重，保留最早加入时间）。
    pub fn watched_users_list_for_owners(
        &self,
        owner_user_ids: &[OwnerId],
    ) -> Result<Vec<WatchedUser>> {
        Ok(
            vrcx_0_persistence::watched_users::watched_users_list_for_owners(
                self.db.as_ref(),
                owner_user_ids,
            )?,
        )
    }

    /// 加入关注；重复添加仅刷新展示名。
    pub fn watched_users_add(
        &self,
        owner_user_id: OwnerId,
        user_id: String,
        display_name: String,
    ) -> Result<WatchedUser> {
        Ok(vrcx_0_persistence::watched_users::watched_users_add(
            self.db.as_ref(),
            owner_user_id,
            user_id,
            display_name,
        )?)
    }

    /// 取消关注；返回此前是否在关注列表中。
    pub fn watched_users_remove(&self, owner_user_id: OwnerId, user_id: String) -> Result<bool> {
        Ok(vrcx_0_persistence::watched_users::watched_users_remove(
            self.db.as_ref(),
            owner_user_id,
            user_id,
        )?)
    }

    /// 切换关注状态；返回切换后的关注状态。
    pub fn watched_users_toggle(
        &self,
        owner_user_id: OwnerId,
        user_id: String,
        display_name: String,
    ) -> Result<bool> {
        Ok(vrcx_0_persistence::watched_users::watched_users_toggle(
            self.db.as_ref(),
            owner_user_id,
            user_id,
            display_name,
        )?)
    }
}
