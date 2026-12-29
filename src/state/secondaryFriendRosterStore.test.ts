import { beforeEach, describe, expect, it } from 'vitest';

import { onlinePresence, pendingPresence } from '@/test/presenceFixtures';

import {
    useSecondaryFriendRosterStore,
    type SecondaryRosterHydrationEntry
} from './secondaryFriendRosterStore';

function row(userId: string) {
    return useSecondaryFriendRosterStore.getState().rostersByOwner.usr_other
        ?.rowsById[userId];
}

describe('secondaryFriendRosterStore', () => {
    beforeEach(() => {
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
    });

    it('hydrates roster rows with no presence data and skips the active account', () => {
        const store = useSecondaryFriendRosterStore.getState();
        store.hydrateRosters(
            [
                {
                    ownerUserId: 'usr_other',
                    friends: [
                        {
                            userId: 'usr_a',
                            displayName: 'A',
                            avatarUrl: 'https://img.test/a.png'
                        }
                    ]
                },
                {
                    ownerUserId: 'usr_self',
                    friends: [{ userId: 'usr_b', displayName: 'B' }]
                }
            ],
            { excludeOwnerUserId: 'usr_self' }
        );

        expect(
            Object.keys(useSecondaryFriendRosterStore.getState().rostersByOwner)
        ).toEqual(['usr_other']);
        // 落库行没有在场字段 → presence 为 null（合流时按离线归桶，但仍显示记录）。
        expect(row('usr_a')).toEqual({
            userId: 'usr_a',
            displayName: 'A',
            avatarUrl: 'https://img.test/a.png',
            presence: null
        });
    });

    it('reads the presence columns once the backend ships them', () => {
        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    {
                        userId: 'usr_a',
                        displayName: 'A',
                        avatarUrl: null,
                        state: 'online',
                        location: 'wrld_1:123',
                        lastSeenAt: '2026-05-15T00:00:00Z'
                    },
                    {
                        userId: 'usr_b',
                        displayName: 'B',
                        avatarUrl: null,
                        state: 'offline',
                        location: null,
                        lastSeenAt: null
                    }
                ]
            }
        ]);

        expect(row('usr_a')?.presence).toEqual({
            kind: 'online',
            location: 'wrld_1:123',
            updatedAt: '2026-05-15T00:00:00Z'
        });
        expect(row('usr_b')?.presence).toEqual({
            kind: 'offline',
            location: null,
            updatedAt: null
        });
    });

    it('applies realtime patches and keeps the hydrated display name', () => {
        const store = useSecondaryFriendRosterStore.getState();
        store.hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [{ userId: 'usr_a', displayName: 'Hydrated' }]
            }
        ]);

        store.applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_a',
                    record: { id: 'usr_a' },
                    presence: { rev: 3, view: onlinePresence('wrld_2:456') }
                }
            ],
            7
        );

        expect(row('usr_a')?.displayName).toBe('Hydrated');
        expect(row('usr_a')?.presence).toMatchObject({
            kind: 'online',
            location: 'wrld_2:456'
        });
        expect(
            useSecondaryFriendRosterStore.getState().rostersByOwner.usr_other
                ?.lastGeneration
        ).toBe(7);
    });

    it('creates a minimal row for a friend that only the realtime patch knows', () => {
        useSecondaryFriendRosterStore.getState().applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_new',
                    record: {},
                    presence: {
                        rev: 1,
                        view: { kind: 'offline', sinceMs: null }
                    }
                }
            ],
            1
        );

        // 补丁里没有 displayName：先建最小行（回落 id），等水合补齐。
        expect(row('usr_new')).toMatchObject({
            userId: 'usr_new',
            displayName: 'usr_new',
            presence: { kind: 'offline' }
        });
    });

    it('drops a batch whose generation went backwards for that owner only', () => {
        const store = useSecondaryFriendRosterStore.getState();
        store.applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_a',
                    record: { id: 'usr_a', displayName: 'New' },
                    presence: { rev: 2, view: onlinePresence() }
                }
            ],
            9
        );
        store.applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_a',
                    record: { id: 'usr_a', displayName: 'Stale' },
                    presence: {
                        rev: 1,
                        view: { kind: 'offline', sinceMs: null }
                    }
                }
            ],
            4
        );

        expect(row('usr_a')?.displayName).toBe('New');
        expect(row('usr_a')?.presence?.kind).toBe('online');

        // 另一条通道的 generation 与主通道不同源：各记各的，不受上面影响。
        store.applyPatches(
            'usr_third',
            [
                {
                    userId: 'usr_b',
                    record: { id: 'usr_b', displayName: 'Third' }
                }
            ],
            2
        );
        expect(
            useSecondaryFriendRosterStore.getState().rostersByOwner.usr_third
                ?.rowsById.usr_b.displayName
        ).toBe('Third');
    });

    it('does not let a re-hydration wipe the fresher realtime presence', () => {
        const store = useSecondaryFriendRosterStore.getState();
        store.applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_a',
                    record: { id: 'usr_a', displayName: 'A' },
                    presence: { rev: 1, view: onlinePresence() }
                }
            ],
            1
        );

        store.hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [{ userId: 'usr_a', displayName: 'A (db)' }]
            }
        ]);

        expect(row('usr_a')?.displayName).toBe('A (db)');
        expect(row('usr_a')?.presence?.kind).toBe('online');
    });

    it('hydrates the profile field group once the backend ships it', () => {
        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    {
                        userId: 'usr_a',
                        displayName: 'A',
                        status: 'join me',
                        statusDescription: '在摸鱼',
                        iconFrame: 'invt_frame',
                        nameplateEffect: 'invt_nameplate',
                        profileEffect: 'invt_effect',
                        bannerUrl: 'https://img.test/banner.png',
                        bannerType: 'image',
                        bannerColor: 'ff00aa',
                        iconUrl: 'https://img.test/full.png',
                        badges: [{ id: 'bdg_1' }],
                        ageVerified: false,
                        allowAvatarCopying: true
                    }
                ]
            }
        ]);

        expect(row('usr_a')?.profile).toEqual({
            status: 'join me',
            statusDescription: '在摸鱼',
            iconFrame: 'invt_frame',
            nameplateEffect: 'invt_nameplate',
            profileEffect: 'invt_effect',
            bannerUrl: 'https://img.test/banner.png',
            bannerType: 'image',
            bannerColor: 'ff00aa',
            iconUrl: 'https://img.test/full.png',
            badges: [{ id: 'bdg_1' }],
            // false 是有效值：只有「不是布尔」才算缺失。
            ageVerified: false,
            allowAvatarCopying: true
        });
    });

    it('ignores profile fields whose type does not match', () => {
        // 故意喂一份类型不对的载荷（后端「没记录」给 null，或字段类型与契约不符）：
        // 读取端必须按缺失处理，不合成假值。
        const malformedEntry = {
            userId: 'usr_a',
            displayName: 'A',
            statusDescription: null,
            iconFrame: 42,
            badges: 'bdg_1',
            ageVerified: 'yes'
        } as unknown as SecondaryRosterHydrationEntry;

        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [malformedEntry]
            }
        ]);

        expect(row('usr_a')?.profile).toBeUndefined();
    });

    it('keeps an empty status description as a real value', () => {
        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    {
                        userId: 'usr_a',
                        displayName: 'A',
                        statusDescription: ''
                    }
                ]
            }
        ]);

        // 空串 = 好友清空了签名：字段要留下，行内小字据此不显示（而不是回落旧值）。
        expect(row('usr_a')?.profile).toEqual({ statusDescription: '' });
    });

    it('lets a realtime patch profile override the hydrated snapshot', () => {
        const store = useSecondaryFriendRosterStore.getState();
        store.hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    {
                        userId: 'usr_a',
                        displayName: 'A',
                        statusDescription: '旧签名',
                        iconFrame: 'invt_frame'
                    }
                ]
            }
        ]);

        store.applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_a',
                    record: {
                        id: 'usr_a',
                        displayName: 'A',
                        statusDescription: '新签名'
                    },
                    presence: { rev: 1, view: onlinePresence() }
                }
            ],
            1
        );

        // 补丁带到的字段压过落库快照；没带的字段保留旧值。
        expect(row('usr_a')?.profile).toEqual({
            statusDescription: '新签名',
            iconFrame: 'invt_frame'
        });
    });

    it('does not let a re-hydration overwrite patch profile fields', () => {
        const store = useSecondaryFriendRosterStore.getState();
        store.applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_a',
                    record: {
                        id: 'usr_a',
                        displayName: 'A',
                        statusDescription: '实时签名'
                    }
                }
            ],
            1
        );

        store.hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    {
                        userId: 'usr_a',
                        displayName: 'A',
                        statusDescription: '落库签名',
                        bannerUrl: 'https://img.test/banner.png'
                    }
                ]
            }
        ]);

        // 实时补丁更准：落库快照只补补丁没带的字段。
        expect(row('usr_a')?.profile).toEqual({
            statusDescription: '实时签名',
            bannerUrl: 'https://img.test/banner.png'
        });
    });

    it('keeps the row revision stable for an equivalent badge payload', () => {
        const store = useSecondaryFriendRosterStore.getState();
        store.applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_a',
                    record: {
                        id: 'usr_a',
                        displayName: 'A',
                        badges: [{ id: 'bdg_1' }]
                    }
                }
            ],
            1
        );
        const revision =
            useSecondaryFriendRosterStore.getState().rostersByOwner.usr_other
                ?.revision ?? 0;

        store.applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_a',
                    record: {
                        id: 'usr_a',
                        displayName: 'A',
                        // 每次载荷都是新数组引用，内容相同就不能算「行变了」。
                        badges: [{ id: 'bdg_1' }]
                    }
                }
            ],
            2
        );

        expect(
            useSecondaryFriendRosterStore.getState().rostersByOwner.usr_other
                ?.revision
        ).toBe(revision);
        expect(row('usr_a')?.profile?.badges).toEqual([{ id: 'bdg_1' }]);
    });

    it('keeps the trust level and tags from a hydrated roster row', () => {
        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    {
                        userId: 'usr_a',
                        displayName: 'A',
                        // 第二通道 / 落库名册只带等级字符串：没有它名字只能灰。
                        trustLevel: 'Trusted User',
                        tags: ['system_trust_veteran']
                    }
                ]
            }
        ]);

        expect(row('usr_a')?.profile).toEqual({
            trustLevel: 'Trusted User',
            tags: ['system_trust_veteran']
        });
    });

    it('keeps the trust level and tags from a realtime patch record', () => {
        useSecondaryFriendRosterStore.getState().applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_a',
                    record: {
                        id: 'usr_a',
                        displayName: 'A',
                        trustLevel: 'Known User',
                        tags: ['system_trust_trusted']
                    }
                }
            ],
            1
        );

        expect(row('usr_a')?.profile).toEqual({
            trustLevel: 'Known User',
            tags: ['system_trust_trusted']
        });
    });

    it('reads the derived $trustLevel key the second channel ships', () => {
        // 第二通道基线 / 补丁把等级放在派生键 `$trustLevel`（Rust derived_keys）。
        useSecondaryFriendRosterStore.getState().applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_a',
                    record: {
                        id: 'usr_a',
                        displayName: 'A',
                        $trustLevel: 'Trusted User'
                    }
                }
            ],
            1
        );

        // 统一收成 `trustLevel`（合成行 / 着色只认这个名字）。
        expect(row('usr_a')?.profile).toEqual({ trustLevel: 'Trusted User' });
    });

    it('prefers the derived $trustLevel over a stale plain trustLevel', () => {
        useSecondaryFriendRosterStore.getState().applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_a',
                    record: {
                        id: 'usr_a',
                        displayName: 'A',
                        $trustLevel: 'Known User',
                        trustLevel: 'Visitor'
                    }
                }
            ],
            1
        );

        expect(row('usr_a')?.profile).toEqual({ trustLevel: 'Known User' });
    });

    it('lets a realtime patch trust level win over the hydrated snapshot', () => {
        const store = useSecondaryFriendRosterStore.getState();
        store.hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    {
                        userId: 'usr_a',
                        displayName: 'A',
                        trustLevel: 'Visitor',
                        tags: []
                    }
                ]
            }
        ]);

        store.applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_a',
                    record: {
                        id: 'usr_a',
                        displayName: 'A',
                        trustLevel: 'New User',
                        tags: ['system_trust_basic']
                    }
                }
            ],
            1
        );

        expect(row('usr_a')?.profile).toEqual({
            trustLevel: 'New User',
            tags: ['system_trust_basic']
        });
    });

    it('does not let a re-hydration overwrite the realtime trust fields', () => {
        const store = useSecondaryFriendRosterStore.getState();
        store.applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_a',
                    record: {
                        id: 'usr_a',
                        displayName: 'A',
                        trustLevel: 'Trusted User',
                        tags: ['system_trust_veteran']
                    }
                }
            ],
            1
        );

        store.hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    {
                        userId: 'usr_a',
                        displayName: 'A',
                        trustLevel: 'Visitor',
                        tags: []
                    }
                ]
            }
        ]);

        expect(row('usr_a')?.profile).toEqual({
            trustLevel: 'Trusted User',
            tags: ['system_trust_veteran']
        });
    });

    it('ignores trust fields whose type does not match', () => {
        const malformedEntry = {
            userId: 'usr_a',
            displayName: 'A',
            trustLevel: 5,
            tags: 'system_trust_basic'
        } as unknown as SecondaryRosterHydrationEntry;

        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [malformedEntry]
            }
        ]);

        expect(row('usr_a')?.profile).toBeUndefined();
    });

    it('keeps only string tags', () => {
        const entry = {
            userId: 'usr_a',
            displayName: 'A',
            tags: ['system_trust_basic', 42, null]
        } as unknown as SecondaryRosterHydrationEntry;

        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [entry]
            }
        ]);

        expect(row('usr_a')?.profile?.tags).toEqual(['system_trust_basic']);
    });

    it('keeps the row revision stable for an equivalent tags payload', () => {
        const store = useSecondaryFriendRosterStore.getState();
        store.applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_a',
                    record: {
                        id: 'usr_a',
                        displayName: 'A',
                        trustLevel: 'User',
                        tags: ['system_trust_known']
                    }
                }
            ],
            1
        );
        const revision =
            useSecondaryFriendRosterStore.getState().rostersByOwner.usr_other
                ?.revision ?? 0;

        store.applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_a',
                    record: {
                        id: 'usr_a',
                        displayName: 'A',
                        trustLevel: 'User',
                        // 新数组引用、内容相同：不能算「行变了」。
                        tags: ['system_trust_known']
                    }
                }
            ],
            2
        );

        expect(
            useSecondaryFriendRosterStore.getState().rostersByOwner.usr_other
                ?.revision
        ).toBe(revision);

        // 等级 / 标签真的变了才 +1。
        store.applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_a',
                    record: {
                        id: 'usr_a',
                        displayName: 'A',
                        trustLevel: 'Known User',
                        tags: ['system_trust_trusted']
                    }
                }
            ],
            3
        );

        expect(
            useSecondaryFriendRosterStore.getState().rostersByOwner.usr_other
                ?.revision
        ).toBe(revision + 1);
        expect(row('usr_a')?.profile).toEqual({
            trustLevel: 'Known User',
            tags: ['system_trust_trusted']
        });
    });

    it('removes friends and prunes owners that left the registry', () => {
        const store = useSecondaryFriendRosterStore.getState();
        store.hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    { userId: 'usr_a', displayName: 'A' },
                    { userId: 'usr_b', displayName: 'B' }
                ]
            },
            {
                ownerUserId: 'usr_removed',
                friends: [{ userId: 'usr_c', displayName: 'C' }]
            }
        ]);

        store.removeFriends('usr_other', ['usr_a']);
        expect(
            Object.keys(
                useSecondaryFriendRosterStore.getState().rostersByOwner
                    .usr_other?.rowsById ?? {}
            )
        ).toEqual(['usr_b']);

        store.pruneOwners(['usr_other']);
        expect(
            Object.keys(useSecondaryFriendRosterStore.getState().rostersByOwner)
        ).toEqual(['usr_other']);
    });

    it('clears a single owner slice', () => {
        const store = useSecondaryFriendRosterStore.getState();
        store.hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [{ userId: 'usr_a', displayName: 'A' }]
            }
        ]);

        store.clearOwner('usr_other');
        expect(
            useSecondaryFriendRosterStore.getState().rostersByOwner.usr_other
        ).toBeUndefined();
    });

    // —— 在线起点 / 活动时间（合流「最后活跃 / 最后见过」排序的数据源）——

    it('keeps the online start of a realtime patch on the presence', () => {
        useSecondaryFriendRosterStore.getState().applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_a',
                    record: { id: 'usr_a', displayName: 'A' },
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

        expect(row('usr_a')?.presence?.kind).toBe('online');
        expect(row('usr_a')?.presence?.onlineSinceMs).toBe(1_700_000_000_000);
    });

    it('leaves the online start unset when the patch does not know it', () => {
        // 未知 ≠ 0：键必须整个不存在，消费侧才回退到最后活跃时间。
        useSecondaryFriendRosterStore.getState().applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_a',
                    record: { id: 'usr_a', displayName: 'A' },
                    // onlineSinceMs 为 null（后端「起点未知」）。
                    presence: { rev: 1, view: onlinePresence('wrld_1:1') }
                },
                {
                    userId: 'usr_b',
                    record: { id: 'usr_b', displayName: 'B' },
                    presence: { rev: 1, view: pendingPresence('wrld_1:1') }
                }
            ],
            1
        );

        expect(row('usr_a')?.presence).not.toHaveProperty('onlineSinceMs');
        expect(row('usr_b')?.presence?.kind).toBe('online');
        expect(row('usr_b')?.presence).not.toHaveProperty('onlineSinceMs');
    });

    it('never writes an online start for a non-online patch', () => {
        useSecondaryFriendRosterStore.getState().applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_offline',
                    record: { id: 'usr_offline', displayName: 'Offline' },
                    presence: {
                        rev: 1,
                        view: { kind: 'offline', sinceMs: null }
                    }
                },
                {
                    userId: 'usr_active',
                    record: { id: 'usr_active', displayName: 'Active' },
                    presence: {
                        rev: 1,
                        view: { kind: 'active', platform: '' }
                    }
                }
            ],
            1
        );

        expect(row('usr_offline')?.presence).not.toHaveProperty(
            'onlineSinceMs'
        );
        expect(row('usr_active')?.presence).not.toHaveProperty('onlineSinceMs');
    });

    it('keeps the hydrated online start and last seen time on the row', () => {
        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    {
                        userId: 'usr_a',
                        displayName: 'A',
                        state: 'online',
                        location: 'wrld_1:123',
                        lastSeenAt: '2026-05-15T00:00:00Z',
                        onlineSinceMs: 1_700_000_000_000
                    }
                ]
            }
        ]);

        // 水合起点是**行级**字段：与补丁来源的 presence.onlineSinceMs 分开存，
        // 两个来源在行上始终可区分。
        expect(row('usr_a')?.hydratedOnlineSinceMs).toBe(1_700_000_000_000);
        expect(row('usr_a')?.lastSeenAt).toBe('2026-05-15T00:00:00Z');
        expect(row('usr_a')?.presence).not.toHaveProperty('onlineSinceMs');
        // presence.updatedAt 的既有语义不变（仍是 lastSeenAt）。
        expect(row('usr_a')?.presence?.updatedAt).toBe('2026-05-15T00:00:00Z');
    });

    it('leaves the hydrated online start unset when the backend does not know it', () => {
        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    {
                        userId: 'usr_a',
                        displayName: 'A',
                        state: 'online',
                        // 最新事件是 Offline / 没有历史事件 → null = 未知。
                        onlineSinceMs: null,
                        lastSeenAt: null
                    }
                ]
            }
        ]);

        expect(row('usr_a')?.hydratedOnlineSinceMs).toBeUndefined();
        expect(row('usr_a')?.lastSeenAt).toBeUndefined();
    });

    it('ignores an online start that is not a positive finite number', () => {
        const malformed = {
            userId: 'usr_a',
            displayName: 'A',
            state: 'online',
            onlineSinceMs: 0
        } as unknown as SecondaryRosterHydrationEntry;
        const malformedText = {
            userId: 'usr_b',
            displayName: 'B',
            state: 'online',
            onlineSinceMs: '1700000000000'
        } as unknown as SecondaryRosterHydrationEntry;

        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [malformed, malformedText]
            }
        ]);

        // 0 / 字符串都不是「已知起点」：按未知处理，绝不当成 0 落行。
        expect(row('usr_a')?.hydratedOnlineSinceMs).toBeUndefined();
        expect(row('usr_b')?.hydratedOnlineSinceMs).toBeUndefined();
    });

    it('lets a patch record activity override old values and keeps them when absent', () => {
        const store = useSecondaryFriendRosterStore.getState();
        store.applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_a',
                    record: {
                        id: 'usr_a',
                        displayName: 'A',
                        last_activity: '2026-05-01T00:00:00Z',
                        last_login: '2026-05-02T00:00:00Z'
                    }
                }
            ],
            1
        );

        expect(row('usr_a')?.lastActivity).toBe('2026-05-01T00:00:00Z');
        expect(row('usr_a')?.lastLogin).toBe('2026-05-02T00:00:00Z');

        // 补丁没带这两个键 = 「缺失」而不是「清空」：旧值必须留着。
        store.applyPatches(
            'usr_other',
            [{ userId: 'usr_a', record: { id: 'usr_a', displayName: 'A' } }],
            2
        );

        expect(row('usr_a')?.lastActivity).toBe('2026-05-01T00:00:00Z');
        expect(row('usr_a')?.lastLogin).toBe('2026-05-02T00:00:00Z');

        // 带了就压过旧值（补丁更新）。
        store.applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_a',
                    record: {
                        id: 'usr_a',
                        displayName: 'A',
                        last_activity: '2026-06-01T00:00:00Z',
                        last_login: '2026-06-02T00:00:00Z'
                    }
                }
            ],
            3
        );

        expect(row('usr_a')?.lastActivity).toBe('2026-06-01T00:00:00Z');
        expect(row('usr_a')?.lastLogin).toBe('2026-06-02T00:00:00Z');
    });

    it('treats an empty activity string as missing instead of an empty value', () => {
        useSecondaryFriendRosterStore.getState().applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_a',
                    record: {
                        id: 'usr_a',
                        displayName: 'A',
                        last_activity: '',
                        last_login: null
                    }
                }
            ],
            1
        );

        // 空串在侧栏排序里有「待得最久」的含义：后端缺失时不写空串，这里也不合成。
        expect(row('usr_a')?.lastActivity).toBeUndefined();
        expect(row('usr_a')?.lastLogin).toBeUndefined();
    });

    it('does not let a re-hydration wipe the patch activity values', () => {
        const store = useSecondaryFriendRosterStore.getState();
        store.applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_a',
                    record: {
                        id: 'usr_a',
                        displayName: 'A',
                        last_activity: '2026-05-01T00:00:00Z',
                        last_login: '2026-05-02T00:00:00Z'
                    }
                }
            ],
            1
        );

        store.hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    {
                        userId: 'usr_a',
                        displayName: 'A (db)',
                        lastSeenAt: '2026-04-01T00:00:00Z'
                    }
                ]
            }
        ]);

        // 行是整条重建的：补丁来源的实时值必须显式保留。
        expect(row('usr_a')?.lastActivity).toBe('2026-05-01T00:00:00Z');
        expect(row('usr_a')?.lastLogin).toBe('2026-05-02T00:00:00Z');
        // 水合来源的字段照常落行。
        expect(row('usr_a')?.lastSeenAt).toBe('2026-04-01T00:00:00Z');
    });

    it('does not let a patch wipe the hydrated online start and last seen time', () => {
        const store = useSecondaryFriendRosterStore.getState();
        store.hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    {
                        userId: 'usr_a',
                        displayName: 'A',
                        state: 'online',
                        lastSeenAt: '2026-05-15T00:00:00Z',
                        onlineSinceMs: 1_700_000_000_000
                    }
                ]
            }
        ]);

        store.applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_a',
                    record: { id: 'usr_a', displayName: 'A' },
                    // 补丁在线但起点未知：补丁来源不写键，水合来源原样保留。
                    presence: { rev: 1, view: onlinePresence('wrld_1:1') }
                }
            ],
            1
        );

        expect(row('usr_a')?.hydratedOnlineSinceMs).toBe(1_700_000_000_000);
        expect(row('usr_a')?.lastSeenAt).toBe('2026-05-15T00:00:00Z');
        expect(row('usr_a')?.presence).not.toHaveProperty('onlineSinceMs');
    });

    it('treats a row as changed when only the activity fields change', () => {
        const store = useSecondaryFriendRosterStore.getState();
        store.applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_a',
                    record: {
                        id: 'usr_a',
                        displayName: 'A',
                        last_activity: '2026-05-01T00:00:00Z'
                    }
                }
            ],
            1
        );
        const revision =
            useSecondaryFriendRosterStore.getState().rostersByOwner.usr_other
                ?.revision ?? 0;

        // 等价载荷：不能算「行变了」。
        store.applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_a',
                    record: {
                        id: 'usr_a',
                        displayName: 'A',
                        last_activity: '2026-05-01T00:00:00Z'
                    }
                }
            ],
            2
        );
        expect(
            useSecondaryFriendRosterStore.getState().rostersByOwner.usr_other
                ?.revision
        ).toBe(revision);

        // 只有活动时间变了：必须 +1，否则更新会被判成没变而丢。
        store.applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_a',
                    record: {
                        id: 'usr_a',
                        displayName: 'A',
                        last_activity: '2026-06-01T00:00:00Z'
                    }
                }
            ],
            3
        );
        expect(
            useSecondaryFriendRosterStore.getState().rostersByOwner.usr_other
                ?.revision
        ).toBe(revision + 1);
    });

    it('treats a row as changed when only the hydrated online start changes', () => {
        const store = useSecondaryFriendRosterStore.getState();
        const hydrate = (onlineSinceMs: number) =>
            store.hydrateRosters([
                {
                    ownerUserId: 'usr_other',
                    friends: [
                        {
                            userId: 'usr_a',
                            displayName: 'A',
                            state: 'online',
                            lastSeenAt: '2026-05-15T00:00:00Z',
                            onlineSinceMs
                        }
                    ]
                }
            ]);

        hydrate(1_700_000_000_000);
        const revision =
            useSecondaryFriendRosterStore.getState().rostersByOwner.usr_other
                ?.revision ?? 0;

        hydrate(1_700_000_000_000);
        expect(
            useSecondaryFriendRosterStore.getState().rostersByOwner.usr_other
                ?.revision
        ).toBe(revision);

        hydrate(1_800_000_000_000);
        expect(
            useSecondaryFriendRosterStore.getState().rostersByOwner.usr_other
                ?.revision
        ).toBe(revision + 1);
        expect(row('usr_a')?.hydratedOnlineSinceMs).toBe(1_800_000_000_000);
    });
});

describe('secondaryFriendRosterStore online start lower bound', () => {
    beforeEach(() => {
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
    });

    it('carries the lower-bound flag of a patch online start', () => {
        useSecondaryFriendRosterStore.getState().applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_lower',
                    record: { id: 'usr_lower', displayName: 'Lower' },
                    presence: {
                        rev: 1,
                        view: onlinePresence(
                            'wrld_1:1',
                            'standalonewindows',
                            1_700_000_000_000,
                            true
                        )
                    }
                },
                {
                    userId: 'usr_exact',
                    record: { id: 'usr_exact', displayName: 'Exact' },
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

        expect(row('usr_lower')?.presence?.onlineSinceMs).toBe(
            1_700_000_000_000
        );
        expect(row('usr_lower')?.presence?.onlineSinceLowerBound).toBe(true);
        // 起点确切时不写这个键（与后端口径一致）。
        expect(row('usr_exact')?.presence).not.toHaveProperty(
            'onlineSinceLowerBound'
        );
    });
});
