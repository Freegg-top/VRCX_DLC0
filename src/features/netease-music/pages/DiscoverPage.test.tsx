// @vitest-environment jsdom

import {
    cleanup,
    render,
    screen,
    waitFor,
    within
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/platform/tauri/bindings', async () =>
    (await import('./testSupport')).bindingsMock()
);
vi.mock('@/platform/tauri/events', async () =>
    (await import('./testSupport')).eventsMock()
);

import { DiscoverPage } from './DiscoverPage';
import {
    commandMocks,
    createActions,
    makeAlbumCard,
    makePlaylistCard,
    makeToplistCard,
    makeTrack,
    notLoggedInError,
    resetCommandMocks
} from './testSupport';

const newSongs = [
    makeTrack({ id: 1, name: '晴天' }),
    makeTrack({ id: 2, name: '七里香' })
];

function seed() {
    commandMocks.neteaseRecommendPlaylists.mockResolvedValue({
        playlists: [makePlaylistCard({ id: 100, name: '推荐歌单' })]
    });
    commandMocks.neteaseNewAlbums.mockResolvedValue({
        albums: [makeAlbumCard({ id: 200, name: '新专辑' })],
        total: 1,
        more: false
    });
    commandMocks.neteaseNewSongs.mockResolvedValue({ tracks: newSongs });
    commandMocks.neteaseToplists.mockResolvedValue({
        lists: [makeToplistCard({ id: 300, name: '飙升榜' })]
    });
}

beforeEach(() => {
    resetCommandMocks();
    seed();
});

afterEach(() => {
    cleanup();
});

describe('DiscoverPage', () => {
    it('加载中给骨架屏，拿到数据后渲染四个区块', async () => {
        render(<DiscoverPage actions={createActions()} />);
        expect(screen.getByTestId('ne-skeleton-cards')).toBeTruthy();
        // 新碟上架和排行榜都是横排骨架屏
        expect(screen.getAllByTestId('ne-skeleton-row')).toHaveLength(2);
        expect(screen.getByTestId('ne-skeleton-tracks')).toBeTruthy();

        await waitFor(() =>
            expect(screen.getByTestId('ne-playlist-card-100')).toBeTruthy()
        );
        expect(screen.getByTestId('ne-album-card-200')).toBeTruthy();
        expect(screen.getByTestId('ne-toplist-card-300')).toBeTruthy();
        expect(screen.getByTestId('ne-track-row-1')).toBeTruthy();
        expect(commandMocks.neteaseRecommendPlaylists).toHaveBeenCalledWith(12);
    });

    it('某一块加载失败可以重试', async () => {
        const user = userEvent.setup();
        commandMocks.neteaseRecommendPlaylists.mockRejectedValueOnce(
            new Error('网络错误')
        );
        render(<DiscoverPage actions={createActions()} />);

        await waitFor(() =>
            expect(screen.getByTestId('ne-error')).toBeTruthy()
        );
        expect(screen.getByText('网络错误')).toBeTruthy();

        await user.click(screen.getByTestId('ne-retry'));
        await waitFor(() =>
            expect(screen.getByTestId('ne-playlist-card-100')).toBeTruthy()
        );
        expect(screen.queryByTestId('ne-error')).toBeNull();
    });

    it('某一块没有数据时显示空数据说明', async () => {
        commandMocks.neteaseRecommendPlaylists.mockResolvedValue({
            playlists: []
        });
        render(<DiscoverPage actions={createActions()} />);
        await waitFor(() =>
            expect(screen.getByTestId('ne-empty')).toBeTruthy()
        );
    });

    it('需要登录的命令给出登录入口', async () => {
        const user = userEvent.setup();
        const actions = createActions({ loggedIn: false });
        commandMocks.neteaseToplists.mockRejectedValue(notLoggedInError());
        render(<DiscoverPage actions={actions} />);

        await waitFor(() =>
            expect(screen.getByTestId('ne-login-required')).toBeTruthy()
        );
        await user.click(screen.getByTestId('ne-login'));
        expect(actions.onLogin).toHaveBeenCalledTimes(1);
    });

    it('未登录时每日推荐横幅提示登录，点击打开登录', async () => {
        const user = userEvent.setup();
        const actions = createActions({ loggedIn: false });
        render(<DiscoverPage actions={actions} />);

        const banner = screen.getByTestId('ne-daily-banner');
        expect(
            within(banner).getByText('view.netease_client.daily_login_hint')
        ).toBeTruthy();
        expect(screen.getByTestId('ne-daily-day').textContent).toBe(
            String(new Date().getDate())
        );

        await user.click(banner);
        expect(actions.onLogin).toHaveBeenCalledTimes(1);
    });

    it('已登录时点击每日推荐横幅进入每日推荐页', async () => {
        const user = userEvent.setup();
        const onOpenDaily = vi.fn();
        const actions = createActions({ loggedIn: true, onOpenDaily });
        render(<DiscoverPage actions={actions} />);

        const banner = screen.getByTestId('ne-daily-banner');
        expect(
            within(banner).getByText('view.netease_client.daily_hint')
        ).toBeTruthy();
        await user.click(banner);
        expect(onOpenDaily).toHaveBeenCalledTimes(1);
    });

    it('切换地区重新取新歌', async () => {
        const user = userEvent.setup();
        render(<DiscoverPage actions={createActions()} />);
        await waitFor(() =>
            expect(screen.getByTestId('ne-track-row-1')).toBeTruthy()
        );
        expect(commandMocks.neteaseNewSongs).toHaveBeenCalledWith(null, 30);

        await user.click(screen.getByTestId('ne-segment-ZH'));
        await waitFor(() =>
            expect(commandMocks.neteaseNewSongs).toHaveBeenCalledWith('ZH', 30)
        );
    });

    it('新碟上架滚到头可以加载下一页', async () => {
        const user = userEvent.setup();
        commandMocks.neteaseNewAlbums
            .mockResolvedValueOnce({
                albums: [makeAlbumCard({ id: 200 })],
                total: 2,
                more: true
            })
            .mockResolvedValueOnce({
                albums: [makeAlbumCard({ id: 201 })],
                total: 2,
                more: false
            });
        render(<DiscoverPage actions={createActions()} />);
        await waitFor(() =>
            expect(screen.getByTestId('ne-album-card-200')).toBeTruthy()
        );

        // 页面上有两排卡片（新碟上架、排行榜），第一排是新碟上架
        await user.click(screen.getAllByTestId('ne-card-row-next')[0]);
        await waitFor(() =>
            expect(screen.getByTestId('ne-album-card-201')).toBeTruthy()
        );
        expect(commandMocks.neteaseNewAlbums).toHaveBeenLastCalledWith(
            null,
            1,
            12
        );
    });

    it('点击卡片打开对应的页面', async () => {
        const user = userEvent.setup();
        const actions = createActions();
        render(<DiscoverPage actions={actions} />);
        await waitFor(() =>
            expect(screen.getByTestId('ne-playlist-card-100')).toBeTruthy()
        );

        await user.click(screen.getByTestId('ne-playlist-card-100'));
        expect(actions.onOpenPlaylist).toHaveBeenCalledWith(100);

        await user.click(screen.getByTestId('ne-toplist-card-300'));
        expect(actions.onOpenPlaylist).toHaveBeenCalledWith(300);

        await user.click(screen.getByTestId('ne-album-artist-200'));
        expect(actions.onOpenArtist).toHaveBeenCalledWith(11);

        const albumCard = screen.getByTestId('ne-album-card-200');
        await user.click(within(albumCard).getAllByRole('button')[0]);
        expect(actions.onOpenAlbum).toHaveBeenCalledWith(200);
    });

    it('行内播放 / 双击新歌行只播放被点的那一首', async () => {
        const user = userEvent.setup();
        const actions = createActions();
        render(<DiscoverPage actions={actions} />);
        await waitFor(() =>
            expect(screen.getByTestId('ne-track-row-2')).toBeTruthy()
        );

        await user.dblClick(screen.getByTestId('ne-track-row-2'));
        expect(actions.onPlay).toHaveBeenLastCalledWith([newSongs[1]], 0);

        await user.hover(screen.getByTestId('ne-track-row-1'));
        await user.click(screen.getByTestId('ne-track-play-1'));
        expect(actions.onPlay).toHaveBeenLastCalledWith([newSongs[0]], 0);
        expect(actions.onPlay).toHaveBeenCalledTimes(2);
    });
});
