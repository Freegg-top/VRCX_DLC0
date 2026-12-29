import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router';

import { AccountRegistryHydrator } from '@/components/accounts/AccountRegistryHydrator';
import {
    NoAccountsWelcome,
    useHasNoSavedAccounts
} from '@/components/accounts/NoAccountsWelcome';
import { SidePanel } from '@/components/sidebar/SidePanel';
import {
    STORAGE_KEYS,
    readStoredText,
    writeStoredText
} from '@/lib/browserStorage';
import { cn } from '@/lib/utils';
import { ensureMultiAccountSettingsLoaded } from '@/services/multiAccountSettingsService';
import { ensureRuntimeSessionStateLoaded } from '@/services/runtimeSessionStateService';
import { restoreNormalWindowModeForIntent } from '@/services/windowModeService';
import { useShellStore } from '@/state/shellStore';

import { AppSidebar } from './AppSidebar';
import { AppStatusBar } from './AppStatusBar';
import { useRightSidePanelVisibility } from './useRightSidePanelVisibility';
import { WindowAwayMarker } from './WindowAwayMarker';

const sidePanelStorageKey = STORAGE_KEYS.rightSidebarWidth;

/**
 * 首次使用（一个账号都没有）时仍然照常渲染的路由前缀。
 *
 * 这些是应用级配置页：登录页移除后，代理 / 语言 / 主题 / 备份恢复等
 * 原本挂在登录页的入口只剩设置页，必须在空态下保持可达，
 * 否则需要先配代理才能登录的用户会被卡死。
 */
const CONFIGURATION_ROUTE_PREFIXES = ['/settings', '/themes'];

function isConfigurationRoute(pathname: string): boolean {
    return CONFIGURATION_ROUTE_PREFIXES.some(
        (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
    );
}

function getResponsiveSidePanelWidth(preferredWidth: number): string {
    return `max(var(--vrcx-0-side-panel-min-width), min(${preferredWidth}px, calc(100% - var(--vrcx-0-main-content-preferred-min-width) - var(--vrcx-0-side-panel-resizer-width))))`;
}

function clampSidePanelWidth(value: string | number | null) {
    const width = Number.parseInt(String(value ?? ''), 10);
    if (!Number.isFinite(width)) {
        return 320;
    }
    return Math.min(700, Math.max(240, width));
}

function loadSidePanelWidth() {
    return clampSidePanelWidth(readStoredText(sidePanelStorageKey));
}

const MemoSidePanel = memo(SidePanel);

function SidebarWindowModeRouteEffect({
    sidebarWindowMode
}: {
    sidebarWindowMode: boolean;
}) {
    const { pathname } = useLocation();
    const previousPathnameRef = useRef(pathname);

    useEffect(() => {
        const previousPathname = previousPathnameRef.current;
        previousPathnameRef.current = pathname;
        if (
            sidebarWindowMode &&
            previousPathname !== '/' &&
            previousPathname !== pathname
        ) {
            restoreNormalWindowModeForIntent();
        }
    }, [pathname, sidebarWindowMode]);

    return null;
}

function ShellSidePanel({ sidebarWindowMode }: { sidebarWindowMode: boolean }) {
    const { pathname } = useLocation();
    // `sidePanelOpen` 已经是派生值：用户开关为开 **且** 当前路由不在「强制收起」
    // 白名单里（见 sidePanelRoutes.ts）。这里不写开关，只决定右栏渲不渲染。
    const { sidePanelOpen } = useRightSidePanelVisibility(pathname);
    const [sidePanelWidth, setSidePanelWidth] = useState(loadSidePanelWidth);
    const sidePanelWidthRef = useRef(sidePanelWidth);
    const sidePanelElementRef = useRef<HTMLDivElement | null>(null);
    const resizeCleanupRef = useRef<((commit?: boolean) => void) | null>(null);
    // 侧栏窗口模式下右栏就是整个窗口的内容：白名单（强制收起）不适用，照常渲染。
    const sidePanelVisible = sidebarWindowMode || sidePanelOpen;
    const sidePanelStyle = useMemo(
        () => ({
            width: sidebarWindowMode
                ? '100%'
                : getResponsiveSidePanelWidth(sidePanelWidth)
        }),
        [sidebarWindowMode, sidePanelWidth]
    );

    useEffect(() => {
        sidePanelWidthRef.current = sidePanelWidth;
    }, [sidePanelWidth]);

    useEffect(() => {
        writeStoredText(sidePanelStorageKey, String(sidePanelWidth));
    }, [sidePanelWidth]);

    useEffect(() => {
        return () => {
            resizeCleanupRef.current?.(false);
        };
    }, []);

    useEffect(() => {
        if (!sidePanelVisible || sidebarWindowMode) {
            resizeCleanupRef.current?.(false);
        }
    }, [sidePanelVisible, sidebarWindowMode]);

    function applySidePanelWidth(width: number) {
        const nextWidth = clampSidePanelWidth(width);
        sidePanelWidthRef.current = nextWidth;
        if (sidePanelElementRef.current) {
            sidePanelElementRef.current.style.width =
                getResponsiveSidePanelWidth(nextWidth);
        }
        return nextWidth;
    }

    function startSidePanelResize(event: React.PointerEvent<HTMLDivElement>) {
        event.preventDefault();
        const target = event.currentTarget;
        const pointerId = event.pointerId;
        try {
            target.setPointerCapture?.(pointerId);
        } catch {
            // Pointer capture can fail if the target is detached during resize.
        }
        const previousUserSelect = document.body.style.userSelect;
        const previousCursor = document.body.style.cursor;
        document.body.style.userSelect = 'none';
        document.body.style.cursor = 'col-resize';
        let cleanedUp = false;
        const panelRight =
            sidePanelElementRef.current?.getBoundingClientRect().right ??
            window.innerWidth;

        const handleMove = (moveEvent: PointerEvent) => {
            applySidePanelWidth(panelRight - moveEvent.clientX);
        };

        const cleanup = (commit = true) => {
            if (cleanedUp) {
                return;
            }
            cleanedUp = true;
            document.body.style.userSelect = previousUserSelect;
            document.body.style.cursor = previousCursor;
            window.removeEventListener('pointermove', handleMove);
            window.removeEventListener('pointerup', handleEnd);
            window.removeEventListener('pointercancel', handleEnd);
            window.removeEventListener('blur', handleEnd);
            try {
                target.releasePointerCapture?.(pointerId);
            } catch {
                // Releasing capture is best-effort after pointer cancellation.
            }
            resizeCleanupRef.current = null;
            if (commit) {
                const nextWidth = sidePanelWidthRef.current;
                setSidePanelWidth((currentWidth) =>
                    currentWidth === nextWidth ? currentWidth : nextWidth
                );
            }
        };
        const handleEnd = () => cleanup();

        resizeCleanupRef.current?.();
        window.addEventListener('pointermove', handleMove);
        window.addEventListener('pointerup', handleEnd);
        window.addEventListener('pointercancel', handleEnd);
        window.addEventListener('blur', handleEnd);
        resizeCleanupRef.current = cleanup;
        applySidePanelWidth(panelRight - event.clientX);
    }

    if (!sidePanelVisible) {
        return null;
    }

    return (
        <>
            {sidebarWindowMode ? null : (
                <div
                    data-vrcx-0-resize="side-panel"
                    className="z-20 w-(--vrcx-0-side-panel-resizer-width) shrink-0 cursor-ew-resize bg-transparent select-none"
                    onPointerDown={startSidePanelResize}
                />
            )}
            <MemoSidePanel
                ref={sidePanelElementRef}
                sidebarWindowMode={sidebarWindowMode}
                className={cn('shrink-0', sidebarWindowMode && 'min-w-0')}
                style={sidePanelStyle}
            />
        </>
    );
}

export function AppShellLayout() {
    const sidebarWindowMode = useShellStore(
        (state) => state.windowDisplayMode === 'sidebar'
    );
    const { pathname } = useLocation();
    const hasNoSavedAccounts = useHasNoSavedAccounts();
    // 首次使用：主内容区让位给欢迎卡（配置类路由除外，见上方说明）。
    const showWelcome = hasNoSavedAccounts && !isConfigurationRoute(pathname);

    // 「多账号模式」总开关在 shell 挂载时幂等水合一次：
    // 账号区在右侧栏里（可关闭 / 侧栏窗口模式下标题栏不渲染），不能只依赖它触发水合。
    useEffect(() => {
        void ensureMultiAccountSettingsLoaded();
        // 运行时会话态同理：账号区可能未挂载，也要保证镜像已水合。
        void ensureRuntimeSessionStateLoaded();
    }, []);

    return (
        <div className="flex h-full min-h-0 w-full flex-col overflow-hidden">
            <AccountRegistryHydrator />
            <div className="flex min-h-0 min-w-0 flex-1">
                <AppSidebar sidebarWindowMode={sidebarWindowMode}>
                    <div
                        data-vrcx-0-surface="main-shell"
                        className="vrcx-0-main-shell flex h-full min-h-0 min-w-0 flex-col overflow-hidden"
                    >
                        <div
                            data-vrcx-0-surface="workspace"
                            data-window-sidebar-mode={
                                sidebarWindowMode ? 'true' : undefined
                            }
                            className="vrcx-0-workspace flex min-h-0 min-w-0 flex-1 overflow-hidden"
                        >
                            <div
                                data-vrcx-0-surface="main-content"
                                className={cn(
                                    'vrcx-0-main-content flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden',
                                    sidebarWindowMode && 'hidden'
                                )}
                            >
                                {showWelcome ? (
                                    <NoAccountsWelcome />
                                ) : (
                                    <Outlet />
                                )}
                            </div>
                            <ShellSidePanel
                                sidebarWindowMode={sidebarWindowMode}
                            />
                        </div>
                    </div>
                </AppSidebar>
            </div>
            <AppStatusBar sidebarWindowMode={sidebarWindowMode} />
            <SidebarWindowModeRouteEffect
                sidebarWindowMode={sidebarWindowMode}
            />
            <WindowAwayMarker />
        </div>
    );
}
