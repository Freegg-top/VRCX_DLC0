import { create } from 'zustand';

import {
    MOBILE_HOT_WORLD_DEFAULT_DAYS,
    type MobileHotWorldDayOption,
    type MobileHotWorldFriendRow,
    type MobileHotWorldRow
} from '../components/hotworlds/hotWorldsModel';

/**
 * 「热门世界」图表页的渲染镜像。
 *
 * 事实仍然在后端（`app__hot_worlds_get` / `app__hot_world_friend_detail` 读本机数据库里的
 * 历史记录），这里只保存「当前周期 + 榜单 + 打开的好友详情」这一份窗口：
 *
 * - `worlds`：当前周期的 Top 20 榜单（换周期 / 换范围时清空）；
 * - `visibleCount`：客户端分页（榜单最多 20 行，分两页渲染）；
 * - `selectedWorldId`：打开好友详情的世界（标题跟着榜单行走，世界名解析回来自动更新）；
 * - `friendDetail` / `detailVisibleCount`：该世界里访问过的好友名单与其分页。
 *
 * 与桌面 `useHotWorldsPageState` 的唯一有意差异：`days` 是用户选的周期，
 * 换账号 / 换范围时**保留**（桌面同样只清数据、不重置周期）。
 */

/** 客户端分页：每次「加载更多」多渲染 10 行（榜单上限 20 行）。 */
export const MOBILE_HOT_WORLDS_PAGE_STEP = 10;

/** 好友详情面板的客户端分页。 */
export const MOBILE_HOT_WORLD_FRIENDS_PAGE_STEP = 20;

export type MobileHotWorldsStatus =
    | 'idle'
    | 'loading'
    | 'ready'
    | 'error'
    | 'host-unavailable';

export type MobileHotWorldDetailStatus = 'idle' | 'loading' | 'ready' | 'error';

type MobileHotWorldsState = {
    status: MobileHotWorldsStatus;
    /** 原始错误文案（只给「查看详情」用，界面不直接显示）。 */
    error: string | null;
    /** 所选周期（天）。 */
    days: MobileHotWorldDayOption;
    worlds: MobileHotWorldRow[];
    visibleCount: number;
    refreshing: boolean;
    /** 打开好友详情的世界 id；空串 = 没打开。 */
    selectedWorldId: string;
    detailStatus: MobileHotWorldDetailStatus;
    detailError: string | null;
    friendDetail: MobileHotWorldFriendRow[];
    detailVisibleCount: number;
    setStatus: (status: MobileHotWorldsStatus, error?: string | null) => void;
    setDays: (days: MobileHotWorldDayOption) => void;
    setWorlds: (worlds: MobileHotWorldRow[]) => void;
    setVisibleCount: (visibleCount: number) => void;
    setRefreshing: (refreshing: boolean) => void;
    setSelectedWorldId: (worldId: string) => void;
    setDetailStatus: (
        status: MobileHotWorldDetailStatus,
        error?: string | null
    ) => void;
    setFriendDetail: (rows: MobileHotWorldFriendRow[]) => void;
    setDetailVisibleCount: (visibleCount: number) => void;
    /** 换周期 / 换范围：上一个周期的榜单与好友详情全部作废（周期本身保留）。 */
    clearRows: () => void;
    /** 登出 / 换账号 / 换视角：清空镜像（保留用户选的周期）。 */
    reset: () => void;
};

const initialState = {
    status: 'idle' as MobileHotWorldsStatus,
    error: null as string | null,
    days: MOBILE_HOT_WORLD_DEFAULT_DAYS,
    worlds: [] as MobileHotWorldRow[],
    visibleCount: MOBILE_HOT_WORLDS_PAGE_STEP,
    refreshing: false,
    selectedWorldId: '',
    detailStatus: 'idle' as MobileHotWorldDetailStatus,
    detailError: null as string | null,
    friendDetail: [] as MobileHotWorldFriendRow[],
    detailVisibleCount: MOBILE_HOT_WORLD_FRIENDS_PAGE_STEP
};

const clearedRows = {
    worlds: [] as MobileHotWorldRow[],
    visibleCount: MOBILE_HOT_WORLDS_PAGE_STEP,
    selectedWorldId: '',
    detailStatus: 'idle' as MobileHotWorldDetailStatus,
    detailError: null as string | null,
    friendDetail: [] as MobileHotWorldFriendRow[],
    detailVisibleCount: MOBILE_HOT_WORLD_FRIENDS_PAGE_STEP
};

export const useMobileHotWorldsStore = create<MobileHotWorldsState>((set) => ({
    ...initialState,
    setStatus(status, error = null) {
        set({ status, error });
    },
    setDays(days) {
        set({ days });
    },
    setWorlds(worlds) {
        set({ worlds });
    },
    setVisibleCount(visibleCount) {
        set({ visibleCount });
    },
    setRefreshing(refreshing) {
        set({ refreshing });
    },
    setSelectedWorldId(selectedWorldId) {
        set({ selectedWorldId });
    },
    setDetailStatus(detailStatus, detailError = null) {
        set({ detailStatus, detailError });
    },
    setFriendDetail(friendDetail) {
        set({ friendDetail });
    },
    setDetailVisibleCount(detailVisibleCount) {
        set({ detailVisibleCount });
    },
    clearRows() {
        set(clearedRows);
    },
    reset() {
        set((state) => ({ ...initialState, days: state.days }));
    }
}));
