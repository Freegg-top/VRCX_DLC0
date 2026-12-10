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
    /**
     * 显式动作身份（数据行的 ownerUserId）。
     *
     * 用户定案：动作的身份由数据行唯一确定时，聚合态也允许执行，
     * 且必须**严格以该账号执行**（绝不回退到活跃会话账号）。
     * 缺省（既有调用方：好友行菜单 / 玩家资料卡 / 收藏）维持现状 ——
     * 聚合态拦截、聚焦态取聚焦账号。
     */
    actingUserId?: string;
};

/** 「自己」的判定基准：显式身份优先，否则活跃会话账号。 */
function otherUserId(id: unknown, selfUserId?: string): string {
    const userId = normalizeString(id);
    const currentUserId = normalizeString(
        selfUserId || useRuntimeStore.getState().auth.currentUserId
    );
    return userId && userId !== currentUserId ? userId : '';
}

/**
 * 动作失败 toast 文案。
 *
 * 切身份（聚焦副号 / 行动作）时透出后端文案（凭据过期等）；主会话路径保持原逻辑。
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
    label,
    actingUserId
}: FriendActionTarget): Promise<void> {
    const explicitActingUserId = normalizeString(actingUserId);
    const friendId = otherUserId(id, explicitActingUserId);
    if (!friendId) {
        return;
    }
    // 聚合态只读：只有「身份缺失」才拦 —— 行 owner 显式给出时身份已经确定，放行。
    if (!explicitActingUserId && blockAccountBoundAction()) {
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
    // 行 owner（显式）→ 严格以该账号请求邀请；
    // 否则聚焦非活跃账号 → 以该账号身份；合流 / 聚焦活跃账号 → 不传字段。
    const resolvedActingUserId = explicitActingUserId || resolveActingUserId();
    try {
        await sendRequestInviteToUser({
            receiverUserId: friendId,
            ...(resolvedActingUserId
                ? { actingUserId: resolvedActingUserId }
                : {})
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
                resolvedActingUserId
            )
        });
    }
}

export async function deliverFriendBoop(
    userId: string,
    emoji: BoopEmojiChoice | null,
    actingUserId?: string
): Promise<void> {
    const explicitActingUserId = normalizeString(actingUserId);
    // 聚合态只读：只有「身份缺失」才拦（行 owner 显式给出时身份已经确定）。
    if (!explicitActingUserId && blockAccountBoundAction()) {
        return;
    }
    // 显式身份（行 owner）时销的是**该账号**收到的 Boop 通知；
    // 缺省维持现状（活跃会话），聚焦态的身份解析交给 actingIdentityService。
    await dismissBoopNotifications({
        currentUserId:
            explicitActingUserId ||
            useRuntimeStore.getState().auth.currentUserId ||
            '',
        senderUserId: userId
    });
    const resolvedActingUserId = explicitActingUserId || resolveActingUserId();
    await sendBoopToUser({
        userId,
        emoji,
        ...(resolvedActingUserId ? { actingUserId: resolvedActingUserId } : {})
    });
}

export async function boopFriend({
    id,
    label,
    actingUserId
}: FriendActionTarget): Promise<void> {
    const explicitActingUserId = normalizeString(actingUserId);
    const friendId = otherUserId(id, explicitActingUserId);
    if (!friendId) {
        return;
    }
    // 聚合态只读：只有「身份缺失」才拦（行 owner 显式给出时身份已经确定）。
    if (!explicitActingUserId && blockAccountBoundAction()) {
        return;
    }
    const resolvedActingUserId = explicitActingUserId || resolveActingUserId();
    try {
        const result = await useModalStore
            .getState()
            .boopPrompt({ targetLabel: label || friendId });
        if (!result.ok) {
            return;
        }
        await deliverFriendBoop(
            friendId,
            result.value ?? null,
            explicitActingUserId || undefined
        );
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
                resolvedActingUserId
            )
        });
    }
}
