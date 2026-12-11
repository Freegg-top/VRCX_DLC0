import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { BoopEmojiChoice } from '@/domain/entities/boopEmoji';
import type { InviteMessageType } from '@/platform/tauri/bindings';
import notificationPersistenceRepository, {
    type NotificationResponse
} from '@/repositories/notificationPersistenceRepository';
import { actionErrorTitle } from '@/services/actingIdentityService';
import {
    openAvatarDialog,
    openGroupDialog,
    openUserDialog,
    openWorldDialog
} from '@/services/dialogService';
import {
    convertFileUrlToImageUrl,
    openExternalLink
} from '@/services/entityMediaService';
import { signalFriendLogChanged } from '@/services/friendLogMutationService';
import {
    acceptFriendRequestNotification,
    acceptRequestInviteNotification,
    hideRemoteAndExpireNotification,
    resolveNotificationActingUserId,
    sendBoopReplyNotification,
    sendInviteResponseNotification,
    sendNotificationButtonResponse
} from '@/services/notificationActionService';
import { markAllNotificationsSeenWithFeedback } from '@/services/notificationMarkAllSeenService';
import { toast } from '@/services/toastService';
import { markVrcNotificationRead } from '@/services/vrcNotificationService';
import { withUploadTimeout } from '@/shared/utils/imageUpload';
import { parseLocation } from '@/shared/utils/location';
import { useModalStore } from '@/state/modalStore';
import {
    resolveNotificationOwnerUserId,
    useVrcNotificationStore
} from '@/state/vrcNotificationStore';

import { getNotificationActionKey } from './notificationActionPending';
import type {
    NotificationDialogRequest,
    NotificationRow
} from './notificationPageTypes';
import { shouldOpenBoopReplyDialog } from './notificationResponseModel';
import { normalizeWorldTarget } from './notificationRows';

type DialogParams = Record<string, unknown>;
type ConfirmationOptions = {
    skipConfirm?: boolean;
};
type InviteResponseSlotPayload = {
    imageData: string;
    notification: NotificationRow;
    row: { slot: number };
};

/**
 * 行 owner 解析不出来时的拒绝文案（红线：绝不回退到活跃会话账号）。
 * 与好友日志的同类保护一致，用直白英文，不新增 i18n 键。
 */
const NOTIFICATION_OWNER_UNRESOLVED_MESSAGE =
    'Notification owner account could not be resolved; refresh and try again.';

export function useNotificationActions({
    canInviteFromCurrentLocation,
    currentInviteLocation,
    currentUserId,
    notificationTypeLabel,
    reload,
    setBoopReplyRequest,
    setInviteResponseRequest
}: {
    canInviteFromCurrentLocation: boolean;
    currentInviteLocation?: string;
    currentUserId?: string;
    notificationTypeLabel: (type: string | undefined) => string;
    reload: () => void;
    setBoopReplyRequest: (request: NotificationRow | null) => void;
    setInviteResponseRequest: (request: NotificationDialogRequest) => void;
}) {
    const { t } = useTranslation();
    const confirm = useModalStore((state) => state.confirm);
    const openImagePreview = useModalStore((state) => state.openImagePreview);
    const pendingKeysRef = useRef(new Set<string>());
    const [pendingNotificationKeys, setPendingNotificationKeys] = useState<
        ReadonlySet<string>
    >(() => new Set());

    const runExclusive = useCallback(
        async (notification: NotificationRow, task: () => Promise<void>) => {
            const key = getNotificationActionKey(notification);
            if (!key) {
                await task();
                return;
            }
            if (pendingKeysRef.current.has(key)) {
                return;
            }
            pendingKeysRef.current.add(key);
            setPendingNotificationKeys(new Set(pendingKeysRef.current));
            try {
                await task();
            } finally {
                pendingKeysRef.current.delete(key);
                setPendingNotificationKeys(new Set(pendingKeysRef.current));
            }
        },
        []
    );
    const openUser = useCallback((params: DialogParams) => {
        openUserDialog(params);
    }, []);
    const openGroup = useCallback((params: DialogParams) => {
        openGroupDialog(params);
    }, []);

    /**
     * 动作身份：通知行的归属账号（红线）。
     *
     * 聚合视图里的行来自不同账号，回信必须以**该行所属账号**的身份发出 ——
     * 不需要先聚焦。行的 owner 解析不出来（缺失 / 脏数据）时**拒绝执行**，
     * 绝不回退到活跃会话账号（那正是「隐藏特权」）。
     */
    const requireOwnerUserIdOf = useCallback(
        (notification: NotificationRow) => {
            const ownerUserId = resolveNotificationOwnerUserId(
                useVrcNotificationStore.getState(),
                notification?.id
            );
            if (!ownerUserId) {
                throw new Error(NOTIFICATION_OWNER_UNRESOLVED_MESSAGE);
            }
            return ownerUserId;
        },
        []
    );

    /**
     * 该行动作是否切了身份（行 owner ≠ 当前会话账号）。
     *
     * 只用于错误文案：切身份时必须原样透出后端文案（凭据过期 / stale），
     * 主会话路径保持今天的解析逻辑。解析不出 owner 时按「没切身份」处理 ——
     * 那种情况动作根本不会发出去（`requireOwnerUserIdOf` 已经拒绝）。
     */
    const actingUserIdOf = useCallback((notification: NotificationRow) => {
        const ownerUserId = resolveNotificationOwnerUserId(
            useVrcNotificationStore.getState(),
            notification?.id
        );
        return resolveNotificationActingUserId(ownerUserId);
    }, []);

    /** 失败文案：切身份时取后端原文，否则沿用今天的 `error.message`。 */
    const actionErrorText = useCallback(
        (
            error: unknown,
            fallback: string,
            notification?: NotificationRow | null
        ) =>
            actionErrorTitle(
                error,
                fallback,
                notification ? actingUserIdOf(notification) : undefined
            ),
        [actingUserIdOf]
    );

    /**
     * 对话框只读 `error.message`：切身份失败时把后端文案原样抛出去，
     * 未切身份时原样抛出今天的错误对象（零回归）。
     */
    const rethrowActionError = useCallback(
        (error: unknown, notification: NotificationRow): never => {
            const actingUserId = actingUserIdOf(notification);
            if (!actingUserId) {
                throw error;
            }
            const backendError = new Error(
                actionErrorTitle(
                    error,
                    error instanceof Error
                        ? error.message
                        : String(error ?? ''),
                    actingUserId
                )
            );
            backendError.cause = error;
            throw backendError;
        },
        [actingUserIdOf]
    );

    const openNotificationLink = useCallback((link: unknown) => {
        const value = String(link || '').trim();
        if (!value) return;
        if (value.startsWith('user:')) {
            const userId = value.slice('user:'.length);
            openUserDialog({ userId });
            return;
        }
        if (value.startsWith('group:')) {
            const groupId = value.slice('group:'.length);
            openGroupDialog({ groupId });
            return;
        }
        if (value.startsWith('event:')) {
            const [groupId] = value.slice('event:'.length).split(',');
            if (groupId) {
                openGroupDialog({ groupId });
                return;
            }
        }
        if (value.startsWith('world:')) {
            const worldId = normalizeWorldTarget(value.slice('world:'.length));
            openWorldDialog({ worldId });
            return;
        }
        if (value.startsWith('avatar:')) {
            const avatarId = value.slice('avatar:'.length);
            openAvatarDialog({ avatarId });
            return;
        }
        openExternalLink(value, { directAccess: true });
    }, []);

    const openNotificationTypeTarget = useCallback(
        (notification: NotificationRow) => {
            if (
                (notification.type === 'group.queueReady' ||
                    notification.type === 'instance.closed') &&
                notification.location
            ) {
                openWorldDialog({
                    title:
                        notification.worldName ||
                        notification.details?.worldName ||
                        undefined,
                    worldId: notification.location
                });
                return;
            }
            if (notification.link) {
                openNotificationLink(notification.link);
            }
        },
        [openNotificationLink]
    );

    const notificationTypeIsClickable = useCallback(
        (notification: NotificationRow) =>
            Boolean(
                notification.link ||
                ((notification.type === 'group.queueReady' ||
                    notification.type === 'instance.closed') &&
                    notification.location)
            ),
        []
    );

    const openNotificationImagePreview = useCallback(
        (notification: NotificationRow) => {
            const imageUrl =
                notification.details?.imageUrl || notification.imageUrl || '';
            if (!imageUrl || imageUrl.startsWith('default_')) {
                return;
            }
            openImagePreview({
                title:
                    notification.title ||
                    notification.message ||
                    notification.type ||
                    'Notification image',
                url: convertFileUrlToImageUrl(imageUrl, 1024)
            });
        },
        [openImagePreview]
    );

    const markSeen = useCallback(
        async (notification: NotificationRow) => {
            try {
                // 身份红线：行 owner 解析不出来就拒绝，绝不用活跃会话账号标记。
                requireOwnerUserIdOf(notification);
                const result = await markVrcNotificationRead(notification);
                if (result.remoteFailed) {
                    toast.add({
                        type: 'warning',
                        title: t(
                            'view.notifications.toast.marked_read_locally_only'
                        ),
                        description: result.message || undefined
                    });
                }
            } catch (error) {
                toast.add({
                    type: 'error',
                    title: actionErrorText(
                        error,
                        t(
                            'view.notifications.toast.failed_to_mark_notification_as_seen'
                        ),
                        notification
                    )
                });
            }
        },
        [actionErrorText, requireOwnerUserIdOf, t]
    );

    const markAllSeen = useCallback(() => {
        // 身份红线：视图里只要有一行解析不出 owner 就整批拒绝 ——
        // 否则服务层会拿活跃会话账号去标记别人的通知。
        const state = useVrcNotificationStore.getState();
        if (
            state.rows.some(
                (row) => !resolveNotificationOwnerUserId(state, row?.id)
            )
        ) {
            toast.add({
                type: 'error',
                title: NOTIFICATION_OWNER_UNRESOLVED_MESSAGE
            });
            return;
        }
        return markAllNotificationsSeenWithFeedback(
            t(
                'host.vrc_notification_center.toast.failed_to_mark_notifications_as_seen'
            )
        );
    }, [t]);

    const deleteNotification = useCallback(
        async (
            notification: NotificationRow,
            { skipConfirm = false }: ConfirmationOptions = {}
        ) => {
            try {
                if (!skipConfirm) {
                    const result = await confirm({
                        confirmText: t('common.actions.delete'),
                        description: t(
                            'view.notifications.modal.delete_the_local_value_log_entry',
                            {
                                value: notificationTypeLabel(notification.type)
                            }
                        ),
                        destructive: true,
                        title: t(
                            'view.notifications.modal.delete_notification_log_entry'
                        )
                    });
                    if (!result.ok) {
                        return;
                    }
                }
                await runExclusive(notification, async () => {
                    await notificationPersistenceRepository.deleteNotification({
                        id:
                            typeof notification.id === 'string'
                                ? notification.id
                                : '',
                        userId: requireOwnerUserIdOf(notification)
                    });
                    await reload();
                    toast.add({
                        type: 'success',
                        title: t(
                            'view.notification.success.notification_log_entry_deleted'
                        )
                    });
                });
            } catch (error) {
                toast.add({
                    type: 'error',
                    title:
                        error instanceof Error
                            ? error.message
                            : t(
                                  'view.notifications.toast.failed_to_delete_notification'
                              )
                });
            }
        },
        [
            confirm,
            notificationTypeLabel,
            requireOwnerUserIdOf,
            reload,
            runExclusive,
            t
        ]
    );

    const acceptFriendRequest = useCallback(
        async (notification: NotificationRow) => {
            try {
                const result = await confirm({
                    description: `${t(
                        'view.notifications.dynamic.accept_the_friend_request_from_value',
                        {
                            value: notification.senderUsername || 'this user'
                        }
                    )} ${t('view.notifications.modal.accept_friend_request_consequence')}`,
                    title: t('view.notifications.modal.accept_friend_request')
                });
                if (!result.ok) {
                    return;
                }
                await runExclusive(notification, async () => {
                    // 身份红线：以该通知所属账号的身份接受好友请求。
                    const ownerUserId = requireOwnerUserIdOf(notification);
                    const acceptResult = await acceptFriendRequestNotification({
                        notification,
                        ownerUserId
                    });
                    await reload();
                    if (acceptResult.status === 'not-found') {
                        return;
                    }
                    // 好友日志变化写进的是「该通知所属账号」的日志，红点待读按它记。
                    signalFriendLogChanged(ownerUserId);
                    if (acceptResult.outcome.status === 'remoteOkLocalFailed') {
                        toast.add({
                            type: 'warning',
                            title: t(
                                'dialog.user.toast.applied_on_vrchat_but_local_update_failed'
                            )
                        });
                    } else {
                        toast.add({
                            type: 'success',
                            title: t(
                                'view.notification.success.friend_request_accepted'
                            )
                        });
                    }
                });
            } catch (error) {
                toast.add({
                    type: 'error',
                    title: actionErrorText(
                        error,
                        t(
                            'view.notifications.toast.failed_to_accept_friend_request'
                        ),
                        notification
                    )
                });
            }
        },
        [
            actionErrorText,
            confirm,
            reload,
            requireOwnerUserIdOf,
            runExclusive,
            t
        ]
    );

    const hideNotification = useCallback(
        async (
            notification: NotificationRow,
            { skipConfirm = false }: ConfirmationOptions = {}
        ) => {
            const isFriendRequest = notification.type === 'friendRequest';
            try {
                if (!skipConfirm) {
                    const result = await confirm(
                        isFriendRequest
                            ? {
                                  confirmText: t(
                                      'view.notifications.modal.ignore'
                                  ),
                                  description: t(
                                      'view.notifications.modal.ignore_friend_request_consequence'
                                  ),
                                  title: t(
                                      'view.notifications.modal.ignore_friend_request'
                                  )
                              }
                            : {
                                  confirmText: t(
                                      'view.notifications.modal.decline'
                                  ),
                                  description: `${t(
                                      'view.notifications.dynamic.decline_the_value_notification',
                                      {
                                          value: notificationTypeLabel(
                                              notification.type
                                          )
                                      }
                                  )} ${t('view.notifications.modal.decline_notification_consequence')}`,
                                  destructive: true,
                                  title: t(
                                      'view.notifications.modal.decline_notification'
                                  )
                              }
                    );
                    if (!result.ok) {
                        return;
                    }
                }
                await runExclusive(notification, async () => {
                    await hideRemoteAndExpireNotification({
                        currentUserId: requireOwnerUserIdOf(notification),
                        notification
                    });
                    await reload();
                    toast.add({
                        type: 'success',
                        title: isFriendRequest
                            ? t(
                                  'view.notification.success.friend_request_ignored'
                              )
                            : t(
                                  'view.notification.success.notification_declined'
                              )
                    });
                });
            } catch (error) {
                toast.add({
                    type: 'error',
                    title: actionErrorText(
                        error,
                        t(
                            'view.notifications.toast.failed_to_decline_notification'
                        ),
                        notification
                    )
                });
            }
        },
        [
            actionErrorText,
            confirm,
            notificationTypeLabel,
            requireOwnerUserIdOf,
            reload,
            runExclusive,
            t
        ]
    );

    const acceptRequestInvite = useCallback(
        async (notification: NotificationRow) => {
            try {
                if (!currentInviteLocation) {
                    toast.add({
                        type: 'error',
                        title: t(
                            'view.notification.error.cannot_invite_no_current_vrchat_location_is_available'
                        )
                    });
                    return;
                }
                if (!canInviteFromCurrentLocation) {
                    toast.add({
                        type: 'error',
                        title: t(
                            'view.notification.error.cannot_invite_from_the_current_instance_type'
                        )
                    });
                    return;
                }
                const parsedLocation = parseLocation(currentInviteLocation);
                if (!parsedLocation.worldId || !parsedLocation.instanceId) {
                    toast.add({
                        type: 'error',
                        title: t(
                            'view.notification.error.cannot_invite_current_location_is_not_a_concrete_instance'
                        )
                    });
                    return;
                }
                const result = await confirm({
                    description: `${t(
                        'view.notifications.dynamic.send_an_invite_to_value',
                        {
                            value: notification.senderUsername || 'this user'
                        }
                    )} ${t('view.notifications.modal.send_invite_consequence')}`,
                    title: t('view.notifications.modal.send_invite')
                });
                if (!result.ok) {
                    return;
                }
                await runExclusive(notification, async () => {
                    await acceptRequestInviteNotification({
                        currentUserId: requireOwnerUserIdOf(notification),
                        instanceId: currentInviteLocation,
                        notification,
                        worldId: parsedLocation.worldId
                    });
                    await reload();
                    toast.add({
                        type: 'success',
                        title: t('message.invite.sent')
                    });
                });
            } catch (error) {
                toast.add({
                    type: 'error',
                    title: actionErrorText(
                        error,
                        t('view.notifications.toast.failed_to_send_invite'),
                        notification
                    )
                });
            }
        },
        [
            actionErrorText,
            canInviteFromCurrentLocation,
            confirm,
            currentInviteLocation,
            requireOwnerUserIdOf,
            reload,
            runExclusive,
            t
        ]
    );

    const sendInviteResponseWithMessage = useCallback(
        (notification: NotificationRow, messageType: InviteMessageType) => {
            if (!currentUserId) {
                toast.add({
                    type: 'error',
                    title: t(
                        'view.notification.error.cannot_send_invite_response_no_current_user_session_is_available'
                    )
                });
                return;
            }
            setInviteResponseRequest({
                messageType,
                notification
            });
        },
        [currentUserId, setInviteResponseRequest, t]
    );

    const sendInviteResponseSlot = useCallback(
        async ({ imageData, notification, row }: InviteResponseSlotPayload) => {
            if (!currentUserId) {
                throw new Error(
                    'Cannot send invite response: no current user session is available.'
                );
            }
            try {
                const result = await sendInviteResponseNotification({
                    currentUserId: requireOwnerUserIdOf(notification),
                    imageData,
                    notification,
                    responseSlot: row.slot,
                    withUploadTimeout
                });
                await Promise.resolve(reload()).catch(() => undefined);
                toast.add({
                    type: 'success',
                    title: result.sentPhoto
                        ? t(
                              'view.notifications.toast.invite_response_photo_sent'
                          )
                        : t('view.notifications.toast.invite_response_sent')
                });
            } catch (error) {
                // 对话框只读 error.message：切身份时换成后端原文。
                rethrowActionError(error, notification);
            }
        },
        [currentUserId, rethrowActionError, requireOwnerUserIdOf, reload, t]
    );

    const sendBoopReply = useCallback(
        async (
            notification: NotificationRow | null,
            emoji: BoopEmojiChoice | null
        ) => {
            if (!notification) {
                return;
            }
            try {
                await sendBoopReplyNotification({
                    currentUserId: requireOwnerUserIdOf(notification),
                    emoji,
                    notification
                });
            } catch (error) {
                // 对话框只读 error.message：切身份时换成后端原文。
                rethrowActionError(error, notification);
            }
            await reload();
            toast.add({
                type: 'success',
                title: t('view.notification.success.boop_sent')
            });
        },
        [rethrowActionError, requireOwnerUserIdOf, reload, t]
    );

    const sendNotificationResponse = useCallback(
        async (
            notification: NotificationRow,
            response: NotificationResponse
        ) => {
            try {
                if (response?.type === 'link') {
                    openNotificationLink(response.data);
                    return;
                }
                if (shouldOpenBoopReplyDialog(notification, response)) {
                    setBoopReplyRequest(notification);
                    return;
                }
                await runExclusive(notification, async () => {
                    await sendNotificationButtonResponse({
                        currentUserId: requireOwnerUserIdOf(notification),
                        notification,
                        response
                    });
                    await reload();
                    toast.add({
                        type: 'success',
                        title: t(
                            'view.notification.success.notification_response_sent'
                        )
                    });
                });
            } catch (error) {
                await reload();
                toast.add({
                    type: 'error',
                    title: actionErrorText(
                        error,
                        t(
                            'view.notifications.toast.failed_to_send_notification_response'
                        ),
                        notification
                    )
                });
            }
        },
        [
            actionErrorText,
            openNotificationLink,
            requireOwnerUserIdOf,
            reload,
            runExclusive,
            setBoopReplyRequest,
            t
        ]
    );

    return {
        acceptFriendRequest,
        acceptRequestInvite,
        deleteNotification,
        hideNotification,
        markAllSeen,
        markSeen,
        notificationTypeIsClickable,
        openGroup,
        openNotificationImagePreview,
        openNotificationLink,
        openNotificationTypeTarget,
        openUser,
        pendingNotificationKeys,
        sendBoopReply,
        sendInviteResponseSlot,
        sendInviteResponseWithMessage,
        sendNotificationResponse
    };
}
