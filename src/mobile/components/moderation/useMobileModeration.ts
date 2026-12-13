import { useEffect, useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';

import type { RemoteModerationRow } from '../../bindings';
import {
    loadMobileModeration,
    removeMobileModeration,
    type MobileModerationRemoveOutcome
} from '../../runtime/mobileModerationController';
import { useMobileAccountScopeStore } from '../../state/mobileAccountScopeStore';
import {
    useMobileModerationStore,
    type MobileModerationNotice,
    type MobileModerationStatus
} from '../../state/mobileModerationStore';
import { useMobileAccountScope } from '../accounts/useMobileAccountScope';
import {
    resolveMobileModerationScope,
    type MobileModerationScopeReason
} from './moderationModel';

export type MobileModerationView = {
    status: MobileModerationStatus;
    scopeReason: MobileModerationScopeReason | null;
    rows: RemoteModerationRow[];
    errorDetail: string | null;
    staleDetail: string | null;
    refreshing: boolean;
    pendingKeys: string[];
    notice: MobileModerationNotice | null;
    /** 当前视角账号的显示名（操作面板的「以谁的身份执行」）。 */
    accountLabel: string;
    reload: () => Promise<void>;
    remove: (
        row: RemoteModerationRow
    ) => Promise<MobileModerationRemoveOutcome>;
};

/**
 * 拉黑与举报页的取数与行操作。
 *
 * - 名单按**聚焦账号**取（聚焦账号可能不是当前会话账号）；聚焦切换 / 账号范围
 *   水合完成都会重新取一次；
 * - 行操作以行所属账号的身份执行（控制器里再校验一遍 owner，owner 缺失就拒绝）。
 */
export function useMobileModeration(): MobileModerationView {
    const scope = useMobileAccountScope();
    const scopeHydrated = useMobileAccountScopeStore((state) => state.hydrated);
    const viewUserId = resolveMobileModerationScope({
        mode: scope.mode,
        focusedUserId: scope.focusedUserId,
        activeUserId: scope.activeUserId
    }).viewUserId;
    const state = useMobileModerationStore(
        useShallow((store) => ({
            status: store.status,
            scopeReason: store.scopeReason,
            rows: store.rows,
            errorDetail: store.errorDetail,
            staleDetail: store.staleDetail,
            refreshing: store.refreshing,
            pendingKeys: store.pendingKeys,
            notice: store.notice
        }))
    );

    // 账号范围还没水合完（多账号？聚焦了谁？）时先不取数：否则会先按会话账号
    // 拉一次，再切成聚焦账号。
    useEffect(() => {
        if (!scopeHydrated) {
            return;
        }
        void loadMobileModeration();
    }, [scope.mode, scopeHydrated, viewUserId]);

    const accountLabel = useMemo(() => {
        const account = viewUserId
            ? scope.accounts.find((entry) => entry.userId === viewUserId)
            : null;
        return account?.displayName?.trim() ?? '';
    }, [scope.accounts, viewUserId]);

    return {
        ...state,
        accountLabel,
        reload: loadMobileModeration,
        remove: removeMobileModeration
    };
}
