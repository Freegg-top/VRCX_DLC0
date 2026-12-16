import { describe, expect, it } from 'vitest';

import {
    buildBindCookieBody,
    buildGenerateBody,
    buildPlaylistPath,
    buildQrCheckPath,
    buildQrNewPath,
    buildUnbindBody,
    formatTrackDuration,
    getTrackTotal,
    hasBoundPlatform,
    isQrDeadEnd,
    isSourceAvailable,
    isUnauthorizedError,
    isVideoMode,
    mapNeteaseQrCode,
    mapQqQrCode,
    parseJsonRecord,
    pickSourceId,
    readApiError,
    resolveKind,
    resolveQuality,
    type MusicParseResult,
    type MusicSource,
    type MusicState
} from './MusicParseModel';

function apiError(status: number, message: string) {
    const error = new Error(message);
    error.name = 'FreeggApiError';
    (error as { status?: number }).status = status;
    return error;
}

const sources: MusicSource[] = [
    {
        id: 'netease',
        label: '网易云',
        needsBinding: true,
        kinds: ['playlist', 'song', 'album']
    },
    {
        id: 'qq',
        label: 'QQ音乐',
        needsBinding: true,
        kinds: ['playlist']
    },
    { id: 'kuwo', label: '酷我', needsBinding: false, kinds: ['playlist'] }
];

function stateFixture(neteaseBound: boolean, qqBound = false): MusicState {
    return {
        logged_in: true,
        enabled: true,
        bound: neteaseBound || qqBound,
        account: null,
        platforms: {
            netease: { bound: neteaseBound, account: null },
            qq: { bound: qqBound, account: null }
        },
        sources
    };
}

describe('MusicParseModel', () => {
    it('maps netease QR codes', () => {
        expect(mapNeteaseQrCode(801)).toBe('waiting');
        expect(mapNeteaseQrCode('802')).toBe('scanned');
        expect(mapNeteaseQrCode(800)).toBe('expired');
        expect(mapNeteaseQrCode(803)).toBe('confirmed');
        // -1 是网易云接口繁忙，按失败处理
        expect(mapNeteaseQrCode(-1)).toBe('failed');
        expect(mapNeteaseQrCode(undefined)).toBe('failed');
    });

    it('maps QQ Music QR codes', () => {
        expect(mapQqQrCode('wait')).toBe('waiting');
        expect(mapQqQrCode('scanned')).toBe('scanned');
        expect(mapQqQrCode('expired')).toBe('expired');
        expect(mapQqQrCode('cancel')).toBe('cancelled');
        expect(mapQqQrCode('success')).toBe('confirmed');
        expect(mapQqQrCode('no-qm')).toBe('failed');
        expect(mapQqQrCode('error')).toBe('failed');
    });

    it('knows which QR statuses need a manual refresh', () => {
        expect(isQrDeadEnd('expired')).toBe(true);
        expect(isQrDeadEnd('cancelled')).toBe(true);
        expect(isQrDeadEnd('failed')).toBe(true);
        expect(isQrDeadEnd('waiting')).toBe(false);
        expect(isQrDeadEnd('scanned')).toBe(false);
    });

    it('builds the QR request paths per platform', () => {
        expect(buildQrNewPath('netease')).toBe('/api/music/qr/new');
        expect(buildQrNewPath('qq')).toBe('/api/music/qq/qr/new');
        expect(buildQrCheckPath('netease', 'a b')).toBe(
            '/api/music/qr/check?key=a%20b'
        );
        expect(buildQrCheckPath('qq', 'sig/1')).toBe(
            '/api/music/qq/qr/check?sig=sig%2F1'
        );
    });

    it('encodes the raw playlist input and sends the kind only', () => {
        expect(
            buildPlaylistPath('https://music.163.com/playlist?id=1', 'playlist')
        ).toBe(
            '/api/music/playlist?url=https%3A%2F%2Fmusic.163.com%2Fplaylist%3Fid%3D1&kind=playlist'
        );
        expect(buildPlaylistPath('123456', 'song')).toBe(
            '/api/music/playlist?url=123456&kind=song'
        );
    });

    it('builds cookie bind and unbind bodies', () => {
        expect(buildBindCookieBody('netease', 'MUSIC_U=1')).toEqual({
            mode: 'cookie',
            cookie: 'MUSIC_U=1'
        });
        expect(buildBindCookieBody('qq', 'qqmusic_key=1')).toEqual({
            cookie: 'qqmusic_key=1'
        });
        expect(buildUnbindBody('netease')).toBeUndefined();
        expect(buildUnbindBody('qq')).toEqual({ platform: 'qq' });
    });

    it('omits the order unless the playlist is shuffled', () => {
        expect(
            buildGenerateBody({
                pid: '1',
                platform: 'netease',
                kind: 'playlist',
                mode: 'lite',
                quality: 'lossless',
                order: 'list'
            })
        ).toEqual({
            pid: '1',
            platform: 'netease',
            kind: 'playlist',
            mode: 'lite',
            quality: 'lossless'
        });
        expect(
            buildGenerateBody({
                pid: '1',
                platform: 'netease',
                kind: 'playlist',
                mode: 'lite',
                quality: 'exhigh',
                order: 'shuffle'
            }).order
        ).toBe('shuffle');
    });

    it('forces standard audio for the video modes', () => {
        expect(isVideoMode('lite')).toBe(false);
        expect(isVideoMode('videolite')).toBe(true);
        expect(isVideoMode('lyric')).toBe(true);
        expect(resolveQuality('lite', 'lossless')).toBe('lossless');
        expect(resolveQuality('videolite', 'lossless')).toBe('standard');
        expect(resolveQuality('lyric', 'higher')).toBe('standard');
        expect(
            buildGenerateBody({
                pid: '1',
                platform: 'qq',
                kind: 'playlist',
                mode: 'lyric',
                quality: 'lossless',
                order: 'list'
            }).quality
        ).toBe('standard');
    });

    it('reads the website error by name and status', () => {
        expect(readApiError(apiError(401, '请先登录本站账号'))).toEqual({
            status: 401,
            message: '请先登录本站账号'
        });
        expect(readApiError(new Error('boom'))).toBeNull();
        expect(readApiError('boom')).toBeNull();
        expect(isUnauthorizedError(apiError(401, '请先登录本站账号'))).toBe(
            true
        );
        // 200 + success:false 是「未登录」，不是 401
        expect(isUnauthorizedError(apiError(200, '未登录'))).toBe(false);
    });

    it('parses JSON bodies and tolerates plain text', () => {
        expect(parseJsonRecord('{"code":803}')).toEqual({ code: 803 });
        expect(parseJsonRecord('<html>502</html>')).toBeNull();
        expect(parseJsonRecord('null')).toBeNull();
    });

    it('disables sources whose platform is not bound', () => {
        const state = stateFixture(false, true);
        expect(isSourceAvailable(state, sources[0])).toBe(false);
        expect(isSourceAvailable(state, sources[1])).toBe(true);
        // 不需要绑定的平台始终可用
        expect(isSourceAvailable(state, sources[2])).toBe(true);
        expect(isSourceAvailable(null, sources[2])).toBe(true);
        expect(hasBoundPlatform(state)).toBe(true);
        expect(hasBoundPlatform(stateFixture(false))).toBe(false);
    });

    it('keeps the selected source when usable and falls back otherwise', () => {
        const state = stateFixture(false, true);
        expect(pickSourceId(state, 'kuwo')).toBe('kuwo');
        // 网易云没绑：回落到第一个可用的来源
        expect(pickSourceId(state, 'netease')).toBe('qq');
        expect(pickSourceId(stateFixture(false), 'netease')).toBe('kuwo');
        expect(pickSourceId(null, 'netease')).toBe('');
    });

    it('falls back to the first kind the source supports', () => {
        expect(resolveKind(sources[0], 'song')).toBe('song');
        // QQ 音乐只有歌单
        expect(resolveKind(sources[1], 'song')).toBe('playlist');
        expect(resolveKind(null, 'album')).toBe('album');
    });

    it('prefers the full track list for the total', () => {
        const base: MusicParseResult = {
            platform: 'netease',
            kind: 'playlist',
            playlist: { id: '1', name: '歌单', cover: '', songCount: 120 },
            preview: []
        };
        expect(getTrackTotal(base)).toBe(120);
        expect(
            getTrackTotal({
                ...base,
                tracks: Array.from({ length: 120 }, () => ({
                    id: 'x',
                    name: 'x',
                    artist: 'x',
                    duration: 1,
                    cover: ''
                }))
            })
        ).toBe(120);
    });

    it('formats track durations', () => {
        expect(formatTrackDuration(0)).toBe('0:00');
        expect(formatTrackDuration(65)).toBe('1:05');
        expect(formatTrackDuration(3661)).toBe('1:01:01');
        expect(formatTrackDuration(Number.NaN)).toBe('0:00');
    });
});
