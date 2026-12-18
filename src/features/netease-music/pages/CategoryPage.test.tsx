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

import { CategoryPage } from './CategoryPage';
import {
    clearIntersectionObservers,
    commandMocks,
    createActions,
    installIntersectionObserver,
    makePlaylistCard,
    notLoggedInError,
    resetCommandMocks,
    triggerIntersect
} from './testSupport';

function seed() {
    commandMocks.neteasePlaylistCategories.mockResolvedValue({
        categories: [
            { id: 1, name: '华语' },
            { id: 2, name: '流行' },
            { id: 3, name: '摇滚' }
        ],
        hot: ['华语', '流行']
    });
    commandMocks.neteaseTopPlaylists.mockResolvedValue({
        playlists: [makePlaylistCard({ id: 100, name: '分类歌单' })],
        total: 1,
        more: false
    });
}

beforeEach(() => {
    resetCommandMocks();
    installIntersectionObserver();
    seed();
});

afterEach(() => {
    cleanup();
    clearIntersectionObservers();
    vi.unstubAllGlobals();
});

describe('CategoryPage', () => {
    it('加载中给骨架屏，拿到数据后渲染分类标签与歌单卡片', async () => {
        render(<CategoryPage actions={createActions()} category="" />);
        expect(screen.getByTestId('ne-skeleton-categories')).toBeTruthy();
        expect(screen.getByTestId('ne-skeleton-cards')).toBeTruthy();

        await waitFor(() =>
            expect(screen.getByTestId('ne-playlist-card-100')).toBeTruthy()
        );
        expect(screen.getByTestId('ne-category-all')).toBeTruthy();
        expect(screen.getByTestId('ne-category-华语')).toBeTruthy();
        expect(screen.getByTestId('ne-category-流行')).toBeTruthy();
        // 不在热门里的分类收在「更多」后面
        expect(screen.queryByTestId('ne-category-摇滚')).toBeNull();
        expect(commandMocks.neteaseTopPlaylists).toHaveBeenCalledWith(
            '',
            'hot',
            0,
            30
        );
    });

    it('点分类、切换热门 / 最新都会重新取歌单', async () => {
        const user = userEvent.setup();
        render(<CategoryPage actions={createActions()} category="" />);
        await waitFor(() =>
            expect(screen.getByTestId('ne-playlist-card-100')).toBeTruthy()
        );

        await user.click(screen.getByTestId('ne-category-华语'));
        await waitFor(() =>
            expect(commandMocks.neteaseTopPlaylists).toHaveBeenCalledWith(
                '华语',
                'hot',
                0,
                30
            )
        );

        await user.click(screen.getByTestId('ne-segment-new'));
        await waitFor(() =>
            expect(commandMocks.neteaseTopPlaylists).toHaveBeenCalledWith(
                '华语',
                'new',
                0,
                30
            )
        );
    });

    it('「更多」展开其它分类', async () => {
        const user = userEvent.setup();
        render(<CategoryPage actions={createActions()} category="" />);
        await waitFor(() =>
            expect(screen.getByTestId('ne-category-more')).toBeTruthy()
        );

        await user.click(screen.getByTestId('ne-category-more'));
        expect(screen.getByTestId('ne-category-摇滚')).toBeTruthy();
    });

    it('外壳换了分类时跟着换', async () => {
        const { rerender } = render(
            <CategoryPage actions={createActions()} category="" />
        );
        await waitFor(() =>
            expect(screen.getByTestId('ne-playlist-card-100')).toBeTruthy()
        );

        rerender(<CategoryPage actions={createActions()} category="摇滚" />);
        await waitFor(() =>
            expect(commandMocks.neteaseTopPlaylists).toHaveBeenCalledWith(
                '摇滚',
                'hot',
                0,
                30
            )
        );
        // 选中的分类不在热门里也要能看见
        expect(screen.getByTestId('ne-category-摇滚')).toBeTruthy();
    });

    it('没有歌单时显示空数据', async () => {
        commandMocks.neteaseTopPlaylists.mockResolvedValue({
            playlists: [],
            total: 0,
            more: false
        });
        render(<CategoryPage actions={createActions()} category="" />);
        await waitFor(() =>
            expect(screen.getByTestId('ne-empty')).toBeTruthy()
        );
    });

    it('加载失败可以重试', async () => {
        const user = userEvent.setup();
        commandMocks.neteaseTopPlaylists.mockRejectedValueOnce(
            new Error('网络错误')
        );
        render(<CategoryPage actions={createActions()} category="" />);

        await waitFor(() =>
            expect(screen.getByTestId('ne-error')).toBeTruthy()
        );
        await user.click(screen.getByTestId('ne-retry'));
        await waitFor(() =>
            expect(screen.getByTestId('ne-playlist-card-100')).toBeTruthy()
        );
    });

    it('需要登录时给登录入口', async () => {
        const user = userEvent.setup();
        const actions = createActions({ loggedIn: false });
        commandMocks.neteaseTopPlaylists.mockRejectedValue(notLoggedInError());
        render(<CategoryPage actions={actions} category="" />);

        await waitFor(() =>
            expect(screen.getByTestId('ne-login-required')).toBeTruthy()
        );
        await user.click(screen.getByTestId('ne-login'));
        expect(actions.onLogin).toHaveBeenCalledTimes(1);
    });

    it('滚动到底自动加载下一页', async () => {
        commandMocks.neteaseTopPlaylists
            .mockResolvedValueOnce({
                playlists: [makePlaylistCard({ id: 100 })],
                total: 2,
                more: true
            })
            .mockResolvedValueOnce({
                playlists: [makePlaylistCard({ id: 101 })],
                total: 2,
                more: false
            });
        render(<CategoryPage actions={createActions()} category="" />);
        await waitFor(() =>
            expect(screen.getByTestId('ne-playlist-card-100')).toBeTruthy()
        );

        await act(async () => {
            triggerIntersect();
        });

        await waitFor(() =>
            expect(screen.getByTestId('ne-playlist-card-101')).toBeTruthy()
        );
        expect(commandMocks.neteaseTopPlaylists).toHaveBeenLastCalledWith(
            '',
            'hot',
            1,
            30
        );
    });

    it('点击歌单卡片打开歌单页', async () => {
        const user = userEvent.setup();
        const actions = createActions();
        render(<CategoryPage actions={actions} category="" />);
        await waitFor(() =>
            expect(screen.getByTestId('ne-playlist-card-100')).toBeTruthy()
        );

        await user.click(screen.getByTestId('ne-playlist-card-100'));
        expect(actions.onOpenPlaylist).toHaveBeenCalledWith(100);
    });
});
