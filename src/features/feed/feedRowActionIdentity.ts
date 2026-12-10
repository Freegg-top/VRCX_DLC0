import { normalizeFeedId } from '@/components/feed/feedRows';

/**
 * feed 行动作的身份规则（用户定案）。
 *
 * 聚合视图里的行来自不同账号：动作的身份由**数据行**唯一确定（`ownerUserId`），
 * 所以聚合态也允许执行 —— 但必须严格以该行所属账号执行；行 owner 缺失 / 为空时
 * **拒绝执行**，绝不回退到活跃会话账号（那正是「隐藏特权」）。
 * 聚焦态 / 单账号不走这条规则：身份由 actingIdentityService 解析（零回归）。
 */

/**
 * 行 owner 解析不出来时的拒绝文案 / 菜单提示。
 * 与通知回信的同类保护一致，用直白英文，不新增 i18n 键。
 */
export const FEED_ROW_OWNER_UNRESOLVED_MESSAGE =
    'Feed row account could not be resolved; refresh and try again.';

/** 行归属账号（聚合态动作身份的唯一来源）；缺失 / 空白一律收敛为空串。 */
export function resolveFeedRowOwnerUserId(
    target: { ownerUserId?: unknown } | null | undefined
): string {
    return normalizeFeedId(target?.ownerUserId);
}

/**
 * 活跃会话的动作门（当前实例 / 可 Boop）是否适用于这条行。
 *
 * 动作身份不是会话账号时（聚合态的行 owner、聚焦非活跃账号），这些门属于**另一个
 * 账号**，不能替 acting 账号做主 —— 菜单项不据此禁用，由动作侧按 acting 账号自己的
 * 上下文校验（查不到就拒绝并 toast）。
 * 会话账号（聚焦活跃账号 / 单账号）保持原样：门照旧生效，零回归。
 */
export function sessionActionGateApplies({
    aggregateLocked,
    focusedActingUserId
}: {
    aggregateLocked: boolean;
    /** 聚焦态解析出的动作身份（聚焦活跃账号 / 单账号为空串）。 */
    focusedActingUserId: string;
}): boolean {
    return !aggregateLocked && !focusedActingUserId;
}
