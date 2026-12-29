import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    ensureUserTables: vi.fn(),
    getInt: vi.fn(),
    lookupFeedDatabase: vi.fn(),
    queryFeedLatest: vi.fn(),
    searchFeedDatabase: vi.fn(),
    searchFeedPage: vi.fn()
}));

vi.mock('./configRepository', () => ({
    default: {
        getInt: mocks.getInt
    }
}));

vi.mock('./feedPersistenceRepository', () => ({
    default: {
        lookupFeedDatabase: mocks.lookupFeedDatabase,
        queryFeedLatest: mocks.queryFeedLatest,
        searchFeedDatabase: mocks.searchFeedDatabase,
        searchFeedPage: mocks.searchFeedPage
    }
}));

vi.mock('./userSessionRepository', () => ({
    default: {
        ensureUserTables: mocks.ensureUserTables
    }
}));

import feedRepository, {
    FEED_FILTER_OPTIONS,
    FEED_FILTER_TYPES,
    FEED_MUTUAL_FILTER_TYPES,
    getFeedFilterOptionTypes,
    isFeedFilterType,
    type FeedFilterType
} from './feedRepository';

describe('feedRepository', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.getInt.mockImplementation((key: string) =>
            Promise.resolve(key === 'searchLimit' ? 50_000 : 500)
        );
        mocks.ensureUserTables.mockResolvedValue({
            userId: 'usr_feed_limit',
            userPrefix: 'usrfeedlimit'
        });
        mocks.lookupFeedDatabase.mockResolvedValue({
            rows: [],
            cursor: null,
            hasMore: false
        });
        mocks.queryFeedLatest.mockResolvedValue({
            rows: [],
            maxSequence: 0
        });
        mocks.searchFeedDatabase.mockResolvedValue({
            rows: [],
            maxSequence: 0
        });
        mocks.searchFeedPage.mockResolvedValue({
            rows: [],
            cursor: null,
            hasMore: false
        });
    });

    it('honors an explicit persistence read limit', async () => {
        await feedRepository.queryFeedLatest({
            userId: 'usr_feed_limit',
            maxRows: 80
        });

        expect(mocks.queryFeedLatest).toHaveBeenCalledWith(
            expect.objectContaining({
                maxRows: 80
            })
        );
    });

    it('routes a search continuation page through the cursor query', async () => {
        const cursor = {
            createdAt: '2026-05-15T00:00:00.000Z',
            sourceRank: 60,
            rowId: 7
        };
        await feedRepository.queryFeed({
            userId: 'usr_feed_limit',
            search: ' needle ',
            favoriteUserIds: ['usr_fav'],
            maxEntries: 80,
            cursor
        });

        expect(mocks.searchFeedPage).toHaveBeenCalledWith({
            userId: 'usr_feed_limit',
            search: 'needle',
            filters: [],
            vipList: [],
            scopedUserIds: [],
            excludedUserIds: [],
            locationHiddenUserIds: [],
            maxEntries: 80,
            dateFrom: '',
            dateTo: '',
            cursor,
            ownerUserIds: []
        });
        expect(mocks.lookupFeedDatabase).not.toHaveBeenCalled();
    });

    it('uses the configured search limit when the first search page has no size', async () => {
        await feedRepository.queryFeedSearch({
            userId: 'usr_feed_limit',
            search: 'needle'
        });

        expect(mocks.searchFeedDatabase).toHaveBeenCalledWith(
            'needle',
            [],
            [],
            50_000,
            '',
            '',
            'usr_feed_limit',
            [],
            [],
            undefined,
            [],
            []
        );
    });

    it('serves a friend-scope-only search from the latest query', async () => {
        await feedRepository.queryFeedSearch({
            userId: 'usr_feed_limit',
            scopedUserIds: ['usr_friend'],
            maxRows: 80
        });

        expect(mocks.queryFeedLatest).toHaveBeenCalledWith(
            expect.objectContaining({
                scopedUserIds: ['usr_friend'],
                maxRows: 80
            })
        );
        expect(mocks.searchFeedDatabase).not.toHaveBeenCalled();
    });

    it('forwards the account scope to both persistence queries', async () => {
        await feedRepository.queryFeed({
            userId: 'usr_feed_limit',
            ownerUserIds: ['usr_other']
        });
        await feedRepository.queryFeed({
            userId: 'usr_feed_limit',
            search: 'needle',
            ownerUserIds: ['usr_other']
        });

        expect(mocks.lookupFeedDatabase).toHaveBeenCalledWith(
            'usr_feed_limit',
            [],
            [],
            500,
            null,
            [],
            [],
            [],
            ['usr_other']
        );
        expect(mocks.searchFeedPage).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: 'usr_feed_limit',
                search: 'needle',
                ownerUserIds: ['usr_other']
            })
        );
    });

    it('returns the backend page from queryFeedPage and keeps queryFeed row-only', async () => {
        const page = {
            rows: [
                {
                    rowId: 7,
                    sourceRank: 60,
                    created_at: '2026-05-15T00:00:00.000Z'
                }
            ],
            cursor: {
                createdAt: '2026-05-15T00:00:00.000Z',
                sourceRank: 60,
                rowId: 7
            },
            hasMore: true
        };
        mocks.lookupFeedDatabase.mockResolvedValue(page);
        const cursor = {
            createdAt: '2026-05-15T01:00:00.000Z',
            sourceRank: 60,
            rowId: 4294967303
        };

        await expect(
            feedRepository.queryFeedPage({
                userId: 'usr_feed_limit',
                ownerUserIds: ['usr_self', 'usr_other'],
                maxEntries: 80,
                cursor
            })
        ).resolves.toEqual(page);
        expect(mocks.lookupFeedDatabase).toHaveBeenCalledWith(
            'usr_feed_limit',
            [],
            [],
            80,
            cursor,
            [],
            [],
            [],
            ['usr_self', 'usr_other']
        );

        await expect(
            feedRepository.queryFeed({ userId: 'usr_feed_limit' })
        ).resolves.toEqual(page.rows);
    });

    it('forwards the account scope to the latest snapshot query', async () => {
        await feedRepository.queryFeedLatest({
            userId: 'usr_feed_limit',
            ownerUserIds: ['usr_self', 'usr_other'],
            maxRows: 80
        });

        expect(mocks.queryFeedLatest).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: 'usr_feed_limit',
                ownerUserIds: ['usr_self', 'usr_other'],
                maxRows: 80
            })
        );
    });

    it('exposes the four mutual friend filter types', () => {
        const mutualTypes = [
            'MutualFriend',
            'MutualFriendshipStart',
            'MutualFriendshipEnd',
            'MutualOptOut'
        ];

        expect(FEED_FILTER_TYPES).toEqual(expect.arrayContaining(mutualTypes));
        for (const type of mutualTypes) {
            expect(isFeedFilterType(type)).toBe(true);
        }
        expect(isFeedFilterType('SomethingNew')).toBe(false);
    });

    it('merges the four mutual friend types into one toolbar toggle option', () => {
        const mutualTypes: FeedFilterType[] = [
            'MutualFriend',
            'MutualFriendshipStart',
            'MutualFriendshipEnd',
            'MutualOptOut'
        ];

        expect([...FEED_MUTUAL_FILTER_TYPES]).toEqual(mutualTypes);
        // 开关项按显示顺序排列，共同好友合并成一项。
        expect(FEED_FILTER_OPTIONS.map((option) => option.key)).toEqual([
            'GPS',
            'Online',
            'Offline',
            'Status',
            'Avatar',
            'Bio',
            'GroupChange',
            'Mutual'
        ]);
        // 开关项合起来恰好覆盖 FEED_FILTER_TYPES（顺序一致），原始类型表保持原样。
        expect(FEED_FILTER_OPTIONS.flatMap((option) => option.types)).toEqual([
            ...FEED_FILTER_TYPES
        ]);
        // 四个共同好友类型都归到同一个开关项，其余类型仍各占一项。
        for (const type of mutualTypes) {
            expect([...getFeedFilterOptionTypes(type)]).toEqual(mutualTypes);
        }
        expect([...getFeedFilterOptionTypes('GPS')]).toEqual(['GPS']);
        expect([...getFeedFilterOptionTypes('GroupChange')]).toEqual([
            'GroupChange'
        ]);
    });

    it('forwards mutual friend filters to the persistence queries', async () => {
        await feedRepository.queryFeed({
            userId: 'usr_feed_limit',
            filters: ['MutualFriendshipStart', 'MutualOptOut']
        });
        await feedRepository.queryFeedLatest({
            userId: 'usr_feed_limit',
            filters: ['MutualFriend']
        });

        expect(mocks.lookupFeedDatabase).toHaveBeenCalledWith(
            'usr_feed_limit',
            ['MutualFriendshipStart', 'MutualOptOut'],
            [],
            500,
            null,
            [],
            [],
            [],
            []
        );
        expect(mocks.queryFeedLatest).toHaveBeenCalledWith(
            expect.objectContaining({ filters: ['MutualFriend'] })
        );
    });
});
