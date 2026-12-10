// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FriendRecord, FriendRosterById } from '@/domain/friends/types';
import {
    commands,
    type FriendAvatarDeletedStatus,
    type FriendAvatarUsageRow
} from '@/platform/tauri/bindings';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useSecondaryFriendRosterStore } from '@/state/secondaryFriendRosterStore';
import {
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';
import { onlinePresence } from '@/test/presenceFixtures';

import { useFriendAvatars, useFriendAvatarsRoster } from './useFriendAvatars';

vi.mock('@/platform/tauri/bindings', async () =>
    (await import('@/test/mockCommands')).mockBindingsModule()
);

function usageRow(
    overrides: Partial<FriendAvatarUsageRow>
): FriendAvatarUsageRow {
    return {
        userId: 'usr_friend',
        displayName: 'Friend',
        ownerId: 'usr_friend',
        avatarName: 'Avatar',
        thumbnailUrl: '',
        imageUrl: '',
        firstSeenAt: '2026-11-01T00:00:00.000Z',
        lastSeenAt: '2026-11-20T00:00:00.000Z',
        useCount: 1,
        ...overrides
    };
}

const rows: FriendAvatarUsageRow[] = [
    usageRow({
        avatarName: 'Deleted One',
        thumbnailUrl: 'https://api.vrchat.cloud/api/1/image/file_gone/1/256'
    }),
    usageRow({
        avatarName: 'Live One',
        thumbnailUrl: 'https://api.vrchat.cloud/api/1/image/file_live/1/256'
    })
];

const deletedStatus: FriendAvatarDeletedStatus = {
    probeKey: 'file_gone',
    probeKind: 'file',
    deleted: true,
    probedAt: '2026-12-01T00:00:00.000Z'
};

const aliveStatus: FriendAvatarDeletedStatus = {
    probeKey: 'file_live',
    probeKind: 'file',
    deleted: false,
    probedAt: '2026-12-01T00:00:00.000Z'
};

/** 用假时钟推进，让待处理的 promise 与微任务先跑完。 */
async function settle(hook: {
    result: { current: ReturnType<typeof useFriendAvatars> };
}) {
    await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
    });
    void hook;
}

async function flushProbes() {
    await act(async () => {
        await vi.advanceTimersByTimeAsync(1500);
    });
}

describe('useFriendAvatars', () => {
    beforeEach(() => {
        vi.mocked(commands.appFriendAvatarUsage).mockReset();
        vi.mocked(commands.appFriendAvatarDeleted).mockReset();
        vi.mocked(commands.appFriendAvatarProbeDeletion).mockReset();
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
        cleanup();
    });

    it('loads usage rows for the selected friend and exposes them sorted', async () => {
        vi.mocked(commands.appFriendAvatarUsage).mockResolvedValue(rows);
        vi.mocked(commands.appFriendAvatarDeleted).mockResolvedValue([]);

        const hook = renderHook(() => useFriendAvatars('usr_friend'));
        await settle(hook);

        expect(commands.appFriendAvatarUsage).toHaveBeenCalledWith(
            'usr_friend',
            null
        );
        expect(hook.result.current.rows.map((row) => row.avatarName)).toEqual(
            expect.arrayContaining(['Deleted One', 'Live One'])
        );
    });

    it('marks a row deleted only after its cached 404 probe result arrives', async () => {
        vi.mocked(commands.appFriendAvatarUsage).mockResolvedValue(rows);
        vi.mocked(commands.appFriendAvatarDeleted).mockResolvedValue([
            deletedStatus
        ]);

        const hook = renderHook(() => useFriendAvatars('usr_friend'));
        await settle(hook);
        await flushProbes();

        const deleted = hook.result.current.rows.find(
            (row) => row.avatarName === 'Deleted One'
        );
        const live = hook.result.current.rows.find(
            (row) => row.avatarName === 'Live One'
        );
        expect(deleted?.isDeleted).toBe(true);
        expect(live?.isDeleted).toBe(false);
        // 已删除条目排到最后。
        expect(hook.result.current.rows[1].avatarName).toBe('Deleted One');
    });

    it('probes uncached keys lazily and only a 404 marks deletion', async () => {
        vi.mocked(commands.appFriendAvatarUsage).mockResolvedValue(rows);
        // 缓存查不到（空数组），触发逐条懒探测。
        vi.mocked(commands.appFriendAvatarDeleted).mockResolvedValue([]);
        vi.mocked(commands.appFriendAvatarProbeDeletion).mockImplementation(
            async (probeKey: string) =>
                probeKey === 'file_gone' ? deletedStatus : aliveStatus
        );

        const hook = renderHook(() => useFriendAvatars('usr_friend'));
        await settle(hook);
        await flushProbes();

        expect(commands.appFriendAvatarProbeDeletion).toHaveBeenCalledWith(
            'file_gone',
            'file'
        );
        expect(commands.appFriendAvatarProbeDeletion).toHaveBeenCalledWith(
            'file_live',
            'file'
        );
        const deleted = hook.result.current.rows.find(
            (row) => row.avatarName === 'Deleted One'
        );
        const live = hook.result.current.rows.find(
            (row) => row.avatarName === 'Live One'
        );
        expect(deleted?.isDeleted).toBe(true);
        expect(live?.isDeleted).toBe(false);
    });

    it('keeps rows untouched when the probe transport fails', async () => {
        vi.mocked(commands.appFriendAvatarUsage).mockResolvedValue(rows);
        vi.mocked(commands.appFriendAvatarDeleted).mockResolvedValue([]);
        vi.mocked(commands.appFriendAvatarProbeDeletion).mockRejectedValue(
            new Error('network down')
        );

        const hook = renderHook(() => useFriendAvatars('usr_friend'));
        await settle(hook);
        await flushProbes();

        expect(hook.result.current.rows.every((row) => !row.isDeleted)).toBe(
            true
        );
    });

    it('resets rows when the friend is cleared', async () => {
        vi.mocked(commands.appFriendAvatarUsage).mockResolvedValue(rows);
        const hook = renderHook(
            ({ friendId }: { friendId: string }) => useFriendAvatars(friendId),
            { initialProps: { friendId: 'usr_friend' } }
        );
        await settle(hook);
        expect(hook.result.current.rows.length).toBe(2);

        hook.rerender({ friendId: '' });
        await settle(hook);

        expect(hook.result.current.rows).toEqual([]);
    });
});

function activeFriend(id: string, displayName: string): FriendRecord {
    return {
        id,
        displayName,
        username: id,
        tags: [],
        developerType: '',
        last_platform: 'standalonewindows',
        $presence: onlinePresence(),
        $trustLevel: '',
        $friendNumber: 1,
        $trustClass: '',
        $trustSortNum: 0,
        $isModerator: false,
        $isTroll: false,
        $isProbableTroll: false,
        $platform: 'standalonewindows'
    };
}

function seedActiveRoster(friendsById: FriendRosterById) {
    const ids = Object.keys(friendsById);
    useFriendRosterStore.setState({
        friendsById,
        orderedFriendIds: ids,
        onlineIds: ids,
        activeIds: [],
        offlineIds: [],
        currentUserId: 'usr_self',
        loadStatus: 'ready',
        detail: ''
    });
}

describe('useFriendAvatarsRoster', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        useFriendRosterStore.setState({
            friendsById: {},
            orderedFriendIds: [],
            onlineIds: [],
            activeIds: [],
            offlineIds: [],
            currentUserId: null,
            loadStatus: 'idle',
            detail: ''
        });
    });

    afterEach(() => {
        cleanup();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        resetOwnerScopeStores();
    });

    it('returns the active roster untouched for single-account users', () => {
        seedOwnerScopeAccounts(['usr_self']);
        const friendsById = { usr_a: activeFriend('usr_a', 'A') };
        seedActiveRoster(friendsById);

        const { result } = renderHook(() => useFriendAvatarsRoster());

        expect(result.current).toBe(friendsById);
    });

    it('offers only the focused account friends when another account is focused', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        seedActiveRoster({ usr_a: activeFriend('usr_a', 'A') });
        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    { userId: 'usr_b', displayName: 'B', state: 'online' }
                ]
            }
        ]);
        useAccountScopeStore.getState().setFocusedUserId('usr_other');

        const { result } = renderHook(() => useFriendAvatarsRoster());

        expect(Object.keys(result.current)).toEqual(['usr_b']);
        expect(result.current.usr_b?.displayName).toBe('B');
    });
});
