use std::collections::HashMap;
use std::sync::Arc;

use serde_json::Value;
use vrcx_0_application_core::RequestPacer;
use vrcx_0_contracts::vrchat_api::VrchatScope;
use vrcx_0_core::json::RawJson;
use vrcx_0_core::OwnerId;

use super::state::ActiveRealtimeContext;
use super::RealtimeHostRuntime;
use crate::watched_users::{
    WatchedUserRefreshSummary, WATCHED_PROFILE_FETCH_RETRY, WATCHED_PROFILE_REQUEST_SPACING,
};

impl RealtimeHostRuntime {
    /// 轮询关注的非好友玩家并把变化发布进动态流（由 composition 的后台 tick 调用）。
    ///
    /// 取数口径对齐 VRCX_DLC 原版 refreshWatchedUsers：
    /// - `getUser` 提供 status / statusDescription / 当前模型图（走
    ///   `get_users_via_cache`，120 秒 TTL 缓存自然限制出网频率）；
    /// - `profile/{id}` 补拉 bio（**bio 已不在 getUser 载荷里**，原版注释：
    ///   "bio now lives in the public profile payload; the plain user endpoint
    ///   no longer reports it"）。公开资料串行逐人、1 req/s，429 按原版
    ///   maxRetries 3 / base 1000ms 退避重试。
    ///
    /// 关注玩家的事件只进动态流：`publish_friend_feed_entry_for` 只把条目
    /// 交给活跃事件管线里不属于好友的那部分；桌面通知的活跃路由按
    /// `friend_user_ids` 过滤（application-activity router），关注玩家不在
    /// 名册内，因此天然不弹桌面通知（与原版单独 fork 通知逻辑等价）。
    ///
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
            .get_users_via_cache(endpoint.clone(), watched_user_ids.clone())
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
        let public_profiles = self
            .fetch_watched_public_profiles(&active, &endpoint, &profiles)
            .await;
        let Some(active) = self.current_user_context_for_generation(&active) else {
            tracing::debug!("watched user refresh skipped: realtime session changed mid-poll");
            return summary;
        };
        summary.published = self
            .apply_watched_user_profiles(
                &active,
                &owner_user_id,
                &watched_user_ids,
                profiles,
                public_profiles,
            )
            .await;
        summary
    }

    /// 串行补拉关注玩家的公开资料（profile/{id}）。
    ///
    /// 原版限速：1 req/s（`createRateLimiter(1, 1000)`），429 重试 3 次、
    /// 1000ms 基址指数退避。单独拉取失败的玩家只是本轮 bio 未知（基线冻结），
    /// 不影响 status/icon 的 diff。
    async fn fetch_watched_public_profiles(
        &self,
        active: &ActiveRealtimeContext,
        endpoint: &str,
        profiles: &HashMap<String, RawJson>,
    ) -> HashMap<String, Value> {
        let pacer = RequestPacer::new(WATCHED_PROFILE_REQUEST_SPACING);
        let mut user_ids = profiles.keys().cloned().collect::<Vec<_>>();
        user_ids.sort();
        let mut public_profiles = HashMap::new();
        for user_id in user_ids {
            // 已成为好友的玩家由实时 WS 事件负责，不再额外拉公开资料。
            if self.friends.has_friend(active.generation, user_id.as_str()) {
                continue;
            }
            // 串行长轮询：每次取数前重新校验会话代际。
            if self.current_user_context_for_generation(active).is_none() {
                break;
            }
            let Some(profile) = self
                .fetch_watched_public_profile(endpoint, &user_id, &pacer)
                .await
            else {
                continue;
            };
            public_profiles.insert(user_id, profile);
        }
        public_profiles
    }

    /// 拉取单个关注玩家的公开资料；失败/不可见返回 None（bio 本轮未知）。
    async fn fetch_watched_public_profile(
        &self,
        endpoint: &str,
        user_id: &str,
        pacer: &RequestPacer,
    ) -> Option<Value> {
        let remote_requests = Arc::clone(&self.deps.remote_requests);
        let web = Arc::clone(&self.web);
        let endpoint = endpoint.to_string();
        let user_id = user_id.to_string();
        let outcome = WATCHED_PROFILE_FETCH_RETRY
            .retry_paced(
                pacer,
                || {
                    let request = remote_requests
                        .profile(endpoint.clone(), user_id.clone())
                        .map(|(_, request)| request);
                    let web = Arc::clone(&web);
                    async move {
                        let request = request?;
                        web.execute_api(request, VrchatScope::Vrchat).await
                    }
                },
                |outcome| matches!(outcome, Ok(response) if response.status == 429),
            )
            .await;
        let response = match outcome {
            Ok(response) => response,
            Err(error) => {
                tracing::debug!(user_id = %user_id, error = %error, "watched user public profile fetch failed");
                return None;
            }
        };
        if !(200..300).contains(&response.status) {
            tracing::debug!(
                user_id = %user_id,
                status = response.status,
                "watched user public profile unavailable"
            );
            return None;
        }
        serde_json::from_str::<Value>(&response.data)
            .ok()
            .filter(Value::is_object)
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
        public_profiles: HashMap<String, Value>,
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
            if let Some(bio) = public_profiles
                .get(&user_id)
                .and_then(|profile| profile.get("bio"))
                .and_then(Value::as_str)
            {
                self.record_user_bio(&user_id, bio);
            }
            let now_ms = chrono::Utc::now().timestamp_millis();
            let created_at = chrono::Utc::now().to_rfc3339();
            let diff = self.watched_users.scan(
                &scope_key,
                user_id.as_str(),
                profile.as_value(),
                public_profiles.get(&user_id),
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

    fn watched_profile(state: &str, location: &str) -> RawJson {
        RawJson::from(serde_json::json!({
            "id": "usr_watched",
            "displayName": "Watched",
            "state": state,
            "location": location,
            // getUser 载荷残留的 bio 不参与 diff（真实接口已不再返回它）。
            "bio": "stale user-endpoint bio",
        }))
    }

    fn watched_public_profile(bio: &str) -> serde_json::Value {
        serde_json::json!({ "id": "usr_watched", "bio": bio })
    }

    fn profiles_map(entries: Vec<(&str, RawJson)>) -> HashMap<String, RawJson> {
        entries
            .into_iter()
            .map(|(user_id, profile)| (user_id.to_string(), profile))
            .collect()
    }

    fn public_profiles_map(
        entries: Vec<(&str, serde_json::Value)>,
    ) -> HashMap<String, serde_json::Value> {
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
        apply_with_public(runtime, entries, Vec::new()).await
    }

    async fn apply_with_public(
        runtime: &TestRealtimeHostRuntime,
        entries: Vec<(&str, RawJson)>,
        public_entries: Vec<(&str, serde_json::Value)>,
    ) -> usize {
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
                public_profiles_map(public_entries),
            )
            .await
    }

    #[tokio::test]
    async fn publishes_watched_user_changes_into_the_feed_pipeline() -> Result<()> {
        let (_dir, runtime, active_session) = runtime_with_active_session("watched-users")?;
        seed_friend_baseline(&runtime, &active_session);
        runtime.runtime().deps.event_bus.take_events_for_test();

        // 首轮种子：上线状态 + 公开资料 bio 一起入库，不产生事件。
        assert_eq!(
            apply_with_public(
                &runtime,
                vec![("usr_watched", watched_profile("online", "wrld_a:1"))],
                vec![("usr_watched", watched_public_profile("old bio"))],
            )
            .await,
            0
        );

        // 第二轮：位置变化不再产出（平台限制：非好友 state 不可靠），
        // 公开资料的简介变化产出 Bio 一条事件。
        assert_eq!(
            apply_with_public(
                &runtime,
                vec![("usr_watched", watched_profile("online", "wrld_b:2"))],
                vec![("usr_watched", watched_public_profile("new bio"))],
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
    async fn bio_changes_only_come_from_the_public_profile() -> Result<()> {
        let (_dir, runtime, active_session) =
            runtime_with_active_session("watched-users-bio-source")?;
        seed_friend_baseline(&runtime, &active_session);

        // 种子：公开资料不可用（profile 拉取失败）→ bio 未知。
        assert_eq!(
            apply(
                &runtime,
                vec![("usr_watched", watched_profile("online", "wrld_a:1"))]
            )
            .await,
            0
        );

        // 第一次拿到公开资料：只做基线，不补报「空 → 有」。
        assert_eq!(
            apply_with_public(
                &runtime,
                vec![("usr_watched", watched_profile("online", "wrld_a:1"))],
                vec![("usr_watched", watched_public_profile("old bio"))],
            )
            .await,
            0
        );

        // getUser 载荷的 bio 字段变化（真实接口不会返回）不产事件。
        let with_stale_bio = RawJson::from(serde_json::json!({
            "id": "usr_watched",
            "displayName": "Watched",
            "state": "online",
            "location": "wrld_a:1",
            "bio": "different stale bio",
        }));
        assert_eq!(
            apply_with_public(
                &runtime,
                vec![("usr_watched", with_stale_bio)],
                vec![("usr_watched", watched_public_profile("old bio"))],
            )
            .await,
            0
        );

        // 公开资料 bio 变化 → Bio 事件。
        assert_eq!(
            apply_with_public(
                &runtime,
                vec![("usr_watched", watched_profile("online", "wrld_a:1"))],
                vec![("usr_watched", watched_public_profile("new bio"))],
            )
            .await,
            1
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
                vec![("usr_friend", watched_profile("online", "wrld_a:1"))]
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

    #[tokio::test]
    async fn unresolvable_icons_do_not_publish_fake_avatar_events() -> Result<()> {
        let (_dir, runtime, active_session) =
            runtime_with_active_session("watched-users-avatar-unresolvable")?;
        seed_friend_baseline(&runtime, &active_session);

        // 两个文件都解析不到（file cache 无记录）：不产 Avatar 假事件。
        let first =
            watched_profile_with_icon("https://api.vrchat.cloud/api/1/image/file_missing/1/256");
        assert_eq!(apply(&runtime, vec![("usr_watched", first)]).await, 0);
        let second =
            watched_profile_with_icon("https://api.vrchat.cloud/api/1/image/file_missing2/1/256");
        assert_eq!(apply(&runtime, vec![("usr_watched", second)]).await, 0);
        assert_eq!(
            persisted_rows(&runtime, &active_session.user_id, vec![FeedFilter::Avatar]),
            0
        );
        Ok(())
    }

    #[tokio::test]
    async fn the_same_avatar_file_with_a_different_size_suffix_does_not_publish() -> Result<()> {
        let (_dir, runtime, active_session) =
            runtime_with_active_session("watched-users-avatar-suffix")?;
        seed_friend_baseline(&runtime, &active_session);
        runtime.cache_file_for_test(vrcx_0_contracts::FileMetadataOutput {
            id: "file_abc123".into(),
            name: "Avatar.vrca".into(),
            owner_id: "usr_avatar_author".into(),
            avatar_name: Some("Avatar".into()),
        });

        let first =
            watched_profile_with_icon("https://api.vrchat.cloud/api/1/image/file_abc123/1/256");
        assert_eq!(apply(&runtime, vec![("usr_watched", first)]).await, 0);

        // 同 file ID、不同尺寸后缀：不是换模型。
        let same_file =
            watched_profile_with_icon("https://api.vrchat.cloud/api/1/image/file_abc123/1/128");
        assert_eq!(apply(&runtime, vec![("usr_watched", same_file)]).await, 0);
        assert_eq!(
            persisted_rows(&runtime, &active_session.user_id, vec![FeedFilter::Avatar]),
            0
        );
        Ok(())
    }

    fn watched_profile_with_icon(icon: &str) -> RawJson {
        RawJson::from(serde_json::json!({
            "id": "usr_watched",
            "displayName": "Watched",
            "state": "online",
            "location": "wrld_a:1",
            "currentAvatarImageUrl": icon,
        }))
    }
}
