import { create } from 'zustand';

import {
    DEFAULT_PRINT_AUTO_DELETE_LIMIT,
    PRINT_FAVORITE_LIMIT_BUFFER
} from '@/shared/constants/settings';

import type {
    CleanupWarning,
    PrintAutoCleanupEvent,
    PrintFavoriteState
} from '../bindings';
import {
    INITIAL_MOBILE_INVENTORY_SUB_TABS,
    type MobileInventoryCategory,
    type MobileInventoryRow,
    type MobileInventoryVisibility,
    type MobilePrintRow
} from '../components/inventory/inventoryModel';

/**
 * 物品栏页的渲染镜像。
 *
 * 事实仍然在后端（VRChat 的库存 / 媒体 / 拍立得接口 + 本机拍立得收藏表），这里只保存
 * 「当前视角已经加载的那一份窗口」：
 *
 * - `scopes`：分类 + 子页签维度的行缓存（切页签不重取，刷新才重取）；
 * - `prints`：拍立得只有一份数据，三个筛选子页签共用（桌面同口径）；
 * - `favoriteIds` / `maxFavorites` / `favoriteWarning`：拍立得收藏夹（后端 per-owner
 *   本地表，每次写操作都整份回传）；
 * - `ownerUserId` / `actingUserId`：这份数据属于哪个账号、以谁的身份取数 —— 换账号 /
 *   换视角时整份清空，绝不跨账号残留；
 * - `mutatingKey`：正在执行动作的那一行（按钮转圈 / 防重复点击，桌面同口径）；
 * - `feedback`：动作结果（手机端没有 toast 服务，成功 / 失败都落在页面顶部一行）；
 * - `visibleCountByScope`：客户端分页（「加载更多」多渲染一页，不做无限滚动）。
 */

/** 客户端分页：每次「加载更多」多渲染一页。 */
export const MOBILE_INVENTORY_PAGE_STEP = 30;

const DEFAULT_MAX_FAVORITES =
    DEFAULT_PRINT_AUTO_DELETE_LIMIT - PRINT_FAVORITE_LIMIT_BUFFER;

export type MobileInventoryScopeState = {
    rows: MobileInventoryRow[];
    loading: boolean;
    loadingMore: boolean;
    /** 至少成功取过一次（区分「首次加载失败」与「刷新失败」）。 */
    loaded: boolean;
    error: string | null;
    /** 下一页的服务端偏移（只有库存页签会翻页）。 */
    nextOffset: number;
    /** 服务端还有没有下一页。 */
    hasMoreServer: boolean;
};

export type MobilePrintsState = {
    rows: MobilePrintRow[];
    loading: boolean;
    loaded: boolean;
    error: string | null;
};

export type MobileInventoryDetail = {
    kind: 'item' | 'print';
    id: string;
    loading: boolean;
    error: string | null;
    /** 打开详情时列表里的那一行（立即可看）。 */
    row: MobileInventoryRow | MobilePrintRow | null;
    /** 远端补拉回来的完整记录。 */
    remote: Record<string, unknown> | null;
    /** 库存模板详情（物品行才有）。 */
    template: Record<string, unknown> | null;
};

export type MobileInventoryPreview = {
    url: string;
    title: string;
};

export type MobileInventoryFeedback = {
    tone: 'success' | 'error' | 'warning';
    /** `mobile` 命名空间里的文案键。 */
    key: string;
    values?: Record<string, string | number>;
    /** 后端原始错误串（界面用「本地化文案 + 可展开详情」展示）。 */
    detail?: string | null;
};

export type MobileInventoryBulkProgress = {
    done: number;
    total: number;
};

function createScopeState(): MobileInventoryScopeState {
    return {
        rows: [],
        loading: false,
        loadingMore: false,
        loaded: false,
        error: null,
        nextOffset: 0,
        hasMoreServer: false
    };
}

function createPrintsState(): MobilePrintsState {
    return {
        rows: [],
        loading: false,
        loaded: false,
        error: null
    };
}

type MobileInventoryState = {
    /** 宿主不可用（浏览器预览）：整页落到「未连接宿主」空态。 */
    hostUnavailable: boolean;
    /** 这份数据所属的取数账号（聚合态 / 未登录为空串）。 */
    ownerUserId: string;
    /** 动作身份；`null` = 主会话（命令不带 `actingUserId`）。 */
    actingUserId: string | null;
    activeCategory: MobileInventoryCategory;
    activeSubTabs: Record<MobileInventoryCategory, string>;
    visibility: MobileInventoryVisibility;
    visibilityLoaded: boolean;
    scopes: Record<string, MobileInventoryScopeState>;
    prints: MobilePrintsState;
    favoriteIds: string[];
    maxFavorites: number;
    favoriteWarning: CleanupWarning | null;
    favoritesLoaded: boolean;
    lastCleanup: PrintAutoCleanupEvent | null;
    selectionMode: boolean;
    selectedPrintIds: string[];
    bulkRunning: boolean;
    bulkProgress: MobileInventoryBulkProgress | null;
    mutatingKey: string;
    profileDecorationPending: boolean;
    detail: MobileInventoryDetail | null;
    preview: MobileInventoryPreview | null;
    feedback: MobileInventoryFeedback | null;
    visibleCountByScope: Record<string, number>;
    setHostUnavailable: (value: boolean) => void;
    setOwner: (ownerUserId: string, actingUserId: string | null) => void;
    setActiveCategory: (category: MobileInventoryCategory) => void;
    setActiveSubTab: (category: MobileInventoryCategory, tab: string) => void;
    setVisibility: (visibility: MobileInventoryVisibility) => void;
    beginScopeLoad: (key: string) => void;
    setScopeLoadingMore: (key: string, value: boolean) => void;
    setScopeRows: (
        key: string,
        rows: MobileInventoryRow[],
        options: { append: boolean; hasMoreServer: boolean; nextOffset: number }
    ) => void;
    setScopeError: (key: string, error: string) => void;
    removeScopeRow: (key: string, id: string) => void;
    beginPrintsLoad: () => void;
    setPrintsRows: (rows: MobilePrintRow[]) => void;
    setPrintsError: (error: string) => void;
    removePrint: (printId: string) => void;
    setFavoriteState: (state: PrintFavoriteState) => void;
    removeFavoriteId: (printId: string) => void;
    setFavoritesLoaded: (value: boolean) => void;
    setLastCleanup: (event: PrintAutoCleanupEvent) => void;
    setSelectionMode: (value: boolean) => void;
    togglePrintSelected: (printId: string) => void;
    setSelectedPrintIds: (printIds: string[]) => void;
    clearSelection: () => void;
    setBulkRunning: (value: boolean) => void;
    setBulkProgress: (progress: MobileInventoryBulkProgress | null) => void;
    setMutatingKey: (key: string) => void;
    setProfileDecorationPending: (value: boolean) => void;
    openDetail: (detail: MobileInventoryDetail) => void;
    setDetailLoading: (value: boolean) => void;
    setDetailData: (data: {
        remote?: Record<string, unknown> | null;
        template?: Record<string, unknown> | null;
    }) => void;
    setDetailError: (error: string) => void;
    closeDetail: () => void;
    openPreview: (preview: MobileInventoryPreview) => void;
    closePreview: () => void;
    setFeedback: (feedback: MobileInventoryFeedback | null) => void;
    showMore: (key: string) => void;
    reset: () => void;
};

const initialState = {
    hostUnavailable: false,
    ownerUserId: '',
    actingUserId: null as string | null,
    activeCategory: 'emojis' as MobileInventoryCategory,
    activeSubTabs: {
        ...INITIAL_MOBILE_INVENTORY_SUB_TABS
    } as Record<MobileInventoryCategory, string>,
    visibility: {
        showVrcEmojis: false,
        showVrcStickers: false
    } as MobileInventoryVisibility,
    visibilityLoaded: false,
    scopes: {} as Record<string, MobileInventoryScopeState>,
    prints: createPrintsState(),
    favoriteIds: [] as string[],
    maxFavorites: DEFAULT_MAX_FAVORITES,
    favoriteWarning: null as CleanupWarning | null,
    favoritesLoaded: false,
    lastCleanup: null as PrintAutoCleanupEvent | null,
    selectionMode: false,
    selectedPrintIds: [] as string[],
    bulkRunning: false,
    bulkProgress: null as MobileInventoryBulkProgress | null,
    mutatingKey: '',
    profileDecorationPending: false,
    detail: null as MobileInventoryDetail | null,
    preview: null as MobileInventoryPreview | null,
    feedback: null as MobileInventoryFeedback | null,
    visibleCountByScope: {} as Record<string, number>
};

export const useMobileInventoryStore = create<MobileInventoryState>((set) => ({
    ...initialState,
    setHostUnavailable(value) {
        set({ hostUnavailable: value });
    },
    setOwner(ownerUserId, actingUserId) {
        set({ ownerUserId, actingUserId });
    },
    setActiveCategory(category) {
        set({ activeCategory: category });
    },
    setActiveSubTab(category, tab) {
        set((state) => ({
            activeSubTabs: { ...state.activeSubTabs, [category]: tab }
        }));
    },
    setVisibility(visibility) {
        set({ visibility, visibilityLoaded: true });
    },
    beginScopeLoad(key) {
        set((state) => ({
            scopes: {
                ...state.scopes,
                [key]: {
                    ...(state.scopes[key] ?? createScopeState()),
                    loading: true,
                    loadingMore: false,
                    error: null
                }
            }
        }));
    },
    setScopeLoadingMore(key, value) {
        set((state) => {
            const scope = state.scopes[key];
            if (!scope) {
                return {};
            }
            return {
                scopes: {
                    ...state.scopes,
                    [key]: { ...scope, loadingMore: value }
                }
            };
        });
    },
    setScopeRows(key, rows, { append, hasMoreServer, nextOffset }) {
        set((state) => {
            const scope = state.scopes[key] ?? createScopeState();
            return {
                scopes: {
                    ...state.scopes,
                    [key]: {
                        ...scope,
                        rows: append ? [...scope.rows, ...rows] : rows,
                        loading: false,
                        loadingMore: false,
                        loaded: true,
                        error: null,
                        hasMoreServer,
                        nextOffset
                    }
                }
            };
        });
    },
    setScopeError(key, error) {
        set((state) => {
            const scope = state.scopes[key] ?? createScopeState();
            return {
                scopes: {
                    ...state.scopes,
                    [key]: {
                        ...scope,
                        // 失败只标记错误：**保留已加载的行**（页面据此决定是整页失败态
                        // 还是顶部一行失败提示）。
                        loading: false,
                        loadingMore: false,
                        error
                    }
                }
            };
        });
    },
    removeScopeRow(key, id) {
        set((state) => {
            const scope = state.scopes[key];
            if (!scope) {
                return {};
            }
            return {
                scopes: {
                    ...state.scopes,
                    [key]: {
                        ...scope,
                        rows: scope.rows.filter((row) => row.id !== id)
                    }
                }
            };
        });
    },
    beginPrintsLoad() {
        set((state) => ({
            prints: { ...state.prints, loading: true, error: null }
        }));
    },
    setPrintsRows(rows) {
        set({
            prints: { rows, loading: false, loaded: true, error: null }
        });
    },
    setPrintsError(error) {
        set((state) => ({
            prints: { ...state.prints, loading: false, error }
        }));
    },
    removePrint(printId) {
        set((state) => ({
            prints: {
                ...state.prints,
                rows: state.prints.rows.filter((row) => row.id !== printId)
            },
            selectedPrintIds: state.selectedPrintIds.filter(
                (id) => id !== printId
            )
        }));
    },
    setFavoriteState(state) {
        set({
            favoriteIds: state.favoriteIds,
            maxFavorites: state.maxFavorites,
            favoriteWarning: state.warning,
            favoritesLoaded: true
        });
    },
    removeFavoriteId(printId) {
        const normalized = printId.trim();
        if (!normalized) {
            return;
        }
        set((state) => ({
            favoriteIds: state.favoriteIds.filter((id) => id !== normalized)
        }));
    },
    setFavoritesLoaded(value) {
        set({ favoritesLoaded: value });
    },
    setLastCleanup(event) {
        set({ lastCleanup: event });
    },
    setSelectionMode(value) {
        set((state) => ({
            selectionMode: value,
            selectedPrintIds: value ? state.selectedPrintIds : []
        }));
    },
    togglePrintSelected(printId) {
        set((state) => ({
            selectedPrintIds: state.selectedPrintIds.includes(printId)
                ? state.selectedPrintIds.filter((id) => id !== printId)
                : [...state.selectedPrintIds, printId]
        }));
    },
    setSelectedPrintIds(printIds) {
        set({ selectedPrintIds: [...printIds] });
    },
    clearSelection() {
        set({ selectedPrintIds: [] });
    },
    setBulkRunning(value) {
        set({ bulkRunning: value });
    },
    setBulkProgress(progress) {
        set({ bulkProgress: progress });
    },
    setMutatingKey(key) {
        set({ mutatingKey: key });
    },
    setProfileDecorationPending(value) {
        set({ profileDecorationPending: value });
    },
    openDetail(detail) {
        set({ detail });
    },
    setDetailLoading(value) {
        set((state) =>
            state.detail ? { detail: { ...state.detail, loading: value } } : {}
        );
    },
    setDetailData({ remote, template }) {
        set((state) => {
            if (!state.detail) {
                return {};
            }
            return {
                detail: {
                    ...state.detail,
                    loading: false,
                    error: null,
                    remote: remote === undefined ? state.detail.remote : remote,
                    template:
                        template === undefined
                            ? state.detail.template
                            : template
                }
            };
        });
    },
    setDetailError(error) {
        set((state) =>
            state.detail
                ? { detail: { ...state.detail, loading: false, error } }
                : {}
        );
    },
    closeDetail() {
        set({ detail: null });
    },
    openPreview(preview) {
        set({ preview });
    },
    closePreview() {
        set({ preview: null });
    },
    setFeedback(feedback) {
        set({ feedback });
    },
    showMore(key) {
        set((state) => ({
            visibleCountByScope: {
                ...state.visibleCountByScope,
                [key]:
                    (state.visibleCountByScope[key] ??
                        MOBILE_INVENTORY_PAGE_STEP) + MOBILE_INVENTORY_PAGE_STEP
            }
        }));
    },
    reset() {
        set(initialState);
    }
}));

/** 某个作用域当前渲染到第几行（默认一页）。 */
export function mobileInventoryVisibleCount(
    visibleCountByScope: Record<string, number>,
    key: string
): number {
    return visibleCountByScope[key] ?? MOBILE_INVENTORY_PAGE_STEP;
}
