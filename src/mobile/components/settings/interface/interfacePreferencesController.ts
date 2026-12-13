import { useShellStore } from '@/state/shellStore';

import { commands } from '../../../bindings';
import {
    describeMobileCommandError,
    isMobileHostAvailable
} from '../../../runtime/mobileHost';
import {
    buildInterfacePreferenceWriteEntry,
    readInterfacePreferences,
    type MobileInterfacePreferenceKey,
    type MobileInterfacePreferences
} from './interfacePreferencesModel';
import { useMobileInterfacePreferencesStore } from './interfacePreferencesStore';

/**
 * 设置页「界面与显示」控制器：读写配置 + 把偏好落到手机端真正生效的地方。
 *
 * 命令（移动端命令面 `bindings.mobile.ts` 里都有）：
 * - 读：`app__config_list_values`（configs 表全量行）；
 * - 写：`app__config_set_values`（单条写入，互不覆盖）。
 *
 * 生效方式（桌面 `preferencesCore` / `preferenceGenericSetters` 的同一套口径）：
 * - 减少特效 → `<html class="reduce-effects">`（`src/styles/globals.css` 的规则，
 *   手机端样式入口内联了同一份 CSS，所以动画 / 过渡 / 背景模糊一起关掉）；
 * - 无障碍版状态指示器 → `<html class="accessible-status-indicators">`
 *   （状态圆点除了颜色再套形状蒙版；手机端头像圆点用的就是
 *   `user-status-indicator joinme|askme|busy` 这套类名）；
 * - 时间格式 / ISO 日期 → 共享 `useShellStore` 的 `dateHour12` / `dateIsoFormat`
 *   （手机端各列表页的时间都走 `@/lib/dateTime`，它读的就是这两个值）。
 *
 * 失败口径：写失败回滚**该项**（界面与副作用一起回滚）并在镜像里留一条
 * `saveError`，不让界面停在「看起来改成功了」。
 */

/** `<html>` 上的两个开关类名（与桌面 `preferencesCore` 一致）。 */
const REDUCED_EFFECTS_CLASS = 'reduce-effects';
const ACCESSIBLE_STATUS_CLASS = 'accessible-status-indicators';

/** 把一份完整偏好落到界面 / 共享镜像上（读配置后与每次改动后各调一次）。 */
export function applyMobileInterfacePreferenceEffects(
    preferences: MobileInterfacePreferences
): void {
    if (typeof document !== 'undefined') {
        const root = document.documentElement;
        root.classList.toggle(
            REDUCED_EFFECTS_CLASS,
            preferences.reducedMotionAndBlur
        );
        root.classList.toggle(
            ACCESSIBLE_STATUS_CLASS,
            preferences.accessibleStatusIndicators
        );
    }

    // `dateCulture` 由界面语言决定（`src/mobile/i18n`），这里只带过去、不覆盖。
    const shell = useShellStore.getState();
    shell.setDatePreferences({
        dateCulture: shell.dateCulture,
        dateIsoFormat: preferences.dtIsoFormat,
        dateHour12: preferences.dtHour12
    });
}

let loadRequestId = 0;

/**
 * 读配置并让界面立即反映。
 *
 * 主会话可在启动引导里调一次（`src/mobile/main.tsx` 的 `bootstrap()`，见报告），
 * 否则这四项要等用户第一次打开设置页才对全应用生效。
 */
export async function loadMobileInterfacePreferences(): Promise<void> {
    const requestId = ++loadRequestId;
    const store = useMobileInterfacePreferencesStore.getState();

    if (!isMobileHostAvailable()) {
        store.setHostUnavailable();
        return;
    }

    store.setLoading();
    try {
        const rows = await commands.appConfigListValues();
        if (requestId !== loadRequestId) {
            // 迟到的结果直接丢弃（连点重试 / StrictMode 双跑）。
            return;
        }
        const preferences = readInterfacePreferences(rows);
        applyMobileInterfacePreferenceEffects(preferences);
        useMobileInterfacePreferencesStore
            .getState()
            .setPreferences(preferences);
    } catch (error) {
        if (requestId !== loadRequestId) {
            return;
        }
        useMobileInterfacePreferencesStore
            .getState()
            .setLoadError(describeMobileCommandError(error));
    }
}

/**
 * 改一项偏好：先乐观更新（界面 + 副作用立即反映），写失败回滚该项并留提示。
 *
 * 不抛错——失败信息进镜像的 `saveError`，由区块渲染成「本地化文案 + 可展开详情」。
 */
export async function saveMobileInterfacePreference(
    key: MobileInterfacePreferenceKey,
    value: boolean
): Promise<void> {
    const store = useMobileInterfacePreferencesStore.getState();
    const previousValue = store.preferences[key];
    if (previousValue === value) {
        return;
    }

    const optimistic = { ...store.preferences, [key]: value };
    store.setSaveError(null);
    store.setPreferences(optimistic);
    store.setSaving(key, true);
    applyMobileInterfacePreferenceEffects(optimistic);

    try {
        await commands.appConfigSetValues([
            buildInterfacePreferenceWriteEntry(key, value)
        ]);
        useMobileInterfacePreferencesStore.getState().setSaving(key, false);
    } catch (error) {
        // 只回滚这一项：别的项可能已经写成功了，不能被一起带回旧值。
        const current = useMobileInterfacePreferencesStore.getState();
        const rolledBack = { ...current.preferences, [key]: previousValue };
        current.setPreferences(rolledBack);
        applyMobileInterfacePreferenceEffects(rolledBack);
        current.setSaving(key, false);
        current.setSaveError({
            key,
            detail: describeMobileCommandError(error)
        });
    }
}
