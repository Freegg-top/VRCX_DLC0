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

const actionMocks = vi.hoisted(() => ({
    start: vi.fn(),
    startRecordLive: vi.fn(),
    copyTextToClipboard: vi.fn(),
    openExternalLink: vi.fn()
}));

vi.mock('@/features/media-tools/useJobStarter', () => ({
    useJobStarter: () => ({ start: actionMocks.start, dialog: null })
}));
vi.mock('@/features/media-tools/mediaJobActions', () => ({
    startRecordLive: actionMocks.startRecordLive
}));
vi.mock('@/features/media-tools/mediaJobModel', () => ({
    sanitizeFileName: (name: string) => name
}));
vi.mock('@/features/freegg-parse/freeggApiRepository', () => ({
    freeggUrl: (path: string) => `https://api.freegg.top${path}`
}));
vi.mock('@/services/clipboardService', () => ({
    copyTextToClipboard: actionMocks.copyTextToClipboard
}));
vi.mock('@/services/entityMediaService', () => ({
    openExternalLink: actionMocks.openExternalLink
}));

import { LivePanel } from './LivePanel';
import type { BiliLiveRoom } from './miniBiliRepository';
import type { MiniBiliListState, MiniBiliLiveSearchState } from './useMiniBili';

const liveRoom: BiliLiveRoom = {
    roomId: 7734200,
    title: '直播间标题',
    uname: '主播甲',
    cover: null,
    online: 12_345,
    areaName: '虚拟主播',
    liveStatus: 1
};

function listState<T>(items: T[]): MiniBiliListState<T> {
    return {
        items,
        loading: false,
        loadingMore: false,
        error: null,
        loaded: true,
        hasMore: false,
        page: 1
    };
}

function searchState(
    rooms: BiliLiveRoom[],
    keyword = ''
): MiniBiliLiveSearchState {
    return { ...listState(rooms), keyword };
}

type LivePanelProps = Parameters<typeof LivePanel>[0];

function renderPanel(overrides: Partial<LivePanelProps> = {}) {
    const onWatch = vi.fn();
    const view = render(
        <LivePanel
            areas={[]}
            areasLoading={false}
            areasError={null}
            areaId={0}
            onSelectArea={vi.fn()}
            sort="online"
            onSelectSort={vi.fn()}
            rooms={listState([liveRoom])}
            onLoadMore={vi.fn()}
            onReload={vi.fn()}
            search={searchState([])}
            searchDraft=""
            onSearchDraftChange={vi.fn()}
            onSearchSubmit={vi.fn()}
            onLoadMoreSearch={vi.fn()}
            onReloadSearch={vi.fn()}
            onWatch={onWatch}
            {...overrides}
        />
    );
    return { ...view, onWatch };
}

beforeEach(() => {
    vi.stubGlobal(
        'IntersectionObserver',
        class {
            observe() {}
            unobserve() {}
            disconnect() {}
            takeRecords() {
                return [];
            }
        }
    );
    actionMocks.start.mockReset();
    // 真实的 useJobStarter 会执行传入的动作；这里照做，才能看到起任务的入参。
    actionMocks.start.mockImplementation(
        async (action: () => Promise<unknown>) => action()
    );
    actionMocks.startRecordLive.mockReset();
    actionMocks.startRecordLive.mockResolvedValue({ id: 'job-1' });
    actionMocks.copyTextToClipboard.mockReset();
    actionMocks.copyTextToClipboard.mockResolvedValue(true);
    actionMocks.openExternalLink.mockReset();
    actionMocks.openExternalLink.mockResolvedValue(undefined);
});

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

describe('LivePanel room card', () => {
    it('puts 「观看直播」 first and hands the room to onWatch', async () => {
        const user = userEvent.setup();
        const { onWatch } = renderPanel();

        const card = screen.getByTestId('mini-bili-room');
        const buttons = within(card).getAllByRole('button');
        expect(buttons.map((button) => button.dataset.testid)).toEqual([
            'mini-bili-room-watch',
            'mini-bili-room-copy',
            'mini-bili-room-record',
            'mini-bili-room-open'
        ]);

        const watch = screen.getByTestId<HTMLButtonElement>(
            'mini-bili-room-watch'
        );
        expect(watch.textContent).toContain('view.mini_bili.live_watch');
        expect(watch.disabled).toBe(false);

        await user.click(watch);
        expect(onWatch).toHaveBeenCalledTimes(1);
        expect(onWatch).toHaveBeenCalledWith(liveRoom);
    });

    it('offers the same entry on the cards of the search results', async () => {
        const user = userEvent.setup();
        const found: BiliLiveRoom = {
            ...liveRoom,
            roomId: 99,
            title: '搜到的直播间',
            uname: '主播乙'
        };
        const { onWatch } = renderPanel({
            search: searchState([found], '虚拟主播')
        });

        const grid = screen.getByTestId('mini-bili-live-search-grid');
        const watch = within(grid).getByTestId('mini-bili-room-watch');
        await user.click(watch);
        expect(onWatch).toHaveBeenCalledWith(found);
    });

    it('disables the entry with a hint when the room is not live', async () => {
        const user = userEvent.setup();
        const { onWatch } = renderPanel({
            rooms: listState([
                { ...liveRoom, roomId: 1, liveStatus: 0 },
                { ...liveRoom, roomId: 2, liveStatus: 2 }
            ])
        });

        const [offline, carousel] = screen.getAllByTestId<HTMLButtonElement>(
            'mini-bili-room-watch'
        );
        for (const button of [offline, carousel]) {
            expect(button.disabled).toBe(true);
            expect(button.title).toBe('view.freegg_video.not_live');
            await user.click(button);
        }
        expect(onWatch).not.toHaveBeenCalled();
    });

    it('keeps the three existing actions working', async () => {
        const user = userEvent.setup();
        renderPanel();

        await user.click(screen.getByTestId('mini-bili-room-copy'));
        expect(actionMocks.copyTextToClipboard).toHaveBeenCalledWith(
            'https://api.freegg.top/api/bili/live?room=7734200',
            {
                successMessage: 'view.mini_bili.link_copied',
                errorMessage: 'view.mini_bili.link_copy_failed'
            }
        );

        await user.click(screen.getByTestId('mini-bili-room-record'));
        await waitFor(() => {
            expect(actionMocks.startRecordLive).toHaveBeenCalledWith({
                videoUrl: 'https://api.freegg.top/api/bili/live?room=7734200',
                referer: null,
                fileName: '直播间标题'
            });
        });

        await user.click(screen.getByTestId('mini-bili-room-open'));
        expect(actionMocks.openExternalLink).toHaveBeenCalledWith(
            'https://live.bilibili.com/7734200'
        );
    });
});
