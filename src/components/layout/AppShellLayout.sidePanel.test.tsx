// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { useEffect, type ReactNode, type Ref } from 'react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useNavigationCacheStore } from '@/state/navigationCacheStore';
import { useShellStore } from '@/state/shellStore';

const mocks = vi.hoisted(() => ({
    setRightSidebarOpenPreference: vi.fn(() => Promise.resolve()),
    restoreNormalWindowModeForIntent: vi.fn()
}));

vi.mock('@/services/preferencesService', () => ({
    setRightSidebarOpenPreference: mocks.setRightSidebarOpenPreference
}));

vi.mock('@/services/windowModeService', () => ({
    restoreNormalWindowModeForIntent: mocks.restoreNormalWindowModeForIntent
}));

vi.mock('@/services/multiAccountSettingsService', () => ({
    ensureMultiAccountSettingsLoaded: vi.fn(() => Promise.resolve())
}));

vi.mock('@/services/runtimeSessionStateService', () => ({
    ensureRuntimeSessionStateLoaded: vi.fn(() => Promise.resolve())
}));

// 外壳的重组件：这里只关心右栏渲不渲染。
vi.mock('@/components/accounts/AccountRegistryHydrator', () => ({
    AccountRegistryHydrator: () => null
}));
vi.mock('@/components/accounts/NoAccountsWelcome', () => ({
    NoAccountsWelcome: () => null,
    useHasNoSavedAccounts: () => false
}));
vi.mock('@/components/sidebar/SidePanel', () => ({
    SidePanel: ({ ref }: { ref?: Ref<HTMLDivElement> }) => (
        <div data-testid="side-panel" ref={ref} />
    )
}));
vi.mock('./AppSidebar', () => ({
    AppSidebar: ({ children }: { children?: ReactNode }) => (
        <div>{children}</div>
    )
}));
vi.mock('./AppStatusBar', () => ({
    AppStatusBar: () => null
}));

import { AppShellLayout } from './AppShellLayout';

function Navigator({ to }: { to: string }) {
    const navigate = useNavigate();
    useEffect(() => {
        navigate(to);
    }, [navigate, to]);
    return null;
}

function Shell({
    initialPath,
    navigateTo
}: {
    initialPath: string;
    navigateTo?: string;
}) {
    return (
        <MemoryRouter initialEntries={[initialPath]}>
            {navigateTo ? <Navigator to={navigateTo} /> : null}
            <Routes>
                <Route element={<AppShellLayout />}>
                    <Route path="*" element={<div data-testid="page" />} />
                </Route>
            </Routes>
        </MemoryRouter>
    );
}

function sidePanelRendered() {
    return screen.queryByTestId('side-panel') !== null;
}

describe('AppShellLayout 右栏渲染规则', () => {
    beforeEach(() => {
        mocks.setRightSidebarOpenPreference.mockClear();
        useShellStore.setState({
            rightSidebarOpen: true,
            windowDisplayMode: 'normal'
        });
        useNavigationCacheStore.setState({ lastRoute: '/feed' });
    });

    afterEach(() => {
        cleanup();
    });

    it('开关为开 + 普通页面：显示右栏', () => {
        render(<Shell initialPath="/feed" />);

        expect(sidePanelRendered()).toBe(true);
    });

    it('开关为开 + 小B站：不显示，且开关与持久化值都没被改写', () => {
        render(<Shell initialPath="/mini-bili" />);

        expect(sidePanelRendered()).toBe(false);
        expect(useShellStore.getState().rightSidebarOpen).toBe(true);
        expect(mocks.setRightSidebarOpenPreference).not.toHaveBeenCalled();
    });

    it('开关为开 + 网易云：不显示，且开关与持久化值都没被改写', () => {
        render(<Shell initialPath="/netease-music" />);

        expect(sidePanelRendered()).toBe(false);
        expect(useShellStore.getState().rightSidebarOpen).toBe(true);
        expect(mocks.setRightSidebarOpenPreference).not.toHaveBeenCalled();
    });

    it('开关为关 + 任意页面：不显示', () => {
        useShellStore.setState({ rightSidebarOpen: false });

        render(<Shell initialPath="/feed" />);

        expect(sidePanelRendered()).toBe(false);
    });

    it('启动时直接落在小B站：首帧就不显示', () => {
        render(<Shell initialPath="/mini-bili" />);

        expect(sidePanelRendered()).toBe(false);
        expect(mocks.setRightSidebarOpenPreference).not.toHaveBeenCalled();
    });

    it('离开强制收起的页面：按记住的开关恢复显示', () => {
        const { rerender } = render(<Shell initialPath="/mini-bili" />);
        expect(sidePanelRendered()).toBe(false);

        rerender(<Shell initialPath="/mini-bili" navigateTo="/feed" />);

        expect(sidePanelRendered()).toBe(true);
    });

    it('记住的开关是「关」：离开强制收起的页面后仍然不显示', () => {
        useShellStore.setState({ rightSidebarOpen: false });
        const { rerender } = render(<Shell initialPath="/mini-bili" />);
        expect(sidePanelRendered()).toBe(false);

        rerender(<Shell initialPath="/mini-bili" navigateTo="/feed" />);

        expect(sidePanelRendered()).toBe(false);
    });

    it('两个强制收起的页面互相切换：始终不显示', () => {
        const { rerender } = render(<Shell initialPath="/mini-bili" />);
        expect(sidePanelRendered()).toBe(false);

        rerender(
            <Shell initialPath="/mini-bili" navigateTo="/netease-music" />
        );

        expect(sidePanelRendered()).toBe(false);
        expect(useShellStore.getState().rightSidebarOpen).toBe(true);
        expect(mocks.setRightSidebarOpenPreference).not.toHaveBeenCalled();
    });

    it('侧栏窗口模式：右栏就是整个窗口内容，强制收起不适用', () => {
        useShellStore.setState({ windowDisplayMode: 'sidebar' });

        render(<Shell initialPath="/mini-bili" />);

        expect(sidePanelRendered()).toBe(true);
    });

    // 真实应用里 `/` 挂的是 RememberedPageRedirect：它要到 effect 里才跳转，
    // 外壳先在 `/` 上渲染过一次。这里不做跳转，直接断言这一帧的渲染结果。
    it('入口是 / 且要恢复到小B站：首帧不渲染右栏', () => {
        useNavigationCacheStore.setState({ lastRoute: '/mini-bili' });

        render(<Shell initialPath="/" />);

        expect(sidePanelRendered()).toBe(false);
        expect(useShellStore.getState().rightSidebarOpen).toBe(true);
        expect(mocks.setRightSidebarOpenPreference).not.toHaveBeenCalled();
    });

    it('入口是 / 且要恢复到网易云：首帧不渲染右栏', () => {
        useNavigationCacheStore.setState({ lastRoute: '/netease-music' });

        render(<Shell initialPath="/" />);

        expect(sidePanelRendered()).toBe(false);
        expect(useShellStore.getState().rightSidebarOpen).toBe(true);
        expect(mocks.setRightSidebarOpenPreference).not.toHaveBeenCalled();
    });

    it('入口是 / 且记忆路由带查询参数：仍按目标页面判断', () => {
        useNavigationCacheStore.setState({ lastRoute: '/mini-bili?q=1' });

        render(<Shell initialPath="/" />);

        expect(sidePanelRendered()).toBe(false);
    });

    it('入口是 / 且要恢复到普通页面：照常渲染右栏', () => {
        useNavigationCacheStore.setState({ lastRoute: '/feed' });

        render(<Shell initialPath="/" />);

        expect(sidePanelRendered()).toBe(true);
    });
});
