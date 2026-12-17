// @vitest-environment jsdom

import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    freeggGet: vi.fn(),
    freeggPost: vi.fn(),
    freeggRequest: vi.fn(),
    freeggLogin: vi.fn(),
    freeggLogout: vi.fn(),
    freeggSessionGet: vi.fn()
}));

vi.mock('@/features/freegg-parse/freeggApiRepository', () => ({
    freeggGet: mocks.freeggGet,
    freeggPost: mocks.freeggPost,
    freeggRequest: mocks.freeggRequest,
    freeggLogin: mocks.freeggLogin,
    freeggLogout: mocks.freeggLogout,
    freeggSessionGet: mocks.freeggSessionGet,
    freeggUrl: (path: string) => `https://api.freegg.top${path}`
}));

import { useMusicParse } from './useMusicParse';

const account = {
    uid: '1',
    nickname: '小明',
    avatar: 'https://img.example/1.png',
    vipType: 1
};

function stateFixture(neteaseBound = false) {
    return {
        success: true,
        logged_in: true,
        enabled: true,
        bound: neteaseBound,
        account: neteaseBound ? account : null,
        platforms: {
            netease: {
                bound: neteaseBound,
                account: neteaseBound ? account : null
            },
            qq: { bound: false, account: null }
        },
        sources: [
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
            {
                id: 'kuwo',
                label: '酷我',
                needsBinding: false,
                kinds: ['playlist']
            }
        ]
    };
}

const parseResult = {
    success: true,
    platform: 'netease',
    kind: 'playlist',
    playlist: {
        id: '123',
        name: '我的歌单',
        cover: 'https://img.example/cover.png',
        songCount: 2
    },
    preview: [
        {
            id: '1',
            name: '歌一',
            artist: '歌手一',
            duration: 65,
            cover: ''
        },
        {
            id: '2',
            name: '歌二',
            artist: '歌手二',
            duration: 200,
            cover: ''
        }
    ],
    tracks: [
        {
            id: '1',
            name: '歌一',
            artist: '歌手一',
            duration: 65,
            cover: ''
        },
        {
            id: '2',
            name: '歌二',
            artist: '歌手二',
            duration: 200,
            cover: ''
        }
    ]
};

const generateResult = {
    success: true,
    url: '/api/music/m3u8/tok/123/stream.m3u8',
    mode: 'lite',
    quality: 'exhigh',
    order: 'list',
    platform: 'netease',
    track_total: 2,
    expanded_total: 2,
    ttl_days: 7,
    expires_at: 1800000000
};

function apiError(status: number, message: string) {
    const error = new Error(message);
    error.name = 'FreeggApiError';
    (error as { status?: number }).status = status;
    return error;
}

describe('useMusicParse', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.useFakeTimers({ shouldAdvanceTime: true });
        mocks.freeggLogout.mockResolvedValue(undefined);
        mocks.freeggSessionGet.mockResolvedValue({ loggedIn: false });
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('shows the login card and surfaces the server message when sign-in fails', async () => {
        mocks.freeggLogin.mockResolvedValue({
            loggedIn: false,
            message: '用户名或密码错误'
        });

        const { result } = renderHook(() => useMusicParse());
        await waitFor(() => expect(result.current.phase).toBe('login'));

        act(() => {
            result.current.login.setUsername('alice');
            result.current.login.setPassword('bad');
            result.current.login.setRemember(false);
        });
        await act(async () => {
            await result.current.login.submit();
        });

        expect(mocks.freeggLogin).toHaveBeenCalledWith({
            username: 'alice',
            password: 'bad',
            remember: false
        });
        expect(result.current.login.error).toEqual({
            message: '用户名或密码错误'
        });
        expect(result.current.phase).toBe('login');
        expect(mocks.freeggGet).not.toHaveBeenCalled();
    });

    it('signs in and loads the music state', async () => {
        mocks.freeggLogin.mockResolvedValue({
            loggedIn: true,
            username: 'alice'
        });
        mocks.freeggGet.mockImplementation(async (path: string) => {
            if (path === '/api/music/state') {
                return stateFixture(true);
            }
            throw new Error(`unexpected path ${path}`);
        });

        const { result } = renderHook(() => useMusicParse());
        await waitFor(() => expect(result.current.phase).toBe('login'));

        act(() => {
            result.current.login.setUsername('alice');
            result.current.login.setPassword('secret');
        });
        await act(async () => {
            await result.current.login.submit();
        });

        await waitFor(() => expect(result.current.phase).toBe('ready'));
        expect(result.current.sessionName).toBe('alice');
        expect(result.current.state?.sources).toHaveLength(3);
        expect(result.current.login.error).toBeNull();
        // 已绑定网易云：不需要绑定卡片，来源默认选网易云
        expect(result.current.bind.requested).toBe(false);
        expect(result.current.parse.sourceId).toBe('netease');
    });

    it('refreshes the display name from the website session', async () => {
        mocks.freeggSessionGet.mockResolvedValue({
            loggedIn: true,
            username: 'alice'
        });
        mocks.freeggGet.mockImplementation(async (path: string) => {
            if (path === '/api/local/me') {
                return { username: 'alice', display_name: 'Alice' };
            }
            if (path === '/api/music/state') {
                return stateFixture(true);
            }
            throw new Error(`unexpected path ${path}`);
        });

        const { result } = renderHook(() => useMusicParse());

        await waitFor(() => expect(result.current.phase).toBe('ready'));
        expect(result.current.sessionName).toBe('Alice');
    });

    it('opens the bind card with a QR code when neither platform is bound', async () => {
        mocks.freeggSessionGet.mockResolvedValue({
            loggedIn: true,
            username: 'alice'
        });
        mocks.freeggGet.mockImplementation(async (path: string) => {
            if (path === '/api/local/me') {
                return { username: 'alice' };
            }
            if (path === '/api/music/state') {
                return stateFixture(false);
            }
            if (path === '/api/music/qr/new') {
                return {
                    success: true,
                    key: 'qr-key',
                    qrimg: 'data:image/png;base64,AAA'
                };
            }
            throw new Error(`unexpected path ${path}`);
        });

        const { result } = renderHook(() => useMusicParse());

        await waitFor(() =>
            expect(result.current.bind.qr?.status).toBe('waiting')
        );
        expect(result.current.bind.requested).toBe(true);
        expect(result.current.bind.platform).toBe('netease');
        expect(result.current.bind.qr?.image).toBe('data:image/png;base64,AAA');
        // 需要绑定的来源不可选，来源栏回落到酷我
        expect(result.current.parse.sourceId).toBe('kuwo');
    });

    it('polls the netease QR code and reloads the state after confirmation', async () => {
        let stateCalls = 0;
        mocks.freeggSessionGet.mockResolvedValue({
            loggedIn: true,
            username: 'alice'
        });
        mocks.freeggGet.mockImplementation(async (path: string) => {
            if (path === '/api/local/me') {
                return { username: 'alice' };
            }
            if (path === '/api/music/state') {
                stateCalls += 1;
                return stateFixture(stateCalls > 1);
            }
            if (path === '/api/music/qr/new') {
                return {
                    success: true,
                    key: 'qr-key',
                    qrimg: 'data:image/png;base64,AAA'
                };
            }
            throw new Error(`unexpected path ${path}`);
        });
        mocks.freeggRequest
            .mockResolvedValueOnce({
                status: 200,
                data: JSON.stringify({ success: true, code: 801 })
            })
            .mockResolvedValueOnce({
                status: 200,
                data: JSON.stringify({
                    success: true,
                    code: 803,
                    account
                })
            });

        const { result } = renderHook(() => useMusicParse());
        await waitFor(() =>
            expect(result.current.bind.qr?.status).toBe('waiting')
        );

        // 第一次轮询：801 仍在等待
        await act(async () => {
            await vi.advanceTimersByTimeAsync(2500);
        });
        expect(mocks.freeggRequest).toHaveBeenCalledWith({
            method: 'GET',
            path: '/api/music/qr/check?key=qr-key'
        });
        expect(result.current.bind.qr?.status).toBe('waiting');

        // 第二次轮询：803 绑定成功，重新拉状态并收起绑定卡片
        await act(async () => {
            await vi.advanceTimersByTimeAsync(2500);
        });
        await waitFor(() =>
            expect(result.current.state?.platforms.netease?.bound).toBe(true)
        );
        expect(result.current.bind.requested).toBe(false);
        expect(stateCalls).toBe(2);

        // 绑定后不再轮询
        await act(async () => {
            await vi.advanceTimersByTimeAsync(10000);
        });
        expect(mocks.freeggRequest).toHaveBeenCalledTimes(2);
    });

    it('stops polling and offers a refresh when the QR code expires', async () => {
        mocks.freeggSessionGet.mockResolvedValue({
            loggedIn: true,
            username: 'alice'
        });
        mocks.freeggGet.mockImplementation(async (path: string) => {
            if (path === '/api/local/me') {
                return { username: 'alice' };
            }
            if (path === '/api/music/state') {
                return stateFixture(false);
            }
            if (path === '/api/music/qr/new') {
                return {
                    success: true,
                    key: 'qr-key',
                    qrimg: 'data:image/png;base64,AAA'
                };
            }
            throw new Error(`unexpected path ${path}`);
        });
        mocks.freeggRequest.mockResolvedValue({
            status: 200,
            data: JSON.stringify({ success: true, code: 800 })
        });

        const { result } = renderHook(() => useMusicParse());
        await waitFor(() =>
            expect(result.current.bind.qr?.status).toBe('waiting')
        );

        await act(async () => {
            await vi.advanceTimersByTimeAsync(2500);
        });
        expect(result.current.bind.qr?.status).toBe('expired');

        await act(async () => {
            await vi.advanceTimersByTimeAsync(10000);
        });
        expect(mocks.freeggRequest).toHaveBeenCalledTimes(1);

        // 手动换一张二维码：重新拉码并恢复轮询
        act(() => {
            result.current.bind.open('netease');
        });
        await waitFor(() =>
            expect(result.current.bind.qr?.status).toBe('waiting')
        );
    });

    it('imports a cookie and reloads the state', async () => {
        let stateCalls = 0;
        mocks.freeggSessionGet.mockResolvedValue({
            loggedIn: true,
            username: 'alice'
        });
        mocks.freeggGet.mockImplementation(async (path: string) => {
            if (path === '/api/local/me') {
                return { username: 'alice' };
            }
            if (path === '/api/music/state') {
                stateCalls += 1;
                return stateFixture(stateCalls > 1);
            }
            if (path === '/api/music/qr/new') {
                return {
                    success: true,
                    key: 'qr-key',
                    qrimg: 'data:image/png;base64,AAA'
                };
            }
            throw new Error(`unexpected path ${path}`);
        });
        mocks.freeggPost.mockResolvedValue({ success: true, account });

        const { result } = renderHook(() => useMusicParse());
        await waitFor(() =>
            expect(result.current.bind.qr?.status).toBe('waiting')
        );

        act(() => {
            result.current.bind.setCookie('MUSIC_U=abc');
        });
        await act(async () => {
            await result.current.bind.submitCookie();
        });

        expect(mocks.freeggPost).toHaveBeenCalledWith(
            '/api/music/bind/netease',
            { mode: 'cookie', cookie: 'MUSIC_U=abc' }
        );
        await waitFor(() =>
            expect(result.current.state?.platforms.netease?.bound).toBe(true)
        );
        expect(result.current.bind.requested).toBe(false);
        expect(result.current.bind.cookie).toBe('');
    });

    it('unbinds a platform without sending a body for netease', async () => {
        mocks.freeggSessionGet.mockResolvedValue({
            loggedIn: true,
            username: 'alice'
        });
        mocks.freeggGet.mockImplementation(async (path: string) => {
            if (path === '/api/local/me') {
                return { username: 'alice' };
            }
            if (path === '/api/music/state') {
                return stateFixture(true);
            }
            throw new Error(`unexpected path ${path}`);
        });
        mocks.freeggPost.mockResolvedValue({ success: true });

        const { result } = renderHook(() => useMusicParse());
        await waitFor(() => expect(result.current.phase).toBe('ready'));

        await act(async () => {
            await result.current.bind.unbind('netease');
        });

        expect(mocks.freeggPost).toHaveBeenCalledWith(
            '/api/music/unbind',
            undefined
        );
    });

    it('parses a playlist link and exposes the preview tracks', async () => {
        mocks.freeggSessionGet.mockResolvedValue({
            loggedIn: true,
            username: 'alice'
        });
        mocks.freeggGet.mockImplementation(async (path: string) => {
            if (path === '/api/local/me') {
                return { username: 'alice' };
            }
            if (path === '/api/music/state') {
                return stateFixture(true);
            }
            if (path.startsWith('/api/music/playlist')) {
                return parseResult;
            }
            throw new Error(`unexpected path ${path}`);
        });

        const { result } = renderHook(() => useMusicParse());
        await waitFor(() => expect(result.current.phase).toBe('ready'));

        act(() => {
            result.current.parse.setLink(
                'https://music.163.com/playlist?id=123'
            );
        });
        await act(async () => {
            await result.current.parse.submit();
        });

        // 平台由服务器判断，请求里不带 platform
        expect(mocks.freeggGet).toHaveBeenCalledWith(
            '/api/music/playlist?url=https%3A%2F%2Fmusic.163.com%2Fplaylist%3Fid%3D123&kind=playlist'
        );
        expect(result.current.parse.result?.preview).toHaveLength(2);
        expect(result.current.parse.error).toBeNull();
    });

    it('keeps the server message when parsing fails', async () => {
        mocks.freeggSessionGet.mockResolvedValue({
            loggedIn: true,
            username: 'alice'
        });
        mocks.freeggGet.mockImplementation(async (path: string) => {
            if (path === '/api/local/me') {
                return { username: 'alice' };
            }
            if (path === '/api/music/state') {
                return stateFixture(true);
            }
            if (path.startsWith('/api/music/playlist')) {
                throw apiError(400, '无法识别歌单链接或 ID');
            }
            throw new Error(`unexpected path ${path}`);
        });

        const { result } = renderHook(() => useMusicParse());
        await waitFor(() => expect(result.current.phase).toBe('ready'));

        act(() => {
            result.current.parse.setLink('not-a-link');
        });
        await act(async () => {
            await result.current.parse.submit();
        });

        expect(result.current.parse.result).toBeNull();
        expect(result.current.parse.error).toEqual({
            message: '无法识别歌单链接或 ID'
        });
    });

    it('sends the generate body and exposes the absolute play link', async () => {
        mocks.freeggSessionGet.mockResolvedValue({
            loggedIn: true,
            username: 'alice'
        });
        mocks.freeggGet.mockImplementation(async (path: string) => {
            if (path === '/api/local/me') {
                return { username: 'alice' };
            }
            if (path === '/api/music/state') {
                return stateFixture(true);
            }
            if (path.startsWith('/api/music/playlist')) {
                return parseResult;
            }
            throw new Error(`unexpected path ${path}`);
        });
        mocks.freeggPost.mockResolvedValue(generateResult);

        const { result } = renderHook(() => useMusicParse());
        await waitFor(() => expect(result.current.phase).toBe('ready'));

        act(() => {
            result.current.parse.setLink('123');
        });
        await act(async () => {
            await result.current.parse.submit();
        });

        act(() => {
            result.current.generate.setQuality('lossless');
            result.current.generate.setOrder('shuffle');
        });
        await act(async () => {
            await result.current.generate.submit();
        });

        expect(mocks.freeggPost).toHaveBeenCalledWith('/api/music/generate', {
            pid: '123',
            platform: 'netease',
            kind: 'playlist',
            mode: 'lite',
            quality: 'lossless',
            order: 'shuffle'
        });
        expect(result.current.generate.result?.link).toBe(
            'https://api.freegg.top/api/music/m3u8/tok/123/stream.m3u8'
        );
        expect(result.current.generate.result?.ttlDays).toBe(7);
    });

    it('forces standard quality and omits the default order for video modes', async () => {
        mocks.freeggSessionGet.mockResolvedValue({
            loggedIn: true,
            username: 'alice'
        });
        mocks.freeggGet.mockImplementation(async (path: string) => {
            if (path === '/api/local/me') {
                return { username: 'alice' };
            }
            if (path === '/api/music/state') {
                return stateFixture(true);
            }
            if (path.startsWith('/api/music/playlist')) {
                return parseResult;
            }
            throw new Error(`unexpected path ${path}`);
        });
        mocks.freeggPost.mockResolvedValue({
            ...generateResult,
            mode: 'lyric',
            quality: 'standard'
        });

        const { result } = renderHook(() => useMusicParse());
        await waitFor(() => expect(result.current.phase).toBe('ready'));

        act(() => {
            result.current.parse.setLink('123');
        });
        await act(async () => {
            await result.current.parse.submit();
        });

        act(() => {
            result.current.generate.setMode('lyric');
        });
        await act(async () => {
            await result.current.generate.submit();
        });

        expect(mocks.freeggPost).toHaveBeenCalledWith('/api/music/generate', {
            pid: '123',
            platform: 'netease',
            kind: 'playlist',
            mode: 'lyric',
            quality: 'standard'
        });
    });

    it('falls back to the login card when the website session expired', async () => {
        mocks.freeggSessionGet.mockResolvedValue({
            loggedIn: true,
            username: 'alice'
        });
        mocks.freeggGet.mockImplementation(async (path: string) => {
            if (path === '/api/local/me') {
                // 未登录时网站返回 200 + success:false，接口层会抛错
                throw apiError(200, '未登录');
            }
            throw new Error(`unexpected path ${path}`);
        });

        const { result } = renderHook(() => useMusicParse());

        await waitFor(() => expect(result.current.phase).toBe('login'));
        expect(mocks.freeggLogout).toHaveBeenCalled();
        expect(result.current.state).toBeNull();
    });

    it('falls back to the login card when a music route returns 401', async () => {
        mocks.freeggSessionGet.mockResolvedValue({
            loggedIn: true,
            username: 'alice'
        });
        mocks.freeggGet.mockImplementation(async (path: string) => {
            if (path === '/api/local/me') {
                return { username: 'alice' };
            }
            if (path === '/api/music/state') {
                throw apiError(401, '请先登录本站账号');
            }
            throw new Error(`unexpected path ${path}`);
        });

        const { result } = renderHook(() => useMusicParse());

        await waitFor(() => expect(result.current.phase).toBe('login'));
        expect(mocks.freeggLogout).toHaveBeenCalled();
    });

    it('shows a generic error state when booting fails', async () => {
        mocks.freeggSessionGet.mockResolvedValue({
            loggedIn: true,
            username: 'alice'
        });
        mocks.freeggGet.mockImplementation(async (path: string) => {
            if (path === '/api/local/me') {
                throw new Error('network down');
            }
            throw new Error(`unexpected path ${path}`);
        });

        const { result } = renderHook(() => useMusicParse());

        await waitFor(() => expect(result.current.phase).toBe('failed'));
        expect(result.current.bootError).toEqual({ message: null });
        expect(mocks.freeggLogout).not.toHaveBeenCalled();
    });
});
