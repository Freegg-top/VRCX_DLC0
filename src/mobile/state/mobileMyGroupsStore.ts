import { create } from 'zustand';

import type {
    MobileMyGroupMembershipRow,
    MobileMyGroupRow
} from '../components/groups/myGroupsModel';

/**
 * 我的群组页的渲染镜像。
 *
 * 事实仍然在远端（VRChat 的群组接口），这里只保存「已加载的一份快照」：
 *
 * - `groups`：已加入的群组（我创建的 / 我加入的）；
 * - `invited` / `requested` / `blocked`：三个成员名单；
 * - `userId` / `actingUserId`：这份快照属于哪个账号、以谁的身份取数
 *   （聚焦账号可能不是当前会话账号）；账号变了就整份清空，绝不跨账号残留；
 * - `membershipError`：成员名单加载失败（桌面只弹提示，不把整页打成错误态）；
 * - `busyGroupId`：正在执行动作的行（按钮转圈 / 防重复点击）；
 * - `actionError` / `notice`：动作失败（原始错误串，界面再套本地化文案）与成功提示。
 */

export type MobileMyGroupsStatus =
    | 'idle'
    | 'loading'
    | 'ready'
    | 'error'
    | 'host-unavailable'
    | 'no-account';

export type MobileMyGroupsNotice =
    | 'joined'
    | 'invite-declined'
    | 'request-cancelled'
    | 'blocked'
    | 'unblocked'
    | 'left'
    | 'visibility-updated';

type MobileMyGroupsState = {
    status: MobileMyGroupsStatus;
    /** 加载失败的原始错误串（界面用「本地化文案 + 可展开详情」展示）。 */
    error: string | null;
    /** 这份快照属于哪个账号（聚焦账号 / 当前会话账号）。 */
    userId: string;
    /** 动作身份；null = 主会话（不传 `actingUserId`）。 */
    actingUserId: string | null;
    groups: MobileMyGroupRow[];
    invited: MobileMyGroupMembershipRow[];
    requested: MobileMyGroupMembershipRow[];
    blocked: MobileMyGroupMembershipRow[];
    membershipError: string | null;
    refreshing: boolean;
    busyGroupId: string;
    actionError: string | null;
    notice: MobileMyGroupsNotice | null;
    setStatus: (status: MobileMyGroupsStatus, error?: string | null) => void;
    /** 开始加载：账号变了就清空旧数据；已有数据时保持可看（只转圈）。 */
    beginLoad: (userId: string, actingUserId: string | null) => void;
    setGroups: (groups: MobileMyGroupRow[]) => void;
    setMembershipLists: (lists: {
        invited: MobileMyGroupMembershipRow[];
        requested: MobileMyGroupMembershipRow[];
        blocked: MobileMyGroupMembershipRow[];
    }) => void;
    setMembershipError: (error: string | null) => void;
    setRefreshing: (refreshing: boolean) => void;
    removeGroup: (groupId: string) => void;
    removeMembership: (
        kind: 'invited' | 'requested' | 'blocked',
        groupId: string
    ) => void;
    /** 屏蔽：把这一行从原名单挪到「已屏蔽的群组」（桌面同口径）。 */
    moveMembershipToBlocked: (row: MobileMyGroupMembershipRow) => void;
    setMemberVisibility: (
        groupId: string,
        visibility: MobileMyGroupRow['memberVisibility']
    ) => void;
    beginAction: (groupId: string) => void;
    finishAction: (notice: MobileMyGroupsNotice | null) => void;
    failAction: (error: string) => void;
    clearActionFeedback: () => void;
    reset: () => void;
};

const initialState = {
    status: 'idle' as MobileMyGroupsStatus,
    error: null as string | null,
    userId: '',
    actingUserId: null as string | null,
    groups: [] as MobileMyGroupRow[],
    invited: [] as MobileMyGroupMembershipRow[],
    requested: [] as MobileMyGroupMembershipRow[],
    blocked: [] as MobileMyGroupMembershipRow[],
    membershipError: null as string | null,
    refreshing: false,
    busyGroupId: '',
    actionError: null as string | null,
    notice: null as MobileMyGroupsNotice | null
};

export const useMobileMyGroupsStore = create<MobileMyGroupsState>((set) => ({
    ...initialState,
    setStatus(status, error = null) {
        set({ status, error, refreshing: false });
    },
    beginLoad(userId, actingUserId) {
        set((state) => {
            const sameAccount = state.userId === userId;
            const hasRows =
                state.groups.length > 0 ||
                state.invited.length > 0 ||
                state.requested.length > 0 ||
                state.blocked.length > 0;
            return {
                userId,
                actingUserId,
                status: sameAccount && hasRows ? state.status : 'loading',
                error: null,
                refreshing: true,
                ...(sameAccount
                    ? {}
                    : {
                          groups: [],
                          invited: [],
                          requested: [],
                          blocked: [],
                          membershipError: null
                      })
            };
        });
    },
    setGroups(groups) {
        set({ groups });
    },
    setMembershipLists(lists) {
        set({
            invited: lists.invited,
            requested: lists.requested,
            blocked: lists.blocked,
            membershipError: null
        });
    },
    setMembershipError(error) {
        set({ membershipError: error });
    },
    setRefreshing(refreshing) {
        set({ refreshing });
    },
    removeGroup(groupId) {
        set((state) => ({
            groups: state.groups.filter((row) => row.groupId !== groupId)
        }));
    },
    removeMembership(kind, groupId) {
        set((state) => {
            const without = (rows: MobileMyGroupMembershipRow[]) =>
                rows.filter((row) => row.groupId !== groupId);
            if (kind === 'invited') {
                return { invited: without(state.invited) };
            }
            if (kind === 'requested') {
                return { requested: without(state.requested) };
            }
            return { blocked: without(state.blocked) };
        });
    },
    moveMembershipToBlocked(row) {
        set((state) => ({
            invited: state.invited.filter(
                (entry) => entry.groupId !== row.groupId
            ),
            requested: state.requested.filter(
                (entry) => entry.groupId !== row.groupId
            ),
            blocked: [
                { ...row, membershipKind: 'blocked' },
                ...state.blocked.filter(
                    (entry) => entry.groupId !== row.groupId
                )
            ]
        }));
    },
    setMemberVisibility(groupId, visibility) {
        set((state) => ({
            groups: state.groups.map((row) =>
                row.groupId === groupId
                    ? { ...row, memberVisibility: visibility }
                    : row
            )
        }));
    },
    beginAction(groupId) {
        set({ busyGroupId: groupId, actionError: null, notice: null });
    },
    finishAction(notice) {
        set({ busyGroupId: '', actionError: null, notice });
    },
    failAction(error) {
        set({ busyGroupId: '', actionError: error, notice: null });
    },
    clearActionFeedback() {
        set({ actionError: null, notice: null });
    },
    reset() {
        set(initialState);
    }
}));
