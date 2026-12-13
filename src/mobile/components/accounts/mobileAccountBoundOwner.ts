import { useRuntimeStore } from '@/state/runtimeStore';

import { useMobileAccountScopeStore } from '../../state/mobileAccountScopeStore';
import {
    normalizeScopeUserId,
    resolveMobileAccountScopeMode,
    type MobileAccountScopeMode
} from './mobileAccountScopeModel';

/**
 * 账号绑定页面的「取数账号」（纯函数 + 一份命令式读取）。
 *
 * 桌面把这些页面包在 `AccountBoundPageGate` 里：聚合态整页不可用，聚焦后只看
 * **聚焦账号**自己的数据。手机端外壳（`MobileShell` + `mobileAccountBoundRoutes.ts`）
 * 按同一口径在聚合态把页面锁住；这里负责把「聚焦账号」物化成各命令要的参数，
 * 口径照桌面（`resolveOwnerDataScope` / `actingIdentityService`）：
 *
 * - `single`（多账号 UI 不可见）：`ownerUserIds = null`（不传 = 当前活跃会话，
 *   单账号用户逐字节走老路径）；`actingUserId = null`（主会话）。
 * - `focused`：`ownerUserIds = [聚焦账号]` —— 桌面在聚焦态**总是**显式传聚焦账号
 *   （即使聚焦的就是活跃账号），否则「聚焦」会退回合流。`actingUserId` 只在聚焦的是
 *   **其他**账号时给出（聚焦活跃账号自己 = 主会话原路径）。
 * - `aggregate`：没有「以哪个账号取数」的默认答案 —— 页面整页锁定，控制器据此
 *   **不发任何命令**（`locked`），绝不悄悄回退到当前会话账号。
 *
 * 与移动端三个列表页 `mobileQueryScope` 的唯一差异：那里「聚焦活跃账号自己」刻意不传
 * `ownerUserIds`（列表页的收敛），这里照桌面分析页的口径显式传。
 *
 * 第 3 波的 `components/friendworlds/accountBoundScope.ts` 是这份实现的原址，现在只是
 * 转发导出；新增的账号绑定页面（内容页：探索实例 / 世界 / 收藏 / 模型 / 商城 / 物品栏）
 * 一律从这里 import。
 */
export type MobileAccountBoundOwner = {
    mode: MobileAccountScopeMode;
    /** 取数归属账号；聚合态 / 未登录为空串（控制器据此不发命令）。 */
    ownerUserId: string;
    /** 本机观察数据的账号范围；`null` = 当前活跃会话。 */
    ownerUserIds: string[] | null;
    /** 远端动作身份；`null` = 主会话。 */
    actingUserId: string | null;
    /** 聚合态：页面整页不可用（外壳已拦下，这里只是兜底）。 */
    locked: boolean;
};

export type ResolveMobileAccountBoundOwnerInput = {
    mode: MobileAccountScopeMode;
    focusedUserId: string | null | undefined;
    activeUserId: string | null | undefined;
};

export function resolveMobileAccountBoundOwner({
    mode,
    focusedUserId,
    activeUserId
}: ResolveMobileAccountBoundOwnerInput): MobileAccountBoundOwner {
    const active = normalizeScopeUserId(activeUserId);

    if (mode === 'aggregate') {
        return {
            mode,
            ownerUserId: '',
            ownerUserIds: null,
            actingUserId: null,
            locked: true
        };
    }

    if (mode === 'single') {
        // 多账号 UI 不可见时聚焦字段一律忽略（store 里可能还留着上次的值）。
        return {
            mode,
            ownerUserId: active,
            ownerUserIds: null,
            actingUserId: null,
            locked: false
        };
    }

    const focused = normalizeScopeUserId(focusedUserId);
    const ownerUserId = focused || active;
    return {
        mode,
        ownerUserId,
        ownerUserIds: ownerUserId ? [ownerUserId] : null,
        actingUserId: focused && focused !== active ? focused : null,
        locked: false
    };
}

/**
 * 命令式读取（控制器用）：从账号范围 store + 会话镜像物化当前取数账号。
 *
 * 活跃账号优先取范围 store 里 `isCurrent` 的那一行（与好友的世界页控制器同一口径），
 * 范围 store 还没水合时回落到会话账号。页面 hook 需要响应式版本时，用
 * `useMobileAccountScopeMode()` 拿到 `mode / focusedUserId / activeUserId` 再调
 * `resolveMobileAccountBoundOwner`（同一份纯函数）。
 */
export function readMobileAccountBoundOwner(): MobileAccountBoundOwner {
    const scope = useMobileAccountScopeStore.getState();
    const auth = useRuntimeStore.getState().auth;
    const activeUserId =
        scope.accounts.find((account) => account.isCurrent)?.userId ??
        normalizeScopeUserId(
            auth.currentUserId || auth.currentUserSnapshot?.id
        );
    return resolveMobileAccountBoundOwner({
        mode: resolveMobileAccountScopeMode({
            multiAccountEnabled: scope.multiAccountEnabled,
            accountCount: scope.accounts.length,
            focusedUserId: scope.focusedUserId
        }),
        focusedUserId: scope.focusedUserId,
        activeUserId
    });
}
