import { convertFileUrlToImageUrl } from '@/shared/utils/entityMedia';
import {
    isNotificationExpired,
    isUnreadInvite,
    isUnseenNotification
} from '@/shared/utils/notificationSeen';

import type {
    NotificationListItemOutput,
    NotificationTarget
} from '../../bindings';

/**
 * 通知行的纯逻辑（无 React / 无 IPC）。
 *
 * 桌面那套在 `src/features/notifications/**`（桌面特性模块，移动端不得 import），
 * 这里按同一口径重写移动端需要的最小部分：
 *
 * - 「单行标为已读」的 UI 口径沿用 `canMarkNotificationRead`
 *   （v2 未读 / v1 好友请求 / invite）；
 * - 「全部已读」的目标口径是**后端计数口径**（`seen !== true` 且未过期），
 *   与单行口径故意不同 —— 批量动作必须把后端未读计数整批标掉，数字才可能归零；
 * - 动作集合只保留手机上能一句话说清的四类：接受邀请 / 拒绝（隐藏并过期）/
 *   回应 boop / 标为已读，另加好友请求的接受。
 */

export type MobileNotificationRow = NotificationListItemOutput;

export function normalizeNotificationText(value: unknown): string {
    return typeof value === 'string'
        ? value.trim()
        : String(value ?? '').trim();
}

function recordOf(value: unknown): Record<string, unknown> | null {
    return value !== null && typeof value === 'object'
        ? (value as Record<string, unknown>)
        : null;
}

export function notificationDetails(
    row: MobileNotificationRow
): Record<string, unknown> {
    return recordOf(row.details) ?? {};
}

export function notificationData(
    row: MobileNotificationRow
): Record<string, unknown> {
    return recordOf(row.data) ?? {};
}

/** 行是否已过期（后端字段优先，其次 `expiresAt`）。 */
export function isMobileNotificationExpired(
    row: MobileNotificationRow
): boolean {
    return isNotificationExpired(row);
}

/** 后端未读计数口径（批量「全部已读」的目标集合）。 */
export function isBackendUnreadNotification(
    row: MobileNotificationRow
): boolean {
    return row.seen !== true && !isMobileNotificationExpired(row);
}

/** 单行「标为已读」是否可用（桌面 `canMarkNotificationRead`）。 */
export function canMarkMobileNotificationRead(
    row: MobileNotificationRow
): boolean {
    return isUnseenNotification(row) || isUnreadInvite(row);
}

/** 行是否需要显示未读圆点。 */
export function isMobileNotificationUnread(
    row: MobileNotificationRow
): boolean {
    return canMarkMobileNotificationRead(row);
}

export function notificationCreatedAtMs(row: MobileNotificationRow): number {
    const raw = row.createdAt || row.created_at;
    const parsed = Date.parse(String(raw ?? ''));
    return Number.isFinite(parsed) ? parsed : 0;
}

/** 类型文案键（`notifications.type.*`）。 */
export function notificationTypeLabelKey(type: unknown): string {
    const normalized = normalizeNotificationText(type);
    if (!normalized) {
        return 'notifications.type.unknown';
    }
    if (normalized.startsWith('group.event')) {
        return 'notifications.type.group_event';
    }
    if (
        normalized === 'group.announcement' ||
        normalized === 'event.announcement'
    ) {
        return 'notifications.type.group_announcement';
    }
    if (normalized.startsWith('group.')) {
        return 'notifications.type.group_invite';
    }
    if (normalized.startsWith('moderation.')) {
        return 'notifications.type.moderation';
    }
    return `notifications.type.${normalized.replace(/[.\s]/g, '_')}`;
}

/** 发送者名字（桌面 `getSenderName` 的回落顺序，去掉桌面专属字段）。 */
export function notificationSenderName(row: MobileNotificationRow): string {
    const details = notificationDetails(row);
    const data = notificationData(row);
    return (
        normalizeNotificationText(details.senderDisplayName) ||
        normalizeNotificationText(data.senderDisplayName) ||
        normalizeNotificationText(row.senderUsername) ||
        normalizeNotificationText(row.title) ||
        normalizeNotificationText(data.groupName) ||
        normalizeNotificationText(details.groupName) ||
        ''
    );
}

/** 头像 / 图片（VRChat 文件 URL 换成缩略图地址）。 */
export function notificationImageUrl(
    row: MobileNotificationRow,
    endpointDomain: string | null
): string {
    const details = notificationDetails(row);
    const raw =
        normalizeNotificationText(details.imageUrl) ||
        normalizeNotificationText(row.imageUrl);
    if (!raw || raw.startsWith('default_')) {
        return '';
    }
    return convertFileUrlToImageUrl(raw, 64, endpointDomain);
}

/** 正文：VRChat 的 message 优先，其次标题。 */
export function notificationBodyText(row: MobileNotificationRow): string {
    if (normalizeNotificationText(row.type) === 'instance.closed') {
        return '';
    }
    return (
        normalizeNotificationText(row.message) ||
        normalizeNotificationText(row.title)
    );
}

/** 上下文行：世界名 / 邀请留言 / 位置。 */
export function notificationContextText(row: MobileNotificationRow): string {
    const details = notificationDetails(row);
    const parts = [
        normalizeNotificationText(details.worldName),
        normalizeNotificationText(details.inviteMessage),
        normalizeNotificationText(details.requestMessage),
        normalizeNotificationText(details.responseMessage),
        normalizeNotificationText(row.location)
    ].filter(Boolean);
    return parts.join(' · ');
}

/** 动作命令用的 target（与桌面 `toNotificationTarget` 一致）。 */
export function notificationTargetOf(
    row: MobileNotificationRow
): NotificationTarget {
    return {
        id: normalizeNotificationText(row.id),
        version: Number(row.version) || 0,
        type: normalizeNotificationText(row.type),
        senderUserId: normalizeNotificationText(row.senderUserId)
    };
}

export type MobileNotificationActionKey =
    | 'accept-invite'
    | 'accept-request-invite'
    | 'accept-friend-request'
    | 'decline'
    | 'reply-boop'
    | 'hide'
    | 'mark-read';

export type MobileNotificationAction = {
    key: MobileNotificationActionKey;
    labelKey: string;
    /** 主动作（实心按钮）还是次动作。 */
    primary: boolean;
};

/**
 * 该行能做的动作（按类型）。
 *
 * - `invite`：接受（回应邀请）/ 拒绝（隐藏并过期）；
 * - `requestInvite`：接受（向对方发出邀请）/ 拒绝；
 * - `friendRequest`：接受 / 忽略；
 * - `boop`：回应 / 忽略；
 * - 其余：隐藏并过期；
 * - 单行可标已读时追加「标为已读」。
 *
 * 自己发给别人的通知（`senderUserId` 就是当前账号）不给动作。
 */
export function buildMobileNotificationActions(
    row: MobileNotificationRow,
    currentUserId: string
): MobileNotificationAction[] {
    const type = normalizeNotificationText(row.type);
    const senderUserId = normalizeNotificationText(row.senderUserId);
    if (senderUserId && currentUserId && senderUserId === currentUserId) {
        return [];
    }
    const expired = isMobileNotificationExpired(row);
    const canReplyBoop = type === 'boop' && Boolean(senderUserId);
    if (expired && !canReplyBoop) {
        return [];
    }

    const actions: MobileNotificationAction[] = [];
    switch (type) {
        case 'invite':
            actions.push({
                key: 'accept-invite',
                labelKey: 'notifications.actions.accept',
                primary: true
            });
            actions.push({
                key: 'decline',
                labelKey: 'notifications.actions.decline',
                primary: false
            });
            break;
        case 'requestInvite':
            actions.push({
                key: 'accept-request-invite',
                labelKey: 'notifications.actions.accept',
                primary: true
            });
            actions.push({
                key: 'decline',
                labelKey: 'notifications.actions.decline',
                primary: false
            });
            break;
        case 'friendRequest':
            actions.push({
                key: 'accept-friend-request',
                labelKey: 'notifications.actions.accept',
                primary: true
            });
            actions.push({
                key: 'hide',
                labelKey: 'notifications.actions.ignore',
                primary: false
            });
            break;
        case 'boop':
            if (canReplyBoop) {
                actions.push({
                    key: 'reply-boop',
                    labelKey: 'notifications.actions.reply_boop',
                    primary: true
                });
            }
            actions.push({
                key: 'hide',
                labelKey: 'notifications.actions.ignore',
                primary: false
            });
            break;
        default:
            actions.push({
                key: 'hide',
                labelKey: 'notifications.actions.hide',
                primary: false
            });
            break;
    }

    if (canMarkMobileNotificationRead(row)) {
        actions.push({
            key: 'mark-read',
            labelKey: 'notifications.actions.mark_read',
            primary: false
        });
    }
    return actions;
}

/** 邀请回应用的 responseSlot（通知 details 里有就用，没有退到 0）。 */
export function notificationResponseSlot(row: MobileNotificationRow): number {
    const details = notificationDetails(row);
    const slot = Number(details.responseSlot);
    return Number.isFinite(slot) && slot >= 0 ? slot : 0;
}

/** 列表排序：按时间倒序，同时间戳按 id 倒序（与后端游标口径一致）。 */
export function sortNotificationRowsDescending(
    rows: readonly MobileNotificationRow[]
): MobileNotificationRow[] {
    return [...rows].sort((left, right) => {
        const diff =
            notificationCreatedAtMs(right) - notificationCreatedAtMs(left);
        if (diff !== 0) {
            return diff;
        }
        return normalizeNotificationText(right.id).localeCompare(
            normalizeNotificationText(left.id)
        );
    });
}
