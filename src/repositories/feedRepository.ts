import type { FeedReadModelResult } from '@/domain/feed/readModel';
import type {
    FeedFilter,
    FeedRowOutput,
    FeedRowsPageOutput
} from '@/platform/tauri/bindings';

import configRepository from './configRepository';
import feedPersistenceRepository from './feedPersistenceRepository';
import type { FeedCursor } from './feedPersistenceRepository';
import userSessionRepository from './userSessionRepository';

/**
 * 共同好友事件的四个类型（名字与后端契约 / 老项目保持一致）。
 *
 * `MutualFriend` 已在 `FeedFilter` 里；后端新增的三个名字要等主会话重新生成
 * bindings 才会出现在 `FeedFilter` 联合类型里，所以这里先在本地扩展 ——
 * 重新生成后这些字面量自然成为 `FeedFilter` 成员，下面的别名依旧成立。
 */
export type FeedMutualFilterType =
    | 'MutualFriend'
    | 'MutualFriendshipStart'
    | 'MutualFriendshipEnd'
    | 'MutualOptOut';

export type FeedFilterType = FeedFilter | FeedMutualFilterType;

export const FEED_FILTER_TYPES: readonly FeedFilterType[] = Object.freeze([
    'GPS',
    'Online',
    'Offline',
    'Status',
    'Avatar',
    'Bio',
    'GroupChange',
    'MutualFriend',
    'MutualFriendshipStart',
    'MutualFriendshipEnd',
    'MutualOptOut'
]);

/**
 * 共同好友的四个原始类型（顺序同 FEED_FILTER_TYPES 末尾那四项）。
 *
 * 顶栏只给它们一个「共同好友」开关项，行内类型列 / 详情文案 / 分栏模式仍按
 * 四个原始类型工作，所以两者都要留：这里给开关项映射用，FEED_FILTER_TYPES
 * 给后端查询与分栏用。
 */
export const FEED_MUTUAL_FILTER_TYPES: readonly FeedMutualFilterType[] =
    Object.freeze([
        'MutualFriend',
        'MutualFriendshipStart',
        'MutualFriendshipEnd',
        'MutualOptOut'
    ]);

/** 顶栏开关项 key（文案走 `view.feed.filters.${key}`）。 */
export type FeedFilterOptionKey =
    | 'GPS'
    | 'Online'
    | 'Offline'
    | 'Status'
    | 'Avatar'
    | 'Bio'
    | 'GroupChange'
    | 'Mutual';

export type FeedFilterOption = {
    key: FeedFilterOptionKey;
    /** 该开关项覆盖的原始类型（按 FEED_FILTER_TYPES 顺序）。 */
    types: readonly FeedFilterType[];
};

function feedFilterOption(
    key: FeedFilterOptionKey,
    types: readonly FeedFilterType[]
): FeedFilterOption {
    return Object.freeze({ key, types: Object.freeze([...types]) });
}

/**
 * 顶栏类型开关组：开关项 → 原始类型的映射（顺序即显示顺序）。
 *
 * 选中一个开关项 = 把它覆盖的全部原始类型一起加进筛选，所以 `Mutual` 等价于
 * 四个共同好友类型同时筛选。FEED_FILTER_TYPES 保持原样：后端查询、isFeedFilterType、
 * 分栏模式与列配置继续按原始类型工作。
 */
export const FEED_FILTER_OPTIONS: readonly FeedFilterOption[] = Object.freeze([
    feedFilterOption('GPS', ['GPS']),
    feedFilterOption('Online', ['Online']),
    feedFilterOption('Offline', ['Offline']),
    feedFilterOption('Status', ['Status']),
    feedFilterOption('Avatar', ['Avatar']),
    feedFilterOption('Bio', ['Bio']),
    feedFilterOption('GroupChange', ['GroupChange']),
    feedFilterOption('Mutual', FEED_MUTUAL_FILTER_TYPES)
]);

/**
 * 行类型所属开关项覆盖的全部原始类型（按 FEED_FILTER_TYPES 顺序）。
 *
 * 顶栏只能表达「共同好友」这一项，所以行右键的「仅看此类型 / 排除此类型」必须
 * 按整组生效，否则会留下开关项无法表达的隐藏单类型筛选。找不到开关项时退化成
 * 类型自身。
 */
export function getFeedFilterOptionTypes(
    type: FeedFilterType
): readonly FeedFilterType[] {
    const option = FEED_FILTER_OPTIONS.find((entry) =>
        entry.types.includes(type)
    );
    return option?.types ?? [type];
}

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
    /**
     * 合流范围：非空时一次查询合并这些账号的持久化动态，行上带 owner 归属，
     * 返回的 `persistedCursor` / `persistedHasMore` 是跨账号的全局游标，
     * 可直接交给 `queryFeedPage` 继续翻页。空/缺省保持单账号语义。
     */
    ownerUserIds?: readonly string[];
}

interface FeedSearchQueryOptions extends FeedLatestQueryOptions {
    search?: string;
    dateFrom?: string;
    dateTo?: string;
}

interface FeedReadyState {
    normalizedUserId: string;
    maxTableSize: number;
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

/**
 * 持久化层的过滤器签名仍是 `FeedFilter[]`（bindings 还没带上三个新名字），
 * 这里做一次窄化断言；bindings 重新生成后断言自然多余但无害。
 */
function toPersistenceFilters(filters: FeedFilterType[]): FeedFilter[] {
    return filters as FeedFilter[];
}

class FeedRepository {
    #currentUserId: string = '';

    async #ensureReady(userId: string): Promise<FeedReadyState> {
        const normalizedUserId = normalizeUserId(userId);
        if (!normalizedUserId) {
            throw new Error('FeedRepository requires a current user id.');
        }

        const maxTableSize = await configRepository.getInt(
            'maxTableSize_v2',
            500
        );

        if (this.#currentUserId !== normalizedUserId) {
            await userSessionRepository.ensureUserTables(normalizedUserId);
            this.#currentUserId = normalizedUserId;
        }

        return {
            normalizedUserId,
            maxTableSize
        };
    }

    async #queryFeedPage({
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
    }: FeedQueryOptions): Promise<FeedRowsPageOutput> {
        const { normalizedUserId, maxTableSize } =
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
            // 搜索态走游标分页（上游改动）：一页 = maxEntries ?? maxTableSize，
            // 只显示当前页，往后翻把上一页返回的 cursor 原样传回。
            // 合流态（ownerUserIds 非空）带上账号列表，游标是跨账号的全局游标。
            return feedPersistenceRepository.searchFeedPage({
                userId: normalizedUserId,
                search: normalizedSearch,
                filters: toPersistenceFilters(normalizedFilters),
                vipList: favoritesOnly ? normalizedFavorites : [],
                scopedUserIds: normalizedScoped,
                excludedUserIds: normalizedExcludedFavorites,
                locationHiddenUserIds: normalizeUserIdList(
                    locationHiddenUserIds
                ),
                maxEntries: maxEntries ?? maxTableSize,
                dateFrom,
                dateTo,
                cursor,
                ownerUserIds: normalizedOwnerUserIds
            });
        }

        return feedPersistenceRepository.lookupFeedDatabase(
            normalizedUserId,
            toPersistenceFilters(normalizedFilters),
            normalizedFavorites,
            maxEntries ?? maxTableSize,
            cursor,
            normalizedExcludedFavorites,
            normalizedScoped,
            normalizeUserIdList(locationHiddenUserIds),
            normalizedOwnerUserIds
        );
    }

    async queryFeed(options: FeedQueryOptions): Promise<FeedRowOutput[]> {
        return (await this.#queryFeedPage(options)).rows;
    }

    /**
     * 翻页查询：返回后端的一页结果（行 + 游标 + 真实 has_more）。
     *
     * 合流态（`ownerUserIds` 非空）一次请求跨账号翻页：`cursor` 原样回传上一页
     * 返回的游标即可不漏不重；单账号态保持历史语义（调用方读 `.rows`）。
     */
    async queryFeedPage(
        options: FeedQueryOptions
    ): Promise<FeedRowsPageOutput> {
        return this.#queryFeedPage(options);
    }

    async queryFeedSearch({
        search = '',
        dateFrom = '',
        dateTo = '',
        maxRows,
        ...options
    }: FeedSearchQueryOptions): Promise<FeedReadModelResult<FeedRowOutput>> {
        const resolvedMaxRows =
            maxRows ?? (await configRepository.getInt('searchLimit', 50000));
        const normalizedSearch = search.trim();
        if (!normalizedSearch && !dateFrom && !dateTo) {
            return this.queryFeedLatest({
                ...options,
                maxRows: resolvedMaxRows
            });
        }
        const { normalizedUserId } = await this.#ensureReady(options.userId);
        return feedPersistenceRepository.searchFeedDatabase(
            normalizedSearch,
            toPersistenceFilters(normalizeFilterList(options.filters)),
            normalizeUserIdList(options.favoriteUserIds),
            resolvedMaxRows,
            dateFrom,
            dateTo,
            normalizedUserId,
            normalizeUserIdList(options.excludedFavoriteUserIds),
            normalizeUserIdList(options.scopedUserIds),
            options.favoritesOnly,
            normalizeUserIdList(options.locationHiddenUserIds),
            normalizeUserIdList(options.ownerUserIds)
        );
    }

    async queryFeedLatest({
        userId,
        filters = [],
        favoriteUserIds = [],
        scopedUserIds = [],
        excludedFavoriteUserIds = [],
        locationHiddenUserIds = [],
        favoritesOnly = false,
        maxRows,
        ownerUserIds = []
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
            filters: toPersistenceFilters(normalizedFilters),
            favoriteUserIds: normalizedFavorites,
            scopedUserIds: normalizedScoped,
            excludedUserIds: normalizedExcludedFavorites,
            locationHiddenUserIds: normalizeUserIdList(locationHiddenUserIds),
            favoritesOnly,
            maxRows: maxRows ?? maxTableSize,
            ownerUserIds: normalizeUserIdList(ownerUserIds)
        });
    }
}

const feedRepository = new FeedRepository();

export default feedRepository;
