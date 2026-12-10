import { isMultiAccountUiVisible } from '@/shared/accounts/multiAccountMode';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';

/**
 * 「多账号模式」总开关的原始值（不含账号数判定）。
 *
 * 水合由 `useAccounts()` 统一负责（shell 常驻水合点 + 侧栏账号区），
 * 这里只读 store 镜像，不触发 IO。
 */
export function useMultiAccountEnabled(): boolean {
    return useMultiAccountStore((state) => state.enabled);
}

/**
 * 多账号 UI 是否可见：总开关开 + 账号数 ≥ 2。
 *
 * 账号区多账号形态 / 聚合侧栏头 / Feed 来源列 / 好友纹章 / 聚焦能力
 * 全部统一挂这一个判定，单账号与总开关关时全应用退回单账号样式。
 */
export function useMultiAccountUi(): boolean {
    const enabled = useMultiAccountEnabled();
    const accountCount = useAccountRegistryStore(
        (state) => state.accounts.length
    );
    return isMultiAccountUiVisible(enabled, accountCount);
}

/**
 * 命令式判定（快捷键等非 React 场景）。
 *
 * 读两个 store 的当前值；总开关由已挂载的账号区水合。
 */
export function isMultiAccountUiActive(): boolean {
    return isMultiAccountUiVisible(
        useMultiAccountStore.getState().enabled,
        useAccountRegistryStore.getState().accounts.length
    );
}
