import { describe, expect, it } from 'vitest';

import {
    buildFeedFavoriteIdSet,
    canExpandFeedRow,
    getFeedRowCreatedAtMs,
    getFeedRowId,
    isFeedMutualType,
    isUserIdLike,
    normalizeFeedId,
    resolveDisplayNameCandidate,
    resolveFeedLocationForDisplay,
    resolveFeedStatusMeta,
    resolveFeedUserDisplayName,
    resolveFeedUserId,
    UNKNOWN_FEED_USER_DISPLAY_NAME
} from './feedRows';

const USER_ID = 'usr_12345678-1234-1234-1234-1234567890ab';

describe('feed row helpers', () => {
    it('normalizes ids and resolves feed user labels without showing raw user ids as names', () => {
        expect(normalizeFeedId('  usr_1  ')).toBe('usr_1');
        expect(isUserIdLike(USER_ID)).toBe(true);
        expect(resolveDisplayNameCandidate(USER_ID, USER_ID)).toBe('');
        expect(resolveDisplayNameCandidate('Unknown', USER_ID)).toBe('');
        expect(resolveDisplayNameCandidate('Maple', USER_ID)).toBe('Maple');
        expect(resolveFeedUserId({ userId: USER_ID })).toBe(USER_ID);
        expect(resolveFeedUserId({ displayName: USER_ID })).toBe(USER_ID);
        expect(
            resolveFeedUserDisplayName(
                { userId: USER_ID, displayName: USER_ID },
                { displayName: 'Friend Name' },
                'Cached Name'
            )
        ).toBe('Friend Name');
        expect(resolveFeedUserDisplayName({ userId: USER_ID }, null, '')).toBe(
            UNKNOWN_FEED_USER_DISPLAY_NAME
        );
        expect(getFeedRowId({ rowId: 1, type: 'GPS', userId: USER_ID })).toBe(
            'row:GPS::1'
        );
        expect(getFeedRowId({ rowId: 1, type: 'GPS', sourceRank: 60 })).toBe(
            'row:GPS:60:1'
        );
        expect(getFeedRowId({ rowId: 1, type: 'Status', sourceRank: 40 })).toBe(
            'row:Status:40:1'
        );
        expect(
            getFeedRowId({
                type: 'GPS',
                created_at: '2026-05-15T00:00:00Z',
                userId: USER_ID,
                location: 'wrld_1:instance'
            })
        ).toBe(`GPS:2026-05-15T00:00:00Z:${USER_ID}:wrld_1:instance`);
    });

    it('keeps merged rows unique by prefixing the owner account', () => {
        // 合流态的行 id 来自各自账号的表，跨账号必然撞号。
        expect(
            getFeedRowId({
                rowId: 1,
                sourceRank: 60,
                type: 'GPS',
                ownerUserId: 'usr_self'
            })
        ).toBe('owner:usr_self:row:GPS:60:1');
        expect(
            getFeedRowId({
                rowId: 1,
                sourceRank: 60,
                type: 'GPS',
                ownerUserId: 'usr_other'
            })
        ).toBe('owner:usr_other:row:GPS:60:1');
        expect(
            getFeedRowId({
                type: 'GPS',
                created_at: '2026-05-15T00:00:00Z',
                userId: USER_ID,
                location: 'wrld_1:instance',
                ownerUserId: 'usr_self'
            })
        ).toBe(
            `owner:usr_self:GPS:2026-05-15T00:00:00Z:${USER_ID}:wrld_1:instance`
        );
    });

    it('hides stale offline locations only for online feed display rows', () => {
        expect(
            resolveFeedLocationForDisplay({
                type: 'Online',
                location: 'offline'
            })
        ).toBe('');
        expect(
            resolveFeedLocationForDisplay({
                type: 'Online',
                location: 'offline:offline'
            })
        ).toBe('');
        expect(
            resolveFeedLocationForDisplay({
                type: 'Offline',
                location: 'offline'
            })
        ).toBe('offline');
        expect(
            resolveFeedLocationForDisplay({
                type: 'Online',
                location: 'private'
            })
        ).toBe('private');
    });

    it('counts only the selected local and remote favorite groups', () => {
        const groups = {
            remoteGroupKeys: ['group_a', 'group_b'],
            remoteIdsByGroupKey: {
                group_a: [USER_ID],
                group_b: ['usr_other']
            },
            localGroupIds: [1, 2],
            localFriendFavorites: {
                1: [' usr_local ', ''],
                2: ['usr_close']
            }
        };

        expect([
            ...buildFeedFavoriteIdSet({
                ...groups,
                selectedGroupKeys: ['group_a', 'local:2']
            })
        ]).toEqual([USER_ID, 'usr_close']);
        expect([
            ...buildFeedFavoriteIdSet({
                ...groups,
                selectedGroupKeys: ['local:1']
            })
        ]).toEqual(['usr_local']);
    });

    it('counts every local and remote favorite group when no live group is selected', () => {
        const groups = {
            remoteGroupKeys: ['group_a'],
            remoteIdsByGroupKey: { group_a: [USER_ID] },
            localGroupIds: [1],
            localFriendFavorites: { 1: ['usr_local'] }
        };

        for (const selectedGroupKeys of [[], ['local:99', 'group_gone']]) {
            expect([
                ...buildFeedFavoriteIdSet({ ...groups, selectedGroupKeys })
            ]).toEqual([USER_ID, 'usr_local']);
        }
    });

    it('resolves status display metadata', () => {
        expect(resolveFeedStatusMeta('active')).toEqual({
            label: 'Online',
            className: 'user-status-indicator online bg-[var(--status-online)]'
        });
        expect(resolveFeedStatusMeta('joinme')).toEqual({
            label: 'Join Me',
            className: 'user-status-indicator joinme bg-[var(--status-joinme)]'
        });
        expect(resolveFeedStatusMeta('')).toEqual({
            label: 'Offline',
            className: ''
        });
    });

    it('determines which feed row types can expand based on whether they carry new information', () => {
        expect(canExpandFeedRow({ type: 'GPS', previousLocation: '' })).toBe(
            false
        );
        expect(
            canExpandFeedRow({ type: 'GPS', previousLocation: 'wrld_1:1' })
        ).toBe(true);
        expect(
            canExpandFeedRow({ type: 'Online', previousLocation: 'wrld_1:1' })
        ).toBe(false);
        expect(canExpandFeedRow({ type: 'Offline', time: 0 })).toBe(false);
        expect(canExpandFeedRow({ type: 'Offline', time: 42 })).toBe(false);
        expect(
            canExpandFeedRow({
                type: 'Status',
                statusDescription: 'Busy',
                previousStatusDescription: 'Busy'
            })
        ).toBe(false);
        expect(
            canExpandFeedRow({
                type: 'Status',
                statusDescription: 'Busy',
                previousStatusDescription: 'Ask me'
            })
        ).toBe(true);
        expect(canExpandFeedRow({ type: 'Avatar' })).toBe(false);
        expect(
            canExpandFeedRow({
                type: 'Avatar',
                currentAvatarThumbnailImageUrl: 'https://example.com/a.png'
            })
        ).toBe(true);
        expect(
            canExpandFeedRow({ type: 'Bio', bio: '', previousBio: '' })
        ).toBe(false);
        expect(
            canExpandFeedRow({ type: 'Bio', bio: 'Hello', previousBio: '' })
        ).toBe(true);
        expect(canExpandFeedRow({ type: 'Friend' })).toBe(false);
    });

    it('accepts the four mutual friend types and unknown types without expanding them', () => {
        const mutualRows = [
            {
                type: 'MutualFriend',
                userId: 'usr_watched',
                friendId: 'usr_friend'
            },
            {
                type: 'MutualFriendshipStart',
                userId: 'usr_a',
                friendId: 'usr_b'
            },
            {
                type: 'MutualFriendshipEnd',
                userId: 'usr_a',
                friendId: 'usr_b'
            },
            { type: 'MutualOptOut', userId: 'usr_a' }
        ];

        for (const row of mutualRows) {
            expect(isFeedMutualType(row.type)).toBe(true);
            expect(canExpandFeedRow(row)).toBe(false);
            // 用户列取 A（行 userId），B 只在详情列出现。
            expect(resolveFeedUserId(row)).toBe(row.userId);
            expect(getFeedRowId(row)).toBe(`${row.type}::${row.userId}:`);
        }

        expect(isFeedMutualType('Mutual')).toBe(false);
        expect(isFeedMutualType(undefined)).toBe(false);
        // 未知类型：行模型只按字符串处理，不抛错、不展开。
        expect(canExpandFeedRow({ type: 'SomethingNew' })).toBe(false);
        expect(resolveFeedUserId({ type: 'SomethingNew' })).toBe('');
        expect(getFeedRowId({ type: 'SomethingNew' })).toBe('SomethingNew:::');
    });
});

describe('getFeedRowCreatedAtMs', () => {
    it('parses timestamps and caches them per row reference', () => {
        const row = { created_at: '2024-01-02T03:04:05.000Z' };
        const expected = new Date('2024-01-02T03:04:05.000Z').valueOf();

        expect(getFeedRowCreatedAtMs(row)).toBe(expected);

        row.created_at = '2025-06-07T08:09:10.000Z';
        expect(getFeedRowCreatedAtMs(row)).toBe(expected);
        expect(
            getFeedRowCreatedAtMs({ created_at: '2025-06-07T08:09:10.000Z' })
        ).toBe(new Date('2025-06-07T08:09:10.000Z').valueOf());
    });

    it('returns 0 for missing rows and unparsable timestamps', () => {
        expect(getFeedRowCreatedAtMs(null)).toBe(0);
        expect(getFeedRowCreatedAtMs(undefined)).toBe(0);
        expect(getFeedRowCreatedAtMs({ created_at: 'not-a-date' })).toBe(0);
    });
});
