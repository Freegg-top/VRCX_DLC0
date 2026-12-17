// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    biliComments: vi.fn()
}));

vi.mock('./miniBiliRepository', () => ({
    biliComments: mocks.biliComments
}));

import { CommentsPanel } from './CommentsPanel';

function comment(rpid: number, content: string) {
    return {
        rpid,
        mid: 10 + rpid,
        author: `用户${rpid}`,
        avatar: `https://i0.hdslb.com/${rpid}.jpg`,
        level: 5,
        content,
        ctime: 1_700_000_000,
        likes: 12,
        replyCount: 1,
        replies: [
            {
                rpid: rpid * 10,
                mid: 99,
                author: '楼中楼',
                avatar: null,
                level: 2,
                content: '回复内容',
                ctime: 1_700_000_100,
                likes: 1,
                replyCount: 0,
                replies: []
            }
        ]
    };
}

describe('CommentsPanel', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.biliComments.mockResolvedValue({
            count: 2,
            hasMore: true,
            replies: [comment(1, '第一条评论')]
        });
    });

    afterEach(() => {
        cleanup();
    });

    it('按热门拉第一页并渲染评论与楼中楼', async () => {
        render(<CommentsPanel bvid="BV1one" aid={11} />);

        const list = await screen.findByTestId('mini-bili-comments-list');
        expect(list.textContent).toContain('第一条评论');
        expect(list.textContent).toContain('用户1');
        expect(list.textContent).toContain('Lv.5');
        expect(
            screen.getByTestId('mini-bili-comment-reply').textContent
        ).toContain('回复内容');
        expect(mocks.biliComments).toHaveBeenCalledWith({
            bvid: 'BV1one',
            page: 1,
            sort: 'hot'
        });
    });

    it('切换到最新会重新拉第一页', async () => {
        const user = userEvent.setup();
        render(<CommentsPanel bvid="BV1one" aid={11} />);
        await screen.findByTestId('mini-bili-comments-list');

        await user.click(screen.getByTestId('mini-bili-comments-sort-new'));

        await waitFor(() => {
            expect(mocks.biliComments).toHaveBeenLastCalledWith({
                bvid: 'BV1one',
                page: 1,
                sort: 'new'
            });
        });
    });

    it('「加载更多」把下一页接在后面', async () => {
        const user = userEvent.setup();
        mocks.biliComments
            .mockResolvedValueOnce({
                count: 2,
                hasMore: true,
                replies: [comment(1, '第一条评论')]
            })
            .mockResolvedValueOnce({
                count: 2,
                hasMore: false,
                replies: [comment(2, '第二条评论')]
            });

        render(<CommentsPanel bvid="BV1one" aid={11} />);
        await screen.findByTestId('mini-bili-comments-list');

        await user.click(screen.getByTestId('mini-bili-comments-load-more'));

        await waitFor(() => {
            expect(screen.getAllByTestId('mini-bili-comment')).toHaveLength(2);
        });
        expect(mocks.biliComments).toHaveBeenLastCalledWith({
            bvid: 'BV1one',
            page: 2,
            sort: 'hot'
        });
        expect(screen.queryByTestId('mini-bili-comments-load-more')).toBeNull();
    });

    it('没有评论时给空状态', async () => {
        mocks.biliComments.mockResolvedValue({
            count: 0,
            hasMore: false,
            replies: []
        });

        render(<CommentsPanel bvid="BV1one" aid={11} />);

        expect(
            await screen.findByTestId('mini-bili-comments-empty')
        ).toBeTruthy();
    });

    it('接口报错时显示 B 站自己的说明并给重试', async () => {
        const user = userEvent.setup();
        mocks.biliComments.mockRejectedValue(
            new Error('bili:risk_control: 风控拦截')
        );

        render(<CommentsPanel bvid="BV1one" aid={11} />);

        const error = await screen.findByTestId('mini-bili-comments-error');
        expect(error.textContent).toContain('风控拦截');

        mocks.biliComments.mockResolvedValue({
            count: 1,
            hasMore: false,
            replies: [comment(3, '重试后的评论')]
        });
        await user.click(screen.getByTestId('mini-bili-comments-retry'));

        expect(
            await screen.findByTestId('mini-bili-comments-list')
        ).toBeTruthy();
    });

    it('只读：没有任何输入框', async () => {
        render(<CommentsPanel bvid="BV1one" aid={11} />);
        await screen.findByTestId('mini-bili-comments-list');

        expect(screen.queryByRole('textbox')).toBeNull();
    });
});
