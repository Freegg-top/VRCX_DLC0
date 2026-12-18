// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { NeteaseTrack } from './client/types';

const commandMocks = vi.hoisted(() => ({
    comments: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        neteaseSongComments: commandMocks.comments
    }
}));

vi.mock('@/platform/tauri/events', () => ({
    onTauriEvent: vi.fn(() => Promise.resolve(() => undefined))
}));

vi.mock('@/services/i18nService', () => ({
    default: { t: (key: string) => key }
}));

import { CommentsDrawer, type CommentsDrawerProps } from './CommentsDrawer';
import { useNeteasePlayer, type NeteasePlayerState } from './player';
import { resetNeteasePlayerForTests } from './player/neteasePlayerStore';
import { toQueueItems } from './player/queueUid';

function track(id: number, name: string): NeteaseTrack {
    return {
        id,
        name,
        alias: [],
        artists: [{ id: id * 10, name: `歌手 ${id}` }],
        album: { id: id * 100, name: `专辑 ${id}` },
        cover: '',
        durationMs: 180_000,
        fee: 0,
        mvId: 0,
        pop: 0
    };
}

function comment(id: number, content: string, likedCount = 0) {
    return {
        id,
        content,
        time: 1_700_000_000_000,
        likedCount,
        user: { id, nickname: `用户 ${id}`, avatar: '' }
    };
}

function page(overrides: Record<string, unknown> = {}) {
    return {
        total: 2,
        hot: [comment(1, '热门评论')],
        comments: [comment(2, '最新评论')],
        more: false,
        ...overrides
    };
}

function setup(
    state: Partial<NeteasePlayerState> = {},
    open = true,
    props: Partial<CommentsDrawerProps> = {}
) {
    useNeteasePlayer.setState(state);
    const onOpenChange = vi.fn();
    const view = render(
        <CommentsDrawer open={open} onOpenChange={onOpenChange} {...props} />
    );
    return { onOpenChange, view };
}

describe('CommentsDrawer', () => {
    beforeEach(() => {
        localStorage.clear();
        vi.clearAllMocks();
        resetNeteasePlayerForTests();
        commandMocks.comments.mockImplementation(async () => page());
    });

    afterEach(() => {
        cleanup();
    });

    it('renders nothing while closed', () => {
        setup({ current: track(1, '晴天') }, false);

        expect(screen.queryByTestId('netease-comments-drawer')).toBeNull();
        expect(commandMocks.comments).not.toHaveBeenCalled();
    });

    it('asks for a song to be playing before showing comments', () => {
        setup();

        expect(screen.getByTestId('netease-comments-no-song')).toBeTruthy();
        expect(commandMocks.comments).not.toHaveBeenCalled();
    });

    it('shows a skeleton, then hot comments before latest comments', async () => {
        const { onOpenChange } = setup({
            current: track(1, '晴天'),
            queue: toQueueItems([track(1, '晴天')]),
            index: 0
        });

        expect(screen.getByTestId('netease-comments-loading')).toBeTruthy();

        await waitFor(() =>
            expect(screen.getByTestId('netease-comment-1')).toBeTruthy()
        );
        expect(commandMocks.comments).toHaveBeenCalledWith(1, 1, 20);
        expect(
            screen.getByTestId('netease-comments-song').textContent
        ).toContain('晴天');
        expect(screen.getByTestId('netease-comments-total').textContent).toBe(
            'view.netease_client.comments_total'
        );
        // 热门在前，最新在后
        const hot = screen.getByTestId('netease-comments-hot');
        const latest = screen.getByTestId('netease-comments-latest');
        expect(
            hot.compareDocumentPosition(latest) &
                Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
        expect(screen.getByTestId('netease-comment-1').textContent).toContain(
            '用户 1'
        );

        await userEvent.click(screen.getByTestId('netease-comments-close'));
        expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('has no input and nothing to like', async () => {
        const { view } = setup({ current: track(1, '晴天') });

        await waitFor(() =>
            expect(screen.getByTestId('netease-comment-1')).toBeTruthy()
        );

        const drawer = screen.getByTestId('netease-comments-drawer');
        expect(drawer.querySelector('input, textarea')).toBeNull();
        expect(view.container.querySelector('input, textarea')).toBeNull();
        // 点赞数只是一个数字，没有按钮
        expect(
            drawer.querySelector(
                '[aria-label="view.netease_client.comments_likes"]'
            )?.tagName
        ).toBe('SPAN');
    });

    it('shows an empty state when the song has no comments', async () => {
        commandMocks.comments.mockImplementation(async () =>
            page({ total: 0, hot: [], comments: [] })
        );
        setup({ current: track(1, '晴天') });

        await waitFor(() =>
            expect(screen.getByTestId('netease-comments-empty')).toBeTruthy()
        );
    });

    it('shows a failure with a retry that loads again', async () => {
        commandMocks.comments.mockRejectedValueOnce(new Error('boom'));
        const user = userEvent.setup();
        setup({ current: track(1, '晴天') });

        await waitFor(() =>
            expect(screen.getByTestId('netease-comments-error')).toBeTruthy()
        );
        expect(commandMocks.comments).toHaveBeenCalledTimes(1);

        await user.click(screen.getByTestId('netease-comments-retry'));

        await waitFor(() =>
            expect(screen.getByTestId('netease-comment-1')).toBeTruthy()
        );
        expect(commandMocks.comments).toHaveBeenCalledTimes(2);
    });

    it('loads the next page and appends it', async () => {
        commandMocks.comments.mockImplementation(
            async (_id: number, pageNo: number) =>
                pageNo === 1
                    ? page({ more: true })
                    : page({
                          hot: [],
                          comments: [comment(3, '第二页评论')],
                          more: false
                      })
        );
        const user = userEvent.setup();
        setup({ current: track(1, '晴天') });

        await waitFor(() =>
            expect(screen.getByTestId('netease-comments-more')).toBeTruthy()
        );
        await user.click(screen.getByTestId('netease-comments-more'));

        await waitFor(() =>
            expect(screen.getByTestId('netease-comment-3')).toBeTruthy()
        );
        expect(commandMocks.comments).toHaveBeenLastCalledWith(1, 2, 20);
        expect(screen.getByTestId('netease-comment-1')).toBeTruthy();
        expect(screen.queryByTestId('netease-comments-more')).toBeNull();
    });

    it('reloads when the playing song changes', async () => {
        setup({ current: track(1, '晴天') });
        await waitFor(() =>
            expect(commandMocks.comments).toHaveBeenCalledWith(1, 1, 20)
        );

        act(() => {
            useNeteasePlayer.setState({ current: track(2, '稻香') });
        });

        await waitFor(() =>
            expect(commandMocks.comments).toHaveBeenCalledWith(2, 1, 20)
        );
        expect(
            screen.getByTestId('netease-comments-song').textContent
        ).toContain('稻香');
    });

    it('shows the comments of the given song without touching playback', async () => {
        const { view } = setup({ current: track(1, '晴天') }, true, {
            track: track(2, '稻香')
        });

        await waitFor(() =>
            expect(commandMocks.comments).toHaveBeenCalledWith(2, 1, 20)
        );
        // 标题写的是这首歌的歌名和歌手，不是正在播放的那首
        const song = screen.getByTestId('netease-comments-song');
        expect(song.textContent).toContain('稻香');
        expect(song.textContent).toContain('歌手 2');
        expect(commandMocks.comments).not.toHaveBeenCalledWith(1, 1, 20);
        // 播放状态没被动过
        expect(useNeteasePlayer.getState().current?.id).toBe(1);
        // 照样只读
        expect(view.container.querySelector('input, textarea')).toBeNull();
    });

    it('shows the given song even when nothing is playing', async () => {
        setup({}, true, { track: track(2, '稻香') });

        expect(screen.queryByTestId('netease-comments-no-song')).toBeNull();
        await waitFor(() =>
            expect(commandMocks.comments).toHaveBeenCalledWith(2, 1, 20)
        );
    });

    it('reloads when the given song changes and follows the playing song otherwise', async () => {
        const { view } = setup({ current: track(1, '晴天') }, true, {
            track: track(2, '稻香')
        });
        await waitFor(() =>
            expect(commandMocks.comments).toHaveBeenCalledWith(2, 1, 20)
        );

        view.rerender(
            <CommentsDrawer
                open
                onOpenChange={vi.fn()}
                track={track(3, '七里香')}
            />
        );
        await waitFor(() =>
            expect(commandMocks.comments).toHaveBeenCalledWith(3, 1, 20)
        );
        expect(
            screen.getByTestId('netease-comments-song').textContent
        ).toContain('七里香');

        // 不指定歌曲（底栏的评论按钮）：回到当前播放的歌
        view.rerender(
            <CommentsDrawer open onOpenChange={vi.fn()} track={null} />
        );
        await waitFor(() =>
            expect(commandMocks.comments).toHaveBeenCalledWith(1, 1, 20)
        );
        expect(
            screen.getByTestId('netease-comments-song').textContent
        ).toContain('晴天');
    });

    it('ignores comments that arrive late for a song that is no longer the target', async () => {
        // 第一首歌的评论一直不返回，换目标之后那一首马上返回
        let releaseFirst: (() => void) | null = null;
        commandMocks.comments.mockImplementation((id: number) => {
            if (id === 2) {
                return new Promise((resolve) => {
                    releaseFirst = () =>
                        resolve(
                            page({
                                hot: [],
                                comments: [comment(1, '旧歌评论')]
                            })
                        );
                });
            }
            return Promise.resolve(
                page({ hot: [], comments: [comment(3, '新歌评论')] })
            );
        });
        const { view } = setup({ current: track(1, '晴天') }, true, {
            track: track(2, '稻香')
        });
        await waitFor(() =>
            expect(commandMocks.comments).toHaveBeenCalledWith(2, 1, 20)
        );

        view.rerender(
            <CommentsDrawer
                open
                onOpenChange={vi.fn()}
                track={track(3, '七里香')}
            />
        );
        await waitFor(() =>
            expect(screen.getByTestId('netease-comment-3')).toBeTruthy()
        );

        // 旧目标（稻香）的评论这时才回来：请求取消不了，但结果不能盖掉现在的内容
        await act(async () => {
            releaseFirst?.();
            await Promise.resolve();
        });
        expect(screen.queryByTestId('netease-comment-1')).toBeNull();
        expect(screen.getByTestId('netease-comment-3')).toBeTruthy();
        expect(
            screen.getByTestId('netease-comments-song').textContent
        ).toContain('七里香');
    });
});
