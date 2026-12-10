import { create } from 'zustand';

/**
 * 每账号「在线」开关（独立实时通道）的渲染镜像。
 *
 * 真值在 Rust 侧配置（configs `accountRealtime_<userId>`，默认关），
 * 读写都在 services/accountRealtimeService；这里只保留 UI 需要的映射，
 * 让「设置页账号卡开关」与「标题栏头像右键菜单」两个入口共用同一份状态：
 * 任一处切换后，另一处立即跟随，不必等重新挂载。
 */
type AccountRealtimeState = {
    /** userId → 开关值；未读过 Rust 配置的账号不在表里（UI 按默认关处理）。 */
    enabledByUserId: Record<string, boolean>;
    setEnabled(userId: string, enabled: boolean): void;
    resetAccountRealtime(): void;
};

export const useAccountRealtimeStore = create<AccountRealtimeState>((set) => ({
    enabledByUserId: {},
    setEnabled(userId, enabled) {
        const normalized = userId.trim();
        if (!normalized) {
            return;
        }
        set((state) => {
            if (state.enabledByUserId[normalized] === enabled) {
                return state;
            }
            return {
                enabledByUserId: {
                    ...state.enabledByUserId,
                    [normalized]: enabled
                }
            };
        });
    },
    resetAccountRealtime() {
        set({ enabledByUserId: {} });
    }
}));
