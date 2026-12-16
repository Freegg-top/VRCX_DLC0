// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSecondaryFriendRosterStore } from '@/state/secondaryFriendRosterStore';

import type {
    AccountFriendEntry,
    MutualGraphFetchStatus,
    MutualGraphSnapshotOutput
} from '../bindings';
import { resetMobileMutualFriends } from '../runtime/mobileMutualFriendsController';
import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { MutualFriendsPage } from './MutualFriendsPage';

/**
 * 共同好友页（列表版）：缓存快照 → 选好友 → 共同好友列表 + 数量；
 * 抓取中进度与取消；单个好友刷新；空态 / 失败态 / 宿主不可用 / 聚焦账号口径。
 */
const mocks = vi.hoisted(() => ({
    appMutualGraphSnapshotGet: vi.fn(),
    appMutualGraphFetchStart: vi.fn(),
    appMutualGraphFetchCancel: vi.fn(),
    appMutualGraphFriendRefresh: vi.fn()
}));

vi.mock('../bindings', () => ({
    commands: {
        appMutualGraphSnapshotGet: (...args: unknown[]) =>
            mocks.appMutualGraphSnapshotGet(...args),
        appMutualGraphFetchStart: (...args: unknown[]) =>
            mocks.appMutualGraphFetchStart(...args),
        appMutualGraphFetchCancel: (...args: unknown[]) =>
            mocks.appMutualGraphFetchCancel(...args),
        appMutualGraphFriendRefresh: (...args: unknown[]) =>
            mocks.appMutualGraphFriendRefresh(...args)
    }
}));

vi.mock('@/services/runtime-event-bridge/subscription', () => ({
    subscribeRuntimeEvent: () => Promise.resolve(() => undefined)
}));

function scopeAccount(userId: string, isCurrent: boolean): MobileScopeAccount {
    return {
        userId,
        displayName: userId,
        username: userId,
        iconUrl: '',
        isCurrent,
        presenceState: 'offline',
        presenceStatusDescription: '',
        presenceLocation: '',
        friendCount: null,
        feedCount: null,
        unreadNotificationCount: null,
        syncStatus: null,
        syncMode: null
    };
}

function hydrateScope(
    accounts: MobileScopeAccount[],
    focusedUserId = '',
    rostersByOwner: Record<
        string,
        { rowsById: Record<string, AccountFriendEntry> }
    > = {}
) {
    useMobileAccountScopeStore.getState().setSnapshot({
        multiAccountEnabled: true,
        accounts,
        order: accounts.map((account) => account.userId),
        identitiesById: {},
        rostersByOwner
    });
    useMobileAccountScopeStore.getState().setFocusedUserId(focusedUserId);
}

function snapshot(
    overrides: Partial<MutualGraphSnapshotOutput> = {}
): MutualGraphSnapshotOutput {
    return { friendIds: [], links: [], meta: [], ...overrides };
}

function fetchStatus(
    overrides: Partial<MutualGraphFetchStatus> = {}
): MutualGraphFetchStatus {
    return {
        runId: 1,
        revision: 1,
        status: 'running',
        ownerUserId: 'usr_self',
        totalFriends: 4,
        processedFriends: 2,
        currentFriendId: 'usr_friend',
        fetchedFriends: 2,
        optedOutFriends: 0,
        failedFriends: 0,
        cancelRequested: false,
        startedAt: '2026-12-13T00:00:00.000Z',
        updatedAt: '2026-12-13T00:00:00.000Z',
        finishedAt: null,
        lastError: null,
        ...overrides
    };
}

function selectFriend(name: string) {
    fireEvent.click(
        screen.getByRole('button', { name: 'mutualfriends.select_friend' })
    );
    fireEvent.click(screen.getByRole('button', { name: new RegExp(name) }));
}

function renderPage() {
    return render(
        <MemoryRouter>
            <MutualFriendsPage />
        </MemoryRouter>
    );
}

describe('MutualFriendsPage', () => {
    beforeEach(() => {
        mocks.appMutualGraphSnapshotGet
            .mockReset()
            .mockResolvedValue(snapshot());
        mocks.appMutualGraphFetchStart.mockReset();
        mocks.appMutualGraphFetchCancel.mockReset();
        mocks.appMutualGraphFriendRefresh.mockReset();
        window.__TAURI_INTERNALS__ = {};
        resetMobileMutualFriends();
        useFriendRosterStore.getState().resetRoster();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_self' }
        }));
        hydrateScope([scopeAccount('usr_self', true)]);
        useFriendRosterStore.getState().setRosterSnapshot({
            currentUserId: 'usr_self',
            friendsById: {
                usr_friend: {
                    id: 'usr_friend',
                    displayName: 'Alpha',
                    username: 'alpha',
                    status: 'active',
                    statusDescription: '',
                    iconUrl: ''
                },
                usr_mutual: {
                    id: 'usr_mutual',
                    displayName: 'Mutual One',
                    username: 'mutual',
                    status: 'active',
                    statusDescription: '',
                    iconUrl: ''
                }
            },
            presenceById: {},
            generation: 1
        });
    });

    afterEach(() => {
        cleanup();
    });

    it('首屏读取缓存快照；没有选中好友时只给提示', async () => {
        renderPage();

        await waitFor(() =>
            expect(mocks.appMutualGraphSnapshotGet).toHaveBeenCalledWith(
                'usr_self'
            )
        );
        expect(screen.getByText('mutualfriends.select_hint')).toBeTruthy();
    });

    it('选中好友后显示共同好友列表与数量', async () => {
        mocks.appMutualGraphSnapshotGet.mockResolvedValue(
            snapshot({
                friendIds: ['usr_friend'],
                links: [
                    { friendId: 'usr_friend', mutualId: 'usr_mutual' },
                    { friendId: 'usr_friend', mutualId: 'usr_stranger' }
                ],
                meta: [
                    {
                        friendId: 'usr_friend',
                        lastFetchedAt: '2026-12-10T00:00:00.000Z',
                        optedOut: false,
                        totalCount: 2
                    }
                ]
            })
        );

        renderPage();
        await screen.findByText('mutualfriends.select_hint');
        selectFriend('Alpha');

        expect(await screen.findByText('Mutual One')).toBeTruthy();
        // 名册里没有的人回退 id。
        expect(screen.getByText('usr_stranger')).toBeTruthy();
        expect(screen.getByText('mutualfriends.mutual_count')).toBeTruthy();
        expect(screen.getByText('mutualfriends.last_fetched')).toBeTruthy();
        // 行可以点进已有的好友资料页。
        expect(
            screen
                .getByRole('link', { name: /Mutual One/ })
                .getAttribute('href')
        ).toBe('/friend/usr_mutual');
    });

    it('没有共同好友时落到空态', async () => {
        mocks.appMutualGraphSnapshotGet.mockResolvedValue(
            snapshot({ friendIds: ['usr_friend'] })
        );

        renderPage();
        await screen.findByText('mutualfriends.select_hint');
        selectFriend('Alpha');

        expect(await screen.findByText('mutualfriends.empty')).toBeTruthy();
        expect(screen.getByText('mutualfriends.never_fetched')).toBeTruthy();
    });

    it('读快照失败：本地化文案 + 可展开的原始详情 + 重试', async () => {
        mocks.appMutualGraphSnapshotGet.mockRejectedValue(new Error('boom'));

        renderPage();

        expect(await screen.findByText('mutualfriends.error')).toBeTruthy();
        expect(screen.queryByText('boom')).toBeNull();

        fireEvent.click(
            screen.getByRole('button', { name: /mutualfriends\.error/ })
        );
        expect(screen.getByText('boom')).toBeTruthy();

        mocks.appMutualGraphSnapshotGet.mockResolvedValue(snapshot());
        fireEvent.click(screen.getByRole('button', { name: 'common.retry' }));
        await waitFor(() =>
            expect(screen.getByText('mutualfriends.select_hint')).toBeTruthy()
        );
    });

    it('开始抓取：按当前视角账号的名册起任务，并显示进度', async () => {
        mocks.appMutualGraphFetchStart.mockResolvedValue(fetchStatus());

        renderPage();
        await screen.findByText('mutualfriends.select_hint');
        fireEvent.click(
            screen.getByRole('button', { name: 'mutualfriends.fetch_start' })
        );

        await waitFor(() =>
            expect(mocks.appMutualGraphFetchStart).toHaveBeenCalledWith({
                ownerUserId: 'usr_self',
                endpoint: '',
                friendIds: ['usr_friend', 'usr_mutual']
            })
        );
        expect(
            await screen.findByText('mutualfriends.fetch_running')
        ).toBeTruthy();
        expect(screen.getByText('mutualfriends.fetch_counts')).toBeTruthy();
    });

    it('抓取中：取消按钮按聚焦账号取消', async () => {
        mocks.appMutualGraphFetchStart.mockResolvedValue(fetchStatus());
        mocks.appMutualGraphFetchCancel.mockResolvedValue(
            fetchStatus({ revision: 2, status: 'cancelling' })
        );

        renderPage();
        await screen.findByText('mutualfriends.select_hint');
        fireEvent.click(
            screen.getByRole('button', { name: 'mutualfriends.fetch_start' })
        );
        const cancel = await screen.findByRole('button', {
            name: 'mutualfriends.fetch_cancel'
        });
        fireEvent.click(cancel);

        await waitFor(() =>
            expect(mocks.appMutualGraphFetchCancel).toHaveBeenCalledWith({
                ownerUserId: 'usr_self'
            })
        );
        // 取消按钮换成「正在取消」并禁用，进度行同步。
        const cancellingButton = await screen.findByRole('button', {
            name: 'mutualfriends.fetch_cancelling'
        });
        expect(cancellingButton.hasAttribute('disabled')).toBe(true);
        expect(
            screen.getAllByText('mutualfriends.fetch_cancelling').length
        ).toBeGreaterThan(0);
    });

    it('抓取命令失败：失败文案 + 可展开原始详情', async () => {
        mocks.appMutualGraphFetchStart.mockRejectedValue(new Error('nope'));

        renderPage();
        await screen.findByText('mutualfriends.select_hint');
        fireEvent.click(
            screen.getByRole('button', { name: 'mutualfriends.fetch_start' })
        );

        expect(
            await screen.findByText('mutualfriends.fetch_error')
        ).toBeTruthy();
        fireEvent.click(
            screen.getByRole('button', { name: /mutualfriends\.fetch_error/ })
        );
        expect(screen.getByText('nope')).toBeTruthy();
    });

    it('刷新某个好友：按聚焦账号刷新并给出结果提示', async () => {
        mocks.appMutualGraphSnapshotGet.mockResolvedValue(
            snapshot({ friendIds: ['usr_friend'] })
        );
        mocks.appMutualGraphFriendRefresh.mockResolvedValue({
            status: 'refreshed'
        });

        renderPage();
        await screen.findByText('mutualfriends.select_hint');
        selectFriend('Alpha');
        await screen.findByText('mutualfriends.empty');

        fireEvent.click(
            screen.getByRole('button', {
                name: /mutualfriends\.refresh_friend/
            })
        );

        await waitFor(() =>
            expect(mocks.appMutualGraphFriendRefresh).toHaveBeenCalledWith({
                ownerUserId: 'usr_self',
                friendId: 'usr_friend'
            })
        );
        expect(await screen.findByText('mutualfriends.refreshed')).toBeTruthy();
    });

    it('聚焦副号：按聚焦账号读快照、只列它的好友', async () => {
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other',
            {
                usr_other: {
                    rowsById: {
                        usr_friend2: {
                            userId: 'usr_friend2',
                            displayName: 'Other Friend',
                            avatarUrl: '',
                            friendNumber: 0
                        }
                    }
                }
            }
        );
        mocks.appMutualGraphSnapshotGet.mockResolvedValue(
            snapshot({
                links: [{ friendId: 'usr_friend2', mutualId: 'usr_friend2_m' }],
                meta: [
                    {
                        friendId: 'usr_friend2',
                        lastFetchedAt: '2026-12-10T00:00:00.000Z',
                        optedOut: false,
                        totalCount: 1
                    }
                ]
            })
        );

        renderPage();

        await waitFor(() =>
            expect(mocks.appMutualGraphSnapshotGet).toHaveBeenCalledWith(
                'usr_other'
            )
        );
        fireEvent.click(
            screen.getByRole('button', { name: 'mutualfriends.select_friend' })
        );
        expect(screen.queryByText('Alpha')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: /Other Friend/ }));

        expect(await screen.findByText('usr_friend2_m')).toBeTruthy();
    });

    it('宿主不可用：显示未连接宿主，不发命令', async () => {
        delete window.__TAURI_INTERNALS__;

        renderPage();

        expect(
            await screen.findByText('mutualfriends.host_unavailable')
        ).toBeTruthy();
        expect(mocks.appMutualGraphSnapshotGet).not.toHaveBeenCalled();
    });
});
