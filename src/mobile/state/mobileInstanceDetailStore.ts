import { create } from 'zustand';

import type { MobileInstanceDetail } from '../components/worlddetail/worldDetailModel';

/**
 * 房间（实例）详情页的渲染镜像。
 *
 * 事实仍然在后端（`app__vrchat_instance_get` / `app__vrchat_instance_short_name_get` /
 * `app__vrchat_instance_self_invite`），这里只保存这一页的窗口：
 *
 * - `detail`：归一化后的房间视图模型（`normalizeMobileInstanceDetail`）；
 * - `shortNameStatus`：短名是否还在补（桌面启动弹窗缺短名时会补拉一次）；
 * - `action`：动作反馈（自我邀请 / 复制）。
 */

export type MobileInstanceDetailStatus =
    | 'idle'
    | 'loading'
    | 'ready'
    | 'error'
    | 'host-unavailable'
    | 'invalid';

export type MobileInstanceShortNameStatus =
    | 'idle'
    | 'loading'
    | 'ready'
    | 'error';

export type MobileInstanceDetailAction = {
    running: string | null;
    successKey: string | null;
    /** 已经插值好的成功文案（复制成功这类带值提示）；有它时优先于 `successKey`。 */
    successText: string | null;
    errorKey: string | null;
    error: string | null;
};

type MobileInstanceDetailState = {
    location: string;
    status: MobileInstanceDetailStatus;
    /** 原始错误文案（只给「查看详情」用，界面不直接显示）。 */
    error: string | null;
    detail: MobileInstanceDetail | null;
    refreshing: boolean;
    shortNameStatus: MobileInstanceShortNameStatus;
    action: MobileInstanceDetailAction;

    beginLoad: (location: string) => void;
    setStatus: (
        status: MobileInstanceDetailStatus,
        error?: string | null
    ) => void;
    setDetail: (detail: MobileInstanceDetail | null) => void;
    setRefreshing: (refreshing: boolean) => void;
    setShortNameStatus: (status: MobileInstanceShortNameStatus) => void;
    setAction: (patch: Partial<MobileInstanceDetailAction>) => void;
    reset: () => void;
};

const initialAction: MobileInstanceDetailAction = {
    running: null,
    successKey: null,
    successText: null,
    errorKey: null,
    error: null
};

const initialState = {
    location: '',
    status: 'idle' as MobileInstanceDetailStatus,
    error: null as string | null,
    detail: null as MobileInstanceDetail | null,
    refreshing: false,
    shortNameStatus: 'idle' as MobileInstanceShortNameStatus,
    action: initialAction
};

export const useMobileInstanceDetailStore = create<MobileInstanceDetailState>(
    (set) => ({
        ...initialState,
        beginLoad(location) {
            // 换房间：整页重置（上一个房间的资料与动作反馈全部作废）。
            set({ ...initialState, location, action: { ...initialAction } });
        },
        setStatus(status, error = null) {
            set({ status, error });
        },
        setDetail(detail) {
            set({ detail });
        },
        setRefreshing(refreshing) {
            set({ refreshing });
        },
        setShortNameStatus(shortNameStatus) {
            set({ shortNameStatus });
        },
        setAction(patch) {
            set((state) => ({ action: { ...state.action, ...patch } }));
        },
        reset() {
            set({ ...initialState, action: { ...initialAction } });
        }
    })
);
