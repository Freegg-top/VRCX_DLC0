import type { FeedReadModelResult } from '@/domain/feed/readModel';
import type { FeedFilter, FeedRowOutput } from '@/platform/tauri/bindings';

import configRepository from './configRepository';
import feedPersistenceRepository from './feedPersistenceRepository';
import type { FeedCursor } from './feedPersistenceRepository';
import userSessionRepository from './userSessionRepository';

// Rust 现在还暴露了 MutualFriend 过滤器，但共同好友事件按当前范围不进 Feed；
// Feed UI 只认 GroupChange 及既有六类，后续接入时再扩这个活动子集。
export type FeedFilterType = Exclude<FeedFilter, 'MutualFriend'>;

export const FEED_FILTER_TYPES: readonly FeedFilterType[] = Object.freeze([
    'GPS',
    'Online',
    'Offline',
    'Status',
    'Avatar',
    'Bio',
    'GroupChange'
]);

export function isFeedFilterType(value: unknown): value is FeedFilterType {
    return FEED_FILTER_TYPES.some((filter) => filter === value);
}

interface FeedQueryOptions {
    userId: string;
    search?: string;
    filters?: FeedFilterType[];
    favoriteUserIds?: string[];
    scopedUserIds?: readonly string[];
    excludedFavoriteUserIds?: string[];
    locationHiddenUserIds?: string[];
    dateFrom?: string;
    dateTo?: string;
    maxEntries?: number;
    cursor?: FeedCursor | null;
    favoritesOnly?: boolean;
    /**
     * 合流范围：非空时只查这些账号各自的表，行上带 owner 归属。
     * 空/缺省保持单账号语义（当前账号自己的表）。
     */
    ownerUserIds?: readonly string[];
}

interface FeedLatestQueryOptions {
    userId: string;
    filters?: FeedFilterType[];
    favoriteUserIds?: string[];
    scopedUserIds?: readonly string[];
    excludedFavoriteUserIds?: string[];
    locationHiddenUserIds?: string[];
    favoritesOnly?: boolean;
    maxRows?: number;
}

interface FeedReadyState {
    normalizedUserId: string;
    maxTableSize: number;
    searchLimit: number;
}

function normalizeUserId(value: string): string {
    return value.trim();
}

function normalizeUserIdList(value: readonly string[] = []): string[] {
    return Array.from(
        new Set(value.map((entry) => normalizeUserId(entry)).filter(Boolean))
    );
}

function normalizeFilterList(filters: FeedFilterType[] = []): FeedFilterType[] {
    return Array.from(new Set(filters));
}

class FeedRepository {
    #currentUserId: string = '';

    async #ensureReady(userId: string): Promise<FeedReadyState> {
        const normalizedUserId = normalizeUserId(userId);
        if (!normalizedUserId) {
            throw new Error('FeedRepository requires a current user id.');
        }

        const [maxTableSize, searchLimit] = await Promise.all([
            configRepository.getInt('maxTableSize_v2', 500),
            configRepository.getInt('searchLimit', 50000)
        ]);

        if (this.#currentUserId !== normalizedUserId) {
            await userSessionRepository.ensureUserTables(normalizedUserId);
            this.#currentUserId = normalizedUserId;
        }

        return {
            normalizedUserId,
            maxTableSize,
            searchLimit
        };
    }

    async queryFeed({
        userId,
        search = '',
        filters = [],
        favoriteUserIds = [],
        scopedUserIds = [],
        excludedFavoriteUserIds = [],
        locationHiddenUserIds = [],
        dateFrom = '',
        dateTo = '',
        maxEntries,
        cursor = null,
        favoritesOnly = false,
        ownerUserIds = []
    }: FeedQueryOptions): Promise<FeedRowOutput[]> {
        const { normalizedUserId, maxTableSize, searchLimit } =
            await this.#ensureReady(userId);
        const normalizedFilters = normalizeFilterList(filters);
        const normalizedFavorites = normalizeUserIdList(favoriteUserIds);
        const normalizedScoped = normalizeUserIdList(scopedUserIds);
        const normalizedExcludedFavorites = normalizeUserIdList(
            excludedFavoriteUserIds
        );
        const normalizedSearch = search.trim();
        const normalizedOwnerUserIds = normalizeUserIdList(ownerUserIds);

        if (normalizedSearch || dateFrom || dateTo) {
            return feedPersistenceRepository.searchFeedDatabase(
                normalizedSearch,
                normalizedFilters,
                normalizedFavorites,
                maxEntries ?? searchLimit,
                dateFrom,
                dateTo,
                normalizedUserId,
                normalizedExcludedFavorites,
                normalizedScoped,
                favoritesOnly,
                normalizeUserIdList(locationHiddenUserIds),
                normalizedOwnerUserIds
            );
        }

        return feedPersistenceRepository.lookupFeedDatabase(
            normalizedUserId,
            normalizedFilters,
            normalizedFavorites,
            maxEntries ??
                (normalizedScoped.length > 0 ? searchLimit : maxTableSize),
            cursor,
            normalizedExcludedFavorites,
            normalizedScoped,
            normalizeUserIdList(locationHiddenUserIds),
            normalizedOwnerUserIds
        );
    }

    async queryFeedPage(options: FeedQueryOptions): Promise<FeedRowOutput[]> {
        return this.queryFeed(options);
    }

    async queryFeedLatest({
        userId,
        filters = [],
        favoriteUserIds = [],
        scopedUserIds = [],
        excludedFavoriteUserIds = [],
        locationHiddenUserIds = [],
        favoritesOnly = false,
        maxRows
    }: FeedLatestQueryOptions): Promise<FeedReadModelResult<FeedRowOutput>> {
        const { normalizedUserId, maxTableSize } =
            await this.#ensureReady(userId);
        const normalizedFilters = normalizeFilterList(filters);
        const normalizedFavorites = normalizeUserIdList(favoriteUserIds);
        const normalizedScoped = normalizeUserIdList(scopedUserIds);
        const normalizedExcludedFavorites = normalizeUserIdList(
            excludedFavoriteUserIds
        );

        return feedPersistenceRepository.queryFeedLatest({
            userId: normalizedUserId,
            filters: normalizedFilters,
            favoriteUserIds: normalizedFavorites,
            scopedUserIds: normalizedScoped,
            excludedUserIds: normalizedExcludedFavorites,
            locationHiddenUserIds: normalizeUserIdList(locationHiddenUserIds),
            favoritesOnly,
            maxRows: maxRows ?? maxTableSize
        });
    }
}

const feedRepository = new FeedRepository();

export default feedRepository;
