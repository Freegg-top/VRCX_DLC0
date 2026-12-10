import { resolveActingUserId } from '@/services/actingIdentityService';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';

/**
 * 动作身份（聚焦账号）的响应式读取。
 *
 * `resolveActingUserId()` 是命令式的（现读三个 store + 会话态镜像），
 * 页面必须订阅它依赖的 store 才能在「聚焦切换 / 会话轮换 / 总开关与账号数变化」
 * 时重新求值：否则已经打开的页面会继续显示上一个账号的行。
 *
 * 订阅值本身不直接参与计算 —— 它们的唯一作用是让 store 变化触发重渲染，
 * 重渲染时再由 `resolveActingUserId()` 现算，返回值始终与 store 一致。
 *
 * 未聚焦 / 聚焦的就是会话账号 / 单账号 / 总开关关 → `undefined`（主会话，零回归）。
 */
export function useActingUserId(): string | undefined {
    useAccountScopeStore((state) => state.focusedUserId);
    useMultiAccountStore((state) => state.enabled);
    useAccountRegistryStore((state) => state.accounts.length);
    useRuntimeSessionStateStore((state) => state);
    return resolveActingUserId();
}
