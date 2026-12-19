// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor,
    within
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BiliPlayer } from './BiliPlayer';
import { PLAYER_STORAGE_KEYS } from './playerSettings';
import type { BiliPlayerHandle } from './playerTypes';

const commandMocks = vi.hoisted(() => ({
    biliDanmaku: vi.fn()
}));

const windowMocks = vi.hoisted(() => ({
    isFullscreen: vi.fn(() => Promise.resolve(true)),
    onResized: vi.fn((_callback: () => void) =>
        Promise.resolve(() => undefined)
    ),
    setFullscreen: vi.fn(() => Promise.resolve())
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: { biliDanmaku: commandMocks.biliDanmaku }
}));

vi.mock('@tauri-apps/api/window', () => ({
    getCurrentWindow: () => windowMocks
}));

type MediaState = {
    currentTime: number;
    duration: number;
    ended: boolean;
    muted: boolean;
    paused: boolean;
    volume: number;
};

const mediaStates = new WeakMap<HTMLMediaElement, MediaState>();
const mediaMocks = {
    load: vi.fn(),
    pause: vi.fn(),
    play: vi.fn()
};

function stateOf(element: HTMLMediaElement): MediaState {
    let state = mediaStates.get(element);
    if (!state) {
        state = {
            currentTime: 0,
            duration: 120,
            ended: false,
            muted: false,
            paused: true,
            volume: 1
        };
        mediaStates.set(element, state);
    }
    return state;
}

/** jsdom 没有真正的播放：把媒体元素的属性换成可读写的假实现。 */
function installMediaElementMocks() {
    mediaMocks.play = vi.fn(function play(this: HTMLMediaElement) {
        const state = stateOf(this);
        state.paused = false;
        state.ended = false;
        this.dispatchEvent(new Event('play'));
        return Promise.resolve();
    });
    mediaMocks.pause = vi.fn(function pause(this: HTMLMediaElement) {
        const state = stateOf(this);
        state.paused = true;
        this.dispatchEvent(new Event('pause'));
    });
    mediaMocks.load = vi.fn(function load(this: HTMLMediaElement) {
        this.dispatchEvent(new Event('loadstart'));
    });
    Object.defineProperties(HTMLMediaElement.prototype, {
        currentTime: {
            configurable: true,
            get(this: HTMLMediaElement) {
                return stateOf(this).currentTime;
            },
            set(this: HTMLMediaElement, value: number) {
                stateOf(this).currentTime = value;
                this.dispatchEvent(new Event('timeupdate'));
            }
        },
        duration: {
            configurable: true,
            get(this: HTMLMediaElement) {
                return stateOf(this).duration;
            }
        },
        ended: {
            configurable: true,
            get(this: HTMLMediaElement) {
                return stateOf(this).ended;
            }
        },
        muted: {
            configurable: true,
            get(this: HTMLMediaElement) {
                return stateOf(this).muted;
            },
            set(this: HTMLMediaElement, value: boolean) {
                stateOf(this).muted = value;
            }
        },
        paused: {
            configurable: true,
            get(this: HTMLMediaElement) {
                return stateOf(this).paused;
            }
        },
        play: { configurable: true, value: mediaMocks.play },
        pause: { configurable: true, value: mediaMocks.pause },
        load: { configurable: true, value: mediaMocks.load },
        volume: {
            configurable: true,
            get(this: HTMLMediaElement) {
                return stateOf(this).volume;
            },
            set(this: HTMLMediaElement, value: number) {
                stateOf(this).volume = value;
            }
        }
    });
}

const canvasMocks = {
    clearRect: vi.fn(),
    drawImage: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn((text: string) => ({ width: text.length * 10 })),
    scale: vi.fn(),
    strokeText: vi.fn()
};

function createFakeContext(): CanvasRenderingContext2D {
    return {
        ...canvasMocks,
        fillStyle: '',
        font: '',
        globalAlpha: 1,
        lineJoin: 'round',
        lineWidth: 1,
        strokeStyle: '',
        textBaseline: 'middle'
    } as unknown as CanvasRenderingContext2D;
}

const DANMAKU_RESULT = {
    count: 2,
    items: [
        { time: 0, mode: 1, size: 25, color: 16777215, text: '第一条' },
        { time: 0.5, mode: 5, size: 25, color: 16711680, text: '第二条' }
    ]
};

function renderPlayer(props: Partial<Parameters<typeof BiliPlayer>[0]> = {}) {
    const view = render(
        <BiliPlayer
            src="https://example.test/video.mp4"
            title="测试视频"
            {...props}
        />
    );
    const player = screen.getByTestId('bili-player');
    const video = screen.getByTestId<HTMLVideoElement>('bili-player-video');
    return { ...view, player, video };
}

function markReady(video: HTMLVideoElement) {
    fireEvent.loadedMetadata(video);
    fireEvent.canPlay(video);
}

/** Base UI 的滑杆在 jsdom 里量不出尺寸，滑块是隐藏的：直接改它内部的 range 输入框。 */
function rangeInputOf(testId: string): HTMLInputElement {
    const input = screen
        .getByTestId(testId)
        .querySelector<HTMLInputElement>('input[type="range"]');
    if (!input) {
        throw new Error(`no range input in ${testId}`);
    }
    return input;
}

function volumeRangeInput(): HTMLInputElement {
    return rangeInputOf('bili-player-volume-slider');
}

function storedDanmakuSettings(): Record<string, unknown> {
    return JSON.parse(
        localStorage.getItem(PLAYER_STORAGE_KEYS.danmaku) ?? '{}'
    ) as Record<string, unknown>;
}

beforeEach(() => {
    localStorage.clear();
    commandMocks.biliDanmaku.mockReset();
    commandMocks.biliDanmaku.mockResolvedValue(DANMAKU_RESULT);
    windowMocks.isFullscreen.mockReset();
    windowMocks.isFullscreen.mockResolvedValue(true);
    windowMocks.onResized.mockReset();
    windowMocks.onResized.mockResolvedValue(() => undefined);
    windowMocks.setFullscreen.mockReset();
    windowMocks.setFullscreen.mockResolvedValue(undefined);
    installMediaElementMocks();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() =>
        createFakeContext()
    );
    for (const mock of Object.values(canvasMocks)) {
        mock.mockClear();
    }
});

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe('BiliPlayer video element', () => {
    it('uses custom controls and hides every native download entry', () => {
        const { video } = renderPlayer({
            poster: 'https://example.test/p.jpg'
        });
        expect(video.controls).toBe(false);
        expect(video.getAttribute('controlslist')).toBe('nodownload');
        expect(video.hasAttribute('disablepictureinpicture')).toBe(true);
        expect(video.hasAttribute('download')).toBe(false);
        expect(video.getAttribute('poster')).toBe('https://example.test/p.jpg');
        expect(video.playsInline).toBe(true);

        const contextMenu = new Event('contextmenu', {
            bubbles: true,
            cancelable: true
        });
        video.dispatchEvent(contextMenu);
        expect(contextMenu.defaultPrevented).toBe(true);
        expect(screen.getByTestId('bili-player-play')).toBeTruthy();
    });

    it('shows a spinner until the video can play', () => {
        const { video } = renderPlayer();
        expect(screen.getAllByRole('status').length).toBeGreaterThan(0);
        markReady(video);
        expect(screen.queryByRole('status')).toBeNull();
        expect(screen.getByTestId('bili-player-big-play')).toBeTruthy();
    });

    it('shows an error state with a retry that reloads the source', () => {
        const { video } = renderPlayer();
        markReady(video);
        fireEvent.error(video);
        expect(screen.getByTestId('bili-player-error')).toBeTruthy();
        fireEvent.click(screen.getByTestId('bili-player-retry'));
        expect(mediaMocks.load).toHaveBeenCalledTimes(1);
        expect(screen.queryByTestId('bili-player-error')).toBeNull();
        expect(screen.getAllByRole('status').length).toBeGreaterThan(0);
    });
});

describe('BiliPlayer playback controls', () => {
    it('toggles play and pause from the control bar and the video', async () => {
        const user = userEvent.setup();
        const { video } = renderPlayer();
        markReady(video);

        await user.click(screen.getByTestId('bili-player-play'));
        expect(mediaMocks.play).toHaveBeenCalledTimes(1);
        expect(screen.queryByTestId('bili-player-big-play')).toBeNull();

        await user.click(screen.getByTestId('bili-player-play'));
        expect(mediaMocks.pause).toHaveBeenCalledTimes(1);

        await user.click(video);
        expect(mediaMocks.play).toHaveBeenCalledTimes(2);
    });

    it('seeks with the keyboard on the seek bar and by clicking the track', () => {
        const { video } = renderPlayer();
        markReady(video);
        const seek = screen.getByTestId('bili-player-seek');
        expect(seek.getAttribute('aria-valuemax')).toBe('120');

        fireEvent.keyDown(seek, { key: 'ArrowRight' });
        expect(video.currentTime).toBe(5);
        fireEvent.keyDown(seek, { key: 'ArrowLeft' });
        expect(video.currentTime).toBe(0);
        fireEvent.keyDown(seek, { key: 'End' });
        expect(video.currentTime).toBe(120);
        fireEvent.keyDown(seek, { key: 'Home' });
        expect(video.currentTime).toBe(0);

        vi.spyOn(seek, 'getBoundingClientRect').mockReturnValue({
            left: 0,
            width: 200
        } as DOMRect);
        fireEvent.pointerDown(seek, {
            clientX: 50,
            button: 0,
            pointerType: 'mouse'
        });
        fireEvent.pointerUp(seek, { clientX: 50, pointerType: 'mouse' });
        expect(video.currentTime).toBe(30);
        expect(screen.getByTestId('bili-player-time').textContent).toContain(
            '00:30'
        );
    });

    it('shows the time under the pointer while hovering the seek bar', () => {
        const { video } = renderPlayer();
        markReady(video);
        const seek = screen.getByTestId('bili-player-seek');
        vi.spyOn(seek, 'getBoundingClientRect').mockReturnValue({
            left: 0,
            width: 400
        } as DOMRect);
        fireEvent.pointerMove(seek, { clientX: 100 });
        expect(seek.textContent).toContain('00:30');
        fireEvent.pointerLeave(seek);
        expect(seek.textContent).not.toContain('00:30');
    });
});

describe('BiliPlayer volume', () => {
    it('applies the stored volume to the video and persists changes', async () => {
        localStorage.setItem(PLAYER_STORAGE_KEYS.volume, '35');
        const { video, unmount } = renderPlayer();
        markReady(video);
        expect(video.volume).toBeCloseTo(0.35);

        fireEvent.change(volumeRangeInput(), { target: { value: '36' } });
        await waitFor(() => {
            expect(video.volume).toBeCloseTo(0.36);
        });
        expect(localStorage.getItem(PLAYER_STORAGE_KEYS.volume)).toBe('36');

        unmount();
        renderPlayer();
        expect(
            screen.getByTestId<HTMLVideoElement>('bili-player-video').volume
        ).toBeCloseTo(0.36);
    });

    it('toggles mute from the speaker button and persists it', async () => {
        const user = userEvent.setup();
        const { video, unmount } = renderPlayer();
        markReady(video);

        await user.click(screen.getByTestId('bili-player-mute'));
        expect(video.muted).toBe(true);
        expect(localStorage.getItem(PLAYER_STORAGE_KEYS.muted)).toBe('true');

        unmount();
        const { video: nextVideo } = renderPlayer();
        expect(nextVideo.muted).toBe(true);
        expect(
            screen.getByTestId('bili-player-mute').getAttribute('aria-pressed')
        ).toBe('true');
    });

    it('unmutes when the volume slider is dragged while muted', async () => {
        const { video } = renderPlayer();
        markReady(video);
        fireEvent.click(screen.getByTestId('bili-player-mute'));
        expect(video.muted).toBe(true);

        fireEvent.change(volumeRangeInput(), { target: { value: '40' } });
        await waitFor(() => {
            expect(video.muted).toBe(false);
        });
        expect(video.volume).toBeCloseTo(0.4);
    });
});

describe('BiliPlayer keyboard shortcuts', () => {
    it('stays inert while the player is neither focused nor hovered', () => {
        const { video } = renderPlayer();
        markReady(video);
        fireEvent.keyDown(document.body, { key: ' ' });
        fireEvent.keyDown(document.body, { key: 'ArrowRight' });
        expect(mediaMocks.play).not.toHaveBeenCalled();
        expect(video.currentTime).toBe(0);
    });

    it('handles play, seek, volume and mute while hovered', () => {
        const { player, video } = renderPlayer();
        markReady(video);
        fireEvent.pointerOver(player);

        fireEvent.keyDown(document.body, { key: ' ' });
        expect(mediaMocks.play).toHaveBeenCalledTimes(1);

        stateOf(video).currentTime = 20;
        fireEvent.keyDown(document.body, { key: 'ArrowRight' });
        expect(video.currentTime).toBe(25);
        fireEvent.keyDown(document.body, { key: 'ArrowLeft' });
        expect(video.currentTime).toBe(20);

        // 默认音量 50%：方向键每次调 5%。
        fireEvent.keyDown(document.body, { key: 'ArrowDown' });
        expect(video.volume).toBeCloseTo(0.45);
        fireEvent.keyDown(document.body, { key: 'ArrowUp' });
        expect(video.volume).toBeCloseTo(0.5);

        fireEvent.keyDown(document.body, { key: 'm' });
        expect(video.muted).toBe(true);
    });

    it('handles shortcuts while the player itself has focus', () => {
        const { player, video } = renderPlayer();
        markReady(video);
        player.focus();
        fireEvent.keyDown(player, { key: ' ' });
        expect(mediaMocks.play).toHaveBeenCalledTimes(1);
    });

    it('leaves arrow keys and space to a focused slider', () => {
        const { player, video } = renderPlayer();
        markReady(video);
        stateOf(video).currentTime = 20;
        fireEvent.pointerOver(player);

        const input = screen
            .getByTestId('bili-player-volume-slider')
            .querySelector<HTMLInputElement>('input[type="range"]');
        if (!input) {
            throw new Error('volume slider input missing');
        }
        // 滑杆自己处理方向键：播放器不能跟着跳进度。
        fireEvent.keyDown(input, { key: 'ArrowLeft' });
        expect(video.currentTime).toBe(20);
        fireEvent.keyDown(input, { key: ' ' });
        expect(mediaMocks.play).not.toHaveBeenCalled();
    });

    it('leaves arrow keys to the segmented options in the danmaku panel', async () => {
        const user = userEvent.setup();
        const { player, video } = renderPlayer({ cid: 7 });
        markReady(video);
        stateOf(video).currentTime = 20;
        fireEvent.pointerOver(player);
        await user.click(screen.getByTestId('bili-player-danmaku-settings'));
        const option = within(
            await screen.findByTestId('bili-danmaku-area')
        ).getByText('view.mini_bili.player_danmaku_area_half');

        // 分段控件里方向键是在选项之间移动焦点：播放器不能跟着跳进度。
        fireEvent.keyDown(option, { key: 'ArrowRight' });
        expect(video.currentTime).toBe(20);
    });

    it('never hijacks modifier combinations or typing in the keyword field', async () => {
        const user = userEvent.setup();
        const { player, video } = renderPlayer({ cid: 42 });
        markReady(video);
        fireEvent.pointerOver(player);

        fireEvent.keyDown(document.body, { key: 'ArrowRight', ctrlKey: true });
        fireEvent.keyDown(document.body, { key: 'm', metaKey: true });
        fireEvent.keyDown(document.body, { key: ' ', altKey: true });
        expect(video.currentTime).toBe(0);
        expect(video.muted).toBe(false);
        expect(mediaMocks.play).not.toHaveBeenCalled();

        await user.click(screen.getByTestId('bili-player-danmaku-settings'));
        const input = await screen.findByTestId('bili-danmaku-keyword-input');
        await user.type(input, 'm ');
        expect(mediaMocks.play).not.toHaveBeenCalled();
        expect(video.muted).toBe(false);
        expect((input as HTMLInputElement).value).toBe('m ');
    });
});

describe('BiliPlayer fullscreen', () => {
    it('moves the player to the window layer for web fullscreen and back', async () => {
        const user = userEvent.setup();
        const { player, video } = renderPlayer();
        markReady(video);
        const slot = screen.getByTestId('bili-player-slot');
        expect(slot.contains(player)).toBe(true);

        await user.click(screen.getByTestId('bili-player-web-fullscreen'));
        expect(player.parentElement?.parentElement).toBe(document.body);
        expect(player.className).toContain('fixed');
        expect(player.getAttribute('data-fullscreen-mode')).toBe('web');
        expect(screen.getByTestId('bili-player-exit-fullscreen')).toBeTruthy();
        // 同一个视频元素，没有重建。
        expect(screen.getByTestId('bili-player-video')).toBe(video);

        await user.click(screen.getByTestId('bili-player-exit-fullscreen'));
        expect(slot.contains(player)).toBe(true);
        expect(player.getAttribute('data-fullscreen-mode')).toBe('normal');
        expect(screen.queryByTestId('bili-player-exit-fullscreen')).toBeNull();
    });

    it('toggles web fullscreen by double-clicking the video', () => {
        const { player, video } = renderPlayer();
        markReady(video);
        fireEvent.doubleClick(video);
        expect(player.getAttribute('data-fullscreen-mode')).toBe('web');
        fireEvent.doubleClick(video);
        expect(player.getAttribute('data-fullscreen-mode')).toBe('normal');
    });

    it('leaves web fullscreen on Escape without letting the key reach the dialog', () => {
        const { player, video } = renderPlayer();
        markReady(video);
        fireEvent.click(screen.getByTestId('bili-player-web-fullscreen'));
        expect(player.getAttribute('data-fullscreen-mode')).toBe('web');

        const event = new KeyboardEvent('keydown', {
            key: 'Escape',
            bubbles: true,
            cancelable: true
        });
        const seenByDialog = vi.fn();
        document.addEventListener('keydown', seenByDialog);
        act(() => {
            document.body.dispatchEvent(event);
        });
        document.removeEventListener('keydown', seenByDialog);

        expect(player.getAttribute('data-fullscreen-mode')).toBe('normal');
        expect(event.defaultPrevented).toBe(true);
        expect(seenByDialog).not.toHaveBeenCalled();
    });

    it('closes an open panel on Escape before anything else', async () => {
        const user = userEvent.setup();
        const { player, video } = renderPlayer({ cid: 7 });
        markReady(video);
        await user.click(screen.getByTestId('bili-player-web-fullscreen'));
        await user.click(screen.getByTestId('bili-player-danmaku-settings'));
        expect(screen.getByTestId('bili-player-danmaku-panel')).toBeTruthy();

        const seenByDialog = vi.fn();
        document.addEventListener('keydown', seenByDialog);
        fireEvent.keyDown(document.body, { key: 'Escape' });
        document.removeEventListener('keydown', seenByDialog);

        await waitFor(() => {
            expect(
                screen.queryByTestId('bili-player-danmaku-panel')
            ).toBeNull();
        });
        expect(player.getAttribute('data-fullscreen-mode')).toBe('web');
        expect(seenByDialog).not.toHaveBeenCalled();

        fireEvent.keyDown(document.body, { key: 'Escape' });
        expect(player.getAttribute('data-fullscreen-mode')).toBe('normal');
    });

    it('closes an open panel on Escape in the normal layout without reaching the dialog', async () => {
        const user = userEvent.setup();
        const { player, video } = renderPlayer({
            downloadQualities: [{ id: 80, label: '1080P 高清' }]
        });
        markReady(video);
        await user.click(screen.getByTestId('bili-player-download'));
        expect(screen.getByTestId('bili-player-download-panel')).toBeTruthy();

        const seenByDialog = vi.fn();
        document.addEventListener('keydown', seenByDialog);
        fireEvent.keyDown(document.body, { key: 'Escape' });
        document.removeEventListener('keydown', seenByDialog);

        await waitFor(() => {
            expect(
                screen.queryByTestId('bili-player-download-panel')
            ).toBeNull();
        });
        expect(player.getAttribute('data-fullscreen-mode')).toBe('normal');
        expect(seenByDialog).not.toHaveBeenCalled();

        // 没有面板、也不在全屏：Esc 不归播放器管。
        document.addEventListener('keydown', seenByDialog);
        fireEvent.keyDown(document.body, { key: 'Escape' });
        document.removeEventListener('keydown', seenByDialog);
        expect(seenByDialog).toHaveBeenCalledTimes(1);
    });

    it('makes the app window fullscreen and restores it', async () => {
        const user = userEvent.setup();
        const { player, video } = renderPlayer();
        markReady(video);

        await user.click(screen.getByTestId('bili-player-fullscreen'));
        await waitFor(() => {
            expect(player.getAttribute('data-fullscreen-mode')).toBe('window');
        });
        expect(windowMocks.setFullscreen).toHaveBeenCalledWith(true);
        expect(player.className).toContain('fixed');

        await user.click(screen.getByTestId('bili-player-fullscreen'));
        await waitFor(() => {
            expect(player.getAttribute('data-fullscreen-mode')).toBe('normal');
        });
        expect(windowMocks.setFullscreen).toHaveBeenLastCalledWith(false);
    });

    it('returns to web fullscreen when the window fullscreen is left by other means', async () => {
        const user = userEvent.setup();
        const { player, video } = renderPlayer();
        markReady(video);
        await user.click(screen.getByTestId('bili-player-web-fullscreen'));
        await user.click(screen.getByTestId('bili-player-fullscreen'));
        await waitFor(() => {
            expect(player.getAttribute('data-fullscreen-mode')).toBe('window');
        });

        const onResized = windowMocks.onResized.mock.calls.at(-1)?.[0] as
            | (() => void)
            | undefined;
        expect(onResized).toBeTypeOf('function');
        windowMocks.isFullscreen.mockResolvedValue(false);
        await act(async () => {
            onResized?.();
        });
        expect(player.getAttribute('data-fullscreen-mode')).toBe('web');
        expect(windowMocks.setFullscreen).toHaveBeenCalledTimes(1);
    });

    it('leaves the window fullscreen on Escape', async () => {
        const user = userEvent.setup();
        const { player, video } = renderPlayer();
        markReady(video);
        await user.click(screen.getByTestId('bili-player-fullscreen'));
        await waitFor(() => {
            expect(player.getAttribute('data-fullscreen-mode')).toBe('window');
        });
        fireEvent.keyDown(document.body, { key: 'Escape' });
        await waitFor(() => {
            expect(player.getAttribute('data-fullscreen-mode')).toBe('normal');
        });
        expect(windowMocks.setFullscreen).toHaveBeenLastCalledWith(false);
    });

    it('restores the window when the player unmounts in window fullscreen', async () => {
        const user = userEvent.setup();
        const { player, video, unmount } = renderPlayer();
        markReady(video);
        await user.click(screen.getByTestId('bili-player-fullscreen'));
        await waitFor(() => {
            expect(player.getAttribute('data-fullscreen-mode')).toBe('window');
        });
        unmount();
        expect(windowMocks.setFullscreen).toHaveBeenLastCalledWith(false);
        expect(document.body.querySelector('[data-testid="bili-player"]')).toBe(
            null
        );
    });

    it('shows the title and the uploader entry only in fullscreen layout', async () => {
        const user = userEvent.setup();
        const onOpenUploader = vi.fn();
        const { video } = renderPlayer({ onOpenUploader });
        markReady(video);
        expect(screen.queryByTestId('bili-player-header')).toBeNull();

        await user.click(screen.getByTestId('bili-player-web-fullscreen'));
        expect(screen.getByTestId('bili-player-header').textContent).toContain(
            '测试视频'
        );
        await user.click(screen.getByTestId('bili-player-uploader'));
        expect(onOpenUploader).toHaveBeenCalledTimes(1);
    });
});

describe('BiliPlayer download menu', () => {
    const qualities = [
        { id: 80, label: '1080P 高清' },
        { id: 64, label: '720P 高清' },
        { id: 112, label: '1080P 高码率', disabled: true, reason: '需要大会员' }
    ];

    it('is omitted when no qualities are provided', () => {
        const { video, unmount } = renderPlayer();
        markReady(video);
        expect(screen.queryByTestId('bili-player-download')).toBeNull();
        unmount();
        renderPlayer({ downloadQualities: [] });
        expect(screen.queryByTestId('bili-player-download')).toBeNull();
    });

    it('lists qualities, shows why disabled ones are unavailable and never calls back for them', async () => {
        const user = userEvent.setup();
        const onDownload = vi.fn();
        const { video } = renderPlayer({
            downloadQualities: qualities,
            onDownload
        });
        markReady(video);

        await user.click(screen.getByTestId('bili-player-download'));
        const panel = await screen.findByTestId('bili-player-download-panel');
        expect(panel.textContent).toContain('1080P 高清');
        expect(panel.textContent).toContain('需要大会员');

        const disabled = within(panel).getByTestId('bili-player-download-112');
        expect((disabled as HTMLButtonElement).disabled).toBe(true);
        fireEvent.click(disabled);
        expect(onDownload).not.toHaveBeenCalled();
        expect(screen.getByTestId('bili-player-download-panel')).toBeTruthy();

        await user.click(within(panel).getByTestId('bili-player-download-64'));
        expect(onDownload).toHaveBeenCalledTimes(1);
        expect(onDownload).toHaveBeenCalledWith(64);
        await waitFor(() => {
            expect(
                screen.queryByTestId('bili-player-download-panel')
            ).toBeNull();
        });
    });
});

describe('BiliPlayer danmaku', () => {
    it('loads danmaku only when a cid is given', async () => {
        const { video, unmount } = renderPlayer();
        markReady(video);
        expect(commandMocks.biliDanmaku).not.toHaveBeenCalled();
        unmount();

        renderPlayer({ cid: 4242 });
        await waitFor(() => {
            expect(commandMocks.biliDanmaku).toHaveBeenCalledWith(4242);
        });
    });

    it('draws loaded comments and stops drawing when danmaku are switched off', async () => {
        vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
            width: 640,
            height: 360,
            left: 0,
            top: 0,
            right: 640,
            bottom: 360
        } as DOMRect);
        const { video } = renderPlayer({ cid: 7 });
        markReady(video);
        await waitFor(() => {
            expect(canvasMocks.drawImage).toHaveBeenCalled();
        });
        const drawn = canvasMocks.drawImage.mock.calls.length;

        fireEvent.click(screen.getByTestId('bili-player-danmaku-toggle'));
        expect(storedDanmakuSettings().enabled).toBe(false);
        await waitFor(() => {
            expect(canvasMocks.drawImage.mock.calls.length).toBe(drawn);
        });
        expect(canvasMocks.clearRect).toHaveBeenCalled();
    });

    it('persists every setting from the panel', async () => {
        const user = userEvent.setup();
        const { video, unmount } = renderPlayer({ cid: 7 });
        markReady(video);

        await user.click(screen.getByTestId('bili-player-danmaku-settings'));
        const panel = await screen.findByTestId('bili-player-danmaku-panel');
        const userInPanel = userEvent.setup();

        await userInPanel.click(
            within(panel).getByTestId('bili-danmaku-switch')
        );
        await userInPanel.click(
            within(within(panel).getByTestId('bili-danmaku-area')).getByText(
                'view.mini_bili.player_danmaku_area_quarter'
            )
        );
        await userInPanel.click(
            within(within(panel).getByTestId('bili-danmaku-font')).getByText(
                'view.mini_bili.player_danmaku_font_large'
            )
        );
        await userInPanel.click(
            within(within(panel).getByTestId('bili-danmaku-speed')).getByText(
                'view.mini_bili.player_danmaku_speed_fast'
            )
        );
        await userInPanel.click(
            within(panel).getByRole('checkbox', {
                name: 'view.mini_bili.player_danmaku_block_top'
            })
        );
        fireEvent.change(rangeInputOf('bili-danmaku-opacity'), {
            target: { value: '60' }
        });

        await userInPanel.type(
            within(panel).getByTestId('bili-danmaku-keyword-input'),
            '剧透{Enter}'
        );
        await userInPanel.type(
            within(panel).getByTestId('bili-danmaku-keyword-input'),
            '前方高能'
        );
        await userInPanel.click(
            within(panel).getByTestId('bili-danmaku-keyword-add')
        );

        await waitFor(() => {
            expect(storedDanmakuSettings()).toMatchObject({
                enabled: false,
                area: 'quarter',
                fontSize: 'large',
                speed: 'fast',
                blockTop: true,
                keywords: ['剧透', '前方高能']
            });
        });
        expect(storedDanmakuSettings().opacity).toBeLessThan(100);

        unmount();
        renderPlayer({ cid: 7 });
        fireEvent.click(screen.getByTestId('bili-player-danmaku-settings'));
        const reopened = await screen.findByTestId('bili-player-danmaku-panel');
        expect(
            within(reopened).getByTestId('bili-danmaku-keywords').textContent
        ).toContain('剧透');
        expect(
            within(within(reopened).getByTestId('bili-danmaku-font'))
                .getByText('view.mini_bili.player_danmaku_font_large')
                .getAttribute('aria-pressed')
        ).toBe('true');

        await user.click(
            within(reopened).getAllByLabelText(
                'view.mini_bili.player_danmaku_keyword_remove'
            )[0]
        );
        expect(storedDanmakuSettings().keywords).toEqual(['前方高能']);
    });

    it('offers a reload when loading danmaku failed', async () => {
        const user = userEvent.setup();
        commandMocks.biliDanmaku.mockRejectedValueOnce(new Error('blocked'));
        const { video } = renderPlayer({ cid: 7 });
        markReady(video);

        await user.click(screen.getByTestId('bili-player-danmaku-settings'));
        const reload = await screen.findByTestId('bili-danmaku-reload');
        commandMocks.biliDanmaku.mockResolvedValue(DANMAKU_RESULT);
        await user.click(reload);
        await waitFor(() => {
            expect(commandMocks.biliDanmaku).toHaveBeenCalledTimes(2);
        });
        await waitFor(() => {
            expect(screen.queryByTestId('bili-danmaku-reload')).toBeNull();
        });
    });
});

describe('BiliPlayer control bar visibility', () => {
    it('auto-hides while playing and comes back on pointer activity', () => {
        vi.useFakeTimers();
        const { player, video } = renderPlayer();
        markReady(video);
        const controls = screen.getByTestId('bili-player-controls');
        expect(controls.className).toContain('opacity-100');

        fireEvent.click(screen.getByTestId('bili-player-play'));
        act(() => {
            vi.advanceTimersByTime(2600);
        });
        expect(controls.className).toContain('opacity-0');
        expect(player.className).toContain('cursor-none');

        act(() => {
            vi.advanceTimersByTime(300);
        });
        vi.spyOn(performance, 'now').mockReturnValue(10_000);
        fireEvent.pointerMove(player, { clientX: 10, clientY: 10 });
        expect(controls.className).toContain('opacity-100');

        act(() => {
            vi.advanceTimersByTime(2600);
        });
        expect(controls.className).toContain('opacity-0');

        // 暂停后一直显示。
        fireEvent.click(screen.getByTestId('bili-player-play'));
        expect(controls.className).toContain('opacity-100');
    });

    it('stays visible while the pointer rests on the control bar or a panel is open', () => {
        vi.useFakeTimers();
        const { video } = renderPlayer();
        markReady(video);
        const controls = screen.getByTestId('bili-player-controls');
        fireEvent.click(screen.getByTestId('bili-player-play'));

        fireEvent.pointerEnter(controls);
        act(() => {
            vi.advanceTimersByTime(5000);
        });
        expect(controls.className).toContain('opacity-100');

        fireEvent.pointerLeave(controls);
        act(() => {
            vi.advanceTimersByTime(2600);
        });
        expect(controls.className).toContain('opacity-0');
    });
});

describe('BiliPlayer playback handle', () => {
    it('reports the playback state through the ref', () => {
        const ref = createRef<BiliPlayerHandle>();
        const { video } = renderPlayer({
            ref,
            itemUid: 'item-1',
            bvid: 'BV1handle',
            cid: 42
        });

        expect(ref.current?.getPlaybackState()).toMatchObject({
            uid: 'item-1',
            bvid: 'BV1handle',
            cid: 42,
            positionMs: 0,
            durationMs: 120_000,
            playing: false,
            status: 'loading'
        });

        markReady(video);
        expect(ref.current?.getPlaybackState().status).toBe('ready');

        video.currentTime = 12;
        expect(ref.current?.getPlaybackState().positionMs).toBe(12_000);

        fireEvent.error(video);
        expect(ref.current?.getPlaybackState().status).toBe('error');
    });

    it('applies a requested position and play state', async () => {
        const ref = createRef<BiliPlayerHandle>();
        const { video } = renderPlayer({ ref });
        markReady(video);

        await act(async () => {
            ref.current?.applyPlaybackState({
                positionMs: 30_000,
                playing: true
            });
        });
        expect(video.currentTime).toBe(30);
        expect(video.paused).toBe(false);
        expect(ref.current?.getPlaybackState()).toMatchObject({
            positionMs: 30_000,
            playing: true,
            status: 'ready'
        });

        // 相差不到半个秒时不跳转，只改播放状态。
        await act(async () => {
            ref.current?.applyPlaybackState({
                positionMs: 30_200,
                playing: false
            });
        });
        expect(video.currentTime).toBe(30);
        expect(video.paused).toBe(true);
    });

    it('surfaces a blocked autoplay with the big play button', async () => {
        const user = userEvent.setup();
        const ref = createRef<BiliPlayerHandle>();
        const onPlaybackStateChange = vi.fn();
        const { video } = renderPlayer({ ref, onPlaybackStateChange });
        markReady(video);

        mediaMocks.play.mockImplementationOnce(() =>
            Promise.reject(new Error('NotAllowedError'))
        );
        await act(async () => {
            ref.current?.applyPlaybackState({
                positionMs: 5_000,
                playing: true
            });
        });

        expect(video.paused).toBe(true);
        expect(ref.current?.getPlaybackState().status).toBe('blocked');
        const bigPlay = screen.getByTestId('bili-player-big-play');
        expect(bigPlay.dataset.blocked).toBe('true');
        expect(onPlaybackStateChange.mock.calls.at(-1)?.[0].status).toBe(
            'blocked'
        );

        // 用户点一下大播放键：恢复可播放。
        await user.click(bigPlay);
        expect(ref.current?.getPlaybackState().status).toBe('ready');
        expect(screen.queryByTestId('bili-player-big-play')).toBeNull();
    });

    it('notifies playback changes, throttling progress with a trailing flush', () => {
        vi.useFakeTimers();
        const onPlaybackStateChange = vi.fn();
        const { video } = renderPlayer({ onPlaybackStateChange });

        markReady(video);
        expect(onPlaybackStateChange).toHaveBeenCalled();
        expect(onPlaybackStateChange.mock.calls.at(-1)?.[0].status).toBe(
            'ready'
        );

        onPlaybackStateChange.mockClear();
        video.currentTime = 1;
        video.currentTime = 2;
        expect(onPlaybackStateChange).not.toHaveBeenCalled();

        act(() => {
            vi.advanceTimersByTime(1000);
        });
        expect(onPlaybackStateChange).toHaveBeenCalledTimes(1);
        expect(onPlaybackStateChange.mock.calls.at(-1)?.[0].positionMs).toBe(
            2000
        );

        // 播放 / 暂停立即通知，不受节流限制。
        onPlaybackStateChange.mockClear();
        fireEvent.play(video);
        expect(onPlaybackStateChange).toHaveBeenCalledTimes(1);
        fireEvent.pause(video);
        expect(onPlaybackStateChange).toHaveBeenCalledTimes(2);
    });
});
