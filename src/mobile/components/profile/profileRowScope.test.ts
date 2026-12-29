import { describe, expect, it } from 'vitest';

import type { FriendRecord } from '@/domain/friends/types';

import type { AccountFriendEntry } from '../../bindings';
import {
    resolveProfileDataIdentity,
    resolveProfileRowOwner
} from './profileRowScope';

const ACTIVE_ROW: FriendRecord = {
    id: 'usr_friend',
    displayName: 'Friend',
    username: 'friend',
    status: 'active',
    statusDescription: '',
    iconUrl: '',
    tags: [],
    $presence: { kind: 'offline', sinceMs: null },
    $trustLevel: '',
    $friendNumber: 0,
    $trustClass: '',
    $trustSortNum: 0,
    $isModerator: false,
    $isTroll: false,
    $isProbableTroll: false,
    $platform: ''
};

const SECONDARY_ROW: FriendRecord = {
    ...ACTIVE_ROW,
    $secondaryRosterRow: true
} as FriendRecord;

function accountEntry(userId: string): AccountFriendEntry {
    return {
        userId,
        displayName: 'Friend',
        avatarUrl: '',
        friendNumber: 0
    };
}

const EMPTY_ROSTERS: Record<string, { rowsById: Record<string, never> }> = {};
const EMPTY_LIVE: Record<string, { rowsById: Record<string, never> }> = {};

describe('resolveProfileRowOwner', () => {
    it('attributes the active account roster row to the active account', () => {
        expect(
            resolveProfileRowOwner({
                friendId: 'usr_friend',
                displayRow: ACTIVE_ROW,
                activeUserId: 'usr_self',
                order: ['usr_self', 'usr_other'],
                rostersByOwner: EMPTY_ROSTERS,
                liveRowsByOwner: EMPTY_LIVE
            })
        ).toBe('usr_self');
    });

    it('attributes a synthesized row to the first secondary account holding it', () => {
        expect(
            resolveProfileRowOwner({
                friendId: 'usr_friend',
                displayRow: SECONDARY_ROW,
                activeUserId: 'usr_self',
                order: ['usr_self', 'usr_other', 'usr_third'],
                rostersByOwner: {
                    usr_other: { rowsById: {} },
                    usr_third: {
                        rowsById: {
                            usr_friend: accountEntry('usr_friend')
                        }
                    }
                },
                liveRowsByOwner: EMPTY_LIVE
            })
        ).toBe('usr_third');
    });

    it('accepts a realtime secondary row as an owner too', () => {
        expect(
            resolveProfileRowOwner({
                friendId: 'usr_friend',
                displayRow: SECONDARY_ROW,
                activeUserId: 'usr_self',
                order: ['usr_self', 'usr_other'],
                rostersByOwner: EMPTY_ROSTERS,
                liveRowsByOwner: {
                    usr_other: {
                        rowsById: {
                            usr_friend: {
                                userId: 'usr_friend',
                                displayName: 'Friend',
                                presence: null
                            }
                        }
                    }
                }
            })
        ).toBe('usr_other');
    });

    it('returns null when nobody owns the row', () => {
        expect(
            resolveProfileRowOwner({
                friendId: 'usr_stranger',
                displayRow: undefined,
                activeUserId: 'usr_self',
                order: ['usr_self', 'usr_other'],
                rostersByOwner: EMPTY_ROSTERS,
                liveRowsByOwner: EMPTY_LIVE
            })
        ).toBeNull();
    });
});

describe('resolveProfileDataIdentity', () => {
    it('keeps the session identity in single-account mode', () => {
        expect(
            resolveProfileDataIdentity({
                mode: 'single',
                focusedUserId: null,
                activeUserId: 'usr_self',
                rowOwnerUserId: null
            })
        ).toEqual({
            ok: true,
            actingUserId: null,
            ownerUserIds: null,
            ownerUserId: 'usr_self',
            readOnly: false
        });
    });

    it('acts as the focused account in focused mode', () => {
        expect(
            resolveProfileDataIdentity({
                mode: 'focused',
                focusedUserId: 'usr_other',
                activeUserId: 'usr_self',
                rowOwnerUserId: 'usr_other'
            })
        ).toEqual({
            ok: true,
            actingUserId: 'usr_other',
            ownerUserIds: ['usr_other'],
            ownerUserId: 'usr_other',
            readOnly: false
        });
    });

    it('is read-only and row-scoped in the merged view', () => {
        expect(
            resolveProfileDataIdentity({
                mode: 'aggregate',
                focusedUserId: null,
                activeUserId: 'usr_self',
                rowOwnerUserId: 'usr_other'
            })
        ).toEqual({
            ok: true,
            actingUserId: 'usr_other',
            ownerUserIds: ['usr_other'],
            ownerUserId: 'usr_other',
            readOnly: true
        });
    });

    it('refuses when the merged view row has no owner', () => {
        expect(
            resolveProfileDataIdentity({
                mode: 'aggregate',
                focusedUserId: null,
                activeUserId: 'usr_self',
                rowOwnerUserId: null
            })
        ).toEqual({ ok: false, reason: 'missing-owner' });
    });
});
