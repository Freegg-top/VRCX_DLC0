import {
    canUseAccountBoundActions,
    resolveAccountBoundActionLockReason,
    type AccountBoundActionLockReason
} from '@/shared/accounts/aggregateActionPolicy';
import { isMultiAccountUiVisible } from '@/shared/accounts/multiAccountMode';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';

/**
 * 账号绑定动作策略的 store 绑定形态（命令式 + hook）。
 *
 * 纯判定在 shared/accounts/aggregateActionPolicy.ts；这里只负责读三个 store：
 * 多账号总开关、账号注册表、聚焦账号。
 *
 * 入口（菜单项 / 按钮）用 hook 拿「是否锁定」，动作服务层用命令式
 * `isAccountBoundActionsLocked()` 在真正发命令前再拦一道 ——
 * UI 禁用是可见性规则，服务层拦截才是「聚合态绝不以内部会话账号执行」的红线。
 */

/** 命令式读取：动作服务层在发命令前现算。 */
export function isAccountBoundActionsLocked(): boolean {
    return !canUseAccountBoundActions({
        multiAccountUi: isMultiAccountUiVisible(
            useMultiAccountStore.getState().enabled,
            useAccountRegistryStore.getState().accounts.length
        ),
        focusedUserId: useAccountScopeStore.getState().focusedUserId
    });
}

/** hook 形态：聚合态锁定（多账号 UI 可见且未聚焦）。 */
export function useAccountBoundActionsLocked(): boolean {
    const enabled = useMultiAccountStore((state) => state.enabled);
    const accountCount = useAccountRegistryStore(
        (state) => state.accounts.length
    );
    const focusedUserId = useAccountScopeStore((state) => state.focusedUserId);
    return !canUseAccountBoundActions({
        multiAccountUi: isMultiAccountUiVisible(enabled, accountCount),
        focusedUserId
    });
}

/** hook 形态：锁定原因（当前只有聚合态；未锁定为 null）。 */
export function useAccountBoundActionLockReason(): AccountBoundActionLockReason {
    const enabled = useMultiAccountStore((state) => state.enabled);
    const accountCount = useAccountRegistryStore(
        (state) => state.accounts.length
    );
    const focusedUserId = useAccountScopeStore((state) => state.focusedUserId);
    return resolveAccountBoundActionLockReason({
        multiAccountUi: isMultiAccountUiVisible(enabled, accountCount),
        focusedUserId
    });
}
