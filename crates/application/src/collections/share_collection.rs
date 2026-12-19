use std::collections::{HashMap, HashSet};

use chrono::Utc;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use vrcx_0_contracts::world_collections::{
    WorldCollectionCreatePayload, WorldCollectionPayloadWorld,
};
use vrcx_0_contracts::WorldSummaryOutput;
use vrcx_0_core::vrchat_ids::is_world_id;

use super::blocking_db::run_blocking_db;
use super::ports::{WorldCollectionRemote, WorldCollectionRemoteError, WorldCollectionStore};
use vrcx_0_application_core::Error;

pub const SHARE_COLLECTION_MAX_WORLDS: usize = 1_000;
pub const CLOUD_CREDENTIAL_REQUIRED_MESSAGE: &str =
    "Cloud token / license key is not configured. Please configure it in Settings before sharing collections or registering worlds.";
const SHARE_COLLECTION_WORLD_BATCH_SIZE: usize = 500;
const SHARE_OWNER_TOKEN_PREFIX: &str = "w1.";
const SHARE_OWNER_TOKEN_MAX_LEN: usize = 512;
/// 旧上游 token 是 `w1.<32 字节 base64url>`（43 个字符、无签名段），保留兼容。
const SHARE_OWNER_TOKEN_LEGACY_LEN: usize = 43;
const WORLD_COLLECTIONS_SITE_ORIGIN: &str = "https://api.freegg.top";
static SHARE_OWNER_TOKENS_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(Clone, Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ShareCollectionCreateInput {
    pub title: String,
    pub listed: bool,
    pub include_notes: bool,
    pub world_ids: Vec<String>,
}

pub struct ShareCollectionDeps<'a> {
    pub(crate) store: &'a dyn WorldCollectionStore,
    pub(crate) remote: &'a dyn WorldCollectionRemote,
    pub current_user_id: &'a str,
    pub current_user_display_name: &'a str,
}

impl<'a> ShareCollectionDeps<'a> {
    pub fn new(
        store: &'a dyn WorldCollectionStore,
        remote: &'a dyn WorldCollectionRemote,
        current_user_id: &'a str,
        current_user_display_name: &'a str,
    ) -> Self {
        Self {
            store,
            remote,
            current_user_id,
            current_user_display_name,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PreparedShareCollection {
    pub payload: WorldCollectionCreatePayload,
    pub skipped_worlds: Vec<ShareCollectionSkippedWorld>,
    pub truncated: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ShareCollectionSkippedWorld {
    pub world_id: String,
    pub name: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ShareCollectionCreateResult {
    pub id: String,
    pub url: String,
    pub world_count: i64,
    pub skipped_worlds: Vec<ShareCollectionSkippedWorld>,
}

pub fn prepare_share_collection_payload(
    deps: ShareCollectionDeps<'_>,
    input: ShareCollectionCreateInput,
) -> Result<PreparedShareCollection, Error> {
    let title = normalize_title(&input.title)?;
    let current_user_id = require_current_user_id(deps.current_user_id)?;
    let owner_hint = share_collection_owner_hint(current_user_id);
    let author_name = deps.current_user_display_name.trim().to_string();
    let normalized_world_ids = normalize_world_ids(&input.world_ids);
    let truncated = normalized_world_ids.len() > SHARE_COLLECTION_MAX_WORLDS;
    let capped_world_ids = normalized_world_ids
        .into_iter()
        .take(SHARE_COLLECTION_MAX_WORLDS)
        .collect::<Vec<_>>();
    if capped_world_ids.is_empty() {
        return Err(Error::Custom(
            "Share collection requires at least one world id.".into(),
        ));
    }

    let mut rows = Vec::new();
    for world_id_batch in capped_world_ids.chunks(SHARE_COLLECTION_WORLD_BATCH_SIZE) {
        rows.extend(deps.store.world_summaries(world_id_batch)?);
    }
    let rows_by_id = rows
        .into_iter()
        .map(|row| (row.id.clone(), row))
        .collect::<HashMap<_, _>>();

    let mut memos_by_id: HashMap<String, String> = HashMap::new();
    if input.include_notes {
        for world_id_batch in capped_world_ids.chunks(SHARE_COLLECTION_WORLD_BATCH_SIZE) {
            for memo in deps.store.world_memos(world_id_batch)? {
                memos_by_id.insert(memo.world_id, memo.memo);
            }
        }
    }

    let mut worlds = Vec::new();
    let mut skipped_worlds = Vec::new();
    for world_id in capped_world_ids {
        let Some(row) = rows_by_id.get(&world_id) else {
            skipped_worlds.push(ShareCollectionSkippedWorld {
                world_id,
                name: String::new(),
            });
            continue;
        };
        if row.id.trim().is_empty()
            || row.name.trim().is_empty()
            || row.author_id.trim().is_empty()
            || row.author_name.trim().is_empty()
            || row.image_url.trim().is_empty()
        {
            skipped_worlds.push(ShareCollectionSkippedWorld {
                world_id: row.id.clone(),
                name: row.name.trim().to_string(),
            });
            continue;
        }
        worlds.push(payload_world_from_row(row, &memos_by_id));
    }
    if worlds.is_empty() {
        return Err(Error::Custom(
            "Share collection has no complete cached worlds to upload.".into(),
        ));
    }

    Ok(PreparedShareCollection {
        payload: WorldCollectionCreatePayload {
            schema: 1,
            owner_hint,
            title,
            listed: input.listed,
            access: "open".into(),
            author_name,
            updated_at: Utc::now().timestamp(),
            worlds,
        },
        skipped_worlds,
        truncated,
    })
}

pub async fn share_collection_create(
    deps: ShareCollectionDeps<'_>,
    input: ShareCollectionCreateInput,
) -> Result<ShareCollectionCreateResult, Error> {
    share_collection_create_with_remote(deps, input).await
}

async fn share_collection_create_with_remote(
    deps: ShareCollectionDeps<'_>,
    input: ShareCollectionCreateInput,
) -> Result<ShareCollectionCreateResult, Error> {
    let store = deps.store;
    let remote = deps.remote;
    let current_user_id = deps.current_user_id;
    let prepared = run_blocking_db(move || prepare_share_collection_payload(deps, input))?;
    let owner_token = get_or_create_share_owner_token(store, remote, current_user_id).await?;
    let response = match remote
        .create_collection(&owner_token, &prepared.payload)
        .await
    {
        Ok(response) => response,
        Err(WorldCollectionRemoteError::Unauthorized(_)) => {
            let owner_token = reissue_share_owner_token(store, remote, current_user_id).await?;
            remote
                .create_collection(&owner_token, &prepared.payload)
                .await?
        }
        Err(error) => return Err(error.into()),
    };
    let server_skipped_count = response.skipped_worlds.len();
    let world_count = prepared
        .payload
        .worlds
        .len()
        .saturating_sub(server_skipped_count) as i64;
    let mut skipped_worlds = prepared.skipped_worlds;
    skipped_worlds.extend(response.skipped_worlds.into_iter().map(|world| {
        ShareCollectionSkippedWorld {
            world_id: world.world_id,
            name: world.name,
        }
    }));
    let id = response.id;
    let url = share_collection_url(&id);
    Ok(ShareCollectionCreateResult {
        id,
        url,
        world_count,
        skipped_worlds,
    })
}

fn share_collection_url(id: &str) -> String {
    format!("{WORLD_COLLECTIONS_SITE_ORIGIN}/collections/{id}")
}

pub(crate) fn payload_world_from_row(
    row: &WorldSummaryOutput,
    memos_by_id: &HashMap<String, String>,
) -> WorldCollectionPayloadWorld {
    let comment = memos_by_id.get(&row.id).cloned().unwrap_or_default();
    let thumbnail_image_url = if row.thumbnail_image_url.trim().is_empty() {
        row.image_url.clone()
    } else {
        row.thumbnail_image_url.clone()
    };
    WorldCollectionPayloadWorld {
        world_id: row.id.clone(),
        author_id: row.author_id.clone(),
        name: row.name.clone(),
        author_name: row.author_name.clone(),
        created_at: row.created_at.to_string(),
        image_url: row.image_url.clone(),
        description: row.description.clone(),
        release_status: row.release_status.clone(),
        thumbnail_image_url,
        comment,
        updated_at: row.updated_at.to_string(),
        version: row.version,
    }
}

pub async fn get_or_create_share_owner_token(
    store: &dyn WorldCollectionStore,
    remote: &dyn WorldCollectionRemote,
    user_id: &str,
) -> Result<String, Error> {
    let user_id = require_current_user_id(user_id)?;
    let _guard = SHARE_OWNER_TOKENS_LOCK.lock().await;
    let mut owner_tokens = run_blocking_db(|| read_share_owner_tokens(store))?;
    if let Some(owner_token) = share_owner_token_for_user(&owner_tokens, user_id)? {
        return Ok(owner_token);
    }
    mint_and_store_share_owner_token(store, remote, user_id, &mut owner_tokens).await
}

/// 缓存的分享 token 失效（401）时清掉当前用户的缓存项并重新签发一次。
pub(super) async fn reissue_share_owner_token(
    store: &dyn WorldCollectionStore,
    remote: &dyn WorldCollectionRemote,
    user_id: &str,
) -> Result<String, Error> {
    let user_id = require_current_user_id(user_id)?;
    let _guard = SHARE_OWNER_TOKENS_LOCK.lock().await;
    let mut owner_tokens = run_blocking_db(|| read_share_owner_tokens(store))?;
    remove_share_owner_token(&mut owner_tokens, user_id)?;
    run_blocking_db(|| store.write_owner_tokens(&owner_tokens))?;
    mint_and_store_share_owner_token(store, remote, user_id, &mut owner_tokens).await
}

/// 打开「管理我的分享」前校验缓存 token：有效则直接用；遇到 401 清缓存并重签一次。
/// 新 token 校验失败时仍返回新 token，让管理页自己显示错误，而不是阻止打开。
pub async fn prepare_shared_collection_manager_token(
    store: &dyn WorldCollectionStore,
    remote: &dyn WorldCollectionRemote,
    user_id: &str,
) -> Result<String, Error> {
    let owner_token = get_or_create_share_owner_token(store, remote, user_id).await?;
    match remote.list_my_collections(&owner_token).await {
        Ok(()) => Ok(owner_token),
        Err(WorldCollectionRemoteError::Unauthorized(_)) => {
            let refreshed_token = reissue_share_owner_token(store, remote, user_id).await?;
            if let Err(error) = remote.list_my_collections(&refreshed_token).await {
                tracing::warn!(
                    error = %error,
                    "share collection manager token revalidation failed; opening manager with refreshed token"
                );
            }
            Ok(refreshed_token)
        }
        Err(_) => Ok(owner_token),
    }
}

async fn mint_and_store_share_owner_token(
    store: &dyn WorldCollectionStore,
    remote: &dyn WorldCollectionRemote,
    user_id: &str,
    owner_tokens: &mut serde_json::Value,
) -> Result<String, Error> {
    let owner_hint = share_collection_owner_hint(user_id);
    let license_key = run_blocking_db(|| store.license_key())?;
    let license_key = license_key.trim();
    if license_key.is_empty() {
        return Err(Error::Custom(CLOUD_CREDENTIAL_REQUIRED_MESSAGE.into()));
    }
    let response = remote.mint_token(&owner_hint, license_key).await?;
    if !is_valid_share_owner_token(&response.token) {
        return Err(Error::Custom(
            "Share collection token service returned an invalid token.".into(),
        ));
    }
    set_share_owner_token(owner_tokens, user_id, &response.token)?;
    run_blocking_db(|| store.write_owner_tokens(owner_tokens))?;
    Ok(response.token)
}

pub fn share_collection_owner_hint(user_id: &str) -> String {
    hex::encode(Sha256::digest(user_id.trim().as_bytes()))
}

pub fn is_valid_share_owner_token(token: &str) -> bool {
    let Some(rest) = token.strip_prefix(SHARE_OWNER_TOKEN_PREFIX) else {
        return false;
    };
    if rest.is_empty() || rest.len() > SHARE_OWNER_TOKEN_MAX_LEN {
        return false;
    }
    let valid_chars = rest
        .bytes()
        .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'));
    if !valid_chars {
        return false;
    }
    let segments = rest.split('.').collect::<Vec<_>>();
    if segments.iter().any(|segment| segment.is_empty()) {
        return false;
    }
    // 新格式是 `w1.<payload>.<signature>`；单段只接受旧的 43 字符上游 token。
    segments.len() > 1 || segments[0].len() == SHARE_OWNER_TOKEN_LEGACY_LEN
}

fn require_current_user_id(user_id: &str) -> Result<&str, Error> {
    let user_id = user_id.trim();
    if user_id.is_empty() {
        return Err(Error::Custom(
            "Share collection requires an authenticated user.".into(),
        ));
    }
    Ok(user_id)
}

fn read_share_owner_tokens(store: &dyn WorldCollectionStore) -> Result<serde_json::Value, Error> {
    let raw = store.read_owner_tokens()?;
    if raw.is_object() {
        Ok(raw)
    } else {
        Err(Error::Custom(
            "Share collection token storage is not a JSON object.".into(),
        ))
    }
}

fn share_owner_token_for_user(
    owner_tokens: &serde_json::Value,
    user_id: &str,
) -> Result<Option<String>, Error> {
    let owner_tokens = owner_tokens.as_object().ok_or_else(|| {
        Error::Custom("Share collection token storage is not a JSON object.".into())
    })?;
    Ok(owner_tokens
        .get(user_id)
        .and_then(serde_json::Value::as_str)
        .filter(|token| is_valid_share_owner_token(token))
        .map(str::to_string))
}

fn set_share_owner_token(
    owner_tokens: &mut serde_json::Value,
    user_id: &str,
    token: &str,
) -> Result<(), Error> {
    let owner_tokens = owner_tokens.as_object_mut().ok_or_else(|| {
        Error::Custom("Share collection token storage is not a JSON object.".into())
    })?;
    owner_tokens.insert(
        user_id.to_string(),
        serde_json::Value::String(token.to_string()),
    );
    Ok(())
}

fn remove_share_owner_token(
    owner_tokens: &mut serde_json::Value,
    user_id: &str,
) -> Result<(), Error> {
    let owner_tokens = owner_tokens.as_object_mut().ok_or_else(|| {
        Error::Custom("Share collection token storage is not a JSON object.".into())
    })?;
    owner_tokens.remove(user_id);
    Ok(())
}

fn normalize_title(title: &str) -> Result<String, Error> {
    let title = title.trim();
    if title.is_empty() {
        return Err(Error::Custom("Share collection title is required.".into()));
    }
    Ok(title.to_string())
}

fn normalize_world_ids(world_ids: &[String]) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut normalized = Vec::new();
    for world_id in world_ids {
        let world_id = world_id.trim();
        if !is_world_id(world_id) {
            continue;
        }
        if !seen.insert(world_id) {
            continue;
        }
        normalized.push(world_id.to_string());
    }
    normalized
}

#[cfg(test)]
mod tests {
    use std::collections::VecDeque;
    use std::sync::{
        atomic::{AtomicUsize, Ordering},
        Mutex,
    };

    use serde_json::{json, Value};
    use vrcx_0_contracts::world_collections::{
        WorldCollectionCreateResponse, WorldCollectionSnapshotResponse,
        WorldCollectionTokenMintResponse, WorldOpenRegisterPayload,
    };
    use vrcx_0_core::ReleaseStatus;

    use super::*;

    struct FakeStore {
        tokens: Mutex<Value>,
        license_key: Option<String>,
        worlds: Vec<WorldSummaryOutput>,
    }

    impl WorldCollectionStore for FakeStore {
        fn world_summaries(&self, world_ids: &[String]) -> Result<Vec<WorldSummaryOutput>, Error> {
            Ok(self
                .worlds
                .iter()
                .filter(|world| world_ids.contains(&world.id))
                .cloned()
                .collect())
        }

        fn world_memos(
            &self,
            _world_ids: &[String],
        ) -> Result<Vec<super::super::WorldMemo>, Error> {
            Ok(Vec::new())
        }

        fn world_summary(&self, world_id: &str) -> Result<Option<WorldSummaryOutput>, Error> {
            Ok(self
                .worlds
                .iter()
                .find(|world| world.id == world_id)
                .cloned())
        }

        fn read_owner_tokens(&self) -> Result<Value, Error> {
            Ok(self
                .tokens
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .clone())
        }

        fn write_owner_tokens(&self, owner_tokens: &Value) -> Result<(), Error> {
            *self
                .tokens
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner()) = owner_tokens.clone();
            Ok(())
        }

        fn license_key(&self) -> Result<String, Error> {
            match self.license_key.as_deref() {
                Some(key) if !key.trim().is_empty() => Ok(key.trim().to_string()),
                _ => Err(Error::Custom(CLOUD_CREDENTIAL_REQUIRED_MESSAGE.into())),
            }
        }
    }

    struct CreateRetryRemote {
        mint_tokens: Mutex<VecDeque<String>>,
        mint_calls: AtomicUsize,
        create_calls: AtomicUsize,
        create_tokens: Mutex<Vec<String>>,
        create_errors: Mutex<VecDeque<WorldCollectionRemoteError>>,
    }

    impl CreateRetryRemote {
        fn new(mint_tokens: Vec<String>, create_errors: Vec<WorldCollectionRemoteError>) -> Self {
            Self {
                mint_tokens: Mutex::new(mint_tokens.into()),
                mint_calls: AtomicUsize::new(0),
                create_calls: AtomicUsize::new(0),
                create_tokens: Mutex::new(Vec::new()),
                create_errors: Mutex::new(create_errors.into()),
            }
        }

        fn create_tokens(&self) -> Vec<String> {
            self.create_tokens
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .clone()
        }
    }

    impl WorldCollectionRemote for CreateRetryRemote {
        fn mint_token<'a>(
            &'a self,
            _owner_hint: &'a str,
            _cloud_credential: &'a str,
        ) -> super::super::WorldCollectionFuture<'a, WorldCollectionTokenMintResponse> {
            Box::pin(async move {
                self.mint_calls.fetch_add(1, Ordering::SeqCst);
                let token = self
                    .mint_tokens
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner())
                    .pop_front()
                    .unwrap_or_else(valid_token);
                Ok(WorldCollectionTokenMintResponse { token })
            })
        }

        fn create_collection<'a>(
            &'a self,
            token: &'a str,
            _payload: &'a WorldCollectionCreatePayload,
        ) -> super::super::WorldCollectionFuture<'a, WorldCollectionCreateResponse> {
            Box::pin(async move {
                self.create_calls.fetch_add(1, Ordering::SeqCst);
                self.create_tokens
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner())
                    .push(token.to_string());
                if let Some(error) = self
                    .create_errors
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner())
                    .pop_front()
                {
                    return Err(error);
                }
                Ok(WorldCollectionCreateResponse {
                    id: "AbC123z".into(),
                    skipped_worlds: Vec::new(),
                })
            })
        }

        fn fetch_collection<'a>(
            &'a self,
            _id: &'a str,
        ) -> super::super::WorldCollectionFuture<'a, WorldCollectionSnapshotResponse> {
            Box::pin(async { unreachable!() })
        }

        fn register_world<'a>(
            &'a self,
            _token: &'a str,
            _payload: &'a WorldOpenRegisterPayload,
        ) -> super::super::WorldCollectionFuture<'a, ()> {
            Box::pin(async { unreachable!() })
        }

        fn list_my_collections<'a>(
            &'a self,
            _token: &'a str,
        ) -> super::super::WorldCollectionFuture<'a, ()> {
            Box::pin(async { unreachable!() })
        }
    }

    fn valid_token() -> String {
        format!("w1.{}", "A".repeat(43))
    }

    fn refreshed_token() -> String {
        format!("w1.{}", "B".repeat(43))
    }

    fn sample_world() -> WorldSummaryOutput {
        WorldSummaryOutput {
            id: "wrld_11111111-1111-1111-1111-111111111111".into(),
            author_id: "usr_author".into(),
            author_name: "World Author".into(),
            created_at: "2026-01-01T00:00:00.000Z".into(),
            description: "Description".into(),
            image_url: "https://images.example/world.png".into(),
            name: "World".into(),
            release_status: ReleaseStatus::Public,
            thumbnail_image_url: String::new(),
            updated_at: "2026-01-02T00:00:00.000Z".into(),
            version: 1,
        }
    }

    struct MintRecordingRemote {
        mint_calls: AtomicUsize,
        owner_hints: Mutex<Vec<String>>,
        cloud_credentials: Mutex<Vec<String>>,
    }

    impl MintRecordingRemote {
        fn new() -> Self {
            Self {
                mint_calls: AtomicUsize::new(0),
                owner_hints: Mutex::new(Vec::new()),
                cloud_credentials: Mutex::new(Vec::new()),
            }
        }
    }

    impl WorldCollectionRemote for MintRecordingRemote {
        fn mint_token<'a>(
            &'a self,
            owner_hint: &'a str,
            cloud_credential: &'a str,
        ) -> super::super::WorldCollectionFuture<'a, WorldCollectionTokenMintResponse> {
            Box::pin(async move {
                self.mint_calls.fetch_add(1, Ordering::SeqCst);
                self.owner_hints
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner())
                    .push(owner_hint.to_string());
                self.cloud_credentials
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner())
                    .push(cloud_credential.to_string());
                Ok(WorldCollectionTokenMintResponse {
                    token: valid_token(),
                })
            })
        }

        fn create_collection<'a>(
            &'a self,
            _token: &'a str,
            _payload: &'a WorldCollectionCreatePayload,
        ) -> super::super::WorldCollectionFuture<'a, WorldCollectionCreateResponse> {
            Box::pin(async { unreachable!() })
        }

        fn fetch_collection<'a>(
            &'a self,
            _id: &'a str,
        ) -> super::super::WorldCollectionFuture<'a, WorldCollectionSnapshotResponse> {
            Box::pin(async { unreachable!() })
        }

        fn register_world<'a>(
            &'a self,
            _token: &'a str,
            _payload: &'a WorldOpenRegisterPayload,
        ) -> super::super::WorldCollectionFuture<'a, ()> {
            Box::pin(async { unreachable!() })
        }

        fn list_my_collections<'a>(
            &'a self,
            _token: &'a str,
        ) -> super::super::WorldCollectionFuture<'a, ()> {
            Box::pin(async { unreachable!() })
        }
    }

    struct CreateRecordingRemote {
        create_calls: AtomicUsize,
        tokens: Mutex<Vec<String>>,
        create_id: String,
    }

    impl CreateRecordingRemote {
        fn new(create_id: &str) -> Self {
            Self {
                create_calls: AtomicUsize::new(0),
                tokens: Mutex::new(Vec::new()),
                create_id: create_id.to_string(),
            }
        }
    }

    impl WorldCollectionRemote for CreateRecordingRemote {
        fn mint_token<'a>(
            &'a self,
            _owner_hint: &'a str,
            _cloud_credential: &'a str,
        ) -> super::super::WorldCollectionFuture<'a, WorldCollectionTokenMintResponse> {
            Box::pin(async { unreachable!() })
        }

        fn create_collection<'a>(
            &'a self,
            token: &'a str,
            _payload: &'a WorldCollectionCreatePayload,
        ) -> super::super::WorldCollectionFuture<'a, WorldCollectionCreateResponse> {
            Box::pin(async move {
                self.create_calls.fetch_add(1, Ordering::SeqCst);
                self.tokens
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner())
                    .push(token.to_string());
                Ok(WorldCollectionCreateResponse {
                    id: self.create_id.clone(),
                    skipped_worlds: Vec::new(),
                })
            })
        }

        fn fetch_collection<'a>(
            &'a self,
            _id: &'a str,
        ) -> super::super::WorldCollectionFuture<'a, WorldCollectionSnapshotResponse> {
            Box::pin(async { unreachable!() })
        }

        fn register_world<'a>(
            &'a self,
            _token: &'a str,
            _payload: &'a WorldOpenRegisterPayload,
        ) -> super::super::WorldCollectionFuture<'a, ()> {
            Box::pin(async { unreachable!() })
        }

        fn list_my_collections<'a>(
            &'a self,
            _token: &'a str,
        ) -> super::super::WorldCollectionFuture<'a, ()> {
            Box::pin(async { unreachable!() })
        }
    }

    #[test]
    fn share_owner_token_accepts_signed_and_legacy_formats() {
        let legacy = format!("w1.{}", "A".repeat(43));
        let signed = format!("w1.{}.{}", "P".repeat(120), "S".repeat(86));
        let max_len = format!("w1.{}.{}", "A".repeat(300), "B".repeat(211));

        assert!(is_valid_share_owner_token(&legacy));
        assert!(is_valid_share_owner_token(&signed));
        assert!(is_valid_share_owner_token(&max_len));
        assert!(is_valid_share_owner_token(&format!(
            "w1.{}.{}",
            "a-_".repeat(10),
            "b-_".repeat(10)
        )));

        assert!(!is_valid_share_owner_token(&format!(
            "w2.{}",
            "A".repeat(43)
        )));
        assert!(!is_valid_share_owner_token(&"A".repeat(43)));
        assert!(!is_valid_share_owner_token("w1."));
        assert!(!is_valid_share_owner_token("w1.not+base64"));
        assert!(!is_valid_share_owner_token("w1.not+base64.signature"));
        assert!(!is_valid_share_owner_token("w1.not/base64.signature"));
        assert!(!is_valid_share_owner_token(&format!(
            "w1.{}.{}",
            "A".repeat(300),
            "B".repeat(212)
        )));
        assert!(!is_valid_share_owner_token(&format!(
            "w1.{}.",
            "P".repeat(120)
        )));
        assert!(!is_valid_share_owner_token(&format!(
            "w1..{}",
            "S".repeat(86)
        )));
        assert!(!is_valid_share_owner_token(&format!(
            "w1.{}",
            "P".repeat(64)
        )));
    }

    #[test]
    fn invalid_current_token_is_treated_as_missing_without_dropping_other_entries() {
        let mut owner_tokens = json!({
            "usr_current": "legacy-unversioned-token",
            "usr_valid": valid_token(),
            "usr_broken": { "unexpected": true }
        });

        assert_eq!(
            share_owner_token_for_user(&owner_tokens, "usr_current").unwrap(),
            None
        );
        assert_eq!(
            share_owner_token_for_user(&owner_tokens, "usr_valid").unwrap(),
            Some(valid_token())
        );
        set_share_owner_token(&mut owner_tokens, "usr_current", &valid_token()).unwrap();

        assert_eq!(owner_tokens["usr_valid"], json!(valid_token()));
        assert_eq!(owner_tokens["usr_broken"], json!({ "unexpected": true }));
        assert_eq!(owner_tokens["usr_current"], json!(valid_token()));
    }

    #[test]
    fn non_object_token_storage_fails_closed() {
        let mut owner_tokens = json!(["unexpected"]);

        assert!(share_owner_token_for_user(&owner_tokens, "usr_current").is_err());
        assert!(set_share_owner_token(&mut owner_tokens, "usr_current", &valid_token()).is_err());
    }

    #[tokio::test]
    async fn create_401_reissues_token_and_retries_once() {
        let store = FakeStore {
            tokens: Mutex::new(json!({ "usr_current": valid_token() })),
            license_key: Some("DLCX-CLOUD-KEY".into()),
            worlds: vec![sample_world()],
        };
        let remote = CreateRetryRemote::new(
            vec![refreshed_token()],
            vec![WorldCollectionRemoteError::Unauthorized(
                "share collection upload returned HTTP 401 Unauthorized".into(),
            )],
        );

        let result = share_collection_create_with_remote(
            ShareCollectionDeps {
                store: &store,
                remote: &remote,
                current_user_id: "usr_current",
                current_user_display_name: "Current User",
            },
            ShareCollectionCreateInput {
                title: "Worlds".into(),
                listed: false,
                include_notes: false,
                world_ids: vec!["wrld_11111111-1111-1111-1111-111111111111".into()],
            },
        )
        .await
        .unwrap();

        assert_eq!(result.id, "AbC123z");
        assert_eq!(result.url, "https://api.freegg.top/collections/AbC123z");
        assert_eq!(remote.mint_calls.load(Ordering::SeqCst), 1);
        assert_eq!(remote.create_calls.load(Ordering::SeqCst), 2);
        assert_eq!(
            remote.create_tokens(),
            vec![valid_token(), refreshed_token()]
        );
        assert_eq!(
            store.read_owner_tokens().unwrap(),
            json!({ "usr_current": refreshed_token() })
        );
    }

    #[tokio::test]
    async fn create_stops_after_one_retry_when_401_repeats() {
        let store = FakeStore {
            tokens: Mutex::new(json!({ "usr_current": valid_token() })),
            license_key: Some("DLCX-CLOUD-KEY".into()),
            worlds: vec![sample_world()],
        };
        let remote = CreateRetryRemote::new(
            vec![refreshed_token()],
            vec![
                WorldCollectionRemoteError::Unauthorized(
                    "share collection upload returned HTTP 401 Unauthorized".into(),
                ),
                WorldCollectionRemoteError::Unauthorized(
                    "share collection upload returned HTTP 401 Unauthorized".into(),
                ),
            ],
        );

        let error = share_collection_create_with_remote(
            ShareCollectionDeps {
                store: &store,
                remote: &remote,
                current_user_id: "usr_current",
                current_user_display_name: "Current User",
            },
            ShareCollectionCreateInput {
                title: "Worlds".into(),
                listed: false,
                include_notes: false,
                world_ids: vec!["wrld_11111111-1111-1111-1111-111111111111".into()],
            },
        )
        .await
        .unwrap_err();

        assert!(error.to_string().contains("401 Unauthorized"));
        assert_eq!(remote.mint_calls.load(Ordering::SeqCst), 1);
        assert_eq!(remote.create_calls.load(Ordering::SeqCst), 2);
        assert_eq!(
            remote.create_tokens(),
            vec![valid_token(), refreshed_token()]
        );
        assert_eq!(
            store.read_owner_tokens().unwrap(),
            json!({ "usr_current": refreshed_token() })
        );
    }

    #[tokio::test]
    async fn create_403_does_not_reissue_token() {
        let store = FakeStore {
            tokens: Mutex::new(json!({ "usr_current": valid_token() })),
            license_key: Some("DLCX-CLOUD-KEY".into()),
            worlds: vec![sample_world()],
        };
        let remote = CreateRetryRemote::new(
            vec![refreshed_token()],
            vec![WorldCollectionRemoteError::Other(
                "share collection upload returned HTTP 403 Forbidden".into(),
            )],
        );

        let error = share_collection_create_with_remote(
            ShareCollectionDeps {
                store: &store,
                remote: &remote,
                current_user_id: "usr_current",
                current_user_display_name: "Current User",
            },
            ShareCollectionCreateInput {
                title: "Worlds".into(),
                listed: false,
                include_notes: false,
                world_ids: vec!["wrld_11111111-1111-1111-1111-111111111111".into()],
            },
        )
        .await
        .unwrap_err();

        assert!(error.to_string().contains("403 Forbidden"));
        assert_eq!(remote.mint_calls.load(Ordering::SeqCst), 0);
        assert_eq!(remote.create_calls.load(Ordering::SeqCst), 1);
        assert_eq!(remote.create_tokens(), vec![valid_token()]);
        assert_eq!(
            store.read_owner_tokens().unwrap(),
            json!({ "usr_current": valid_token() })
        );
    }

    #[tokio::test]
    async fn missing_cloud_credential_returns_clear_error_without_minting() {
        let store = FakeStore {
            tokens: Mutex::new(json!({})),
            license_key: None,
            worlds: vec![sample_world()],
        };
        let remote = MintRecordingRemote::new();

        let error = get_or_create_share_owner_token(&store, &remote, "usr_current")
            .await
            .unwrap_err();

        assert_eq!(error.to_string(), CLOUD_CREDENTIAL_REQUIRED_MESSAGE);
        assert!(error.to_string().contains("Settings"));
        assert_eq!(remote.mint_calls.load(Ordering::SeqCst), 0);
        assert_eq!(store.read_owner_tokens().unwrap(), json!({}));
    }

    #[tokio::test]
    async fn mints_with_cloud_credential_and_reuses_cached_token() {
        let store = FakeStore {
            tokens: Mutex::new(json!({})),
            license_key: Some(" DLCX-CLOUD-KEY ".into()),
            worlds: vec![sample_world()],
        };
        let remote = MintRecordingRemote::new();

        let token = get_or_create_share_owner_token(&store, &remote, "usr_current")
            .await
            .unwrap();
        assert_eq!(token, valid_token());
        assert_eq!(remote.mint_calls.load(Ordering::SeqCst), 1);
        assert_eq!(
            *remote
                .owner_hints
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner()),
            vec![share_collection_owner_hint("usr_current")]
        );
        assert_eq!(
            *remote
                .cloud_credentials
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner()),
            vec!["DLCX-CLOUD-KEY".to_string()]
        );
        assert_eq!(
            store.read_owner_tokens().unwrap(),
            json!({ "usr_current": valid_token() })
        );

        let cached = get_or_create_share_owner_token(&store, &remote, "usr_current")
            .await
            .unwrap();
        assert_eq!(cached, valid_token());
        assert_eq!(remote.mint_calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn share_url_uses_our_service_collections_path() {
        let store = FakeStore {
            tokens: Mutex::new(json!({ "usr_current": valid_token() })),
            license_key: Some("DLCX-CLOUD-KEY".into()),
            worlds: vec![sample_world()],
        };
        let remote = CreateRecordingRemote::new("AbC123z");

        let result = share_collection_create_with_remote(
            ShareCollectionDeps {
                store: &store,
                remote: &remote,
                current_user_id: "usr_current",
                current_user_display_name: "Current User",
            },
            ShareCollectionCreateInput {
                title: "Worlds".into(),
                listed: false,
                include_notes: false,
                world_ids: vec!["wrld_11111111-1111-1111-1111-111111111111".into()],
            },
        )
        .await
        .unwrap();

        assert_eq!(result.id, "AbC123z");
        assert_eq!(result.url, "https://api.freegg.top/collections/AbC123z");
        assert_eq!(
            share_collection_url("AbC123z"),
            "https://api.freegg.top/collections/AbC123z"
        );
        assert_eq!(result.world_count, 1);
        assert_eq!(remote.create_calls.load(Ordering::SeqCst), 1);
        assert_eq!(
            *remote
                .tokens
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner()),
            vec![valid_token()]
        );
    }
}
