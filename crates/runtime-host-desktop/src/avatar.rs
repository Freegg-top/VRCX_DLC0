use std::sync::Arc;

use crate::Result;
use serde_json::Value;
use vrcx_0_application::accounts::{resolve_acting, ActingAccountClient};
use vrcx_0_application::avatars::{
    self as application, AvatarModerationDeps, AvatarModerationRuntime, AvatarRemote,
    AvatarRemoteMutation, AvatarRemoteMutationDeps, AvatarSelectionMutationOutcome,
    MyAvatarByIdInput, MyAvatarsDeps, MyAvatarsInput,
};
use vrcx_0_application::remote::AvatarUpdateRequest;
use vrcx_0_application_core::{
    AuthenticatedMutationContext, AvatarCache, RemoteMutationGate, RuntimeAuthScope,
};
use vrcx_0_application_realtime::RealtimeHostRuntime;
use vrcx_0_contracts::vrchat_api::VrchatResponse;
use vrcx_0_core::OwnerId;

#[derive(Clone)]
pub struct DesktopAvatarRuntime {
    pub(crate) application_adapter: vrcx_0_outbound_adapters::LocalAvatarApplicationAdapter,
    pub(crate) remote: Arc<dyn AvatarRemote>,
    pub(crate) realtime: Arc<RealtimeHostRuntime>,
    pub(crate) avatar_cache: Arc<AvatarCache>,
    pub(crate) avatar_moderation: AvatarModerationRuntime,
    pub(crate) auth_scope: RuntimeAuthScope,
    pub(crate) remote_mutations: Arc<RemoteMutationGate>,
    /// 动作身份（多账号）：以指定已保存账号执行「我的模型」读写。
    pub(crate) acting: Arc<dyn ActingAccountClient>,
}

impl DesktopAvatarRuntime {
    fn mutation_deps<'a>(
        &'a self,
        acting_user_id: Option<&'a OwnerId>,
    ) -> Result<AvatarRemoteMutationDeps<'a>> {
        let mutation = AuthenticatedMutationContext::capture(
            &self.auth_scope,
            &self.remote_mutations,
            "Avatar mutation",
        )?;
        let deps = AvatarRemoteMutationDeps::new(
            &self.application_adapter,
            self.remote.as_ref(),
            &self.realtime,
            &self.avatar_cache,
            &self.avatar_moderation,
            mutation,
        );
        // 缺省 / 与活跃账号相同 → 主会话（零回归）；其他账号 → 隔离客户端。
        let active_user_id = self.auth_scope.snapshot().current_user_id;
        match resolve_acting(Some(self.acting.as_ref()), acting_user_id, &active_user_id)? {
            Some(acting) => Ok(deps.with_acting(acting)),
            None => Ok(deps),
        }
    }

    /// 我提交过的模型举报记录。
    ///
    /// `acting_user_id` 为 Some(其他已保存账号) 时用该账号的隔离客户端取数；
    /// 缺省 / 空 / 与会话账号相同 → 主会话（零回归）。
    pub async fn moderations(&self, acting_user_id: Option<&OwnerId>) -> Result<VrchatResponse> {
        let mut deps = AvatarModerationDeps::new(self.remote.as_ref(), &self.auth_scope);
        let active_user_id = self.auth_scope.snapshot().current_user_id;
        if let Some(acting) =
            resolve_acting(Some(self.acting.as_ref()), acting_user_id, &active_user_id)?
        {
            deps = deps.with_acting(acting);
        }
        Ok(application::get_avatar_moderations(
            &self.avatar_moderation,
            deps,
            "app__vrchat_avatar_moderations_get",
            "Getting avatar moderations.",
        )
        .await?)
    }

    pub async fn select(
        &self,
        avatar_id: String,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<AvatarSelectionMutationOutcome> {
        let deps = self.mutation_deps(acting_user_id)?;
        let avatar_id = avatar_id.trim().to_string();
        Ok(application::select_avatar(
            &deps,
            "app__vrchat_avatar_select",
            format!("Selecting avatar {avatar_id}."),
            AvatarRemoteMutation::Select {
                avatar_id,
                fallback: false,
            },
        )
        .await?)
    }

    pub async fn select_fallback(
        &self,
        avatar_id: String,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<AvatarSelectionMutationOutcome> {
        let deps = self.mutation_deps(acting_user_id)?;
        let avatar_id = avatar_id.trim().to_string();
        Ok(application::select_avatar(
            &deps,
            "app__vrchat_avatar_select_fallback",
            format!("Selecting fallback avatar {avatar_id}."),
            AvatarRemoteMutation::Select {
                avatar_id,
                fallback: true,
            },
        )
        .await?)
    }

    pub async fn save(
        &self,
        avatar_id: String,
        params: AvatarUpdateRequest,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<VrchatResponse> {
        let deps = self.mutation_deps(acting_user_id)?;
        let avatar_id = avatar_id.trim().to_string();
        Ok(application::save_avatar(
            &deps,
            "app__vrchat_avatar_save",
            format!("Saving avatar {avatar_id}."),
            AvatarRemoteMutation::Save { avatar_id, params },
        )
        .await?)
    }

    pub async fn delete(
        &self,
        avatar_id: String,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<VrchatResponse> {
        let deps = self.mutation_deps(acting_user_id)?;
        let avatar_id = avatar_id.trim().to_string();
        Ok(application::delete_avatar(
            &deps,
            avatar_id.clone(),
            "app__vrchat_avatar_delete",
            format!("Deleting avatar {avatar_id}."),
            AvatarRemoteMutation::Delete {
                avatar_id: avatar_id.clone(),
            },
        )
        .await?)
    }

    pub async fn create_impostor(
        &self,
        avatar_id: String,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<VrchatResponse> {
        let deps = self.mutation_deps(acting_user_id)?;
        let avatar_id = avatar_id.trim().to_string();
        Ok(application::execute_avatar_remote_mutation(
            &deps,
            "app__vrchat_avatar_impostor_create",
            format!("Creating avatar impostor for {avatar_id}."),
            AvatarRemoteMutation::CreateImpostor { avatar_id },
        )
        .await?)
    }

    pub async fn delete_impostor(
        &self,
        avatar_id: String,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<VrchatResponse> {
        let deps = self.mutation_deps(acting_user_id)?;
        let avatar_id = avatar_id.trim().to_string();
        Ok(application::execute_avatar_remote_mutation(
            &deps,
            "app__vrchat_avatar_impostor_delete",
            format!("Deleting avatar impostor for {avatar_id}."),
            AvatarRemoteMutation::DeleteImpostor { avatar_id },
        )
        .await?)
    }

    pub async fn send_moderation(
        &self,
        avatar_id: String,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<VrchatResponse> {
        let deps = self.mutation_deps(acting_user_id)?;
        let avatar_id = avatar_id.trim().to_string();
        Ok(application::execute_avatar_moderation_mutation(
            &deps,
            "app__vrchat_avatar_moderation_send",
            format!("Sending avatar moderation block for {avatar_id}."),
            AvatarRemoteMutation::SendModeration { avatar_id },
        )
        .await?)
    }

    pub async fn delete_moderation(
        &self,
        avatar_id: String,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<VrchatResponse> {
        let deps = self.mutation_deps(acting_user_id)?;
        let avatar_id = avatar_id.trim().to_string();
        Ok(application::execute_avatar_moderation_mutation(
            &deps,
            "app__vrchat_avatar_moderation_delete",
            format!("Deleting avatar moderation block for {avatar_id}."),
            AvatarRemoteMutation::DeleteModeration { avatar_id },
        )
        .await?)
    }

    fn my_avatars_deps(&self) -> Result<MyAvatarsDeps<'_>> {
        let expected_scope = self.auth_scope.snapshot();
        if !expected_scope.active || expected_scope.current_user_id.trim().is_empty() {
            return Err(vrcx_0_application_core::Error::Custom(
                "My avatars query requires an authenticated session.".into(),
            )
            .into());
        }
        Ok(MyAvatarsDeps::new(
            &self.application_adapter,
            self.remote.as_ref(),
            &self.auth_scope,
            expected_scope,
        )
        .with_acting(self.acting.as_ref()))
    }

    pub async fn my_avatars(&self, input: MyAvatarsInput) -> Result<Vec<Value>> {
        Ok(application::get_my_avatars(&self.my_avatars_deps()?, input).await?)
    }

    pub async fn my_avatar_by_id(&self, input: MyAvatarByIdInput) -> Result<Option<Value>> {
        Ok(application::get_my_avatar_by_id(&self.my_avatars_deps()?, input).await?)
    }
}
