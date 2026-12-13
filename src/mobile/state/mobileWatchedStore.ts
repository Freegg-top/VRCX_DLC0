import { create } from 'zustand';

import type { MobileWatchedRow } from '../components/watched/watchedModel';

/**
 * 关注玩家页的渲染镜像。
 *
 * 事实仍然在后端（按账号隔离的关注表），这里只保存「当前范围下的列表」：
 *
 * - `rows`：当前账号范围下的行（已按最新关注在前排序）；
 * - `scopeKey`：这份列表所属的账号范围键（`mobileQueryScopeKey`）。
 *   范围变了（切聚焦账号 / 聚合 ↔ 聚焦）就必须重取，绝不能拿旧范围的行继续显示；
 * - `pendingUserIds`：正在写操作（添加 / 取消 / 切换）的 userId；
 * - `profilesById`：行的实时档案（头像 / 展示名）。关注时的快照名只作兜底，
 *   玩家改名后列表跟着实时档案走（桌面同口径）。
 */

export type MobileWatchedStatus =
    | 'idle'
    | 'loading'
    | 'ready'
    | 'error'
    | 'host-unavailable';

/** 行上的实时档案（公开资料；与账号无关，按 userId 记忆）。 */
export type MobileWatchedProfile = {
    displayName: string;
    iconUrl: string;
    fetchedAt: number;
};

type MobileWatchedState = {
    status: MobileWatchedStatus;
    /** 命令失败时的原始详情（界面用本地化主文案 + 可展开详情展示）。 */
    error: string | null;
    rows: MobileWatchedRow[];
    scopeKey: string;
    refreshing: boolean;
    pendingUserIds: string[];
    profilesById: Record<string, MobileWatchedProfile>;
    setStatus: (status: MobileWatchedStatus, error?: string | null) => void;
    setRows: (rows: MobileWatchedRow[]) => void;
    setScopeKey: (scopeKey: string) => void;
    setRefreshing: (refreshing: boolean) => void;
    setPending: (userId: string, pending: boolean) => void;
    setProfile: (userId: string, profile: MobileWatchedProfile) => void;
    reset: () => void;
};

const initialState = {
    status: 'idle' as MobileWatchedStatus,
    error: null as string | null,
    rows: [] as MobileWatchedRow[],
    scopeKey: '',
    refreshing: false,
    pendingUserIds: [] as string[],
    profilesById: {} as Record<string, MobileWatchedProfile>
};

export const useMobileWatchedStore = create<MobileWatchedState>((set) => ({
    ...initialState,
    setStatus(status, error = null) {
        set({ status, error });
    },
    setRows(rows) {
        set({ rows });
    },
    setScopeKey(scopeKey) {
        set({ scopeKey });
    },
    setRefreshing(refreshing) {
        set({ refreshing });
    },
    setPending(userId, pending) {
        set((state) => {
            const has = state.pendingUserIds.includes(userId);
            if (pending === has) {
                return {};
            }
            return {
                pendingUserIds: pending
                    ? [...state.pendingUserIds, userId]
                    : state.pendingUserIds.filter((id) => id !== userId)
            };
        });
    },
    setProfile(userId, profile) {
        set((state) => ({
            profilesById: { ...state.profilesById, [userId]: profile }
        }));
    },
    reset() {
        set(initialState);
    }
}));
