import { create } from 'zustand';

import type {
    FavoriteBaselineSnapshot,
    FavoriteEntityKind,
    LocalFavoriteGroup
} from '../bindings';
import type {
    MobileFavoriteDetailStatus,
    MobileFavoriteProfile,
    MobileFavoriteSearchMode,
    MobileFavoriteSeedData,
    MobileFavoriteSortValue,
    MobileFavoriteSource
} from '../components/favorites/favoritesModel';

/**
 * 收藏页的渲染镜像。
 *
 * 事实仍然在后端（`app__social_favorites_baseline_get` 的收藏基线 +
 * `app__favorite_local_snapshot` 的本地世界收藏 + `app__favorite_details_hydrate`
 * 的远端详情），这里只保存「当前视角账号的一份快照」和界面状态：
 *
 * - `snapshot`：收藏基线（远端收藏 / 分组 / 本地模型与好友收藏）；
 * - `localWorldGroups` / `localWorldFavoritesByGroup`：本地世界收藏（基线里没有）；
 * - `avatarHistory`：模型「本地历史」（账号维度）；
 * - `detailsById` / `availabilityById` / `avatarFallbacksById`：详情水合与缓存兜底；
 * - `knownUsersById`：收藏好友里名册没有的人（缓存 / 远端补全）；
 * - `customOrderByGroup`：本地自定义顺序（`sortValue === 'custom'` 时才拉）；
 * - 界面状态：三类切换、分组选择、排序、搜索、客户端分页、多选。
 *
 * 账号变了（换聚焦 / 换会话账号）由控制器 `reset`，绝不跨账号残留。
 */

/** 客户端分页：每次「加载更多」多渲染一页。 */
export const MOBILE_FAVORITES_PAGE_STEP = 40;

export type MobileFavoritesStatus =
    | 'idle'
    | 'loading'
    | 'ready'
    | 'error'
    | 'host-unavailable';

export type MobileFavoritesNoticeTone = 'success' | 'error' | 'warning';

export type MobileFavoritesNotice = {
    tone: MobileFavoritesNoticeTone;
    /** 本地化文案 key（界面自己 `t()`）。 */
    messageKey: string;
    /** 插值参数。 */
    values?: Record<string, unknown>;
    /** 原始错误串（只给「查看详情」用）。 */
    detail?: string | null;
};

type MobileFavoritesState = {
    kind: FavoriteEntityKind;
    status: MobileFavoritesStatus;
    error: string | null;
    /** 这份快照属于哪个账号（换账号后旧快照作废）。 */
    ownerUserId: string;
    snapshot: FavoriteBaselineSnapshot | null;
    localWorldGroups: LocalFavoriteGroup[];
    localWorldFavoritesByGroup: Record<string, string[]>;
    avatarHistory: MobileFavoriteSeedData[];
    avatarHistoryLoading: boolean;
    detailsById: Record<string, MobileFavoriteSeedData>;
    availabilityById: Record<string, string>;
    avatarFallbacksById: Record<string, MobileFavoriteSeedData>;
    detailsStatus: MobileFavoriteDetailStatus;
    knownUsersById: Record<string, MobileFavoriteProfile>;
    customOrderByGroup: Record<string, string[]> | null;
    selectedSource: MobileFavoriteSource;
    selectedGroupKey: string;
    sortValue: MobileFavoriteSortValue;
    searchQuery: string;
    searchMode: MobileFavoriteSearchMode;
    visibleCount: number;
    selectedKeys: string[];
    refreshing: boolean;
    /** 正在执行单条动作的条目 key（防重复点击）。 */
    busyKey: string;
    notice: MobileFavoritesNotice | null;
    setKind: (kind: FavoriteEntityKind) => void;
    setStatus: (status: MobileFavoritesStatus, error?: string | null) => void;
    setOwnerUserId: (ownerUserId: string) => void;
    setSnapshot: (snapshot: FavoriteBaselineSnapshot | null) => void;
    setLocalWorldFavorites: (
        groups: LocalFavoriteGroup[],
        favoritesByGroup: Record<string, string[]>
    ) => void;
    setAvatarHistory: (rows: MobileFavoriteSeedData[]) => void;
    setAvatarHistoryLoading: (loading: boolean) => void;
    mergeDetails: (
        detailsById: Record<string, MobileFavoriteSeedData>,
        availabilityById: Record<string, string>
    ) => void;
    mergeAvatarFallbacks: (
        fallbacksById: Record<string, MobileFavoriteSeedData>
    ) => void;
    setDetailsStatus: (status: MobileFavoriteDetailStatus) => void;
    mergeKnownUsers: (usersById: Record<string, MobileFavoriteProfile>) => void;
    setCustomOrderByGroup: (
        orderByGroup: Record<string, string[]> | null
    ) => void;
    setSelectedGroup: (source: MobileFavoriteSource, key: string) => void;
    setSortValue: (sortValue: MobileFavoriteSortValue) => void;
    setSearchQuery: (query: string) => void;
    setSearchMode: (mode: MobileFavoriteSearchMode) => void;
    setVisibleCount: (visibleCount: number) => void;
    setSelectedKeys: (keys: string[]) => void;
    toggleSelectedKey: (key: string) => void;
    setRefreshing: (refreshing: boolean) => void;
    setBusyKey: (key: string) => void;
    setNotice: (notice: MobileFavoritesNotice | null) => void;
    reset: () => void;
};

const initialState = {
    kind: 'world' as FavoriteEntityKind,
    status: 'idle' as MobileFavoritesStatus,
    error: null as string | null,
    ownerUserId: '',
    snapshot: null as FavoriteBaselineSnapshot | null,
    localWorldGroups: [] as LocalFavoriteGroup[],
    localWorldFavoritesByGroup: {} as Record<string, string[]>,
    avatarHistory: [] as MobileFavoriteSeedData[],
    avatarHistoryLoading: false,
    detailsById: {} as Record<string, MobileFavoriteSeedData>,
    availabilityById: {} as Record<string, string>,
    avatarFallbacksById: {} as Record<string, MobileFavoriteSeedData>,
    detailsStatus: 'idle' as MobileFavoriteDetailStatus,
    knownUsersById: {} as Record<string, MobileFavoriteProfile>,
    customOrderByGroup: null as Record<string, string[]> | null,
    selectedSource: 'remote' as MobileFavoriteSource,
    selectedGroupKey: '',
    sortValue: 'date' as MobileFavoriteSortValue,
    searchQuery: '',
    searchMode: 'name' as MobileFavoriteSearchMode,
    visibleCount: MOBILE_FAVORITES_PAGE_STEP,
    selectedKeys: [] as string[],
    refreshing: false,
    busyKey: '',
    notice: null as MobileFavoritesNotice | null
};

export const useMobileFavoritesStore = create<MobileFavoritesState>((set) => ({
    ...initialState,
    setKind(kind) {
        set((state) =>
            state.kind === kind
                ? {}
                : {
                      kind,
                      // 换类别：上一个类别的选择 / 搜索 / 分页全部作废。
                      selectedSource: 'remote',
                      selectedGroupKey: '',
                      searchQuery: '',
                      searchMode: 'name',
                      visibleCount: MOBILE_FAVORITES_PAGE_STEP,
                      selectedKeys: [],
                      notice: null
                  }
        );
    },
    setStatus(status, error = null) {
        set({ status, error });
    },
    setOwnerUserId(ownerUserId) {
        set({ ownerUserId });
    },
    setSnapshot(snapshot) {
        set({ snapshot });
    },
    setLocalWorldFavorites(groups, favoritesByGroup) {
        set({
            localWorldGroups: groups,
            localWorldFavoritesByGroup: favoritesByGroup
        });
    },
    setAvatarHistory(rows) {
        set({ avatarHistory: rows });
    },
    setAvatarHistoryLoading(loading) {
        set({ avatarHistoryLoading: loading });
    },
    mergeDetails(detailsById, availabilityById) {
        set((state) => ({
            detailsById: { ...state.detailsById, ...detailsById },
            availabilityById: { ...state.availabilityById, ...availabilityById }
        }));
    },
    mergeAvatarFallbacks(fallbacksById) {
        set((state) => ({
            avatarFallbacksById: {
                ...state.avatarFallbacksById,
                ...fallbacksById
            }
        }));
    },
    setDetailsStatus(detailsStatus) {
        set({ detailsStatus });
    },
    mergeKnownUsers(usersById) {
        set((state) => ({
            knownUsersById: { ...state.knownUsersById, ...usersById }
        }));
    },
    setCustomOrderByGroup(customOrderByGroup) {
        set({ customOrderByGroup });
    },
    setSelectedGroup(selectedSource, selectedGroupKey) {
        set({
            selectedSource,
            selectedGroupKey,
            visibleCount: MOBILE_FAVORITES_PAGE_STEP,
            selectedKeys: []
        });
    },
    setSortValue(sortValue) {
        set({ sortValue, visibleCount: MOBILE_FAVORITES_PAGE_STEP });
    },
    setSearchQuery(searchQuery) {
        set({ searchQuery, visibleCount: MOBILE_FAVORITES_PAGE_STEP });
    },
    setSearchMode(searchMode) {
        set({ searchMode, visibleCount: MOBILE_FAVORITES_PAGE_STEP });
    },
    setVisibleCount(visibleCount) {
        set({ visibleCount });
    },
    setSelectedKeys(selectedKeys) {
        set({ selectedKeys });
    },
    toggleSelectedKey(key) {
        set((state) => ({
            selectedKeys: state.selectedKeys.includes(key)
                ? state.selectedKeys.filter((entry) => entry !== key)
                : [...state.selectedKeys, key]
        }));
    },
    setRefreshing(refreshing) {
        set({ refreshing });
    },
    setBusyKey(busyKey) {
        set({ busyKey });
    },
    setNotice(notice) {
        set({ notice });
    },
    reset() {
        set((state) => ({
            ...initialState,
            // 类别是页面级状态：换账号时保留用户当前选中的那一类。
            kind: state.kind
        }));
    }
}));
