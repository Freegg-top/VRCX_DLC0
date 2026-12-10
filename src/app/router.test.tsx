// @vitest-environment jsdom

import {
    cleanup,
    configure,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AccountRecord } from '@/shared/accounts/identity';

// shell 布局是懒加载的：全量并行跑时首帧 import 可能超过默认 1s，放宽等待避免假失败。
configure({ asyncUtilTimeout: 5000 });

vi.mock('@/app/GlobalHosts', () => ({ GlobalHosts: () => null }));
vi.mock('@/components/layout/AppTitleBar', () => ({
    AppTitleBar: () => null
}));
vi.mock('@/components/layout/MacNativeMenuActionHost', () => ({
    MacNativeMenuActionHost: () => null
}));
vi.mock('@/components/layout/MacOverlayTitleBar', () => ({
    MacOverlayTitleBar: () => null
}));
vi.mock('@/components/layout/WindowResizeHandles', () => ({
    WindowResizeHandles: () => null
}));
vi.mock('@/components/layout/QuickSearchProvider', () => ({
    QuickSearchProvider: ({ children }: PropsWithChildren) => <>{children}</>
}));
vi.mock('@/components/layout/useAppZoomShortcuts', () => ({
    useAppZoomShortcuts: () => undefined
}));
vi.mock('@/components/layout/useGlobalKeyboardShortcuts', () => ({
    useGlobalKeyboardShortcuts: () => undefined
}));
vi.mock('@/components/layout/useSidebarAutoHide', () => ({
    useSidebarAutoHide: () => undefined
}));
vi.mock('@/components/layout/useTrayShortcut', () => ({
    useTrayShortcut: () => undefined
}));
vi.mock('@/services/windowModeService', () => ({
    initializeWindowAlwaysOnTop: vi.fn(() => Promise.resolve()),
    initializeWindowDisplayMode: vi.fn(() => Promise.resolve()),
    restoreNormalWindowModeForIntent: vi.fn(),
    restoreSidebarWindowModeAfterLogin: vi.fn(),
    subscribeSidebarModeToggle: vi.fn(() => Promise.resolve(() => undefined))
}));
vi.mock('@/services/telemetry/telemetryPageReach', () => ({
    recordRouteEnter: vi.fn()
}));
vi.mock('@/features/auth/SilentAccountRestoreHost', () => ({
    SilentAccountRestoreHost: () => null
}));

// shell 的重组件：路由测试只关心主内容区渲染什么。
vi.mock('@/components/layout/AppSidebar', () => ({
    AppSidebar: ({ children }: PropsWithChildren) => (
        <div data-testid="app-sidebar">{children}</div>
    )
}));
vi.mock('@/components/layout/AppStatusBar', () => ({
    AppStatusBar: () => null
}));
vi.mock('@/components/sidebar/SidePanel', () => ({ SidePanel: () => null }));
vi.mock('@/components/layout/useRightSidePanelVisibility', () => ({
    useRightSidePanelVisibility: () => ({ sidePanelOpen: false })
}));
vi.mock('@/services/multiAccountSettingsService', () => ({
    ensureMultiAccountSettingsLoaded: vi.fn(() => Promise.resolve())
}));
vi.mock('@/services/runtimeSessionStateService', () => ({
    ensureRuntimeSessionStateLoaded: vi.fn(() => Promise.resolve())
}));

// 页面本身按需加载：这里只验证「路由落到哪个页面」。
vi.mock('@/features/feed/FeedPage', () => ({
    FeedPage: () => <div data-testid="feed-page">feed</div>
}));
vi.mock('@/features/settings/SettingsPage', () => ({
    SettingsPage: () => <div data-testid="settings-page">settings</div>
}));

import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSessionStore } from '@/state/sessionStore';

import { AppRouterContent } from './router';

function account(userId: string): AccountRecord {
    return {
        userId,
        displayName: userId,
        username: userId,
        avatarUrl: null,
        session: 'active',
        friendCount: null,
        feedCount: null,
        unreadNotificationCount: null
    };
}

function seedRegistry(accounts: AccountRecord[]) {
    useAccountRegistryStore.getState().setAccountRegistry({
        accounts,
        identities: [],
        order: accounts.map((entry) => entry.userId)
    });
}

function setBackendRuntimeReady(ready: boolean) {
    useRuntimeStore.setState((state) => ({
        shell: {
            ...state.shell,
            backendRuntimeSnapshotHydrated: ready,
            backendRuntimeSessionHydrating: false
        }
    }));
}

function LocationProbe() {
    const { pathname } = useLocation();
    return <span data-testid="pathname">{pathname}</span>;
}

function renderRouter(initialEntry: string) {
    return render(
        <MemoryRouter initialEntries={[initialEntry]}>
            <AppRouterContent />
            <LocationProbe />
        </MemoryRouter>
    );
}

describe('AppRouterContent（无登录页）', () => {
    beforeEach(() => {
        useAccountRegistryStore.getState().resetAccountRegistry();
        useRuntimeStore.getState().resetRuntimeState();
        useRuntimeStore.setState((state) => ({
            hostCapabilities: { ...state.hostCapabilities, platform: 'windows' }
        }));
        useSessionStore.getState().resetSessionState();
        setBackendRuntimeReady(true);
    });

    afterEach(cleanup);

    it('没有任何账号时直接进主界面并显示欢迎卡（不跳登录页）', async () => {
        seedRegistry([]);
        useSessionStore
            .getState()
            .setSessionState({ sessionPhase: 'signed_out' });

        renderRouter('/feed');

        expect(await screen.findByText('accounts.welcome.title')).toBeTruthy();
        expect(screen.getByText('accounts.welcome.description')).toBeTruthy();
        expect(screen.getByTestId('pathname').textContent).toBe('/feed');
        expect(screen.queryByTestId('feed-page')).toBeNull();
    });

    it('已有账号时渲染正常页面', async () => {
        seedRegistry([account('usr_me')]);
        useSessionStore.getState().setSessionState({ sessionPhase: 'ready' });

        renderRouter('/feed');

        expect(await screen.findByTestId('feed-page')).toBeTruthy();
        expect(screen.queryByText('accounts.welcome.title')).toBeNull();
    });

    it('会话恢复中（authenticating）也照常渲染主界面', async () => {
        seedRegistry([account('usr_me')]);
        useSessionStore
            .getState()
            .setSessionState({ sessionPhase: 'authenticating' });

        renderRouter('/feed');

        expect(await screen.findByTestId('feed-page')).toBeTruthy();
    });

    it('/login 深链重定向到 /feed', async () => {
        seedRegistry([account('usr_me')]);
        useSessionStore.getState().setSessionState({ sessionPhase: 'ready' });

        renderRouter('/login');

        expect(await screen.findByTestId('feed-page')).toBeTruthy();
        await waitFor(() => {
            expect(screen.getByTestId('pathname').textContent).toBe('/feed');
        });
    });

    it('/login 子路径同样落到 /feed', async () => {
        seedRegistry([account('usr_me')]);
        useSessionStore.getState().setSessionState({ sessionPhase: 'ready' });

        renderRouter('/login/saved');

        expect(await screen.findByTestId('feed-page')).toBeTruthy();
        await waitFor(() => {
            expect(screen.getByTestId('pathname').textContent).toBe('/feed');
        });
    });

    it('启动阻塞只留给 backendRuntime：未就绪时显示 loading', async () => {
        seedRegistry([account('usr_me')]);
        useSessionStore.getState().setSessionState({ sessionPhase: 'ready' });
        setBackendRuntimeReady(false);

        renderRouter('/feed');

        await waitFor(() => {
            expect(screen.queryByTestId('feed-page')).toBeNull();
        });
        expect(screen.queryByText('accounts.welcome.title')).toBeNull();
        expect(screen.getByTestId('pathname').textContent).toBe('/feed');
    });

    it('无账号时配置类路由（设置）仍然可达', async () => {
        seedRegistry([]);
        useSessionStore
            .getState()
            .setSessionState({ sessionPhase: 'signed_out' });

        renderRouter('/settings');

        expect(await screen.findByTestId('settings-page')).toBeTruthy();
        expect(screen.queryByText('accounts.welcome.title')).toBeNull();
    });
});
