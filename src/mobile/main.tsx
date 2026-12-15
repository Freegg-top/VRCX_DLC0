// 必须是第一行：老版安卓 WebView 的运行时接口补齐（`Object.hasOwn` / `.at` 等），
// 要早于任何其它模块的初始化。
import './polyfills';
import { createElement, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import '@/mobile/styles/mobile.css';
import { installErrorLogging } from '@/services/errorLogService';

import { loadMobileInterfacePreferences } from './components/settings/interface/interfacePreferencesController';
import { setupMobileI18n } from './i18n';
import { MobileApp } from './MobileApp';
import { bindMobilePlatform } from './platform';
import { initializeMobileThemes } from './runtime/mobileThemesController';
import { followSystemTheme } from './theme';

/**
 * 移动端入口。
 *
 * 与桌面 `src/main.ts` 的差异：
 * - 不引入桌面布局模块（标题栏 / 侧栏 / 底栏 / 缩放手柄 / 托盘快捷键）；
 * - 窗口 / 托盘 / 深链注册收敛到 `src/mobile/platform.ts`，手机端是空实现；
 * - 主题只跟随系统，不跑桌面 themeService（窗口主题、缩放、打包字体）；
 * - i18n 复用桌面实例，挂移动端自己的 `mobile` 命名空间，中文优先。
 */
async function bootstrap() {
    installErrorLogging();
    followSystemTheme();
    bindMobilePlatform();
    await setupMobileI18n();
    // 「界面与显示」里的机器级偏好（减少特效 / 无障碍状态指示器 / 时间格式 / ISO 日期）
    // 启动就要应用，否则要等用户第一次打开设置页才对全应用生效。不抛错、无宿主时静默。
    void loadMobileInterfacePreferences();
    // 已保存的主题（明暗 / 强调色 / 社区主题 CSS）同样要在启动时落到 DOM。
    // 必须排在 `followSystemTheme()` 之后：应用器靠「后注册同一个 prefers-color-scheme 监听」
    // 保证显式浅 / 深色不被系统跟随覆盖。
    void initializeMobileThemes();

    // 构建期常量（`vite.mobile.config.mts` 的 `define`）。用 `typeof` 守卫：任何没带
    // 这条 define 的配置（临时预览配置、第三方打包器）都不会在这里 ReferenceError。
    if (
        typeof __VRCX_0_MOBILE_PREVIEW_MOCK__ !== 'undefined' &&
        __VRCX_0_MOBILE_PREVIEW_MOCK__
    ) {
        // 仅本地视觉自检用的假数据；正式包不构建这段代码。
        const { installMobilePreviewMock } =
            await import('./preview/mockRuntime');
        installMobilePreviewMock();
    }

    const rootElement = document.getElementById('root');
    if (!rootElement) {
        throw new Error('Missing #root mount node');
    }

    createRoot(rootElement).render(
        createElement(StrictMode, null, createElement(MobileApp))
    );
}

bootstrap().catch((error: unknown) => {
    console.error(error);
});
