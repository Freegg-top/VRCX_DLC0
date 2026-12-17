// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    freeggGet: vi.fn(),
    freeggPost: vi.fn(),
    freeggRequest: vi.fn(),
    freeggLogin: vi.fn(),
    freeggLogout: vi.fn(),
    freeggSessionGet: vi.fn(),
    copyTextToClipboard: vi.fn(),
    openExternalLink: vi.fn()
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

vi.mock('@/services/clipboardService', () => ({
    copyTextToClipboard: mocks.copyTextToClipboard
}));

vi.mock('@/services/entityMediaService', () => ({
    openExternalLink: mocks.openExternalLink
}));

import MusicParsePage from './MusicParsePage';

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
        { id: '1', name: '歌一', artist: '歌手一', duration: 65, cover: '' },
        { id: '2', name: '歌二', artist: '歌手二', duration: 200, cover: '' }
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
    expires_at: 1800000000,
    warning: '部分歌曲无版权，已跳过'
};

function apiError(status: number, message: string) {
    const error = new Error(message);
    error.name = 'FreeggApiError';
    (error as { status?: number }).status = status;
    return error;
}

function signedIn(
    state: ReturnType<typeof stateFixture> & {
        message?: string;
    } = stateFixture(true)
) {
    mocks.freeggSessionGet.mockResolvedValue({
        loggedIn: true,
        username: 'alice'
    });
    mocks.freeggGet.mockImplementation(async (path: string) => {
        if (path === '/api/local/me') {
            return { username: 'alice', display_name: 'Alice' };
        }
        if (path === '/api/music/state') {
            return state;
        }
        if (path === '/api/music/qr/new') {
            return {
                success: true,
                key: 'qr-key',
                qrimg: 'data:image/png;base64,AAA'
            };
        }
        if (path.startsWith('/api/music/playlist')) {
            return parseResult;
        }
        throw new Error(`unexpected path ${path}`);
    });
}

describe('MusicParsePage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.freeggLogout.mockResolvedValue(undefined);
        mocks.freeggSessionGet.mockResolvedValue({ loggedIn: false });
        mocks.copyTextToClipboard.mockResolvedValue(true);
    });

    afterEach(() => {
        cleanup();
    });

    it('shows the compact login row and opens the login dialog on demand', async () => {
        const user = userEvent.setup();

        render(<MusicParsePage />);

        // 未登录：页面上只有一行提示 + 「登录账号」，表单不占页面
        const row = await screen.findByTestId('freegg-music-login-row');
        expect(row.textContent).toContain('view.freegg_music.login_row_hint');
        expect(screen.queryByTestId('freegg-music-login-dialog')).toBeNull();
        expect(screen.queryByTestId('freegg-music-login-username')).toBeNull();

        await user.click(screen.getByTestId('freegg-music-login-open'));

        await screen.findByTestId('freegg-music-login-dialog');
        expect(screen.getByTestId('freegg-music-login-username')).toBeDefined();
        expect(screen.getByTestId('freegg-music-login-remember')).toBeDefined();
    });

    it('closes the login dialog on Escape and on an outside click', async () => {
        const user = userEvent.setup();

        render(<MusicParsePage />);
        await screen.findByTestId('freegg-music-login-row');

        await user.click(screen.getByTestId('freegg-music-login-open'));
        await screen.findByTestId('freegg-music-login-dialog');

        await user.keyboard('{Escape}');
        await waitFor(() =>
            expect(screen.queryByTestId('freegg-music-login-dialog')).toBeNull()
        );

        await user.click(screen.getByTestId('freegg-music-login-open'));
        await screen.findByTestId('freegg-music-login-dialog');

        await user.click(document.body);
        await waitFor(() =>
            expect(screen.queryByTestId('freegg-music-login-dialog')).toBeNull()
        );
        expect(screen.getByTestId('freegg-music-login-row')).toBeDefined();
    });

    it('shows the server message in the dialog when sign-in fails', async () => {
        mocks.freeggLogin.mockResolvedValue({
            loggedIn: false,
            message: '用户名或密码错误'
        });
        const user = userEvent.setup();

        render(<MusicParsePage />);
        await screen.findByTestId('freegg-music-login-row');
        await user.click(screen.getByTestId('freegg-music-login-open'));
        await screen.findByTestId('freegg-music-login-dialog');

        await user.type(
            screen.getByTestId('freegg-music-login-username'),
            'alice'
        );
        await user.type(
            screen.getByTestId('freegg-music-login-password'),
            'bad'
        );
        await user.click(screen.getByTestId('freegg-music-login-submit'));

        const error = await screen.findByTestId('freegg-music-login-error');
        expect(error.textContent).toContain('用户名或密码错误');
        expect(mocks.freeggLogin).toHaveBeenCalledWith({
            username: 'alice',
            password: 'bad',
            remember: true
        });
        // 失败时对话框不关
        expect(screen.getByTestId('freegg-music-login-dialog')).toBeDefined();

        await user.click(screen.getByTestId('freegg-music-open-website'));
        expect(mocks.openExternalLink).toHaveBeenCalledWith(
            'https://freegg.top/auth.html'
        );
    });

    it('signs in, closes the dialog, shows the account row and returns to the login row on logout', async () => {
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
        const user = userEvent.setup();

        render(<MusicParsePage />);
        await screen.findByTestId('freegg-music-login-row');
        await user.click(screen.getByTestId('freegg-music-login-open'));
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

        const session = await screen.findByTestId('freegg-music-session');
        // 测试里 i18n 没初始化，t() 直接回 key；账号名由 logged_in_as 插值带进去
        expect(session.textContent).toContain('view.freegg_parse.logged_in_as');
        expect(screen.getByTestId('freegg-music-session-name')).toBeDefined();
        expect(screen.getByTestId('freegg-music-logout')).toBeDefined();
        await waitFor(() =>
            expect(screen.queryByTestId('freegg-music-login-dialog')).toBeNull()
        );
        expect(screen.getByTestId('freegg-music-panel')).toBeDefined();
        const chip = screen.getByTestId('freegg-music-account-netease');
        expect(chip.textContent).toContain('小明');
        expect(screen.queryByTestId('freegg-music-bind-card')).toBeNull();

        await user.click(screen.getByTestId('freegg-music-logout'));

        expect(
            await screen.findByTestId('freegg-music-login-row')
        ).toBeDefined();
        expect(mocks.freeggLogout).toHaveBeenCalled();
        // 退出后对话框不会自己弹出来
        expect(screen.queryByTestId('freegg-music-login-dialog')).toBeNull();
    });

    it('shows the bind card and disables sources that need a bound account', async () => {
        signedIn(stateFixture(false));

        render(<MusicParsePage />);

        await screen.findByTestId('freegg-music-bind-card');
        const qrImage = await screen.findByTestId('freegg-music-qr-image');
        expect(qrImage.getAttribute('src')).toBe('data:image/png;base64,AAA');
        const status = screen.getByTestId('freegg-music-qr-status');
        expect(status.textContent).toContain('view.freegg_music.qr_waiting');

        // 没绑网易云：来源按钮禁用，并提示先绑定
        const netease = screen.getByTestId('freegg-music-source-netease');
        expect(netease.hasAttribute('disabled')).toBe(true);
        const kuwo = screen.getByTestId('freegg-music-source-kuwo');
        expect(kuwo.hasAttribute('disabled')).toBe(false);
        expect(screen.getByTestId('freegg-music-source-hint')).toBeDefined();
    });

    it('parses a link, lists the tracks and generates an absolute play link', async () => {
        signedIn(stateFixture(true));
        mocks.freeggPost.mockResolvedValue(generateResult);
        const user = userEvent.setup();

        render(<MusicParsePage />);
        await screen.findByTestId('freegg-music-panel');

        await user.type(
            screen.getByTestId('freegg-music-link-input'),
            'https://music.163.com/playlist?id=123'
        );
        await user.click(screen.getByTestId('freegg-music-parse'));

        await screen.findByTestId('freegg-music-result');
        const name = screen.getByTestId('freegg-music-playlist-name');
        expect(name.textContent).toContain('我的歌单');
        const total = screen.getByTestId('freegg-music-track-total');
        expect(total.textContent).toContain('view.freegg_music.track_total');
        const list = screen.getByTestId('freegg-music-track-list');
        expect(list.textContent).toContain('歌一');
        expect(list.textContent).toContain('1:05');

        // 视频模式：音质不可选，并给出说明
        await user.click(screen.getByTestId('freegg-music-mode-lyric'));
        const quality = screen.getByTestId('freegg-music-quality-exhigh');
        expect(quality.hasAttribute('disabled')).toBe(true);
        await user.click(screen.getByTestId('freegg-music-mode-lite'));
        await user.click(screen.getByTestId('freegg-music-order-shuffle'));
        await user.click(screen.getByTestId('freegg-music-generate'));

        await waitFor(() =>
            expect(mocks.freeggPost).toHaveBeenCalledWith(
                '/api/music/generate',
                {
                    pid: '123',
                    platform: 'netease',
                    kind: 'playlist',
                    mode: 'lite',
                    quality: 'exhigh',
                    order: 'shuffle'
                }
            )
        );

        const link = (await screen.findByTestId(
            'freegg-music-play-link'
        )) as HTMLInputElement;
        expect(link.value).toBe(
            'https://api.freegg.top/api/music/m3u8/tok/123/stream.m3u8'
        );
        expect(screen.getByTestId('freegg-music-link-note')).toBeDefined();
        const warning = screen.getByTestId('freegg-music-warning');
        expect(warning.textContent).toContain('部分歌曲无版权，已跳过');

        await user.click(screen.getByTestId('freegg-music-copy'));
        expect(mocks.copyTextToClipboard).toHaveBeenCalledWith(
            'https://api.freegg.top/api/music/m3u8/tok/123/stream.m3u8',
            expect.objectContaining({
                successMessage: 'view.freegg_parse.copied'
            })
        );
    });

    it('fills the link input from the clipboard', async () => {
        signedIn(stateFixture(true));
        const user = userEvent.setup();
        // userEvent.setup() 会装自己的剪贴板桩，所以要在它之后再换成测试用的
        const readText = vi
            .fn()
            .mockResolvedValue('  https://music.163.com/playlist?id=123  ');
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { readText }
        });

        render(<MusicParsePage />);
        await screen.findByTestId('freegg-music-panel');

        await user.click(screen.getByTestId('freegg-music-paste'));

        await waitFor(() => {
            const input = screen.getByTestId(
                'freegg-music-link-input'
            ) as HTMLInputElement;
            expect(input.value).toBe('https://music.163.com/playlist?id=123');
        });
    });

    it('shows the server message when parsing fails', async () => {
        signedIn(stateFixture(true));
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
        const user = userEvent.setup();

        render(<MusicParsePage />);
        await screen.findByTestId('freegg-music-panel');

        await user.type(screen.getByTestId('freegg-music-link-input'), 'nope');
        await user.click(screen.getByTestId('freegg-music-parse'));

        const error = await screen.findByTestId('freegg-music-parse-error');
        expect(error.textContent).toContain('无法识别歌单链接或 ID');
        expect(screen.queryByTestId('freegg-music-result')).toBeNull();
    });

    it('shows the server notice when the music feature is disabled', async () => {
        signedIn({
            ...stateFixture(false),
            enabled: false,
            message: '音乐功能未启用'
        });

        render(<MusicParsePage />);

        const notice = await screen.findByTestId('freegg-music-disabled');
        expect(notice.textContent).toContain('音乐功能未启用');
        expect(screen.queryByTestId('freegg-music-panel')).toBeNull();
        expect(screen.queryByTestId('freegg-music-bind-card')).toBeNull();
    });

    it('returns to the login row when the website session expired', async () => {
        mocks.freeggSessionGet.mockResolvedValue({
            loggedIn: true,
            username: 'alice'
        });
        mocks.freeggGet.mockImplementation(async (path: string) => {
            if (path === '/api/local/me') {
                throw apiError(200, '未登录');
            }
            throw new Error(`unexpected path ${path}`);
        });

        render(<MusicParsePage />);

        expect(
            await screen.findByTestId('freegg-music-login-row')
        ).toBeDefined();
        expect(mocks.freeggLogout).toHaveBeenCalled();
    });
});
