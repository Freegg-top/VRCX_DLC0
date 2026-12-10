import { isMultiAccountUiVisible } from '@/shared/accounts/multiAccountMode';
import {
    ownerDataScopeKey,
    resolveOwnerDataScope,
    resolveOwnerScopeKind,
    type OwnerDataScope,
    type OwnerScopeKind
} from '@/shared/accounts/ownerDataScope';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';

/**
 * 数据范围的 store 绑定形态（命令式 + hook）。
 *
 * 纯判定在 shared/accounts/ownerDataScope.ts；这里只负责读三个 store：
 * 多账号总开关、账号注册表、聚焦账号。
 *
 * 仓储层用命令式 `getOwnerDataScope()`（调用时现算，永远拿到最新范围）；
 * 页面用 hook 拿「范围键」放进 effect 依赖 / query key，
 * 聚焦切换或账号增减时自动重查 —— 否则仓储层换了范围、页面却还在显示旧数据。
 */

/** 命令式读取：仓储层在每次调用命令前现算。 */
export function getOwnerDataScope(): OwnerDataScope {
    const accounts = useAccountRegistryStore.getState().accounts;
    return resolveOwnerDataScope({
        multiAccountUi: isMultiAccountUiVisible(
            useMultiAccountStore.getState().enabled,
            accounts.length
        ),
        focusedUserId: useAccountScopeStore.getState().focusedUserId,
        accounts
    });
}

/**
 * 范围数组的引用稳定化。
 *
 * `resolveOwnerDataScope` 每次都新建数组，直接放进 effect 依赖会让 effect
 * 每次渲染都重跑；内容没变就复用上一次引用（state 层不引入 react 的 useMemo）。
 */
let stabilizedKey = '';
let stabilizedScope: OwnerDataScope = null;

function stabilizeScope(scope: OwnerDataScope): OwnerDataScope {
    const key = ownerDataScopeKey(scope);
    if (key !== stabilizedKey) {
        stabilizedKey = key;
        stabilizedScope = scope;
    }
    return stabilizedScope;
}

/** hook 形态：范围变化时返回新数组，内容不变时保持同一引用。 */
export function useOwnerDataScope(): OwnerDataScope {
    const enabled = useMultiAccountStore((state) => state.enabled);
    const accounts = useAccountRegistryStore((state) => state.accounts);
    const focusedUserId = useAccountScopeStore((state) => state.focusedUserId);
    return stabilizeScope(
        resolveOwnerDataScope({
            multiAccountUi: isMultiAccountUiVisible(enabled, accounts.length),
            focusedUserId,
            accounts
        })
    );
}

/** 范围键（字符串，身份稳定）：effect 依赖 / react-query key 用。 */
export function useOwnerDataScopeKey(): string {
    return ownerDataScopeKey(useOwnerDataScope());
}

/** 范围三态：页面标题与空态文案据此区分单账号 / 聚焦 / 聚合。 */
export function useOwnerScopeKind(): OwnerScopeKind {
    return resolveOwnerScopeKind(useOwnerDataScope());
}

/** 聚焦账号的展示名（未聚焦 / 查不到时为空串）。 */
export function useFocusedAccountDisplayName(): string {
    const focusedUserId = useAccountScopeStore((state) => state.focusedUserId);
    return useAccountRegistryStore(
        (state) =>
            (focusedUserId
                ? state.accountsById[focusedUserId]?.displayName
                : ''
            )?.trim() ?? ''
    );
}
