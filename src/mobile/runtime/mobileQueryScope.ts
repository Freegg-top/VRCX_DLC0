import { useRuntimeStore } from '@/state/runtimeStore';

import {
    resolveMobileAccountScopeMode,
    type MobileAccountScopeMode
} from '../components/accounts/mobileAccountScopeModel';
import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';

/**
 * 移动端三个列表页（动态 / 通知 / 搜索）的**账号查询范围**。
 *
 * 口径与桌面同源，不自创：
 * - 三态判定走 `shared/accounts/accountScopePolicy`（single / focused / aggregate）；
 * - 物化成 `ownerUserIds` 的规则照桌面 `shared/accounts/ownerDataScope`：
 *   `single` → 不传（单账号用户零回归）；`focused` → `[focused]`；
 *   `aggregate` → 全部账号；
 * - 动态页额外照桌面 `resolveFeedAccountScope`：聚合态只把「有数据的账号」
 *   放进范围，并始终保证当前账号参与（实时行有归属）。
 *
 * 手机端的一处刻意收敛：**范围里只有当前会话账号时不传 `ownerUserIds`** ——
 * 「聚焦活跃账号自己」与单账号走同一条主会话路径（桌面 `actingIdentityService`
 * 的同一口径），payload 与今天逐字节一致。
 */
export type MobileQueryScope = {
    mode: MobileAccountScopeMode;
    /**
     * `null` = 不传 `ownerUserIds`（后端走当前会话的单账号路径）；
     * 非空数组 = 跨账号范围（整页翻页期间必须保持不变）。
     */
    ownerUserIds: string[] | null;
    /** 当前会话账号（查询命令的 `userId` 仍然用它）。 */
    activeUserId: string;
    /** 聚焦账号；合流 / 单账号为 null。 */
    focusedUserId: string | null;
    /** 范围内的账号（未读合计 / 行账号标识用）。 */
    ownerAccountIds: string[];
};

export type ResolveMobileQueryScopeInput = {
    multiAccountEnabled: boolean;
    accounts: readonly Pick<MobileScopeAccount, 'userId' | 'feedCount'>[];
    focusedUserId: string | null | undefined;
    activeUserId: string | null | undefined;
    /** 动态页口径：聚合态只把「有数据」的账号放进范围。 */
    onlyAccountsWithData?: boolean;
};

function normalize(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

function singleScope(
    mode: MobileAccountScopeMode,
    activeUserId: string,
    focusedUserId: string | null
): MobileQueryScope {
    return {
        mode,
        ownerUserIds: null,
        activeUserId,
        focusedUserId,
        ownerAccountIds: activeUserId ? [activeUserId] : []
    };
}

/** 事实 → 查询范围（纯函数，无 store、无 IO）。 */
export function resolveMobileQueryScope({
    multiAccountEnabled,
    accounts,
    focusedUserId,
    activeUserId,
    onlyAccountsWithData = false
}: ResolveMobileQueryScopeInput): MobileQueryScope {
    const active = normalize(activeUserId);
    const focused = normalize(focusedUserId);
    const mode = resolveMobileAccountScopeMode({
        multiAccountEnabled,
        accountCount: accounts.length,
        focusedUserId
    });

    if (mode === 'single') {
        return singleScope('single', active, null);
    }

    if (mode === 'focused') {
        // 聚焦的就是活跃账号自己：走主会话原路径，不传 ownerUserIds。
        if (!focused || focused === active) {
            return singleScope('focused', active, focused || null);
        }
        return {
            mode,
            ownerUserIds: [focused],
            activeUserId: active,
            focusedUserId: focused,
            ownerAccountIds: [focused]
        };
    }

    const ownerAccountIds: string[] = [];
    const push = (userId: string) => {
        if (userId && !ownerAccountIds.includes(userId)) {
            ownerAccountIds.push(userId);
        }
    };
    for (const account of accounts) {
        if (
            onlyAccountsWithData &&
            !(account.feedCount === null || account.feedCount > 0)
        ) {
            continue;
        }
        push(normalize(account.userId));
    }
    // 当前账号始终参与（保证实时行有归属）；全部账号都没数据时等价于单账号。
    push(active);

    if (ownerAccountIds.length <= 1) {
        return singleScope('aggregate', active, null);
    }
    return {
        mode,
        ownerUserIds: ownerAccountIds,
        activeUserId: active,
        focusedUserId: null,
        ownerAccountIds
    };
}

/** 范围的稳定字符串键：翻页期间范围变了就要重取首屏（游标不能跨范围复用）。 */
export function mobileQueryScopeKey(scope: MobileQueryScope): string {
    return scope.ownerUserIds ? scope.ownerUserIds.join('\u0000') : '';
}

/** 读 store 的命令式形态（控制器用）。 */
export function readMobileQueryScope(
    options: { onlyAccountsWithData?: boolean } = {}
): MobileQueryScope {
    const state = useMobileAccountScopeStore.getState();
    const auth = useRuntimeStore.getState().auth;
    return resolveMobileQueryScope({
        multiAccountEnabled: state.multiAccountEnabled,
        accounts: state.accounts,
        focusedUserId: state.focusedUserId,
        activeUserId: normalize(
            auth.currentUserId || auth.currentUserSnapshot?.id
        ),
        onlyAccountsWithData: options.onlyAccountsWithData
    });
}
