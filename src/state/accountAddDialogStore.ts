import { create } from 'zustand';

/**
 * 「添加账号」对话框的全局开关。
 *
 * 对话框是 shell 级模态（不跳路由），因此开关放在全局 store：
 * 侧栏账号区的 [+] 与设置页账号卡共用同一个入口。
 */

/** 预填目标：凭据过期 / 已下线账号的「重新登录」场景。 */
export type AccountAddDialogPrefill = {
    /** 目标账号 id（仅用于标识，登录流程本身不需要它）。 */
    userId: string;
    /** 展示名（顶部「正在刷新 {name} 的凭据」文案用）。 */
    displayName: string;
    /** 登录用户名：预填进用户名输入框并锁定。 */
    username: string;
};

type AccountAddDialogState = {
    open: boolean;
    /**
     * 预填的「重新登录」账号；常规打开（[+]）时为 null。
     * 预填场景下用户名锁定、顶部文案改为「正在刷新凭据」，
     * 登录成功即凭据刷新 + 即时温备同步 + 通道按「在线」开关自动恢复。
     */
    prefill: AccountAddDialogPrefill | null;
    /** 刚添加成功的账号：账号区据此播放一次 120ms 淡入。 */
    recentlyAddedUserId: string | null;
    setOpen(open: boolean): void;
    /** 预填打开：loginAccount（重新登录）专用入口。 */
    openPrefilled(account: AccountAddDialogPrefill): void;
    markAccountAdded(userId: string): void;
    clearRecentlyAdded(): void;
};

export const useAccountAddDialogStore = create<AccountAddDialogState>(
    (set) => ({
        open: false,
        prefill: null,
        recentlyAddedUserId: null,
        setOpen(open) {
            // 常规打开一律视为全新表单（清掉可能残留的预填）；关闭顺带清预填。
            set(
                open
                    ? { open: true, prefill: null }
                    : { open: false, prefill: null }
            );
        },
        openPrefilled(account) {
            set({ open: true, prefill: account });
        },
        markAccountAdded(userId) {
            set({ recentlyAddedUserId: userId });
        },
        clearRecentlyAdded() {
            set({ recentlyAddedUserId: null });
        }
    })
);
