// @vitest-environment jsdom

import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
    SECONDARY_ROSTER_ROW_FLAG,
    type FriendRecord,
    type FriendRosterById
} from '@/domain/friends/types';
import type { AccountRecord } from '@/shared/accounts/identity';
import { useAccountRealtimeStore } from '@/state/accountRealtimeStore';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import {
    useSecondaryFriendRosterStore,
    type SecondaryFriendRow,
    type SecondaryRosterSlice
} from '@/state/secondaryFriendRosterStore';
import { onlinePresence } from '@/test/presenceFixtures';

import {
    buildMergedFriendRoster,
    useMergedFriendRoster,
    type MergedRosterActiveSource
} from './useMergedFriendRoster';

function richFriend(id: string, displayName: string): FriendRecord {
    return {
        id,
        displayName,
        username: id,
        tags: ['system_trust_basic'],
        developerType: '',
        last_platform: 'standalonewindows',
        iconUrl: `https://example.test/${id}.png`,
        status: 'active',
        $presence: onlinePresence(),
        $trustLevel: 'Trusted User',
        $friendNumber: 1,
        $trustClass: 'trust-basic',
        $trustSortNum: 1,
        $isModerator: false,
        $isTroll: false,
        $isProbableTroll: false,
        $platform: 'standalonewindows'
    };
}

function activeSource(
    friendIds: string[],
    { activeUserId = 'usr_self' }: { activeUserId?: string | null } = {}
): MergedRosterActiveSource {
    const friendsById: FriendRosterById = Object.fromEntries(
        friendIds.map((id) => [id, richFriend(id, `rich_${id}`)])
    );
    return {
        activeUserId,
        friendsById,
        onlineIds: friendIds,
        activeIds: [],
        offlineIds: [],
        orderedFriendIds: friendIds
    };
}

function accountRecord(userId: string): AccountRecord {
    return {
        userId,
        displayName: userId,
        username: userId,
        avatarUrl: null,
        session: 'offline',
        friendCount: 1,
        feedCount: 1,
        unreadNotificationCount: 0
    };
}

function seedRegistry(userIds: string[]) {
    useAccountRegistryStore.getState().setAccountRegistry({
        accounts: userIds.map(accountRecord),
        identities: userIds.map((userId, index) => ({
            userId,
            slot: ((index % 6) + 1) as 1 | 2 | 3 | 4 | 5 | 6,
            abbreviation: userId.slice(0, 2).toUpperCase(),
            abbreviationKind: 'latin' as const
        })),
        order: userIds
    });
}

function secondaryRow(
    userId: string,
    displayName: string,
    presence: SecondaryFriendRow['presence'] = null,
    avatarUrl: string | null = null
): SecondaryFriendRow {
    return { userId, displayName, avatarUrl, presence };
}

function sliceOf(
    rows: SecondaryFriendRow[],
    lastGeneration = 0
): SecondaryRosterSlice {
    return {
        rowsById: Object.fromEntries(rows.map((row) => [row.userId, row])),
        lastGeneration,
        revision: 1
    };
}

function alwaysOnline() {
    return () => true;
}

describe('buildMergedFriendRoster', () => {
    it('keeps the rich active row for a shared friend and lists every owner', () => {
        const source = activeSource(['usr_shared']);

        const merged = buildMergedFriendRoster({
            ...source,
            accountOrder: ['usr_self', 'usr_other'],
            secondaryRosters: {
                usr_other: sliceOf([
                    secondaryRow('usr_shared', 'snapshot', {
                        kind: 'online',
                        location: 'wrld_1:1'
                    })
                ])
            },
            isOwnerOnline: alwaysOnline(),
            focusedUserId: null
        });

        // 去重：只出一行，且保留活跃账号的富字段。
        expect(merged.orderedFriendIds).toEqual(['usr_shared']);
        expect(merged.friendsById.usr_shared).toBe(
            source.friendsById.usr_shared
        );
        expect(merged.ownersByFriendId?.usr_shared).toEqual([
            'usr_self',
            'usr_other'
        ]);
        expect(merged.isMerged).toBe(true);
    });

    it('shows the last known record of a friend only an offline account owns', () => {
        const merged = buildMergedFriendRoster({
            ...activeSource(['usr_shared']),
            accountOrder: ['usr_self', 'usr_other'],
            secondaryRosters: {
                usr_other: sliceOf([
                    secondaryRow('usr_shared', 'shared'),
                    secondaryRow(
                        'usr_only_other',
                        'Only Other',
                        null,
                        'https://example.test/only.png'
                    )
                ])
            },
            isOwnerOnline: () => false,
            focusedUserId: null
        });

        const row = merged.friendsById.usr_only_other;
        // 落库行没有在场数据 → 归离线桶，但显示名 / 头像保留（上一次的记录）。
        expect(row.displayName).toBe('Only Other');
        expect(row.iconUrl).toBe('https://example.test/only.png');
        expect(row.$presence).toEqual({ kind: 'offline' });
        expect(merged.onlineIds).toEqual(['usr_shared']);
        expect(merged.offlineIds).toEqual(['usr_only_other']);
        expect(merged.orderedFriendIds).toEqual([
            'usr_shared',
            'usr_only_other'
        ]);
        expect(merged.ownersByFriendId?.usr_only_other).toEqual(['usr_other']);
    });

    it('carries the secondary row profile onto the synthesized row', () => {
        const merged = buildMergedFriendRoster({
            ...activeSource([]),
            accountOrder: ['usr_self', 'usr_other'],
            secondaryRosters: {
                usr_other: sliceOf([
                    {
                        userId: 'usr_b',
                        displayName: 'B',
                        avatarUrl: 'https://example.test/thumb.png',
                        presence: null,
                        profile: {
                            status: 'join me',
                            statusDescription: '在摸鱼',
                            iconFrame: 'invt_frame',
                            nameplateEffect: 'invt_nameplate',
                            profileEffect: 'invt_effect',
                            bannerUrl: 'https://example.test/banner.png',
                            bannerType: 'image',
                            bannerColor: 'ff00aa',
                            iconUrl: 'https://example.test/full.png',
                            badges: [{ id: 'bdg_1' }],
                            ageVerified: true,
                            allowAvatarCopying: false
                        }
                    }
                ])
            },
            isOwnerOnline: alwaysOnline(),
            focusedUserId: null
        });

        const row = merged.friendsById.usr_b;
        // 行内小字 / 头像框 / 铭牌与资料卡初始值都读这组字段。
        expect(row.status).toBe('join me');
        expect(row.statusDescription).toBe('在摸鱼');
        expect(row.iconFrame).toBe('invt_frame');
        expect(row.nameplateEffect).toBe('invt_nameplate');
        expect(row.profileEffect).toBe('invt_effect');
        expect(row.bannerUrl).toBe('https://example.test/banner.png');
        expect(row.bannerType).toBe('image');
        expect(row.bannerColor).toBe('ff00aa');
        expect(row.badges).toEqual([{ id: 'bdg_1' }]);
        expect(row.ageVerified).toBe(true);
        expect(row.allowAvatarCopying).toBe(false);
        // 行头像仍用名册缩略图：档案里的全尺寸 iconUrl 只做兜底。
        expect(row.iconUrl).toBe('https://example.test/thumb.png');
        // 资料卡据此把这条行的状态 / 签名当「初始值」而不是权威值。
        expect(row[SECONDARY_ROSTER_ROW_FLAG]).toBe(true);
    });

    it('leaves profile fields unset when the secondary row has none', () => {
        const merged = buildMergedFriendRoster({
            ...activeSource([]),
            accountOrder: ['usr_self', 'usr_other'],
            secondaryRosters: {
                usr_other: sliceOf([secondaryRow('usr_b', 'B')])
            },
            isOwnerOnline: alwaysOnline(),
            focusedUserId: null
        });

        const row = merged.friendsById.usr_b;
        // 不合成空签名 / 无装扮：缺字段就让消费方走缺省展示。
        expect(row.statusDescription).toBeUndefined();
        expect(row.iconFrame).toBeUndefined();
        expect(row.badges).toBeUndefined();
    });

    it('buckets a secondary row by its real presence', () => {
        const merged = buildMergedFriendRoster({
            ...activeSource([]),
            accountOrder: ['usr_self', 'usr_other'],
            secondaryRosters: {
                usr_other: sliceOf([
                    secondaryRow('usr_online', 'Online', {
                        kind: 'online',
                        location: 'wrld_1:1'
                    }),
                    secondaryRow('usr_active', 'Active', { kind: 'active' }),
                    secondaryRow('usr_offline', 'Offline', { kind: 'offline' })
                ])
            },
            isOwnerOnline: alwaysOnline(),
            focusedUserId: null
        });

        expect(merged.onlineIds).toEqual(['usr_online']);
        expect(merged.activeIds).toEqual(['usr_active']);
        expect(merged.offlineIds).toEqual(['usr_offline']);
        expect(merged.friendsById.usr_online.$presence.kind).toBe('online');
    });

    it('prefers the online owner row over an offline one for the same friend', () => {
        const merged = buildMergedFriendRoster({
            ...activeSource([]),
            accountOrder: ['usr_self', 'usr_offline_owner', 'usr_online_owner'],
            secondaryRosters: {
                usr_offline_owner: sliceOf([
                    secondaryRow('usr_shared', 'Stale', { kind: 'offline' })
                ]),
                usr_online_owner: sliceOf([
                    secondaryRow('usr_shared', 'Fresh', {
                        kind: 'online',
                        location: 'wrld_9:9'
                    })
                ])
            },
            isOwnerOnline: (ownerUserId) => ownerUserId === 'usr_online_owner',
            focusedUserId: null
        });

        // 在线账号的行优先：连 presence 一起取它的。
        expect(merged.friendsById.usr_shared.displayName).toBe('Fresh');
        expect(merged.onlineIds).toEqual(['usr_shared']);
        // 纹章仍按账号显示顺序列出全部归属。
        expect(merged.ownersByFriendId?.usr_shared).toEqual([
            'usr_offline_owner',
            'usr_online_owner'
        ]);
    });

    it('falls back to account order between owners of the same priority', () => {
        const merged = buildMergedFriendRoster({
            ...activeSource([]),
            accountOrder: ['usr_self', 'usr_first', 'usr_second'],
            secondaryRosters: {
                usr_first: sliceOf([
                    secondaryRow('usr_shared', 'First', { kind: 'offline' })
                ]),
                usr_second: sliceOf([
                    secondaryRow('usr_shared', 'Second', { kind: 'online' })
                ])
            },
            isOwnerOnline: () => false,
            focusedUserId: null
        });

        expect(merged.friendsById.usr_shared.displayName).toBe('First');
    });

    it('counts the union of every account roster', () => {
        const merged = buildMergedFriendRoster({
            ...activeSource(['usr_a']),
            accountOrder: ['usr_self', 'usr_other', 'usr_third'],
            secondaryRosters: {
                usr_other: sliceOf([
                    secondaryRow('usr_a', 'a'),
                    secondaryRow('usr_b', 'b')
                ]),
                usr_third: sliceOf([
                    secondaryRow('usr_b', 'b'),
                    secondaryRow('usr_c', 'c')
                ])
            },
            isOwnerOnline: alwaysOnline(),
            focusedUserId: null
        });

        // 三人：活跃 1 + 其他账号独有 2（usr_b 被两个非活跃账号共有，仍只一行）。
        expect(Object.keys(merged.friendsById).sort()).toEqual([
            'usr_a',
            'usr_b',
            'usr_c'
        ]);
        expect(merged.ownersByFriendId?.usr_b).toEqual([
            'usr_other',
            'usr_third'
        ]);
    });

    it('shows the focused account own rows with their presence', () => {
        const merged = buildMergedFriendRoster({
            ...activeSource(['usr_a']),
            accountOrder: ['usr_self', 'usr_other'],
            secondaryRosters: {
                usr_other: sliceOf([
                    secondaryRow('usr_a', 'a', { kind: 'offline' }),
                    secondaryRow('usr_b', 'b', {
                        kind: 'online',
                        location: 'wrld_2:2'
                    })
                ])
            },
            isOwnerOnline: alwaysOnline(),
            focusedUserId: 'usr_other'
        });

        // 聚焦副账号：直接取它自己的行（保留 presence），不合成恒离线行。
        expect(merged.orderedFriendIds).toEqual(['usr_b', 'usr_a']);
        expect(merged.onlineIds).toEqual(['usr_b']);
        expect(merged.offlineIds).toEqual(['usr_a']);
        expect(merged.friendsById.usr_b.$presence.kind).toBe('online');
        expect(merged.isMerged).toBe(false);
        // 聚焦态不显示纹章：不下发归属。
        expect(merged.ownersByFriendId).toBeNull();
    });

    it('returns the untouched source for a single account', () => {
        const source = activeSource(['usr_a']);

        const merged = buildMergedFriendRoster({
            ...source,
            accountOrder: ['usr_self'],
            secondaryRosters: {
                usr_other: sliceOf([secondaryRow('usr_b', 'b')])
            },
            isOwnerOnline: alwaysOnline(),
            focusedUserId: null
        });

        expect(merged.friendsById).toBe(source.friendsById);
        expect(merged.onlineIds).toBe(source.onlineIds);
        expect(merged.offlineIds).toBe(source.offlineIds);
        expect(merged.orderedFriendIds).toBe(source.orderedFriendIds);
        expect(merged.ownersByFriendId).toBeNull();
        expect(merged.isMerged).toBe(false);
    });

    it('returns the untouched source while the active account is focused', () => {
        const source = activeSource(['usr_a']);

        const merged = buildMergedFriendRoster({
            ...source,
            accountOrder: ['usr_self', 'usr_other'],
            secondaryRosters: {
                usr_other: sliceOf([secondaryRow('usr_b', 'b')])
            },
            isOwnerOnline: alwaysOnline(),
            focusedUserId: 'usr_self'
        });

        expect(merged.friendsById).toBe(source.friendsById);
        expect(merged.orderedFriendIds).toBe(source.orderedFriendIds);
        expect(merged.ownersByFriendId).toBeNull();
        expect(merged.isMerged).toBe(false);
    });

    it('ignores owners that left the account registry', () => {
        const merged = buildMergedFriendRoster({
            ...activeSource(['usr_a']),
            accountOrder: ['usr_self', 'usr_other'],
            secondaryRosters: {
                usr_removed: sliceOf([secondaryRow('usr_ghost', 'ghost')])
            },
            isOwnerOnline: alwaysOnline(),
            focusedUserId: null
        });

        expect(merged.orderedFriendIds).toEqual(['usr_a']);
    });
});

describe('useMergedFriendRoster', () => {
    beforeEach(() => {
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        useAccountRealtimeStore.getState().resetAccountRealtime();
    });

    afterEach(() => {
        cleanup();
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        useAccountRealtimeStore.getState().resetAccountRealtime();
    });

    it('merges the secondary rosters in the merged view', () => {
        seedRegistry(['usr_self', 'usr_other']);
        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [{ userId: 'usr_b', displayName: 'B' }]
            }
        ]);
        const source = activeSource(['usr_a']);

        const { result } = renderHook(() => useMergedFriendRoster(source));

        expect(result.current.isMerged).toBe(true);
        expect(result.current.orderedFriendIds).toEqual(['usr_a', 'usr_b']);
        expect(result.current.ownersByFriendId?.usr_b).toEqual(['usr_other']);
    });

    it('surfaces the hydrated signature of a secondary friend row', () => {
        seedRegistry(['usr_self', 'usr_other']);
        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    {
                        userId: 'usr_b',
                        displayName: 'B',
                        statusDescription: '在摸鱼',
                        iconFrame: 'invt_frame'
                    }
                ]
            }
        ]);

        const { result } = renderHook(() =>
            useMergedFriendRoster(activeSource([]))
        );

        // 落库名册快照 → 副账号行 → 合成行：签名与装扮一路带到列表行。
        expect(result.current.friendsById.usr_b.statusDescription).toBe(
            '在摸鱼'
        );
        expect(result.current.friendsById.usr_b.iconFrame).toBe('invt_frame');
    });

    it('falls back to the active roster while the active account is focused', () => {
        seedRegistry(['usr_self', 'usr_other']);
        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [{ userId: 'usr_b', displayName: 'B' }]
            }
        ]);
        useAccountScopeStore.getState().setFocusedUserId('usr_self');
        const source = activeSource(['usr_a']);

        const { result } = renderHook(() => useMergedFriendRoster(source));

        expect(result.current.isMerged).toBe(false);
        expect(result.current.friendsById).toBe(source.friendsById);
        expect(result.current.ownersByFriendId).toBeNull();
    });

    it('treats an account whose switch is explicitly off as offline', () => {
        useAccountRegistryStore.getState().setAccountRegistry({
            accounts: [
                accountRecord('usr_self'),
                accountRecord('usr_first'),
                // 未读过开关镜像的账号：以注册表的通道状态为准。
                { ...accountRecord('usr_second'), syncStatus: 'realtime' }
            ],
            identities: [],
            order: ['usr_self', 'usr_first', 'usr_second']
        });
        useAccountRealtimeStore.getState().setEnabled('usr_first', false);
        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_first',
                friends: [
                    {
                        userId: 'usr_shared',
                        displayName: 'First',
                        state: 'offline'
                    }
                ]
            },
            {
                ownerUserId: 'usr_second',
                friends: [
                    {
                        userId: 'usr_shared',
                        displayName: 'Second',
                        state: 'online'
                    }
                ]
            }
        ]);

        const { result } = renderHook(() =>
            useMergedFriendRoster(activeSource([]))
        );

        // 显式关掉开关的账号排在后面：同名好友显示在线账号的那一行。
        expect(result.current.friendsById.usr_shared.displayName).toBe(
            'Second'
        );
    });
});
