use std::collections::HashMap;
use std::path::{Path, PathBuf};

use rusqlite::types::{Value as SqlValue, ValueRef};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
pub use vrcx_0_contracts::{
    LegacyVrcxDiscovery, LegacyVrcxMigrationState, LegacyVrcxMigrationStatus, LegacyVrcxSource,
};

use crate::Error;

// Highest upstream VRCX schema generation VRCX-0 knows how to import directly.
// This is intentionally separate from VRCX-0's own schema generation (see
// `VRCX0_SCHEMA_VERSION`): the two version spaces must never be compared.
//
// 19 = VRCX_DLC fork 的自增迁移（2026-12-09 本机实证：config:vrcx_databaseversion=19）。
// 与上游 18 的差异全部为**加列/加表**（feed_gps/feed_online_offline/gamelog_location
// 加 group_name、friend_log 加 friend_number 等，见 VRCX-src tableAlter.js）——
// 导入按表名+显式列清单取数，额外列自动忽略，故提升上限安全。
pub const MAX_IMPORTABLE_UPSTREAM_VERSION: i64 = 19;

pub fn discover_legacy_vrcx_migration(
    target_db: &Path,
    target_config: &Path,
) -> LegacyVrcxDiscovery {
    if target_db.exists() || target_config.exists() {
        return LegacyVrcxDiscovery::without_source(LegacyVrcxMigrationStatus::unavailable());
    }

    discover_supported_legacy_source()
}

pub fn discover_supported_legacy_source() -> LegacyVrcxDiscovery {
    match discover_legacy_source() {
        Ok(Some(source)) => match validate_legacy_source(&source) {
            Ok(()) => {
                let status = LegacyVrcxMigrationStatus::from_source(&source);
                LegacyVrcxDiscovery {
                    importable_source: Some(source),
                    status,
                }
            }
            Err(reason) => LegacyVrcxDiscovery::without_source(LegacyVrcxMigrationStatus::blocked(
                Some(&source),
                reason,
            )),
        },
        Ok(None) => LegacyVrcxDiscovery::without_source(LegacyVrcxMigrationStatus::unavailable()),
        Err(reason) => {
            LegacyVrcxDiscovery::without_source(LegacyVrcxMigrationStatus::blocked(None, reason))
        }
    }
}

pub fn validate_legacy_source(source: &LegacyVrcxSource) -> Result<(), String> {
    let version = read_legacy_database_version(&source.db_path)?;
    if version != source.version {
        return Err(format!(
            "Legacy VRCX database version changed from {} to {}.",
            source.version, version
        ));
    }

    if version > MAX_IMPORTABLE_UPSTREAM_VERSION {
        return import_from_upstream_version(version);
    }

    Ok(())
}

// Single extension point for upstream VRCX databases newer than
// `MAX_IMPORTABLE_UPSTREAM_VERSION`. Today every such version is rejected (the
// migration status carries `version` so the frontend can surface it). When a
// concrete future upstream schema is reverse-engineered, raise the ceiling and
// add its transform into the VRCX-0 layout to the upgrade path (see
// `DatabaseMaintenanceTask::ImportUpstreamPrintFavorites` for upstream 17).
fn import_from_upstream_version(version: i64) -> Result<(), String> {
    Err(format!(
        "Legacy VRCX database version {version} is newer than the highest importable version {MAX_IMPORTABLE_UPSTREAM_VERSION}; importing it is not supported yet."
    ))
}

fn discover_legacy_source() -> Result<Option<LegacyVrcxSource>, String> {
    for legacy_dir in legacy_vrcx_dirs() {
        let config_path = resolve_legacy_config_path(&legacy_dir);
        let Some(db_path) = resolve_legacy_database_path(&legacy_dir, config_path.as_deref())
        else {
            continue;
        };
        let version = read_legacy_database_version(&db_path)?;
        return Ok(Some(LegacyVrcxSource {
            db_path,
            config_path,
            version,
        }));
    }

    Ok(None)
}

fn legacy_vrcx_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();

    #[cfg(target_os = "windows")]
    {
        if let Some(path) = std::env::var_os("APPDATA").map(PathBuf::from) {
            dirs.push(path.join("VRCX"));
        }
        if let Some(path) = dirs::config_dir() {
            dirs.push(path.join("VRCX"));
        }
    }

    #[cfg(target_os = "linux")]
    {
        if let Some(path) = std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from) {
            dirs.push(path.join("VRCX"));
        } else if let Some(home) = home_dir() {
            dirs.push(home.join(".config").join("VRCX"));
        }

        if let Some(home) = home_dir() {
            let user_name = std::env::var_os("USER").or_else(|| std::env::var_os("USERNAME"));
            if let Some(user_name) = user_name {
                dirs.push(
                    home.join(".local")
                        .join("share")
                        .join("vrcx")
                        .join("drive_c")
                        .join("users")
                        .join(PathBuf::from(user_name))
                        .join("AppData")
                        .join("Roaming")
                        .join("VRCX"),
                );
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        if let Some(home) = home_dir() {
            dirs.push(
                home.join("Library")
                    .join("Application Support")
                    .join("VRCX"),
            );
        }
    }

    #[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
    {
        if let Some(path) = dirs::config_dir() {
            dirs.push(path.join("VRCX"));
        }
    }

    dedupe_paths(dirs)
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .or_else(dirs::home_dir)
}

fn dedupe_paths(paths: Vec<PathBuf>) -> Vec<PathBuf> {
    let mut seen = Vec::<PathBuf>::new();
    for path in paths {
        if !seen.iter().any(|item| item == &path) {
            seen.push(path);
        }
    }
    seen
}

fn resolve_legacy_config_path(legacy_dir: &Path) -> Option<PathBuf> {
    let json_path = legacy_dir.join("VRCX.json");
    if json_path.exists() {
        return Some(json_path);
    }

    let extensionless_path = legacy_dir.join("VRCX");
    extensionless_path.exists().then_some(extensionless_path)
}

fn resolve_legacy_database_path(legacy_dir: &Path, config_path: Option<&Path>) -> Option<PathBuf> {
    if let Some(config_path) = config_path {
        if let Some(config_db) = legacy_database_location(config_path).filter(|path| path.exists())
        {
            return Some(config_db);
        }
    }

    let default_db = legacy_dir.join("VRCX.sqlite3");
    default_db.exists().then_some(default_db)
}

fn legacy_database_location(config_path: &Path) -> Option<PathBuf> {
    let content = std::fs::read_to_string(config_path).ok()?;
    let data: HashMap<String, String> = serde_json::from_str(&content).ok()?;
    data.get("VRCX_DatabaseLocation")
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
}

fn read_legacy_database_version(db_path: &Path) -> Result<i64, String> {
    let conn = Connection::open_with_flags(db_path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| format!("Failed to open legacy VRCX database: {e}"))?;

    let has_configs: i64 = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'configs')",
            [],
            |row| row.get(0),
        )
        .map_err(|e| format!("Failed to inspect legacy VRCX database: {e}"))?;

    if has_configs == 0 {
        return Err("Legacy VRCX database does not contain a configs table.".to_string());
    }

    let value: Option<String> = conn
        .query_row(
            "SELECT value FROM configs WHERE key = 'config:vrcx_databaseversion' LIMIT 1",
            [],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| format!("Failed to read legacy VRCX database version: {e}"))?;

    let Some(value) = value else {
        return Ok(0);
    };

    value
        .trim()
        .parse::<i64>()
        .map_err(|_| format!("Legacy VRCX database version value is invalid: {value}."))
}

/// 老版 VRCX 名册里的一行序号（`friend_number` 为 `None` 表示空 / ≤0 / 非整数）。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LegacyFriendNumberEntry {
    pub user_id: String,
    pub friend_number: Option<i64>,
}

/// 从老版 VRCX 数据库只读读到的一个账号的名册序号与配置计数器。
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct LegacyFriendNumberRoster {
    pub entries: Vec<LegacyFriendNumberEntry>,
    pub counter: i64,
}

/// 老版 VRCX 用户序号来源的发现结果（只读恢复用，不影响导入状态机）。
#[derive(Clone, Debug)]
pub struct LegacyFriendNumberSource {
    pub available: bool,
    pub reason: Option<String>,
    pub db_path: Option<PathBuf>,
    pub source: Option<LegacyVrcxSource>,
}

/// 发现可用的老版 VRCX 数据库（版本校验 / 自定义数据库路径沿用导入发现逻辑）。
pub fn discover_legacy_friend_number_source() -> LegacyFriendNumberSource {
    let discovery = discover_supported_legacy_source();
    if let Some(source) = discovery.importable_source {
        let db_path = Some(source.db_path.clone());
        return LegacyFriendNumberSource {
            available: true,
            reason: None,
            db_path,
            source: Some(source),
        };
    }
    let db_path = discovery.status.db_path.map(PathBuf::from);
    let reason = if discovery.status.state == LegacyVrcxMigrationState::NotFound {
        "未找到老版 VRCX 数据库".to_string()
    } else {
        map_legacy_unavailable_reason(discovery.status.reason.as_deref().unwrap_or_default())
    };
    LegacyFriendNumberSource {
        available: false,
        reason: Some(reason),
        db_path,
        source: None,
    }
}

/// 用显式路径构造同一个发现结果（单测 / 显式来源）。
pub(crate) fn legacy_friend_number_source_from_path(db_path: &Path) -> LegacyFriendNumberSource {
    if !db_path.is_file() {
        return LegacyFriendNumberSource {
            available: false,
            reason: Some("未找到老版 VRCX 数据库".to_string()),
            db_path: None,
            source: None,
        };
    }
    let display_path = Some(db_path.to_path_buf());
    let version = match read_legacy_database_version(db_path) {
        Ok(version) => version,
        Err(error) => {
            return LegacyFriendNumberSource {
                available: false,
                reason: Some(map_legacy_unavailable_reason(&error)),
                db_path: display_path,
                source: None,
            };
        }
    };
    let source = LegacyVrcxSource {
        db_path: db_path.to_path_buf(),
        config_path: None,
        version,
    };
    match validate_legacy_source(&source) {
        Ok(()) => LegacyFriendNumberSource {
            available: true,
            reason: None,
            db_path: display_path,
            source: Some(source),
        },
        Err(error) => LegacyFriendNumberSource {
            available: false,
            reason: Some(map_legacy_unavailable_reason(&error)),
            db_path: display_path,
            source: None,
        },
    }
}

fn map_legacy_unavailable_reason(raw: &str) -> String {
    let lower = raw.to_ascii_lowercase();
    if lower.contains("version") {
        "老版 VRCX 数据库版本不兼容".to_string()
    } else if lower.trim().is_empty() {
        "老版 VRCX 数据库不可用".to_string()
    } else {
        "读取老版 VRCX 数据库失败".to_string()
    }
}

/// 只读打开老版 VRCX 数据库，读取指定账号 `{prefix}_friend_log_current` 的序号。
///
/// - 表不存在（账号从未用过老版 VRCX）返回 `Ok(None)`；
/// - 打开 / 读取失败返回 `Err`；
/// - `friend_number` 为空 / ≤0 / 非整数的行保留在结果里，序号记为 `None`。
pub fn read_legacy_friend_number_roster(
    legacy_db_path: &Path,
    user_id: &str,
) -> Result<Option<LegacyFriendNumberRoster>, Error> {
    let normalized_user_id = user_id.trim();
    if normalized_user_id.is_empty() {
        return Err(Error::Database(
            "Legacy friend number restore requires an owner user id.".into(),
        ));
    }
    let user_prefix = crate::realtime::normalize_user_table_prefix(normalized_user_id)?;
    let connection = Connection::open_with_flags(legacy_db_path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|error| {
            Error::Database(format!("Failed to open legacy VRCX database: {error}"))
        })?;
    connection
        .busy_timeout(std::time::Duration::from_secs(5))
        .map_err(|error| {
            Error::Database(format!("Failed to configure legacy VRCX database: {error}"))
        })?;
    // 连接已经用 `SQLITE_OPEN_READ_ONLY` 打开，这里再设一层只读保护；设置失败就
    // 直接报错，绝不带病继续读（架构守卫也不允许把写错误丢掉）。
    connection
        .execute_batch("PRAGMA query_only=ON;")
        .map_err(|error| {
            Error::Database(format!("Failed to configure legacy VRCX database: {error}"))
        })?;

    let table_name = format!("{user_prefix}_friend_log_current");
    let table_exists: i64 = connection
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?1)",
            params![table_name],
            |row| row.get(0),
        )
        .map_err(|error| {
            Error::Database(format!("Failed to inspect legacy VRCX database: {error}"))
        })?;
    if table_exists == 0 {
        return Ok(None);
    }

    let mut statement = connection
        .prepare(&format!("SELECT user_id, friend_number FROM {table_name}"))
        .map_err(legacy_sqlite_error)?;
    let mut statement_rows = statement.query([]).map_err(legacy_sqlite_error)?;
    let mut entries = Vec::new();
    while let Some(row) = statement_rows.next().map_err(legacy_sqlite_error)? {
        let user_id_ref = row.get_ref(0).map_err(legacy_sqlite_error)?;
        let entry_user_id = legacy_user_id(user_id_ref);
        if entry_user_id.is_empty() {
            continue;
        }
        let number_ref = row.get_ref(1).map_err(legacy_sqlite_error)?;
        entries.push(LegacyFriendNumberEntry {
            user_id: entry_user_id,
            friend_number: parse_legacy_friend_number(number_ref),
        });
    }
    let counter = read_legacy_friend_number_counter(&connection, normalized_user_id)?;
    Ok(Some(LegacyFriendNumberRoster { entries, counter }))
}

fn legacy_sqlite_error(error: rusqlite::Error) -> Error {
    Error::Database(format!("Failed to read legacy friend roster: {error}"))
}

fn legacy_user_id(value: ValueRef<'_>) -> String {
    match value {
        ValueRef::Text(bytes) => String::from_utf8_lossy(bytes).trim().to_string(),
        ValueRef::Integer(value) => value.to_string(),
        _ => String::new(),
    }
}

fn parse_legacy_friend_number(value: ValueRef<'_>) -> Option<i64> {
    match value {
        ValueRef::Integer(value) => (value > 0).then_some(value),
        ValueRef::Real(value) => {
            (value.is_finite() && value.fract() == 0.0 && value > 0.0 && value <= i64::MAX as f64)
                .then_some(value as i64)
        }
        ValueRef::Text(bytes) => String::from_utf8_lossy(bytes)
            .trim()
            .parse::<i64>()
            .ok()
            .filter(|value| *value > 0),
        ValueRef::Null | ValueRef::Blob(_) => None,
    }
}

fn read_legacy_friend_number_counter(connection: &Connection, user_id: &str) -> Result<i64, Error> {
    let has_configs: i64 = connection
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'configs')",
            [],
            |row| row.get(0),
        )
        .map_err(legacy_sqlite_error)?;
    if has_configs == 0 {
        return Ok(0);
    }
    let key = crate::config::resolve_config_key(&crate::config::friend_number_counter_key(user_id));
    let value: Option<SqlValue> = connection
        .query_row(
            "SELECT value FROM configs WHERE key = ?1 COLLATE NOCASE LIMIT 1",
            params![key],
            |row| row.get(0),
        )
        .optional()
        .map_err(legacy_sqlite_error)?;
    let raw = match value {
        Some(SqlValue::Text(text)) => text,
        Some(SqlValue::Integer(value)) => value.to_string(),
        _ => String::new(),
    };
    Ok(crate::config::parse_friend_number_counter(&raw))
}

#[cfg(test)]
mod validate_tests;
