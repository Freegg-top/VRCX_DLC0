use futures_util::future::BoxFuture;

use std::sync::Arc;

use serde_json::{json, Value};
use vrcx_0_application::collections::{
    SharedCollectionImportActions, SharedCollectionImportActionsFactory, WorldCollectionFuture,
    WorldCollectionRemote, WorldCollectionRemoteError, WorldCollectionStore, WorldMemo,
    CLOUD_CREDENTIAL_REQUIRED_MESSAGE,
};
use vrcx_0_application_core::{FavoriteEntityKind, WorldCache};
use vrcx_0_contracts::world_collections::{
    WorldCollectionCreatePayload, WorldCollectionCreateResponse, WorldCollectionSnapshotResponse,
    WorldCollectionTokenMintResponse, WorldOpenRegisterPayload,
};
use vrcx_0_contracts::WorldSummaryOutput;
use vrcx_0_persistence::DatabaseService;

/// 新服务签发的分享 token 单独存放；旧键 `VRCX_ShareOwnerKeys` 里是上游签发的 token，
/// 原样保留但不再读取，避免把旧 token 发给新服务导致 401。
const SHARE_OWNER_TOKENS_CONFIG_KEY: &str = "VRCX_ShareOwnerKeys_DLCX";
/// 用户在设置里配置的云端凭证（卡密 / Token），与前端 `DLCX_CONFIG_KEYS.licenseKey` 同键。
const CLOUD_CREDENTIAL_CONFIG_KEY: &str = "VRCX_oversee_licenseKey";

#[derive(Clone)]
pub struct LocalWorldCollectionAdapter {
    db: Arc<DatabaseService>,
}

impl LocalWorldCollectionAdapter {
    pub fn new(db: Arc<DatabaseService>) -> Self {
        Self { db }
    }
}

impl WorldCollectionStore for LocalWorldCollectionAdapter {
    fn world_summaries(&self, world_ids: &[String]) -> crate::Result<Vec<WorldSummaryOutput>> {
        vrcx_0_persistence::worlds::world_cache_get_many(&self.db, world_ids)
            .map_err(crate::Error::from)
    }

    fn world_memos(&self, world_ids: &[String]) -> crate::Result<Vec<WorldMemo>> {
        Ok(
            vrcx_0_persistence::memos::memo_get_worlds_many(&self.db, world_ids)?
                .into_iter()
                .map(|memo| WorldMemo {
                    world_id: memo.world_id,
                    memo: memo.memo,
                })
                .collect(),
        )
    }

    fn world_summary(&self, world_id: &str) -> crate::Result<Option<WorldSummaryOutput>> {
        vrcx_0_persistence::worlds::world_cache_get(&self.db, world_id.to_string())
            .map_err(crate::Error::from)
    }

    fn read_owner_tokens(&self) -> crate::Result<Value> {
        vrcx_0_persistence::config::get_json(&self.db, SHARE_OWNER_TOKENS_CONFIG_KEY, json!({}))
            .map_err(crate::Error::from)
    }

    fn write_owner_tokens(&self, owner_tokens: &Value) -> crate::Result<()> {
        vrcx_0_persistence::config::set_json(&self.db, SHARE_OWNER_TOKENS_CONFIG_KEY, owner_tokens)
            .map_err(crate::Error::from)
    }

    fn license_key(&self) -> crate::Result<String> {
        let value =
            vrcx_0_persistence::config::get_string(&self.db, CLOUD_CREDENTIAL_CONFIG_KEY, "")
                .map_err(crate::Error::from)?;
        let value = value.trim();
        if value.is_empty() {
            return Err(crate::Error::Custom(
                CLOUD_CREDENTIAL_REQUIRED_MESSAGE.into(),
            ));
        }
        Ok(value.to_string())
    }
}

fn map_share_collection_error(
    error: vrcx_0_integrations::world_collections::WorldCollectionShareError,
) -> WorldCollectionRemoteError {
    match error {
        vrcx_0_integrations::world_collections::WorldCollectionShareError::Unauthorized(
            message,
        ) => WorldCollectionRemoteError::Unauthorized(message),
        vrcx_0_integrations::world_collections::WorldCollectionShareError::Custom(message) => {
            WorldCollectionRemoteError::Other(message)
        }
    }
}

impl WorldCollectionRemote for LocalWorldCollectionAdapter {
    fn mint_token<'a>(
        &'a self,
        owner_hint: &'a str,
        cloud_credential: &'a str,
    ) -> WorldCollectionFuture<'a, WorldCollectionTokenMintResponse> {
        Box::pin(async move {
            vrcx_0_integrations::world_collections::mint_world_collection_token(
                owner_hint,
                cloud_credential,
            )
            .await
            .map_err(map_share_collection_error)
        })
    }

    fn create_collection<'a>(
        &'a self,
        token: &'a str,
        payload: &'a WorldCollectionCreatePayload,
    ) -> WorldCollectionFuture<'a, WorldCollectionCreateResponse> {
        Box::pin(async move {
            vrcx_0_integrations::world_collections::create_world_collection(token, payload)
                .await
                .map_err(map_share_collection_error)
        })
    }

    fn fetch_collection<'a>(
        &'a self,
        id: &'a str,
    ) -> WorldCollectionFuture<'a, WorldCollectionSnapshotResponse> {
        Box::pin(async move {
            vrcx_0_integrations::world_collections::fetch_world_collection(id)
                .await
                .map_err(map_share_collection_error)
        })
    }

    fn register_world<'a>(
        &'a self,
        token: &'a str,
        payload: &'a WorldOpenRegisterPayload,
    ) -> WorldCollectionFuture<'a, ()> {
        Box::pin(async move {
            vrcx_0_integrations::world_collections::register_world_revision(token, payload)
                .await
                .map_err(map_share_collection_error)
        })
    }

    fn list_my_collections<'a>(&'a self, token: &'a str) -> WorldCollectionFuture<'a, ()> {
        Box::pin(async move {
            vrcx_0_integrations::world_collections::list_my_collections(token)
                .await
                .map_err(map_share_collection_error)
        })
    }
}

pub struct LocalSharedCollectionImportActionsFactory {
    db: Arc<DatabaseService>,
    world_cache: Arc<WorldCache>,
}

impl LocalSharedCollectionImportActionsFactory {
    pub fn new(db: Arc<DatabaseService>, world_cache: Arc<WorldCache>) -> Self {
        Self { db, world_cache }
    }
}

impl SharedCollectionImportActionsFactory for LocalSharedCollectionImportActionsFactory {
    fn create(&self, endpoint: String) -> Arc<dyn SharedCollectionImportActions> {
        Arc::new(LocalSharedCollectionImportActions {
            db: Arc::clone(&self.db),
            world_cache: Arc::clone(&self.world_cache),
            endpoint,
        })
    }
}

struct LocalSharedCollectionImportActions {
    db: Arc<DatabaseService>,
    world_cache: Arc<WorldCache>,
    endpoint: String,
}

impl SharedCollectionImportActions for LocalSharedCollectionImportActions {
    fn create_group(&self, group_name: &str) -> crate::Result<i64> {
        vrcx_0_persistence::favorites::favorite_group_create(
            self.db.as_ref(),
            None,
            FavoriteEntityKind::World,
            group_name,
        )
        .map(|group| group.id)
        .map_err(crate::Error::from)
    }

    fn fetch_and_cache_world<'a>(&'a self, world_id: &'a str) -> BoxFuture<'a, crate::Result<()>> {
        Box::pin(async move {
            let response = self
                .world_cache
                .get(&self.endpoint, world_id, true, false)
                .await?;
            if !(200..=299).contains(&response.status) {
                return Err(crate::Error::Custom(format!(
                    "World lookup failed with status {}.",
                    response.status
                )));
            }
            let world: Value = serde_json::from_str(&response.data)
                .map_err(|error| crate::Error::Custom(format!("Invalid world payload: {error}")))?;
            let response_world_id = world
                .get("id")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .trim();
            if response_world_id != world_id {
                return Err(crate::Error::Custom(
                    "World payload id did not match request.".into(),
                ));
            }
            self.world_cache
                .hydrate_from_payload(&world)
                .ok_or_else(|| crate::Error::Custom("World payload could not be cached.".into()))?;
            Ok(())
        })
    }

    fn add_world_favorite(&self, world_id: &str, group_id: i64) -> crate::Result<()> {
        vrcx_0_persistence::favorites::favorite_add(
            self.db.as_ref(),
            None,
            FavoriteEntityKind::World,
            world_id.to_string(),
            group_id,
        )
        .map(|_| ())
        .map_err(crate::Error::from)
    }
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;
    use std::sync::Arc;

    use serde_json::json;

    use super::*;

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
                "vrcx-0-collections-adapter-{name}-{}-{nonce}",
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

    fn test_adapter(name: &str) -> (TestDir, Arc<DatabaseService>, LocalWorldCollectionAdapter) {
        let dir = TestDir::new(name);
        let db = Arc::new(DatabaseService::new(&dir.path.join("VRCX_DLC0.sqlite3")).unwrap());
        let adapter = LocalWorldCollectionAdapter::new(Arc::clone(&db));
        (dir, db, adapter)
    }

    #[test]
    fn license_key_reads_cloud_credential_from_config() {
        let (_dir, db, adapter) = test_adapter("license-key");
        vrcx_0_persistence::config::set_string(&db, "VRCX_oversee_licenseKey", "  DLCX-KEY-123  ")
            .unwrap();

        assert_eq!(adapter.license_key().unwrap(), "DLCX-KEY-123");
    }

    #[test]
    fn missing_license_key_returns_actionable_error() {
        let (_dir, _db, adapter) = test_adapter("license-key-missing");

        let error = adapter.license_key().unwrap_err();

        assert_eq!(error.to_string(), CLOUD_CREDENTIAL_REQUIRED_MESSAGE);
    }

    #[test]
    fn owner_tokens_use_dlcx_config_key_and_leave_legacy_key_untouched() {
        let (_dir, db, adapter) = test_adapter("tokens-dlcx-key");
        let legacy = json!({ "usr_current": "legacy-upstream-token" });
        vrcx_0_persistence::config::set_json(&db, "VRCX_ShareOwnerKeys", &legacy).unwrap();

        assert_eq!(adapter.read_owner_tokens().unwrap(), json!({}));

        let token = format!("w1.{}", "A".repeat(43));
        let current = json!({ "usr_current": token });
        adapter.write_owner_tokens(&current).unwrap();

        assert_eq!(adapter.read_owner_tokens().unwrap(), current);
        assert_eq!(
            vrcx_0_persistence::config::get_json(&db, "VRCX_ShareOwnerKeys_DLCX", json!({}))
                .unwrap(),
            current
        );
        assert_eq!(
            vrcx_0_persistence::config::get_json(&db, "VRCX_ShareOwnerKeys", json!({})).unwrap(),
            legacy
        );
    }
}
