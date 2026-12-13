import { create } from 'zustand';

/**
 * 好友分组页的渲染镜像。
 *
 * 群组列表 / 成员数是控制器里的模块级可变 Map（跨页面导航存活，与桌面引擎一致），
 * 这里只放版本号与状态，界面靠版本号重算：
 *
 * - `version`：群组列表每次变化自增；
 * - `memberCountsVersion`：群组总成员数每次变化自增；
 * - `snapshotError`：读快照失败（命令缺失等）时的降级提示；空串表示正常；
 * - `fetchRunning` / `fetchDone` / `fetchTotal`：后台补拉进度（1 人/秒）；
 * - `rateLimited`：群组接口 429 熔断中（后台任务暂停，稍后自动继续）。
 */

export type MobileFriendGroupsStatus =
    | 'idle'
    | 'loading'
    | 'ready'
    | 'error'
    | 'host-unavailable';

type MobileFriendGroupsState = {
    status: MobileFriendGroupsStatus;
    error: string | null;
    /** 读快照失败的原始详情（空串 = 正常）。 */
    snapshotError: string;
    version: number;
    memberCountsVersion: number;
    /** 已读过一次快照。 */
    loaded: boolean;
    /** 正在读快照。 */
    loading: boolean;
    /** 后台补拉好友群组快照进行中。 */
    fetchRunning: boolean;
    fetchDone: number;
    fetchTotal: number;
    rateLimited: boolean;
    /** 本轮数据的归属账号（聚焦账号；单账号 = 当前会话账号）。 */
    ownerUserId: string;
    setStatus: (
        status: MobileFriendGroupsStatus,
        error?: string | null
    ) => void;
    setSnapshotState: (patch: {
        loaded?: boolean;
        loading?: boolean;
        snapshotError?: string;
    }) => void;
    bumpGroups: () => void;
    bumpMemberCounts: () => void;
    setFetch: (patch: {
        fetchRunning?: boolean;
        fetchDone?: number;
        fetchTotal?: number;
    }) => void;
    setRateLimited: (rateLimited: boolean) => void;
    setOwnerUserId: (ownerUserId: string) => void;
    reset: () => void;
};

const initialState = {
    status: 'idle' as MobileFriendGroupsStatus,
    error: null as string | null,
    snapshotError: '',
    version: 0,
    memberCountsVersion: 0,
    loaded: false,
    loading: false,
    fetchRunning: false,
    fetchDone: 0,
    fetchTotal: 0,
    rateLimited: false,
    ownerUserId: ''
};

export const useMobileFriendGroupsStore = create<MobileFriendGroupsState>(
    (set) => ({
        ...initialState,
        setStatus(status, error = null) {
            set({ status, error });
        },
        setSnapshotState(patch) {
            set((state) => ({ ...state, ...patch }));
        },
        bumpGroups() {
            set((state) => ({ version: state.version + 1 }));
        },
        bumpMemberCounts() {
            set((state) => ({
                memberCountsVersion: state.memberCountsVersion + 1
            }));
        },
        setFetch(patch) {
            set((state) => ({ ...state, ...patch }));
        },
        setRateLimited(rateLimited) {
            set({ rateLimited });
        },
        setOwnerUserId(ownerUserId) {
            set({ ownerUserId });
        },
        reset() {
            set(initialState);
        }
    })
);
