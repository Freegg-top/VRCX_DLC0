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
import { onlinePresence, offlinePresence } from '@/test/presenceFixtures';

import {
    buildMergedFriendRoster,
    createOwnerExplicitlyOfflineResolver,
    createOwnerOnlineResolver,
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

/** 活跃账号名册里一条离线好友（onlineIds / activeIds 为空）。 */
function activeSourceWithOfflineFriend(
    friendId: string
): MergedRosterActiveSource {
    const source = activeSource([friendId]);
    const offlineRow: FriendRecord = {
        ...source.friendsById[friendId],
        $presence: offlinePresence
    };
    return {
        ...source,
        friendsById: { [friendId]: offlineRow },
        onlineIds: [],
        activeIds: [],
        offlineIds: [friendId],
        orderedFriendIds: [friendId]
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
        expect(row.$presence).toEqual({ kind: 'offline', sinceMs: null });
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

    it('falls back to account order when both rows share a bucket', () => {
        const merged = buildMergedFriendRoster({
            ...activeSource([]),
            accountOrder: ['usr_self', 'usr_first', 'usr_second'],
            secondaryRosters: {
                usr_first: sliceOf([
                    secondaryRow('usr_shared', 'First', { kind: 'offline' })
                ]),
                usr_second: sliceOf([
                    secondaryRow('usr_shared', 'Second', { kind: 'offline' })
                ])
            },
            isOwnerOnline: () => false,
            focusedUserId: null
        });

        expect(merged.friendsById.usr_shared.displayName).toBe('First');
    });

    it('prefers the online row over an earlier offline row of another owner', () => {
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

        // 档位压过账号顺序：后面那个账号的行在线，就该显示它那一行。
        // （账号只是「不在线」，没被显式关掉：行上的 presence 照旧作数。）
        expect(merged.friendsById.usr_shared.displayName).toBe('Second');
        expect(merged.onlineIds).toEqual(['usr_shared']);
        expect(merged.offlineIds).toEqual([]);
    });

    it('keeps the persisted presence of an owner that is neither explicitly off nor realtime', () => {
        const merged = buildMergedFriendRoster({
            ...activeSource([]),
            accountOrder: ['usr_self', 'usr_warm'],
            secondaryRosters: {
                usr_warm: sliceOf([
                    secondaryRow('usr_online', 'Online', {
                        kind: 'online',
                        location: 'wrld_1:1'
                    }),
                    secondaryRow('usr_unknown', 'Unknown')
                ])
            },
            // 温备 / idle：不是 realtime，但也没被显式关掉。
            isOwnerOnline: () => false,
            focusedUserId: null
        });

        // 只有「显式设为离线」才一律降级：行上有 presence 就照旧显示。
        expect(merged.onlineIds).toEqual(['usr_online']);
        expect(merged.friendsById.usr_online.$presence.kind).toBe('online');
        // 没有在场数据的行仍按 owner 是否在线归桶（离线 → 离线桶）。
        expect(merged.offlineIds).toEqual(['usr_unknown']);
    });

    // —— 被显式「设为离线」的账号：它名下的行一律离线（行上的旧 presence 不作数）——

    it('downgrades a stale online row when its owner is explicitly offline', () => {
        const merged = buildMergedFriendRoster({
            ...activeSource([]),
            accountOrder: ['usr_self', 'usr_other'],
            secondaryRosters: {
                usr_other: sliceOf([
                    secondaryRow('usr_online', 'Online', {
                        kind: 'online',
                        location: 'wrld_1:1',
                        onlineSinceMs: 1_700_000_000_000
                    }),
                    secondaryRow('usr_active', 'Active', { kind: 'active' })
                ])
            },
            isOwnerOnline: () => false,
            isOwnerExplicitlyOffline: () => true,
            focusedUserId: null
        });

        // 「设为离线」之后行上的 presence 是停通道前最后一次补丁的旧值：
        // 一律离线，但行本身（名字 / 头像 / 最后活跃）保留。
        expect(merged.onlineIds).toEqual([]);
        expect(merged.activeIds).toEqual([]);
        // 副账号行按显示名排序（Active < Online）。
        expect(merged.offlineIds).toEqual(['usr_active', 'usr_online']);
        expect(merged.friendsById.usr_online.$presence).toEqual({
            kind: 'offline',
            sinceMs: null
        });
        expect(merged.friendsById.usr_active.$presence).toEqual({
            kind: 'offline',
            sinceMs: null
        });
        expect(merged.friendsById.usr_online.displayName).toBe('Online');
    });

    it('keeps a stale online row of an explicitly offline owner out of the online bucket', () => {
        const merged = buildMergedFriendRoster({
            ...activeSource([]),
            accountOrder: ['usr_self', 'usr_first', 'usr_second'],
            secondaryRosters: {
                usr_first: sliceOf([
                    secondaryRow('usr_shared', 'First', {
                        kind: 'online',
                        location: 'wrld_1:1'
                    })
                ]),
                usr_second: sliceOf([
                    secondaryRow('usr_shared', 'Second', { kind: 'offline' })
                ])
            },
            isOwnerOnline: (ownerUserId) => ownerUserId === 'usr_second',
            isOwnerExplicitlyOffline: (ownerUserId) =>
                ownerUserId === 'usr_first',
            focusedUserId: null
        });

        // 被显式关掉的账号那条旧的「在线」行不再把好友顶进在线桶：两行都算离线，
        // 同档位按账号顺序决胜。
        expect(merged.friendsById.usr_shared.displayName).toBe('First');
        expect(merged.offlineIds).toEqual(['usr_shared']);
        expect(merged.onlineIds).toEqual([]);
    });

    it('drops the online start of an explicitly offline owner from the aggregate', () => {
        const merged = buildMergedFriendRoster({
            ...activeSource([]),
            accountOrder: ['usr_self', 'usr_offline_owner', 'usr_online_owner'],
            secondaryRosters: {
                usr_offline_owner: sliceOf([
                    {
                        userId: 'usr_shared',
                        displayName: 'Stale',
                        presence: {
                            kind: 'online',
                            location: 'wrld_1:1',
                            onlineSinceMs: 1_800_000_000_000
                        },
                        lastActivity: '2026-05-01T00:00:00.000Z'
                    }
                ]),
                usr_online_owner: sliceOf([
                    {
                        userId: 'usr_shared',
                        displayName: 'Fresh',
                        presence: {
                            kind: 'online',
                            location: 'wrld_2:2',
                            onlineSinceMs: 1_700_000_000_000
                        }
                    }
                ])
            },
            isOwnerOnline: (ownerUserId) => ownerUserId === 'usr_online_owner',
            isOwnerExplicitlyOffline: (ownerUserId) =>
                ownerUserId === 'usr_offline_owner',
            focusedUserId: null
        });

        const row = merged.friendsById.usr_shared;
        // 显示行来自在线账号；起点只认在线账号的（被关掉账号的旧起点不并进来）。
        expect(row.displayName).toBe('Fresh');
        expect(row.$presence).toMatchObject({
            kind: 'online',
            onlineSinceMs: 1_700_000_000_000
        });
        // 活动时间是历史事实，与在场无关：照旧跨账号取最新。
        expect(row.last_activity).toBe('2026-05-01T00:00:00.000Z');
    });

    it('downgrades the active account rows when the active account is explicitly offline', () => {
        const source = activeSource(['usr_a']);
        const merged = buildMergedFriendRoster({
            ...source,
            accountOrder: ['usr_self', 'usr_other'],
            secondaryRosters: {
                usr_other: sliceOf([secondaryRow('usr_b', 'B', null)])
            },
            isOwnerOnline: () => false,
            isOwnerExplicitlyOffline: (ownerUserId) =>
                ownerUserId === 'usr_self',
            focusedUserId: null
        });

        // 活跃账号被显式「设为离线」：它的行同样一律离线（不再直接透传）。
        expect(merged.onlineIds).toEqual([]);
        expect(merged.activeIds).toEqual([]);
        expect(merged.offlineIds).toEqual(['usr_a', 'usr_b']);
        expect(merged.friendsById.usr_a.$presence).toEqual({
            kind: 'offline',
            sinceMs: null
        });
        // 富字段原样保留，且不改动活跃名册里的那一行。
        expect(merged.friendsById.usr_a.displayName).toBe('rich_usr_a');
        expect(merged.friendsById.usr_a).not.toBe(source.friendsById.usr_a);
        expect(source.friendsById.usr_a.$presence.kind).toBe('online');
    });

    it('downgrades the single account roster when that account is explicitly offline', () => {
        const source = activeSource(['usr_a']);

        const merged = buildMergedFriendRoster({
            ...source,
            accountOrder: ['usr_self'],
            secondaryRosters: {},
            isOwnerOnline: () => false,
            isOwnerExplicitlyOffline: () => true,
            focusedUserId: null
        });

        // 单账号零改动路径：账号没被显式关掉时原样返回，这里只多一条离线降级。
        expect(merged.isMerged).toBe(false);
        expect(merged.scope).toBe('active');
        expect(merged.onlineIds).toEqual([]);
        expect(merged.activeIds).toEqual([]);
        expect(merged.offlineIds).toEqual(['usr_a']);
        expect(merged.orderedFriendIds).toEqual(['usr_a']);
        expect(merged.friendsById.usr_a.$presence).toEqual({
            kind: 'offline',
            sinceMs: null
        });
    });

    it('downgrades the focused roster when the focused account is explicitly offline', () => {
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
            isOwnerOnline: () => false,
            isOwnerExplicitlyOffline: () => true,
            focusedUserId: 'usr_other'
        });

        // 聚焦账号被显式关掉：行照旧显示，但整份名册归离线（按显示名排序）。
        expect(merged.scope).toBe('focused');
        expect(merged.onlineIds).toEqual([]);
        expect(merged.offlineIds).toEqual(['usr_a', 'usr_b']);
        expect(merged.friendsById.usr_b.$presence).toEqual({
            kind: 'offline',
            sinceMs: null
        });
    });

    it('prefers an online secondary row over the active account offline row', () => {
        // 活跃账号的行离线、另一个账号的行在线：共友不能再被算进「离线」。
        const source = activeSourceWithOfflineFriend('usr_shared');
        const merged = buildMergedFriendRoster({
            ...source,
            accountOrder: ['usr_self', 'usr_other'],
            secondaryRosters: {
                usr_other: sliceOf([
                    secondaryRow('usr_shared', 'Fresh', {
                        kind: 'online',
                        location: 'wrld_9:9'
                    })
                ])
            },
            isOwnerOnline: alwaysOnline(),
            focusedUserId: null
        });

        expect(merged.friendsById.usr_shared.displayName).toBe('Fresh');
        expect(merged.onlineIds).toEqual(['usr_shared']);
        expect(merged.offlineIds).toEqual([]);
        // 归属仍按账号显示顺序列出全部账号。
        expect(merged.ownersByFriendId?.usr_shared).toEqual([
            'usr_self',
            'usr_other'
        ]);
    });

    it('keeps the active account row when both rows share a bucket', () => {
        const source = activeSourceWithOfflineFriend('usr_shared');
        const merged = buildMergedFriendRoster({
            ...source,
            accountOrder: ['usr_self', 'usr_other'],
            secondaryRosters: {
                usr_other: sliceOf([
                    secondaryRow('usr_shared', 'Stale', { kind: 'offline' })
                ])
            },
            isOwnerOnline: alwaysOnline(),
            focusedUserId: null
        });

        // 同档位（都离线）→ 活跃账号优先，保留它的富字段行。
        expect(merged.friendsById.usr_shared).toBe(
            source.friendsById.usr_shared
        );
        expect(merged.offlineIds).toEqual(['usr_shared']);
    });

    it('buckets a row without presence data as active while its owner is online', () => {
        const merged = buildMergedFriendRoster({
            ...activeSource([]),
            accountOrder: ['usr_self', 'usr_other'],
            secondaryRosters: {
                usr_other: sliceOf([secondaryRow('usr_unknown', 'Unknown')])
            },
            isOwnerOnline: alwaysOnline(),
            focusedUserId: null
        });

        // owner 在线：没有在场数据 ≠ 离线 → 归「活跃中」。
        expect(merged.activeIds).toEqual(['usr_unknown']);
        expect(merged.offlineIds).toEqual([]);
        expect(merged.friendsById.usr_unknown.$presence).toEqual({
            kind: 'active',
            platform: ''
        });
        // 三桶加总必须等于总数。
        expect(
            merged.onlineIds.length +
                merged.activeIds.length +
                merged.offlineIds.length
        ).toBe(Object.keys(merged.friendsById).length);
    });

    it('keeps a row without presence data offline while its owner is offline', () => {
        const merged = buildMergedFriendRoster({
            ...activeSource([]),
            accountOrder: ['usr_self', 'usr_other'],
            secondaryRosters: {
                usr_other: sliceOf([secondaryRow('usr_unknown', 'Unknown')])
            },
            isOwnerOnline: () => false,
            focusedUserId: null
        });

        expect(merged.offlineIds).toEqual(['usr_unknown']);
        expect(merged.activeIds).toEqual([]);
        expect(merged.friendsById.usr_unknown.$presence).toEqual({
            kind: 'offline',
            sinceMs: null
        });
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
        expect(merged.scope).toBe('focused');
        // 聚焦态不显示纹章：不下发归属。
        expect(merged.ownersByFriendId).toBeNull();
    });

    it('buckets a focused row without presence data by its owner state', () => {
        const merged = buildMergedFriendRoster({
            ...activeSource([]),
            accountOrder: ['usr_self', 'usr_other'],
            secondaryRosters: {
                usr_other: sliceOf([secondaryRow('usr_unknown', 'Unknown')])
            },
            isOwnerOnline: () => true,
            focusedUserId: 'usr_other'
        });

        // 聚焦账号在线：没有在场数据的行归「活跃中」，不进离线桶。
        expect(merged.activeIds).toEqual(['usr_unknown']);
        expect(merged.offlineIds).toEqual([]);
    });

    it('returns an empty scoped roster when the focused account has no slice', () => {
        const merged = buildMergedFriendRoster({
            ...activeSource(['usr_a']),
            accountOrder: ['usr_self', 'usr_other', 'usr_focused'],
            secondaryRosters: {
                usr_other: sliceOf([
                    secondaryRow('usr_b', 'b', { kind: 'online' })
                ])
            },
            isOwnerOnline: alwaysOnline(),
            focusedUserId: 'usr_focused'
        });

        // 聚焦账号的名册切片缺失（落库名册里没有它）→ 空名册，绝不回退合流
        // （回退会把别的账号的好友显示在聚焦账号名下）。
        expect(merged.isMerged).toBe(false);
        expect(merged.scope).toBe('focused');
        expect(merged.orderedFriendIds).toEqual([]);
        expect(merged.onlineIds).toEqual([]);
        expect(merged.friendsById).toEqual({});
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

    // —— 合成简行的信任字段（副账号好友行过去一律灰色）——
    function mergedSecondaryRow(row: SecondaryFriendRow) {
        const merged = buildMergedFriendRoster({
            ...activeSource([]),
            accountOrder: ['usr_self', 'usr_other'],
            secondaryRosters: { usr_other: sliceOf([row]) },
            isOwnerOnline: alwaysOnline(),
            focusedUserId: null
        });
        return merged.friendsById[row.userId];
    }

    it('derives the trust level from tags when the row carries them', () => {
        const row = mergedSecondaryRow({
            ...secondaryRow('usr_friend', 'Friend'),
            profile: {
                tags: ['system_trust_veteran']
            } as unknown as NonNullable<SecondaryFriendRow['profile']>
        });

        expect(row.tags).toEqual(['system_trust_veteran']);
        expect(row.$trustLevel).toBe('Trusted User');
        expect(row.trustLevel).toBe('Trusted User');
        // 与活跃名册同一条 computeTrustLevel 推导。
        expect(row.$trustClass).toBe('x-tag-veteran');
        expect(row.$trustSortNum).toBeGreaterThan(0);
    });

    it('carries the backend trustLevel through and leaves the class empty', () => {
        const row = mergedSecondaryRow({
            ...secondaryRow('usr_friend', 'Friend'),
            profile: {
                trustLevel: 'Known User'
            } as unknown as NonNullable<SecondaryFriendRow['profile']>
        });

        expect(row.$trustLevel).toBe('Known User');
        expect(row.trustLevel).toBe('Known User');
        // 没有 tags 时不推导信任档：$trustClass 留空，交给 trustColors 的兜底。
        expect(row.$trustClass).toBe('');
        // tags 必须是 undefined（不是 []），否则 resolveTrustNameColour 会按
        // 空数组推导成灰色，把 trustLevel 兜底挡掉。
        expect(row.tags).toBeUndefined();
    });

    it('treats an explicit empty tags array as missing so the level fallback wins', () => {
        const row = mergedSecondaryRow({
            ...secondaryRow('usr_friend', 'Friend'),
            profile: {
                trustLevel: 'Trusted User',
                tags: []
            } as unknown as NonNullable<SecondaryFriendRow['profile']>
        });

        // 空数组推不出信任档：类名必须留空，否则会压过等级兜底（该行一直是灰的）。
        expect(row.$trustClass).toBe('');
        expect(row.tags).toBeUndefined();
        expect(row.$trustLevel).toBe('Trusted User');
    });

    it('keeps the friend number from the payload when it carries one', () => {
        const withNumber = mergedSecondaryRow({
            ...secondaryRow('usr_friend', 'Friend'),
            profile: {
                friendNumber: 42
            } as unknown as NonNullable<SecondaryFriendRow['profile']>
        });
        const withoutNumber = mergedSecondaryRow(
            secondaryRow('usr_friend', 'Friend')
        );

        expect(withNumber.$friendNumber).toBe(42);
        expect(withoutNumber.$friendNumber).toBe(0);
    });

    it('reads the trust fields from the row itself as well', () => {
        const row = mergedSecondaryRow({
            ...secondaryRow('usr_friend', 'Friend'),
            trustLevel: 'User',
            tags: ['system_trust_known']
        } as unknown as SecondaryFriendRow);

        expect(row.$trustLevel).toBe('User');
        expect(row.tags).toEqual(['system_trust_known']);
        expect(row.$trustClass).toBe('x-tag-known');
    });

    it('keeps the row neutral when it carries no trust data at all', () => {
        const row = mergedSecondaryRow(secondaryRow('usr_friend', 'Friend'));

        expect(row.$trustLevel).toBe('');
        expect(row.$trustClass).toBe('');
        expect(row.tags).toBeUndefined();
    });

    // —— 在线起点 / 最后活跃（合流「最后活跃 / 最后见过」排序的数据源）——

    function mergedRowOf(rows: SecondaryFriendRow[], owner = 'usr_other') {
        const merged = buildMergedFriendRoster({
            ...activeSource([]),
            accountOrder: ['usr_self', owner],
            secondaryRosters: { [owner]: sliceOf(rows) },
            isOwnerOnline: alwaysOnline(),
            focusedUserId: null
        });
        return merged.friendsById[rows[0].userId];
    }

    it('keeps the online start a realtime patch carries', () => {
        const row = mergedRowOf([
            {
                userId: 'usr_b',
                displayName: 'B',
                presence: {
                    kind: 'online',
                    location: 'wrld_1:1',
                    onlineSinceMs: 1_700_000_000_000
                }
            }
        ]);

        expect(row.$presence).toMatchObject({
            kind: 'online',
            onlineSinceMs: 1_700_000_000_000
        });
    });

    it('falls back to the hydrated online start when the patch does not know it', () => {
        const row = mergedRowOf([
            {
                userId: 'usr_b',
                displayName: 'B',
                presence: { kind: 'online', location: 'wrld_1:1' },
                hydratedOnlineSinceMs: 1_650_000_000_000
            }
        ]);

        expect(row.$presence).toMatchObject({
            kind: 'online',
            onlineSinceMs: 1_650_000_000_000
        });
    });

    it('prefers the patch online start over the hydrated one', () => {
        const row = mergedRowOf([
            {
                userId: 'usr_b',
                displayName: 'B',
                presence: {
                    kind: 'online',
                    location: 'wrld_1:1',
                    onlineSinceMs: 1_700_000_000_000
                },
                hydratedOnlineSinceMs: 1_650_000_000_000
            }
        ]);

        expect(row.$presence).toMatchObject({
            kind: 'online',
            onlineSinceMs: 1_700_000_000_000
        });
    });

    it('leaves the online start unknown instead of zero', () => {
        const row = mergedRowOf([
            secondaryRow('usr_b', 'B', { kind: 'online', location: 'wrld_1:1' })
        ]);

        const view = row.$presence;
        expect(view.kind).toBe('online');
        // 未知必须回退到最后活跃时间：绝不能是 0（0 会被排序当成「待得最久」）。
        expect(view.kind === 'online' ? view.onlineSinceMs : 'n/a').toBeNull();
    });

    it('never carries an online start on a non-online row', () => {
        const offline = mergedRowOf([
            {
                userId: 'usr_b',
                displayName: 'B',
                presence: { kind: 'offline' },
                hydratedOnlineSinceMs: 1_650_000_000_000
            }
        ]);

        expect(offline.$presence).toEqual({ kind: 'offline', sinceMs: null });
    });

    it('carries the record activity onto the synthesized row', () => {
        const row = mergedRowOf([
            {
                userId: 'usr_b',
                displayName: 'B',
                presence: { kind: 'offline' },
                lastActivity: '2026-05-01T00:00:00.000Z',
                lastLogin: '2026-05-02T00:00:00.000Z'
            }
        ]);

        expect(row.last_activity).toBe('2026-05-01T00:00:00.000Z');
        expect(row.last_login).toBe('2026-05-02T00:00:00.000Z');
    });

    it('falls back to last_login and then to the hydrated last seen time', () => {
        const withLogin = mergedRowOf([
            {
                userId: 'usr_b',
                displayName: 'B',
                presence: { kind: 'offline' },
                lastLogin: '2026-05-02T00:00:00.000Z',
                lastSeenAt: '2026-04-01T00:00:00.000Z'
            }
        ]);
        const withLastSeen = mergedRowOf([
            {
                userId: 'usr_b',
                displayName: 'B',
                presence: { kind: 'offline' },
                lastSeenAt: '2026-04-01T00:00:00.000Z'
            }
        ]);

        // 优先级：record.last_activity → last_login → 水合 lastSeenAt。
        expect(withLogin.last_activity).toBe('2026-05-02T00:00:00.000Z');
        expect(withLogin.last_login).toBe('2026-05-02T00:00:00.000Z');
        expect(withLastSeen.last_activity).toBe('2026-04-01T00:00:00.000Z');
        // 没有真实 last_login 就不写这个键（不合成）。
        expect(withLastSeen).not.toHaveProperty('last_login');
    });

    it('keeps the activity fields unset when the row has none', () => {
        const row = mergedRowOf([secondaryRow('usr_b', 'B')]);

        // 缺失就整个不写：侧栏「都未知 → 按显示名兜底」的既有行为原样保留。
        expect(row).not.toHaveProperty('last_activity');
        expect(row).not.toHaveProperty('last_login');
    });

    it('takes the latest online start and activity across every account', () => {
        const merged = buildMergedFriendRoster({
            ...activeSource([]),
            accountOrder: ['usr_self', 'usr_first', 'usr_second'],
            secondaryRosters: {
                usr_first: sliceOf([
                    {
                        userId: 'usr_shared',
                        displayName: 'First',
                        presence: {
                            kind: 'online',
                            location: 'wrld_1:1',
                            onlineSinceMs: 1_700_000_000_000
                        },
                        lastActivity: '2026-05-01T00:00:00.000Z',
                        lastLogin: '2026-05-02T00:00:00.000Z'
                    }
                ]),
                usr_second: sliceOf([
                    {
                        userId: 'usr_shared',
                        displayName: 'Second',
                        presence: {
                            kind: 'online',
                            location: 'wrld_2:2',
                            onlineSinceMs: 1_800_000_000_000
                        },
                        lastActivity: '2026-06-01T00:00:00.000Z',
                        lastLogin: '2026-04-01T00:00:00.000Z'
                    }
                ])
            },
            isOwnerOnline: alwaysOnline(),
            focusedUserId: null
        });

        const row = merged.friendsById.usr_shared;
        // 显示行仍按既有规则决胜（同档位 → 账号顺序），聚合只动排序键。
        expect(row.displayName).toBe('First');
        expect(merged.ownersByFriendId?.usr_shared).toEqual([
            'usr_first',
            'usr_second'
        ]);
        // 在线起点取各账号里最新的那个（最晚开始在线 = 最近活跃）。
        expect(row.$presence).toMatchObject({
            kind: 'online',
            onlineSinceMs: 1_800_000_000_000
        });
        // last_activity / last_login 各取最大值。
        expect(row.last_activity).toBe('2026-06-01T00:00:00.000Z');
        expect(row.last_login).toBe('2026-05-02T00:00:00.000Z');
    });

    it('aggregates the active account activity into a merged secondary row', () => {
        const source = activeSourceWithOfflineFriend('usr_shared');
        const activeRow: FriendRecord = {
            ...source.friendsById.usr_shared,
            last_activity: '2026-07-01T00:00:00.000Z',
            last_login: '2026-07-02T00:00:00.000Z'
        };
        const merged = buildMergedFriendRoster({
            ...source,
            friendsById: { usr_shared: activeRow },
            accountOrder: ['usr_self', 'usr_other'],
            secondaryRosters: {
                usr_other: sliceOf([
                    {
                        userId: 'usr_shared',
                        displayName: 'Fresh',
                        presence: { kind: 'online', location: 'wrld_9:9' },
                        lastActivity: '2026-05-01T00:00:00.000Z'
                    }
                ])
            },
            isOwnerOnline: alwaysOnline(),
            focusedUserId: null
        });

        const row = merged.friendsById.usr_shared;
        // 副账号那一行在线 → 显示它（档位压过活跃账号的离线行）。
        expect(row.displayName).toBe('Fresh');
        // 排序数据并上活跃账号的值：各账号取最大。
        expect(row.last_activity).toBe('2026-07-01T00:00:00.000Z');
        expect(row.last_login).toBe('2026-07-02T00:00:00.000Z');
    });

    it('leaves the active account row untouched when it wins the display', () => {
        const source = activeSource(['usr_shared']);
        // 活跃账号自己就有起点：不需要借用别人的，原引用透传。
        source.friendsById.usr_shared = {
            ...source.friendsById.usr_shared,
            $presence: onlinePresence(
                'wrld_0:0',
                'standalonewindows',
                1_800_000_000_000
            )
        };

        const merged = buildMergedFriendRoster({
            ...source,
            accountOrder: ['usr_self', 'usr_other'],
            secondaryRosters: {
                usr_other: sliceOf([
                    {
                        userId: 'usr_shared',
                        displayName: 'Other',
                        presence: {
                            kind: 'online',
                            location: 'wrld_1:1',
                            onlineSinceMs: 1_900_000_000_000
                        },
                        lastActivity: '2026-08-01T00:00:00.000Z'
                    }
                ])
            },
            isOwnerOnline: alwaysOnline(),
            focusedUserId: null
        });

        // 活跃账号胜出 → 原引用返回：不克隆、不改写它的排序键（既有行为不回归），
        // 起点也用它自己的（别的账号更晚的起点不覆盖它）。
        expect(merged.friendsById.usr_shared).toBe(
            source.friendsById.usr_shared
        );
        expect(merged.friendsById.usr_shared.$presence).toMatchObject({
            kind: 'online',
            onlineSinceMs: 1_800_000_000_000
        });
    });

    it('keeps the row own activity in the focused scope', () => {
        const merged = buildMergedFriendRoster({
            ...activeSource([]),
            accountOrder: ['usr_self', 'usr_other'],
            secondaryRosters: {
                usr_other: sliceOf([
                    {
                        userId: 'usr_b',
                        displayName: 'B',
                        presence: { kind: 'offline' },
                        lastActivity: '2026-05-01T00:00:00.000Z'
                    }
                ])
            },
            isOwnerOnline: alwaysOnline(),
            focusedUserId: 'usr_other'
        });

        // 聚焦态只看这一个账号：聚合没有别的账号可并，用行自己的值。
        expect(merged.friendsById.usr_b.last_activity).toBe(
            '2026-05-01T00:00:00.000Z'
        );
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
                        // 停通道前最后一次补丁留下的旧值：账号离线后一律作废。
                        state: 'online'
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

        // 显式关掉开关的账号排在前面，但它已离线：同名好友显示在线账号的那一行。
        expect(result.current.friendsById.usr_shared.displayName).toBe(
            'Second'
        );
        expect(result.current.onlineIds).toEqual(['usr_shared']);
    });

    it('shows the stale online rows of an account whose switch is off as offline', () => {
        seedRegistry(['usr_self', 'usr_other']);
        useAccountRealtimeStore.getState().setEnabled('usr_other', false);
        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    {
                        userId: 'usr_b',
                        displayName: 'B',
                        state: 'online',
                        location: 'wrld_1:1',
                        onlineSinceMs: 1_700_000_000_000,
                        lastSeenAt: '2026-05-15T00:00:00Z'
                    }
                ]
            }
        ]);

        const { result } = renderHook(() =>
            useMergedFriendRoster(activeSource([]))
        );

        // 「设为离线」之后该账号的好友不再显示之前的状态，但行照旧可见。
        const row = result.current.friendsById.usr_b;
        expect(row.$presence).toEqual({ kind: 'offline', sinceMs: null });
        expect(row.displayName).toBe('B');
        expect(row.last_activity).toBe('2026-05-15T00:00:00Z');
        expect(result.current.onlineIds).toEqual([]);
        expect(result.current.offlineIds).toEqual(['usr_b']);
    });

    it('keeps the rows of an account without an explicit switch as they are', () => {
        // 温备 / idle：注册表里不是 realtime，开关镜像里也没有记录（没读过 /
        // 读失败）。这不是「设为离线」—— 行上的落库 presence 照旧显示。
        seedRegistry(['usr_self', 'usr_other']);
        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    {
                        userId: 'usr_b',
                        displayName: 'B',
                        state: 'online',
                        location: 'wrld_1:1'
                    }
                ]
            }
        ]);

        const { result } = renderHook(() =>
            useMergedFriendRoster(activeSource([]))
        );

        expect(result.current.friendsById.usr_b.$presence.kind).toBe('online');
        expect(result.current.onlineIds).toEqual(['usr_b']);
        expect(result.current.offlineIds).toEqual([]);
    });

    it('returns an empty scoped roster while the focused account has no slice', () => {
        seedRegistry(['usr_self', 'usr_other', 'usr_focused']);
        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    { userId: 'usr_b', displayName: 'B', state: 'online' }
                ]
            }
        ]);
        useAccountScopeStore.getState().setFocusedUserId('usr_focused');

        const { result } = renderHook(() =>
            useMergedFriendRoster(activeSource(['usr_a']))
        );

        // 聚焦账号没有名册切片 → 空名册（不回退合流，避免显示别的账号的好友）。
        expect(result.current.scope).toBe('focused');
        expect(result.current.isMerged).toBe(false);
        expect(result.current.orderedFriendIds).toEqual([]);
    });

    it('keeps the focused scope while the focused account has a slice', () => {
        seedRegistry(['usr_self', 'usr_other']);
        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    { userId: 'usr_b', displayName: 'B', state: 'online' }
                ]
            }
        ]);
        useAccountScopeStore.getState().setFocusedUserId('usr_other');

        const { result } = renderHook(() =>
            useMergedFriendRoster(activeSource([]))
        );

        expect(result.current.scope).toBe('focused');
        expect(result.current.orderedFriendIds).toEqual(['usr_b']);
    });

    it('surfaces the hydrated online start and last seen time', () => {
        seedRegistry(['usr_self', 'usr_other']);
        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    {
                        userId: 'usr_b',
                        displayName: 'B',
                        state: 'online',
                        location: 'wrld_1:1',
                        onlineSinceMs: 1_700_000_000_000,
                        lastSeenAt: '2026-05-15T00:00:00Z'
                    }
                ]
            }
        ]);

        const { result } = renderHook(() =>
            useMergedFriendRoster(activeSource([]))
        );

        const row = result.current.friendsById.usr_b;
        // 落库名册 → store → 合成行：水合起点与最后在场时间一路带到列表行。
        expect(row.$presence).toMatchObject({
            kind: 'online',
            onlineSinceMs: 1_700_000_000_000
        });
        expect(row.last_activity).toBe('2026-05-15T00:00:00Z');
    });

    it('surfaces the patch online start and activity through the store', () => {
        seedRegistry(['usr_self', 'usr_other']);
        useSecondaryFriendRosterStore.getState().applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_b',
                    record: {
                        id: 'usr_b',
                        displayName: 'B',
                        last_activity: '2026-05-01T00:00:00Z',
                        last_login: '2026-05-02T00:00:00Z'
                    },
                    presence: {
                        rev: 1,
                        view: onlinePresence(
                            'wrld_1:1',
                            'standalonewindows',
                            1_700_000_000_000
                        )
                    }
                }
            ],
            1
        );

        const { result } = renderHook(() =>
            useMergedFriendRoster(activeSource([]))
        );

        const row = result.current.friendsById.usr_b;
        expect(row.$presence).toMatchObject({
            kind: 'online',
            onlineSinceMs: 1_700_000_000_000
        });
        expect(row.last_activity).toBe('2026-05-01T00:00:00Z');
        expect(row.last_login).toBe('2026-05-02T00:00:00Z');
    });
});

describe('createOwnerOnlineResolver', () => {
    it('treats the active account as offline when its switch is explicitly off', () => {
        const isOwnerOnline = createOwnerOnlineResolver({
            activeUserId: 'usr_self',
            realtimeEnabledByUserId: { usr_self: false },
            accountsById: {}
        });

        // 右键「设为离线」对活跃账号同样生效（先查开关，再看是不是活跃账号）。
        expect(isOwnerOnline('usr_self')).toBe(false);
    });

    it('keeps the active account online by default', () => {
        const isOwnerOnline = createOwnerOnlineResolver({
            activeUserId: 'usr_self',
            realtimeEnabledByUserId: {},
            accountsById: {}
        });

        expect(isOwnerOnline('usr_self')).toBe(true);
    });

    it('prefers the explicit switch over the registry channel state', () => {
        const isOwnerOnline = createOwnerOnlineResolver({
            activeUserId: null,
            realtimeEnabledByUserId: { usr_other: false, usr_on: true },
            accountsById: {
                usr_other: { syncStatus: 'realtime' },
                usr_on: { syncStatus: undefined }
            }
        });

        expect(isOwnerOnline('usr_other')).toBe(false);
        expect(isOwnerOnline('usr_on')).toBe(true);
    });

    it('falls back to the registry channel state for accounts without a switch', () => {
        const isOwnerOnline = createOwnerOnlineResolver({
            activeUserId: null,
            realtimeEnabledByUserId: {},
            accountsById: {
                usr_realtime: { syncStatus: 'realtime' },
                usr_idle: { syncStatus: 'idle' },
                usr_unknown: undefined
            }
        });

        expect(isOwnerOnline('usr_realtime')).toBe(true);
        expect(isOwnerOnline('usr_idle')).toBe(false);
        expect(isOwnerOnline('usr_unknown')).toBe(false);
    });
});

describe('createOwnerExplicitlyOfflineResolver', () => {
    it('only treats an explicitly written false as offline', () => {
        const isExplicitlyOffline = createOwnerExplicitlyOfflineResolver({
            usr_off: false,
            usr_on: true
        });

        expect(isExplicitlyOffline('usr_off')).toBe(true);
        expect(isExplicitlyOffline('usr_on')).toBe(false);
    });

    it('keeps accounts without a switch entry out of the downgrade', () => {
        const isExplicitlyOffline = createOwnerExplicitlyOfflineResolver({});

        // 开关未知（没读过 / 读失败）与温备 idle 账号都不是「设为离线」。
        expect(isExplicitlyOffline('usr_unknown')).toBe(false);
        expect(isExplicitlyOffline('usr_idle')).toBe(false);
    });
});

describe('buildMergedFriendRoster online start borrowing', () => {
    it('borrows the start and lower-bound flag of another online account when the active row has none', () => {
        const source = activeSource(['usr_shared']);
        const merged = buildMergedFriendRoster({
            ...source,
            accountOrder: ['usr_self', 'usr_other'],
            secondaryRosters: {
                usr_other: sliceOf([
                    {
                        userId: 'usr_shared',
                        displayName: 'Other',
                        presence: {
                            kind: 'online',
                            location: 'wrld_1:1',
                            onlineSinceMs: 1_700_000_000_000,
                            onlineSinceLowerBound: true
                        }
                    }
                ])
            },
            isOwnerOnline: alwaysOnline(),
            focusedUserId: null
        });

        const row = merged.friendsById.usr_shared;
        // 显示行仍是主账号那一行（富字段原样），只是起点借用了副账号的在线行。
        expect(row.displayName).toBe('rich_usr_shared');
        expect(row.$presence).toMatchObject({
            kind: 'online',
            onlineSinceMs: 1_700_000_000_000,
            onlineSinceLowerBound: true
        });
    });

    it('keeps the online start unknown when no online account knows it', () => {
        const source = activeSource(['usr_shared']);
        const merged = buildMergedFriendRoster({
            ...source,
            accountOrder: ['usr_self', 'usr_other'],
            secondaryRosters: {
                usr_other: sliceOf([
                    secondaryRow('usr_shared', 'Other', {
                        kind: 'online',
                        location: 'wrld_1:1'
                    })
                ])
            },
            isOwnerOnline: alwaysOnline(),
            focusedUserId: null
        });

        // 两边都没有起点：仍是未知（null，绝不填 0），主账号行原引用透传。
        expect(merged.friendsById.usr_shared).toBe(
            source.friendsById.usr_shared
        );
        const view = merged.friendsById.usr_shared.$presence;
        expect(view.kind === 'online' ? view.onlineSinceMs : 'n/a').toBeNull();
    });

    it('prefers an exact start over a lower-bound start when borrowing', () => {
        const merged = buildMergedFriendRoster({
            ...activeSource(['usr_shared']),
            accountOrder: ['usr_self', 'usr_first', 'usr_second'],
            secondaryRosters: {
                usr_first: sliceOf([
                    {
                        userId: 'usr_shared',
                        displayName: 'First',
                        presence: {
                            kind: 'online',
                            location: 'wrld_1:1',
                            onlineSinceMs: 1_800_000_000_000,
                            onlineSinceLowerBound: true
                        }
                    }
                ]),
                usr_second: sliceOf([
                    {
                        userId: 'usr_shared',
                        displayName: 'Second',
                        presence: {
                            kind: 'online',
                            location: 'wrld_2:2',
                            onlineSinceMs: 1_700_000_000_000
                        }
                    }
                ])
            },
            isOwnerOnline: alwaysOnline(),
            focusedUserId: null
        });

        const view = merged.friendsById.usr_shared.$presence;
        // 下界起点更晚也不用：确切起点优先。
        expect(view).toMatchObject({
            kind: 'online',
            onlineSinceMs: 1_700_000_000_000
        });
        expect(
            view.kind === 'online' ? view.onlineSinceLowerBound : 'n/a'
        ).toBe(false);
    });

    it('prefers an exact start over a lower-bound start on a secondary display row', () => {
        const merged = buildMergedFriendRoster({
            ...activeSource([]),
            accountOrder: ['usr_self', 'usr_first', 'usr_second'],
            secondaryRosters: {
                usr_first: sliceOf([
                    {
                        userId: 'usr_shared',
                        displayName: 'First',
                        presence: {
                            kind: 'online',
                            location: 'wrld_1:1',
                            onlineSinceMs: 1_800_000_000_000,
                            onlineSinceLowerBound: true
                        }
                    }
                ]),
                usr_second: sliceOf([
                    {
                        userId: 'usr_shared',
                        displayName: 'Second',
                        presence: {
                            kind: 'online',
                            location: 'wrld_2:2',
                            onlineSinceMs: 1_700_000_000_000
                        }
                    }
                ])
            },
            isOwnerOnline: alwaysOnline(),
            focusedUserId: null
        });

        const row = merged.friendsById.usr_shared;
        expect(row.displayName).toBe('First');
        expect(row.$presence).toMatchObject({
            kind: 'online',
            onlineSinceMs: 1_700_000_000_000
        });
        const view = row.$presence;
        expect(
            view.kind === 'online' ? view.onlineSinceLowerBound : 'n/a'
        ).toBe(undefined);
    });
});
