use futures_util::future::BoxFuture;

use vrcx_0_application_core::Result;
use vrcx_0_contracts::vrchat_api::VrchatRequest;
use vrcx_0_core::json::RawJson;

pub trait MediaUploadPreprocessor: Send + Sync {
    fn prepare(&self, input: VrchatRequest) -> Result<VrchatRequest>;
}

#[derive(Clone, Debug)]
pub struct LegacyMediaUploadRequest {
    pub endpoint: String,
    pub entity_id: String,
    pub source_file_id: String,
    pub base64_file: String,
    pub file_size_in_bytes: Option<i64>,
    pub kind: LegacyEntityImageKind,
}

#[derive(Clone, Debug)]
pub struct LegacyMediaUploadResult {
    pub entity: RawJson,
    pub image_url: String,
    pub file_id: String,
    pub file_version: i64,
}

pub type LegacyMediaUploadFuture<'a> = BoxFuture<'a, Result<LegacyMediaUploadResult>>;

pub type LegacyMediaUploadGateFuture<'a> = BoxFuture<'a, Result<()>>;

pub trait LegacyMediaUploadGate: Send + Sync {
    fn before_request(&self) -> LegacyMediaUploadGateFuture<'_>;
    fn after_request(&self) -> Result<()>;
}

pub trait LegacyMediaUploadPort: Send + Sync {
    fn upload<'a>(
        &'a self,
        request: LegacyMediaUploadRequest,
        gate: &'a dyn LegacyMediaUploadGate,
    ) -> LegacyMediaUploadFuture<'a>;
}

pub struct LegacyMediaUploadDeps<'a> {
    pub(crate) port: &'a dyn LegacyMediaUploadPort,
    pub(crate) session: LegacyMediaUploadSession<'a>,
}

/// 一次 legacy 媒体上传的执行身份。
pub(crate) enum LegacyMediaUploadSession<'a> {
    /// 活跃会话：端点取主会话快照，全链路经过 mutation gate（零回归）。
    Active(vrcx_0_application_core::AuthenticatedMutationContext<'a>),
    /// 指定已保存账号：端点取该账号 saved credentials，由隔离客户端发出。
    Acting(crate::accounts::ActingRequest<'a>),
}

impl<'a> LegacyMediaUploadDeps<'a> {
    pub fn new(
        port: &'a dyn LegacyMediaUploadPort,
        mutation: vrcx_0_application_core::AuthenticatedMutationContext<'a>,
    ) -> Self {
        Self {
            port,
            session: LegacyMediaUploadSession::Active(mutation),
        }
    }

    /// 以指定已保存账号身份上传：端点取该账号 saved credentials，
    /// 请求由该账号的隔离客户端发出（401 / 403 由 `ActingAccountClient`
    /// 统一转成「该账号凭据已过期，请重新登录」）。
    pub fn for_acting(
        port: &'a dyn LegacyMediaUploadPort,
        acting: crate::accounts::ActingRequest<'a>,
    ) -> Self {
        Self {
            port,
            session: LegacyMediaUploadSession::Acting(acting),
        }
    }

    pub(crate) fn endpoint(&self) -> Result<String> {
        match &self.session {
            LegacyMediaUploadSession::Active(mutation) => Ok(mutation.scope().endpoint.clone()),
            LegacyMediaUploadSession::Acting(acting) => acting.endpoint(),
        }
    }
}

pub struct LegacyEntityImageUploadInput {
    pub entity_id: String,
    pub image_url: String,
    pub base64_file: String,
    pub file_size_in_bytes: Option<i64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LegacyEntityImageKind {
    Avatar,
    World,
}

impl LegacyEntityImageKind {
    pub fn label(self) -> &'static str {
        match self {
            Self::Avatar => "Avatar",
            Self::World => "World",
        }
    }
}
