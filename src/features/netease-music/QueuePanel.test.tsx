// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { NeteaseTrack } from './client/types';

const dragEnd = vi.hoisted(() => ({
    /** 最近一次渲染的 `DndContext` 给的 `onDragEnd`；测试里手动调用它。 */
    handler: null as
        | null
        | ((event: {
              active: { id: string };
              over: { id: string } | null;
          }) => void)
}));

// jsdom 里没有布局，真实的拖拽（指针移动 + 碰撞检测）跑不起来：
// 这里只把 `DndContext` 换成一个把 `onDragEnd` 交出来的壳，排序逻辑照常走真实的 `useSortable`。
vi.mock('@dnd-kit/core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@dnd-kit/core')>();
    const DndContext = ({
        children,
        onDragEnd
    }: {
        children: ReactNode;
        onDragEnd: (event: never) => void;
    }) => {
        dragEnd.handler = onDragEnd as typeof dragEnd.handler;
        return children;
    };
    return {
        ...actual,
        DndContext: DndContext as unknown as typeof actual.DndContext
    };
});

vi.mock('@/platform/tauri/bindings', () => ({
    commands: new Proxy({}, { get: () => vi.fn(() => Promise.resolve(null)) })
}));

vi.mock('@/platform/tauri/events', () => ({
    onTauriEvent: vi.fn(() => Promise.resolve(() => undefined))
}));

vi.mock('@/services/i18nService', () => ({
    default: { t: (key: string) => key }
}));

import {
    useNeteasePlayer,
    type NeteasePlayerState,
    type NeteaseQueueItem
} from './player';
import { resetNeteasePlayerForTests } from './player/neteasePlayerStore';
import { QueuePanel, type QueuePanelProps } from './QueuePanel';

function track(
    id: number,
    overrides: Partial<NeteaseTrack> = {},
    uid = `uid-${id}`
): NeteaseQueueItem {
    return {
        id,
        name: `歌曲 ${id}`,
        alias: [],
        artists: [{ id: id * 10, name: `歌手 ${id}` }],
        album: { id: id * 100, name: `专辑 ${id}` },
        cover: '',
        durationMs: 180_000,
        fee: 0,
        mvId: 0,
        pop: 0,
        ...overrides,
        uid
    };
}

const actions = {
    playTracks: vi.fn(),
    queueRemove: vi.fn(),
    queueClear: vi.fn(),
    queueMove: vi.fn()
};

function setup(
    state: Partial<NeteasePlayerState> = {},
    open = true,
    props: Partial<QueuePanelProps> = {}
) {
    useNeteasePlayer.setState({ ...actions, ...state });
    const onOpenChange = vi.fn();
    render(<QueuePanel open={open} onOpenChange={onOpenChange} {...props} />);
    return { onOpenChange };
}

describe('QueuePanel', () => {
    beforeEach(() => {
        localStorage.clear();
        vi.clearAllMocks();
        dragEnd.handler = null;
        resetNeteasePlayerForTests();
    });

    afterEach(() => {
        cleanup();
    });

    it('renders nothing while closed', () => {
        setup({}, false);

        expect(screen.queryByTestId('netease-queue-panel')).toBeNull();
    });

    it('shows an empty state and disables clearing', () => {
        setup();

        expect(screen.getByTestId('netease-queue-empty').textContent).toContain(
            'view.netease_client.queue_empty'
        );
        expect(screen.getByTestId('netease-queue-count').textContent).toBe(
            'view.netease_client.queue_count'
        );
        expect(
            (screen.getByTestId('netease-queue-clear') as HTMLButtonElement)
                .disabled
        ).toBe(true);
    });

    it('lists the queue and marks the current song', () => {
        const queue = [track(1), track(2), track(3, { name: '' })];
        setup({ queue, index: 1, current: queue[1] });

        expect(screen.getByTestId('netease-queue-row-0').textContent).toContain(
            '歌曲 1'
        );
        expect(screen.getByTestId('netease-queue-row-1').textContent).toContain(
            '歌手 2'
        );
        expect(
            screen
                .getByTestId('netease-queue-row-1')
                .getAttribute('data-current')
        ).toBe('true');
        expect(
            screen
                .getByTestId('netease-queue-row-0')
                .getAttribute('data-current')
        ).toBe('false');
        expect(
            screen
                .getByTestId('netease-queue-play-1')
                .getAttribute('aria-current')
        ).toBe('true');
        // 没有名字的歌退到「未知歌曲」
        expect(screen.getByTestId('netease-queue-row-2').textContent).toContain(
            'view.netease_client.unknown_track'
        );
    });

    it('plays, removes and clears from the list', async () => {
        const user = userEvent.setup();
        const queue = [track(1), track(2)];
        const { onOpenChange } = setup({ queue, index: 0, current: queue[0] });

        await user.click(screen.getByTestId('netease-queue-play-1'));
        expect(actions.playTracks).toHaveBeenCalledWith(queue, 1);

        await user.click(screen.getByTestId('netease-queue-remove-0'));
        expect(actions.queueRemove).toHaveBeenCalledWith(0);

        await user.click(screen.getByTestId('netease-queue-clear'));
        expect(actions.queueClear).toHaveBeenCalledTimes(1);

        await user.click(screen.getByTestId('netease-queue-close'));
        expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('gives every row a drag handle keyed by its record id, not the song id', () => {
        // 同一首歌出现两次：两条记录各有自己的拖拽 id
        const queue = [track(1), track(1, {}, 'uid-1-again'), track(2)];
        setup({ queue, index: 0, current: queue[0] });

        const handles = [
            screen.getByTestId('netease-queue-drag-0'),
            screen.getByTestId('netease-queue-drag-1'),
            screen.getByTestId('netease-queue-drag-2')
        ];
        expect(handles[0].getAttribute('aria-label')).toBe(
            'view.netease_client.queue_drag_handle 歌曲 1'
        );
        // 只有把手是可排序的激活点：播放 / 移除按钮不带拖拽用的属性
        expect(handles[0].getAttribute('aria-roledescription')).toBe(
            'sortable'
        );
        expect(
            screen
                .getByTestId('netease-queue-play-1')
                .getAttribute('aria-roledescription')
        ).toBeNull();
        expect(
            screen
                .getByTestId('netease-queue-remove-1')
                .getAttribute('aria-roledescription')
        ).toBeNull();

        // 拖到另一条记录上：按记录 id 调排序动作
        dragEnd.handler?.({
            active: { id: 'uid-1-again' },
            over: { id: 'uid-2' }
        });
        expect(actions.queueMove).toHaveBeenCalledWith('uid-1-again', 'uid-2');

        // 没拖到任何记录上、或者拖回自己身上：不动
        dragEnd.handler?.({
            active: { id: 'uid-1-again' },
            over: null
        });
        dragEnd.handler?.({
            active: { id: 'uid-2' },
            over: { id: 'uid-2' }
        });
        expect(actions.queueMove).toHaveBeenCalledTimes(1);
    });

    it('hands the queue snapshot and the current song to the generate-link entry', async () => {
        const user = userEvent.setup();
        const queue = [track(1), track(2)];
        const onOpenGenerateLink = vi.fn();

        // 没给入口时不显示这个按钮
        setup({ queue, index: 0, current: queue[0] });
        expect(screen.queryByTestId('netease-queue-generate-link')).toBeNull();
        cleanup();

        setup({ queue, index: 1, current: queue[1] }, true, {
            onOpenGenerateLink
        });
        await user.click(screen.getByTestId('netease-queue-generate-link'));

        expect(onOpenGenerateLink).toHaveBeenCalledTimes(1);
        const snapshot = onOpenGenerateLink.mock.calls[0][0] as {
            tracks: NeteaseQueueItem[];
            current: NeteaseTrack | null;
        };
        expect(snapshot.tracks.map((item) => item.uid)).toEqual([
            'uid-1',
            'uid-2'
        ]);
        expect(snapshot.current?.id).toBe(2);

        // 快照是拷贝出来的：之后队列怎么变都不影响这一次生成
        useNeteasePlayer.setState({ queue: [], index: -1, current: null });
        expect(snapshot.tracks.map((item) => item.id)).toEqual([1, 2]);
        expect(snapshot.current?.id).toBe(2);

        // 队列为空：按钮不可点
        cleanup();
        setup({ queue: [], index: -1, current: null }, true, {
            onOpenGenerateLink
        });
        expect(
            (
                screen.getByTestId(
                    'netease-queue-generate-link'
                ) as HTMLButtonElement
            ).disabled
        ).toBe(true);
        expect(onOpenGenerateLink).toHaveBeenCalledTimes(1);
    });
});
