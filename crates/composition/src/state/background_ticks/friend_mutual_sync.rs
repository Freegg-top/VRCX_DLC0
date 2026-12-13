use std::collections::HashSet;
use std::time::Duration;

use vrcx_0_application::social::BACKGROUND_FRIEND_MUTUAL_SYNC_JOB;
use vrcx_0_application_core::{Error as CoreError, Result as CoreResult};
use vrcx_0_application_realtime::{MutualSyncMeta, MutualSyncStore, MutualSyncSummary};
use vrcx_0_core::OwnerId;
use vrcx_0_persistence::feed as feed_persistence;

use super::super::{
    background_capability_session_identity, background_capability_session_matches,
    emit_background_warning, DatabaseService,
};
use super::BackgroundTickContext;

/// 持久层的 `_mutual_sync_*` 读写适配（application-realtime 通过端口调用，
/// 不直接依赖 persistence）。
struct PersistenceMutualSyncStore<'a> {
    db: &'a DatabaseService,
}

fn to_core_error(error: impl std::fmt::Display) -> CoreError {
    CoreError::Custom(error.to_string())
}

impl MutualSyncStore for PersistenceMutualSyncStore<'_> {
    fn meta_list(&self, owner: &OwnerId) -> CoreResult<Vec<MutualSyncMeta>> {
        let rows =
            feed_persistence::mutual_sync_meta_list(self.db, owner).map_err(to_core_error)?;
        Ok(rows
            .into_iter()
            .map(|row| MutualSyncMeta {
                owner_id: row.owner_id,
                last_fetched_at: row.last_fetched_at,
                opted_out: row.opted_out,
                opt_out_detected_at: row.opt_out_detected_at,
                has_baseline: row.has_baseline,
            })
            .collect())
    }

    fn edges_for(&self, owner: &OwnerId, owner_id: &str) -> CoreResult<Vec<String>> {
        feed_persistence::mutual_sync_edges_for(self.db, owner, owner_id).map_err(to_core_error)
    }

    fn replace_edges(
        &self,
        owner: &OwnerId,
        owner_id: &str,
        edges: &[String],
        fetched_at: &str,
    ) -> CoreResult<()> {
        feed_persistence::mutual_sync_edges_replace(self.db, owner, owner_id, edges, fetched_at)
            .map_err(to_core_error)
    }

    fn mark_opted_out(&self, owner: &OwnerId, owner_id: &str, detected_at: &str) -> CoreResult<()> {
        feed_persistence::mutual_sync_meta_mark_opted_out(self.db, owner, owner_id, detected_at)
            .map_err(to_core_error)
    }

    fn clear_opted_out(&self, owner: &OwnerId, owner_id: &str) -> CoreResult<()> {
        feed_persistence::mutual_sync_meta_clear_opted_out(self.db, owner, owner_id)
            .map_err(to_core_error)
    }

    fn prune_owners(&self, owner: &OwnerId, keep: &HashSet<String>) -> CoreResult<usize> {
        feed_persistence::mutual_sync_prune(self.db, owner, keep).map_err(to_core_error)
    }

    fn event_recorded_since(
        &self,
        owner: &OwnerId,
        event_type: &str,
        friend_id_a: &str,
        friend_id_b: &str,
        since: &str,
    ) -> CoreResult<bool> {
        feed_persistence::mutual_sync_event_recorded_since(
            self.db,
            owner,
            event_type,
            friend_id_a,
            friend_id_b,
            since,
        )
        .map_err(to_core_error)
    }

    fn purge_events_before(&self, owner: &OwnerId, cutoff: &str) -> CoreResult<i64> {
        feed_persistence::mutual_sync_events_purge_before(self.db, owner, cutoff)
            .map_err(to_core_error)
    }
}

/// 好友 mutual 周期同步（`mutualSyncIntervalMinutes` 驱动；0 = 关闭时调度层
/// 不会调用本 tick）。
///
/// 负责会话守卫、把持久层适配成 `MutualSyncStore`、调用 host 侧的批处理，
/// 以及后台任务面板的状态记账。限流/熔断/批次/补抓语义都在 host 侧
/// `RealtimeHostRuntime::refresh_friend_mutuals` 内实现。
pub(in crate::state) async fn run_background_friend_mutual_sync(
    context: &BackgroundTickContext<'_>,
    interval: Duration,
) {
    let interval_seconds = interval.as_secs().max(60);
    let Some(session) = background_capability_session_identity(context.session_slot) else {
        context.background_jobs.mark_scheduled(
            BACKGROUND_FRIEND_MUTUAL_SYNC_JOB,
            "Background friend mutual sync is waiting for an authenticated session.",
            interval_seconds,
        );
        return;
    };
    let owner = OwnerId::new(session.current_user_id.clone());
    let store = PersistenceMutualSyncStore {
        db: context.db.as_ref(),
    };
    context.background_jobs.mark_running(
        BACKGROUND_FRIEND_MUTUAL_SYNC_JOB,
        "Refreshing friend mutual friends.",
    );
    let summary = context
        .realtime_runtime
        .refresh_friend_mutuals(
            &owner,
            &session.endpoint,
            (interval.as_secs() / 60).max(1),
            &store,
        )
        .await;
    if !background_capability_session_matches(context.session_slot, &session) {
        tracing::warn!("ignored stale background friend mutual sync");
        context.background_jobs.mark_scheduled(
            BACKGROUND_FRIEND_MUTUAL_SYNC_JOB,
            "Stale background friend mutual sync ignored.",
            interval_seconds,
        );
        return;
    }
    if summary.failed > 0 && !summary.skipped {
        emit_background_warning(
            context.runtime_context,
            context.backend_runtime,
            format!("friend mutual sync had {} failed fetches.", summary.failed),
        );
    }
    context
        .background_jobs
        .mark_completed(BACKGROUND_FRIEND_MUTUAL_SYNC_JOB, summary_detail(&summary));
    context.background_jobs.mark_scheduled(
        BACKGROUND_FRIEND_MUTUAL_SYNC_JOB,
        "Next friend mutual sync is waiting.",
        interval_seconds,
    );
}

fn summary_detail(summary: &MutualSyncSummary) -> String {
    if summary.skipped && summary.batch_size == 0 {
        return "friend mutual sync skipped (session changed, friends not loaded, own mutuals hidden, or rate-limit backoff).".to_string();
    }
    format!(
        "friend mutual sync: batch {} ({} checked, {} published, {} opted out, {} failed){}.",
        summary.batch_size,
        summary.checked,
        summary.published,
        summary.opted_out,
        summary.failed,
        if summary.rate_limited {
            ", rate limited (round tripped)"
        } else {
            ""
        }
    )
}
