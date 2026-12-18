// 播放核心持久化的读取：清洗、截断之后，保存的下标要换算成新队列里的下标。

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/platform/tauri/bindings', () => ({
    commands: new Proxy({}, { get: () => vi.fn(() => Promise.resolve(null)) })
}));

vi.mock('@/platform/tauri/events', () => ({
    onTauriEvent: vi.fn(() => Promise.resolve(() => undefined))
}));

import { PLAYER_STORAGE_KEYS, readPersistedPlayerState } from './playerStorage';

/** 一条最小的歌曲记录（接口层只要求 id > 0）。 */
function song(id: number) {
    return {
        id,
        name: `歌曲 ${id}`,
        alias: [],
        artists: [{ id: id * 10, name: `歌手 ${id}` }],
        album: { id: id * 100, name: `专辑 ${id}` },
        cover: '',
        durationMs: 180_000,
        fee: 0,
        mvId: 0,
        pop: 0
    };
}

function save(tracks: unknown[], index: unknown) {
    localStorage.setItem(
        PLAYER_STORAGE_KEYS.queue,
        JSON.stringify({ tracks, index })
    );
}

describe('readPersistedPlayerState', () => {
    beforeEach(() => {
        localStorage.clear();
    });

    it('remaps the saved index when invalid records before the current song are dropped', () => {
        // 当前歌曲（原始下标 2）前面有一条无效记录
        save([song(1), { id: 0 }, song(2), null, song(3)], 2);

        const state = readPersistedPlayerState();

        expect(state.queue.map((item) => item.id)).toEqual([1, 2, 3]);
        expect(state.index).toBe(1);
        expect(state.queue[state.index].id).toBe(2);
    });

    it('keeps the current record when the saved queue is longer than the limit', () => {
        const tracks = Array.from({ length: 2500 }, (_, index) =>
            song(index + 1)
        );
        save(tracks, 2400);

        const state = readPersistedPlayerState();

        expect(state.queue).toHaveLength(2000);
        // 保留的是包含当前记录的一段连续记录（这里贴到队尾）
        expect(state.queue[0].id).toBe(501);
        expect(state.queue[1999].id).toBe(2500);
        expect(state.index).toBe(1900);
        expect(state.queue[state.index].id).toBe(2401);
    });

    it('keeps the first records when the current song is near the start of a long queue', () => {
        const tracks = Array.from({ length: 2500 }, (_, index) =>
            song(index + 1)
        );
        save(tracks, 300);

        const state = readPersistedPlayerState();

        expect(state.queue).toHaveLength(2000);
        expect(state.queue[0].id).toBe(1);
        expect(state.index).toBe(300);
        expect(state.queue[state.index].id).toBe(301);
    });

    it('has no current song for an empty or fully invalid queue', () => {
        save([], 0);
        expect(readPersistedPlayerState()).toMatchObject({
            queue: [],
            index: -1
        });

        save([{ id: 0 }, null, 'nope'], 1);
        expect(readPersistedPlayerState()).toMatchObject({
            queue: [],
            index: -1
        });

        localStorage.removeItem(PLAYER_STORAGE_KEYS.queue);
        expect(readPersistedPlayerState()).toMatchObject({
            queue: [],
            index: -1
        });
    });

    it('falls back to a valid index when the saved one is out of range', () => {
        save([song(1), song(2), song(3)], 99);
        expect(readPersistedPlayerState().index).toBe(2);

        save([song(1), song(2), song(3)], -1);
        expect(readPersistedPlayerState().index).toBe(0);

        // 小数截成整数
        save([song(1), song(2), song(3)], 1.7);
        expect(readPersistedPlayerState().index).toBe(1);

        // 保存的下标指向一条无效记录：退到它原来的位置上现在排着的记录
        save([song(1), { id: 0 }, song(3)], 1);
        const state = readPersistedPlayerState();
        expect(state.queue.map((item) => item.id)).toEqual([1, 3]);
        expect(state.index).toBe(1);
    });

    it('keeps the saved record ids and fills in the missing ones', () => {
        save([{ ...song(1), uid: 'a' }, song(2), { ...song(3), uid: 'a' }], 0);

        const uids = readPersistedPlayerState().queue.map((item) => item.uid);
        expect(uids[0]).toBe('a');
        expect(uids[1]).not.toBe('');
        // 重复的 id 补新的
        expect(uids[2]).not.toBe('a');
        expect(new Set(uids).size).toBe(3);
    });
});
