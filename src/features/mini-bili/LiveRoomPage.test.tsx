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

const commandMocks = vi.hoisted(() => ({
    biliLivePlayUrl: vi.fn(),
    biliLiveDanmakuStart: vi.fn(),
    biliLiveDanmakuStop: vi.fn(),
    biliLiveRoomInfo: vi.fn()
}));

const eventMocks = vi.hoisted(() => {
    const handlers = new Map<string, Set<(payload: unknown) => void>>();
    return {
        handlers,
        onTauriEvent: vi.fn(
            (name: string, handler: (payload: unknown) => void) => {
                const bucket = handlers.get(name) ?? new Set();
                bucket.add(handler);
                handlers.set(name, bucket);
                return Promise.resolve(() => {
                    bucket.delete(handler);
                });
            }
        ),
        emit(name: string, payload: unknown) {
            for (const handler of handlers.get(name) ?? []) {
                handler(payload);
            }
        }
    };
});

const actionMocks = vi.hoisted(() => ({
    start: vi.fn(),
    startRecordLive: vi.fn(),
    copyTextToClipboard: vi.fn(),
    openExternalLink: vi.fn()
}));

const windowMocks = vi.hoisted(() => ({
    isFullscreen: vi.fn(() => Promise.resolve(true)),
    onResized: vi.fn((_callback: () => void) =>
        Promise.resolve(() => undefined)
    ),
    setFullscreen: vi.fn(() => Promise.resolve())
}));

vi.mock('@/platform/tauri/bindings', () => ({ commands: commandMocks }));
vi.mock('@/platform/tauri/events', () => ({
    onTauriEvent: eventMocks.onTauriEvent
}));
vi.mock('@/features/media-tools/useJobStarter', () => ({
    useJobStarter: () => ({ start: actionMocks.start, dialog: null })
}));
vi.mock('@/features/media-tools/mediaJobActions', () => ({
    startRecordLive: actionMocks.startRecordLive
}));
vi.mock('@/features/media-tools/mediaJobModel', () => ({
    sanitizeFileName: (name: string) => name
}));
vi.mock('@/features/freegg-parse/freeggApiRepository', () => ({
    freeggUrl: (path: string) => `https://api.freegg.top${path}`
}));
vi.mock('@/services/clipboardService', () => ({
    copyTextToClipboard: actionMocks.copyTextToClipboard
}));
vi.mock('@/services/entityMediaService', () => ({
    openExternalLink: actionMocks.openExternalLink
}));
vi.mock('@tauri-apps/api/window', () => ({
    getCurrentWindow: () => windowMocks
}));

import { LiveRoomPage } from './LiveRoomPage';
import type { BiliLiveRoom } from './miniBiliRepository';

const ROOM: BiliLiveRoom = {
    roomId: 7734200,
    title: '直播间标题',
    uname: '主播甲',
    cover: null,
    online: 12_345,
    areaName: '虚拟主播',
    liveStatus: 1
};

const PLAY_URL = {
    currentQn: 10000,
    qualities: [{ qn: 10000, desc: '原画' }],
    urls: ['https://cdn.test/main.m3u8', 'https://cdn.test/backup.m3u8']
};

const ROOM_INFO = {
    roomId: ROOM.roomId,
    uid: 10086,
    liveStatus: 1,
    uname: '主播甲',
    face: 'https://i0.hdslb.com/face.jpg',
    fans: 98_765,
    officialDesc: '虚拟主播区 UP 主',
    medalName: '粉丝牌'
};

const canvasMocks = {
    clearRect: vi.fn(),
    drawImage: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn((text: string) => ({ width: text.length * 10 })),
    scale: vi.fn(),
    strokeText: vi.fn()
};

type MediaState = {
    currentTime: number;
    bufferedEnd: number;
    muted: boolean;
    paused: boolean;
    volume: number;
};

const mediaStates = new WeakMap<HTMLMediaElement, MediaState>();
const mediaMocks = { load: vi.fn(), pause: vi.fn(), play: vi.fn() };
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

function emit(payload: unknown) {
    act(() => {
        eventMocks.emit('bili-live-danmaku', payload);
    });
}

function video(): HTMLVideoElement {
    return screen.getByTestId<HTMLVideoElement>('mini-bili-live-player-video');
}

function renderPage(room: BiliLiveRoom = ROOM) {
    const onBack = vi.fn();
    const view = render(<LiveRoomPage room={room} onBack={onBack} />);
    return { ...view, onBack };
}

beforeEach(() => {
    localStorage.clear();
    pending = new Map();
    nextFrameId = 1;
    commandMocks.biliLivePlayUrl.mockReset();
    commandMocks.biliLivePlayUrl.mockResolvedValue(PLAY_URL);
    commandMocks.biliLiveDanmakuStart.mockReset();
    commandMocks.biliLiveDanmakuStart.mockResolvedValue(null);
    commandMocks.biliLiveDanmakuStop.mockReset();
    commandMocks.biliLiveDanmakuStop.mockResolvedValue(null);
    commandMocks.biliLiveRoomInfo.mockReset();
    commandMocks.biliLiveRoomInfo.mockResolvedValue(ROOM_INFO);
    eventMocks.handlers.clear();
    eventMocks.onTauriEvent.mockClear();
    actionMocks.start.mockReset();
    // 真实的 useJobStarter 会执行传入的动作；这里照做，才能看到起任务的入参。
    actionMocks.start.mockImplementation(
        async (action: () => Promise<unknown>) => action()
    );
    actionMocks.startRecordLive.mockReset();
    actionMocks.startRecordLive.mockResolvedValue({ id: 'job-1' });
    actionMocks.copyTextToClipboard.mockReset();
    actionMocks.copyTextToClipboard.mockResolvedValue(true);
    actionMocks.openExternalLink.mockReset();
    actionMocks.openExternalLink.mockResolvedValue(undefined);
    playBehavior.mockReset();
    playBehavior.mockResolvedValue(undefined);
    for (const mock of Object.values(canvasMocks)) {
        mock.mockClear();
    }
    installMediaElementMocks();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
        () =>
            ({
                ...canvasMocks,
                fillStyle: '',
                font: '',
                globalAlpha: 1,
                lineJoin: 'round',
                lineWidth: 1,
                strokeStyle: '',
                textBaseline: 'middle'
            }) as unknown as CanvasRenderingContext2D
    );
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
        width: 640,
        height: 360,
        left: 0,
        top: 0,
        right: 640,
        bottom: 360
    } as DOMRect);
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

describe('LiveRoomPage', () => {
    it('renders the room, plays the main line and starts the danmaku channel', async () => {
        const { onBack, unmount } = renderPage();

        const page = await screen.findByTestId('mini-bili-live-room');
        expect(page.textContent).toContain('直播间标题');
        expect(page.textContent).toContain('主播甲');
        expect(page.textContent).toContain('虚拟主播');
        expect(
            screen.getByTestId('mini-bili-live-room-title').textContent
        ).toBe('直播间标题');

        await waitFor(() => {
            expect(video().getAttribute('src')).toBe(
                'https://cdn.test/main.m3u8'
            );
        });
        expect(commandMocks.biliLivePlayUrl).toHaveBeenCalledWith(
            ROOM.roomId,
            null
        );
        expect(commandMocks.biliLiveDanmakuStart).toHaveBeenCalledWith(
            ROOM.roomId
        );
        expect(
            screen.getByTestId('mini-bili-live-player-badge').textContent
        ).toContain('view.mini_bili.live_badge');

        // 人气先拿列表里的数顶上；「看过」还没有数据就不显示。
        expect(
            screen.getByTestId('mini-bili-live-room-stat-popularity')
                .textContent
        ).toContain('view.mini_bili.live_popularity');
        expect(
            screen.getByTestId('mini-bili-live-room-stat-popularity')
                .textContent
        ).toContain('12.3K');
        expect(
            screen.queryByTestId('mini-bili-live-room-stat-watched')
        ).toBeNull();

        fireEvent.click(screen.getByTestId('mini-bili-live-room-back'));
        expect(onBack).toHaveBeenCalledTimes(1);

        unmount();
        expect(commandMocks.biliLiveDanmakuStop).toHaveBeenCalledWith(
            ROOM.roomId
        );
    });

    it('stops the danmaku channel once its start request has returned', async () => {
        let resolveStart: (value: null) => void = () => undefined;
        commandMocks.biliLiveDanmakuStart.mockReturnValueOnce(
            new Promise<null>((resolve) => {
                resolveStart = resolve;
            })
        );
        const { unmount } = renderPage();
        expect(commandMocks.biliLiveDanmakuStart).toHaveBeenCalledWith(
            ROOM.roomId
        );

        unmount();
        // 请求还没返回：这时不停，等程序侧登记完再停。
        await act(async () => {
            await Promise.resolve();
        });
        expect(commandMocks.biliLiveDanmakuStop).not.toHaveBeenCalled();

        await act(async () => {
            resolveStart(null);
            await Promise.resolve();
        });

        expect(commandMocks.biliLiveDanmakuStop).toHaveBeenCalledTimes(1);
        expect(commandMocks.biliLiveDanmakuStop).toHaveBeenCalledWith(
            ROOM.roomId
        );
    });

    it('stops the previous room exactly once when switching to another room', async () => {
        const { rerender } = renderPage();
        await waitFor(() => {
            expect(video()).toBeTruthy();
        });

        const next: BiliLiveRoom = {
            ...ROOM,
            roomId: ROOM.roomId + 1,
            title: '另一个直播间',
            uname: '主播乙'
        };
        rerender(<LiveRoomPage room={next} onBack={vi.fn()} />);

        await waitFor(() => {
            expect(commandMocks.biliLiveDanmakuStart).toHaveBeenLastCalledWith(
                next.roomId
            );
        });
        expect(commandMocks.biliLiveDanmakuStop).toHaveBeenCalledTimes(1);
        expect(commandMocks.biliLiveDanmakuStop).toHaveBeenCalledWith(
            ROOM.roomId
        );
        expect(commandMocks.biliLiveRoomInfo).toHaveBeenLastCalledWith(
            next.roomId
        );
    });

    it('keeps the room online count and shows the watched text from events', async () => {
        renderPage();
        await waitFor(() => {
            expect(video()).toBeTruthy();
        });

        // 弹幕通道的 popularity 实测恒为 1，不可靠：人气始终用列表带来的在线人数。
        emit({ roomId: ROOM.roomId, kind: 'popularity', popularity: 20_000 });
        emit({
            roomId: ROOM.roomId,
            kind: 'watched',
            num: 6789,
            textSmall: '6789看过'
        });

        const popularity = screen.getByTestId(
            'mini-bili-live-room-stat-popularity'
        );
        expect(popularity.textContent).toContain(
            'view.mini_bili.live_popularity'
        );
        expect(popularity.textContent).toContain('12.3K');
        expect(popularity.textContent).not.toContain('20K');
        // 「看过」优先用事件自带的文字。
        const watched = screen.getByTestId('mini-bili-live-room-stat-watched');
        expect(watched.textContent).toContain('view.mini_bili.live_watched');
        expect(watched.textContent).toContain('6789看过');
    });

    it('formats the watched count when the event carries no text', async () => {
        renderPage();
        await waitFor(() => {
            expect(video()).toBeTruthy();
        });

        emit({
            roomId: ROOM.roomId,
            kind: 'watched',
            num: 6789,
            textSmall: null
        });

        expect(
            screen.getByTestId('mini-bili-live-room-stat-watched').textContent
        ).toContain('6.8K');
    });

    it('shows the streamer face, name, official description and fans from the room info', async () => {
        renderPage();

        const face = await screen.findByTestId('mini-bili-live-room-face');
        expect(face.getAttribute('src')).toBe('https://i0.hdslb.com/face.jpg');
        // B 站图床按 Referer 防盗链：不带 Referer 才加载得出来。
        expect(face.getAttribute('referrerpolicy')).toBe('no-referrer');
        expect(
            screen.queryByTestId('mini-bili-live-room-face-fallback')
        ).toBeNull();
        expect(commandMocks.biliLiveRoomInfo).toHaveBeenCalledWith(ROOM.roomId);
        expect(
            screen.getByTestId('mini-bili-live-room-official').textContent
        ).toBe('虚拟主播区 UP 主');

        const fans = screen.getByTestId('mini-bili-live-room-stat-fans');
        expect(fans.textContent).toContain('view.mini_bili.live_fans');
        expect(fans.textContent).toContain('98.8K');
    });

    it('prefers the name from the room info over the one in the list', async () => {
        commandMocks.biliLiveRoomInfo.mockResolvedValueOnce({
            ...ROOM_INFO,
            uname: '接口昵称'
        });
        renderPage();

        await waitFor(() => {
            expect(
                screen.getByTestId('mini-bili-live-room-streamer-name')
                    .textContent
            ).toBe('接口昵称');
        });
    });

    it('falls back to the placeholder avatar and the list name without room info', async () => {
        commandMocks.biliLiveRoomInfo.mockResolvedValueOnce({
            roomId: ROOM.roomId,
            uid: 10086,
            liveStatus: 1,
            uname: '只有昵称',
            face: null,
            fans: null,
            officialDesc: null,
            medalName: null
        });
        renderPage();

        // 昵称变了 = 这次响应已经落到界面上。
        await waitFor(() => {
            expect(
                screen.getByTestId('mini-bili-live-room-streamer-name')
                    .textContent
            ).toBe('只有昵称');
        });
        expect(screen.queryByTestId('mini-bili-live-room-face')).toBeNull();
        expect(
            screen.getByTestId('mini-bili-live-room-face-fallback')
        ).toBeTruthy();
        expect(screen.queryByTestId('mini-bili-live-room-official')).toBeNull();
        expect(
            screen.queryByTestId('mini-bili-live-room-stat-fans')
        ).toBeNull();
    });

    it('falls back to the placeholder avatar when the face cannot be loaded', async () => {
        renderPage();

        const face = await screen.findByTestId('mini-bili-live-room-face');
        fireEvent.error(face);

        expect(screen.queryByTestId('mini-bili-live-room-face')).toBeNull();
        expect(
            screen.getByTestId('mini-bili-live-room-face-fallback')
        ).toBeTruthy();
    });

    it('keeps the page usable when the room info request fails', async () => {
        commandMocks.biliLiveRoomInfo.mockRejectedValueOnce(
            new Error('bili:api_error: 房间不存在')
        );
        renderPage();
        await waitFor(() => {
            expect(video()).toBeTruthy();
        });

        // 播放和弹幕照常，主播一行回退到列表数据。
        expect(commandMocks.biliLiveRoomInfo).toHaveBeenCalledWith(ROOM.roomId);
        expect(
            screen.getByTestId('mini-bili-live-room-face-fallback')
        ).toBeTruthy();
        expect(
            screen.getByTestId('mini-bili-live-room-streamer-name').textContent
        ).toBe('主播甲');
        expect(
            screen.getByTestId('mini-bili-live-room-stat-popularity')
                .textContent
        ).toContain('12.3K');
        expect(
            screen.queryByTestId('mini-bili-live-room-stat-fans')
        ).toBeNull();
    });

    it('reuses the three room actions', async () => {
        const user = userEvent.setup();
        renderPage();
        await waitFor(() => {
            expect(video()).toBeTruthy();
        });

        await user.click(screen.getByTestId('mini-bili-live-room-copy'));
        expect(actionMocks.copyTextToClipboard).toHaveBeenCalledWith(
            'https://api.freegg.top/api/bili/live?room=7734200',
            {
                successMessage: 'view.mini_bili.link_copied',
                errorMessage: 'view.mini_bili.link_copy_failed'
            }
        );

        await user.click(screen.getByTestId('mini-bili-live-room-record'));
        await waitFor(() => {
            expect(actionMocks.startRecordLive).toHaveBeenCalledWith({
                videoUrl: 'https://api.freegg.top/api/bili/live?room=7734200',
                referer: null,
                fileName: '直播间标题'
            });
        });
        expect(actionMocks.start).toHaveBeenCalledTimes(1);

        await user.click(screen.getByTestId('mini-bili-live-room-open'));
        expect(actionMocks.openExternalLink).toHaveBeenCalledWith(
            'https://live.bilibili.com/7734200'
        );
    });

    it('shows the reason and a retry when the play url cannot be loaded', async () => {
        const user = userEvent.setup();
        commandMocks.biliLivePlayUrl.mockRejectedValueOnce(
            new Error('bili:api_error: 房间未开播')
        );
        renderPage();

        const error = await screen.findByTestId('mini-bili-live-room-error');
        expect(error.textContent).toContain('view.mini_bili.live_load_failed');
        expect(error.textContent).toContain('房间未开播');
        expect(screen.queryByTestId('mini-bili-live-player-video')).toBeNull();

        await user.click(screen.getByTestId('mini-bili-live-room-retry'));

        await waitFor(() => {
            expect(video().getAttribute('src')).toBe(
                'https://cdn.test/main.m3u8'
            );
        });
        expect(commandMocks.biliLivePlayUrl).toHaveBeenCalledTimes(2);
        expect(screen.queryByTestId('mini-bili-live-room-error')).toBeNull();
    });

    it('treats a response without usable urls as a failure', async () => {
        commandMocks.biliLivePlayUrl.mockResolvedValueOnce({
            currentQn: 10000,
            qualities: [],
            urls: ['', '   ', 42]
        });
        renderPage();

        const error = await screen.findByTestId('mini-bili-live-room-error');
        expect(error.textContent).toContain('view.mini_bili.live_load_failed');
    });

    it('falls back to muted playback when autoplay with sound is blocked', async () => {
        const user = userEvent.setup();
        playBehavior.mockRejectedValueOnce(
            new DOMException('blocked', 'NotAllowedError')
        );
        renderPage();

        await waitFor(() => {
            expect(
                screen.getByTestId('mini-bili-live-player-unmute')
            ).toBeTruthy();
        });
        expect(video().muted).toBe(true);

        await user.click(screen.getByTestId('mini-bili-live-player-unmute'));
        expect(video().muted).toBe(false);
        expect(screen.queryByTestId('mini-bili-live-player-unmute')).toBeNull();
    });

    it('shows the offline notice when the streamer stops and reloads when the stream is back', async () => {
        renderPage();
        await waitFor(() => {
            expect(video()).toBeTruthy();
        });
        const firstVideo = video();

        emit({
            roomId: ROOM.roomId,
            kind: 'stream',
            live: false,
            message: '主播去吃饭了'
        });
        expect(
            screen.getByTestId('mini-bili-live-player-offline').textContent
        ).toContain('主播去吃饭了');
        // 弹幕通道保持连接。
        expect(commandMocks.biliLiveDanmakuStop).not.toHaveBeenCalled();

        emit({
            roomId: ROOM.roomId,
            kind: 'stream',
            live: true,
            message: null
        });

        await waitFor(() => {
            expect(commandMocks.biliLivePlayUrl).toHaveBeenCalledTimes(2);
        });
        await waitFor(() => {
            expect(
                screen.queryByTestId('mini-bili-live-player-offline')
            ).toBeNull();
        });
        expect(video()).not.toBe(firstVideo);
        expect(video().getAttribute('src')).toBe('https://cdn.test/main.m3u8');
    });

    it('shows the default offline notice when the event carries no message', async () => {
        renderPage();
        await waitFor(() => {
            expect(video()).toBeTruthy();
        });

        emit({ roomId: ROOM.roomId, kind: 'stream', live: false });
        expect(
            screen.getByTestId('mini-bili-live-player-offline').textContent
        ).toContain('view.mini_bili.live_offline');
    });

    it('asks for a fresh play url once the backup lines are used up', async () => {
        const user = userEvent.setup();
        renderPage();
        await waitFor(() => {
            expect(video()).toBeTruthy();
        });

        fireEvent.error(video());
        await user.click(screen.getByTestId('mini-bili-live-player-retry'));
        expect(video().getAttribute('src')).toBe(
            'https://cdn.test/backup.m3u8'
        );

        fireEvent.error(video());
        await user.click(screen.getByTestId('mini-bili-live-player-retry'));

        // 页面重新请求地址：加载中 → 播放器带着新的地址回来。
        await waitFor(() => {
            expect(commandMocks.biliLivePlayUrl).toHaveBeenCalledTimes(2);
        });
        await waitFor(() => {
            expect(video().getAttribute('src')).toBe(
                'https://cdn.test/main.m3u8'
            );
        });
    });

    it('hints at the danmaku channel state and can retry a failed connection', async () => {
        const user = userEvent.setup();
        renderPage();
        await waitFor(() => {
            expect(video()).toBeTruthy();
        });

        expect(
            screen.getByTestId('mini-bili-live-player-danmaku-status')
                .textContent
        ).toContain('view.mini_bili.live_danmaku_connecting');

        emit({
            roomId: ROOM.roomId,
            kind: 'status',
            status: 'failed',
            message: null
        });
        expect(
            screen.getByTestId('mini-bili-live-player-danmaku-status')
                .textContent
        ).toContain('view.mini_bili.live_danmaku_failed');

        await user.click(
            screen.getByTestId('mini-bili-live-player-danmaku-retry')
        );
        expect(commandMocks.biliLiveDanmakuStart).toHaveBeenCalledTimes(2);

        emit({
            roomId: ROOM.roomId,
            kind: 'status',
            status: 'connected',
            message: null
        });
        expect(
            screen.queryByTestId('mini-bili-live-player-danmaku-status')
        ).toBeNull();
    });

    it('draws arriving comments on the picture and stops when danmaku are switched off', async () => {
        const user = userEvent.setup();
        renderPage();
        await waitFor(() => {
            expect(video()).toBeTruthy();
        });

        emit({
            roomId: ROOM.roomId,
            kind: 'danmaku',
            items: [
                {
                    text: '第一条',
                    mode: 1,
                    size: 25,
                    color: 16777215,
                    uid: 1,
                    uname: '甲'
                }
            ]
        });
        await waitFor(() => {
            expect(
                canvasMocks.fillText.mock.calls.map(([text]) => text)
            ).toContain('第一条');
        });

        await user.click(screen.getByTestId('bili-player-danmaku-toggle'));
        canvasMocks.drawImage.mockClear();
        emit({
            roomId: ROOM.roomId,
            kind: 'danmaku',
            items: [
                {
                    text: '第二条',
                    mode: 1,
                    size: 25,
                    color: 16777215,
                    uid: 2,
                    uname: '乙'
                }
            ]
        });
        act(() => {
            stepFrame();
        });
        expect(canvasMocks.drawImage).not.toHaveBeenCalled();
        expect(localStorage.getItem('VRCX_0_MiniBiliPlayerDanmaku')).toContain(
            '"enabled":false'
        );
    });
});
