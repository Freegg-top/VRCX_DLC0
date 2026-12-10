import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';

import { resolveActingUserId } from '@/services/actingIdentityService';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import { useRuntimeStore } from '@/state/runtimeStore';

/**
 * 资料卡的动作身份（多账号）。
 *
 * 返回值与 `resolveActingUserId()` 完全同口径：
 * - 聚焦非活跃账号 → 那个账号的 userId；
 * - 聚合态 / 聚焦会话账号自己 / 单账号 → `''`（主会话路径，不得带 actingUserId）。
 *
 * 判定只有 `actingIdentityService` 一个来源；这里只负责订阅它读取的全部输入
 * （聚焦账号、多账号总开关、注册表账号数、运行时会话态镜像、auth 兜底），
 * 让聚焦切换 / 会话轮换后组件重渲染并重新取值 —— 资料卡的页签门控、请求上下文
 * 与重置键都必须跟着这个值走，否则切聚焦后会继续显示上一个账号的结果。
 */
export function useUserDialogActingIdentity(): string {
    const focusedUserId = useAccountScopeStore((state) => state.focusedUserId);
    const multiAccountEnabled = useMultiAccountStore((state) => state.enabled);
    const accountCount = useAccountRegistryStore(
        (state) => state.accounts.length
    );
    const sessionState = useRuntimeSessionStateStore(
        useShallow((state) => ({
            activeAccountUserId: state.activeAccountUserId,
            hydrated: state.hydrated,
            source: state.source
        }))
    );
    const authUserId = useRuntimeStore((state) => state.auth.currentUserId);

    return useMemo(() => {
        // 订阅值只负责「这些 store 变了就重算」，判定口径仍以
        // resolveActingUserId() 为唯一来源（不在这里复制一份逻辑）。
        void accountCount;
        void authUserId;
        void focusedUserId;
        void multiAccountEnabled;
        void sessionState;
        return resolveActingUserId() ?? '';
    }, [
        accountCount,
        authUserId,
        focusedUserId,
        multiAccountEnabled,
        sessionState
    ]);
}
