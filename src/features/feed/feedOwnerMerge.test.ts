import { describe, expect, it } from 'vitest';

import type { FeedRow } from '@/components/feed/feedTypes';

import { mergeFeedRowsAcrossOwners } from './feedOwnerMerge';

const BASE_TIME_MS = Date.parse('2026-08-11T00:00:00Z');

function at(offsetSeconds: number) {
    return new Date(BASE_TIME_MS + offsetSeconds * 1000).toISOString();
}

function gpsRow(overrides: Partial<FeedRow> = {}): FeedRow {
    return {
        type: 'GPS',
        userId: 'usr_friend',
        displayName: 'Zed Yang',
        location: 'wrld_test:12345',
        worldName: 'Test World',
        created_at: at(0),
        ...overrides
    };
}

describe('mergeFeedRowsAcrossOwners', () => {
    it('merges two owners recording the same GPS move into the earliest row', () => {
        const rows: FeedRow[] = [
            gpsRow({
                rowId: 2,
                ownerUserId: 'usr_b',
                created_at: at(0.5)
            }),
            gpsRow({ rowId: 1, ownerUserId: 'usr_a', created_at: at(0) })
        ];

        const merged = mergeFeedRowsAcrossOwners(rows);

        expect(merged).toHaveLength(1);
        expect(merged[0].rowId).toBe(1);
        expect(merged[0].created_at).toBe(at(0));
        // 行操作仍以代表行的账号执行。
        expect(merged[0].ownerUserId).toBe('usr_a');
        expect(merged[0].ownerUserIds).toEqual(['usr_a', 'usr_b']);
        expect(rows).toHaveLength(2);
    });

    it('merges polled types across a longer window than realtime types', () => {
        const avatarRows: FeedRow[] = [
            {
                type: 'Avatar',
                userId: 'usr_friend',
                avatarName: 'Kaguya_FT',
                currentAvatarThumbnailImageUrl:
                    'https://api.example.test/file/file_abc/1',
                ownerUserId: 'usr_b',
                created_at: at(40)
            },
            {
                type: 'Avatar',
                userId: 'usr_friend',
                avatarName: 'Kaguya_FT',
                currentAvatarThumbnailImageUrl:
                    'https://api.example.test/file/file_abc/1',
                ownerUserId: 'usr_a',
                created_at: at(0)
            }
        ];

        expect(mergeFeedRowsAcrossOwners(avatarRows)).toHaveLength(1);
    });

    it('normalises the avatar image by file id before comparing', () => {
        const rows: FeedRow[] = [
            {
                type: 'Avatar',
                userId: 'usr_friend',
                currentAvatarImageUrl:
                    'https://api.example.test/file/file_abc/2/file',
                ownerUserId: 'usr_b',
                created_at: at(10)
            },
            {
                type: 'Avatar',
                userId: 'usr_friend',
                currentAvatarThumbnailImageUrl:
                    'https://api.example.test/file/file_abc/1',
                ownerUserId: 'usr_a',
                created_at: at(0)
            }
        ];

        expect(mergeFeedRowsAcrossOwners(rows)).toHaveLength(1);
    });

    it('never merges two rows of the same owner', () => {
        const rows: FeedRow[] = [
            gpsRow({ rowId: 3, ownerUserId: 'usr_b', created_at: at(2) }),
            gpsRow({ rowId: 2, ownerUserId: 'usr_a', created_at: at(1) }),
            gpsRow({ rowId: 1, ownerUserId: 'usr_a', created_at: at(0) })
        ];

        const merged = mergeFeedRowsAcrossOwners(rows);

        // usr_a 的两行是两件事：只有一行能与 usr_b 归并。
        // 贪心从时间最近的一对开始 → usr_b(2s) 与 usr_a(1s) 配对，另一条 usr_a 留在原地。
        expect(merged).toHaveLength(2);
        expect(merged.map((row) => row.rowId)).toEqual([2, 1]);
        expect(merged[0].ownerUserIds).toEqual(['usr_a', 'usr_b']);
        expect(merged[1].ownerUserIds).toBeUndefined();
    });

    it('keeps rows with different content apart', () => {
        const rows: FeedRow[] = [
            gpsRow({
                ownerUserId: 'usr_b',
                location: 'wrld_other:1',
                created_at: at(1)
            }),
            gpsRow({ ownerUserId: 'usr_a', created_at: at(0) })
        ];

        expect(mergeFeedRowsAcrossOwners(rows)).toHaveLength(2);
    });

    it('keeps rows of different users apart', () => {
        const rows: FeedRow[] = [
            gpsRow({
                ownerUserId: 'usr_b',
                userId: 'usr_other',
                created_at: at(1)
            }),
            gpsRow({ ownerUserId: 'usr_a', created_at: at(0) })
        ];

        expect(mergeFeedRowsAcrossOwners(rows)).toHaveLength(2);
    });

    it('does not merge beyond the realtime window', () => {
        const rows: FeedRow[] = [
            gpsRow({ ownerUserId: 'usr_b', created_at: at(121) }),
            gpsRow({ ownerUserId: 'usr_a', created_at: at(0) })
        ];

        expect(mergeFeedRowsAcrossOwners(rows)).toHaveLength(2);
    });

    it('does not merge polled types beyond the polled window', () => {
        const rows: FeedRow[] = [
            {
                type: 'Bio',
                userId: 'usr_friend',
                bio: 'hello',
                ownerUserId: 'usr_b',
                created_at: at(30 * 60 + 1)
            },
            {
                type: 'Bio',
                userId: 'usr_friend',
                bio: 'hello',
                ownerUserId: 'usr_a',
                created_at: at(0)
            }
        ];

        expect(mergeFeedRowsAcrossOwners(rows)).toHaveLength(2);
    });

    it('is a no-op when only one owner is present', () => {
        const rows: FeedRow[] = [
            gpsRow({ ownerUserId: 'usr_a', created_at: at(1) }),
            gpsRow({ ownerUserId: 'usr_a', created_at: at(0) })
        ];

        expect(mergeFeedRowsAcrossOwners(rows)).toEqual(rows);
        expect(mergeFeedRowsAcrossOwners(rows)).toBe(rows);
    });

    it('is a no-op for legacy rows without an owner', () => {
        const rows: FeedRow[] = [
            gpsRow({ created_at: at(1) }),
            gpsRow({ created_at: at(0) })
        ];

        expect(mergeFeedRowsAcrossOwners(rows)).toBe(rows);
    });

    it('never merges mutual friend types', () => {
        const rows: FeedRow[] = [
            {
                type: 'MutualFriendshipStart',
                userId: 'usr_a',
                friendId: 'usr_b',
                ownerUserId: 'usr_second',
                created_at: at(1)
            },
            {
                type: 'MutualFriendshipStart',
                userId: 'usr_a',
                friendId: 'usr_b',
                ownerUserId: 'usr_first',
                created_at: at(0)
            }
        ];

        expect(mergeFeedRowsAcrossOwners(rows)).toHaveLength(2);
    });

    it('keeps an unrelated third row next to a merged pair', () => {
        const rows: FeedRow[] = [
            gpsRow({
                rowId: 3,
                userId: 'usr_other',
                ownerUserId: 'usr_a',
                created_at: at(2)
            }),
            gpsRow({ rowId: 2, ownerUserId: 'usr_b', created_at: at(0.5) }),
            gpsRow({ rowId: 1, ownerUserId: 'usr_a', created_at: at(0) })
        ];

        const merged = mergeFeedRowsAcrossOwners(rows);

        expect(merged.map((row) => row.rowId)).toEqual([3, 1]);
        expect(merged[0].ownerUserIds).toBeUndefined();
        expect(merged[1].ownerUserIds).toEqual(['usr_a', 'usr_b']);
    });

    it('merges three accounts recording the same event into one row', () => {
        const rows: FeedRow[] = [
            gpsRow({ rowId: 3, ownerUserId: 'usr_c', created_at: at(2) }),
            gpsRow({ rowId: 2, ownerUserId: 'usr_b', created_at: at(1) }),
            gpsRow({ rowId: 1, ownerUserId: 'usr_a', created_at: at(0) })
        ];

        const merged = mergeFeedRowsAcrossOwners(rows);

        expect(merged).toHaveLength(1);
        expect(merged[0].rowId).toBe(1);
        expect(merged[0].ownerUserIds).toEqual(['usr_a', 'usr_b', 'usr_c']);
    });

    it('merges online rows that both lack a location', () => {
        const rows: FeedRow[] = [
            {
                type: 'Online',
                userId: 'usr_friend',
                location: '',
                ownerUserId: 'usr_b',
                created_at: at(5)
            },
            {
                type: 'Online',
                userId: 'usr_friend',
                location: '',
                ownerUserId: 'usr_a',
                created_at: at(0)
            }
        ];

        expect(mergeFeedRowsAcrossOwners(rows)).toHaveLength(1);
    });

    it('keeps status rows with a different description apart', () => {
        const rows: FeedRow[] = [
            {
                type: 'Status',
                userId: 'usr_friend',
                status: 'active',
                statusDescription: 'hello',
                ownerUserId: 'usr_b',
                created_at: at(5)
            },
            {
                type: 'Status',
                userId: 'usr_friend',
                status: 'active',
                statusDescription: 'bye',
                ownerUserId: 'usr_a',
                created_at: at(0)
            }
        ];

        expect(mergeFeedRowsAcrossOwners(rows)).toHaveLength(2);
    });

    it('keeps group change rows with a different change type apart', () => {
        const rows: FeedRow[] = [
            {
                type: 'GroupChange',
                userId: 'usr_friend',
                location: 'grp_test',
                changeType: 'left',
                ownerUserId: 'usr_b',
                created_at: at(5)
            },
            {
                type: 'GroupChange',
                userId: 'usr_friend',
                location: 'grp_test',
                changeType: 'joined',
                ownerUserId: 'usr_a',
                created_at: at(0)
            }
        ];

        expect(mergeFeedRowsAcrossOwners(rows)).toHaveLength(2);
    });

    it('keeps the merged row at the representative position', () => {
        const rows: FeedRow[] = [
            gpsRow({
                rowId: 4,
                userId: 'usr_newer',
                ownerUserId: 'usr_a',
                created_at: at(10)
            }),
            gpsRow({ rowId: 3, ownerUserId: 'usr_b', created_at: at(0.5) }),
            gpsRow({ rowId: 2, ownerUserId: 'usr_a', created_at: at(0) }),
            gpsRow({
                rowId: 1,
                userId: 'usr_older',
                ownerUserId: 'usr_a',
                created_at: at(-10)
            })
        ];

        const merged = mergeFeedRowsAcrossOwners(rows);

        expect(merged.map((row) => row.rowId)).toEqual([4, 2, 1]);
    });
});
