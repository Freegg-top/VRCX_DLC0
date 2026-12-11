import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useFriendLocationTimeStore } from '@/state/friendLocationTimeStore';
import { useFriendLogStore } from '@/state/friendLogStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { usePreferencesStore } from '@/state/preferencesStore';
import { useSecondaryFriendRosterStore } from '@/state/secondaryFriendRosterStore';
import { useShellStore } from '@/state/shellStore';
import { useUserFactsStore } from '@/state/userFactsStore';

import {
    flushRealtimeRosterUpdates,
    flushSecondaryRosterUpdates,
    queueRealtimeFriendRosterUpdate,
    queueRealtimeUserFactsUpdate,
    queueSecondaryFriendRosterUpdate,
    resetRealtimeRosterUpdates
} from './realtimeRosterUpdateQueue';

function seedRoster(currentUserId: string) {
    useFriendRosterStore.getState().setRosterSnapshot({
        currentUserId,
        friendsById: {
            usr_friend: {
                id: 'usr_friend',
                displayName: 'Friend'
            }
        }
    });
}

function friendPatch(displayName: string) {
    return [
        {
            userId: 'usr_friend',
            patch: { id: 'usr_friend', displayName }
        }
    ];
}

describe('realtimeRosterUpdateQueue', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        useFriendRosterStore.getState().resetRoster();
        useFriendLocationTimeStore.getState().reset();
        useUserFactsStore.getState().resetUserFacts();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        useFriendLogStore.setState({ pendingOwnerUserIds: [] });
        usePreferencesStore.setState({ friendLogNotificationDot: true });
        resetRealtimeRosterUpdates();
        seedRoster('usr_self');
    });

    afterEach(() => {
        resetRealtimeRosterUpdates();
        vi.useRealTimers();
    });

    it('applies the first update immediately and coalesces the burst that follows', () => {
        queueRealtimeFriendRosterUpdate(friendPatch('First'), false);
        expect(
            useFriendRosterStore.getState().friendsById.usr_friend.displayName
        ).toBe('First');

        queueRealtimeFriendRosterUpdate(friendPatch('Second'), false);
        queueRealtimeUserFactsUpdate([
            {
                id: 'usr_friend',
                endpoint: 'https://api.example.test',
                displayName: 'Second'
            }
        ]);
        queueRealtimeFriendRosterUpdate(friendPatch('Third'), false);
        expect(
            useFriendRosterStore.getState().friendsById.usr_friend.displayName
        ).toBe('First');

        vi.advanceTimersByTime(500);
        expect(
            useFriendRosterStore.getState().friendsById.usr_friend.displayName
        ).toBe('Third');
        expect(
            useUserFactsStore.getState().usersByKey[
                'https://api.example.test::usr_friend'
            ]
        ).toMatchObject({ displayName: 'Second' });
    });

    it('records the friend log pending owner only when its setting is on', () => {
        useShellStore.setState({ notifiedMenus: [] });
        usePreferencesStore.setState({ friendLogNotificationDot: false });
        queueRealtimeFriendRosterUpdate(friendPatch('Renamed'), true);
        expect(useFriendLogStore.getState().pendingOwnerUserIds).toEqual([]);

        vi.advanceTimersByTime(500);
        usePreferencesStore.setState({ friendLogNotificationDot: true });
        queueRealtimeFriendRosterUpdate(friendPatch('Renamed again'), true);
        flushRealtimeRosterUpdates();
        // 待读记在名册主人（活跃账号）名下，不再写全局 notifiedMenus。
        expect(useFriendLogStore.getState().pendingOwnerUserIds).toEqual([
            'usr_self'
        ]);
        expect(useShellStore.getState().notifiedMenus).not.toContain(
            'friend-log'
        );
    });

    it('drops buffered updates when the roster owner changed', () => {
        queueRealtimeFriendRosterUpdate(friendPatch('First'), false);
        queueRealtimeFriendRosterUpdate(friendPatch('Buffered'), false);

        seedRoster('usr_other');
        flushRealtimeRosterUpdates();

        expect(
            useFriendRosterStore.getState().friendsById.usr_friend.displayName
        ).toBe('Friend');
    });

    it('atomically applies the latest complete location-time snapshot with its patches', () => {
        queueRealtimeFriendRosterUpdate(friendPatch('First'), false, [
            {
                userId: 'usr_friend',
                location: 'wrld_first:1',
                source: 'realtime',
                sinceMs: 1_700_000_000_000
            },
            {
                userId: 'usr_removed',
                location: 'wrld_removed:1',
                source: 'realtime',
                sinceMs: 1_700_000_000_000
            }
        ]);
        queueRealtimeFriendRosterUpdate(friendPatch('Second'), false, [
            {
                userId: 'usr_friend',
                location: 'wrld_second:2',
                source: 'realtime',
                sinceMs: 1_700_000_100_000
            }
        ]);

        flushRealtimeRosterUpdates();

        expect(
            useFriendRosterStore.getState().friendsById.usr_friend.displayName
        ).toBe('Second');
        expect(useFriendLocationTimeStore.getState().byUserId).toEqual({
            usr_friend: {
                location: 'wrld_second:2',
                source: 'realtime',
                sinceMs: 1_700_000_100_000
            }
        });
    });

    it('applies an empty snapshot as an explicit clear', () => {
        useFriendLocationTimeStore.getState().replaceSnapshot([
            {
                userId: 'usr_friend',
                location: 'wrld_old:1',
                source: 'realtime',
                sinceMs: 1_700_000_000_000
            }
        ]);

        queueRealtimeFriendRosterUpdate([], false, []);

        expect(useFriendLocationTimeStore.getState().byUserId).toEqual({});
    });

    it('coalesces secondary account patches per owner without touching the active roster', () => {
        queueSecondaryFriendRosterUpdate(
            'usr_other',
            [{ userId: 'usr_friend', record: { displayName: 'First' } }],
            3
        );
        // 首次入队立即落地（与活跃账号队列同款语义）。
        expect(
            useSecondaryFriendRosterStore.getState().rostersByOwner.usr_other
                ?.rowsById.usr_friend.displayName
        ).toBe('First');

        queueSecondaryFriendRosterUpdate(
            'usr_other',
            [{ userId: 'usr_friend', record: { displayName: 'Second' } }],
            3
        );
        queueSecondaryFriendRosterUpdate(
            'usr_other',
            [{ userId: 'usr_friend', record: { displayName: 'Third' } }],
            3
        );
        expect(
            useSecondaryFriendRosterStore.getState().rostersByOwner.usr_other
                ?.rowsById.usr_friend.displayName
        ).toBe('First');

        vi.advanceTimersByTime(500);
        expect(
            useSecondaryFriendRosterStore.getState().rostersByOwner.usr_other
                ?.rowsById.usr_friend.displayName
        ).toBe('Third');
        // 活跃账号名册完全不受影响。
        expect(
            useFriendRosterStore.getState().friendsById.usr_friend.displayName
        ).toBe('Friend');
    });

    it('keeps each secondary owner on its own coalescing window', () => {
        queueSecondaryFriendRosterUpdate(
            'usr_other',
            [{ userId: 'usr_a', record: { displayName: 'Other' } }],
            1
        );
        queueSecondaryFriendRosterUpdate(
            'usr_third',
            [{ userId: 'usr_b', record: { displayName: 'Third' } }],
            1
        );
        queueSecondaryFriendRosterUpdate(
            'usr_other',
            [{ userId: 'usr_a', record: { displayName: 'Other 2' } }],
            1
        );

        // 只 flush 一个 owner：另一个账号的缓冲仍在窗口里。
        flushSecondaryRosterUpdates('usr_other');
        expect(
            useSecondaryFriendRosterStore.getState().rostersByOwner.usr_other
                ?.rowsById.usr_a.displayName
        ).toBe('Other 2');
        expect(
            useSecondaryFriendRosterStore.getState().rostersByOwner.usr_third
                ?.rowsById.usr_b.displayName
        ).toBe('Third');
    });

    it('drops a buffered secondary batch whose generation went backwards', () => {
        queueSecondaryFriendRosterUpdate(
            'usr_other',
            [{ userId: 'usr_a', record: { displayName: 'First' } }],
            1
        );
        queueSecondaryFriendRosterUpdate(
            'usr_other',
            [{ userId: 'usr_a', record: { displayName: 'Newer' } }],
            8
        );
        queueSecondaryFriendRosterUpdate(
            'usr_other',
            [{ userId: 'usr_a', record: { displayName: 'Stale' } }],
            4
        );

        flushSecondaryRosterUpdates('usr_other');
        expect(
            useSecondaryFriendRosterStore.getState().rostersByOwner.usr_other
                ?.rowsById.usr_a.displayName
        ).toBe('Newer');
    });
});
