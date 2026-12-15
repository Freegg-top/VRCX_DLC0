/**
 * 移动端平台适配层。
 *
 * 桌面入口会注册一堆「窗口 / 托盘 / 缩放 / 深链 / 桌面通知」相关的宿主能力，
 * 这些在安卓上全部不成立（没有多窗口、没有托盘、没有系统菜单、没有窗口缩放手柄）。
 * 移动入口**不得**直接 import `src/components/layout/**` 或 `src/platform/tauri/webview`，
 * 所有与宿主窗口相关的调用都收敛在本文件里，并且默认是空实现：
 *
 * - 窗口外观 / 缩放 / 置顶 / 拖拽：不做（安卓由系统窗口与手势接管）；
 * - 托盘 / 任务栏角标 / 桌面通知激活：不做（安卓走系统通知渠道，后续波次再接）；
 * - 深链注册：不做（安卓的 intent 由 Tauri 侧处理，后续波次再接）。
 *
 * 这里只保留移动端真正需要的宿主能力：打开外部链接（设备登录的验证链接等）。
 */

import { commands } from './bindings';

const ANDROID_UA_PATTERN = /Android/i;

/** 当前是否跑在 Tauri 宿主里（本地浏览器预览时为 false，用于降级提示）。 */
export function hasTauriHost(): boolean {
    return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);
}

/** 当前是否安卓 WebView（仅用于提示文案与埋点，不参与功能分支）。 */
export function isAndroidWebView(): boolean {
    return (
        typeof navigator !== 'undefined' &&
        ANDROID_UA_PATTERN.test(navigator.userAgent || '')
    );
}

/** 移动端构建的编译目标（`vite.mobile.config.mts` 的 `chrome100`）。 */
export const MOBILE_WEBVIEW_TARGET_MAJOR = 100;

/**
 * 从 UA 里读 Chromium 主版本（纯函数）。
 *
 * 安卓 System WebView 的 UA 形如 `… Chrome/92.0.4515.159 Mobile Safari/537.36 …`。
 * 读不到返回 `null`（不猜）。
 */
export function parseChromiumMajorVersion(userAgent: string): number | null {
    const match = /Chrom(?:e|ium)\/(\d+)\./.exec(userAgent || '');
    if (!match) {
        return null;
    }
    const major = Number.parseInt(match[1], 10);
    return Number.isFinite(major) && major > 0 ? major : null;
}

/**
 * 当前 WebView 的 Chromium 主版本（读不到返回 `null`）。
 *
 * 低于编译目标时界面只给一条提示：老内核缺 `Object.hasOwn`（93+）、
 * `Array.prototype.at`（92+）这类运行时接口（`polyfills.ts` 已补齐常用的），
 * 更新「Android System WebView」才是根治。
 */
export function getWebViewMajorVersion(): number | null {
    if (typeof navigator === 'undefined') {
        return null;
    }
    return parseChromiumMajorVersion(navigator.userAgent || '');
}

function openInBrowserTab(url: string): void {
    if (typeof window === 'undefined') {
        return;
    }
    const opened = window.open(url, '_blank', 'noopener,noreferrer');
    if (!opened) {
        // WebView 拦截了 window.open 时，退回当前页跳转（用户仍可手动返回）。
        window.location.assign(url);
    }
}

/**
 * 用系统浏览器打开链接。
 *
 * 走 Rust 的移动专属命令 `appOpenLinkMobile`（安卓上由 `Intent.ACTION_VIEW` 接管，
 * 实现见 `src-tauri/src/mobile/open_link.rs`）；命令失败或不在宿主里时退回 WebView 自身打开。
 */
export async function openExternalLink(url: string): Promise<void> {
    const target = url.trim();
    if (!target) {
        return;
    }
    try {
        await commands.appOpenLinkMobile(target);
        return;
    } catch (error) {
        console.warn('[mobile-platform] appOpenLinkMobile failed:', error);
    }
    openInBrowserTab(target);
}

/**
 * 桌面窗口外观注册位。
 *
 * 桌面入口在这里注册自绘标题栏拖拽、窗口缩放手柄、主题同步、缩放快捷键等。
 * 手机端没有这些概念，因此是一个显式的空实现：保留调用点是为了让「平台差异」
 * 在代码里看得见，而不是散落在各个页面里偷偷判断 `isMobile`。
 */
export function registerWindowChrome(): () => void {
    return () => undefined;
}

/** 桌面托盘 / 任务栏角标 / 桌面通知激活注册位：手机端为空实现。 */
export function registerDesktopShellIntegrations(): () => void {
    return () => undefined;
}

/** 桌面深链注册位：安卓的 intent 处理由 Tauri 侧负责，前端暂不注册。 */
export function registerDeepLinkHandlers(): () => void {
    return () => undefined;
}

/**
 * 一次性注册全部移动端「不需要」的桌面宿主能力。
 * 返回统一的清理函数，语义上与桌面 `bindRuntimeEvents()` 的返回值一致。
 */
export function bindMobilePlatform(): () => void {
    const cleanups = [
        registerWindowChrome(),
        registerDesktopShellIntegrations(),
        registerDeepLinkHandlers()
    ];
    return () => {
        for (const cleanup of cleanups) {
            cleanup();
        }
    };
}
