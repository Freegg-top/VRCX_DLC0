import type { NotificationListCursor } from '../../bindings';
import {
    canMarkMobileNotificationRead,
    isMobileNotificationExpired,
    normalizeNotificationText,
    sortNotificationRowsDescending,
    type MobileNotificationAction,
    type MobileNotificationRow
} from './notificationRowModel';

/**
 * 通知历史页的纯逻辑（无 React / 无 IPC）。
 *
 * 历史页与通知页共用同一份行模型（`notificationRowModel`），只在两处收紧口径：
 *
 * 1. 动作：只留「标为已读」「隐藏并过期」——历史页是只读为主的存档视图，
 *    不在这里做接受邀请 / 接受好友请求 / 回应 boop 这类会改远端关系的写操作；
 * 2. 翻页：按游标一页一页往更早追加，客户端去重 + 保持时间倒序；
 *    游标必须严格向更早推进，否则后端游标异常时会无限翻页。
 */

/** 历史页允许的动作键。 */
export type MobileNotificationHistoryActionKey = 'mark-read' | 'hide';

/** 追加一页历史：按 id 去重，再按时间倒序重排。 */
export function appendHistoryRows(
    current: readonly MobileNotificationRow[],
    incoming: readonly MobileNotificationRow[]
): MobileNotificationRow[] {
    const known = new Set(
        current.map((row) => normalizeNotificationText(row.id))
    );
    const appended = incoming.filter((row) => {
        const id = normalizeNotificationText(row.id);
        if (!id || known.has(id)) {
            return false;
        }
        known.add(id);
        return true;
    });
    if (!appended.length) {
        return [...current];
    }
    return sortNotificationRowsDescending([...current, ...appended]);
}

function cursorSortKey(cursor: NotificationListCursor): [number, string] {
    const millis = Date.parse(String(cursor?.createdAt ?? ''));
    return [Number.isFinite(millis) ? millis : 0, String(cursor?.id ?? '')];
}

/** 游标是否严格向更早推进（与后端 `(created_at, id)` 倒序口径一致）。 */
export function isStrictlyOlderHistoryCursor(
    next: NotificationListCursor,
    previous: NotificationListCursor | null
): boolean {
    if (!previous) {
        return true;
    }
    const [nextMillis, nextId] = cursorSortKey(next);
    const [previousMillis, previousId] = cursorSortKey(previous);
    if (nextMillis !== previousMillis) {
        return nextMillis < previousMillis;
    }
    return nextId < previousId;
}

/**
 * 历史行能做的动作。
 *
 * - 自己发给别人的通知不给动作（与通知页同一口径）；
 * - 已过期的行已经「隐藏并过期」过了，不再给「隐藏」；
 * - 只有还能标已读的行才给「标为已读」。
 */
export function buildNotificationHistoryActions(
    row: MobileNotificationRow,
    currentUserId: string
): MobileNotificationAction[] {
    const senderUserId = normalizeNotificationText(row.senderUserId);
    if (senderUserId && currentUserId && senderUserId === currentUserId) {
        return [];
    }
    const actions: MobileNotificationAction[] = [];
    if (canMarkMobileNotificationRead(row)) {
        actions.push({
            key: 'mark-read',
            labelKey: 'notifications.actions.mark_read',
            primary: false
        });
    }
    if (!isMobileNotificationExpired(row)) {
        actions.push({
            key: 'hide',
            labelKey: 'notifications.actions.hide',
            primary: false
        });
    }
    return actions;
}
