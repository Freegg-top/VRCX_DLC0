import { create } from 'zustand';

import type { FriendWorldsOutput, FriendWorldsSort } from '../bindings';

/**
 * 好友的世界页的渲染镜像。
 *
 * 事实仍然在后端（`app__friend_worlds` 按账号聚合的本机观察记录），这里只保存
 * 「当前选中的好友 + 排序 + 输出」这一份窗口：
 *
 * - `output`：当前好友的世界统计（切好友 / 切排序时清空）；
 * - `visibleCount`：客户端分页（与桌面 `show_more` 同口径）；
 * - `summariesByWorldId`：本地世界摘要表补出来的名字 / 缩略图（只读缓存）。
 */

/** 客户端分页：每次「加载更多」多渲染一页（桌面 `VISIBLE_STEP` 同值）。 */
export const MOBILE_FRIEND_WORLDS_PAGE_STEP = 60;

export type MobileFriendWorldsStatus =
    | 'idle'
    | 'loading'
    | 'ready'
    | 'error'
    | 'host-unavailable';

/** 本地世界摘要（`app__world_summaries_get`）里这一页用得上的字段。 */
export type MobileFriendWorldsSummary = {
    name: string;
    thumbnailUrl: string;
};

type MobileFriendWorldsState = {
    status: MobileFriendWorldsStatus;
    /** 原始错误文案（只给「查看详情」用，界面不直接显示）。 */
    error: string | null;
    /** 当前输出所属的取数账号（换账号后旧输出作废）。 */
    ownerUserId: string;
    selectedFriendId: string;
    sort: FriendWorldsSort;
    output: FriendWorldsOutput | null;
    visibleCount: number;
    refreshing: boolean;
    summariesByWorldId: Record<string, MobileFriendWorldsSummary>;
    /** worldId → 最近一次尝试解析的时间戳（含未命中 / 失败）。 */
    attemptedAtByWorldId: Record<string, number>;
    setStatus: (
        status: MobileFriendWorldsStatus,
        error?: string | null
    ) => void;
    setOwnerUserId: (ownerUserId: string) => void;
    setSelectedFriendId: (selectedFriendId: string) => void;
    setSort: (sort: FriendWorldsSort) => void;
    setOutput: (output: FriendWorldsOutput | null) => void;
    setVisibleCount: (visibleCount: number) => void;
    setRefreshing: (refreshing: boolean) => void;
    mergeSummaries: (
        summaries: Record<string, MobileFriendWorldsSummary>,
        attemptedAtByWorldId: Record<string, number>
    ) => void;
    markSummariesAttempted: (
        worldIds: readonly string[],
        attemptedAt: number
    ) => void;
    reset: () => void;
};

const initialState = {
    status: 'idle' as MobileFriendWorldsStatus,
    error: null as string | null,
    ownerUserId: '',
    selectedFriendId: '',
    sort: 'time' as FriendWorldsSort,
    output: null as FriendWorldsOutput | null,
    visibleCount: MOBILE_FRIEND_WORLDS_PAGE_STEP,
    refreshing: false,
    summariesByWorldId: {} as Record<string, MobileFriendWorldsSummary>,
    attemptedAtByWorldId: {} as Record<string, number>
};

export const useMobileFriendWorldsStore = create<MobileFriendWorldsState>(
    (set) => ({
        ...initialState,
        setStatus(status, error = null) {
            set({ status, error });
        },
        setOwnerUserId(ownerUserId) {
            set({ ownerUserId });
        },
        setSelectedFriendId(selectedFriendId) {
            set({ selectedFriendId });
        },
        setSort(sort) {
            set({ sort });
        },
        setOutput(output) {
            set({ output });
        },
        setVisibleCount(visibleCount) {
            set({ visibleCount });
        },
        setRefreshing(refreshing) {
            set({ refreshing });
        },
        mergeSummaries(summaries, attemptedAtByWorldId) {
            set((state) => ({
                summariesByWorldId: {
                    ...state.summariesByWorldId,
                    ...summaries
                },
                attemptedAtByWorldId: {
                    ...state.attemptedAtByWorldId,
                    ...attemptedAtByWorldId
                }
            }));
        },
        markSummariesAttempted(worldIds, attemptedAt) {
            if (!worldIds.length) {
                return;
            }
            set((state) => {
                const next = { ...state.attemptedAtByWorldId };
                for (const worldId of worldIds) {
                    next[worldId] = attemptedAt;
                }
                return { attemptedAtByWorldId: next };
            });
        },
        reset() {
            set(initialState);
        }
    })
);
