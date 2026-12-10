import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';

import { normalizeFeedId as normalizeId } from '@/components/feed/feedRows';
import type {
    FeedFriendActionTarget,
    FeedFriendActions,
    FeedLocationActionPayload
} from '@/components/feed/feedTypes';
import { useCurrentInviteContext } from '@/lib/useCurrentInviteContext';
import {
    getAccountPresenceSnapshot,
    refreshAccountPresences
} from '@/services/accountPresenceService';
import {
    actionErrorTitle,
    resolveActingUserId
} from '@/services/actingIdentityService';
import { openWorldDialog } from '@/services/dialogService';
import {
    boopFriend,
    requestInviteFromFriend
} from '@/services/friendActionService';
import { sendInviteToLocation } from '@/services/inviteDeliveryService';
import { selfInviteToInstance } from '@/services/launchService';
import {
    addFeedHiddenUserPreference,
    removeFeedHiddenUserPreference
} from '@/services/preferencesService';
import { toast } from '@/services/toastService';
import { checkCanInvite, checkCanInviteSelf } from '@/shared/utils/invite';
import { parseLocation } from '@/shared/utils/location';
import { useAccountBoundActionsLocked } from '@/state/aggregateActionPolicy';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useModalStore } from '@/state/modalStore';
import { usePreferencesStore } from '@/state/preferencesStore';
import { resolveActiveAccountUserId } from '@/state/runtimeSessionStateStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import {
    FEED_ROW_OWNER_UNRESOLVED_MESSAGE,
    resolveFeedRowOwnerUserId
} from './feedRowActionIdentity';

function resolveActionFriendId(friend: FeedFriendActionTarget) {
    return normalizeId(friend?.id || friend?.userId);
}

export function useFeedFriendActions(): FeedFriendActions {
    const { t } = useTranslation();
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const canBoopFromFeed = useRuntimeStore(
        (state) => state.auth.currentUserSnapshot?.isBoopingEnabled === true
    );
    const friendIds = useFriendRosterStore(
        useShallow((state) => Object.keys(state.friendsById))
    );
    const feedHiddenUsers = usePreferencesStore(
        (state) => state.feedHiddenUsers
    );
    const confirm = useModalStore((state) => state.confirm);
    const normalizedCurrentUserId = normalizeId(currentUserId);
    const friendIdSet = useMemo(() => new Set(friendIds), [friendIds]);
    const hiddenUserIdSet = useMemo(
        () => new Set(feedHiddenUsers),
        [feedHiddenUsers]
    );
    const {
        currentInviteLocation,
        canInviteFromCurrentLocation,
        canSendInvite: canSendInviteFromFeed
    } = useCurrentInviteContext();
    // 聚合态（多账号 UI 可见且未聚焦）：动作身份必须由数据行唯一确定。
    const aggregateActionsLocked = useAccountBoundActionsLocked();

    /**
     * 行级动作身份（用户定案）。
     *
     * 聚合态：行的 ownerUserId 就是唯一答案 —— 显式传下去，严格以该账号执行；
     * 行 owner 缺失 / 为空时**拒绝执行**（绝不回退到活跃会话账号，那正是「隐藏特权」）。
     * 聚焦态 / 单账号：返回空身份，由调用方回落到 actingIdentityService
     * （聚焦非活跃账号 = 聚焦账号；聚焦活跃账号 / 单账号 = 不传字段）。
     */
    const resolveRowIdentity = useCallback(
        (friend: FeedFriendActionTarget) => {
            if (!aggregateActionsLocked) {
                return { ok: true as const, actingUserId: undefined };
            }
            const rowOwnerUserId = resolveFeedRowOwnerUserId(friend);
            if (!rowOwnerUserId) {
                return { ok: false as const, actingUserId: undefined };
            }
            return { ok: true as const, actingUserId: rowOwnerUserId };
        },
        [aggregateActionsLocked]
    );

    const refuseUnresolvedRowOwner = useCallback(() => {
        toast.add({
            type: 'error',
            title: FEED_ROW_OWNER_UNRESOLVED_MESSAGE
        });
    }, []);

    /**
     * 邀请的发出位置：必须与动作身份同属一个账号。
     *
     * 聚合态的行 owner、聚焦态的聚焦账号都可能不是会话账号 —— 拿活跃会话的
     * 「当前实例」发邀请，等于用别人的房间替该账号发命令。所以非会话账号一律用它
     * 自己的在场位置（accountPresence 快照，触发时现拉一次，避免用 30 秒前的旧位置）；
     * 查不到就拒绝（调用方 toast），不做任何跨账号借用。
     * 会话账号（聚焦活跃账号 / 单账号 / 行 owner 就是会话账号）沿用原上下文，零回归。
     */
    const resolveInviteContext = useCallback(
        async (actingUserId: string | undefined) => {
            const sessionUserId = normalizeId(
                resolveActiveAccountUserId() ?? currentUserId
            );
            if (!actingUserId || actingUserId === sessionUserId) {
                return {
                    location: currentInviteLocation,
                    canInvite: canInviteFromCurrentLocation
                };
            }
            await refreshAccountPresences();
            const presence = getAccountPresenceSnapshot()[actingUserId];
            const location = normalizeId(presence?.location);
            if (!location) {
                return null;
            }
            return {
                location,
                canInvite: checkCanInvite(location, {
                    currentUserId: actingUserId,
                    lastLocationStr: location,
                    cachedInstances: null
                })
            };
        },
        [canInviteFromCurrentLocation, currentInviteLocation, currentUserId]
    );

    const isFeedUserHidden = useCallback(
        (userId: string) => hiddenUserIdSet.has(normalizeId(userId)),
        [hiddenUserIdSet]
    );

    const addFeedHiddenUser = useCallback(
        async (userId: string) => {
            try {
                await addFeedHiddenUserPreference(userId);
            } catch (error) {
                toast.add({
                    type: 'error',
                    title:
                        error instanceof Error
                            ? error.message
                            : t('view.settings.toast.failed_to_save_setting')
                });
            }
        },
        [t]
    );

    const removeFeedHiddenUser = useCallback(
        async (userId: string) => {
            try {
                await removeFeedHiddenUserPreference(userId);
            } catch (error) {
                toast.add({
                    type: 'error',
                    title:
                        error instanceof Error
                            ? error.message
                            : t('view.settings.toast.failed_to_save_setting')
                });
            }
        },
        [t]
    );

    const canUseFeedFriendLocation = useCallback(
        (location: string) => {
            const normalizedLocation = normalizeId(location);
            const parsedLocation = parseLocation(normalizedLocation);
            if (
                !parsedLocation.isRealInstance ||
                !parsedLocation.worldId ||
                !parsedLocation.instanceId
            ) {
                return false;
            }
            return checkCanInviteSelf(normalizedLocation, {
                currentUserId: normalizedCurrentUserId,
                cachedInstances: new Map(),
                friends: friendIdSet
            });
        },
        [friendIdSet, normalizedCurrentUserId]
    );

    /**
     * 邀请自己（自我邀请）。
     *
     * 刻意**不传行 owner**：自我邀请走的后端命令没有 `actingUserId` 字段，
     * 传了也无法以该账号执行 —— launchService 会拒绝（绝不悄悄落到活跃会话账号）。
     * 因此聚合态下这一项仍由服务层的聚合锁拦下，UI 侧保持禁用 + 提示。
     */
    const selfInviteFeedFriendLocation = useCallback(
        async (location: string) => {
            const normalizedLocation = normalizeId(location);
            const parsedLocation = parseLocation(normalizedLocation);
            if (
                !parsedLocation.isRealInstance ||
                !parsedLocation.worldId ||
                !parsedLocation.instanceId
            ) {
                return;
            }
            try {
                await selfInviteToInstance(
                    normalizedLocation,
                    parsedLocation.shortName || ''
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
                            : t('view.feed.toast.failed_to_send_self_invite')
                });
            }
        },
        [t]
    );

    const sendFeedFriendInvite = useCallback(
        async (friend: FeedFriendActionTarget) => {
            const identity = resolveRowIdentity(friend);
            if (!identity.ok) {
                refuseUnresolvedRowOwner();
                return;
            }
            // 聚合态 → 行 owner；聚焦非活跃账号 → 聚焦账号（与聚合态同款显式传下去）；
            // 聚焦活跃账号 / 单账号 → 不传字段（零回归）。
            const actingUserId = identity.actingUserId || resolveActingUserId();
            const friendId = resolveActionFriendId(friend);
            // 「自己」按动作身份判定：聚合态以行 owner 为准，聚焦态以聚焦账号为准。
            const selfUserId = actingUserId || normalizedCurrentUserId;
            if (!friendId || friendId === selfUserId) {
                return;
            }
            const inviteContext = await resolveInviteContext(actingUserId);
            if (!inviteContext?.location) {
                toast.add({
                    type: 'error',
                    title: t(
                        'view.feed.error.cannot_invite_no_current_vrchat_location_is_available'
                    )
                });
                return;
            }
            if (!inviteContext.canInvite) {
                toast.add({
                    type: 'error',
                    title: t(
                        'view.feed.error.cannot_invite_from_the_current_instance_type'
                    )
                });
                return;
            }
            const parsedLocation = parseLocation(inviteContext.location);
            if (!parsedLocation.worldId || !parsedLocation.instanceId) {
                toast.add({
                    type: 'error',
                    title: t(
                        'view.feed.error.cannot_invite_current_location_is_not_a_concrete_instance'
                    )
                });
                return;
            }
            const result = await confirm({
                title: t('view.feed.modal.send_invite'),
                description:
                    typeof friend?.displayName === 'string'
                        ? friend.displayName
                        : 'this user',
                confirmText: t('view.feed.modal.invite'),
                cancelText: t('common.actions.cancel')
            });
            if (!result.ok) {
                return;
            }
            try {
                const inviteLocation =
                    parsedLocation.tag || inviteContext.location;
                // 位置与身份同属一个账号（聚合态行 owner / 聚焦账号），
                // 会话账号时两者都是主会话的当前实例（零回归）。
                await sendInviteToLocation({
                    receiverUserId: friendId,
                    instanceId: inviteLocation,
                    worldId: parsedLocation.worldId,
                    rsvp: true,
                    ...(actingUserId ? { actingUserId } : {})
                });
                toast.add({ type: 'success', title: t('message.invite.sent') });
            } catch (error) {
                toast.add({
                    type: 'error',
                    title: actionErrorTitle(
                        error,
                        t('view.feed.toast.failed_to_send_invite'),
                        actingUserId
                    )
                });
            }
        },
        [
            confirm,
            normalizedCurrentUserId,
            refuseUnresolvedRowOwner,
            resolveInviteContext,
            resolveRowIdentity,
            t
        ]
    );

    const requestFeedFriendInvite = useCallback(
        async (friend: FeedFriendActionTarget) => {
            const identity = resolveRowIdentity(friend);
            if (!identity.ok) {
                refuseUnresolvedRowOwner();
                return;
            }
            await requestInviteFromFriend({
                id: resolveActionFriendId(friend),
                label:
                    typeof friend?.displayName === 'string'
                        ? friend.displayName
                        : '',
                ...(identity.actingUserId
                    ? { actingUserId: identity.actingUserId }
                    : {})
            });
        },
        [refuseUnresolvedRowOwner, resolveRowIdentity]
    );

    const sendFeedFriendBoop = useCallback(
        async (friend: FeedFriendActionTarget) => {
            const identity = resolveRowIdentity(friend);
            if (!identity.ok) {
                refuseUnresolvedRowOwner();
                return;
            }
            await boopFriend({
                id: resolveActionFriendId(friend),
                label: normalizeId(friend?.displayName || friend?.username),
                ...(identity.actingUserId
                    ? { actingUserId: identity.actingUserId }
                    : {})
            });
        },
        [refuseUnresolvedRowOwner, resolveRowIdentity]
    );

    const openFeedNewInstance = useCallback(
        ({
            location = '',
            worldId = '',
            worldName = '',
            groupName = '',
            selfInvite = false
        }: FeedLocationActionPayload = {}) => {
            const parsedLocation = parseLocation(location);
            const target =
                normalizeId(worldId) ||
                parsedLocation.worldId ||
                normalizeId(location);
            if (!target) {
                return;
            }
            openWorldDialog({
                worldId: target,
                title: normalizeId(worldName) || target,
                initialAction: selfInvite
                    ? 'newInstanceSelfInvite'
                    : 'newInstance',
                initialNewInstanceDefaults: {
                    groupId: parsedLocation.groupId || '',
                    groupAccessType: parsedLocation.groupAccessType || '',
                    groupName: normalizeId(groupName),
                    region: parsedLocation.region || ''
                }
            });
        },
        []
    );

    return useMemo(
        () => ({
            canBoopFromFeed,
            canSendInviteFromFeed,
            canUseFeedFriendLocation,
            addFeedHiddenUser,
            isFeedUserHidden,
            openFeedNewInstance,
            removeFeedHiddenUser,
            requestFeedFriendInvite,
            selfInviteFeedFriendLocation,
            sendFeedFriendBoop,
            sendFeedFriendInvite
        }),
        [
            canBoopFromFeed,
            canSendInviteFromFeed,
            canUseFeedFriendLocation,
            addFeedHiddenUser,
            isFeedUserHidden,
            openFeedNewInstance,
            removeFeedHiddenUser,
            requestFeedFriendInvite,
            selfInviteFeedFriendLocation,
            sendFeedFriendBoop,
            sendFeedFriendInvite
        ]
    );
}
