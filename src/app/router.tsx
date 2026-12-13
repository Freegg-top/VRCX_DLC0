import { lazy, Suspense, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
    HashRouter,
    Navigate,
    Outlet,
    useLocation,
    useRoutes,
    type RouteObject
} from 'react-router';

import { GlobalHosts } from '@/app/GlobalHosts';
import { AppTitleBar } from '@/components/layout/AppTitleBar';
import { MacNativeMenuActionHost } from '@/components/layout/MacNativeMenuActionHost';
import { MacOverlayTitleBar } from '@/components/layout/MacOverlayTitleBar';
import { QuickSearchProvider } from '@/components/layout/QuickSearchProvider';
import { useAppZoomShortcuts } from '@/components/layout/useAppZoomShortcuts';
import { useGlobalKeyboardShortcuts } from '@/components/layout/useGlobalKeyboardShortcuts';
import { useSidebarAutoHide } from '@/components/layout/useSidebarAutoHide';
import { useTrayShortcut } from '@/components/layout/useTrayShortcut';
import { WindowResizeHandles } from '@/components/layout/WindowResizeHandles';
import { SilentAccountRestoreHost } from '@/features/auth/SilentAccountRestoreHost';
import { cn } from '@/lib/utils';
import { recordRouteEnter } from '@/services/telemetry/telemetryPageReach';
import {
    initializeWindowAlwaysOnTop,
    initializeWindowDisplayMode,
    restoreSidebarWindowModeAfterLogin,
    subscribeSidebarModeToggle
} from '@/services/windowModeService';
import { useNavigationCacheStore } from '@/state/navigationCacheStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSessionStore } from '@/state/sessionStore';
import { Button } from '@/ui/shadcn/button';

import { isRememberedPageRoute } from './navigationRoute';
import { RouteErrorBoundary } from './RouteErrorBoundary';
import { protectedRoutes, RouteLoadingFallback } from './routes';

function RouteErrorFallback() {
    const { t } = useTranslation();
    return (
        <div className="text-muted-foreground flex h-full min-h-0 flex-col items-center justify-center gap-3 text-sm">
            <p>{t('common.error.page_crashed')}</p>
            <Button
                variant="outline"
                size="sm"
                onClick={() => window.location.reload()}
            >
                {t('nativeShell.tray.rebuildUi')}
            </Button>
        </div>
    );
}

const AppShellLayout = lazy(() =>
    import('@/components/layout/AppShellLayout').then((module) => ({
        default: module.AppShellLayout
    }))
);

/**
 * 主界面守卫。
 *
 * 多账号最终形态：登录不再是进入主界面的前提。这里只等后端运行时初始化完成
 * （启动阻塞只留给 backendRuntime），sessionPhase 非 ready 时照样渲染主界面 ——
 * 各页面在无会话下按空态展示，账号通过软件内的「添加账号」对话框进入。
 */
function RequireAuth() {
    const backendRuntimeReady = useRuntimeStore(
        (state) =>
            state.shell.backendRuntimeSnapshotHydrated &&
            !state.shell.backendRuntimeSessionHydrating
    );

    if (!backendRuntimeReady) {
        return <RouteLoadingFallback />;
    }

    return <Outlet />;
}

function RememberedPageRedirect() {
    const lastRoute = useNavigationCacheStore((state) => state.lastRoute);
    return (
        <Navigate
            to={isRememberedPageRoute(lastRoute) ? lastRoute : '/feed'}
            replace
        />
    );
}

function AppShellRoute() {
    return (
        <Suspense fallback={<RouteLoadingFallback />}>
            <AppShellLayout />
        </Suspense>
    );
}

const appRoutes: RouteObject[] = [
    // 外链兼容：历史登录深链一律落到主界面（登录 = 软件内「添加账号」对话框）。
    { path: '/login', element: <Navigate to="/feed" replace /> },
    { path: '/login/*', element: <Navigate to="/feed" replace /> },
    {
        element: <RequireAuth />,
        children: [
            {
                element: <AppShellRoute />,
                children: [
                    { index: true, element: <RememberedPageRedirect /> },
                    ...protectedRoutes,
                    { path: '*', element: <Navigate to="/feed" replace /> }
                ]
            }
        ]
    }
];

function AppRoutes() {
    const { pathname, search } = useLocation();
    const routes = useRoutes(appRoutes);
    return (
        <RouteErrorBoundary
            // search 也算进 resetKey：同一路由内只改查询参数（例如 /feed 的
            // feedView / 用户范围）时同样要让崩溃态复位，否则只能整窗重载。
            resetKey={pathname + search}
            fallback={<RouteErrorFallback />}
        >
            {routes}
        </RouteErrorBoundary>
    );
}

function RouteLocationEffects({ sessionReady }: { sessionReady: boolean }) {
    const { pathname, search, hash } = useLocation();
    useEffect(() => {
        const route = pathname + search + hash;
        if (sessionReady && isRememberedPageRoute(route)) {
            useNavigationCacheStore.getState().setLastRoute(route);
        }
    }, [pathname, search, hash, sessionReady]);
    useGlobalKeyboardShortcuts();
    useTrayShortcut();
    useEffect(() => {
        recordRouteEnter(pathname);
    }, [pathname]);
    useEffect(() => {
        // 登录页已不存在：路由变化后只需要把因登录挂起的侧栏窗口模式恢复回来。
        restoreSidebarWindowModeAfterLogin();
    }, [pathname]);
    return null;
}

/**
 * 路由内容（不含 HashRouter 壳）。
 *
 * 导出给测试用：测试可以自己套 MemoryRouter 指定初始路由，
 * 生产入口仍然走 AppRouter 的 HashRouter。
 */
export function AppRouterContent() {
    return <AppRouterContentInner />;
}

function AppRouterContentInner() {
    const hostPlatform = useRuntimeStore(
        (state) => state.hostCapabilities.platform
    );
    const isMacHost = hostPlatform === 'macos';
    const sessionReady = useSessionStore(
        (state) => state.sessionPhase === 'ready'
    );
    useAppZoomShortcuts();
    useSidebarAutoHide();
    useEffect(() => {
        let disposed = false;
        let unsubscribe: (() => void) | undefined;
        void subscribeSidebarModeToggle()
            .then((dispose) => {
                if (disposed) {
                    dispose();
                    return;
                }
                unsubscribe = dispose;
            })
            .catch((error: unknown) => {
                console.warn('Failed to watch the sidebar mode toggle:', error);
            });
        return () => {
            disposed = true;
            unsubscribe?.();
        };
    }, []);
    useEffect(() => {
        void initializeWindowDisplayMode().catch((error: unknown) => {
            console.warn(
                'Failed to initialize the window display mode:',
                error
            );
        });
        void initializeWindowAlwaysOnTop().catch((error: unknown) => {
            console.warn(
                'Failed to restore the always-on-top window state:',
                error
            );
        });
    }, []);
    useEffect(() => {
        if (!isMacHost) {
            return undefined;
        }

        const handleContextMenu = (event: MouseEvent) => {
            event.preventDefault();
        };

        document.addEventListener('contextmenu', handleContextMenu);
        return () => {
            document.removeEventListener('contextmenu', handleContextMenu);
        };
    }, [isMacHost]);

    const isWindowsHost = hostPlatform === 'windows';
    const hasCustomWindowFrame =
        isWindowsHost && !window.__VRCX_SYSTEM_WINDOW_FRAME__;

    return (
        <QuickSearchProvider enabled={sessionReady}>
            <div
                data-vrcx-0-surface="app-root"
                className={cn(
                    'vrcx-0-app-root flex min-h-0 w-full flex-col overflow-hidden',
                    hasCustomWindowFrame
                        ? 'vrcx-0-custom-window-frame h-full'
                        : 'h-screen'
                )}
            >
                <div
                    aria-hidden="true"
                    className="vrcx-0-background-image-transition-layer"
                />
                {isMacHost ? <MacOverlayTitleBar /> : <AppTitleBar />}
                <div
                    data-vrcx-0-surface="route-host"
                    className="vrcx-0-route-host min-h-0 flex-1 overflow-hidden"
                >
                    <AppRoutes />
                </div>
                <GlobalHosts />
                <MacNativeMenuActionHost />
            </div>
            {hasCustomWindowFrame ? <WindowResizeHandles /> : null}
            {/* 后台静默恢复已保存账号的会话：失败只 toast，不阻塞 UI、不跳登录页。 */}
            <SilentAccountRestoreHost />
            <RouteLocationEffects sessionReady={sessionReady} />
        </QuickSearchProvider>
    );
}

export function AppRouter() {
    const hydrated = useNavigationCacheStore((state) => state.hydrated);
    useEffect(() => {
        void useNavigationCacheStore.getState().hydrate();
    }, []);
    if (!hydrated) return <RouteLoadingFallback />;
    return (
        <HashRouter>
            <AppRouterContent />
        </HashRouter>
    );
}
