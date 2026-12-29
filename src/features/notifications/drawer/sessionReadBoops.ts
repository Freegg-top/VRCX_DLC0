import type { NotificationRow } from '@/repositories/notificationPersistenceRepository';
import {
    getNotificationCategory,
    getNotificationTs
} from '@/shared/utils/notificationCategory';
import { isNotificationExpired } from '@/shared/utils/notificationSeen';
import type { NotificationCategories } from '@/state/vrcNotificationStore';

const CATEGORY_KEYS = ['friend', 'group', 'other'] as const;
type NotificationCategoryKey = (typeof CATEGORY_KEYS)[number];

function notificationId(notification: NotificationRow): string {
    return typeof notification?.id === 'string' ? notification.id : '';
}

/** 与 store 的 `sortRows` 同一套顺序：时间倒序，同时间按 id 倒序。 */
function compareRows(left: NotificationRow, right: NotificationRow): number {
    const leftTime = getNotificationTs(left);
    const rightTime = getNotificationTs(right);
    if (leftTime !== rightTime) {
        return rightTime - leftTime;
    }
    return String(right?.id || '').localeCompare(String(left?.id || ''));
}

/**
 * 把「本次打开期间才标成已读的戳一戳」并回抽屉的 recent。
 *
 * store 的派生逻辑会把已读的戳一戳从 recent 里过滤掉（处理过的旧通知不一直挂着），
 * 而通知中心一打开就会把未读戳一戳自动标已读 —— 两者叠加会让刚到的戳一戳在抽屉里
 * 闪一下就消失，看起来像「通知中心是空的」。这里只补「本次打开期间亲眼见过未读」
 * 的那几条，集合为空（中心没开 / 本次没遇到未读戳一戳）时原样返回 store 的
 * categories。
 *
 * `unseen` 数组与未读计数都不动：已读就是已读，红点逻辑不变。
 */
export function mergeSessionReadBoops(
    categories: NotificationCategories,
    sessionBoopIds: ReadonlySet<string>,
    rows: readonly NotificationRow[]
): NotificationCategories {
    if (!sessionBoopIds.size) {
        return categories;
    }

    const additions: Record<NotificationCategoryKey, NotificationRow[]> = {
        friend: [],
        group: [],
        other: []
    };
    for (const row of rows) {
        const id = notificationId(row);
        if (!id || !sessionBoopIds.has(id)) {
            continue;
        }
        // 只补「现在确实已读」的戳一戳：还没标的那几条本来就在 unseen 里。
        if (row?.type !== 'boop' || row.seen !== true) {
            continue;
        }
        if (isNotificationExpired(row)) {
            continue;
        }
        additions[getNotificationCategory(String(row.type || ''))].push(row);
    }

    let merged: NotificationCategories | null = null;
    for (const key of CATEGORY_KEYS) {
        const extra = additions[key];
        if (!extra.length) {
            continue;
        }
        const bucket = categories[key];
        const knownIds = new Set(bucket.recent.map(notificationId));
        const missing = extra.filter(
            (row) => !knownIds.has(notificationId(row))
        );
        if (!missing.length) {
            continue;
        }
        const next: NotificationCategories = merged ?? { ...categories };
        next[key] = {
            unseen: bucket.unseen,
            recent: [...bucket.recent, ...missing].sort(compareRows)
        };
        merged = next;
    }

    return merged ?? categories;
}
