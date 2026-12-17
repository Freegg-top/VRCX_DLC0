// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useVideoFullscreen, type VideoFullscreen } from './useVideoFullscreen';

const windowMocks = vi.hoisted(() => ({
    getCurrentWindow: vi.fn()
}));

vi.mock('@tauri-apps/api/window', () => ({
    getCurrentWindow: windowMocks.getCurrentWindow
}));

type FakeHostWindow = {
    setFullscreen: ReturnType<typeof vi.fn>;
    isFullscreen: ReturnType<typeof vi.fn>;
    onResized: ReturnType<typeof vi.fn>;
};

let host: FakeHostWindow;
let api: VideoFullscreen;
let requestFullscreen: ReturnType<typeof vi.fn>;
let exitFullscreen: ReturnType<typeof vi.fn>;

/** 用真实的 ref 挂载：卸载时 React 会把 ref 置空，hook 靠这个判断自己已经卸载。 */
function Harness() {
    const ref = useRef<HTMLDivElement>(null);
    const fullscreen = useVideoFullscreen(ref);
    useEffect(() => {
        api = fullscreen;
    });
    return <div ref={ref} data-testid="player" />;
}

function setFullscreenElement(element: Element | null) {
    Object.defineProperty(document, 'fullscreenElement', {
        configurable: true,
        value: element
    });
    document.dispatchEvent(new Event('fullscreenchange'));
}

function renderFullscreen() {
    return render(<Harness />);
}

beforeEach(() => {
    host = {
        setFullscreen: vi.fn(() => Promise.resolve()),
        isFullscreen: vi.fn(() => Promise.resolve(true)),
        onResized: vi.fn(() => Promise.resolve(() => undefined))
    };
    windowMocks.getCurrentWindow.mockReset();
    windowMocks.getCurrentWindow.mockReturnValue(host);
    requestFullscreen = vi.fn(function request(this: Element) {
        setFullscreenElement(this);
        return Promise.resolve();
    });
    exitFullscreen = vi.fn(() => {
        setFullscreenElement(null);
        return Promise.resolve();
    });
    Object.defineProperty(Element.prototype, 'requestFullscreen', {
        configurable: true,
        value: requestFullscreen
    });
    Object.defineProperty(document, 'exitFullscreen', {
        configurable: true,
        value: exitFullscreen
    });
    setFullscreenElement(null);
});

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

describe('useVideoFullscreen with the Tauri window API', () => {
    it('enters and leaves window fullscreen', async () => {
        renderFullscreen();
        expect(api.mode).toBe('normal');
        expect(api.layoutFullscreen).toBe(false);

        act(() => {
            api.toggleWindowFullscreen();
        });
        await waitFor(() => {
            expect(api.mode).toBe('window');
        });
        expect(host.setFullscreen).toHaveBeenCalledWith(true);
        expect(api.layoutFullscreen).toBe(true);

        act(() => {
            api.toggleWindowFullscreen();
        });
        await waitFor(() => {
            expect(api.mode).toBe('normal');
        });
        expect(host.setFullscreen).toHaveBeenLastCalledWith(false);
    });

    it('toggles web fullscreen as layout only', () => {
        renderFullscreen();
        act(() => {
            api.toggleWebFullscreen();
        });
        expect(api.mode).toBe('web');
        expect(api.layoutFullscreen).toBe(true);
        act(() => {
            api.toggleWebFullscreen();
        });
        expect(api.mode).toBe('normal');
        expect(host.setFullscreen).not.toHaveBeenCalled();
    });

    it('returns to web fullscreen after leaving window fullscreen', async () => {
        renderFullscreen();
        act(() => {
            api.toggleWebFullscreen();
            api.toggleWindowFullscreen();
        });
        await waitFor(() => {
            expect(api.mode).toBe('window');
        });
        act(() => {
            api.exitFullscreen();
        });
        expect(api.mode).toBe('web');
        expect(host.setFullscreen).toHaveBeenLastCalledWith(false);
    });

    it('leaves window fullscreen to the normal layout when web fullscreen is toggled', async () => {
        renderFullscreen();
        act(() => {
            api.toggleWebFullscreen();
            api.toggleWindowFullscreen();
        });
        await waitFor(() => {
            expect(api.mode).toBe('window');
        });
        act(() => {
            api.toggleWebFullscreen();
        });
        expect(api.mode).toBe('normal');
        expect(host.setFullscreen).toHaveBeenLastCalledWith(false);
    });

    it('does nothing on Escape in the normal layout', () => {
        renderFullscreen();
        act(() => {
            api.exitFullscreen();
        });
        expect(api.mode).toBe('normal');
        expect(host.setFullscreen).not.toHaveBeenCalled();
    });

    it('syncs when the window leaves fullscreen by other means', async () => {
        renderFullscreen();
        act(() => {
            api.toggleWindowFullscreen();
        });
        await waitFor(() => {
            expect(api.mode).toBe('window');
        });
        const onResized = host.onResized.mock.calls.at(-1)?.[0] as () => void;
        expect(onResized).toBeTypeOf('function');

        host.isFullscreen.mockResolvedValue(false);
        await act(async () => {
            onResized();
        });
        expect(api.mode).toBe('normal');
        // 窗口本来就已经退出了：不要再发一次退出指令。
        expect(host.setFullscreen).toHaveBeenCalledTimes(1);
    });

    it('syncs when the window regains focus outside fullscreen', async () => {
        renderFullscreen();
        act(() => {
            api.toggleWindowFullscreen();
        });
        await waitFor(() => {
            expect(api.mode).toBe('window');
        });
        host.isFullscreen.mockResolvedValue(false);
        await act(async () => {
            window.dispatchEvent(new Event('focus'));
        });
        await waitFor(() => {
            expect(api.mode).toBe('normal');
        });
    });

    it('keeps window fullscreen while the window reports it is still fullscreen', async () => {
        renderFullscreen();
        act(() => {
            api.toggleWindowFullscreen();
        });
        await waitFor(() => {
            expect(api.mode).toBe('window');
        });
        const onResized = host.onResized.mock.calls.at(-1)?.[0] as () => void;
        await act(async () => {
            onResized();
        });
        expect(api.mode).toBe('window');
    });

    it('restores the window when the player unmounts in window fullscreen', async () => {
        const { unmount } = renderFullscreen();
        act(() => {
            api.toggleWindowFullscreen();
        });
        await waitFor(() => {
            expect(api.mode).toBe('window');
        });
        unmount();
        expect(host.setFullscreen).toHaveBeenLastCalledWith(false);
    });

    it('restores the window when the player unmounts while entering', async () => {
        let release: (() => void) | null = null;
        host.setFullscreen.mockImplementation(
            () =>
                new Promise<void>((resolve) => {
                    release = resolve;
                })
        );
        const { unmount } = renderFullscreen();
        act(() => {
            api.toggleWindowFullscreen();
        });
        await waitFor(() => {
            expect(host.setFullscreen).toHaveBeenCalledTimes(1);
        });
        unmount();
        await act(async () => {
            release?.();
        });
        expect(host.setFullscreen).toHaveBeenCalledTimes(2);
        expect(host.setFullscreen).toHaveBeenLastCalledWith(false);
    });

    it('undoes a stale enter request that the user already left', async () => {
        let release: (() => void) | null = null;
        host.setFullscreen.mockImplementationOnce(
            () =>
                new Promise<void>((resolve) => {
                    release = resolve;
                })
        );
        renderFullscreen();
        act(() => {
            api.toggleWindowFullscreen();
        });
        await waitFor(() => {
            expect(host.setFullscreen).toHaveBeenCalledTimes(1);
        });
        act(() => {
            api.toggleWebFullscreen();
        });
        await act(async () => {
            release?.();
        });
        expect(api.mode).toBe('web');
        expect(host.setFullscreen).toHaveBeenLastCalledWith(false);
    });
});

describe('useVideoFullscreen without the Tauri window API', () => {
    it('falls back to element fullscreen', async () => {
        windowMocks.getCurrentWindow.mockImplementation(() => {
            throw new Error('not in Tauri');
        });
        renderFullscreen();
        act(() => {
            api.toggleWindowFullscreen();
        });
        await waitFor(() => {
            expect(api.mode).toBe('window');
        });
        expect(requestFullscreen).toHaveBeenCalledTimes(1);
        expect(host.setFullscreen).not.toHaveBeenCalled();

        act(() => {
            setFullscreenElement(null);
        });
        expect(api.mode).toBe('normal');
    });

    it('falls back to element fullscreen when the window call fails', async () => {
        host.setFullscreen.mockRejectedValue(new Error('denied'));
        renderFullscreen();
        act(() => {
            api.toggleWindowFullscreen();
        });
        await waitFor(() => {
            expect(api.mode).toBe('window');
        });
        expect(requestFullscreen).toHaveBeenCalledTimes(1);

        act(() => {
            api.exitFullscreen();
        });
        expect(api.mode).toBe('normal');
        expect(exitFullscreen).toHaveBeenCalledTimes(1);
    });

    it('leaves element fullscreen when the player unmounts', async () => {
        windowMocks.getCurrentWindow.mockReturnValue(null);
        const { unmount } = renderFullscreen();
        act(() => {
            api.toggleWindowFullscreen();
        });
        await waitFor(() => {
            expect(api.mode).toBe('window');
        });
        expect(document.fullscreenElement).toBe(screen.getByTestId('player'));
        unmount();
        expect(exitFullscreen).toHaveBeenCalledTimes(1);
    });

    it('stays in the current layout when nothing can go fullscreen', async () => {
        windowMocks.getCurrentWindow.mockReturnValue(null);
        Object.defineProperty(Element.prototype, 'requestFullscreen', {
            configurable: true,
            value: undefined
        });
        renderFullscreen();
        act(() => {
            api.toggleWebFullscreen();
            api.toggleWindowFullscreen();
        });
        await act(async () => {
            await Promise.resolve();
        });
        expect(api.mode).toBe('web');
    });
});
