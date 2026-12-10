import { useQueryClient } from '@tanstack/react-query';
import {
    useState,
    type Dispatch,
    type MutableRefObject,
    type RefObject,
    type SetStateAction
} from 'react';
import { useTranslation } from 'react-i18next';

import type { BoopEmojiChoice } from '@/domain/entities/boopEmoji';
import type { FriendRosterById } from '@/domain/friends/types';
import {
    commands,
    type SocialFriendMutationOutcome
} from '@/platform/tauri/bindings';
import {
    actionErrorTitle,
    resolveActingUserId
} from '@/services/actingIdentityService';
import { deliverFriendBoop } from '@/services/friendActionService';
import { signalFriendLogChanged } from '@/services/friendLogMutationService';
import friendRelationshipService from '@/services/friendRelationshipService';
import {
    acceptFriendRequestNotification,
    expireNotificationLocally,
    findIncomingFriendRequestNotification,
    hideRemoteAndExpireNotification
} from '@/services/notificationActionService';
import { recordRecentAction } from '@/services/recentActionService';
import { toast } from '@/services/toastService';
import {
    selectIsWatched,
    useWatchedUsersStore
} from '@/state/watchedUsersStore';

import { normalizeUserId } from './userProfileFields';
import type {
    AvatarOverrideState,
    ExtendedModerationState,
    ModerationState
} from './useUserDialogModerationState';
import type { UserDialogProfileRecord } from './useUserDialogProfileResource';
import { useUserInviteActions } from './useUserInviteActions';
import { useUserModerationActions } from './useUserModerationActions';

type FriendRequestPatch = {
    isFriend?: boolean;
    friendRequestStatus?: string;
    incomingRequest?: boolean;
    outgoingRequest?: boolean;
};
type BoopDialogRequest = {
    endpoint: string;
    targetLabel: string;
    userId: string;
};
type Confirm = (options: Record<string, unknown>) => Promise<{ ok: boolean }>;
type UseUserDialogActionsProps = {
    actionStatusRef: MutableRefObject<string>;
    activeUserTargetRef: RefObject<{ userId: string; endpoint?: string }>;
    avatarOverrideState: AvatarOverrideState;
    canInviteFromCurrentLocation: boolean;
    confirm: Confirm;
    currentEndpoint: string;
    currentInviteLocation: string | null;
    currentUserId: string | null;
    friendsById: FriendRosterById;
    isCurrentUser: boolean;
    isFriend: boolean;
    normalizedCurrentUserId: string;
    normalizedUserId: string;
    openGroupQuickModerationDialog?: () => void;
    moderationRevisionRef: MutableRefObject<number>;
    moderationState: ModerationState;
    openNonce: number;
    profile: UserDialogProfileRecord | null;
    setActionStatus: Dispatch<SetStateAction<string>>;
    setAvatarOverrideState: Dispatch<SetStateAction<AvatarOverrideState>>;
    setBaseProfile: Dispatch<SetStateAction<UserDialogProfileRecord | null>>;
    setExtendedModerationState: Dispatch<
        SetStateAction<ExtendedModerationState>
    >;
    setModerationState: Dispatch<SetStateAction<ModerationState>>;
};

export function useUserDialogActions({
    actionStatusRef,
    activeUserTargetRef,
    avatarOverrideState,
    canInviteFromCurrentLocation,
    confirm,
    currentEndpoint,
    currentInviteLocation,
    currentUserId,
    friendsById,
    isCurrentUser,
    isFriend,
    normalizedCurrentUserId,
    normalizedUserId,
    openGroupQuickModerationDialog,
    moderationRevisionRef,
    moderationState,
    openNonce,
    profile,
    setActionStatus,
    setAvatarOverrideState,
    setBaseProfile,
    setExtendedModerationState,
    setModerationState
}: UseUserDialogActionsProps) {
    const { t } = useTranslation();
    const queryClient = useQueryClient();
    const boopTargetKey = [
        currentEndpoint,
        normalizedUserId,
        openNonce,
        profile?.id ?? ''
    ].join('|');
    const [boopDialogState, setBoopDialogState] = useState<{
        request: BoopDialogRequest;
        targetKey: string;
    } | null>(null);
    const boopDialogRequest =
        boopDialogState?.targetKey === boopTargetKey
            ? boopDialogState.request
            : null;
    const setBoopDialogRequest = (request: BoopDialogRequest | null) =>
        setBoopDialogState(
            request ? { request, targetKey: boopTargetKey } : null
        );

    const {
        handleInviteMessageDialogOpenChange,
        inviteMessageRequest,
        selectInviteMessage,
        sendUserInvite,
        sendUserInviteRequest
    } = useUserInviteActions({
        actionStatusRef,
        canInviteFromCurrentLocation,
        confirm,
        currentEndpoint,
        currentInviteLocation,
        isCurrentUser,
        isFriend,
        normalizedCurrentUserId,
        normalizedUserId,
        openNonce,
        profile,
        setActionStatus
    });

    const {
        setAvatarOverrideModeration,
        setExtendedUserModeration,
        setUserModeration
    } = useUserModerationActions({
        actionStatusRef,
        avatarOverrideState,
        confirm,
        isCurrentUser,
        moderationRevisionRef,
        moderationState,
        normalizedCurrentUserId,
        profile,
        setActionStatus,
        setAvatarOverrideState,
        setExtendedModerationState,
        setModerationState
    });

    async function unfriendUser() {
        const rosterUserId = normalizeUserId(profile?.id);
        const friend = friendsById[rosterUserId] || profile;
        if (
            !rosterUserId ||
            !isFriend ||
            isCurrentUser ||
            actionStatusRef.current !== 'idle'
        ) {
            return;
        }

        actionStatusRef.current = 'unfriend';
        setActionStatus('unfriend');
        const result = await confirm({
            title: t('dialog.user.modal.unfriend_user'),
            description: t('dialog.user.consequence.unfriend', {
                name: friend?.displayName || rosterUserId
            }),
            confirmText: t('dialog.user.actions.unfriend'),
            cancelText: t('common.actions.cancel'),
            destructive: true
        });

        if (!result.ok) {
            actionStatusRef.current = 'idle';
            setActionStatus('idle');
            return;
        }

        try {
            const deleteResult = await friendRelationshipService.deleteFriend({
                friend,
                userId: rosterUserId,
                endpoint: currentEndpoint,
                currentUserId
            });
            if (deleteResult.stale) {
                toast.add({
                    type: 'info',
                    title: t(
                        'dialog.user.action.unfriend_was_not_sent_because_the_active_account_changed'
                    )
                });
            } else {
                setBaseProfile((currentProfile) =>
                    currentProfile
                        ? {
                              ...currentProfile,
                              isFriend: false,
                              friendRequestStatus: ''
                          }
                        : currentProfile
                );
                if (deleteResult.localError) {
                    toast.add({
                        type: 'warning',
                        title: t(
                            'dialog.user.toast.applied_on_vrchat_but_local_update_failed'
                        )
                    });
                } else {
                    toast.add({
                        type: 'success',
                        title: t('dialog.user.dynamic.unfriended_value', {
                            value: friend?.displayName || rosterUserId
                        })
                    });
                }
            }
        } catch (error) {
            toast.add({
                type: 'error',
                title: actionErrorTitle(
                    error,
                    t('dialog.user.toast.failed_to_unfriend_user'),
                    // 聚焦副号删好友：透出后端文案（凭据过期等）。
                    resolveActingUserId()
                )
            });
        } finally {
            actionStatusRef.current = 'idle';
            setActionStatus('idle');
        }
    }

    async function updateFriendRequest(action: string) {
        const rosterUserId = normalizeUserId(profile?.id);
        if (
            !rosterUserId ||
            isCurrentUser ||
            isFriend ||
            actionStatusRef.current !== 'idle'
        ) {
            return;
        }
        const requestEndpoint = currentEndpoint;
        const requestProfile = profile;
        // 动作身份：只有「发送好友请求」切身份（聚焦非活跃账号时以该账号发送）；
        // 接受 / 拒绝 / 取消走通知链路，bindings 未接线，仍是主会话。
        const actingUserId =
            action === 'send' ? resolveActingUserId() : undefined;
        function commitFriendRequestPatch(patch: FriendRequestPatch) {
            if (
                activeUserTargetRef.current.userId !== rosterUserId ||
                activeUserTargetRef.current.endpoint !== requestEndpoint
            ) {
                return false;
            }
            setBaseProfile((currentProfile) =>
                normalizeUserId(currentProfile?.id) === rosterUserId
                    ? { ...currentProfile, ...patch }
                    : currentProfile
            );
            return true;
        }

        const isSendAction = action === 'send' || action === 'accept';
        const label =
            action === 'accept'
                ? t('dialog.user.actions.accept_friend_request')
                : action === 'decline'
                  ? t('dialog.user.actions.decline_friend_request')
                  : action === 'cancel'
                    ? t('dialog.user.actions.cancel_friend_request')
                    : t('dialog.user.actions.send_friend_request');

        actionStatusRef.current = `friend-request:${action}`;
        setActionStatus(actionStatusRef.current);
        const result = await confirm({
            title: t('dialog.user.dynamic.value', { value: label }),
            description: profile?.displayName || rosterUserId,
            confirmText:
                action === 'accept'
                    ? t('common.actions.accept')
                    : action === 'decline'
                      ? t('common.actions.decline')
                      : action === 'cancel'
                        ? t('dialog.user.actions.cancel_friend_request')
                        : t('dialog.user.actions.send_friend_request'),
            cancelText: t('common.actions.cancel'),
            destructive: action === 'decline' || action === 'cancel'
        });

        if (!result.ok) {
            actionStatusRef.current = 'idle';
            setActionStatus('idle');
            return;
        }

        let incomingNotification = null;
        try {
            if (isSendAction) {
                incomingNotification =
                    action === 'accept'
                        ? await findIncomingFriendRequestNotification({
                              currentUserId: currentUserId || '',
                              targetUserId: rosterUserId
                          })
                        : null;
                if (action === 'accept' && !incomingNotification) {
                    if (
                        !commitFriendRequestPatch({
                            friendRequestStatus: '',
                            incomingRequest: false,
                            outgoingRequest: false
                        })
                    ) {
                        return;
                    }
                    toast.add({
                        type: 'info',
                        title: t(
                            'dialog.user.empty.friend_request_is_no_longer_active'
                        )
                    });
                    return;
                }
                let mutationOutcome: SocialFriendMutationOutcome | null = null;
                if (action === 'accept') {
                    const acceptResult = await acceptFriendRequestNotification({
                        notification: incomingNotification,
                        targetUser: requestProfile
                    });
                    if (acceptResult.status === 'not-found') {
                        if (
                            !commitFriendRequestPatch({
                                friendRequestStatus: '',
                                incomingRequest: false,
                                outgoingRequest: false
                            })
                        ) {
                            return;
                        }
                        toast.add({
                            type: 'info',
                            title: t(
                                'dialog.user.empty.friend_request_is_no_longer_active'
                            )
                        });
                        return;
                    }
                    mutationOutcome = acceptResult.outcome;
                } else {
                    mutationOutcome = await commands.appSocialFriendRequestSend(
                        {
                            targetUserId: rosterUserId,
                            targetDisplayName:
                                requestProfile?.displayName || '',
                            // 缺省不带字段：主会话原路径（零回归）。
                            ...(actingUserId ? { actingUserId } : {})
                        }
                    );
                }
                if (!actingUserId) {
                    // 切身份时活跃账号的好友日志没变，不发主会话的刷新信号。
                    signalFriendLogChanged();
                }

                const isNowFriend = action === 'accept';
                if (
                    !commitFriendRequestPatch({
                        isFriend: isNowFriend,
                        friendRequestStatus: isNowFriend ? '' : 'outgoing',
                        incomingRequest: false,
                        outgoingRequest: !isNowFriend
                    })
                ) {
                    return;
                }
                if (action === 'send') {
                    recordRecentAction(rosterUserId, 'Send Friend Request');
                }
                if (mutationOutcome?.status === 'remoteOkLocalFailed') {
                    toast.add({
                        type: 'warning',
                        title: t(
                            'dialog.user.toast.applied_on_vrchat_but_local_update_failed'
                        )
                    });
                } else {
                    toast.add({
                        type: 'success',
                        title: isNowFriend
                            ? t('dialog.user.toast.friend_request_accepted')
                            : t('dialog.user.toast.friend_request_sent')
                    });
                }
            } else {
                incomingNotification =
                    action === 'decline'
                        ? await findIncomingFriendRequestNotification({
                              currentUserId: currentUserId || '',
                              targetUserId: rosterUserId
                          })
                        : null;
                if (action === 'decline' && !incomingNotification) {
                    if (
                        !commitFriendRequestPatch({
                            friendRequestStatus: '',
                            incomingRequest: false,
                            outgoingRequest: false
                        })
                    ) {
                        return;
                    }
                    toast.add({
                        type: 'info',
                        title: t(
                            'dialog.user.empty.friend_request_is_no_longer_active'
                        )
                    });
                    return;
                }
                let cancelOutcome: SocialFriendMutationOutcome | null = null;
                if (incomingNotification) {
                    await hideRemoteAndExpireNotification({
                        currentUserId: currentUserId || '',
                        notification: incomingNotification
                    });
                } else {
                    cancelOutcome = await commands.appSocialFriendRequestCancel(
                        {
                            targetUserId: rosterUserId,
                            targetDisplayName: requestProfile?.displayName || ''
                        }
                    );
                    signalFriendLogChanged();
                }
                if (
                    !commitFriendRequestPatch({
                        friendRequestStatus: '',
                        incomingRequest: false,
                        outgoingRequest: false
                    })
                ) {
                    return;
                }
                if (cancelOutcome?.status === 'remoteOkLocalFailed') {
                    toast.add({
                        type: 'warning',
                        title: t(
                            'dialog.user.toast.applied_on_vrchat_but_local_update_failed'
                        )
                    });
                } else {
                    toast.add({
                        type: 'success',
                        title:
                            action === 'decline'
                                ? t('dialog.user.toast.friend_request_declined')
                                : t(
                                      'dialog.user.toast.friend_request_cancelled'
                                  )
                    });
                }
            }
        } catch (error) {
            const errorRecord =
                error && typeof error === 'object'
                    ? Object.fromEntries(Object.entries(error))
                    : {};
            if (
                (action === 'accept' || action === 'decline') &&
                incomingNotification &&
                errorRecord.status === 404
            ) {
                await expireNotificationLocally({
                    currentUserId: currentUserId || '',
                    notification: incomingNotification
                }).catch(() => {});
                if (
                    !commitFriendRequestPatch({
                        friendRequestStatus: '',
                        incomingRequest: false,
                        outgoingRequest: false
                    })
                ) {
                    return;
                }
                toast.add({
                    type: 'info',
                    title: t(
                        'dialog.user.empty.friend_request_is_no_longer_active'
                    )
                });
                return;
            }
            toast.add({
                type: 'error',
                title: actionErrorTitle(
                    error,
                    t('dialog.user.toast.value_failed', {
                        value: label
                    }),
                    // 聚焦副号发好友请求：透出后端文案（凭据过期等）。
                    actingUserId
                )
            });
        } finally {
            actionStatusRef.current = 'idle';
            setActionStatus('idle');
        }
    }

    async function toggleWatch() {
        const rosterUserId = normalizeUserId(profile?.id);
        const ownerId = normalizeUserId(normalizedCurrentUserId);
        if (
            !rosterUserId ||
            !ownerId ||
            isCurrentUser ||
            // 关注只对非好友开放；好友菜单项不渲染，这里再兜底一次。
            isFriend ||
            actionStatusRef.current !== 'idle'
        ) {
            return;
        }
        const watchedState = useWatchedUsersStore.getState();
        // 列表未就绪时无法判断当前是否已关注，直接忽略，防止把关注点反。
        if (
            watchedState.ownerId !== ownerId ||
            watchedState.status !== 'ready'
        ) {
            return;
        }
        const wasWatched = selectIsWatched(watchedState, rosterUserId, ownerId);
        const displayName =
            String(profile?.displayName ?? '').trim() || rosterUserId;
        actionStatusRef.current = 'watch';
        setActionStatus('watch');
        try {
            // 按操作前的关注状态显式调用添加/移除，命令本身幂等，不再盲 toggle。
            // ownerUserId 显式 null = 写当前活跃会话（关注徽标链路保持单账号语义）。
            if (wasWatched) {
                await commands.appWatchedUsersRemove(rosterUserId, null);
            } else {
                await commands.appWatchedUsersAdd(
                    rosterUserId,
                    displayName,
                    null
                );
            }
            useWatchedUsersStore
                .getState()
                .setWatched(ownerId, rosterUserId, !wasWatched, displayName);
            // 关注名单页以 react-query 为数据源，这里同步失效缓存，避免页面残留旧行。
            void queryClient.invalidateQueries({ queryKey: ['watched-users'] });
        } catch (error) {
            toast.add({
                type: 'error',
                title:
                    error instanceof Error
                        ? error.message
                        : t('dialog.user.toast.value_failed', {
                              value: t(
                                  wasWatched
                                      ? 'dialog.user.actions.unwatch'
                                      : 'dialog.user.actions.watch'
                              )
                          })
            });
        } finally {
            actionStatusRef.current = 'idle';
            setActionStatus('idle');
        }
    }

    function buildBoopContext() {
        const rosterUserId = normalizeUserId(profile?.id);
        if (
            !rosterUserId ||
            isCurrentUser ||
            !isFriend ||
            actionStatusRef.current !== 'idle'
        ) {
            return null;
        }

        return {
            endpoint: currentEndpoint,
            targetLabel: profile?.displayName || rosterUserId,
            userId: rosterUserId
        };
    }

    function sendUserBoop() {
        const context = buildBoopContext();
        if (context) {
            setBoopDialogRequest(context);
        }
    }

    async function sendUserBoopEmoji(emoji: BoopEmojiChoice | null) {
        const context = boopDialogRequest || buildBoopContext();
        if (!context || actionStatusRef.current !== 'idle') {
            return;
        }
        actionStatusRef.current = 'boop';
        setActionStatus('boop');
        try {
            await deliverFriendBoop(context.userId, emoji);
            setBoopDialogRequest(null);
            toast.add({
                type: 'success',
                title: t('common.friend_action.boop_sent')
            });
        } catch (error) {
            toast.add({
                type: 'error',
                title:
                    error instanceof Error
                        ? error.message
                        : t('common.friend_action.failed_to_send_boop')
            });
            throw error;
        } finally {
            actionStatusRef.current = 'idle';
            setActionStatus('idle');
        }
    }

    function handleBoopDialogOpenChange(nextOpen: boolean) {
        if (!nextOpen && actionStatusRef.current === 'idle') {
            setBoopDialogRequest(null);
        }
    }

    function openGroupModerationForUser() {
        const rosterUserId = normalizeUserId(profile?.id);
        if (
            !rosterUserId ||
            isCurrentUser ||
            actionStatusRef.current !== 'idle'
        ) {
            return;
        }

        openGroupQuickModerationDialog?.();
    }

    return {
        inviteMessageRequest,
        boopDialogRequest,
        handleBoopDialogOpenChange,
        handleInviteMessageDialogOpenChange,
        selectInviteMessage,
        sendUserBoopEmoji,
        actions: {
            openGroupModerationForUser,
            sendUserBoop,
            sendUserInvite,
            sendUserInviteRequest,
            setAvatarOverrideModeration,
            setExtendedUserModeration,
            setUserModeration,
            toggleWatch,
            unfriendUser,
            updateFriendRequest
        }
    };
}
