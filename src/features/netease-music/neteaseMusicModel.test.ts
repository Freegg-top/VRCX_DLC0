import { describe, expect, it } from 'vitest';

import {
    buildNeteaseGenerateBody,
    buildNeteaseListAddBody,
    buildNeteaseListCreateBody,
    buildNeteaseListDeleteBody,
    buildNeteaseQueueGenerateBody,
    isCustomListLimitError,
    isQrDeadEnd,
    isSessionExpiredError,
    NETEASE_LIST_MAX_TRACKS,
    neteaseErrorMessage,
    neteaseQueueListName,
    normalizeQrStatus,
    normalizeSession,
    toNeteaseListTracks
} from './neteaseMusicModel';
import type { NeteaseQueueItem } from './player/playerTypes';

describe('normalizeSession', () => {
    it('treats uid 0 as no uid and fills missing fields', () => {
        expect(normalizeSession({ loggedIn: true, uid: 0 })).toEqual({
            loggedIn: true,
            uid: null,
            nickname: '',
            avatarUrl: '',
            vipType: 0
        });
    });

    it('keeps a real uid and vip type', () => {
        expect(
            normalizeSession({
                loggedIn: true,
                uid: 42,
                nickname: '小明',
                avatarUrl: 'https://img.example/1.png',
                vipType: 1
            })
        ).toEqual({
            loggedIn: true,
            uid: 42,
            nickname: '小明',
            avatarUrl: 'https://img.example/1.png',
            vipType: 1
        });
    });

    it('never throws on junk', () => {
        expect(normalizeSession(null).loggedIn).toBe(false);
        expect(normalizeSession('nope').loggedIn).toBe(false);
    });
});

describe('qr status', () => {
    it('normalizes unknown statuses', () => {
        expect(normalizeQrStatus('waiting')).toBe('waiting');
        expect(normalizeQrStatus('scanned')).toBe('scanned');
        expect(normalizeQrStatus('confirmed')).toBe('confirmed');
        expect(normalizeQrStatus('expired')).toBe('expired');
        expect(normalizeQrStatus('whatever')).toBe('unknown');
        expect(normalizeQrStatus(undefined)).toBe('unknown');
    });

    it('only treats expired and failed as dead ends', () => {
        expect(isQrDeadEnd('expired')).toBe(true);
        expect(isQrDeadEnd('failed')).toBe(true);
        expect(isQrDeadEnd('unknown')).toBe(false);
        expect(isQrDeadEnd('waiting')).toBe(false);
    });
});

describe('netease errors', () => {
    // 命令桥会先套一层 `Tauri command failed: <命令名>`，前缀不一定在开头
    const wrapped = (kind: string, detail: string) =>
        new Error(
            `Tauri command failed: app__netease__search: netease:${kind}: ${detail}`
        );

    it('detects an expired session', () => {
        expect(isSessionExpiredError(wrapped('not_logged_in', 'x'))).toBe(true);
        expect(isSessionExpiredError(wrapped('error', 'x'))).toBe(false);
    });

    it('keeps the server text only when it is Chinese', () => {
        expect(neteaseErrorMessage(wrapped('error', '该歌曲暂无版权'))).toBe(
            '该歌曲暂无版权'
        );
        expect(
            neteaseErrorMessage(
                wrapped('error', 'HTTP 500 invalid JSON response')
            )
        ).toBe('');
        expect(neteaseErrorMessage(new Error('network down'))).toBe('');
    });
});

describe('buildNeteaseGenerateBody', () => {
    const song = { kind: 'song', id: 7, name: '晴天' } as const;
    const playlist = { kind: 'playlist', id: 99, name: '我的歌单' } as const;

    it('omits the order for a single song', () => {
        expect(
            buildNeteaseGenerateBody({
                target: song,
                mode: 'lite',
                quality: 'exhigh',
                order: 'shuffle'
            })
        ).toEqual({
            pid: '7',
            platform: 'netease',
            kind: 'song',
            mode: 'lite',
            quality: 'exhigh'
        });
    });

    it('keeps the order for a playlist', () => {
        expect(
            buildNeteaseGenerateBody({
                target: playlist,
                mode: 'lyric',
                quality: 'lossless',
                order: 'shuffle'
            })
        ).toEqual({
            pid: '99',
            platform: 'netease',
            kind: 'playlist',
            mode: 'lyric',
            quality: 'standard',
            order: 'shuffle'
        });
    });
});

/** 队列里的一条记录（只填转换函数关心的字段）。 */
function queueItem(
    id: number,
    overrides: Partial<NeteaseQueueItem> = {},
    uid = `uid-${id}`
): NeteaseQueueItem {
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
        ...overrides,
        uid
    };
}

describe('toNeteaseListTracks', () => {
    it('maps queue records onto website list tracks', () => {
        expect(toNeteaseListTracks([queueItem(7)])).toEqual([
            {
                id: '7',
                name: '歌曲 7',
                artist: '歌手 7',
                cover: 'https://img.example/7.jpg',
                duration: 180,
                platform: 'netease'
            }
        ]);
    });

    it('keeps only the first record of a repeated song', () => {
        const tracks = toNeteaseListTracks([
            queueItem(1, { name: '第一处' }, 'uid-1'),
            queueItem(2),
            // 同一首歌在队列里又出现一次：网站只保留一份，顺序按第一次出现的位置
            queueItem(1, { name: '第二处' }, 'uid-1-again'),
            queueItem(1, { name: '第三处' }, 'uid-1-third')
        ]);

        expect(tracks.map((track) => track.id)).toEqual(['1', '2']);
        expect(tracks[0].name).toBe('第一处');
    });

    it('joins several artists the same way the UI does', () => {
        const [track] = toNeteaseListTracks([
            queueItem(1, {
                artists: [
                    { id: 10, name: '周杰伦' },
                    { id: 11, name: '' },
                    { id: 12, name: '温岚' }
                ]
            })
        ]);

        expect(track.artist).toBe('周杰伦 / 温岚');
    });

    it('turns milliseconds into whole seconds', () => {
        const [half, down, none] = toNeteaseListTracks([
            queueItem(1, { durationMs: 1500 }),
            queueItem(2, { durationMs: 1499 }),
            queueItem(3, { durationMs: 0 })
        ]);

        expect(half.duration).toBe(2);
        expect(down.duration).toBe(1);
        expect(none.duration).toBe(0);
    });

    it('falls back to the alias and drops ids the website cannot use', () => {
        const tracks = toNeteaseListTracks([
            queueItem(1, { name: '', alias: ['晴天'] }),
            queueItem(0),
            queueItem(-5),
            queueItem(Number.NaN)
        ]);

        expect(tracks).toHaveLength(1);
        expect(tracks[0]).toMatchObject({ id: '1', name: '晴天' });
    });

    it('never changes the records it was given', () => {
        const item = queueItem(1);
        const [track] = toNeteaseListTracks([item]);

        track.name = '改过的名字';

        expect(item.name).toBe('歌曲 1');
    });
});

describe('neteaseQueueListName', () => {
    it('stamps the local date and time', () => {
        expect(neteaseQueueListName(new Date(2026, 11, 18, 9, 5))).toBe(
            'VRCX_DLC0 · 当前播放 · 2026-12-18 09:05'
        );
        expect(neteaseQueueListName(new Date(2026, 0, 2, 23, 59))).toBe(
            'VRCX_DLC0 · 当前播放 · 2026-01-02 23:59'
        );
    });
});

describe('queue list request bodies', () => {
    const tracks = toNeteaseListTracks([queueItem(1), queueItem(2)]);

    it('creates, adds, generates and deletes with the shapes the website expects', () => {
        expect(buildNeteaseListCreateBody('我的列表')).toEqual({
            op: 'create',
            name: '我的列表'
        });
        expect(buildNeteaseListAddBody(12, tracks)).toEqual({
            op: 'add',
            id: 12,
            tracks
        });
        expect(
            buildNeteaseQueueGenerateBody({
                listId: 12,
                mode: 'lite',
                quality: 'lossless',
                order: 'shuffle'
            })
        ).toEqual({
            list_id: 12,
            mode: 'lite',
            quality: 'lossless',
            order: 'shuffle'
        });
        expect(buildNeteaseListDeleteBody(12)).toEqual({
            op: 'delete',
            id: 12
        });
    });

    it('pins video modes to the standard quality', () => {
        expect(
            buildNeteaseQueueGenerateBody({
                listId: 3,
                mode: 'lyric',
                quality: 'lossless',
                order: 'list'
            })
        ).toEqual({
            list_id: 3,
            mode: 'lyric',
            quality: 'standard',
            order: 'list'
        });
    });

    it('copies the tracks so later changes cannot leak into the request', () => {
        const body = buildNeteaseListAddBody(1, tracks);

        expect(body.tracks).not.toBe(tracks);
        expect(body.tracks).toEqual(tracks);
    });

    it('knows the website limit of one list', () => {
        expect(NETEASE_LIST_MAX_TRACKS).toBe(300);
    });
});

describe('isCustomListLimitError', () => {
    function apiError(message: string) {
        const error = new Error(message);
        error.name = 'FreeggApiError';
        (error as { status?: number }).status = 400;
        return error;
    }

    it('recognizes the full-lists reply of the website', () => {
        expect(isCustomListLimitError(apiError('自选歌单最多 20 个'))).toBe(
            true
        );
    });

    it('ignores every other failure', () => {
        expect(isCustomListLimitError(apiError('请先绑定网易云账号'))).toBe(
            false
        );
        expect(isCustomListLimitError(new Error('自选歌单最多 20 个'))).toBe(
            false
        );
    });
});
