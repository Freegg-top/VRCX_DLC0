use std::collections::BTreeMap;
use std::sync::Arc;

use vrcx_0_application_core::RequestPacer;
use vrcx_0_contracts::vrchat_api::VrchatScope;
use vrcx_0_core::OwnerId;

use super::state::ActiveRealtimeContext;
use super::RealtimeHostRuntime;
use crate::group_changes::{
    fetch_user_group_memberships, GroupChangeSummary, GroupChangeTarget, GroupFetchOutcome,
    GROUP_CHANGE_REQUEST_SPACING,
};

impl RealtimeHostRuntime {
    /// 轮询好友 + 关注玩家的群组成员变化并发布进动态流
    /// （由 composition 的 5 分钟后台 tick 调用）。
    ///
    /// 唯一群组数据源是专用端点 `users/{id}/groups`（不依赖 getUser 档案里
    /// 的 `groups`/`publicGroups`），对齐 VRCX_DLC 原版 groupChangeCoordinator：
    /// - 目标 = 好友名册 ∪ 关注玩家（同一玩家只请求一次，展示名取好友名册）；
    /// - 串行逐人、每人 1 秒限速（`RequestPacer`）；
    /// - 命中 429 立即熔断本轮，下一轮按指数退避（60s 起、封顶 15 分钟）；
    ///   任一轮有成功进展即清零；
    /// - 单个目标失败（隐藏群组 403/404 / 瞬态错误）只跳过该目标，保留旧基线；
    /// - 新增群组 = joined、消失 = left，24h 同键去重（GroupChangeMonitor）。
    ///
    /// 会话失配/账号切换时安静跳过；轮询中途换代则中止并丢弃未发布部分。
    pub async fn refresh_group_changes(
        self: &Arc<Self>,
        owner_user_id: OwnerId,
        endpoint: String,
        watched_users: Vec<GroupChangeTarget>,
    ) -> GroupChangeSummary {
        let mut summary = GroupChangeSummary::default();
        let Some(active) = self
            .active_current_user_context()
            .filter(|active| active.session.user_id == owner_user_id.as_str().trim())
        else {
            summary.skipped = true;
            return summary;
        };
        if self
            .group_changes
            .is_rate_limited(chrono::Utc::now().timestamp_millis())
        {
            // 上一轮 429 的退避窗口未过：本轮整体静默跳过。
            summary.skipped = true;
            return summary;
        }
        let targets = self.group_change_targets(watched_users);
        let target_ids = targets.keys().cloned().collect::<Vec<_>>();
        self.group_changes.set_targets(&target_ids);
        if targets.is_empty() {
            return summary;
        }
        let scope_key = group_change_scope_key(&owner_user_id, &active);
        let pacer = RequestPacer::new(GROUP_CHANGE_REQUEST_SPACING);
        for (user_id, display_name) in targets {
            // 串行长轮询：每次取数前重新校验会话代际（可能跨越数分钟网络往返）。
            let Some(current) = self.current_group_change_context(&active) else {
                summary.skipped = true;
                break;
            };
            match self.fetch_user_groups(&endpoint, &user_id, &pacer).await {
                GroupFetchOutcome::RateLimited => {
                    // 熔断时刻重新取时间：长轮询下避免退避起点偏早。
                    self.group_changes
                        .trip_rate_limit(chrono::Utc::now().timestamp_millis());
                    summary.rate_limited = true;
                    break;
                }
                GroupFetchOutcome::Hidden => summary.hidden += 1,
                GroupFetchOutcome::Failed(error) => {
                    summary.failed += 1;
                    tracing::debug!(user_id = %user_id, error, "user groups fetch failed");
                }
                GroupFetchOutcome::Groups(groups) => {
                    summary.checked += 1;
                    summary.published += self.apply_group_snapshot(
                        &current,
                        &scope_key,
                        &user_id,
                        &display_name,
                        &groups,
                    );
                }
            }
        }
        if !summary.rate_limited && summary.has_progress() {
            // 本轮有成功拉取且未触发限流：熔断退避清零（原版 markGroupApiSuccess）。
            self.group_changes.reset_rate_limit();
        }
        summary
    }

    /// 轮询目标 = 好友名册 ∪ 关注玩家（按 user_id 有序、唯一）。
    fn group_change_targets(
        &self,
        watched_users: Vec<GroupChangeTarget>,
    ) -> BTreeMap<String, String> {
        let mut targets = BTreeMap::<String, String>::new();
        for user_id in self.friends.friend_user_ids_snapshot().iter() {
            let user_id = user_id.trim();
            if user_id.is_empty() {
                continue;
            }
            let display_name = self
                .friends
                .current_friend_record(user_id)
                .map(|record| record.record.display_name.to_string())
                .unwrap_or_default();
            targets.insert(user_id.to_string(), display_name);
        }
        for target in watched_users {
            let user_id = target.user_id.trim();
            if user_id.is_empty() {
                continue;
            }
            // 好友优先：同时是好友与关注玩家时用好友名册的展示名。
            targets
                .entry(user_id.to_string())
                .or_insert_with(|| target.display_name.trim().to_string());
        }
        targets
            .into_iter()
            .map(|(user_id, display_name)| {
                let display_name = if display_name.is_empty() {
                    user_id.clone()
                } else {
                    display_name
                };
                (user_id, display_name)
            })
            .collect()
    }

    /// 拉取单个目标的群组成员关系（1 人/秒由 pacer 保证）。
    async fn fetch_user_groups(
        &self,
        endpoint: &str,
        user_id: &str,
        pacer: &RequestPacer,
    ) -> GroupFetchOutcome {
        let remote_requests = Arc::clone(&self.deps.remote_requests);
        let web = Arc::clone(&self.web);
        let endpoint = endpoint.to_string();
        let user_id = user_id.to_string();
        fetch_user_group_memberships(&user_id, pacer, || {
            let request = remote_requests
                .user_groups(endpoint.clone(), user_id.clone())
                .map(|(_, request)| request);
            let web = Arc::clone(&web);
            async move {
                let request = request?;
                web.execute_api(request, VrchatScope::Vrchat).await
            }
        })
        .await
    }

    /// 把一次成功的群组成员观察落成动态事件并提交基线。
    fn apply_group_snapshot(
        self: &Arc<Self>,
        active: &ActiveRealtimeContext,
        scope_key: &str,
        user_id: &str,
        display_name: &str,
        groups: &[(String, String)],
    ) -> usize {
        let now_ms = chrono::Utc::now().timestamp_millis();
        let created_at = chrono::Utc::now().to_rfc3339();
        let entries = self.group_changes.scan(
            scope_key,
            user_id,
            display_name,
            groups,
            now_ms,
            &created_at,
        );
        let mut published = 0usize;
        for entry in entries {
            if self.publish_friend_feed_entry_for(active, entry) {
                published += 1;
            }
        }
        published
    }

    /// 网络往返后重新取活跃上下文，并要求代际与轮询前一致。
    fn current_group_change_context(
        &self,
        previous: &ActiveRealtimeContext,
    ) -> Option<ActiveRealtimeContext> {
        self.active_current_user_context()
            .filter(|active| active.generation == previous.generation)
    }
}

/// 群组基线隔离键：owner+endpoint+generation（与关注玩家档案轮询同语义）。
fn group_change_scope_key(owner_user_id: &OwnerId, active: &ActiveRealtimeContext) -> String {
    format!(
        "{}\u{1f}{}\u{1f}{}",
        owner_user_id.as_str().trim(),
        active.session.endpoint,
        active.generation
    )
}

#[cfg(test)]
mod tests {
    use vrcx_0_application_core::Result;
    use vrcx_0_contracts::feed::{FeedFilter, FeedRowsQueryInput};
    use vrcx_0_core::OwnerId;

    use super::super::test_support::{
        feed_lookup_input, feed_rows_query, runtime_with_active_session, seed_friend_baseline,
        TestRealtimeHostRuntime,
    };
    use super::*;

    fn groups(entries: &[(&str, &str)]) -> Vec<(String, String)> {
        let mut groups = entries
            .iter()
            .map(|(id, name)| (id.to_string(), name.to_string()))
            .collect::<Vec<_>>();
        groups.sort_by(|a, b| a.0.cmp(&b.0));
        groups
    }

    fn scope_for(runtime: &TestRealtimeHostRuntime) -> (ActiveRealtimeContext, String) {
        let active = runtime
            .runtime()
            .active_current_user_context()
            .expect("test runtime has an active session");
        let scope_key = group_change_scope_key(&OwnerId::new("usr_self"), &active);
        (active, scope_key)
    }

    fn apply(
        runtime: &TestRealtimeHostRuntime,
        user_id: &str,
        display_name: &str,
        entries: &[(&str, &str)],
    ) -> usize {
        let (active, scope_key) = scope_for(runtime);
        runtime.runtime().apply_group_snapshot(
            &active,
            &scope_key,
            user_id,
            display_name,
            &groups(entries),
        )
    }

    fn persisted_groups(
        runtime: &TestRealtimeHostRuntime,
        user_id: &str,
    ) -> Vec<vrcx_0_contracts::feed::FeedRowOutput> {
        feed_rows_query(
            runtime.database(),
            FeedRowsQueryInput {
                filters: vec![FeedFilter::GroupChange],
                ..feed_lookup_input(user_id.to_string())
            },
        )
        .expect("feed rows query")
    }

    #[tokio::test]
    async fn watched_group_changes_publish_and_persist_as_group_change_rows() -> Result<()> {
        let (_dir, runtime, active_session) =
            runtime_with_active_session("group-change-poll-watched")?;
        seed_friend_baseline(&runtime, &active_session);
        runtime.runtime().deps.event_bus.take_events_for_test();

        // 首轮种子：群组快照入库，不产事件。
        assert_eq!(
            apply(
                &runtime,
                "usr_watched",
                "Watched",
                &[("grp_keep", "Keepers"), ("grp_old", "Old Club")]
            ),
            0
        );

        // grp_old 离开、grp_new 加入：两条 GroupChange 动态。
        assert_eq!(
            apply(
                &runtime,
                "usr_watched",
                "Watched",
                &[("grp_keep", "Keepers"), ("grp_new", "New Club")]
            ),
            2
        );

        // 落库后按 GroupChange 过滤可回读；无过滤默认也包含。
        assert_eq!(persisted_groups(&runtime, &active_session.user_id).len(), 2);
        let rows = persisted_groups(&runtime, &active_session.user_id);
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

        // live 推送也走通：feed projection 里能看到这条 GroupChange。
        let events = runtime.runtime().deps.event_bus.take_events_for_test();
        let projection = events
            .iter()
            .find(|event| event.name == "realtimeFeedProjection")
            .expect("group change should emit a live feed projection");
        assert!(projection.payload["upserts"]
            .as_array()
            .is_some_and(|upserts| upserts.iter().any(|upsert| {
                upsert["entry"]["type"] == "GroupChange"
                    && upsert["entry"]["userId"] == "usr_watched"
            })));
        Ok(())
    }

    #[tokio::test]
    async fn friend_group_changes_publish_through_the_same_pipeline() -> Result<()> {
        let (_dir, runtime, active_session) =
            runtime_with_active_session("group-change-poll-friend")?;
        seed_friend_baseline(&runtime, &active_session);

        // usr_friend 在种子名册里是好友：轮询目标包含它，事件照常发布。
        assert_eq!(
            apply(
                &runtime,
                "usr_friend",
                "Friend",
                &[("grp_a", "Alpha"), ("grp_b", "Beta")]
            ),
            0
        );
        assert_eq!(
            apply(
                &runtime,
                "usr_friend",
                "Friend",
                &[("grp_b", "Beta"), ("grp_c", "Gamma")]
            ),
            2
        );
        let rows = persisted_groups(&runtime, &active_session.user_id);
        assert_eq!(rows.len(), 2);
        assert!(rows
            .iter()
            .all(|row| row.user_id.as_deref() == Some("usr_friend")));
        Ok(())
    }

    #[tokio::test]
    async fn repeated_changes_are_deduped_within_24h() -> Result<()> {
        let (_dir, runtime, active_session) =
            runtime_with_active_session("group-change-poll-dedup")?;
        seed_friend_baseline(&runtime, &active_session);
        assert_eq!(
            apply(
                &runtime,
                "usr_watched",
                "Watched",
                &[("grp_keep", "Keepers"), ("grp_old", "Old Club")]
            ),
            0
        );
        assert_eq!(
            apply(
                &runtime,
                "usr_watched",
                "Watched",
                &[("grp_keep", "Keepers"), ("grp_new", "New Club")]
            ),
            2
        );

        // 反复 leave/join 同一群组：第二轮 leave 与首轮同键，被吞掉。
        assert_eq!(
            apply(
                &runtime,
                "usr_watched",
                "Watched",
                &[
                    ("grp_keep", "Keepers"),
                    ("grp_old", "Old Club"),
                    ("grp_new", "New Club")
                ]
            ),
            1
        );
        assert_eq!(
            apply(
                &runtime,
                "usr_watched",
                "Watched",
                &[("grp_keep", "Keepers"), ("grp_new", "New Club")]
            ),
            0
        );
        Ok(())
    }

    #[tokio::test]
    async fn targets_cover_friends_and_watched_users_without_duplicates() -> Result<()> {
        let (_dir, runtime, active_session) =
            runtime_with_active_session("group-change-poll-targets")?;
        seed_friend_baseline(&runtime, &active_session);

        let targets = runtime.runtime().group_change_targets(vec![
            GroupChangeTarget {
                user_id: "usr_watched".into(),
                display_name: "Watched".into(),
            },
            // 同时是好友与关注玩家：只保留一份，展示名取好友名册。
            GroupChangeTarget {
                user_id: "usr_friend".into(),
                display_name: "Stale Watched Name".into(),
            },
            GroupChangeTarget {
                user_id: "  ".into(),
                display_name: "blank".into(),
            },
        ]);
        assert_eq!(
            targets.into_iter().collect::<Vec<_>>(),
            vec![
                ("usr_friend".to_string(), "Friend".to_string()),
                ("usr_watched".to_string(), "Watched".to_string()),
            ]
        );
        Ok(())
    }

    #[tokio::test]
    async fn empty_observations_never_mass_report_leaves() -> Result<()> {
        let (_dir, runtime, active_session) =
            runtime_with_active_session("group-change-poll-empty")?;
        seed_friend_baseline(&runtime, &active_session);
        assert_eq!(
            apply(
                &runtime,
                "usr_watched",
                "Watched",
                &[("grp_a", "Alpha"), ("grp_b", "Beta")]
            ),
            0
        );
        // 隐藏全部群组的合法空响应：不产事件，基线冻结。
        assert_eq!(apply(&runtime, "usr_watched", "Watched", &[]), 0);
        // 部分恢复时只报真正消失的群组。
        assert_eq!(
            apply(&runtime, "usr_watched", "Watched", &[("grp_a", "Alpha")]),
            1
        );
        Ok(())
    }

    #[tokio::test]
    async fn rate_limit_backoff_skips_a_round_without_touching_the_feed() -> Result<()> {
        let (_dir, runtime, active_session) =
            runtime_with_active_session("group-change-poll-rate-limit")?;
        seed_friend_baseline(&runtime, &active_session);
        runtime
            .runtime()
            .group_changes
            .trip_rate_limit(chrono::Utc::now().timestamp_millis());

        let summary = runtime
            .runtime()
            .refresh_group_changes(
                OwnerId::new("usr_self"),
                active_session.endpoint.clone(),
                vec![GroupChangeTarget {
                    user_id: "usr_watched".into(),
                    display_name: "Watched".into(),
                }],
            )
            .await;
        assert!(summary.skipped);
        assert_eq!(summary.published, 0);
        assert!(persisted_groups(&runtime, &active_session.user_id).is_empty());
        Ok(())
    }
}
