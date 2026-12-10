import { useTranslation } from 'react-i18next';

import { useCurrentUserSocialStatusDialog } from '@/components/dialogs/user-dialog/useCurrentUserSocialStatusDialog';
import type { SidebarFriendRecord } from '@/components/friends/friendStatusModel';
import { userFacingErrorMessage } from '@/lib/errorDisplay';
import type {
    CurrentUserUpdateRequest,
    UserStatus
} from '@/platform/tauri/bindings';
import { refreshAccountPresences } from '@/services/accountPresenceService';
import {
    actionErrorTitle,
    resolveActingUserId
} from '@/services/actingIdentityService';
import currentUserProfileService from '@/services/currentUserProfileService';
import { openUserDialog } from '@/services/dialogService';
import {
    boopFriend,
    requestInviteFromFriend
} from '@/services/friendActionService';
import { sendInviteToLocation } from '@/services/inviteDeliveryService';
import { selfInviteToInstance } from '@/services/launchService';
import { recordRecentAction } from '@/services/recentActionService';
import { toast } from '@/services/toastService';
import { mergeCurrentUserPresenceFields } from '@/shared/utils/currentUserPresence';
import { parseLocation } from '@/shared/utils/location';
import { normalizeString as normalizeId } from '@/shared/utils/string';
import { useModalStore } from '@/state/modalStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import type { StatusPreset } from './FriendsSidebarActionItems';

type ModalStoreActions = ReturnType<typeof useModalStore.getState>;
type CurrentUserRecord = Record<string, unknown>;

type FriendsSidebarActionsInput = {
    canInviteFromCurrentLocation?: boolean;
    confirm: ModalStoreActions['confirm'];
    currentInviteLocation?: string;
    currentUser?: CurrentUserRecord | null;
    currentUserId?: string | null;
    /**
     * 动作身份（多账号）：聚焦非活跃账号时传该账号 userId，
     * 自账号动作（改状态 / 改签名 / 状态预设）以该账号身份执行。
     * 缺省 = 活跃会话，payload 与今天完全一致（零回归）。
     */
    actingUserId?: string;
};

type SaveCurrentUserPatchMessages = {
    successMessage: string;
    errorMessage: string;
};

export function useFriendsSidebarActions({
    canInviteFromCurrentLocation,
    confirm,
    currentInviteLocation,
    currentUser,
    currentUserId,
    actingUserId
}: FriendsSidebarActionsInput) {
    const { t } = useTranslation();
    const {
        dialog: socialStatusDialog,
        openDialog: editCurrentUserSocialStatus
    } = useCurrentUserSocialStatusDialog({
        profile: currentUser ?? null,
        currentUserSnapshot: currentUser ?? null,
        // 聚焦副号：presence 契约不带 VRChat 状态，状态项不预选，保存前必须显式选择，
        // 避免「只想改签名」时把账号状态静默改掉。缺省（主会话）保持原行为。
        requireExplicitStatus: Boolean(actingUserId),
        onSave: (patch) =>
            saveCurrentUserPatch(patch, {
                successMessage: t(
                    'component.friends_sidebar.success.social_status_updated'
                ),
                errorMessage: t(
                    'component.friends_sidebar.toast.failed_to_update_social_status'
                )
            })
    });

    function openFriend(friend: SidebarFriendRecord) {
        openUserDialog({
            userId: friend.id,
            title: friend.displayName || friend.username || undefined,
            seedData: friend
        });
    }

    async function selfInviteToFriendLocation(location: string) {
        const parsedLocation = parseLocation(location);
        if (
            !parsedLocation.isRealInstance ||
            !parsedLocation.worldId ||
            !parsedLocation.instanceId
        ) {
            return;
        }
        try {
            await selfInviteToInstance(
                parsedLocation.tag,
                parsedLocation.shortName
            );
            toast.add({
                type: 'success',
                title: t('message.invite.self_sent')
            });
        } catch (error) {
            toast.add({
                type: 'error',
                title:
                    error instanceof Error
                        ? error.message
                        : t(
                              'component.friends_sidebar.toast.failed_to_send_self_invite'
                          )
            });
        }
    }

    async function sendFriendInvite(friend: SidebarFriendRecord) {
        const friendId = normalizeId(friend?.id);
        if (!friendId || friendId === normalizeId(currentUserId)) {
            return;
        }
        if (!currentInviteLocation) {
            toast.add({
                type: 'error',
                title: t(
                    'side_panel.error.cannot_invite_no_current_vrchat_location_is_available'
                )
            });
            return;
        }
        if (!canInviteFromCurrentLocation) {
            toast.add({
                type: 'error',
                title: t(
                    'side_panel.error.cannot_invite_from_the_current_instance_type'
                )
            });
            return;
        }
        const parsedLocation = parseLocation(currentInviteLocation);
        if (!parsedLocation.worldId || !parsedLocation.instanceId) {
            toast.add({
                type: 'error',
                title: t(
                    'side_panel.error.cannot_invite_current_location_is_not_a_concrete_instance'
                )
            });
            return;
        }
        const result = await confirm({
            title: t('component.friends_sidebar.modal.send_invite'),
            description: friend.displayName || friendId,
            confirmText: t('component.friends_sidebar.modal.invite'),
            cancelText: t('common.actions.cancel')
        });
        if (!result.ok) {
            return;
        }
        try {
            const inviteLocation =
                normalizeId(parsedLocation.tag) ||
                normalizeId(currentInviteLocation);
            // 聚焦非活跃账号 → 以该账号身份发邀请；合流 / 聚焦活跃账号 → 不传字段。
            const actingUserId = resolveActingUserId();
            await sendInviteToLocation({
                receiverUserId: friendId,
                instanceId: inviteLocation,
                worldId: normalizeId(parsedLocation.worldId),
                rsvp: true,
                ...(actingUserId ? { actingUserId } : {})
            });
            recordRecentAction(friendId, 'Invite');
            toast.add({ type: 'success', title: t('message.invite.sent') });
        } catch (error) {
            toast.add({
                type: 'error',
                title: actionErrorTitle(
                    error,
                    t('component.friends_sidebar.toast.failed_to_send_invite'),
                    resolveActingUserId()
                )
            });
        }
    }

    // 请求邀请 / Boop 的动作身份由 friendActionService 统一解析
    // （services/actingIdentityService），这里不再重复传参。
    function requestFriendInvite(friend: SidebarFriendRecord) {
        return requestInviteFromFriend({
            id: friend?.id,
            label: friend?.displayName || ''
        });
    }

    function sendFriendBoop(friend: SidebarFriendRecord) {
        return boopFriend({
            id: friend?.id,
            label: friend?.displayName || friend?.username || ''
        });
    }

    async function saveCurrentUserPatch(
        patch: CurrentUserUpdateRequest,
        { successMessage, errorMessage }: SaveCurrentUserPatchMessages
    ) {
        if (!currentUserId) {
            toast.add({
                type: 'error',
                title: t(
                    'side_panel.error.cannot_update_profile_no_current_user_session_is_available'
                )
            });
            return false;
        }
        try {
            const nextUser = await currentUserProfileService.updateCurrentUser({
                userId: currentUserId,
                params: patch,
                // 聚焦副号：带动作身份；主会话缺省不带字段（零回归）。
                ...(actingUserId ? { actingUserId } : {})
            });
            if (actingUserId) {
                // 副号的资料不进主会话快照（否则会污染活跃账号的 currentUser）；
                // 副行的新状态 / 签名由 presence 轮询刷新，这里立刻催一次。
                void refreshAccountPresences();
            } else if (nextUser?.id) {
                const previousUser =
                    useRuntimeStore.getState().auth.currentUserSnapshot;
                const mergedUser = mergeCurrentUserPresenceFields(
                    nextUser,
                    previousUser
                );
                useRuntimeStore.getState().setAuthBootstrap({
                    currentUserId: String(mergedUser.id),
                    currentUserDisplayName: String(
                        mergedUser.displayName || mergedUser.username || ''
                    ),
                    currentUserSnapshot: mergedUser
                });
            }
            toast.add({ type: 'success', title: successMessage });
            return true;
        } catch (error) {
            toast.add({
                type: 'error',
                title: actingUserId
                    ? // 切身份时必须透出后端文案（凭据过期等）。
                      actionErrorTitle(error, errorMessage, actingUserId)
                    : userFacingErrorMessage(error, errorMessage)
            });
            return false;
        }
    }

    async function changeCurrentUserStatus(status: UserStatus) {
        await saveCurrentUserPatch(
            { status },
            {
                successMessage: t(
                    'component.friends_sidebar.success.social_status_updated'
                ),
                errorMessage: t(
                    'component.friends_sidebar.toast.failed_to_update_social_status'
                )
            }
        );
    }

    async function setCurrentUserStatusDescription(statusDescription: string) {
        await saveCurrentUserPatch(
            { statusDescription },
            {
                successMessage: t(
                    'component.friends_sidebar.success.status_description_updated'
                ),
                errorMessage: t(
                    'component.friends_sidebar.toast.failed_to_update_status_description'
                )
            }
        );
    }

    async function applyCurrentUserStatusPreset(preset: StatusPreset) {
        const status = preset.status;
        if (!status) {
            return;
        }
        const patch: CurrentUserUpdateRequest = { status };
        if (preset.statusDescription !== undefined) {
            patch.statusDescription = preset.statusDescription;
        }
        await saveCurrentUserPatch(patch, {
            successMessage: t(
                'component.friends_sidebar.success.status_updated'
            ),
            errorMessage: t(
                'component.friends_sidebar.toast.failed_to_update_status'
            )
        });
    }

    return {
        applyCurrentUserStatusPreset,
        changeCurrentUserStatus,
        editCurrentUserSocialStatus,
        openFriend,
        requestFriendInvite,
        selfInviteToFriendLocation,
        sendFriendBoop,
        sendFriendInvite,
        setCurrentUserStatusDescription,
        socialStatusDialog
    };
}
