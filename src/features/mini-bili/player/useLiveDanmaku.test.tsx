// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const commandMocks = vi.hoisted(() => ({
    biliLiveDanmakuStart: vi.fn(),
    biliLiveDanmakuStop: vi.fn()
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
        },
        count() {
            let total = 0;
            for (const bucket of handlers.values()) {
                total += bucket.size;
            }
            return total;
        }
    };
});

vi.mock('@/platform/tauri/bindings', () => ({ commands: commandMocks }));
vi.mock('@/platform/tauri/events', () => ({
    onTauriEvent: eventMocks.onTauriEvent
}));

import {
    BILI_LIVE_DANMAKU_EVENT,
    parseLiveEvent,
    useLiveDanmaku
} from './useLiveDanmaku';

const ROOM = 7734200;

async function flush() {
    await act(async () => {
        await Promise.resolve();
    });
}

function emit(payload: unknown) {
    act(() => {
        eventMocks.emit(BILI_LIVE_DANMAKU_EVENT, payload);
    });
}

beforeEach(() => {
    commandMocks.biliLiveDanmakuStart.mockReset();
    commandMocks.biliLiveDanmakuStart.mockResolvedValue(null);
    commandMocks.biliLiveDanmakuStop.mockReset();
    commandMocks.biliLiveDanmakuStop.mockResolvedValue(null);
    eventMocks.handlers.clear();
    eventMocks.onTauriEvent.mockClear();
});

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

describe('useLiveDanmaku', () => {
    it('starts receiving on entry and stops on leaving', async () => {
        const { unmount } = renderHook(() => useLiveDanmaku(ROOM));
        await flush();

        expect(commandMocks.biliLiveDanmakuStart).toHaveBeenCalledWith(ROOM);
        expect(eventMocks.onTauriEvent).toHaveBeenCalledWith(
            BILI_LIVE_DANMAKU_EVENT,
            expect.any(Function)
        );
        expect(eventMocks.count()).toBe(1);
        expect(commandMocks.biliLiveDanmakuStop).not.toHaveBeenCalled();

        unmount();
        await flush();

        expect(commandMocks.biliLiveDanmakuStop).toHaveBeenCalledWith(ROOM);
        expect(eventMocks.count()).toBe(0);
    });

    it('stops the previous room and starts the next one when the room changes', async () => {
        const { result, rerender } = renderHook(
            (room: number) => useLiveDanmaku(room),
            { initialProps: ROOM }
        );
        await flush();
        emit({
            roomId: ROOM,
            kind: 'danmaku',
            items: [
                { text: '旧房间的弹幕', mode: 1, size: 25, color: 0xffffff }
            ]
        });
        expect(result.current.items).toHaveLength(1);

        rerender(ROOM + 1);
        await flush();

        expect(commandMocks.biliLiveDanmakuStop).toHaveBeenCalledWith(ROOM);
        expect(commandMocks.biliLiveDanmakuStart).toHaveBeenLastCalledWith(
            ROOM + 1
        );
        expect(result.current.items).toEqual([]);
        expect(eventMocks.count()).toBe(1);
    });

    it('waits for a pending start request and then stops exactly once', async () => {
        let resolveStart: (value: null) => void = () => undefined;
        commandMocks.biliLiveDanmakuStart.mockReturnValueOnce(
            new Promise<null>((resolve) => {
                resolveStart = resolve;
            })
        );
        const { unmount } = renderHook(() => useLiveDanmaku(ROOM));
        expect(commandMocks.biliLiveDanmakuStart).toHaveBeenCalledWith(ROOM);

        unmount();
        await flush();
        // 程序侧要等这次请求登记完才停得掉：请求没返回之前不发 stop。
        expect(commandMocks.biliLiveDanmakuStop).not.toHaveBeenCalled();

        await act(async () => {
            resolveStart(null);
            await flush();
        });

        expect(commandMocks.biliLiveDanmakuStop).toHaveBeenCalledTimes(1);
        expect(commandMocks.biliLiveDanmakuStop).toHaveBeenCalledWith(ROOM);
        expect(eventMocks.count()).toBe(0);
    });

    it('stops after waiting at most 3 seconds for a start request that never returns', async () => {
        vi.useFakeTimers();
        try {
            commandMocks.biliLiveDanmakuStart.mockReturnValueOnce(
                new Promise(() => undefined)
            );
            const { unmount } = renderHook(() => useLiveDanmaku(ROOM));

            unmount();
            expect(commandMocks.biliLiveDanmakuStop).not.toHaveBeenCalled();

            await vi.advanceTimersByTimeAsync(3000);

            expect(commandMocks.biliLiveDanmakuStop).toHaveBeenCalledTimes(1);
            expect(commandMocks.biliLiveDanmakuStop).toHaveBeenCalledWith(ROOM);
        } finally {
            vi.useRealTimers();
        }
    });

    it('stops once when leaving before the event channel is ready', async () => {
        const off = vi.fn();
        let resolveSubscription: (value: () => void) => void = () => undefined;
        eventMocks.onTauriEvent.mockReturnValueOnce(
            new Promise<() => void>((resolve) => {
                resolveSubscription = resolve;
            })
        );
        const { unmount } = renderHook(() => useLiveDanmaku(ROOM));

        unmount();
        await flush();

        expect(commandMocks.biliLiveDanmakuStop).toHaveBeenCalledTimes(1);
        expect(commandMocks.biliLiveDanmakuStop).toHaveBeenCalledWith(ROOM);

        // 订阅这时才完成：立刻退订，不给已卸载的组件发事件。
        await act(async () => {
            resolveSubscription(off);
            await Promise.resolve();
        });
        expect(off).toHaveBeenCalledTimes(1);
    });

    it('stops the old room when switching away before its start request returns', async () => {
        let resolveStart: (value: null) => void = () => undefined;
        commandMocks.biliLiveDanmakuStart.mockReturnValueOnce(
            new Promise<null>((resolve) => {
                resolveStart = resolve;
            })
        );
        const { rerender } = renderHook(
            (room: number) => useLiveDanmaku(room),
            { initialProps: ROOM }
        );

        rerender(ROOM + 1);
        await flush();

        expect(commandMocks.biliLiveDanmakuStop).not.toHaveBeenCalled();
        expect(commandMocks.biliLiveDanmakuStart).toHaveBeenLastCalledWith(
            ROOM + 1
        );

        await act(async () => {
            resolveStart(null);
            await flush();
        });

        expect(commandMocks.biliLiveDanmakuStop).toHaveBeenCalledTimes(1);
        expect(commandMocks.biliLiveDanmakuStop).toHaveBeenCalledWith(ROOM);
    });

    it('stops every room exactly once and never the one that is still open', async () => {
        const { rerender, unmount } = renderHook(
            (room: number) => useLiveDanmaku(room),
            { initialProps: ROOM }
        );
        await flush();

        rerender(ROOM + 1);
        await flush();
        expect(commandMocks.biliLiveDanmakuStop).toHaveBeenCalledTimes(1);
        expect(commandMocks.biliLiveDanmakuStop).toHaveBeenCalledWith(ROOM);

        // 换回原来的房间：旧的那条通道停掉，新通道重新连。
        rerender(ROOM);
        await flush();
        expect(commandMocks.biliLiveDanmakuStop).toHaveBeenCalledTimes(2);
        expect(commandMocks.biliLiveDanmakuStop).toHaveBeenLastCalledWith(
            ROOM + 1
        );
        expect(commandMocks.biliLiveDanmakuStart).toHaveBeenLastCalledWith(
            ROOM
        );

        unmount();
        await flush();
        expect(commandMocks.biliLiveDanmakuStop).toHaveBeenCalledTimes(3);
        expect(commandMocks.biliLiveDanmakuStop).toHaveBeenLastCalledWith(ROOM);
        expect(eventMocks.count()).toBe(0);
    });

    it('turns arriving comments into items stamped with the live clock', async () => {
        const nowSpy = vi.spyOn(performance, 'now').mockReturnValue(1000);
        const { result } = renderHook(() => useLiveDanmaku(ROOM));
        await flush();

        // 进入页面 2.5 秒之后来了一批弹幕。
        nowSpy.mockReturnValue(3500);
        emit({
            roomId: ROOM,
            kind: 'danmaku',
            items: [
                {
                    text: '  666  ',
                    mode: 1,
                    size: 25,
                    color: 16777215,
                    uid: 1,
                    uname: '甲'
                },
                { text: '顶部', mode: 5, size: 18, color: 255 },
                { text: '底部', mode: 4 },
                { text: '逆向', mode: 6 }
            ]
        });

        expect(
            result.current.items.map(({ time, mode, color, text }) => ({
                time,
                mode,
                color,
                text
            }))
        ).toEqual([
            { time: 2.5, mode: 1, color: 0xffffff, text: '666' },
            { time: 2.5, mode: 5, color: 0x0000ff, text: '顶部' },
            { time: 2.5, mode: 4, color: 0xffffff, text: '底部' },
            // 4 / 5 之外的模式一律按滚动处理。
            { time: 2.5, mode: 6, color: 0xffffff, text: '逆向' }
        ]);
        expect(new Set(result.current.items.map((item) => item.id)).size).toBe(
            4
        );
        expect(result.current.clock.now()).toBe(2.5);
    });

    it('prefixes paid messages with the amount and pins them to the top', async () => {
        const { result } = renderHook(() => useLiveDanmaku(ROOM));
        await flush();

        emit({
            roomId: ROOM,
            kind: 'danmaku',
            items: [
                {
                    text: '醒目留言',
                    mode: 1,
                    size: 25,
                    color: 0xffffff,
                    price: 30
                },
                { text: '零元', mode: 1, size: 25, color: 0xffffff, price: 0 },
                {
                    text: '小数',
                    mode: 4,
                    size: 25,
                    color: 0xffffff,
                    price: 12.5
                }
            ]
        });

        expect(
            result.current.items.map(({ text, mode }) => ({ text, mode }))
        ).toEqual([
            { text: '￥30 醒目留言', mode: 5 },
            { text: '零元', mode: 1 },
            { text: '￥12.5 小数', mode: 5 }
        ]);
    });

    it('ignores events of other rooms and malformed payloads', async () => {
        const { result } = renderHook(() => useLiveDanmaku(ROOM));
        await flush();

        emit({
            roomId: ROOM + 1,
            kind: 'danmaku',
            items: [{ text: '别的房间', mode: 1, size: 25, color: 0xffffff }]
        });
        emit({ roomId: ROOM + 1, kind: 'popularity', popularity: 99 });
        emit({ roomId: ROOM + 1, kind: 'stream', live: false });
        emit({ roomId: 'not-a-number', kind: 'status', status: 'connected' });
        emit({ roomId: ROOM, kind: 'unknown' });
        emit(null);
        emit({
            roomId: ROOM,
            kind: 'danmaku',
            items: 'nope'
        });
        emit({
            roomId: ROOM,
            kind: 'danmaku',
            items: [null, 42, { text: '   ' }, { mode: 1 }]
        });

        expect(result.current.items).toEqual([]);
        expect(result.current.popularity).toBeNull();
        expect(result.current.live).toBe(true);
        expect(result.current.status).toBe('connecting');
    });

    it('follows the connection status and reports a failed start', async () => {
        const { result } = renderHook(() => useLiveDanmaku(ROOM));
        await flush();
        expect(result.current.status).toBe('connecting');

        emit({
            roomId: ROOM,
            kind: 'status',
            status: 'connected',
            message: null
        });
        expect(result.current.status).toBe('connected');
        expect(result.current.statusMessage).toBeNull();

        emit({
            roomId: ROOM,
            kind: 'status',
            status: 'reconnecting',
            message: '连接断开'
        });
        expect(result.current.status).toBe('reconnecting');
        expect(result.current.statusMessage).toBe('连接断开');

        // 认不出来的状态不改界面。
        emit({ roomId: ROOM, kind: 'status', status: 'weird' });
        expect(result.current.status).toBe('reconnecting');

        emit({ roomId: ROOM, kind: 'status', status: 'failed', message: null });
        expect(result.current.status).toBe('failed');

        commandMocks.biliLiveDanmakuStart.mockRejectedValueOnce(
            new Error('boom')
        );
        const failed = renderHook(() => useLiveDanmaku(ROOM + 1));
        await flush();
        expect(failed.result.current.status).toBe('failed');
    });

    it('starts again on retry without disconnecting first', async () => {
        const { result, unmount } = renderHook(() => useLiveDanmaku(ROOM));
        await flush();
        emit({ roomId: ROOM, kind: 'status', status: 'failed', message: null });
        expect(result.current.status).toBe('failed');

        act(() => {
            result.current.retry();
        });
        await flush();

        expect(commandMocks.biliLiveDanmakuStart).toHaveBeenCalledTimes(2);
        expect(commandMocks.biliLiveDanmakuStop).not.toHaveBeenCalled();
        expect(result.current.status).toBe('connecting');

        unmount();
        expect(commandMocks.biliLiveDanmakuStop).toHaveBeenCalledTimes(1);
    });

    it('tracks popularity, watched count and the stream state', async () => {
        const { result } = renderHook(() => useLiveDanmaku(ROOM));
        await flush();

        emit({ roomId: ROOM, kind: 'popularity', popularity: 12_345 });
        emit({
            roomId: ROOM,
            kind: 'watched',
            num: 6789,
            textSmall: '6789看过'
        });
        expect(result.current.popularity).toBe(12_345);
        expect(result.current.watched).toBe(6789);
        expect(result.current.watchedText).toBe('6789看过');

        emit({
            roomId: ROOM,
            kind: 'stream',
            live: false,
            message: '主播去吃饭了'
        });
        expect(result.current.live).toBe(false);
        expect(result.current.streamMessage).toBe('主播去吃饭了');
        // 下播不影响弹幕通道。
        expect(commandMocks.biliLiveDanmakuStop).not.toHaveBeenCalled();

        emit({ roomId: ROOM, kind: 'stream', live: true, message: null });
        expect(result.current.live).toBe(true);
        expect(result.current.streamMessage).toBeNull();
    });

    it('keeps at most the newest 500 comments', async () => {
        const { result } = renderHook(() => useLiveDanmaku(ROOM));
        await flush();

        emit({
            roomId: ROOM,
            kind: 'danmaku',
            items: Array.from({ length: 600 }, (_, index) => ({
                text: `弹幕${index}`,
                mode: 1,
                size: 25,
                color: 0xffffff
            }))
        });

        expect(result.current.items).toHaveLength(500);
        expect(result.current.items[0].text).toBe('弹幕100');
        expect(result.current.items[499].text).toBe('弹幕599');
    });
});

describe('parseLiveEvent', () => {
    it('accepts the documented shapes', () => {
        expect(
            parseLiveEvent({
                roomId: 1,
                kind: 'status',
                status: 'connected',
                message: null
            })
        ).toEqual({
            roomId: 1,
            kind: 'status',
            status: 'connected',
            message: null
        });
        expect(
            parseLiveEvent({
                roomId: '2',
                kind: 'danmaku',
                items: [{ text: ' a ', mode: '5', size: '18', color: '255' }]
            })
        ).toEqual({
            roomId: 2,
            kind: 'danmaku',
            items: [
                { text: 'a', mode: 5, size: 18, color: 0x0000ff, price: null }
            ]
        });
        expect(
            parseLiveEvent({
                roomId: 3,
                kind: 'watched',
                num: 9,
                textSmall: ''
            })
        ).toEqual({ roomId: 3, kind: 'watched', num: 9, textSmall: null });
        expect(parseLiveEvent({ roomId: 4, kind: 'stream', live: 0 })).toEqual({
            roomId: 4,
            kind: 'stream',
            live: false,
            message: null
        });
    });

    it('rejects payloads without a usable room id or kind', () => {
        expect(parseLiveEvent(undefined)).toBeNull();
        expect(parseLiveEvent([])).toBeNull();
        expect(
            parseLiveEvent({ kind: 'status', status: 'connected' })
        ).toBeNull();
        expect(parseLiveEvent({ roomId: 1 })).toBeNull();
        expect(
            parseLiveEvent({ roomId: 1, kind: 'status', status: 'weird' })
        ).toBeNull();
        expect(
            parseLiveEvent({ roomId: 1, kind: 'popularity', popularity: 'x' })
        ).toBeNull();
        expect(parseLiveEvent({ roomId: 1, kind: 'stream' })).toBeNull();
    });
});
