// 首次自动弹出：只在「主界面就绪（已登录 + 后端快照已水合 + 不在登录页）」之后
// 延迟一小段时间弹一次。调度本身在 `runtime/mobileOnboardingController.ts`
// （定时器 / 退避 / 前后台等待都是纯逻辑，方便测试）；这里只负责把「就绪」变成
// 响应式布尔值，并保证一次挂载期间尘埃落定后不再重开新一轮（对应桌面 hook 的
// `settledRef`）。

import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router';

import { useRuntimeStore } from '@/state/runtimeStore';
import { useSessionStore } from '@/state/sessionStore';

import {
    MOBILE_ONBOARDING_AUTO_OPEN_DELAY_MS,
    startMobileOnboardingAutoOpen
} from '../../runtime/mobileOnboardingController';

/**
 * 主界面是否已经可用。
 *
 * - 已登录（会话门卫放行）且后端运行时快照已水合、当前有会话账号；
 * - 停在登录页时不弹：「添加账号」模式下已登录用户也会停在登录页，
 *   在那上面盖一层向导只会挡住正在进行的登录。
 */
export function useMobileOnboardingReady(): boolean {
    const isLoggedIn = useSessionStore((state) => state.isLoggedIn);
    const runtimeReady = useRuntimeStore(
        (state) =>
            state.shell.backendRuntimeSnapshotHydrated &&
            Boolean(state.auth.currentUserId)
    );
    const pathname = useLocation().pathname;
    return isLoggedIn && runtimeReady && pathname !== '/login';
}

export function useMobileOnboardingAutoOpen({
    delayMs = MOBILE_ONBOARDING_AUTO_OPEN_DELAY_MS
}: { delayMs?: number } = {}): void {
    const ready = useMobileOnboardingReady();
    const settledRef = useRef(false);

    useEffect(() => {
        if (!ready || settledRef.current) {
            return undefined;
        }
        return startMobileOnboardingAutoOpen({
            ready,
            delayMs,
            onSettled: () => {
                settledRef.current = true;
            }
        });
    }, [ready, delayMs]);
}
