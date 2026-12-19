// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/platform/tauri/bindings', async () =>
    (await import('./testSupport')).bindingsMock()
);
vi.mock('@/platform/tauri/events', async () =>
    (await import('./testSupport')).eventsMock()
);

import { AlbumPage } from './AlbumPage';
import {
    commandMocks,
    createActions,
    makeAlbumInfo,
    makeTrack,
    notLoggedInError,
    resetCommandMocks
} from './testSupport';

const tracks = [
    makeTrack({ id: 1, name: '晴天' }),
    makeTrack({ id: 2, name: '七里香' })
];

function seed() {
    commandMocks.neteaseAlbum.mockResolvedValue(
        makeAlbumInfo({
            id: 200,
            name: '叶惠美',
            artist: { id: 11, name: '周杰伦' },
            company: '杰威尔音乐',
            tracks
        })
    );
}

beforeEach(() => {
    resetCommandMocks();
    seed();
});

afterEach(() => {
    cleanup();
});

describe('AlbumPage', () => {
    it('加载中给骨架屏，拿到数据后渲染专辑信息与歌曲列表', async () => {
        render(<AlbumPage actions={createActions()} albumId={200} />);
        expect(screen.getByTestId('ne-skeleton-detail')).toBeTruthy();
        expect(screen.getByTestId('ne-skeleton-tracks')).toBeTruthy();

        await waitFor(() =>
            expect(screen.getByTestId('ne-page-title').textContent).toBe(
                '叶惠美'
            )
        );
        expect(screen.getByTestId('ne-track-row-1')).toBeTruthy();
        expect(screen.getByTestId('ne-album-artist').textContent).toBe(
            '周杰伦'
        );
        expect(screen.getByText('杰威尔音乐')).toBeTruthy();
        expect(commandMocks.neteaseAlbum).toHaveBeenCalledWith(200);
    });

    it('加载失败可以重试', async () => {
        const user = userEvent.setup();
        commandMocks.neteaseAlbum.mockRejectedValueOnce(new Error('网络错误'));
        render(<AlbumPage actions={createActions()} albumId={200} />);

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
        commandMocks.neteaseAlbum.mockRejectedValue(notLoggedInError());
        render(<AlbumPage actions={actions} albumId={200} />);

        await waitFor(() =>
            expect(screen.getByTestId('ne-login-required')).toBeTruthy()
        );
        await user.click(screen.getByTestId('ne-login'));
        expect(actions.onLogin).toHaveBeenCalledTimes(1);
    });

    it('专辑里没有歌时显示空数据，操作按钮禁用', async () => {
        commandMocks.neteaseAlbum.mockResolvedValue(
            makeAlbumInfo({ id: 200, tracks: [] })
        );
        render(<AlbumPage actions={createActions()} albumId={200} />);

        await waitFor(() =>
            expect(screen.getByTestId('ne-empty')).toBeTruthy()
        );
        expect(
            (screen.getByTestId('ne-play-all') as HTMLButtonElement).disabled
        ).toBe(true);
    });

    it('播放全部走 onPlayAll，行内播放 / 双击行只播放被点的那一首', async () => {
        const user = userEvent.setup();
        const actions = createActions();
        render(<AlbumPage actions={actions} albumId={200} />);
        await waitFor(() =>
            expect(screen.getByTestId('ne-track-row-1')).toBeTruthy()
        );

        await user.click(screen.getByTestId('ne-play-all'));
        expect(actions.onPlayAll).toHaveBeenCalledWith(tracks);
        expect(actions.onPlay).not.toHaveBeenCalled();

        await user.click(screen.getByTestId('ne-play-next'));
        expect(actions.onPlayNext).toHaveBeenCalledWith(tracks);

        await user.click(screen.getByTestId('ne-vrchat-link'));
        expect(actions.onVrchatLink).toHaveBeenCalledWith(tracks);

        await user.dblClick(screen.getByTestId('ne-track-row-2'));
        expect(actions.onPlay).toHaveBeenLastCalledWith([tracks[1]], 0);

        await user.hover(screen.getByTestId('ne-track-row-1'));
        await user.click(screen.getByTestId('ne-track-play-1'));
        expect(actions.onPlay).toHaveBeenLastCalledWith([tracks[0]], 0);
        expect(actions.onPlay).toHaveBeenCalledTimes(2);
    });

    it('调用方没提供 onPlayAll 时，页头播放退回 onPlay(tracks, 0)', async () => {
        const user = userEvent.setup();
        const actions = createActions({ onPlayAll: undefined });
        render(<AlbumPage actions={actions} albumId={200} />);
        await waitFor(() =>
            expect(screen.getByTestId('ne-play-all')).toBeTruthy()
        );

        await user.click(screen.getByTestId('ne-play-all'));
        expect(actions.onPlay).toHaveBeenCalledWith(tracks, 0);
    });

    it('点击歌手名打开歌手页', async () => {
        const user = userEvent.setup();
        const actions = createActions();
        render(<AlbumPage actions={actions} albumId={200} />);
        await waitFor(() =>
            expect(screen.getByTestId('ne-album-artist')).toBeTruthy()
        );

        await user.click(screen.getByTestId('ne-album-artist'));
        expect(actions.onOpenArtist).toHaveBeenCalledWith(11);
    });
});
