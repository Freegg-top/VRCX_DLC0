import type { BoopEmojiChoice } from '@/domain/entities/boopEmoji';
import { blockAccountBoundAction } from '@/services/accountBoundActionGuard';
import {
    actionErrorTitle,
    resolveActingUserId
} from '@/services/actingIdentityService';
import {
    sendBoopToUser,
    sendRequestInviteToUser
} from '@/services/inviteDeliveryService';
import { dismissBoopNotifications } from '@/services/notificationActionService';
import { toast } from '@/services/toastService';
import { normalizeString } from '@/shared/utils/string';
import { useModalStore } from '@/state/modalStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import i18n from './i18nService';
import { recordRecentAction } from './recentActionService';

type FriendActionTarget = {
    id: unknown;
    label: string;
};

function otherUserId(id: unknown): string {
    const userId = normalizeString(id);
    const currentUserId = normalizeString(
        useRuntimeStore.getState().auth.currentUserId
    );
    return userId && userId !== currentUserId ? userId : '';
}

/**
 * 动作失败 toast 文案。
 *
 * 切身份（聚焦副号）时透出后端文案（凭据过期等）；主会话路径保持原逻辑。
 */
function errorTitle(
    error: unknown,
    fallbackKey: string,
    actingUserId: string | undefined
): string {
    return actionErrorTitle(error, i18n.t(fallbackKey), actingUserId);
}

export async function requestInviteFromFriend({
    id,
    label
}: FriendActionTarget): Promise<void> {
    const friendId = otherUserId(id);
    if (!friendId || blockAccountBoundAction()) {
        return;
    }
    const result = await useModalStore.getState().confirm({
        title: i18n.t('common.friend_action.request_invite_title'),
        description: label || friendId,
        confirmText: i18n.t('common.friend_action.request_invite_confirm'),
        cancelText: i18n.t('common.actions.cancel')
    });
    if (!result.ok) {
        return;
    }
    // 聚焦非活跃账号 → 以该账号身份请求邀请；合流 / 聚焦活跃账号 → 不传字段。
    const actingUserId = resolveActingUserId();
    try {
        await sendRequestInviteToUser({
            receiverUserId: friendId,
            ...(actingUserId ? { actingUserId } : {})
        });
        recordRecentAction(friendId, 'Request Invite');
        toast.add({
            type: 'success',
            title: i18n.t('common.friend_action.invite_request_sent')
        });
    } catch (error) {
        toast.add({
            type: 'error',
            title: errorTitle(
                error,
                'common.friend_action.failed_to_request_invite',
                actingUserId
            )
        });
    }
}

export async function deliverFriendBoop(
    userId: string,
    emoji: BoopEmojiChoice | null
): Promise<void> {
    if (blockAccountBoundAction()) {
        return;
    }
    await dismissBoopNotifications({
        currentUserId: useRuntimeStore.getState().auth.currentUserId || '',
        senderUserId: userId
    });
    // 聚焦态以聚焦账号身份 Boop；合流态保持当前会话身份（不传字段）。
    const actingUserId = resolveActingUserId();
    await sendBoopToUser({
        userId,
        emoji,
        ...(actingUserId ? { actingUserId } : {})
    });
}

export async function boopFriend({
    id,
    label
}: FriendActionTarget): Promise<void> {
    const friendId = otherUserId(id);
    if (!friendId || blockAccountBoundAction()) {
        return;
    }
    const actingUserId = resolveActingUserId();
    try {
        const result = await useModalStore
            .getState()
            .boopPrompt({ targetLabel: label || friendId });
        if (!result.ok) {
            return;
        }
        await deliverFriendBoop(friendId, result.value ?? null);
        toast.add({
            type: 'success',
            title: i18n.t('common.friend_action.boop_sent')
        });
    } catch (error) {
        toast.add({
            type: 'error',
            title: errorTitle(
                error,
                'common.friend_action.failed_to_send_boop',
                actingUserId
            )
        });
    }
}
