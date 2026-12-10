use super::service::{GroupBuiltRequest, GroupRemoteRequest};
use vrcx_0_application_core::Result;
use vrcx_0_contracts::vrchat_api::VrchatRequest;
use vrcx_0_core::vrchat_endpoints::VRCHAT_API_DEFAULT_ENDPOINT;
use vrcx_0_core::OwnerId;
use vrcx_0_vrchat_protocol::groups::{
    current_user_group_instances_get_input, delete_input, gallery_create_input,
    gallery_delete_input, gallery_edit_input, gallery_get_input, gallery_image_add_input,
    gallery_image_delete_input, group_block_input, group_get_no_params_input,
    group_paged_get_input, invite_decline_input, invite_delete_input, invite_send_input,
    join_input, join_request_respond_input, join_requests_get_input, leave_input, logs_get_input,
    member_ban_input, member_kick_input, member_props_set_input, member_role_add_input,
    member_role_remove_input, member_unban_input, members_get_input, members_search_input,
    post_create_input, post_delete_input, post_edit_input, profile_get_input, profile_update_input,
    representation_set_input, request_cancel_input, role_create_input, role_delete_input,
    role_update_input, transfer_cancel_input, transfer_check_input, transfer_input, unblock_input,
    user_groups_by_membership_get_input, user_groups_get_input, GroupLogsFilter,
};

impl GroupRemoteRequest {
    pub(super) fn build(self) -> Result<GroupBuiltRequest> {
        // 动作身份在构造请求前取出：缺省（None）走主会话，行为与改造前一致。
        let acting_user_id = self.acting_user_id().cloned();
        let mut built = self.build_with_default_endpoint()?;
        built.acting_user_id = acting_user_id;
        Ok(built)
    }

    /// 各变体的动作身份（`None` = 主会话）。
    fn acting_user_id(&self) -> Option<&OwnerId> {
        match self {
            GroupRemoteRequest::GetGroup(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::GetUserGroups(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::GetMembershipList(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::GetPosts(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::GetMembers(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::GetMember(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::SearchMembers(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::GetGallery(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::CreateGallery(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::EditGallery(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::DeleteGallery(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::AddGalleryImage(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::DeleteGalleryImage(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::GetBans(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::GetInvites(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::GetJoinRequests(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::GetAuditLogTypes(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::GetLogs(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::GetUserInstances(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::Update(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::Delete(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::CreatePost(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::EditPost(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::DeletePost(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::Join(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::Leave(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::CancelRequest(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::SendInvite(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::Kick(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::Ban(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::Unban(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::AddRole(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::RemoveRole(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::DeleteInvite(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::RespondJoinRequest(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::SetRepresentation(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::SetMemberProps(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::Block(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::Unblock(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::DeclineInvite(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::GetRoles(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::GetPermissions(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::CreateRole(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::UpdateRole(input) => input.acting_user_id.as_ref(),
            GroupRemoteRequest::DeleteRole(input) => input.acting_user_id.as_ref(),
            // 转让三件套的动作身份来自命令尾参，由 service 在 build 之后写入。
            GroupRemoteRequest::CheckTransfer(_)
            | GroupRemoteRequest::Transfer(_)
            | GroupRemoteRequest::CancelTransfer(_) => None,
        }
    }

    fn build_with_default_endpoint(self) -> Result<GroupBuiltRequest> {
        match self {
            GroupRemoteRequest::GetGroup(input) => {
                let (group_id, request) = profile_get_input(
                    VRCHAT_API_DEFAULT_ENDPOINT.into(),
                    input.group_id,
                    input.include_roles,
                )?;
                Ok(built1(group_id, request))
            }
            GroupRemoteRequest::GetUserGroups(input) => {
                let (user_id, request) =
                    user_groups_get_input(VRCHAT_API_DEFAULT_ENDPOINT.into(), input.user_id)?;
                Ok(built1(user_id, request))
            }
            GroupRemoteRequest::GetMembershipList(input) => {
                let (user_id, request) = user_groups_by_membership_get_input(
                    VRCHAT_API_DEFAULT_ENDPOINT.into(),
                    input.user_id,
                    input.status.as_str(),
                )?;
                Ok(built1(user_id, request))
            }
            GroupRemoteRequest::GetPosts(input) => {
                let (group_id, request) = group_paged_get_input(
                    input.group_id,
                    "posts",
                    input.n,
                    input.offset,
                    "VrchatGroupPostsGet requires groupId.",
                )?;
                Ok(built1(group_id, request))
            }
            GroupRemoteRequest::GetMember(input) => {
                let (group_id, user_id, request) =
                    vrcx_0_vrchat_protocol::groups::member_get_input(
                        VRCHAT_API_DEFAULT_ENDPOINT.into(),
                        input.group_id,
                        input.user_id,
                    )?;
                Ok(built2(group_id, user_id, request))
            }
            GroupRemoteRequest::GetMembers(input) => {
                let (group_id, request) = members_get_input(
                    input.group_id,
                    input.n,
                    input.offset,
                    input.sort,
                    input.role_id,
                )?;
                Ok(built1(group_id, request))
            }
            GroupRemoteRequest::SearchMembers(input) => {
                let (group_id, request) =
                    members_search_input(input.group_id, input.n, input.offset, input.query)?;
                Ok(built1(group_id, request))
            }
            GroupRemoteRequest::GetGallery(input) => {
                let (group_id, gallery_id, request) =
                    gallery_get_input(input.group_id, input.gallery_id, input.n, input.offset)?;
                Ok(built2(group_id, gallery_id, request))
            }
            GroupRemoteRequest::CreateGallery(input) => {
                let (group_id, request) = gallery_create_input(input.group_id, input.params)?;
                Ok(built1(group_id, request))
            }
            GroupRemoteRequest::EditGallery(input) => {
                let (group_id, gallery_id, request) =
                    gallery_edit_input(input.group_id, input.gallery_id, input.params)?;
                Ok(built2(group_id, gallery_id, request))
            }
            GroupRemoteRequest::DeleteGallery(input) => {
                let (group_id, gallery_id, request) =
                    gallery_delete_input(input.group_id, input.gallery_id)?;
                Ok(built2(group_id, gallery_id, request))
            }
            GroupRemoteRequest::AddGalleryImage(input) => {
                let (group_id, gallery_id, request) =
                    gallery_image_add_input(input.group_id, input.gallery_id, input.file_id)?;
                Ok(built2(group_id, gallery_id, request))
            }
            GroupRemoteRequest::DeleteGalleryImage(input) => {
                let (group_id, gallery_id, image_id, request) =
                    gallery_image_delete_input(input.group_id, input.gallery_id, input.image_id)?;
                Ok(built3(group_id, gallery_id, image_id, request))
            }
            GroupRemoteRequest::GetBans(input) => {
                let (group_id, request) = group_paged_get_input(
                    input.group_id,
                    "bans",
                    input.n,
                    input.offset,
                    "VrchatGroupBansGet requires groupId.",
                )?;
                Ok(built1(group_id, request))
            }
            GroupRemoteRequest::GetInvites(input) => {
                let (group_id, request) = group_paged_get_input(
                    input.group_id,
                    "invites",
                    input.n,
                    input.offset,
                    "VrchatGroupInvitesGet requires groupId.",
                )?;
                Ok(built1(group_id, request))
            }
            GroupRemoteRequest::GetJoinRequests(input) => {
                let (group_id, request) =
                    join_requests_get_input(input.group_id, input.n, input.offset, input.blocked)?;
                Ok(built1(group_id, request))
            }
            GroupRemoteRequest::GetAuditLogTypes(input) => {
                let (group_id, request) = group_get_no_params_input(
                    input.group_id,
                    "auditLogTypes",
                    "VrchatGroupAuditLogTypesGet requires groupId.",
                )?;
                Ok(built1(group_id, request))
            }
            GroupRemoteRequest::GetLogs(input) => {
                let (group_id, request) = logs_get_input(
                    input.group_id,
                    input.n,
                    input.offset,
                    GroupLogsFilter {
                        event_types: input.event_types,
                        start_date: input.start_date,
                        end_date: input.end_date,
                        target_ids: input.target_ids,
                    },
                )?;
                Ok(built1(group_id, request))
            }
            GroupRemoteRequest::GetUserInstances(input) => {
                let (user_id, request) = current_user_group_instances_get_input(
                    VRCHAT_API_DEFAULT_ENDPOINT.into(),
                    input.user_id,
                )?;
                Ok(built1(user_id, request))
            }
            GroupRemoteRequest::Update(input) => {
                let (group_id, request) = profile_update_input(input.group_id, input.params)?;
                Ok(built1(group_id, request))
            }
            GroupRemoteRequest::Delete(input) => {
                let (group_id, request) = delete_input(input.group_id)?;
                Ok(built1(group_id, request))
            }
            GroupRemoteRequest::CreatePost(input) => {
                let (group_id, request) = post_create_input(input.group_id, input.params)?;
                Ok(built1(group_id, request))
            }
            GroupRemoteRequest::EditPost(input) => {
                let (group_id, post_id, request) =
                    post_edit_input(input.group_id, input.post_id, input.params)?;
                Ok(built2(group_id, post_id, request))
            }
            GroupRemoteRequest::DeletePost(input) => {
                let (group_id, post_id, request) =
                    post_delete_input(input.group_id, input.post_id)?;
                Ok(built2(group_id, post_id, request))
            }
            GroupRemoteRequest::Join(input) => {
                let (group_id, request) = join_input(input.group_id)?;
                Ok(built1(group_id, request))
            }
            GroupRemoteRequest::Leave(input) => {
                let (group_id, request) =
                    leave_input(VRCHAT_API_DEFAULT_ENDPOINT.into(), input.group_id)?;
                Ok(built1(group_id, request))
            }
            GroupRemoteRequest::CancelRequest(input) => {
                let (group_id, request) = request_cancel_input(input.group_id)?;
                Ok(built1(group_id, request))
            }
            GroupRemoteRequest::SendInvite(input) => {
                let (group_id, user_id, request) =
                    invite_send_input(input.group_id, input.user_id)?;
                Ok(built2(group_id, user_id, request))
            }
            GroupRemoteRequest::Kick(input) => {
                let (group_id, user_id, request) = member_kick_input(
                    VRCHAT_API_DEFAULT_ENDPOINT.into(),
                    input.group_id,
                    input.user_id,
                )?;
                Ok(built2(group_id, user_id, request))
            }
            GroupRemoteRequest::Ban(input) => {
                let (group_id, user_id, request) = member_ban_input(
                    VRCHAT_API_DEFAULT_ENDPOINT.into(),
                    input.group_id,
                    input.user_id,
                )?;
                Ok(built2(group_id, user_id, request))
            }
            GroupRemoteRequest::Unban(input) => {
                let (group_id, user_id, request) =
                    member_unban_input(input.group_id, input.user_id)?;
                Ok(built2(group_id, user_id, request))
            }
            GroupRemoteRequest::AddRole(input) => {
                let (group_id, user_id, role_id, request) =
                    member_role_add_input(input.group_id, input.user_id, input.role_id)?;
                Ok(built3(group_id, user_id, role_id, request))
            }
            GroupRemoteRequest::RemoveRole(input) => {
                let (group_id, user_id, role_id, request) =
                    member_role_remove_input(input.group_id, input.user_id, input.role_id)?;
                Ok(built3(group_id, user_id, role_id, request))
            }
            GroupRemoteRequest::DeleteInvite(input) => {
                let (group_id, user_id, request) =
                    invite_delete_input(input.group_id, input.user_id)?;
                Ok(built2(group_id, user_id, request))
            }
            GroupRemoteRequest::RespondJoinRequest(input) => {
                let (group_id, user_id, request) = join_request_respond_input(
                    input.group_id,
                    input.user_id,
                    input.action,
                    input.block,
                )?;
                Ok(built2(group_id, user_id, request))
            }
            GroupRemoteRequest::SetRepresentation(input) => {
                let (group_id, request) =
                    representation_set_input(input.group_id, input.is_representing)?;
                Ok(built1(group_id, request))
            }
            GroupRemoteRequest::SetMemberProps(input) => {
                let (group_id, user_id, request) = member_props_set_input(
                    VRCHAT_API_DEFAULT_ENDPOINT.into(),
                    input.group_id,
                    input.user_id,
                    input.params,
                )?;
                Ok(built2(group_id, user_id, request))
            }
            GroupRemoteRequest::Block(input) => {
                let (group_id, request) = group_block_input(input.group_id)?;
                Ok(built1(group_id, request))
            }
            GroupRemoteRequest::Unblock(input) => {
                let (group_id, user_id, request) = unblock_input(input.group_id, input.user_id)?;
                Ok(built2(group_id, user_id, request))
            }
            GroupRemoteRequest::GetRoles(input) => {
                let (group_id, request) = group_get_no_params_input(
                    input.group_id,
                    "roles",
                    "VrchatGroupRolesGet requires groupId.",
                )?;
                Ok(built1(group_id, request))
            }
            GroupRemoteRequest::GetPermissions(input) => {
                let (group_id, request) = group_get_no_params_input(
                    input.group_id,
                    "permissions",
                    "VrchatGroupPermissionsGet requires groupId.",
                )?;
                Ok(built1(group_id, request))
            }
            GroupRemoteRequest::CreateRole(input) => {
                let (group_id, request) = role_create_input(input.group_id, input.params)?;
                Ok(built1(group_id, request))
            }
            GroupRemoteRequest::UpdateRole(input) => {
                let (group_id, role_id, request) =
                    role_update_input(input.group_id, input.role_id, input.params)?;
                Ok(built2(group_id, role_id, request))
            }
            GroupRemoteRequest::DeleteRole(input) => {
                let (group_id, role_id, request) =
                    role_delete_input(input.group_id, input.role_id)?;
                Ok(built2(group_id, role_id, request))
            }
            GroupRemoteRequest::DeclineInvite(input) => {
                let (group_id, user_id, request) =
                    invite_decline_input(input.group_id, input.user_id)?;
                Ok(built2(group_id, user_id, request))
            }
            GroupRemoteRequest::CheckTransfer(input) => {
                let transfer_target_id = input.transfer_target_id.trim().to_string();
                let (group_id, request) = transfer_check_input(
                    VRCHAT_API_DEFAULT_ENDPOINT.into(),
                    input.group_id,
                    input.transfer_target_id,
                )?;
                Ok(built2(group_id, transfer_target_id, request))
            }
            GroupRemoteRequest::Transfer(input) => {
                let transfer_target_id = input.transfer_target_id.trim().to_string();
                let (group_id, request) = transfer_input(
                    VRCHAT_API_DEFAULT_ENDPOINT.into(),
                    input.group_id,
                    input.transfer_target_id,
                )?;
                Ok(built2(group_id, transfer_target_id, request))
            }
            GroupRemoteRequest::CancelTransfer(input) => {
                let (group_id, request) =
                    transfer_cancel_input(VRCHAT_API_DEFAULT_ENDPOINT.into(), input.group_id)?;
                Ok(built1(group_id, request))
            }
        }
    }
}

fn built1(primary_id: String, request: VrchatRequest) -> GroupBuiltRequest {
    GroupBuiltRequest {
        primary_id,
        secondary_id: None,
        tertiary_id: None,
        request,
        acting_user_id: None,
    }
}

fn built2(primary_id: String, secondary_id: String, request: VrchatRequest) -> GroupBuiltRequest {
    GroupBuiltRequest {
        primary_id,
        secondary_id: Some(secondary_id),
        tertiary_id: None,
        request,
        acting_user_id: None,
    }
}

fn built3(
    primary_id: String,
    secondary_id: String,
    tertiary_id: String,
    request: VrchatRequest,
) -> GroupBuiltRequest {
    GroupBuiltRequest {
        primary_id,
        secondary_id: Some(secondary_id),
        tertiary_id: Some(tertiary_id),
        request,
        acting_user_id: None,
    }
}

#[cfg(test)]
mod tests {
    use serde::de::DeserializeOwned;
    use serde_json::{json, Value};

    use super::*;

    fn input<T: DeserializeOwned>(value: Value) -> T {
        serde_json::from_value(value).unwrap()
    }

    fn built(action: GroupRemoteRequest) -> (String, String, Option<Value>) {
        let request = action.build().unwrap().request;
        (
            request.method.unwrap_or_default(),
            request.path.unwrap_or_default(),
            request.body.as_json().cloned(),
        )
    }

    #[test]
    fn role_and_permission_lists_read_their_own_group_collections() {
        let group = || input(json!({ "groupId": "grp_1" }));

        assert_eq!(
            built(GroupRemoteRequest::GetRoles(group())),
            ("GET".into(), "groups/grp%5F1/roles".into(), None)
        );
        assert_eq!(
            built(GroupRemoteRequest::GetPermissions(group())),
            ("GET".into(), "groups/grp%5F1/permissions".into(), None)
        );
    }

    #[test]
    fn role_writes_carry_every_role_field() {
        let role = json!({
            "name": "Staff",
            "description": "Runs events",
            "isSelfAssignable": true,
            "isAddedOnJoin": false,
            "requiresTwoFactor": true,
            "requiresPurchase": false,
            "permissions": ["group-members-manage"],
            "order": 2,
        });

        let (method, path, body) = built(GroupRemoteRequest::CreateRole(input(
            json!({ "groupId": "grp_1", "params": role }),
        )));
        assert_eq!(
            (method.as_str(), path.as_str()),
            ("POST", "groups/grp%5F1/roles")
        );
        assert_eq!(body, Some(role.clone()));

        let (method, path, body) = built(GroupRemoteRequest::UpdateRole(input(
            json!({ "groupId": "grp_1", "roleId": "grol_1", "params": role }),
        )));
        assert_eq!(
            (method.as_str(), path.as_str()),
            ("PUT", "groups/grp%5F1/roles/grol%5F1")
        );
        assert_eq!(body, Some(role));
    }

    #[test]
    fn gallery_writes_target_the_gallery_and_its_images() {
        let gallery = json!({ "name": "Events", "description": "Photos", "membersOnly": true });

        assert_eq!(
            built(GroupRemoteRequest::CreateGallery(input(
                json!({ "groupId": "grp_1", "params": gallery }),
            ))),
            (
                "POST".into(),
                "groups/grp%5F1/galleries".into(),
                Some(gallery.clone())
            )
        );
        assert_eq!(
            built(GroupRemoteRequest::EditGallery(input(
                json!({ "groupId": "grp_1", "galleryId": "ggal_1", "params": gallery }),
            ))),
            (
                "PUT".into(),
                "groups/grp%5F1/galleries/ggal%5F1".into(),
                Some(gallery)
            )
        );
        assert_eq!(
            built(GroupRemoteRequest::DeleteGallery(input(
                json!({ "groupId": "grp_1", "galleryId": "ggal_1" }),
            ))),
            (
                "DELETE".into(),
                "groups/grp%5F1/galleries/ggal%5F1".into(),
                None
            )
        );
        assert_eq!(
            built(GroupRemoteRequest::AddGalleryImage(input(
                json!({ "groupId": "grp_1", "galleryId": "ggal_1", "fileId": "file_1" }),
            ))),
            (
                "POST".into(),
                "groups/grp%5F1/galleries/ggal%5F1/images".into(),
                Some(json!({ "fileId": "file_1" }))
            )
        );
        assert_eq!(
            built(GroupRemoteRequest::DeleteGalleryImage(input(
                json!({ "groupId": "grp_1", "galleryId": "ggal_1", "imageId": "ggim_1" }),
            ))),
            (
                "DELETE".into(),
                "groups/grp%5F1/galleries/ggal%5F1/images/ggim%5F1".into(),
                None
            )
        );
        assert!(GroupRemoteRequest::CreateGallery(input(
            json!({ "groupId": "grp_1", "params": { "name": "  " } }),
        ))
        .build()
        .is_err());
    }

    #[test]
    fn member_props_carry_every_patched_field() {
        let patch = json!({
            "isSubscribedToAnnouncements": true,
            "isSubscribedToEventAnnouncements": false,
            "managerNotes": "trusted",
            "visibility": "friends",
        });

        let (method, path, body) = built(GroupRemoteRequest::SetMemberProps(input(
            json!({ "groupId": "grp_1", "userId": "usr_1", "params": patch }),
        )));

        assert_eq!(
            (method.as_str(), path.as_str()),
            ("PUT", "groups/grp%5F1/members/usr%5F1")
        );
        assert_eq!(body, Some(patch));
    }

    #[test]
    fn profile_updates_and_posts_carry_every_field() {
        let profile = json!({
            "name": "Group",
            "shortCode": "GRP",
            "description": "About",
            "joinState": "invite",
            "languages": ["eng"],
            "rules": "Be kind",
            "links": ["https://example.com"],
            "iconId": "file_icon",
            "bannerId": "file_banner",
            "allowGroupJoinPrompt": true,
        });
        let (_, _, body) = built(GroupRemoteRequest::Update(input(
            json!({ "groupId": "grp_1", "params": profile }),
        )));
        let body = body.unwrap();
        for key in profile.as_object().unwrap().keys() {
            assert!(body.get(key).is_some(), "profile update dropped {key}");
        }

        let post = json!({
            "title": "News",
            "text": "Hello",
            "sendNotification": true,
            "visibility": "group",
            "roleIds": ["grol_1"],
            "imageId": "file_post",
        });
        let (_, _, body) = built(GroupRemoteRequest::CreatePost(input(
            json!({ "groupId": "grp_1", "params": post }),
        )));
        let body = body.unwrap();
        for key in post.as_object().unwrap().keys() {
            assert!(body.get(key).is_some(), "post dropped {key}");
        }
    }

    #[test]
    fn transfer_requests_target_the_transfer_endpoint_without_an_acting_identity() {
        let check = GroupRemoteRequest::CheckTransfer(input(
            json!({ "groupId": "grp_1", "transferTargetId": " usr_1 " }),
        ))
        .build()
        .unwrap();
        assert_eq!(check.primary_id, "grp_1");
        assert_eq!(check.secondary_id.as_deref(), Some("usr_1"));
        assert!(check.acting_user_id.is_none());
        assert_eq!(check.request.method.as_deref(), Some("GET"));
        assert_eq!(
            check.request.path.as_deref(),
            Some("groups/grp%5F1/transfer")
        );

        let transfer = GroupRemoteRequest::Transfer(input(
            json!({ "groupId": "grp_1", "transferTargetId": "usr_1" }),
        ))
        .build()
        .unwrap();
        assert_eq!(transfer.request.method.as_deref(), Some("POST"));
        assert_eq!(
            transfer.request.path.as_deref(),
            Some("groups/grp%5F1/transfer")
        );

        let cancel = GroupRemoteRequest::CancelTransfer(input(json!({ "groupId": "grp_1" })))
            .build()
            .unwrap();
        assert_eq!(cancel.secondary_id, None);
        assert_eq!(cancel.request.method.as_deref(), Some("DELETE"));
        assert_eq!(
            cancel.request.path.as_deref(),
            Some("groups/grp%5F1/transfer")
        );
    }

    #[test]
    fn transfer_requests_require_a_target_account() {
        assert!(
            GroupRemoteRequest::Transfer(input(json!({ "groupId": "grp_1" })))
                .build()
                .is_err()
        );
        assert!(
            GroupRemoteRequest::CancelTransfer(input(json!({ "groupId": " " })))
                .build()
                .is_err()
        );
    }
}
