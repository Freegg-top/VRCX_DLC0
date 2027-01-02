use std::sync::Arc;

use vrcx_0_application::auth::DemoAccountSeedPort;
use vrcx_0_persistence::DatabaseService;

/// 示例数据准备端口的本地实现：调用持久化层的示例数据种子。
pub struct LocalDemoAccountSeedAdapter {
    db: Arc<DatabaseService>,
}

impl LocalDemoAccountSeedAdapter {
    pub fn new(db: Arc<DatabaseService>) -> Self {
        Self { db }
    }
}

impl DemoAccountSeedPort for LocalDemoAccountSeedAdapter {
    fn ensure_demo_seed(&self) -> crate::Result<()> {
        vrcx_0_persistence::demo_seed::ensure_demo_seed(self.db.as_ref())
            .map(|_| ())
            .map_err(crate::Error::from)
    }
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use vrcx_0_application_activity::activity_page::{
        activity_page_view_build, ActivityPageBuildInput,
    };
    use vrcx_0_core::demo_account::DEMO_ACCOUNT_USER_ID;
    use vrcx_0_core::OwnerId;

    use super::*;

    struct TestDir(PathBuf);

    impl TestDir {
        fn new(name: &str) -> Self {
            let nonce = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let path = std::env::temp_dir().join(format!(
                "vrcx-0-demo-seed-adapter-{name}-{}-{nonce}",
                std::process::id()
            ));
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn demo_seed_makes_the_activity_page_non_empty() {
        let dir = TestDir::new("activity-page");
        let db = Arc::new(DatabaseService::new(&dir.0.join("VRCX_DLC0.sqlite3")).unwrap());
        let adapter = LocalDemoAccountSeedAdapter::new(Arc::clone(&db));
        adapter.ensure_demo_seed().expect("demo seed");

        let view = activity_page_view_build(
            &crate::LocalActivityPageStore::new(db.as_ref()),
            ActivityPageBuildInput {
                owner_user_id: OwnerId::new(DEMO_ACCOUNT_USER_ID),
                // 6 天窗口：最早一条示例会话约在 4.5 天前，5 天窗口按自然日对齐，
                // UTC 凌晨（窗口起点只回退约 4 天）会把最早一条裁掉。
                range_days: 6,
                utc_offset_minutes: 0,
                now_ms: chrono::Utc::now().timestamp_millis(),
                window_to_ms: None,
                companion_order: Default::default(),
                force_refresh: true,
            },
        )
        .expect("activity page view");
        assert!(view.summary.total_minutes > 0);
        assert!(view.summary.session_count >= 10);
        assert!(!view.worlds.top.is_empty());
        assert!(view
            .worlds
            .top
            .iter()
            .all(|world| world.world_id.starts_with("wrld_demo_world_")));
        assert!(!view.people.companions.is_empty());
        assert!(view
            .people
            .companions
            .iter()
            .all(|companion| companion.user_id.starts_with("usr_demo_friend_")));
    }
}
