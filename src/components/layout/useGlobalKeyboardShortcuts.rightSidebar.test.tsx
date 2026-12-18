// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    setRightSidebarOpenPreference: vi.fn(() => Promise.resolve()),
    restoreNormalWindowModeForIntent: vi.fn(),
    runAfterRestoringNormalWindow: vi.fn<(action: () => void) => void>()
}));

vi.mock('@/services/preferencesService', () => ({
    setRightSidebarOpenPreference: mocks.setRightSidebarOpenPreference
}));

vi.mock('@/services/windowModeService', () => ({
    restoreNormalWindowModeForIntent: mocks.restoreNormalWindowModeForIntent,
    runAfterRestoringNormalWindow: mocks.runAfterRestoringNormalWindow
}));

import { useRuntimeStore } from '@/state/runtimeStore';
import { useSessionStore } from '@/state/sessionStore';
import { useShellStore } from '@/state/shellStore';

import { useGlobalKeyboardShortcuts } from './useGlobalKeyboardShortcuts';

function wrapperFor(pathname: string) {
    return function Wrapper({ children }: { children: ReactNode }) {
        return (
            <MemoryRouter initialEntries={[pathname]}>{children}</MemoryRouter>
        );
    };
}

function pressFriendsSidebarShortcut() {
    act(() => {
        window.dispatchEvent(
            new KeyboardEvent('keydown', {
                cancelable: true,
                ctrlKey: true,
                shiftKey: true,
                key: 'B'
            })
        );
    });
}

describe('Mod+Shift+B 好友侧栏快捷键在强制收起的页面里', () => {
    beforeEach(() => {
        mocks.setRightSidebarOpenPreference.mockClear();
        mocks.restoreNormalWindowModeForIntent.mockReset();
        mocks.runAfterRestoringNormalWindow
            .mockReset()
            .mockImplementation((action) => action());
        useRuntimeStore.getState().resetRuntimeState();
        useSessionStore.getState().resetSessionState();
        useSessionStore.getState().setSessionPhase('ready');
        useShellStore.setState({
            rightSidebarOpen: true,
            shortcutHintsVisible: false
        });
    });

    afterEach(() => {
        cleanup();
    });

    it('普通页面：切换生效', () => {
        renderHook(() => useGlobalKeyboardShortcuts(), {
            wrapper: wrapperFor('/feed')
        });

        pressFriendsSidebarShortcut();

        expect(mocks.setRightSidebarOpenPreference).toHaveBeenCalledWith(false);
    });

    it('小B站：快捷键不生效，开关不变', () => {
        renderHook(() => useGlobalKeyboardShortcuts(), {
            wrapper: wrapperFor('/mini-bili')
        });

        pressFriendsSidebarShortcut();

        expect(mocks.setRightSidebarOpenPreference).not.toHaveBeenCalled();
        expect(useShellStore.getState().rightSidebarOpen).toBe(true);
    });

    it('网易云：快捷键不生效，开关不变', () => {
        renderHook(() => useGlobalKeyboardShortcuts(), {
            wrapper: wrapperFor('/netease-music')
        });

        pressFriendsSidebarShortcut();

        expect(mocks.setRightSidebarOpenPreference).not.toHaveBeenCalled();
        expect(useShellStore.getState().rightSidebarOpen).toBe(true);
    });
});
