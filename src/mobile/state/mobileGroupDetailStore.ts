import { create } from 'zustand';

import type {
    MobileGroupAnnouncement,
    MobileGroupMemberRow,
    MobileGroupModerationRow,
    MobileGroupPermissionDefinition,
    MobileGroupProfile,
    MobileGroupRoleRow,
    MobileGroupTransferRequirement
} from '../components/groups/detail/groupDetailModel';

/**
 * 群组详情 / 管理页的渲染镜像。
 *
 * 事实全部在后端：这里只存「这一页当前显示什么」。
 * - 列表（成员 / 封禁 / 已发邀请 / 加入申请）各自一套加载 / 失败 / 翻页状态，
 *   任何一个失败只影响它自己的页签，不把整页打成错误页；
 * - 动作状态只有三种：进行中（`running`）/ 成功提示（`successKey`）/
 *   失败（`error` 原始串，界面用本地化主文案 + 可展开详情）；
 *   **写操作成功之后才改行**，失败时行保持原样（不谎报成功）。
 */

export type MobileGroupLoadStatus = 'idle' | 'loading' | 'ready' | 'error';

export type MobileGroupErrorKind = 'failed' | 'host-unavailable' | 'not-found';

export type MobileGroupListState<T> = {
    status: MobileGroupLoadStatus;
    rows: T[];
    /** 原始错误串（只给「查看详情」用，界面不直接显示）。 */
    error: string | null;
    errorKind: MobileGroupErrorKind;
    hasMore: boolean;
    loadingMore: boolean;
};

export type MobileGroupRolesState = {
    status: MobileGroupLoadStatus;
    roles: MobileGroupRoleRow[];
    /** 后端权限目录（`app__vrchat_group_permissions_get`），只用于展示。 */
    permissionCatalog: MobileGroupPermissionDefinition[];
    error: string | null;
    errorKind: MobileGroupErrorKind;
};

export type MobileGroupAnnouncementState = {
    status: MobileGroupLoadStatus;
    announcement: MobileGroupAnnouncement | null;
    error: string | null;
    errorKind: MobileGroupErrorKind;
};

export type MobileGroupTransferState = {
    query: string;
    searchStatus: MobileGroupLoadStatus;
    candidates: MobileGroupMemberRow[];
    searchError: string | null;
    checkStatus: MobileGroupLoadStatus;
    checkedUserId: string;
    checkedLabel: string;
    requirements: MobileGroupTransferRequirement[];
    checkError: string | null;
};

export type MobileGroupActionState = {
    /** 正在执行的动作键（`null` = 空闲）；同一时刻只跑一个动作。 */
    running: string | null;
    /** 最近一次失败的动作键 + 原始错误串。 */
    errorKey: string | null;
    error: string | null;
    /** 最近一次成功动作的文案键（界面自己翻译）。 */
    successKey: string | null;
};

export type MobileGroupModerationListKey = 'bans' | 'invites' | 'requests';

function emptyList<T>(): MobileGroupListState<T> {
    return {
        status: 'idle',
        rows: [],
        error: null,
        errorKind: 'failed',
        hasMore: false,
        loadingMore: false
    };
}

function emptyRoles(): MobileGroupRolesState {
    return {
        status: 'idle',
        roles: [],
        permissionCatalog: [],
        error: null,
        errorKind: 'failed'
    };
}

function emptyAnnouncement(): MobileGroupAnnouncementState {
    return {
        status: 'idle',
        announcement: null,
        error: null,
        errorKind: 'failed'
    };
}

function emptyTransfer(): MobileGroupTransferState {
    return {
        query: '',
        searchStatus: 'idle',
        candidates: [],
        searchError: null,
        checkStatus: 'idle',
        checkedUserId: '',
        checkedLabel: '',
        requirements: [],
        checkError: null
    };
}

function emptyAction(): MobileGroupActionState {
    return { running: null, errorKey: null, error: null, successKey: null };
}

const initialState = {
    groupId: '',
    actingUserId: null as string | null,
    profileStatus: 'idle' as MobileGroupLoadStatus,
    profileError: null as string | null,
    profileErrorKind: 'failed' as MobileGroupErrorKind,
    /** 手动刷新中：整页不切加载态，只让刷新按钮转圈（当前内容保持可看）。 */
    profileRefreshing: false,
    group: null as MobileGroupProfile | null,
    members: emptyList<MobileGroupMemberRow>(),
    memberQuery: '',
    memberRoleId: '',
    bans: emptyList<MobileGroupModerationRow>(),
    invites: emptyList<MobileGroupModerationRow>(),
    requests: emptyList<MobileGroupModerationRow>(),
    roles: emptyRoles(),
    announcement: emptyAnnouncement(),
    transfer: emptyTransfer(),
    action: emptyAction()
};

type MobileGroupDetailState = typeof initialState & {
    /** 换群组 / 换动作身份：整页回到初始态并开始加载资料。 */
    beginLoad: (groupId: string, actingUserId: string | null) => void;
    setProfileRefreshing: (refreshing: boolean) => void;
    setProfile: (group: MobileGroupProfile) => void;
    setProfileError: (error: string | null, kind: MobileGroupErrorKind) => void;
    setMembers: (
        patch: Partial<MobileGroupListState<MobileGroupMemberRow>>
    ) => void;
    setBans: (
        patch: Partial<MobileGroupListState<MobileGroupModerationRow>>
    ) => void;
    setInvites: (
        patch: Partial<MobileGroupListState<MobileGroupModerationRow>>
    ) => void;
    setRequests: (
        patch: Partial<MobileGroupListState<MobileGroupModerationRow>>
    ) => void;
    setMemberQuery: (query: string) => void;
    setMemberRoleId: (roleId: string) => void;
    removeMemberRow: (userId: string) => void;
    patchMemberRow: (
        userId: string,
        patch: Partial<MobileGroupMemberRow>
    ) => void;
    removeModerationRow: (
        key: MobileGroupModerationListKey,
        userId: string
    ) => void;
    setRoles: (patch: Partial<MobileGroupRolesState>) => void;
    setAnnouncement: (patch: Partial<MobileGroupAnnouncementState>) => void;
    setTransfer: (patch: Partial<MobileGroupTransferState>) => void;
    setAction: (patch: Partial<MobileGroupActionState>) => void;
    reset: () => void;
};

export const useMobileGroupDetailStore = create<MobileGroupDetailState>(
    (set) => ({
        ...initialState,
        beginLoad(groupId, actingUserId) {
            set({
                ...initialState,
                groupId,
                actingUserId,
                profileStatus: 'loading'
            });
        },
        setProfileRefreshing(refreshing) {
            set({ profileRefreshing: refreshing });
        },
        setProfile(group) {
            set({
                profileStatus: 'ready',
                profileError: null,
                profileRefreshing: false,
                group
            });
        },
        setProfileError(error, kind) {
            set({
                profileStatus: 'error',
                profileError: error,
                profileErrorKind: kind,
                profileRefreshing: false,
                group: null
            });
        },
        setMembers(patch) {
            set((state) => ({ members: { ...state.members, ...patch } }));
        },
        setBans(patch) {
            set((state) => ({ bans: { ...state.bans, ...patch } }));
        },
        setInvites(patch) {
            set((state) => ({ invites: { ...state.invites, ...patch } }));
        },
        setRequests(patch) {
            set((state) => ({ requests: { ...state.requests, ...patch } }));
        },
        setMemberQuery(query) {
            set({ memberQuery: query });
        },
        setMemberRoleId(roleId) {
            set({ memberRoleId: roleId });
        },
        removeMemberRow(userId) {
            set((state) => ({
                members: {
                    ...state.members,
                    rows: state.members.rows.filter(
                        (row) => row.userId !== userId
                    )
                }
            }));
        },
        patchMemberRow(userId, patch) {
            set((state) => ({
                members: {
                    ...state.members,
                    rows: state.members.rows.map((row) =>
                        row.userId === userId ? { ...row, ...patch } : row
                    )
                }
            }));
        },
        removeModerationRow(key, userId) {
            set((state) => {
                const list = state[key];
                return {
                    [key]: {
                        ...list,
                        rows: list.rows.filter((row) => row.userId !== userId)
                    }
                };
            });
        },
        setRoles(patch) {
            set((state) => ({ roles: { ...state.roles, ...patch } }));
        },
        setAnnouncement(patch) {
            set((state) => ({
                announcement: { ...state.announcement, ...patch }
            }));
        },
        setTransfer(patch) {
            set((state) => ({ transfer: { ...state.transfer, ...patch } }));
        },
        setAction(patch) {
            set((state) => ({ action: { ...state.action, ...patch } }));
        },
        reset() {
            set({ ...initialState });
        }
    })
);
