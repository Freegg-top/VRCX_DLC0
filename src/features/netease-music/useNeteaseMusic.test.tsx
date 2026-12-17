// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    neteaseSessionGet: vi.fn(),
    neteaseLogout: vi.fn(),
    neteaseQrNew: vi.fn(),
    neteaseQrPoll: vi.fn(),
    neteaseSearch: vi.fn(),
    neteaseMyPlaylists: vi.fn(),
    neteasePlaylistDetail: vi.fn(),
    neteaseDailyRecommend: vi.fn(),
    neteaseSongUrls: vi.fn(),
    neteaseLyric: vi.fn(),
    neteaseExportCookie: vi.fn(),
    freeggGet: vi.fn(),
    freeggPost: vi.fn()
}));

vi.mock('./neteaseRepository', () => ({
    neteaseSessionGet: mocks.neteaseSessionGet,
    neteaseLogout: mocks.neteaseLogout,
    neteaseQrNew: mocks.neteaseQrNew,
    neteaseQrPoll: mocks.neteaseQrPoll,
    neteaseSearch: mocks.neteaseSearch,
    neteaseMyPlaylists: mocks.neteaseMyPlaylists,
    neteasePlaylistDetail: mocks.neteasePlaylistDetail,
    neteaseDailyRecommend: mocks.neteaseDailyRecommend,
    neteaseSongUrls: mocks.neteaseSongUrls,
    neteaseLyric: mocks.neteaseLyric,
    neteaseExportCookie: mocks.neteaseExportCookie
}));

vi.mock('@/features/freegg-parse/freeggApiRepository', () => ({
    freeggGet: mocks.freeggGet,
    freeggPost: mocks.freeggPost
}));

// 轮询间隔压到 20ms，测试里不用假定时器也能等到扫码结果
vi.mock('./neteaseMusicModel', async (importOriginal) => {
    const actual = await importOriginal<typeof import('./neteaseMusicModel')>();
    return { ...actual, NETEASE_QR_POLL_INTERVAL_MS: 20 };
});

import { useNeteaseMusic } from './useNeteaseMusic';

const session = {
    loggedIn: true,
    uid: 42,
    nickname: '小明',
    avatarUrl: 'https://img.example/1.png',
    vipType: 1
};

const loggedOutSession = {
    loggedIn: false,
    uid: 0,
    nickname: '',
    avatarUrl: '',
    vipType: 0
};

const song = {
    id: 1,
    name: '晴天',
    artists: ['周杰伦'],
    album: '叶惠美',
    picUrl: '',
    durationMs: 269_000
};

const playlist = {
    id: 99,
    name: '我的歌单',
    coverImgUrl: 'https://img.example/cover.png',
    trackCount: 2,
    creatorNickname: '小明',
    subscribed: false
};

function apiError(status: number, message: string) {
    const error = new Error(message);
    error.name = 'FreeggApiError';
    (error as { status?: number }).status = status;
    return error;
}

/** 网站已登录；`boundUid` 为 null 表示还没绑网易云。 */
function websiteSignedIn(boundUid: string | null) {
    const bound = boundUid !== null;
    mocks.freeggGet.mockImplementation(async (path: string) => {
        if (path === '/api/local/me') {
            return { username: 'alice', display_name: 'Alice' };
        }
        if (path === '/api/music/state') {
            return {
                success: true,
                logged_in: true,
                enabled: true,
                bound,
                account: null,
                platforms: {
                    netease: {
                        bound,
                        account: bound
                            ? { uid: boundUid, nickname: '小明', avatar: '' }
                            : null
                    },
                    qq: { bound: false, account: null }
                },
                sources: []
            };
        }
        throw new Error(`unexpected path ${path}`);
    });
}

function websiteSignedOut() {
    mocks.freeggGet.mockRejectedValue(apiError(200, '未登录'));
}

describe('useNeteaseMusic', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.neteaseSessionGet.mockResolvedValue(loggedOutSession);
        mocks.neteaseLogout.mockResolvedValue(undefined);
        mocks.neteaseQrNew.mockResolvedValue({
            unikey: 'key-1',
            qrImageDataUrl: 'data:image/png;base64,AAA'
        });
        mocks.neteaseQrPoll.mockResolvedValue({
            status: 'waiting',
            code: 801,
            session: null
        });
        mocks.neteaseSearch.mockResolvedValue({ songs: [song], songCount: 1 });
        mocks.neteaseMyPlaylists.mockResolvedValue({
            created: [playlist],
            collected: []
        });
        mocks.neteasePlaylistDetail.mockResolvedValue({
            id: 99,
            name: '我的歌单',
            coverImgUrl: 'https://img.example/cover.png',
            trackCount: 1,
            tracks: [song]
        });
        mocks.neteaseDailyRecommend.mockResolvedValue({
            date: '2026-12-17',
            songs: [song]
        });
        mocks.neteaseSongUrls.mockResolvedValue([]);
        mocks.neteaseLyric.mockResolvedValue({ original: '', translation: '' });
        mocks.neteaseExportCookie.mockResolvedValue('MUSIC_U=abc');
        mocks.freeggPost.mockResolvedValue({ success: true, account: {} });
        websiteSignedOut();
    });

    afterEach(() => {
        cleanup();
    });

    it('shows the QR code when logged out and signs in once the scan is confirmed', async () => {
        const { result } = renderHook(() => useNeteaseMusic());

        await waitFor(() => expect(result.current.phase).toBe('logged_out'));
        // 对话框没打开时不取码
        expect(mocks.neteaseQrNew).not.toHaveBeenCalled();

        act(() => {
            result.current.setLoginOpen(true);
        });
        await waitFor(() =>
            expect(result.current.qr.image).toBe('data:image/png;base64,AAA')
        );
        expect(result.current.qr.status).toBe('waiting');

        mocks.neteaseQrPoll.mockResolvedValue({
            status: 'confirmed',
            code: 803,
            session
        });

        await waitFor(() => expect(result.current.phase).toBe('logged_in'));
        expect(result.current.session?.nickname).toBe('小明');
        // 登录成功后对话框自己收起
        expect(result.current.loginOpen).toBe(false);
        await waitFor(() => expect(result.current.daily.songs).toHaveLength(1));
        expect(result.current.playlists.created).toHaveLength(1);
        expect(mocks.neteaseDailyRecommend).toHaveBeenCalled();
        expect(mocks.neteaseMyPlaylists).toHaveBeenCalled();
    });

    it('stops polling when the login dialog is closed', async () => {
        const { result } = renderHook(() => useNeteaseMusic());

        await waitFor(() => expect(result.current.phase).toBe('logged_out'));
        act(() => {
            result.current.setLoginOpen(true);
        });
        await waitFor(() => expect(result.current.qr.status).toBe('waiting'));

        act(() => {
            result.current.setLoginOpen(false);
        });
        const polled = mocks.neteaseQrPoll.mock.calls.length;
        await new Promise((resolve) => setTimeout(resolve, 120));
        expect(mocks.neteaseQrPoll.mock.calls.length).toBe(polled);
    });

    it('imports the local cookie into the website right after login when nothing is bound', async () => {
        websiteSignedIn(null);
        const { result } = renderHook(() => useNeteaseMusic());

        await waitFor(() => expect(result.current.phase).toBe('logged_out'));
        act(() => {
            result.current.setLoginOpen(true);
        });
        await waitFor(() => expect(result.current.qr.status).toBe('waiting'));
        mocks.neteaseQrPoll.mockResolvedValue({
            status: 'confirmed',
            code: 803,
            session
        });

        await waitFor(() =>
            expect(mocks.neteaseExportCookie).toHaveBeenCalled()
        );
        expect(mocks.freeggPost).toHaveBeenCalledWith(
            '/api/music/bind/netease',
            { mode: 'cookie', cookie: 'MUSIC_U=abc' }
        );
        await waitFor(() =>
            expect(result.current.website.state.bound).toBe(true)
        );
    });

    it('leaves the website binding alone when it already has the account', async () => {
        websiteSignedIn('42');
        const { result } = renderHook(() => useNeteaseMusic());

        await waitFor(() => expect(result.current.phase).toBe('logged_out'));
        act(() => {
            result.current.setLoginOpen(true);
        });
        await waitFor(() => expect(result.current.qr.status).toBe('waiting'));
        mocks.neteaseQrPoll.mockResolvedValue({
            status: 'confirmed',
            code: 803,
            session
        });

        await waitFor(() => expect(result.current.phase).toBe('logged_in'));
        await waitFor(() =>
            expect(result.current.website.state.bound).toBe(true)
        );
        expect(mocks.neteaseExportCookie).not.toHaveBeenCalled();
        expect(mocks.freeggPost).not.toHaveBeenCalled();
    });

    it('stops polling on an expired QR code and fetches a new one on refresh', async () => {
        // 第一张码一查就过期；刷新后拿到的是第二张码，它的状态一直是「等待扫码」。
        // 两次必须用不同的码区分：轮询间隔在测试里只有 20ms，新码刚显示就会被再查一次。
        mocks.neteaseQrNew
            .mockResolvedValueOnce({
                unikey: 'key-1',
                qrImageDataUrl: 'data:image/png;base64,AAA'
            })
            .mockResolvedValueOnce({
                unikey: 'key-2',
                qrImageDataUrl: 'data:image/png;base64,BBB'
            });
        mocks.neteaseQrPoll.mockImplementation((unikey: string) =>
            Promise.resolve(
                unikey === 'key-1'
                    ? { status: 'expired', code: 800, session: null }
                    : { status: 'waiting', code: 801, session: null }
            )
        );
        const { result } = renderHook(() => useNeteaseMusic());

        await waitFor(() => expect(result.current.phase).toBe('logged_out'));
        act(() => {
            result.current.setLoginOpen(true);
        });

        await waitFor(() => expect(result.current.qr.status).toBe('expired'));

        act(() => {
            result.current.refreshQr();
        });

        await waitFor(() =>
            expect(mocks.neteaseQrNew).toHaveBeenCalledTimes(2)
        );
        // 「取新码」刚被调用时状态还是「加载中」，要等它返回后才回到「等待扫码」。
        await waitFor(() => expect(result.current.qr.status).toBe('waiting'));
        // 新码按间隔继续查询，查到的是「等待扫码」，状态保持不变。
        await waitFor(() =>
            expect(mocks.neteaseQrPoll).toHaveBeenCalledWith('key-2')
        );
        expect(result.current.qr.status).toBe('waiting');
        expect(result.current.qr.image).toBe('data:image/png;base64,BBB');
    });

    it('clears the session and returns to the login card when the API reports not logged in', async () => {
        mocks.neteaseSessionGet.mockResolvedValue(session);
        mocks.neteaseDailyRecommend.mockRejectedValue(
            new Error(
                'Tauri command failed: app__netease__daily_recommend: netease:not_logged_in: netease account is not logged in'
            )
        );

        const { result } = renderHook(() => useNeteaseMusic());

        await waitFor(() => expect(result.current.phase).toBe('logged_out'));
        expect(result.current.session).toBeNull();
        expect(mocks.neteaseLogout).toHaveBeenCalled();
    });

    it('searches without a login and pages with an offset', async () => {
        const { result } = renderHook(() => useNeteaseMusic());
        await waitFor(() => expect(result.current.phase).toBe('logged_out'));

        act(() => {
            result.current.search.setKeyword(' 周杰伦 ');
        });
        mocks.neteaseSearch.mockResolvedValue({ songs: [song], songCount: 60 });
        await act(async () => {
            await result.current.search.submit();
        });

        expect(mocks.neteaseSearch).toHaveBeenCalledWith({
            keyword: '周杰伦',
            limit: 30,
            offset: 0
        });
        expect(result.current.search.songs).toHaveLength(1);
        expect(result.current.search.searched).toBe(true);

        mocks.neteaseSearch.mockResolvedValue({
            songs: [{ ...song, id: 2, name: '稻香' }],
            songCount: 60
        });
        await act(async () => {
            await result.current.search.loadMore();
        });

        expect(mocks.neteaseSearch).toHaveBeenLastCalledWith({
            keyword: '周杰伦',
            limit: 30,
            offset: 1
        });
        expect(result.current.search.songs).toHaveLength(2);
    });

    it('reads the website account state', async () => {
        websiteSignedIn('42');
        const { result } = renderHook(() => useNeteaseMusic());

        await waitFor(() =>
            expect(result.current.website.state.status).toBe('ready')
        );
        expect(result.current.website.state.loggedIn).toBe(true);
        expect(result.current.website.state.bound).toBe(true);
        expect(result.current.website.state.name).toBe('Alice');
        expect(result.current.website.sameAccount).toBe(true);
    });

    it('treats a website error response as signed out', async () => {
        const { result } = renderHook(() => useNeteaseMusic());

        await waitFor(() =>
            expect(result.current.website.state.status).toBe('ready')
        );
        expect(result.current.website.state.loggedIn).toBe(false);
        expect(result.current.website.state.bound).toBe(false);
    });

    it('syncs before generating when the website has no account bound', async () => {
        mocks.neteaseSessionGet.mockResolvedValue(session);
        websiteSignedIn(null);
        const { result } = renderHook(() => useNeteaseMusic());
        await waitFor(() =>
            expect(result.current.website.state.status).toBe('ready')
        );

        let ensured: Awaited<
            ReturnType<typeof result.current.website.ensureBound>
        > | null = null;
        await act(async () => {
            ensured = await result.current.website.ensureBound();
        });

        expect(ensured).toEqual({ ok: true, reason: 'ready', message: '' });
        expect(mocks.freeggPost).toHaveBeenCalledWith(
            '/api/music/bind/netease',
            { mode: 'cookie', cookie: 'MUSIC_U=abc' }
        );
    });

    it('asks for a NetEase login instead of syncing when there is no local session', async () => {
        websiteSignedIn(null);
        const { result } = renderHook(() => useNeteaseMusic());
        await waitFor(() =>
            expect(result.current.website.state.status).toBe('ready')
        );

        let ensured: Awaited<
            ReturnType<typeof result.current.website.ensureBound>
        > | null = null;
        await act(async () => {
            ensured = await result.current.website.ensureBound();
        });

        expect(ensured).toEqual({
            ok: false,
            reason: 'netease_login_required',
            message: ''
        });
        expect(mocks.neteaseExportCookie).not.toHaveBeenCalled();
        expect(mocks.freeggPost).not.toHaveBeenCalled();
    });

    it('re-syncs when the website is bound to another account', async () => {
        mocks.neteaseSessionGet.mockResolvedValue(session);
        websiteSignedIn('999');
        const { result } = renderHook(() => useNeteaseMusic());
        await waitFor(() =>
            expect(result.current.website.state.status).toBe('ready')
        );
        expect(result.current.website.sameAccount).toBe(false);

        let ensured: Awaited<
            ReturnType<typeof result.current.website.ensureBound>
        > | null = null;
        await act(async () => {
            ensured = await result.current.website.ensureBound();
        });

        expect(ensured).toEqual({ ok: true, reason: 'ready', message: '' });
        expect(mocks.neteaseExportCookie).toHaveBeenCalled();
    });

    it('refuses to generate when the website account is not signed in', async () => {
        const { result } = renderHook(() => useNeteaseMusic());
        await waitFor(() =>
            expect(result.current.website.state.status).toBe('ready')
        );

        let ensured: Awaited<
            ReturnType<typeof result.current.website.ensureBound>
        > | null = null;
        await act(async () => {
            ensured = await result.current.website.ensureBound();
        });

        expect(ensured).toEqual({
            ok: false,
            reason: 'not_logged_in',
            message: ''
        });
        expect(mocks.freeggPost).not.toHaveBeenCalled();
    });

    it('loads a playlist detail on open and drops it on close', async () => {
        mocks.neteaseSessionGet.mockResolvedValue(session);
        const { result } = renderHook(() => useNeteaseMusic());
        await waitFor(() => expect(result.current.phase).toBe('logged_in'));

        await act(async () => {
            await result.current.playlist.open(99);
        });

        expect(mocks.neteasePlaylistDetail).toHaveBeenCalledWith(99);
        expect(result.current.playlist.detail?.name).toBe('我的歌单');

        act(() => {
            result.current.playlist.close();
        });
        expect(result.current.playlist.detail).toBeNull();
    });
});
