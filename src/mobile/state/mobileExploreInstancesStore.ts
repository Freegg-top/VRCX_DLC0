import { create } from 'zustand';

import {
    MOBILE_EXPLORE_DEFAULT_SHELF_ID,
    MOBILE_EXPLORE_PAGE_STEP,
    MOBILE_EXPLORE_SHELVES,
    mergeExploreEvent,
    type MobileExploreEventRecord,
    type MobileExploreOption,
    type MobileExploreShelfDefinition,
    type MobileExploreShelfItem
} from '../components/explore/exploreInstancesModel';

/**
 * 「探索实例」页的渲染镜像。
 *
 * 事实仍然在后端（`instances/discover`、`instances/active`、`calendar/discover`），
 * 这里只保存每个货架的一份窗口 —— 与桌面 `useExploreInstances` 的 entry 模型同构：
 *
 * - 每个货架一份 `items / nextCursor / isLoading / hasLoaded / error`；
 * - 切页签懒加载（`hasLoaded` / `isLoading` 守卫）；
 * - 活动货架按游标追加，实例货架后端一次性返回 → 客户端 `visibleCount` 分页；
 * - 失败保留已加载的行（`error` + `errorDetail`），页面据此决定「一行失败提示」还是
 *   「整页失败态」；
 * - `categories / vibes` 是实例分类 / 氛围选项（公开字典，与账号无关，只拉一次）。
 */

export type MobileExploreStatus =
    | 'idle'
    | 'loading'
    | 'ready'
    | 'error'
    | 'host-unavailable';

export type MobileExploreShelfEntry = {
    shelf: MobileExploreShelfDefinition;
    items: MobileExploreShelfItem[];
    /** 活动货架的下一页游标；实例货架恒为空串。 */
    nextCursor: string;
    isLoading: boolean;
    hasLoaded: boolean;
    error: boolean;
    /** 原始错误文案（只给「查看详情」用，界面不直接显示）。 */
    errorDetail: string | null;
    /** 客户端分页：当前渲染到第几条。 */
    visibleCount: number;
};

type MobileExploreInstancesState = {
    /** 当前货架的加载态（页面主状态）。 */
    status: MobileExploreStatus;
    /** 原始错误文案（只给「查看详情」用）。 */
    error: string | null;
    /** 当前内容所属的取数账号（换账号后旧内容作废）。 */
    ownerUserId: string;
    entries: MobileExploreShelfEntry[];
    activeShelfId: string;
    categories: MobileExploreOption[];
    vibes: MobileExploreOption[];
    refreshing: boolean;
    /** 正在切换关注态的活动 id。 */
    followBusyEventIds: string[];
    /** 关注动作的失败详情（成功时清空）。 */
    followError: string | null;
    setStatus: (status: MobileExploreStatus, error?: string | null) => void;
    setOwnerUserId: (ownerUserId: string) => void;
    setActiveShelfId: (shelfId: string) => void;
    beginShelfLoad: (shelfId: string) => void;
    completeShelfLoad: (
        shelfId: string,
        result: {
            items: MobileExploreShelfItem[];
            nextCursor: string;
            append: boolean;
        }
    ) => void;
    failShelfLoad: (shelfId: string, detail: string) => void;
    mergeShelfEvent: (
        shelfId: string,
        event: MobileExploreEventRecord,
        eventId: string
    ) => void;
    showMoreShelf: (shelfId: string) => void;
    setCreateOptions: (
        categories: MobileExploreOption[],
        vibes: MobileExploreOption[]
    ) => void;
    setRefreshing: (refreshing: boolean) => void;
    setFollowBusy: (eventId: string, busy: boolean) => void;
    setFollowError: (detail: string | null) => void;
    reset: () => void;
};

function createShelfEntries(): MobileExploreShelfEntry[] {
    return MOBILE_EXPLORE_SHELVES.map((shelf) => ({
        shelf,
        items: [],
        nextCursor: '',
        isLoading: false,
        hasLoaded: false,
        error: false,
        errorDetail: null,
        visibleCount: MOBILE_EXPLORE_PAGE_STEP
    }));
}

const initialState = {
    status: 'idle' as MobileExploreStatus,
    error: null as string | null,
    ownerUserId: '',
    entries: createShelfEntries(),
    activeShelfId: MOBILE_EXPLORE_DEFAULT_SHELF_ID,
    categories: [] as MobileExploreOption[],
    vibes: [] as MobileExploreOption[],
    refreshing: false,
    followBusyEventIds: [] as string[],
    followError: null as string | null
};

function patchEntry(
    entries: MobileExploreShelfEntry[],
    shelfId: string,
    patch: (entry: MobileExploreShelfEntry) => MobileExploreShelfEntry
): MobileExploreShelfEntry[] {
    return entries.map((entry) =>
        entry.shelf.id === shelfId ? patch(entry) : entry
    );
}

export const useMobileExploreInstancesStore =
    create<MobileExploreInstancesState>((set) => ({
        ...initialState,
        setStatus(status, error = null) {
            set({ status, error });
        },
        setOwnerUserId(ownerUserId) {
            set({ ownerUserId });
        },
        setActiveShelfId(activeShelfId) {
            set({ activeShelfId });
        },
        beginShelfLoad(shelfId) {
            // 桌面口径：开始加载即标记 hasLoaded；失败时 error 置 true 并保留旧条目。
            set((state) => ({
                entries: patchEntry(state.entries, shelfId, (entry) => ({
                    ...entry,
                    hasLoaded: true,
                    isLoading: true,
                    error: false,
                    errorDetail: null
                }))
            }));
        },
        completeShelfLoad(shelfId, { items, nextCursor, append }) {
            set((state) => ({
                entries: patchEntry(state.entries, shelfId, (entry) => ({
                    ...entry,
                    items: append ? [...entry.items, ...items] : items,
                    nextCursor,
                    isLoading: false,
                    error: false,
                    errorDetail: null,
                    // 覆盖式加载（刷新 / 首次）回到第一屏；追加式保留已展开的窗口。
                    visibleCount: append
                        ? entry.visibleCount
                        : MOBILE_EXPLORE_PAGE_STEP
                }))
            }));
        },
        failShelfLoad(shelfId, detail) {
            set((state) => ({
                entries: patchEntry(state.entries, shelfId, (entry) => ({
                    ...entry,
                    isLoading: false,
                    error: true,
                    errorDetail: detail || null
                }))
            }));
        },
        mergeShelfEvent(shelfId, event, eventId) {
            set((state) => ({
                entries: patchEntry(state.entries, shelfId, (entry) => ({
                    ...entry,
                    items: mergeExploreEvent(entry.items, event, eventId)
                }))
            }));
        },
        showMoreShelf(shelfId) {
            set((state) => ({
                entries: patchEntry(state.entries, shelfId, (entry) => ({
                    ...entry,
                    visibleCount: entry.visibleCount + MOBILE_EXPLORE_PAGE_STEP
                }))
            }));
        },
        setCreateOptions(categories, vibes) {
            set({ categories, vibes });
        },
        setRefreshing(refreshing) {
            set({ refreshing });
        },
        setFollowBusy(eventId, busy) {
            set((state) => {
                const current = state.followBusyEventIds;
                if (busy) {
                    return current.includes(eventId)
                        ? {}
                        : { followBusyEventIds: [...current, eventId] };
                }
                return current.includes(eventId)
                    ? {
                          followBusyEventIds: current.filter(
                              (id) => id !== eventId
                          )
                      }
                    : {};
            });
        },
        setFollowError(followError) {
            set({ followError });
        },
        reset() {
            // 分类 / 氛围是公开字典（与账号无关），换账号不需要重拉。
            set((state) => ({
                ...initialState,
                entries: createShelfEntries(),
                categories: state.categories,
                vibes: state.vibes
            }));
        }
    }));

/** 当前选中的货架（找不到时回落到第一个）。 */
export function selectActiveMobileExploreShelf(
    state: Pick<MobileExploreInstancesState, 'entries' | 'activeShelfId'>
): MobileExploreShelfEntry | null {
    return (
        state.entries.find((entry) => entry.shelf.id === state.activeShelfId) ??
        state.entries[0] ??
        null
    );
}
