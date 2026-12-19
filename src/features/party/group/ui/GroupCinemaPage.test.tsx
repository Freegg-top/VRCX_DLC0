// @vitest-environment jsdom

// 群组频道放映厅页面（`/channel/group/:groupId/cinema`）：
// 参加 / 退出放映厅、播放器登记到群组频道自己的登记表、清单操作走群组频道控制器。

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
    BiliPlayerPlaybackState,
    BiliPlayerProps
} from '@/features/mini-bili/player/playerTypes';

const fixtures = vi.hoisted(() => {
    const GROUP_ID = 'grp_1';
    const ME = 'usr_me';

    function watchItem(uid: string) {
        return {
            uid,
            bvid: `BV1${uid}`,
            cid: null,
            title: `视频 ${uid}`,
            cover: `https://img.test/${uid}.jpg`,
            durationMs: 120_000,
            live: false,
            addedBy: ME
        };
    }

    function stage(
        queue: ReturnType<typeof watchItem>[],
        currentUid: string | null
    ) {
        return {
            state: {
                kind: 'watch' as const,
                queue,
                currentUid,
                positionMs: 0,
                playing: false
            },
            rev: 1,
            anchorServerMs: Date.now(),
            participants: [ME]
        };
    }

    function snapshot(
        queue: ReturnType<typeof watchItem>[],
        currentUid: string | null
    ) {
        return {
            channel: {
                groupId: GROUP_ID,
                title: '摸鱼群的频道',
                groupName: '摸鱼群',
                groupIconUrl: null,
                createdByUserId: ME,
                createdAtMs: 1,
                hostOnlyControls: false,
                vipSongPolicy: 'skip' as const,
                pinned: [],
                memberCount: 1,
                lastSeq: 0
            },
            me: {
                userId: ME,
                role: 'owner' as const,
                mutedUntilMs: null,
                lastReadSeq: 0,
                stage: null
            },
            present: [
                {
                    userId: ME,
                    displayName: '阿七',
                    avatarUrl: null,
                    role: 'owner' as const
                }
            ],
            recent: [],
            unread: 0,
            eventSeq: 0,
            listen: {
                state: null,
                rev: 0,
                anchorServerMs: 0,
                participants: []
            },
            watch: stage(queue, currentUid)
        };
    }

    return { GROUP_ID, ME, watchItem, snapshot };
});

const controllerMocks = vi.hoisted(() => ({
    setStage: vi.fn(),
    open: vi.fn(),
    enqueueWatchItems: vi.fn(),
    removeWatchItem: vi.fn(),
    moveWatchItem: vi.fn(),
    playWatchItem: vi.fn()
}));

const repositoryMocks = vi.hoisted(() => ({
    biliVideoDetail: vi.fn(),
    biliPlayUrls: vi.fn(),
    biliSearch: vi.fn()
}));

const playerMocks = vi.hoisted(() => ({
    applyPlaybackState: vi.fn(),
    getPlaybackState: vi.fn()
}));

const toastMocks = vi.hoisted(() => ({ add: vi.fn(), close: vi.fn() }));

// 假的群组频道控制器：进入 / 退出活动与打开频道都顺手改 store，行为与真控制器一致。
vi.mock('../groupChannelController', async () => {
    const { useGroupChannelStore } = await import('../groupChannelStore');
    return {
        groupChannelController: {
            setStage: (groupId: string, stage: 'listen' | 'watch' | null) => {
                controllerMocks.setStage(groupId, stage);
                useGroupChannelStore.getState().setMeStage(stage);
                return Promise.resolve({});
            },
            open: (groupId: string) => {
                controllerMocks.open(groupId);
                useGroupChannelStore
                    .getState()
                    .openActive(groupId, fixtures.snapshot([], null));
                return Promise.resolve(fixtures.snapshot([], null));
            },
            enqueueWatchItems: (items: unknown, playNow: boolean) => {
                controllerMocks.enqueueWatchItems(items, playNow);
                return Promise.resolve();
            },
            removeWatchItem: (uid: string) => {
                controllerMocks.removeWatchItem(uid);
                return Promise.resolve();
            },
            moveWatchItem: (uid: string, overUid: string) => {
                controllerMocks.moveWatchItem(uid, overUid);
                return Promise.resolve();
            },
            playWatchItem: (uid: string) => {
                controllerMocks.playWatchItem(uid);
                return Promise.resolve();
            }
        }
    };
});

// 聊天区与成员管理不在这个测试的范围里（放映厅的接线才是）。
vi.mock('./GroupChannelChat', () => ({
    GroupChannelChat: () => <div data-testid="group-chat-stub" />
}));
vi.mock('./GroupChannelMembers', () => ({
    GroupChannelBanDialog: () => null
}));
vi.mock('@/features/party/chat', () => ({
    ChannelChatPanel: () => <div data-testid="cinema-chat-panel" />
}));
vi.mock('@/features/party/channel/channelController', () => ({
    channelController: {}
}));
vi.mock('@/features/mini-bili/miniBiliRepository', () => repositoryMocks);
vi.mock('@/features/freegg-parse/freeggApiRepository', () => ({
    freeggPost: vi.fn(() => Promise.resolve(null))
}));
vi.mock('@/services/toastService', () => ({ toast: toastMocks }));
vi.mock('@/services/clipboardService', () => ({
    copyTextToClipboard: vi.fn(() => Promise.resolve(true))
}));

vi.mock('@/features/mini-bili/player/BiliPlayer', async () => {
    const { useImperativeHandle } = await import('react');
    function StubPlayer({ ref, src, itemUid }: BiliPlayerProps) {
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

import { cinemaOriginState } from '@/features/party/cinema/cinemaOrigin';
import { useRuntimeStore } from '@/state/runtimeStore';

import { useGroupChannelStore } from '../groupChannelStore';
import {
    clearGroupCinemaPlayers,
    getGroupCinemaPlayer
} from '../groupCinemaPlayerRegistry';
import { GroupCinemaPage } from './GroupCinemaPage';

function renderPage(origin?: string) {
    return render(
        <MemoryRouter
            initialEntries={[
                {
                    pathname: '/channel/group/grp_1/cinema',
                    state: cinemaOriginState(origin ?? '')
                }
            ]}
        >
            <Routes>
                <Route
                    path="/channel/group/:groupId/cinema"
                    element={<GroupCinemaPage />}
                />
                <Route
                    path="/channel/group/:groupId"
                    element={<div data-testid="group-channel-route" />}
                />
                <Route
                    path="/mini-bili"
                    element={<div data-testid="mini-bili-route" />}
                />
            </Routes>
        </MemoryRouter>
    );
}

function openChannel(
    queue: ReturnType<typeof fixtures.watchItem>[],
    currentUid: string | null
) {
    useGroupChannelStore
        .getState()
        .openActive(fixtures.GROUP_ID, fixtures.snapshot(queue, currentUid));
}

beforeEach(() => {
    useGroupChannelStore.setState({ active: null });
    clearGroupCinemaPlayers();
    useRuntimeStore.setState((state) => ({
        auth: { ...state.auth, currentUserId: fixtures.ME }
    }));
    for (const mock of Object.values(controllerMocks)) {
        mock.mockClear();
    }
    repositoryMocks.biliVideoDetail.mockReset();
    repositoryMocks.biliVideoDetail.mockResolvedValue({ cid: 9001 });
    repositoryMocks.biliPlayUrls.mockReset();
    repositoryMocks.biliPlayUrls.mockImplementation(
        async ({ bvid, cid }: { bvid: string; cid: number }) => ({
            durl: [{ url: `https://video.test/${bvid}-${cid}.mp4` }]
        })
    );
    repositoryMocks.biliSearch.mockReset();
    playerMocks.applyPlaybackState.mockReset();
    playerMocks.getPlaybackState.mockReset();
    playerMocks.getPlaybackState.mockImplementation((uid: string | null) => ({
        uid,
        bvid: uid ? `BV1${uid}` : '',
        cid: 9001,
        positionMs: 0,
        durationMs: 120_000,
        playing: false,
        status: 'ready'
    }));
    toastMocks.add.mockReset();
});

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

describe('GroupCinemaPage', () => {
    it('进入页面参加群组频道的放映厅，离开页面退出', async () => {
        openChannel([fixtures.watchItem('a')], 'a');
        const view = renderPage();

        await waitFor(() => {
            expect(controllerMocks.setStage).toHaveBeenCalledWith(
                fixtures.GROUP_ID,
                'watch'
            );
        });
        expect(screen.getByTestId('cinema-page')).toBeTruthy();
        expect(screen.getByTestId('cinema-title').textContent).toBe('视频 a');

        view.unmount();
        // 群组频道的控制器是按需加载的，退出请求在加载完成之后才发出去。
        await waitFor(() => {
            expect(controllerMocks.setStage).toHaveBeenCalledWith(
                fixtures.GROUP_ID,
                null
            );
        });
    });

    it('把播放器登记进群组频道自己的登记表，卸载时注销', async () => {
        openChannel([fixtures.watchItem('a')], 'a');
        const view = renderPage();

        expect(getGroupCinemaPlayer(fixtures.GROUP_ID)).toBeNull();
        await screen.findByTestId('bili-player-stub');
        const handle = getGroupCinemaPlayer(fixtures.GROUP_ID);
        expect(handle).not.toBeNull();
        expect(handle?.getState()).toMatchObject({ uid: 'a' });

        view.unmount();
        expect(getGroupCinemaPlayer(fixtures.GROUP_ID)).toBeNull();
    });

    it('清单操作走群组频道控制器', async () => {
        const user = userEvent.setup();
        openChannel([fixtures.watchItem('a'), fixtures.watchItem('b')], 'a');
        renderPage();
        await screen.findByTestId('bili-player-stub');

        await user.click(screen.getByTestId('cinema-queue-play-1'));
        expect(controllerMocks.playWatchItem).toHaveBeenCalledWith('b');

        await user.click(screen.getByTestId('cinema-queue-remove-0'));
        expect(controllerMocks.removeWatchItem).toHaveBeenCalledWith('a');

        await user.click(screen.getByTestId('cinema-queue-right-0'));
        expect(controllerMocks.moveWatchItem).toHaveBeenCalledWith('a', 'b');
    });

    it('频道没打开时先打开频道，再进入放映厅', async () => {
        renderPage();

        expect(screen.getByTestId('cinema-guide')).toBeTruthy();
        await waitFor(() => {
            expect(controllerMocks.open).toHaveBeenCalledWith(
                fixtures.GROUP_ID
            );
        });
        await screen.findByTestId('cinema-page');
        expect(controllerMocks.setStage).toHaveBeenCalledWith(
            fixtures.GROUP_ID,
            'watch'
        );
    });

    it('群组频道的放映厅没有邀请好友与复制邀请码', async () => {
        const user = userEvent.setup();
        openChannel([], null);
        renderPage();

        expect(screen.getByTestId('cinema-empty')).toBeTruthy();
        expect(screen.queryByTestId('cinema-invite-trigger')).toBeNull();

        await user.click(screen.getByTestId('cinema-more'));
        expect(screen.queryByTestId('cinema-more-copy-code')).toBeNull();
        expect(await screen.findByTestId('cinema-more-leave')).toBeTruthy();
    });

    it('点「离开放映厅」退出活动并回到群组频道页', async () => {
        const user = userEvent.setup();
        openChannel([], null);
        renderPage();

        await user.click(screen.getByTestId('cinema-more'));
        await user.click(await screen.findByTestId('cinema-more-leave'));

        expect(controllerMocks.setStage).toHaveBeenCalledWith(
            fixtures.GROUP_ID,
            null
        );
        expect(await screen.findByTestId('group-channel-route')).toBeTruthy();
    });

    it('顶栏的返回按钮：退出活动并回到群组频道页', async () => {
        const user = userEvent.setup();
        openChannel([], null);
        renderPage();

        await user.click(screen.getByTestId('cinema-back'));

        await waitFor(() => {
            expect(controllerMocks.setStage).toHaveBeenCalledWith(
                fixtures.GROUP_ID,
                null
            );
        });
        expect(await screen.findByTestId('group-channel-route')).toBeTruthy();
    });

    it('顶栏的返回按钮：记住来的页面时回到那儿', async () => {
        const user = userEvent.setup();
        openChannel([], null);
        renderPage('/mini-bili');

        await user.click(screen.getByTestId('cinema-back'));

        expect(await screen.findByTestId('mini-bili-route')).toBeTruthy();
    });
});
