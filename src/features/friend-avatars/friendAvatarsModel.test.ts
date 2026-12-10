import { describe, expect, it } from 'vitest';

import type { FriendAvatarUsageRow } from '@/platform/tauri/bindings';

import {
    buildFriendAvatarRows,
    countFriendAvatarVisibility,
    extractFriendAvatarFileId,
    filterFriendAvatarRows,
    searchFriendAvatarRows
} from './friendAvatarsModel';

function usageRow(
    overrides: Partial<FriendAvatarUsageRow>
): FriendAvatarUsageRow {
    return {
        userId: 'usr_friend',
        displayName: 'Friend',
        ownerId: 'usr_friend',
        avatarName: 'Avatar',
        thumbnailUrl: '',
        imageUrl: '',
        firstSeenAt: '2026-11-01T00:00:00.000Z',
        lastSeenAt: '2026-11-20T00:00:00.000Z',
        useCount: 1,
        ...overrides
    };
}

describe('extractFriendAvatarFileId', () => {
    it('extracts the file id from image and file urls', () => {
        expect(
            extractFriendAvatarFileId(
                'https://api.vrchat.cloud/api/1/image/file_1234abcd-0000/2/256'
            )
        ).toBe('file_1234abcd-0000');
        expect(
            extractFriendAvatarFileId('https://example.com/avatar.png')
        ).toBe('');
        expect(extractFriendAvatarFileId('')).toBe('');
    });
});

describe('buildFriendAvatarRows', () => {
    it('sorts the current avatar first, then by last seen descending', () => {
        const rows = buildFriendAvatarRows(
            [
                usageRow({
                    avatarName: 'Old',
                    lastSeenAt: '2026-10-01T00:00:00.000Z',
                    thumbnailUrl:
                        'https://api.vrchat.cloud/api/1/image/file_aaa/1/256'
                }),
                usageRow({
                    avatarName: 'Current',
                    lastSeenAt: '2026-11-20T00:00:00.000Z',
                    thumbnailUrl:
                        'https://api.vrchat.cloud/api/1/image/file_bbb/1/256'
                }),
                usageRow({
                    avatarName: 'Recent',
                    lastSeenAt: '2026-11-05T00:00:00.000Z',
                    thumbnailUrl:
                        'https://api.vrchat.cloud/api/1/image/file_ccc/1/256'
                })
            ],
            'file_bbb',
            new Set()
        );

        expect(rows.map((row) => row.avatarName)).toEqual([
            'Current',
            'Recent',
            'Old'
        ]);
        expect(rows[0].isCurrent).toBe(true);
        expect(rows.slice(1).every((row) => !row.isCurrent)).toBe(true);
    });

    it('sinks deleted avatars below the live ones without reordering them', () => {
        const rows = buildFriendAvatarRows(
            [
                usageRow({
                    avatarName: 'Live',
                    thumbnailUrl:
                        'https://api.vrchat.cloud/api/1/image/file_aaa/1/256'
                }),
                usageRow({
                    avatarName: 'Deleted',
                    thumbnailUrl:
                        'https://api.vrchat.cloud/api/1/image/file_gone/1/256'
                })
            ],
            '',
            new Set(['file_gone'])
        );

        expect(rows.map((row) => row.avatarName)).toEqual(['Live', 'Deleted']);
        expect(rows[1].isDeleted).toBe(true);
        expect(rows[0].isDeleted).toBe(false);
    });

    it('keeps the current avatar on top even when deleted', () => {
        const rows = buildFriendAvatarRows(
            [
                usageRow({
                    avatarName: 'Deleted Current',
                    thumbnailUrl:
                        'https://api.vrchat.cloud/api/1/image/file_gone/1/256'
                }),
                usageRow({
                    avatarName: 'Live Other',
                    thumbnailUrl:
                        'https://api.vrchat.cloud/api/1/image/file_aaa/1/256'
                })
            ],
            'file_gone',
            new Set(['file_gone'])
        );

        expect(rows[0].avatarName).toBe('Deleted Current');
        expect(rows[0].isCurrent).toBe(true);
        expect(rows[0].isDeleted).toBe(true);
    });

    it('classifies worn-by-others avatars as public and own as private', () => {
        const rows = buildFriendAvatarRows(
            [
                usageRow({
                    avatarName: 'SomeoneElses',
                    ownerId: 'usr_author'
                }),
                usageRow({
                    avatarName: 'OwnAvatar',
                    ownerId: 'usr_friend'
                })
            ],
            '',
            new Set()
        );

        const byName = new Map(rows.map((row) => [row.avatarName, row]));
        expect(byName.get('SomeoneElses')?.visibility).toBe('public');
        expect(byName.get('OwnAvatar')?.visibility).toBe('private');
    });

    it('builds stable row keys from user, owner, and avatar name', () => {
        const [row] = buildFriendAvatarRows(
            [usageRow({ userId: 'usr_a', ownerId: 'usr_b', avatarName: 'X' })],
            '',
            new Set()
        );
        expect(row.key).toBe('usr_a\nusr_b\nX');
    });
});

describe('filterFriendAvatarRows', () => {
    const rows = buildFriendAvatarRows(
        [
            usageRow({
                avatarName: 'PublicOne',
                ownerId: 'usr_author'
            }),
            usageRow({
                avatarName: 'PrivateOne',
                ownerId: 'usr_friend'
            })
        ],
        '',
        new Set()
    );

    it('returns everything on all', () => {
        expect(filterFriendAvatarRows(rows, 'all')).toHaveLength(2);
    });

    it('keeps only public rows on public', () => {
        const filtered = filterFriendAvatarRows(rows, 'public');
        expect(filtered).toHaveLength(1);
        expect(filtered[0].visibility).toBe('public');
    });

    it('keeps only private rows on private', () => {
        const filtered = filterFriendAvatarRows(rows, 'private');
        expect(filtered).toHaveLength(1);
        expect(filtered[0].visibility).toBe('private');
    });
});

describe('searchFriendAvatarRows', () => {
    const rows = buildFriendAvatarRows(
        [
            usageRow({ avatarName: 'Kemono Fox', displayName: 'Friend' }),
            usageRow({ avatarName: 'Robot', displayName: 'Friend' })
        ],
        '',
        new Set()
    );

    it('matches by avatar name case-insensitively', () => {
        expect(searchFriendAvatarRows(rows, 'kemono')).toHaveLength(1);
    });

    it('matches by display name', () => {
        expect(searchFriendAvatarRows(rows, 'friend')).toHaveLength(2);
    });

    it('returns everything for a blank query', () => {
        expect(searchFriendAvatarRows(rows, '  ')).toHaveLength(2);
    });
});

describe('countFriendAvatarVisibility', () => {
    it('counts public, private, and deleted separately', () => {
        const rows = buildFriendAvatarRows(
            [
                usageRow({
                    avatarName: 'DeletedPublic',
                    ownerId: 'usr_author',
                    thumbnailUrl:
                        'https://api.vrchat.cloud/api/1/image/file_gone/1/256'
                }),
                usageRow({
                    avatarName: 'LivePrivate',
                    ownerId: 'usr_friend'
                }),
                usageRow({
                    avatarName: 'LivePublic',
                    ownerId: 'usr_author'
                })
            ],
            '',
            new Set(['file_gone'])
        );

        expect(countFriendAvatarVisibility(rows)).toEqual({
            publicCount: 2,
            privateCount: 1,
            deletedCount: 1
        });
    });
});
