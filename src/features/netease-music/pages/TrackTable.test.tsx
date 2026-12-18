// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/platform/tauri/bindings', async () =>
    (await import('./testSupport')).bindingsMock()
);
vi.mock('@/platform/tauri/events', async () =>
    (await import('./testSupport')).eventsMock()
);

import { makeTrack } from './testSupport';
import {
    TrackTable,
    TrackTableFooter,
    type TrackTableProps
} from './TrackTable';

const tracks = [
    makeTrack({
        id: 1,
        name: '晴天',
        artists: [
            { id: 11, name: '周杰伦' },
            { id: 12, name: '温岚' }
        ],
        album: { id: 21, name: '叶惠美' },
        durationMs: 269_000
    }),
    makeTrack({
        id: 2,
        name: '七里香',
        alias: ['电影插曲'],
        album: { id: 22, name: '七里香' },
        durationMs: 0,
        fee: 1,
        mvId: 999
    })
];

function setup(overrides: Partial<TrackTableProps> = {}) {
    const props: TrackTableProps = {
        tracks,
        currentTrackId: null,
        playing: false,
        onPlay: vi.fn(),
        onPlayNext: vi.fn(),
        onVrchatLink: vi.fn(),
        onOpenArtist: vi.fn(),
        onOpenAlbum: vi.fn(),
        onOpenComments: vi.fn(),
        ...overrides
    };
    render(<TrackTable {...props} />);
    return props;
}

afterEach(() => {
    cleanup();
});

/** 一次双击，两次点击分别落在 `first` 和 `second` 上（浏览器会把 dblclick 发到它们的公共祖先上）。 */
async function doubleClickAcross(
    user: ReturnType<typeof userEvent.setup>,
    first: Element,
    second: Element
) {
    await user.pointer([
        { target: first, keys: '[MouseLeft>]' },
        { target: first, keys: '[/MouseLeft]' },
        { target: second, keys: '[MouseLeft>]' },
        { target: second, keys: '[/MouseLeft]' }
    ]);
}

describe('TrackTable', () => {
    it('渲染每一行：序号、歌名、别名、歌手、专辑、时长', () => {
        setup();
        expect(screen.getByTestId('ne-track-row-1')).toBeTruthy();
        expect(screen.getByTestId('ne-track-index-1').textContent).toBe('01');
        expect(screen.getByTestId('ne-track-index-2').textContent).toBe('02');
        expect(screen.getByTestId('ne-track-name-1').textContent).toBe('晴天');
        expect(screen.getByText('电影插曲')).toBeTruthy();
        expect(screen.getByTestId('ne-track-artist-1-11').textContent).toBe(
            '周杰伦'
        );
        expect(screen.getByTestId('ne-track-artist-1-12').textContent).toBe(
            '温岚'
        );
        expect(screen.getByTestId('ne-track-album-1').textContent).toBe(
            '叶惠美'
        );
        // 269 秒 = 4:29；时长未知的显示 --:--
        expect(screen.getByText('4:29')).toBeTruthy();
        expect(screen.getByText('--:--')).toBeTruthy();
    });

    it('悬浮时序号换成播放按钮，点击从这一行开始播放', async () => {
        const user = userEvent.setup();
        const props = setup();
        const index = screen.getByTestId('ne-track-index-1') as HTMLElement;
        const play = screen.getByTestId('ne-track-play-1') as HTMLElement;
        expect(index.hidden).toBe(false);
        expect(play.hidden).toBe(true);

        await user.hover(screen.getByTestId('ne-track-row-1'));
        expect(index.hidden).toBe(true);
        expect(play.hidden).toBe(false);

        await user.click(play);
        expect(props.onPlay).toHaveBeenCalledWith(0);
    });

    it('正在播放的那一行显示三根跳动竖条，暂停时停住', () => {
        setup({ currentTrackId: 1, playing: false });
        const row = screen.getByTestId('ne-track-row-1');
        expect(row.getAttribute('data-current')).toBe('true');
        // 正在播放的那一行不显示序号
        expect(
            (screen.getByTestId('ne-track-index-1') as HTMLElement).hidden
        ).toBe(true);
        expect(
            (screen.getByTestId('ne-track-index-2') as HTMLElement).hidden
        ).toBe(false);

        const bars = screen
            .getByTestId('ne-playing-bars')
            .querySelectorAll('span');
        expect(bars).toHaveLength(3);
        expect((bars[0] as HTMLElement).style.animationPlayState).toBe(
            'paused'
        );
        // 歌名用强调色
        expect(screen.getByTestId('ne-track-name-1').className).toContain(
            'accent'
        );
    });

    it('播放中竖条在动', () => {
        setup({ currentTrackId: 1, playing: true });
        const bars = screen
            .getByTestId('ne-playing-bars')
            .querySelectorAll('span');
        expect((bars[0] as HTMLElement).style.animationPlayState).toBe(
            'running'
        );
    });

    it('双击整行从这一行开始播放整个列表', async () => {
        const user = userEvent.setup();
        const props = setup();
        await user.dblClick(screen.getByTestId('ne-track-row-2'));
        expect(props.onPlay).toHaveBeenCalledWith(1);
    });

    it('VIP、试听、MV 标签', () => {
        setup({ trialTrackIds: new Set([1]) });
        expect(screen.getByTestId('ne-track-vip-2')).toBeTruthy();
        expect(screen.queryByTestId('ne-track-vip-1')).toBeNull();
        expect(screen.getByTestId('ne-track-trial-1')).toBeTruthy();

        // MV 只展示图标，按钮保持禁用
        const mv = screen.getByTestId('ne-track-mv-2') as HTMLButtonElement;
        expect(mv.disabled).toBe(true);
        expect(screen.queryByTestId('ne-track-mv-1')).toBeNull();
    });

    it('歌手、专辑可点，行尾是下一首播放 / 评论 / VRChat 链接', async () => {
        const user = userEvent.setup();
        const props = setup();

        await user.click(screen.getByTestId('ne-track-artist-1-12'));
        expect(props.onOpenArtist).toHaveBeenCalledWith(12);

        await user.click(screen.getByTestId('ne-track-album-1'));
        expect(props.onOpenAlbum).toHaveBeenCalledWith(21);

        await user.click(screen.getByTestId('ne-track-next-1'));
        expect(props.onPlayNext).toHaveBeenCalledWith([tracks[0]]);

        await user.click(screen.getByTestId('ne-track-comments-1'));
        expect(props.onOpenComments).toHaveBeenCalledWith(tracks[0]);

        await user.click(screen.getByTestId('ne-track-vrchat-1'));
        expect(props.onVrchatLink).toHaveBeenCalledWith([tracks[0]]);

        // 行内按钮不会顺带触发整行播放
        expect(props.onPlay).not.toHaveBeenCalled();
    });

    it('行尾按钮的单击、双击都不会触发整行播放（哪怕只有一次落在按钮上）', async () => {
        const user = userEvent.setup();
        const props = setup();
        const row = screen.getByTestId('ne-track-row-1');
        const buttons = [
            screen.getByTestId('ne-track-next-1'),
            screen.getByTestId('ne-track-comments-1'),
            screen.getByTestId('ne-track-vrchat-1')
        ];

        for (const button of buttons) {
            // 单击
            await user.click(button);
            // 两次都点在按钮上
            await user.dblClick(button);
            // 一次点在按钮、一次点在行里（两个方向都试）
            await doubleClickAcross(user, button, row);
            await doubleClickAcross(user, row, button);
        }

        expect(props.onPlay).not.toHaveBeenCalled();
        // 按钮自己的事照常做：每个按钮 1 + 2 + 1 + 1 = 5 次点击
        expect(props.onPlayNext).toHaveBeenCalledTimes(5);
        expect(props.onOpenComments).toHaveBeenCalledTimes(5);
        expect(props.onVrchatLink).toHaveBeenCalledTimes(5);

        // 对照：两次都点在行里才算「双击这一行」
        await doubleClickAcross(user, row, row);
        expect(props.onPlay).toHaveBeenCalledTimes(1);
        expect(props.onPlay).toHaveBeenCalledWith(0);
    });

    it('歌手、专辑按钮上的双击同样不会触发整行播放', async () => {
        const user = userEvent.setup();
        const props = setup();
        const row = screen.getByTestId('ne-track-row-1');

        await user.dblClick(screen.getByTestId('ne-track-artist-1-11'));
        await doubleClickAcross(
            user,
            screen.getByTestId('ne-track-album-1'),
            row
        );

        expect(props.onPlay).not.toHaveBeenCalled();
        expect(props.onOpenArtist).toHaveBeenCalledTimes(2);
    });

    it('VIP 标签固定在歌名单元格的最右端，不跟着歌名长度走', () => {
        setup({ trialTrackIds: new Set([2]) });
        const cell = screen
            .getByTestId('ne-track-name-2')
            .closest('[role="cell"]');
        const children = Array.from(cell?.children ?? []);

        // 标签都在「歌名 + 别名」那一组的右边，VIP 永远排最后
        expect(children).toHaveLength(4);
        expect(
            children[0].contains(screen.getByTestId('ne-track-name-2'))
        ).toBe(true);
        expect(children[0].textContent).toContain('电影插曲');
        expect(children[1].getAttribute('data-testid')).toBe(
            'ne-track-trial-2'
        );
        expect(children[2].getAttribute('data-testid')).toBe('ne-track-mv-2');
        expect(children[3].getAttribute('data-testid')).toBe('ne-track-vip-2');

        // 胶囊样式、颜色不变
        const vip = screen.getByTestId('ne-track-vip-2');
        expect(vip.textContent).toBe('VIP');
        expect(vip.className).toContain('shrink-0');
        expect(vip.getAttribute('style')).toContain('var(--ne-vip)');
    });

    it('紧凑版同样把 VIP 固定在歌名单元格的最右端', () => {
        setup({ compact: true });
        const cell = screen
            .getByTestId('ne-track-name-2')
            .closest('[role="cell"]');
        const children = Array.from(cell?.children ?? []);

        expect(children).toHaveLength(3);
        expect(
            children[0].contains(screen.getByTestId('ne-track-name-2'))
        ).toBe(true);
        expect(children[2].getAttribute('data-testid')).toBe('ne-track-vip-2');
    });

    it('紧凑版不显示专辑列', () => {
        setup({ compact: true });
        expect(screen.queryByTestId('ne-track-album-1')).toBeNull();
        expect(
            screen.queryByRole('columnheader', {
                name: 'view.netease_client.col_album'
            })
        ).toBeNull();
        expect(
            screen.getByRole('columnheader', {
                name: 'view.netease_client.col_title'
            })
        ).toBeTruthy();
    });

    it('渲染调用方给的 footer', () => {
        setup({ footer: <div data-testid="custom-footer">更多</div> });
        expect(screen.getByTestId('custom-footer')).toBeTruthy();
    });
});

describe('TrackTableFooter', () => {
    it('还有下一页时给「加载更多」按钮', async () => {
        const user = userEvent.setup();
        const onLoadMore = vi.fn();
        render(
            <TrackTableFooter
                loading={false}
                hasMore
                error=""
                onLoadMore={onLoadMore}
            />
        );
        await user.click(screen.getByTestId('ne-track-load-more'));
        expect(onLoadMore).toHaveBeenCalledTimes(1);
    });

    it('加载中、失败重试、没有更多', () => {
        const { rerender } = render(
            <TrackTableFooter loading hasMore error="" onLoadMore={vi.fn()} />
        );
        expect(screen.getByTestId('ne-track-loading-more')).toBeTruthy();

        rerender(
            <TrackTableFooter
                loading={false}
                hasMore
                error="网络错误"
                onLoadMore={vi.fn()}
            />
        );
        expect(screen.getByText('网络错误')).toBeTruthy();
        expect(screen.getByTestId('ne-track-more-retry')).toBeTruthy();

        rerender(
            <TrackTableFooter
                loading={false}
                hasMore={false}
                error=""
                onLoadMore={vi.fn()}
                showEnd
            />
        );
        expect(screen.getByTestId('ne-track-no-more')).toBeTruthy();
    });
});
