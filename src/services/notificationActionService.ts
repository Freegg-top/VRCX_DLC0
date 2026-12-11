import {
    toBoopEmojiSendParams,
    type BoopEmojiChoice
} from '@/domain/entities/boopEmoji';
import {
    commands,
    type NotificationActionOutcome,
    type NotificationTarget,
    type SocialFriendMutationOutcome
} from '@/platform/tauri/bindings';
import notificationPersistenceRepository, {
    type NotificationResponse,
    type NotificationRow
} from '@/repositories/notificationPersistenceRepository';
import { actingUserIdFields } from '@/services/actingIdentityService';
import { recordRecentBoopEmoji } from '@/services/boopRecentService';
import { resolveActiveAccountUserId } from '@/state/runtimeSessionStateStore';

type NotificationRecord = Partial<
    Pick<
        NotificationRow,
        | 'id'
        | 'version'
        | 'type'
        | 'senderUserId'
        | 'senderUsername'
        | 'expired'
        | 'link'
    >
>;

interface NotificationActionInput {
    currentUserId?: string;
    notification?: NotificationRecord | null;
}

interface FriendRequestNotificationInput {
    notification?: NotificationRecord | null;
    targetUser?: { displayName?: string } | null;
    /**
     * 该通知所属账号（行 owner）。
     *
     * 通知动作的身份红线：回信必须以**通知所属账号**的身份发出。
     * 缺省时不带 `actingUserId`（走活跃会话）—— 用户资料卡等既有单账号路径不变。
     */
    ownerUserId?: string;
}

interface AcceptRequestInviteInput extends NotificationActionInput {
    instanceId?: string;
    worldId?: string;
}

interface InviteResponseInput extends NotificationActionInput {
    responseSlot: number;
    imageData?: string;
    withUploadTimeout?: (
        promise: Promise<NotificationActionOutcome>
    ) => Promise<NotificationActionOutcome>;
}

interface NotificationResponseInput extends NotificationActionInput {
    response?: Pick<NotificationResponse, 'data' | 'type'> | null;
}

interface BoopReplyInput extends NotificationActionInput {
    emoji?: BoopEmojiChoice | null;
}

function normalizeText(value: unknown): string {
    return typeof value === 'string'
        ? value.trim()
        : String(value ?? '').trim();
}

/**
 * 通知动作链的动作身份（`actingUserId`）。
 *
 * 后端判据：**有 acting 时 owner 必须等于 acting**（不匹配明确报 stale），
 * 缺省 = 主会话。所以 acting 只能取**本次动作的 owner**（行所属账号）：
 *
 * - owner 就是当前会话账号 → 字段整体缺省（单账号 / 聚焦会话账号 / 聚合态里
 *   属于活跃账号的行，payload 与今天逐字节一致，零回归）；
 * - owner 是另一个账号（聚合态的副账号行、聚焦非活跃账号）→ 带 `actingUserId`，
 *   后端用该账号的隔离客户端执行；
 * - owner 解析不出来 → 不带字段：绝不凭空造一个身份去切账号（调用方
 *   `requireOwnerUserIdOf` 已经在更外层拒绝，这里只做兜底）。
 *
 * 判定「当前会话账号」与 `resolveActingUserId()` 同源（运行时会话态镜像优先，
 * 回落 `runtimeStore.auth.currentUserId`），会话轮换后自动跟着走。
 */
export function resolveNotificationActingUserId(
    ownerUserId: string | null | undefined
): string | undefined {
    const owner = normalizeText(ownerUserId);
    if (!owner) {
        return undefined;
    }
    if (owner === normalizeText(resolveActiveAccountUserId())) {
        return undefined;
    }
    return owner;
}

/** 只有确实要切身份时才带 `actingUserId`（缺省必须整个字段不存在）。 */
function actingFieldsOf(ownerUserId: string | null | undefined): {
    actingUserId?: string;
} {
    return actingUserIdFields(resolveNotificationActingUserId(ownerUserId));
}

function requireNotification(
    notification: NotificationRecord | null | undefined
) {
    if (!notification) {
        throw new Error('Notification action requires a notification.');
    }
    return notification;
}

function toNotificationTarget(
    notification: NotificationRecord
): NotificationTarget {
    return {
        id: normalizeText(notification.id),
        version: Number(notification.version) || 0,
        type: normalizeText(notification.type),
        senderUserId: normalizeText(notification.senderUserId)
    };
}

function unwrapNotificationActionOutcome(
    outcome: NotificationActionOutcome
): NotificationActionOutcome {
    if (outcome.status === 'remoteFailed') {
        throw new Error(
            outcome.remoteError || 'VRChat notification request failed'
        );
    }
    if (outcome.status === 'remoteOkLocalFailed') {
        throw new Error(
            outcome.localError || 'Notification local update failed.'
        );
    }
    return outcome;
}

export async function findIncomingFriendRequestNotification({
    currentUserId,
    targetUserId
}: {
    currentUserId?: string;
    targetUserId?: string;
}) {
    const normalizedCurrentUserId = normalizeText(currentUserId);
    const normalizedTargetUserId = normalizeText(targetUserId);
    if (!normalizedCurrentUserId || !normalizedTargetUserId) {
        return null;
    }

    const rows = await notificationPersistenceRepository.queryNotifications({
        userId: normalizedCurrentUserId,
        filters: ['friendRequest']
    });
    return (
        rows.find(
            (row) =>
                row?.type === 'friendRequest' &&
                !row.expired &&
                normalizeText(row.senderUserId) === normalizedTargetUserId
        ) || null
    );
}

export async function expireNotificationLocally({
    currentUserId,
    notification
}: NotificationActionInput) {
    const target = requireNotification(notification);
    await notificationPersistenceRepository.expireNotification({
        userId: currentUserId,
        id: normalizeText(target.id)
    });
}

export async function hideRemoteAndExpireNotification({
    currentUserId,
    notification
}: NotificationActionInput) {
    const target = requireNotification(notification);
    const outcome = await commands.appNotificationHideAndExpire({
        ownerUserId: normalizeText(currentUserId),
        target: toNotificationTarget(target),
        // 行 owner 即动作身份；主会话账号不带字段（零回归）。
        ...actingFieldsOf(currentUserId)
    });
    unwrapNotificationActionOutcome(outcome);
}

export async function acceptFriendRequestNotification({
    notification,
    targetUser = null,
    ownerUserId = ''
}: FriendRequestNotificationInput): Promise<
    | { status: 'accepted'; outcome: SocialFriendMutationOutcome }
    | { status: 'not-found' }
> {
    const target = requireNotification(notification);
    const targetUserId = normalizeText(target.senderUserId);
    const targetDisplayName =
        normalizeText(targetUser?.displayName) ||
        normalizeText(target.senderUsername);

    const result = await commands.appSocialFriendRequestNotificationAccept({
        notificationId: normalizeText(target.id),
        targetUserId,
        targetDisplayName,
        // 行 owner 即动作身份：bindings 已有可选 `actingUserId`，
        // 传了就以该账号身份接受好友请求（缺省 = 活跃会话，零回归）。
        ...actingUserIdFields(normalizeText(ownerUserId) || undefined)
    });
    if (result.status === 'notFound') {
        return { status: 'not-found' };
    }
    if (!result.outcome) {
        throw new Error('Friend request accept result is incomplete.');
    }
    return { status: 'accepted', outcome: result.outcome };
}

export async function acceptRequestInviteNotification({
    currentUserId,
    notification,
    instanceId,
    worldId
}: AcceptRequestInviteInput) {
    const target = requireNotification(notification);
    const notificationTarget = toNotificationTarget(target);
    const normalizedInstanceId = normalizeText(instanceId);
    const outcome = await commands.appNotificationRequestInviteAccept({
        ownerUserId: normalizeText(currentUserId),
        target: notificationTarget,
        instanceId: normalizedInstanceId,
        worldId: normalizeText(worldId),
        // 行 owner 即动作身份；主会话账号不带字段（零回归）。
        ...actingFieldsOf(currentUserId)
    });
    unwrapNotificationActionOutcome(outcome);
}

export async function sendInviteResponseNotification({
    currentUserId,
    notification,
    responseSlot,
    imageData,
    withUploadTimeout
}: InviteResponseInput) {
    const target = requireNotification(notification);
    const invoke = () =>
        commands.appNotificationInviteResponseSend({
            ownerUserId: normalizeText(currentUserId),
            target: toNotificationTarget(target),
            responseSlot,
            imageData: imageData?.trim() ?? '',
            // 行 owner 即动作身份；主会话账号不带字段（零回归）。
            ...actingFieldsOf(currentUserId)
        });
    const outcome =
        imageData && withUploadTimeout
            ? await withUploadTimeout(invoke())
            : await invoke();
    unwrapNotificationActionOutcome(outcome);
    return { sentPhoto: Boolean(imageData?.trim()) };
}

export async function dismissBoopNotifications({
    currentUserId,
    senderUserId
}: {
    currentUserId?: string;
    senderUserId?: string;
}) {
    const normalizedSenderUserId = normalizeText(senderUserId);
    if (!currentUserId || !normalizedSenderUserId) {
        return;
    }
    await commands.appNotificationBoopDismiss({
        ownerUserId: normalizeText(currentUserId),
        senderUserId: normalizedSenderUserId,
        // 行 owner 即动作身份；主会话账号不带字段（零回归）。
        ...actingFieldsOf(currentUserId)
    });
}

export async function sendBoopReplyNotification({
    currentUserId,
    notification,
    emoji = null
}: BoopReplyInput) {
    const target = requireNotification(notification);
    const senderUserId = normalizeText(target.senderUserId);
    if (!senderUserId) {
        throw new Error('Cannot send boop: no sender user id is available.');
    }
    const outcome = await commands.appNotificationBoopReply({
        ownerUserId: normalizeText(currentUserId),
        target: toNotificationTarget(target),
        ...toBoopEmojiSendParams(emoji),
        // 行 owner 即动作身份；主会话账号不带字段（零回归）。
        ...actingFieldsOf(currentUserId)
    });
    unwrapNotificationActionOutcome(outcome);
    if (emoji) {
        await recordRecentBoopEmoji(emoji).catch((error) => {
            console.debug(
                '[notification-action] record recent boop emoji failed:',
                error
            );
        });
    }
}

export async function sendNotificationButtonResponse({
    currentUserId,
    notification,
    response
}: NotificationResponseInput) {
    const target = requireNotification(notification);
    const outcome = await commands.appNotificationRespondAndExpire({
        ownerUserId: normalizeText(currentUserId),
        target: toNotificationTarget(target),
        responseType: normalizeText(response?.type),
        responseData: response?.data || '',
        // 行 owner 即动作身份；主会话账号不带字段（零回归）。
        ...actingFieldsOf(currentUserId)
    });
    unwrapNotificationActionOutcome(outcome);
}
