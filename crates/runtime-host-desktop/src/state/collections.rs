use vrcx_0_application::collections::{
    prepare_shared_collection_manager_token, register_world_open_share, share_collection_create,
    ShareCollectionCreateInput, ShareCollectionCreateResult, ShareCollectionDeps,
    SharedCollectionImportStartInput, SharedCollectionImportStatus, WorldCollectionRemote,
    WorldCollectionStore,
};
use vrcx_0_composition::Result;

use super::{DesktopRuntimeHostState, SHARE_EDITOR_ORIGIN};

impl DesktopRuntimeHostState {
    pub async fn share_collection_create(
        &self,
        input: ShareCollectionCreateInput,
    ) -> Result<ShareCollectionCreateResult> {
        let identity = self.runtime.desktop_assembly().auth_scope().identity();
        Ok(share_collection_create(
            ShareCollectionDeps::new(
                &self.world_collections,
                &self.world_collections,
                &identity.user_id,
                &identity.display_name,
            ),
            input,
        )
        .await?)
    }

    pub async fn open_shared_collection_manager(&self) -> Result<()> {
        let auth_scope = self.runtime.desktop_assembly().auth_scope().snapshot();
        Ok(open_shared_collection_manager_with(
            &self.world_collections,
            &self.world_collections,
            &auth_scope.current_user_id,
            |url| {
                vrcx_0_host_desktop::shell_actions::open_link(url)
                    .map_err(|error| error.to_string())
            },
        )
        .await?)
    }

    pub async fn register_world_open_share(&self, world_id: String) {
        let auth_scope = self.runtime.desktop_assembly().auth_scope().snapshot();
        if let Err(error) = register_world_open_share(
            &self.world_collections,
            &self.world_collections,
            &auth_scope.current_user_id,
            &world_id,
        )
        .await
        {
            tracing::warn!(error = %error, "app__world_open_register: best-effort registration failed");
        }
    }

    pub async fn preview_shared_collection(
        &self,
        id: &str,
    ) -> Result<vrcx_0_application::collections::ImportPreview> {
        Ok(
            vrcx_0_application::collections::preview_shared_collection(&self.world_collections, id)
                .await?,
        )
    }

    pub fn start_shared_collection_import(
        &self,
        input: SharedCollectionImportStartInput,
    ) -> Result<SharedCollectionImportStatus> {
        Ok(self.runtime.shared_collection_import().start(input)?)
    }

    pub fn shared_collection_import_status(&self) -> SharedCollectionImportStatus {
        self.runtime.shared_collection_import().status()
    }

    pub fn start_note_export(
        &self,
        input: vrcx_0_application::social::NoteExportStartInput,
    ) -> Result<vrcx_0_application::social::NoteExportStatus> {
        Ok(self.runtime.note_export().start(input)?)
    }

    pub fn note_export_status(&self) -> vrcx_0_application::social::NoteExportStatus {
        self.runtime.note_export().status()
    }

    pub fn cancel_note_export(&self) -> vrcx_0_application::social::NoteExportStatus {
        self.runtime.note_export().cancel()
    }
}

fn shared_collection_manage_url(owner_token: &str) -> String {
    format!("{SHARE_EDITOR_ORIGIN}/collections/mine#k={owner_token}")
}

async fn open_shared_collection_manager_with(
    store: &dyn WorldCollectionStore,
    remote: &dyn WorldCollectionRemote,
    user_id: &str,
    open_link: impl FnOnce(&str) -> std::result::Result<(), String>,
) -> vrcx_0_application_core::Result<()> {
    let owner_token = prepare_shared_collection_manager_token(store, remote, user_id).await?;
    let url = shared_collection_manage_url(&owner_token);
    open_link(&url).map_err(vrcx_0_application_core::Error::Custom)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::collections::VecDeque;
    use std::sync::{
        atomic::{AtomicUsize, Ordering},
        Mutex,
    };

    use serde_json::{json, Value};
    use vrcx_0_application::collections::{
        WorldCollectionFuture, WorldCollectionRemote, WorldCollectionRemoteError,
        WorldCollectionStore, WorldMemo, CLOUD_CREDENTIAL_REQUIRED_MESSAGE,
    };
    use vrcx_0_application_core::Error;
    use vrcx_0_contracts::world_collections::{
        WorldCollectionCreatePayload, WorldCollectionCreateResponse,
        WorldCollectionSnapshotResponse, WorldCollectionTokenMintResponse,
        WorldOpenRegisterPayload,
    };
    use vrcx_0_contracts::WorldSummaryOutput;

    use super::{open_shared_collection_manager_with, shared_collection_manage_url};

    struct FakeStore {
        tokens: Mutex<Value>,
        license_key: Option<String>,
    }

    impl FakeStore {
        fn with_token(token: &str) -> Self {
            Self {
                tokens: Mutex::new(json!({ "usr_current": token })),
                license_key: Some("DLCX-CLOUD-KEY".into()),
            }
        }
    }

    impl WorldCollectionStore for FakeStore {
        fn world_summaries(
            &self,
            _world_ids: &[String],
        ) -> std::result::Result<Vec<WorldSummaryOutput>, Error> {
            Ok(Vec::new())
        }

        fn world_memos(&self, _world_ids: &[String]) -> std::result::Result<Vec<WorldMemo>, Error> {
            Ok(Vec::new())
        }

        fn world_summary(
            &self,
            _world_id: &str,
        ) -> std::result::Result<Option<WorldSummaryOutput>, Error> {
            Ok(None)
        }

        fn read_owner_tokens(&self) -> std::result::Result<Value, Error> {
            Ok(self
                .tokens
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .clone())
        }

        fn write_owner_tokens(&self, owner_tokens: &Value) -> std::result::Result<(), Error> {
            *self
                .tokens
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner()) = owner_tokens.clone();
            Ok(())
        }

        fn license_key(&self) -> std::result::Result<String, Error> {
            match self.license_key.as_deref() {
                Some(key) if !key.trim().is_empty() => Ok(key.trim().to_string()),
                _ => Err(Error::Custom(CLOUD_CREDENTIAL_REQUIRED_MESSAGE.into())),
            }
        }
    }

    struct FakeRemote {
        mint_tokens: Mutex<VecDeque<String>>,
        mint_calls: AtomicUsize,
        list_tokens: Mutex<Vec<String>>,
        list_results: Mutex<VecDeque<std::result::Result<(), WorldCollectionRemoteError>>>,
    }

    impl FakeRemote {
        fn new(
            mint_tokens: Vec<String>,
            list_results: Vec<std::result::Result<(), WorldCollectionRemoteError>>,
        ) -> Self {
            Self {
                mint_tokens: Mutex::new(mint_tokens.into()),
                mint_calls: AtomicUsize::new(0),
                list_tokens: Mutex::new(Vec::new()),
                list_results: Mutex::new(list_results.into()),
            }
        }

        fn list_tokens(&self) -> Vec<String> {
            self.list_tokens
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .clone()
        }
    }

    impl WorldCollectionRemote for FakeRemote {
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
                    .expect("test should provide a minted token");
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
            _token: &'a str,
            _payload: &'a WorldOpenRegisterPayload,
        ) -> WorldCollectionFuture<'a, ()> {
            Box::pin(async { unreachable!() })
        }

        fn list_my_collections<'a>(&'a self, token: &'a str) -> WorldCollectionFuture<'a, ()> {
            Box::pin(async move {
                self.list_tokens
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner())
                    .push(token.to_string());
                self.list_results
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner())
                    .pop_front()
                    .unwrap_or(Ok(()))
            })
        }
    }

    fn valid_token() -> String {
        format!("w1.{}", "A".repeat(43))
    }

    fn refreshed_token() -> String {
        format!("w1.{}", "B".repeat(43))
    }

    fn unauthorized_error() -> WorldCollectionRemoteError {
        WorldCollectionRemoteError::Unauthorized(
            "share collection mine list returned HTTP 401 Unauthorized".into(),
        )
    }

    async fn open_manager(
        store: &FakeStore,
        remote: &FakeRemote,
    ) -> (std::result::Result<(), Error>, Vec<String>) {
        let opened = Mutex::new(Vec::new());
        let result = open_shared_collection_manager_with(store, remote, "usr_current", |url| {
            opened
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .push(url.to_string());
            Ok(())
        })
        .await;
        let opened = opened
            .into_inner()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        (result, opened)
    }

    #[test]
    fn manage_share_url_uses_our_service_collection_page() {
        let token = format!("w1.{}", "A".repeat(43));

        assert_eq!(
            shared_collection_manage_url(&token),
            format!("https://api.freegg.top/collections/mine#k={token}")
        );
    }

    #[tokio::test]
    async fn valid_cached_token_is_not_reissued_before_opening_manager() {
        let store = FakeStore::with_token(&valid_token());
        let remote = FakeRemote::new(Vec::new(), vec![Ok(())]);

        let (result, opened) = open_manager(&store, &remote).await;

        result.unwrap();
        assert_eq!(opened, vec![shared_collection_manage_url(&valid_token())]);
        assert_eq!(remote.mint_calls.load(Ordering::SeqCst), 0);
        assert_eq!(remote.list_tokens(), vec![valid_token()]);
        assert_eq!(
            store.read_owner_tokens().unwrap(),
            json!({ "usr_current": valid_token() })
        );
    }

    #[tokio::test]
    async fn manager_401_reissues_token_once_and_opens_with_new_token() {
        let store = FakeStore::with_token(&valid_token());
        let remote = FakeRemote::new(
            vec![refreshed_token()],
            vec![Err(unauthorized_error()), Ok(())],
        );

        let (result, opened) = open_manager(&store, &remote).await;

        result.unwrap();
        assert_eq!(
            opened,
            vec![shared_collection_manage_url(&refreshed_token())]
        );
        assert_eq!(remote.mint_calls.load(Ordering::SeqCst), 1);
        assert_eq!(remote.list_tokens(), vec![valid_token(), refreshed_token()]);
        assert_eq!(
            store.read_owner_tokens().unwrap(),
            json!({ "usr_current": refreshed_token() })
        );
    }

    #[tokio::test]
    async fn manager_still_opens_with_new_token_when_revalidation_returns_401() {
        let store = FakeStore::with_token(&valid_token());
        let remote = FakeRemote::new(
            vec![refreshed_token()],
            vec![Err(unauthorized_error()), Err(unauthorized_error())],
        );

        let (result, opened) = open_manager(&store, &remote).await;

        result.unwrap();
        assert_eq!(
            opened,
            vec![shared_collection_manage_url(&refreshed_token())]
        );
        assert_eq!(remote.mint_calls.load(Ordering::SeqCst), 1);
        assert_eq!(remote.list_tokens(), vec![valid_token(), refreshed_token()]);
        assert_eq!(
            store.read_owner_tokens().unwrap(),
            json!({ "usr_current": refreshed_token() })
        );
    }

    #[tokio::test]
    async fn manager_non_401_validation_error_opens_cached_token_without_reissue() {
        let store = FakeStore::with_token(&valid_token());
        let remote = FakeRemote::new(
            Vec::new(),
            vec![Err(WorldCollectionRemoteError::Other(
                "share collection mine list failed: network error".into(),
            ))],
        );

        let (result, opened) = open_manager(&store, &remote).await;

        result.unwrap();
        assert_eq!(opened, vec![shared_collection_manage_url(&valid_token())]);
        assert_eq!(remote.mint_calls.load(Ordering::SeqCst), 0);
        assert_eq!(remote.list_tokens(), vec![valid_token()]);
    }
}
