import {
    normalizeAccountScopeUserId,
    resolveAccountScopeMode,
    resolveAccountScopeModeFromOwnerIds,
    type AccountScopeMode
} from '@/shared/accounts/accountScopePolicy';
import type { AccountRecord } from '@/shared/accounts/identity';

/**
 * 分析类页面的「数据范围」（多账号并行在线·第二波）。
 *
 * 后端正在给一批读命令加可选的 `ownerUserIds`：
 * - `None` / 空列表 = 旧的单活跃账号行为 —— 单账号用户必须逐字节走这条老路；
 * - 聚焦 = 只查该账号自己的分表；
 * - 聚合 = 合并列表内各账号的数据。
 *
 * 这里只放纯函数（无 store、无 IO），便于单测；
 * 读 store 的命令式与 hook 形态放在 state/ownerDataScope.ts ——
 * shared 不得依赖上层模块（.oxlintrc.json 的 no-restricted-imports 边界）。
 *
 * **三态（聚焦 / 聚合 / 单账号）的判定同源于 accountScopePolicy.ts**，
 * 这里只负责把三态物化成后端要的 `ownerUserIds` 形态。
 */

/**
 * 数据范围。
 *
 * `null` = 不传参数（旧的单账号路径）；非空数组 = 要查询的账号 userId 列表。
 */
export type OwnerDataScope = string[] | null;

/**
 * 解析数据范围。
 *
 * 三态判定走 accountScopePolicy（与 feed / 通知 / 玩家管理同源），这里只做物化：
 *
 * - `single`（多账号 UI 不可见：总开关关 / 账号数 < 2）：`null`，单账号用户零改动；
 * - `focused`：`[focusedUserId]`（聚焦的就是活跃账号时也照传，
 *   否则「聚焦」会退回合流、把其它账号的数据混进来）；
 * - `aggregate`：注册表顺序的全部账号 userId（去重、去空白）。
 *
 * 聚合态列表为空时（注册表尚未水合，理论上不会发生——多账号 UI 要求账号数 ≥ 2）
 * 退回 `null`：后端把空列表与 None 同样处理，但前端不传参数更接近旧路径。
 */
export function resolveOwnerDataScope({
    multiAccountUi,
    focusedUserId,
    accounts
}: {
    multiAccountUi: boolean;
    focusedUserId: string | null;
    accounts: readonly Pick<AccountRecord, 'userId'>[];
}): OwnerDataScope {
    const mode = resolveAccountScopeMode({ multiAccountUi, focusedUserId });
    if (mode === 'single') {
        return null;
    }
    if (mode === 'focused') {
        return [normalizeAccountScopeUserId(focusedUserId)];
    }

    const ownerUserIds: string[] = [];
    for (const account of accounts) {
        const userId = normalizeAccountScopeUserId(account?.userId);
        if (userId && !ownerUserIds.includes(userId)) {
            ownerUserIds.push(userId);
        }
    }
    return ownerUserIds.length ? ownerUserIds : null;
}

/** 范围的稳定字符串键：effect 依赖 / react-query key 用（内容不变则键不变）。 */
export function ownerDataScopeKey(scope: OwnerDataScope): string {
    return scope ? scope.join('\u0000') : '';
}

/**
 * 范围三态，供页面文案区分（与 accountScopePolicy 的三态同一类型）。
 *
 * - `single`：多账号 UI 不可见（不传参数）;
 * - `focused`：只查一个账号;
 * - `aggregate`：合并多个账号（多账号 UI 要求账号数 ≥ 2，聚合列表必然 ≥ 2）。
 */
export type OwnerScopeKind = AccountScopeMode;

export function resolveOwnerScopeKind(scope: OwnerDataScope): OwnerScopeKind {
    return resolveAccountScopeModeFromOwnerIds(scope);
}

/**
 * 命令调用的范围注入层：把范围作为「末尾位置参数」追加到 bindings 命令上。
 *
 * 前提：后端把 `ownerUserIds` 加成了命令的**末尾位置参数**（bindings 里形如
 * `(days, ownerUserIds: OwnerId[] | null)`）。泛型上把它从 `Args` 中剥离开——
 * 调用方只传原有参数，这里负责追加范围。
 *
 * `null` 时显式传 `null`：Rust 侧 `Option<Vec<OwnerId>>` 把 null/缺省都视为
 * None（= 当前活跃会话），与不传参完全等价。
 */
export type ScopedCommand<Args extends unknown[], Result> = (
    ...args: [...Args, ownerUserIds: string[] | null]
) => Promise<Result>;

export function callWithOwnerScope<Args extends unknown[], Result>(
    command: ScopedCommand<Args, Result>,
    scope: OwnerDataScope,
    ...args: Args
): Promise<Result> {
    return command(...args, scope ?? null);
}

/**
 * 过渡调用：给「后端正在加 `ownerUserIds`、bindings 还没重生成」的命令用。
 *
 * **实现与 callWithOwnerScope 完全相同**（末尾追加 `scope ?? null`）——早期版本
 * 曾是「null 时不追加实参」，bindings 重生成后签名要求显式传参，改为始终追加，
 * 语义等价（Rust 侧 `Option<Vec<OwnerId>>` 把 null 与缺省都视为 None）。
 *
 * 唯一的差别是**类型**：命令签名还没带末位 `ownerUserIds` 时，`Args` 会被推成
 * `[]`，调用点需要自己 `as ScopedCommand<...>` 断言一次；bindings 重生成后
 * 断言可删。运行期无影响——当前生成的绑定包装会忽略多余实参。
 */
export function callWithOptionalOwnerScope<Args extends unknown[], Result>(
    command: ScopedCommand<Args, Result>,
    scope: OwnerDataScope,
    ...args: Args
): Promise<Result> {
    // 与 callWithOwnerScope 相同语义：显式 null = Rust None（当前活跃会话）。
    return command(...args, scope ?? null);
}
