import { describe, expect, it } from 'vitest';

import type { PresenceView } from '@/domain/friends/presence';
import type { FriendRecord } from '@/domain/friends/types';

import {
    friendLocationWorldId,
    resolveFriendLocationInfo
} from './friendLocation';

function friendWithPresence(presence: PresenceView): FriendRecord {
    return {
        id: 'usr_test',
        displayName: 'Test',
        tags: [],
        $presence: presence,
        $trustLevel: 'User',
        $friendNumber: 0,
        $trustClass: '',
        $trustSortNum: 0,
        $isModerator: false,
        $isTroll: false,
        $isProbableTroll: false,
        $platform: ''
    } as FriendRecord;
}

function place(
    overrides: Partial<{
        isPrivate: boolean;
        isTraveling: boolean;
        isRealInstance: boolean;
        worldId: string;
        tag: string;
    }> = {}
) {
    return {
        location: {
            tag: overrides.tag ?? 'wrld_a:1~region(us)',
            isOffline: false,
            isPrivate: overrides.isPrivate ?? false,
            isTraveling: overrides.isTraveling ?? false,
            isRealInstance: overrides.isRealInstance ?? true,
            worldId: overrides.worldId ?? 'wrld_a',
            instanceId: '1',
            instanceName: '',
            accessType: 'public',
            accessTypeName: 'Public',
            region: 'us',
            shortName: '',
            userId: null,
            hiddenId: null,
            privateId: null,
            friendsId: null,
            groupId: null,
            groupAccessType: null,
            canRequestInvite: false,
            strict: false,
            ageGate: false
        },
        travelingTo: null
    };
}

describe('resolveFriendLocationInfo', () => {
    it('reports private worlds without exposing the raw tag', () => {
        const friend = friendWithPresence({
            kind: 'online',
            place: place({ isPrivate: true, isRealInstance: false }),
            platform: 'standalonewindows',
            onlineSinceMs: null
        });

        expect(resolveFriendLocationInfo(friend)).toEqual({ kind: 'private' });
        expect(friendLocationWorldId(resolveFriendLocationInfo(friend))).toBe(
            ''
        );
    });

    it('reports traveling and keeps the destination world id', () => {
        const friend = friendWithPresence({
            kind: 'online',
            place: {
                location: place({ isTraveling: true, isRealInstance: false })
                    .location,
                travelingTo: place({ worldId: 'wrld_dest', tag: 'wrld_dest:2' })
                    .location
            },
            platform: 'standalonewindows',
            onlineSinceMs: null
        });

        expect(resolveFriendLocationInfo(friend)).toEqual({
            kind: 'traveling',
            worldId: 'wrld_dest',
            tag: 'wrld_dest:2'
        });
    });

    it('resolves a real instance to its world id and tag', () => {
        const friend = friendWithPresence({
            kind: 'online',
            place: place({ worldId: 'wrld_real' }),
            platform: 'android',
            onlineSinceMs: null
        });

        expect(resolveFriendLocationInfo(friend)).toEqual({
            kind: 'world',
            worldId: 'wrld_real',
            tag: 'wrld_a:1~region(us)'
        });
    });

    it('hides non-instance locations and offline / active friends', () => {
        const nonInstance = friendWithPresence({
            kind: 'online',
            place: place({ isRealInstance: false }),
            platform: 'android',
            onlineSinceMs: null
        });
        const offline = friendWithPresence({ kind: 'offline', sinceMs: null });
        const active = friendWithPresence({ kind: 'active', platform: 'web' });

        expect(resolveFriendLocationInfo(nonInstance)).toEqual({
            kind: 'none'
        });
        expect(resolveFriendLocationInfo(offline)).toEqual({ kind: 'none' });
        expect(resolveFriendLocationInfo(active)).toEqual({ kind: 'none' });
    });
});
