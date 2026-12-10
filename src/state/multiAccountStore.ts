import { create } from 'zustand';

/**
 * 「多账号模式」总开关的同步渲染镜像。
 *
 * 读写（IPC / 本地配置）都在 services/multiAccountSettingsService，
 * 这里只保留渲染需要的两个字段；默认开，保持现有行为零回归。
 */
type MultiAccountState = {
    /** 总开关；默认开（未水合前按开处理）。 */
    enabled: boolean;
    /** 是否已从配置读到真实值。 */
    hydrated: boolean;
    setEnabled(enabled: boolean): void;
    setHydrated(hydrated: boolean): void;
    resetMultiAccountSettings(): void;
};

const INITIAL_STATE = {
    enabled: true,
    hydrated: false
};

export const useMultiAccountStore = create<MultiAccountState>((set) => ({
    ...INITIAL_STATE,
    setEnabled(enabled) {
        set({ enabled });
    },
    setHydrated(hydrated) {
        set({ hydrated });
    },
    resetMultiAccountSettings() {
        set(INITIAL_STATE);
    }
}));
