// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { NeteaseTrack } from '../client/types';

const commandMocks = vi.hoisted(() => ({
    songUrl: vi.fn(),
    lyricLines: vi.fn(),
    mediaUpdate: vi.fn(),
    mediaPlayback: vi.fn(),
    mediaClear: vi.fn()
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

const textMocks = vi.hoisted(() => ({
    TEXT: {
        'view.netease_client.player_error_vip': '需要 VIP 才能播放',
        'view.netease_client.player_error_copyright': '暂无版权，已跳过',
        'view.netease_client.player_error_unknown': '无法播放，已跳过',
        'view.netease_client.player_click_to_play': '点击播放开始'
    } as Record<string, string>
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        neteaseSongUrl: commandMocks.songUrl,
        neteaseLyricLines: commandMocks.lyricLines,
        appMediaSessionUpdate: commandMocks.mediaUpdate,
        appMediaSessionPlayback: commandMocks.mediaPlayback,
        appMediaSessionClear: commandMocks.mediaClear
    }
}));

vi.mock('@/platform/tauri/events', () => ({
    onTauriEvent: eventMocks.onTauriEvent
}));

vi.mock('@/services/i18nService', () => ({
    default: { t: (key: string) => textMocks.TEXT[key] ?? key }
}));

import { NeteasePlayerHost } from './NeteasePlayerHost';
import {
    resetNeteasePlayerForTests,
    useNeteasePlayer
} from './neteasePlayerStore';
import { onPlayerKeyDown } from './playerKeyboard';
import type { NeteaseQueueItem } from './playerTypes';
import { toQueueItems } from './queueUid';

function track(
    id: number,
    overrides: Partial<NeteaseTrack> = {}
): NeteaseTrack {
    return {
        id,
        name: `歌曲 ${id}`,
        alias: [],
        artists: [{ id: id * 10, name: `歌手 ${id}` }],
        album: { id: id * 100, name: `专辑 ${id}` },
        cover: `https://img.example/${id}.jpg`,
        durationMs: 180_000,
        fee: 0,
        mvId: 0,
        pop: 0,
        ...overrides
    };
}

/** 一条还没带记录 id 的记录：远端同步过来的数据可能缺 `uid`，store 要补上。 */
function withoutUid(song: NeteaseTrack): NeteaseQueueItem {
    return song as NeteaseQueueItem;
}

function songUrlResult(id: number, overrides: Record<string, unknown> = {}) {
    return {
        id,
        url: `http://music.example/${id}.mp3`,
        br: 320_000,
        level: 'exhigh',
        type: 'mp3',
        size: 1024,
        code: 200,
        reason: 'ok',
        freeTrial: null,
        message: null,
        ...overrides
    };
}

function unavailable(id: number, reason: string) {
    return songUrlResult(id, { url: '', code: 403, reason });
}

const state = () => useNeteasePlayer.getState();

/** 挂载宿主（创建 `<audio>`），返回元素。 */
async function mountHost() {
    render(<NeteasePlayerHost />);
    const audio = screen.getByTestId(
        'netease-player-audio'
    ) as HTMLAudioElement;
    await act(async () => {
        await Promise.resolve();
    });
    return { audio };
}

/** 起播一个列表并等到真正开始播。 */
async function playFrom(tracks: NeteaseTrack[], index: number) {
    await act(async () => {
        useNeteasePlayer.getState().playTracks(tracks, index);
    });
    await waitFor(() => expect(state().playing).toBe(true));
}

describe('netease player core', () => {
    beforeEach(() => {
        localStorage.clear();
        vi.clearAllMocks();
        eventMocks.handlers.clear();
        resetNeteasePlayerForTests();
        commandMocks.songUrl.mockImplementation(async (id: number) =>
            songUrlResult(id)
        );
        commandMocks.lyricLines.mockImplementation(async () => ({
            lines: [
                { timeMs: 0, text: '第一行', translation: '', words: null },
                { timeMs: 10_000, text: '第二行', translation: '', words: null }
            ]
        }));
        commandMocks.mediaUpdate.mockResolvedValue(null);
        commandMocks.mediaPlayback.mockResolvedValue(null);
        commandMocks.mediaClear.mockResolvedValue(null);
        // jsdom 的 <audio> 什么都不做：play / pause / load 自己造
        vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(
            function (this: HTMLMediaElement) {
                Object.defineProperty(this, 'paused', {
                    value: false,
                    configurable: true,
                    writable: true
                });
                this.dispatchEvent(new Event('play'));
                this.dispatchEvent(new Event('playing'));
                return Promise.resolve();
            }
        );
        vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(
            function (this: HTMLMediaElement) {
                Object.defineProperty(this, 'paused', {
                    value: true,
                    configurable: true,
                    writable: true
                });
                this.dispatchEvent(new Event('pause'));
            }
        );
        vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(
            () => undefined
        );
    });

    afterEach(() => {
        cleanup();
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('plays a list as the queue from the given index and fetches the song url', async () => {
        const { audio } = await mountHost();
        const tracks = [track(1), track(2), track(3)];

        await playFrom(tracks, 1);

        expect(state().queue).toHaveLength(3);
        expect(state().index).toBe(1);
        expect(state().current?.id).toBe(2);
        expect(state().loading).toBe(false);
        expect(state().error).toBeNull();
        expect(commandMocks.songUrl).toHaveBeenCalledWith(2, 'exhigh');
        expect(audio.getAttribute('src')).toBe('http://music.example/2.mp3');
        // 当前歌曲变化时取歌词
        expect(commandMocks.lyricLines).toHaveBeenCalledWith(2);
        await waitFor(() =>
            expect(state().lyrics?.map((line) => line.text)).toEqual([
                '第一行',
                '第二行'
            ])
        );
    });

    it('adds the song to the recent list once it starts playing', async () => {
        await mountHost();

        await playFrom([track(1), track(2)], 0);
        await act(async () => {
            useNeteasePlayer.getState().playNext();
        });
        await waitFor(() => expect(state().index).toBe(1));

        expect(state().recent.map((item) => item.id)).toEqual([2, 1]);
        const stored = JSON.parse(
            localStorage.getItem('VRCX_0_NeteasePlayerRecent') ?? '[]'
        );
        expect(stored.map((item: NeteaseTrack) => item.id)).toEqual([2, 1]);
    });

    it('playNow appends the tracks to the end and plays the first appended one', async () => {
        await mountHost();
        await playFrom([track(1), track(2)], 1);
        const before = state().queue;
        commandMocks.songUrl.mockClear();

        await act(async () => {
            useNeteasePlayer.getState().playNow([track(3), track(4)]);
        });
        await waitFor(() => expect(state().playing).toBe(true));

        expect(state().queue.map((item) => item.id)).toEqual([1, 2, 3, 4]);
        expect(state().index).toBe(2);
        expect(state().current?.id).toBe(3);
        expect(commandMocks.songUrl).toHaveBeenCalledWith(3, 'exhigh');
        // 原有记录不变，新追加的每条都有新的记录 id
        expect(
            state()
                .queue.slice(0, 2)
                .map((item) => item.uid)
        ).toEqual(before.map((item) => item.uid));
        expect(new Set(state().queue.map((item) => item.uid)).size).toBe(4);
        expect(state().recent.map((item) => item.id)).toEqual([3, 2]);
    });

    it('playNow gives a new record id even when the song is already in the queue', async () => {
        await mountHost();
        await playFrom([track(1)], 0);
        const oldUid = state().queue[0].uid;

        await act(async () => {
            useNeteasePlayer.getState().playNow([track(1)]);
        });
        await waitFor(() => expect(state().index).toBe(1));

        expect(state().queue.map((item) => item.id)).toEqual([1, 1]);
        expect(state().queue[1].uid).not.toBe(oldUid);
        expect(state().queue[0].uid).toBe(oldUid);
        expect(state().current?.id).toBe(1);
    });

    it('playNow on an empty queue behaves like playTracks from the first track', async () => {
        await mountHost();

        await act(async () => {
            useNeteasePlayer.getState().playNow([track(5), track(6)]);
        });
        await waitFor(() => expect(state().playing).toBe(true));

        expect(state().queue.map((item) => item.id)).toEqual([5, 6]);
        expect(state().index).toBe(0);
        expect(state().current?.id).toBe(5);
        expect(new Set(state().queue.map((item) => item.uid)).size).toBe(2);
        expect(state().error).toBeNull();
    });

    it('keeps the reason visible while the next song loads, then clears it', async () => {
        await mountHost();
        let release: (() => void) | null = null;
        commandMocks.songUrl.mockImplementation((id: number) => {
            if (id === 1) {
                return Promise.resolve(unavailable(1, 'vip'));
            }
            return new Promise((resolve) => {
                release = () => resolve(songUrlResult(2));
            });
        });

        await act(async () => {
            useNeteasePlayer.getState().playTracks([track(1), track(2)], 0);
        });

        await waitFor(() => expect(state().index).toBe(1));
        expect(state().error).toBe('需要 VIP 才能播放');
        expect(state().loading).toBe(true);
        expect(state().playing).toBe(false);

        await act(async () => {
            release?.();
        });
        await waitFor(() => expect(state().playing).toBe(true));
        expect(state().error).toBeNull();
    });

    it('maps the unavailable reasons to their own messages', async () => {
        await mountHost();
        // 下一首的地址一直不返回：失败原因不会被后面的歌盖掉
        const never = new Promise(() => undefined);
        commandMocks.songUrl.mockImplementation((id: number) => {
            if (id === 1) {
                return Promise.resolve(unavailable(1, 'vip'));
            }
            if (id === 2) {
                return Promise.resolve(unavailable(2, 'copyright'));
            }
            if (id === 3) {
                return Promise.resolve(unavailable(3, 'unknown'));
            }
            return never;
        });
        const cases = [
            [1, '需要 VIP 才能播放'],
            [2, '暂无版权，已跳过'],
            [3, '无法播放，已跳过']
        ] as const;

        for (const [id, message] of cases) {
            await act(async () => {
                useNeteasePlayer
                    .getState()
                    .playTracks([track(id), track(9)], 0);
            });
            await waitFor(() => expect(state().index).toBe(1));
            expect(state().error).toBe(message);
        }
    });

    it('skips unplayable songs and stops after five failures in a row', async () => {
        await mountHost();
        const tracks = [1, 2, 3, 4, 5, 6].map((id) => track(id));
        commandMocks.songUrl.mockImplementation(async (id: number) =>
            unavailable(id, 'copyright')
        );

        await act(async () => {
            useNeteasePlayer.getState().playTracks(tracks, 0);
        });

        await waitFor(() =>
            expect(commandMocks.songUrl).toHaveBeenCalledTimes(5)
        );
        expect(state().playing).toBe(false);
        expect(state().loading).toBe(false);
        expect(state().index).toBe(4);
        expect(state().current?.id).toBe(5);
        expect(state().error).toBe('暂无版权，已跳过');
        expect(
            screen.getByTestId('netease-player-audio').getAttribute('src')
        ).toBeNull();
    });

    it('replays the same song when it ends in single-loop mode', async () => {
        const { audio } = await mountHost();
        await playFrom([track(1), track(2)], 0);
        act(() => {
            useNeteasePlayer.getState().setMode('one');
        });
        audio.currentTime = 180;

        act(() => {
            audio.dispatchEvent(new Event('ended'));
        });

        expect(state().index).toBe(0);
        expect(state().playing).toBe(true);
        expect(audio.currentTime).toBe(0);
        // 没有重新取地址
        expect(commandMocks.songUrl).toHaveBeenCalledTimes(1);
    });

    it('moves to the next song on a manual next even in single-loop mode', async () => {
        await mountHost();
        await playFrom([track(1), track(2)], 0);
        act(() => {
            useNeteasePlayer.getState().setMode('one');
        });

        act(() => {
            useNeteasePlayer.getState().playNext();
        });

        expect(state().index).toBe(1);
        expect(state().current?.id).toBe(2);
    });

    it('goes back to the first song at the end of the queue in loop mode', async () => {
        const { audio } = await mountHost();
        await playFrom([track(1), track(2)], 1);

        act(() => {
            audio.dispatchEvent(new Event('ended'));
        });

        await waitFor(() => expect(state().index).toBe(0));
        expect(state().current?.id).toBe(1);
    });

    it('plays the shuffled order in shuffle mode and stops at its end', async () => {
        // 固定随机数：打乱后的顺序是 [0, 2, 1]
        vi.spyOn(Math, 'random').mockReturnValue(0.5);
        const { audio } = await mountHost();
        await playFrom([track(1), track(2), track(3)], 0);
        act(() => {
            useNeteasePlayer.getState().setMode('shuffle');
        });

        act(() => {
            useNeteasePlayer.getState().playNext();
        });
        expect(state().index).toBe(2);
        await waitFor(() => expect(state().playing).toBe(true));

        act(() => {
            useNeteasePlayer.getState().playNext();
        });
        expect(state().index).toBe(1);
        await waitFor(() => expect(state().playing).toBe(true));

        audio.currentTime = 180;
        act(() => {
            audio.dispatchEvent(new Event('ended'));
        });

        expect(state().playing).toBe(false);
        expect(state().positionMs).toBe(0);
        expect(audio.currentTime).toBe(0);
    });

    it('cycles the mode from loop to one to shuffle and back', async () => {
        await mountHost();

        expect(state().mode).toBe('loop');
        act(() => {
            useNeteasePlayer.getState().cycleMode();
        });
        expect(state().mode).toBe('one');
        act(() => {
            useNeteasePlayer.getState().cycleMode();
        });
        expect(state().mode).toBe('shuffle');
        act(() => {
            useNeteasePlayer.getState().cycleMode();
        });
        expect(state().mode).toBe('loop');
    });

    it('inserts after the current song, appends at the end and removes rows', async () => {
        await mountHost();
        await playFrom([track(1), track(2), track(3)], 0);

        act(() => {
            useNeteasePlayer.getState().queueAddNext([track(9)]);
        });
        expect(state().queue.map((item) => item.id)).toEqual([1, 9, 2, 3]);
        expect(state().index).toBe(0);

        act(() => {
            useNeteasePlayer.getState().queueAppend([track(10)]);
        });
        expect(state().queue.map((item) => item.id)).toEqual([1, 9, 2, 3, 10]);

        // 删掉当前这首：换成后一首继续播
        act(() => {
            useNeteasePlayer.getState().queueRemove(0);
        });
        expect(state().queue.map((item) => item.id)).toEqual([9, 2, 3, 10]);
        expect(state().index).toBe(0);
        expect(state().current?.id).toBe(9);
        await waitFor(() => expect(state().playing).toBe(true));

        // 删掉当前前面的歌：当前歌不变，下标前移
        act(() => {
            useNeteasePlayer.getState().playNext();
        });
        await waitFor(() => expect(state().index).toBe(1));
        act(() => {
            useNeteasePlayer.getState().queueRemove(0);
        });
        expect(state().queue.map((item) => item.id)).toEqual([2, 3, 10]);
        expect(state().index).toBe(0);
        expect(state().current?.id).toBe(2);
    });

    it('gives every queue record its own id, even for the same song twice', async () => {
        await mountHost();
        const song = track(1);
        await playFrom([song, song, track(2)], 0);

        const uids = state().queue.map((item) => item.uid);
        expect(new Set(uids).size).toBe(3);
        // 调用方手里的歌曲对象不带记录 id（没有被就地改写）
        expect((song as { uid?: string }).uid).toBeUndefined();

        act(() => {
            useNeteasePlayer.getState().queueAddNext([song]);
            useNeteasePlayer.getState().queueAppend([song]);
        });
        const all = state().queue.map((item) => item.uid);
        expect(all).toHaveLength(5);
        expect(new Set(all).size).toBe(5);

        // 在队列面板里点另一首重新播放：还是同一批记录，id 不变
        await act(async () => {
            useNeteasePlayer.getState().playTracks(state().queue, 2);
        });
        expect(state().queue.map((item) => item.uid)).toEqual(all);
    });

    it('moves a record without interrupting the current song', async () => {
        const { audio } = await mountHost();
        await playFrom([track(1), track(2), track(3)], 0);
        const before = state().queue;
        commandMocks.songUrl.mockClear();

        act(() => {
            useNeteasePlayer.getState().queueMove(before[2].uid, before[0].uid);
        });

        expect(state().queue.map((item) => item.id)).toEqual([3, 1, 2]);
        // 记录 id 跟着记录走
        expect(state().queue.map((item) => item.uid)).toEqual([
            before[2].uid,
            before[0].uid,
            before[1].uid
        ]);
        // 当前这首歌跟着它的记录走：不重播、不换源
        expect(state().index).toBe(1);
        expect(state().current).toBe(before[0]);
        expect(state().playing).toBe(true);
        expect(audio.getAttribute('src')).toBe('http://music.example/1.mp3');
        expect(commandMocks.songUrl).not.toHaveBeenCalled();
        // 顺序变了就写回本地存储
        const stored = JSON.parse(
            localStorage.getItem('VRCX_0_NeteasePlayerQueue') ?? '{}'
        );
        expect(stored.tracks.map((item: { id: number }) => item.id)).toEqual([
            3, 1, 2
        ]);
        expect(stored.index).toBe(1);

        // 不认识的记录 id、或者原地不动：什么都不做
        const moved = state().queue;
        act(() => {
            useNeteasePlayer.getState().queueMove('nope', before[0].uid);
            useNeteasePlayer.getState().queueMove(before[0].uid, before[0].uid);
        });
        expect(state().queue).toBe(moved);
    });

    it('plays the song that now follows the current one in loop mode', async () => {
        await mountHost();
        await playFrom([track(1), track(2), track(3)], 0);

        // 把最后一首挪到最前面：当前这首（1）变成第二首，下一首是原来的第二首
        act(() => {
            const queue = state().queue;
            useNeteasePlayer.getState().queueMove(queue[2].uid, queue[0].uid);
        });
        expect(state().queue.map((item) => item.id)).toEqual([3, 1, 2]);
        act(() => {
            useNeteasePlayer.getState().playNext();
        });
        expect(state().index).toBe(2);
        expect(state().current?.id).toBe(2);

        // 再把当前这首挪到队尾：列表循环回到新的队首
        act(() => {
            const queue = state().queue;
            useNeteasePlayer.getState().queueMove(queue[2].uid, queue[0].uid);
        });
        expect(state().queue.map((item) => item.id)).toEqual([2, 3, 1]);
        expect(state().index).toBe(0);
        act(() => {
            const queue = state().queue;
            useNeteasePlayer.getState().queueMove(queue[0].uid, queue[2].uid);
        });
        expect(state().queue.map((item) => item.id)).toEqual([3, 1, 2]);
        expect(state().index).toBe(2);
        act(() => {
            useNeteasePlayer.getState().playNext();
        });
        expect(state().index).toBe(0);
        expect(state().current?.id).toBe(3);
    });

    it('keeps replaying the current record in single-loop mode and moves on from its new position', async () => {
        const { audio } = await mountHost();
        await playFrom([track(1), track(2), track(3)], 0);
        act(() => {
            useNeteasePlayer.getState().setMode('one');
        });

        // 把后面的歌挪到当前这首前面：当前歌不动
        act(() => {
            const queue = state().queue;
            useNeteasePlayer.getState().queueMove(queue[2].uid, queue[0].uid);
        });
        expect(state().queue.map((item) => item.id)).toEqual([3, 1, 2]);
        expect(state().index).toBe(1);

        audio.currentTime = 180;
        act(() => {
            audio.dispatchEvent(new Event('ended'));
        });
        // 单曲循环：还是这一首，从头再播
        expect(state().index).toBe(1);
        expect(state().current?.id).toBe(1);
        expect(audio.currentTime).toBe(0);

        // 手动下一首：按新顺序走
        act(() => {
            useNeteasePlayer.getState().playNext();
        });
        expect(state().index).toBe(2);
        expect(state().current?.id).toBe(2);
    });

    it('rebuilds the shuffle order after a move so every song is still played once', async () => {
        vi.spyOn(Math, 'random').mockReturnValue(0.5);
        await mountHost();
        await playFrom([track(1), track(2), track(3), track(4)], 0);
        act(() => {
            useNeteasePlayer.getState().setMode('shuffle');
        });

        act(() => {
            const queue = state().queue;
            useNeteasePlayer.getState().queueMove(queue[3].uid, queue[0].uid);
        });
        expect(state().queue.map((item) => item.id)).toEqual([4, 1, 2, 3]);
        // 当前这首还在播；随机顺序从它重新开始
        expect(state().index).toBe(1);
        expect(state().current?.id).toBe(1);

        const visited = [state().current?.id];
        for (let step = 0; step < 3; step += 1) {
            act(() => {
                useNeteasePlayer.getState().playNext();
            });
            await waitFor(() => expect(state().playing).toBe(true));
            visited.push(state().current?.id);
        }
        // 剩下的三首各播一次：不重复、不漏
        expect([...visited].sort()).toEqual([1, 2, 3, 4]);

        // 随机顺序走完就停
        act(() => {
            useNeteasePlayer.getState().playNext();
        });
        expect(state().playing).toBe(false);
    });

    it('persists the record ids and backfills them for queues saved before they existed', async () => {
        await mountHost();
        await playFrom([track(1), track(2)], 0);
        const uids = state().queue.map((item) => item.uid);

        const stored = JSON.parse(
            localStorage.getItem('VRCX_0_NeteasePlayerQueue') ?? '{}'
        );
        expect(stored.tracks.map((item: { uid: string }) => item.uid)).toEqual(
            uids
        );

        // 旧版本存下来的队列没有记录 id：读回来时补上，同一首歌出现两次也各有一条
        localStorage.setItem(
            'VRCX_0_NeteasePlayerQueue',
            JSON.stringify({ tracks: [track(1), track(1), track(2)], index: 0 })
        );
        vi.resetModules();
        const store = await import('./neteasePlayerStore');
        const restored = store.useNeteasePlayer.getState();
        expect(restored.queue.map((item) => item.id)).toEqual([1, 1, 2]);
        expect(new Set(restored.queue.map((item) => item.uid)).size).toBe(3);
        expect(restored.index).toBe(0);
    });

    it('replaces the queue without reloading the current song when the current record stays', async () => {
        const { audio } = await mountHost();
        await playFrom([track(1), track(2), track(3)], 0);
        const before = state().queue;
        commandMocks.songUrl.mockClear();
        commandMocks.lyricLines.mockClear();
        act(() => {
            audio.currentTime = 42;
            audio.dispatchEvent(new Event('timeupdate'));
        });
        expect(state().positionMs).toBe(42_000);

        // 远端把队列换成 [3, 1, 2]：当前还是同一条记录，只是挪到了第 2 位
        act(() => {
            useNeteasePlayer
                .getState()
                .queueReplace([before[2], before[0], before[1]], 1);
        });

        expect(state().queue.map((item) => item.id)).toEqual([3, 1, 2]);
        expect(state().queue.map((item) => item.uid)).toEqual([
            before[2].uid,
            before[0].uid,
            before[1].uid
        ]);
        expect(state().index).toBe(1);
        expect(state().current).toBe(state().queue[1]);
        expect(state().current?.id).toBe(1);
        // 不换源、不暂停、不重新取地址 / 歌词，播放位置不动
        expect(state().playing).toBe(true);
        expect(state().loading).toBe(false);
        expect(state().positionMs).toBe(42_000);
        expect(audio.paused).toBe(false);
        expect(audio.getAttribute('src')).toBe('http://music.example/1.mp3');
        expect(commandMocks.songUrl).not.toHaveBeenCalled();
        expect(commandMocks.lyricLines).not.toHaveBeenCalled();
        // 队列变了照常写回本地存储
        const stored = JSON.parse(
            localStorage.getItem('VRCX_0_NeteasePlayerQueue') ?? '{}'
        );
        expect(stored.tracks.map((item: { id: number }) => item.id)).toEqual([
            3, 1, 2
        ]);
        expect(stored.index).toBe(1);
    });

    it('keeps an in-flight load alive when the replaced queue still has the current record', async () => {
        const { audio } = await mountHost();
        let release: (() => void) | null = null;
        commandMocks.songUrl.mockImplementation(
            (id: number) =>
                new Promise((resolve) => {
                    release = () => resolve(songUrlResult(id));
                })
        );

        act(() => {
            useNeteasePlayer.getState().playTracks([track(1), track(2)], 0);
        });
        expect(state().loading).toBe(true);
        const queue = state().queue;

        // 加载令牌没有被重置：地址回来之后照常接着播
        act(() => {
            useNeteasePlayer.getState().queueReplace([queue[1], queue[0]], 1);
        });
        expect(state().index).toBe(1);
        expect(state().loading).toBe(true);

        await act(async () => {
            release?.();
        });
        await waitFor(() => expect(state().playing).toBe(true));
        expect(state().current?.id).toBe(1);
        expect(audio.getAttribute('src')).toBe('http://music.example/1.mp3');
    });

    it('starts playing the new record when the current record is not in the replaced queue', async () => {
        const { audio } = await mountHost();
        await playFrom([track(1), track(2)], 0);
        const before = state().queue;

        act(() => {
            useNeteasePlayer
                .getState()
                .queueReplace([before[1], withoutUid(track(9))], 1);
        });

        expect(state().queue.map((item) => item.id)).toEqual([2, 9]);
        expect(state().index).toBe(1);
        expect(state().current?.id).toBe(9);
        await waitFor(() => expect(state().playing).toBe(true));
        expect(commandMocks.songUrl).toHaveBeenLastCalledWith(9, 'exhigh');
        expect(audio.getAttribute('src')).toBe('http://music.example/9.mp3');
    });

    it('fills in missing and duplicate record ids when replacing the queue', async () => {
        await mountHost();
        await playFrom([track(1)], 0);
        const plain = withoutUid(track(2));
        const first = { ...track(3), uid: 'same' };
        const second = { ...track(4), uid: 'same' };

        act(() => {
            useNeteasePlayer.getState().queueReplace([plain, first, second], 0);
        });

        const uids = state().queue.map((item) => item.uid);
        expect(state().queue.map((item) => item.id)).toEqual([2, 3, 4]);
        expect(new Set(uids).size).toBe(3);
        // 第一个出现的 id 保留，重复的补新的；调用方手里的对象没有被改写
        expect(uids[1]).toBe('same');
        expect(uids[2]).not.toBe('same');
        expect(uids[0]).not.toBe('');
        expect((plain as Partial<NeteaseQueueItem>).uid).toBeUndefined();
        expect(second.uid).toBe('same');
    });

    it('clamps the current index and clears the player for an empty replaced queue', async () => {
        const { audio } = await mountHost();
        await playFrom([track(1), track(2)], 0);
        const before = state().queue;

        // 越界的下标夹到有效范围
        act(() => {
            useNeteasePlayer
                .getState()
                .queueReplace([before[1], before[0]], 99);
        });
        expect(state().index).toBe(1);
        act(() => {
            useNeteasePlayer
                .getState()
                .queueReplace([before[1], before[0]], -5);
        });
        expect(state().index).toBe(0);

        // 空队列：没有记录可播，按清空处理
        act(() => {
            useNeteasePlayer.getState().queueReplace([], 0);
        });
        expect(state().queue).toHaveLength(0);
        expect(state().index).toBe(-1);
        expect(state().current).toBeNull();
        expect(state().playing).toBe(false);
        expect(audio.getAttribute('src')).toBeNull();
    });

    it('rebuilds the shuffle order after replacing the queue', async () => {
        vi.spyOn(Math, 'random').mockReturnValue(0.5);
        await mountHost();
        await playFrom([track(1), track(2), track(3)], 0);
        act(() => {
            useNeteasePlayer.getState().setMode('shuffle');
        });
        const before = state().queue;

        // 当前还是同一条记录，但前后都换了歌，而且它挪到了第 2 位
        act(() => {
            useNeteasePlayer
                .getState()
                .queueReplace(
                    [withoutUid(track(9)), before[0], withoutUid(track(8))],
                    1
                );
        });
        expect(state().index).toBe(1);
        expect(state().current?.id).toBe(1);
        expect(state().playing).toBe(true);

        const visited = [state().current?.id];
        for (let step = 0; step < 2; step += 1) {
            act(() => {
                useNeteasePlayer.getState().playNext();
            });
            await waitFor(() => expect(state().playing).toBe(true));
            visited.push(state().current?.id);
        }
        // 随机顺序按新队列重排（当前这首排第一），剩下的两首各播一次
        expect(visited).toEqual([1, 9, 8]);
    });

    it('prefetches the new next song after inserting one', async () => {
        const { audio } = await mountHost();
        await playFrom([track(1), track(2)], 0);

        act(() => {
            audio.currentTime = 176;
            audio.dispatchEvent(new Event('timeupdate'));
        });
        await waitFor(() =>
            expect(commandMocks.songUrl).toHaveBeenCalledWith(2, 'exhigh')
        );
        expect(commandMocks.songUrl).toHaveBeenCalledTimes(2);

        // 下一首播放：插进来的 3 成了新的下一首，要重新预取
        act(() => {
            useNeteasePlayer.getState().queueAddNext([track(3)]);
        });
        act(() => {
            audio.currentTime = 177;
            audio.dispatchEvent(new Event('timeupdate'));
        });
        await waitFor(() =>
            expect(commandMocks.songUrl).toHaveBeenCalledWith(3, 'exhigh')
        );
    });

    it('prefetches the new next song after appending one', async () => {
        const { audio } = await mountHost();
        // 播最后一首：列表循环的下一首是第一首
        await playFrom([track(1), track(2)], 1);

        act(() => {
            audio.currentTime = 176;
            audio.dispatchEvent(new Event('timeupdate'));
        });
        await waitFor(() =>
            expect(commandMocks.songUrl).toHaveBeenCalledWith(1, 'exhigh')
        );
        expect(commandMocks.songUrl).toHaveBeenCalledTimes(2);

        // 追加到末尾：下一首变成了 3
        act(() => {
            useNeteasePlayer.getState().queueAppend([track(3)]);
        });
        act(() => {
            audio.currentTime = 177;
            audio.dispatchEvent(new Event('timeupdate'));
        });
        await waitFor(() =>
            expect(commandMocks.songUrl).toHaveBeenCalledWith(3, 'exhigh')
        );
    });

    it('prefetches the new next song after removing the one that was next', async () => {
        const { audio } = await mountHost();
        await playFrom([track(1), track(2), track(3)], 0);

        act(() => {
            audio.currentTime = 176;
            audio.dispatchEvent(new Event('timeupdate'));
        });
        await waitFor(() =>
            expect(commandMocks.songUrl).toHaveBeenCalledWith(2, 'exhigh')
        );
        expect(commandMocks.songUrl).toHaveBeenCalledTimes(2);

        // 删掉原来排第二的那首：下一首变成了 3
        act(() => {
            useNeteasePlayer.getState().queueRemove(1);
        });
        act(() => {
            audio.currentTime = 177;
            audio.dispatchEvent(new Event('timeupdate'));
        });
        await waitFor(() =>
            expect(commandMocks.songUrl).toHaveBeenCalledWith(3, 'exhigh')
        );
    });

    it('prefetches the new next song after dragging one in front of it', async () => {
        const { audio } = await mountHost();
        await playFrom([track(1), track(2), track(3)], 0);

        act(() => {
            audio.currentTime = 176;
            audio.dispatchEvent(new Event('timeupdate'));
        });
        await waitFor(() =>
            expect(commandMocks.songUrl).toHaveBeenCalledWith(2, 'exhigh')
        );
        expect(commandMocks.songUrl).toHaveBeenCalledTimes(2);

        // 把最后一首拖到第二首前面：下一首变成了 3
        act(() => {
            const queue = state().queue;
            useNeteasePlayer.getState().queueMove(queue[2].uid, queue[1].uid);
        });
        act(() => {
            audio.currentTime = 177;
            audio.dispatchEvent(new Event('timeupdate'));
        });
        await waitFor(() =>
            expect(commandMocks.songUrl).toHaveBeenCalledWith(3, 'exhigh')
        );
    });

    it('clears the queue and stops playback', async () => {
        await mountHost();
        await playFrom([track(1), track(2)], 0);

        act(() => {
            useNeteasePlayer.getState().queueClear();
        });

        expect(state().queue).toHaveLength(0);
        expect(state().index).toBe(-1);
        expect(state().current).toBeNull();
        expect(state().playing).toBe(false);
        expect(state().positionMs).toBe(0);
        expect(commandMocks.mediaClear).toHaveBeenCalled();
    });

    it('plays only the free trial segment and moves on at its end', async () => {
        const { audio } = await mountHost();
        commandMocks.songUrl.mockImplementation(async (id: number) =>
            id === 1
                ? songUrlResult(1, {
                      reason: 'trial',
                      freeTrial: { startMs: 10_000, endMs: 20_000 }
                  })
                : songUrlResult(id)
        );

        await playFrom([track(1), track(2)], 0);
        // 加载后跳到试听起点
        expect(audio.currentTime).toBe(10);

        act(() => {
            audio.currentTime = 20;
            audio.dispatchEvent(new Event('timeupdate'));
        });

        await waitFor(() => expect(state().index).toBe(1));
        expect(state().current?.id).toBe(2);
    });

    it('prefetches the next song url with five seconds left and reuses it', async () => {
        const { audio } = await mountHost();
        await playFrom([track(1), track(2)], 0);
        expect(commandMocks.songUrl).toHaveBeenCalledTimes(1);

        act(() => {
            audio.currentTime = 176;
            audio.dispatchEvent(new Event('timeupdate'));
        });

        await waitFor(() =>
            expect(commandMocks.songUrl).toHaveBeenCalledWith(2, 'exhigh')
        );

        act(() => {
            useNeteasePlayer.getState().playNext();
        });
        await waitFor(() => expect(state().playing).toBe(true));
        // 下一首用的是预取好的地址，没有再请求一次
        expect(commandMocks.songUrl).toHaveBeenCalledTimes(2);
    });

    it('stays paused and asks for a click when the browser blocks playback', async () => {
        await mountHost();
        vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() =>
            Promise.reject(new Error('NotAllowedError'))
        );

        await act(async () => {
            useNeteasePlayer.getState().playTracks([track(1)], 0);
        });

        await waitFor(() => expect(state().error).toBe('点击播放开始'));
        expect(state().playing).toBe(false);
        expect(state().loading).toBe(false);
        // 不反复重试
        expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1);
    });

    it('pausing while the url is being fetched does not start the load over', async () => {
        const { audio } = await mountHost();
        let release: (() => void) | null = null;
        commandMocks.songUrl.mockImplementation(
            (id: number) =>
                new Promise((resolve) => {
                    release = () => resolve(songUrlResult(id));
                })
        );

        act(() => {
            useNeteasePlayer.getState().playTracks([track(1)], 0);
        });
        expect(state().loading).toBe(true);

        act(() => {
            useNeteasePlayer.getState().pause();
        });
        expect(state().loading).toBe(false);

        // 地址还没回来：再点播放只是记下「想播」，不重新取一遍
        act(() => {
            useNeteasePlayer.getState().play();
        });
        expect(commandMocks.songUrl).toHaveBeenCalledTimes(1);

        await act(async () => {
            release?.();
        });
        expect(state().playing).toBe(true);
        expect(audio.getAttribute('src')).toBe('http://music.example/1.mp3');
    });

    it('applies volume and mute to the audio element', async () => {
        const { audio } = await mountHost();

        act(() => {
            useNeteasePlayer.getState().setVolume(30);
        });
        expect(audio.volume).toBeCloseTo(0.3);
        expect(state().volume).toBe(30);

        act(() => {
            useNeteasePlayer.getState().setMuted(true);
        });
        expect(audio.muted).toBe(true);

        // 拖动音量滑条时顺手取消静音
        act(() => {
            useNeteasePlayer.getState().setVolume(60);
        });
        expect(state().muted).toBe(false);
        expect(audio.muted).toBe(false);
    });

    it('seeks inside the audio element and clamps to the duration', async () => {
        const { audio } = await mountHost();
        await playFrom([track(1)], 0);

        act(() => {
            useNeteasePlayer.getState().seekTo(30_000);
        });
        expect(audio.currentTime).toBe(30);
        expect(state().positionMs).toBe(30_000);

        act(() => {
            useNeteasePlayer.getState().seekTo(999_999);
        });
        expect(state().positionMs).toBe(180_000);
    });

    it('persists the queue, position, mode, volume and level', async () => {
        await mountHost();
        await playFrom([track(1), track(2)], 1);
        act(() => {
            useNeteasePlayer.getState().setMode('one');
            useNeteasePlayer.getState().setVolume(35);
            useNeteasePlayer.getState().setMuted(true);
            useNeteasePlayer.getState().setLevel('higher');
        });

        const queue = JSON.parse(
            localStorage.getItem('VRCX_0_NeteasePlayerQueue') ?? '{}'
        );
        expect(queue.index).toBe(1);
        expect(queue.tracks.map((item: NeteaseTrack) => item.id)).toEqual([
            1, 2
        ]);
        expect(localStorage.getItem('VRCX_0_NeteasePlayerMode')).toBe('"one"');
        expect(localStorage.getItem('VRCX_0_NeteasePlayerVolume')).toBe('35');
        expect(localStorage.getItem('VRCX_0_NeteasePlayerMuted')).toBe('true');
        expect(localStorage.getItem('VRCX_0_NeteasePlayerLevel')).toBe(
            '"higher"'
        );
    });

    it('restores the saved queue on startup without autoplaying', async () => {
        localStorage.setItem(
            'VRCX_0_NeteasePlayerQueue',
            JSON.stringify({ tracks: [track(1), track(2)], index: 1 })
        );
        localStorage.setItem('VRCX_0_NeteasePlayerPosition', '42000');
        localStorage.setItem('VRCX_0_NeteasePlayerMode', '"one"');
        localStorage.setItem('VRCX_0_NeteasePlayerVolume', '35');
        localStorage.setItem('VRCX_0_NeteasePlayerMuted', 'true');
        localStorage.setItem('VRCX_0_NeteasePlayerLevel', '"higher"');
        localStorage.setItem(
            'VRCX_0_NeteasePlayerRecent',
            JSON.stringify([track(7)])
        );
        vi.resetModules();
        const store = await import('./neteasePlayerStore');
        const { NeteasePlayerHost: FreshHost } =
            await import('./NeteasePlayerHost');

        const restored = store.useNeteasePlayer.getState();
        expect(restored.queue.map((item) => item.id)).toEqual([1, 2]);
        expect(restored.index).toBe(1);
        expect(restored.current?.id).toBe(2);
        expect(restored.positionMs).toBe(42_000);
        expect(restored.mode).toBe('one');
        expect(restored.volume).toBe(35);
        expect(restored.muted).toBe(true);
        expect(restored.level).toBe('higher');
        expect(restored.recent.map((item) => item.id)).toEqual([7]);
        expect(restored.playing).toBe(false);
        expect(commandMocks.songUrl).not.toHaveBeenCalled();

        // 等用户点播放：按保存的位置和音质开始播
        render(<FreshHost />);
        const audio = screen.getByTestId(
            'netease-player-audio'
        ) as HTMLAudioElement;
        await act(async () => {
            store.useNeteasePlayer.getState().play();
        });
        await waitFor(() =>
            expect(store.useNeteasePlayer.getState().playing).toBe(true)
        );
        expect(commandMocks.songUrl).toHaveBeenCalledWith(2, 'higher');
        expect(audio.currentTime).toBe(42);
        expect(store.useNeteasePlayer.getState().positionMs).toBe(42_000);
    });

    it('handles every media session action', async () => {
        const { audio } = await mountHost();
        await playFrom([track(1), track(2)], 0);
        const emit = (action: string, positionMs: number | null = null) =>
            act(() => {
                eventMocks.emit('media-session-action', { action, positionMs });
            });

        emit('pause');
        expect(state().playing).toBe(false);

        emit('play');
        expect(state().playing).toBe(true);

        emit('toggle');
        expect(state().playing).toBe(false);
        emit('toggle');
        expect(state().playing).toBe(true);

        emit('next');
        expect(state().index).toBe(1);
        await waitFor(() => expect(state().playing).toBe(true));

        emit('previous');
        expect(state().index).toBe(0);
        await waitFor(() => expect(state().playing).toBe(true));

        emit('seekTo', 30_000);
        expect(state().positionMs).toBe(30_000);
        expect(audio.currentTime).toBe(30);

        emit('stop');
        expect(state().playing).toBe(false);
    });

    it('sends the song to the system media session and syncs playback', async () => {
        vi.useFakeTimers();
        render(<NeteasePlayerHost />);
        await act(async () => {
            await Promise.resolve();
        });
        commandMocks.mediaUpdate.mockClear();
        commandMocks.mediaPlayback.mockClear();

        act(() => {
            useNeteasePlayer.setState({
                queue: toQueueItems([track(1)]),
                index: 0,
                current: track(1),
                playing: true,
                positionMs: 1000,
                durationMs: 180_000
            });
        });

        expect(commandMocks.mediaUpdate).toHaveBeenCalledWith(
            '歌曲 1',
            '歌手 1',
            '专辑 1',
            'https://img.example/1.jpg?param=512y512',
            180_000,
            1000,
            true
        );
        // 播放 / 暂停变化时同步一次
        expect(commandMocks.mediaPlayback).toHaveBeenCalledWith(true, 1000);

        commandMocks.mediaPlayback.mockClear();
        act(() => {
            useNeteasePlayer.setState({ playing: false, positionMs: 2000 });
        });
        expect(commandMocks.mediaPlayback).toHaveBeenCalledWith(false, 2000);

        // 每隔 5 秒同步一次
        commandMocks.mediaPlayback.mockClear();
        await act(async () => {
            await vi.advanceTimersByTimeAsync(5000);
        });
        expect(commandMocks.mediaPlayback).toHaveBeenCalledWith(false, 2000);
    });

    it('keeps playing when the media session calls fail', async () => {
        commandMocks.mediaUpdate.mockRejectedValue(new Error('no smtc'));
        commandMocks.mediaPlayback.mockImplementation(() => {
            throw new Error('no smtc');
        });
        const { audio } = await mountHost();

        await playFrom([track(1)], 0);

        expect(state().playing).toBe(true);
        expect(audio.getAttribute('src')).toBe('http://music.example/1.mp3');
    });

    it('toggles with space and skips with ctrl/cmd + arrows, leaving controls alone', async () => {
        await mountHost();
        await playFrom([track(1), track(2)], 0);
        const root = document.createElement('div');
        const button = document.createElement('button');
        const input = document.createElement('input');
        root.append(button, input);
        document.body.append(root);
        root.addEventListener('keydown', (event) => onPlayerKeyDown(event));

        fireEvent.keyDown(root, { key: ' ' });
        expect(state().playing).toBe(false);
        fireEvent.keyDown(root, { key: ' ' });
        expect(state().playing).toBe(true);

        // 焦点在按钮上：空格留给按钮自己
        fireEvent.keyDown(button, { key: ' ' });
        expect(state().playing).toBe(true);

        // 输入框里 Ctrl + → 是移动光标
        fireEvent.keyDown(input, { key: 'ArrowRight', ctrlKey: true });
        expect(state().index).toBe(0);

        fireEvent.keyDown(root, { key: 'ArrowRight', ctrlKey: true });
        expect(state().index).toBe(1);
        fireEvent.keyDown(root, { key: 'ArrowLeft', metaKey: true });
        expect(state().index).toBe(0);

        root.remove();
    });
});
