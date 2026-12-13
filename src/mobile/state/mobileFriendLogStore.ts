import { create } from 'zustand';

import type { FriendLogHistoryCursor } from '../bindings';
import type { MobileFriendLogRow } from '../components/friendlog/friendLogRowModel';

/**
 * 好友日志页的渲染镜像。
 *
 * 事实仍然在后端（各账号的 `{prefix}_friend_log_history` 分表），这里只保存
 * 「当前窗口」：
 *
 * - `rows`：已加载的窗口（后端已是时间倒序；搜索态由前端再排一次）；
 * - `cursor` / `hasMore`：后端翻页游标（`{createdAt, rowId}`，rowId 是全局 id）；
 * - `namesById`：解析出来的展示名（来源：当前快照 + `app__friend_log_names_resolve`）；
 * - 筛选：类型 / 目标用户 / 关键词 / 日期区间（与桌面 `useFriendLogFilters` 同口径）；
 * - `scopeKey` / `queryUserId`：这一窗口是在哪个账号范围、用哪个账号的表取的 ——
 *   行级操作（删除）据此判断「范围有没有变」。
 */

/** 每页从后端取的行数（桌面 `FRIEND_HISTORY_PAGE_SIZE`）。 */
export const MOBILE_FRIEND_LOG_PAGE_SIZE = 80;
/** 窗口上限：到了就不再往后翻，避免手机上无限增长。 */
export const MOBILE_FRIEND_LOG_WINDOW_MAX = 500;
/** 单批名称解析的 userId 上限（桌面 `LOOKUP_LIMIT`）。 */
export const MOBILE_FRIEND_LOG_NAME_LOOKUP_LIMIT = 100;

export type MobileFriendLogStatus =
    | 'idle'
    | 'loading'
    | 'ready'
    | 'error'
    | 'host-unavailable';

export type MobileFriendLogTargetUser = {
    id: string;
    name: string;
};

export type MobileFriendLogFilters = {
    selectedTypes: string[];
    targetUser: MobileFriendLogTargetUser | null;
    searchQuery: string;
    dateFrom: string;
    dateTo: string;
};

type MobileFriendLogState = MobileFriendLogFilters & {
    status: MobileFriendLogStatus;
    error: string | null;
    rows: MobileFriendLogRow[];
    cursor: FriendLogHistoryCursor | null;
    hasMore: boolean;
    loadingMore: boolean;
    loadOlderFailed: boolean;
    refreshing: boolean;
    /** 正在删除的行主键（行上显示转圈）。 */
    deletingRowKey: string;
    namesById: Record<string, string>;
    /** 本窗口的账号范围键（`mobileQueryScopeKey`）。 */
    scopeKey: string;
    /** 本窗口的查询账号（`userId` 参数）。 */
    queryUserId: string;
    setStatus: (status: MobileFriendLogStatus, error?: string | null) => void;
    setRows: (rows: MobileFriendLogRow[]) => void;
    setPaging: (
        cursor: FriendLogHistoryCursor | null,
        hasMore: boolean
    ) => void;
    setLoadingMore: (loadingMore: boolean) => void;
    setLoadOlderFailed: (failed: boolean) => void;
    setRefreshing: (refreshing: boolean) => void;
    setDeletingRowKey: (rowKey: string) => void;
    setNames: (namesById: Record<string, string>) => void;
    setScope: (scopeKey: string, queryUserId: string) => void;
    setFilters: (filters: MobileFriendLogFilters) => void;
    reset: () => void;
};

const initialFilters: MobileFriendLogFilters = {
    selectedTypes: [],
    targetUser: null,
    searchQuery: '',
    dateFrom: '',
    dateTo: ''
};

const initialState = {
    status: 'idle' as MobileFriendLogStatus,
    error: null as string | null,
    rows: [] as MobileFriendLogRow[],
    cursor: null as FriendLogHistoryCursor | null,
    hasMore: false,
    loadingMore: false,
    loadOlderFailed: false,
    refreshing: false,
    deletingRowKey: '',
    namesById: {} as Record<string, string>,
    scopeKey: '',
    queryUserId: '',
    ...initialFilters
};

export const useMobileFriendLogStore = create<MobileFriendLogState>((set) => ({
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
    setLoadOlderFailed(loadOlderFailed) {
        set({ loadOlderFailed });
    },
    setRefreshing(refreshing) {
        set({ refreshing });
    },
    setDeletingRowKey(deletingRowKey) {
        set({ deletingRowKey });
    },
    setNames(namesById) {
        set({ namesById });
    },
    setScope(scopeKey, queryUserId) {
        set({ scopeKey, queryUserId });
    },
    setFilters(filters) {
        set({ ...filters });
    },
    reset() {
        set(initialState);
    }
}));
