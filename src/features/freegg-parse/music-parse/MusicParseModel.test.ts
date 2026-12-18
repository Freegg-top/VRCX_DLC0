import { describe, expect, it } from 'vitest';

import {
    buildGenerateBody,
    getPlatformState,
    isVideoMode,
    readApiError,
    resolveQuality,
    type MusicState
} from './MusicParseModel';

function apiError(status: number, message: string) {
    const error = new Error(message);
    error.name = 'FreeggApiError';
    (error as { status?: number }).status = status;
    return error;
}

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
        sources: []
    };
}

describe('MusicParseModel', () => {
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
        // 只剩状态码时交回空文案，让界面改用通用提示
        expect(readApiError(apiError(522, 'HTTP 522'))).toEqual({
            status: 522,
            message: ''
        });
        expect(readApiError(new Error('boom'))).toBeNull();
        expect(readApiError('boom')).toBeNull();
    });

    it('reads a platform binding state', () => {
        expect(getPlatformState(stateFixture(true), 'netease')).toEqual({
            bound: true,
            account: null
        });
        expect(getPlatformState(stateFixture(false, true), 'qq')).toEqual({
            bound: true,
            account: null
        });
        // 没有这个平台的记录 / 没有状态：都是「没绑」
        expect(getPlatformState(stateFixture(true), 'kuwo')).toBeNull();
        expect(getPlatformState(null, 'netease')).toBeNull();
    });
});
