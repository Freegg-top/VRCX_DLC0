import { useTranslation } from 'react-i18next';

import { isMultiAccountUiVisible } from '@/shared/accounts/multiAccountMode';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import {
    ACTING_UNSUPPORTED_WRITE_LOCKED_I18N_KEY,
    isActingUnsupportedWriteLockedFrom
} from '@/state/favoriteStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import { useRuntimeStore } from '@/state/runtimeStore';

export type ActingUnsupportedWriteLock = {
    /** 锁定：聚焦账号 ≠ 会话账号，且后端写命令还没接 acting。 */
    locked: boolean;
    /** 锁定提示文案（未锁定时为空串）。 */
    lockHint: string;
};

/**
 * 批量 / 导入写命令的「聚焦账号」安全锁（**临时**，后端 acting 到位后解除）。
 *
 * 后端 `remove_favorites_selection` / transfer / `appFavoriteImportStart` 还没接
 * `actingUserId`：聚焦非活跃账号时它们会静默写到**会话账号**。在 acting 到位之前，
 * 这三个写操作一律禁用并提示 —— UI 禁用是可见性，服务层
 * （`isActingUnsupportedWriteLocked()`）再拦一道才是红线。
 *
 * 与 `useAccountBoundActionLock`（聚合态只读）分工：那个锁聚合态，这个锁「聚焦到
 * 别的账号」。两者互不覆盖。
 */
export function useActingUnsupportedWriteLock(): ActingUnsupportedWriteLock {
    const { t } = useTranslation();
    const focusedUserId = useAccountScopeStore((state) => state.focusedUserId);
    const multiAccountEnabled = useMultiAccountStore((state) => state.enabled);
    const accountCount = useAccountRegistryStore(
        (state) => state.accounts.length
    );
    const sessionActiveUserId = useRuntimeSessionStateStore(
        (state) => state.activeAccountUserId
    );
    const sessionHydrated = useRuntimeSessionStateStore(
        (state) => state.hydrated
    );
    const sessionSource = useRuntimeSessionStateStore((state) => state.source);
    const authUserId = useRuntimeStore((state) => state.auth.currentUserId);
    // 会话账号：后端会话镜像已水合就用镜像（会话轮换），否则回落运行时登录态 ——
    // 与 runtimeSessionStateStore / useFavoritesRuntime 的读取规则一致。
    const sessionUserId =
        sessionHydrated && sessionSource === 'command'
            ? sessionActiveUserId
            : authUserId;
    const locked = isActingUnsupportedWriteLockedFrom({
        focusedUserId,
        multiAccountUi: isMultiAccountUiVisible(
            multiAccountEnabled,
            accountCount
        ),
        sessionUserId
    });

    return {
        locked,
        lockHint: locked ? t(ACTING_UNSUPPORTED_WRITE_LOCKED_I18N_KEY) : ''
    };
}
