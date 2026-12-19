use std::collections::HashMap;

use vrcx_0_contracts::world_collections::{WorldOpenRegisterPayload, WorldOpenRegisterWorld};

use super::blocking_db::run_blocking_db;
use super::{WorldCollectionRemote, WorldCollectionRemoteError, WorldCollectionStore};
use vrcx_0_application_core::Error;

use super::share_collection::{
    get_or_create_share_owner_token, payload_world_from_row, reissue_share_owner_token,
    share_collection_owner_hint,
};

pub async fn register_world_open_share(
    store: &dyn WorldCollectionStore,
    remote: &dyn WorldCollectionRemote,
    current_user_id: &str,
    world_id: &str,
) -> Result<(), Error> {
    let current_user_id = current_user_id.trim();
    if current_user_id.is_empty() {
        return Err(Error::Custom(
            "World open register requires an authenticated user.".into(),
        ));
    }
    let world_id = world_id.trim();
    if world_id.is_empty() {
        return Err(Error::Custom(
            "World open register requires a world id.".into(),
        ));
    }

    let Some(row) = run_blocking_db(|| store.world_summary(world_id))? else {
        return Err(Error::Custom("World is not cached locally.".into()));
    };
    if row.id.trim().is_empty()
        || row.name.trim().is_empty()
        || row.author_id.trim().is_empty()
        || row.author_name.trim().is_empty()
        || row.image_url.trim().is_empty()
    {
        return Err(Error::Custom("World cache entry is incomplete.".into()));
    }

    let world = payload_world_from_row(&row, &HashMap::new());
    let owner_hint = share_collection_owner_hint(current_user_id);
    let owner_token = get_or_create_share_owner_token(store, remote, current_user_id).await?;
    let payload = WorldOpenRegisterPayload {
        schema: 1,
        owner_hint,
        world: WorldOpenRegisterWorld {
            world_id: world.world_id,
            author_id: world.author_id,
            name: world.name,
            author_name: world.author_name,
            created_at: world.created_at,
            image_url: world.image_url,
            thumbnail_image_url: world.thumbnail_image_url,
            description: world.description,
            release_status: world.release_status,
            updated_at: world.updated_at,
            version: world.version,
        },
    };
    match remote.register_world(&owner_token, &payload).await {
        Ok(()) => Ok(()),
        Err(WorldCollectionRemoteError::Unauthorized(_)) => {
            let owner_token = reissue_share_owner_token(store, remote, current_user_id).await?;
            Ok(remote.register_world(&owner_token, &payload).await?)
        }
        Err(error) => Err(error.into()),
    }
}

#[cfg(test)]
mod tests {
    use std::collections::VecDeque;
    use std::sync::{
        atomic::{AtomicUsize, Ordering},
        Mutex,
    };

    use serde_json::{json, Value};
    use vrcx_0_application_core::Error;
    use vrcx_0_contracts::world_collections::{
        WorldCollectionCreatePayload, WorldCollectionCreateResponse,
        WorldCollectionSnapshotResponse, WorldCollectionTokenMintResponse,
        WorldOpenRegisterPayload,
    };
    use vrcx_0_contracts::WorldSummaryOutput;
    use vrcx_0_core::ReleaseStatus;

    use super::super::ports::{
        WorldCollectionFuture, WorldCollectionRemote, WorldCollectionRemoteError,
        WorldCollectionStore, WorldMemo,
    };
    use super::super::CLOUD_CREDENTIAL_REQUIRED_MESSAGE;
    use super::register_world_open_share;

    struct FakeStore {
        tokens: Mutex<Value>,
        license_key: Option<String>,
        world: Option<WorldSummaryOutput>,
    }

    impl WorldCollectionStore for FakeStore {
        fn world_summaries(&self, _world_ids: &[String]) -> Result<Vec<WorldSummaryOutput>, Error> {
            Ok(Vec::new())
        }

        fn world_memos(&self, _world_ids: &[String]) -> Result<Vec<WorldMemo>, Error> {
            Ok(Vec::new())
        }

        fn world_summary(&self, world_id: &str) -> Result<Option<WorldSummaryOutput>, Error> {
            Ok(self
                .world
                .as_ref()
                .filter(|world| world.id == world_id)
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

    struct RetryRemote {
        mint_tokens: Mutex<VecDeque<String>>,
        mint_calls: AtomicUsize,
        register_calls: AtomicUsize,
        register_tokens: Mutex<Vec<String>>,
        register_errors: Mutex<VecDeque<WorldCollectionRemoteError>>,
    }

    impl RetryRemote {
        fn new(mint_tokens: Vec<String>, register_errors: Vec<WorldCollectionRemoteError>) -> Self {
            Self {
                mint_tokens: Mutex::new(mint_tokens.into()),
                mint_calls: AtomicUsize::new(0),
                register_calls: AtomicUsize::new(0),
                register_tokens: Mutex::new(Vec::new()),
                register_errors: Mutex::new(register_errors.into()),
            }
        }

        fn register_tokens(&self) -> Vec<String> {
            self.register_tokens
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .clone()
        }
    }

    impl WorldCollectionRemote for RetryRemote {
        fn mint_token<'a>(
            &'a self,
            _owner_hint: &'a str,
            _cloud_credential: &'a str,
        ) -> WorldCollectionFuture<'a, WorldCollectionTokenMintResponse> {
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
            _token: &'a str,
            _payload: &'a WorldCollectionCreatePayload,
        ) -> WorldCollectionFuture<'a, WorldCollectionCreateResponse> {
            Box::pin(async { unreachable!() })
        }

        fn fetch_collection<'a>(
            &'a self,
            _id: &'a str,
        ) -> WorldCollectionFuture<'a, WorldCollectionSnapshotResponse> {
            Box::pin(async { unreachable!() })
        }

        fn register_world<'a>(
            &'a self,
            token: &'a str,
            _payload: &'a WorldOpenRegisterPayload,
        ) -> WorldCollectionFuture<'a, ()> {
            Box::pin(async move {
                self.register_calls.fetch_add(1, Ordering::SeqCst);
                self.register_tokens
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner())
                    .push(token.to_string());
                if let Some(error) = self
                    .register_errors
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner())
                    .pop_front()
                {
                    return Err(error);
                }
                Ok(())
            })
        }

        fn list_my_collections<'a>(&'a self, _token: &'a str) -> WorldCollectionFuture<'a, ()> {
            Box::pin(async { unreachable!() })
        }
    }

    const WORLD_ID: &str = "wrld_11111111-1111-1111-1111-111111111111";

    fn valid_token() -> String {
        format!("w1.{}", "A".repeat(43))
    }

    fn refreshed_token() -> String {
        format!("w1.{}", "B".repeat(43))
    }

    fn sample_store() -> FakeStore {
        FakeStore {
            tokens: Mutex::new(json!({ "usr_current": valid_token() })),
            license_key: Some("DLCX-CLOUD-KEY".into()),
            world: Some(WorldSummaryOutput {
                id: WORLD_ID.into(),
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
            }),
        }
    }

    #[tokio::test]
    async fn register_401_reissues_token_and_retries_once() {
        let store = sample_store();
        let remote = RetryRemote::new(
            vec![refreshed_token()],
            vec![WorldCollectionRemoteError::Unauthorized(
                "world open register returned HTTP 401 Unauthorized".into(),
            )],
        );

        register_world_open_share(&store, &remote, "usr_current", WORLD_ID)
            .await
            .unwrap();

        assert_eq!(remote.mint_calls.load(Ordering::SeqCst), 1);
        assert_eq!(remote.register_calls.load(Ordering::SeqCst), 2);
        assert_eq!(
            remote.register_tokens(),
            vec![valid_token(), refreshed_token()]
        );
        assert_eq!(
            store.read_owner_tokens().unwrap(),
            json!({ "usr_current": refreshed_token() })
        );
    }

    #[tokio::test]
    async fn register_stops_after_one_retry_when_401_repeats() {
        let store = sample_store();
        let remote = RetryRemote::new(
            vec![refreshed_token()],
            vec![
                WorldCollectionRemoteError::Unauthorized(
                    "world open register returned HTTP 401 Unauthorized".into(),
                ),
                WorldCollectionRemoteError::Unauthorized(
                    "world open register returned HTTP 401 Unauthorized".into(),
                ),
            ],
        );

        let error = register_world_open_share(&store, &remote, "usr_current", WORLD_ID)
            .await
            .unwrap_err();

        assert!(error.to_string().contains("401 Unauthorized"));
        assert_eq!(remote.mint_calls.load(Ordering::SeqCst), 1);
        assert_eq!(remote.register_calls.load(Ordering::SeqCst), 2);
        assert_eq!(
            remote.register_tokens(),
            vec![valid_token(), refreshed_token()]
        );
    }

    #[tokio::test]
    async fn register_403_does_not_reissue_token() {
        let store = sample_store();
        let remote = RetryRemote::new(
            vec![refreshed_token()],
            vec![WorldCollectionRemoteError::Other(
                "world open register returned HTTP 403 Forbidden".into(),
            )],
        );

        let error = register_world_open_share(&store, &remote, "usr_current", WORLD_ID)
            .await
            .unwrap_err();

        assert!(error.to_string().contains("403 Forbidden"));
        assert_eq!(remote.mint_calls.load(Ordering::SeqCst), 0);
        assert_eq!(remote.register_calls.load(Ordering::SeqCst), 1);
        assert_eq!(remote.register_tokens(), vec![valid_token()]);
        assert_eq!(
            store.read_owner_tokens().unwrap(),
            json!({ "usr_current": valid_token() })
        );
    }
}
