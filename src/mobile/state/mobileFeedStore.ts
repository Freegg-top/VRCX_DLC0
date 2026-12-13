import { create } from 'zustand';

import type { FeedCursorInput, FeedRowOutput } from '../bindings';
import type { MobileFeedFilterKey } from '../components/feed/feedRowModel';

/**
 * 动态页的渲染镜像。
 *
 * 事实仍然在后端（持久化动态表 + 实时投影），这里只保存「当前窗口」：
 *
 * - `rows`：已加载的窗口（时间倒序），客户端分页只渲染前 `visibleCount` 条；
 * - `cursor` / `hasMore`：后端翻页游标（`app__feed_rows_query` 原样回传）；
 * - `pendingRows`：用户不在顶部时到达的实时行，先攒着，滚回顶部再插进去
 *   （避免正在读的行被顶走）；
 * - `excludedUserIds` / `excludeHideAll`：排除名单（与桌面设置页同一份配置）。
 */

/** 客户端分页：每次「加载更多」多渲染一页。 */
export const MOBILE_FEED_PAGE_SIZE = 50;
/** 首页从后端取的行数。 */
export const MOBILE_FEED_LATEST_MAX_ROWS = 100;
/** 每次向后端翻一页的行数。 */
export const MOBILE_FEED_OLDER_PAGE_SIZE = 100;
/** 窗口上限：超过后不再向后端翻页（避免无限增长）。 */
export const MOBILE_FEED_WINDOW_MAX = 500;

export type MobileFeedStatus =
    | 'idle'
    | 'loading'
    | 'ready'
    | 'error'
    | 'host-unavailable';

type MobileFeedState = {
    status: MobileFeedStatus;
    error: string | null;
    rows: FeedRowOutput[];
    visibleCount: number;
    cursor: FeedCursorInput | null;
    hasMore: boolean;
    loadingMore: boolean;
    refreshing: boolean;
    pendingRows: FeedRowOutput[];
    filterKeys: MobileFeedFilterKey[];
    excludedUserIds: string[];
    excludeHideAll: boolean;
    /** 排除名单是否已经从配置里水合过。 */
    excludeReady: boolean;
    /** 列表是否停在顶部（不在顶部时实时行先进 pending）。 */
    viewingTop: boolean;
    /**
     * 当前窗口的账号范围键（`mobileQueryScopeKey`）。
     *
     * 跨账号游标不能跨范围复用：翻页前先比对，范围变了就重取首屏。单账号恒为空串。
     */
    scopeOwnerKey: string;
    setStatus: (status: MobileFeedStatus, error?: string | null) => void;
    setRows: (rows: FeedRowOutput[]) => void;
    setVisibleCount: (visibleCount: number) => void;
    setPaging: (cursor: FeedCursorInput | null, hasMore: boolean) => void;
    setLoadingMore: (loadingMore: boolean) => void;
    setRefreshing: (refreshing: boolean) => void;
    setPendingRows: (rows: FeedRowOutput[]) => void;
    setFilterKeys: (keys: MobileFeedFilterKey[]) => void;
    setExclusions: (exclusions: {
        excludedUserIds: string[];
        excludeHideAll: boolean;
        excludeReady: boolean;
    }) => void;
    setViewingTop: (viewingTop: boolean) => void;
    setScopeOwnerKey: (scopeOwnerKey: string) => void;
    reset: () => void;
};

const initialState = {
    status: 'idle' as MobileFeedStatus,
    error: null as string | null,
    rows: [] as FeedRowOutput[],
    visibleCount: MOBILE_FEED_PAGE_SIZE,
    cursor: null as FeedCursorInput | null,
    hasMore: false,
    loadingMore: false,
    refreshing: false,
    pendingRows: [] as FeedRowOutput[],
    filterKeys: [] as MobileFeedFilterKey[],
    excludedUserIds: [] as string[],
    excludeHideAll: false,
    excludeReady: false,
    viewingTop: true,
    scopeOwnerKey: ''
};

export const useMobileFeedStore = create<MobileFeedState>((set) => ({
    ...initialState,
    setStatus(status, error = null) {
        set({ status, error });
    },
    setRows(rows) {
        set({ rows });
    },
    setVisibleCount(visibleCount) {
        set({ visibleCount });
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
    setPendingRows(pendingRows) {
        set({ pendingRows });
    },
    setFilterKeys(filterKeys) {
        set({ filterKeys });
    },
    setExclusions({ excludedUserIds, excludeHideAll, excludeReady }) {
        set({ excludedUserIds, excludeHideAll, excludeReady });
    },
    setViewingTop(viewingTop) {
        set({ viewingTop });
    },
    setScopeOwnerKey(scopeOwnerKey) {
        set({ scopeOwnerKey });
    },
    reset() {
        set(initialState);
    }
}));
