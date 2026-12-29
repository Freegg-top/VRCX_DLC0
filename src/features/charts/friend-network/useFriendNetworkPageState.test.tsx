// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import friendNetworkRepository from '@/repositories/friendNetworkRepository';
import userProfileRepository from '@/repositories/userProfileRepository';
import {
    resetDLCXSettingsStoreForTests,
    useDLCXSettingsStore
} from '@/state/dlcxSettingsStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSecondaryFriendRosterStore } from '@/state/secondaryFriendRosterStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { resetFriendNetworkAnalysis } from './friendNetworkAnalysisEngine';
import {
    resetFriendNetworkPageSessionForTests,
    useFriendNetworkPageState
} from './useFriendNetworkPageState';

const mocks = vi.hoisted(() => ({
    loadCloudMutualFallback: vi.fn(),
    getIsolatedUserIds: vi.fn(),
    resetFriendNetworkAnalysis: vi.fn()
}));

vi.mock('@/repositories/friendNetworkRepository', () => ({
    default: {
        getMetUsers: vi.fn().mockResolvedValue([]),
        getAnalysis: vi.fn().mockResolvedValue([]),
        saveAnalysis: vi.fn().mockResolvedValue(undefined)
    }
}));

vi.mock('@/repositories/userProfileRepository', () => ({
    default: {
        getAllMutualFriends: vi
            .fn()
            .mockResolvedValue({ rows: [], persisted: false })
    }
}));

// 引擎只包一层探针：页面自己调用的 reset 才计数，引擎内部的调用不计数。
vi.mock('./friendNetworkAnalysisEngine', async (importOriginal) => {
    const actual =
        await importOriginal<typeof import('./friendNetworkAnalysisEngine')>();
    return {
        ...actual,
        resetFriendNetworkAnalysis: () => {
            mocks.resetFriendNetworkAnalysis();
            actual.resetFriendNetworkAnalysis();
        }
    };
});

vi.mock('@/services/dialogService', () => ({ openUserDialog: vi.fn() }));

// 云端回退：判定/开关逻辑用真实实现，只把网络请求换成探针。
vi.mock('@/services/dlcxMutualFallback', async (importOriginal) => {
    const actual =
        await importOriginal<typeof import('@/services/dlcxMutualFallback')>();
    return {
        ...actual,
        loadCloudMutualFallback: mocks.loadCloudMutualFallback
    };
});

vi.mock('@/services/dlcxUserCardData', async (importOriginal) => {
    const actual =
        await importOriginal<typeof import('@/services/dlcxUserCardData')>();
    return {
        ...actual,
        getIsolatedUserIds: mocks.getIsolatedUserIds
    };
});

vi.mock('@/services/entityMediaService', () => ({
    userImage: (user: { iconUrl?: string } | null | undefined) =>
        user?.iconUrl || ''
}));

vi.mock('@/state/modalStore', () => ({
    useModalStore: <T,>(selector: (state: { confirm: unknown }) => T) =>
        selector({ confirm: vi.fn() })
}));

vi.mock('@/state/preferencesStore', () => ({
    usePreferencesStore: <T,>(
        selector: (state: { tablePageSizes: number[] }) => T
    ) => selector({ tablePageSizes: [10, 50, 100] })
}));

const SELECTED_FRIEND_ID = 'usr_active_friend';

const metUsers = [
    {
        userId: 'usr_met_a',
        displayName: 'Met A',
        joinCount: 3,
        lastSeen: '2026-01-01T00:00:00Z'
    },
    {
        userId: 'usr_private',
        displayName: 'Private Target',
        joinCount: 1,
        lastSeen: '2026-01-02T00:00:00Z'
    }
];

const analysisRows = [
    {
        userId: 'usr_met_a',
        friendIds: [SELECTED_FRIEND_ID],
        lastFetchedAt: new Date().toISOString(),
        optedOut: false
    },
    {
        // 旧版把官方 403 的目标永久写成 optedOut；现在读回 unavailable。
        userId: 'usr_private',
        friendIds: [],
        lastFetchedAt: new Date().toISOString(),
        optedOut: true
    }
];

function seedActiveRoster() {
    useFriendRosterStore.setState({
        currentUserId: 'usr_self',
        loadStatus: 'ready',
        friendsById: {
            usr_active_friend: {
                id: 'usr_active_friend',
                displayName: 'Active Friend'
            }
        } as never
    });
}

describe('useFriendNetworkPageState friend picker', () => {
    beforeEach(() => {
        resetFriendNetworkPageSessionForTests();
        resetFriendNetworkAnalysis();
        resetOwnerScopeStores();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        useFriendRosterStore.getState().resetRoster();
        seedActiveRoster();
    });

    afterEach(() => {
        cleanup();
        resetFriendNetworkPageSessionForTests();
        resetFriendNetworkAnalysis();
        resetOwnerScopeStores();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        useFriendRosterStore.getState().resetRoster();
    });

    it('lists the active account friends without a focus', () => {
        const { result } = renderHook(useFriendNetworkPageState);

        expect(
            result.current.friendOptions.map((option) => option.label)
        ).toEqual(['Active Friend']);
    });

    it('lists the focused account friends, not the active ones', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    {
                        userId: 'usr_focused_friend',
                        displayName: 'Focused Friend'
                    }
                ]
            }
        ]);

        const { result } = renderHook(useFriendNetworkPageState);

        // 聚焦副号后筛选框必须是副号自己的好友（旧的实现会列出活跃账号的好友）。
        expect(
            result.current.friendOptions.map((option) => option.label)
        ).toEqual(['Focused Friend']);
        expect(result.current.ownerScopeKind).toBe('focused');
    });
});

describe('useFriendNetworkPageState cloud predictions', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetFriendNetworkPageSessionForTests();
        resetFriendNetworkAnalysis();
        resetOwnerScopeStores();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        useFriendRosterStore.getState().resetRoster();
        seedActiveRoster();
        resetDLCXSettingsStoreForTests();
        useDLCXSettingsStore.setState({
            licenseKey: 'license-key',
            licenseStatus: 'ok',
            enableTrace: true,
            status: 'ready'
        });
        vi.mocked(friendNetworkRepository.getMetUsers).mockResolvedValue(
            metUsers
        );
        vi.mocked(friendNetworkRepository.getAnalysis).mockResolvedValue(
            analysisRows
        );
        mocks.getIsolatedUserIds.mockResolvedValue(new Set<string>());
        mocks.loadCloudMutualFallback.mockResolvedValue({
            state: 'ready',
            rows: [
                {
                    id: 'usr_private',
                    displayName: 'Private Target',
                    iconUrl: '',
                    coSeenCount: 4,
                    lastSeen: '2026-02-01T00:00:00Z'
                },
                {
                    // 选中的好友本人不能出现在云端预测里。
                    id: SELECTED_FRIEND_ID,
                    displayName: 'Active Friend',
                    iconUrl: '',
                    coSeenCount: 99,
                    lastSeen: '2026-02-02T00:00:00Z'
                }
            ]
        });
    });

    afterEach(() => {
        cleanup();
        resetFriendNetworkPageSessionForTests();
        resetFriendNetworkAnalysis();
        resetOwnerScopeStores();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        useFriendRosterStore.getState().resetRoster();
        resetDLCXSettingsStoreForTests();
    });

    async function loadAndSelect() {
        const hook = renderHook(useFriendNetworkPageState);
        await act(async () => {
            await hook.result.current.actions.loadMetUsers();
        });
        await act(async () => {
            hook.result.current.actions.selectFriend(SELECTED_FRIEND_ID);
        });
        // 云端请求在 effect 里发出，等一拍让 promise 落定。
        await act(async () => {});
        return hook;
    }

    it('merges cloud-predicted rows into the query result with their source', async () => {
        const { result } = await loadAndSelect();

        expect(mocks.loadCloudMutualFallback).toHaveBeenCalledWith(
            SELECTED_FRIEND_ID,
            { limit: 200 }
        );
        expect(result.current.pagedResult).toEqual([
            expect.objectContaining({
                userId: 'usr_met_a',
                source: 'official'
            }),
            expect.objectContaining({
                userId: 'usr_private',
                source: 'cloud',
                cloudPrediction: { count: 4, lastSeen: '2026-02-01T00:00:00Z' }
            })
        ]);
        expect(result.current.cloud).toMatchObject({
            officialCount: 1,
            predictionCount: 1
        });
    });

    it('keeps official 403 targets out of the official rows but lets the cloud fill them in', async () => {
        const { result } = await loadAndSelect();

        const officialIds = result.current.pagedResult
            .filter((row) => row.source === 'official')
            .map((row) => row.userId);
        expect(officialIds).toEqual(['usr_met_a']);
        // usr_private 的官方反查是 403（unavailable），只有云端关系能把它补回来。
        expect(
            result.current.pagedResult.some(
                (row) => row.userId === 'usr_private' && row.source === 'cloud'
            )
        ).toBe(true);
    });

    it('makes no cloud request without a configured license key', async () => {
        useDLCXSettingsStore.setState({ licenseKey: '' });

        const { result } = await loadAndSelect();

        expect(mocks.loadCloudMutualFallback).not.toHaveBeenCalled();
        expect(result.current.pagedResult.map((row) => row.userId)).toEqual([
            'usr_met_a'
        ]);
        expect(result.current.cloud.predictionCount).toBe(0);
    });

    it('shows no cloud rows when the isolation list is unknown', async () => {
        mocks.getIsolatedUserIds.mockResolvedValue(null);

        const { result } = await loadAndSelect();

        expect(result.current.cloud.unavailable).toBe(true);
        expect(result.current.pagedResult.map((row) => row.userId)).toEqual([
            'usr_met_a'
        ]);
    });
});

describe('useFriendNetworkPageState scope restore', () => {
    const initialAuth = useRuntimeStore.getState().auth;
    const manyMetUsers = Array.from({ length: 60 }, (_, index) => ({
        userId: `usr_many_${index}`,
        displayName: `Many ${index}`,
        joinCount: 1,
        lastSeen: '2026-01-01T00:00:00Z'
    }));

    beforeEach(() => {
        vi.clearAllMocks();
        resetFriendNetworkPageSessionForTests();
        resetFriendNetworkAnalysis();
        resetOwnerScopeStores();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        useFriendRosterStore.getState().resetRoster();
        seedActiveRoster();
        resetDLCXSettingsStoreForTests();
        useRuntimeStore.setState({
            auth: { ...initialAuth, currentUserId: 'usr_self' }
        });
        vi.mocked(friendNetworkRepository.getMetUsers).mockResolvedValue(
            metUsers
        );
        vi.mocked(friendNetworkRepository.getAnalysis).mockResolvedValue([]);
        // 反查挂起：循环停在第一个人身上，running 一直为 true。
        vi.mocked(userProfileRepository.getAllMutualFriends).mockImplementation(
            () => new Promise(() => {})
        );
    });

    afterEach(() => {
        cleanup();
        resetFriendNetworkPageSessionForTests();
        resetFriendNetworkAnalysis();
        resetOwnerScopeStores();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        useFriendRosterStore.getState().resetRoster();
        resetDLCXSettingsStoreForTests();
        useRuntimeStore.setState({ auth: initialAuth });
        vi.mocked(userProfileRepository.getAllMutualFriends).mockResolvedValue({
            rows: [],
            persisted: false
        });
    });

    async function loadAndSelect() {
        const hook = renderHook(useFriendNetworkPageState);
        await act(async () => {
            await hook.result.current.actions.loadMetUsers();
        });
        await act(async () => {
            hook.result.current.actions.selectFriend(SELECTED_FRIEND_ID);
        });
        await act(async () => {});
        return hook;
    }

    it('restores the pool, loaded flag and selected friend and keeps the analysis running', async () => {
        const first = await loadAndSelect();

        expect(first.result.current.metLoaded).toBe(true);
        expect(
            first.result.current.pool.map((user) => user.userId).sort()
        ).toEqual(['usr_met_a', 'usr_private']);
        expect(first.result.current.analysis.running).toBe(true);

        first.unmount();
        mocks.resetFriendNetworkAnalysis.mockClear();

        const second = renderHook(useFriendNetworkPageState);

        expect(second.result.current.metLoaded).toBe(true);
        expect(
            second.result.current.pool.map((user) => user.userId).sort()
        ).toEqual(['usr_met_a', 'usr_private']);
        expect(second.result.current.selectedFriendId).toBe(SELECTED_FRIEND_ID);
        // 同一账号 + 范围回来：不重置引擎，反查继续跑，也不重新拉池子。
        expect(mocks.resetFriendNetworkAnalysis).not.toHaveBeenCalled();
        expect(second.result.current.analysis.running).toBe(true);
        expect(
            vi.mocked(friendNetworkRepository.getMetUsers)
        ).toHaveBeenCalledTimes(1);
        // 已经分析过 / 已入队的人不再发请求。
        expect(
            vi.mocked(userProfileRepository.getAllMutualFriends)
        ).toHaveBeenCalledTimes(1);
    });

    it('restores the page number for the same scope', async () => {
        vi.mocked(friendNetworkRepository.getMetUsers).mockResolvedValue(
            manyMetUsers
        );
        vi.mocked(friendNetworkRepository.getAnalysis).mockResolvedValue(
            manyMetUsers.map((user) => ({
                userId: user.userId,
                friendIds: [SELECTED_FRIEND_ID],
                lastFetchedAt: new Date().toISOString(),
                optedOut: false
            }))
        );

        const first = await loadAndSelect();
        expect(first.result.current.page.total).toBe(2);
        await act(async () => {
            first.result.current.actions.setPageNum(2);
        });
        expect(first.result.current.page.num).toBe(2);

        first.unmount();

        const second = renderHook(useFriendNetworkPageState);

        expect(second.result.current.page.num).toBe(2);
        expect(second.result.current.pagedResult).toHaveLength(10);
    });

    it('clears everything when the account changed while the page was closed', async () => {
        const first = await loadAndSelect();
        first.unmount();

        useRuntimeStore.setState({
            auth: { ...initialAuth, currentUserId: 'usr_other' }
        });
        mocks.resetFriendNetworkAnalysis.mockClear();

        const second = renderHook(useFriendNetworkPageState);

        expect(second.result.current.metLoaded).toBe(false);
        expect(second.result.current.pool).toEqual([]);
        expect(second.result.current.selectedFriendId).toBe('');
        expect(mocks.resetFriendNetworkAnalysis).toHaveBeenCalled();
    });

    it('clears everything when the data scope changed while the page was closed', async () => {
        const first = await loadAndSelect();
        first.unmount();

        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        mocks.resetFriendNetworkAnalysis.mockClear();

        const second = renderHook(useFriendNetworkPageState);

        expect(second.result.current.metLoaded).toBe(false);
        expect(second.result.current.pool).toEqual([]);
        expect(second.result.current.selectedFriendId).toBe('');
        expect(mocks.resetFriendNetworkAnalysis).toHaveBeenCalled();
    });
});
