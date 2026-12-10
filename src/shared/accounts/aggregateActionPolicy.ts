/**
 * 聚合态的「账号绑定动作」策略（纯函数，无 store、无 IO）。
 *
 * 用户定案（2026-12-10）：
 * - 聚合模式 = 纯只读聚合视图：不提供任何必须绑定账号身份的操作
 *   （邀请 / 戳一戳 / 删好友 / 屏蔽 / 关注 / 收藏 ……），
 *   因为聚合态下「以哪个账号的身份执行」没有答案 —— 过去这些动作悄悄
 *   落到内部会话账号上（隐藏特权），现在必须显式禁用；
 * - 聚焦某账号 = 那个账号的完整 VRCX：全部功能以该账号身份可用；
 * - 单账号用户（多账号 UI 不可见）：一切照旧，零变化。
 *
 * 判定只依赖两个输入：多账号 UI 是否可见、当前是否聚焦。
 * 读 store 的命令式 / hook 形态放在 state/aggregateActionPolicy.ts ——
 * shared 不得依赖上层模块（.oxlintrc.json 的 no-restricted-imports 边界）。
 */

/** 聚合态锁定提示的 i18n 键（11 个 locale 都要有）。 */
export const AGGREGATE_ACTIONS_LOCKED_I18N_KEY =
    'accounts.aggregate.actions_locked';

function normalizeUserId(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

/**
 * 账号绑定动作当前是否可用。
 *
 * - 多账号 UI 不可见（总开关关 / 账号数 < 2）：`true`，单账号用户零改动；
 * - 多账号 UI 可见且未聚焦（聚合态）：`false`，入口必须禁用并给出提示；
 * - 聚焦任意账号：`true`，动作以聚焦账号身份执行（actingUserId 链保持不变）。
 */
export function canUseAccountBoundActions({
    multiAccountUi,
    focusedUserId
}: {
    multiAccountUi: boolean;
    focusedUserId: string | null | undefined;
}): boolean {
    if (!multiAccountUi) {
        return true;
    }
    return Boolean(normalizeUserId(focusedUserId));
}

/**
 * 动作被锁定的唯一原因（供 UI 决定是否显示提示）。
 *
 * 聚合态锁定 → `'aggregate'`；其余（聚焦 / 单账号）→ `null`。
 * 目前只有一种锁定原因，但返回枚举而不是 boolean：
 * 将来若出现「聚焦账号离线不可操作」等新原因，入口无需改签名。
 */
export type AccountBoundActionLockReason = 'aggregate' | null;

export function resolveAccountBoundActionLockReason({
    multiAccountUi,
    focusedUserId
}: {
    multiAccountUi: boolean;
    focusedUserId: string | null | undefined;
}): AccountBoundActionLockReason {
    return canUseAccountBoundActions({ multiAccountUi, focusedUserId })
        ? null
        : 'aggregate';
}
