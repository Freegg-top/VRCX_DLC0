// @vitest-environment jsdom

import {
    cleanup,
    render,
    screen,
    waitFor,
    within
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DynamicsPanel } from './DynamicsPanel';
import type { BiliDynamicItem } from './miniBiliRepository';
import type { MiniBiliListState } from './useMiniBili';

function listState(
    items: BiliDynamicItem[],
    overrides: Partial<MiniBiliListState<BiliDynamicItem>> = {}
): MiniBiliListState<BiliDynamicItem> {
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

const videoItem: BiliDynamicItem = {
    id: 'dyn-video',
    type: 'video',
    text: '视频动态正文',
    timestamp: 1_700_000_000,
    author: { mid: 2, name: 'UP主甲', avatar: '//i0.hdslb.com/face.jpg' },
    video: {
        bvid: 'BV1dyn',
        title: '动态里的视频',
        cover: 'https://i0.hdslb.com/cover.jpg',
        duration: 60
    },
    images: [],
    stats: { like: 12, comment: 3, forward: 1 }
};

const imageItem: BiliDynamicItem = {
    id: 'dyn-image',
    type: 'image',
    text: '图文动态正文',
    timestamp: 1_700_000_100,
    author: { mid: 3, name: 'UP主乙', avatar: null },
    video: null,
    images: [
        'https://i0.hdslb.com/a.jpg',
        '//i0.hdslb.com/b.jpg',
        'http://i0.hdslb.com/c.jpg'
    ],
    stats: { like: 0, comment: 0, forward: 0 }
};

const textItem: BiliDynamicItem = {
    id: 'dyn-text',
    type: 'text',
    text: '纯文本动态正文',
    timestamp: 1_700_000_200,
    author: { mid: 0, name: '', avatar: null },
    video: null,
    images: [],
    stats: null
};

function renderPanel(
    state: MiniBiliListState<BiliDynamicItem>,
    handlers: {
        onOpenVideo?: (bvid: string) => void;
        onOpenUploader?: (target: { mid: number; name: string }) => void;
        onLoadMore?: () => void;
        onReload?: () => void;
    } = {}
) {
    return render(
        <DynamicsPanel
            state={state}
            onLoadMore={handlers.onLoadMore ?? vi.fn()}
            onReload={handlers.onReload ?? vi.fn()}
            onOpenVideo={handlers.onOpenVideo ?? vi.fn()}
            onOpenUploader={handlers.onOpenUploader ?? vi.fn()}
        />
    );
}

describe('DynamicsPanel', () => {
    afterEach(() => {
        cleanup();
    });

    it('渲染作者、时间、正文与视频卡片，点视频进播放页、点名字进 UP 主主页', async () => {
        const user = userEvent.setup();
        const onOpenVideo = vi.fn();
        const onOpenUploader = vi.fn();
        renderPanel(listState([videoItem]), { onOpenVideo, onOpenUploader });

        const card = screen.getByTestId('mini-bili-dynamic');
        expect(card.textContent).toContain('UP主甲');
        expect(card.textContent).toContain('视频动态正文');
        const video = within(card).getByTestId('mini-bili-dynamic-video');
        expect(video.textContent).toContain('动态里的视频');
        expect(video.textContent).toContain('1:00');

        await user.click(video);
        expect(onOpenVideo).toHaveBeenCalledWith('BV1dyn');

        await user.click(within(card).getByTestId('mini-bili-dynamic-author'));
        expect(onOpenUploader).toHaveBeenCalledWith({
            mid: 2,
            name: 'UP主甲'
        });
    });

    it('图片按网格渲染，点开是放大预览', async () => {
        const user = userEvent.setup();
        renderPanel(listState([imageItem]));

        const images = screen.getAllByTestId('mini-bili-dynamic-image');
        expect(images).toHaveLength(3);
        // `//` 与 `http://` 统一补成 https
        expect(images[1].querySelector('img')?.getAttribute('src')).toBe(
            'https://i0.hdslb.com/b.jpg'
        );
        expect(images[2].querySelector('img')?.getAttribute('src')).toBe(
            'https://i0.hdslb.com/c.jpg'
        );

        await user.click(images[0]);

        const lightbox = await screen.findByTestId(
            'mini-bili-dynamic-lightbox'
        );
        expect(lightbox.querySelector('img')?.getAttribute('src')).toBe(
            'https://i0.hdslb.com/a.jpg'
        );

        await user.keyboard('{Escape}');
        await waitFor(() => {
            expect(
                screen.queryByTestId('mini-bili-dynamic-lightbox')
            ).toBeNull();
        });
    });

    it('互动数只展示：接口给了才渲染，里面没有任何按钮', () => {
        renderPanel(listState([videoItem, textItem]));

        const cards = screen.getAllByTestId('mini-bili-dynamic');
        const stats = within(cards[0]).getByTestId('mini-bili-dynamic-stats');
        expect(stats.textContent).toContain('1');
        expect(stats.textContent).toContain('3');
        expect(stats.textContent).toContain('12');
        expect(stats.querySelectorAll('button')).toHaveLength(0);

        // 接口没给统计的那条不渲染这一行
        expect(
            within(cards[1]).queryByTestId('mini-bili-dynamic-stats')
        ).toBeNull();
    });

    it('筛选按钮在客户端按内容过滤：全部 / 视频 / 图文 / 纯文本', async () => {
        const user = userEvent.setup();
        renderPanel(listState([videoItem, imageItem, textItem]));

        expect(screen.getAllByTestId('mini-bili-dynamic')).toHaveLength(3);
        expect(
            screen
                .getByTestId('mini-bili-dynamic-filter-all')
                .getAttribute('aria-pressed')
        ).toBe('true');

        await user.click(screen.getByTestId('mini-bili-dynamic-filter-video'));
        let cards = screen.getAllByTestId('mini-bili-dynamic');
        expect(cards).toHaveLength(1);
        expect(cards[0].textContent).toContain('视频动态正文');
        expect(
            screen
                .getByTestId('mini-bili-dynamic-filter-video')
                .getAttribute('aria-pressed')
        ).toBe('true');

        await user.click(screen.getByTestId('mini-bili-dynamic-filter-image'));
        cards = screen.getAllByTestId('mini-bili-dynamic');
        expect(cards).toHaveLength(1);
        expect(cards[0].textContent).toContain('图文动态正文');

        await user.click(screen.getByTestId('mini-bili-dynamic-filter-text'));
        cards = screen.getAllByTestId('mini-bili-dynamic');
        expect(cards).toHaveLength(1);
        expect(cards[0].textContent).toContain('纯文本动态正文');

        await user.click(screen.getByTestId('mini-bili-dynamic-filter-all'));
        expect(screen.getAllByTestId('mini-bili-dynamic')).toHaveLength(3);
    });

    it('这个筛选下没有内容时给出提示', async () => {
        const user = userEvent.setup();
        renderPanel(listState([textItem]));

        await user.click(screen.getByTestId('mini-bili-dynamic-filter-video'));

        expect(
            screen.getByTestId('mini-bili-dynamics-filter-empty')
        ).toBeTruthy();
        expect(screen.queryByTestId('mini-bili-dynamic')).toBeNull();
    });

    it('加载中 / 出错重试 / 空列表三态', async () => {
        const user = userEvent.setup();
        const onReload = vi.fn();
        const { rerender } = renderPanel(
            listState([], { loading: true, loaded: false })
        );
        expect(screen.getByTestId('mini-bili-dynamics-loading')).toBeTruthy();

        rerender(
            <DynamicsPanel
                state={listState([], { error: '接口被拦' })}
                onLoadMore={vi.fn()}
                onReload={onReload}
                onOpenVideo={vi.fn()}
                onOpenUploader={vi.fn()}
            />
        );
        const error = screen.getByTestId('mini-bili-dynamics-error');
        expect(error.textContent).toContain('接口被拦');
        await user.click(screen.getByTestId('mini-bili-dynamics-retry'));
        expect(onReload).toHaveBeenCalledTimes(1);

        rerender(
            <DynamicsPanel
                state={listState([])}
                onLoadMore={vi.fn()}
                onReload={onReload}
                onOpenVideo={vi.fn()}
                onOpenUploader={vi.fn()}
            />
        );
        expect(screen.getByTestId('mini-bili-dynamics-empty')).toBeTruthy();
    });
});
