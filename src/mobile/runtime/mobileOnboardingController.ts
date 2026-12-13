import { commands } from '../bindings';
import { useMobileOnboardingStore } from '../state/mobileOnboardingStore';
import { isMobileHostAvailable } from './mobileHost';

/**
 * 手机端新手向导的控制器：已读标记读写 + 首次自动弹出的调度。
 *
 * 口径照桌面 `features/onboarding`（`onboardingSeen.ts` + `useOnboardingAutoOpen.ts`），
 * 只有两处是手机端必须改的：
 *
 * - **配置键带移动端前缀**：桌面是 `onboarding_dlcx_guide_seen`，手机端是
 *   `mobile_onboarding_dlcx_guide_seen`（落库键 `config:vrcx_mobile_onboarding_dlcx_guide_seen`），
 *   两套已读标记互不干扰 —— 电脑上看过向导，不会让手机少弹一次，反之亦然。
 * - **不碰 `configRepository`**：它 import 的是桌面 bindings（移动端 import 边界禁止），
 *   这里改用移动端命令面里的 `app__config_list_values` / `app__config_set_values`，
 *   键归一与桌面同口径（`VRCX_xxx` / 裸键 → `config:vrcx_xxx`，全小写）。
 *
 * 自动弹出刻意不打断用户（与桌面逐条一致）：
 * - 主界面没就绪（未登录 / 后端快照未水合 / 停在登录页）不弹；
 * - 已经有别的对话框开着 → 退避重试几次，仍然忙就本次会话放弃（**不记「已看过」**，
 *   下次启动还会再试）；
 * - 应用在后台（`document.hidden`）→ 等回到前台再弹；
 * - 看过一次之后永不再自动弹；「重播向导」不受影响。
 */

/** 「已看过向导」配置键（带移动端前缀，与桌面已读键不冲突）。 */
export const MOBILE_ONBOARDING_SEEN_CONFIG_KEY =
    'mobile_onboarding_dlcx_guide_seen';

/** 落库键归一：与 `configRepository` / `mobileDlcxController` 同一口径。 */
function toConfigDbKey(key: string): string {
    const trimmed = key.trim();
    if (trimmed.startsWith('config:')) {
        return `config:${trimmed.slice(7).toLowerCase()}`;
    }
    const stripped = trimmed.startsWith('VRCX_') ? trimmed.slice(5) : trimmed;
    return `config:vrcx_${stripped.toLowerCase()}`;
}

/** 已读标记在 configs 表里的真实键。 */
export const MOBILE_ONBOARDING_SEEN_DB_KEY = toConfigDbKey(
    MOBILE_ONBOARDING_SEEN_CONFIG_KEY
);

/** 主界面就绪后到自动弹出的延迟。 */
export const MOBILE_ONBOARDING_AUTO_OPEN_DELAY_MS = 2500;
/** 有别的对话框开着时的退避间隔。 */
export const MOBILE_ONBOARDING_AUTO_OPEN_BUSY_RETRY_MS = 5000;
/** 退避重试上限：超过就本次会话不再打扰。 */
export const MOBILE_ONBOARDING_AUTO_OPEN_MAX_BUSY_RETRIES = 3;

/**
 * 手机端所有浮层（底部面板 / 账号抽屉 / 图片查看器）都是 `role="dialog"`；
 * 向导自己那一个带 `data-mobile-onboarding`，不算「用户在忙」。
 */
const MOBILE_OVERLAY_SELECTOR = '[role="dialog"]:not([data-mobile-onboarding])';

/** 当前是否有别的对话框开着（用户在忙）。 */
export function isMobileOverlayBusy(): boolean {
    if (typeof document === 'undefined') {
        return false;
    }
    return Boolean(document.querySelector(MOBILE_OVERLAY_SELECTOR));
}

/**
 * 读「已看过向导」。
 *
 * 宿主不可用（浏览器预览）或命令失败时**抛错**：调用方按「本次不弹、也不记已读」
 * 处理，与桌面 `isOnboardingGuideSeen().catch(() => settle())` 同一口径。
 */
export async function isMobileOnboardingGuideSeen(): Promise<boolean> {
    if (!isMobileHostAvailable()) {
        throw new Error('mobile host unavailable');
    }
    const rows = await commands.appConfigListValues();
    const row = (rows ?? []).find(
        (entry) => String(entry.key) === MOBILE_ONBOARDING_SEEN_DB_KEY
    );
    return row ? String(row.value) === 'true' : false;
}

/** 记「已看过向导」；宿主不可用时静默跳过（预览环境不落库）。 */
export async function markMobileOnboardingGuideSeen(): Promise<void> {
    if (!isMobileHostAvailable()) {
        return;
    }
    await commands.appConfigSetValues([
        { key: MOBILE_ONBOARDING_SEEN_DB_KEY, value: 'true' }
    ]);
}

/**
 * 首次自动弹出的调度（一次调用 = 一轮尝试）。
 *
 * 返回清理函数：调用方（`useMobileOnboardingAutoOpen`）在卸载 / 就绪状态变化时调用。
 * 一旦尘埃落定（弹出了 / 看过 / 放弃 / 读失败）就调 `onSettled`，调用方据此
 * 不再重开新一轮 —— 对应桌面 hook 里的 `settledRef`。
 */
export function startMobileOnboardingAutoOpen({
    ready,
    delayMs = MOBILE_ONBOARDING_AUTO_OPEN_DELAY_MS,
    onSettled
}: {
    ready: boolean;
    delayMs?: number;
    onSettled?: () => void;
}): () => void {
    if (!ready) {
        return () => undefined;
    }

    let cancelled = false;
    let settled = false;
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
        if (settled) {
            return;
        }
        settled = true;
        clearTimer();
        detachVisibility();
        onSettled?.();
    }

    function onVisibility() {
        if (cancelled || settled || document.hidden) {
            return;
        }
        detachVisibility();
        attempt();
    }

    function attempt() {
        if (cancelled || settled) {
            return;
        }
        // 用户自己先打开了向导（重播）→ 不再重复弹。
        if (useMobileOnboardingStore.getState().open) {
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
        if (isMobileOverlayBusy()) {
            if (attempts >= MOBILE_ONBOARDING_AUTO_OPEN_MAX_BUSY_RETRIES) {
                settle();
                return;
            }
            attempts += 1;
            timer = setTimeout(
                attempt,
                MOBILE_ONBOARDING_AUTO_OPEN_BUSY_RETRY_MS
            );
            return;
        }
        settle();
        useMobileOnboardingStore.getState().openGuide();
    }

    void isMobileOnboardingGuideSeen()
        .then((seen) => {
            if (cancelled || settled) {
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
}
