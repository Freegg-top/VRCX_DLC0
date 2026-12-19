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

import { SearchPage } from './SearchPage';
import {
    clearIntersectionObservers,
    commandMocks,
    createActions,
    installIntersectionObserver,
    makeArtistCard,
    makePlaylistCard,
    makeTrack,
    notLoggedInError,
    resetCommandMocks,
    triggerIntersect
} from './testSupport';

const keyword = '周杰伦';

beforeEach(() => {
    resetCommandMocks();
    installIntersectionObserver();
    commandMocks.neteaseSearchBy.mockResolvedValue({
        items: [makeTrack({ id: 1, name: '晴天' })],
        total: 1,
        more: false
    });
});

afterEach(() => {
    cleanup();
    clearIntersectionObservers();
    vi.unstubAllGlobals();
});

describe('SearchPage', () => {
    it('加载中给骨架屏，拿到数据后渲染单曲列表', async () => {
        render(<SearchPage actions={createActions()} keyword={keyword} />);
        expect(screen.getByTestId('ne-skeleton-tracks')).toBeTruthy();

        await waitFor(() =>
            expect(screen.getByTestId('ne-track-row-1')).toBeTruthy()
        );
        expect(commandMocks.neteaseSearchBy).toHaveBeenCalledWith(
            'track',
            keyword,
            30,
            0
        );
    });

    it('没有关键词时只给提示，不发请求', () => {
        render(<SearchPage actions={createActions()} keyword="  " />);
        expect(screen.getByTestId('ne-empty')).toBeTruthy();
        expect(commandMocks.neteaseSearchBy).not.toHaveBeenCalled();
    });

    it('没有结果时显示空数据', async () => {
        commandMocks.neteaseSearchBy.mockResolvedValue({
            items: [],
            total: 0,
            more: false
        });
        render(<SearchPage actions={createActions()} keyword={keyword} />);
        await waitFor(() =>
            expect(screen.getByTestId('ne-empty')).toBeTruthy()
        );
    });

    it('加载失败可以重试', async () => {
        const user = userEvent.setup();
        commandMocks.neteaseSearchBy.mockRejectedValueOnce(
            new Error('网络错误')
        );
        render(<SearchPage actions={createActions()} keyword={keyword} />);

        await waitFor(() =>
            expect(screen.getByTestId('ne-error')).toBeTruthy()
        );
        await user.click(screen.getByTestId('ne-retry'));
        await waitFor(() =>
            expect(screen.getByTestId('ne-track-row-1')).toBeTruthy()
        );
    });

    it('需要登录时给登录入口', async () => {
        const user = userEvent.setup();
        const actions = createActions({ loggedIn: false });
        commandMocks.neteaseSearchBy.mockRejectedValue(notLoggedInError());
        render(<SearchPage actions={actions} keyword={keyword} />);

        await waitFor(() =>
            expect(screen.getByTestId('ne-login-required')).toBeTruthy()
        );
        await user.click(screen.getByTestId('ne-login'));
        expect(actions.onLogin).toHaveBeenCalledTimes(1);
    });

    it('切换页签保留各自的加载结果', async () => {
        const user = userEvent.setup();
        commandMocks.neteaseSearchBy.mockImplementation(
            async (kind: string) => {
                if (kind === 'track') {
                    return {
                        items: [makeTrack({ id: 1, name: '晴天' })],
                        total: 1,
                        more: false
                    };
                }
                if (kind === 'playlist') {
                    return {
                        items: [makePlaylistCard({ id: 100, name: '歌单' })],
                        total: 1,
                        more: false
                    };
                }
                if (kind === 'artist') {
                    return {
                        items: [makeArtistCard({ id: 11, name: '周杰伦' })],
                        total: 1,
                        more: false
                    };
                }
                return { items: [], total: 0, more: false };
            }
        );
        render(<SearchPage actions={createActions()} keyword={keyword} />);
        await waitFor(() =>
            expect(screen.getByTestId('ne-track-row-1')).toBeTruthy()
        );

        await user.click(screen.getByTestId('ne-segment-playlist'));
        await waitFor(() =>
            expect(screen.getByTestId('ne-playlist-card-100')).toBeTruthy()
        );

        await user.click(screen.getByTestId('ne-segment-artist'));
        await waitFor(() =>
            expect(screen.getByTestId('ne-artist-card-11')).toBeTruthy()
        );

        // 切回单曲：结果还在，也不会重新请求
        await user.click(screen.getByTestId('ne-segment-track'));
        expect(screen.getByTestId('ne-track-row-1')).toBeTruthy();
        expect(commandMocks.neteaseSearchBy).toHaveBeenCalledTimes(3);
        expect(commandMocks.neteaseSearchBy).toHaveBeenCalledWith(
            'track',
            keyword,
            30,
            0
        );
    });

    it('单曲页签点「加载更多」追加下一页', async () => {
        const user = userEvent.setup();
        commandMocks.neteaseSearchBy
            .mockResolvedValueOnce({
                items: [makeTrack({ id: 1 })],
                total: 2,
                more: true
            })
            .mockResolvedValueOnce({
                items: [makeTrack({ id: 2 })],
                total: 2,
                more: false
            });
        render(<SearchPage actions={createActions()} keyword={keyword} />);
        await waitFor(() =>
            expect(screen.getByTestId('ne-track-row-1')).toBeTruthy()
        );

        await user.click(screen.getByTestId('ne-track-load-more'));
        await waitFor(() =>
            expect(screen.getByTestId('ne-track-row-2')).toBeTruthy()
        );
        expect(commandMocks.neteaseSearchBy).toHaveBeenLastCalledWith(
            'track',
            keyword,
            30,
            1
        );
        // 没有下一页了，按钮消失
        expect(screen.queryByTestId('ne-track-load-more')).toBeNull();
    });

    it('卡片页签滚动到底自动加载下一页', async () => {
        const user = userEvent.setup();
        commandMocks.neteaseSearchBy.mockImplementation(
            async (
                kind: string,
                _keyword: string,
                _limit: number,
                offset: number
            ) => {
                if (kind === 'track') {
                    return {
                        items: [makeTrack({ id: 1 })],
                        total: 1,
                        more: false
                    };
                }
                if (kind !== 'playlist') {
                    return { items: [], total: 0, more: false };
                }
                return offset === 0
                    ? {
                          items: [makePlaylistCard({ id: 100 })],
                          total: 2,
                          more: true
                      }
                    : {
                          items: [makePlaylistCard({ id: 101 })],
                          total: 2,
                          more: false
                      };
            }
        );
        render(<SearchPage actions={createActions()} keyword={keyword} />);
        await waitFor(() =>
            expect(screen.getByTestId('ne-track-row-1')).toBeTruthy()
        );

        await user.click(screen.getByTestId('ne-segment-playlist'));
        await waitFor(() =>
            expect(screen.getByTestId('ne-playlist-card-100')).toBeTruthy()
        );

        await act(async () => {
            triggerIntersect();
        });

        await waitFor(() =>
            expect(screen.getByTestId('ne-playlist-card-101')).toBeTruthy()
        );
        expect(commandMocks.neteaseSearchBy).toHaveBeenLastCalledWith(
            'playlist',
            keyword,
            30,
            1
        );
    });

    it('行内播放 / 双击行只播放被点的那一首', async () => {
        const user = userEvent.setup();
        const actions = createActions();
        commandMocks.neteaseSearchBy.mockResolvedValue({
            items: [
                makeTrack({ id: 1, name: '晴天' }),
                makeTrack({ id: 2, name: '七里香' })
            ],
            total: 2,
            more: false
        });
        render(<SearchPage actions={actions} keyword={keyword} />);
        await waitFor(() =>
            expect(screen.getByTestId('ne-track-row-2')).toBeTruthy()
        );

        await user.dblClick(screen.getByTestId('ne-track-row-2'));
        expect(actions.onPlay).toHaveBeenLastCalledWith(
            [expect.objectContaining({ id: 2, name: '七里香' })],
            0
        );

        await user.hover(screen.getByTestId('ne-track-row-1'));
        await user.click(screen.getByTestId('ne-track-play-1'));
        expect(actions.onPlay).toHaveBeenLastCalledWith(
            [expect.objectContaining({ id: 1, name: '晴天' })],
            0
        );
        expect(actions.onPlay).toHaveBeenCalledTimes(2);
    });

    it('点击卡片打开对应页面', async () => {
        const user = userEvent.setup();
        const actions = createActions();
        commandMocks.neteaseSearchBy.mockImplementation(async (kind: string) =>
            kind === 'artist'
                ? {
                      items: [makeArtistCard({ id: 11, name: '周杰伦' })],
                      total: 1,
                      more: false
                  }
                : {
                      items: [makeTrack({ id: 1, name: '晴天' })],
                      total: 1,
                      more: false
                  }
        );
        render(<SearchPage actions={actions} keyword={keyword} />);
        await waitFor(() =>
            expect(screen.getByTestId('ne-track-row-1')).toBeTruthy()
        );

        await user.click(screen.getByTestId('ne-segment-artist'));
        await waitFor(() =>
            expect(screen.getByTestId('ne-artist-card-11')).toBeTruthy()
        );
        await user.click(screen.getByTestId('ne-artist-card-11'));
        expect(actions.onOpenArtist).toHaveBeenCalledWith(11);
    });
});
