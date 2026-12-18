// @vitest-environment jsdom

import { act, cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    setRightSidebarOpenPreference: vi.fn(() => Promise.resolve()),
    menuHandlers: new Map<string, (payload: unknown) => void>()
}));

vi.mock('@/services/preferencesService', () => ({
    setNavbarCollapsedPreference: vi.fn(),
    setZoomLevelPreference: vi.fn(() => Promise.resolve()),
    setRightSidebarOpenPreference: mocks.setRightSidebarOpenPreference
}));

vi.mock('@/platform/tauri/events', () => ({
    tauriEvents: {
        on: (name: string, handler: (payload: unknown) => void) => {
            mocks.menuHandlers.set(name, handler);
            return Promise.resolve(() => {
                mocks.menuHandlers.delete(name);
            });
        }
    }
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: { appOpenDevtools: vi.fn(() => Promise.resolve()) }
}));

vi.mock('@/components/about/AboutDialog', () => ({
    AboutVrcxDialog: () => null
}));

vi.mock('@/components/hosts/system-dialogs/OpenSourceNoticeDialog', () => ({
    OpenSourceNoticeDialog: () => null
}));

vi.mock('@/components/layout/useQuickSearchActions', () => ({
    useQuickSearchActions: () => ({
        openQuickSearch: vi.fn(),
        openDirectAccessFromClipboard: vi.fn()
    })
}));

vi.mock('@/services/authExecutionService', () => ({
    logoutFromReactShell: vi.fn()
}));

vi.mock('@/services/backgroundModeService', () => ({
    startBackgroundModeForCurrentSession: vi.fn()
}));

vi.mock('@/services/entityMediaService', () => ({
    openExternalLink: vi.fn()
}));

vi.mock('@/services/shellIntegrationService', () => ({
    exitApplication: vi.fn(),
    restartApplication: vi.fn()
}));

vi.mock('@/services/themeService', () => ({
    normalizeZoomLevel: (value: string | number) => Number(value) || 100
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: vi.fn(), close: vi.fn() }
}));

vi.mock('@/services/vrcNotificationService', () => ({
    openVrcNotificationCenter: vi.fn(),
    setVrcNotificationCenterOpen: vi.fn()
}));

vi.mock('@/services/windowModeService', () => ({
    restoreNormalWindowModeForIntent: vi.fn(),
    runAfterRestoringNormalWindow: (callback: () => void) => callback()
}));

import { useRuntimeStore } from '@/state/runtimeStore';
import { useSessionStore } from '@/state/sessionStore';
import { useShellStore } from '@/state/shellStore';

import { MacNativeMenuActionHost } from './MacNativeMenuActionHost';

async function renderMenuHost(pathname: string) {
    await act(async () => {
        render(
            <MemoryRouter initialEntries={[pathname]}>
                <MacNativeMenuActionHost />
            </MemoryRouter>
        );
    });
}

function triggerMenuAction(action: string) {
    const handler = mocks.menuHandlers.get('macNativeMenuAction');
    if (!handler) {
        throw new Error('mac 原生菜单没有订阅成功');
    }
    act(() => {
        handler({ action });
    });
}

describe('mac 原生菜单「显示 / 隐藏好友侧栏」在强制收起的页面里', () => {
    beforeEach(() => {
        mocks.setRightSidebarOpenPreference.mockClear();
        mocks.menuHandlers.clear();
        useRuntimeStore.setState((state) => ({
            hostCapabilities: { ...state.hostCapabilities, platform: 'macos' }
        }));
        useSessionStore.getState().setSessionPhase('ready');
        useShellStore.setState({ rightSidebarOpen: true });
    });

    afterEach(() => {
        cleanup();
    });

    it('普通页面：切换生效', async () => {
        await renderMenuHost('/feed');

        triggerMenuAction('toggle-friends-sidebar');

        expect(mocks.setRightSidebarOpenPreference).toHaveBeenCalledWith(false);
    });

    it('小B站：菜单项不生效，开关不变', async () => {
        await renderMenuHost('/mini-bili');

        triggerMenuAction('toggle-friends-sidebar');

        expect(mocks.setRightSidebarOpenPreference).not.toHaveBeenCalled();
        expect(useShellStore.getState().rightSidebarOpen).toBe(true);
    });

    it('网易云：菜单项不生效，开关不变', async () => {
        await renderMenuHost('/netease-music');

        triggerMenuAction('toggle-friends-sidebar');

        expect(mocks.setRightSidebarOpenPreference).not.toHaveBeenCalled();
        expect(useShellStore.getState().rightSidebarOpen).toBe(true);
    });
});
