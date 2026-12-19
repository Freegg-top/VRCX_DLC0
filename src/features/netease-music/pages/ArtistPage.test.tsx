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

import { ArtistPage } from './ArtistPage';
import {
    commandMocks,
    createActions,
    makeAlbumCard,
    makeArtistInfo,
    makeTrack,
    notLoggedInError,
    resetCommandMocks
} from './testSupport';

const hotTracks = [
    makeTrack({ id: 1, name: '晴天' }),
    makeTrack({ id: 2, name: '七里香' })
];

function seed() {
    commandMocks.neteaseArtist.mockResolvedValue(
        makeArtistInfo({
            id: 11,
            name: '周杰伦',
            alias: ['Jay Chou'],
            hotTracks,
            trackCount: 2
        })
    );
    commandMocks.neteaseArtistAlbums.mockResolvedValue({
        albums: [makeAlbumCard({ id: 200, name: '叶惠美' })],
        more: false
    });
}

beforeEach(() => {
    resetCommandMocks();
    seed();
});

afterEach(() => {
    cleanup();
});

describe('ArtistPage', () => {
    it('加载中给骨架屏，拿到数据后渲染歌手信息、热门歌曲与专辑', async () => {
        render(<ArtistPage actions={createActions()} artistId={11} />);
        expect(screen.getByTestId('ne-skeleton-detail')).toBeTruthy();
        expect(screen.getByTestId('ne-skeleton-tracks')).toBeTruthy();

        await waitFor(() =>
            expect(screen.getByTestId('ne-page-title').textContent).toBe(
                '周杰伦'
            )
        );
        expect(screen.getByText('Jay Chou')).toBeTruthy();
        expect(screen.getByTestId('ne-track-row-1')).toBeTruthy();
        expect(screen.getByTestId('ne-album-card-200')).toBeTruthy();
        expect(commandMocks.neteaseArtist).toHaveBeenCalledWith(11);
        expect(commandMocks.neteaseArtistAlbums).toHaveBeenCalledWith(
            11,
            0,
            50
        );
    });

    it('加载失败可以重试', async () => {
        const user = userEvent.setup();
        commandMocks.neteaseArtist.mockRejectedValueOnce(new Error('网络错误'));
        render(<ArtistPage actions={createActions()} artistId={11} />);

        await waitFor(() =>
            expect(screen.getByTestId('ne-error')).toBeTruthy()
        );
        await user.click(screen.getByTestId('ne-retry'));
        await waitFor(() =>
            expect(screen.getByTestId('ne-page-title')).toBeTruthy()
        );
    });

    it('需要登录时给登录入口', async () => {
        const user = userEvent.setup();
        const actions = createActions({ loggedIn: false });
        commandMocks.neteaseArtist.mockRejectedValue(notLoggedInError());
        render(<ArtistPage actions={actions} artistId={11} />);

        await waitFor(() =>
            expect(screen.getByTestId('ne-login-required')).toBeTruthy()
        );
        await user.click(screen.getByTestId('ne-login'));
        expect(actions.onLogin).toHaveBeenCalledTimes(1);
    });

    it('没有热门歌曲时显示空数据，操作按钮禁用', async () => {
        commandMocks.neteaseArtist.mockResolvedValue(
            makeArtistInfo({ id: 11, hotTracks: [], trackCount: 0 })
        );
        render(<ArtistPage actions={createActions()} artistId={11} />);

        await waitFor(() =>
            expect(screen.getByTestId('ne-empty')).toBeTruthy()
        );
        expect(
            (screen.getByTestId('ne-play-all') as HTMLButtonElement).disabled
        ).toBe(true);
    });

    it('播放热门走 onPlayAll，行内播放 / 双击行只播放被点的那一首', async () => {
        const user = userEvent.setup();
        const actions = createActions();
        render(<ArtistPage actions={actions} artistId={11} />);
        await waitFor(() =>
            expect(screen.getByTestId('ne-track-row-1')).toBeTruthy()
        );

        await user.click(screen.getByTestId('ne-play-all'));
        expect(actions.onPlayAll).toHaveBeenCalledWith(hotTracks);
        expect(actions.onPlay).not.toHaveBeenCalled();

        await user.click(screen.getByTestId('ne-play-next'));
        expect(actions.onPlayNext).toHaveBeenCalledWith(hotTracks);

        await user.click(screen.getByTestId('ne-vrchat-link'));
        expect(actions.onVrchatLink).toHaveBeenCalledWith(hotTracks);

        await user.dblClick(screen.getByTestId('ne-track-row-2'));
        expect(actions.onPlay).toHaveBeenLastCalledWith([hotTracks[1]], 0);

        await user.hover(screen.getByTestId('ne-track-row-1'));
        await user.click(screen.getByTestId('ne-track-play-1'));
        expect(actions.onPlay).toHaveBeenLastCalledWith([hotTracks[0]], 0);
        expect(actions.onPlay).toHaveBeenCalledTimes(2);
    });

    it('点击专辑卡片打开专辑页', async () => {
        const user = userEvent.setup();
        const actions = createActions();
        render(<ArtistPage actions={actions} artistId={11} />);
        await waitFor(() =>
            expect(screen.getByTestId('ne-album-card-200')).toBeTruthy()
        );

        const card = screen.getByTestId('ne-album-card-200');
        await user.click(within(card).getAllByRole('button')[0]);
        expect(actions.onOpenAlbum).toHaveBeenCalledWith(200);
    });
});
