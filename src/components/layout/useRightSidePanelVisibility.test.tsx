// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { STORAGE_KEYS } from '@/lib/browserStorage';
import { useNavigationCacheStore } from '@/state/navigationCacheStore';
import { useShellStore } from '@/state/shellStore';

import {
    getDefaultHiddenSidePanelPath,
    resolveSidePanelPathname
} from './sidePanelRoutes';
import { useRightSidePanelVisibility } from './useRightSidePanelVisibility';

const mocks = vi.hoisted(() => ({
    setRightSidebarOpenPreference: vi.fn(() => Promise.resolve())
}));

vi.mock('@/services/preferencesService', () => ({
    setRightSidebarOpenPreference: mocks.setRightSidebarOpenPreference
}));

describe('getDefaultHiddenSidePanelPath', () => {
    it('forces the right panel hidden on the mini bili and netease routes', () => {
        for (const pathname of ['/mini-bili', '/netease-music']) {
            expect(getDefaultHiddenSidePanelPath(pathname)).toBe(pathname);
        }
        // 子路径同样命中。
        expect(getDefaultHiddenSidePanelPath('/mini-bili/video/1')).toBe(
            '/mini-bili'
        );
        expect(getDefaultHiddenSidePanelPath('/netease-music/lyrics')).toBe(
            '/netease-music'
        );
    });

    it('forces the right panel hidden on the channel and cinema routes', () => {
        expect(getDefaultHiddenSidePanelPath('/channel')).toBe('/channel');
        // 放映厅命中的是它自己，而不是父路径。
        expect(getDefaultHiddenSidePanelPath('/channel/cinema')).toBe(
            '/channel/cinema'
        );
        expect(getDefaultHiddenSidePanelPath('/channel/cinema/anything')).toBe(
            '/channel/cinema'
        );
        // 频道页的其它子路径命中频道页。
        expect(getDefaultHiddenSidePanelPath('/channel/chat')).toBe('/channel');
    });

    it('leaves every other route alone', () => {
        for (const pathname of [
            '/friends-locations',
            '/social/friend-list',
            '/charts/mutual',
            '/social/friend-list/detail',
            '/feed',
            '/settings',
            // 只是前缀相同、不是子路径：不能被误伤。
            '/mini-bili-extra',
            '/netease-music2',
            '/channel-other',
            '/channels'
        ]) {
            expect(getDefaultHiddenSidePanelPath(pathname)).toBeUndefined();
        }
    });
});

describe('resolveSidePanelPathname', () => {
    it('judges by the remembered page when the entry route is /', () => {
        // 启动恢复上次页面：`/` 上的重定向要到 effect 里才发生，这一帧按目标页面判断。
        expect(resolveSidePanelPathname('/', '/mini-bili')).toBe('/mini-bili');
        expect(resolveSidePanelPathname('/', '/netease-music')).toBe(
            '/netease-music'
        );
        // 记忆路由带 search / hash：只取 pathname。
        expect(resolveSidePanelPathname('/', '/mini-bili?q=1#top')).toBe(
            '/mini-bili'
        );
    });

    it('keeps every other route untouched', () => {
        expect(resolveSidePanelPathname('/feed', '/mini-bili')).toBe('/feed');
        expect(resolveSidePanelPathname('/mini-bili', '/feed')).toBe(
            '/mini-bili'
        );
        // 记忆路由是空串 / 坏值：退回当前路径（重定向会落到 /feed）。
        expect(resolveSidePanelPathname('/', '')).toBe('/');
    });
});

describe('useRightSidePanelVisibility', () => {
    beforeEach(() => {
        mocks.setRightSidebarOpenPreference.mockClear();
        useShellStore.setState({ rightSidebarOpen: true });
        useNavigationCacheStore.setState({ lastRoute: '/feed' });
        localStorage.removeItem(STORAGE_KEYS.rightSidebarRouteOpenState);
    });

    afterEach(() => {
        cleanup();
        localStorage.removeItem(STORAGE_KEYS.rightSidebarRouteOpenState);
    });

    it('shows the panel on a normal route while the switch is on', () => {
        const { result } = renderHook(() =>
            useRightSidePanelVisibility('/social/friend-list')
        );

        expect(result.current.sidePanelOpen).toBe(true);
        expect(result.current.sidePanelForcedHidden).toBe(false);

        act(() => {
            useShellStore.setState({ rightSidebarOpen: false });
        });

        expect(result.current.sidePanelOpen).toBe(false);
    });

    it('keeps the panel hidden on the forced routes without touching the switch', () => {
        for (const pathname of ['/mini-bili', '/netease-music']) {
            const { result, unmount } = renderHook(() =>
                useRightSidePanelVisibility(pathname)
            );

            expect(result.current.sidePanelOpen).toBe(false);
            expect(result.current.sidePanelForcedHidden).toBe(true);
            // 用户记住的开关原样保留：既不改 store，也不写持久化值。
            expect(result.current.rightSidebarOpenPreference).toBe(true);
            expect(useShellStore.getState().rightSidebarOpen).toBe(true);
            expect(mocks.setRightSidebarOpenPreference).not.toHaveBeenCalled();

            unmount();
        }
    });

    it('keeps the panel hidden on the channel page and the cinema without touching the switch', () => {
        // 使用频道 / 放映厅时自动收起好友侧栏；开关本身不动。
        for (const pathname of ['/channel', '/channel/cinema']) {
            const { result, unmount } = renderHook(() =>
                useRightSidePanelVisibility(pathname)
            );

            expect(result.current.sidePanelOpen).toBe(false);
            expect(result.current.sidePanelForcedHidden).toBe(true);
            expect(result.current.rightSidebarOpenPreference).toBe(true);
            expect(useShellStore.getState().rightSidebarOpen).toBe(true);
            expect(mocks.setRightSidebarOpenPreference).not.toHaveBeenCalled();

            act(() => {
                result.current.toggleSidePanelOpen();
            });
            expect(mocks.setRightSidebarOpenPreference).not.toHaveBeenCalled();
            expect(useShellStore.getState().rightSidebarOpen).toBe(true);

            unmount();
        }
    });

    it('restores the remembered switch when leaving the channel page', () => {
        const { result, rerender } = renderHook(
            ({ pathname }: { pathname: string }) =>
                useRightSidePanelVisibility(pathname),
            { initialProps: { pathname: '/channel' } }
        );
        expect(result.current.sidePanelOpen).toBe(false);

        rerender({ pathname: '/feed' });
        expect(result.current.sidePanelOpen).toBe(true);
        expect(useShellStore.getState().rightSidebarOpen).toBe(true);
    });

    it('hides the panel on the forced routes when the switch is off too', () => {
        useShellStore.setState({ rightSidebarOpen: false });

        const { result } = renderHook(() =>
            useRightSidePanelVisibility('/mini-bili')
        );

        expect(result.current.sidePanelOpen).toBe(false);
        expect(result.current.rightSidebarOpenPreference).toBe(false);
    });

    it('ignores the toggle on the forced routes', () => {
        const { result } = renderHook(() =>
            useRightSidePanelVisibility('/netease-music')
        );

        act(() => {
            result.current.toggleSidePanelOpen();
        });

        expect(mocks.setRightSidebarOpenPreference).not.toHaveBeenCalled();
        expect(useShellStore.getState().rightSidebarOpen).toBe(true);
    });

    it('toggles through the global preference on a normal route', () => {
        const { result } = renderHook(() =>
            useRightSidePanelVisibility('/charts/mutual')
        );

        act(() => {
            result.current.toggleSidePanelOpen();
        });

        expect(mocks.setRightSidebarOpenPreference).toHaveBeenCalledWith(false);
    });

    it('restores the remembered switch when leaving a forced route', () => {
        const { result, rerender } = renderHook(
            ({ pathname }: { pathname: string }) =>
                useRightSidePanelVisibility(pathname),
            { initialProps: { pathname: '/mini-bili' } }
        );
        expect(result.current.sidePanelOpen).toBe(false);

        rerender({ pathname: '/feed' });
        expect(result.current.sidePanelOpen).toBe(true);

        // 用户在普通页面手动关掉后再进强制收起的页面：离开时仍然是关的。
        act(() => {
            useShellStore.setState({ rightSidebarOpen: false });
        });
        rerender({ pathname: '/netease-music' });
        expect(result.current.sidePanelOpen).toBe(false);

        rerender({ pathname: '/feed' });
        expect(result.current.sidePanelOpen).toBe(false);
    });

    it('starts hidden when the app boots straight into a forced route', () => {
        // 启动时恢复上次的页面：首帧就在小B站，右栏同样不显示。
        const { result } = renderHook(() =>
            useRightSidePanelVisibility('/mini-bili')
        );

        expect(result.current.sidePanelOpen).toBe(false);
        expect(result.current.sidePanelForcedHidden).toBe(true);
        expect(useShellStore.getState().rightSidebarOpen).toBe(true);
    });

    it('stays hidden on the entry frame of / while the redirect is pending', () => {
        // `/` 上的重定向要到 effect 里才发生：这一帧按「将要恢复到的页面」判断，
        // 否则强制收起的页面会先闪一帧右栏。
        for (const rememberedRoute of [
            '/mini-bili',
            '/netease-music',
            '/channel'
        ]) {
            useNavigationCacheStore.setState({ lastRoute: rememberedRoute });

            const { result, unmount } = renderHook(() =>
                useRightSidePanelVisibility('/')
            );

            expect(result.current.sidePanelOpen).toBe(false);
            expect(result.current.sidePanelForcedHidden).toBe(true);
            expect(useShellStore.getState().rightSidebarOpen).toBe(true);
            expect(mocks.setRightSidebarOpenPreference).not.toHaveBeenCalled();

            act(() => {
                result.current.toggleSidePanelOpen();
            });
            expect(mocks.setRightSidebarOpenPreference).not.toHaveBeenCalled();

            unmount();
        }
    });

    it('still shows the panel on the entry frame of / for a normal page', () => {
        useNavigationCacheStore.setState({ lastRoute: '/feed' });

        const { result } = renderHook(() => useRightSidePanelVisibility('/'));

        expect(result.current.sidePanelOpen).toBe(true);
        expect(result.current.sidePanelForcedHidden).toBe(false);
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
});
