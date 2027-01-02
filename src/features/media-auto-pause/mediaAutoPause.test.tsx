// @vitest-environment jsdom

import { act, render, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    getBool: vi.fn(),
    setBool: vi.fn(),
    suspend: vi.fn(),
    resume: vi.fn(),
    listeningTogether: false
}));

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getBool: mocks.getBool,
        setBool: mocks.setBool
    }
}));

vi.mock(
    '@/features/netease-music/player/neteasePlayerStore',
    async (importOriginal) => {
        const actual =
            await importOriginal<
                typeof import('@/features/netease-music/player/neteasePlayerStore')
            >();
        return {
            ...actual,
            suspendNeteasePlayerForGame: mocks.suspend,
            resumeNeteasePlayerFromGame: mocks.resume
        };
    }
);

vi.mock('@/features/party/group/ui/useGroupListenState', () => ({
    useListeningTogether: () => mocks.listeningTogether
}));

import { useRuntimeStore } from '@/state/runtimeStore';

import { MediaAutoPauseHost } from './MediaAutoPauseHost';
import {
    DEFAULT_MEDIA_AUTO_PAUSE_ENABLED,
    DEFAULT_MEDIA_BACKGROUND_PLAYBACK,
    MEDIA_AUTO_PAUSE_CONFIG_KEY,
    MEDIA_BACKGROUND_PLAYBACK_CONFIG_KEY,
    resetMediaAutoPauseForTests,
    useIsMediaAutoPaused,
    useMediaAutoPauseStore
} from './mediaAutoPauseStore';

function setGameRunning(running: boolean) {
    useRuntimeStore.getState().setGameState({ isGameRunning: running });
}

describe('mediaAutoPauseStore', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetMediaAutoPauseForTests();
        setGameRunning(false);
        mocks.listeningTogether = false;
        mocks.getBool.mockImplementation(
            async (_key: string, fallback: boolean) => fallback
        );
        mocks.setBool.mockResolvedValue(undefined);
        mocks.suspend.mockReturnValue(false);
    });

    it('defaults to auto-pause on and background playback off', async () => {
        expect(DEFAULT_MEDIA_AUTO_PAUSE_ENABLED).toBe(true);
        expect(DEFAULT_MEDIA_BACKGROUND_PLAYBACK).toBe(false);

        await act(async () => {
            await useMediaAutoPauseStore.getState().hydrate();
        });

        const state = useMediaAutoPauseStore.getState();
        expect(state.loaded).toBe(true);
        expect(state.autoPauseEnabled).toBe(true);
        expect(state.backgroundPlayback).toBe(false);
        expect(mocks.getBool).toHaveBeenCalledWith(
            MEDIA_AUTO_PAUSE_CONFIG_KEY,
            true
        );
        expect(mocks.getBool).toHaveBeenCalledWith(
            MEDIA_BACKGROUND_PLAYBACK_CONFIG_KEY,
            false
        );
    });

    it('hydrates persisted switches and falls back to defaults if reading config fails', async () => {
        mocks.getBool.mockImplementation(async (key: string) => {
            if (key === MEDIA_AUTO_PAUSE_CONFIG_KEY) {
                return false;
            }
            return true;
        });
        await act(async () => {
            await useMediaAutoPauseStore.getState().hydrate();
        });
        expect(useMediaAutoPauseStore.getState()).toMatchObject({
            loaded: true,
            autoPauseEnabled: false,
            backgroundPlayback: true
        });

        resetMediaAutoPauseForTests();
        mocks.getBool.mockRejectedValue(new Error('config unavailable'));
        await act(async () => {
            await useMediaAutoPauseStore.getState().hydrate();
        });
        expect(useMediaAutoPauseStore.getState()).toMatchObject({
            loaded: true,
            autoPauseEnabled: true,
            backgroundPlayback: false
        });
    });

    it('persists both switches and clears session resume when they are turned off', async () => {
        await act(async () => {
            await useMediaAutoPauseStore.getState().hydrate();
        });
        useMediaAutoPauseStore.getState().resumeForSession('bili');
        useMediaAutoPauseStore.getState().resumeForSession('netease');

        act(() => {
            useMediaAutoPauseStore.getState().setBackgroundPlayback(true);
        });
        expect(mocks.setBool).toHaveBeenCalledWith(
            MEDIA_BACKGROUND_PLAYBACK_CONFIG_KEY,
            true
        );
        // 打开后台播放不清掉本次恢复标记；关掉才清。
        expect(useMediaAutoPauseStore.getState().sessionResumed).toEqual({
            bili: true,
            netease: true
        });

        act(() => {
            useMediaAutoPauseStore.getState().setBackgroundPlayback(false);
        });
        expect(useMediaAutoPauseStore.getState().backgroundPlayback).toBe(
            false
        );
        expect(useMediaAutoPauseStore.getState().sessionResumed).toEqual({
            bili: false,
            netease: false
        });

        act(() => {
            useMediaAutoPauseStore.getState().setAutoPauseEnabled(false);
        });
        expect(mocks.setBool).toHaveBeenCalledWith(
            MEDIA_AUTO_PAUSE_CONFIG_KEY,
            false
        );
        expect(useMediaAutoPauseStore.getState().autoPauseEnabled).toBe(false);
    });
});

describe('useIsMediaAutoPaused', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetMediaAutoPauseForTests();
        setGameRunning(false);
        mocks.getBool.mockImplementation(
            async (_key: string, fallback: boolean) => fallback
        );
        mocks.setBool.mockResolvedValue(undefined);
    });

    it('pauses only while VRChat runs with auto-pause on, background off, and no session resume', async () => {
        const { result } = renderHook(() => useIsMediaAutoPaused('bili'));
        await waitFor(() =>
            expect(useMediaAutoPauseStore.getState().loaded).toBe(true)
        );
        expect(result.current).toBe(false);

        act(() => setGameRunning(true));
        expect(result.current).toBe(true);

        act(() => {
            useMediaAutoPauseStore.getState().setBackgroundPlayback(true);
        });
        expect(result.current).toBe(false);

        act(() => {
            useMediaAutoPauseStore.getState().setBackgroundPlayback(false);
        });
        expect(result.current).toBe(true);

        act(() => {
            useMediaAutoPauseStore.getState().resumeForSession('bili');
        });
        expect(result.current).toBe(false);
        // 每个页面独立：B 站本次恢复不影响网易云。
        const netease = renderHook(() => useIsMediaAutoPaused('netease'));
        expect(netease.result.current).toBe(true);

        act(() => {
            useMediaAutoPauseStore.getState().setAutoPauseEnabled(false);
        });
        expect(result.current).toBe(false);
        expect(netease.result.current).toBe(false);

        act(() => {
            useMediaAutoPauseStore.getState().setAutoPauseEnabled(true);
            useMediaAutoPauseStore.getState().clearSessionResumed();
            setGameRunning(false);
        });
        expect(result.current).toBe(false);
    });

    it('uses the default-on pause as a placeholder until config is loaded while VRChat is running', () => {
        setGameRunning(true);
        const { result } = renderHook(() => useIsMediaAutoPaused('bili'));
        // hydrate 还没返回时先占位，不让重页面先挂载发请求。
        expect(useMediaAutoPauseStore.getState().loaded).toBe(false);
        expect(result.current).toBe(true);
    });
});

describe('MediaAutoPauseHost', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetMediaAutoPauseForTests();
        setGameRunning(false);
        mocks.listeningTogether = false;
        mocks.getBool.mockImplementation(
            async (_key: string, fallback: boolean) => fallback
        );
        mocks.setBool.mockResolvedValue(undefined);
        mocks.suspend.mockReturnValue(true);
    });

    it('suspends NetEase while VRChat runs, shows a restored notice, and never auto-resumes', async () => {
        const view = render(<MediaAutoPauseHost />);
        await waitFor(() =>
            expect(useMediaAutoPauseStore.getState().loaded).toBe(true)
        );

        act(() => setGameRunning(true));
        view.rerender(<MediaAutoPauseHost />);
        expect(mocks.suspend).toHaveBeenCalledTimes(1);
        expect(useMediaAutoPauseStore.getState().neteaseResumeNotice).toBe(
            true
        );
        expect(mocks.resume).not.toHaveBeenCalled();

        // 后台播放打开：解除暂停并允许页面继续运行（不自动续播）。
        act(() => {
            useMediaAutoPauseStore.getState().setBackgroundPlayback(true);
        });
        view.rerender(<MediaAutoPauseHost />);
        expect(mocks.resume).toHaveBeenCalledTimes(1);

        // 再关掉后台播放 → 重新暂停。
        act(() => {
            useMediaAutoPauseStore.getState().setBackgroundPlayback(false);
        });
        view.rerender(<MediaAutoPauseHost />);
        expect(mocks.suspend).toHaveBeenCalledTimes(2);

        // 退出游戏：解除暂停、清掉本次恢复标记，但「已恢复」提示保留给页面呈现。
        act(() => setGameRunning(false));
        view.rerender(<MediaAutoPauseHost />);
        expect(mocks.resume).toHaveBeenCalledTimes(2);
        expect(useMediaAutoPauseStore.getState().neteaseResumeNotice).toBe(
            true
        );
    });

    it('does not suspend NetEase while listening together in a channel', async () => {
        mocks.listeningTogether = true;
        const view = render(<MediaAutoPauseHost />);
        await waitFor(() =>
            expect(useMediaAutoPauseStore.getState().loaded).toBe(true)
        );

        act(() => setGameRunning(true));
        view.rerender(<MediaAutoPauseHost />);
        expect(mocks.suspend).not.toHaveBeenCalled();
        expect(useMediaAutoPauseStore.getState().neteaseResumeNotice).toBe(
            false
        );

        // 退出一起听且 VRChat 仍运行 → 这时才自动暂停网易云。
        mocks.listeningTogether = false;
        view.rerender(<MediaAutoPauseHost />);
        expect(mocks.suspend).toHaveBeenCalledTimes(1);
    });
});
