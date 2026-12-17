// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LivePlayer, type LivePlayerProps } from './LivePlayer';
import { PLAYER_STORAGE_KEYS } from './playerSettings';

const windowMocks = vi.hoisted(() => ({
    isFullscreen: vi.fn(() => Promise.resolve(true)),
    onResized: vi.fn((_callback: () => void) =>
        Promise.resolve(() => undefined)
    ),
    setFullscreen: vi.fn(() => Promise.resolve())
}));

vi.mock('@tauri-apps/api/window', () => ({
    getCurrentWindow: () => windowMocks
}));

type MediaState = {
    currentTime: number;
    bufferedEnd: number;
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
/** `play()` 的结果：默认成功；测试里可以让它拒绝（浏览器拦截自动播放）。 */
const playBehavior = vi.fn(() => Promise.resolve());

function stateOf(element: HTMLMediaElement): MediaState {
    let state = mediaStates.get(element);
    if (!state) {
        state = {
            currentTime: 0,
            bufferedEnd: 0,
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
        return playBehavior().then(() => {
            stateOf(this).paused = false;
            this.dispatchEvent(new Event('play'));
        });
    });
    mediaMocks.pause = vi.fn(function pause(this: HTMLMediaElement) {
        stateOf(this).paused = true;
        this.dispatchEvent(new Event('pause'));
    });
    mediaMocks.load = vi.fn(function load(this: HTMLMediaElement) {
        this.dispatchEvent(new Event('loadstart'));
    });
    Object.defineProperties(HTMLMediaElement.prototype, {
        buffered: {
            configurable: true,
            get(this: HTMLMediaElement) {
                const end = stateOf(this).bufferedEnd;
                return {
                    length: end > 0 ? 1 : 0,
                    start: () => 0,
                    end: () => end
                };
            }
        },
        currentTime: {
            configurable: true,
            get(this: HTMLMediaElement) {
                return stateOf(this).currentTime;
            },
            set(this: HTMLMediaElement, value: number) {
                stateOf(this).currentTime = value;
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

/** 手动驱动的 requestAnimationFrame。 */
let pending = new Map<number, FrameRequestCallback>();
let nextFrameId = 1;

function stepFrame() {
    const callbacks = [...pending.values()];
    pending = new Map();
    for (const callback of callbacks) {
        callback(0);
    }
}

const BASE_PROPS: LivePlayerProps = {
    urls: ['https://cdn.test/main.m3u8'],
    title: '测试直播',
    danmakuItems: [],
    clock: { now: () => 0 },
    danmakuStatus: 'connected',
    onRetryDanmaku: vi.fn(),
    live: true,
    onRequestPlayUrl: vi.fn()
};

function renderPlayer(props: Partial<LivePlayerProps> = {}) {
    const merged = { ...BASE_PROPS, ...props };
    const view = render(<LivePlayer {...merged} />);
    return {
        ...view,
        player: screen.getByTestId('mini-bili-live-player'),
        video: screen.getByTestId<HTMLVideoElement>(
            'mini-bili-live-player-video'
        ),
        /** 换一组属性重新渲染（同一个播放器，不重建）。 */
        update: (next: Partial<LivePlayerProps>) => {
            view.rerender(<LivePlayer {...merged} {...next} />);
        }
    };
}

beforeEach(() => {
    localStorage.clear();
    playBehavior.mockReset();
    playBehavior.mockResolvedValue(undefined);
    pending = new Map();
    nextFrameId = 1;
    installMediaElementMocks();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
        () =>
            ({
                clearRect: vi.fn(),
                drawImage: vi.fn(),
                fillText: vi.fn(),
                measureText: (text: string) => ({ width: text.length * 10 }),
                scale: vi.fn(),
                strokeText: vi.fn()
            }) as unknown as CanvasRenderingContext2D
    );
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
        const id = nextFrameId++;
        pending.set(id, callback);
        return id;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
        pending.delete(id);
    });
});

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

describe('LivePlayer stream source', () => {
    it('plays the main line, switches to a backup line on retry and re-requests when none is left', async () => {
        const user = userEvent.setup();
        const onRequestPlayUrl = vi.fn();
        const { video } = renderPlayer({
            urls: [
                'https://cdn.test/main.m3u8',
                'https://cdn.test/backup.m3u8'
            ],
            onRequestPlayUrl
        });

        expect(video.getAttribute('src')).toBe('https://cdn.test/main.m3u8');
        expect(mediaMocks.load).toHaveBeenCalledTimes(1);
        await waitFor(() => {
            expect(mediaMocks.play).toHaveBeenCalledTimes(1);
        });

        fireEvent.error(video);
        expect(
            screen.getByTestId('mini-bili-live-player-error').textContent
        ).toContain('view.mini_bili.live_load_failed');

        await user.click(screen.getByTestId('mini-bili-live-player-retry'));
        expect(
            screen
                .getByTestId('mini-bili-live-player-video')
                .getAttribute('src')
        ).toBe('https://cdn.test/backup.m3u8');
        expect(onRequestPlayUrl).not.toHaveBeenCalled();

        fireEvent.error(video);
        await user.click(screen.getByTestId('mini-bili-live-player-retry'));
        expect(onRequestPlayUrl).toHaveBeenCalledTimes(1);
    });

    it('asks for a fresh play url right away when there is no backup line', async () => {
        const user = userEvent.setup();
        const onRequestPlayUrl = vi.fn();
        const { video } = renderPlayer({ onRequestPlayUrl });

        fireEvent.error(video);
        await user.click(screen.getByTestId('mini-bili-live-player-retry'));
        expect(onRequestPlayUrl).toHaveBeenCalledTimes(1);
    });

    it('tries to autoplay with sound first and falls back to muted playback', async () => {
        const user = userEvent.setup();
        playBehavior.mockRejectedValueOnce(
            new DOMException('blocked', 'NotAllowedError')
        );
        const { video } = renderPlayer();

        // 第一次带声音被拦下：改成静音再播一次，画面上给出「点击开启声音」。
        await waitFor(() => {
            expect(
                screen.getByTestId('mini-bili-live-player-unmute')
            ).toBeTruthy();
        });
        expect(mediaMocks.play).toHaveBeenCalledTimes(2);
        expect(video.muted).toBe(true);
        // 退路不写进偏好：点播那边还是原来的设置。
        expect(localStorage.getItem(PLAYER_STORAGE_KEYS.muted)).toBeNull();
        expect(
            screen.getByTestId('mini-bili-live-player-unmute').textContent
        ).toContain('view.mini_bili.live_unmute');

        await user.click(screen.getByTestId('mini-bili-live-player-unmute'));
        expect(video.muted).toBe(false);
        expect(screen.queryByTestId('mini-bili-live-player-unmute')).toBeNull();
        expect(localStorage.getItem(PLAYER_STORAGE_KEYS.muted)).toBe('false');
    });

    it('applies the stored volume and mute preference', async () => {
        const user = userEvent.setup();
        localStorage.setItem(PLAYER_STORAGE_KEYS.volume, '35');
        const { video } = renderPlayer();

        expect(video.volume).toBeCloseTo(0.35);
        await user.click(screen.getByTestId('bili-player-mute'));
        expect(video.muted).toBe(true);
        expect(localStorage.getItem(PLAYER_STORAGE_KEYS.muted)).toBe('true');
    });
});

describe('LivePlayer controls', () => {
    it('has no seek bar, time or download, but keeps the live controls', () => {
        const { video } = renderPlayer();

        expect(screen.queryByTestId('bili-player-seek')).toBeNull();
        expect(screen.queryByTestId('bili-player-time')).toBeNull();
        expect(screen.queryByTestId('bili-player-download')).toBeNull();
        expect(screen.getByTestId('bili-player-play')).toBeTruthy();
        expect(screen.getByTestId('bili-player-volume')).toBeTruthy();
        expect(screen.getByTestId('bili-player-mute')).toBeTruthy();
        expect(screen.getByTestId('bili-player-volume-slider')).toBeTruthy();
        expect(screen.getByTestId('bili-player-danmaku-toggle')).toBeTruthy();
        expect(screen.getByTestId('bili-player-danmaku-settings')).toBeTruthy();
        expect(screen.getByTestId('bili-player-web-fullscreen')).toBeTruthy();
        expect(screen.getByTestId('bili-player-fullscreen')).toBeTruthy();
        expect(video.controls).toBe(false);
        // 只读：界面上没有任何发弹幕的输入框。
        expect(
            screen
                .getByTestId('mini-bili-live-player')
                .querySelectorAll('input, textarea')
        ).toHaveLength(1); // 音量滑杆
    });

    it('toggles play and pause from the picture and enters web fullscreen on double click', async () => {
        const { player, video } = renderPlayer();
        await waitFor(() => {
            expect(mediaMocks.play).toHaveBeenCalledTimes(1);
        });

        fireEvent.click(video);
        expect(mediaMocks.pause).toHaveBeenCalledTimes(1);

        fireEvent.click(video);
        expect(mediaMocks.play).toHaveBeenCalledTimes(2);

        fireEvent.doubleClick(video);
        expect(player.getAttribute('data-fullscreen-mode')).toBe('web');
    });
});

describe('LivePlayer live edge', () => {
    it('snaps to the buffered end once the metadata is loaded', async () => {
        const { video } = renderPlayer();
        fireEvent.canPlay(video);
        await waitFor(() => {
            expect(mediaMocks.play).toHaveBeenCalledTimes(1);
        });

        // 原生 HLS 从倒数第三段开始播：画面比最新落后 10 秒。
        const state = stateOf(video);
        state.currentTime = 10;
        state.bufferedEnd = 20;
        fireEvent.loadedMetadata(video);

        // 贴到缓冲末端减 3 秒，留一段缓冲。
        expect(video.currentTime).toBe(17);
        act(() => {
            stepFrame();
        });
        expect(
            screen.queryByTestId('mini-bili-live-player-back-to-live')
        ).toBeNull();
    });

    it('leaves the position alone when playback is not far enough behind', async () => {
        const { video } = renderPlayer();
        await waitFor(() => {
            expect(mediaMocks.play).toHaveBeenCalledTimes(1);
        });

        const state = stateOf(video);
        state.currentTime = 10;
        state.bufferedEnd = 13;
        fireEvent.loadedMetadata(video);

        expect(video.currentTime).toBe(10);
    });

    it('does not touch the position again while playing', async () => {
        const { video } = renderPlayer();
        await waitFor(() => {
            expect(mediaMocks.play).toHaveBeenCalledTimes(1);
        });

        const state = stateOf(video);
        state.currentTime = 10;
        state.bufferedEnd = 20;
        fireEvent.loadedMetadata(video);
        expect(video.currentTime).toBe(17);

        // 播放中又来一次元数据事件（比如切清晰度）：不再挪位置。
        state.currentTime = 18;
        state.bufferedEnd = 40;
        fireEvent.loadedMetadata(video);
        expect(video.currentTime).toBe(18);
    });

    it('does not move the position when the user has paused', async () => {
        const { video } = renderPlayer();
        await waitFor(() => {
            expect(mediaMocks.play).toHaveBeenCalledTimes(1);
        });

        const state = stateOf(video);
        state.currentTime = 10;
        state.bufferedEnd = 20;
        fireEvent.click(video);
        expect(mediaMocks.pause).toHaveBeenCalledTimes(1);

        fireEvent.loadedMetadata(video);
        expect(video.currentTime).toBe(10);
    });

    it('snaps again after switching to a backup line', async () => {
        const user = userEvent.setup();
        const { video } = renderPlayer({
            urls: ['https://cdn.test/main.m3u8', 'https://cdn.test/backup.m3u8']
        });
        await waitFor(() => {
            expect(mediaMocks.play).toHaveBeenCalledTimes(1);
        });

        const state = stateOf(video);
        state.currentTime = 0;
        state.bufferedEnd = 12;
        fireEvent.loadedMetadata(video);
        expect(video.currentTime).toBe(9);

        fireEvent.error(video);
        await user.click(screen.getByTestId('mini-bili-live-player-retry'));

        state.currentTime = 0;
        state.bufferedEnd = 30;
        fireEvent.loadedMetadata(video);
        expect(video.currentTime).toBe(27);
    });

    it('offers a way back to the live edge when playback falls behind', async () => {
        const user = userEvent.setup();
        const { video } = renderPlayer();
        fireEvent.canPlay(video);
        await waitFor(() => {
            expect(mediaMocks.play).toHaveBeenCalledTimes(1);
        });

        const state = stateOf(video);
        state.currentTime = 10;
        state.bufferedEnd = 20;
        act(() => {
            stepFrame();
        });
        const button = screen.getByTestId('mini-bili-live-player-back-to-live');
        expect(button.textContent).toContain(
            'view.mini_bili.live_back_to_live'
        );

        await user.click(button);
        expect(video.currentTime).toBe(20);
        act(() => {
            stepFrame();
        });
        expect(
            screen.queryByTestId('mini-bili-live-player-back-to-live')
        ).toBeNull();
    });

    it('does not offer it while the user has paused', async () => {
        const { video } = renderPlayer();
        fireEvent.canPlay(video);
        await waitFor(() => {
            expect(mediaMocks.play).toHaveBeenCalledTimes(1);
        });

        const state = stateOf(video);
        state.currentTime = 10;
        state.bufferedEnd = 20;
        fireEvent.click(video);
        expect(mediaMocks.pause).toHaveBeenCalledTimes(1);
        act(() => {
            stepFrame();
        });
        expect(
            screen.queryByTestId('mini-bili-live-player-back-to-live')
        ).toBeNull();
    });
});

describe('LivePlayer status overlays', () => {
    it('hints at the danmaku channel state in the corner only while it is not connected', () => {
        const onRetryDanmaku = vi.fn();
        const view = renderPlayer({
            danmakuStatus: 'connecting',
            onRetryDanmaku
        });
        const hint = screen.getByTestId('mini-bili-live-player-danmaku-status');
        expect(hint.textContent).toContain(
            'view.mini_bili.live_danmaku_connecting'
        );
        expect(
            screen.queryByTestId('mini-bili-live-player-danmaku-retry')
        ).toBeNull();

        view.update({ danmakuStatus: 'reconnecting' });
        expect(
            screen.getByTestId('mini-bili-live-player-danmaku-status')
                .textContent
        ).toContain('view.mini_bili.live_danmaku_reconnecting');

        view.update({ danmakuStatus: 'failed' });
        expect(
            screen.getByTestId('mini-bili-live-player-danmaku-status')
                .textContent
        ).toContain('view.mini_bili.live_danmaku_failed');
        fireEvent.click(
            screen.getByTestId('mini-bili-live-player-danmaku-retry')
        );
        expect(onRetryDanmaku).toHaveBeenCalledTimes(1);

        // 连上之后不显示任何提示。
        view.update({ danmakuStatus: 'connected' });
        expect(
            screen.queryByTestId('mini-bili-live-player-danmaku-status')
        ).toBeNull();
    });

    it('shows the live badge, and the offline notice once the streamer stops', () => {
        const { video, update } = renderPlayer();
        const badge = screen.getByTestId('mini-bili-live-player-badge');
        expect(badge.textContent).toContain('view.mini_bili.live_badge');
        expect(badge.dataset.live).toBe('true');

        update({ live: false, offlineMessage: '主播去吃饭了' });
        expect(
            screen.getByTestId('mini-bili-live-player-badge').textContent
        ).toContain('view.freegg_video.not_live');
        expect(
            screen.getByTestId('mini-bili-live-player-offline').textContent
        ).toContain('主播去吃饭了');

        // 下播期间画面出错不再弹「加载失败」：等恢复后页面会重新加载。
        fireEvent.error(video);
        expect(screen.queryByTestId('mini-bili-live-player-error')).toBeNull();
    });

    it('falls back to the default offline notice without a message', () => {
        renderPlayer({ live: false });
        expect(
            screen.getByTestId('mini-bili-live-player-offline').textContent
        ).toContain('view.mini_bili.live_offline');
    });
});
