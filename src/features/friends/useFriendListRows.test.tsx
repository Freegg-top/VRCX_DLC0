// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FriendRecord, FriendRosterById } from '@/domain/friends/types';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useFriendStatsStore } from '@/state/friendStatsStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSecondaryFriendRosterStore } from '@/state/secondaryFriendRosterStore';
import {
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';
import { onlinePresence } from '@/test/presenceFixtures';

import { useFriendListRows } from './useFriendListRows';

vi.mock('@/platform/tauri/bindings', async () =>
    (await import('@/test/mockCommands')).mockBindingsModule()
);

import { commands } from '@/platform/tauri/bindings';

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

function seedSecondaryRoster(
    ownerUserId: string,
    friends: { userId: string; displayName: string }[]
) {
    useSecondaryFriendRosterStore.getState().hydrateRosters([
        {
            ownerUserId,
            friends: friends.map((friend) => ({
                ...friend,
                state: 'online',
                location: 'wrld_other:1'
            }))
        }
    ]);
}

function renderRows() {
    return renderHook(() =>
        useFriendListRows({
            activeSearchFilterIds: new Set<string>(),
            favoritesOnly: false,
            searchQuery: ''
        })
    );
}

describe('useFriendListRows', () => {
    beforeEach(() => {
        vi.clearAllMocks();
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
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: 'usr_self',
            currentUserEndpoint: 'https://api.vrchat.cloud/api/1',
            currentUserSnapshot: null
        });
        vi.mocked(commands.appMemoListUsers).mockResolvedValue([]);
        vi.mocked(commands.appMemoListUserNotes).mockResolvedValue([]);
        vi.mocked(commands.appFriendProfileBioList).mockResolvedValue([]);
    });

    afterEach(() => {
        cleanup();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        resetOwnerScopeStores();
    });

    it('lists the active roster for single-account users', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        seedActiveRoster({ usr_a: activeFriend('usr_a', 'A') });

        const { result } = renderRows();

        expect(result.current.rosterRows.map((row) => row.id)).toEqual([
            'usr_a'
        ]);
        await waitFor(() =>
            expect(commands.appFriendProfileBioList).toHaveBeenCalledWith(
                'usr_self'
            )
        );
        expect(commands.appMemoListUserNotes).toHaveBeenCalledWith('usr_self');
    });

    it('lists only the focused account roster and reads notes for that account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        seedActiveRoster({ usr_a: activeFriend('usr_a', 'A') });
        seedSecondaryRoster('usr_other', [
            { userId: 'usr_b', displayName: 'B' }
        ]);
        useAccountScopeStore.getState().setFocusedUserId('usr_other');

        const { result } = renderRows();

        expect(result.current.rosterRows.map((row) => row.id)).toEqual([
            'usr_b'
        ]);
        expect(result.current.rosterRows[0]?.displayName).toBe('B');
        await waitFor(() =>
            expect(commands.appFriendProfileBioList).toHaveBeenCalledWith(
                'usr_other'
            )
        );
        expect(commands.appMemoListUserNotes).toHaveBeenCalledWith('usr_other');
    });

    it('keeps active-account stats on active rows and off focused-account rows', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        seedActiveRoster({ usr_a: activeFriend('usr_a', 'A') });
        seedSecondaryRoster('usr_other', [
            { userId: 'usr_b', displayName: 'B' }
        ]);
        useFriendStatsStore.getState().replaceStats('usr_self', {
            usr_a: { joinCount: 3, mutualCount: 0, mutualOptedOut: false },
            usr_b: { joinCount: 9, mutualCount: 0, mutualOptedOut: false }
        });

        const view = renderRows();
        expect(view.result.current.rosterRows[0]?.$joinCount).toBe(3);

        act(() => {
            useAccountScopeStore.getState().setFocusedUserId('usr_other');
        });
        view.rerender();

        // 聚焦副号：统计只有活跃账号这一份，不能挂到副号的行上。
        expect(view.result.current.rosterRows[0]?.id).toBe('usr_b');
        expect(view.result.current.rosterRows[0]?.$joinCount).toBeUndefined();
    });

    // 上游新增：好友资料批量加载进行中 / 结束后重拉签名链接。
    it('reloads stored bio links once loading friend details finishes', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        seedActiveRoster({
            usr_friend: activeFriend('usr_friend', 'Friend')
        });
        vi.mocked(commands.appFriendProfileBioList).mockResolvedValueOnce([]);

        const { result } = renderRows();

        await waitFor(() =>
            expect(commands.appFriendProfileBioList).toHaveBeenCalledTimes(1)
        );
        expect(result.current.rosterRows[0]?.bioLinks).toBeUndefined();

        vi.mocked(commands.appFriendProfileBioList).mockResolvedValue([
            {
                userId: 'usr_friend',
                bio: 'hello',
                bioLinks: ['https://x.com/friend']
            }
        ]);
        act(() => {
            useRuntimeStore.getState().setFriendProfileLoadState({
                status: 'running'
            });
        });
        act(() => {
            useRuntimeStore.getState().setFriendProfileLoadState({
                status: 'completed'
            });
        });

        await waitFor(() =>
            expect(result.current.rosterRows[0]?.bioLinks).toEqual([
                'https://x.com/friend'
            ])
        );
    });
});
