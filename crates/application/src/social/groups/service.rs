use super::types::{
    VrchatGroupGalleryCreateInput, VrchatGroupGalleryDeleteInput, VrchatGroupGalleryEditInput,
    VrchatGroupGalleryImageAddInput, VrchatGroupGalleryImageDeleteInput, VrchatGroupGalleryInput,
    VrchatGroupIdInput, VrchatGroupJoinRequestRespondInput, VrchatGroupJoinRequestsInput,
    VrchatGroupLogsInput, VrchatGroupMemberPropsInput, VrchatGroupMemberRoleInput,
    VrchatGroupMembersInput, VrchatGroupMembersSearchInput, VrchatGroupMembershipListInput,
    VrchatGroupPagedInput, VrchatGroupPostCreateInput, VrchatGroupPostDeleteInput,
    VrchatGroupPostEditInput, VrchatGroupProfileInput, VrchatGroupRepresentationInput,
    VrchatGroupRoleCreateInput, VrchatGroupRoleInput, VrchatGroupRoleUpdateInput,
    VrchatGroupTransferCancelInput, VrchatGroupTransferInput, VrchatGroupUpdateInput,
    VrchatGroupUserGroupsInput, VrchatGroupUserInput,
};
use crate::remote::VrchatRequestPort;
use std::{sync::Arc, time::Duration};
use vrcx_0_application_core::RuntimeOperationStatus;
use vrcx_0_application_core::RuntimeSyncEngine;
use vrcx_0_application_core::{
    is_remote_mutation_request, AuthenticatedMutationContext, RemoteMutationGate, Result,
};
use vrcx_0_application_core::{RuntimeAuthScope, RuntimeDiagnostics};
use vrcx_0_contracts::vrchat_api::{VrchatRequest, VrchatResponse, VrchatScope};
use vrcx_0_core::OwnerId;

use crate::accounts::{resolve_acting, ActingAccountClient, ActingRequest};

pub enum GroupRemoteRequest {
    GetGroup(VrchatGroupProfileInput),
    GetUserGroups(VrchatGroupUserGroupsInput),
    GetMembershipList(VrchatGroupMembershipListInput),
    GetPosts(VrchatGroupPagedInput),
    GetMembers(VrchatGroupMembersInput),
    GetMember(VrchatGroupUserInput),
    SearchMembers(VrchatGroupMembersSearchInput),
    GetGallery(VrchatGroupGalleryInput),
    CreateGallery(VrchatGroupGalleryCreateInput),
    EditGallery(VrchatGroupGalleryEditInput),
    DeleteGallery(VrchatGroupGalleryDeleteInput),
    AddGalleryImage(VrchatGroupGalleryImageAddInput),
    DeleteGalleryImage(VrchatGroupGalleryImageDeleteInput),
    GetBans(VrchatGroupPagedInput),
    GetInvites(VrchatGroupPagedInput),
    GetJoinRequests(VrchatGroupJoinRequestsInput),
    GetAuditLogTypes(VrchatGroupIdInput),
    GetLogs(VrchatGroupLogsInput),
    GetUserInstances(VrchatGroupUserGroupsInput),
    Update(VrchatGroupUpdateInput),
    Delete(VrchatGroupIdInput),
    CreatePost(VrchatGroupPostCreateInput),
    EditPost(VrchatGroupPostEditInput),
    DeletePost(VrchatGroupPostDeleteInput),
    Join(VrchatGroupIdInput),
    Leave(VrchatGroupIdInput),
    CancelRequest(VrchatGroupIdInput),
    SendInvite(VrchatGroupUserInput),
    Kick(VrchatGroupUserInput),
    Ban(VrchatGroupUserInput),
    Unban(VrchatGroupUserInput),
    AddRole(VrchatGroupMemberRoleInput),
    RemoveRole(VrchatGroupMemberRoleInput),
    DeleteInvite(VrchatGroupUserInput),
    RespondJoinRequest(VrchatGroupJoinRequestRespondInput),
    SetRepresentation(VrchatGroupRepresentationInput),
    SetMemberProps(VrchatGroupMemberPropsInput),
    Block(VrchatGroupIdInput),
    Unblock(VrchatGroupUserInput),
    DeclineInvite(VrchatGroupUserInput),
    GetRoles(VrchatGroupIdInput),
    GetPermissions(VrchatGroupIdInput),
    CreateRole(VrchatGroupRoleCreateInput),
    UpdateRole(VrchatGroupRoleUpdateInput),
    DeleteRole(VrchatGroupRoleInput),
    /// 群组转让可行性（动作身份来自命令尾参，构建后再写入 `GroupBuiltRequest`）。
    CheckTransfer(VrchatGroupTransferInput),
    /// 发起群组转让。
    Transfer(VrchatGroupTransferInput),
    /// 取消进行中的群组转让。
    CancelTransfer(VrchatGroupTransferCancelInput),
}

#[derive(Clone)]
pub struct GroupBuiltRequest {
    pub primary_id: String,
    pub secondary_id: Option<String>,
    pub tertiary_id: Option<String>,
    pub request: VrchatRequest,
    /// 动作身份（来自命令 input）；`None` = 主会话（零回归）。
    pub acting_user_id: Option<OwnerId>,
}

#[derive(Clone)]
pub struct GroupApiDeps {
    remote: Arc<dyn VrchatRequestPort>,
    pub diagnostics: RuntimeDiagnostics,
    pub sync: RuntimeSyncEngine,
    pub auth_scope: RuntimeAuthScope,
    pub remote_mutations: Arc<RemoteMutationGate>,
    /// 动作身份端口（多账号）：`actingUserId` 指定的副账号走隔离客户端。
    acting: Option<Arc<dyn ActingAccountClient>>,
}

impl GroupApiDeps {
    pub fn new(
        remote: Arc<dyn VrchatRequestPort>,
        diagnostics: RuntimeDiagnostics,
        sync: RuntimeSyncEngine,
        auth_scope: RuntimeAuthScope,
        remote_mutations: Arc<RemoteMutationGate>,
    ) -> Self {
        Self {
            remote,
            diagnostics,
            sync,
            auth_scope,
            remote_mutations,
            acting: None,
        }
    }

    /// 装配动作身份端口；缺省不装配时 `actingUserId` 会得到明确错误。
    pub fn with_acting(mut self, acting: Arc<dyn ActingAccountClient>) -> Self {
        self.acting = Some(acting);
        self
    }

    pub(super) fn acting_client(&self) -> Option<&dyn ActingAccountClient> {
        self.acting.as_deref()
    }

    /// 解析该次请求的动作身份（`Some` = 隔离客户端；`None` = 主会话）。
    pub(super) fn resolve_acting<'a>(
        &'a self,
        acting_user_id: Option<&'a OwnerId>,
    ) -> Result<Option<ActingRequest<'a>>> {
        let active_user_id = self.auth_scope.snapshot().current_user_id;
        resolve_acting(self.acting_client(), acting_user_id, &active_user_id)
    }
}

/// 按动作身份执行已构造的群组请求：
///
/// - 缺省 / 与活跃账号相同 → 主会话（`execute_group_api_raw`，与改造前逐字节一致）；
/// - 其他已保存账号 → 该账号的隔离客户端（不经过主会话 mutation gate / cookie jar）。
async fn execute_group_api_built(
    deps: &GroupApiDeps,
    built: GroupBuiltRequest,
) -> Result<VrchatResponse> {
    let GroupBuiltRequest {
        request,
        acting_user_id,
        ..
    } = built;
    match deps.resolve_acting(acting_user_id.as_ref())? {
        Some(acting) => acting.send(request, VrchatScope::Vrchat).await,
        None => execute_group_api_raw(deps, request).await,
    }
}

const GROUP_REMOTE_MUTATION_INTERVAL: Duration = Duration::from_millis(250);

pub(super) async fn execute_group_api_raw(
    deps: &GroupApiDeps,
    mut input: VrchatRequest,
) -> Result<VrchatResponse> {
    if is_remote_mutation_request(&input) {
        let mutation = AuthenticatedMutationContext::capture(
            &deps.auth_scope,
            &deps.remote_mutations,
            "Group mutation",
        )?;
        mutation.apply_scope_to_request(&mut input);
        return mutation
            .run_after_wait(GROUP_REMOTE_MUTATION_INTERVAL, || async move {
                deps.remote.send(input, VrchatScope::Vrchat).await
            })
            .await;
    }
    deps.remote.send(input, VrchatScope::Vrchat).await
}

pub(super) async fn execute_group_api(
    deps: &GroupApiDeps,
    command: &str,
    detail: impl Into<String>,
    built: GroupBuiltRequest,
) -> Result<VrchatResponse> {
    deps.diagnostics
        .record_command(command, RuntimeOperationStatus::Running, detail.into());
    let result = execute_group_api_built(deps, built).await;
    match &result {
        Ok(response) => {
            deps.diagnostics.record_command(
                command,
                RuntimeOperationStatus::Ok,
                format!("status={}", response.status),
            );
            let policy_class =
                vrcx_0_contracts::vrchat_api::classify_vrchat_response(response.status).class;
            deps.sync.record(
                "api",
                RuntimeOperationStatus::Ready,
                format!(
                    "{command} completed with status {}, class={policy_class}.",
                    response.status
                ),
                0,
            );
        }
        Err(error) => {
            deps.diagnostics.record_command(
                command,
                RuntimeOperationStatus::Error,
                error.to_string(),
            );
            deps.sync.record_failure("api", error.to_string());
        }
    }
    result
}

pub async fn get_group(
    deps: GroupApiDeps,
    input: VrchatGroupProfileInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::GetGroup(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_get",
        format!("Getting group {}.", built.primary_id),
        built,
    )
    .await
}

pub async fn get_user_groups(
    deps: GroupApiDeps,
    input: VrchatGroupUserGroupsInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::GetUserGroups(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_user_groups_get",
        format!("Getting groups for user {}.", built.primary_id),
        built,
    )
    .await
}

pub async fn get_membership_list(
    deps: GroupApiDeps,
    input: VrchatGroupMembershipListInput,
) -> Result<VrchatResponse> {
    let status = input.status;
    let built = GroupRemoteRequest::GetMembershipList(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_membership_list_get",
        format!(
            "Getting {} groups for user {}.",
            status.as_str(),
            built.primary_id
        ),
        built,
    )
    .await
}

pub async fn get_posts(deps: GroupApiDeps, input: VrchatGroupPagedInput) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::GetPosts(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_posts_get",
        format!("Getting posts for group {}.", built.primary_id),
        built,
    )
    .await
}

pub async fn get_members(
    deps: GroupApiDeps,
    input: VrchatGroupMembersInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::GetMembers(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_members_get",
        format!("Getting members for group {}.", built.primary_id),
        built,
    )
    .await
}

pub async fn search_members(
    deps: GroupApiDeps,
    input: VrchatGroupMembersSearchInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::SearchMembers(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_members_search",
        format!("Searching members for group {}.", built.primary_id),
        built,
    )
    .await
}

pub async fn get_gallery(
    deps: GroupApiDeps,
    input: VrchatGroupGalleryInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::GetGallery(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_gallery_get",
        format!(
            "Getting gallery {} for group {}.",
            built.secondary_id.as_deref().unwrap_or_default(),
            built.primary_id
        ),
        built,
    )
    .await
}

pub async fn create_gallery(
    deps: GroupApiDeps,
    input: VrchatGroupGalleryCreateInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::CreateGallery(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_gallery_create",
        format!("Creating gallery in group {}.", built.primary_id),
        built,
    )
    .await
}

pub async fn edit_gallery(
    deps: GroupApiDeps,
    input: VrchatGroupGalleryEditInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::EditGallery(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_gallery_edit",
        format!(
            "Editing gallery {} in group {}.",
            built.secondary_id.as_deref().unwrap_or_default(),
            built.primary_id
        ),
        built,
    )
    .await
}

pub async fn delete_gallery(
    deps: GroupApiDeps,
    input: VrchatGroupGalleryDeleteInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::DeleteGallery(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_gallery_delete",
        format!(
            "Deleting gallery {} in group {}.",
            built.secondary_id.as_deref().unwrap_or_default(),
            built.primary_id
        ),
        built,
    )
    .await
}

pub async fn add_gallery_image(
    deps: GroupApiDeps,
    input: VrchatGroupGalleryImageAddInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::AddGalleryImage(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_gallery_image_add",
        format!(
            "Adding image to gallery {} in group {}.",
            built.secondary_id.as_deref().unwrap_or_default(),
            built.primary_id
        ),
        built,
    )
    .await
}

pub async fn delete_gallery_image(
    deps: GroupApiDeps,
    input: VrchatGroupGalleryImageDeleteInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::DeleteGalleryImage(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_gallery_image_delete",
        format!(
            "Deleting image {} from gallery {} in group {}.",
            built.tertiary_id.as_deref().unwrap_or_default(),
            built.secondary_id.as_deref().unwrap_or_default(),
            built.primary_id
        ),
        built,
    )
    .await
}

pub async fn get_bans(deps: GroupApiDeps, input: VrchatGroupPagedInput) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::GetBans(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_bans_get",
        format!("Getting bans for group {}.", built.primary_id),
        built,
    )
    .await
}

pub async fn get_invites(
    deps: GroupApiDeps,
    input: VrchatGroupPagedInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::GetInvites(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_invites_get",
        format!("Getting invites for group {}.", built.primary_id),
        built,
    )
    .await
}

pub async fn get_join_requests(
    deps: GroupApiDeps,
    input: VrchatGroupJoinRequestsInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::GetJoinRequests(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_join_requests_get",
        format!("Getting join requests for group {}.", built.primary_id),
        built,
    )
    .await
}

pub async fn get_audit_log_types(
    deps: GroupApiDeps,
    input: VrchatGroupIdInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::GetAuditLogTypes(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_audit_log_types_get",
        format!("Getting audit log types for group {}.", built.primary_id),
        built,
    )
    .await
}

pub async fn get_logs(deps: GroupApiDeps, input: VrchatGroupLogsInput) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::GetLogs(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_logs_get",
        format!("Getting logs for group {}.", built.primary_id),
        built,
    )
    .await
}

pub async fn get_user_instances(
    deps: GroupApiDeps,
    input: VrchatGroupUserGroupsInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::GetUserInstances(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_user_instances_get",
        format!("Getting group instances for user {}.", built.primary_id),
        built,
    )
    .await
}

pub async fn update_group(
    deps: GroupApiDeps,
    input: VrchatGroupUpdateInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::Update(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_update",
        format!("Updating group {}.", built.primary_id),
        built,
    )
    .await
}

pub async fn delete_group(deps: GroupApiDeps, input: VrchatGroupIdInput) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::Delete(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_delete",
        format!("Deleting group {}.", built.primary_id),
        built,
    )
    .await
}

pub async fn create_post(
    deps: GroupApiDeps,
    input: VrchatGroupPostCreateInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::CreatePost(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_post_create",
        format!("Creating post in group {}.", built.primary_id),
        built,
    )
    .await
}

pub async fn edit_post(
    deps: GroupApiDeps,
    input: VrchatGroupPostEditInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::EditPost(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_post_edit",
        format!(
            "Editing post {} in group {}.",
            built.secondary_id.as_deref().unwrap_or_default(),
            built.primary_id
        ),
        built,
    )
    .await
}

pub async fn delete_post(
    deps: GroupApiDeps,
    input: VrchatGroupPostDeleteInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::DeletePost(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_post_delete",
        format!(
            "Deleting post {} in group {}.",
            built.secondary_id.as_deref().unwrap_or_default(),
            built.primary_id
        ),
        built,
    )
    .await
}

pub async fn join_group(deps: GroupApiDeps, input: VrchatGroupIdInput) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::Join(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_join",
        format!("Joining group {}.", built.primary_id),
        built,
    )
    .await
}

pub async fn leave_group(deps: GroupApiDeps, input: VrchatGroupIdInput) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::Leave(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_leave",
        format!("Leaving group {}.", built.primary_id),
        built,
    )
    .await
}

pub async fn cancel_request(
    deps: GroupApiDeps,
    input: VrchatGroupIdInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::CancelRequest(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_request_cancel",
        format!("Canceling group request for {}.", built.primary_id),
        built,
    )
    .await
}

pub async fn send_invite(
    deps: GroupApiDeps,
    input: VrchatGroupUserInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::SendInvite(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_invite_send",
        format!(
            "Sending group {} invite to {}.",
            built.primary_id,
            built.secondary_id.as_deref().unwrap_or_default()
        ),
        built,
    )
    .await
}

pub async fn kick_member(
    deps: GroupApiDeps,
    input: VrchatGroupUserInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::Kick(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_member_kick",
        format!(
            "Kicking {} from group {}.",
            built.secondary_id.as_deref().unwrap_or_default(),
            built.primary_id
        ),
        built,
    )
    .await
}

pub async fn ban_member(deps: GroupApiDeps, input: VrchatGroupUserInput) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::Ban(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_member_ban",
        format!(
            "Banning {} from group {}.",
            built.secondary_id.as_deref().unwrap_or_default(),
            built.primary_id
        ),
        built,
    )
    .await
}

pub async fn unban_member(
    deps: GroupApiDeps,
    input: VrchatGroupUserInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::Unban(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_member_unban",
        format!(
            "Unbanning {} from group {}.",
            built.secondary_id.as_deref().unwrap_or_default(),
            built.primary_id
        ),
        built,
    )
    .await
}

pub async fn add_member_role(
    deps: GroupApiDeps,
    input: VrchatGroupMemberRoleInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::AddRole(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_member_role_add",
        format!(
            "Adding role {} to {} in group {}.",
            built.tertiary_id.as_deref().unwrap_or_default(),
            built.secondary_id.as_deref().unwrap_or_default(),
            built.primary_id
        ),
        built,
    )
    .await
}

pub async fn remove_member_role(
    deps: GroupApiDeps,
    input: VrchatGroupMemberRoleInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::RemoveRole(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_member_role_remove",
        format!(
            "Removing role {} from {} in group {}.",
            built.tertiary_id.as_deref().unwrap_or_default(),
            built.secondary_id.as_deref().unwrap_or_default(),
            built.primary_id
        ),
        built,
    )
    .await
}

pub async fn delete_invite(
    deps: GroupApiDeps,
    input: VrchatGroupUserInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::DeleteInvite(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_invite_delete",
        format!(
            "Deleting group {} invite for {}.",
            built.primary_id,
            built.secondary_id.as_deref().unwrap_or_default()
        ),
        built,
    )
    .await
}

pub async fn respond_join_request(
    deps: GroupApiDeps,
    input: VrchatGroupJoinRequestRespondInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::RespondJoinRequest(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_join_request_respond",
        format!(
            "Responding to group {} join request from {}.",
            built.primary_id,
            built.secondary_id.as_deref().unwrap_or_default()
        ),
        built,
    )
    .await
}

pub async fn set_representation(
    deps: GroupApiDeps,
    input: VrchatGroupRepresentationInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::SetRepresentation(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_representation_set",
        format!("Setting group {} representation.", built.primary_id),
        built,
    )
    .await
}

pub async fn set_member_props(
    deps: GroupApiDeps,
    input: VrchatGroupMemberPropsInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::SetMemberProps(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_member_props_set",
        format!(
            "Setting group {} member props for {}.",
            built.primary_id,
            built.secondary_id.as_deref().unwrap_or_default()
        ),
        built,
    )
    .await
}

pub async fn block_group(deps: GroupApiDeps, input: VrchatGroupIdInput) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::Block(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_block",
        format!("Blocking group {}.", built.primary_id),
        built,
    )
    .await
}

pub async fn unblock_group(
    deps: GroupApiDeps,
    input: VrchatGroupUserInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::Unblock(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_unblock",
        format!(
            "Unblocking group {} for {}.",
            built.primary_id,
            built.secondary_id.as_deref().unwrap_or_default()
        ),
        built,
    )
    .await
}

pub async fn decline_invite(
    deps: GroupApiDeps,
    input: VrchatGroupUserInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::DeclineInvite(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_invite_decline",
        format!("Declining invite to group {}.", built.primary_id),
        built,
    )
    .await
}

pub async fn get_roles(deps: GroupApiDeps, input: VrchatGroupIdInput) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::GetRoles(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_roles_get",
        format!("Getting roles for group {}.", built.primary_id),
        built,
    )
    .await
}

pub async fn get_permissions(
    deps: GroupApiDeps,
    input: VrchatGroupIdInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::GetPermissions(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_permissions_get",
        format!("Getting permissions for group {}.", built.primary_id),
        built,
    )
    .await
}

pub async fn create_role(
    deps: GroupApiDeps,
    input: VrchatGroupRoleCreateInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::CreateRole(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_role_create",
        format!("Creating a role in group {}.", built.primary_id),
        built,
    )
    .await
}

pub async fn update_role(
    deps: GroupApiDeps,
    input: VrchatGroupRoleUpdateInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::UpdateRole(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_role_update",
        format!(
            "Updating role {} in group {}.",
            built.secondary_id.as_deref().unwrap_or_default(),
            built.primary_id
        ),
        built,
    )
    .await
}

pub async fn delete_role(
    deps: GroupApiDeps,
    input: VrchatGroupRoleInput,
) -> Result<VrchatResponse> {
    let built = GroupRemoteRequest::DeleteRole(input).build()?;
    execute_group_api(
        &deps,
        "app__vrchat_group_role_delete",
        format!(
            "Deleting role {} in group {}.",
            built.secondary_id.as_deref().unwrap_or_default(),
            built.primary_id
        ),
        built,
    )
    .await
}

/// 群组转让可行性检查。
///
/// `acting_user_id` 来自命令尾参：`None` / 空 / 与活跃账号相同 → 主会话；
/// 其他已保存账号 → 该账号的隔离客户端（401/403 由适配器统一转成
/// 「该账号凭据已过期，请重新登录」）。
pub async fn check_group_transfer(
    deps: GroupApiDeps,
    input: VrchatGroupTransferInput,
    acting_user_id: Option<&OwnerId>,
) -> Result<VrchatResponse> {
    let mut built = GroupRemoteRequest::CheckTransfer(input).build()?;
    built.acting_user_id = acting_user_id.cloned();
    execute_group_api(
        &deps,
        "app__vrchat_group_transfer_check",
        format!(
            "Checking transfer of group {} to {}.",
            built.primary_id,
            built.secondary_id.as_deref().unwrap_or_default()
        ),
        built,
    )
    .await
}

/// 发起群组转让（写操作，动作身份语义同 [`check_group_transfer`]）。
pub async fn transfer_group(
    deps: GroupApiDeps,
    input: VrchatGroupTransferInput,
    acting_user_id: Option<&OwnerId>,
) -> Result<VrchatResponse> {
    let mut built = GroupRemoteRequest::Transfer(input).build()?;
    built.acting_user_id = acting_user_id.cloned();
    execute_group_api(
        &deps,
        "app__vrchat_group_transfer",
        format!(
            "Transferring group {} to {}.",
            built.primary_id,
            built.secondary_id.as_deref().unwrap_or_default()
        ),
        built,
    )
    .await
}

/// 取消进行中的群组转让（写操作，动作身份语义同 [`check_group_transfer`]）。
pub async fn cancel_group_transfer(
    deps: GroupApiDeps,
    input: VrchatGroupTransferCancelInput,
    acting_user_id: Option<&OwnerId>,
) -> Result<VrchatResponse> {
    let mut built = GroupRemoteRequest::CancelTransfer(input).build()?;
    built.acting_user_id = acting_user_id.cloned();
    execute_group_api(
        &deps,
        "app__vrchat_group_transfer_cancel",
        format!("Cancelling the transfer of group {}.", built.primary_id),
        built,
    )
    .await
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use super::*;
    use vrcx_0_application_core::RuntimeAuthScope;

    #[derive(Default)]
    struct RecordingPort {
        requests: Mutex<Vec<VrchatRequest>>,
    }

    impl VrchatRequestPort for RecordingPort {
        fn send(
            &self,
            input: VrchatRequest,
            _scope: VrchatScope,
        ) -> crate::remote::VrchatRequestFuture<'_> {
            self.requests.lock().unwrap().push(input);
            Box::pin(async {
                Ok(VrchatResponse {
                    status: 200,
                    data: "{}".into(),
                })
            })
        }
    }

    struct FakeActing {
        owner_calls: Mutex<Vec<(String, VrchatRequest)>>,
    }

    impl crate::accounts::ActingAccountClient for FakeActing {
        fn send<'a>(
            &'a self,
            acting_user_id: &'a OwnerId,
            request: VrchatRequest,
            _scope: VrchatScope,
        ) -> crate::accounts::ActingAccountFuture<'a> {
            self.owner_calls
                .lock()
                .unwrap()
                .push((acting_user_id.as_str().to_string(), request));
            Box::pin(async {
                Ok(VrchatResponse {
                    status: 200,
                    data: "{}".into(),
                })
            })
        }

        fn endpoint(&self, _acting_user_id: &OwnerId) -> Result<String> {
            Ok("https://api.example.test/api/1".into())
        }
    }

    fn deps(port: Arc<RecordingPort>, acting: Arc<FakeActing>, user_id: &str) -> GroupApiDeps {
        let auth_scope = RuntimeAuthScope::new();
        auth_scope.set(user_id, "https://api.vrchat.cloud/api/1");
        GroupApiDeps::new(
            port,
            RuntimeDiagnostics::new(),
            RuntimeSyncEngine::new(),
            auth_scope,
            Arc::new(RemoteMutationGate::default()),
        )
        .with_acting(acting)
    }

    fn group_input(acting_user_id: Option<&str>) -> VrchatGroupProfileInput {
        VrchatGroupProfileInput {
            group_id: "grp_1".into(),
            include_roles: true,
            acting_user_id: acting_user_id.map(OwnerId::new),
        }
    }

    #[tokio::test]
    async fn group_request_without_acting_identity_stays_on_the_main_session() {
        let port = Arc::new(RecordingPort::default());
        let acting = Arc::new(FakeActing {
            owner_calls: Mutex::new(Vec::new()),
        });
        get_group(
            deps(Arc::clone(&port), Arc::clone(&acting), "usr_main"),
            group_input(None),
        )
        .await
        .unwrap();

        assert_eq!(port.requests.lock().unwrap().len(), 1);
        assert!(acting.owner_calls.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn group_request_with_another_account_uses_the_isolated_client() {
        let port = Arc::new(RecordingPort::default());
        let acting = Arc::new(FakeActing {
            owner_calls: Mutex::new(Vec::new()),
        });
        get_group(
            deps(Arc::clone(&port), Arc::clone(&acting), "usr_main"),
            group_input(Some("usr_other")),
        )
        .await
        .unwrap();

        assert!(port.requests.lock().unwrap().is_empty());
        let calls = acting.owner_calls.lock().unwrap();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].0, "usr_other");
    }

    #[tokio::test]
    async fn matching_acting_identity_keeps_the_main_session() {
        let port = Arc::new(RecordingPort::default());
        let acting = Arc::new(FakeActing {
            owner_calls: Mutex::new(Vec::new()),
        });
        get_group(
            deps(Arc::clone(&port), Arc::clone(&acting), "usr_main"),
            group_input(Some("usr_main")),
        )
        .await
        .unwrap();

        assert_eq!(port.requests.lock().unwrap().len(), 1);
        assert!(acting.owner_calls.lock().unwrap().is_empty());
    }

    fn transfer_input() -> VrchatGroupTransferInput {
        VrchatGroupTransferInput {
            group_id: "grp_1".into(),
            transfer_target_id: "usr_1".into(),
        }
    }

    #[tokio::test]
    async fn transfer_check_without_acting_identity_stays_on_the_main_session() {
        let port = Arc::new(RecordingPort::default());
        let acting = Arc::new(FakeActing {
            owner_calls: Mutex::new(Vec::new()),
        });
        check_group_transfer(
            deps(Arc::clone(&port), Arc::clone(&acting), "usr_main"),
            transfer_input(),
            None,
        )
        .await
        .unwrap();

        let requests = port.requests.lock().unwrap();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].method.as_deref(), Some("GET"));
        assert_eq!(requests[0].path.as_deref(), Some("groups/grp%5F1/transfer"));
        assert!(acting.owner_calls.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn transfer_check_with_another_account_uses_the_isolated_client() {
        let port = Arc::new(RecordingPort::default());
        let acting = Arc::new(FakeActing {
            owner_calls: Mutex::new(Vec::new()),
        });
        let owner = OwnerId::new("usr_other");
        check_group_transfer(
            deps(Arc::clone(&port), Arc::clone(&acting), "usr_main"),
            transfer_input(),
            Some(&owner),
        )
        .await
        .unwrap();

        assert!(port.requests.lock().unwrap().is_empty());
        let calls = acting.owner_calls.lock().unwrap();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].0, "usr_other");
        assert_eq!(calls[0].1.method.as_deref(), Some("GET"));
    }

    #[tokio::test]
    async fn transfer_write_with_another_account_uses_the_isolated_client() {
        let port = Arc::new(RecordingPort::default());
        let acting = Arc::new(FakeActing {
            owner_calls: Mutex::new(Vec::new()),
        });
        let owner = OwnerId::new("usr_other");
        transfer_group(
            deps(Arc::clone(&port), Arc::clone(&acting), "usr_main"),
            transfer_input(),
            Some(&owner),
        )
        .await
        .unwrap();

        // 副号写操作不进主会话的 mutation gate，也不碰主会话 cookie。
        assert!(port.requests.lock().unwrap().is_empty());
        let calls = acting.owner_calls.lock().unwrap();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].0, "usr_other");
        assert_eq!(calls[0].1.method.as_deref(), Some("POST"));
        assert_eq!(calls[0].1.path.as_deref(), Some("groups/grp%5F1/transfer"));
    }

    #[tokio::test]
    async fn cancel_transfer_with_another_account_uses_the_isolated_client() {
        let port = Arc::new(RecordingPort::default());
        let acting = Arc::new(FakeActing {
            owner_calls: Mutex::new(Vec::new()),
        });
        let owner = OwnerId::new("usr_other");
        cancel_group_transfer(
            deps(Arc::clone(&port), Arc::clone(&acting), "usr_main"),
            VrchatGroupTransferCancelInput {
                group_id: "grp_1".into(),
            },
            Some(&owner),
        )
        .await
        .unwrap();

        assert!(port.requests.lock().unwrap().is_empty());
        let calls = acting.owner_calls.lock().unwrap();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].0, "usr_other");
        assert_eq!(calls[0].1.method.as_deref(), Some("DELETE"));
    }
}
