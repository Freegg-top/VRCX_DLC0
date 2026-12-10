/**
 * 账号范围三态的**唯一真源**（纯函数，无 store、无 IO）。
 *
 * 「聚焦 / 聚合 / 单账号」过去由四个调用方各自判定（ownerDataScope、feed、
 * 通知、玩家管理），口径不一致已经出过事故：通知页在「聚焦的就是活跃账号」
 * 时落进聚合分支，把全部账号的通知都显示了出来。这里把三态判定收敛成一张
 * **显式策略表** + 两个纯函数：
 *
 * - `resolveAccountScopeMode`（原始事实 → 三态）：调用方自己读 store 后传事实；
 * - `resolveAccountScopeModeFromOwnerIds`（已物化的范围列表 → 三态）：与
 *   `resolveOwnerDataScope` 的物化规则互逆，给只拿到范围数组的调用方用。
 *
 * 各页面**只保留自己的差异化细节**（feed 聚合只查有数据的账号、通知聚合额外
 * 保证活跃账号参与……），三态判定一律走这里 —— 口径必须同源。
 *
 * 读 store 的命令式 / hook 形态留在 state 层：shared 不得依赖上层模块
 * （.oxlintrc.json 的 no-restricted-imports 边界）。
 */

/**
 * 账号范围三态。
 *
 * - `single`：多账号 UI 不可见（总开关关 / 账号数 < 2）—— 旧的单活跃账号路径；
 * - `focused`：多账号 UI 可见且已聚焦某个账号 —— 只看该账号
 *   （**聚焦的就是活跃账号也属于聚焦**，绝不能退化成聚合）；
 * - `aggregate`：多账号 UI 可见且未聚焦 —— 合并全部账号。
 */
export type AccountScopeMode = 'single' | 'focused' | 'aggregate';

/** 归一化后的判定事实。 */
export type AccountScopeFacts = {
    /** 多账号 UI 是否可见（总开关开 + 账号数 ≥ 2）。 */
    multiAccountUi: boolean;
    /** 聚焦账号（未聚焦 = 空串）。 */
    focusedUserId: string;
};

/**
 * 策略表的一行。
 *
 * 表按顺序匹配、命中第一条即为当前三态；最后一行是兜底。
 * `matches` 与 `matchesOwnerIds` 是同一行的两种输入形态（原始事实 / 已物化范围），
 * 必须保持互逆 —— 改其中一边时另一边要一起改。
 */
export type AccountScopeRule = {
    mode: AccountScopeMode;
    /** 命中条件（给人看的说明，不是判定逻辑）。 */
    when: string;
    matches(facts: AccountScopeFacts): boolean;
    matchesOwnerIds(ownerUserIds: readonly string[] | null): boolean;
};

/** 三态策略表（唯一真源）。 */
export const ACCOUNT_SCOPE_POLICY: readonly AccountScopeRule[] = [
    {
        mode: 'single',
        when: '多账号 UI 不可见（总开关关 / 账号数 < 2）：不传范围，走旧的单活跃账号路径',
        matches: (facts) => !facts.multiAccountUi,
        // 物化形态：null / 空列表（注册表尚未水合时 resolveOwnerDataScope 退回 null）。
        matchesOwnerIds: (ownerUserIds) => !ownerUserIds?.length
    },
    {
        mode: 'focused',
        when: '多账号 UI 可见且已聚焦某个账号（聚焦的就是活跃账号也属于聚焦）',
        matches: (facts) => facts.focusedUserId !== '',
        // 物化形态：恰好一个 owner id。
        matchesOwnerIds: (ownerUserIds) => ownerUserIds?.length === 1
    },
    {
        mode: 'aggregate',
        when: '多账号 UI 可见且未聚焦：合并全部账号',
        matches: () => true,
        // 物化形态：两个及以上 owner id（多账号 UI 要求账号数 ≥ 2）。
        matchesOwnerIds: (ownerUserIds) => (ownerUserIds?.length ?? 0) > 1
    }
];

/** 账号 userId 归一化：非字符串 / 空白一律视为空。 */
export function normalizeAccountScopeUserId(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

/**
 * 原始事实 → 三态。
 *
 * 聚焦账号用 `useAccountScopeStore.focusedUserId` 原样传入即可（空白串 = 未聚焦）。
 */
export function resolveAccountScopeMode({
    multiAccountUi,
    focusedUserId
}: {
    multiAccountUi: boolean;
    focusedUserId: string | null | undefined;
}): AccountScopeMode {
    const facts: AccountScopeFacts = {
        multiAccountUi,
        focusedUserId: normalizeAccountScopeUserId(focusedUserId)
    };
    return (
        ACCOUNT_SCOPE_POLICY.find((rule) => rule.matches(facts))?.mode ??
        'aggregate'
    );
}

/**
 * 已物化的范围列表 → 三态（与 `resolveOwnerDataScope` 的物化规则互逆）。
 *
 * - `null` / 空列表 → `single`（不传范围 = 活跃会话）；
 * - 一个 id → `focused`；
 * - 两个及以上 → `aggregate`。
 */
export function resolveAccountScopeModeFromOwnerIds(
    ownerUserIds: readonly string[] | null
): AccountScopeMode {
    return (
        ACCOUNT_SCOPE_POLICY.find((rule) => rule.matchesOwnerIds(ownerUserIds))
            ?.mode ?? 'aggregate'
    );
}
