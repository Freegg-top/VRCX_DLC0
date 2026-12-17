use std::path::PathBuf;
use std::sync::Arc;

use vrcx_0_outbound_adapters::LocalDataStore;
use vrcx_0_persistence::user_bio_history::record_user_bio_change;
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
            "vrcx-0-user-bio-history-adapter-{name}-{}-{nonce}",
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
fn adapter_reads_user_bio_history_list_and_count() {
    let dir = TestDir::new("list-count");
    let db = Arc::new(DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3")).unwrap());
    record_user_bio_change(&db, "usr_a", "first");
    record_user_bio_change(&db, "usr_a", "second");
    record_user_bio_change(&db, "usr_b", "other");

    let store = LocalDataStore::new(Arc::clone(&db));

    let rows = store
        .user_bio_history_list("usr_a".into(), Some(50))
        .unwrap();
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].value, "second");
    assert_eq!(rows[0].previous_value, "first");
    assert!(rows[0].previous_known);
    assert_eq!(rows[1].value, "first");
    assert_eq!(rows[1].previous_value, "");
    assert!(!rows[1].previous_known);
    assert!(rows[0].id > rows[1].id);

    let limited = store
        .user_bio_history_list("usr_a".into(), Some(1))
        .unwrap();
    assert_eq!(limited.len(), 1);
    assert_eq!(limited[0].value, "second");

    assert_eq!(
        store
            .user_bio_history_list("usr_a".into(), None)
            .unwrap()
            .len(),
        2
    );
    assert_eq!(store.user_bio_history_count("usr_a".into()).unwrap(), 2);
    assert_eq!(store.user_bio_history_count("usr_b".into()).unwrap(), 1);
    assert_eq!(
        store.user_bio_history_count("usr_missing".into()).unwrap(),
        0
    );
    assert!(store
        .user_bio_history_list("  ".into(), Some(50))
        .unwrap()
        .is_empty());
    assert_eq!(store.user_bio_history_count("  ".into()).unwrap(), 0);
}
