use std::collections::HashMap;
use std::sync::Arc;

use vrcx_0_core::json::RawJson;
use vrcx_0_core::OwnerId;

use super::state::ActiveRealtimeContext;
use super::RealtimeHostRuntime;
use crate::watched_users::WatchedUserRefreshSummary;

impl RealtimeHostRuntime {
    /// 轮询关注的非好友玩家并把变化发布进动态流（由 composition 的后台 tick 调用）。
    ///
    /// 取数复用 `get_users_via_cache`（UserQueryKind::LiveNonFriend）：
    /// 其 120 秒 TTL 缓存会自然限制非好友档案接口的出网频率，
    /// 因此轮询周期即使低于 TTL，实际每用户请求也不会超过约 120 秒一次。
    /// 期间会话换代/失配时结果直接丢弃，不产生跨会话事件。
    pub async fn refresh_watched_users(
        self: &Arc<Self>,
        owner_user_id: OwnerId,
        endpoint: String,
        watched_user_ids: Vec<String>,
    ) -> WatchedUserRefreshSummary {
        let mut summary = WatchedUserRefreshSummary::default();
        if watched_user_ids.is_empty() {
            return summary;
        }
        let Some(active) = self
            .active_current_user_context()
            .filter(|active| active.session.user_id == owner_user_id.as_str().trim())
        else {
            // 无活跃实时会话：保持安静，等待下一次 tick 重试。
            tracing::debug!("watched user refresh skipped: no active realtime session");
            return summary;
        };
        let profiles = self
            .get_users_via_cache(endpoint, watched_user_ids.clone())
            .await;
        summary.checked = profiles.len();
        if profiles.is_empty() {
            return summary;
        }
        // 网络往返后重新校验会话代际，避免把过期档案写进新会话。
        let Some(active) = self.current_user_context_for_generation(&active) else {
            tracing::debug!("watched user refresh skipped: realtime session changed mid-poll");
            return summary;
        };
        summary.published = self
            .apply_watched_user_profiles(&active, &owner_user_id, &watched_user_ids, profiles)
            .await;
        summary
    }

    /// 对一轮已取回的档案做基线 diff 并发布事件。
    ///
    /// 事件经 `publish_friend_feed_entry_for` 发布：好友名册代际校验、
    /// 落库（write_realtime_batch）、live cache 与前端推送全部复用既有链路。
    async fn apply_watched_user_profiles(
        self: &Arc<Self>,
        active: &ActiveRealtimeContext,
        owner_user_id: &OwnerId,
        watched_user_ids: &[String],
        profiles: HashMap<String, RawJson>,
    ) -> usize {
        if profiles.is_empty() {
            return 0;
        }
        self.watched_users.set_watched_users(watched_user_ids);
        let scope_key = watched_user_scope_key(owner_user_id, active);
        let mut published = 0usize;
        // 按字典序扫描，保证并发取数（buffer_unordered）下的事件顺序稳定。
        let mut profiles = profiles.into_iter().collect::<Vec<_>>();
        profiles.sort_by(|a, b| a.0.cmp(&b.0));
        for (user_id, profile) in profiles {
            // 已成为好友的玩家由实时 WS 事件负责，避免动态流双份。
            if self.friends.has_friend(active.generation, user_id.as_str()) {
                continue;
            }
            let now_ms = chrono::Utc::now().timestamp_millis();
            let created_at = chrono::Utc::now().to_rfc3339();
            let diff = self.watched_users.scan(
                &scope_key,
                user_id.as_str(),
                profile.as_value(),
                now_ms,
                &created_at,
            );
            for entry in diff.feed_entries {
                if self.publish_friend_feed_entry_for(active, entry) {
                    published += 1;
                }
            }
            if let Some(change) = diff.icon_change {
                if let Some(entry) = crate::realtime::avatar_change::resolve_avatar_feed_entry(
                    &self.deps.file_cache,
                    &active.session.endpoint,
                    &change,
                )
                .await
                {
                    if self.publish_friend_feed_entry_for(active, entry) {
                        published += 1;
                    }
                }
            }
        }
        published
    }

    /// 网络往返后重新取活跃上下文，并要求代际与轮询前一致。
    fn current_user_context_for_generation(
        &self,
        previous: &ActiveRealtimeContext,
    ) -> Option<ActiveRealtimeContext> {
        self.active_current_user_context()
            .filter(|active| active.generation == previous.generation)
    }
}

/// 基线隔离键：owner+endpoint+generation，与 GroupInstanceMonitor 的
/// scope_key 语义一致（换账号/换端点/换会话代际都会重置基线）。
fn watched_user_scope_key(owner_user_id: &OwnerId, active: &ActiveRealtimeContext) -> String {
    format!(
        "{}\u{1f}{}\u{1f}{}",
        owner_user_id.as_str().trim(),
        active.session.endpoint,
        active.generation
    )
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use vrcx_0_application_core::Result;
    use vrcx_0_contracts::feed::{FeedFilter, FeedRowsQueryInput};
    use vrcx_0_core::json::RawJson;
    use vrcx_0_core::OwnerId;

    use super::super::test_support::{
        feed_lookup_input, feed_rows_query, runtime_with_active_session, seed_friend_baseline,
        TestRealtimeHostRuntime,
    };

    fn watched_profile(state: &str, location: &str, bio: &str) -> RawJson {
        RawJson::from(serde_json::json!({
            "id": "usr_watched",
            "displayName": "Watched",
            "state": state,
            "location": location,
            "bio": bio,
        }))
    }

    fn profiles_map(entries: Vec<(&str, RawJson)>) -> HashMap<String, RawJson> {
        entries
            .into_iter()
            .map(|(user_id, profile)| (user_id.to_string(), profile))
            .collect()
    }

    fn persisted_rows(
        runtime: &TestRealtimeHostRuntime,
        user_id: &str,
        filters: Vec<FeedFilter>,
    ) -> usize {
        feed_rows_query(
            runtime.database(),
            FeedRowsQueryInput {
                filters,
                ..feed_lookup_input(user_id.into())
            },
        )
        .unwrap()
        .len()
    }

    async fn apply(runtime: &TestRealtimeHostRuntime, entries: Vec<(&str, RawJson)>) -> usize {
        let active = runtime
            .runtime()
            .active_current_user_context()
            .expect("test runtime has an active session");
        runtime
            .runtime()
            .apply_watched_user_profiles(
                &active,
                &OwnerId::new("usr_self"),
                &["usr_watched".to_string()],
                profiles_map(entries),
            )
            .await
    }

    #[tokio::test]
    async fn publishes_watched_user_changes_into_the_feed_pipeline() -> Result<()> {
        let (_dir, runtime, active_session) = runtime_with_active_session("watched-users")?;
        seed_friend_baseline(&runtime, &active_session);
        runtime.runtime().deps.event_bus.take_events_for_test();

        // 首轮种子：上线状态不产生事件。
        assert_eq!(
            apply(
                &runtime,
                vec![(
                    "usr_watched",
                    watched_profile("online", "wrld_a:1", "old bio")
                )]
            )
            .await,
            0
        );

        // 第二轮：位置变化不再产出（平台限制：非好友 state 不可靠），
        // 简介变化产出 Bio 一条事件。
        assert_eq!(
            apply(
                &runtime,
                vec![(
                    "usr_watched",
                    watched_profile("online", "wrld_b:2", "new bio")
                )]
            )
            .await,
            1
        );
        assert_eq!(persisted_rows(&runtime, &active_session.user_id, vec![]), 1);
        assert_eq!(
            persisted_rows(&runtime, &active_session.user_id, vec![FeedFilter::Gps]),
            0
        );
        assert_eq!(
            persisted_rows(&runtime, &active_session.user_id, vec![FeedFilter::Bio]),
            1
        );
        let events = runtime.runtime().deps.event_bus.take_events_for_test();
        let feed_projection = events
            .iter()
            .find(|event| event.name == "realtimeFeedProjection")
            .expect("watched user changes should emit a live feed projection");
        assert_eq!(
            feed_projection.payload["upserts"][0]["entry"]["userId"],
            "usr_watched"
        );
        Ok(())
    }

    #[tokio::test]
    async fn friends_are_skipped_to_avoid_duplicate_feed_entries() -> Result<()> {
        let (_dir, runtime, active_session) = runtime_with_active_session("watched-users-friend")?;
        seed_friend_baseline(&runtime, &active_session);

        // usr_friend 在种子名册里是好友：轮询结果应被跳过。
        assert_eq!(
            apply(
                &runtime,
                vec![("usr_friend", watched_profile("online", "wrld_a:1", "bio"))]
            )
            .await,
            0
        );
        assert_eq!(persisted_rows(&runtime, &active_session.user_id, vec![]), 0);
        Ok(())
    }

    #[tokio::test]
    async fn icon_changes_resolve_through_the_file_cache_into_avatar_entries() -> Result<()> {
        let (_dir, runtime, active_session) = runtime_with_active_session("watched-users-avatar")?;
        seed_friend_baseline(&runtime, &active_session);
        for (file_id, avatar_name) in [("file_abc123", "Old Avatar"), ("file_abc124", "New Avatar")]
        {
            runtime.cache_file_for_test(vrcx_0_contracts::FileMetadataOutput {
                id: file_id.into(),
                name: format!("{avatar_name}.vrca"),
                owner_id: "usr_avatar_author".into(),
                avatar_name: Some(avatar_name.into()),
            });
        }

        let first =
            watched_profile_with_icon("https://api.vrchat.cloud/api/1/image/file_abc123/1/256");
        assert_eq!(apply(&runtime, vec![("usr_watched", first)]).await, 0);

        let second =
            watched_profile_with_icon("https://api.vrchat.cloud/api/1/image/file_abc124/1/256");
        assert_eq!(apply(&runtime, vec![("usr_watched", second)]).await, 1);
        assert_eq!(
            persisted_rows(&runtime, &active_session.user_id, vec![FeedFilter::Avatar]),
            1
        );
        assert_eq!(
            runtime.file_resolve_calls_for_test(),
            vec!["file_abc124".to_string(), "file_abc123".to_string()]
        );
        Ok(())
    }

    fn watched_profile_with_icon(icon: &str) -> RawJson {
        RawJson::from(serde_json::json!({
            "id": "usr_watched",
            "displayName": "Watched",
            "state": "online",
            "location": "wrld_a:1",
            "bio": "bio",
            "currentAvatarImageUrl": icon,
        }))
    }

    fn watched_profile_with_groups(groups: &[(&str, &str)]) -> RawJson {
        RawJson::from(serde_json::json!({
            "id": "usr_watched",
            "displayName": "Watched",
            "state": "online",
            "location": "wrld_a:1",
            "bio": "bio",
            "groups": groups
                .iter()
                .map(|(id, name)| serde_json::json!({ "id": id, "name": name }))
                .collect::<Vec<_>>(),
        }))
    }

    #[tokio::test]
    async fn group_changes_publish_and_persist_as_group_change_rows() -> Result<()> {
        let (_dir, runtime, active_session) =
            runtime_with_active_session("watched-users-group-change")?;
        seed_friend_baseline(&runtime, &active_session);
        runtime.runtime().deps.event_bus.take_events_for_test();

        // 首轮种子：群组快照入库，不产事件。
        let seed = watched_profile_with_groups(&[("grp_keep", "Keepers"), ("grp_old", "Old Club")]);
        assert_eq!(apply(&runtime, vec![("usr_watched", seed)]).await, 0);

        // grp_old 离开、grp_new 加入：两条 GroupChange 动态。
        let after =
            watched_profile_with_groups(&[("grp_keep", "Keepers"), ("grp_new", "New Club")]);
        assert_eq!(apply(&runtime, vec![("usr_watched", after)]).await, 2);

        // 落库后按 GroupChange 过滤可回读；无过滤默认也包含。
        assert_eq!(
            persisted_rows(
                &runtime,
                &active_session.user_id,
                vec![FeedFilter::GroupChange]
            ),
            2
        );
        assert_eq!(persisted_rows(&runtime, &active_session.user_id, vec![]), 2);
        let rows = feed_rows_query(
            runtime.database(),
            FeedRowsQueryInput {
                filters: vec![FeedFilter::GroupChange],
                ..feed_lookup_input(active_session.user_id.clone())
            },
        )?;
        let joined = rows
            .iter()
            .find(|row| row.change_type.as_deref() == Some("joined"))
            .expect("joined group change row is queryable");
        assert_eq!(joined.r#type.as_deref(), Some("GroupChange"));
        assert_eq!(joined.user_id.as_deref(), Some("usr_watched"));
        assert_eq!(joined.display_name.as_deref(), Some("Watched"));
        assert_eq!(joined.location.as_deref(), Some("grp_new"));
        assert_eq!(joined.group_name.as_deref(), Some("New Club"));
        assert!(rows
            .iter()
            .any(|row| row.change_type.as_deref() == Some("left")
                && row.location.as_deref() == Some("grp_old")));

        // 24h 去重：同一群组同类型变更在窗口内不重复发布（VRCX 重新加入怪癖）。
        // 反复 leave/join 同一群组：第二轮 leave 与首轮同键，被吞掉。
        let rejoin = watched_profile_with_groups(&[
            ("grp_keep", "Keepers"),
            ("grp_old", "Old Club"),
            ("grp_new", "New Club"),
        ]);
        assert_eq!(apply(&runtime, vec![("usr_watched", rejoin)]).await, 1);
        let releave =
            watched_profile_with_groups(&[("grp_keep", "Keepers"), ("grp_new", "New Club")]);
        assert_eq!(apply(&runtime, vec![("usr_watched", releave)]).await, 0);
        Ok(())
    }
}
