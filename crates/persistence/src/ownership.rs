use std::collections::HashMap;

use serde_json::Value;
pub(crate) use vrcx_0_core::OwnerId;

use crate::common::{normalize_text, row_i64, row_string, DbWriteTarget, ParamsBuilder};
use crate::database::DatabaseService;
use crate::Error;

pub(crate) const COL_OWNER_ID: &str = "owner_id";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub(crate) struct OwnerRowId(i64);

impl OwnerRowId {
    pub(crate) const UNASSIGNED: Self = Self(0);

    pub(crate) fn value(self) -> i64 {
        self.0
    }

    pub(crate) fn from_value(value: i64) -> Self {
        Self(value)
    }
}

impl From<OwnerRowId> for Value {
    fn from(owner_id: OwnerRowId) -> Self {
        Value::from(owner_id.value())
    }
}

pub(crate) fn ensure_owner_table(db: &DatabaseService) -> Result<(), Error> {
    ensure_owner_table_on(db)
}

pub(crate) fn ensure_owner_table_on(target: &impl DbWriteTarget) -> Result<(), Error> {
    target.execute_non_query(
        "CREATE TABLE IF NOT EXISTS owners (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL UNIQUE)",
        &Default::default(),
    )?;
    Ok(())
}

pub(crate) fn owner_id_get(
    db: &DatabaseService,
    owner_user_id: &OwnerId,
) -> Result<Option<OwnerRowId>, Error> {
    owner_row_id_lookup(db, &normalize_text(owner_user_id.as_str()))
}

pub(crate) fn owner_id_get_or_insert(
    db: &DatabaseService,
    owner_user_id: &OwnerId,
) -> Result<OwnerRowId, Error> {
    let owner_user_id = normalize_text(owner_user_id.as_str());
    if owner_user_id.is_empty() {
        return Ok(OwnerRowId::UNASSIGNED);
    }
    ensure_owner_table(db)?;
    db.execute_non_query(
        "INSERT OR IGNORE INTO owners (user_id) VALUES (@user_id)",
        &ParamsBuilder::new()
            .set("user_id", owner_user_id.clone())
            .build(),
    )?;
    owner_row_id_lookup(db, &owner_user_id)?.ok_or_else(|| {
        Error::Database("Owner dictionary row was not available after insertion.".into())
    })
}

pub(crate) fn owner_id_for_filter(
    db: &DatabaseService,
    owner_user_id: &OwnerId,
) -> Result<OwnerRowId, Error> {
    Ok(owner_id_get(db, owner_user_id)?.unwrap_or(OwnerRowId::UNASSIGNED))
}

/// 归一化并去重一组账号 user id（去空白、保序）。
pub(crate) fn normalized_owner_user_ids(owner_user_ids: &[OwnerId]) -> Vec<String> {
    let mut normalized = Vec::with_capacity(owner_user_ids.len());
    for owner_user_id in owner_user_ids {
        let owner_user_id = normalize_text(owner_user_id.as_str());
        if owner_user_id.is_empty() || normalized.contains(&owner_user_id) {
            continue;
        }
        normalized.push(owner_user_id);
    }
    normalized
}

/// 跨账号查询全局 `gamelog_*` 表时的 owner 过滤子句。
///
/// 全局日志表用 `owner_id` 列区分账号，多账号聚合时把每个账号的 owner
/// 字典 id 同时放进 `IN` 列表，而不是各账号分别跑一遍再合并；`0` 是旧库
/// 未归属的历史行，所有账号都可见（与单账号语义一致）。
pub(crate) struct OwnerIdFilter {
    clause: String,
    row_ids: Vec<OwnerRowId>,
}

impl OwnerIdFilter {
    /// 形如 `owner_id IN (0, @owner_scope_0, @owner_scope_1)` 的 SQL 片段。
    pub(crate) fn clause(&self) -> &str {
        &self.clause
    }

    /// 供 `ParamsBuilder` 风格查询使用的参数。
    pub(crate) fn params(&self) -> ParamsBuilder {
        let mut builder = ParamsBuilder::new();
        for (index, row_id) in self.row_ids.iter().enumerate() {
            builder = builder.set(&format!("owner_scope_{index}"), *row_id);
        }
        builder
    }

    /// 供 `HashMap<String, Value>` 风格查询使用的参数。
    pub(crate) fn param_map(&self) -> HashMap<String, Value> {
        let mut params = HashMap::with_capacity(self.row_ids.len());
        for (index, row_id) in self.row_ids.iter().enumerate() {
            params.insert(format!("@owner_scope_{index}"), Value::from(*row_id));
        }
        params
    }
}

/// 构造多账号 owner 过滤；空列表退化为只看 `owner_id = 0` 的历史行。
pub(crate) fn owner_id_filter(
    db: &DatabaseService,
    owner_user_ids: &[OwnerId],
) -> Result<OwnerIdFilter, Error> {
    let normalized = normalized_owner_user_ids(owner_user_ids);
    let mut row_ids = Vec::with_capacity(normalized.len());
    for owner_user_id in &normalized {
        row_ids.push(owner_id_for_filter(
            db,
            &OwnerId::new(owner_user_id.clone()),
        )?);
    }
    let clause = if row_ids.is_empty() {
        "owner_id IN (0)".to_string()
    } else {
        let placeholders = (0..row_ids.len())
            .map(|index| format!("@owner_scope_{index}"))
            .collect::<Vec<_>>()
            .join(", ");
        format!("owner_id IN (0, {placeholders})")
    };
    Ok(OwnerIdFilter { clause, row_ids })
}

/// 批量把 owner 字典 id 反查成 user_id（`owners` 表不存在时返回空映射）。
///
/// 多账号聚合的行需要回填来源账号时使用：行里只带 `owner_id`（字典行 id），
/// 展示层要的是 `usr_…`。`owner_id = 0` 的历史行没有归属账号，不参与映射。
pub(crate) fn owner_user_ids_by_row_id(
    db: &DatabaseService,
    row_ids: &[i64],
) -> Result<HashMap<i64, String>, Error> {
    let mut distinct = row_ids
        .iter()
        .copied()
        .filter(|row_id| *row_id > 0)
        .collect::<Vec<_>>();
    distinct.sort_unstable();
    distinct.dedup();
    if distinct.is_empty() || !owner_table_exists(db)? {
        return Ok(HashMap::new());
    }
    let mut params = ParamsBuilder::new();
    let mut placeholders = Vec::with_capacity(distinct.len());
    for (index, row_id) in distinct.iter().enumerate() {
        let name = format!("owner_row_id_{index}");
        params = params.set(&name, *row_id);
        placeholders.push(format!("@{name}"));
    }
    Ok(db
        .execute(
            &format!(
                "SELECT id, user_id FROM owners WHERE id IN ({})",
                placeholders.join(", ")
            ),
            &params.build(),
        )?
        .into_iter()
        .map(|row| (row_i64(&row, 0), row_string(&row, 1)))
        .collect())
}

fn owner_row_id_lookup(
    db: &DatabaseService,
    normalized_owner_user_id: &str,
) -> Result<Option<OwnerRowId>, Error> {
    if normalized_owner_user_id.is_empty() {
        return Ok(None);
    }
    if !owner_table_exists(db)? {
        return Ok(None);
    }
    Ok(db
        .execute(
            "SELECT id FROM owners WHERE user_id = @user_id LIMIT 1",
            &ParamsBuilder::new()
                .set("user_id", normalized_owner_user_id)
                .build(),
        )?
        .first()
        .map(|row| OwnerRowId(row_i64(row, 0))))
}

fn owner_table_exists(db: &DatabaseService) -> Result<bool, Error> {
    Ok(!db
        .execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'owners' LIMIT 1",
            &Default::default(),
        )?
        .is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_db(name: &str) -> DatabaseService {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "vrcx-0-owner-{name}-{}-{nonce}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        DatabaseService::new(&dir.join("VRCX_DLC0.sqlite3")).unwrap()
    }

    #[test]
    fn owner_dictionary_is_idempotent_and_read_does_not_insert() {
        let db = test_db("dictionary");

        let missing = OwnerId::new("usr_missing");
        assert_eq!(owner_id_get(&db, &missing).unwrap(), None);
        assert!(!owner_table_exists(&db).unwrap());
        let first = owner_id_get_or_insert(&db, &OwnerId::new(" usr_owner ")).unwrap();
        let second = owner_id_get_or_insert(&db, &OwnerId::new("usr_owner")).unwrap();

        assert!(first > OwnerRowId::UNASSIGNED);
        assert_eq!(first, second);
        assert_eq!(owner_id_get(&db, &missing).unwrap(), None);
        let rows = db
            .execute(
                "SELECT user_id FROM owners ORDER BY id",
                &Default::default(),
            )
            .unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0][0].as_str(), Some("usr_owner"));
    }
}
