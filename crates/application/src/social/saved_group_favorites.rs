use std::sync::Arc;
use vrcx_0_application_core::{Error, Result, RuntimeAuthScope};
use vrcx_0_contracts::{
    SavedGroupCollectionCreateInput, SavedGroupCollectionDeleteInput, SavedGroupFavoriteAddInput,
    SavedGroupFavoriteRemoveInput, SavedGroupFavoritesSnapshot,
};
use vrcx_0_core::{vrchat_ids::is_group_id, OwnerId};

/// 无登录账号时的机器级 owner（VRCX 群组收藏是本地功能，不区分账号）。
///
/// 不能直接用空 user id：持久层把空 / 未知 owner 映射成 owner 字典行 0，
/// 而 `snapshot` 对 `owner_id = 0` 直接返回空快照（0 是旧库未归属行的保留
/// 值），写进去的集合会永远读不回来。这里用一个不可能与真实 `usr_…`
/// 冲突的固定哨兵 user id，让 owner 字典分配真实的 owner_id；不涉及表结构
/// 变更。有账号登录时仍沿用该账号的 owner 分表（保持现状）。
pub const MACHINE_OWNER_USER_ID: &str = "local";

pub trait SavedGroupFavoritesPort: Send + Sync {
    fn snapshot(&self, owner: &OwnerId) -> Result<SavedGroupFavoritesSnapshot>;
    fn create_collection(&self, owner: &OwnerId, collection_id: &str, name: &str) -> Result<i64>;
    fn delete_collection(&self, owner: &OwnerId, collection_id: &str) -> Result<i64>;
    fn add_group(&self, owner: &OwnerId, collection_id: &str, group_id: &str) -> Result<i64>;
    fn remove_group(&self, owner: &OwnerId, group_id: &str) -> Result<i64>;
    fn favorites_changed(&self);
}

#[derive(Clone)]
pub struct SavedGroupFavoritesRuntime {
    port: Arc<dyn SavedGroupFavoritesPort>,
    auth_scope: RuntimeAuthScope,
}

impl SavedGroupFavoritesRuntime {
    pub fn new(port: Arc<dyn SavedGroupFavoritesPort>, auth_scope: RuntimeAuthScope) -> Self {
        Self { port, auth_scope }
    }

    /// 当前读写落在哪个 owner 分表。
    ///
    /// - 有活跃会话 → 该账号（保持现状）；
    /// - 没有任何账号登录 → 机器级哨兵 owner，保证群组收藏仍可读写。
    fn owner(&self) -> OwnerId {
        let scope = self.auth_scope.snapshot();
        if scope.active && !scope.current_user_id.trim().is_empty() {
            return OwnerId::new(scope.current_user_id);
        }
        OwnerId::new(MACHINE_OWNER_USER_ID)
    }

    pub fn snapshot(&self) -> Result<SavedGroupFavoritesSnapshot> {
        self.port.snapshot(&self.owner())
    }

    pub fn create_collection(&self, input: SavedGroupCollectionCreateInput) -> Result<i64> {
        let name = input.name.trim();
        if name.is_empty() {
            return Err(Error::Custom(
                "Saved group collection name is required.".into(),
            ));
        }
        let affected =
            self.port
                .create_collection(&self.owner(), &uuid::Uuid::new_v4().to_string(), name)?;
        self.port.favorites_changed();
        Ok(affected)
    }

    pub fn delete_collection(&self, input: SavedGroupCollectionDeleteInput) -> Result<i64> {
        let affected = self
            .port
            .delete_collection(&self.owner(), &input.collection_id)?;
        self.port.favorites_changed();
        Ok(affected)
    }

    pub fn add_group(&self, input: SavedGroupFavoriteAddInput) -> Result<i64> {
        if !is_group_id(input.group_id.trim()) {
            return Err(Error::Custom(
                "Saved group favorite requires a canonical group ID.".into(),
            ));
        }
        let affected = self
            .port
            .add_group(&self.owner(), &input.collection_id, &input.group_id)?;
        self.port.favorites_changed();
        Ok(affected)
    }

    pub fn remove_group(&self, input: SavedGroupFavoriteRemoveInput) -> Result<i64> {
        if !is_group_id(input.group_id.trim()) {
            return Err(Error::Custom(
                "Saved group favorite requires a canonical group ID.".into(),
            ));
        }
        let affected = self.port.remove_group(&self.owner(), &input.group_id)?;
        self.port.favorites_changed();
        Ok(affected)
    }
}

#[cfg(test)]
mod tests;
