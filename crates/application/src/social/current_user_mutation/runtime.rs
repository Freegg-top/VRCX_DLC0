use futures_util::future::BoxFuture;

use std::sync::Arc;
use std::time::Duration;

use vrcx_0_application_core::{
    AuthenticatedMutationContext, RemoteMutationGate, Result, RuntimeAuthScope,
    RuntimeAuthScopeSnapshot,
};
use vrcx_0_contracts::vrchat_api::{VrchatResponse, VrchatScope};
use vrcx_0_core::OwnerId;

use super::types::{
    VrchatCurrentUserBadgeInput, VrchatCurrentUserProfileUpdateInput, VrchatCurrentUserTagsInput,
    VrchatCurrentUserUpdateInput,
};
use crate::accounts::{acting_client_unavailable, acting_target, ActingAccountClient};
use crate::social::ProfileBioStore;
use vrcx_0_contracts::vrchat_requests::{
    CurrentUserProfileUpdateRequest, CurrentUserUpdateRequest,
};

const CURRENT_USER_REMOTE_MUTATION_INTERVAL: Duration = Duration::from_millis(250);

pub type CurrentUserMutationFuture<'a> = BoxFuture<'a, Result<VrchatResponse>>;
pub type CurrentUserQueryInvalidationFuture<'a> = BoxFuture<'a, ()>;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CurrentUserMutationRequest {
    Profile(CurrentUserProfileUpdateRequest),
    User(CurrentUserUpdateRequest),
    Badge {
        badge_id: String,
        hidden: bool,
        showcased: bool,
    },
    AddTags(Vec<String>),
    RemoveTags(Vec<String>),
}

pub trait CurrentUserMutationPort: Send + Sync {
    fn execute<'a>(
        &'a self,
        scope: RuntimeAuthScopeSnapshot,
        request: CurrentUserMutationRequest,
    ) -> CurrentUserMutationFuture<'a>;

    fn invalidate_user_query<'a>(
        &'a self,
        scope: RuntimeAuthScopeSnapshot,
    ) -> CurrentUserQueryInvalidationFuture<'a>;
}

#[derive(Clone)]
pub struct CurrentUserMutationRuntime {
    auth_scope: RuntimeAuthScope,
    remote_mutations: Arc<RemoteMutationGate>,
    port: Arc<dyn CurrentUserMutationPort>,
    /// 动作身份端口（多账号）：`update_user` 的 `actingUserId` 走它。
    /// 缺省为 None，行为与引入动作身份前完全一致。
    acting: Option<Arc<dyn ActingAccountClient>>,
    /// 自身 bio 观察存储：保存资料后把 bio 记入自身资料变更日志。
    /// 缺省为 None（测试 / 精简宿主不记录），不影响既有行为。
    profile_bio: Option<Arc<dyn ProfileBioStore>>,
}

impl CurrentUserMutationRuntime {
    pub fn new(
        auth_scope: RuntimeAuthScope,
        remote_mutations: Arc<RemoteMutationGate>,
        port: Arc<dyn CurrentUserMutationPort>,
    ) -> Self {
        Self {
            auth_scope,
            remote_mutations,
            port,
            acting: None,
            profile_bio: None,
        }
    }

    /// 装配动作身份端口（生产接线；测试可省略）。
    pub fn with_acting(mut self, acting: Arc<dyn ActingAccountClient>) -> Self {
        self.acting = Some(acting);
        self
    }

    /// 装配自身 bio 观察存储（生产接线；测试可省略）。
    pub fn with_profile_bio(mut self, profile_bio: Arc<dyn ProfileBioStore>) -> Self {
        self.profile_bio = Some(profile_bio);
        self
    }

    pub async fn update_profile(
        &self,
        input: VrchatCurrentUserProfileUpdateInput,
    ) -> Result<VrchatResponse> {
        let bio = input.params.bio.clone();
        let response = self
            .execute(
                "Current-user profile mutation",
                CurrentUserMutationRequest::Profile(input.params),
                true,
            )
            .await?;
        if (200..300).contains(&response.status) {
            if let Some(bio) = bio {
                let owner = OwnerId::new(self.auth_scope.snapshot().current_user_id);
                if let Some(store) = self.profile_bio.as_ref() {
                    let observed_at = vrcx_0_core::time::now_iso();
                    if let Err(error) = store.observe_self_bio(&owner, &bio, &observed_at) {
                        tracing::warn!(
                            owner_user_id = owner.as_str(),
                            error = %error,
                            "failed to observe the self profile bio"
                        );
                    }
                }
            }
        }
        Ok(response)
    }

    pub async fn update_user(&self, input: VrchatCurrentUserUpdateInput) -> Result<VrchatResponse> {
        // 动作身份：以另一个已保存账号执行 status / statusDescription 修改。
        let active_user_id = self.auth_scope.snapshot().current_user_id;
        if let Some(acting_user_id) = acting_target(input.acting_user_id.as_ref(), &active_user_id)
        {
            return self.update_user_as(acting_user_id, input.params).await;
        }
        let params = input.params;
        self.execute(
            "Current-user mutation",
            CurrentUserMutationRequest::User(params),
            true,
        )
        .await
    }

    /// 以指定账号身份修改自身状态与签名（隔离客户端，不走主会话 mutation 门）。
    async fn update_user_as(
        &self,
        acting_user_id: &OwnerId,
        params: CurrentUserUpdateRequest,
    ) -> Result<VrchatResponse> {
        let Some(acting) = self.acting.as_ref() else {
            return Err(acting_client_unavailable());
        };
        let endpoint = acting.endpoint(acting_user_id)?;
        let (_, request) = vrcx_0_vrchat_protocol::users::current_user_update_input(
            endpoint,
            acting_user_id.as_str().to_string(),
            params,
        )?;
        acting
            .send(acting_user_id, request, VrchatScope::Vrchat)
            .await
    }

    pub async fn update_badge(&self, input: VrchatCurrentUserBadgeInput) -> Result<VrchatResponse> {
        self.execute(
            "Current-user badge mutation",
            CurrentUserMutationRequest::Badge {
                badge_id: input.badge_id,
                hidden: input.hidden,
                showcased: input.showcased,
            },
            false,
        )
        .await
    }

    pub async fn add_tags(&self, input: VrchatCurrentUserTagsInput) -> Result<VrchatResponse> {
        self.execute(
            "Current-user tags mutation",
            CurrentUserMutationRequest::AddTags(input.tags),
            true,
        )
        .await
    }

    pub async fn remove_tags(&self, input: VrchatCurrentUserTagsInput) -> Result<VrchatResponse> {
        self.execute(
            "Current-user tags mutation",
            CurrentUserMutationRequest::RemoveTags(input.tags),
            true,
        )
        .await
    }

    async fn execute(
        &self,
        label: &'static str,
        request: CurrentUserMutationRequest,
        invalidate_user_query: bool,
    ) -> Result<VrchatResponse> {
        let mutation = AuthenticatedMutationContext::capture(
            &self.auth_scope,
            self.remote_mutations.as_ref(),
            label,
        )?;
        let scope = mutation.scope().clone();
        let response = mutation
            .run_after_wait(CURRENT_USER_REMOTE_MUTATION_INTERVAL, || {
                self.port.execute(scope.clone(), request)
            })
            .await?;
        if invalidate_user_query && (200..300).contains(&response.status) {
            self.port.invalidate_user_query(scope).await;
        }
        Ok(response)
    }
}
