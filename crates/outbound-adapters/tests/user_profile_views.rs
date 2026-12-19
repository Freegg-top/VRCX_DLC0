use std::path::PathBuf;
use std::sync::Arc;

use vrcx_0_outbound_adapters::LocalDataStore;
use vrcx_0_persistence::user_profile_views::{user_profile_view_get, user_profile_view_record};
use vrcx_0_persistence::DatabaseService;

struct TestDir {
    path: PathBuf,
}

impl TestDir {
    fn new(name: &str) -> Self {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!(
            "vrcx-0-user-profile-views-adapter-{name}-{}-{nonce}",
            std::process::id()
        ));
        std::fs::create_dir_all(&path).unwrap();
        Self { path }
    }
}

impl Drop for TestDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.path);
    }
}

#[test]
fn adapter_records_and_reads_user_profile_views() {
    let dir = TestDir::new("record-get");
    let db = Arc::new(DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3")).unwrap());
    let store = LocalDataStore::new(Arc::clone(&db));

    assert!(store
        .user_profile_view_get("usr_a".into())
        .unwrap()
        .is_none());

    let first = store
        .user_profile_view_record("usr_a".into())
        .unwrap()
        .expect("first view row");
    assert_eq!(first.user_id, "usr_a");
    assert_eq!(first.view_count, 1);
    assert!(!first.first_viewed_at.is_empty());
    assert_eq!(first.first_viewed_at, first.last_viewed_at);

    let second = store
        .user_profile_view_record("usr_a".into())
        .unwrap()
        .expect("second view row");
    assert_eq!(second.view_count, 2);
    assert_eq!(second.first_viewed_at, first.first_viewed_at);
    assert!(second.last_viewed_at >= first.last_viewed_at);

    let got = store
        .user_profile_view_get("usr_a".into())
        .unwrap()
        .expect("stored row");
    assert_eq!(got, second);

    // Rows recorded through the persistence layer are visible through the adapter too.
    user_profile_view_record(&db, "usr_b").unwrap();
    let got_b = store
        .user_profile_view_get("usr_b".into())
        .unwrap()
        .expect("usr_b row");
    assert_eq!(got_b.view_count, 1);
    assert_eq!(
        user_profile_view_get(&db, "usr_a")
            .unwrap()
            .expect("usr_a row"),
        second
    );

    assert!(store
        .user_profile_view_record("  ".into())
        .unwrap()
        .is_none());
    assert!(store.user_profile_view_get("  ".into()).unwrap().is_none());
}
