import { create } from 'zustand';

import type { FavoriteEntityKind } from '../bindings';

/**
 * 收藏导入页的渲染镜像。
 *
 * 桌面 `state/favoriteImportStore` 的移动端对应物（桌面那份挂在桌面弹窗服务上，
 * 手机端按路由页重做）：一次导入会话 = 页面挂载到卸载，中间任何一次「处理列表」
 * /「导入」都只跑一轮后台状态机。
 *
 * - `input`：粘贴的原始文本；
 * - `rows`：已解析（hydrate 成功）的条目；
 * - `progress` / `importProgress`：两轮进度的当前值与总数；
 * - `errors`：累积的失败文案（原始串，界面按行显示）；
 * - `remoteGroupName` / `localGroupId`：导入目标（VRChat 分组 / 本地分组）；
 * - `sessionId`：会话序号 —— 关闭 / 取消会让在途结果作废。
 */

export type MobileFavoriteImportRow = {
    id: string;
    [key: string]: unknown;
};

type MobileFavoriteImportState = {
    open: boolean;
    type: FavoriteEntityKind;
    input: string;
    rows: MobileFavoriteImportRow[];
    loading: boolean;
    progress: number;
    progressTotal: number;
    importProgress: number;
    importProgressTotal: number;
    errors: string;
    remoteGroupName: string;
    localGroupId: string;
    sessionId: number;
    openSession: (type: FavoriteEntityKind, input?: string) => void;
    closeSession: () => void;
    cancelActiveWork: () => void;
    setInput: (input: string) => void;
    setLoading: (loading: boolean) => void;
    setProgress: (progress: number, progressTotal: number) => void;
    setImportProgress: (
        importProgress: number,
        importProgressTotal: number
    ) => void;
    setErrors: (errors: string) => void;
    appendError: (error: string) => void;
    setRows: (rows: MobileFavoriteImportRow[]) => void;
    addRow: (row: MobileFavoriteImportRow | null | undefined) => void;
    removeRow: (id: string) => void;
    clearRows: () => void;
    setRemoteGroupName: (remoteGroupName: string) => void;
    setLocalGroupId: (localGroupId: string) => void;
    reset: () => void;
};

const initialState = {
    open: false,
    type: 'world' as FavoriteEntityKind,
    input: '',
    rows: [] as MobileFavoriteImportRow[],
    loading: false,
    progress: 0,
    progressTotal: 0,
    importProgress: 0,
    importProgressTotal: 0,
    errors: '',
    remoteGroupName: '',
    localGroupId: '',
    sessionId: 0
};

export const useMobileFavoriteImportStore = create<MobileFavoriteImportState>(
    (set) => ({
        ...initialState,
        openSession(type, input = '') {
            set((state) => ({
                ...initialState,
                open: true,
                type,
                input,
                sessionId: state.sessionId + 1
            }));
        },
        closeSession() {
            set((state) => ({
                ...initialState,
                sessionId: state.sessionId + 1
            }));
        },
        cancelActiveWork() {
            set((state) => ({
                ...state,
                loading: false,
                progress: 0,
                progressTotal: 0,
                importProgress: 0,
                importProgressTotal: 0,
                sessionId: state.sessionId + 1
            }));
        },
        setInput(input) {
            set({ input });
        },
        setLoading(loading) {
            set({ loading });
        },
        setProgress(progress, progressTotal) {
            set({ progress, progressTotal });
        },
        setImportProgress(importProgress, importProgressTotal) {
            set({ importProgress, importProgressTotal });
        },
        setErrors(errors) {
            set({ errors });
        },
        appendError(error) {
            if (!error) {
                return;
            }
            set((state) => ({
                errors: `${state.errors || ''}${error}${
                    error.endsWith('\n') ? '' : '\n'
                }`
            }));
        },
        setRows(rows) {
            set({ rows });
        },
        addRow(row) {
            if (!row?.id) {
                return;
            }
            set((state) => {
                if (state.rows.some((entry) => entry.id === row.id)) {
                    return state;
                }
                return { rows: [...state.rows, row] };
            });
        },
        removeRow(id) {
            set((state) => ({
                rows: state.rows.filter((row) => row.id !== id)
            }));
        },
        clearRows() {
            set({ rows: [] });
        },
        setRemoteGroupName(remoteGroupName) {
            set({ remoteGroupName, localGroupId: '' });
        },
        setLocalGroupId(localGroupId) {
            set({ localGroupId, remoteGroupName: '' });
        },
        reset() {
            set(initialState);
        }
    })
);
