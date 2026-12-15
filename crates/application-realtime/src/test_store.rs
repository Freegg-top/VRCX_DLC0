use std::collections::HashMap;
use std::convert::Infallible;
use std::sync::Mutex;

use serde_json::{json, Value};
use vrcx_0_application_core::{Error, MemoryConfigStore, Result};
use vrcx_0_contracts::feed_live::FeedLiveEntry;

use vrcx_0_contracts::feed::{
    FeedLatestQueryInput, FeedLiveEntryInput, FeedLiveQueryMatcher, FeedLiveQueryParts,
    FeedQueryMode, FeedReadModelOutput, FeedRowOutput, FeedRowsQueryInput, FeedSearchQueryInput,
};
use vrcx_0_contracts::friend_log::{
    FriendLogCurrentEntryInput, FriendLogCurrentOutput, FriendLogDeleteOptionsInput,
    FriendLogHistoryEntryInput, FriendLogHistoryOutput, FriendLogHistoryQueryInput,
    FriendLogMutationResult, FriendLogReplaceOptionsInput, FriendLogUpsertOptionsInput,
};
use vrcx_0_contracts::notifications::{
    AppNotification, NotificationListItemOutput, NotificationListQueryInput,
};
use vrcx_0_contracts::realtime::{
    FriendLogDelete, FriendLogUpsert, RealtimePersistenceBatch, RealtimeWriteCounts,
};
use vrcx_0_contracts::{FavoriteRow, LocalFavoriteGroup};
use vrcx_0_core::friend_log::{plan_friend_log_upsert, FriendLogCurrent, FriendLogUpsertInput};
use vrcx_0_core::json::text_of;
use vrcx_0_core::{FavoriteEntityKind, OwnerId};

#[derive(Default)]
struct TestRealtimeStoreState {
    current: HashMap<String, Vec<FriendLogCurrentOutput>>,
    history: HashMap<String, Vec<FriendLogHistoryOutput>>,
    feeds: HashMap<String, Vec<FeedLiveEntry>>,
    notifications_v1: HashMap<String, Vec<Value>>,
    notifications_v2: HashMap<String, Vec<Value>>,
    app_notifications: HashMap<String, Vec<AppNotification>>,
    game_world_names: HashMap<String, String>,
    game_log_join_counts: HashMap<String, i64>,
    /// owner → (user_id → 当前会话在线起点)。模拟
    /// `{prefix}_feed_online_offline` 的「最近一条是 Online」查询结果。
    friend_online_since_ms: HashMap<String, HashMap<String, i64>>,
    next_history_id: i64,
    fail_writes: bool,
}

#[derive(Default)]
pub struct TestRealtimeStore {
    pub config: MemoryConfigStore,
    state: Mutex<TestRealtimeStoreState>,
}

impl TestRealtimeStore {
    pub fn set_fail_writes(&self, fail: bool) {
        self.state.lock().expect("test store lock").fail_writes = fail;
    }

    pub fn set_game_log_join_count(&self, user_id: &str, join_count: i64) {
        self.state
            .lock()
            .expect("test store lock")
            .game_log_join_counts
            .insert(user_id.to_string(), join_count);
    }

    /// 模拟库里「该好友最近一条在场事件仍是 Online」的在线起点。
    pub fn set_friend_online_since_ms(&self, owner_user_id: &str, user_id: &str, since_ms: i64) {
        self.state
            .lock()
            .expect("test store lock")
            .friend_online_since_ms
            .entry(owner_user_id.to_string())
            .or_default()
            .insert(user_id.to_string(), since_ms);
    }

    pub fn friend_log_current_list(&self, user_id: &str) -> Result<Vec<FriendLogCurrentOutput>> {
        <Self as crate::RealtimeStore>::friend_log_current_list(self, user_id)
    }

    pub fn friend_log_delete_current(
        &self,
        user_id: &str,
        target_user_ids: Vec<String>,
        options: FriendLogDeleteOptionsInput,
    ) -> Result<FriendLogMutationResult> {
        <Self as crate::SocialMutationStore>::delete_current_friend(
            self,
            user_id,
            target_user_ids,
            options,
        )
    }

    pub fn feed_rows(&self, query: FeedRowsQueryInput) -> Result<Vec<FeedRowOutput>> {
        let state = self.state.lock().expect("test store lock");
        let filters = query.filters.clone();
        let matcher = FeedLiveQueryMatcher::from_parts(FeedLiveQueryParts {
            current_user_id: &query.user_id,
            owner_user_ids: query.owner_user_ids.as_deref(),
            filters: &filters,
            search: &query.search,
            date_from: &query.date_from,
            date_to: &query.date_to,
            favorites_only: false,
            favorite_user_ids: &query.vip_list,
            scoped_user_ids: &query.scoped_user_ids,
            excluded_user_ids: &query.excluded_user_ids,
            location_hidden_user_ids: &query.location_hidden_user_ids,
            max_rows: query.max_entries,
        });
        let mut rows = state
            .feeds
            .get(&query.user_id)
            .into_iter()
            .flatten()
            .filter(|entry| matcher.matches(entry))
            .filter(|entry| match query.mode {
                FeedQueryMode::Search | FeedQueryMode::Lookup => true,
                FeedQueryMode::Instance => !entry.location().is_empty(),
            })
            .map(FeedRowOutput::from)
            .collect::<Vec<_>>();
        rows.reverse();
        if query.max_entries > 0 {
            rows.truncate(query.max_entries as usize);
        }
        Ok(rows)
    }

    pub fn notification_list(
        &self,
        query: NotificationListQueryInput,
    ) -> Result<Vec<NotificationListItemOutput>> {
        let state = self.state.lock().expect("test store lock");
        let mut rows = state
            .notifications_v1
            .get(&query.user_id)
            .into_iter()
            .flatten()
            .map(|value| notification_from_value(value, 1))
            .chain(
                state
                    .notifications_v2
                    .get(&query.user_id)
                    .into_iter()
                    .flatten()
                    .map(|value| notification_from_value(value, 2)),
            )
            .chain(
                state
                    .app_notifications
                    .get(&query.user_id)
                    .into_iter()
                    .flatten()
                    .map(AppNotification::list_item),
            )
            .filter(|row| query.filters.is_empty() || query.filters.contains(&row.r#type))
            .filter(|row| {
                let search = query.search.trim().to_uppercase();
                search.is_empty()
                    || [&row.sender_username, &row.message, &row.title, &row.r#type]
                        .iter()
                        .any(|value| value.to_uppercase().contains(&search))
            })
            .collect::<Vec<_>>();
        rows.sort_by(|left, right| right.created_at.cmp(&left.created_at));
        let limit = if query.limit > 0 {
            query.limit
        } else if query.per_table_limit > 0 {
            query.per_table_limit.saturating_mul(2)
        } else {
            i64::MAX
        };
        rows.truncate(limit as usize);
        Ok(rows)
    }

    fn lock(&self) -> Result<std::sync::MutexGuard<'_, TestRealtimeStoreState>> {
        let state = self.state.lock().expect("test store lock");
        if state.fail_writes {
            return Err(Error::Custom("test store write failure".into()));
        }
        Ok(state)
    }

    pub fn friend_log_history(
        &self,
        input: FriendLogHistoryQueryInput,
    ) -> Result<Vec<FriendLogHistoryOutput>> {
        let mut rows = self
            .state
            .lock()
            .expect("test store lock")
            .history
            .get(&input.user_id)
            .cloned()
            .unwrap_or_default();
        rows.retain(|row| {
            (input.target_user_id.is_empty() || row.user_id == input.target_user_id)
                && (input.types.is_empty() || input.types.contains(&row.r#type))
        });
        rows.sort_by_key(|row| row.row_id);
        Ok(rows)
    }
}

impl crate::RealtimeStore for TestRealtimeStore {
    fn friend_online_since_ms(&self, owner: &OwnerId) -> Result<HashMap<String, i64>> {
        Ok(self
            .state
            .lock()
            .expect("test store lock")
            .friend_online_since_ms
            .get(owner.as_str().trim())
            .cloned()
            .unwrap_or_default())
    }

    fn game_log_join_count(
        &self,
        _owner: &OwnerId,
        user_id: &str,
        _display_name: &str,
    ) -> Result<i64> {
        Ok(self
            .state
            .lock()
            .expect("test store lock")
            .game_log_join_counts
            .get(user_id)
            .copied()
            .unwrap_or(0))
    }

    fn lookup_game_log_world_name(&self, world_id: &str) -> Result<String> {
        Ok(self
            .state
            .lock()
            .expect("test store lock")
            .game_world_names
            .get(world_id)
            .cloned()
            .unwrap_or_default())
    }

    fn favorite_list(
        &self,
        _owner: Option<&OwnerId>,
        _kind: FavoriteEntityKind,
    ) -> Result<Vec<FavoriteRow>> {
        Ok(Vec::new())
    }

    fn favorite_group_list(
        &self,
        _owner: Option<&OwnerId>,
        _kind: FavoriteEntityKind,
    ) -> Result<Vec<LocalFavoriteGroup>> {
        Ok(Vec::new())
    }

    fn friend_log_current_list(&self, user_id: &str) -> Result<Vec<FriendLogCurrentOutput>> {
        Ok(self
            .state
            .lock()
            .expect("test store lock")
            .current
            .get(user_id)
            .cloned()
            .unwrap_or_default())
    }

    fn friend_log_replace_current(
        &self,
        user_id: &str,
        entries: Vec<FriendLogCurrentEntryInput>,
        options: FriendLogReplaceOptionsInput,
    ) -> Result<FriendLogMutationResult> {
        if !is_valid_test_owner(user_id) {
            return Err(Error::Custom("invalid test owner id".into()));
        }
        let mut state = self.lock()?;
        // 与持久层同一套号段语义：已有行保留库内序号，只有新行分配新号
        // （MAX(current, history) + 1）。
        let existing_numbers = state
            .current
            .get(user_id)
            .into_iter()
            .flatten()
            .map(|row| (row.user_id.clone(), row.friend_number))
            .collect::<HashMap<_, _>>();
        let history_max = state
            .history
            .get(user_id)
            .into_iter()
            .flatten()
            .map(|row| row.friend_number)
            .max()
            .unwrap_or(0);
        let mut next_number = existing_numbers
            .values()
            .copied()
            .max()
            .unwrap_or(0)
            .max(history_max)
            + 1;
        let rows = entries
            .into_iter()
            .filter(|entry| !entry.user_id.trim().is_empty())
            .map(|entry| {
                let user_id = entry.user_id.trim().to_string();
                let friend_number = match existing_numbers
                    .get(&user_id)
                    .copied()
                    .filter(|friend_number| *friend_number > 0)
                {
                    Some(friend_number) => friend_number,
                    None => {
                        let incoming = value_i64(&entry.friend_number);
                        if incoming > 0 && !existing_numbers.contains_key(&user_id) {
                            incoming
                        } else {
                            let allocated = next_number;
                            next_number += 1;
                            allocated
                        }
                    }
                };
                FriendLogCurrentOutput {
                    user_id,
                    display_name: normalized_display_name(&entry.display_name, "Unknown"),
                    trust_level: entry.trust_level.unwrap_or_else(|| "Visitor".into()),
                    friend_number,
                    avatar_url: entry.avatar_url.trim().to_string(),
                    profile_json: entry
                        .profile_json
                        .map(|value| value.trim().to_string())
                        .filter(|value| !value.is_empty()),
                }
            })
            .collect::<Vec<_>>();
        let count = rows.len() as i64;
        state.current.insert(user_id.to_string(), rows);
        let history_count = append_input_history(
            &mut state,
            user_id,
            options
                .history_entries
                .into_iter()
                .chain(options.added_history_entries),
        );
        Ok(FriendLogMutationResult {
            user_id: user_id.to_string(),
            target_user_id: String::new(),
            count,
            inserted: None,
            history_count,
        })
    }

    fn friend_log_current_renumber(
        &self,
        user_id: &str,
        ordered_ids: &[String],
    ) -> Result<crate::social_baseline::FriendNumberRenumberOutput> {
        if !is_valid_test_owner(user_id) {
            return Err(Error::Custom("invalid test owner id".into()));
        }
        let mut state = self.lock()?;
        // 与持久层同一个口径：官方序命中的 id 赋 1..=N，其余旧行按原号
        // （再按 display_name、user_id）接在后面。
        let Some(rows) = state.current.get_mut(user_id) else {
            return Ok(crate::social_baseline::FriendNumberRenumberOutput::default());
        };
        let total = rows.len() as i64;
        let mut ordered: Vec<String> = Vec::new();
        for friend_id in ordered_ids {
            let friend_id = friend_id.trim();
            if friend_id.is_empty()
                || ordered.iter().any(|known| known == friend_id)
                || !rows.iter().any(|row| row.user_id == friend_id)
            {
                continue;
            }
            ordered.push(friend_id.to_string());
        }
        let renumbered = ordered.len() as i64;
        let mut appended: Vec<(String, i64, String)> = rows
            .iter()
            .filter(|row| !ordered.iter().any(|known| known == &row.user_id))
            .map(|row| {
                (
                    row.user_id.clone(),
                    row.friend_number,
                    row.display_name.to_lowercase(),
                )
            })
            .collect();
        appended.sort_by(|left, right| {
            left.1
                .cmp(&right.1)
                .then_with(|| left.2.cmp(&right.2))
                .then_with(|| left.0.cmp(&right.0))
        });
        let appended_count = appended.len() as i64;
        let numbers: HashMap<String, i64> = ordered
            .into_iter()
            .enumerate()
            .map(|(index, friend_id)| (friend_id, index as i64 + 1))
            .chain(
                appended
                    .into_iter()
                    .enumerate()
                    .map(|(offset, (friend_id, _, _))| (friend_id, renumbered + offset as i64 + 1)),
            )
            .collect();
        let mut changed = 0i64;
        for row in rows.iter_mut() {
            if let Some(number) = numbers.get(&row.user_id) {
                if row.friend_number != *number {
                    row.friend_number = *number;
                    changed += 1;
                }
            }
        }
        rows.sort_by_key(|row| row.friend_number);
        Ok(crate::social_baseline::FriendNumberRenumberOutput {
            total,
            renumbered,
            appended: appended_count,
            changed,
        })
    }

    fn friend_log_latest_friend_event_times(
        &self,
        user_id: &str,
    ) -> Result<HashMap<String, String>> {
        let state = self.state.lock().expect("test store lock");
        let mut latest = HashMap::new();
        for row in state.history.get(user_id).into_iter().flatten() {
            if row.r#type != "Friend" {
                continue;
            }
            let friend_id = row.user_id.trim();
            if friend_id.is_empty() {
                continue;
            }
            match latest.get_mut(friend_id) {
                Some(existing) => {
                    if row.created_at > *existing {
                        *existing = row.created_at.clone();
                    }
                }
                None => {
                    latest.insert(friend_id.to_string(), row.created_at.clone());
                }
            }
        }
        Ok(latest)
    }

    fn write_realtime_batch(
        &self,
        owner: &OwnerId,
        batch: &RealtimePersistenceBatch,
    ) -> Result<RealtimeWriteCounts> {
        if owner.as_str().contains('!') {
            return Err(Error::Custom("invalid test owner id".into()));
        }
        if let Some(entry) = batch.feed_entries.iter().find(|entry| {
            matches!(
                entry,
                FeedLiveEntry::OnPlayerJoining { .. } | FeedLiveEntry::InstanceClosed { .. }
            )
        }) {
            return Err(Error::Custom(format!(
                "Unknown realtime feed entry type: {}",
                entry.entry_type()
            )));
        }
        let mut state = self.lock()?;
        let owner_id = owner.as_str().to_string();
        let mut affected = 0u64;
        let mut friend_log_history_count = 0u64;
        for entry in &batch.friend_log_upserts {
            let written = apply_friend_upsert(&mut state, &owner_id, entry);
            affected = affected.saturating_add(written.affected);
            friend_log_history_count = friend_log_history_count.saturating_add(written.history);
        }
        for entry in &batch.friend_log_deletes {
            let written = apply_friend_delete(&mut state, &owner_id, entry);
            affected = affected.saturating_add(written.affected);
            friend_log_history_count = friend_log_history_count.saturating_add(written.history);
        }
        let feeds = state.feeds.entry(owner_id.clone()).or_default();
        for entry in &batch.feed_entries {
            let mut entry = entry.clone();
            entry.set_owner_user_id(owner_id.clone());
            feeds.push(entry);
            affected = affected.saturating_add(1);
        }
        for entry in &batch.notification_v1_upserts {
            upsert_json_row(
                state.notifications_v1.entry(owner_id.clone()).or_default(),
                entry.clone(),
            );
            affected = affected.saturating_add(1);
        }
        for entry in &batch.notification_v2_upserts {
            upsert_json_row(
                state.notifications_v2.entry(owner_id.clone()).or_default(),
                entry.clone(),
            );
            affected = affected.saturating_add(1);
        }
        for notification in &batch.app_notification_upserts {
            let rows = state.app_notifications.entry(owner_id.clone()).or_default();
            if !rows.iter().any(|row| row.id == notification.id) {
                rows.push(notification.clone());
                affected = affected.saturating_add(1);
            }
        }
        for update in &batch.notification_v2_updates {
            let rows = state.notifications_v2.entry(owner_id.clone()).or_default();
            if let Some(row) = rows
                .iter_mut()
                .find(|row| value_string(row, &["id"]) == update.id)
            {
                if let (Some(row), Some(updates)) =
                    (row.as_object_mut(), update.updates.as_object())
                {
                    row.extend(updates.clone());
                }
            } else if let Some(updates) = update.updates.as_object() {
                let mut row = updates.clone();
                row.insert("id".into(), Value::String(update.id.clone()));
                row.entry("createdAt")
                    .or_insert_with(|| Value::String(update.received_at.clone()));
                row.entry("created_at")
                    .or_insert_with(|| Value::String(update.received_at.clone()));
                rows.push(Value::Object(row));
            }
        }
        for expiration in &batch.notification_expirations {
            set_notification_flag(
                state.notifications_v1.entry(owner_id.clone()).or_default(),
                &expiration.id,
                "expired",
            );
            set_notification_flag(
                state.notifications_v2.entry(owner_id.clone()).or_default(),
                &expiration.id,
                "expired",
            );
        }
        for id in &batch.notification_seen {
            set_notification_flag(
                state.notifications_v1.entry(owner_id.clone()).or_default(),
                id,
                "seen",
            );
            set_notification_flag(
                state.notifications_v2.entry(owner_id.clone()).or_default(),
                id,
                "seen",
            );
        }
        Ok(RealtimeWriteCounts {
            affected_count: affected,
            game_log_affected_count: 0,
            friend_log_history_count,
        })
    }

    fn feed_latest(
        &self,
        query: FeedLatestQueryInput,
        live_entries: Vec<FeedLiveEntryInput>,
        watermark: i64,
        include_persisted_rows: bool,
    ) -> Result<FeedReadModelOutput> {
        let matcher = FeedLiveQueryMatcher::for_latest(&query);
        self.feed_read_model(
            &query.user_id,
            matcher,
            live_entries,
            watermark,
            include_persisted_rows,
            query.max_rows,
        )
    }

    fn feed_search(
        &self,
        query: FeedSearchQueryInput,
        live_entries: Vec<FeedLiveEntryInput>,
        watermark: i64,
        include_persisted_rows: bool,
    ) -> Result<FeedReadModelOutput> {
        let matcher = FeedLiveQueryMatcher::for_search(&query);
        self.feed_read_model(
            &query.user_id,
            matcher,
            live_entries,
            watermark,
            include_persisted_rows,
            query.max_rows,
        )
    }
}

impl crate::SocialMutationStore for TestRealtimeStore {
    fn delete_current_friend(
        &self,
        user_id: &str,
        target_user_ids: Vec<String>,
        options: FriendLogDeleteOptionsInput,
    ) -> Result<FriendLogMutationResult> {
        if !is_valid_test_owner(user_id) {
            return Err(Error::Custom("invalid test owner id".into()));
        }
        let mut state = self.lock()?;
        let targets = target_user_ids
            .iter()
            .map(|target| target.trim())
            .collect::<Vec<_>>();
        let rows = state.current.entry(user_id.to_string()).or_default();
        let before = rows.len();
        rows.retain(|row| !targets.contains(&row.user_id.as_str()));
        let count = (before - rows.len()) as i64;
        let history_count =
            append_input_history(&mut state, user_id, options.history_entries.into_iter());
        Ok(FriendLogMutationResult {
            user_id: user_id.to_string(),
            target_user_id: String::new(),
            count,
            inserted: None,
            history_count,
        })
    }

    fn upsert_current_friend(
        &self,
        user_id: &str,
        entry: FriendLogCurrentEntryInput,
        options: FriendLogUpsertOptionsInput,
    ) -> Result<FriendLogMutationResult> {
        if !is_valid_test_owner(user_id) {
            return Err(Error::Custom("invalid test owner id".into()));
        }
        let target_user_id = entry.user_id.trim().to_string();
        let mut state = self.lock()?;
        let rows = state.current.entry(user_id.to_string()).or_default();
        let existing = rows.iter_mut().find(|row| row.user_id == target_user_id);
        let inserted = existing.is_none();
        if let Some(existing) = existing {
            existing.display_name =
                normalized_display_name(&entry.display_name, &existing.display_name);
            if let Some(trust_level) = entry.trust_level.filter(|value| !value.trim().is_empty()) {
                existing.trust_level = trust_level;
            }
            let friend_number = value_i64(&entry.friend_number);
            if friend_number > 0 {
                existing.friend_number = friend_number;
            }
            let avatar_url = entry.avatar_url.trim();
            if !avatar_url.is_empty() {
                existing.avatar_url = avatar_url.to_string();
            }
            if let Some(profile_json) = entry
                .profile_json
                .as_deref()
                .map(str::trim)
                .filter(|value| !value.is_empty())
            {
                existing.profile_json = Some(profile_json.to_string());
            }
        } else {
            rows.push(FriendLogCurrentOutput {
                user_id: target_user_id.clone(),
                display_name: normalized_display_name(&entry.display_name, "Unknown"),
                trust_level: entry.trust_level.unwrap_or_else(|| "Visitor".into()),
                friend_number: value_i64(&entry.friend_number),
                avatar_url: entry.avatar_url.trim().to_string(),
                profile_json: entry
                    .profile_json
                    .map(|value| value.trim().to_string())
                    .filter(|value| !value.is_empty()),
            });
        }
        let history_count =
            append_input_history(&mut state, user_id, options.history_entry.into_iter());
        Ok(FriendLogMutationResult {
            user_id: user_id.to_string(),
            target_user_id,
            count: 1,
            inserted: Some(inserted),
            history_count: history_count + i64::from(options.force_history),
        })
    }

    fn add_friend_history(
        &self,
        user_id: &str,
        entries: Vec<FriendLogHistoryEntryInput>,
    ) -> Result<i64> {
        if !is_valid_test_owner(user_id) {
            return Err(Error::Custom("invalid test owner id".into()));
        }
        let mut state = self.lock()?;
        Ok(append_input_history(
            &mut state,
            user_id,
            entries.into_iter(),
        ))
    }

    fn expire_notification(&self, user_id: &str, notification_id: &str) -> Result<()> {
        if !is_valid_test_owner(user_id) {
            return Err(Error::Custom("invalid test owner id".into()));
        }
        let mut state = self.lock()?;
        set_notification_flag(
            state
                .notifications_v1
                .entry(user_id.to_string())
                .or_default(),
            notification_id,
            "expired",
        );
        set_notification_flag(
            state
                .notifications_v2
                .entry(user_id.to_string())
                .or_default(),
            notification_id,
            "expired",
        );
        Ok(())
    }
}

impl TestRealtimeStore {
    fn feed_read_model(
        &self,
        user_id: &str,
        matcher: FeedLiveQueryMatcher,
        live_entries: Vec<FeedLiveEntryInput>,
        watermark: i64,
        include_persisted_rows: bool,
        max_rows: i64,
    ) -> Result<FeedReadModelOutput> {
        let state = self.state.lock().expect("test store lock");
        let mut rows = live_entries
            .iter()
            .filter(|entry| matcher.matches(&entry.entry))
            .map(|entry| FeedRowOutput::from(&entry.entry))
            .collect::<Vec<_>>();
        if include_persisted_rows {
            rows.extend(
                state
                    .feeds
                    .get(user_id)
                    .into_iter()
                    .flatten()
                    .rev()
                    .filter(|entry| matcher.matches(entry))
                    .map(FeedRowOutput::from),
            );
        }
        let mut seen = std::collections::HashSet::new();
        rows.retain(|row| {
            seen.insert(format!(
                "{}:{}:{}:{}",
                row.r#type.as_deref().unwrap_or_default(),
                row.created_at.as_deref().unwrap_or_default(),
                row.user_id.as_deref().unwrap_or_default(),
                row.location.as_deref().unwrap_or_default(),
            ))
        });
        if max_rows > 0 {
            rows.truncate(max_rows as usize);
        }
        Ok(FeedReadModelOutput {
            rows,
            max_sequence: watermark,
            persisted_cursor: None,
            persisted_has_more: false,
        })
    }
}

struct TestFriendLogWriteCounts {
    affected: u64,
    history: u64,
}

fn apply_friend_upsert(
    state: &mut TestRealtimeStoreState,
    owner: &str,
    entry: &FriendLogUpsert,
) -> TestFriendLogWriteCounts {
    let history_max = state
        .history
        .get(owner)
        .into_iter()
        .flatten()
        .map(|row| row.friend_number)
        .max()
        .unwrap_or(0);
    let rows = state.current.entry(owner.to_string()).or_default();
    let index = rows
        .iter()
        .position(|row| row.user_id == entry.target_user_id.trim());
    let next_friend_number = rows
        .iter()
        .map(|row| row.friend_number)
        .max()
        .unwrap_or(0)
        .max(history_max)
        + 1;
    let Ok(Some(plan)) = plan_friend_log_upsert(
        FriendLogUpsertInput {
            target_user_id: &entry.target_user_id,
            display_name: &entry.display_name,
            trust_level: &entry.trust_level,
            friend_number: entry.friend_number,
            avatar_url: &entry.avatar_url,
            profile_json: entry.profile_json.as_deref(),
            force_history: entry.force_history,
        },
        index.map(|index| FriendLogCurrent {
            display_name: &rows[index].display_name,
            trust_level: &rows[index].trust_level,
            friend_number: rows[index].friend_number,
            avatar_url: &rows[index].avatar_url,
            profile_json: rows[index].profile_json.as_deref(),
        }),
        || Ok::<i64, Infallible>(next_friend_number),
    ) else {
        return TestFriendLogWriteCounts {
            affected: 0,
            history: 0,
        };
    };
    let current = FriendLogCurrentOutput {
        user_id: plan.user_id.clone(),
        display_name: plan.display_name.clone(),
        trust_level: plan.trust_level.clone(),
        friend_number: plan.friend_number,
        avatar_url: plan.avatar_url.clone(),
        profile_json: plan.profile_json.clone(),
    };
    match index {
        Some(index) => rows[index] = current,
        None => rows.push(current),
    }
    for history in &plan.history {
        push_history(
            state,
            owner,
            FriendLogHistoryOutput {
                row_id: 0,
                created_at: entry.created_at.clone(),
                r#type: history.entry_type.to_string(),
                user_id: plan.user_id.clone(),
                display_name: plan.display_name.clone(),
                previous_display_name: history.previous_display_name.clone(),
                trust_level: plan.trust_level.clone(),
                previous_trust_level: history.previous_trust_level.clone(),
                friend_number: plan.friend_number,
            },
        );
    }
    TestFriendLogWriteCounts {
        affected: 1 + plan.history.len() as u64,
        history: plan.history.len() as u64,
    }
}

fn apply_friend_delete(
    state: &mut TestRealtimeStoreState,
    owner: &str,
    entry: &FriendLogDelete,
) -> TestFriendLogWriteCounts {
    let rows = state.current.entry(owner.to_string()).or_default();
    let Some(index) = rows
        .iter()
        .position(|row| row.user_id == entry.target_user_id.trim())
    else {
        return TestFriendLogWriteCounts {
            affected: 0,
            history: 0,
        };
    };
    let existing = rows.remove(index);
    push_history(
        state,
        owner,
        FriendLogHistoryOutput {
            row_id: 0,
            created_at: entry.created_at.clone(),
            r#type: "Unfriend".to_string(),
            user_id: existing.user_id,
            display_name: existing.display_name,
            previous_display_name: String::new(),
            trust_level: existing.trust_level,
            previous_trust_level: String::new(),
            friend_number: existing.friend_number,
        },
    );
    TestFriendLogWriteCounts {
        affected: 2,
        history: 1,
    }
}

fn append_input_history(
    state: &mut TestRealtimeStoreState,
    owner: &str,
    entries: impl Iterator<Item = FriendLogHistoryEntryInput>,
) -> i64 {
    let mut count = 0;
    for entry in entries {
        push_history(
            state,
            owner,
            FriendLogHistoryOutput {
                row_id: 0,
                created_at: entry.created_at,
                r#type: entry.r#type,
                user_id: entry.user_id,
                display_name: entry.display_name,
                previous_display_name: entry.previous_display_name,
                trust_level: entry.trust_level,
                previous_trust_level: entry.previous_trust_level,
                friend_number: value_i64(&entry.friend_number),
            },
        );
        count += 1;
    }
    count
}

fn push_history(state: &mut TestRealtimeStoreState, owner: &str, mut row: FriendLogHistoryOutput) {
    state.next_history_id += 1;
    row.row_id = state.next_history_id;
    state
        .history
        .entry(owner.to_string())
        .or_default()
        .push(row);
}

fn upsert_json_row(rows: &mut Vec<Value>, row: Value) {
    let id = value_string(&row, &["id"]);
    if let Some(existing) = rows
        .iter_mut()
        .find(|existing| value_string(existing, &["id"]) == id)
    {
        *existing = row;
    } else {
        rows.push(row);
    }
}

fn set_notification_flag(rows: &mut [Value], id: &str, key: &str) {
    if let Some(row) = rows.iter_mut().find(|row| value_string(row, &["id"]) == id) {
        row[key] = Value::Bool(true);
    }
}

fn normalized_display_name(value: &str, fallback: &str) -> String {
    let value = value.trim();
    if value.is_empty() || value == "Unknown" {
        fallback.to_string()
    } else {
        value.to_string()
    }
}

fn is_valid_test_owner(user_id: &str) -> bool {
    !user_id.is_empty()
        && user_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
}

fn value_i64(value: &Value) -> i64 {
    value
        .as_i64()
        .or_else(|| value.as_str().and_then(|value| value.parse().ok()))
        .unwrap_or(0)
}

fn value_string(value: &Value, keys: &[&str]) -> String {
    let Some(object) = value.as_object() else {
        return String::new();
    };
    keys.iter()
        .find_map(|key| object.get(*key).filter(|value| !value.is_null()))
        .map(|value| text_of(Some(value)))
        .unwrap_or_default()
}

fn value_bool(value: &Value, keys: &[&str]) -> bool {
    let text = value_string(value, keys);
    matches!(text.as_str(), "true" | "1")
}

fn notification_from_value(value: &Value, version: i64) -> NotificationListItemOutput {
    let created_at = value_string(value, &["createdAt", "created_at"]);
    NotificationListItemOutput {
        id: value_string(value, &["id"]),
        version,
        created_at: created_at.clone(),
        created_at_legacy: created_at,
        updated_at: value_string(value, &["updatedAt", "updated_at"]),
        expires_at: value_string(value, &["expiresAt", "expires_at"]),
        r#type: value_string(value, &["type"]),
        link: value_string(value, &["link"]),
        link_text: value_string(value, &["linkText", "link_text"]),
        message: value_string(value, &["message"]),
        title: value_string(value, &["title"]),
        image_url: value_string(value, &["imageUrl", "image_url"]),
        seen: value_bool(value, &["seen"]),
        sender_user_id: value_string(value, &["senderUserId", "sender_user_id"]),
        sender_username: value_string(value, &["senderUsername", "sender_username"]),
        receiver_user_id: value_string(value, &["receiverUserId", "receiver_user_id"]),
        data: value.get("data").cloned().unwrap_or_else(|| json!({})),
        responses: value.get("responses").cloned().unwrap_or_else(|| json!({})),
        details: value.get("details").cloned().unwrap_or_else(|| json!({})),
        location: value_string(value, &["location"]),
        expired: value_bool(value, &["expired"]),
        group_key: None,
        // 测试存储不做跨账号合流：行归属由查询方（单账号）自行决定。
        owner_user_id: String::new(),
    }
}
