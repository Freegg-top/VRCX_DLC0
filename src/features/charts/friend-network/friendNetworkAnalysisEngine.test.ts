import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    getAnalysis: vi.fn(),
    saveAnalysis: vi.fn(),
    getAllMutualFriends: vi.fn(),
    runtimeState: {
        auth: {
            currentUserId: 'usr_self' as string | null,
            currentUserEndpoint: 'https://api.vrchat.cloud/api/1'
        }
    }
}));

vi.mock('@/repositories/friendNetworkRepository', () => ({
    default: {
        getAnalysis: mocks.getAnalysis,
        saveAnalysis: mocks.saveAnalysis
    }
}));

vi.mock('@/repositories/userProfileRepository', () => ({
    default: {
        getAllMutualFriends: mocks.getAllMutualFriends
    }
}));

vi.mock('@/state/runtimeStore', () => ({
    useRuntimeStore: {
        getState: () => mocks.runtimeState
    }
}));

import {
    ensurePersistedLoaded,
    forceRefreshFriendNetworkAnalysis,
    getFriendNetworkAnalysisResults,
    resetFriendNetworkAnalysis,
    seedPersistedResults,
    startFriendNetworkAnalysis,
    useFriendNetworkAnalysisStore
} from './friendNetworkAnalysisEngine';

async function flushLoop() {
    // 反查按 1 人/秒节流：逐秒推进假定时器直到循环结束。
    for (let step = 0; step < 10; step += 1) {
        await vi.advanceTimersByTimeAsync(1000);
        if (!useFriendNetworkAnalysisStore.getState().running) {
            break;
        }
    }
    expect(useFriendNetworkAnalysisStore.getState().running).toBe(false);
}

describe('friend network analysis engine', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.clearAllMocks();
        mocks.runtimeState.auth.currentUserId = 'usr_self';
        mocks.getAnalysis.mockResolvedValue([]);
        mocks.saveAnalysis.mockResolvedValue(undefined);
        mocks.getAllMutualFriends.mockResolvedValue({
            rows: [],
            persisted: false
        });
        resetFriendNetworkAnalysis();
    });

    afterEach(() => {
        resetFriendNetworkAnalysis();
        vi.useRealTimers();
    });

    it('looks up every queued player and persists each result', async () => {
        mocks.getAllMutualFriends.mockImplementation(
            ({ userId }: { userId: string }) =>
                Promise.resolve({
                    rows:
                        userId === 'usr_met_a'
                            ? [{ id: 'usr_friend_1' }, { id: 'usr_friend_2' }]
                            : [],
                    persisted: false
                })
        );

        await startFriendNetworkAnalysis(['usr_met_a', 'usr_met_b']);
        await flushLoop();

        const results = getFriendNetworkAnalysisResults();
        expect(results.get('usr_met_a')).toEqual({
            state: 'some',
            friendIds: new Set(['usr_friend_1', 'usr_friend_2'])
        });
        expect(results.get('usr_met_b')?.state).toBe('none');
        expect(mocks.saveAnalysis).toHaveBeenCalledWith({
            userId: 'usr_met_a',
            friendIds: ['usr_friend_1', 'usr_friend_2'],
            optedOut: false
        });
        expect(mocks.saveAnalysis).toHaveBeenCalledWith({
            userId: 'usr_met_b',
            friendIds: [],
            optedOut: false
        });
        expect(useFriendNetworkAnalysisStore.getState()).toMatchObject({
            done: 2,
            total: 2,
            running: false
        });
    });

    it('records hidden mutual lists as unavailable and persists a short-lived opt-out', async () => {
        mocks.getAllMutualFriends.mockRejectedValue(
            new Error(
                'VRChat mutual friends request is unavailable (403 or 404).'
            )
        );

        await startFriendNetworkAnalysis(['usr_private']);
        await flushLoop();

        // 403/404 = 对方未公开 / 接口不可用：记成 unavailable（不是「确实没有」），
        // 并按 optedOut 短期落库 —— 24 小时内不重复反查，过期后重新排队。
        expect(getFriendNetworkAnalysisResults().get('usr_private')).toEqual({
            state: 'unavailable',
            friendIds: new Set()
        });
        expect(mocks.saveAnalysis).toHaveBeenCalledWith({
            userId: 'usr_private',
            friendIds: [],
            optedOut: true
        });
    });

    it('keeps a fresh opt-out out of the queue and reads it back as unavailable', async () => {
        mocks.getAnalysis.mockResolvedValue([
            {
                userId: 'usr_private',
                friendIds: [],
                lastFetchedAt: new Date(
                    Date.now() - 60 * 60 * 1000
                ).toISOString(),
                optedOut: true
            }
        ]);

        await ensurePersistedLoaded();
        seedPersistedResults(['usr_private']);
        await startFriendNetworkAnalysis(['usr_private']);
        await flushLoop();

        // 24 小时内的 optedOut 行：读回 unavailable，不重新入队反查。
        expect(getFriendNetworkAnalysisResults().get('usr_private')).toEqual({
            state: 'unavailable',
            friendIds: new Set()
        });
        expect(mocks.getAllMutualFriends).not.toHaveBeenCalled();
    });

    it('re-queues an opt-out older than 24 hours', async () => {
        mocks.getAnalysis.mockResolvedValue([
            {
                userId: 'usr_private',
                friendIds: [],
                lastFetchedAt: new Date(
                    Date.now() - 25 * 60 * 60 * 1000
                ).toISOString(),
                optedOut: true
            }
        ]);

        await ensurePersistedLoaded();
        seedPersistedResults(['usr_private']);
        await startFriendNetworkAnalysis(['usr_private']);
        await flushLoop();

        // 超过 24 小时的 403/404 目标必须重新反查（对方可能已经公开好友列表）。
        expect(mocks.getAllMutualFriends).toHaveBeenCalledWith({
            userId: 'usr_private'
        });
    });

    it('keeps the 14-day freshness for regular results', async () => {
        mocks.getAnalysis.mockResolvedValue([
            {
                userId: 'usr_met_13d',
                friendIds: ['usr_friend_1'],
                lastFetchedAt: new Date(
                    Date.now() - 13 * 24 * 60 * 60 * 1000
                ).toISOString(),
                optedOut: false
            },
            {
                userId: 'usr_met_15d',
                friendIds: [],
                lastFetchedAt: new Date(
                    Date.now() - 15 * 24 * 60 * 60 * 1000
                ).toISOString(),
                optedOut: false
            }
        ]);

        await ensurePersistedLoaded();
        seedPersistedResults(['usr_met_13d', 'usr_met_15d']);
        await startFriendNetworkAnalysis(['usr_met_13d', 'usr_met_15d']);
        await flushLoop();

        expect(getFriendNetworkAnalysisResults().get('usr_met_13d')).toEqual({
            state: 'some',
            friendIds: new Set(['usr_friend_1'])
        });
        // 14 天保鲜期不变：只有过期的那条重新反查。
        expect(mocks.getAllMutualFriends).toHaveBeenCalledTimes(1);
        expect(mocks.getAllMutualFriends).toHaveBeenCalledWith({
            userId: 'usr_met_15d'
        });
    });

    it('reads legacy opted-out rows back as unavailable, not as a final answer', async () => {
        mocks.getAnalysis.mockResolvedValue([
            {
                userId: 'usr_legacy_private',
                friendIds: [],
                lastFetchedAt: new Date().toISOString(),
                optedOut: true
            }
        ]);

        await ensurePersistedLoaded();
        seedPersistedResults(['usr_legacy_private']);

        expect(
            getFriendNetworkAnalysisResults().get('usr_legacy_private')
        ).toEqual({
            state: 'unavailable',
            friendIds: new Set()
        });
    });

    it('leaves transient failures unanalyzed so a later run retries', async () => {
        mocks.getAllMutualFriends.mockRejectedValue(new Error('network down'));

        await startFriendNetworkAnalysis(['usr_met_a']);
        await flushLoop();

        expect(getFriendNetworkAnalysisResults().has('usr_met_a')).toBe(false);
        expect(mocks.saveAnalysis).not.toHaveBeenCalled();
    });

    it('seeds fresh persisted results and skips their lookup', async () => {
        mocks.getAnalysis.mockResolvedValue([
            {
                userId: 'usr_met_a',
                friendIds: ['usr_friend_1'],
                lastFetchedAt: new Date().toISOString(),
                optedOut: false
            },
            {
                userId: 'usr_met_stale',
                friendIds: ['usr_friend_1'],
                lastFetchedAt: '2020-01-01T00:00:00.000Z',
                optedOut: false
            }
        ]);

        await ensurePersistedLoaded();
        seedPersistedResults(['usr_met_a', 'usr_met_stale']);
        await startFriendNetworkAnalysis(['usr_met_a', 'usr_met_stale']);
        await flushLoop();

        expect(getFriendNetworkAnalysisResults().get('usr_met_a')).toEqual({
            state: 'some',
            friendIds: new Set(['usr_friend_1'])
        });
        // 保鲜期内的条目不重复反查；过期条目重新反查。
        expect(mocks.getAllMutualFriends).toHaveBeenCalledTimes(1);
        expect(mocks.getAllMutualFriends).toHaveBeenCalledWith({
            userId: 'usr_met_stale'
        });
    });

    it('force refresh re-analyzes players that were already analyzed', async () => {
        mocks.getAnalysis.mockResolvedValue([
            {
                userId: 'usr_met_a',
                friendIds: ['usr_friend_1'],
                lastFetchedAt: new Date().toISOString(),
                optedOut: false
            }
        ]);
        await ensurePersistedLoaded();
        seedPersistedResults(['usr_met_a']);
        await startFriendNetworkAnalysis(['usr_met_a']);
        expect(mocks.getAllMutualFriends).not.toHaveBeenCalled();

        await forceRefreshFriendNetworkAnalysis(['usr_met_a']);
        await flushLoop();

        expect(mocks.getAllMutualFriends).toHaveBeenCalledWith({
            userId: 'usr_met_a'
        });
        expect(getFriendNetworkAnalysisResults().get('usr_met_a')?.state).toBe(
            'none'
        );
    });

    it('does not start without an active session and clears state on reset', async () => {
        mocks.runtimeState.auth.currentUserId = null;

        await startFriendNetworkAnalysis(['usr_met_a']);

        expect(mocks.getAllMutualFriends).not.toHaveBeenCalled();
        expect(useFriendNetworkAnalysisStore.getState()).toMatchObject({
            done: 0,
            total: 0,
            running: false
        });

        mocks.runtimeState.auth.currentUserId = 'usr_self';
        await startFriendNetworkAnalysis(['usr_met_a']);
        await flushLoop();
        expect(getFriendNetworkAnalysisResults().size).toBe(1);

        resetFriendNetworkAnalysis();

        expect(getFriendNetworkAnalysisResults().size).toBe(0);
        expect(useFriendNetworkAnalysisStore.getState()).toMatchObject({
            done: 0,
            total: 0,
            running: false
        });
    });

    it('keeps analyzing when persistence is unavailable', async () => {
        mocks.saveAnalysis.mockRejectedValue(new Error('command not found'));

        await startFriendNetworkAnalysis(['usr_met_a']);
        await flushLoop();

        expect(getFriendNetworkAnalysisResults().get('usr_met_a')?.state).toBe(
            'none'
        );
    });
});
