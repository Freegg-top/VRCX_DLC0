use std::collections::HashMap;
use std::sync::Arc;

use serde_json::Value;
use vrcx_0_application::avatars::AvatarFeedCleanupOutcome;
use vrcx_0_application::favorites::{
    FavoriteMutationCoordinator, FavoriteRow, LocalFavoriteSnapshot, LocalWorldDetailsRefreshOutput,
};
use vrcx_0_application::social::{
    get_user_mutual_friends_list, refresh_mutual_graph_friend, MutualGraphFetchCancelInput,
    MutualGraphFetchRuntime, MutualGraphFetchStartInput, MutualGraphFetchStatus,
    MutualGraphFriendRefreshInput, MutualGraphFriendRefreshOutput, MutualGraphRequestDeps,
    UserMutualFriendsListInput, UserMutualFriendsListOutput,
};
use vrcx_0_application_activity::activity_page::{ActivityPageBuildInput, ActivityPageView};
use vrcx_0_application_core::{
    AvatarCache, FavoriteEntityKind, FileCache, Result, RuntimeAuthScope, TaskSupervisor,
    WorldCache,
};
use vrcx_0_application_game::{
    GameLogSessionDto, GameLogSessionQueries, GameLogSessionsQueryInput,
    InstanceHistoryEntryOutput, InstanceHistoryQueries, InstanceHistoryQueryInput,
};
use vrcx_0_application_realtime::RealtimeHostRuntime;
use vrcx_0_contracts::account::AccountOverview;
use vrcx_0_contracts::activity_page::{
    ActivityJourneyDayInput, ActivityJourneyDaysInput, ActivityJourneyVisit,
};
use vrcx_0_contracts::activity_view::{
    ActivityOverlapViewBuildInput, ActivityOverlapViewOutput, ActivityViewBuildInput,
    ActivityViewOutput,
};
use vrcx_0_contracts::browse_history::{
    BrowseHistoryEntityKind, BrowseHistoryPageOutput, BrowseHistoryQueryInput,
    BrowseHistoryRecordInput,
};
use vrcx_0_contracts::database_maintenance::{MaintenanceTableSizesOutput, UserTableContextOutput};
use vrcx_0_contracts::feed::{
    FeedLatestQueryInput, FeedReadModelOutput, FeedRowOutput, FeedRowsPageOutput,
    FeedRowsQueryInput, FeedSearchQueryInput, WorldFriendVisitsOutput, WorldRecentFriendCountRow,
};
use vrcx_0_contracts::friend_groups::{FriendGroupSnapshotOutput, FriendGroupSnapshotSaveInput};
use vrcx_0_contracts::friend_log::{
    FriendLogCurrentOutput, FriendLogHistoryCursor, FriendLogHistoryEntryInput,
    FriendLogHistoryOutput, FriendLogHistoryQueryInput, FriendLogHistoryRowOutput,
};
use vrcx_0_contracts::friend_network::{
    FriendNetworkAnalysisOutput, FriendNetworkAnalysisSaveInput, FriendNetworkMetUserOutput,
};
use vrcx_0_contracts::game_log::{
    GameLogEntryDeleteKind, GameLogPreviousInstanceGroupOutput, GameLogPreviousInstanceWorldOutput,
    GameLogWriteKind, PreviousInstanceEventRow, SessionEventRow, SessionLocationSegmentRow,
    SessionPlayerDurationRow,
};
use vrcx_0_contracts::game_log_query::{GameLogQuery, GameLogQueryOutput};
use vrcx_0_contracts::hot_worlds::{HotWorldFriendDetailOutput, HotWorldOutput};
use vrcx_0_contracts::local_moderation::LocalModerationOutput;
use vrcx_0_contracts::media_history::{MediaParseHistoryInput, MediaParseHistoryRow};
use vrcx_0_contracts::memos::{
    AvatarMemoOutput, MemoSaveResult, UserMemoOutput, UserNoteOutput, WorldMemoOutput,
};
use vrcx_0_contracts::mutual_graph::MutualGraphSnapshotOutput;
use vrcx_0_contracts::notifications::{
    NotificationListItemOutput, NotificationListPageOutput, NotificationListQueryInput,
};
use vrcx_0_contracts::player_list::InstanceActivityRowOutput;
use vrcx_0_contracts::profile_bio::ProfileBioOutput;
use vrcx_0_contracts::realtime::{
    SelfProfileBioHistoryRow, UserBioHistoryRow, UserProfileViewRecord,
};
use vrcx_0_contracts::social_aggregates::{FriendWorldsOutput, FriendWorldsSort, ResolvedUserRow};
use vrcx_0_contracts::vrchat_api::VrchatResponse;
use vrcx_0_contracts::watched_users::WatchedUser;
use vrcx_0_contracts::{
    AvatarCacheOutput, AvatarTagInput, AvatarTagOutput, AvatarTagsPatchInput,
    AvatarTimeSpentOutput, AvatarUsageRow, AvatarWearSegment, ConfigReadEntry, ConfigWriteEntry,
    FileMetadataOutput, FriendAvatarDeletedStatus, FriendAvatarUsageRow,
    SavedGroupCollectionCreateInput, SavedGroupCollectionDeleteInput, SavedGroupFavoriteAddInput,
    SavedGroupFavoriteRemoveInput, SavedGroupFavoritesSnapshot, WorldSummaryOutput,
};
use vrcx_0_core::files::extract_file_id;
use vrcx_0_core::json::RawJson;
use vrcx_0_core::vrchat_endpoints::default_vrchat_api_endpoint;
use vrcx_0_core::OwnerId;
use vrcx_0_outbound_adapters::LocalDataStore;
use vrcx_0_persistence::DatabaseService;

#[derive(Debug, serde::Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AvatarGetInput {
    pub avatar_id: String,
    #[serde(default)]
    pub full: bool,
    #[serde(default)]
    pub fresh: bool,
}

#[derive(Debug, serde::Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WorldGetInput {
    #[serde(default)]
    pub world_id: String,
    #[serde(default)]
    pub force: bool,
    #[serde(default)]
    pub full: bool,
}

#[derive(Clone)]
pub struct LocalDataRuntime {
    pub(crate) db: Arc<DatabaseService>,
    pub(crate) store: LocalDataStore,
    pub(crate) profile_config: Arc<dyn vrcx_0_application::profile::ProfileConfigStore>,
    pub(crate) auth_scope: RuntimeAuthScope,
    pub(crate) tasks: TaskSupervisor,
    pub(crate) avatar_cache: Arc<AvatarCache>,
    pub(crate) world_cache: Arc<WorldCache>,
    pub(crate) file_cache: FileCache,
    pub(crate) realtime: Arc<RealtimeHostRuntime>,
    pub(crate) saved_group_favorites: vrcx_0_application::social::SavedGroupFavoritesRuntime,
    pub(crate) favorite_mutations: FavoriteMutationCoordinator,
    pub(crate) mutual_graph_fetch: MutualGraphFetchRuntime,
    pub(crate) mutual_graph_store: Arc<vrcx_0_outbound_adapters::LocalMutualGraphStore>,
    pub(crate) mutual_graph_remote: Arc<vrcx_0_outbound_adapters::VrchatRequestAdapter>,
    /// 动作身份（多账号）：共同好友抓取在 ownerUserId 非活跃账号时用该账号的隔离客户端。
    pub(crate) acting: Arc<dyn vrcx_0_application::accounts::ActingAccountClient>,
    /// 好友的模型页：feed_avatar 聚合 + 删除探测的本地存储（数据库适配器）。
    pub(crate) friend_avatar_usage_store:
        Arc<vrcx_0_outbound_adapters::LocalAvatarApplicationAdapter>,
    /// 好友的模型页：删除探测的远程端口（WebClient 适配器）。
    pub(crate) friend_avatar_probe_remote:
        Arc<vrcx_0_outbound_adapters::VrchatFriendAvatarProbeRemote>,
}

impl LocalDataRuntime {
    fn current_owner(&self) -> OwnerId {
        OwnerId::new(self.auth_scope.snapshot().current_user_id)
    }

    /// 读命令的 owner 作用域：显式列表优先（Some 且非空 = 跨账号合并），
    /// None / 空列表回落到当前活跃会话（与改造前行为一致）。
    fn resolve_owner_user_ids(&self, owner_user_ids: Option<Vec<OwnerId>>) -> Vec<OwnerId> {
        match owner_user_ids {
            Some(owner_user_ids) if !owner_user_ids.is_empty() => owner_user_ids,
            _ => vec![self.current_owner()],
        }
    }

    /// 写命令的 owner：显式账号优先，缺省写到当前活跃会话的分表。
    fn resolve_owner_user_id(&self, owner_user_id: Option<OwnerId>) -> OwnerId {
        owner_user_id.unwrap_or_else(|| self.current_owner())
    }

    fn game_state_store(&self) -> crate::game_state_store::PersistenceGameStateStore {
        crate::game_state_store::PersistenceGameStateStore::new(Arc::clone(&self.db))
    }

    pub async fn avatar_get(&self, input: AvatarGetInput) -> Result<Option<RawJson>> {
        let auth_scope = self.auth_scope.snapshot();
        let fallback_endpoint = default_vrchat_api_endpoint();
        let endpoint = if auth_scope.endpoint.is_empty() {
            fallback_endpoint.as_str()
        } else {
            auth_scope.endpoint.as_str()
        };
        self.avatar_cache
            .resolve(
                &auth_scope.current_user_id,
                endpoint,
                &input.avatar_id,
                input.full,
                input.fresh,
            )
            .await
            .map(|avatar| avatar.map(|value| RawJson::from(value.as_ref().clone())))
    }

    pub async fn avatar_resolve_summaries(
        &self,
        avatar_ids: Vec<String>,
    ) -> HashMap<String, RawJson> {
        let auth_scope = self.auth_scope.snapshot();
        let fallback_endpoint = default_vrchat_api_endpoint();
        let endpoint = if auth_scope.endpoint.is_empty() {
            fallback_endpoint.as_str()
        } else {
            auth_scope.endpoint.as_str()
        };
        self.avatar_cache
            .resolve_summaries(&auth_scope.current_user_id, endpoint, &avatar_ids)
            .await
            .into_iter()
            .map(|(id, value)| (id, RawJson::from(value.as_ref().clone())))
            .collect()
    }

    pub fn avatar_find_by_image_url(&self, image_url: String) -> Result<Option<RawJson>> {
        let auth_scope = self.auth_scope.snapshot();
        let fallback_endpoint = default_vrchat_api_endpoint();
        let endpoint = if auth_scope.endpoint.is_empty() {
            fallback_endpoint.as_str()
        } else {
            auth_scope.endpoint.as_str()
        };
        self.avatar_cache
            .find_by_image_url(&auth_scope.current_user_id, endpoint, &image_url)
            .map(|avatar| avatar.map(|value| RawJson::from(value.as_ref().clone())))
    }

    pub async fn world_get(&self, input: WorldGetInput) -> Result<VrchatResponse> {
        let auth_scope = self.auth_scope.snapshot();
        let fallback_endpoint = default_vrchat_api_endpoint();
        let endpoint = if auth_scope.endpoint.is_empty() {
            fallback_endpoint.as_str()
        } else {
            auth_scope.endpoint.as_str()
        };
        self.world_cache
            .get(endpoint, &input.world_id, input.force, input.full)
            .await
    }

    pub async fn file_metadata_get(&self, file_url_or_id: String) -> Option<FileMetadataOutput> {
        let file_id = extract_file_id(&file_url_or_id)?;
        let auth_scope = self.auth_scope.snapshot();
        self.file_cache
            .resolve(&auth_scope.endpoint, &file_id)
            .await
    }

    pub fn set_feed_persistence_disabled(&self, disabled: bool) -> Result<()> {
        self.realtime.set_feed_persistence_disabled(disabled)
    }

    /// 每个已保存账号的本地数据量摘要。
    ///
    /// 显式跨 owner 聚合（阶段①读侧）：调用方给出 saved credentials 的账号列表，
    /// 这里逐个账号查询其自身 `{prefix}_*` 表；只做 COUNT，不读取其他账号的业务行。
    pub fn account_overview_list(
        &self,
        owner_user_ids: Vec<OwnerId>,
    ) -> Result<Vec<AccountOverview>> {
        self.store.account_overview_list(owner_user_ids)
    }

    /// 各账号的好友名册 id 快照（多账号好友归属，Rust-D）。
    pub fn account_friend_rosters(
        &self,
        owner_user_ids: Vec<OwnerId>,
    ) -> Result<Vec<vrcx_0_contracts::account::AccountFriendRoster>> {
        self.store.account_friend_rosters(owner_user_ids)
    }

    pub fn query_feed_latest(&self, query: FeedLatestQueryInput) -> Result<FeedReadModelOutput> {
        self.realtime.query_feed_latest(query)
    }

    pub fn query_feed_search(&self, query: FeedSearchQueryInput) -> Result<FeedReadModelOutput> {
        self.realtime.query_feed_search(query)
    }

    /// 本地收藏添加；`owner_user_id` 指定写到哪个账号的 owner 范围
    /// （缺省 = 当前活跃会话）。
    pub fn favorite_add_local(
        &self,
        kind: FavoriteEntityKind,
        entity_id: String,
        group_id: i64,
        owner_user_id: Option<OwnerId>,
    ) -> Result<i64> {
        self.favorite_mutations.add_local_for_owner(
            kind,
            entity_id,
            group_id,
            owner_user_id.as_ref(),
        )
    }

    /// 本地收藏移除；`owner_user_id` 语义同 [`Self::favorite_add_local`]。
    pub fn favorite_remove_local(
        &self,
        kind: FavoriteEntityKind,
        entity_id: String,
        group_id: i64,
        owner_user_id: Option<OwnerId>,
    ) -> Result<i64> {
        self.favorite_mutations.remove_local_for_owner(
            kind,
            entity_id,
            group_id,
            owner_user_id.as_ref(),
        )
    }

    pub fn saved_group_favorites_snapshot(&self) -> Result<SavedGroupFavoritesSnapshot> {
        self.saved_group_favorites.snapshot()
    }

    pub fn saved_group_collection_create(
        &self,
        input: SavedGroupCollectionCreateInput,
    ) -> Result<i64> {
        self.saved_group_favorites.create_collection(input)
    }

    pub fn saved_group_collection_delete(
        &self,
        input: SavedGroupCollectionDeleteInput,
    ) -> Result<i64> {
        self.saved_group_favorites.delete_collection(input)
    }

    pub fn saved_group_favorite_add(&self, input: SavedGroupFavoriteAddInput) -> Result<i64> {
        self.saved_group_favorites.add_group(input)
    }

    pub fn saved_group_favorite_remove(&self, input: SavedGroupFavoriteRemoveInput) -> Result<i64> {
        self.saved_group_favorites.remove_group(input)
    }

    pub fn mutual_graph_fetch_cancel(
        &self,
        input: MutualGraphFetchCancelInput,
    ) -> Result<MutualGraphFetchStatus> {
        self.mutual_graph_fetch.cancel(input)
    }

    pub fn mutual_graph_fetch_start(
        &self,
        input: MutualGraphFetchStartInput,
    ) -> Result<MutualGraphFetchStatus> {
        self.mutual_graph_fetch.start(
            input,
            self.mutual_graph_store.clone(),
            self.mutual_graph_remote.clone(),
            Some(self.acting.clone()),
            self.auth_scope.clone(),
            self.tasks.clone(),
        )
    }

    pub async fn mutual_graph_friend_refresh(
        &self,
        input: MutualGraphFriendRefreshInput,
    ) -> Result<MutualGraphFriendRefreshOutput> {
        refresh_mutual_graph_friend(
            MutualGraphRequestDeps::new(
                self.mutual_graph_store.as_ref(),
                self.mutual_graph_remote.as_ref(),
                &self.auth_scope,
            )
            .with_acting(self.acting.as_ref()),
            input,
        )
        .await
    }

    pub async fn user_mutual_friends_list(
        &self,
        input: UserMutualFriendsListInput,
        acting_user_id: Option<OwnerId>,
    ) -> Result<UserMutualFriendsListOutput> {
        get_user_mutual_friends_list(
            MutualGraphRequestDeps::new(
                self.mutual_graph_store.as_ref(),
                self.mutual_graph_remote.as_ref(),
                &self.auth_scope,
            )
            .with_acting(self.acting.as_ref()),
            &self.realtime,
            input,
            acting_user_id.as_ref(),
        )
        .await
    }

    /// 关注玩家的共同好友快照（档案对话框「共同好友」页签数据通路）：
    /// 读取后台 mutual 比对的内存基线，双向覆盖关注玩家与好友两个视角。
    pub fn watched_user_mutual_friends(
        &self,
        user_id: String,
    ) -> Result<vrcx_0_contracts::mutual_graph::WatchedUserMutualFriendsOutput> {
        Ok(self.realtime.watched_user_mutual_friends_snapshot(&user_id))
    }

    pub fn activity_overlap_view(
        &self,
        input: ActivityOverlapViewBuildInput,
    ) -> Result<ActivityOverlapViewOutput> {
        self.store.activity_overlap_view(input)
    }

    pub fn activity_view(&self, input: ActivityViewBuildInput) -> Result<ActivityViewOutput> {
        self.store.activity_view(input)
    }

    pub fn activity_page_view(&self, input: ActivityPageBuildInput) -> Result<ActivityPageView> {
        vrcx_0_application_activity::activity_page::activity_page_view_build(
            &vrcx_0_outbound_adapters::LocalActivityPageStore::new(self.db.as_ref()),
            input,
        )
    }

    pub fn activity_journey_visits(
        &self,
        input: ActivityJourneyDayInput,
    ) -> Result<Vec<ActivityJourneyVisit>> {
        self.store.activity_journey_visits(input)
    }

    pub fn activity_journey_days(&self, input: ActivityJourneyDaysInput) -> Result<Vec<String>> {
        self.store.activity_journey_days(input)
    }

    pub fn avatar_history_clear(&self, user_id: String) -> Result<()> {
        self.store.avatar_history_clear(user_id)
    }

    pub fn avatar_history_list(
        &self,
        user_id: String,
        limit: i64,
    ) -> Result<Vec<AvatarCacheOutput>> {
        self.store.avatar_history_list(user_id, limit)
    }

    pub fn avatar_usage_ranking(&self, user_id: String, limit: i64) -> Result<Vec<AvatarUsageRow>> {
        self.store.avatar_usage_ranking(user_id, limit)
    }

    pub fn avatar_wear_segments(
        &self,
        user_id: String,
        from_ms: i64,
        to_ms: i64,
    ) -> Result<Vec<AvatarWearSegment>> {
        self.store.avatar_wear_segments(user_id, from_ms, to_ms)
    }

    /// 好友的模型页：按好友聚合换模动态（`friend_user_id` 为空则返回全部好友）。
    /// 当前用户取认证快照，避免前端传错账号造成跨账号读取；
    /// `owner_user_ids` 为 None / 空列表时沿用当前活跃会话，Some(列表) 时
    /// 各账号 `feed_avatar` 分表按 (好友, 模型) 合并（次数求和、时间取极值）。
    pub fn friend_avatar_usage(
        &self,
        friend_user_id: String,
        owner_user_ids: Option<Vec<OwnerId>>,
    ) -> Result<Vec<FriendAvatarUsageRow>> {
        let owners = self.resolve_owner_user_ids(owner_user_ids);
        if owners.len() == 1 {
            let current_user_id = owners[0].as_str().trim().to_string();
            if current_user_id.is_empty() {
                return Ok(Vec::new());
            }
            vrcx_0_application::avatars::FriendAvatarUsageStore::friend_avatar_usage(
                self.friend_avatar_usage_store.as_ref(),
                current_user_id,
                friend_user_id,
            )
        } else {
            // 跨账号查询经由 outbound 适配器（桌面宿主不直连持久化查询）。
            self.store
                .friend_avatar_usage_list_for_owners(&owners, friend_user_id)
        }
    }

    /// 好友的模型页：读取已缓存的删除探测结论。
    pub fn friend_avatar_deleted(
        &self,
        probe_keys: Vec<String>,
    ) -> Result<Vec<FriendAvatarDeletedStatus>> {
        vrcx_0_application::avatars::FriendAvatarUsageStore::friend_avatar_deleted(
            self.friend_avatar_usage_store.as_ref(),
            &probe_keys,
        )
    }

    /// 好友的模型页：懒探测一条删除状态（404 才算删除，结论持久化）。
    pub async fn friend_avatar_probe_deletion(
        &self,
        probe_key: String,
        probe_kind: String,
    ) -> Result<FriendAvatarDeletedStatus> {
        vrcx_0_application::avatars::probe_friend_avatar_deletion(
            self.friend_avatar_probe_remote.as_ref(),
            self.friend_avatar_usage_store.as_ref(),
            &self.auth_scope,
            probe_key,
            probe_kind,
        )
        .await
    }

    pub fn avatar_tag_add(&self, avatar_id: String, tag: Value, color: Value) -> Result<i64> {
        self.store.avatar_tag_add(avatar_id, tag, color)
    }

    pub fn avatar_tag_remove(&self, avatar_id: String, tag: Value) -> Result<i64> {
        self.store.avatar_tag_remove(avatar_id, tag)
    }

    pub fn avatar_tag_update_color(
        &self,
        avatar_id: String,
        tag: Value,
        color: Value,
    ) -> Result<i64> {
        self.store.avatar_tag_update_color(avatar_id, tag, color)
    }

    pub fn avatar_tags_distinct(&self) -> Result<Vec<String>> {
        self.store.avatar_tags_distinct()
    }

    pub fn avatar_tags_get(&self, avatar_id: String) -> Result<Vec<AvatarTagOutput>> {
        self.store.avatar_tags_get(avatar_id)
    }

    pub fn avatar_tags_list(&self) -> Result<Vec<AvatarTagOutput>> {
        self.store.avatar_tags_list()
    }

    pub fn avatar_tags_patch(&self, avatar_id: String, patch: AvatarTagsPatchInput) -> Result<()> {
        self.store.avatar_tags_patch(avatar_id, patch)
    }

    pub fn avatar_tags_remove_all(&self, avatar_id: String) -> Result<i64> {
        self.store.avatar_tags_remove_all(avatar_id)
    }

    pub fn avatar_tags_replace(
        &self,
        avatar_id: String,
        entries: Vec<AvatarTagInput>,
    ) -> Result<()> {
        self.store.avatar_tags_replace(avatar_id, entries)
    }

    pub fn avatar_time_spent_get(
        &self,
        user_id: String,
        avatar_id: String,
    ) -> Result<AvatarTimeSpentOutput> {
        self.store.avatar_time_spent_get(user_id, avatar_id)
    }

    pub fn avatar_time_spent_list(&self, user_id: String) -> Result<Vec<AvatarTimeSpentOutput>> {
        self.store.avatar_time_spent_list(user_id)
    }

    pub fn browse_history_record(&self, input: BrowseHistoryRecordInput) -> Result<()> {
        self.store.browse_history_record(input)
    }

    pub fn browse_history_query(
        &self,
        input: BrowseHistoryQueryInput,
    ) -> Result<BrowseHistoryPageOutput> {
        self.store.browse_history_query(input)
    }

    pub fn browse_history_delete(
        &self,
        owner_user_id: OwnerId,
        entity_kind: BrowseHistoryEntityKind,
        entity_id: String,
    ) -> Result<i64> {
        self.store
            .browse_history_delete(owner_user_id, entity_kind, entity_id)
    }

    pub fn browse_history_clear(
        &self,
        owner_user_id: OwnerId,
        entity_kind: Option<BrowseHistoryEntityKind>,
    ) -> Result<i64> {
        self.store.browse_history_clear(owner_user_id, entity_kind)
    }

    pub fn browse_history_retention_days_get(&self) -> Result<i64> {
        self.store.browse_history_retention_days_get()
    }

    pub fn browse_history_retention_days_set(&self, retention_days: i64) -> Result<i64> {
        self.store.browse_history_retention_days_set(retention_days)
    }

    pub fn media_history_list(&self, limit: i64) -> Result<Vec<MediaParseHistoryRow>> {
        self.store.media_history_list(limit)
    }

    pub fn media_history_upsert(
        &self,
        input: MediaParseHistoryInput,
    ) -> Result<MediaParseHistoryRow> {
        self.store.media_history_upsert(input)
    }

    pub fn media_history_remove(&self, id: i64) -> Result<i64> {
        self.store.media_history_remove(id)
    }

    pub fn media_history_clear(&self) -> Result<i64> {
        self.store.media_history_clear()
    }

    pub fn config_list_values(&self) -> Result<Vec<ConfigReadEntry>> {
        vrcx_0_application::profile::list_config_values(self.profile_config.as_ref())
    }

    pub fn config_remove_value(&self, key: String) -> Result<i64> {
        vrcx_0_application::profile::remove_config_value(self.profile_config.as_ref(), key)
    }

    pub fn config_set_values(&self, entries: Vec<ConfigWriteEntry>) -> Result<()> {
        vrcx_0_application::profile::set_config_values(self.profile_config.as_ref(), entries)
    }

    pub fn maintenance_table_sizes(&self, user_id: String) -> Result<MaintenanceTableSizesOutput> {
        self.store.maintenance_table_sizes(user_id)
    }

    pub fn ensure_user_tables(&self, user_id: String) -> Result<UserTableContextOutput> {
        self.store.ensure_user_tables(user_id)
    }

    pub fn favorite_list(
        &self,
        kind: FavoriteEntityKind,
        owner_user_ids: Option<Vec<OwnerId>>,
    ) -> Result<Vec<FavoriteRow>> {
        let store = vrcx_0_outbound_adapters::LocalFavoriteStore::new(Arc::clone(&self.db));
        let owners = self.resolve_owner_user_ids(owner_user_ids);
        if owners.len() == 1 {
            vrcx_0_application::favorites::list_local_favorites(&store, &owners[0], kind)
        } else {
            vrcx_0_application::favorites::list_local_favorites_for_owners(&store, &owners, kind)
        }
    }

    pub fn favorite_custom_order(
        &self,
        kind: FavoriteEntityKind,
        owner_user_ids: Option<Vec<OwnerId>>,
    ) -> Result<Vec<FavoriteRow>> {
        let store = vrcx_0_outbound_adapters::LocalFavoriteStore::new(Arc::clone(&self.db));
        let owners = self.resolve_owner_user_ids(owner_user_ids);
        if owners.len() == 1 {
            vrcx_0_application::favorites::list_local_favorite_custom_order(
                &store, &owners[0], kind,
            )
        } else {
            vrcx_0_application::favorites::list_local_favorite_custom_order_for_owners(
                &store, &owners, kind,
            )
        }
    }

    pub fn favorite_snapshot(
        &self,
        kind: FavoriteEntityKind,
        owner_user_ids: Option<Vec<OwnerId>>,
    ) -> Result<LocalFavoriteSnapshot> {
        let store = vrcx_0_outbound_adapters::LocalFavoriteStore::new(Arc::clone(&self.db));
        let owners = self.resolve_owner_user_ids(owner_user_ids);
        if owners.len() == 1 {
            vrcx_0_application::favorites::get_local_favorite_snapshot(&store, &owners[0], kind)
        } else {
            vrcx_0_application::favorites::get_local_favorite_snapshot_for_owners(
                &store, &owners, kind,
            )
        }
    }

    pub async fn favorite_local_world_details_refresh(
        &self,
    ) -> Result<LocalWorldDetailsRefreshOutput> {
        let store = vrcx_0_outbound_adapters::LocalFavoriteStore::new(Arc::clone(&self.db));
        let auth_scope = self.auth_scope.snapshot();
        let fallback_endpoint = default_vrchat_api_endpoint();
        let endpoint = if auth_scope.endpoint.is_empty() {
            fallback_endpoint.as_str()
        } else {
            auth_scope.endpoint.as_str()
        };
        let remote =
            vrcx_0_outbound_adapters::CachedLocalWorldDetailsRemote::new(self.world_cache.as_ref());
        vrcx_0_application::favorites::refresh_local_world_details(
            &store,
            &OwnerId::new(auth_scope.current_user_id.clone()),
            &remote,
            endpoint,
        )
        .await
    }

    pub fn cleanup_avatar_feed_history(
        &self,
        cutoff_date: Option<String>,
    ) -> Result<AvatarFeedCleanupOutcome> {
        let adapter =
            vrcx_0_outbound_adapters::LocalAvatarApplicationAdapter::new(Arc::clone(&self.db));
        vrcx_0_application::avatars::cleanup_avatar_feed_history(
            &adapter,
            self.auth_scope.snapshot().current_user_id,
            cutoff_date,
        )
    }

    pub fn feed_rows_query(&self, query: FeedRowsQueryInput) -> Result<Vec<FeedRowOutput>> {
        self.store.feed_rows_query(query)
    }

    /// Feed 分页查询（合流模式一次请求覆盖所有账号，游标跨账号唯一）。
    pub fn feed_rows_page_query(&self, query: FeedRowsQueryInput) -> Result<FeedRowsPageOutput> {
        self.store.feed_rows_page_query(query)
    }

    pub fn friend_log_current_list(&self, user_id: String) -> Result<Vec<FriendLogCurrentOutput>> {
        self.store.friend_log_current_list(user_id)
    }

    pub fn friend_log_history_delete(
        &self,
        user_id: String,
        entry: FriendLogHistoryEntryInput,
    ) -> Result<i64> {
        self.store.friend_log_history_delete(user_id, entry)
    }

    /// 好友日志历史查询。
    ///
    /// `owner_user_ids` 为 None / 空列表时保持现状（单账号，owner 取
    /// `query.user_id`）；Some(非空) 时跨账号聚合，每行带 `owner_user_id`。
    ///
    /// 聚合分页的游标是**全局一致**的：每个 owner 分表在自己的 row id 区间
    /// 里编码成全局 id（高位 = owner 位次，低位 = 真实 row id），前端沿用
    /// `{createdAt, rowId}` 游标即可不漏不重。
    pub fn friend_log_history_query(
        &self,
        query: FriendLogHistoryQueryInput,
        owner_user_ids: Option<Vec<OwnerId>>,
    ) -> Result<Vec<FriendLogHistoryRowOutput>> {
        let owners = friend_log_owner_scope(owner_user_ids);
        if owners.is_empty() {
            return self.friend_log_history_for_owner(query);
        }
        if owners.len() == 1 {
            let mut query = query;
            query.user_id = owners[0].as_str().to_string();
            return self.friend_log_history_for_owner(query);
        }
        self.friend_log_history_for_owners(query, &owners)
    }

    fn friend_log_history_for_owner(
        &self,
        query: FriendLogHistoryQueryInput,
    ) -> Result<Vec<FriendLogHistoryRowOutput>> {
        let owner_user_id = query.user_id.trim().to_string();
        Ok(self
            .store
            .friend_log_history_query(query)?
            .into_iter()
            .map(|row| friend_log_history_row(&owner_user_id, row.row_id, row.row_id, row))
            .collect())
    }

    fn friend_log_history_for_owners(
        &self,
        query: FriendLogHistoryQueryInput,
        owners: &[OwnerId],
    ) -> Result<Vec<FriendLogHistoryRowOutput>> {
        friend_log_history_aggregate(query, owners, |owner_query| {
            self.store.friend_log_history_query(owner_query)
        })
    }

    pub fn game_log_entries_add(&self, kind: GameLogWriteKind, entries: Vec<Value>) -> Result<u64> {
        self.store
            .game_log_entries_add(&self.current_owner(), kind, entries)
    }

    pub fn game_log_entry_delete(&self, kind: GameLogEntryDeleteKind, entry: Value) -> Result<i64> {
        self.store
            .game_log_entry_delete(&self.current_owner(), kind, entry)
    }

    pub fn game_log_instance_delete(&self, location: String, event_ids: Vec<i64>) -> Result<i64> {
        self.store
            .game_log_instance_delete(&self.current_owner(), location, event_ids)
    }

    pub fn game_log_instance_delete_by_location(&self, location: String) -> Result<i64> {
        self.store
            .game_log_instance_delete_by_location(&self.current_owner(), location)
    }

    pub fn game_log_import_inspect(
        &self,
        paths: Vec<String>,
        game_running: bool,
    ) -> Result<Vec<vrcx_0_application_game::GameLogImportFile>> {
        crate::game_log_import::inspect_game_log_import(&self.current_owner(), &paths, game_running)
    }

    pub fn game_log_import(
        &self,
        paths: Vec<String>,
        consent: vrcx_0_application_game::GameLogImportConsent,
        game_running: bool,
    ) -> Result<Vec<vrcx_0_application_game::GameLogImportFile>> {
        crate::game_log_import::import_game_log(
            &self.db,
            self.profile_config.as_ref(),
            &self.current_owner(),
            &paths,
            consent,
            game_running,
        )
    }

    /// 游戏日志查询；`owner_user_ids` 为 None / 空列表时沿用当前活跃会话。
    pub fn game_log_query(
        &self,
        query: GameLogQuery,
        owner_user_ids: Option<Vec<OwnerId>>,
    ) -> Result<GameLogQueryOutput> {
        let owners = self.resolve_owner_user_ids(owner_user_ids);
        if owners.len() == 1 {
            self.store.game_log_query(&owners[0], query)
        } else {
            self.store.game_log_query_for_owners(&owners, query)
        }
    }

    /// 往期实例（group 维度）；`owner_user_ids` 为 None / 空列表时沿用当前活跃会话。
    pub fn previous_instances_by_group_id(
        &self,
        group_id: String,
        owner_user_ids: Option<Vec<OwnerId>>,
    ) -> Result<Vec<GameLogPreviousInstanceGroupOutput>> {
        let owners = self.resolve_owner_user_ids(owner_user_ids);
        if owners.len() == 1 {
            self.store
                .previous_instances_by_group_id(&owners[0], group_id)
        } else {
            self.store
                .previous_instances_by_group_id_for_owners(&owners, group_id)
        }
    }

    /// 往期实例（world 维度）；`owner_user_ids` 为 None / 空列表时沿用当前活跃会话。
    pub fn previous_instances_by_world_id(
        &self,
        world_id: String,
        owner_user_ids: Option<Vec<OwnerId>>,
    ) -> Result<Vec<GameLogPreviousInstanceWorldOutput>> {
        let owners = self.resolve_owner_user_ids(owner_user_ids);
        if owners.len() == 1 {
            self.store
                .previous_instances_by_world_id(&owners[0], world_id)
        } else {
            self.store
                .previous_instances_by_world_id_for_owners(&owners, world_id)
        }
    }

    pub fn world_friend_visits(&self, world_id: String) -> Result<WorldFriendVisitsOutput> {
        self.store
            .world_friend_visits(&self.current_owner(), world_id)
    }

    /// 最近 7 天各世界的好友数；`owner_user_ids` 为 None / 空列表时沿用
    /// 当前活跃会话，Some(列表) 时各账号好友合并去重。
    pub fn world_recent_friend_counts(
        &self,
        world_ids: Vec<String>,
        owner_user_ids: Option<Vec<OwnerId>>,
    ) -> Result<Vec<WorldRecentFriendCountRow>> {
        let owners = self.resolve_owner_user_ids(owner_user_ids);
        if owners.len() == 1 {
            self.store.world_recent_friend_counts(&owners[0], world_ids)
        } else {
            self.store
                .world_recent_friend_counts_for_owners(&owners, world_ids)
        }
    }

    /// 「好友的世界」：按好友 × 世界聚合游玩时长与次数（owner 取当前已认证账号）。
    /// `owner_user_ids` 为 None / 空列表时沿用当前活跃会话，Some(列表) 时
    /// 逐账号聚合后按 world_id 合并（时长/次数求和）。
    pub fn friend_worlds(
        &self,
        user_id: String,
        sort: FriendWorldsSort,
        owner_user_ids: Option<Vec<OwnerId>>,
    ) -> Result<FriendWorldsOutput> {
        let owners = self.resolve_owner_user_ids(owner_user_ids);
        if owners.len() == 1 {
            self.store.friend_worlds(&owners[0], user_id, sort)
        } else {
            self.store.friend_worlds_for_owners(&owners, user_id, sort)
        }
    }

    /// 游戏日志会话视图；`owner_user_ids` 为 None / 空列表时沿用当前活跃会话。
    pub fn game_log_sessions_query(
        &self,
        input: GameLogSessionsQueryInput,
        owner_user_ids: Option<Vec<OwnerId>>,
    ) -> Result<Vec<GameLogSessionDto>> {
        let owners = self.resolve_owner_user_ids(owner_user_ids);
        if owners.len() == 1 {
            vrcx_0_application_game::game_log_sessions_query(
                &self.game_state_store(),
                &owners[0],
                input,
            )
        } else {
            let adapter = MultiOwnerGameLogSessionQueries {
                store: &self.store,
                owners: &owners,
            };
            vrcx_0_application_game::game_log_sessions_query(&adapter, &owners[0], input)
        }
    }

    pub fn seen_players_search(
        &self,
        name_query: String,
        limit: i64,
    ) -> Result<Vec<ResolvedUserRow>> {
        self.store
            .seen_players_search(&self.current_owner(), name_query, limit)
    }

    /// 实例历史；`owner_user_ids` 为 None / 空列表时沿用当前活跃会话。
    pub fn instance_history_query(
        &self,
        input: InstanceHistoryQueryInput,
        owner_user_ids: Option<Vec<OwnerId>>,
    ) -> Result<Vec<InstanceHistoryEntryOutput>> {
        let owners = self.resolve_owner_user_ids(owner_user_ids);
        if owners.len() == 1 {
            vrcx_0_application_game::instance_history_query(
                &self.game_state_store(),
                &owners[0],
                input,
            )
        } else {
            let adapter = MultiOwnerInstanceHistoryQueries {
                store: &self.store,
                owners: &owners,
            };
            vrcx_0_application_game::instance_history_query(&adapter, &owners[0], input)
        }
    }

    pub fn local_moderation_get(
        &self,
        owner_user_id: OwnerId,
        user_id: String,
    ) -> Result<Option<LocalModerationOutput>> {
        self.store.local_moderation_get(owner_user_id, user_id)
    }

    pub fn mutual_graph_snapshot_get(&self, user_id: String) -> Result<MutualGraphSnapshotOutput> {
        self.store.mutual_graph_snapshot_get(user_id)
    }

    /// 「好友的好友」日志池：owner 取当前已认证账号；未登录时返回空列表。
    /// `owner_user_ids` 为 None / 空列表时沿用当前活跃会话，Some(列表) 跨账号合并。
    pub fn friend_network_met_users_get(
        &self,
        owner_user_ids: Option<Vec<OwnerId>>,
    ) -> Result<Vec<FriendNetworkMetUserOutput>> {
        let owners = self.resolve_owner_user_ids(owner_user_ids);
        if owners.len() == 1 {
            self.store.friend_network_met_users(owners[0].clone())
        } else {
            self.store.friend_network_met_users_for_owners(&owners)
        }
    }

    /// 已持久化的「好友的好友」反查结果；未登录时返回空列表。
    /// Some(列表) 时按 user_id 合并各账号结果（最新反查时间优先）。
    pub fn friend_network_analysis_get(
        &self,
        owner_user_ids: Option<Vec<OwnerId>>,
    ) -> Result<Vec<FriendNetworkAnalysisOutput>> {
        let owners = self.resolve_owner_user_ids(owner_user_ids);
        if owners.len() == 1 {
            self.store.friend_network_analysis_list(owners[0].clone())
        } else {
            self.store.friend_network_analysis_list_for_owners(&owners)
        }
    }

    /// 保存一次反查结果；未登录时报错（不允许把结果写到空账号下）。
    /// `owner_user_id` 显式给出时写到该账号的分表（聚焦非活跃账号的保存），
    /// None 时沿用当前活跃会话（旧行为）。
    pub fn friend_network_analysis_save(
        &self,
        input: FriendNetworkAnalysisSaveInput,
        owner_user_id: Option<OwnerId>,
    ) -> Result<()> {
        let owner = self.resolve_owner_user_id(owner_user_id);
        if owner.is_empty() {
            return Err(vrcx_0_application_core::Error::Custom(
                "Saving friend network analysis requires an authenticated session.".into(),
            ));
        }
        self.store.friend_network_analysis_save(owner, input)
    }

    /// 「热门世界」榜单：owner 取当前已认证账号；未登录时返回空列表。
    /// `owner_user_ids` 为 None / 空列表时沿用当前活跃会话，Some(列表) 跨账号合并。
    pub fn hot_worlds_get(
        &self,
        days: i64,
        owner_user_ids: Option<Vec<OwnerId>>,
    ) -> Result<Vec<HotWorldOutput>> {
        let owners = self.resolve_owner_user_ids(owner_user_ids);
        if owners.len() == 1 {
            self.store.hot_worlds(owners[0].clone(), days)
        } else {
            self.store.hot_worlds_for_owners(&owners, days)
        }
    }

    /// 「热门世界」好友详情：owner 取当前已认证账号；未登录时返回空列表。
    /// Some(列表) 时按 (账号, 好友) 分组，返回行携带 `ownerUserId`。
    pub fn hot_world_friend_detail_get(
        &self,
        world_id: String,
        days: i64,
        owner_user_ids: Option<Vec<OwnerId>>,
    ) -> Result<Vec<HotWorldFriendDetailOutput>> {
        let owners = self.resolve_owner_user_ids(owner_user_ids);
        if owners.len() == 1 {
            self.store
                .hot_world_friend_detail(owners[0].clone(), world_id, days)
        } else {
            self.store
                .hot_world_friend_detail_for_owners(&owners, world_id, days)
        }
    }

    /// 好友分组快照；未登录时返回空列表。
    /// Some(列表) 时按 user_id 合并各账号的分组并集。
    pub fn friend_groups_snapshot_get(
        &self,
        owner_user_ids: Option<Vec<OwnerId>>,
    ) -> Result<Vec<FriendGroupSnapshotOutput>> {
        let owners = self.resolve_owner_user_ids(owner_user_ids);
        if owners.len() == 1 {
            self.store.friend_group_snapshot_list(owners[0].clone())
        } else {
            self.store.friend_group_snapshot_list_for_owners(&owners)
        }
    }

    /// 保存好友分组快照；未登录时报错（不允许把快照写到空账号下）。
    /// `owner_user_id` 显式给出时写到该账号的分表（聚焦非活跃账号的保存），
    /// None 时沿用当前活跃会话（旧行为）。
    pub fn friend_groups_snapshot_save(
        &self,
        input: FriendGroupSnapshotSaveInput,
        owner_user_id: Option<OwnerId>,
    ) -> Result<()> {
        let owner = self.resolve_owner_user_id(owner_user_id);
        if owner.is_empty() {
            return Err(vrcx_0_application_core::Error::Custom(
                "Saving friend group snapshots requires an authenticated session.".into(),
            ));
        }
        self.store.friend_group_snapshot_save(owner, input)
    }

    /// 关注的非好友玩家：owner 取当前已认证账号，天然按账号隔离。
    /// 未登录时 list 返回空、add/toggle 报错。
    ///
    /// `owner_user_ids` 为 None / 空列表时沿用当前活跃会话，Some(列表) 跨账号合并
    /// （同一玩家保留最早加入的一条）。
    pub fn watched_users_list(
        &self,
        owner_user_ids: Option<Vec<OwnerId>>,
    ) -> Result<Vec<WatchedUser>> {
        let owners = self.resolve_owner_user_ids(owner_user_ids);
        if owners.len() == 1 {
            self.store.watched_users_list(owners[0].clone())
        } else {
            self.store.watched_users_list_for_owners(&owners)
        }
    }

    /// 加入关注；`owner_user_id` 指定写到哪个账号的分表，缺省为当前活跃会话。
    pub fn watched_users_add(
        &self,
        user_id: String,
        display_name: String,
        owner_user_id: Option<OwnerId>,
    ) -> Result<WatchedUser> {
        let owner = self.resolve_owner_user_id(owner_user_id);
        if owner.is_empty() {
            return Err(vrcx_0_application_core::Error::Custom(
                "Watching users requires an authenticated session.".into(),
            ));
        }
        self.store.watched_users_add(owner, user_id, display_name)
    }

    /// 取消关注；`owner_user_id` 指定操作哪个账号的分表，缺省为当前活跃会话。
    pub fn watched_users_remove(
        &self,
        user_id: String,
        owner_user_id: Option<OwnerId>,
    ) -> Result<bool> {
        let owner = self.resolve_owner_user_id(owner_user_id);
        if owner.is_empty() {
            return Ok(false);
        }
        self.store.watched_users_remove(owner, user_id)
    }

    /// 切换关注状态；`owner_user_id` 指定操作哪个账号的分表，缺省为当前活跃会话。
    pub fn watched_users_toggle(
        &self,
        user_id: String,
        display_name: String,
        owner_user_id: Option<OwnerId>,
    ) -> Result<bool> {
        let owner = self.resolve_owner_user_id(owner_user_id);
        if owner.is_empty() {
            return Err(vrcx_0_application_core::Error::Custom(
                "Watching users requires an authenticated session.".into(),
            ));
        }
        self.store
            .watched_users_toggle(owner, user_id, display_name)
    }

    /// 屏蔽 / 静音列表（owner 由调用方指定）。
    ///
    /// `owner_user_ids` 显式给出且非空时跨账号合并（同一目标用户只出一行，
    /// 标志取并集）；None / 空沿用命令传入的 `owner_user_id`（零回归）。
    pub fn local_moderation_list(
        &self,
        owner_user_id: OwnerId,
        owner_user_ids: Option<Vec<OwnerId>>,
    ) -> Result<Vec<LocalModerationOutput>> {
        match owner_user_ids {
            Some(owner_user_ids) if !owner_user_ids.is_empty() => {
                self.store.local_moderation_list_for_owners(&owner_user_ids)
            }
            _ => self.store.local_moderation_list(owner_user_id),
        }
    }

    pub fn memo_get_avatar(&self, avatar_id: String) -> Result<Option<AvatarMemoOutput>> {
        self.store.memo_get_avatar(avatar_id)
    }

    pub fn memo_get_user(&self, user_id: String) -> Result<Option<UserMemoOutput>> {
        self.store.memo_get_user(user_id)
    }

    pub fn memo_get_world(&self, world_id: String) -> Result<Option<WorldMemoOutput>> {
        self.store.memo_get_world(world_id)
    }

    pub fn memo_list_user_notes(&self, owner_user_id: OwnerId) -> Result<Vec<UserNoteOutput>> {
        self.store.memo_list_user_notes(owner_user_id)
    }

    pub fn profile_bio_list(&self, owner_user_id: OwnerId) -> Result<Vec<ProfileBioOutput>> {
        self.store.profile_bio_list(owner_user_id)
    }

    pub fn self_profile_bio_history(
        &self,
        owner_user_id: OwnerId,
        limit: i64,
    ) -> Result<Vec<SelfProfileBioHistoryRow>> {
        self.store.self_profile_bio_history(owner_user_id, limit)
    }

    pub fn user_bio_history_list(
        &self,
        user_id: String,
        limit: Option<i64>,
    ) -> Result<Vec<UserBioHistoryRow>> {
        self.store.user_bio_history_list(user_id, limit)
    }

    pub fn user_bio_history_count(&self, user_id: String) -> Result<i64> {
        self.store.user_bio_history_count(user_id)
    }

    pub fn user_profile_view_record(
        &self,
        user_id: String,
    ) -> Result<Option<UserProfileViewRecord>> {
        self.store.user_profile_view_record(user_id)
    }

    pub fn user_profile_view_get(&self, user_id: String) -> Result<Option<UserProfileViewRecord>> {
        self.store.user_profile_view_get(user_id)
    }

    pub fn memo_list_users(&self) -> Result<Vec<UserMemoOutput>> {
        self.store.memo_list_users()
    }

    pub fn memo_save_avatar(&self, avatar_id: String, memo: String) -> Result<MemoSaveResult> {
        self.store.memo_save_avatar(avatar_id, memo)
    }

    pub fn memo_save_user(&self, user_id: String, memo: String) -> Result<MemoSaveResult> {
        self.store.memo_save_user(user_id, memo)
    }

    pub fn memo_save_world(&self, world_id: String, memo: String) -> Result<MemoSaveResult> {
        self.store.memo_save_world(world_id, memo)
    }

    pub fn notification_add_v1(&self, user_id: String, notification: Value) -> Result<()> {
        self.store.notification_add_v1(user_id, notification)
    }

    pub fn notification_delete(&self, user_id: String, id: String) -> Result<()> {
        self.store.notification_delete(user_id, id)
    }

    pub fn notification_expire(&self, user_id: String, id: String) -> Result<()> {
        self.store.notification_expire(user_id, id)
    }

    pub fn notification_list_query(
        &self,
        query: NotificationListQueryInput,
    ) -> Result<Vec<NotificationListItemOutput>> {
        self.store.notification_list_query(query)
    }

    /// 通知列表分页查询（合流模式一次请求覆盖所有账号，游标跨账号唯一）。
    pub fn notification_list_page_query(
        &self,
        query: NotificationListQueryInput,
    ) -> Result<NotificationListPageOutput> {
        self.store.notification_list_page_query(query)
    }

    pub fn notification_update_expired(
        &self,
        user_id: String,
        id: String,
        expired: bool,
    ) -> Result<()> {
        self.store.notification_update_expired(user_id, id, expired)
    }

    pub fn notification_v2_expire(&self, user_id: String, id: String) -> Result<()> {
        self.store.notification_v2_expire(user_id, id)
    }

    pub fn notification_v2_mark_seen(&self, user_id: String, id: String) -> Result<()> {
        self.store.notification_v2_mark_seen(user_id, id)
    }

    /// 某位玩家的活动日期列表；`owner_user_ids` 为 None / 空列表时沿用
    /// 当前活跃会话，Some(列表) 时各账号日期取并集。
    pub fn instance_activity_dates_get(
        &self,
        user_id: String,
        owner_user_ids: Option<Vec<OwnerId>>,
    ) -> Result<Vec<String>> {
        let owners = self.resolve_owner_user_ids(owner_user_ids);
        if owners.len() == 1 {
            self.store.instance_activity_dates_get(&owners[0], user_id)
        } else {
            self.store
                .instance_activity_dates_get_for_owners(&owners, user_id)
        }
    }

    /// 好友的活动行；`owner_user_ids` 为 None / 空列表时沿用当前活跃会话，
    /// Some(列表) 时各账号行去重合流（行携带来源账号 `ownerUserId`）。
    pub fn instance_activity_rows_get(
        &self,
        start_date: String,
        end_date: String,
        owner_user_ids: Option<Vec<OwnerId>>,
    ) -> Result<Vec<InstanceActivityRowOutput>> {
        let owners = self.resolve_owner_user_ids(owner_user_ids);
        if owners.len() == 1 {
            self.store
                .instance_activity_rows_get(&owners[0], start_date, end_date)
        } else {
            self.store
                .instance_activity_rows_get_for_owners(&owners, start_date, end_date)
        }
    }

    /// 世界摘要（本地缓存 + 世界名日志回退）；`owner_user_ids` 为 None / 空
    /// 列表时沿用当前活跃会话，Some(列表) 时世界名回退取各账号最新日志行。
    pub fn world_summaries_get(
        &self,
        world_ids: Vec<String>,
        owner_user_ids: Option<Vec<OwnerId>>,
    ) -> Result<HashMap<String, WorldSummaryOutput>> {
        let owners = self.resolve_owner_user_ids(owner_user_ids);
        if owners.len() == 1 {
            self.store.world_summaries_get(&owners[0], world_ids)
        } else {
            self.store
                .world_summaries_get_for_owners(&owners, world_ids)
        }
    }
}

/// 跨账号的游戏日志会话查询端口。
///
/// application-game 的会话构建逻辑只认「单 owner」端口；聚合模式下把 owner
/// 列表透传给 persistence 的 `*_for_owners` 实现，trait 方法自带的
/// `_owner` 参数在该模式下不再使用（查询覆盖整个列表）。
struct MultiOwnerGameLogSessionQueries<'a> {
    store: &'a LocalDataStore,
    owners: &'a [OwnerId],
}

impl GameLogSessionQueries for MultiOwnerGameLogSessionQueries<'_> {
    fn session_location_segments(
        &self,
        _owner: &OwnerId,
        before_id: Option<i64>,
        limit: i64,
    ) -> Result<Vec<SessionLocationSegmentRow>> {
        self.store
            .session_location_segments_for_owners(self.owners, before_id, limit)
    }

    fn session_location_segments_by_date_range(
        &self,
        _owner: &OwnerId,
        after_date: &str,
        before_date: &str,
        limit: i64,
    ) -> Result<Vec<SessionLocationSegmentRow>> {
        self.store
            .session_location_segments_by_date_range_for_owners(
                self.owners,
                after_date,
                before_date,
                limit,
            )
    }

    fn session_events_for_range(
        &self,
        _owner: &OwnerId,
        after_date: &str,
        before_date: &str,
    ) -> Result<Vec<SessionEventRow>> {
        self.store
            .session_events_for_range_for_owners(self.owners, after_date, before_date)
    }

    fn session_player_duration_rows(
        &self,
        _owner: &OwnerId,
        locations: &[String],
    ) -> Result<Vec<SessionPlayerDurationRow>> {
        self.store
            .session_player_duration_rows_for_owners(self.owners, locations)
    }
}

/// 跨账号的实例历史查询端口（owner 列表合并，trait 自带的 owner 参数忽略）。
struct MultiOwnerInstanceHistoryQueries<'a> {
    store: &'a LocalDataStore,
    owners: &'a [OwnerId],
}

impl InstanceHistoryQueries for MultiOwnerInstanceHistoryQueries<'_> {
    fn previous_instance_events(
        &self,
        _owner: &OwnerId,
        user_id: &str,
        date_from: &str,
        date_to: &str,
        limit: usize,
    ) -> Result<Vec<PreviousInstanceEventRow>> {
        self.store.previous_instance_events_for_owners(
            self.owners,
            user_id,
            date_from,
            date_to,
            limit,
        )
    }
}

/// 多账号好友日志聚合：每个 owner 分表占一个连续的 row id 区间。
///
/// 编码后的全局 row id = `(owner_count - 1 - owner_rank) * STRIDE + 真实 row id`，
/// 因此按全局 id 降序 = `created_at DESC, owner 位次 ASC, 真实 row id DESC`；
/// 每账号 2^32 行的区间对好友日志足够，且编码值远小于 JS 安全整数上限。
const FRIEND_LOG_OWNER_ROW_STRIDE: i64 = 1 << 32;

/// 归一化显式 owner 列表（去空白、排序、去重）。排序保证翻页时 owner 位次
/// 稳定，与前端传入顺序无关。
fn friend_log_owner_scope(owner_user_ids: Option<Vec<OwnerId>>) -> Vec<OwnerId> {
    let Some(owner_user_ids) = owner_user_ids else {
        return Vec::new();
    };
    let mut owners: Vec<OwnerId> = owner_user_ids
        .into_iter()
        .map(|owner| OwnerId::new(owner.as_str().trim().to_string()))
        .filter(|owner| !owner.is_empty())
        .collect();
    owners.sort();
    owners.dedup();
    owners
}

/// `created_at` → 毫秒时间戳，与 SQLite `julianday()` 可解析的格式对齐；
/// 无法解析时按 0 处理（与 `COALESCE(julianday(created_at), 0)` 一致）。
fn friend_log_created_at_key(created_at: &str) -> i64 {
    let created_at = created_at.trim();
    if created_at.is_empty() {
        return 0;
    }
    if let Ok(parsed) = chrono::DateTime::parse_from_rfc3339(created_at) {
        return parsed.timestamp_millis();
    }
    if let Ok(parsed) = chrono::NaiveDateTime::parse_from_str(created_at, "%Y-%m-%d %H:%M:%S%.f") {
        return parsed.and_utc().timestamp_millis();
    }
    0
}

fn friend_log_history_row(
    owner_user_id: &str,
    row_id: i64,
    source_row_id: i64,
    row: FriendLogHistoryOutput,
) -> FriendLogHistoryRowOutput {
    FriendLogHistoryRowOutput {
        owner_user_id: owner_user_id.to_string(),
        row_id,
        source_row_id,
        created_at: row.created_at,
        r#type: row.r#type,
        user_id: row.user_id,
        display_name: row.display_name,
        previous_display_name: row.previous_display_name,
        trust_level: row.trust_level,
        previous_trust_level: row.previous_trust_level,
        friend_number: row.friend_number,
    }
}

/// 多账号聚合查询的纯逻辑：按 owner 分表查询、换算全局游标、合并排序、
/// 截断到 limit。`fetch` 代表单个 owner 分表的持久层查询（同一套 SQL 语义：
/// `(julianday(created_at), id) < (cursor.created_at, cursor.row_id)`）。
fn friend_log_history_aggregate<F>(
    query: FriendLogHistoryQueryInput,
    owners: &[OwnerId],
    mut fetch: F,
) -> Result<Vec<FriendLogHistoryRowOutput>>
where
    F: FnMut(FriendLogHistoryQueryInput) -> Result<Vec<FriendLogHistoryOutput>>,
{
    let limit = query.limit;
    // 游标里的 row_id 是上一页最后一行的全局 id：反解出 owner 位次与
    // 该分表的真实 row id，再按全局排序 `created_at DESC, owner ASC,
    // row_id DESC` 的语义给每个分表换算成它自己的游标。
    let cursor = query.cursor.as_ref().map(|cursor| {
        let (rank, source_row_id) = friend_log_decode_cursor(cursor.row_id, owners.len());
        (cursor.created_at.clone(), rank, source_row_id)
    });
    let mut rows = Vec::new();
    for (rank, owner) in owners.iter().enumerate() {
        let mut owner_query = query.clone();
        owner_query.user_id = owner.as_str().to_string();
        if let Some((cursor_created_at, cursor_rank, cursor_source_row_id)) = cursor.as_ref() {
            // 同一时间戳下：排在游标之前的 owner 已在该时间戳返回过，
            // 严格取更早；排在游标之后的 owner 该时间戳全部属于下一页；
            // 游标所在 owner 只取真实 row id 更小的行。
            let row_id = friend_log_owner_cursor_row_id(rank, *cursor_rank, *cursor_source_row_id);
            owner_query.cursor = Some(FriendLogHistoryCursor {
                created_at: cursor_created_at.clone(),
                row_id,
            });
        }
        for row in fetch(owner_query)? {
            let global_row_id = friend_log_global_row_id(rank, owners.len(), row.row_id);
            rows.push(friend_log_history_row(
                owner.as_str(),
                global_row_id,
                row.row_id,
                row,
            ));
        }
    }
    rows.sort_by(|left, right| {
        friend_log_created_at_key(&right.created_at)
            .cmp(&friend_log_created_at_key(&left.created_at))
            .then_with(|| right.row_id.cmp(&left.row_id))
    });
    if let Some(limit) = limit {
        rows.truncate(limit as usize);
    }
    Ok(rows)
}

/// 聚合模式下的全局 row id（降序 = owner 位次升序 + 真实 row id 降序）。
fn friend_log_global_row_id(owner_rank: usize, owner_count: usize, source_row_id: i64) -> i64 {
    (owner_count as i64 - 1 - owner_rank as i64) * FRIEND_LOG_OWNER_ROW_STRIDE + source_row_id
}

/// 反解游标的全局 row id → (owner 位次, 真实 row id)。
fn friend_log_decode_cursor(global_row_id: i64, owner_count: usize) -> (usize, i64) {
    let owner_count = owner_count as i64;
    let reversed_rank = global_row_id.div_euclid(FRIEND_LOG_OWNER_ROW_STRIDE);
    let rank = (owner_count - 1 - reversed_rank).clamp(0, owner_count - 1) as usize;
    (rank, global_row_id.rem_euclid(FRIEND_LOG_OWNER_ROW_STRIDE))
}

/// 把全局游标换算成某个 owner 分表自己的 `(created_at, row_id)` 游标。
fn friend_log_owner_cursor_row_id(
    owner_rank: usize,
    cursor_rank: usize,
    cursor_source_row_id: i64,
) -> i64 {
    match owner_rank.cmp(&cursor_rank) {
        std::cmp::Ordering::Less => i64::MIN,
        std::cmp::Ordering::Equal => cursor_source_row_id,
        std::cmp::Ordering::Greater => i64::MAX,
    }
}

#[cfg(test)]
mod friend_log_aggregation_tests {
    use super::*;

    fn row(
        owner: &str,
        owner_rank: usize,
        owner_count: usize,
        source_row_id: i64,
        created_at: &str,
    ) -> FriendLogHistoryRowOutput {
        FriendLogHistoryRowOutput {
            owner_user_id: owner.into(),
            row_id: friend_log_global_row_id(owner_rank, owner_count, source_row_id),
            source_row_id,
            created_at: created_at.into(),
            r#type: String::new(),
            user_id: String::new(),
            display_name: String::new(),
            previous_display_name: String::new(),
            trust_level: String::new(),
            previous_trust_level: String::new(),
            friend_number: 0,
        }
    }

    #[test]
    fn global_row_ids_are_unique_and_decode_back_to_the_owner_rank() {
        let owners = 3;
        let mut seen = std::collections::BTreeSet::new();
        for rank in 0..owners {
            for source_row_id in [1, 7, 42, (1 << 31) - 1] {
                let global = friend_log_global_row_id(rank, owners, source_row_id);
                assert!(seen.insert(global), "global row id collision: {global}");
                assert_eq!(
                    friend_log_decode_cursor(global, owners),
                    (rank, source_row_id)
                );
            }
        }
    }

    #[test]
    fn global_row_id_descending_matches_owner_rank_ascending_then_row_id_descending() {
        let owners = 2;
        let mut ids = vec![
            friend_log_global_row_id(0, owners, 5),
            friend_log_global_row_id(0, owners, 9),
            friend_log_global_row_id(1, owners, 5),
            friend_log_global_row_id(1, owners, 9),
        ];
        ids.sort_unstable_by(|left, right| right.cmp(left));
        let decoded: Vec<(usize, i64)> = ids
            .iter()
            .map(|id| friend_log_decode_cursor(*id, owners))
            .collect();
        assert_eq!(decoded, vec![(0, 9), (0, 5), (1, 9), (1, 5)]);
    }

    #[test]
    fn per_owner_cursors_resume_after_the_same_global_cursor() {
        // 游标来自 owner 位次 1 / 真实 row id 5：位次 0 已在该时间戳返回过，
        // 位次 1 只取更小的行，位次 2 该时间戳全部属于下一页。
        assert_eq!(friend_log_owner_cursor_row_id(0, 1, 5), i64::MIN);
        assert_eq!(friend_log_owner_cursor_row_id(1, 1, 5), 5);
        assert_eq!(friend_log_owner_cursor_row_id(2, 1, 5), i64::MAX);
    }

    #[test]
    fn merged_rows_sort_like_the_global_cursor_order_and_truncate_to_limit() {
        let mut rows = vec![
            row("usr_b", 1, 2, 9, "2026-01-01T00:00:02.000Z"),
            row("usr_a", 0, 2, 5, "2026-01-01T00:00:02.000Z"),
            row("usr_a", 0, 2, 9, "2026-01-01T00:00:02.000Z"),
            row("usr_b", 1, 2, 1, "2026-01-01T00:00:01.000Z"),
        ];
        rows.sort_by(|left, right| {
            friend_log_created_at_key(&right.created_at)
                .cmp(&friend_log_created_at_key(&left.created_at))
                .then_with(|| right.row_id.cmp(&left.row_id))
        });
        rows.truncate(3);
        let order: Vec<(&str, i64)> = rows
            .iter()
            .map(|row| (row.owner_user_id.as_str(), row.source_row_id))
            .collect();
        assert_eq!(order, vec![("usr_a", 9), ("usr_a", 5), ("usr_b", 9)]);
        // 同一时间戳内 owner 位次升序 + 真实 row id 降序。
        let ids: Vec<i64> = rows.iter().map(|row| row.row_id).collect();
        assert_eq!(ids[0], friend_log_global_row_id(0, 2, 9));
        assert_eq!(ids[1], friend_log_global_row_id(0, 2, 5));
        assert_eq!(ids[2], friend_log_global_row_id(1, 2, 9));
    }

    /// 两个账号分表 + 撞号 row id：按 limit 逐页 loadOlder，必须不漏不重。
    #[test]
    fn paging_across_owners_with_colliding_row_ids_returns_every_row_once() {
        use chrono::{SecondsFormat, TimeZone, Utc};
        use std::collections::BTreeMap;

        let timestamp = |ms: i64| {
            Utc.timestamp_millis_opt(ms)
                .unwrap()
                .to_rfc3339_opts(SecondsFormat::Millis, true)
        };
        let tables: BTreeMap<&str, Vec<(i64, i64)>> = BTreeMap::from([
            ("usr_a", vec![(1000, 1), (2000, 2), (2000, 3), (3000, 4)]),
            ("usr_b", vec![(2000, 1), (2500, 2), (3000, 3)]),
        ]);
        let fetch = |query: FriendLogHistoryQueryInput| {
            let mut table = tables
                .get(query.user_id.as_str())
                .cloned()
                .unwrap_or_default();
            if let Some(cursor) = &query.cursor {
                let cursor_key = friend_log_created_at_key(&cursor.created_at);
                table.retain(|(created_at, row_id)| {
                    (*created_at, *row_id) < (cursor_key, cursor.row_id)
                });
            }
            table.sort_by(|left, right| right.0.cmp(&left.0).then_with(|| right.1.cmp(&left.1)));
            if let Some(limit) = query.limit {
                table.truncate(limit as usize);
            }
            Ok(table
                .into_iter()
                .map(|(created_at, row_id)| FriendLogHistoryOutput {
                    row_id,
                    created_at: timestamp(created_at),
                    r#type: String::new(),
                    user_id: String::new(),
                    display_name: String::new(),
                    previous_display_name: String::new(),
                    trust_level: String::new(),
                    previous_trust_level: String::new(),
                    friend_number: 0,
                })
                .collect())
        };
        let owners = vec![OwnerId::new("usr_a"), OwnerId::new("usr_b")];

        let mut all = Vec::new();
        let mut cursor = None;
        loop {
            let page = friend_log_history_aggregate(
                FriendLogHistoryQueryInput {
                    cursor: cursor.clone(),
                    limit: Some(2),
                    ..Default::default()
                },
                &owners,
                fetch,
            )
            .unwrap();
            if page.is_empty() {
                break;
            }
            cursor = page.last().map(|row| FriendLogHistoryCursor {
                created_at: row.created_at.clone(),
                row_id: row.row_id,
            });
            all.extend(page);
        }

        let keys: Vec<(&str, i64)> = all
            .iter()
            .map(|row| (row.owner_user_id.as_str(), row.source_row_id))
            .collect();
        assert_eq!(
            keys,
            vec![
                ("usr_a", 4),
                ("usr_b", 3),
                ("usr_b", 2),
                ("usr_a", 3),
                ("usr_a", 2),
                ("usr_b", 1),
                ("usr_a", 1),
            ]
        );
        let unique: std::collections::BTreeSet<(&str, i64)> = keys.iter().copied().collect();
        assert_eq!(unique.len(), keys.len(), "翻页出现重复行");
        assert_eq!(keys.len(), 7, "翻页漏行");
        // 排序必须与游标比较表达式一致：created_at 降序，同一时间戳下全局
        // row id 降序（= owner 位次升序 + 真实 row id 降序）。
        assert!(all.windows(2).all(|pair| {
            let left = friend_log_created_at_key(&pair[0].created_at);
            let right = friend_log_created_at_key(&pair[1].created_at);
            left > right || (left == right && pair[0].row_id > pair[1].row_id)
        }));
    }
}
