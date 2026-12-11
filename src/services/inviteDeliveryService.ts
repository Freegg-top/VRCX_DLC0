import {
    toBoopEmojiSendParams,
    type BoopEmojiChoice
} from '@/domain/entities/boopEmoji';
import { commands, type RequestInviteRequest } from '@/platform/tauri/bindings';
import notificationPersistenceRepository from '@/repositories/notificationPersistenceRepository';
import {
    blockAccountBoundAction,
    throwIfAccountBoundActionLocked
} from '@/services/accountBoundActionGuard';
import { recordRecentBoopEmoji } from '@/services/boopRecentService';

/**
 * 邀请 / Boop 动作封装。
 *
 * 三个动作封装（sendInviteToLocation / sendRequestInviteToUser / sendBoopToUser）
 * 都接受可选 `actingUserId` 并透传给对应命令：聚焦非活跃账号时以该账号身份执行，
 * 缺省（合流态 / 聚焦活跃账号）时**不带这个字段**，走主会话原路径。
 *
 * 调用方用 `resolveActingUserId()`（services/actingIdentityService）取值，
 * 不要自己读 scope store，避免各处判定漂移。
 *
 * 聚合态规则（用户定案）：**身份显式给出 → 允许；身份缺失 → 锁定**。
 * 聚合视图里的行动作（feed）会显式传该行的 ownerUserId —— 身份由数据行唯一确定，
 * 此时跳过聚合锁并严格以该账号执行；既有调用方在聚合态一律不传身份，
 * 行为不变（仍然被 `blockAccountBoundAction` 拦下，绝不悄悄落到活跃会话账号）。
 */

interface SendInviteToLocationInput {
    receiverUserId?: string;
    instanceId?: string;
    worldId?: string;
    worldName?: string;
    messageSlot?: number | null;
    imageData?: string;
    rsvp?: boolean | null;
    /**
     * 动作身份：缺省 = 活跃会话（不传字段，聚合态锁定）；
     * 显式给出（行 owner）= 严格以该账号执行，聚合态也放行。
     */
    actingUserId?: string;
}

interface SendInvitesToLocationInput {
    receiverUserIds?: string[];
    location?: string;
    shortName?: string;
    worldName?: string;
}

interface SendRequestInviteToUserInput {
    receiverUserId?: string;
    requestSlot?: number | null;
    imageData?: string;
    /**
     * 动作身份：缺省 = 活跃会话（不传字段，聚合态锁定）；
     * 显式给出（行 owner）= 严格以该账号执行，聚合态也放行。
     */
    actingUserId?: string;
}

interface SendBoopToUserInput {
    userId?: string;
    emoji?: BoopEmojiChoice | null;
    /**
     * 动作身份：缺省 = 活跃会话（不传字段，聚合态锁定）；
     * 显式给出（行 owner）= 严格以该账号执行，聚合态也放行。
     */
    actingUserId?: string;
}

function normalizeText(value?: string | null): string {
    return value?.trim() ?? '';
}

/**
 * 聚合态拦截：身份显式给出（非空）→ 放行；身份缺失 → 维持聚合态只读。
 *
 * 空白串按「缺失」处理 —— 调用方传脏数据时不能因此绕过聚合锁。
 */
function blockWithoutExplicitIdentity(actingUserId?: string): boolean {
    return !normalizeText(actingUserId) && blockAccountBoundAction();
}

export async function sendInvitesToLocation({
    receiverUserIds = [],
    location,
    shortName,
    worldName
}: SendInvitesToLocationInput = {}) {
    // 聚合态只读：批量邀请同样必须绑定账号身份（调用方已有 catch → toast 链路）。
    throwIfAccountBoundActionLocked();
    return commands.appInstanceInviteBatch({
        receiverUserIds: receiverUserIds
            .map((userId) => userId.trim())
            .filter(Boolean),
        location: normalizeText(location),
        shortName: normalizeText(shortName),
        worldName: normalizeText(worldName)
    });
}

export async function sendInviteToLocation({
    receiverUserId,
    instanceId,
    worldId,
    worldName,
    messageSlot = null,
    imageData = '',
    rsvp,
    actingUserId
}: SendInviteToLocationInput = {}) {
    // 聚合态：身份缺失才锁（邀请必须以某个账号的身份发出，聚合时没有答案）。
    if (blockWithoutExplicitIdentity(actingUserId)) {
        return null;
    }
    const normalizedReceiverUserId = normalizeText(receiverUserId);
    const normalizedInstanceId = normalizeText(instanceId);
    const normalizedWorldId = normalizeText(worldId);
    if (
        !normalizedReceiverUserId ||
        !normalizedInstanceId ||
        !normalizedWorldId
    ) {
        return null;
    }

    const outcome = await commands.appNotificationInstanceInviteSend({
        receiverUserId: normalizedReceiverUserId,
        instanceId: normalizedInstanceId,
        worldId: normalizedWorldId,
        worldName: normalizeText(worldName),
        messageSlot,
        imageData: normalizeText(imageData),
        rsvp,
        ...(normalizeText(actingUserId)
            ? { actingUserId: normalizeText(actingUserId) }
            : {})
    });
    if (outcome.status === 'remoteFailed') {
        throw new Error(
            outcome.remoteError || 'VRChat notification request failed'
        );
    }
    return outcome;
}

export async function sendRequestInviteToUser({
    receiverUserId,
    requestSlot = null,
    imageData = '',
    actingUserId
}: SendRequestInviteToUserInput = {}) {
    if (blockWithoutExplicitIdentity(actingUserId)) {
        return null;
    }
    const normalizedReceiverUserId = normalizeText(receiverUserId);
    if (!normalizedReceiverUserId) {
        return null;
    }

    const params: RequestInviteRequest = {};
    if (requestSlot !== null) {
        params.requestSlot = requestSlot;
    }

    const normalizedActingUserId = normalizeText(actingUserId);
    const actingFields = normalizedActingUserId
        ? { actingUserId: normalizedActingUserId }
        : {};
    const normalizedImageData = normalizeText(imageData);
    if (normalizedImageData) {
        return notificationPersistenceRepository.sendRequestInvitePhoto({
            receiverUserId: normalizedReceiverUserId,
            params,
            imageData: normalizedImageData,
            ...actingFields
        });
    }

    return notificationPersistenceRepository.sendRequestInvite({
        receiverUserId: normalizedReceiverUserId,
        params,
        ...actingFields
    });
}

export async function sendBoopToUser({
    userId,
    emoji = null,
    actingUserId
}: SendBoopToUserInput = {}) {
    if (blockWithoutExplicitIdentity(actingUserId)) {
        return null;
    }
    const normalizedUserId = normalizeText(userId);
    if (!normalizedUserId) {
        return null;
    }

    const response = await notificationPersistenceRepository.sendBoop({
        userId: normalizedUserId,
        ...toBoopEmojiSendParams(emoji),
        ...(normalizeText(actingUserId)
            ? { actingUserId: normalizeText(actingUserId) }
            : {})
    });
    if (emoji) {
        await recordRecentBoopEmoji(emoji).catch((error) => {
            console.debug(
                '[invite-delivery] record recent boop emoji failed:',
                error
            );
        });
    }
    return response;
}
