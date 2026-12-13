import { describe, expect, it } from 'vitest';

import {
    avatarFeedEntry,
    bioFeedEntry,
    gpsFeedEntry,
    groupChangeFeedEntry,
    statusFeedEntry
} from '@/components/feed/feedLiveTestEntries';
import type { FeedLiveEntryPayload } from '@/state/feedLiveTypes';

import { mergeFeedRowsWithSnapshot } from './feedLiveMergeService';

function projectLiveEntry(entry: FeedLiveEntryPayload) {
    const result = mergeFeedRowsWithSnapshot({
        buildMergeOptions: ({ rows }) => ({
            rows,
            userId: 'usr_self',
            maxRows: 10
        }),
        liveEntries: [{ sequence: 1, entry }],
        livePatches: [],
        minLiveSequence: 0,
        rows: []
    });
    expect(result.rows).toHaveLength(1);
    return result.rows[0];
}

describe('mergeFeedRowsWithSnapshot', () => {
    it('projects live avatar entries into feed rows', () => {
        expect(
            projectLiveEntry(
                avatarFeedEntry({
                    ownerId: 'usr_author_new',
                    previousOwnerId: 'usr_author_old',
                    avatarName: 'New Avatar',
                    previousAvatarName: 'Old Avatar',
                    currentAvatarImageUrl:
                        'https://api.vrchat.cloud/api/1/image/file_new/1/256',
                    previousCurrentAvatarImageUrl:
                        'https://api.vrchat.cloud/api/1/image/file_old/1/256'
                })
            )
        ).toMatchObject({
            type: 'Avatar',
            userId: 'usr_friend',
            displayName: 'Friend',
            ownerId: 'usr_author_new',
            previousOwnerId: 'usr_author_old',
            avatarName: 'New Avatar',
            previousAvatarName: 'Old Avatar',
            currentAvatarImageUrl:
                'https://api.vrchat.cloud/api/1/image/file_new/1/256',
            previousCurrentAvatarImageUrl:
                'https://api.vrchat.cloud/api/1/image/file_old/1/256'
        });
    });

    it('projects live bio entries into feed rows', () => {
        expect(
            projectLiveEntry(
                bioFeedEntry({ bio: 'new bio', previousBio: 'old bio' })
            )
        ).toMatchObject({
            type: 'Bio',
            userId: 'usr_friend',
            displayName: 'Friend',
            bio: 'new bio',
            previousBio: 'old bio'
        });
    });

    it('projects live mutual friend entries with both sides', () => {
        // 三个新变体要等 bindings 重新生成后才在联合类型里，这里按契约字段构造。
        const entry = {
            type: 'MutualFriendshipStart',
            created_at: '2026-08-11T00:00:00Z',
            userId: 'usr_a',
            displayName: 'A',
            friendId: 'usr_b',
            friendDisplayName: 'B',
            ownerUserId: 'usr_self'
        } as unknown as FeedLiveEntryPayload;
        expect(projectLiveEntry(entry)).toMatchObject({
            type: 'MutualFriendshipStart',
            userId: 'usr_a',
            displayName: 'A',
            friendId: 'usr_b',
            friendDisplayName: 'B'
        });
    });

    it('keeps live mutual opt-out rows without a second user', () => {
        const entry = {
            type: 'MutualOptOut',
            created_at: '2026-08-11T00:00:00Z',
            userId: 'usr_a',
            displayName: 'A',
            ownerUserId: 'usr_self'
        } as unknown as FeedLiveEntryPayload;
        const row = projectLiveEntry(entry);
        expect(row).toMatchObject({
            type: 'MutualOptOut',
            userId: 'usr_a',
            displayName: 'A'
        });
        expect(row.friendId).toBeUndefined();
        expect(row.friendDisplayName).toBeUndefined();
    });

    it('keeps mutual events that differ only by the second user', () => {
        // 与 Rust feed_row_content_key 对齐：共同好友行的第 4 段是 friendId，
        // 否则同一玩家同一时间戳的两条事件会被当成同一条合并掉。
        const entry = (friendId: string) =>
            ({
                type: 'MutualFriendshipStart',
                created_at: '2026-08-11T00:00:00Z',
                userId: 'usr_a',
                displayName: 'A',
                friendId,
                friendDisplayName: friendId.toUpperCase(),
                ownerUserId: 'usr_self'
            }) as unknown as FeedLiveEntryPayload;
        const result = mergeFeedRowsWithSnapshot({
            buildMergeOptions: ({ rows }) => ({
                rows,
                userId: 'usr_self',
                maxRows: 10
            }),
            liveEntries: [
                { sequence: 1, entry: entry('usr_b') },
                { sequence: 2, entry: entry('usr_c') }
            ],
            livePatches: [],
            minLiveSequence: 0,
            rows: []
        });
        expect(result.rows.map((row) => row.friendId).sort()).toEqual([
            'usr_b',
            'usr_c'
        ]);
    });

    it('keys live group changes by group id and applies matching corrections', () => {
        const entry = groupChangeFeedEntry({
            groupId: 'grp_watched',
            groupName: 'Watched Group',
            changeType: 'left'
        });
        const result = mergeFeedRowsWithSnapshot({
            buildMergeOptions: ({ rows }) => ({
                rows,
                userId: 'usr_self',
                maxRows: 10
            }),
            liveEntries: [{ sequence: 1, entry }],
            livePatches: [
                {
                    sequence: 2,
                    // 必须包含 groupId；漏掉 location 的投影无法命中该修正。
                    id: 'GroupChange:2026-08-11T00:00:00Z:usr_friend:grp_watched:',
                    fields: { displayName: 'Corrected Friend' }
                }
            ],
            minLiveSequence: 0,
            rows: [
                {
                    created_at: '2026-08-11T00:00:00Z',
                    type: 'GroupChange',
                    userId: 'usr_friend',
                    displayName: 'Friend',
                    location: 'grp_watched',
                    groupName: 'Old Group Name',
                    changeType: 'joined'
                }
            ]
        });

        // 同一玩家、时间、群组的持久化行必须被实时行替换，而非重复追加。
        expect(result.rows).toHaveLength(1);
        expect(result.rows[0]).toMatchObject({
            type: 'GroupChange',
            userId: 'usr_friend',
            displayName: 'Corrected Friend',
            location: 'grp_watched',
            groupName: 'Watched Group',
            changeType: 'left'
        });
    });

    it('matches live group changes by group name', () => {
        const result = mergeFeedRowsWithSnapshot({
            buildMergeOptions: ({ rows }) => ({
                rows,
                userId: 'usr_self',
                search: 'watched group',
                maxRows: 10
            }),
            liveEntries: [
                {
                    sequence: 1,
                    entry: groupChangeFeedEntry({
                        groupName: 'Watched Group'
                    })
                }
            ],
            livePatches: [],
            minLiveSequence: 0,
            rows: []
        });

        expect(result.rows).toHaveLength(1);
        expect(result.rows[0]).toMatchObject({
            type: 'GroupChange',
            groupName: 'Watched Group'
        });
    });

    it('drops only the location changes of location-hidden users', () => {
        const result = mergeFeedRowsWithSnapshot({
            buildMergeOptions: ({ rows }) => ({
                rows,
                userId: 'usr_self',
                locationHiddenUserIds: ['usr_friend'],
                maxRows: 10
            }),
            liveEntries: [
                { sequence: 1, entry: gpsFeedEntry() },
                { sequence: 2, entry: statusFeedEntry() },
                {
                    sequence: 3,
                    entry: gpsFeedEntry({ userId: 'usr_other' })
                }
            ],
            livePatches: [],
            minLiveSequence: 0,
            rows: []
        });

        expect(result.rows.map((row) => [row.userId, row.type])).toEqual([
            ['usr_other', 'GPS'],
            ['usr_friend', 'Status']
        ]);
    });

    describe('account scope', () => {
        function mergeWithScope(
            ownerUserIds: string[] | null,
            liveEntries: {
                sequence: number;
                ownerUserId?: string;
                entry: FeedLiveEntryPayload;
            }[]
        ) {
            return mergeFeedRowsWithSnapshot({
                buildMergeOptions: ({ rows }) => ({
                    rows,
                    userId: 'usr_self',
                    ownerUserIds,
                    maxRows: 10
                }),
                liveEntries,
                livePatches: [],
                minLiveSequence: 0,
                rows: []
            });
        }

        it('keeps only the current account without an explicit scope', () => {
            const result = mergeWithScope(null, [
                {
                    sequence: 1,
                    entry: gpsFeedEntry({ ownerUserId: 'usr_self' })
                },
                {
                    sequence: 2,
                    entry: gpsFeedEntry({
                        userId: 'usr_other_friend',
                        ownerUserId: 'usr_other'
                    })
                }
            ]);

            expect(result.rows.map((row) => row.ownerUserId)).toEqual([
                'usr_self'
            ]);
        });

        it('keeps every scoped account in the merged view', () => {
            const result = mergeWithScope(
                ['usr_self', 'usr_other'],
                [
                    {
                        sequence: 1,
                        entry: gpsFeedEntry({ ownerUserId: 'usr_self' })
                    },
                    {
                        sequence: 2,
                        entry: gpsFeedEntry({
                            userId: 'usr_other_friend',
                            ownerUserId: 'usr_other'
                        })
                    }
                ]
            );

            expect(result.rows.map((row) => row.ownerUserId)).toEqual([
                'usr_other',
                'usr_self'
            ]);
        });

        it('keeps only the focused account and drops owner-less legacy entries', () => {
            const result = mergeWithScope(
                ['usr_other'],
                [
                    {
                        sequence: 1,
                        entry: gpsFeedEntry({ ownerUserId: 'usr_self' })
                    },
                    {
                        sequence: 2,
                        entry: gpsFeedEntry({
                            userId: 'usr_other_friend',
                            ownerUserId: 'usr_other'
                        })
                    },
                    {
                        sequence: 3,
                        entry: statusFeedEntry({ userId: 'usr_legacy' })
                    }
                ]
            );

            expect(result.rows.map((row) => row.ownerUserId)).toEqual([
                'usr_other'
            ]);
        });

        it('falls back to the owner stamped on the pushed batch', () => {
            const result = mergeWithScope(
                ['usr_other'],
                [
                    {
                        sequence: 1,
                        ownerUserId: 'usr_other',
                        entry: gpsFeedEntry({ userId: 'usr_other_friend' })
                    }
                ]
            );

            expect(result.rows).toHaveLength(1);
            expect(result.rows[0]?.ownerUserId).toBe('usr_other');
        });
    });
});
