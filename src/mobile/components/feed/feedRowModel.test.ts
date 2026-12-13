import { describe, expect, it } from 'vitest';

import type { FeedLiveEntry, FeedRowOutput } from '../../bindings';
import {
    appendOlderFeedRows,
    applyFeedRowPatch,
    feedRowContentKey,
    feedRowCorrectionId,
    feedRowKey,
    feedRowMatchesFilterKeys,
    isFeedLiveRowType,
    liveEntryToFeedRow,
    mergeLiveFeedRows,
    resolveFeedFilterTypes,
    resolveFeedRowDetail,
    resolveFeedUserId,
    type TranslateFn
} from './feedRowModel';

/** 只回显 key 的假 `t`：断言「用了哪个文案键」。 */
const t = ((key: string, options?: Record<string, unknown>) =>
    options ? `${key}:${JSON.stringify(options)}` : key) as TranslateFn;

function row(overrides: Partial<FeedRowOutput>): FeedRowOutput {
    return {
        type: 'GPS',
        created_at: '2026-12-13T05:00:00.000Z',
        userId: 'usr_a',
        displayName: 'Alice',
        ...overrides
    };
}

describe('resolveFeedFilterTypes', () => {
    it('expands the mutual option to all four raw types', () => {
        expect(resolveFeedFilterTypes(['Mutual'])).toEqual([
            'MutualFriend',
            'MutualFriendshipStart',
            'MutualFriendshipEnd',
            'MutualOptOut'
        ]);
    });

    it('returns an empty list when nothing is selected (= no filtering)', () => {
        expect(resolveFeedFilterTypes([])).toEqual([]);
    });
});

describe('feedRowMatchesFilterKeys', () => {
    it('passes every row when no option is selected', () => {
        expect(feedRowMatchesFilterKeys(row({ type: 'Bio' }), [])).toBe(true);
    });

    it('matches mutual rows through the single mutual option', () => {
        const keys = ['Mutual'] as const;
        expect(
            feedRowMatchesFilterKeys(row({ type: 'MutualFriendshipEnd' }), keys)
        ).toBe(true);
        expect(feedRowMatchesFilterKeys(row({ type: 'GPS' }), keys)).toBe(
            false
        );
    });
});

describe('isFeedLiveRowType', () => {
    it('rejects realtime-only activity entries the backend never persists', () => {
        expect(isFeedLiveRowType('OnPlayerJoining')).toBe(false);
        expect(isFeedLiveRowType('instance.closed')).toBe(false);
        expect(isFeedLiveRowType('GPS')).toBe(true);
        expect(isFeedLiveRowType('MutualOptOut')).toBe(true);
    });
});

describe('liveEntryToFeedRow', () => {
    it('maps an online entry', () => {
        const entry: FeedLiveEntry = {
            type: 'Online',
            created_at: '2026-12-13T05:00:00.000Z',
            userId: 'usr_a',
            displayName: 'Alice',
            location: 'wrld_1:1234~region(us)',
            worldName: 'World One',
            groupName: '',
            time: 1000
        };
        expect(liveEntryToFeedRow(entry)).toMatchObject({
            type: 'Online',
            userId: 'usr_a',
            displayName: 'Alice',
            location: 'wrld_1:1234~region(us)',
            worldName: 'World One'
        });
    });

    it('keeps the group id in the location column for group changes', () => {
        const entry: FeedLiveEntry = {
            type: 'GroupChange',
            created_at: '2026-12-13T05:00:00.000Z',
            userId: 'usr_a',
            displayName: 'Alice',
            groupId: 'grp_1',
            groupName: 'Group One',
            changeType: 'left'
        };
        const mapped = liveEntryToFeedRow(entry);
        expect(mapped.location).toBe('grp_1');
        expect(mapped.groupName).toBe('Group One');
        expect(mapped.changeType).toBe('left');
    });

    it('carries the second user of a mutual event', () => {
        const entry: FeedLiveEntry = {
            type: 'MutualFriendshipStart',
            created_at: '2026-12-13T05:00:00.000Z',
            userId: 'usr_a',
            displayName: 'Alice',
            friendId: 'usr_b',
            friendDisplayName: 'Bob'
        };
        const mapped = liveEntryToFeedRow(entry);
        expect(mapped.friendId).toBe('usr_b');
        expect(mapped.friendDisplayName).toBe('Bob');
    });
});

describe('row keys', () => {
    it('uses row id for persisted rows and the content key for live rows', () => {
        const persisted = row({ rowId: 12, sourceRank: 3 });
        expect(feedRowKey(persisted)).toBe('row:GPS:3:12');
        const live = row({ rowId: null });
        expect(feedRowKey(live)).toBe(feedRowContentKey(live));
    });

    it('uses friendId as the fourth segment for mutual rows', () => {
        const mutual = row({
            type: 'MutualFriend',
            location: 'wrld_ignored',
            friendId: 'usr_b'
        });
        expect(feedRowContentKey(mutual)).toBe(
            'MutualFriend:2026-12-13T05:00:00.000Z:usr_a:usr_b'
        );
    });

    it('builds the realtime correction id', () => {
        expect(feedRowCorrectionId(row({}))).toBe(
            'GPS:2026-12-13T05:00:00.000Z:usr_a::'
        );
    });
});

describe('resolveFeedUserId', () => {
    it('falls back to a user-id-shaped display name', () => {
        expect(
            resolveFeedUserId(row({ userId: '', displayName: 'usr_x' }))
        ).toBe('usr_x');
        expect(
            resolveFeedUserId(row({ userId: '', displayName: 'Alice' }))
        ).toBe('');
    });
});

describe('resolveFeedRowDetail', () => {
    it('shows the new world and the previous location for GPS rows', () => {
        const detail = resolveFeedRowDetail(
            row({
                type: 'GPS',
                worldName: 'World One',
                previousLocation: 'wrld_old:1'
            }),
            t
        );
        expect(detail.primary).toBe('World One');
        expect(detail.secondary).toBe(
            'feed.detail.previous_location:{"value":"wrld_old:1"}'
        );
    });

    it('renders a status-only change as old → new', () => {
        const detail = resolveFeedRowDetail(
            row({
                type: 'Status',
                status: 'busy',
                previousStatus: 'active',
                statusDescription: 'same',
                previousStatusDescription: 'same'
            }),
            t
        );
        expect(detail.primary).toBe('feed.status.active → feed.status.busy');
        expect(detail.secondary).toBe('');
    });

    it('renders the mutual predicate with both users', () => {
        const detail = resolveFeedRowDetail(
            row({
                type: 'MutualFriendshipStart',
                displayName: 'Alice',
                friendId: 'usr_b',
                friendDisplayName: 'Bob'
            }),
            t
        );
        expect(detail.primary).toBe(
            'Alicefeed.mutual_andBobfeed.mutual_start_predicate'
        );
    });

    it('drops the second user for opt-out rows', () => {
        const detail = resolveFeedRowDetail(
            row({ type: 'MutualOptOut', displayName: 'Alice' }),
            t
        );
        expect(detail.primary).toBe('Alicefeed.mutual_opt_out_suffix');
    });
});

describe('mergeLiveFeedRows', () => {
    it('replaces a persisted row with the live row of the same content key', () => {
        const persisted = row({ rowId: 7, sourceRank: 1 });
        const live = row({ displayName: 'Alice (new)' });
        const merged = mergeLiveFeedRows([persisted], [live]);
        expect(merged).toHaveLength(1);
        expect(merged[0]?.displayName).toBe('Alice (new)');
    });

    it('keeps the window sorted by time descending', () => {
        const older = row({ created_at: '2026-12-13T04:00:00.000Z' });
        const newer = row({ created_at: '2026-12-13T06:00:00.000Z' });
        const merged = mergeLiveFeedRows([older], [newer]);
        expect(merged[0]?.created_at).toBe('2026-12-13T06:00:00.000Z');
    });
});

describe('appendOlderFeedRows', () => {
    it('appends unseen rows and skips duplicates', () => {
        const current = [row({ rowId: 1, sourceRank: 1 })];
        const next = [
            row({ rowId: 1, sourceRank: 1 }),
            row({
                rowId: 2,
                sourceRank: 1,
                created_at: '2026-12-13T04:00:00.000Z'
            })
        ];
        const merged = appendOlderFeedRows(current, next);
        expect(merged).toHaveLength(2);
        expect(merged.map((entry) => entry.rowId)).toEqual([1, 2]);
    });
});

describe('applyFeedRowPatch', () => {
    it('applies display name and world name corrections', () => {
        const patched = applyFeedRowPatch(row({ worldName: 'Old' }), {
            displayName: 'Alice II',
            worldName: 'New'
        });
        expect(patched.displayName).toBe('Alice II');
        expect(patched.worldName).toBe('New');
    });

    it('ignores empty corrections', () => {
        const original = row({ worldName: 'Old' });
        expect(applyFeedRowPatch(original, { worldName: '   ' })).toBe(
            original
        );
    });
});
