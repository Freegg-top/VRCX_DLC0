import type { FeedCursor } from '@/domain/feed/readModel';
import {
    commands,
    type FeedFilter,
    type FeedLatestQueryInput,
    type FeedQueryMode,
    type FeedRowOutput,
    type FeedRowsPageOutput,
    type FeedRowsQueryInput,
    type FeedSearchQueryInput
} from '@/platform/tauri/bindings';
import {
    DEFAULT_MAX_TABLE_SIZE,
    DEFAULT_SEARCH_LIMIT
} from '@/shared/constants/settings';
import { normalizeString } from '@/shared/utils/string';

import userSessionRepository from './userSessionRepository';

export type { FeedCursor } from '@/domain/feed/readModel';

interface FeedRowsQueryOptions {
    userId: string;
    mode: FeedQueryMode;
    search?: string;
    filters?: FeedFilter[];
    vipList?: string[];
    scopedUserIds?: string[];
    excludedUserIds?: string[];
    locationHiddenUserIds?: string[];
    maxEntries?: number;
    dateFrom?: string;
    dateTo?: string;
    cursor?: FeedCursor | null;
    /**
     * 合流范围：非空时按账号各自的表查询并带上 owner 归属；此时 `cursor` 是
     * 后端返回的跨账号全局游标（原样回传即可不漏不重），整页期间账号列表必须不变。
     */
    ownerUserIds?: readonly string[];
}

interface FeedLatestQueryOptions {
    userId: string;
    filters?: FeedFilter[];
    favoriteUserIds?: string[];
    scopedUserIds?: string[];
    excludedUserIds?: string[];
    locationHiddenUserIds?: string[];
    favoritesOnly?: boolean;
    maxRows?: number;
    /** 合流范围：非空时合并这些账号的持久化动态并返回跨账号的全局游标。 */
    ownerUserIds?: readonly string[];
}

function normalizeStringList(value: readonly string[]): string[] {
    return value.map((entry) => entry.trim()).filter(Boolean);
}

function getUserPrefix(userId: string) {
    return userSessionRepository.normalizeUserTablePrefix(userId);
}

const ensuredFeedTablePrefixes = new Map<string, Promise<void>>();

function ensureFeedTablesForUser(userId: string): Promise<void> {
    const userPrefix = getUserPrefix(userId);
    const existing = ensuredFeedTablePrefixes.get(userPrefix);
    if (existing) {
        return existing;
    }

    const promise = commands
        .appUserTablesEnsure(normalizeString(userId))
        .then((): void => undefined)
        .catch((error: unknown) => {
            if (ensuredFeedTablePrefixes.get(userPrefix) === promise) {
                ensuredFeedTablePrefixes.delete(userPrefix);
            }
            throw error;
        });
    ensuredFeedTablePrefixes.set(userPrefix, promise);
    return promise;
}

function markFeedTablesEnsured(userPrefix: string) {
    if (!userPrefix) {
        return;
    }
    ensuredFeedTablePrefixes.set(userPrefix, Promise.resolve());
}

async function queryFeedRows({
    userId,
    mode,
    search = '',
    filters = [],
    vipList = [],
    scopedUserIds = [],
    excludedUserIds = [],
    locationHiddenUserIds = [],
    maxEntries = DEFAULT_MAX_TABLE_SIZE,
    dateFrom = '',
    dateTo = '',
    cursor = null,
    ownerUserIds = []
}: FeedRowsQueryOptions): Promise<FeedRowsPageOutput> {
    await ensureFeedTablesForUser(userId);
    const query = {
        userId: normalizeString(userId),
        mode,
        search,
        filters,
        vipList: normalizeStringList(vipList),
        scopedUserIds: normalizeStringList(scopedUserIds),
        excludedUserIds: normalizeStringList(excludedUserIds),
        locationHiddenUserIds: normalizeStringList(locationHiddenUserIds),
        maxEntries,
        dateFrom,
        dateTo,
        cursor,
        ownerUserIds: normalizeStringList(ownerUserIds)
    } satisfies FeedRowsQueryInput;
    return commands.appFeedRowsQuery(query);
}

const feed = {
    markFeedTablesEnsured,

    async searchFeedDatabase(
        search: string,
        filters: FeedFilter[],
        vipList: string[],
        maxEntries: number,
        dateFrom: string = '',
        dateTo: string = '',
        userId: string = '',
        excludedUserIds: string[] = [],
        scopedUserIds: string[] = [],
        favoritesOnly: boolean = false,
        locationHiddenUserIds: string[] = [],
        ownerUserIds: readonly string[] = []
    ) {
        await ensureFeedTablesForUser(userId);
        const query = {
            userId: normalizeString(userId),
            search,
            filters,
            favoriteUserIds: normalizeStringList(vipList),
            scopedUserIds: normalizeStringList(scopedUserIds),
            excludedUserIds: normalizeStringList(excludedUserIds),
            locationHiddenUserIds: normalizeStringList(locationHiddenUserIds),
            favoritesOnly,
            dateFrom,
            dateTo,
            maxRows: maxEntries,
            ownerUserIds: normalizeStringList(ownerUserIds)
        } satisfies FeedSearchQueryInput;
        return commands.appFeedSearchQuery(query);
    },

    async searchFeedPage(options: Omit<FeedRowsQueryOptions, 'mode'>) {
        return queryFeedRows({ ...options, mode: 'search' });
    },

    async queryFeedLatest({
        userId,
        filters = [],
        favoriteUserIds = [],
        scopedUserIds = [],
        favoritesOnly = false,
        excludedUserIds = [],
        locationHiddenUserIds = [],
        maxRows = DEFAULT_MAX_TABLE_SIZE,
        ownerUserIds = []
    }: FeedLatestQueryOptions) {
        await ensureFeedTablesForUser(userId);
        const normalizedOwnerUserIds = normalizeStringList(ownerUserIds);
        const query = {
            userId: normalizeString(userId),
            filters,
            favoriteUserIds: normalizeStringList(favoriteUserIds),
            scopedUserIds: normalizeStringList(scopedUserIds),
            excludedUserIds: normalizeStringList(excludedUserIds),
            locationHiddenUserIds: normalizeStringList(locationHiddenUserIds),
            favoritesOnly,
            maxRows,
            // 单账号不传该字段（请求体与历史逐字节一致）；合流才带账号列表。
            ...(normalizedOwnerUserIds.length
                ? { ownerUserIds: normalizedOwnerUserIds }
                : {})
        } satisfies FeedLatestQueryInput;
        return commands.appFeedLatestQuery(query);
    },

    async lookupFeedDatabase(
        userId: string,
        filters: FeedFilter[],
        vipList: string[],
        maxEntries: number = DEFAULT_MAX_TABLE_SIZE,
        cursor: FeedCursor | null = null,
        excludedUserIds: string[] = [],
        scopedUserIds: string[] = [],
        locationHiddenUserIds: string[] = [],
        ownerUserIds: readonly string[] = []
    ): Promise<FeedRowsPageOutput> {
        return queryFeedRows({
            userId,
            mode: 'lookup',
            filters,
            vipList,
            scopedUserIds,
            excludedUserIds,
            locationHiddenUserIds,
            maxEntries,
            cursor,
            ownerUserIds
        });
    },

    async getFeedByInstanceId(
        userId: string,
        instanceId: string,
        filters: FeedFilter[],
        vipList: string[],
        maxEntries: number = DEFAULT_SEARCH_LIMIT
    ): Promise<FeedRowOutput[]> {
        const page = await queryFeedRows({
            userId,
            mode: 'instance',
            search: instanceId,
            filters,
            vipList,
            maxEntries
        });
        return page.rows;
    },

    async getWorldFriendVisits(worldId: string) {
        const normalizedWorldId = normalizeString(worldId);
        if (!normalizedWorldId) {
            return null;
        }
        return commands.appWorldFriendVisits(normalizedWorldId);
    }
};

export default feed;
