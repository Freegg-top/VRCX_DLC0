import { describe, expect, it } from 'vitest';

import {
    audioExtensionFromUrl,
    buildDownloadFileName,
    buildNeteaseGenerateBody,
    chunkSongIds,
    formatArtists,
    formatSongDuration,
    hasMoreSearchResults,
    isQrDeadEnd,
    isSessionExpiredError,
    mapSongUrlState,
    mergeLyricLines,
    NETEASE_SONG_URL_BATCH,
    neteaseErrorKind,
    neteaseErrorMessage,
    normalizeQrStatus,
    normalizeSession,
    parseLrc,
    parseLyricLines
} from './neteaseMusicModel';

describe('formatSongDuration', () => {
    it('formats milliseconds as m:ss and h:mm:ss', () => {
        expect(formatSongDuration(0)).toBe('0:00');
        expect(formatSongDuration(65_000)).toBe('1:05');
        expect(formatSongDuration(3_661_000)).toBe('1:01:01');
    });

    it('falls back to 0:00 for broken values', () => {
        expect(formatSongDuration(-1)).toBe('0:00');
        expect(formatSongDuration(Number.NaN)).toBe('0:00');
    });
});

describe('formatArtists', () => {
    it('joins trimmed names and drops blanks', () => {
        expect(formatArtists([' 周杰伦 ', '', '温岚'])).toBe('周杰伦 / 温岚');
        expect(formatArtists([])).toBe('');
    });
});

describe('hasMoreSearchResults', () => {
    it('is true only while the loaded count is below the total', () => {
        expect(hasMoreSearchResults(30, 100)).toBe(true);
        expect(hasMoreSearchResults(100, 100)).toBe(false);
        expect(hasMoreSearchResults(120, 100)).toBe(false);
    });
});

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

describe('mapSongUrlState', () => {
    it('maps the play url codes', () => {
        expect(mapSongUrlState({ url: 'https://audio/1.mp3', code: 200 })).toBe(
            'playable'
        );
        expect(mapSongUrlState({ url: '', code: 404 })).toBe('no_copyright');
        expect(mapSongUrlState({ url: '', code: 104853 })).toBe('vip_only');
    });

    it('needs both code 200 and a url', () => {
        expect(mapSongUrlState({ url: '', code: 200 })).toBe('unavailable');
        expect(mapSongUrlState({ url: 'https://audio/1.mp3', code: 500 })).toBe(
            'unavailable'
        );
        expect(mapSongUrlState(null)).toBe('unavailable');
    });
});

describe('netease errors', () => {
    // 命令桥会先套一层 `Tauri command failed: <命令名>`，前缀不一定在开头
    const wrapped = (kind: string, detail: string) =>
        new Error(
            `Tauri command failed: app__netease__search: netease:${kind}: ${detail}`
        );

    it('finds the kind anywhere in the message', () => {
        expect(neteaseErrorKind(wrapped('not_logged_in', 'x'))).toBe(
            'not_logged_in'
        );
        expect(neteaseErrorKind(wrapped('no_copyright', 'x'))).toBe(
            'no_copyright'
        );
        expect(neteaseErrorKind(wrapped('vip_only', 'x'))).toBe('vip_only');
        expect(neteaseErrorKind(wrapped('error', 'x'))).toBe('error');
        expect(neteaseErrorKind(new Error('boom'))).toBe('unknown');
        expect(neteaseErrorKind('boom')).toBe('unknown');
    });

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

describe('parseLrc', () => {
    it('parses timed lines and ignores metadata tags', () => {
        const text = [
            '[ti:晴天]',
            '[ar:周杰伦]',
            '[00:12.50]故事的小黄花',
            '[00:15.00][00:20.00]从出生那年就飘着',
            '[00:25]吹着前奏望着天空',
            '没有时间标签的一行',
            '[00:30.00]'
        ].join('\n');

        expect(parseLrc(text)).toEqual([
            { timeMs: 12_500, text: '故事的小黄花' },
            { timeMs: 15_000, text: '从出生那年就飘着' },
            { timeMs: 20_000, text: '从出生那年就飘着' },
            { timeMs: 25_000, text: '吹着前奏望着天空' }
        ]);
    });

    it('handles millisecond fractions and sorts by time', () => {
        expect(parseLrc('[00:02.250]b\n[00:01.5]a')).toEqual([
            { timeMs: 1500, text: 'a' },
            { timeMs: 2250, text: 'b' }
        ]);
    });

    it('returns nothing for empty text', () => {
        expect(parseLrc('')).toEqual([]);
    });
});

describe('mergeLyricLines', () => {
    it('aligns the translation by timestamp and keeps translation-only lines', () => {
        const original = parseLrc('[00:01.00]a\n[00:02.00]b');
        const translation = parseLrc('[00:02.00]B\n[00:03.00]C');

        expect(mergeLyricLines(original, translation)).toEqual([
            { timeMs: 1000, original: 'a', translation: null },
            { timeMs: 2000, original: 'b', translation: 'B' },
            { timeMs: 3000, original: '', translation: 'C' }
        ]);
    });

    it('parses both sides in one call', () => {
        expect(
            parseLyricLines({
                original: '[00:01.00]a',
                translation: '[00:01.00]A'
            })
        ).toEqual([{ timeMs: 1000, original: 'a', translation: 'A' }]);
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

describe('chunkSongIds', () => {
    it('splits ids into fixed-size batches without dropping any', () => {
        const ids = Array.from({ length: 250 }, (_, index) => index + 1);

        expect(chunkSongIds(ids, 100)).toEqual([
            ids.slice(0, 100),
            ids.slice(100, 200),
            ids.slice(200)
        ]);
        expect(chunkSongIds(ids)).toHaveLength(3);
        expect(NETEASE_SONG_URL_BATCH).toBe(100);
    });

    it('handles empty lists, exact multiples and odd sizes', () => {
        expect(chunkSongIds([])).toEqual([]);
        expect(chunkSongIds([1, 2, 3, 4], 2)).toEqual([
            [1, 2],
            [3, 4]
        ]);
        expect(chunkSongIds([1, 2, 3], 2)).toEqual([[1, 2], [3]]);
    });

    it('falls back to the default size for broken sizes', () => {
        const ids = Array.from({ length: 101 }, (_, index) => index + 1);

        expect(chunkSongIds(ids, 0)).toHaveLength(2);
        expect(chunkSongIds(ids, -5)).toHaveLength(2);
        expect(chunkSongIds(ids, Number.NaN)).toHaveLength(2);
    });
});

describe('audioExtensionFromUrl', () => {
    it('takes the audio extension from the url path', () => {
        expect(audioExtensionFromUrl('https://audio.example/1.mp3')).toBe(
            '.mp3'
        );
        expect(audioExtensionFromUrl('https://audio.example/a/b/2.flac')).toBe(
            '.flac'
        );
        expect(
            audioExtensionFromUrl('https://audio.example/3.m4a?token=abc#t=1')
        ).toBe('.m4a');
        expect(audioExtensionFromUrl('https://audio.example/4.WAV')).toBe(
            '.wav'
        );
        expect(audioExtensionFromUrl('https://audio.example/5.ogg')).toBe(
            '.ogg'
        );
        expect(audioExtensionFromUrl('https://audio.example/6.aac')).toBe(
            '.aac'
        );
    });

    it('defaults to mp3 when the path has no recognisable audio extension', () => {
        expect(
            audioExtensionFromUrl(
                'https://music.example/song/media/outer/url?id=7'
            )
        ).toBe('.mp3');
        expect(audioExtensionFromUrl('https://audio.example/track')).toBe(
            '.mp3'
        );
        expect(audioExtensionFromUrl('https://audio.example/7.mp4')).toBe(
            '.mp3'
        );
        expect(audioExtensionFromUrl('https://audio.example/8.m3u8')).toBe(
            '.mp3'
        );
        expect(audioExtensionFromUrl('https://audio.example/.mp3')).toBe(
            '.mp3'
        );
        expect(audioExtensionFromUrl('')).toBe('.mp3');
        expect(audioExtensionFromUrl('not a url')).toBe('.mp3');
    });
});

describe('buildDownloadFileName', () => {
    const song = { name: '晴天', artists: ['周杰伦', '温岚'] };

    it('builds `<two-digit index>. <name> - <artists>` plus the url extension', () => {
        // 歌手之间的「/」换成全角斜线：文件名里不能有半角斜线。
        expect(
            buildDownloadFileName(0, song, 'https://audio.example/1.mp3')
        ).toBe('01. 晴天 - 周杰伦／温岚.mp3');
        expect(
            buildDownloadFileName(8, song, 'https://audio.example/9.flac')
        ).toBe('09. 晴天 - 周杰伦／温岚.flac');
        expect(
            buildDownloadFileName(99, song, 'https://audio.example/100.mp3')
        ).toBe('100. 晴天 - 周杰伦／温岚.mp3');
        expect(
            buildDownloadFileName(
                0,
                { name: '晴天', artists: ['周杰伦'] },
                'https://audio.example/1.mp3'
            )
        ).toBe('01. 晴天 - 周杰伦.mp3');
    });

    it('strips characters that cannot appear in file names', () => {
        expect(
            buildDownloadFileName(
                1,
                { name: 'a/b:c*d?e"f<g>h|i', artists: ['x\\y'] },
                'https://audio.example/2.mp3'
            )
        ).toBe('02. abcdefghi - xy.mp3');
    });

    it('keeps the index when the song has no artists', () => {
        expect(
            buildDownloadFileName(
                2,
                { name: '稻香', artists: [] },
                'https://audio.example/3'
            )
        ).toBe('03. 稻香.mp3');
    });
});
