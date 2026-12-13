import {
    isFocusedActiveAccount,
    type MobileAccountScopeMode
} from './mobileAccountScopeModel';

/**
 * 账号绑定页面（需要确定账号才能用）的判定（纯函数）。
 *
 * 用户铁律：**聚合 = 纯只读 + 需要确定账号的页面整页禁用**；**聚焦 = 该账号完整的
 * VRCX**。
 *
 * 两类锁定口径（与桌面 `AccountBoundPageGate` / 移动端第 2 波的锁定态对齐）：
 * - [`MOBILE_AGGREGATE_LOCKED_ROUTE_PATHS`]：**只在聚合态锁定**。聚焦任何账号都可用
 *   —— 这些页面已经按聚焦账号取数（owner 范围 / acting 账号），与桌面
 *   `useAccountBoundActionsLocked`（只有聚合态锁）同一口径；
 * - [`MOBILE_ACCOUNT_BOUND_ROUTE_PATHS`]：聚合态**和**「聚焦非活跃账号」都锁定。
 *   页面还没接上 owner 范围，聚焦副号会显示错账号的数据，只能先锁住。
 *
 * 第 2 波起动态 / 通知 / 搜索三页已经接入 owner 范围（聚合按全部账号合并、
 * 聚焦副号只看该账号），好友资料页也已经能按行 owner 取数，所以都不在这两个清单里。
 * 第 3 波通知历史页也接上了 owner 范围（聚合合并、聚焦只看该账号、行上动作按行
 * owner 执行），「还没接 owner 范围」那一类**目前为空**：所有移动端页面在聚焦任何
 * 账号时都可用，只有聚合态会整页锁定。
 *
 * 锁定时外壳**不渲染页面**（页面主体的 hooks 全部不跑），改渲染锁定态 + 账号快捷
 * 选择 —— 与桌面 `AccountBoundPageGate` 同一分工。
 */

/** 聚合态 + 聚焦非活跃账号都锁定（页面还没接 owner 范围）。 */
export const MOBILE_ACCOUNT_BOUND_ROUTE_PATHS = [] as const;

/**
 * 只在聚合态锁定（页面已按聚焦账号取数）。
 *
 * 与桌面一致：拉黑与举报 / 好友的世界 / 好友分组 / 我的群组 / 群组管理 / 共同好友
 * 都包在 `AccountBoundPageGate` 里（聚合态整页不可用，聚焦后显示该账号的数据）。
 *
 * 第 4 波的内容页同理（桌面同样包在 `AccountBoundPageGate` 里，控制器用
 * `readMobileAccountBoundOwner()` 按聚焦账号取数，聚合态不发命令）：
 * 探索实例 / 世界详情 / 房间详情 / 收藏（含导入）/ 商城 / 我的模型 / 好友模型 / 物品栏。
 */
export const MOBILE_AGGREGATE_LOCKED_ROUTE_PATHS = [
    '/moderation',
    '/friend-worlds',
    '/friend-groups',
    '/groups',
    '/groups/:groupId',
    '/mutual-friends',
    '/explore-instances',
    '/worlds/:worldId',
    '/instance',
    '/favorites',
    '/favorites/import',
    '/store',
    '/avatars',
    '/friend-avatars',
    '/inventory',
    // 第 5 波：桌面同样包在 `AccountBoundPageGate` 里。
    '/friend-network',
    '/cloud-lookup'
] as const;

/** 页面被锁定的原因（供锁定态决定文案）。 */
export type MobileAccountBoundLockReason = 'aggregate' | 'focused-secondary';

function includesPath(
    paths: readonly string[],
    path: string | null | undefined
): boolean {
    return paths.includes((path ?? '') as string);
}

export function isMobileAccountBoundRoutePath(
    path: string | null | undefined
): boolean {
    return includesPath(MOBILE_ACCOUNT_BOUND_ROUTE_PATHS, path);
}

export function isMobileAggregateLockedRoutePath(
    path: string | null | undefined
): boolean {
    return includesPath(MOBILE_AGGREGATE_LOCKED_ROUTE_PATHS, path);
}

export function resolveMobileAccountBoundLock({
    routePath,
    mode,
    focusedUserId,
    activeUserId
}: {
    routePath: string | null | undefined;
    mode: MobileAccountScopeMode;
    focusedUserId: string | null | undefined;
    activeUserId: string | null | undefined;
}): MobileAccountBoundLockReason | null {
    const accountBound = isMobileAccountBoundRoutePath(routePath);
    const aggregateLocked = isMobileAggregateLockedRoutePath(routePath);
    if (!accountBound && !aggregateLocked) {
        return null;
    }
    if (mode === 'aggregate') {
        return 'aggregate';
    }
    if (mode === 'focused' && accountBound) {
        // 只在「还没接 owner 范围」的页面上锁：聚焦非活跃账号会显示错账号的数据。
        return isFocusedActiveAccount({ focusedUserId, activeUserId })
            ? null
            : 'focused-secondary';
    }
    return null;
}
