import { useShallow } from 'zustand/react/shallow';

import { resolveAccountScopeModeFromOwnerIds } from '@/shared/accounts/accountScopePolicy';
import { getOwnerDataScope, useOwnerDataScope } from '@/state/ownerDataScope';
import {
    resolveActiveAccountUserId,
    useRuntimeSessionStateStore
} from '@/state/runtimeSessionStateStore';
import { useRuntimeStore } from '@/state/runtimeStore';

/**
 * 玩家管理页的「视角账号」。
 *
 * - 聚焦态 → 聚焦账号（远端快照以它的身份拉、删除以它的身份执行）；
 * - 单账号 → 会话账号；
 * - 聚合态整页被 `AccountBoundPageGate` 挡住（拉黑 / 静音名单是单账号数据，
 *   必须跟随账号），页面主体的 hooks 不会跑。
 */
export type ModerationAccountScope = {
    /** 刷新 / 兜底本地列表的 owner 账号。 */
    viewUserId: string;
};

/**
 * 纯函数：范围 + 会话账号 → 视角账号（hook 与命令式守卫共用同一口径）。
 *
 * 三态判定走 accountScopePolicy（与 feed / 通知 / ownerDataScope 同源）：
 * 只有 `focused`（范围恰好一个 owner id）才跟随聚焦账号，其余一律用会话账号。
 */
export function resolveModerationViewUserId(
    ownerScope: readonly string[] | null,
    sessionUserId: string
): string {
    if (resolveAccountScopeModeFromOwnerIds(ownerScope) !== 'focused') {
        return sessionUserId;
    }
    return normalizeUserId(ownerScope?.[0]) || sessionUserId;
}

function normalizeUserId(value: string | null | undefined): string {
    return value?.trim() ?? '';
}

/**
 * 会话账号（与 `resolveActingUserId()` 同一口径）：
 * 后端会话态镜像已水合 → 用镜像；否则回落 `runtimeStore.auth`。
 */
export function useSessionAccountUserId(): string {
    const authUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const sessionState = useRuntimeSessionStateStore(
        useShallow((state) => ({
            activeAccountUserId: state.activeAccountUserId,
            hydrated: state.hydrated,
            source: state.source
        }))
    );
    return normalizeUserId(
        sessionState.hydrated && sessionState.source === 'command'
            ? sessionState.activeAccountUserId
            : authUserId
    );
}

export function useModerationAccountScope(): ModerationAccountScope {
    const ownerScope = useOwnerDataScope();
    const sessionUserId = useSessionAccountUserId();
    return {
        viewUserId: resolveModerationViewUserId(ownerScope, sessionUserId)
    };
}

/** 命令式读取当前视角账号（动作前后的归属校验用）。 */
export function readModerationViewUserId(): string {
    return resolveModerationViewUserId(
        getOwnerDataScope(),
        normalizeUserId(resolveActiveAccountUserId())
    );
}
