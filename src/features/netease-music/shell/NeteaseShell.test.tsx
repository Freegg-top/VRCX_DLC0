// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen,
    within
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { NeteaseSession } from '../neteaseMusicModel';
import {
    NeteaseShell,
    resetNeteaseNav,
    useNeteaseNavStore,
    type NeteaseRoute,
    type NeteaseShellAccount,
    type NeteaseShellProps
} from './index';

const mocks = vi.hoisted(() => ({
    neteaseMyPlaylists: vi.fn(),
    neteaseSearchSuggest: vi.fn(),
    neteaseSessionGet: vi.fn(),
    neteaseLogout: vi.fn(),
    neteaseQrNew: vi.fn(),
    neteaseQrPoll: vi.fn(),
    neteaseSearch: vi.fn(),
    neteasePlaylistDetail: vi.fn(),
    neteaseDailyRecommend: vi.fn(),
    neteaseSongUrls: vi.fn(),
    neteaseLyric: vi.fn(),
    neteaseExportCookie: vi.fn(),
    freeggGet: vi.fn(),
    freeggPost: vi.fn(),
    freeggLogin: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        neteaseMyPlaylists: mocks.neteaseMyPlaylists,
        neteaseSearchSuggest: mocks.neteaseSearchSuggest
    }
}));

vi.mock('@/platform/tauri/events', () => ({
    onTauriEvent: vi.fn(() => Promise.resolve(() => undefined))
}));

vi.mock('../neteaseRepository', () => ({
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
    freeggPost: mocks.freeggPost,
    freeggLogin: mocks.freeggLogin,
    freeggUrl: (path: string) => `https://api.freegg.top${path}`
}));

const session: NeteaseSession = {
    loggedIn: true,
    uid: 42,
    nickname: '小明',
    avatarUrl: 'https://img.example/1.png',
    vipType: 1
};

const loggedOutAccount: NeteaseShellAccount = {
    phase: 'logged_out',
    session: null,
    openLogin: vi.fn(),
    logout: vi.fn()
};

const loggedInAccount: NeteaseShellAccount = {
    phase: 'logged_in',
    session,
    openLogin: vi.fn(),
    logout: vi.fn()
};

function renderShell(overrides: Partial<NeteaseShellProps> = {}) {
    const renderPage = vi.fn((route: NeteaseRoute) => (
        <div data-testid="ne-shell-page">{route.kind}</div>
    ));
    const props: NeteaseShellProps = {
        renderPage,
        level: 'exhigh',
        onLevelChange: vi.fn(),
        ...overrides
    };
    const view = render(<NeteaseShell {...props} />);
    return { ...view, props, renderPage };
}

describe('NeteaseShell', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetNeteaseNav();
        mocks.neteaseMyPlaylists.mockResolvedValue({
            created: [],
            collected: []
        });
        mocks.neteaseSearchSuggest.mockResolvedValue({ suggestions: [] });
    });

    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
    });

    it('列出侧栏导航项，并标出当前页', async () => {
        const user = userEvent.setup();
        renderShell({ account: loggedOutAccount });

        expect(screen.getByTestId('ne-shell-nav-discover').textContent).toBe(
            'view.netease_client.nav_discover'
        );
        expect(screen.getByTestId('ne-shell-nav-fm').textContent).toBe(
            'view.netease_client.nav_fm'
        );
        expect(screen.getByTestId('ne-shell-nav-daily').textContent).toBe(
            'view.netease_client.nav_daily'
        );
        expect(screen.getByTestId('ne-shell-nav-recent').textContent).toBe(
            'view.netease_client.nav_recent'
        );
        expect(screen.queryByTestId('ne-shell-nav-tools')).toBeNull();
        expect(
            screen
                .getByTestId('ne-shell-nav-myPlaylists')
                .getAttribute('data-active')
        ).toBe('true');

        await user.click(screen.getByTestId('ne-shell-nav-recent'));
        expect(
            screen
                .getByTestId('ne-shell-nav-recent')
                .getAttribute('data-active')
        ).toBe('true');
        expect(
            screen
                .getByTestId('ne-shell-nav-myPlaylists')
                .getAttribute('data-active')
        ).toBe('false');
        expect(screen.getByTestId('ne-shell-page').textContent).toBe('recent');
    });

    it('进详情页时侧栏选中项不变', () => {
        renderShell({ account: loggedOutAccount });

        act(() => {
            useNeteaseNavStore.getState().navigate({ kind: 'playlist', id: 1 });
        });
        expect(screen.getByTestId('ne-shell-page').textContent).toBe(
            'playlist'
        );
        expect(
            screen
                .getByTestId('ne-shell-nav-myPlaylists')
                .getAttribute('data-active')
        ).toBe('true');

        act(() => {
            useNeteaseNavStore.getState().navigate({ kind: 'artist', id: 2 });
        });
        expect(
            screen
                .getByTestId('ne-shell-nav-myPlaylists')
                .getAttribute('data-active')
        ).toBe('true');
    });

    it('后退 / 前进按钮在历史栈两端禁用', async () => {
        const user = userEvent.setup();
        const { renderPage } = renderShell({ account: loggedOutAccount });

        const back = screen.getByTestId('ne-shell-back') as HTMLButtonElement;
        const forward = screen.getByTestId(
            'ne-shell-forward'
        ) as HTMLButtonElement;
        expect(back.disabled).toBe(true);
        expect(forward.disabled).toBe(true);

        await user.click(screen.getByTestId('ne-shell-nav-recent'));
        expect(back.disabled).toBe(false);
        expect(forward.disabled).toBe(true);

        await user.click(back);
        expect(back.disabled).toBe(true);
        expect(forward.disabled).toBe(false);
        expect(renderPage).toHaveBeenLastCalledWith({
            kind: 'myPlaylists'
        });

        await user.click(forward);
        expect(renderPage).toHaveBeenLastCalledWith({ kind: 'recent' });
    });

    it('renderPage 返回 null 时内容区显示「正在制作」占位', () => {
        renderShell({ account: loggedOutAccount, renderPage: () => null });

        const placeholder = screen.getByTestId('ne-shell-placeholder');
        expect(placeholder.textContent).toContain(
            'view.netease_client.placeholder_title'
        );
        expect(placeholder.textContent).toContain(
            'view.netease_client.placeholder_hint'
        );
    });

    it('搜索框输入时浮出建议（最多 8 条），点建议或回车都触发 onSearch', async () => {
        const user = userEvent.setup();
        const onSearch = vi.fn();
        mocks.neteaseSearchSuggest.mockResolvedValue({
            suggestions: Array.from(
                { length: 12 },
                (_, index) => `建议${index}`
            )
        });
        renderShell({ account: loggedOutAccount, onSearch });

        await user.type(screen.getByTestId('ne-shell-search'), '周');
        await screen.findByTestId('ne-shell-suggest');
        expect(mocks.neteaseSearchSuggest).toHaveBeenLastCalledWith('周');
        expect(screen.getAllByRole('option')).toHaveLength(8);

        await user.click(screen.getByTestId('ne-shell-suggest-1'));
        expect(onSearch).toHaveBeenCalledWith('建议1');
        expect(screen.queryByTestId('ne-shell-suggest')).toBeNull();

        await user.type(screen.getByTestId('ne-shell-search'), '杰伦{Enter}');
        expect(onSearch).toHaveBeenLastCalledWith('周杰伦');
        expect(onSearch).toHaveBeenCalledTimes(2);
    });

    it('不传 onSearch 时回车导航到搜索页', async () => {
        const user = userEvent.setup();
        const { renderPage } = renderShell({ account: loggedOutAccount });

        await user.type(screen.getByTestId('ne-shell-search'), '晴天{Enter}');
        expect(renderPage).toHaveBeenLastCalledWith({
            kind: 'search',
            keyword: '晴天'
        });
    });

    it('音质下拉列出全部音质并把切换交给 onLevelChange', async () => {
        const user = userEvent.setup();
        const onLevelChange = vi.fn();
        renderShell({
            account: loggedOutAccount,
            level: 'standard',
            onLevelChange
        });

        expect(screen.getByTestId('ne-shell-level').textContent).toBe(
            'view.netease_client.level_standard'
        );
        await user.click(screen.getByTestId('ne-shell-level'));
        await user.click(await screen.findByTestId('ne-shell-level-hires'));

        expect(onLevelChange).toHaveBeenCalledWith('hires');
    });

    it('未登录时不显示歌单分组，点需要登录的项触发 onRequireLogin', async () => {
        const user = userEvent.setup();
        const onRequireLogin = vi.fn();
        const { renderPage } = renderShell({
            account: loggedOutAccount,
            onRequireLogin
        });

        expect(screen.queryByTestId('ne-shell-group-created')).toBeNull();
        expect(screen.queryByTestId('ne-shell-group-collected')).toBeNull();
        expect(mocks.neteaseMyPlaylists).not.toHaveBeenCalled();
        expect(screen.getByTestId('ne-shell-login')).toBeDefined();

        await user.click(screen.getByTestId('ne-shell-nav-fm'));
        await user.click(screen.getByTestId('ne-shell-nav-daily'));
        expect(onRequireLogin).toHaveBeenCalledTimes(2);
        expect(renderPage).not.toHaveBeenCalledWith({ kind: 'fm' });
        expect(renderPage).not.toHaveBeenCalledWith({ kind: 'daily' });

        await user.click(screen.getByTestId('ne-shell-login'));
        expect(onRequireLogin).toHaveBeenCalledTimes(3);
    });

    it('登录后显示创建 / 收藏的歌单，「喜欢的音乐」排最前，点一项进入歌单页', async () => {
        const user = userEvent.setup();
        mocks.neteaseMyPlaylists.mockResolvedValue({
            created: [
                {
                    id: 11,
                    name: '通勤',
                    coverImgUrl: 'https://img.example/11.png',
                    trackCount: 3
                },
                {
                    id: 12,
                    name: '小明喜欢的音乐',
                    coverImgUrl: '',
                    trackCount: 9
                }
            ],
            collected: [
                {
                    id: 21,
                    name: '别人的歌单',
                    coverImgUrl: '',
                    trackCount: 1
                }
            ]
        });
        const { renderPage } = renderShell({ account: loggedInAccount });

        await screen.findByTestId('ne-shell-playlist-12');
        const created = within(screen.getByTestId('ne-shell-group-created'));
        const rows = created.getAllByTestId(/^ne-shell-playlist-/);
        expect(rows.map((row) => row.getAttribute('data-testid'))).toEqual([
            'ne-shell-playlist-12',
            'ne-shell-playlist-11'
        ]);
        expect(rows[0].getAttribute('data-liked')).toBe('true');
        expect(rows[1].getAttribute('data-liked')).toBe('false');
        expect(
            screen.getByTestId('ne-shell-playlist-21').textContent
        ).toContain('别人的歌单');
        expect(screen.getByTestId('ne-shell-nickname').textContent).toBe(
            '小明'
        );

        await user.click(screen.getByTestId('ne-shell-playlist-11'));
        expect(renderPage).toHaveBeenLastCalledWith({
            kind: 'playlist',
            id: 11
        });

        await user.click(screen.getByTestId('ne-shell-logout'));
        expect(loggedInAccount.logout).toHaveBeenCalledTimes(1);
    });

    it('歌单加载失败时给出重试，重试成功后显示空状态', async () => {
        const user = userEvent.setup();
        mocks.neteaseMyPlaylists
            .mockRejectedValueOnce(new Error('boom'))
            .mockResolvedValue({ created: [], collected: [] });
        renderShell({ account: loggedInAccount });

        await screen.findByTestId('ne-shell-group-created-error');
        await user.click(screen.getByTestId('ne-shell-group-created-retry'));

        await screen.findByTestId('ne-shell-group-created-empty');
        expect(mocks.neteaseMyPlaylists).toHaveBeenCalledTimes(2);
    });

    it('从详情页返回时恢复列表原来的滚动位置', async () => {
        const user = userEvent.setup();
        renderShell({ account: loggedOutAccount });
        const content = screen.getByTestId('ne-shell-content');

        await user.click(screen.getByTestId('ne-shell-nav-recent'));
        fireEvent.scroll(content, { target: { scrollTop: 320 } });
        const listKey = useNeteaseNavStore.getState().entries[1].scrollKey;
        expect(useNeteaseNavStore.getState().scroll[listKey]).toBe(320);

        act(() => {
            useNeteaseNavStore.getState().navigate({ kind: 'playlist', id: 1 });
        });
        expect(content.scrollTop).toBe(0);

        await user.click(screen.getByTestId('ne-shell-back'));
        expect(screen.getByTestId('ne-shell-page').textContent).toBe('recent');
        expect(content.scrollTop).toBe(320);
    });

    it('宽度小于 900px 时侧栏收窄，只留图标', () => {
        const observers: { trigger: () => void }[] = [];
        class FakeResizeObserver {
            constructor(private readonly callback: () => void) {
                observers.push({
                    trigger: () => {
                        this.callback();
                    }
                });
            }
            observe() {}
            disconnect() {}
        }
        vi.stubGlobal('ResizeObserver', FakeResizeObserver);
        renderShell({ account: loggedOutAccount });

        const root = screen.getByTestId('ne-shell');
        expect(
            screen
                .getByTestId('ne-shell-sidebar')
                .getAttribute('data-collapsed')
        ).toBe('false');
        expect(screen.getByTestId('ne-shell-nav-discover').textContent).toBe(
            'view.netease_client.nav_discover'
        );

        Object.defineProperty(root, 'clientWidth', {
            configurable: true,
            value: 800
        });
        act(() => {
            for (const observer of observers) {
                observer.trigger();
            }
        });

        expect(
            screen
                .getByTestId('ne-shell-sidebar')
                .getAttribute('data-collapsed')
        ).toBe('true');
        expect(screen.getByTestId('ne-shell-nav-discover').textContent).toBe(
            ''
        );
    });

    it('播放条、覆盖层与键盘事件都接在属性上', () => {
        const onPlayerKeyDown = vi.fn();
        renderShell({
            account: loggedOutAccount,
            playerBar: <div data-testid="my-player-bar" />,
            overlays: <div data-testid="my-overlay" />,
            topBarExtra: (
                <button type="button" data-testid="my-extra">
                    extra
                </button>
            ),
            onPlayerKeyDown
        });

        expect(screen.getByTestId('my-player-bar')).toBeDefined();
        expect(screen.getByTestId('my-overlay')).toBeDefined();
        expect(screen.getByTestId('my-extra')).toBeDefined();

        fireEvent.keyDown(screen.getByTestId('ne-shell'), { key: ' ' });
        expect(onPlayerKeyDown).toHaveBeenCalledTimes(1);
    });

    it('不传 account 时侧栏自己维护登录态，点「登录账号」打开扫码对话框', async () => {
        const user = userEvent.setup();
        mocks.neteaseSessionGet.mockResolvedValue({
            loggedIn: false,
            uid: 0,
            nickname: '',
            avatarUrl: '',
            vipType: 0
        });
        mocks.neteaseQrNew.mockResolvedValue({
            unikey: 'key-1',
            qrImageDataUrl: 'data:image/png;base64,AAA'
        });
        mocks.neteaseQrPoll.mockResolvedValue({
            status: 'waiting',
            code: 801,
            session: null
        });
        mocks.freeggGet.mockRejectedValue(new Error('offline'));
        renderShell();

        await screen.findByTestId('ne-shell-login');
        expect(screen.queryByTestId('ne-shell-group-created')).toBeNull();

        await user.click(screen.getByTestId('ne-shell-login'));
        await screen.findByTestId('netease-login-dialog');
        const image = await screen.findByTestId('netease-qr-image');
        expect(image.getAttribute('src')).toBe('data:image/png;base64,AAA');
    });
});
