// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/platform/tauri/bindings', async () =>
    (await import('./testSupport')).bindingsMock()
);
vi.mock('@/platform/tauri/events', async () =>
    (await import('./testSupport')).eventsMock()
);

import { PlaylistPage } from './PlaylistPage';
import {
    clearIntersectionObservers,
    commandMocks,
    createActions,
    installIntersectionObserver,
    makePlaylistInfo,
    makeTrack,
    notLoggedInError,
    resetCommandMocks,
    triggerIntersect
} from './testSupport';

const info = makePlaylistInfo({
    id: 100,
    name: '我的歌单',
    tracks: [
        makeTrack({ id: 1, name: '晴天' }),
        makeTrack({ id: 2, name: '七里香' })
    ],
    trackIds: [1, 2],
    trackCount: 2
});

/** 600 首的歌单：首批 500 首，剩下的 100 首要靠滚动到底再取。 */
function makeBigPlaylist() {
    const trackIds = Array.from({ length: 600 }, (_, index) => index + 1);
    return makePlaylistInfo({
        id: 100,
        trackIds,
        trackCount: 600,
        tracks: trackIds
            .slice(0, 500)
            .map((id) => makeTrack({ id, name: `歌 ${id}` }))
    });
}

beforeEach(() => {
    resetCommandMocks();
    installIntersectionObserver();
    commandMocks.neteasePlaylistInfo.mockResolvedValue(info);
});

afterEach(() => {
    cleanup();
    clearIntersectionObservers();
    vi.unstubAllGlobals();
});

describe('PlaylistPage', () => {
    it('加载中给骨架屏，拿到数据后渲染歌单信息与歌曲列表', async () => {
        render(<PlaylistPage actions={createActions()} playlistId={100} />);
        expect(screen.getByTestId('ne-skeleton-detail')).toBeTruthy();
        expect(screen.getByTestId('ne-skeleton-tracks')).toBeTruthy();

        await waitFor(() =>
            expect(screen.getByTestId('ne-page-title').textContent).toBe(
                '我的歌单'
            )
        );
        expect(screen.getByTestId('ne-track-row-1')).toBeTruthy();
        expect(screen.getByTestId('ne-track-row-2')).toBeTruthy();
        expect(commandMocks.neteasePlaylistInfo).toHaveBeenCalledWith(100);
    });

    it('加载失败可以重试', async () => {
        const user = userEvent.setup();
        commandMocks.neteasePlaylistInfo.mockRejectedValueOnce(
            new Error('网络错误')
        );
        render(<PlaylistPage actions={createActions()} playlistId={100} />);

        await waitFor(() =>
            expect(screen.getByTestId('ne-error')).toBeTruthy()
        );
        expect(screen.getByText('网络错误')).toBeTruthy();

        await user.click(screen.getByTestId('ne-retry'));
        await waitFor(() =>
            expect(screen.getByTestId('ne-page-title')).toBeTruthy()
        );
    });

    it('需要登录时给登录入口', async () => {
        const user = userEvent.setup();
        const actions = createActions({ loggedIn: false });
        commandMocks.neteasePlaylistInfo.mockRejectedValue(notLoggedInError());
        render(<PlaylistPage actions={actions} playlistId={100} />);

        await waitFor(() =>
            expect(screen.getByTestId('ne-login-required')).toBeTruthy()
        );
        await user.click(screen.getByTestId('ne-login'));
        expect(actions.onLogin).toHaveBeenCalledTimes(1);
    });

    it('歌单里没有歌时显示空数据，操作按钮禁用', async () => {
        commandMocks.neteasePlaylistInfo.mockResolvedValue(
            makePlaylistInfo({
                id: 100,
                tracks: [],
                trackIds: [],
                trackCount: 0
            })
        );
        render(<PlaylistPage actions={createActions()} playlistId={100} />);

        await waitFor(() =>
            expect(screen.getByTestId('ne-empty')).toBeTruthy()
        );
        expect(
            (screen.getByTestId('ne-play-all') as HTMLButtonElement).disabled
        ).toBe(true);
        expect(screen.queryByTestId('ne-track-table')).toBeNull();
    });

    it('播放全部走 onPlayAll，行内播放 / 双击行只播放被点的那一首', async () => {
        const user = userEvent.setup();
        const actions = createActions();
        render(<PlaylistPage actions={actions} playlistId={100} />);
        await waitFor(() =>
            expect(screen.getByTestId('ne-track-row-1')).toBeTruthy()
        );

        await user.click(screen.getByTestId('ne-play-all'));
        expect(actions.onPlayAll).toHaveBeenCalledWith(info.tracks);
        expect(actions.onPlay).not.toHaveBeenCalled();

        await user.click(screen.getByTestId('ne-play-next'));
        expect(actions.onPlayNext).toHaveBeenCalledWith(info.tracks);

        await user.click(screen.getByTestId('ne-vrchat-link'));
        expect(actions.onVrchatLink).toHaveBeenCalledWith(info.tracks);

        await user.dblClick(screen.getByTestId('ne-track-row-2'));
        expect(actions.onPlay).toHaveBeenLastCalledWith([info.tracks[1]], 0);

        await user.hover(screen.getByTestId('ne-track-row-1'));
        await user.click(screen.getByTestId('ne-track-play-1'));
        expect(actions.onPlay).toHaveBeenLastCalledWith([info.tracks[0]], 0);
        expect(actions.onPlay).toHaveBeenCalledTimes(2);
    });

    it('点创建者按昵称搜索', async () => {
        const user = userEvent.setup();
        const actions = createActions();
        render(<PlaylistPage actions={actions} playlistId={100} />);
        await waitFor(() =>
            expect(screen.getByTestId('ne-page-creator')).toBeTruthy()
        );

        await user.click(screen.getByTestId('ne-page-creator'));
        expect(actions.onOpenSearch).toHaveBeenCalledWith('小明');
    });

    it('歌单超过首批时滚动到底自动取下一批', async () => {
        commandMocks.neteasePlaylistInfo.mockResolvedValue(makeBigPlaylist());
        commandMocks.neteaseTrackDetail.mockResolvedValue({
            tracks: [makeTrack({ id: 501, name: '歌 501' })]
        });
        render(<PlaylistPage actions={createActions()} playlistId={100} />);
        await waitFor(() =>
            expect(screen.getByTestId('ne-track-row-500')).toBeTruthy()
        );
        expect(commandMocks.neteaseTrackDetail).not.toHaveBeenCalled();

        // 列表末尾的哨兵进入视口
        await act(async () => {
            triggerIntersect();
        });

        await waitFor(() =>
            expect(screen.getByTestId('ne-track-row-501')).toBeTruthy()
        );
        expect(commandMocks.neteaseTrackDetail).toHaveBeenCalledWith(
            Array.from({ length: 100 }, (_, index) => 501 + index)
        );
        // 取完了：底部显示「没有更多」
        expect(screen.getByTestId('ne-track-no-more')).toBeTruthy();
    });

    it('下一批取失败时可以在底部重试', async () => {
        const user = userEvent.setup();
        commandMocks.neteasePlaylistInfo.mockResolvedValue(makeBigPlaylist());
        commandMocks.neteaseTrackDetail.mockRejectedValueOnce(
            new Error('批量失败')
        );
        render(<PlaylistPage actions={createActions()} playlistId={100} />);
        await waitFor(() =>
            expect(screen.getByTestId('ne-track-row-500')).toBeTruthy()
        );

        await act(async () => {
            triggerIntersect();
        });
        await waitFor(() => expect(screen.getByText('批量失败')).toBeTruthy());

        commandMocks.neteaseTrackDetail.mockResolvedValue({
            tracks: [makeTrack({ id: 501, name: '歌 501' })]
        });
        await user.click(screen.getByTestId('ne-track-more-retry'));
        await waitFor(() =>
            expect(screen.getByTestId('ne-track-row-501')).toBeTruthy()
        );
    });
});
