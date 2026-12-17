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

const mocks = vi.hoisted(() => ({
    openExternalLink: vi.fn()
}));

vi.mock('@/services/entityMediaService', () => ({
    openExternalLink: mocks.openExternalLink
}));

import { MessagePanel } from './MessagePanel';
import type { BiliMessageItem } from './miniBiliRepository';
import type { MiniBiliListState, MiniBiliMessagesState } from './useMiniBili';

function listState(
    items: BiliMessageItem[],
    overrides: Partial<MiniBiliListState<BiliMessageItem>> = {}
): MiniBiliListState<BiliMessageItem> {
    return {
        items,
        loading: false,
        loadingMore: false,
        error: null,
        loaded: true,
        hasMore: false,
        page: 1,
        ...overrides
    };
}

const replyItem: BiliMessageItem = {
    id: 'msg-1',
    type: 'reply',
    text: '回复了你：写得不错',
    timestamp: 1_700_000_000,
    actor: { mid: 5, name: '评论者', avatar: '//i0.hdslb.com/face.jpg' },
    target: { bvid: 'BV1one', title: '被回复的视频' },
    count: 3
};

const systemItem: BiliMessageItem = {
    id: 'msg-2',
    type: 'system',
    text: '系统通知内容',
    timestamp: 1_700_000_100,
    actor: null,
    target: null,
    count: null
};

function messagesState(
    overrides: Partial<MiniBiliMessagesState> = {}
): MiniBiliMessagesState {
    return {
        unread: { reply: 2, at: 1, like: 0, message: 4, system: 0 },
        total: 7,
        category: 'reply',
        lists: {
            reply: listState([replyItem]),
            at: listState([]),
            like: listState([]),
            system: listState([systemItem])
        },
        loading: false,
        error: null,
        loaded: true,
        ...overrides
    };
}

function renderPanel(
    state: MiniBiliMessagesState,
    handlers: {
        onSelectCategory?: (category: string) => void;
        onLoadMore?: () => void;
        onReload?: () => void;
        onOpenVideo?: (bvid: string) => void;
    } = {}
) {
    return render(
        <MessagePanel
            state={state}
            onSelectCategory={handlers.onSelectCategory ?? vi.fn()}
            onLoadMore={handlers.onLoadMore ?? vi.fn()}
            onReload={handlers.onReload ?? vi.fn()}
            onOpenVideo={handlers.onOpenVideo ?? vi.fn()}
        />
    );
}

describe('MessagePanel', () => {
    beforeEach(() => {
        mocks.openExternalLink.mockReset();
        mocks.openExternalLink.mockResolvedValue(undefined);
    });

    afterEach(() => {
        cleanup();
    });

    it('渲染消息：头像、名字、正文、目标视频标题、时间与条数角标', async () => {
        const user = userEvent.setup();
        const onOpenVideo = vi.fn();
        renderPanel(messagesState(), { onOpenVideo });

        const item = screen.getByTestId('mini-bili-message-item');
        expect(item.textContent).toContain('评论者');
        expect(item.textContent).toContain('回复了你：写得不错');
        expect(
            within(item).getByTestId('mini-bili-message-count').textContent
        ).toContain('view.mini_bili.message_count_badge');

        // 目标视频有 bvid：点开进播放页
        await user.click(within(item).getByTestId('mini-bili-message-target'));
        expect(onOpenVideo).toHaveBeenCalledWith('BV1one');
    });

    it('切页签按分类切换列表', async () => {
        const user = userEvent.setup();
        const onSelectCategory = vi.fn();
        const { rerender } = renderPanel(messagesState(), {
            onSelectCategory
        });

        expect(
            screen
                .getByTestId('mini-bili-message-tab-reply')
                .getAttribute('data-active')
        ).not.toBeNull();

        await user.click(screen.getByTestId('mini-bili-message-tab-system'));
        expect(onSelectCategory).toHaveBeenCalledWith('system');

        rerender(
            <MessagePanel
                state={messagesState({ category: 'system' })}
                onSelectCategory={onSelectCategory}
                onLoadMore={vi.fn()}
                onReload={vi.fn()}
                onOpenVideo={vi.fn()}
            />
        );
        const item = screen.getByTestId('mini-bili-message-item');
        expect(item.textContent).toContain('系统通知内容');
        // 系统通知没有目标视频，也没有条数角标
        expect(
            within(item).queryByTestId('mini-bili-message-target')
        ).toBeNull();
        expect(
            within(item).queryByTestId('mini-bili-message-count')
        ).toBeNull();
    });

    it('页签上的未读角标只显示有数的分类', () => {
        renderPanel(messagesState());

        expect(
            screen.getByTestId('mini-bili-message-tab-reply').textContent
        ).toContain('2');
        expect(
            screen.getByTestId('mini-bili-message-tab-at').textContent
        ).toContain('1');
        expect(
            screen.getByTestId('mini-bili-message-tab-like').textContent
        ).not.toContain('0');
        expect(
            screen.getByTestId('mini-bili-message-tab-system').textContent
        ).not.toContain('0');
    });

    it('「私信」入口带未读数，点击在浏览器里打开私信页', async () => {
        const user = userEvent.setup();
        renderPanel(messagesState());

        const whisper = screen.getByTestId('mini-bili-message-whisper');
        expect(whisper.textContent).toContain('view.mini_bili.unread_message');
        expect(whisper.textContent).toContain('4');

        await user.click(whisper);

        await waitFor(() => {
            expect(mocks.openExternalLink).toHaveBeenCalledWith(
                'https://message.bilibili.com/#/whisper'
            );
        });
    });

    it('加载中 / 空列表 / 出错重试三态', async () => {
        const user = userEvent.setup();
        const onReload = vi.fn();
        const { rerender } = renderPanel(
            messagesState({
                lists: {
                    reply: listState([], { loading: true, loaded: false }),
                    at: listState([]),
                    like: listState([]),
                    system: listState([])
                }
            })
        );
        expect(screen.getByTestId('mini-bili-messages-loading')).toBeTruthy();

        rerender(
            <MessagePanel
                state={messagesState({
                    lists: {
                        reply: listState([], { error: '接口被拦' }),
                        at: listState([]),
                        like: listState([]),
                        system: listState([])
                    }
                })}
                onSelectCategory={vi.fn()}
                onLoadMore={vi.fn()}
                onReload={onReload}
                onOpenVideo={vi.fn()}
            />
        );
        expect(
            screen.getByTestId('mini-bili-messages-list-error').textContent
        ).toContain('接口被拦');
        await user.click(screen.getByTestId('mini-bili-messages-retry'));
        expect(onReload).toHaveBeenCalledTimes(1);

        rerender(
            <MessagePanel
                state={messagesState({
                    lists: {
                        reply: listState([]),
                        at: listState([]),
                        like: listState([]),
                        system: listState([])
                    }
                })}
                onSelectCategory={vi.fn()}
                onLoadMore={vi.fn()}
                onReload={onReload}
                onOpenVideo={vi.fn()}
            />
        );
        expect(screen.getByTestId('mini-bili-messages-empty')).toBeTruthy();
    });

    it('未读汇总出错时给出说明与重试', async () => {
        const user = userEvent.setup();
        const onReload = vi.fn();
        renderPanel(messagesState({ error: '未读接口被拦' }), { onReload });

        expect(
            screen.getByTestId('mini-bili-messages-error').textContent
        ).toContain('未读接口被拦');
        await user.click(
            screen.getByTestId('mini-bili-messages-summary-retry')
        );
        expect(onReload).toHaveBeenCalledTimes(1);
    });
});
