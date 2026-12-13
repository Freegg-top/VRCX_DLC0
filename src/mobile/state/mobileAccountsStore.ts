import { create } from 'zustand';

import type { AccountSyncStatus } from '../bindings';
import type { MobileAccountSyncMode } from './mobileAccountSyncMode';

/**
 * 设置页「多账号」区块的镜像。
 *
 * 只管账号列表与每个账号的同步档位（三档见 `mobileAccountSyncMode`）；聚合 / 聚焦
 * 视图由标题栏的账号按钮负责，这里不引入任何聚合语义。
 */
export type MobileAccountRow = {
    userId: string;
    displayName: string;
    username: string;
    iconUrl: string;
    isCurrent: boolean;
    friendCount: number | null;
    feedCount: number | null;
    unreadNotificationCount: number | null;
    lastSyncedAt: string | null;
    syncStatus: AccountSyncStatus | null;
    /** 该账号的同步档位（`accountRealtime_<userId>` 的三种落库状态）。 */
    syncMode: MobileAccountSyncMode;
};

type MobileAccountsState = {
    status: 'idle' | 'loading' | 'ready' | 'error';
    error: string | null;
    multiAccountEnabled: boolean;
    rows: MobileAccountRow[];
    setLoading: () => void;
    setError: (error: string) => void;
    setData: (data: {
        multiAccountEnabled: boolean;
        rows: MobileAccountRow[];
    }) => void;
    setMultiAccountEnabled: (enabled: boolean) => void;
    setSyncMode: (userId: string, mode: MobileAccountSyncMode) => void;
};

export const useMobileAccountsStore = create<MobileAccountsState>((set) => ({
    status: 'idle',
    error: null,
    multiAccountEnabled: true,
    rows: [],
    setLoading() {
        set({ status: 'loading', error: null });
    },
    setError(error) {
        set({ status: 'error', error });
    },
    setData({ multiAccountEnabled, rows }) {
        set({ status: 'ready', error: null, multiAccountEnabled, rows });
    },
    setMultiAccountEnabled(multiAccountEnabled) {
        set({ multiAccountEnabled });
    },
    setSyncMode(userId, mode) {
        set((state) => ({
            rows: state.rows.map((row) =>
                row.userId === userId ? { ...row, syncMode: mode } : row
            )
        }));
    }
}));
