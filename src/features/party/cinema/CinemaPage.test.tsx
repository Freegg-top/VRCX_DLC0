// @vitest-environment jsdom

import {
    act,
    cleanup,
    render,
    screen,
    waitFor,
    within
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
    BiliPlayerPlaybackState,
    BiliPlayerProps
} from '@/features/mini-bili/player/playerTypes';
import type { ChannelInviteOutcome } from '@/features/party/channel/channelControllerApi';
import type {
    ChannelMember,
    ChannelSnapshot,
    StageSnapshot,
    StageState,
    WatchItem
} from '@/features/party/channel/channelProtocol';
import type { ChannelResult } from '@/features/party/channel/channelStore';

const controllerMocks = vi.hoisted(() => ({
    setStage: vi.fn(
        (_stage: 'listen' | 'watch' | null): Promise<ChannelResult> =>
            Promise.resolve({ ok: true })
    ),
    enqueueWatchItems: vi.fn(
        (_items: WatchItem[], _playNow: boolean): Promise<ChannelResult> =>
            Promise.resolve({ ok: true })
    ),
    removeWatchItem: vi.fn((_uid: string): Promise<ChannelResult> =>
        Promise.resolve({ ok: true })
    ),
    moveWatchItem: vi.fn(
        (_uid: string, _overUid: string): Promise<ChannelResult> =>
            Promise.resolve({ ok: true })
    ),
    playWatchItem: vi.fn((_uid: string): Promise<ChannelResult> =>
        Promise.resolve({ ok: true })
    ),
    invite: vi.fn((_userId: string): Promise<ChannelInviteOutcome> =>
        Promise.resolve({ ok: true })
    ),
    refreshOnlineFriends: vi.fn(() => Promise.resolve())
}));

const repositoryMocks = vi.hoisted(() => ({
    biliVideoDetail: vi.fn(),
    biliPlayUrls: vi.fn(),
    biliSearch: vi.fn()
}));

const playerMocks = vi.hoisted(() => ({
    applyPlaybackState: vi.fn(),
    getPlaybackState: vi.fn(),
    /** 最近一次渲染的播放器给的 `onPlaybackStateChange`。 */
    emit: null as null | ((state: BiliPlayerPlaybackState) => void)
}));

const toastMocks = vi.hoisted(() => ({ add: vi.fn(), close: vi.fn() }));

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

vi.mock('@/features/party/channel/channelController', () => ({
    channelController: controllerMocks
}));

vi.mock('@/features/party/chat', () => ({
    ChannelChatPanel: () => <div data-testid="cinema-chat-panel" />
}));

vi.mock('@/features/mini-bili/miniBiliRepository', () => repositoryMocks);

vi.mock('@/features/mini-bili/player/BiliPlayer', async () => {
    const { useEffect, useImperativeHandle } = await import('react');
    function StubPlayer({
        ref,
        src,
        itemUid,
        onPlaybackStateChange
    }: BiliPlayerProps) {
        useImperativeHandle(
            ref,
            () => ({
                getPlaybackState: () =>
                    playerMocks.getPlaybackState(
                        itemUid
                    ) as BiliPlayerPlaybackState,
                applyPlaybackState: playerMocks.applyPlaybackState
            }),
            [itemUid]
        );
        useEffect(() => {
            playerMocks.emit = onPlaybackStateChange ?? null;
        }, [onPlaybackStateChange]);
        return (
            <div
                data-testid="bili-player-stub"
                data-uid={itemUid ?? ''}
                data-src={src}
            />
        );
    }
    return { BiliPlayer: StubPlayer };
});

vi.mock('@/services/toastService', () => ({ toast: toastMocks }));

vi.mock('@/services/clipboardService', () => ({
    copyTextToClipboard: vi.fn(() => Promise.resolve(true))
}));

vi.mock('@/features/freegg-parse/freeggApiRepository', () => ({
    freeggPost: vi.fn(() => Promise.resolve(null))
}));

import {
    resetChannelStoreForTests,
    useChannelStore
} from '@/features/party/channel/channelStore';
import { getCinemaPlayer } from '@/features/party/channel/cinemaPlayerRegistry';
import { useRuntimeStore } from '@/state/runtimeStore';

import { cinemaOriginState } from './cinemaOrigin';
import { CinemaPage } from './CinemaPage';

const ME = 'usr_me';
const OTHER = 'usr_other';

function member(
    userId: string,
    overrides: Partial<ChannelMember> = {}
): ChannelMember {
    return {
        userId,
        displayName: userId === ME ? '阿七' : '小B',
        avatarUrl: '',
        joinedAtMs: 0,
        role: userId === ME ? 'host' : 'member',
        stage: 'watch',
        report: null,
        synced: true,
        ...overrides
    };
}

function watchItem(uid: string, overrides: Partial<WatchItem> = {}): WatchItem {
    return {
        uid,
        bvid: `BV1${uid}`,
        cid: null,
        title: `视频 ${uid}`,
        cover: `https://img.test/${uid}.jpg`,
        durationMs: 120_000,
        live: false,
        addedBy: OTHER,
        ...overrides
    };
}

function stage(
    queue: WatchItem[],
    currentUid: string | null,
    state: Partial<StageState> = {},
    rest: Partial<StageSnapshot> = {}
): StageSnapshot {
    return {
        state: {
            kind: 'watch',
            queue,
            currentUid,
            positionMs: 0,
            playing: false,
            ...state
        },
        rev: 1,
        anchorServerMs: Date.now(),
        participants: [ME, OTHER],
        ...rest
    };
}

function channel(
    watch: StageSnapshot,
    overrides: Partial<ChannelSnapshot> = {}
): ChannelSnapshot {
    return {
        id: 'channel-1',
        code: 'ABC123',
        title: '摸鱼频道',
        hostUserId: ME,
        createdAtMs: 0,
        hostOnlyControls: false,
        vipSongPolicy: 'skip',
        pinned: [],
        eventSeq: 0,
        members: [member(ME), member(OTHER)],
        listen: { state: null, rev: 0, anchorServerMs: 0, participants: [] },
        watch,
        ...overrides
    };
}

function setChannel(
    snapshot: ChannelSnapshot | null,
    myStage: 'watch' | null = 'watch'
): void {
    useChannelStore.setState({
        channel: snapshot,
        myStage,
        clockOffsetMs: 0,
        stageSync: {
            listen: { status: 'synced', driftMs: null },
            watch: { status: 'synced', driftMs: null }
        }
    });
}

function LocationProbe() {
    const location = useLocation();
    return <div data-testid="location">{location.pathname}</div>;
}

function renderPage(origin?: string) {
    return render(
        <MemoryRouter
            initialEntries={[
                {
                    pathname: '/channel/cinema',
                    state: cinemaOriginState(origin ?? '')
                }
            ]}
        >
            <CinemaPage />
            <LocationProbe />
        </MemoryRouter>
    );
}

function playerState(
    uid: string | null,
    overrides: Partial<BiliPlayerPlaybackState> = {}
): BiliPlayerPlaybackState {
    return {
        uid,
        bvid: uid ? `BV1${uid}` : '',
        cid: 9001,
        positionMs: 0,
        durationMs: 120_000,
        playing: false,
        status: 'ready',
        ...overrides
    };
}

function disabled(testId: string): boolean {
    return screen.getByTestId<HTMLButtonElement>(testId).disabled;
}

beforeEach(() => {
    resetChannelStoreForTests();
    useRuntimeStore.setState((state) => ({
        auth: { ...state.auth, currentUserId: ME }
    }));
    for (const mock of Object.values(controllerMocks)) {
        mock.mockClear();
    }
    repositoryMocks.biliVideoDetail.mockReset();
    repositoryMocks.biliVideoDetail.mockImplementation(
        async ({ bvid }: { bvid: string }) => ({
            bvid,
            aid: 1,
            title: `详情 ${bvid}`,
            desc: '',
            pic: `//img.test/${bvid}.jpg`,
            ownerName: 'UP主',
            ownerMid: 2,
            ownerFace: null,
            duration: 120,
            pubdate: 0,
            cid: 9001,
            pages: [
                { page: 1, part: '第一P', cid: 9001, duration: 120 },
                { page: 2, part: '第二P', cid: 9002, duration: 60 }
            ],
            stat: {
                view: 1,
                danmaku: 2,
                like: 3,
                coin: 4,
                favorite: 5
            }
        })
    );
    repositoryMocks.biliPlayUrls.mockReset();
    repositoryMocks.biliPlayUrls.mockImplementation(
        async ({ bvid, cid }: { bvid: string; cid: number }) => ({
            durl: [
                {
                    url: `https://video.test/${bvid}-${cid}.mp4`,
                    size: 1,
                    length: 120
                }
            ],
            quality: 64,
            acceptQuality: [],
            acceptDescription: [],
            dashQualityIds: []
        })
    );
    repositoryMocks.biliSearch.mockReset();
    repositoryMocks.biliSearch.mockResolvedValue({
        result: [
            {
                id: 1,
                aid: 11,
                bvid: 'BV1search0001',
                title: '<em class="keyword">搜索</em>结果一',
                author: 'UP主',
                mid: 2,
                pic: '//img.test/s1.jpg',
                duration: 61,
                pubdate: 0,
                arcurl: null,
                view: 1,
                like: 2,
                danmaku: 3
            },
            {
                id: 2,
                aid: 12,
                bvid: 'BV1search0002',
                title: '搜索结果二',
                author: 'UP主',
                mid: 2,
                pic: '//img.test/s2.jpg',
                duration: 62,
                pubdate: 0,
                arcurl: null,
                view: 1,
                like: 2,
                danmaku: 3
            }
        ],
        numResults: 2,
        numPages: 1,
        page: 1
    });
    playerMocks.applyPlaybackState.mockReset();
    playerMocks.getPlaybackState.mockReset();
    playerMocks.getPlaybackState.mockImplementation((uid: string | null) =>
        playerState(uid)
    );
    playerMocks.emit = null;
    toastMocks.add.mockReset();
    dragEnd.handler = null;
});

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

describe('CinemaPage guide and empty states', () => {
    it('asks the user to create or join a channel first', async () => {
        const user = userEvent.setup();
        renderPage();

        expect(screen.getByTestId('cinema-guide')).toBeTruthy();
        expect(controllerMocks.setStage).not.toHaveBeenCalled();

        await user.click(screen.getByTestId('cinema-guide-go'));
        expect(screen.getByTestId('location').textContent).toBe('/channel');
    });

    it('goes back to the guide when the channel is gone', async () => {
        setChannel(channel(stage([watchItem('a')], 'a')));
        renderPage();
        await screen.findByTestId('bili-player-stub');

        act(() => {
            setChannel(null, null);
        });
        expect(screen.getByTestId('cinema-guide')).toBeTruthy();
        expect(screen.queryByTestId('bili-player-stub')).toBeNull();
        expect(getCinemaPlayer()).toBeNull();
    });

    it('shows the empty state when nothing is queued', () => {
        setChannel(channel(stage([], null)));
        renderPage();

        expect(screen.getByTestId('cinema-empty')).toBeTruthy();
        expect(screen.queryByTestId('bili-player-stub')).toBeNull();
        expect(screen.getByTestId('cinema-queue-count').textContent).toBe('0');
    });
});

describe('CinemaPage stage membership', () => {
    it('joins the cinema on mount and leaves it on unmount', async () => {
        setChannel(channel(stage([watchItem('a')], 'a')));
        const view = renderPage();

        await waitFor(() => {
            expect(controllerMocks.setStage).toHaveBeenCalledWith('watch');
        });
        view.unmount();
        expect(controllerMocks.setStage).toHaveBeenCalledWith(null);
    });

    it('does not leave a stage it never joined', async () => {
        setChannel(channel(stage([watchItem('a')], 'a')), null);
        const view = renderPage();
        await screen.findByTestId('bili-player-stub');

        view.unmount();
        expect(controllerMocks.setStage).toHaveBeenCalledTimes(1);
        expect(controllerMocks.setStage).not.toHaveBeenCalledWith(null);
    });
});

describe('CinemaPage player', () => {
    it('loads the current item and mounts the player', async () => {
        setChannel(channel(stage([watchItem('a')], 'a')));
        renderPage();

        const player = await screen.findByTestId('bili-player-stub');
        expect(repositoryMocks.biliVideoDetail).toHaveBeenCalledWith({
            bvid: 'BV1a'
        });
        expect(repositoryMocks.biliPlayUrls).toHaveBeenCalledWith({
            bvid: 'BV1a',
            cid: 9001,
            dash: false
        });
        expect(player.dataset.uid).toBe('a');
        expect(player.dataset.src).toBe('https://video.test/BV1a-9001.mp4');
        expect(screen.getByTestId('cinema-title').textContent).toBe('视频 a');
    });

    it('uses the item cid when the queue entry has one', async () => {
        setChannel(channel(stage([watchItem('a', { cid: 777 })], 'a')));
        renderPage();

        await screen.findByTestId('bili-player-stub');
        expect(repositoryMocks.biliVideoDetail).not.toHaveBeenCalled();
        expect(repositoryMocks.biliPlayUrls).toHaveBeenCalledWith({
            bvid: 'BV1a',
            cid: 777,
            dash: false
        });
    });

    it('registers the handle while the player is mounted', async () => {
        setChannel(channel(stage([watchItem('a')], 'a')));
        const view = renderPage();

        expect(getCinemaPlayer()).toBeNull();
        await screen.findByTestId('bili-player-stub');
        const handle = getCinemaPlayer();
        expect(handle).not.toBeNull();
        expect(handle?.getState()).toMatchObject({ uid: 'a' });

        view.unmount();
        expect(getCinemaPlayer()).toBeNull();
    });

    it('applies the snapshot as soon as the player is mounted', async () => {
        setChannel(
            channel(
                stage([watchItem('a')], 'a', {
                    positionMs: 30_000,
                    playing: false
                })
            )
        );
        renderPage();
        await screen.findByTestId('bili-player-stub');

        expect(playerMocks.applyPlaybackState).toHaveBeenCalledWith({
            positionMs: 30_000,
            playing: false
        });
    });

    it('forwards player state changes to subscribers', async () => {
        setChannel(channel(stage([watchItem('a')], 'a')));
        renderPage();
        await screen.findByTestId('bili-player-stub');

        const listener = vi.fn();
        const unsubscribe = getCinemaPlayer()?.subscribe(listener);
        act(() => {
            playerMocks.emit?.(playerState('a', { positionMs: 4_000 }));
        });
        expect(listener).toHaveBeenCalledWith(
            expect.objectContaining({ uid: 'a', positionMs: 4_000 })
        );

        unsubscribe?.();
        listener.mockClear();
        act(() => {
            playerMocks.emit?.(playerState('a', { positionMs: 5_000 }));
        });
        expect(listener).not.toHaveBeenCalled();
    });

    it('records a pending state for another item, switches video and applies it once the new player reports its duration', async () => {
        const a = watchItem('a');
        const b = watchItem('b', { cid: 777 });
        setChannel(channel(stage([a, b], 'a')));
        renderPage();
        await screen.findByTestId('bili-player-stub');
        playerMocks.applyPlaybackState.mockClear();

        act(() => {
            getCinemaPlayer()?.applyState({
                item: b,
                positionMs: 5_000,
                playing: true
            });
        });

        // 切到 b：按 b 的 cid 取地址，旧播放器卸载，新播放器挂上。
        await waitFor(() => {
            expect(repositoryMocks.biliPlayUrls).toHaveBeenCalledWith({
                bvid: 'BV1b',
                cid: 777,
                dash: false
            });
        });
        await waitFor(() => {
            expect(screen.getByTestId('bili-player-stub').dataset.uid).toBe(
                'b'
            );
        });
        // 新播放器还没读到时长：先不应用。
        expect(playerMocks.applyPlaybackState).not.toHaveBeenCalled();

        // 读到时长：按记下的状态应用（快照还没跟上）。
        act(() => {
            playerMocks.emit?.(playerState('b', { status: 'loading' }));
        });
        expect(playerMocks.applyPlaybackState).toHaveBeenCalledWith({
            positionMs: 5_000,
            playing: true
        });
    });

    it('uses the latest snapshot position when the pending state went stale', async () => {
        const a = watchItem('a');
        const b = watchItem('b', { cid: 777 });
        setChannel(channel(stage([a, b], 'a')));
        renderPage();
        await screen.findByTestId('bili-player-stub');
        playerMocks.applyPlaybackState.mockClear();

        act(() => {
            getCinemaPlayer()?.applyState({
                item: b,
                positionMs: 5_000,
                playing: true
            });
        });
        await waitFor(() => {
            expect(screen.getByTestId('bili-player-stub').dataset.uid).toBe(
                'b'
            );
        });

        // 快照跟上了：当前项是 b，进度比记下的新。
        act(() => {
            setChannel(
                channel(
                    stage(
                        [a, b],
                        'b',
                        { positionMs: 12_000, playing: false },
                        { rev: 2 }
                    )
                )
            );
        });
        expect(playerMocks.applyPlaybackState).not.toHaveBeenCalled();

        act(() => {
            playerMocks.emit?.(playerState('b', { status: 'loading' }));
        });
        expect(playerMocks.applyPlaybackState).toHaveBeenCalledWith({
            positionMs: 12_000,
            playing: false
        });
    });

    it('pauses the player when the remote queue is empty', async () => {
        setChannel(channel(stage([watchItem('a')], 'a')));
        renderPage();
        await screen.findByTestId('bili-player-stub');
        playerMocks.applyPlaybackState.mockClear();
        playerMocks.getPlaybackState.mockImplementation(() =>
            playerState('a', { positionMs: 9_000, playing: true })
        );

        act(() => {
            getCinemaPlayer()?.applyState({
                item: null,
                positionMs: 0,
                playing: false
            });
        });
        expect(playerMocks.applyPlaybackState).toHaveBeenCalledWith({
            positionMs: 9_000,
            playing: false
        });
    });

    it('shows a retry when the play url cannot be resolved', async () => {
        repositoryMocks.biliPlayUrls.mockRejectedValueOnce(
            new Error('bili:api_error: 取地址失败')
        );
        setChannel(channel(stage([watchItem('a')], 'a')));
        renderPage();

        expect(await screen.findByTestId('cinema-error')).toBeTruthy();
        expect(screen.queryByTestId('bili-player-stub')).toBeNull();

        repositoryMocks.biliPlayUrls.mockClear();
        await userEvent.setup().click(screen.getByTestId('cinema-retry'));
        await screen.findByTestId('bili-player-stub');
        expect(repositoryMocks.biliPlayUrls).toHaveBeenCalledTimes(1);
    });
});

describe('CinemaPage watch queue', () => {
    it('plays, removes and reorders items', async () => {
        const user = userEvent.setup();
        const a = watchItem('a');
        const b = watchItem('b');
        setChannel(channel(stage([a, b], 'a')));
        renderPage();
        await screen.findByTestId('bili-player-stub');

        expect(screen.getByTestId('cinema-queue-count').textContent).toBe('2');
        expect(screen.getByTestId('cinema-queue-item-0').dataset.current).toBe(
            'true'
        );

        await user.click(screen.getByTestId('cinema-queue-play-1'));
        expect(controllerMocks.playWatchItem).toHaveBeenCalledWith('b');

        await user.click(screen.getByTestId('cinema-queue-remove-0'));
        expect(controllerMocks.removeWatchItem).toHaveBeenCalledWith('a');

        await user.click(screen.getByTestId('cinema-queue-right-0'));
        expect(controllerMocks.moveWatchItem).toHaveBeenCalledWith('a', 'b');

        await user.click(screen.getByTestId('cinema-queue-left-1'));
        expect(controllerMocks.moveWatchItem).toHaveBeenCalledWith('b', 'a');

        // 第一条不能左移、最后一条不能右移。
        expect(disabled('cinema-queue-left-0')).toBe(true);
        expect(disabled('cinema-queue-right-1')).toBe(true);
    });

    it('reorders through a drag end', async () => {
        const a = watchItem('a');
        const b = watchItem('b');
        setChannel(channel(stage([a, b], 'a')));
        renderPage();
        await screen.findByTestId('bili-player-stub');

        act(() => {
            dragEnd.handler?.({ active: { id: 'b' }, over: { id: 'a' } });
        });
        expect(controllerMocks.moveWatchItem).toHaveBeenCalledWith('b', 'a');
    });

    it('lets the host clear the queue after a confirmation click', async () => {
        const user = userEvent.setup();
        setChannel(channel(stage([watchItem('a'), watchItem('b')], 'a')));
        renderPage();
        await screen.findByTestId('bili-player-stub');

        await user.click(screen.getByTestId('cinema-queue-clear'));
        expect(controllerMocks.removeWatchItem).not.toHaveBeenCalled();

        await user.click(screen.getByTestId('cinema-queue-clear'));
        await waitFor(() => {
            expect(controllerMocks.removeWatchItem).toHaveBeenCalledTimes(2);
        });
        expect(controllerMocks.removeWatchItem).toHaveBeenCalledWith('a');
        expect(controllerMocks.removeWatchItem).toHaveBeenCalledWith('b');
    });

    it('hides the clear button from members', async () => {
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: OTHER }
        }));
        setChannel(channel(stage([watchItem('a')], 'a')));
        renderPage();
        await screen.findByTestId('bili-player-stub');

        expect(screen.queryByTestId('cinema-queue-clear')).toBeNull();
    });

    it('disables every control with a lock when only the host may control', async () => {
        const user = userEvent.setup();
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: OTHER }
        }));
        setChannel(
            channel(stage([watchItem('a'), watchItem('b')], 'a'), {
                hostOnlyControls: true
            })
        );
        renderPage();
        await screen.findByTestId('bili-player-stub');

        expect(screen.getByTestId('cinema-queue-lock')).toBeTruthy();
        expect(disabled('cinema-queue-add')).toBe(true);
        expect(disabled('cinema-queue-play-0')).toBe(true);
        expect(disabled('cinema-queue-remove-0')).toBe(true);
        expect(disabled('cinema-queue-left-1')).toBe(true);
        expect(disabled('cinema-queue-right-0')).toBe(true);
        expect(disabled('cinema-queue-drag-0')).toBe(true);

        await user.click(screen.getByTestId('cinema-queue-play-0'));
        expect(controllerMocks.playWatchItem).not.toHaveBeenCalled();
    });

    it('toasts the reason when a queue action fails', async () => {
        const user = userEvent.setup();
        controllerMocks.playWatchItem.mockResolvedValueOnce({
            ok: false,
            code: 'forbidden'
        });
        setChannel(channel(stage([watchItem('a')], 'a')));
        renderPage();
        await screen.findByTestId('bili-player-stub');

        await user.click(screen.getByTestId('cinema-queue-play-0'));
        await waitFor(() => {
            expect(toastMocks.add).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: 'error',
                    title: 'view.channel.errors.forbidden'
                })
            );
        });
    });
});

describe('CinemaPage pick dialog', () => {
    it('resolves a pasted link with a page and plays it right away when the queue is empty', async () => {
        const user = userEvent.setup();
        setChannel(channel(stage([], null)));
        renderPage();

        await user.click(screen.getByTestId('cinema-queue-add'));
        await screen.findByTestId('cinema-pick-dialog');
        await user.type(
            screen.getByTestId('cinema-pick-input'),
            'https://www.bilibili.com/video/BV1link00000?p=2'
        );
        await user.click(screen.getByTestId('cinema-pick-submit'));

        const row = await screen.findByTestId('cinema-pick-row-BV1link00000');
        expect(repositoryMocks.biliVideoDetail).toHaveBeenCalledWith({
            bvid: 'BV1link00000'
        });
        expect(
            within(row).getByText('详情 BV1link00000 - P2 第二P')
        ).toBeTruthy();

        await user.click(screen.getByTestId('cinema-pick-add-BV1link00000'));
        await waitFor(() => {
            expect(controllerMocks.enqueueWatchItems).toHaveBeenCalledTimes(1);
        });
        const [items, playNow] =
            controllerMocks.enqueueWatchItems.mock.calls[0];
        expect(items).toHaveLength(1);
        expect(items[0]).toMatchObject({
            bvid: 'BV1link00000',
            cid: 9002,
            title: '详情 BV1link00000 - P2 第二P',
            cover: 'https://img.test/BV1link00000.jpg',
            durationMs: 60_000,
            live: false,
            addedBy: ME
        });
        expect(typeof items[0].uid).toBe('string');
        expect(items[0].uid.length).toBeGreaterThan(0);
        expect(playNow).toBe(true);
        await waitFor(() => {
            expect(screen.queryByTestId('cinema-pick-dialog')).toBeNull();
        });
    });

    it('recognises a bare BV id', async () => {
        const user = userEvent.setup();
        setChannel(channel(stage([watchItem('a')], 'a')));
        renderPage();
        await screen.findByTestId('bili-player-stub');

        await user.click(screen.getByTestId('cinema-queue-add'));
        await screen.findByTestId('cinema-pick-dialog');
        await user.type(
            screen.getByTestId('cinema-pick-input'),
            'BV1bare00000'
        );
        await user.click(screen.getByTestId('cinema-pick-submit'));

        await screen.findByTestId('cinema-pick-row-BV1bare00000');
        expect(repositoryMocks.biliVideoDetail).toHaveBeenCalledWith({
            bvid: 'BV1bare00000'
        });
    });

    it('refuses text that is not a Bilibili video', async () => {
        const user = userEvent.setup();
        setChannel(channel(stage([], null)));
        renderPage();

        await user.click(screen.getByTestId('cinema-queue-add'));
        await screen.findByTestId('cinema-pick-dialog');
        await user.type(
            screen.getByTestId('cinema-pick-input'),
            '随便搜点什么'
        );
        await user.click(screen.getByTestId('cinema-pick-submit'));

        expect(await screen.findByTestId('cinema-pick-error')).toBeTruthy();
        expect(repositoryMocks.biliVideoDetail).not.toHaveBeenCalled();
    });

    it('adds several search results at once without playing them', async () => {
        const user = userEvent.setup();
        setChannel(channel(stage([watchItem('a')], 'a')));
        renderPage();
        await screen.findByTestId('bili-player-stub');

        await user.click(screen.getByTestId('cinema-queue-add'));
        await screen.findByTestId('cinema-pick-dialog');
        await user.click(screen.getByTestId('cinema-pick-mode-search'));
        await user.type(screen.getByTestId('cinema-pick-input'), '关键词');
        await user.click(screen.getByTestId('cinema-pick-submit'));

        await screen.findByTestId('cinema-pick-row-BV1search0001');
        expect(repositoryMocks.biliSearch).toHaveBeenCalledWith({
            keyword: '关键词',
            page: 1
        });

        await user.click(
            screen.getByTestId('cinema-pick-select-BV1search0001')
        );
        await user.click(
            screen.getByTestId('cinema-pick-select-BV1search0002')
        );
        await user.click(screen.getByTestId('cinema-pick-add-selected'));

        await waitFor(() => {
            expect(controllerMocks.enqueueWatchItems).toHaveBeenCalledTimes(1);
        });
        const [items, playNow] =
            controllerMocks.enqueueWatchItems.mock.calls[0];
        expect(items.map((item) => item.bvid)).toEqual([
            'BV1search0001',
            'BV1search0002'
        ]);
        expect(items[0]).toMatchObject({
            title: '搜索结果一',
            cover: 'https://img.test/s1.jpg',
            durationMs: 61_000,
            cid: null,
            addedBy: ME
        });
        expect(new Set(items.map((item) => item.uid)).size).toBe(2);
        expect(playNow).toBe(false);
    });

    it('keeps the dialog open when adding failed', async () => {
        const user = userEvent.setup();
        controllerMocks.enqueueWatchItems.mockResolvedValueOnce({
            ok: false,
            code: 'queue_too_long'
        });
        setChannel(channel(stage([], null)));
        renderPage();

        await user.click(screen.getByTestId('cinema-queue-add'));
        await screen.findByTestId('cinema-pick-dialog');
        await user.type(
            screen.getByTestId('cinema-pick-input'),
            'BV1fail00000'
        );
        await user.click(screen.getByTestId('cinema-pick-submit'));
        await screen.findByTestId('cinema-pick-row-BV1fail00000');
        await user.click(screen.getByTestId('cinema-pick-add-BV1fail00000'));

        await waitFor(() => {
            expect(toastMocks.add).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: 'error',
                    title: 'view.channel.errors.queue_too_long'
                })
            );
        });
        expect(screen.getByTestId('cinema-pick-dialog')).toBeTruthy();
    });
});

describe('CinemaPage chrome', () => {
    it('toggles the slim chat panel', async () => {
        const user = userEvent.setup();
        setChannel(channel(stage([], null)));
        renderPage();

        expect(screen.getByTestId('cinema-chat-panel')).toBeTruthy();
        await user.click(screen.getByTestId('cinema-chat-toggle'));
        expect(screen.queryByTestId('cinema-chat-panel')).toBeNull();
        await user.click(screen.getByTestId('cinema-chat-toggle'));
        expect(screen.getByTestId('cinema-chat-panel')).toBeTruthy();
    });

    it('leaves the cinema from the more menu', async () => {
        const user = userEvent.setup();
        setChannel(channel(stage([], null)));
        renderPage();

        await user.click(screen.getByTestId('cinema-more'));
        await user.click(await screen.findByTestId('cinema-more-leave'));

        expect(controllerMocks.setStage).toHaveBeenCalledWith(null);
        expect(screen.getByTestId('location').textContent).toBe('/channel');
    });

    it('顶栏的返回按钮：退出放映厅并回到来的页面', async () => {
        const user = userEvent.setup();
        setChannel(channel(stage([watchItem('a')], 'a')));
        renderPage('/mini-bili');
        await screen.findByTestId('bili-player-stub');

        await user.click(screen.getByTestId('cinema-back'));

        expect(controllerMocks.setStage).toHaveBeenCalledWith(null);
        await waitFor(() => {
            expect(screen.getByTestId('location').textContent).toBe(
                '/mini-bili'
            );
        });
    });

    it('顶栏的返回按钮：没记住来的页面就退回频道页', async () => {
        const user = userEvent.setup();
        setChannel(channel(stage([], null)));
        renderPage();

        await user.click(screen.getByTestId('cinema-back'));

        expect(controllerMocks.setStage).toHaveBeenCalledWith(null);
        await waitFor(() => {
            expect(screen.getByTestId('location').textContent).toBe('/channel');
        });
    });
});
