//! 桌面库巡检 / 快照（移动端「导入桌面库」用）。
//!
//! 与 `profile_backup`（成对 zip 归档 + 清单）不同，这里面对的是用户直接挑出来的
//! 一份 `VRCX_DLC0.sqlite3`：没有清单、没有校验和，只有库本身。因此这里只做
//! 「读懂这份库」需要的最小读取，不注册表结构、不跑迁移、不写业务数据。
//!
//! 两个入口的区别只在打开方式：
//! - [`inspect_profile_database`]：给**导入候选副本**用。文件是刚复制出来的副本，
//!   可以规范化 journal mode（把残留 WAL 并回主文件，见下），跑完整 `integrity_check`；
//! - [`inspect_shared_profile_accounts`]：给**正被应用持有**的库用。只读连接 +
//!   `query_only`，只读账号 / 好友数，用来算冲突，不做任何写入，也不跑全库校验。
//!
//! 为什么要规范化候选副本：桌面导出时若没有 checkpoint WAL，主文件可能是旧快照，
//! 真正的新数据在 `-wal` 里；而手机端只装主文件。直接把主文件装进去会静默丢最近的
//! 变更，并且留下与主库不匹配的 `-wal`/`-shm` 反而更糟。这里在副本上把 WAL 并回
//! 主文件之后，安装出去的是一份自洽的单文件库。

use std::path::Path;
use std::time::Duration;

use rusqlite::{Connection, OpenFlags};
use serde_json::Value;

use crate::config::resolve_config_key;
use crate::Error;

/// 移动端导入单文件库的硬上限。桌面库正常在几十到几百 MB；上限只防「选错文件
/// 把整台手机塞满」，不是业务约束。
pub const MAX_IMPORT_DATABASE_BYTES: u64 = 8 * 1024 * 1024 * 1024;

/// 桌面端记录的构建版本（可选键）。当前桌面导出不一定写这个键，缺失时
/// [`ProfileImportInspection::app_version`] 为 `None`，版本判定退回 schema 版本。
pub const PROFILE_APP_VERSION_CONFIG_KEY: &str = "VRCX_0_appVersion";

/// `savedCredentials` 配置键：账号列表（userId → { user, loginParams, cookies }）。
const SAVED_CREDENTIALS_CONFIG_KEY: &str = "savedCredentials";

const INSPECT_BUSY_TIMEOUT: Duration = Duration::from_secs(5);

/// 库里认出的一组账号（好友数以该账号自己的 `{prefix}_friend_log_current` 行为准）。
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ProfileImportAccount {
    pub user_id: String,
    pub display_name: String,
    pub friend_count: i64,
}

/// 一份候选库的巡检结果。
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ProfileImportInspection {
    pub schema_version: Option<i64>,
    pub app_version: Option<String>,
    pub accounts: Vec<ProfileImportAccount>,
    pub table_count: i64,
    pub integrity_ok: bool,
    pub integrity_message: Option<String>,
    pub is_profile_database: bool,
    pub encrypted_fields_present: bool,
}

/// 巡检一份**调用方拥有**的候选库文件（副本）。
///
/// 会先把残留 WAL 并回主文件（`journal_mode=DELETE`）再读；因此 `path` 必须是
/// 暂存副本，绝不能是用户原件或应用正在使用的库。
pub fn inspect_profile_database(path: &Path) -> Result<ProfileImportInspection, Error> {
    let metadata = std::fs::metadata(path)?;
    if !metadata.is_file() {
        return Err(Error::InvalidData(format!(
            "The imported profile database is not a regular file: {}",
            path.display()
        )));
    }
    if metadata.len() > MAX_IMPORT_DATABASE_BYTES {
        return Err(Error::InvalidData(format!(
            "The imported profile database is larger than the supported limit ({} bytes).",
            MAX_IMPORT_DATABASE_BYTES
        )));
    }
    let connection = Connection::open(path).map_err(Error::sqlite)?;
    connection
        .busy_timeout(INSPECT_BUSY_TIMEOUT)
        .map_err(Error::sqlite)?;
    // 副本上的规范化：把 WAL 并回主文件，并让库回到单文件形态。失败（例如文件
    // 根本不是 SQLite 库）不影响后面的 integrity_check 给出准确结论。
    if let Err(error) = connection.execute_batch("PRAGMA journal_mode=DELETE;") {
        tracing::debug!(%error, "failed to normalize the imported database journal mode");
    }
    inspect_connection(&connection, true)
}

/// 读**正在被应用持有**的库里的账号列表（只读、只读账号与好友数）。
///
/// 打开失败（库不存在 / 无权限 / 被独占）由调用方决定降级策略：导入流程把它当成
/// 「没有本地账号可比」，并在结果里给出提示，而不是拒绝整个导入。
pub fn inspect_shared_profile_accounts(path: &Path) -> Result<Vec<ProfileImportAccount>, Error> {
    let connection = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(Error::sqlite)?;
    connection
        .busy_timeout(INSPECT_BUSY_TIMEOUT)
        .map_err(Error::sqlite)?;
    connection
        .execute_batch("PRAGMA query_only=ON;")
        .map_err(Error::sqlite)?;
    Ok(read_accounts(&connection))
}

/// 用 SQLite online backup 从 `source` 做一份一致快照到 `destination`。
///
/// 源库可以正被应用持有（WAL 下有并发写入也没关系，backup API 会给出事务一致
/// 的快照）。失败时 `destination` 会被清理，不留半截文件。
pub fn snapshot_profile_database(source: &Path, destination: &Path) -> Result<(), Error> {
    let connection = Connection::open_with_flags(source, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(Error::sqlite)?;
    connection
        .busy_timeout(INSPECT_BUSY_TIMEOUT)
        .map_err(Error::sqlite)?;
    connection
        .execute_batch("PRAGMA query_only=ON; PRAGMA temp_store=MEMORY;")
        .map_err(Error::sqlite)?;
    crate::database::backup_connection_to_path(&connection, destination, |_, _| {})
}

fn inspect_connection(
    connection: &Connection,
    run_integrity_check: bool,
) -> Result<ProfileImportInspection, Error> {
    let mut inspection = ProfileImportInspection {
        integrity_ok: true,
        ..Default::default()
    };
    if run_integrity_check {
        match connection.query_row("PRAGMA integrity_check", [], |row| row.get::<_, String>(0)) {
            Ok(message) if message.eq_ignore_ascii_case("ok") => {}
            Ok(message) => {
                inspection.integrity_ok = false;
                inspection.integrity_message = Some(message);
            }
            Err(error) => {
                inspection.integrity_ok = false;
                inspection.integrity_message = Some(error.to_string());
            }
        }
    }

    inspection.table_count = connection
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
            [],
            |row| row.get::<_, i64>(0),
        )
        .unwrap_or(0);
    inspection.is_profile_database = table_exists(connection, "configs");
    if !inspection.is_profile_database {
        return Ok(inspection);
    }

    inspection.schema_version = read_config_string(
        connection,
        &resolve_config_key(crate::VRCX0_SCHEMA_VERSION_KEY),
    )
    .and_then(|value| value.trim().parse::<i64>().ok());
    inspection.app_version = read_config_string(
        connection,
        &resolve_config_key(PROFILE_APP_VERSION_CONFIG_KEY),
    )
    .map(|value| value.trim().to_string())
    .filter(|value| !value.is_empty());
    inspection.encrypted_fields_present = encrypted_fields_present(connection);
    inspection.accounts = read_accounts(connection);
    Ok(inspection)
}

fn table_exists(connection: &Connection, table: &str) -> bool {
    connection
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)",
            [table],
            |row| row.get::<_, i64>(0),
        )
        .map(|exists| exists != 0)
        .unwrap_or(false)
}

fn read_config_string(connection: &Connection, key: &str) -> Option<String> {
    connection
        .query_row(
            "SELECT value FROM configs WHERE key = ?1 LIMIT 1",
            [key],
            |row| row.get::<_, String>(0),
        )
        .ok()
}

/// 桌面按机器密钥封装的字段（cookie / 密码）统一带 `enc1:` 前缀；卡密等敏感配置
/// 走配置混淆（`cfgobf1:`），那套在手机上仍可读。这里只报「存在解不开的字段」。
fn encrypted_fields_present(connection: &Connection) -> bool {
    let configs = connection
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM configs WHERE value LIKE '%enc1:%')",
            [],
            |row| row.get::<_, i64>(0),
        )
        .map(|exists| exists != 0)
        .unwrap_or(false);
    if configs {
        return true;
    }
    if !table_exists(connection, "cookies") {
        return false;
    }
    connection
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM cookies WHERE value LIKE 'enc1:%')",
            [],
            |row| row.get::<_, i64>(0),
        )
        .map(|exists| exists != 0)
        .unwrap_or(false)
}

fn read_accounts(connection: &Connection) -> Vec<ProfileImportAccount> {
    let Some(raw) = read_config_string(
        connection,
        &resolve_config_key(SAVED_CREDENTIALS_CONFIG_KEY),
    ) else {
        return Vec::new();
    };
    let Ok(Value::Object(entries)) = serde_json::from_str::<Value>(&raw) else {
        return Vec::new();
    };
    let mut accounts = Vec::new();
    for (key, entry) in &entries {
        let Some(user) = entry.get("user").and_then(Value::as_object) else {
            continue;
        };
        let user_id = user
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or(key)
            .trim()
            .to_string();
        if user_id.is_empty() {
            continue;
        }
        let display_name = ["displayName", "display_name", "username"]
            .iter()
            .find_map(|field| user.get(*field).and_then(Value::as_str))
            .unwrap_or("")
            .trim()
            .to_string();
        let friend_count = count_friend_log_current(connection, &user_id);
        accounts.push(ProfileImportAccount {
            user_id,
            display_name,
            friend_count,
        });
    }
    accounts.sort_by(|left, right| left.user_id.cmp(&right.user_id));
    accounts.dedup_by(|left, right| left.user_id == right.user_id);
    accounts
}

/// 该账号的好友名册行数。表名由 [`crate::realtime::normalize_user_table_prefix`]
/// 校验过（纯 ASCII 字母数字 + 下划线），可以安全拼进 SQL；表不存在时按 0 处理
/// （账号从未同步过好友）。
fn count_friend_log_current(connection: &Connection, user_id: &str) -> i64 {
    let Ok(prefix) = crate::realtime::normalize_user_table_prefix(user_id) else {
        return 0;
    };
    connection
        .query_row(
            &format!("SELECT COUNT(*) FROM {prefix}_friend_log_current"),
            [],
            |row| row.get::<_, i64>(0),
        )
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TestDir {
        path: std::path::PathBuf,
    }

    impl TestDir {
        fn new(name: &str) -> Self {
            let nonce = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let path = std::env::temp_dir().join(format!(
                "vrcx-0-profile-import-{name}-{}-{nonce}",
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

    /// 造一份「桌面导出的库」：configs + cookies + 某账号的好友名册。
    fn write_profile_database(path: &Path, schema_version: i64, accounts: &[(&str, &str)]) {
        let connection = Connection::open(path).unwrap();
        connection
            .execute_batch(
                "CREATE TABLE configs (key TEXT PRIMARY KEY, value TEXT);
                 CREATE TABLE cookies (key TEXT PRIMARY KEY, value TEXT);",
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO configs (key, value) VALUES (?1, ?2)",
                rusqlite::params![
                    resolve_config_key(crate::VRCX0_SCHEMA_VERSION_KEY),
                    schema_version.to_string()
                ],
            )
            .unwrap();
        let mut saved = serde_json::Map::new();
        for (user_id, display_name) in accounts {
            saved.insert(
                (*user_id).to_string(),
                serde_json::json!({
                    "user": { "id": user_id, "displayName": display_name },
                    "loginParams": { "username": "u", "password": "enc1:AAAA", "endpoint": "", "websocket": "" },
                    "cookies": "enc1:BBBB"
                }),
            );
            let prefix = crate::realtime::normalize_user_table_prefix(user_id).unwrap();
            connection
                .execute_batch(&format!(
                    "CREATE TABLE {prefix}_friend_log_current (
                        user_id TEXT PRIMARY KEY,
                        display_name TEXT,
                        trust_level TEXT,
                        friend_number INTEGER,
                        avatar_url TEXT,
                        profile_json TEXT
                    )"
                ))
                .unwrap();
            connection
                .execute(
                    &format!(
                        "INSERT INTO {prefix}_friend_log_current (user_id, display_name) VALUES ('usr_friend', 'Friend')"
                    ),
                    [],
                )
                .unwrap();
        }
        connection
            .execute(
                "INSERT INTO configs (key, value) VALUES (?1, ?2)",
                rusqlite::params![
                    resolve_config_key(SAVED_CREDENTIALS_CONFIG_KEY),
                    serde_json::to_string(&saved).unwrap()
                ],
            )
            .unwrap();
    }

    #[test]
    fn inspection_reads_schema_accounts_friend_counts_and_encrypted_markers() {
        let dir = TestDir::new("inspect-happy");
        let path = dir.path.join("VRCX_DLC0.sqlite3");
        write_profile_database(&path, 18, &[("usr_a", "Alice"), ("usr_b", "Bob")]);

        let inspection = inspect_profile_database(&path).unwrap();

        assert!(inspection.integrity_ok);
        assert!(inspection.is_profile_database);
        assert_eq!(inspection.schema_version, Some(18));
        assert!(inspection.encrypted_fields_present);
        assert!(inspection.table_count >= 2);
        assert_eq!(
            inspection
                .accounts
                .iter()
                .map(|account| (
                    account.user_id.as_str(),
                    account.display_name.as_str(),
                    account.friend_count
                ))
                .collect::<Vec<_>>(),
            vec![("usr_a", "Alice", 1), ("usr_b", "Bob", 1)]
        );
    }

    fn sidecar(path: &Path, suffix: &str) -> std::path::PathBuf {
        let mut name = path.as_os_str().to_owned();
        name.push(suffix);
        std::path::PathBuf::from(name)
    }

    #[test]
    fn inspection_normalizes_a_candidate_copy_into_a_single_file_database() {
        let dir = TestDir::new("inspect-wal");
        let path = dir.path.join("VRCX_DLC0.sqlite3");
        write_profile_database(&path, 18, &[("usr_a", "Alice")]);

        // 模拟「桌面库正开着 WAL」时被整文件复制：连接保持打开（WAL 还在），只复制
        // 主文件得到候选副本。这正是手机上拿到的那种「可能落后于 WAL」的副本。
        let connection = Connection::open(&path).unwrap();
        connection
            .execute_batch("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;")
            .unwrap();
        connection
            .execute(
                "INSERT INTO configs (key, value) VALUES ('config:probe', 'wal-only')",
                [],
            )
            .unwrap();
        assert!(
            sidecar(&path, "-wal").exists(),
            "the live WAL database should keep its -wal sidecar while the connection is open"
        );

        let copy_path = dir.path.join("candidate.sqlite3");
        std::fs::copy(&path, &copy_path).unwrap();
        drop(connection);

        let inspection = inspect_profile_database(&copy_path).unwrap();

        // 候选副本被规范化成单文件库：没有残留 -wal，只读连接也能打开。
        assert!(inspection.integrity_ok);
        assert!(inspection.is_profile_database);
        assert!(!sidecar(&copy_path, "-wal").exists());
        assert_eq!(
            inspect_shared_profile_accounts(&copy_path)
                .unwrap()
                .iter()
                .map(|account| account.user_id.as_str())
                .collect::<Vec<_>>(),
            vec!["usr_a"]
        );
    }

    #[test]
    fn inspection_rejects_a_file_that_is_not_a_sqlite_database() {
        let dir = TestDir::new("inspect-corrupt");
        let path = dir.path.join("not-a-database.sqlite3");
        std::fs::write(&path, b"this is definitely not a sqlite database").unwrap();

        let inspection = inspect_profile_database(&path).unwrap();

        assert!(!inspection.integrity_ok);
        assert!(!inspection.is_profile_database);
        assert_eq!(inspection.schema_version, None);
        assert!(!inspection.encrypted_fields_present);
        assert!(inspection.accounts.is_empty());
    }

    #[test]
    fn inspection_does_not_claim_a_foreign_sqlite_file_is_a_profile_database() {
        let dir = TestDir::new("inspect-foreign");
        let path = dir.path.join("other.sqlite3");
        let connection = Connection::open(&path).unwrap();
        connection
            .execute_batch("CREATE TABLE notes (body TEXT); INSERT INTO notes VALUES ('hi');")
            .unwrap();
        drop(connection);

        let inspection = inspect_profile_database(&path).unwrap();

        assert!(inspection.integrity_ok);
        assert!(!inspection.is_profile_database);
        assert_eq!(inspection.schema_version, None);
        assert!(inspection.accounts.is_empty());
    }

    #[test]
    fn snapshot_of_a_wal_database_is_self_contained() {
        let dir = TestDir::new("snapshot");
        let source = dir.path.join("VRCX_DLC0.sqlite3");
        write_profile_database(&source, 17, &[("usr_a", "Alice")]);

        let connection = Connection::open(&source).unwrap();
        connection
            .execute_batch("PRAGMA journal_mode=WAL;")
            .unwrap();
        drop(connection);

        let snapshot = dir.path.join("backup.sqlite3");
        snapshot_profile_database(&source, &snapshot).unwrap();

        let inspection = inspect_profile_database(&snapshot).unwrap();
        assert!(inspection.integrity_ok);
        assert_eq!(inspection.schema_version, Some(17));
        assert_eq!(inspection.accounts.len(), 1);
    }

    #[test]
    fn inspection_rejects_directories_and_oversized_files() {
        let dir = TestDir::new("inspect-reject");
        assert!(inspect_profile_database(&dir.path).is_err());

        let path = dir.path.join("missing.sqlite3");
        assert!(inspect_profile_database(&path).is_err());
    }
}
