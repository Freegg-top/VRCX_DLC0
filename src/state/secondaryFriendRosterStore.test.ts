import { beforeEach, describe, expect, it } from 'vitest';

import { onlinePresence } from '@/test/presenceFixtures';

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
                    presence: { rev: 1, view: { kind: 'offline' } }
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
                    presence: { rev: 1, view: { kind: 'offline' } }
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
});
