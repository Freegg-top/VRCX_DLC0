// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    appRoomMutualCountsGet: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appRoomMutualCountsGet: mocks.appRoomMutualCountsGet
    }
}));

import { usePreferencesStore } from '@/state/preferencesStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import type { PlayerListRow } from './playerListTypes';
import { useRoomMutualBadges } from './useRoomMutualBadges';

const LOCATION = 'wrld_room:1';
const ACCOUNT = 'usr_self';
const OTHER_ACCOUNT = 'usr_other';

type Entry = {
    userId: string;
    friends: number | null;
    groups: number | null;
    optedOut: boolean;
};

function entry(
    userId: string,
    friends: number | null,
    groups: number | null = 0,
    optedOut = false
): Entry {
    return { userId, friends, groups, optedOut };
}

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((promiseResolve) => {
        resolve = promiseResolve;
    });
    return { promise, resolve };
}

function row(
    userId: string,
    { isFriend = false, isCurrentUser = false } = {}
): PlayerListRow {
    return {
        userId,
        displayName: userId,
        isFriend,
        isCurrentUser
    } as PlayerListRow;
}

const ROWS = [
    row('usr_self', { isCurrentUser: true }),
    row('usr_f1', { isFriend: true }),
    row('usr_s1'),
    row('usr_s2')
];

// mock 按当前账号返回不同结果，用来区分「旧账号的角标」与「新账号的角标」
let mockAccount = ACCOUNT;

function setAccount(userId: string | null) {
    mockAccount = userId ?? '';
    useRuntimeStore.setState((state) => ({
        auth: { ...state.auth, currentUserId: userId }
    }));
}

/** 某个玩家被单独查询的次数。 */
function callsFor(userId: string) {
    return mocks.appRoomMutualCountsGet.mock.calls.filter(
        ([input]) => input.userIds.length === 1 && input.userIds[0] === userId
    ).length;
}

async function flush() {
    await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(0);
    });
}

async function advance(ms: number) {
    await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
    });
}

beforeEach(() => {
    usePreferencesStore.getState().hydratePreferences({});
    setAccount(ACCOUNT);
    mocks.appRoomMutualCountsGet.mockReset();
});

afterEach(() => {
    cleanup();
});

describe('useRoomMutualBadges', () => {
    it('queries every player except the current user, one by one, and shows each result as it arrives', async () => {
        const pending = deferred<Entry[]>();
        mocks.appRoomMutualCountsGet.mockImplementation(
            ({ userIds }: { userIds: string[] }) => {
                const [userId] = userIds;
                return userId === 'usr_s2'
                    ? pending.promise
                    : Promise.resolve([entry(userId, 3, 1)]);
            }
        );

        const { result } = renderHook(() =>
            useRoomMutualBadges(LOCATION, ROWS)
        );

        // usr_s1 先回来就立刻显示；usr_s2 仍在途，不显示
        await waitFor(() =>
            expect(result.current?.get('usr_s1')?.friends).toBe(3)
        );
        expect(result.current?.has('usr_s2')).toBe(false);

        await act(async () => {
            pending.resolve([entry('usr_s2', 7, 2)]);
        });
        await waitFor(() =>
            expect(result.current?.get('usr_s2')?.friends).toBe(7)
        );

        // 好友照查（老版只跳过自己）；每个玩家单独一次调用
        expect(mocks.appRoomMutualCountsGet).toHaveBeenCalledTimes(3);
        expect(mocks.appRoomMutualCountsGet).toHaveBeenCalledWith({
            userIds: ['usr_f1']
        });
        expect(mocks.appRoomMutualCountsGet).toHaveBeenCalledWith({
            userIds: ['usr_s1']
        });
        expect(mocks.appRoomMutualCountsGet).toHaveBeenCalledWith({
            userIds: ['usr_s2']
        });
        // 自己不查询、不显示
        expect(callsFor('usr_self')).toBe(0);
        expect(result.current?.has('usr_self')).toBe(false);
        expect(result.current?.get('usr_f1')).toEqual({
            friends: 3,
            groups: 1,
            optedOut: false
        });
        expect(result.current?.get('usr_s1')).toEqual({
            friends: 3,
            groups: 1,
            optedOut: false
        });
    });

    it('keeps results that arrive after the room membership changed mid-flight', async () => {
        const firstCall = deferred<Entry[]>();
        let callCount = 0;
        let firstIds: string[] = [];
        mocks.appRoomMutualCountsGet.mockImplementation(
            ({ userIds }: { userIds: string[] }) => {
                callCount += 1;
                if (callCount === 1) {
                    firstIds = userIds;
                    return firstCall.promise;
                }
                return Promise.resolve(
                    userIds.map((userId) => entry(userId, 3, 1))
                );
            }
        );

        const { result, rerender } = renderHook(
            ({ rows }: { rows: PlayerListRow[] }) =>
                useRoomMutualBadges(LOCATION, rows),
            { initialProps: { rows: ROWS } }
        );

        await waitFor(() =>
            expect(mocks.appRoomMutualCountsGet).toHaveBeenCalled()
        );

        // 第一次查询还没回来时，房间里又进来一个人。
        rerender({ rows: [...ROWS, row('usr_c')] });

        await act(async () => {
            firstCall.resolve(firstIds.map((userId) => entry(userId, 3, 1)));
        });

        // 旧实现：整批结果被作废且不会补查 → 这里拿不到角标。
        await waitFor(() =>
            expect(result.current?.get('usr_s1')?.friends).toBe(3)
        );
        expect(result.current?.get('usr_s2')?.friends).toBe(3);
        expect(mocks.appRoomMutualCountsGet).toHaveBeenCalledWith({
            userIds: ['usr_c']
        });
    });

    it('never issues a second request for a player that is already in flight', async () => {
        const pending = deferred<Entry[]>();
        mocks.appRoomMutualCountsGet.mockImplementation(
            ({ userIds }: { userIds: string[] }) => {
                const [userId] = userIds;
                return userId === 'usr_s1'
                    ? pending.promise
                    : Promise.resolve([entry(userId, 1)]);
            }
        );

        const { rerender } = renderHook(
            ({ rows }: { rows: PlayerListRow[] }) =>
                useRoomMutualBadges(LOCATION, rows),
            { initialProps: { rows: ROWS } }
        );
        await waitFor(() => expect(callsFor('usr_s1')).toBe(1));

        // 成员变化触发缺口检查：usr_s1 仍在途，不重复查询
        rerender({ rows: [...ROWS, row('usr_c')] });
        await waitFor(() => expect(callsFor('usr_c')).toBe(1));
        expect(callsFor('usr_s1')).toBe(1);

        await act(async () => {
            pending.resolve([entry('usr_s1', 5)]);
        });
        expect(callsFor('usr_s1')).toBe(1);
    });

    it('retries a failed player with 30s/60s/120s/300s backoff until it resolves', async () => {
        vi.useFakeTimers();
        try {
            let attempts = 0;
            mocks.appRoomMutualCountsGet.mockImplementation(
                ({ userIds }: { userIds: string[] }) => {
                    const [userId] = userIds;
                    if (userId === 'usr_s1') {
                        attempts += 1;
                        // 前四次瞬态失败，第五次取到
                        return Promise.resolve([
                            attempts < 5
                                ? entry(userId, null, null)
                                : entry(userId, 4, 2)
                        ]);
                    }
                    return Promise.resolve([entry(userId, 1)]);
                }
            );

            const { result } = renderHook(() =>
                useRoomMutualBadges(LOCATION, ROWS)
            );
            await flush();
            expect(callsFor('usr_s1')).toBe(1);
            // 瞬态失败不写数值：usr_s1 无角标，同批其他玩家不受影响
            expect(result.current?.has('usr_s1')).toBe(false);
            expect(result.current?.get('usr_s2')?.friends).toBe(1);

            // 冷却未到不补试
            await advance(29_999);
            expect(callsFor('usr_s1')).toBe(1);
            await advance(1);
            expect(callsFor('usr_s1')).toBe(2);

            await advance(59_999);
            expect(callsFor('usr_s1')).toBe(2);
            await advance(1);
            expect(callsFor('usr_s1')).toBe(3);

            await advance(119_999);
            expect(callsFor('usr_s1')).toBe(3);
            await advance(1);
            expect(callsFor('usr_s1')).toBe(4);

            await advance(299_999);
            expect(callsFor('usr_s1')).toBe(4);
            await advance(1);
            expect(callsFor('usr_s1')).toBe(5);
            expect(result.current?.get('usr_s1')).toEqual({
                friends: 4,
                groups: 2,
                optedOut: false
            });

            // 取到之后不再补试
            await advance(600_000);
            expect(callsFor('usr_s1')).toBe(5);
        } finally {
            vi.useRealTimers();
        }
    });

    it('retries a failed player even while another request is in flight', async () => {
        vi.useFakeTimers();
        try {
            const pending = deferred<Entry[]>();
            const attemptsById = new Map<string, number>();
            mocks.appRoomMutualCountsGet.mockImplementation(
                ({ userIds }: { userIds: string[] }) => {
                    const [userId] = userIds;
                    if (userId === 'usr_s1') {
                        return pending.promise;
                    }
                    const attempts = (attemptsById.get(userId) ?? 0) + 1;
                    attemptsById.set(userId, attempts);
                    // 第一次失败，第二次（退避补试）取到
                    return Promise.resolve([
                        attempts === 1
                            ? entry(userId, null, null)
                            : entry(userId, 6, 1)
                    ]);
                }
            );

            const { result } = renderHook(() =>
                useRoomMutualBadges(LOCATION, ROWS)
            );
            await flush();
            expect(callsFor('usr_s2')).toBe(1);

            // usr_s1 的请求仍在途：usr_s2 的 30s 补试照常发出
            await advance(30_000);
            expect(callsFor('usr_s2')).toBe(2);
            expect(result.current?.get('usr_s2')?.friends).toBe(6);

            await act(async () => {
                pending.resolve([entry('usr_s1', 2)]);
            });
            expect(result.current?.get('usr_s1')?.friends).toBe(2);
        } finally {
            vi.useRealTimers();
        }
    });

    it('treats optedOut players as resolved and never queries them again', async () => {
        vi.useFakeTimers();
        try {
            mocks.appRoomMutualCountsGet.mockImplementation(
                ({ userIds }: { userIds: string[] }) => {
                    const [userId] = userIds;
                    return Promise.resolve([
                        userId === 'usr_s1'
                            ? entry(userId, 0, 0, true)
                            : entry(userId, 2)
                    ]);
                }
            );

            const { result, rerender } = renderHook(
                ({ rows }: { rows: PlayerListRow[] }) =>
                    useRoomMutualBadges(LOCATION, rows),
                { initialProps: { rows: ROWS } }
            );
            await flush();
            expect(result.current?.get('usr_s1')).toEqual({
                friends: 0,
                groups: 0,
                optedOut: true
            });
            expect(callsFor('usr_s1')).toBe(1);

            // 远超 15 分钟 TTL、多次巡检与成员变化：optedOut 永不补试
            await advance(30 * 60_000);
            rerender({ rows: [...ROWS, row('usr_c')] });
            await flush();
            expect(callsFor('usr_s1')).toBe(1);
            // 普通玩家 30 分钟里跨了两个 TTL 周期：初次 + 两次复核
            expect(callsFor('usr_s2')).toBe(3);
        } finally {
            vi.useRealTimers();
        }
    });

    it('re-checks a player once its 15 minute TTL expires', async () => {
        vi.useFakeTimers();
        try {
            let attempts = 0;
            mocks.appRoomMutualCountsGet.mockImplementation(
                ({ userIds }: { userIds: string[] }) => {
                    const [userId] = userIds;
                    if (userId === 'usr_s1') {
                        attempts += 1;
                        return Promise.resolve([
                            entry(userId, attempts === 1 ? 3 : 9, 1)
                        ]);
                    }
                    return Promise.resolve([entry(userId, 1)]);
                }
            );

            const { result } = renderHook(() =>
                useRoomMutualBadges(LOCATION, ROWS)
            );
            await flush();
            expect(result.current?.get('usr_s1')?.friends).toBe(3);

            // TTL 内：巡检不重复查询
            await advance(14 * 60_000 + 59_000);
            expect(callsFor('usr_s1')).toBe(1);

            // 15 分钟到期后的巡检触发重新核对
            await advance(60_000);
            expect(callsFor('usr_s1')).toBe(2);
            expect(result.current?.get('usr_s1')?.friends).toBe(9);

            // 重新核对后又是新的 TTL
            await advance(14 * 60_000);
            expect(callsFor('usr_s1')).toBe(2);
        } finally {
            vi.useRealTimers();
        }
    });

    it('keeps the last known badge when a TTL re-check fails transiently', async () => {
        vi.useFakeTimers();
        try {
            let attempts = 0;
            mocks.appRoomMutualCountsGet.mockImplementation(
                ({ userIds }: { userIds: string[] }) => {
                    const [userId] = userIds;
                    if (userId === 'usr_s1') {
                        attempts += 1;
                        // 第 2 次（TTL 复核）瞬态失败，第 3 次（退避补试）取到新值
                        return Promise.resolve([
                            attempts === 2
                                ? entry(userId, null, null)
                                : entry(userId, attempts === 1 ? 3 : 5, 2)
                        ]);
                    }
                    return Promise.resolve([entry(userId, 1)]);
                }
            );

            const { result } = renderHook(() =>
                useRoomMutualBadges(LOCATION, ROWS)
            );
            await flush();
            expect(result.current?.get('usr_s1')).toEqual({
                friends: 3,
                groups: 2,
                optedOut: false
            });

            // TTL 到期 → 复核失败：失败不写数值，保留上一轮角标
            await advance(15 * 60_000);
            expect(callsFor('usr_s1')).toBe(2);
            expect(result.current?.get('usr_s1')).toEqual({
                friends: 3,
                groups: 2,
                optedOut: false
            });

            // 30s 退避补试取到新值
            await advance(30_000);
            expect(callsFor('usr_s1')).toBe(3);
            expect(result.current?.get('usr_s1')?.friends).toBe(5);
        } finally {
            vi.useRealTimers();
        }
    });

    it('clears results when the current account changes and ignores late results from the old account', async () => {
        const oldAccountPending = deferred<Entry[]>();
        const newAccountPending = deferred<Entry[]>();
        let s1Calls = 0;
        mocks.appRoomMutualCountsGet.mockImplementation(
            ({ userIds }: { userIds: string[] }) => {
                const [userId] = userIds;
                if (userId === 'usr_s1') {
                    s1Calls += 1;
                    return s1Calls === 1
                        ? oldAccountPending.promise
                        : newAccountPending.promise;
                }
                // 旧账号取到 2；新账号这次瞬态失败（用来证明旧值已被清空）
                return Promise.resolve([
                    mockAccount === ACCOUNT
                        ? entry(userId, 2)
                        : entry(userId, null, null)
                ]);
            }
        );

        const { result } = renderHook(() =>
            useRoomMutualBadges(LOCATION, ROWS)
        );
        await waitFor(() =>
            expect(result.current?.get('usr_s2')?.friends).toBe(2)
        );

        // 换账号：旧账号的角标不能残留，新账号重新查询
        await act(async () => {
            setAccount(OTHER_ACCOUNT);
        });
        await waitFor(() => expect(s1Calls).toBe(2));
        // 新账号这次查询瞬态失败 → 没有任何角标可显示（若旧账号的结果没清空，这里会是 2）
        expect(result.current?.has('usr_s2') ?? false).toBe(false);

        // 旧账号的在途结果迟到：一律忽略
        await act(async () => {
            oldAccountPending.resolve([entry('usr_s1', 9, 9)]);
        });
        expect(result.current?.has('usr_s1') ?? false).toBe(false);

        // 新账号自己的查询照常写入
        await act(async () => {
            newAccountPending.resolve([entry('usr_s1', 6, 1)]);
        });
        await waitFor(() =>
            expect(result.current?.get('usr_s1')?.friends).toBe(6)
        );
    });

    it('never queries while the setting is off and resumes when it is turned back on', async () => {
        usePreferencesStore
            .getState()
            .setPreferenceValue('showMutualFriendsBadge', false);
        mocks.appRoomMutualCountsGet.mockImplementation(
            ({ userIds }: { userIds: string[] }) =>
                Promise.resolve([entry(userIds[0], 3, 1)])
        );

        const { result, rerender } = renderHook(
            ({ rows }: { rows: PlayerListRow[] }) =>
                useRoomMutualBadges(LOCATION, rows),
            { initialProps: { rows: ROWS } }
        );

        // 等待任何潜在副作用
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(result.current).toBeNull();
        expect(mocks.appRoomMutualCountsGet).not.toHaveBeenCalled();

        // 成员变化也不发请求
        rerender({ rows: [...ROWS, row('usr_c')] });
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(mocks.appRoomMutualCountsGet).not.toHaveBeenCalled();

        // 重新打开：继续查询（含开关关闭期间进来的玩家）
        await act(async () => {
            usePreferencesStore
                .getState()
                .setPreferenceValue('showMutualFriendsBadge', true);
        });
        await waitFor(() =>
            expect(result.current?.get('usr_s1')?.friends).toBe(3)
        );
        expect(callsFor('usr_s1')).toBe(1);
        expect(callsFor('usr_c')).toBe(1);
    });

    it('ignores late results and clears timers after unmount', async () => {
        vi.useFakeTimers();
        const errorSpy = vi
            .spyOn(console, 'error')
            .mockImplementation(() => {});
        try {
            const pending = deferred<Entry[]>();
            mocks.appRoomMutualCountsGet.mockImplementation(
                ({ userIds }: { userIds: string[] }) => {
                    const [userId] = userIds;
                    return userId === 'usr_s1'
                        ? pending.promise
                        : // usr_f1 / usr_s2 失败 → 安排 30s 补试定时器
                          Promise.resolve([entry(userId, null, null)]);
                }
            );

            const { unmount } = renderHook(() =>
                useRoomMutualBadges(LOCATION, ROWS)
            );
            await flush();
            expect(mocks.appRoomMutualCountsGet).toHaveBeenCalledTimes(3);

            unmount();
            const callsAtUnmount =
                mocks.appRoomMutualCountsGet.mock.calls.length;

            // 迟到的结果回来：被忽略，不产生任何副作用
            await act(async () => {
                pending.resolve([entry('usr_s1', 5, 1)]);
            });
            // 补试定时器与巡检都已清掉
            await advance(10 * 60_000);
            expect(mocks.appRoomMutualCountsGet.mock.calls.length).toBe(
                callsAtUnmount
            );
            expect(errorSpy).not.toHaveBeenCalled();
        } finally {
            errorSpy.mockRestore();
            vi.useRealTimers();
        }
    });

    it('does not query when only the current user is in the room', async () => {
        const rows = [row('usr_self', { isCurrentUser: true })];

        const { result } = renderHook(() =>
            useRoomMutualBadges(LOCATION, rows)
        );

        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(result.current).toBeNull();
        expect(mocks.appRoomMutualCountsGet).not.toHaveBeenCalled();
    });

    it('queries friends as well as strangers', async () => {
        mocks.appRoomMutualCountsGet.mockImplementation(
            ({ userIds }: { userIds: string[] }) =>
                Promise.resolve([entry(userIds[0], 5, 2)])
        );

        const { result } = renderHook(() =>
            useRoomMutualBadges(LOCATION, [row('usr_f1', { isFriend: true })])
        );

        await waitFor(() =>
            expect(result.current?.get('usr_f1')).toEqual({
                friends: 5,
                groups: 2,
                optedOut: false
            })
        );
        expect(mocks.appRoomMutualCountsGet).toHaveBeenCalledWith({
            userIds: ['usr_f1']
        });
    });

    it('dedupes repeated players and caps the query targets at 128', async () => {
        mocks.appRoomMutualCountsGet.mockImplementation(
            ({ userIds }: { userIds: string[] }) =>
                Promise.resolve([entry(userIds[0], 1)])
        );

        const duplicated = renderHook(() =>
            useRoomMutualBadges(LOCATION, [row('usr_s1'), row('usr_s1')])
        );
        await waitFor(() => expect(duplicated.result.current?.size).toBe(1));
        expect(mocks.appRoomMutualCountsGet).toHaveBeenCalledTimes(1);
        duplicated.unmount();
        mocks.appRoomMutualCountsGet.mockClear();

        const rows = Array.from({ length: 130 }, (_, index) =>
            row(`usr_s${index}`)
        );
        const { result } = renderHook(() =>
            useRoomMutualBadges(LOCATION, rows)
        );
        await waitFor(() => expect(result.current?.size).toBe(128));
        expect(mocks.appRoomMutualCountsGet).toHaveBeenCalledTimes(128);
        expect(result.current?.has('usr_s127')).toBe(true);
        expect(result.current?.has('usr_s128')).toBe(false);
    });

    it('re-queries a player whose request never settles (60s request timeout)', async () => {
        vi.useFakeTimers();
        try {
            let attempts = 0;
            mocks.appRoomMutualCountsGet.mockImplementation(
                ({ userIds }: { userIds: string[] }) => {
                    const [userId] = userIds;
                    if (userId === 'usr_s1') {
                        attempts += 1;
                        // 第一次请求永远不返回
                        return attempts === 1
                            ? new Promise<Entry[]>(() => undefined)
                            : Promise.resolve([entry(userId, 5, 1)]);
                    }
                    return Promise.resolve([entry(userId, 1)]);
                }
            );

            const { result } = renderHook(() =>
                useRoomMutualBadges(LOCATION, ROWS)
            );
            await flush();
            expect(callsFor('usr_s1')).toBe(1);
            expect(result.current?.has('usr_s1')).toBe(false);

            // 60 秒总超时未到：不补试
            await advance(59_999);
            expect(callsFor('usr_s1')).toBe(1);

            // 超时按瞬态失败处理 → 30 秒退避补试
            await advance(1);
            expect(callsFor('usr_s1')).toBe(1);
            await advance(30_000);
            expect(callsFor('usr_s1')).toBe(2);
            expect(result.current?.get('usr_s1')?.friends).toBe(5);
        } finally {
            vi.useRealTimers();
        }
    });

    it('keeps the newer request in flight when a timed-out request returns late', async () => {
        vi.useFakeTimers();
        try {
            const first = deferred<Entry[]>();
            const second = deferred<Entry[]>();
            let s1Calls = 0;
            mocks.appRoomMutualCountsGet.mockImplementation(
                ({ userIds }: { userIds: string[] }) => {
                    const [userId] = userIds;
                    if (userId === 'usr_s1') {
                        s1Calls += 1;
                        return s1Calls === 1 ? first.promise : second.promise;
                    }
                    return Promise.resolve([entry(userId, 1)]);
                }
            );

            const { result, rerender } = renderHook(
                ({ rows }: { rows: PlayerListRow[] }) =>
                    useRoomMutualBadges(LOCATION, rows),
                { initialProps: { rows: ROWS } }
            );
            await flush();
            expect(callsFor('usr_s1')).toBe(1);

            // 超时 → 退避 → 新一轮请求在途
            await advance(60_000);
            await advance(30_000);
            expect(callsFor('usr_s1')).toBe(2);

            // 旧请求迟到带回有效数据：可以写入结果表
            await act(async () => {
                first.resolve([entry('usr_s1', 9, 1)]);
            });
            expect(result.current?.get('usr_s1')?.friends).toBe(9);

            // 新一轮请求仍在途：成员变化不会触发第三次查询
            rerender({ rows: [...ROWS, row('usr_c')] });
            await flush();
            expect(callsFor('usr_s1')).toBe(2);

            // 新一轮结果回来：覆盖旧请求的数据
            await act(async () => {
                second.resolve([entry('usr_s1', 4, 0)]);
            });
            expect(result.current?.get('usr_s1')?.friends).toBe(4);
        } finally {
            vi.useRealTimers();
        }
    });

    it('does not let a late response from a timed-out request overwrite a newer result', async () => {
        vi.useFakeTimers();
        try {
            const first = deferred<Entry[]>();
            const second = deferred<Entry[]>();
            let s1Calls = 0;
            mocks.appRoomMutualCountsGet.mockImplementation(
                ({ userIds }: { userIds: string[] }) => {
                    const [userId] = userIds;
                    if (userId === 'usr_s1') {
                        s1Calls += 1;
                        return s1Calls === 1 ? first.promise : second.promise;
                    }
                    return Promise.resolve([entry(userId, 1)]);
                }
            );

            const { result } = renderHook(() =>
                useRoomMutualBadges(LOCATION, ROWS)
            );
            await flush();
            await advance(60_000);
            await advance(30_000);
            expect(callsFor('usr_s1')).toBe(2);

            // 新一轮先回来
            await act(async () => {
                second.resolve([entry('usr_s1', 4, 0)]);
            });
            expect(result.current?.get('usr_s1')?.friends).toBe(4);

            // 旧请求迟到：不能覆盖更新的结果
            await act(async () => {
                first.resolve([entry('usr_s1', 9, 1)]);
            });
            expect(result.current?.get('usr_s1')?.friends).toBe(4);
        } finally {
            vi.useRealTimers();
        }
    });

    it('does not query while there is no logged-in account and resumes when it comes back', async () => {
        mocks.appRoomMutualCountsGet.mockImplementation(
            ({ userIds }: { userIds: string[] }) =>
                Promise.resolve([entry(userIds[0], 3, 1)])
        );
        setAccount(null);

        const { result, rerender } = renderHook(
            ({ rows }: { rows: PlayerListRow[] }) =>
                useRoomMutualBadges(LOCATION, rows),
            { initialProps: { rows: ROWS } }
        );
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(result.current).toBeNull();
        expect(mocks.appRoomMutualCountsGet).not.toHaveBeenCalled();

        // 成员变化也不发请求
        rerender({ rows: [...ROWS, row('usr_c')] });
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(mocks.appRoomMutualCountsGet).not.toHaveBeenCalled();

        // 账号恢复：继续查询（含期间进来的玩家）
        await act(async () => {
            setAccount(ACCOUNT);
        });
        await waitFor(() =>
            expect(result.current?.get('usr_s1')?.friends).toBe(3)
        );
        expect(callsFor('usr_s1')).toBe(1);
        expect(callsFor('usr_c')).toBe(1);
    });

    it('does not query when the location is empty', async () => {
        mocks.appRoomMutualCountsGet.mockImplementation(
            ({ userIds }: { userIds: string[] }) =>
                Promise.resolve([entry(userIds[0], 3, 1)])
        );

        const { result, rerender } = renderHook(
            ({ location }: { location: string }) =>
                useRoomMutualBadges(location, ROWS),
            { initialProps: { location: '' } }
        );
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(result.current).toBeNull();
        expect(mocks.appRoomMutualCountsGet).not.toHaveBeenCalled();

        // 回到房间：开始查询
        rerender({ location: LOCATION });
        await waitFor(() =>
            expect(result.current?.get('usr_s1')?.friends).toBe(3)
        );
    });

    it('treats a rejected invoke as a transient failure and retries it', async () => {
        vi.useFakeTimers();
        try {
            let attempts = 0;
            mocks.appRoomMutualCountsGet.mockImplementation(
                ({ userIds }: { userIds: string[] }) => {
                    const [userId] = userIds;
                    if (userId === 'usr_s1') {
                        attempts += 1;
                        return attempts === 1
                            ? Promise.reject(new Error('ipc failed'))
                            : Promise.resolve([entry(userId, 8, 1)]);
                    }
                    return Promise.resolve([entry(userId, 1)]);
                }
            );

            const { result } = renderHook(() =>
                useRoomMutualBadges(LOCATION, ROWS)
            );
            await flush();
            expect(callsFor('usr_s1')).toBe(1);
            // 报错不写数值，也不影响其他玩家
            expect(result.current?.has('usr_s1')).toBe(false);
            expect(result.current?.get('usr_s2')?.friends).toBe(1);

            // 30 秒退避补试取到
            await advance(30_000);
            expect(callsFor('usr_s1')).toBe(2);
            expect(result.current?.get('usr_s1')?.friends).toBe(8);
        } finally {
            vi.useRealTimers();
        }
    });

    it('continues pending requests and retries after the setting is turned back on', async () => {
        vi.useFakeTimers();
        try {
            const pending = deferred<Entry[]>();
            let s2Attempts = 0;
            mocks.appRoomMutualCountsGet.mockImplementation(
                ({ userIds }: { userIds: string[] }) => {
                    const [userId] = userIds;
                    if (userId === 'usr_s1') {
                        return pending.promise;
                    }
                    if (userId === 'usr_s2') {
                        s2Attempts += 1;
                        return Promise.resolve([
                            s2Attempts === 1
                                ? entry(userId, null, null)
                                : entry(userId, 6, 1)
                        ]);
                    }
                    return Promise.resolve([entry(userId, 1)]);
                }
            );

            const { result } = renderHook(() =>
                useRoomMutualBadges(LOCATION, ROWS)
            );
            await flush();
            expect(callsFor('usr_s1')).toBe(1);
            expect(callsFor('usr_s2')).toBe(1);

            // 关闭开关：已有请求与补试定时器在途
            await act(async () => {
                usePreferencesStore
                    .getState()
                    .setPreferenceValue('showMutualFriendsBadge', false);
            });
            await flush();
            expect(result.current).toBeNull();
            const callsWhenOff = mocks.appRoomMutualCountsGet.mock.calls.length;

            // 补试定时器到点也不发请求
            await advance(45_000);
            expect(mocks.appRoomMutualCountsGet.mock.calls.length).toBe(
                callsWhenOff
            );

            // 重新打开：冷却已过 → 继续补试；仍在途的请求照常写入
            await act(async () => {
                usePreferencesStore
                    .getState()
                    .setPreferenceValue('showMutualFriendsBadge', true);
            });
            await flush();
            expect(callsFor('usr_s2')).toBe(2);
            expect(result.current?.get('usr_s2')?.friends).toBe(6);

            await act(async () => {
                pending.resolve([entry('usr_s1', 5, 1)]);
            });
            expect(result.current?.get('usr_s1')?.friends).toBe(5);
        } finally {
            vi.useRealTimers();
        }
    });

    it('keeps at most 6 requests in flight and prioritizes the new room after a room change', async () => {
        const resolvers = new Map<string, () => void>();
        let inFlight = 0;
        let peak = 0;
        mocks.appRoomMutualCountsGet.mockImplementation(
            ({ userIds }: { userIds: string[] }) => {
                const [userId] = userIds;
                inFlight += 1;
                peak = Math.max(peak, inFlight);
                return new Promise<Entry[]>((resolve) => {
                    resolvers.set(userId, () => {
                        inFlight -= 1;
                        resolve([entry(userId, 1)]);
                    });
                });
            }
        );

        const roomA = Array.from({ length: 10 }, (_, index) =>
            row(`usr_a${index}`)
        );
        const { rerender } = renderHook(
            ({ rows }: { rows: PlayerListRow[] }) =>
                useRoomMutualBadges(LOCATION, rows),
            { initialProps: { rows: roomA } }
        );

        // 达到上限就停：只发前 6 个，按目标顺序
        await waitFor(() =>
            expect(mocks.appRoomMutualCountsGet).toHaveBeenCalledTimes(6)
        );
        expect(
            mocks.appRoomMutualCountsGet.mock.calls.map(
                ([input]) => input.userIds[0]
            )
        ).toEqual(['usr_a0', 'usr_a1', 'usr_a2', 'usr_a3', 'usr_a4', 'usr_a5']);
        expect(peak).toBe(6);

        // 一个结束 → 补位下一个，在途数仍不超过上限
        await act(async () => {
            resolvers.get('usr_a0')?.();
        });
        await waitFor(() => expect(callsFor('usr_a6')).toBe(1));
        expect(peak).toBe(6);

        // 换房：旧房间还有 6 个在途 → 不发新请求
        const roomB = Array.from({ length: 10 }, (_, index) =>
            row(`usr_b${index}`)
        );
        rerender({ rows: roomB });
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(callsFor('usr_b0')).toBe(0);

        // 旧请求结束一个 → 优先补新房间的玩家
        await act(async () => {
            resolvers.get('usr_a1')?.();
        });
        await waitFor(() => expect(callsFor('usr_b0')).toBe(1));
        expect(peak).toBeLessThanOrEqual(6);
    });

    it('caps the history and evicts the oldest entries outside the current room', async () => {
        vi.useFakeTimers();
        try {
            mocks.appRoomMutualCountsGet.mockImplementation(
                ({ userIds }: { userIds: string[] }) =>
                    Promise.resolve([entry(userIds[0], 1)])
            );

            const { result, rerender } = renderHook(
                ({ rows }: { rows: PlayerListRow[] }) =>
                    useRoomMutualBadges(LOCATION, rows),
                { initialProps: { rows: [] as PlayerListRow[] } }
            );

            // 17 轮 × 128 人 = 2176 条结果，超过 2000 条上限
            for (let round = 0; round < 17; round += 1) {
                rerender({
                    rows: Array.from({ length: 128 }, (_, index) =>
                        row(`usr_r${round}_${index}`)
                    )
                });
                await flush();
            }

            expect(result.current?.size).toBe(2000);
            // 当前房间的玩家一个都不能少
            expect(result.current?.has('usr_r16_0')).toBe(true);
            expect(result.current?.has('usr_r16_127')).toBe(true);
            // 最早的房间已被淘汰
            expect(result.current?.has('usr_r0_0')).toBe(false);
            expect(result.current?.has('usr_r1_0')).toBe(false);
        } finally {
            vi.useRealTimers();
        }
    });
});
