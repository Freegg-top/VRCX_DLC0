import { create } from 'zustand';

import type {
    MutualGraphFetchStatus,
    MutualGraphSnapshotOutput
} from '../bindings';

/**
 * 共同好友页的渲染镜像。
 *
 * 事实仍然在后端（`{prefix}_mutual_graph_*` 缓存表），这里只保存渲染需要的东西：
 *
 * - `snapshot`：当前视角账号的缓存图谱原始快照（列表口径由纯函数从它算出来）；
 * - `fetchStatus`：后台抓取进度（`app__mutual_graph_fetch_start` 的返回值 +
 *   `mutualGraphFetchStatus` 事件）；
 * - `selectedFriendId`：当前查看的好友；
 * - `actionError` / `actionNote`：抓取 / 取消 / 单个好友刷新的失败与结果提示。
 */
export type MobileMutualFriendsStatus =
    | 'idle'
    | 'loading'
    | 'ready'
    | 'error'
    | 'host-unavailable';

/** 动作失败（或没有可抓的目标）的种类，界面据此选本地化文案。 */
export type MobileMutualFriendsActionErrorKind =
    | 'fetch'
    | 'cancel'
    | 'refresh'
    | 'no-friends';

/** 单个好友刷新的结果。 */
export type MobileMutualFriendsActionNote = 'refreshed' | 'optedOut';

type MobileMutualFriendsState = {
    status: MobileMutualFriendsStatus;
    /** 原始错误文案（只给「查看详情」用，界面不直接显示）。 */
    error: string | null;
    /** 当前快照所属的取数账号（换账号后旧快照作废）。 */
    ownerUserId: string;
    selectedFriendId: string;
    snapshot: MutualGraphSnapshotOutput | null;
    refreshing: boolean;
    fetchStatus: MutualGraphFetchStatus | null;
    /** 正在刷新的好友 id；空串 = 没有。 */
    refreshingFriendId: string;
    actionErrorKind: MobileMutualFriendsActionErrorKind | null;
    actionError: string | null;
    actionNote: MobileMutualFriendsActionNote | null;
    actionNoteFriendId: string;
    setStatus: (
        status: MobileMutualFriendsStatus,
        error?: string | null
    ) => void;
    setOwnerUserId: (ownerUserId: string) => void;
    setSelectedFriendId: (selectedFriendId: string) => void;
    setSnapshot: (snapshot: MutualGraphSnapshotOutput | null) => void;
    setRefreshing: (refreshing: boolean) => void;
    setFetchStatus: (fetchStatus: MutualGraphFetchStatus | null) => void;
    setRefreshingFriendId: (refreshingFriendId: string) => void;
    setActionError: (
        kind: MobileMutualFriendsActionErrorKind | null,
        detail?: string | null
    ) => void;
    setActionNote: (
        note: MobileMutualFriendsActionNote | null,
        friendId?: string
    ) => void;
    reset: () => void;
};

const initialState = {
    status: 'idle' as MobileMutualFriendsStatus,
    error: null as string | null,
    ownerUserId: '',
    selectedFriendId: '',
    snapshot: null as MutualGraphSnapshotOutput | null,
    refreshing: false,
    fetchStatus: null as MutualGraphFetchStatus | null,
    refreshingFriendId: '',
    actionErrorKind: null as MobileMutualFriendsActionErrorKind | null,
    actionError: null as string | null,
    actionNote: null as MobileMutualFriendsActionNote | null,
    actionNoteFriendId: ''
};

export const useMobileMutualFriendsStore = create<MobileMutualFriendsState>(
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
        setSnapshot(snapshot) {
            set({ snapshot });
        },
        setRefreshing(refreshing) {
            set({ refreshing });
        },
        setFetchStatus(fetchStatus) {
            set({ fetchStatus });
        },
        setRefreshingFriendId(refreshingFriendId) {
            set({ refreshingFriendId });
        },
        setActionError(kind, detail = null) {
            set({ actionErrorKind: kind, actionError: detail });
        },
        setActionNote(note, friendId = '') {
            set({ actionNote: note, actionNoteFriendId: friendId });
        },
        reset() {
            set(initialState);
        }
    })
);
