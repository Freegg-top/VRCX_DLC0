// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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
    // 新外壳直接调的 bindings 命令
    commandMyPlaylists: vi.fn(),
    commandSearchSuggest: vi.fn(),
    commandNewSongs: vi.fn(),
    commandSongComments: vi.fn(),
    commandSongUrl: vi.fn(),
    commandLyricLines: vi.fn(),
    commandDailyRecommend: vi.fn(),
    freeggGet: vi.fn(),
    freeggPost: vi.fn(),
    freeggLogin: vi.fn(),
    copyTextToClipboard: vi.fn(),
    openExternalLink: vi.fn(),
    navigate: vi.fn()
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

// 新外壳（侧栏歌单、顶栏搜索建议）直接调 bindings 命令；其余命令保持原样
vi.mock('@/platform/tauri/bindings', async (importOriginal) => {
    const actual =
        await importOriginal<typeof import('@/platform/tauri/bindings')>();
    return {
        ...actual,
        commands: {
            ...actual.commands,
            neteaseMyPlaylists: mocks.commandMyPlaylists,
            neteaseSearchSuggest: mocks.commandSearchSuggest,
            neteaseNewSongs: mocks.commandNewSongs,
            neteaseSongComments: mocks.commandSongComments,
            neteaseSongUrl: mocks.commandSongUrl,
            neteaseLyricLines: mocks.commandLyricLines,
            neteaseDailyRecommend: mocks.commandDailyRecommend
        }
    };
});

vi.mock('@/platform/tauri/events', () => ({
    onTauriEvent: vi.fn(() => Promise.resolve(() => undefined)),
    // 右栏开关（页面进入时自动收起好友栏）会用到事件客户端
    tauriEvents: {
        on: vi.fn(),
        off: vi.fn(),
        emit: vi.fn(),
        clear: vi.fn(),
        subscribe: vi.fn()
    }
}));

// 页面进入时会自动收起右侧好友栏（离开时还原）：这里把「保存右栏开关」换成空实现
vi.mock('@/services/preferencesService', () => ({
    setRightSidebarOpenPreference: vi.fn(() => Promise.resolve())
}));

vi.mock('@/features/freegg-parse/freeggApiRepository', () => ({
    freeggGet: mocks.freeggGet,
    freeggPost: mocks.freeggPost,
    freeggLogin: mocks.freeggLogin,
    freeggUrl: (path: string) => `https://api.freegg.top${path}`
}));

vi.mock('@/services/entityMediaService', () => ({
    openExternalLink: mocks.openExternalLink
}));

vi.mock('@/services/clipboardService', () => ({
    copyTextToClipboard: mocks.copyTextToClipboard
}));

vi.mock('react-router', () => ({
    useNavigate: () => mocks.navigate,
    // 页面进入时自动收起好友栏的 hook 会读当前路由
    useLocation: () => ({ pathname: '/netease-music' })
}));

// 轮询间隔压到 20ms，测试里不用假定时器也能等到扫码结果
vi.mock('./neteaseMusicModel', async (importOriginal) => {
    const actual = await importOriginal<typeof import('./neteaseMusicModel')>();
    return { ...actual, NETEASE_QR_POLL_INTERVAL_MS: 20 };
});

import {
    resetMediaAutoPauseForTests,
    useMediaAutoPauseStore
} from '@/features/media-auto-pause/mediaAutoPauseStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import type { NeteaseTrack } from './client/types';
import NeteaseMusicPage from './NeteaseMusicPage';
import { useNeteasePlayer } from './player';
import { resetNeteasePlayerForTests } from './player/neteasePlayerStore';
import { toQueueItems } from './player/queueUid';
import { resetNeteaseNav } from './shell';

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

const track: NeteaseTrack = {
    id: 1,
    name: '晴天',
    alias: [],
    artists: [{ id: 10, name: '周杰伦' }],
    album: { id: 100, name: '叶惠美' },
    cover: '',
    durationMs: 269_000,
    fee: 0,
    mvId: 0,
    pop: 0
};

function apiError(status: number, message: string) {
    const error = new Error(message);
    error.name = 'FreeggApiError';
    (error as { status?: number }).status = status;
    return error;
}

function websiteSignedOut() {
    mocks.freeggGet.mockRejectedValue(apiError(200, '未登录'));
}

describe('NeteaseMusicPage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetNeteaseNav();
        resetNeteasePlayerForTests();
        resetMediaAutoPauseForTests();
        useMediaAutoPauseStore.setState({
            loaded: true,
            autoPauseEnabled: true,
            backgroundPlayback: false,
            sessionResumed: { bili: false, netease: false }
        });
        useRuntimeStore.getState().setGameState({ isGameRunning: false });
        mocks.commandMyPlaylists.mockResolvedValue({
            created: [],
            collected: []
        });
        mocks.commandSearchSuggest.mockResolvedValue({ suggestions: [] });
        mocks.commandNewSongs.mockResolvedValue({ tracks: [] });
        mocks.commandSongComments.mockResolvedValue({
            total: 0,
            hot: [],
            comments: [],
            more: false
        });
        mocks.commandSongUrl.mockResolvedValue({
            id: 0,
            url: 'https://audio.example.com/x.mp3',
            br: 0,
            level: '',
            type: '',
            size: 0,
            code: 0,
            reason: 'ok',
            freeTrial: null,
            message: null
        });
        mocks.commandLyricLines.mockResolvedValue({ lines: [] });
        mocks.commandDailyRecommend.mockResolvedValue({
            date: '2026-12-18',
            songs: [
                {
                    id: 7,
                    name: '晴天',
                    artists: ['周杰伦'],
                    album: '叶惠美',
                    picUrl: '',
                    durationMs: 269_000
                }
            ]
        });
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
        mocks.neteaseDailyRecommend.mockResolvedValue({
            date: '2026-12-17',
            songs: []
        });
        mocks.neteaseMyPlaylists.mockResolvedValue({
            created: [],
            collected: []
        });
        mocks.neteaseExportCookie.mockResolvedValue('MUSIC_U=abc');
        mocks.freeggPost.mockResolvedValue({ success: true });
        mocks.freeggLogin.mockResolvedValue({
            loggedIn: true,
            username: 'alice'
        });
        mocks.copyTextToClipboard.mockResolvedValue(true);
        mocks.openExternalLink.mockResolvedValue(undefined);
        websiteSignedOut();
    });

    afterEach(() => {
        cleanup();
    });

    it('默认显示我的歌单，侧栏各项齐全且不再有「VRChat 链接工具」', async () => {
        render(<NeteaseMusicPage />);

        expect(await screen.findByTestId('ne-page-my-playlists')).toBeDefined();
        expect(screen.queryByTestId('ne-shell-placeholder')).toBeNull();
        for (const kind of [
            'myPlaylists',
            'discover',
            'fm',
            'daily',
            'toplists',
            'category',
            'recent'
        ]) {
            expect(screen.getByTestId(`ne-shell-nav-${kind}`)).toBeDefined();
        }
        expect(screen.queryByTestId('ne-shell-nav-tools')).toBeNull();
        expect(screen.queryByTestId('netease-login-row')).toBeNull();
        expect(
            screen
                .getByTestId('ne-shell-nav-myPlaylists')
                .getAttribute('data-active')
        ).toBe('true');
    });

    it('未登录时点侧栏「登录账号」打开扫码登录对话框', async () => {
        const user = userEvent.setup();

        render(<NeteaseMusicPage />);
        const loginButton = await screen.findByTestId('ne-shell-login');
        expect(screen.queryByTestId('netease-login-dialog')).toBeNull();
        expect(mocks.neteaseQrNew).not.toHaveBeenCalled();

        await user.click(loginButton);

        await screen.findByTestId('netease-login-dialog');
        const image = await screen.findByTestId('netease-qr-image');
        expect(image.getAttribute('src')).toBe('data:image/png;base64,AAA');
        expect(screen.getByTestId('netease-qr-status').textContent).toContain(
            'view.freegg_music.qr_waiting'
        );
    });

    it('扫码登录成功后侧栏显示账号', async () => {
        const user = userEvent.setup();

        render(<NeteaseMusicPage />);
        await user.click(await screen.findByTestId('ne-shell-login'));
        await screen.findByTestId('netease-login-dialog');

        mocks.neteaseQrPoll.mockResolvedValue({
            status: 'confirmed',
            code: 803,
            session
        });

        await waitFor(() =>
            expect(screen.queryByTestId('netease-login-dialog')).toBeNull()
        );
        const nickname = await screen.findByTestId('ne-shell-nickname');
        expect(nickname.textContent).toBe('小明');
        expect(screen.getByTestId('ne-shell-logout')).toBeDefined();
        expect(screen.queryByTestId('ne-shell-login')).toBeNull();
    });

    it('二维码过期后可以刷新', async () => {
        mocks.neteaseQrPoll.mockResolvedValue({
            status: 'expired',
            code: 800,
            session: null
        });
        const user = userEvent.setup();

        render(<NeteaseMusicPage />);
        await user.click(await screen.findByTestId('ne-shell-login'));

        await screen.findByTestId('netease-qr-refresh');
        expect(screen.getByTestId('netease-qr-status').textContent).toContain(
            'view.freegg_music.qr_expired'
        );

        await user.click(screen.getByTestId('netease-qr-refresh'));
        await waitFor(() =>
            expect(mocks.neteaseQrNew).toHaveBeenCalledTimes(2)
        );
    });

    it('登录对话框按 Esc 关闭', async () => {
        const user = userEvent.setup();

        render(<NeteaseMusicPage />);
        await user.click(await screen.findByTestId('ne-shell-login'));
        await screen.findByTestId('netease-login-dialog');

        await user.keyboard('{Escape}');

        await waitFor(() =>
            expect(screen.queryByTestId('netease-login-dialog')).toBeNull()
        );
        expect(screen.getByTestId('ne-shell-login')).toBeDefined();
    });

    it('网站账号未登录时点播放条「VRChat 链接」打开生成对话框并提示登录', async () => {
        useNeteasePlayer.setState({
            queue: toQueueItems([track]),
            index: 0,
            current: track
        });
        const user = userEvent.setup();

        render(<NeteaseMusicPage />);
        await user.click(
            await screen.findByTestId('netease-player-vrchat-link')
        );

        await screen.findByTestId('netease-generate-dialog');
        await user.click(screen.getByTestId('netease-generate-confirm'));

        const blocked = await screen.findByTestId('netease-generate-blocked');
        expect(blocked.textContent).toContain(
            'view.netease_music.generate_blocked_not_logged_in'
        );
        expect(mocks.freeggPost).not.toHaveBeenCalled();
        // 「歌单/单曲解析」页面已删除：拦截提示里不再有跳转过去的按钮。
        expect(screen.queryByTestId('netease-blocked-open-parse')).toBeNull();
    });

    it('队列面板里的「生成播放链接」带上队列快照，默认生成整张列表', async () => {
        const other: NeteaseTrack = { ...track, id: 2, name: '稻香' };
        useNeteasePlayer.setState({
            queue: toQueueItems([track, other]),
            index: 0,
            current: track
        });
        // 网站账号已登录且绑定的就是本机这个网易云账号：生成前不需要再同步
        mocks.freeggGet.mockImplementation(async (path: string) =>
            path === '/api/music/state'
                ? {
                      logged_in: true,
                      platforms: {
                          netease: {
                              bound: true,
                              account: {
                                  uid: '42',
                                  nickname: '小明',
                                  avatar: ''
                              }
                          }
                      }
                  }
                : { username: 'alice' }
        );
        mocks.freeggPost.mockImplementation(
            async (path: string, body: unknown) => {
                const op = (body as { op?: string }).op;
                if (path === '/api/music/lists' && op === 'create') {
                    return { success: true, list: { id: 5 } };
                }
                if (path === '/api/music/lists' && op === 'add') {
                    return { success: true, added: 2 };
                }
                return {
                    success: true,
                    url: '/p/queue',
                    ttl_days: 7,
                    track_total: 2
                };
            }
        );
        const user = userEvent.setup();

        render(<NeteaseMusicPage />);
        await user.click(await screen.findByTestId('netease-player-queue'));
        await user.click(screen.getByTestId('netease-queue-generate-link'));

        const dialog = await screen.findByTestId('netease-generate-dialog');
        expect(dialog.textContent).toContain(
            'view.netease_client.generate_kind_queue'
        );
        expect(
            screen
                .getByTestId('netease-scope-queue')
                .getAttribute('aria-pressed')
        ).toBe('true');

        await user.click(screen.getByTestId('netease-generate-confirm'));

        await waitFor(() => expect(mocks.freeggPost).toHaveBeenCalledTimes(3));
        const add = mocks.freeggPost.mock.calls[1][1] as {
            op: string;
            id: number;
            tracks: { id: string }[];
        };
        expect(add).toMatchObject({ op: 'add', id: 5 });
        // 整张队列都进了歌单，不只是正在播放的那一首
        expect(add.tracks.map((item) => item.id)).toEqual(['1', '2']);
        expect(mocks.freeggPost.mock.calls[2][0]).toBe('/api/music/generate');
        await screen.findByTestId('netease-generated');
    });

    it('歌曲行点「查看评论」只看那首歌的评论，不切歌', async () => {
        const other: NeteaseTrack = { ...track, id: 2, name: '稻香' };
        mocks.commandNewSongs.mockResolvedValue({ tracks: [track, other] });
        mocks.commandSongComments.mockResolvedValue({
            total: 1,
            hot: [],
            comments: [
                {
                    id: 9,
                    content: '好听',
                    time: 1_700_000_000_000,
                    likedCount: 3,
                    user: { id: 5, nickname: '路人', avatar: '' }
                }
            ],
            more: false
        });
        useNeteasePlayer.setState({
            queue: toQueueItems([track]),
            index: 0,
            current: track
        });
        const user = userEvent.setup();

        render(<NeteaseMusicPage />);
        await user.click(await screen.findByTestId('ne-shell-nav-discover'));
        await user.click(await screen.findByTestId('ne-track-comments-2'));

        // 抽屉开的是这一首歌的评论，标题是它的歌名和歌手
        const song = await screen.findByTestId('netease-comments-song');
        expect(song.textContent).toContain('稻香');
        expect(song.textContent).toContain('周杰伦');
        await waitFor(() =>
            expect(mocks.commandSongComments).toHaveBeenCalledWith(2, 1, 20)
        );
        expect(mocks.commandSongComments).not.toHaveBeenCalledWith(1, 1, 20);
        // 播放什么都没变：没有切歌，也没有开始取播放地址
        const state = useNeteasePlayer.getState();
        expect(state.current).toBe(track);
        expect(state.index).toBe(0);
        expect(state.loading).toBe(false);

        // 底栏的评论按钮：切回当前播放的歌
        await user.click(screen.getByTestId('netease-player-comments'));
        await waitFor(() =>
            expect(mocks.commandSongComments).toHaveBeenCalledWith(1, 1, 20)
        );
        expect(
            screen.getByTestId('netease-comments-song').textContent
        ).toContain('晴天');
    });

    it('歌曲行点播放只把这一首追加到当前播放列表并立刻播放', async () => {
        const old: NeteaseTrack = { ...track, id: 99, name: '旧歌' };
        const other: NeteaseTrack = { ...track, id: 2, name: '稻香' };
        useNeteasePlayer.setState({
            queue: toQueueItems([old]),
            index: 0,
            current: old
        });
        mocks.commandNewSongs.mockResolvedValue({ tracks: [track, other] });
        const user = userEvent.setup();

        render(<NeteaseMusicPage />);
        await user.click(await screen.findByTestId('ne-shell-nav-discover'));
        const row = await screen.findByTestId('ne-track-row-2');
        await user.hover(row);
        await user.click(screen.getByTestId('ne-track-play-2'));

        await waitFor(() =>
            expect(
                useNeteasePlayer.getState().queue.map((item) => item.id)
            ).toEqual([99, 2])
        );
        const state = useNeteasePlayer.getState();
        expect(state.index).toBe(1);
        expect(state.current?.id).toBe(2);
    });

    it('每日推荐页头的播放全部用整份列表替换播放列表并从第一首开始', async () => {
        mocks.neteaseSessionGet.mockResolvedValue(session);
        const old: NeteaseTrack = { ...track, id: 99, name: '旧歌' };
        useNeteasePlayer.setState({
            queue: toQueueItems([old]),
            index: 0,
            current: old
        });
        const user = userEvent.setup();

        render(<NeteaseMusicPage />);
        await screen.findByTestId('ne-shell-nickname');
        await user.click(screen.getByTestId('ne-shell-nav-daily'));
        await user.click(await screen.findByTestId('ne-play-all'));

        await waitFor(() =>
            expect(
                useNeteasePlayer.getState().queue.map((item) => item.id)
            ).toEqual([7])
        );
        const state = useNeteasePlayer.getState();
        expect(state.index).toBe(0);
        expect(state.current?.id).toBe(7);
    });
    it('VRChat 运行时不挂载网易云页面与账号请求，点「立即恢复」才回到页面', async () => {
        useRuntimeStore.getState().setGameState({ isGameRunning: true });
        const user = userEvent.setup();
        render(<NeteaseMusicPage />);

        expect(screen.getByTestId('media-auto-paused-netease')).toBeTruthy();
        expect(screen.queryByTestId('ne-shell')).toBeNull();
        expect(mocks.neteaseSessionGet).not.toHaveBeenCalled();

        await user.click(screen.getByTestId('media-auto-pause-resume-netease'));
        expect(await screen.findByTestId('ne-page-my-playlists')).toBeDefined();
        expect(useMediaAutoPauseStore.getState().sessionResumed.netease).toBe(
            true
        );
        await waitFor(() => expect(mocks.neteaseSessionGet).toHaveBeenCalled());
    });

    it('自动暂停后恢复显示「已恢复」，点播放才真正续播当前歌曲', async () => {
        useNeteasePlayer.setState({
            queue: toQueueItems([track]),
            index: 0,
            current: track,
            playing: false,
            positionMs: 12_000
        });
        useMediaAutoPauseStore.setState({ neteaseResumeNotice: true });
        const user = userEvent.setup();
        render(<NeteaseMusicPage />);

        expect(
            await screen.findByTestId('netease-restored-prompt')
        ).toBeTruthy();
        // 只恢复页面，没有自动发出播放地址请求。
        expect(mocks.commandSongUrl).not.toHaveBeenCalled();
        expect(useNeteasePlayer.getState().playing).toBe(false);

        await user.click(screen.getByTestId('netease-restored-play'));
        await waitFor(() =>
            expect(mocks.commandSongUrl).toHaveBeenCalledWith(
                track.id,
                'exhigh'
            )
        );
        expect(screen.queryByTestId('netease-restored-prompt')).toBeNull();
    });
});
