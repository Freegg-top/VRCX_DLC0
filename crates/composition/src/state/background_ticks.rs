use std::sync::{Arc, Mutex};

use super::{
    AuthenticatedSessionProjection, BackendRuntime, DatabaseService, RealtimeHostRuntime,
    RuntimeBackgroundJobs, RuntimeHostContext, WebClient,
};
use vrcx_0_application::social::AuthenticatedRuntimeOrchestrator;

mod account_realtime;
mod current_user;
mod friend_mutual_sync;
mod group_changes;
mod group_instances;
mod maintenance;
mod moderation;
mod profile_bio;
mod social_baseline;
mod user_notes;
mod warm_account_sync;
mod watched_user_mutuals;
mod watched_users;

pub(super) use account_realtime::run_background_account_realtime_reconcile;
pub(super) use current_user::run_background_current_user_refresh;
pub(super) use friend_mutual_sync::run_background_friend_mutual_sync;
pub(super) use group_changes::run_background_group_change_refresh;
pub(super) use group_instances::{
    run_background_group_instance_notification_refresh, run_background_group_instance_refresh,
};
pub(super) use maintenance::run_background_print_cleanup;
pub(super) use moderation::run_background_moderation_refresh;
pub(super) use profile_bio::run_background_profile_bio_scan;
pub(super) use social_baseline::run_background_social_baseline_refresh;
pub(super) use user_notes::run_background_user_notes_sync;
pub(super) use warm_account_sync::run_background_warm_account_sync;
pub(super) use watched_user_mutuals::run_background_watched_user_mutual_refresh;
pub(super) use watched_users::run_background_watched_user_refresh;

pub(super) struct BackgroundTickContext<'a> {
    pub(super) db: &'a Arc<DatabaseService>,
    pub(super) web: &'a Arc<WebClient>,
    pub(super) session_slot: &'a Arc<Mutex<AuthenticatedSessionProjection>>,
    pub(super) realtime_runtime: &'a Arc<RealtimeHostRuntime>,
    pub(super) runtime_context: &'a Arc<RuntimeHostContext>,
    pub(super) backend_runtime: &'a BackendRuntime,
    pub(super) background_jobs: &'a RuntimeBackgroundJobs,
    pub(super) authenticated_runtime: &'a AuthenticatedRuntimeOrchestrator,
}
