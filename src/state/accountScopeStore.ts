import { create } from 'zustand';

/**
 * 账号视角（聚焦）状态。
 *
 * - `focusedUserId === null`：合流，Feed / 好友等视图显示全部账号数据。
 * - 非空：只看该账号的视角。
 *
 * 刻意不持久化：视角是会话内的临时筛选，重启后回到合流。
 */
type AccountScopeState = {
    focusedUserId: string | null;
    setFocusedUserId(userId: string | null): void;
    toggleFocus(userId: string): void;
    restoreMergedView(): void;
};

function normalizeUserId(userId: string | null | undefined) {
    const trimmed = typeof userId === 'string' ? userId.trim() : '';
    return trimmed || null;
}

export const useAccountScopeStore = create<AccountScopeState>((set, get) => ({
    focusedUserId: null,
    setFocusedUserId(userId) {
        set({ focusedUserId: normalizeUserId(userId) });
    },
    toggleFocus(userId) {
        const normalized = normalizeUserId(userId);
        if (!normalized) {
            return;
        }
        set({
            focusedUserId:
                get().focusedUserId === normalized ? null : normalized
        });
    },
    restoreMergedView() {
        set({ focusedUserId: null });
    }
}));

/** 聚焦到指定账号（供快捷键与侧栏账号区共用）。 */
export function focusAccountScope(userId: string) {
    useAccountScopeStore.getState().setFocusedUserId(userId);
}

/** 恢复合流视图。 */
export function restoreMergedAccountScope() {
    useAccountScopeStore.getState().restoreMergedView();
}
