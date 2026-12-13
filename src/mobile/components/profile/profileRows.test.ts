import { describe, expect, it } from 'vitest';

import {
    isProfileMemoEmpty,
    normalizeFavoriteWorldRow,
    normalizeProfileAvatarRow,
    normalizeProfileAvatarUsageRow,
    normalizeProfileGroupRow,
    normalizeProfileUserRow,
    normalizeVisitedWorldRow
} from './profileRows';

describe('normalizeProfileUserRow', () => {
    it('normalizes a mutual friend row and falls back to the id', () => {
        expect(
            normalizeProfileUserRow({
                id: 'usr_a',
                displayName: 'Alice',
                username: 'alice',
                iconUrl: 'https://example.invalid/a.png',
                status: 'join me',
                statusDescription: '来玩'
            })
        ).toEqual({
            userId: 'usr_a',
            displayName: 'Alice',
            username: 'alice',
            iconUrl: 'https://example.invalid/a.png',
            status: 'join me',
            statusDescription: '来玩'
        });
        expect(
            normalizeProfileUserRow({ id: 'usr_b', username: 'bob' })
                ?.displayName
        ).toBe('bob');
    });

    it('drops rows without an id', () => {
        expect(normalizeProfileUserRow({ displayName: 'nobody' })).toBeNull();
        expect(normalizeProfileUserRow(null)).toBeNull();
    });
});

describe('normalizeProfileGroupRow', () => {
    it('keeps the backend fields and falls back to the group id', () => {
        expect(
            normalizeProfileGroupRow({
                groupId: 'grp_1',
                name: '',
                shortCode: 'ABC',
                iconUrl: null,
                memberCount: 42,
                permissions: ['group-members-manage']
            })
        ).toEqual({
            groupId: 'grp_1',
            name: 'grp_1',
            shortCode: 'ABC',
            iconUrl: '',
            memberCount: 42,
            permissions: ['group-members-manage']
        });
    });

    it('keeps a null member count as null', () => {
        expect(
            normalizeProfileGroupRow({
                groupId: 'grp_2',
                name: 'Group',
                memberCount: null
            })?.memberCount
        ).toBeNull();
        expect(normalizeProfileGroupRow({ name: 'no id' })).toBeNull();
    });
});

describe('world rows', () => {
    it('normalizes a visited world row', () => {
        expect(
            normalizeVisitedWorldRow({
                worldId: 'wrld_1',
                worldName: 'World One',
                visitCount: 3,
                totalTimeMs: 3_600_000,
                firstSeenAt: '2026-01-01T00:00:00Z',
                lastSeenAt: '2026-02-01T00:00:00Z'
            })
        ).toEqual({
            worldId: 'wrld_1',
            worldName: 'World One',
            imageUrl: '',
            visitCount: 3,
            totalTimeMs: 3_600_000,
            firstSeenAt: '2026-01-01T00:00:00Z',
            lastSeenAt: '2026-02-01T00:00:00Z',
            favoriteGroup: ''
        });
    });

    it('normalizes a favourite world row with its group label', () => {
        expect(
            normalizeFavoriteWorldRow(
                {
                    id: 'wrld_2',
                    name: 'World Two',
                    thumbnailImageUrl: 'https://example.invalid/w.png'
                },
                '收藏分组 A'
            )
        ).toEqual({
            worldId: 'wrld_2',
            worldName: 'World Two',
            imageUrl: 'https://example.invalid/w.png',
            visitCount: 0,
            totalTimeMs: 0,
            firstSeenAt: '',
            lastSeenAt: '',
            favoriteGroup: '收藏分组 A'
        });
        expect(normalizeFavoriteWorldRow({ name: 'no id' }, 'g')).toBeNull();
    });
});

describe('avatar rows', () => {
    it('normalizes a public avatar row', () => {
        expect(
            normalizeProfileAvatarRow({
                id: 'avtr_1',
                name: 'Avatar One',
                thumbnailImageUrl: 'https://example.invalid/a.png',
                authorId: 'usr_a',
                authorName: 'Alice',
                created_at: '2026-01-01T00:00:00Z'
            })
        ).toEqual({
            avatarId: 'avtr_1',
            name: 'Avatar One',
            imageUrl: 'https://example.invalid/a.png',
            authorId: 'usr_a',
            authorName: 'Alice',
            createdAt: '2026-01-01T00:00:00Z'
        });
        expect(normalizeProfileAvatarRow({ name: 'no id' })).toBeNull();
    });

    it('normalizes an observed avatar usage row', () => {
        expect(
            normalizeProfileAvatarUsageRow({
                avatarName: 'Avatar Two',
                thumbnailUrl: '',
                imageUrl: 'https://example.invalid/b.png',
                useCount: 2,
                firstSeenAt: '2026-01-01T00:00:00Z',
                lastSeenAt: '2026-02-01T00:00:00Z'
            })
        ).toEqual({
            avatarName: 'Avatar Two',
            thumbnailUrl: 'https://example.invalid/b.png',
            useCount: 2,
            firstSeenAt: '2026-01-01T00:00:00Z',
            lastSeenAt: '2026-02-01T00:00:00Z'
        });
        expect(normalizeProfileAvatarUsageRow({ useCount: 1 })).toBeNull();
    });
});

describe('isProfileMemoEmpty', () => {
    it('treats a note or a friend group as content', () => {
        expect(
            isProfileMemoEmpty({ memo: '', editedAt: '', friendGroups: [] })
        ).toBe(true);
        expect(isProfileMemoEmpty(null)).toBe(true);
        expect(
            isProfileMemoEmpty({
                memo: '备注',
                editedAt: '',
                friendGroups: []
            })
        ).toBe(false);
        expect(
            isProfileMemoEmpty({ memo: '', editedAt: '', friendGroups: ['A'] })
        ).toBe(false);
    });
});
