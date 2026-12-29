import { describe, expect, it } from 'vitest';

import type { PresenceView } from '@/domain/friends/presence';
import type { FriendRecord, FriendRosterById } from '@/domain/friends/types';
import type { AccountIdentity } from '@/shared/accounts/identity';
import type { SecondaryFriendRow } from '@/state/secondaryFriendRosterStore';

import type { AccountFriendEntry } from '../../bindings';
import {
    accountEntryPresenceView,
    buildMobileMergedRoster,
    createAccountFriendRow,
    isFocusedActiveAccount,
    liveRowToAccountEntry,
    resolveMobileAccountScopeMode,
    resolveMobileRowActionIdentity,
    resolveOwnerIdentities,
    type MobileAccountRosterSlice
} from './mobileAccountScopeModel';

const ONLINE_PLACE = {
    tag: 'wrld_a:1~region(us)',
    isOffline: false,
    isPrivate: false,
    isTraveling: false,
    isRealInstance: true,
    worldId: 'wrld_a',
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
};

function activeRow(id: string, presence: PresenceView): FriendRecord {
    return {
        id,
        displayName: `Active ${id}`,
        username: '',
        last_platform: '',
        tags: [],
        $presence: presence,
        $trustLevel: '',
        $friendNumber: 0,
        $trustClass: '',
        $trustSortNum: 0,
        $isModerator: false,
        $isTroll: false,
        $isProbableTroll: false,
        $platform: ''
    };
}

function entry(
    userId: string,
    overrides: Partial<AccountFriendEntry> = {}
): AccountFriendEntry {
    return {
        userId,
        displayName: `Row ${userId}`,
        avatarUrl: '',
        friendNumber: 0,
        ...overrides
    };
}

function slice(entries: AccountFriendEntry[]): MobileAccountRosterSlice {
    const rowsById: Record<string, AccountFriendEntry> = {};
    for (const row of entries) {
        rowsById[row.userId] = row;
    }
    return { rowsById };
}

const ONLINE: PresenceView = {
    kind: 'online',
    place: { location: ONLINE_PLACE, travelingTo: null },
    platform: '',
    onlineSinceMs: null
};
const OFFLINE: PresenceView = { kind: 'offline', sinceMs: null };

describe('resolveMobileAccountScopeMode', () => {
    it('falls back to single when the master switch is off or there is one account', () => {
        expect(
            resolveMobileAccountScopeMode({
                multiAccountEnabled: false,
                accountCount: 3,
                focusedUserId: 'usr_b'
            })
        ).toBe('single');
        expect(
            resolveMobileAccountScopeMode({
                multiAccountEnabled: true,
                accountCount: 1,
                focusedUserId: null
            })
        ).toBe('single');
    });

    it('is aggregate when multi-account UI is visible and nothing is focused', () => {
        expect(
            resolveMobileAccountScopeMode({
                multiAccountEnabled: true,
                accountCount: 2,
                focusedUserId: null
            })
        ).toBe('aggregate');
    });

    it('is focused even when the focused account is the active one', () => {
        expect(
            resolveMobileAccountScopeMode({
                multiAccountEnabled: true,
                accountCount: 2,
                focusedUserId: 'usr_a'
            })
        ).toBe('focused');
    });
});

describe('isFocusedActiveAccount', () => {
    it('only matches the active account', () => {
        expect(
            isFocusedActiveAccount({
                focusedUserId: 'usr_a',
                activeUserId: 'usr_a'
            })
        ).toBe(true);
        expect(
            isFocusedActiveAccount({
                focusedUserId: 'usr_b',
                activeUserId: 'usr_a'
            })
        ).toBe(false);
        expect(
            isFocusedActiveAccount({
                focusedUserId: null,
                activeUserId: 'usr_a'
            })
        ).toBe(false);
    });
});

describe('resolveMobileRowActionIdentity', () => {
    it('never switches identity in single-account mode', () => {
        expect(
            resolveMobileRowActionIdentity({
                mode: 'single',
                focusedUserId: null,
                activeUserId: 'usr_a',
                rowOwnerUserId: null
            })
        ).toEqual({ ok: true, actingUserId: undefined });
    });

    it('acts as the focused account, and stays on the main session for the active one', () => {
        expect(
            resolveMobileRowActionIdentity({
                mode: 'focused',
                focusedUserId: 'usr_b',
                activeUserId: 'usr_a',
                rowOwnerUserId: null
            })
        ).toEqual({ ok: true, actingUserId: 'usr_b' });
        expect(
            resolveMobileRowActionIdentity({
                mode: 'focused',
                focusedUserId: 'usr_a',
                activeUserId: 'usr_a',
                rowOwnerUserId: null
            })
        ).toEqual({ ok: true, actingUserId: undefined });
    });

    it('follows the row owner in aggregate, and refuses rows without an owner', () => {
        expect(
            resolveMobileRowActionIdentity({
                mode: 'aggregate',
                focusedUserId: null,
                activeUserId: 'usr_a',
                rowOwnerUserId: 'usr_b'
            })
        ).toEqual({ ok: true, actingUserId: 'usr_b' });
        expect(
            resolveMobileRowActionIdentity({
                mode: 'aggregate',
                focusedUserId: null,
                activeUserId: 'usr_a',
                rowOwnerUserId: 'usr_a'
            })
        ).toEqual({ ok: true, actingUserId: undefined });
        expect(
            resolveMobileRowActionIdentity({
                mode: 'aggregate',
                focusedUserId: null,
                activeUserId: 'usr_a',
                rowOwnerUserId: '   '
            })
        ).toEqual({ ok: false, reason: 'missing-owner' });
    });
});

describe('accountEntryPresenceView', () => {
    it('degrades to offline when the owner was explicitly set offline', () => {
        expect(
            accountEntryPresenceView(
                entry('usr_x', { state: 'online', location: 'wrld_a:1' }),
                true,
                true
            )
        ).toEqual({ kind: 'offline', sinceMs: null });
    });

    it('keeps the last known state of the row', () => {
        expect(
            accountEntryPresenceView(
                entry('usr_x', { state: 'online', location: 'wrld_a:1' }),
                false
            ).kind
        ).toBe('online');
        expect(
            accountEntryPresenceView(entry('usr_x', { state: 'offline' }), true)
        ).toEqual({ kind: 'offline', sinceMs: null });
    });

    it('falls back to the owner channel state when the row has no history', () => {
        expect(accountEntryPresenceView(entry('usr_x'), true)).toEqual({
            kind: 'active',
            platform: ''
        });
        expect(accountEntryPresenceView(entry('usr_x'), false)).toEqual({
            kind: 'offline',
            sinceMs: null
        });
    });

    it('treats an online row without a real location as active', () => {
        expect(
            accountEntryPresenceView(
                entry('usr_x', { state: 'online', location: 'offline' }),
                true
            )
        ).toEqual({ kind: 'active', platform: '' });
    });
});

describe('createAccountFriendRow', () => {
    it('marks the row as synthesized and never invents empty profile fields', () => {
        const row = createAccountFriendRow(
            entry('usr_x', {
                displayName: 'Row X',
                avatarUrl: 'https://example.invalid/a.png',
                status: 'busy',
                statusDescription: '  hi  ',
                trustLevel: 'Known User',
                lastSeenAt: '2026-12-10T08:00:00.000Z'
            }),
            true
        );
        expect(row.id).toBe('usr_x');
        expect(row.displayName).toBe('Row X');
        expect(row.iconUrl).toBe('https://example.invalid/a.png');
        expect(row.status).toBe('busy');
        expect(row.statusDescription).toBe('hi');
        expect(row.$trustLevel).toBe('Known User');
        expect(row.last_activity).toBe('2026-12-10T08:00:00.000Z');
        expect(row.$secondaryRosterRow).toBe(true);
        expect(row.tags).toBeUndefined();
        expect('iconFrame' in row).toBe(false);
    });
});

describe('buildMobileMergedRoster', () => {
    const activeFriendsById: FriendRosterById = {
        usr_shared: activeRow('usr_shared', OFFLINE),
        usr_active_only: activeRow('usr_active_only', ONLINE)
    };

    const baseInput = {
        activeUserId: 'usr_a',
        friendsById: activeFriendsById,
        onlineIds: ['usr_active_only'],
        activeIds: [] as string[],
        offlineIds: ['usr_shared'],
        orderedFriendIds: ['usr_active_only', 'usr_shared'],
        isOwnerOnline: () => true,
        isOwnerExplicitlyOffline: () => false
    };

    it('passes the active roster through for a single account', () => {
        const roster = buildMobileMergedRoster({
            ...baseInput,
            accountOrder: ['usr_a'],
            rostersByOwner: {},
            focusedUserId: null
        });
        expect(roster.scope).toBe('active');
        expect(roster.isMerged).toBe(false);
        expect(roster.ownersByFriendId).toBeNull();
        expect(roster.friendsById).toBe(activeFriendsById);
    });

    it('passes the active roster through when the focused account is the active one', () => {
        const roster = buildMobileMergedRoster({
            ...baseInput,
            accountOrder: ['usr_a', 'usr_b'],
            rostersByOwner: {
                usr_b: slice([entry('usr_b_only', { state: 'online' })])
            },
            focusedUserId: 'usr_a'
        });
        expect(roster.scope).toBe('active');
        expect(roster.orderedFriendIds).toEqual([
            'usr_active_only',
            'usr_shared'
        ]);
    });

    it('shows only the focused account slice, and never falls back to the merge', () => {
        const roster = buildMobileMergedRoster({
            ...baseInput,
            accountOrder: ['usr_a', 'usr_b'],
            rostersByOwner: {
                usr_b: slice([
                    entry('usr_b_only', {
                        state: 'online',
                        location: 'wrld_a:1'
                    }),
                    entry('usr_b_offline', { state: 'offline' })
                ])
            },
            focusedUserId: 'usr_b'
        });
        expect(roster.scope).toBe('focused');
        expect(roster.ownersByFriendId).toBeNull();
        expect(roster.orderedFriendIds).toEqual([
            'usr_b_only',
            'usr_b_offline'
        ]);
        expect(roster.friendsById.usr_shared).toBeUndefined();
    });

    it('gives an empty roster when the focused account has no slice', () => {
        const roster = buildMobileMergedRoster({
            ...baseInput,
            accountOrder: ['usr_a', 'usr_b'],
            rostersByOwner: {},
            focusedUserId: 'usr_b'
        });
        expect(roster.scope).toBe('focused');
        expect(roster.orderedFriendIds).toEqual([]);
        expect(Object.keys(roster.friendsById)).toHaveLength(0);
    });

    it('merges across accounts, keeping one row per friend and listing owners in account order', () => {
        const roster = buildMobileMergedRoster({
            ...baseInput,
            accountOrder: ['usr_a', 'usr_b'],
            rostersByOwner: {
                usr_b: slice([
                    // 共友：副号这一行在线，按档位决胜选副号的行。
                    entry('usr_shared', {
                        displayName: 'Shared from B',
                        state: 'online',
                        location: 'wrld_a:1'
                    }),
                    entry('usr_b_only', { state: 'offline' })
                ])
            },
            focusedUserId: null
        });
        expect(roster.scope).toBe('merged');
        expect(roster.isMerged).toBe(true);
        expect(roster.orderedFriendIds).toEqual([
            'usr_active_only',
            'usr_shared',
            'usr_b_only'
        ]);
        expect(roster.friendsById.usr_shared.displayName).toBe('Shared from B');
        expect(roster.ownersByFriendId?.usr_shared).toEqual(['usr_a', 'usr_b']);
        expect(roster.ownersByFriendId?.usr_b_only).toEqual(['usr_b']);
        // 活跃账号的行原引用透传。
        expect(roster.friendsById.usr_active_only).toBe(
            activeFriendsById.usr_active_only
        );
    });

    it('prefers the active account row on the same presence bucket', () => {
        const roster = buildMobileMergedRoster({
            ...baseInput,
            accountOrder: ['usr_a', 'usr_b'],
            rostersByOwner: {
                usr_b: slice([
                    entry('usr_shared', {
                        displayName: 'Shared from B',
                        state: 'offline'
                    })
                ])
            },
            focusedUserId: null
        });
        expect(roster.friendsById.usr_shared).toBe(
            activeFriendsById.usr_shared
        );
    });

    it('degrades rows of an explicitly offline owner', () => {
        const roster = buildMobileMergedRoster({
            ...baseInput,
            accountOrder: ['usr_a', 'usr_b'],
            rostersByOwner: {
                usr_b: slice([
                    entry('usr_b_only', {
                        state: 'online',
                        location: 'wrld_a:1'
                    })
                ])
            },
            isOwnerExplicitlyOffline: (owner) => owner === 'usr_b',
            focusedUserId: null
        });
        expect(roster.friendsById.usr_b_only.$presence).toEqual({
            kind: 'offline',
            sinceMs: null
        });
        expect(roster.offlineIds).toContain('usr_b_only');
    });
});

describe('resolveOwnerIdentities', () => {
    const identitiesById: Record<string, AccountIdentity> = {
        usr_a: {
            userId: 'usr_a',
            slot: 1,
            abbreviation: 'PA',
            abbreviationKind: 'latin'
        },
        usr_b: {
            userId: 'usr_b',
            slot: 2,
            abbreviation: '第',
            abbreviationKind: 'cjk'
        }
    };

    it('keeps the account display order and drops unknown owners', () => {
        expect(
            resolveOwnerIdentities({
                owners: ['usr_b', 'usr_a', 'usr_missing'],
                order: ['usr_a', 'usr_b'],
                identitiesById
            }).map((identity) => identity.userId)
        ).toEqual(['usr_a', 'usr_b']);
    });

    it('returns an empty list without owners', () => {
        expect(
            resolveOwnerIdentities({
                owners: null,
                order: ['usr_a'],
                identitiesById
            })
        ).toEqual([]);
    });
});

describe('live second-channel rows', () => {
    function liveRow(
        userId: string,
        overrides: Partial<SecondaryFriendRow> = {}
    ): SecondaryFriendRow {
        return {
            userId,
            displayName: `Live ${userId}`,
            avatarUrl: null,
            presence: null,
            ...overrides
        };
    }

    it('maps a live row onto the persisted entry shape, falling back per field', () => {
        const base = entry('usr_x', {
            displayName: 'Persisted',
            avatarUrl: 'https://example.invalid/p.png',
            state: 'offline',
            statusDescription: 'old'
        });
        const mapped = liveRowToAccountEntry(
            liveRow('usr_x', {
                presence: {
                    kind: 'online',
                    location: 'wrld_a:1',
                    onlineSinceMs: 42
                },
                profile: { statusDescription: 'new' }
            }),
            base
        );
        expect(mapped.state).toBe('online');
        expect(mapped.location).toBe('wrld_a:1');
        expect(mapped.onlineSinceMs).toBe(42);
        expect(mapped.statusDescription).toBe('new');
        expect(mapped.avatarUrl).toBe('https://example.invalid/p.png');
    });

    it('keeps the persisted state when the live row has no presence yet', () => {
        const mapped = liveRowToAccountEntry(
            liveRow('usr_x'),
            entry('usr_x', { state: 'online', location: 'wrld_a:1' })
        );
        expect(mapped.state).toBe('online');
        expect(mapped.location).toBe('wrld_a:1');
    });

    it('lets a live row win over the persisted last-known state in the merge', () => {
        const roster = buildMobileMergedRoster({
            activeUserId: 'usr_a',
            friendsById: {},
            onlineIds: [],
            activeIds: [],
            offlineIds: [],
            orderedFriendIds: [],
            accountOrder: ['usr_a', 'usr_b'],
            rostersByOwner: {
                usr_b: slice([entry('usr_x', { state: 'offline' })])
            },
            liveRowsByOwner: {
                usr_b: {
                    rowsById: {
                        usr_x: liveRow('usr_x', {
                            presence: { kind: 'online', location: 'wrld_a:1' }
                        }),
                        // 只在实时补丁里出现的新好友。
                        usr_new: liveRow('usr_new', {
                            presence: { kind: 'offline' }
                        })
                    }
                }
            },
            isOwnerOnline: () => true,
            isOwnerExplicitlyOffline: () => false,
            focusedUserId: null
        });
        expect(roster.onlineIds).toEqual(['usr_x']);
        expect(roster.offlineIds).toEqual(['usr_new']);
        expect(roster.friendsById.usr_x.$presence.kind).toBe('online');
        expect(roster.ownersByFriendId?.usr_new).toEqual(['usr_b']);
    });

    it('also applies live rows to the focused account roster', () => {
        const roster = buildMobileMergedRoster({
            activeUserId: 'usr_a',
            friendsById: {},
            onlineIds: [],
            activeIds: [],
            offlineIds: [],
            orderedFriendIds: [],
            accountOrder: ['usr_a', 'usr_b'],
            rostersByOwner: {
                usr_b: slice([entry('usr_x', { state: 'offline' })])
            },
            liveRowsByOwner: {
                usr_b: {
                    rowsById: {
                        usr_x: liveRow('usr_x', {
                            presence: { kind: 'online', location: 'wrld_a:1' }
                        })
                    }
                }
            },
            isOwnerOnline: () => true,
            isOwnerExplicitlyOffline: () => false,
            focusedUserId: 'usr_b'
        });
        expect(roster.scope).toBe('focused');
        expect(roster.onlineIds).toEqual(['usr_x']);
    });
});
