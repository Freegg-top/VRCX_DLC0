use std::sync::Arc;

use vrcx_0_application::accounts::FriendPresenceStateRow;
use vrcx_0_application_realtime::{RealtimeStore, SocialMutationStore};
use vrcx_0_contracts::feed::{
    FeedLatestQueryInput, FeedLiveEntryInput, FeedReadModelOutput, FeedSearchQueryInput,
};
use vrcx_0_contracts::friend_log::{
    FriendLogCurrentEntryInput, FriendLogCurrentOutput, FriendLogDeleteOptionsInput,
    FriendLogHistoryEntryInput, FriendLogMutationResult, FriendLogReplaceOptionsInput,
    FriendLogUpsertOptionsInput,
};
use vrcx_0_contracts::realtime::{RealtimePersistenceBatch, RealtimeWriteCounts};
use vrcx_0_contracts::{FavoriteRow, LocalFavoriteGroup};
use vrcx_0_core::{FavoriteEntityKind, OwnerId};
use vrcx_0_persistence::DatabaseService;

pub struct PersistenceRealtimeStore {
    db: Arc<DatabaseService>,
}

impl PersistenceRealtimeStore {
    pub fn new(db: Arc<DatabaseService>) -> Self {
        Self { db }
    }
}

impl RealtimeStore for PersistenceRealtimeStore {
    fn game_log_join_count(
        &self,
        owner: &OwnerId,
        user_id: &str,
        display_name: &str,
    ) -> crate::Result<i64> {
        let output = vrcx_0_persistence::game_log::game_log_query(
            &self.db,
            owner,
            vrcx_0_persistence::game_log::GameLogQuery::JoinCount {
                user_id: user_id.to_string(),
                display_name: display_name.to_string(),
            },
        )?;
        Ok(match output {
            vrcx_0_persistence::game_log::GameLogQueryOutput::JoinCount(output) => {
                output.join_count
            }
            _ => 0,
        })
    }
    fn lookup_game_log_world_name(&self, world_id: &str) -> crate::Result<String> {
        Ok(vrcx_0_persistence::realtime::lookup_game_log_world_name(
            &self.db, world_id,
        )?)
    }

    fn record_user_bio_change(&self, user_id: &str, bio: &str) -> crate::Result<()> {
        vrcx_0_persistence::user_bio_history::record_user_bio_change(&self.db, user_id, bio);
        Ok(())
    }

    /// 主基线回填在线起点：与副账号链路复用同一条查询，不另写 SQL。
    fn friend_online_since_ms(
        &self,
        owner: &OwnerId,
    ) -> crate::Result<std::collections::HashMap<String, i64>> {
        Ok(
            vrcx_0_persistence::account_overview::account_friend_online_since_ms(
                &self.db,
                owner.as_str(),
            )?,
        )
    }

    fn update_feed_world_name(
        &self,
        owner: &OwnerId,
        user_id: &str,
        created_at: &str,
        location: &str,
        world_name: &str,
    ) -> crate::Result<()> {
        Ok(vrcx_0_persistence::feed::feed_world_name_update(
            &self.db, owner, user_id, created_at, location, world_name,
        )?)
    }

    fn favorite_list(
        &self,
        owner: Option<&OwnerId>,
        kind: FavoriteEntityKind,
    ) -> crate::Result<Vec<FavoriteRow>> {
        Ok(vrcx_0_persistence::favorites::favorite_list(
            &self.db, owner, kind,
        )?)
    }

    fn favorite_group_list(
        &self,
        owner: Option<&OwnerId>,
        kind: FavoriteEntityKind,
    ) -> crate::Result<Vec<LocalFavoriteGroup>> {
        Ok(vrcx_0_persistence::favorites::favorite_group_list(
            &self.db, owner, kind,
        )?)
    }

    fn friend_log_current_list(&self, user_id: &str) -> crate::Result<Vec<FriendLogCurrentOutput>> {
        Ok(vrcx_0_persistence::friends::friend_log_current_list(
            &self.db,
            user_id.to_string(),
        )?)
    }
    fn friend_log_replace_current(
        &self,
        user_id: &str,
        entries: Vec<FriendLogCurrentEntryInput>,
        options: FriendLogReplaceOptionsInput,
    ) -> crate::Result<FriendLogMutationResult> {
        Ok(vrcx_0_persistence::friends::friend_log_replace_current(
            &self.db,
            user_id.to_string(),
            entries,
            options,
        )?)
    }

    fn friend_number_legacy_restore_preview(
        &self,
        user_id: &str,
    ) -> crate::Result<vrcx_0_application_realtime::FriendNumberLegacyRestorePreview> {
        let preview =
            vrcx_0_persistence::friend_number_restore::legacy_restore_preview(&self.db, user_id)?;
        Ok(
            vrcx_0_application_realtime::FriendNumberLegacyRestorePreview {
                available: preview.available,
                reason: preview.reason,
                legacy_db_path: preview.legacy_db_path,
                matched: preview.matched,
                to_change: preview.to_change,
                unchanged: preview.unchanged,
                target_only: preview.target_only,
                legacy_only: preview.legacy_only,
                invalid_source: preview.invalid_source,
                conflicts: preview.conflicts,
                current_max: preview.current_max,
                legacy_max: preview.legacy_max,
                history_max: preview.history_max,
                counter: preview.counter,
            },
        )
    }

    fn friend_number_legacy_restore_apply(
        &self,
        user_id: &str,
    ) -> crate::Result<vrcx_0_application_realtime::FriendNumberLegacyRestoreResult> {
        let result =
            vrcx_0_persistence::friend_number_restore::legacy_restore_apply(&self.db, user_id)?;
        Ok(
            vrcx_0_application_realtime::FriendNumberLegacyRestoreResult {
                total: result.total,
                changed: result.changed,
                kept_target_only: result.kept_target_only,
                reassigned: result.reassigned,
                backup_path: result.backup_path,
            },
        )
    }

    fn write_realtime_batch(
        &self,
        owner: &OwnerId,
        batch: &RealtimePersistenceBatch,
    ) -> crate::Result<RealtimeWriteCounts> {
        Ok(vrcx_0_persistence::realtime::write_realtime_batch(
            &self.db, owner, batch,
        )?)
    }

    fn feed_latest(
        &self,
        query: FeedLatestQueryInput,
        live_entries: Vec<FeedLiveEntryInput>,
        watermark: i64,
        include_persisted_rows: bool,
    ) -> crate::Result<FeedReadModelOutput> {
        Ok(vrcx_0_persistence::feed::feed_latest_query(
            &self.db,
            query,
            live_entries,
            watermark,
            include_persisted_rows,
        )?)
    }
    fn feed_search(
        &self,
        query: FeedSearchQueryInput,
        live_entries: Vec<FeedLiveEntryInput>,
        watermark: i64,
        include_persisted_rows: bool,
    ) -> crate::Result<FeedReadModelOutput> {
        Ok(vrcx_0_persistence::feed::feed_search_query(
            &self.db,
            query,
            live_entries,
            watermark,
            include_persisted_rows,
        )?)
    }
}

impl SocialMutationStore for PersistenceRealtimeStore {
    fn delete_current_friend(
        &self,
        user_id: &str,
        target_user_ids: Vec<String>,
        options: FriendLogDeleteOptionsInput,
    ) -> crate::Result<FriendLogMutationResult> {
        Ok(
            vrcx_0_persistence::friends::friend_log_delete_current_array(
                &self.db,
                user_id.to_string(),
                target_user_ids,
                options,
            )?,
        )
    }
    fn upsert_current_friend(
        &self,
        user_id: &str,
        entry: FriendLogCurrentEntryInput,
        options: FriendLogUpsertOptionsInput,
    ) -> crate::Result<FriendLogMutationResult> {
        Ok(vrcx_0_persistence::friends::friend_log_upsert_current(
            &self.db,
            user_id.to_string(),
            entry,
            options,
        )?)
    }
    fn add_friend_history(
        &self,
        user_id: &str,
        entries: Vec<FriendLogHistoryEntryInput>,
    ) -> crate::Result<i64> {
        Ok(vrcx_0_persistence::friends::friend_log_history_add(
            &self.db,
            user_id.to_string(),
            entries,
        )?)
    }
    fn expire_notification(&self, user_id: &str, notification_id: &str) -> crate::Result<()> {
        Ok(vrcx_0_persistence::notifications::notification_expire(
            &self.db,
            user_id.to_string(),
            notification_id.to_string(),
        )?)
    }
}

/// 好友在场快照（`{prefix}_friend_presence_state`）的读写端口。
///
/// 单独拆一个 trait（而不是并进 `RealtimeStore`）：`RealtimeStore` 在
/// application-realtime 里是主通道的稳定端口，副账号的连接刷新只需要
/// 「再会写这张表 / 读这份在场状态」这一项能力。宿主装配时
/// `PersistenceRealtimeStore` 同时实现两者，`LocalSecondaryRealtimeStore::new`
/// 用泛型一次收下（装配代码不需要感知这个端口）。
pub trait FriendPresenceStateSink: Send + Sync {
    fn write_friend_presence_states(
        &self,
        owner_user_id: &str,
        rows: &[FriendPresenceStateRow],
    ) -> crate::Result<()>;

    /// 名册内好友「当前这次在线会话的起点」（epoch 毫秒）。
    ///
    /// 与 `SecondaryRealtimeStore::friend_online_since_ms` 同一语义：只包含
    /// 最近一条在场事件仍是 `Online` 的好友（源自 `{prefix}_feed_online_offline`）。
    fn friend_online_since_ms(
        &self,
        owner_user_id: &str,
    ) -> crate::Result<std::collections::HashMap<String, i64>>;
}

impl FriendPresenceStateSink for PersistenceRealtimeStore {
    fn write_friend_presence_states(
        &self,
        owner_user_id: &str,
        rows: &[FriendPresenceStateRow],
    ) -> crate::Result<()> {
        Ok(vrcx_0_persistence::realtime::friend_presence_state_upsert(
            &self.db,
            owner_user_id,
            &rows
                .iter()
                .map(
                    |row| vrcx_0_persistence::realtime::FriendPresenceSnapshotRow {
                        user_id: row.user_id.clone(),
                        state: row.state.clone(),
                        location: row.location.clone(),
                        platform: row.platform.clone(),
                        updated_at: row.updated_at.clone(),
                    },
                )
                .collect::<Vec<_>>(),
        )?)
    }

    fn friend_online_since_ms(
        &self,
        owner_user_id: &str,
    ) -> crate::Result<std::collections::HashMap<String, i64>> {
        Ok(
            vrcx_0_persistence::account_overview::account_friend_online_since_ms(
                &self.db,
                owner_user_id,
            )?,
        )
    }
}
