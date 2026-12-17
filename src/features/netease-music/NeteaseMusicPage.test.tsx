// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MediaJob } from '@/features/media-tools/mediaToolsRepository';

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
    freeggPost: vi.fn(),
    freeggLogin: vi.fn(),
    copyTextToClipboard: vi.fn(),
    openExternalLink: vi.fn(),
    navigate: vi.fn()
}));

const mediaToolMocks = vi.hoisted(() => ({
    getToolStatus: vi.fn(),
    installTool: vi.fn(),
    setToolPath: vi.fn(),
    startJob: vi.fn(),
    listJobs: vi.fn(),
    cancelJob: vi.fn(),
    removeJob: vi.fn(),
    getBiliSession: vi.fn(),
    getBiliDash: vi.fn()
}));

const transferMocks = vi.hoisted(() => ({
    startDownload: vi.fn()
}));

const toastMocks = vi.hoisted(() => ({
    add: vi.fn(),
    close: vi.fn()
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

vi.mock('@/features/media-tools/mediaToolsRepository', () => mediaToolMocks);

vi.mock(
    '@/features/media-library/mediaTransferRepository',
    () => transferMocks
);

vi.mock('@/platform/tauri/events', () => ({
    onTauriEvent: eventMocks.onTauriEvent
}));

vi.mock('@/services/toastService', () => ({
    toast: toastMocks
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
    useNavigate: () => mocks.navigate
}));

// 轮询间隔压到 20ms，测试里不用假定时器也能等到扫码结果
vi.mock('./neteaseMusicModel', async (importOriginal) => {
    const actual = await importOriginal<typeof import('./neteaseMusicModel')>();
    return { ...actual, NETEASE_QR_POLL_INTERVAL_MS: 20 };
});

import NeteaseMusicPage from './NeteaseMusicPage';

function mediaJob(overrides: Partial<MediaJob> = {}): MediaJob {
    return {
        id: 'job-1',
        kind: 'music_hls',
        label: '我的歌单',
        status: 'queued',
        stage: 'queued',
        progress: null,
        message: null,
        outputPath: null,
        outputUrl: null,
        createdAt: 1,
        ...overrides
    };
}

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
    trackCount: 1,
    creatorNickname: '小明',
    subscribed: false
};

const generateResult = {
    success: true,
    url: '/api/music/m3u8/tok/1/stream.m3u8',
    ttl_days: 7,
    expires_at: 1_800_000_000,
    track_total: 1,
    warning: '部分歌曲无版权，已跳过'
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

async function searchSong(user: ReturnType<typeof userEvent.setup>) {
    await user.type(
        await screen.findByTestId('netease-search-input'),
        '周杰伦{Enter}'
    );
    await screen.findByTestId('netease-song-1');
}

describe('NeteaseMusicPage', () => {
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
        mocks.neteaseSongUrls.mockResolvedValue([
            {
                id: 1,
                url: 'https://audio.example/1.mp3',
                br: 320_000,
                level: 'exhigh',
                code: 200
            }
        ]);
        mocks.neteaseLyric.mockResolvedValue({
            original: '[00:01.00]故事的小黄花\n[00:02.00]从出生那年就飘着',
            translation: '[00:01.00]The little yellow flower'
        });
        mocks.neteaseExportCookie.mockResolvedValue('MUSIC_U=abc');
        mocks.freeggPost.mockImplementation(async (path: string) => {
            if (path === '/api/music/bind/netease') {
                return { success: true, account: { uid: '42' } };
            }
            if (path === '/api/music/generate') {
                return generateResult;
            }
            throw new Error(`unexpected path ${path}`);
        });
        mocks.copyTextToClipboard.mockResolvedValue(true);
        mocks.freeggLogin.mockResolvedValue({
            loggedIn: true,
            username: 'alice'
        });
        mocks.openExternalLink.mockResolvedValue(undefined);
        websiteSignedOut();

        for (const mock of Object.values(mediaToolMocks)) {
            mock.mockReset();
        }
        mediaToolMocks.getToolStatus.mockResolvedValue({
            installed: true,
            installing: false,
            version: '7.1',
            path: 'C:/app/tools/ffmpeg.exe',
            progress: null,
            error: null
        });
        mediaToolMocks.listJobs.mockResolvedValue([]);
        mediaToolMocks.startJob.mockImplementation(
            async (input: { kind?: string }) => mediaJob({ kind: input.kind })
        );
        toastMocks.add.mockReset();
        toastMocks.close.mockReset();
        transferMocks.startDownload.mockReset();
        eventMocks.handlers.clear();
        eventMocks.onTauriEvent.mockClear();
        window.location.hash = '';
    });

    afterEach(() => {
        cleanup();
        window.location.hash = '';
    });

    it('shows the compact login row and opens the QR dialog on demand', async () => {
        const user = userEvent.setup();

        render(<NeteaseMusicPage />);

        // 未登录：页面上只有一行提示 + 「登录账号」，二维码不占页面
        const row = await screen.findByTestId('netease-login-row');
        expect(row.textContent).toContain('view.netease_music.login_row_hint');
        expect(screen.getByTestId('netease-login-open')).toBeDefined();
        expect(screen.queryByTestId('netease-login-dialog')).toBeNull();
        expect(mocks.neteaseQrNew).not.toHaveBeenCalled();

        await user.click(screen.getByTestId('netease-login-open'));

        await screen.findByTestId('netease-login-dialog');
        const image = await screen.findByTestId('netease-qr-image');
        expect(image.getAttribute('src')).toBe('data:image/png;base64,AAA');
        expect(screen.getByTestId('netease-qr-status').textContent).toContain(
            'view.freegg_music.qr_waiting'
        );
    });

    it('closes the login dialog on Escape and on an outside click', async () => {
        const user = userEvent.setup();

        render(<NeteaseMusicPage />);
        await screen.findByTestId('netease-login-row');

        await user.click(screen.getByTestId('netease-login-open'));
        await screen.findByTestId('netease-login-dialog');

        await user.keyboard('{Escape}');
        await waitFor(() =>
            expect(screen.queryByTestId('netease-login-dialog')).toBeNull()
        );

        await user.click(screen.getByTestId('netease-login-open'));
        await screen.findByTestId('netease-login-dialog');

        await user.click(document.body);
        await waitFor(() =>
            expect(screen.queryByTestId('netease-login-dialog')).toBeNull()
        );
        // 关掉对话框后不再轮询
        expect(screen.getByTestId('netease-login-row')).toBeDefined();
    });

    it('closes the login dialog and shows the account row after a successful scan', async () => {
        const user = userEvent.setup();

        render(<NeteaseMusicPage />);
        await screen.findByTestId('netease-login-row');
        await user.click(screen.getByTestId('netease-login-open'));
        await screen.findByTestId('netease-login-dialog');

        mocks.neteaseQrPoll.mockResolvedValue({
            status: 'confirmed',
            code: 803,
            session
        });

        await waitFor(() =>
            expect(screen.queryByTestId('netease-login-dialog')).toBeNull()
        );
        const row = await screen.findByTestId('netease-session');
        expect(row.textContent).toContain('小明');
        expect(screen.getByTestId('netease-vip-badge')).toBeDefined();
        expect(screen.getByTestId('netease-logout')).toBeDefined();
        expect(screen.queryByTestId('netease-login-row')).toBeNull();
    });

    it('offers a refresh button once the QR code expired', async () => {
        mocks.neteaseQrPoll.mockResolvedValue({
            status: 'expired',
            code: 800,
            session: null
        });
        const user = userEvent.setup();

        render(<NeteaseMusicPage />);
        await screen.findByTestId('netease-login-row');
        await user.click(screen.getByTestId('netease-login-open'));

        await screen.findByTestId('netease-qr-refresh');
        expect(screen.getByTestId('netease-qr-status').textContent).toContain(
            'view.freegg_music.qr_expired'
        );

        await user.click(screen.getByTestId('netease-qr-refresh'));
        await waitFor(() =>
            expect(mocks.neteaseQrNew).toHaveBeenCalledTimes(2)
        );
    });

    it('searches and lists the songs', async () => {
        const user = userEvent.setup();

        render(<NeteaseMusicPage />);
        await searchSong(user);

        expect(mocks.neteaseSearch).toHaveBeenCalledWith({
            keyword: '周杰伦',
            limit: 30,
            offset: 0
        });
        const row = screen.getByTestId('netease-song-1');
        expect(row.textContent).toContain('晴天');
        expect(row.textContent).toContain('周杰伦');
        expect(row.textContent).toContain('叶惠美');
        expect(row.textContent).toContain('4:29');
    });

    it('requests a song url when the preview button is clicked', async () => {
        const user = userEvent.setup();

        render(<NeteaseMusicPage />);
        await searchSong(user);
        await user.click(screen.getByTestId('netease-preview-1'));

        await waitFor(() =>
            expect(mocks.neteaseSongUrls).toHaveBeenCalledWith([1], 'exhigh')
        );
        const audio = await screen.findByTestId('netease-audio-1');
        expect(audio.getAttribute('src')).toBe('https://audio.example/1.mp3');
    });

    it('explains when the song has no copyright', async () => {
        mocks.neteaseSongUrls.mockResolvedValue([
            { id: 1, url: '', br: 0, level: '', code: 404 }
        ]);
        const user = userEvent.setup();

        render(<NeteaseMusicPage />);
        await searchSong(user);
        await user.click(screen.getByTestId('netease-preview-1'));

        const status = await screen.findByTestId('netease-preview-status-1');
        expect(status.textContent).toContain(
            'view.netease_music.preview_no_copyright'
        );
        expect(screen.queryByTestId('netease-audio-1')).toBeNull();
    });

    it('shows the lyric with the translation lined up', async () => {
        const user = userEvent.setup();

        render(<NeteaseMusicPage />);
        await searchSong(user);
        await user.click(screen.getByTestId('netease-lyric-open-1'));

        await screen.findByTestId('netease-lyric-dialog');
        await waitFor(() => expect(mocks.neteaseLyric).toHaveBeenCalledWith(1));
        const lines = await screen.findByTestId('netease-lyric-lines');
        expect(lines.textContent).toContain('故事的小黄花');
        expect(lines.textContent).toContain('The little yellow flower');
        expect(screen.getAllByTestId('netease-lyric-line')).toHaveLength(2);
    });

    it('generates a play link for a song and copies the absolute url', async () => {
        mocks.neteaseSessionGet.mockResolvedValue(session);
        websiteSignedIn('42');
        const user = userEvent.setup();

        render(<NeteaseMusicPage />);
        await searchSong(user);
        await user.click(screen.getByTestId('netease-generate-song-1'));

        await screen.findByTestId('netease-generate-dialog');
        await user.click(screen.getByTestId('netease-generate-confirm'));

        await waitFor(() =>
            expect(mocks.freeggPost).toHaveBeenCalledWith(
                '/api/music/generate',
                {
                    pid: '1',
                    platform: 'netease',
                    kind: 'song',
                    mode: 'lite',
                    quality: 'exhigh'
                }
            )
        );

        const link = (await screen.findByTestId(
            'netease-play-link'
        )) as HTMLInputElement;
        expect(link.value).toBe(
            'https://api.freegg.top/api/music/m3u8/tok/1/stream.m3u8'
        );
        expect(screen.getByTestId('netease-link-note')).toBeDefined();
        expect(screen.getByTestId('netease-warning').textContent).toContain(
            '部分歌曲无版权，已跳过'
        );

        await user.click(screen.getByTestId('netease-copy'));
        expect(mocks.copyTextToClipboard).toHaveBeenCalledWith(
            'https://api.freegg.top/api/music/m3u8/tok/1/stream.m3u8',
            expect.objectContaining({
                successMessage: 'view.freegg_parse.copied',
                errorMessage: 'view.freegg_parse.copy_failed'
            })
        );
    });

    it('generates a play link for a whole playlist with the play order', async () => {
        mocks.neteaseSessionGet.mockResolvedValue(session);
        websiteSignedIn('42');
        const user = userEvent.setup();

        render(<NeteaseMusicPage />);
        await screen.findByTestId('netease-session');
        await user.click(screen.getByTestId('netease-tab-created'));
        await user.click(await screen.findByTestId('netease-playlist-99'));

        await screen.findByTestId('netease-playlist-detail');
        expect(screen.getByTestId('netease-playlist-name').textContent).toBe(
            '我的歌单'
        );
        expect(mocks.neteasePlaylistDetail).toHaveBeenCalledWith(99);

        await user.click(screen.getByTestId('netease-generate-playlist'));
        await screen.findByTestId('netease-generate-dialog');
        await user.click(screen.getByTestId('netease-order-shuffle'));
        await user.click(screen.getByTestId('netease-generate-confirm'));

        await waitFor(() =>
            expect(mocks.freeggPost).toHaveBeenCalledWith(
                '/api/music/generate',
                {
                    pid: '99',
                    platform: 'netease',
                    kind: 'playlist',
                    mode: 'lite',
                    quality: 'exhigh',
                    order: 'shuffle'
                }
            )
        );
    });

    it('imports the local cookie into the website after a QR login', async () => {
        websiteSignedIn(null);
        const user = userEvent.setup();

        render(<NeteaseMusicPage />);
        await screen.findByTestId('netease-login-row');
        await user.click(screen.getByTestId('netease-login-open'));
        await screen.findByTestId('netease-login-dialog');

        mocks.neteaseQrPoll.mockResolvedValue({
            status: 'confirmed',
            code: 803,
            session
        });

        await waitFor(() =>
            expect(mocks.freeggPost).toHaveBeenCalledWith(
                '/api/music/bind/netease',
                { mode: 'cookie', cookie: 'MUSIC_U=abc' }
            )
        );
        const strip = await screen.findByTestId('netease-session');
        expect(strip.textContent).toContain('小明');
        expect(screen.getByTestId('netease-vip-badge')).toBeDefined();
        expect(user).toBeDefined();
    });

    it('shows placeholders on the tabs that need a login', async () => {
        const user = userEvent.setup();

        render(<NeteaseMusicPage />);
        await screen.findByTestId('netease-login-row');

        await user.click(screen.getByTestId('netease-tab-daily'));
        expect(
            await screen.findByTestId('netease-login-required')
        ).toBeDefined();

        await user.click(screen.getByTestId('netease-tab-created'));
        expect(
            await screen.findByTestId('netease-login-required')
        ).toBeDefined();
        expect(mocks.neteaseDailyRecommend).not.toHaveBeenCalled();
        expect(mocks.neteaseMyPlaylists).not.toHaveBeenCalled();
    });

    it('sends the user to the parse page when the website account is not signed in', async () => {
        const user = userEvent.setup();

        render(<NeteaseMusicPage />);
        await screen.findByTestId('netease-website-status');
        await waitFor(() =>
            expect(screen.getByTestId('netease-open-parse-page')).toBeDefined()
        );

        await user.click(screen.getByTestId('netease-open-parse-page'));
        expect(mocks.navigate).toHaveBeenCalledWith('/music-parse');
    });

    it('signs in to the website account from the status line without leaving the page', async () => {
        const user = userEvent.setup();

        render(<NeteaseMusicPage />);
        await screen.findByTestId('netease-login-row');
        await waitFor(() =>
            expect(
                screen.getByTestId('netease-website-login-open')
            ).toBeDefined()
        );
        expect(screen.queryByTestId('freegg-music-login-dialog')).toBeNull();

        await user.click(screen.getByTestId('netease-website-login-open'));
        await screen.findByTestId('freegg-music-login-dialog');

        await user.type(
            screen.getByTestId('freegg-music-login-username'),
            'alice'
        );
        await user.type(
            screen.getByTestId('freegg-music-login-password'),
            'secret'
        );
        await user.click(screen.getByTestId('freegg-music-login-submit'));

        expect(mocks.freeggLogin).toHaveBeenCalledWith({
            username: 'alice',
            password: 'secret',
            remember: true
        });
        await waitFor(() =>
            expect(screen.queryByTestId('freegg-music-login-dialog')).toBeNull()
        );
        expect(mocks.navigate).not.toHaveBeenCalled();
        // 登录后重新读网站侧状态
        await waitFor(() =>
            expect(mocks.freeggGet).toHaveBeenCalledWith('/api/local/me')
        );
    });

    it('opens the website login dialog from the blocked generate dialog', async () => {
        const user = userEvent.setup();

        render(<NeteaseMusicPage />);
        await searchSong(user);
        await user.click(screen.getByTestId('netease-generate-song-1'));

        await screen.findByTestId('netease-generate-dialog');
        await user.click(screen.getByTestId('netease-generate-confirm'));
        await screen.findByTestId('netease-generate-blocked');

        await user.click(screen.getByTestId('netease-blocked-website-login'));

        await screen.findByTestId('freegg-music-login-dialog');
        // 生成对话框还在，登录对话框叠在它上面
        expect(screen.getByTestId('netease-generate-dialog')).toBeDefined();
    });

    it('blocks generating and explains when the website account is not signed in', async () => {
        const user = userEvent.setup();

        render(<NeteaseMusicPage />);
        await searchSong(user);
        await user.click(screen.getByTestId('netease-generate-song-1'));

        await screen.findByTestId('netease-generate-dialog');
        await user.click(screen.getByTestId('netease-generate-confirm'));

        const blocked = await screen.findByTestId('netease-generate-blocked');
        expect(blocked.textContent).toContain(
            'view.netease_music.generate_blocked_not_logged_in'
        );
        expect(mocks.freeggPost).not.toHaveBeenCalled();

        await user.click(screen.getByTestId('netease-blocked-open-parse'));
        expect(mocks.navigate).toHaveBeenCalledWith('/music-parse');
    });

    async function openPlaylist(user: ReturnType<typeof userEvent.setup>) {
        mocks.neteaseSessionGet.mockResolvedValue(session);
        websiteSignedIn('42');

        render(<NeteaseMusicPage />);
        await screen.findByTestId('netease-session');
        await user.click(screen.getByTestId('netease-tab-created'));
        await user.click(await screen.findByTestId('netease-playlist-99'));
        await screen.findByTestId('netease-playlist-detail');
    }

    async function openPlaylistBurnDialog(
        user: ReturnType<typeof userEvent.setup>
    ) {
        await openPlaylist(user);

        await user.click(screen.getByTestId('netease-local-burn'));
        await screen.findByTestId('netease-local-burn-dialog');
    }

    it('本地烧录：收集播放地址与歌词后起任务，完成后给出本机链接', async () => {
        const user = userEvent.setup();
        await openPlaylistBurnDialog(user);

        await user.click(screen.getByTestId('netease-local-burn-mode-lyric'));
        await user.click(
            screen.getByTestId('netease-local-burn-quality-lossless')
        );
        await user.click(screen.getByTestId('netease-local-burn-confirm'));

        await waitFor(() =>
            expect(mocks.neteaseSongUrls).toHaveBeenCalledWith([1], 'lossless')
        );
        await waitFor(() => expect(mocks.neteaseLyric).toHaveBeenCalledWith(1));
        await waitFor(() =>
            expect(mediaToolMocks.startJob).toHaveBeenCalledWith({
                kind: 'music_hls',
                outputName: '我的歌单',
                mode: 'lyric',
                quality: 'lossless',
                songs: [
                    {
                        audioUrl: 'https://audio.example/1.mp3',
                        title: '晴天',
                        coverUrl: null,
                        lyric: '[00:01.00]故事的小黄花\n[00:02.00]从出生那年就飘着'
                    }
                ]
            })
        );
        await waitFor(() =>
            expect(screen.getByTestId('media-job-indicator')).toBeTruthy()
        );

        act(() => {
            eventMocks.emit(
                'media-job-progress',
                mediaJob({
                    status: 'completed',
                    stage: 'completed',
                    progress: 1,
                    outputPath: 'C:/dl/music/我的歌单/index.m3u8',
                    outputUrl: 'http://127.0.0.1:8787/music/我的歌单/index.m3u8'
                })
            );
        });

        await waitFor(() =>
            expect(
                screen.getByTestId('netease-local-burn-link')
            ).toHaveProperty(
                'value',
                'http://127.0.0.1:8787/music/我的歌单/index.m3u8'
            )
        );
        expect(screen.getByTestId('netease-local-burn-note').textContent).toBe(
            'view.media_tools.local_link_note'
        );

        await user.click(screen.getByTestId('netease-local-burn-copy'));
        expect(mocks.copyTextToClipboard).toHaveBeenCalledWith(
            'http://127.0.0.1:8787/music/我的歌单/index.m3u8',
            {
                successMessage: 'view.freegg_parse.copied',
                errorMessage: 'view.freegg_parse.copy_failed'
            }
        );
    });

    it('本地烧录：跳过拿不到地址的歌曲并报告数量，仅音频模式不取歌词', async () => {
        const user = userEvent.setup();
        mocks.neteasePlaylistDetail.mockResolvedValue({
            id: 99,
            name: '我的歌单',
            coverImgUrl: '',
            trackCount: 2,
            tracks: [song, { ...song, id: 2, name: '稻香' }]
        });
        mocks.neteaseSongUrls.mockResolvedValue([
            {
                id: 1,
                url: 'https://audio.example/1.mp3',
                br: 320_000,
                level: 'exhigh',
                code: 200
            },
            { id: 2, url: '', br: 0, level: '', code: 404 }
        ]);
        await openPlaylistBurnDialog(user);

        await user.click(screen.getByTestId('netease-local-burn-confirm'));

        await waitFor(() =>
            expect(toastMocks.add).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: 'info',
                    title: 'view.media_tools.tracks_skipped'
                })
            )
        );
        await waitFor(() =>
            expect(mediaToolMocks.startJob).toHaveBeenCalledWith(
                expect.objectContaining({
                    kind: 'music_hls',
                    mode: 'audio',
                    quality: 'exhigh',
                    songs: [
                        {
                            audioUrl: 'https://audio.example/1.mp3',
                            title: '晴天',
                            coverUrl: null,
                            lyric: null
                        }
                    ]
                })
            )
        );
        expect(mocks.neteaseLyric).not.toHaveBeenCalled();
    });

    it('本地烧录：一首都拿不到时提示，不起任务', async () => {
        const user = userEvent.setup();
        mocks.neteaseSongUrls.mockResolvedValue([
            { id: 1, url: '', br: 0, level: '', code: 404 }
        ]);
        await openPlaylistBurnDialog(user);

        await user.click(screen.getByTestId('netease-local-burn-confirm'));

        await waitFor(() =>
            expect(
                screen.getByTestId('netease-local-burn-error').textContent
            ).toBe('view.media_tools.error_no_playable_tracks')
        );
        expect(mediaToolMocks.startJob).not.toHaveBeenCalled();
    });

    it('本地烧录：完成后可以上传歌单公开链接，跳过组件守卫并跳到任务页签', async () => {
        const user = userEvent.setup();
        await openPlaylistBurnDialog(user);

        await user.click(screen.getByTestId('netease-local-burn-confirm'));
        await waitFor(() =>
            expect(mediaToolMocks.startJob).toHaveBeenCalledWith(
                expect.objectContaining({ kind: 'music_hls' })
            )
        );

        act(() => {
            eventMocks.emit(
                'media-job-progress',
                mediaJob({
                    status: 'completed',
                    stage: 'completed',
                    progress: 1,
                    outputPath: 'C:/dl/music/我的歌单',
                    outputUrl: 'http://127.0.0.1:8787/music/我的歌单/index.m3u8'
                })
            );
        });

        await user.click(
            await screen.findByTestId('netease-local-burn-publish')
        );

        await waitFor(() =>
            expect(mediaToolMocks.startJob).toHaveBeenLastCalledWith({
                kind: 'upload_playlist',
                inputPath: 'C:/dl/music/我的歌单',
                outputName: '我的歌单'
            })
        );
        await waitFor(() =>
            expect(toastMocks.add).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: 'info',
                    title: 'view.media_tools.job_started'
                })
            )
        );
        expect(window.location.hash).toBe('#/media-library?tab=jobs');
        // 歌单上传不需要 ffmpeg：不弹安装对话框。
        expect(screen.queryByTestId('media-tool-install-dialog')).toBeNull();
    });

    it('下载整张歌单：按歌单顺序逐首起下载，文件名带序号与扩展名', async () => {
        const user = userEvent.setup();
        mocks.neteasePlaylistDetail.mockResolvedValue({
            id: 99,
            name: '我的歌单',
            coverImgUrl: '',
            trackCount: 2,
            tracks: [song, { ...song, id: 2, name: '稻香' }]
        });
        mocks.neteaseSongUrls.mockResolvedValue([
            {
                id: 1,
                url: 'https://audio.example/1.mp3',
                br: 128_000,
                level: 'standard',
                code: 200
            },
            {
                id: 2,
                url: 'https://audio.example/2.flac?token=abc',
                br: 0,
                level: 'standard',
                code: 200
            }
        ]);
        transferMocks.startDownload.mockResolvedValue({ id: 'dl-1' });
        await openPlaylist(user);

        await user.click(screen.getByTestId('netease-download-playlist'));

        await waitFor(() =>
            expect(mocks.neteaseSongUrls).toHaveBeenCalledWith(
                [1, 2],
                'standard'
            )
        );
        await waitFor(() =>
            expect(transferMocks.startDownload).toHaveBeenCalledTimes(2)
        );
        expect(transferMocks.startDownload).toHaveBeenNthCalledWith(1, {
            url: 'https://audio.example/1.mp3',
            fileName: '01. 晴天 - 周杰伦.mp3'
        });
        expect(transferMocks.startDownload).toHaveBeenNthCalledWith(2, {
            url: 'https://audio.example/2.flac?token=abc',
            fileName: '02. 稻香 - 周杰伦.flac'
        });
        await waitFor(() =>
            expect(toastMocks.add).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: 'info',
                    title: 'view.netease_music.download_playlist_started'
                })
            )
        );
        // 没有跳过的歌时不给第二条提示。
        expect(toastMocks.add).not.toHaveBeenCalledWith(
            expect.objectContaining({
                title: 'view.media_tools.tracks_skipped'
            })
        );
    });

    it('下载整张歌单：拿不到地址或起不来的歌跳过并提示数量', async () => {
        const user = userEvent.setup();
        mocks.neteasePlaylistDetail.mockResolvedValue({
            id: 99,
            name: '我的歌单',
            coverImgUrl: '',
            trackCount: 3,
            tracks: [
                song,
                { ...song, id: 2, name: '稻香' },
                { ...song, id: 3, name: '七里香' }
            ]
        });
        mocks.neteaseSongUrls.mockResolvedValue([
            {
                id: 1,
                url: 'https://audio.example/1.mp3',
                br: 128_000,
                level: 'standard',
                code: 200
            },
            { id: 2, url: '', br: 0, level: '', code: 404 },
            {
                id: 3,
                url: 'https://audio.example/3',
                br: 128_000,
                level: 'standard',
                code: 200
            }
        ]);
        transferMocks.startDownload.mockImplementation(
            async ({ url }: { url: string }) => {
                if (!url.endsWith('.mp3')) {
                    throw new Error('磁盘已满');
                }
                return { id: 'dl-1' };
            }
        );
        await openPlaylist(user);

        await user.click(screen.getByTestId('netease-download-playlist'));

        await waitFor(() =>
            expect(transferMocks.startDownload).toHaveBeenCalledTimes(2)
        );
        expect(transferMocks.startDownload).toHaveBeenNthCalledWith(2, {
            url: 'https://audio.example/3',
            fileName: '03. 七里香 - 周杰伦.mp3'
        });
        await waitFor(() =>
            expect(toastMocks.add).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: 'info',
                    title: 'view.netease_music.download_playlist_started'
                })
            )
        );
        expect(toastMocks.add).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'info',
                title: 'view.media_tools.tracks_skipped'
            })
        );
    });

    it('下载整张歌单：地址分批向网易云要', async () => {
        const user = userEvent.setup();
        const tracks = Array.from({ length: 101 }, (_, index) => ({
            ...song,
            id: index + 1,
            name: `歌曲${index + 1}`
        }));
        mocks.neteasePlaylistDetail.mockResolvedValue({
            id: 99,
            name: '我的歌单',
            coverImgUrl: '',
            trackCount: tracks.length,
            tracks
        });
        mocks.neteaseSongUrls.mockImplementation(async (ids: number[]) =>
            ids.map((id) => ({
                id,
                url: `https://audio.example/${id}.mp3`,
                br: 128_000,
                level: 'standard',
                code: 200
            }))
        );
        transferMocks.startDownload.mockResolvedValue({ id: 'dl-1' });
        await openPlaylist(user);

        await user.click(screen.getByTestId('netease-download-playlist'));

        await waitFor(() =>
            expect(transferMocks.startDownload).toHaveBeenCalledTimes(101)
        );
        expect(mocks.neteaseSongUrls).toHaveBeenCalledTimes(2);
        expect(mocks.neteaseSongUrls).toHaveBeenNthCalledWith(
            1,
            tracks.slice(0, 100).map((track) => track.id),
            'standard'
        );
        expect(mocks.neteaseSongUrls).toHaveBeenNthCalledWith(
            2,
            [101],
            'standard'
        );
        expect(transferMocks.startDownload).toHaveBeenLastCalledWith({
            url: 'https://audio.example/101.mp3',
            fileName: '101. 歌曲101 - 周杰伦.mp3'
        });
    });

    it('下载整张歌单：排队期间按钮禁用', async () => {
        const user = userEvent.setup();
        let resolveUrls: (value: unknown) => void = () => {};
        mocks.neteaseSongUrls.mockImplementation(
            () =>
                new Promise((resolve) => {
                    resolveUrls = resolve;
                })
        );
        transferMocks.startDownload.mockResolvedValue({ id: 'dl-1' });
        await openPlaylist(user);

        await user.click(screen.getByTestId('netease-download-playlist'));
        const button = screen.getByTestId(
            'netease-download-playlist'
        ) as HTMLButtonElement;
        await waitFor(() => expect(button.disabled).toBe(true));

        await act(async () => {
            resolveUrls([
                {
                    id: 1,
                    url: 'https://audio.example/1.mp3',
                    br: 128_000,
                    level: 'standard',
                    code: 200
                }
            ]);
        });

        await waitFor(() => expect(button.disabled).toBe(false));
        expect(transferMocks.startDownload).toHaveBeenCalledTimes(1);
    });

    it('下载整张歌单：要地址失败时提示错误，不起下载', async () => {
        const user = userEvent.setup();
        mocks.neteaseSongUrls.mockRejectedValue(
            new Error('netease:error: 网络错误')
        );
        await openPlaylist(user);

        await user.click(screen.getByTestId('netease-download-playlist'));

        await waitFor(() =>
            expect(toastMocks.add).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: 'error',
                    title: 'netease:error: 网络错误'
                })
            )
        );
        expect(transferMocks.startDownload).not.toHaveBeenCalled();
    });
});
