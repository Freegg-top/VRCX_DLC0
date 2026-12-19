use futures_util::future::BoxFuture;

use serde_json::Value;
use vrcx_0_application_core::{Error, Result};
use vrcx_0_contracts::world_collections::{
    WorldCollectionCreatePayload, WorldCollectionCreateResponse, WorldCollectionSnapshotResponse,
    WorldCollectionTokenMintResponse, WorldOpenRegisterPayload,
};
use vrcx_0_contracts::WorldSummaryOutput;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WorldMemo {
    pub world_id: String,
    pub memo: String,
}

pub trait WorldCollectionStore: Send + Sync {
    fn world_summaries(&self, world_ids: &[String]) -> Result<Vec<WorldSummaryOutput>>;
    fn world_memos(&self, world_ids: &[String]) -> Result<Vec<WorldMemo>>;
    fn world_summary(&self, world_id: &str) -> Result<Option<WorldSummaryOutput>>;
    fn read_owner_tokens(&self) -> Result<Value>;
    fn write_owner_tokens(&self, owner_tokens: &Value) -> Result<()>;
    /// 用户在设置里配置的云端凭证（卡密 / Token），用于向我们的合集服务申请分享 token。
    /// 未配置时返回可展示给用户的错误说明。
    fn license_key(&self) -> Result<String>;
}

#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum WorldCollectionRemoteError {
    #[error("{0}")]
    Unauthorized(String),
    #[error("{0}")]
    Other(String),
}

impl From<WorldCollectionRemoteError> for Error {
    fn from(error: WorldCollectionRemoteError) -> Self {
        match error {
            WorldCollectionRemoteError::Unauthorized(message)
            | WorldCollectionRemoteError::Other(message) => Self::Custom(message),
        }
    }
}

pub type WorldCollectionFuture<'a, T> =
    BoxFuture<'a, std::result::Result<T, WorldCollectionRemoteError>>;

pub trait WorldCollectionRemote: Send + Sync {
    fn mint_token<'a>(
        &'a self,
        owner_hint: &'a str,
        cloud_credential: &'a str,
    ) -> WorldCollectionFuture<'a, WorldCollectionTokenMintResponse>;
    fn create_collection<'a>(
        &'a self,
        token: &'a str,
        payload: &'a WorldCollectionCreatePayload,
    ) -> WorldCollectionFuture<'a, WorldCollectionCreateResponse>;
    fn fetch_collection<'a>(
        &'a self,
        id: &'a str,
    ) -> WorldCollectionFuture<'a, WorldCollectionSnapshotResponse>;
    fn register_world<'a>(
        &'a self,
        token: &'a str,
        payload: &'a WorldOpenRegisterPayload,
    ) -> WorldCollectionFuture<'a, ()>;
    fn list_my_collections<'a>(&'a self, token: &'a str) -> WorldCollectionFuture<'a, ()>;
}
