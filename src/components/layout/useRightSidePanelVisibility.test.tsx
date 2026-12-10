// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { STORAGE_KEYS } from '@/lib/browserStorage';
import { useShellStore } from '@/state/shellStore';

import { getDefaultHiddenSidePanelPath } from './sidePanelRoutes';
import { useRightSidePanelVisibility } from './useRightSidePanelVisibility';

const mocks = vi.hoisted(() => ({
    setRightSidebarOpenPreference: vi.fn(() => Promise.resolve())
}));

vi.mock('@/services/preferencesService', () => ({
    setRightSidebarOpenPreference: mocks.setRightSidebarOpenPreference
}));

describe('getDefaultHiddenSidePanelPath', () => {
    it('hides the right panel on no route at all', () => {
        // 历史上这三条路由默认隐藏右栏（必须该路由单独 opt-in 才显示），
        // 定案「任何页面都保持右栏」后白名单已清空。
        for (const pathname of [
            '/friends-locations',
            '/social/friend-list',
            '/charts/mutual',
            '/social/friend-list/detail',
            '/feed',
            '/settings'
        ]) {
            expect(getDefaultHiddenSidePanelPath(pathname)).toBeUndefined();
        }
    });
});

describe('useRightSidePanelVisibility', () => {
    beforeEach(() => {
        mocks.setRightSidebarOpenPreference.mockClear();
        useShellStore.setState({ rightSidebarOpen: true });
        localStorage.removeItem(STORAGE_KEYS.rightSidebarRouteOpenState);
    });

    afterEach(() => {
        cleanup();
        localStorage.removeItem(STORAGE_KEYS.rightSidebarRouteOpenState);
    });

    it('follows the global switch on a formerly hidden route', () => {
        const { result } = renderHook(() =>
            useRightSidePanelVisibility('/social/friend-list')
        );

        expect(result.current.sidePanelOpen).toBe(true);

        act(() => {
            useShellStore.setState({ rightSidebarOpen: false });
        });

        expect(result.current.sidePanelOpen).toBe(false);
    });

    it('drops the legacy per-route open state', () => {
        localStorage.setItem(
            STORAGE_KEYS.rightSidebarRouteOpenState,
            JSON.stringify({ '/social/friend-list': false })
        );

        const { result } = renderHook(() =>
            useRightSidePanelVisibility('/social/friend-list')
        );

        // 旧版本写下的「用户显式关过」不能再把右栏按掉。
        expect(result.current.sidePanelOpen).toBe(true);
        expect(
            localStorage.getItem(STORAGE_KEYS.rightSidebarRouteOpenState)
        ).toBeNull();
    });

    it('toggles through the global preference', () => {
        const { result } = renderHook(() =>
            useRightSidePanelVisibility('/charts/mutual')
        );

        act(() => {
            result.current.toggleSidePanelOpen();
        });

        expect(mocks.setRightSidebarOpenPreference).toHaveBeenCalledWith(false);
    });
});
