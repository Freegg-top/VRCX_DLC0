// 首次自动弹出: 只在「主界面加载完成 + 已登录」之后延迟一小段时间弹一次。
//
// 刻意不打断用户:
// - 主界面没就绪 (后端快照未水合 / 未登录) 不弹;
// - 已经有别的对话框开着 → 退避重试几次, 仍然忙就本次会话放弃 (不记「已看过」,
//   下次启动还会再试);
// - 窗口在后台 (document.hidden) → 等窗口回到前台再弹;
// - 看过一次 (onboarding_dlcx_guide_seen) 之后永不再自动弹, 重播按钮不受影响。

import { useEffect, useRef } from 'react';

import { useRuntimeStore } from '@/state/runtimeStore';

import { isOnboardingGuideSeen } from './onboardingSeen';
import { useOnboardingStore } from './onboardingStore';

/** 主界面就绪后到自动弹出的延迟。 */
export const ONBOARDING_AUTO_OPEN_DELAY_MS = 2500;
/** 有别的对话框开着时的退避间隔。 */
export const ONBOARDING_AUTO_OPEN_BUSY_RETRY_MS = 5000;
/** 退避重试上限: 超过就本次会话不再打扰。 */
export const ONBOARDING_AUTO_OPEN_MAX_BUSY_RETRIES = 3;

/** 与 UserHoverCard 同一套判定: 只要有模态内容挂在 DOM 上就算「用户在忙」。 */
const OVERLAY_CONTENT_SELECTOR =
    '[data-slot="dialog-content"],[data-slot="alert-dialog-content"],[data-slot="sheet-content"]';

export function isOverlayBusy(): boolean {
    if (typeof document === 'undefined') {
        return false;
    }
    return Boolean(document.querySelector(OVERLAY_CONTENT_SELECTOR));
}

/** 主界面是否已经可用: 后端运行时快照已水合且当前有登录账号。 */
export function useOnboardingMainUiReady(): boolean {
    return useRuntimeStore(
        (state) =>
            state.shell.backendRuntimeSnapshotHydrated &&
            Boolean(state.auth.currentUserId)
    );
}

export function useOnboardingAutoOpen({
    delayMs = ONBOARDING_AUTO_OPEN_DELAY_MS
}: { delayMs?: number } = {}): void {
    const ready = useOnboardingMainUiReady();
    const settledRef = useRef(false);

    useEffect(() => {
        if (!ready || settledRef.current) {
            return undefined;
        }

        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let attempts = 0;
        let waitingForVisible = false;

        function clearTimer() {
            if (timer !== undefined) {
                clearTimeout(timer);
                timer = undefined;
            }
        }

        function detachVisibility() {
            if (waitingForVisible) {
                waitingForVisible = false;
                document.removeEventListener('visibilitychange', onVisibility);
            }
        }

        function settle() {
            settledRef.current = true;
            clearTimer();
            detachVisibility();
        }

        function onVisibility() {
            if (cancelled || settledRef.current || document.hidden) {
                return;
            }
            detachVisibility();
            attempt();
        }

        function attempt() {
            if (cancelled || settledRef.current) {
                return;
            }
            // 用户自己先打开了向导 (重播) → 不再重复弹。
            if (useOnboardingStore.getState().open) {
                settle();
                return;
            }
            if (document.hidden) {
                if (!waitingForVisible) {
                    waitingForVisible = true;
                    document.addEventListener('visibilitychange', onVisibility);
                }
                return;
            }
            if (isOverlayBusy()) {
                if (attempts >= ONBOARDING_AUTO_OPEN_MAX_BUSY_RETRIES) {
                    settle();
                    return;
                }
                attempts += 1;
                timer = setTimeout(attempt, ONBOARDING_AUTO_OPEN_BUSY_RETRY_MS);
                return;
            }
            settle();
            useOnboardingStore.getState().openGuide();
        }

        void isOnboardingGuideSeen()
            .then((seen) => {
                if (cancelled || settledRef.current) {
                    return;
                }
                if (seen) {
                    settle();
                    return;
                }
                timer = setTimeout(attempt, delayMs);
            })
            .catch(() => {
                settle();
            });

        return () => {
            cancelled = true;
            clearTimer();
            detachVisibility();
        };
    }, [ready, delayMs]);
}
