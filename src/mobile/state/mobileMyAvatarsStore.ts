import { create } from 'zustand';

import type {
    MobileAvatarRecord,
    MobileAvatarTag
} from '../components/avatars/avatarRecord';

/**
 * 我的模型页的渲染镜像。
 *
 * 事实仍然在后端（`app__my_avatars_get` 按动作身份取该账号的模型 + 本地标签 / 时长），
 * 这里只保留这一页的窗口：
 *
 * - `rows`：当前取数账号的模型（换账号 / 换视角时整个作废）；
 * - `visibleCount`：客户端分页（与桌面表格分页同口径，只是手机上落成「加载更多」）；
 * - `pendingAvatarId` / `savingTagsAvatarId`：行级忙碌态（桌面同名字段）；
 * - `notice`：一行成功 / 失败提示（桌面 `detail` + toast 的收敛）。
 *
 * 搜索 / 筛选 / 排序是纯视图状态，留在页面里（与桌面 `useMyAvatarsFilters` 同层级）。
 */

/** 客户端分页：每次「加载更多」多渲染一页。 */
export const MOBILE_MY_AVATARS_PAGE_STEP = 60;

export type MobileMyAvatarsStatus =
    | 'idle'
    | 'loading'
    | 'ready'
    | 'error'
    | 'host-unavailable';

export type MobileMyAvatarsNoticeKind =
    | 'selected'
    | 'fallbackSelected'
    | 'madePublic'
    | 'madePrivate'
    | 'deleted'
    | 'deletedRefreshFailed'
    | 'tagsUpdated'
    | 'failed';

export type MobileMyAvatarsNotice = {
    tone: 'success' | 'error';
    kind: MobileMyAvatarsNoticeKind;
    /** 插值用（一般是模型名）；没有就留空。 */
    value: string;
    /** 原始错误文案（只给「查看详情」用，界面不直接显示）。 */
    detail: string;
};

type MobileMyAvatarsState = {
    status: MobileMyAvatarsStatus;
    /** 原始错误文案（只给「查看详情」用，界面不直接显示）。 */
    error: string | null;
    /** 当前行所属的取数账号（换账号后旧行作废）。 */
    ownerUserId: string;
    /** 当前行的动作身份；`null` = 主会话（行属于提供会话的账号）。 */
    actingUserId: string | null;
    rows: MobileAvatarRecord[];
    visibleCount: number;
    refreshing: boolean;
    pendingAvatarId: string;
    savingTagsAvatarId: string;
    notice: MobileMyAvatarsNotice | null;
    setStatus: (status: MobileMyAvatarsStatus, error?: string | null) => void;
    setOwner: (ownerUserId: string, actingUserId: string | null) => void;
    setRows: (rows: MobileAvatarRecord[]) => void;
    setVisibleCount: (visibleCount: number) => void;
    setRefreshing: (refreshing: boolean) => void;
    setPendingAvatarId: (avatarId: string) => void;
    setSavingTagsAvatarId: (avatarId: string) => void;
    setNotice: (notice: MobileMyAvatarsNotice | null) => void;
    /** 保存模型后的行更新（桌面 `applyAvatarUpdate`：行上的标签 / 时长不被覆盖）。 */
    applyRowUpdate: (
        avatarId: string,
        patch: Partial<MobileAvatarRecord>
    ) => void;
    applyRowTags: (avatarId: string, tags: MobileAvatarTag[]) => void;
    removeRow: (avatarId: string) => void;
    reset: () => void;
};

const initialState = {
    status: 'idle' as MobileMyAvatarsStatus,
    error: null as string | null,
    ownerUserId: '',
    actingUserId: null as string | null,
    rows: [] as MobileAvatarRecord[],
    visibleCount: MOBILE_MY_AVATARS_PAGE_STEP,
    refreshing: false,
    pendingAvatarId: '',
    savingTagsAvatarId: '',
    notice: null as MobileMyAvatarsNotice | null
};

export const useMobileMyAvatarsStore = create<MobileMyAvatarsState>((set) => ({
    ...initialState,
    setStatus(status, error = null) {
        set({ status, error });
    },
    setOwner(ownerUserId, actingUserId) {
        set({ ownerUserId, actingUserId });
    },
    setRows(rows) {
        set({ rows });
    },
    setVisibleCount(visibleCount) {
        set({ visibleCount });
    },
    setRefreshing(refreshing) {
        set({ refreshing });
    },
    setPendingAvatarId(pendingAvatarId) {
        set({ pendingAvatarId });
    },
    setSavingTagsAvatarId(savingTagsAvatarId) {
        set({ savingTagsAvatarId });
    },
    setNotice(notice) {
        set({ notice });
    },
    applyRowUpdate(avatarId, patch) {
        set((state) => ({
            rows: state.rows.map((row) =>
                row.id === avatarId
                    ? {
                          ...row,
                          ...patch,
                          // 桌面口径：保存回来的模型不带派生键，行上的标签 / 时长保留。
                          tags: row.tags,
                          timeSpent: row.timeSpent
                      }
                    : row
            )
        }));
    },
    applyRowTags(avatarId, tags) {
        set((state) => ({
            rows: state.rows.map((row) =>
                row.id === avatarId ? { ...row, tags } : row
            )
        }));
    },
    removeRow(avatarId) {
        set((state) => ({
            rows: state.rows.filter((row) => row.id !== avatarId)
        }));
    },
    reset() {
        set(initialState);
    }
}));
