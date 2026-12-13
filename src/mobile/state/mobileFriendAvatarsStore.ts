import { create } from 'zustand';

import type { FriendAvatarUsageRow } from '../bindings';
import type { MobileAvatarRecord } from '../components/avatars/avatarRecord';

/**
 * 好友模型页的渲染镜像。
 *
 * 事实仍然在后端：
 * - 「穿过的模型」= `app__friend_avatar_usage`（本机换模动态聚合，按账号范围取）；
 * - 「公开模型」= `app__vrchat_avatar_list_by_user_get`（远端 `releaseStatus=public`）。
 *
 * 这里只保留「当前选中的好友 + 分段 + 这一份窗口」：
 * - `usageRows` / `publicRows`：两个分段各自的原始行（换好友时都清空）；
 * - `deletedProbeKeys`：已确认删除的封面 fileId（懒探测结果，桌面同口径）；
 * - `visibleCount`：客户端分页（与桌面 `show_more` 同口径）。
 *
 * 搜索 / 分类筛选是纯视图状态，留在页面里。
 */

/** 客户端分页：每次「加载更多」多渲染一页（桌面 `visibleCount` 初值 / 步长同值）。 */
export const MOBILE_FRIEND_AVATARS_PAGE_STEP = 60;

export type MobileFriendAvatarsSegment = 'usage' | 'public';

export type MobileFriendAvatarsStatus =
    | 'idle'
    | 'loading'
    | 'ready'
    | 'error'
    | 'host-unavailable';

type MobileFriendAvatarsState = {
    status: MobileFriendAvatarsStatus;
    /** 原始错误文案（只给「查看详情」用，界面不直接显示）。 */
    error: string | null;
    /** 当前输出所属的取数账号（换账号后旧输出作废）。 */
    ownerUserId: string;
    selectedFriendId: string;
    segment: MobileFriendAvatarsSegment;
    usageRows: FriendAvatarUsageRow[];
    publicRows: MobileAvatarRecord[];
    deletedProbeKeys: string[];
    visibleCount: number;
    refreshing: boolean;
    setStatus: (
        status: MobileFriendAvatarsStatus,
        error?: string | null
    ) => void;
    setOwnerUserId: (ownerUserId: string) => void;
    setSelectedFriendId: (selectedFriendId: string) => void;
    setSegment: (segment: MobileFriendAvatarsSegment) => void;
    setUsageRows: (rows: FriendAvatarUsageRow[]) => void;
    setPublicRows: (rows: MobileAvatarRecord[]) => void;
    mergeDeletedProbeKeys: (probeKeys: readonly string[]) => void;
    setVisibleCount: (visibleCount: number) => void;
    setRefreshing: (refreshing: boolean) => void;
    reset: () => void;
};

const initialState = {
    status: 'idle' as MobileFriendAvatarsStatus,
    error: null as string | null,
    ownerUserId: '',
    selectedFriendId: '',
    segment: 'usage' as MobileFriendAvatarsSegment,
    usageRows: [] as FriendAvatarUsageRow[],
    publicRows: [] as MobileAvatarRecord[],
    deletedProbeKeys: [] as string[],
    visibleCount: MOBILE_FRIEND_AVATARS_PAGE_STEP,
    refreshing: false
};

export const useMobileFriendAvatarsStore = create<MobileFriendAvatarsState>(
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
        setSegment(segment) {
            set({ segment });
        },
        setUsageRows(usageRows) {
            set({ usageRows });
        },
        setPublicRows(publicRows) {
            set({ publicRows });
        },
        mergeDeletedProbeKeys(probeKeys) {
            set((state) => {
                const next = new Set(state.deletedProbeKeys);
                let changed = false;
                for (const probeKey of probeKeys) {
                    const normalized = String(probeKey ?? '').trim();
                    if (normalized && !next.has(normalized)) {
                        next.add(normalized);
                        changed = true;
                    }
                }
                return changed ? { deletedProbeKeys: [...next] } : {};
            });
        },
        setVisibleCount(visibleCount) {
            set({ visibleCount });
        },
        setRefreshing(refreshing) {
            set({ refreshing });
        },
        reset() {
            set(initialState);
        }
    })
);
