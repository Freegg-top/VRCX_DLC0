// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';

import type {
    MutualGraphFetchStatus,
    MutualGraphSnapshotOutput
} from '../bindings';
import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { useMobileMutualFriendsStore } from '../state/mobileMutualFriendsStore';
import {
    applyMobileMutualGraphFetchStatus,
    cancelMobileMutualGraphFetch,
    loadMobileMutualFriendsSnapshot,
    refreshMobileMutualFriend,
    resetMobileMutualFriends,
    selectMobileMutualFriend,
    startMobileMutualGraphFetch
} from './mobileMutualFriendsController';

/**
 * 共同好友控制器：缓存快照按聚焦账号读、抓取 / 取消 / 单个好友刷新的命令口径、
 * 进度事件（含完成后重读快照）、失败与宿主不可用。
 */
const mocks = vi.hoisted(() => ({
    appMutualGraphSnapshotGet: vi.fn(),
    appMutualGraphFetchStart: vi.fn(),
    appMutualGraphFetchCancel: vi.fn(),
    appMutualGraphFriendRefresh: vi.fn(),
    subscribeRuntimeEvent: vi.fn()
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
    subscribeRuntimeEvent: (...args: unknown[]) =>
        mocks.subscribeRuntimeEvent(...args)
}));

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
        totalFriends: 3,
        processedFriends: 1,
        currentFriendId: 'usr_friend',
        fetchedFriends: 1,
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

function hydrateScope(accounts: MobileScopeAccount[], focusedUserId = '') {
    useMobileAccountScopeStore.getState().setSnapshot({
        multiAccountEnabled: true,
        accounts,
        order: accounts.map((account) => account.userId),
        identitiesById: {},
        rostersByOwner: {}
    });
    useMobileAccountScopeStore.getState().setFocusedUserId(focusedUserId);
}

describe('mobileMutualFriendsController', () => {
    beforeEach(() => {
        mocks.appMutualGraphSnapshotGet.mockReset();
        mocks.appMutualGraphFetchStart.mockReset();
        mocks.appMutualGraphFetchCancel.mockReset();
        mocks.appMutualGraphFriendRefresh.mockReset();
        mocks.subscribeRuntimeEvent
            .mockReset()
            .mockResolvedValue(() => undefined);
        window.__TAURI_INTERNALS__ = {};
        resetMobileMutualFriends();
        useRuntimeStore.setState((state) => ({
            auth: {
                ...state.auth,
                currentUserId: 'usr_self',
                currentUserEndpoint: 'https://api.vrchat.cloud/api/1'
            }
        }));
        hydrateScope([scopeAccount('usr_self', true)]);
    });

    it('单账号：按当前会话账号读缓存快照', async () => {
        mocks.appMutualGraphSnapshotGet.mockResolvedValue(
            snapshot({ friendIds: ['usr_friend'] })
        );

        await loadMobileMutualFriendsSnapshot();

        expect(mocks.appMutualGraphSnapshotGet).toHaveBeenCalledWith(
            'usr_self'
        );
        const state = useMobileMutualFriendsStore.getState();
        expect(state.status).toBe('ready');
        expect(state.snapshot?.friendIds).toEqual(['usr_friend']);
    });

    it('聚焦副号：快照 / 抓取 / 刷新都指向聚焦账号', async () => {
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other'
        );
        mocks.appMutualGraphSnapshotGet.mockResolvedValue(snapshot());
        mocks.appMutualGraphFetchStart.mockResolvedValue(
            fetchStatus({ ownerUserId: 'usr_other' })
        );
        mocks.appMutualGraphFriendRefresh.mockResolvedValue({
            status: 'refreshed'
        });

        await loadMobileMutualFriendsSnapshot();
        await startMobileMutualGraphFetch(['usr_a', 'usr_b']);
        await refreshMobileMutualFriend('usr_a');

        expect(mocks.appMutualGraphSnapshotGet).toHaveBeenCalledWith(
            'usr_other'
        );
        expect(mocks.appMutualGraphFetchStart).toHaveBeenCalledWith({
            ownerUserId: 'usr_other',
            endpoint: '',
            friendIds: ['usr_a', 'usr_b']
        });
        expect(mocks.appMutualGraphFriendRefresh).toHaveBeenCalledWith({
            ownerUserId: 'usr_other',
            friendId: 'usr_a'
        });
    });

    it('读快照失败：error 态 + 一行原始文案', async () => {
        mocks.appMutualGraphSnapshotGet.mockRejectedValue(new Error('boom'));

        await loadMobileMutualFriendsSnapshot();

        const state = useMobileMutualFriendsStore.getState();
        expect(state.status).toBe('error');
        expect(state.error).toBe('boom');
    });

    it('宿主不可用：落到 host-unavailable，不发命令', async () => {
        delete window.__TAURI_INTERNALS__;

        await loadMobileMutualFriendsSnapshot();

        expect(mocks.appMutualGraphSnapshotGet).not.toHaveBeenCalled();
        expect(useMobileMutualFriendsStore.getState().status).toBe(
            'host-unavailable'
        );
    });

    it('聚合态：不发任何命令', async () => {
        hydrateScope([
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);

        await loadMobileMutualFriendsSnapshot();
        await startMobileMutualGraphFetch(['usr_a']);
        await cancelMobileMutualGraphFetch();
        await refreshMobileMutualFriend('usr_a');

        expect(mocks.appMutualGraphSnapshotGet).not.toHaveBeenCalled();
        expect(mocks.appMutualGraphFetchStart).not.toHaveBeenCalled();
        expect(mocks.appMutualGraphFetchCancel).not.toHaveBeenCalled();
        expect(mocks.appMutualGraphFriendRefresh).not.toHaveBeenCalled();
    });

    it('开始抓取：先订阅进度事件，再按名册 id 起任务', async () => {
        mocks.appMutualGraphFetchStart.mockResolvedValue(fetchStatus());

        await startMobileMutualGraphFetch(['usr_a', 'usr_a', '  ', 'usr_b']);

        expect(mocks.subscribeRuntimeEvent).toHaveBeenCalledWith(
            'mutualGraphFetchStatus',
            expect.any(Function)
        );
        expect(mocks.appMutualGraphFetchStart).toHaveBeenCalledWith({
            ownerUserId: 'usr_self',
            endpoint: 'https://api.vrchat.cloud/api/1',
            friendIds: ['usr_a', 'usr_b']
        });
        expect(useMobileMutualFriendsStore.getState().fetchStatus?.status).toBe(
            'running'
        );
    });

    it('没有可抓的好友：不发命令，只给一行提示', async () => {
        await startMobileMutualGraphFetch([]);

        expect(mocks.appMutualGraphFetchStart).not.toHaveBeenCalled();
        expect(useMobileMutualFriendsStore.getState().actionErrorKind).toBe(
            'no-friends'
        );
    });

    it('抓取已在跑：重复开始直接忽略', async () => {
        mocks.appMutualGraphFetchStart.mockResolvedValue(fetchStatus());
        await startMobileMutualGraphFetch(['usr_a']);

        await startMobileMutualGraphFetch(['usr_a']);

        expect(mocks.appMutualGraphFetchStart).toHaveBeenCalledTimes(1);
    });

    it('抓取命令失败：失败种类 + 原始文案', async () => {
        mocks.appMutualGraphFetchStart.mockRejectedValue(new Error('nope'));

        await startMobileMutualGraphFetch(['usr_a']);

        const state = useMobileMutualFriendsStore.getState();
        expect(state.actionErrorKind).toBe('fetch');
        expect(state.actionError).toBe('nope');
    });

    it('取消：按聚焦账号取消并应用返回的进度', async () => {
        mocks.appMutualGraphFetchCancel.mockResolvedValue(
            fetchStatus({
                revision: 2,
                status: 'cancelling',
                cancelRequested: true
            })
        );

        await cancelMobileMutualGraphFetch();

        expect(mocks.appMutualGraphFetchCancel).toHaveBeenCalledWith({
            ownerUserId: 'usr_self'
        });
        expect(useMobileMutualFriendsStore.getState().fetchStatus?.status).toBe(
            'cancelling'
        );
    });

    it('取消失败：失败种类 + 原始文案', async () => {
        mocks.appMutualGraphFetchCancel.mockRejectedValue(new Error('denied'));

        await cancelMobileMutualGraphFetch();

        const state = useMobileMutualFriendsStore.getState();
        expect(state.actionErrorKind).toBe('cancel');
        expect(state.actionError).toBe('denied');
    });

    it('进度事件：旧状态丢弃，完成后重读缓存快照', async () => {
        mocks.appMutualGraphSnapshotGet.mockResolvedValue(snapshot());
        applyMobileMutualGraphFetchStatus(
            fetchStatus({ runId: 5, revision: 2, processedFriends: 2 })
        );
        applyMobileMutualGraphFetchStatus(
            fetchStatus({ runId: 5, revision: 1, processedFriends: 1 })
        );
        expect(
            useMobileMutualFriendsStore.getState().fetchStatus?.processedFriends
        ).toBe(2);

        applyMobileMutualGraphFetchStatus(
            fetchStatus({
                runId: 5,
                revision: 3,
                status: 'completed',
                processedFriends: 3
            })
        );

        await vi.waitFor(() =>
            expect(mocks.appMutualGraphSnapshotGet).toHaveBeenCalledWith(
                'usr_self'
            )
        );
        expect(useMobileMutualFriendsStore.getState().status).toBe('ready');
    });

    it('进度事件：失败时把后端的 lastError 交给界面', () => {
        applyMobileMutualGraphFetchStatus(
            fetchStatus({
                runId: 9,
                status: 'error',
                lastError: 'rate limited'
            })
        );

        const state = useMobileMutualFriendsStore.getState();
        expect(state.actionErrorKind).toBe('fetch');
        expect(state.actionError).toBe('rate limited');
    });

    it('进度事件：别的账号的抓取不写进本页', () => {
        applyMobileMutualGraphFetchStatus(
            fetchStatus({
                runId: 3,
                status: 'completed',
                ownerUserId: 'usr_other'
            })
        );

        expect(useMobileMutualFriendsStore.getState().fetchStatus).toBeNull();
    });

    it('单个好友刷新：成功后重读快照并给出结果提示', async () => {
        mocks.appMutualGraphFriendRefresh.mockResolvedValue({
            status: 'refreshed'
        });
        mocks.appMutualGraphSnapshotGet.mockResolvedValue(
            snapshot({
                links: [{ friendId: 'usr_a', mutualId: 'usr_b' }]
            })
        );

        await refreshMobileMutualFriend('usr_a');

        expect(mocks.appMutualGraphFriendRefresh).toHaveBeenCalledWith({
            ownerUserId: 'usr_self',
            friendId: 'usr_a'
        });
        expect(mocks.appMutualGraphSnapshotGet).toHaveBeenCalledWith(
            'usr_self'
        );
        const state = useMobileMutualFriendsStore.getState();
        expect(state.actionNote).toBe('refreshed');
        expect(state.actionNoteFriendId).toBe('usr_a');
        expect(state.refreshingFriendId).toBe('');
    });

    it('单个好友刷新：对方关闭展示时给出 optedOut 提示', async () => {
        mocks.appMutualGraphFriendRefresh.mockResolvedValue({
            status: 'optedOut'
        });
        mocks.appMutualGraphSnapshotGet.mockResolvedValue(snapshot());

        await refreshMobileMutualFriend('usr_a');

        expect(useMobileMutualFriendsStore.getState().actionNote).toBe(
            'optedOut'
        );
    });

    it('单个好友刷新失败：失败种类 + 原始文案，状态位复位', async () => {
        mocks.appMutualGraphFriendRefresh.mockRejectedValue(
            new Error('forbidden')
        );

        await refreshMobileMutualFriend('usr_a');

        const state = useMobileMutualFriendsStore.getState();
        expect(state.actionErrorKind).toBe('refresh');
        expect(state.actionError).toBe('forbidden');
        expect(state.refreshingFriendId).toBe('');
    });

    it('选中好友：切换时清掉上一个好友的动作提示', () => {
        useMobileMutualFriendsStore
            .getState()
            .setActionNote('refreshed', 'usr_a');
        selectMobileMutualFriend('usr_b');

        const state = useMobileMutualFriendsStore.getState();
        expect(state.selectedFriendId).toBe('usr_b');
        expect(state.actionNote).toBeNull();
    });
});
