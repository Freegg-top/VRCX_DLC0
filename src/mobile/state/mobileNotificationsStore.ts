import { create } from 'zustand';

import type { NotificationListCursor } from '../bindings';
import type { MobileNotificationRow } from '../components/notifications/notificationRowModel';

/**
 * 通知页的渲染镜像。
 *
 * 事实仍然在后端（通知分表 + VRChat 同步），这里只保存「已加载窗口」：
 *
 * - `rows`：已加载的通知（时间倒序）；
 * - `cursor` / `hasMore`：`app__notification_list_query` 的翻页游标；
 * - `unreadCount`：**后端计数口径**的未读数（`app__account_overview_list`），
 *   不是「已加载行里数一遍」—— 批量「全部已读」必须把后端计数整批标掉；
 * - `pendingIds`：正在执行动作的行（按钮转圈 / 防重复点击）。
 */

/** 首屏从后端取的行数。 */
export const MOBILE_NOTIFICATION_PAGE_LIMIT = 100;
/** 每次向后端翻一页的行数。 */
export const MOBILE_NOTIFICATION_OLDER_PAGE_SIZE = 100;
/** 「全部已读」补拉未加载行时的分页大小。 */
export const MOBILE_NOTIFICATION_BACKFILL_PAGE_SIZE = 100;
/** 批量标已读时每批的条数上限。 */
export const MOBILE_NOTIFICATION_MARK_SEEN_CHUNK = 200;

export type MobileNotificationsStatus =
    | 'idle'
    | 'loading'
    | 'ready'
    | 'error'
    | 'host-unavailable';

type MobileNotificationsState = {
    status: MobileNotificationsStatus;
    error: string | null;
    rows: MobileNotificationRow[];
    cursor: NotificationListCursor | null;
    hasMore: boolean;
    loadingMore: boolean;
    refreshing: boolean;
    markingAll: boolean;
    pendingIds: string[];
    unreadCount: number | null;
    /**
     * 当前窗口的账号范围键（`mobileQueryScopeKey`）。
     *
     * 跨账号游标不能跨范围复用：翻页前先比对，范围变了就重取首屏。单账号恒为空串。
     */
    scopeOwnerKey: string;
    setStatus: (
        status: MobileNotificationsStatus,
        error?: string | null
    ) => void;
    setRows: (rows: MobileNotificationRow[]) => void;
    setPaging: (
        cursor: NotificationListCursor | null,
        hasMore: boolean
    ) => void;
    setLoadingMore: (loadingMore: boolean) => void;
    setRefreshing: (refreshing: boolean) => void;
    setMarkingAll: (markingAll: boolean) => void;
    setPendingIds: (pendingIds: string[]) => void;
    setUnreadCount: (unreadCount: number | null) => void;
    setScopeOwnerKey: (scopeOwnerKey: string) => void;
    reset: () => void;
};

const initialState = {
    status: 'idle' as MobileNotificationsStatus,
    error: null as string | null,
    rows: [] as MobileNotificationRow[],
    cursor: null as NotificationListCursor | null,
    hasMore: false,
    loadingMore: false,
    refreshing: false,
    markingAll: false,
    pendingIds: [] as string[],
    unreadCount: null as number | null,
    scopeOwnerKey: ''
};

export const useMobileNotificationsStore = create<MobileNotificationsState>(
    (set) => ({
        ...initialState,
        setStatus(status, error = null) {
            set({ status, error });
        },
        setRows(rows) {
            set({ rows });
        },
        setPaging(cursor, hasMore) {
            set({ cursor, hasMore });
        },
        setLoadingMore(loadingMore) {
            set({ loadingMore });
        },
        setRefreshing(refreshing) {
            set({ refreshing });
        },
        setMarkingAll(markingAll) {
            set({ markingAll });
        },
        setPendingIds(pendingIds) {
            set({ pendingIds });
        },
        setUnreadCount(unreadCount) {
            set({ unreadCount });
        },
        setScopeOwnerKey(scopeOwnerKey) {
            set({ scopeOwnerKey });
        },
        reset() {
            set(initialState);
        }
    })
);
