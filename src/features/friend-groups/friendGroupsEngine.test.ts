import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FriendRosterById } from '@/domain/friends/types';

const mocks = vi.hoisted(() => ({
    getSnapshots: vi.fn(),
    saveSnapshot: vi.fn(),
    getUserGroups: vi.fn(),
    getGroupProfile: vi.fn(),
    runtimeState: {
        auth: {
            currentUserId: 'usr_self' as string | null,
            currentUserDisplayName: 'Me',
            currentUserEndpoint: 'https://api.vrchat.cloud/api/1'
        }
    }
}));

vi.mock('@/repositories/friendGroupsRepository', () => ({
    default: {
        getSnapshots: mocks.getSnapshots,
        saveSnapshot: mocks.saveSnapshot
    }
}));

vi.mock('@/repositories/groupProfileRepository', () => ({
    default: {
        getUserGroups: mocks.getUserGroups,
        getGroupProfile: mocks.getGroupProfile
    }
}));

vi.mock('@/state/runtimeStore', () => {
    const useRuntimeStore = <T>(
        selector: (state: typeof mocks.runtimeState) => T
    ) => selector(mocks.runtimeState);
    useRuntimeStore.getState = () => mocks.runtimeState;
    return { useRuntimeStore };
});

import { useFriendRosterStore } from '@/state/friendRosterStore';

import {
    ensureMemberCounts,
    getFriendGroupMemberCounts,
    getFriendGroups,
    loadFriendGroups,
    refreshFriendGroups,
    resetFriendGroups,
    useFriendGroupsStore
} from './friendGroupsEngine';
import {
    friendGroupsPacing,
    isGroupApiCoolingDown
} from './friendGroupsRateLimit';

function setRoster(friendsById: FriendRosterById) {
    useFriendRosterStore.setState({
        friendsById,
        loadStatus: 'ready',
        currentUserId: 'usr_self'
    });
}

function group(id: string, name: string, memberCount = 0) {
    return { id, name, memberCount };
}

describe('friendGroupsEngine', () => {
    const originalInterval = friendGroupsPacing.intervalMs;

    beforeEach(() => {
        vi.clearAllMocks();
        mocks.runtimeState.auth.currentUserId = 'usr_self';
        mocks.getSnapshots.mockResolvedValue([]);
        mocks.saveSnapshot.mockResolvedValue(undefined);
        mocks.getUserGroups.mockResolvedValue([]);
        mocks.getGroupProfile.mockResolvedValue({ memberCount: 0 });
        // 测试里不真的等 1 秒/次的限速。
        friendGroupsPacing.intervalMs = 0;
        resetFriendGroups();
        setRoster({} as unknown as FriendRosterById);
    });

    afterEach(() => {
        friendGroupsPacing.intervalMs = originalInterval;
        resetFriendGroups();
    });

    it('rebuilds the group list from snapshots and skips ex-friends', async () => {
        mocks.getSnapshots.mockResolvedValue([
            {
                userId: 'usr_a',
                groups: [{ id: 'grp_1', name: 'Group One' }],
                updatedAt: ''
            },
            {
                userId: 'usr_ghost',
                groups: [{ id: 'grp_2', name: 'Ghost' }],
                updatedAt: ''
            }
        ]);
        setRoster({
            usr_a: { id: 'usr_a', displayName: 'Friend A' }
        } as unknown as FriendRosterById);

        await loadFriendGroups();

        expect([...getFriendGroups().keys()]).toEqual(['grp_1']);
        expect(getFriendGroups().get('grp_1')?.friends).toEqual([
            { userId: 'usr_a', displayName: 'Friend A' }
        ]);
        // 快照覆盖了全部好友：不需要再打接口。
        expect(mocks.getUserGroups).not.toHaveBeenCalled();
    });

    it('fetches missing friends in the background, persists them and seeds member counts', async () => {
        mocks.getSnapshots.mockResolvedValue([]);
        mocks.getUserGroups.mockImplementation(
            ({ userId }: { userId: string }) =>
                Promise.resolve([
                    group('grp_1', 'Group One', userId === 'usr_a' ? 42 : 0)
                ])
        );
        setRoster({
            usr_a: { id: 'usr_a', displayName: 'Friend A' },
            usr_b: { id: 'usr_b', displayName: 'Friend B' }
        } as unknown as FriendRosterById);

        await loadFriendGroups();

        await vi.waitFor(() =>
            expect(mocks.saveSnapshot).toHaveBeenCalledTimes(2)
        );
        expect(mocks.getUserGroups).toHaveBeenCalledWith({
            userId: 'usr_a',
            force: true
        });
        expect(getFriendGroups().get('grp_1')?.friends).toEqual([
            { userId: 'usr_a', displayName: 'Friend A' },
            { userId: 'usr_b', displayName: 'Friend B' }
        ]);
        expect(getFriendGroupMemberCounts().get('grp_1')).toBe(42);
        expect(useFriendGroupsStore.getState().fetchRunning).toBe(false);
    });

    it('expands members from the injected roster names instead of the active roster', async () => {
        mocks.getSnapshots.mockResolvedValue([
            {
                userId: 'usr_focused',
                groups: [{ id: 'grp_1', name: 'Group One' }],
                updatedAt: ''
            },
            {
                userId: 'usr_active_only',
                groups: [{ id: 'grp_2', name: 'Active Only' }],
                updatedAt: ''
            }
        ]);
        setRoster({
            usr_active_only: { id: 'usr_active_only', displayName: 'Active' }
        } as unknown as FriendRosterById);

        await loadFriendGroups(new Map([['usr_focused', 'Focused Friend']]));

        expect([...getFriendGroups().keys()]).toEqual(['grp_1']);
        expect(getFriendGroups().get('grp_1')?.friends).toEqual([
            { userId: 'usr_focused', displayName: 'Focused Friend' }
        ]);
        // 快照已覆盖当前视角账号的全部好友：不需要再打接口。
        expect(mocks.getUserGroups).not.toHaveBeenCalled();
    });

    it('fetches only the injected roster friends in the background', async () => {
        mocks.getSnapshots.mockResolvedValue([]);
        mocks.getUserGroups.mockResolvedValue([group('grp_1', 'Group One')]);
        setRoster({
            usr_active_only: { id: 'usr_active_only', displayName: 'Active' }
        } as unknown as FriendRosterById);

        await loadFriendGroups(new Map([['usr_focused', 'Focused Friend']]));

        await vi.waitFor(() =>
            expect(mocks.getUserGroups).toHaveBeenCalledTimes(1)
        );
        expect(mocks.getUserGroups).toHaveBeenCalledWith({
            userId: 'usr_focused',
            force: true
        });
        expect(getFriendGroups().get('grp_1')?.friends).toEqual([
            { userId: 'usr_focused', displayName: 'Focused Friend' }
        ]);
    });

    it('force refreshes the injected roster instead of the active roster', async () => {
        mocks.getSnapshots.mockResolvedValue([]);
        mocks.getUserGroups.mockResolvedValue([group('grp_2', 'Group Two')]);
        setRoster({
            usr_active_only: { id: 'usr_active_only', displayName: 'Active' }
        } as unknown as FriendRosterById);

        refreshFriendGroups(new Map([['usr_focused', 'Focused Friend']]));

        await vi.waitFor(() =>
            expect(mocks.getUserGroups).toHaveBeenCalledWith({
                userId: 'usr_focused',
                force: true
            })
        );
        expect(mocks.getUserGroups).toHaveBeenCalledTimes(1);
    });

    it('degrades to an empty list with an error when reading snapshots fails', async () => {
        mocks.getSnapshots.mockRejectedValue(new Error('command not found'));
        setRoster({} as unknown as FriendRosterById);

        await expect(loadFriendGroups()).resolves.toBeUndefined();

        expect(useFriendGroupsStore.getState().snapshotError).toBe(
            'command not found'
        );
        expect(useFriendGroupsStore.getState().loaded).toBe(true);
        expect(getFriendGroups().size).toBe(0);
    });

    it('keeps working in memory when persisting a snapshot fails', async () => {
        mocks.saveSnapshot.mockRejectedValue(new Error('command not found'));
        mocks.getUserGroups.mockResolvedValue([group('grp_1', 'Group One')]);
        setRoster({
            usr_a: { id: 'usr_a', displayName: 'Friend A' },
            usr_b: { id: 'usr_b', displayName: 'Friend B' }
        } as unknown as FriendRosterById);

        await loadFriendGroups();

        await vi.waitFor(() =>
            expect(mocks.getUserGroups).toHaveBeenCalledTimes(2)
        );
        expect(getFriendGroups().get('grp_1')?.friends).toHaveLength(2);
        // 持久化不可用后不再反复重试。
        expect(mocks.saveSnapshot).toHaveBeenCalledTimes(1);
    });

    it('stops the round and cools down when the group api answers 429', async () => {
        mocks.getUserGroups.mockRejectedValueOnce(
            Object.assign(new Error('rate limited'), { status: 429 })
        );
        setRoster({
            usr_a: { id: 'usr_a', displayName: 'Friend A' },
            usr_b: { id: 'usr_b', displayName: 'Friend B' }
        } as unknown as FriendRosterById);

        await loadFriendGroups();

        await vi.waitFor(() => expect(mocks.getUserGroups).toHaveBeenCalled());
        expect(isGroupApiCoolingDown()).toBe(true);
        expect(mocks.getUserGroups).toHaveBeenCalledTimes(1);
        expect(useFriendGroupsStore.getState().fetchRunning).toBe(false);
    });

    it('force refreshes every friend after clearing the cached groups', async () => {
        mocks.getSnapshots.mockResolvedValue([
            {
                userId: 'usr_a',
                groups: [{ id: 'grp_1', name: 'Group One' }],
                updatedAt: ''
            }
        ]);
        mocks.getUserGroups.mockResolvedValue([group('grp_2', 'Group Two')]);
        setRoster({
            usr_a: { id: 'usr_a', displayName: 'Friend A' }
        } as unknown as FriendRosterById);

        await loadFriendGroups();
        expect(getFriendGroups().has('grp_1')).toBe(true);

        refreshFriendGroups();

        await vi.waitFor(() =>
            expect(mocks.getUserGroups).toHaveBeenCalledWith({
                userId: 'usr_a',
                force: true
            })
        );
        await vi.waitFor(() =>
            expect(getFriendGroups().has('grp_2')).toBe(true)
        );
        expect(getFriendGroups().has('grp_1')).toBe(false);
    });

    it('only fetches member counts for groups it does not know yet', async () => {
        mocks.getSnapshots.mockResolvedValue([
            {
                userId: 'usr_a',
                groups: [
                    { id: 'grp_1', name: 'Group One' },
                    { id: 'grp_2', name: 'Group Two' }
                ],
                updatedAt: ''
            }
        ]);
        mocks.getGroupProfile.mockImplementation(
            ({ groupId }: { groupId: string }) =>
                Promise.resolve({ memberCount: groupId === 'grp_1' ? 10 : 20 })
        );
        setRoster({
            usr_a: { id: 'usr_a', displayName: 'Friend A' }
        } as unknown as FriendRosterById);
        await loadFriendGroups();

        ensureMemberCounts([{ id: 'grp_1' }, { id: 'grp_2' }]);
        await vi.waitFor(() =>
            expect(mocks.getGroupProfile).toHaveBeenCalledTimes(2)
        );
        expect(getFriendGroupMemberCounts().get('grp_1')).toBe(10);
        expect(getFriendGroupMemberCounts().get('grp_2')).toBe(20);

        // 已知的群组不重复请求。
        ensureMemberCounts([{ id: 'grp_1' }, { id: 'grp_2' }]);
        expect(mocks.getGroupProfile).toHaveBeenCalledTimes(2);
    });

    it('drops in-memory state when the account changes', async () => {
        mocks.getSnapshots.mockResolvedValue([
            {
                userId: 'usr_a',
                groups: [{ id: 'grp_1', name: 'Group One' }],
                updatedAt: ''
            }
        ]);
        setRoster({
            usr_a: { id: 'usr_a', displayName: 'Friend A' }
        } as unknown as FriendRosterById);
        await loadFriendGroups();
        expect(getFriendGroups().size).toBe(1);

        mocks.runtimeState.auth.currentUserId = 'usr_other';
        mocks.getSnapshots.mockResolvedValue([]);
        setRoster({} as unknown as FriendRosterById);
        await loadFriendGroups();

        expect(getFriendGroups().size).toBe(0);
        expect(useFriendGroupsStore.getState().loaded).toBe(true);
    });
});
