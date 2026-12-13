import {
    presenceOf,
    presenceSection,
    resolveFriendPresenceLocation
} from '@/domain/friends/presence';
import {
    convertFileUrlToImageUrl,
    userImage
} from '@/shared/utils/entityMedia';

import type {
    FavoriteBaselineSnapshot,
    FavoriteBulkRemoveInput,
    FavoriteEntityKind,
    FavoriteGroupOutput,
    FavoriteRow,
    FavoriteTransferInput,
    FavoriteTransferItemResult,
    FavoriteTransferItemStatus,
    FavoriteTransferMode,
    LocalFavoriteGroup,
    RawJson,
    VrchatFavoriteType
} from '../../bindings';

/**
 * 收藏页的纯模型：分组 / 条目 / 排序 / 筛选 / 批量输入。
 *
 * 桌面原版拆在 `favoritesItems.ts` + `favoritesPageData.ts` + `favoriteTransfer.ts` +
 * `favoriteBulkRemove.ts` 四个文件里（都依赖桌面组件树 / 桌面 service），手机端按触屏
 * 重做时收拢成这一份纯函数模块：没有 IO、没有 store、没有任何 React 依赖，
 * 控制器与页面都从这里取「怎么算」，自己只管命令与渲染。
 *
 * 口径逐条照桌面：
 * - 排序：`sortFavoriteItems`（players 只在世界类可用；custom 依赖本地自定义顺序）；
 * - 筛选：搜索词 ≥ 3 个字符才生效，世界类支持「按标签」（`author_tag_` 前缀）；
 * - 远端分组计数按 `remoteFavoritesById` 现算（桌面 `recomputeGroupCounts`）；
 * - 好友条目：名册 → 已知用户 → 非好友兜底，在线状态走共享的 presence 领域模型；
 * - 批量：按「来源分组」拆批，移动 / 复制的目标排除当前分组与历史分组。
 */

export type MobileFavoriteSource = 'remote' | 'local' | 'history';
export type MobileFavoriteSortValue = 'name' | 'date' | 'players' | 'custom';
export type MobileFavoriteSearchMode = 'name' | 'tag';
export type MobileFavoriteDetailStatus = 'idle' | 'running' | 'ready' | 'error';

export type MobileFavoriteGroupView = {
    key: string;
    source: MobileFavoriteSource;
    label: string;
    /** 远端分组的 tag（`group.name`）；本地分组没有。 */
    name?: string;
    type?: string;
    count?: number;
    capacity?: number;
    visibility?: string;
};

export type MobileFavoriteSeedData = Record<string, unknown>;

export type MobileFavoriteItem = {
    key: string;
    id: string;
    kind: FavoriteEntityKind;
    source: MobileFavoriteSource;
    groupKey?: string;
    groupLabel?: string;
    title?: string;
    subtitle?: string;
    authorName?: string;
    description?: string;
    imageSmallUrl?: string;
    imageUrl?: string;
    seedData?: MobileFavoriteSeedData | null;
    isUnavailable?: boolean;
    isPrivate?: boolean;
    isDeleted?: boolean;
    isLoadingDetail?: boolean;
    location?: string;
    orderIndex?: number;
    customIndex?: number;
    playerCount?: number;
    statusLabel?: string;
    tags?: string[];
    isNonFriend?: boolean;
};

export type MobileFavoriteRecord = Record<string, unknown> & {
    id?: string;
    type?: string;
    favoriteId?: string;
    tags?: string[];
    $groupKey?: string;
};

export type MobileFavoriteProfile = Record<string, unknown> & {
    id?: string;
    displayName?: string;
    username?: string;
    statusDescription?: string;
    isFriend?: boolean;
};

export type MobileFavoriteItemsByGroup = Record<string, MobileFavoriteItem[]>;

export type MobileFavoriteView = {
    remoteGroups: MobileFavoriteGroupView[];
    localGroups: MobileFavoriteGroupView[];
    historyGroups: MobileFavoriteGroupView[];
    remoteItemsByGroup: MobileFavoriteItemsByGroup;
    localItemsByGroup: MobileFavoriteItemsByGroup;
    historyItems: MobileFavoriteItem[];
    allItems: MobileFavoriteItem[];
    filteredItems: MobileFavoriteItem[];
    selectedGroup: MobileFavoriteGroupView | null;
    selectedItems: MobileFavoriteItem[];
    contentItems: MobileFavoriteItem[];
    hasSearchInput: boolean;
    isSearchActive: boolean;
};

type TranslateFn = (key: string, options?: Record<string, unknown>) => string;

const SORT_VALUES_BY_KIND: Record<
    FavoriteEntityKind,
    ReadonlySet<MobileFavoriteSortValue>
> = {
    friend: new Set(['name', 'date', 'custom']),
    world: new Set(['name', 'date', 'players', 'custom']),
    avatar: new Set(['name', 'date', 'custom'])
};

const DEFAULT_SORT_VALUE: MobileFavoriteSortValue = 'date';

const EMPTY_ITEMS: MobileFavoriteItem[] = [];

export function normalizeMobileFavoriteSortValue(
    kind: FavoriteEntityKind,
    value: unknown
): MobileFavoriteSortValue {
    const normalized = String(value ?? '').trim();
    if (
        normalized === 'name' ||
        normalized === 'date' ||
        normalized === 'players' ||
        normalized === 'custom'
    ) {
        return SORT_VALUES_BY_KIND[kind].has(normalized)
            ? normalized
            : DEFAULT_SORT_VALUE;
    }
    return DEFAULT_SORT_VALUE;
}

export function normalizeMobileFavoriteSearchValue(value: string): string {
    return value.trim().toLowerCase();
}

export function normalizeMobileFavoriteEntityId(value: unknown): string {
    return typeof value === 'string'
        ? value.trim()
        : String(value ?? '').trim();
}

function textValue(value: unknown): string {
    return typeof value === 'string'
        ? value
        : value === null || value === undefined
          ? ''
          : String(value);
}

function stringArray(value: unknown): string[] {
    return Array.isArray(value) ? value.map(textValue).filter(Boolean) : [];
}

function isRecordValue(value: unknown): value is Record<string, unknown> {
    return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

/** 详情是否「有可展示内容」（桌面 `hasDisplayableEntityDetail` 同判据）。 */
export function hasDisplayableMobileFavoriteDetail(
    value: unknown
): value is Record<string, unknown> {
    if (!isRecordValue(value)) {
        return false;
    }
    const displayFields = [
        'name',
        'authorName',
        'thumbnailImageUrl',
        'imageUrl',
        'description',
        'releaseStatus'
    ];
    if (
        displayFields.some((field) => {
            const entry = value[field];
            return typeof entry === 'string' && entry.trim().length > 0;
        })
    ) {
        return true;
    }
    return Array.isArray(value.tags) && value.tags.length > 0;
}

/** 归一化水合回来的详情（桌面 `normalizeFavoriteEntityDetail` 同口径）。 */
export function normalizeMobileFavoriteDetail(
    value: unknown
): MobileFavoriteSeedData | null {
    if (!isRecordValue(value)) {
        return null;
    }
    const id = normalizeMobileFavoriteEntityId(value.id);
    if (!id) {
        return null;
    }
    const detail: MobileFavoriteSeedData = { ...value, id };
    if (Array.isArray(value.tags)) {
        detail.tags = stringArray(value.tags);
    } else {
        delete detail.tags;
    }
    for (const field of [
        'releaseStatus',
        'thumbnailImageUrl',
        'imageUrl'
    ] as const) {
        const entry = value[field];
        if (typeof entry === 'string' && entry.trim()) {
            detail[field] = entry.trim();
        } else {
            delete detail[field];
        }
    }
    return detail;
}

export function normalizeMobileFavoriteDetailMap(
    value: Record<string, unknown> | undefined | null
): Record<string, MobileFavoriteSeedData> {
    const details: Record<string, MobileFavoriteSeedData> = {};
    for (const [key, detail] of Object.entries(value || {})) {
        const normalized = normalizeMobileFavoriteDetail(detail);
        if (normalized) {
            details[
                normalizeMobileFavoriteEntityId(key) ||
                    normalizeMobileFavoriteEntityId(normalized.id)
            ] = normalized;
        }
    }
    return details;
}

export function mobileFavoriteGroupType(
    kind: FavoriteEntityKind,
    group: { type?: string }
): VrchatFavoriteType {
    if (
        group.type === 'avatar' ||
        group.type === 'world' ||
        group.type === 'vrcPlusWorld' ||
        group.type === 'friend'
    ) {
        return group.type;
    }
    return kind;
}

/** 分组类型（远端收藏写命令要它；与桌面 `resolveFavoriteAddType` 同口径）。 */
export function resolveMobileFavoriteAddType(
    group: { type?: string },
    fallbackKind: FavoriteEntityKind
): VrchatFavoriteType {
    return mobileFavoriteGroupType(fallbackKind, group);
}

type SortableFavoriteItem = {
    id: string;
    title?: string;
    orderIndex?: number;
    customIndex?: number;
    playerCount?: number;
};

export function sortMobileFavoriteItems<TItem extends SortableFavoriteItem>(
    items: readonly TItem[],
    sortValue: MobileFavoriteSortValue
): TItem[] {
    return [...items].sort((left, right) => {
        if (sortValue === 'players') {
            const playerDelta =
                (right.playerCount || 0) - (left.playerCount || 0);
            if (playerDelta !== 0) {
                return playerDelta;
            }
            return 0;
        }

        if (sortValue === 'custom') {
            const customDelta =
                (left.customIndex ?? -1) - (right.customIndex ?? -1);
            if (customDelta !== 0) {
                return customDelta;
            }
        }

        if (sortValue === 'date' || sortValue === 'custom') {
            const orderDelta =
                (left.orderIndex ?? Number.MAX_SAFE_INTEGER) -
                (right.orderIndex ?? Number.MAX_SAFE_INTEGER);
            if (orderDelta !== 0) {
                return orderDelta;
            }
        }

        const titleDelta = String(left.title || '').localeCompare(
            String(right.title || ''),
            undefined,
            { sensitivity: 'base' }
        );
        if (titleDelta !== 0) {
            return titleDelta;
        }

        return String(left.id || '').localeCompare(String(right.id || ''));
    });
}

function withCustomIndex(
    items: MobileFavoriteItem[],
    customOrder: readonly string[] | undefined
): MobileFavoriteItem[] {
    if (!customOrder?.length) {
        return items;
    }
    const customIndexById = new Map(
        customOrder.map((entityId, index) => [entityId, index])
    );
    return items.map((item) => {
        const customIndex = customIndexById.get(item.id);
        return customIndex === undefined ? item : { ...item, customIndex };
    });
}

/** 远端收藏记录表（`remoteFavoritesById`）归一化。 */
export function normalizeMobileFavoriteRecords(
    source: unknown
): Record<string, MobileFavoriteRecord> {
    const records: Record<string, MobileFavoriteRecord> = {};
    if (!isRecordValue(source)) {
        return records;
    }
    for (const [key, value] of Object.entries(source)) {
        const recordKey = normalizeMobileFavoriteEntityId(key);
        if (!recordKey || !isRecordValue(value)) {
            continue;
        }
        const record: MobileFavoriteRecord = { ...value };
        if (typeof value.id === 'string') {
            record.id = value.id;
        }
        if (typeof value.type === 'string') {
            record.type = value.type;
        }
        if (typeof value.favoriteId === 'string') {
            record.favoriteId = value.favoriteId;
        }
        if (typeof value.$groupKey === 'string') {
            record.$groupKey = value.$groupKey;
        }
        const tags = stringArray(value.tags);
        if (tags.length) {
            record.tags = tags;
        }
        records[recordKey] = record;
    }
    return records;
}

export type MobileFavoriteCollections = {
    remoteFavoritesById: Record<string, MobileFavoriteRecord>;
    remoteFavoritesByObjectId: Record<string, MobileFavoriteRecord>;
    favoritesSortOrder: string[];
    favoriteFriendIds: string[];
    favoriteWorldIds: string[];
    favoriteAvatarIds: string[];
    groupedFavoriteFriendIdsByGroupKey: Record<string, string[]>;
};

/** 远端收藏的派生集合（桌面 `buildRemoteFavoriteCollections` 同口径）。 */
export function buildMobileFavoriteCollections(
    remoteFavoritesById: Record<string, MobileFavoriteRecord>,
    previousSortOrder: unknown
): MobileFavoriteCollections {
    const remoteFavoritesByObjectId: Record<string, MobileFavoriteRecord> = {};
    const favoriteFriendIds: string[] = [];
    const favoriteWorldIds: string[] = [];
    const favoriteAvatarIds: string[] = [];
    const groupedFavoriteFriendIdsByGroupKey: Record<string, string[]> = {};
    const remainingIds = new Set<string>();

    for (const favorite of Object.values(remoteFavoritesById || {})) {
        const favoriteId = normalizeMobileFavoriteEntityId(
            favorite?.favoriteId
        );
        if (!favoriteId) {
            continue;
        }
        remoteFavoritesByObjectId[favoriteId] = favorite;
        remainingIds.add(favoriteId);
        if (favorite.type === 'friend') {
            favoriteFriendIds.push(favoriteId);
            const groupKey = normalizeMobileFavoriteEntityId(
                favorite.$groupKey
            );
            if (groupKey) {
                (groupedFavoriteFriendIdsByGroupKey[groupKey] ??= []).push(
                    favoriteId
                );
            }
        } else if (favorite.type === 'avatar') {
            favoriteAvatarIds.push(favoriteId);
        } else if (
            favorite.type === 'world' ||
            favorite.type === 'vrcPlusWorld'
        ) {
            favoriteWorldIds.push(favoriteId);
        }
    }

    const favoritesSortOrder: string[] = [];
    const seen = new Set<string>();
    for (const rawId of Array.isArray(previousSortOrder)
        ? previousSortOrder
        : []) {
        const favoriteId = normalizeMobileFavoriteEntityId(rawId);
        if (remainingIds.has(favoriteId) && !seen.has(favoriteId)) {
            favoritesSortOrder.push(favoriteId);
            seen.add(favoriteId);
        }
    }
    for (const favoriteId of remainingIds) {
        if (!seen.has(favoriteId)) {
            favoritesSortOrder.push(favoriteId);
        }
    }

    return {
        remoteFavoritesById,
        remoteFavoritesByObjectId,
        favoritesSortOrder,
        favoriteFriendIds,
        favoriteWorldIds,
        favoriteAvatarIds,
        groupedFavoriteFriendIdsByGroupKey
    };
}

export function normalizeMobileFavoriteGroupMap(
    source: unknown
): Record<string, string[]> {
    const next: Record<string, string[]> = {};
    if (!isRecordValue(source)) {
        return next;
    }
    for (const [key, values] of Object.entries(source)) {
        const groupKey = normalizeMobileFavoriteEntityId(key);
        if (!groupKey) {
            continue;
        }
        next[groupKey] = Array.isArray(values)
            ? values
                  .map((value) => normalizeMobileFavoriteEntityId(value))
                  .filter(Boolean)
            : [];
    }
    return next;
}

function normalizeMobileFavoriteGroups(source: unknown): FavoriteGroupOutput[] {
    if (!Array.isArray(source)) {
        return [];
    }
    return source.filter((group): group is FavoriteGroupOutput =>
        isRecordValue(group)
    );
}

function normalizeLocalFavoriteGroups(source: unknown): LocalFavoriteGroup[] {
    if (!Array.isArray(source)) {
        return [];
    }
    return source.filter((group): group is LocalFavoriteGroup =>
        isRecordValue(group)
    );
}

function remoteGroupsOfKind(
    kind: FavoriteEntityKind,
    snapshot: FavoriteBaselineSnapshot
): FavoriteGroupOutput[] {
    const source =
        kind === 'friend'
            ? snapshot.favoriteFriendGroups
            : kind === 'avatar'
              ? snapshot.favoriteAvatarGroups
              : snapshot.favoriteWorldGroups;
    return normalizeMobileFavoriteGroups(source);
}

/** 按 `remoteFavoritesById` 现算远端分组计数（桌面 `recomputeGroupCounts`）。 */
function recomputeRemoteGroupCounts(
    groups: FavoriteGroupOutput[],
    remoteFavoritesById: Record<string, MobileFavoriteRecord>,
    groupedFriendIdsByGroupKey?: Record<string, string[]>
): FavoriteGroupOutput[] {
    const counts: Record<string, number> = {};
    for (const favorite of Object.values(remoteFavoritesById || {})) {
        const groupKey = normalizeMobileFavoriteEntityId(favorite?.$groupKey);
        if (groupKey) {
            counts[groupKey] = (counts[groupKey] || 0) + 1;
        }
    }
    return groups.map((group) => {
        const key = normalizeMobileFavoriteEntityId(group.key);
        const count = groupedFriendIdsByGroupKey
            ? (groupedFriendIdsByGroupKey[key]?.length ?? 0)
            : counts[key] || 0;
        return { ...group, count };
    });
}

export function buildMobileFavoriteRemoteGroups({
    kind,
    snapshot,
    remoteFavoritesById,
    groupedFriendIdsByGroupKey
}: {
    kind: FavoriteEntityKind;
    snapshot: FavoriteBaselineSnapshot | null;
    remoteFavoritesById: Record<string, MobileFavoriteRecord>;
    groupedFriendIdsByGroupKey?: Record<string, string[]>;
}): MobileFavoriteGroupView[] {
    if (!snapshot) {
        return [];
    }
    const groups = recomputeRemoteGroupCounts(
        remoteGroupsOfKind(kind, snapshot),
        remoteFavoritesById,
        kind === 'friend' ? groupedFriendIdsByGroupKey : undefined
    );
    return groups.map((group) => {
        const key = textValue(group.key);
        const name =
            textValue(group.name) ||
            String(key || '')
                .split(':')
                .pop() ||
            '';
        return {
            source: 'remote',
            key,
            name,
            type: textValue(group.type) || mobileFavoriteGroupType(kind, group),
            label: textValue(group.displayName || group.name || group.key),
            count: Number(group.count) || 0,
            capacity: Number(group.capacity) || 0,
            visibility: textValue(group.visibility)
        };
    });
}

export function buildMobileFavoriteLocalGroups({
    kind,
    snapshot,
    localWorldGroups,
    localWorldFavoritesByGroup
}: {
    kind: FavoriteEntityKind;
    snapshot: FavoriteBaselineSnapshot | null;
    localWorldGroups: readonly LocalFavoriteGroup[];
    localWorldFavoritesByGroup: Record<string, string[]>;
}): MobileFavoriteGroupView[] {
    const groups =
        kind === 'world'
            ? [...localWorldGroups]
            : snapshot
              ? normalizeLocalFavoriteGroups(
                    kind === 'avatar'
                        ? snapshot.localAvatarFavoriteGroups
                        : snapshot.localFriendFavoriteGroups
                )
              : [];
    const source =
        kind === 'world'
            ? localWorldFavoritesByGroup
            : snapshot
              ? normalizeMobileFavoriteGroupMap(
                    kind === 'avatar'
                        ? snapshot.localAvatarFavorites
                        : snapshot.localFriendFavorites
                )
              : {};
    return groups.map((group) => {
        const key = String(group.id);
        return {
            source: 'local',
            key,
            label: group.name,
            count: Array.isArray(source[key]) ? source[key].length : 0,
            visibility: ''
        };
    });
}

export function buildMobileFavoriteHistoryGroups({
    kind,
    historyLength,
    t
}: {
    kind: FavoriteEntityKind;
    historyLength: number;
    t: TranslateFn;
}): MobileFavoriteGroupView[] {
    if (kind !== 'avatar') {
        return [];
    }
    return [
        {
            source: 'history',
            key: 'local-history',
            label: t('favorites.history.group'),
            count: historyLength,
            capacity: 100,
            visibility: ''
        }
    ];
}

function favoriteSeedData(
    value: MobileFavoriteSeedData | null | undefined
): MobileFavoriteSeedData | null {
    if (!value) {
        return null;
    }
    return {
        ...value,
        displayName: textValue(value.displayName) || undefined,
        groupName: textValue(value.groupName) || undefined,
        id: textValue(value.id) || undefined,
        releaseStatus: textValue(value.releaseStatus) || undefined,
        status:
            value.status === null ? null : textValue(value.status) || undefined,
        worldName: textValue(value.worldName) || undefined
    };
}

function buildFriendFavoriteItem({
    kind,
    source,
    groupKey,
    groupLabel,
    friendId,
    friend,
    knownUser,
    index,
    favoritesSortIndex,
    endpointDomain,
    t
}: {
    kind: FavoriteEntityKind;
    source: 'remote' | 'local';
    groupKey: string;
    groupLabel: string;
    friendId: string;
    friend?: MobileFavoriteProfile | null;
    knownUser?: MobileFavoriteProfile | null;
    index: number;
    favoritesSortIndex?: Record<string, number | undefined>;
    endpointDomain: string | null;
    t: TranslateFn;
}): MobileFavoriteItem {
    const normalizedId = normalizeMobileFavoriteEntityId(friendId);
    const profile = friend
        ? {
              ...knownUser,
              ...friend,
              displayName: friend.displayName || knownUser?.displayName,
              username: friend.username || knownUser?.username
          }
        : knownUser || null;
    const isNonFriend = !friend && profile?.isFriend !== true;
    const presence = presenceOf(profile);
    const status = presence ? presenceSection(presence) : 'offline';
    const location = resolveFriendPresenceLocation(profile, {
        preferTraveling: true
    });

    return {
        key: `${source}:${groupKey}:${normalizedId}`,
        kind,
        source,
        groupKey,
        groupLabel,
        id: normalizedId,
        title:
            textValue(profile?.displayName || profile?.username) ||
            t('favorites.fallback.user'),
        // 位置不进副标题：原始 tag（`wrld_…:12345~region(us)`）在行里太吵，
        // 手机端一律由卡片用世界名渲染（见 `FavoriteCard` 的 `FavoriteFriendLocation`；
        // 与第 0 波 `FriendLocationLabel` 同一口径：解析不到世界名就不显示）。
        subtitle: isNonFriend
            ? t('favorites.friend.not_friend')
            : textValue(profile?.statusDescription),
        location,
        imageUrl: profile ? userImage(profile, 64, endpointDomain) : '',
        statusLabel: textValue(status),
        seedData: favoriteSeedData(profile),
        orderIndex: favoritesSortIndex?.[normalizedId] ?? index,
        isNonFriend
    };
}

function unavailableFavoriteSubtitle({
    kind,
    isUnavailable,
    isDeleted,
    t
}: {
    kind: FavoriteEntityKind;
    isUnavailable: boolean;
    isDeleted: boolean;
    t: TranslateFn;
}): string {
    if (!isUnavailable) {
        return '';
    }
    if (kind === 'world') {
        return isDeleted
            ? t('favorites.detail.world_deleted')
            : t('favorites.detail.world_unavailable');
    }
    return t('favorites.detail.avatar_unavailable');
}

function firstDisplayableDetail(
    candidates: unknown[]
): MobileFavoriteSeedData | undefined {
    return candidates.find((candidate) =>
        hasDisplayableMobileFavoriteDetail(candidate)
    ) as MobileFavoriteSeedData | undefined;
}

function entityImageFields(
    detail: MobileFavoriteSeedData | null | undefined,
    endpointDomain: string | null
) {
    const largeImageUrl = convertFileUrlToImageUrl(
        textValue(detail?.imageUrl),
        256,
        endpointDomain
    );
    const thumbnailImageUrl = convertFileUrlToImageUrl(
        textValue(detail?.thumbnailImageUrl),
        256,
        endpointDomain
    );
    return {
        imageUrl: largeImageUrl || thumbnailImageUrl,
        imageSmallUrl: convertFileUrlToImageUrl(
            thumbnailImageUrl || largeImageUrl,
            128,
            endpointDomain
        )
    };
}

/** 远端收藏条目（世界 / 模型；桌面 `buildFavoriteRemoteItemsByGroup` 的实体分支）。 */
function buildRemoteEntityFavoriteItem({
    kind,
    groupKey,
    groupLabel,
    entityId,
    detail,
    fallbackDetail,
    availabilityStatus,
    detailsStatus,
    orderIndex,
    endpointDomain,
    t
}: {
    kind: FavoriteEntityKind;
    groupKey: string;
    groupLabel: string;
    entityId: string;
    detail?: MobileFavoriteSeedData | null;
    fallbackDetail?: MobileFavoriteSeedData | null;
    availabilityStatus?: string;
    detailsStatus: MobileFavoriteDetailStatus;
    orderIndex: number;
    endpointDomain: string | null;
    t: TranslateFn;
}): MobileFavoriteItem {
    const normalizedId = normalizeMobileFavoriteEntityId(entityId);
    let liveDetail: MobileFavoriteSeedData | null = null;
    let resolvedFallback: MobileFavoriteSeedData | null | undefined = null;

    if (kind === 'world') {
        liveDetail = hasDisplayableMobileFavoriteDetail(detail) ? detail : null;
    } else {
        const isHiddenRemoteAvatar =
            hasDisplayableMobileFavoriteDetail(detail) &&
            textValue(detail?.releaseStatus).toLowerCase() === 'hidden';
        liveDetail =
            hasDisplayableMobileFavoriteDetail(detail) && !isHiddenRemoteAvatar
                ? detail
                : null;
        resolvedFallback = firstDisplayableDetail([
            isHiddenRemoteAvatar ? detail : null,
            fallbackDetail
        ]);
    }

    const displayDetail = liveDetail || resolvedFallback || null;
    const usedFallback = !liveDetail && Boolean(displayDetail);
    const isDeleted = availabilityStatus === 'deleted';
    const isUnavailable = detailsStatus === 'ready' && !displayDetail;
    const releaseStatusPrivate =
        textValue(displayDetail?.releaseStatus) === 'private';
    const isPrivate =
        kind === 'world'
            ? !isDeleted &&
              (releaseStatusPrivate ||
                  availabilityStatus === 'private' ||
                  availabilityStatus === 'unverified')
            : releaseStatusPrivate || usedFallback;
    const isLoadingDetail = !displayDetail && !isUnavailable && !isDeleted;
    const authorName = textValue(displayDetail?.authorName);

    return {
        key: `remote:${groupKey}:${normalizedId}`,
        kind,
        source: 'remote',
        groupKey,
        groupLabel,
        id: normalizedId,
        title: isLoadingDetail
            ? ''
            : textValue(displayDetail?.name) ||
              t(
                  kind === 'world'
                      ? 'favorites.fallback.world'
                      : 'favorites.fallback.avatar'
              ),
        subtitle: isLoadingDetail
            ? ''
            : authorName ||
              unavailableFavoriteSubtitle({
                  kind,
                  isUnavailable,
                  isDeleted,
                  t
              }),
        authorName,
        description: textValue(displayDetail?.description),
        seedData: favoriteSeedData(displayDetail),
        ...entityImageFields(displayDetail, endpointDomain),
        isPrivate,
        isDeleted,
        isUnavailable,
        isLoadingDetail,
        tags: stringArray(displayDetail?.tags),
        playerCount: Number(displayDetail?.occupants) || 0,
        orderIndex
    };
}

/** 本地收藏条目（桌面 `buildFavoriteLocalItemsByGroup` 的实体分支）。 */
function buildLocalEntityFavoriteItem({
    kind,
    groupKey,
    groupLabel,
    entityId,
    index,
    detail,
    availabilityStatus,
    endpointDomain,
    t
}: {
    kind: FavoriteEntityKind;
    groupKey: string;
    groupLabel: string;
    entityId: string;
    index: number;
    detail?: MobileFavoriteSeedData | null;
    availabilityStatus?: string;
    endpointDomain: string | null;
    t: TranslateFn;
}): MobileFavoriteItem {
    const normalizedId = normalizeMobileFavoriteEntityId(entityId);
    const resolvedDetail = detail || { id: normalizedId };
    const isLoadingDetail =
        !hasDisplayableMobileFavoriteDetail(resolvedDetail) &&
        !availabilityStatus;
    const authorName = textValue(resolvedDetail.authorName);

    return {
        key: `local:${groupKey}:${normalizedId}`,
        kind,
        source: 'local',
        groupKey,
        groupLabel,
        id: normalizedId,
        title: isLoadingDetail
            ? ''
            : textValue(resolvedDetail.name) ||
              t(
                  kind === 'world'
                      ? 'favorites.fallback.world'
                      : 'favorites.fallback.avatar'
              ),
        subtitle: authorName,
        authorName,
        description: textValue(resolvedDetail.description),
        seedData: favoriteSeedData(resolvedDetail),
        ...entityImageFields(resolvedDetail, endpointDomain),
        isPrivate: textValue(resolvedDetail.releaseStatus) === 'private',
        isUnavailable: false,
        isLoadingDetail,
        tags: stringArray(resolvedDetail.tags),
        playerCount: Number(resolvedDetail.occupants) || 0,
        orderIndex: index
    };
}

/** 模型「本地历史」条目（桌面 `buildFavoriteAvatarHistoryItems`）。 */
function buildHistoryFavoriteItem({
    detail,
    index,
    endpointDomain,
    t
}: {
    detail: MobileFavoriteSeedData;
    index: number;
    endpointDomain: string | null;
    t: TranslateFn;
}): MobileFavoriteItem {
    const normalizedId = normalizeMobileFavoriteEntityId(detail?.id);
    return {
        key: `history:local-history:${normalizedId || index}`,
        kind: 'avatar',
        source: 'history',
        groupKey: 'local-history',
        groupLabel: t('favorites.history.group'),
        id: normalizedId,
        title: textValue(detail?.name) || t('favorites.fallback.avatar'),
        subtitle: textValue(detail?.authorName),
        authorName: textValue(detail?.authorName),
        description: textValue(detail?.description),
        seedData: favoriteSeedData(detail),
        ...entityImageFields(detail, endpointDomain),
        isPrivate: textValue(detail?.releaseStatus) === 'private',
        isUnavailable: false,
        tags: stringArray(detail?.tags),
        playerCount: 0,
        orderIndex: index
    };
}

export type BuildMobileFavoriteViewInput = {
    kind: FavoriteEntityKind;
    snapshot: FavoriteBaselineSnapshot | null;
    localWorldGroups: readonly LocalFavoriteGroup[];
    localWorldFavoritesByGroup: Record<string, string[]>;
    avatarHistory: readonly MobileFavoriteSeedData[];
    detailsById: Record<string, MobileFavoriteSeedData>;
    avatarFallbacksById: Record<string, MobileFavoriteSeedData>;
    availabilityById: Record<string, string>;
    detailsStatus: MobileFavoriteDetailStatus;
    friendsById: Record<string, MobileFavoriteProfile | undefined>;
    knownUsersById: Record<string, MobileFavoriteProfile | undefined>;
    customOrderByGroup?: Record<string, string[]>;
    selectedSource: MobileFavoriteSource;
    selectedGroupKey: string;
    sortValue: MobileFavoriteSortValue;
    searchQuery: string;
    searchMode: MobileFavoriteSearchMode;
    endpointDomain: string | null;
    t: TranslateFn;
};

/**
 * 视图数据（桌面 `useFavoritesViewData` 的纯函数版）。
 *
 * 分组 → 条目 → 排序 → 搜索筛选 → 当前分组，全部在这里算出来；
 * 页面只负责把结果渲染成触屏界面。
 */
export function buildMobileFavoriteView({
    kind,
    snapshot,
    localWorldGroups,
    localWorldFavoritesByGroup,
    avatarHistory,
    detailsById,
    avatarFallbacksById,
    availabilityById,
    detailsStatus,
    friendsById,
    knownUsersById,
    customOrderByGroup,
    selectedSource,
    selectedGroupKey,
    sortValue,
    searchQuery,
    searchMode,
    endpointDomain,
    t
}: BuildMobileFavoriteViewInput): MobileFavoriteView {
    const remoteFavoritesById = normalizeMobileFavoriteRecords(
        snapshot?.remoteFavoritesById
    );
    const collections = buildMobileFavoriteCollections(
        remoteFavoritesById,
        snapshot?.favoritesSortOrder
    );
    const hasSnapshotGroupedFriendIds = Boolean(
        snapshot && Array.isArray(snapshot.groupedFavoriteFriendIdsByGroupKey)
    );
    const groupedFriendIdsByGroupKey = hasSnapshotGroupedFriendIds
        ? normalizeMobileFavoriteGroupMap(
              snapshot?.groupedFavoriteFriendIdsByGroupKey
          )
        : collections.groupedFavoriteFriendIdsByGroupKey;
    const favoritesSortIndex: Record<string, number> = {};
    collections.favoritesSortOrder.forEach((favoriteId, position) => {
        favoritesSortIndex[favoriteId] = position;
    });

    const remoteGroups = buildMobileFavoriteRemoteGroups({
        kind,
        snapshot,
        remoteFavoritesById,
        groupedFriendIdsByGroupKey
    });
    const localGroups = buildMobileFavoriteLocalGroups({
        kind,
        snapshot,
        localWorldGroups,
        localWorldFavoritesByGroup
    });
    const historyGroups = buildMobileFavoriteHistoryGroups({
        kind,
        historyLength: avatarHistory.length,
        t
    });

    const remoteItemsByGroup: MobileFavoriteItemsByGroup = Object.create(null);
    for (const group of remoteGroups) {
        remoteItemsByGroup[group.key] = [];
    }

    if (kind === 'friend') {
        for (const group of remoteGroups) {
            const ids = groupedFriendIdsByGroupKey[group.key] || [];
            const items = ids.map((friendId, index) =>
                buildFriendFavoriteItem({
                    kind,
                    source: 'remote',
                    groupKey: group.key,
                    groupLabel: group.label,
                    friendId,
                    friend: friendsById[
                        normalizeMobileFavoriteEntityId(friendId)
                    ],
                    knownUser:
                        knownUsersById[
                            normalizeMobileFavoriteEntityId(friendId)
                        ],
                    index,
                    favoritesSortIndex,
                    endpointDomain,
                    t
                })
            );
            remoteItemsByGroup[group.key] = sortMobileFavoriteItems(
                items,
                sortValue
            );
        }
    } else {
        const remoteFavorites = Object.values(remoteFavoritesById).filter(
            (favorite) =>
                kind === 'avatar'
                    ? favorite.type === 'avatar'
                    : favorite.type === 'world' ||
                      favorite.type === 'vrcPlusWorld'
        );
        for (const favorite of remoteFavorites) {
            const favoriteId = normalizeMobileFavoriteEntityId(
                favorite.favoriteId
            );
            const groupKey = textValue(favorite.$groupKey);
            if (!favoriteId || !groupKey || !remoteItemsByGroup[groupKey]) {
                continue;
            }
            remoteItemsByGroup[groupKey].push(
                buildRemoteEntityFavoriteItem({
                    kind,
                    groupKey,
                    groupLabel:
                        remoteGroups.find((group) => group.key === groupKey)
                            ?.label || t('favorites.fallback.group'),
                    entityId: favoriteId,
                    detail: detailsById[favoriteId],
                    fallbackDetail:
                        kind === 'avatar'
                            ? avatarFallbacksById[favoriteId]
                            : null,
                    availabilityStatus: availabilityById[favoriteId],
                    detailsStatus,
                    orderIndex:
                        favoritesSortIndex[favoriteId] ??
                        Number.MAX_SAFE_INTEGER,
                    endpointDomain,
                    t
                })
            );
        }
        for (const group of remoteGroups) {
            remoteItemsByGroup[group.key] = sortMobileFavoriteItems(
                remoteItemsByGroup[group.key] || [],
                sortValue
            );
        }
    }

    const localItemsByGroup: MobileFavoriteItemsByGroup = Object.create(null);
    if (kind === 'friend') {
        const localFriendFavorites = normalizeMobileFavoriteGroupMap(
            snapshot?.localFriendFavorites
        );
        for (const group of localGroups) {
            const ids = localFriendFavorites[group.key] ?? [];
            const items = ids.map((friendId, index) =>
                buildFriendFavoriteItem({
                    kind,
                    source: 'local',
                    groupKey: group.key,
                    groupLabel: group.label,
                    friendId,
                    friend: friendsById[
                        normalizeMobileFavoriteEntityId(friendId)
                    ],
                    knownUser:
                        knownUsersById[
                            normalizeMobileFavoriteEntityId(friendId)
                        ],
                    index,
                    endpointDomain,
                    t
                })
            );
            localItemsByGroup[group.key] = sortMobileFavoriteItems(
                withCustomIndex(items, customOrderByGroup?.[group.key]),
                sortValue
            );
        }
    } else {
        const localFavorites =
            kind === 'avatar'
                ? normalizeMobileFavoriteGroupMap(
                      snapshot?.localAvatarFavorites
                  )
                : localWorldFavoritesByGroup;
        for (const group of localGroups) {
            const ids = localFavorites[group.key] ?? [];
            const items = ids.map((entityId, index) => {
                const normalizedId = normalizeMobileFavoriteEntityId(entityId);
                return buildLocalEntityFavoriteItem({
                    kind,
                    groupKey: group.key,
                    groupLabel: group.label,
                    entityId: normalizedId,
                    index,
                    // 桌面：本地世界用远端水合表、本地模型用缓存兜底表。
                    detail:
                        kind === 'avatar'
                            ? avatarFallbacksById[normalizedId]
                            : detailsById[normalizedId],
                    availabilityStatus: availabilityById[normalizedId],
                    endpointDomain,
                    t
                });
            });
            localItemsByGroup[group.key] = sortMobileFavoriteItems(
                withCustomIndex(items, customOrderByGroup?.[group.key]),
                sortValue
            );
        }
    }

    const historyItems =
        kind === 'avatar'
            ? avatarHistory.map((detail, index) =>
                  buildHistoryFavoriteItem({ detail, index, endpointDomain, t })
              )
            : EMPTY_ITEMS;

    const allItems = [
        ...Object.values(remoteItemsByGroup).flat(),
        ...Object.values(localItemsByGroup).flat()
    ];

    const searchNeedle = normalizeMobileFavoriteSearchValue(searchQuery);
    const isSearchActive = searchNeedle.length >= 3;
    const hasSearchInput = searchNeedle.length > 0;
    const filteredItems = isSearchActive
        ? allItems.filter((item) => {
              if (kind === 'world' && searchMode === 'tag') {
                  return (
                      Array.isArray(item.tags) &&
                      item.tags.some(
                          (tag) =>
                              typeof tag === 'string' &&
                              tag.startsWith('author_tag_') &&
                              tag
                                  .substring(11)
                                  .toLowerCase()
                                  .includes(searchNeedle)
                      )
                  );
              }
              return [
                  item.title,
                  item.subtitle,
                  item.description,
                  item.id,
                  item.groupLabel,
                  item.statusLabel
              ]
                  .filter(Boolean)
                  .join(' ')
                  .toLowerCase()
                  .includes(searchNeedle);
          })
        : EMPTY_ITEMS;

    const groupsBySource: Record<
        MobileFavoriteSource,
        MobileFavoriteGroupView[]
    > = {
        remote: remoteGroups,
        local: localGroups,
        history: historyGroups
    };
    const selectedGroup =
        groupsBySource[selectedSource].find(
            (group) => group.key === selectedGroupKey
        ) || null;
    const selectedItems = !selectedGroup
        ? EMPTY_ITEMS
        : selectedSource === 'history'
          ? historyItems
          : selectedSource === 'remote'
            ? remoteItemsByGroup[selectedGroup.key] || EMPTY_ITEMS
            : localItemsByGroup[selectedGroup.key] || EMPTY_ITEMS;

    return {
        remoteGroups,
        localGroups,
        historyGroups,
        remoteItemsByGroup,
        localItemsByGroup,
        historyItems,
        allItems,
        filteredItems,
        selectedGroup,
        selectedItems,
        contentItems: isSearchActive ? filteredItems : selectedItems,
        hasSearchInput,
        isSearchActive
    };
}

/** 选中分组失效时自动落到一个有内容的分组（桌面 `useFavoritesSelectedGroupSync`）。 */
export function resolveMobileFavoriteAutoGroup({
    remoteGroups,
    localGroups,
    historyGroups,
    selectedSource,
    selectedGroupKey
}: {
    remoteGroups: readonly MobileFavoriteGroupView[];
    localGroups: readonly MobileFavoriteGroupView[];
    historyGroups: readonly MobileFavoriteGroupView[];
    selectedSource: MobileFavoriteSource;
    selectedGroupKey: string;
}): { source: MobileFavoriteSource; key: string } | null {
    const groupsBySource: Record<
        MobileFavoriteSource,
        readonly MobileFavoriteGroupView[]
    > = {
        remote: remoteGroups,
        local: localGroups,
        history: historyGroups
    };
    if (
        groupsBySource[selectedSource].some(
            (group) => group.key === selectedGroupKey
        )
    ) {
        return null;
    }
    const nextGroup =
        remoteGroups.find((group) => Number(group.count) > 0) ||
        localGroups.find((group) => Number(group.count) > 0) ||
        historyGroups.find((group) => Number(group.count) > 0) ||
        remoteGroups[0] ||
        localGroups[0] ||
        historyGroups[0] ||
        null;
    return nextGroup ? { source: nextGroup.source, key: nextGroup.key } : null;
}

/** 批量取消收藏的输入（桌面 `buildFavoriteBulkRemoveInput` 同口径）。 */
export function buildMobileFavoriteBulkRemoveInput({
    items,
    kind
}: {
    items: readonly MobileFavoriteItem[];
    kind: FavoriteEntityKind;
}): FavoriteBulkRemoveInput {
    return {
        kind,
        items: items.map((item) => {
            if (item.source === 'history') {
                throw new Error(
                    'Favorite history entries cannot be removed as favorites.'
                );
            }
            return {
                key: item.key,
                source: item.source,
                entityId: item.id,
                groupId: item.source === 'local' ? Number(item.groupKey) : null
            };
        })
    };
}

export function mobileFavoriteBulkRemoveSuccessfulKeys(result: {
    items: ReadonlyArray<{ key: string; state: string }>;
}): Set<string> {
    return new Set(
        result.items
            .filter((item) => item.state === 'removed')
            .map((item) => item.key)
    );
}

export const MOBILE_FAVORITE_TRANSFER_RECOVERED_GROUP_NAME = 'Recovered';

export type MobileFavoriteTransferStatusSummary = {
    succeeded: number;
    skippedAlreadyPresent: number;
    restoredToSource: number;
    savedToLocalFallback: number;
    targetAddedSourceDeleteFailed: number;
    failed: number;
};

function transferLocation(source: MobileFavoriteSource): 'remote' | 'local' {
    return source === 'remote' ? 'remote' : 'local';
}

function remoteGroupName(group: MobileFavoriteGroupView): string {
    return (
        normalizeMobileFavoriteEntityId(group.name) ||
        normalizeMobileFavoriteEntityId(group.key).split(':').pop() ||
        ''
    );
}

function transferGroupName(group: MobileFavoriteGroupView): string {
    return group.source === 'remote'
        ? remoteGroupName(group)
        : normalizeMobileFavoriteEntityId(group.key);
}

export function groupMobileFavoriteItemsBySourceGroup(
    items: readonly MobileFavoriteItem[]
): MobileFavoriteItem[][] {
    const buckets = new Map<string, MobileFavoriteItem[]>();
    for (const item of items) {
        const batchKey = `${item.source}:${item.groupKey ?? ''}`;
        const bucket = buckets.get(batchKey);
        if (bucket) {
            bucket.push(item);
        } else {
            buckets.set(batchKey, [item]);
        }
    }
    return Array.from(buckets.values());
}

export function resolveMobileFavoriteSourceGroup({
    item,
    remoteGroups,
    localGroups
}: {
    item: MobileFavoriteItem;
    remoteGroups: readonly MobileFavoriteGroupView[];
    localGroups: readonly MobileFavoriteGroupView[];
}): MobileFavoriteGroupView {
    const candidates = item.source === 'remote' ? remoteGroups : localGroups;
    const matched = candidates.find((group) => group.key === item.groupKey);
    if (matched) {
        return matched;
    }
    return {
        key: item.groupKey || '',
        source: item.source,
        label: item.groupLabel || item.groupKey || ''
    };
}

export function buildMobileFavoriteTransferInput({
    kind,
    mode = 'move',
    sourceGroup,
    targetGroup,
    selectedItems
}: {
    kind: FavoriteEntityKind;
    mode?: FavoriteTransferMode;
    sourceGroup: MobileFavoriteGroupView;
    targetGroup: MobileFavoriteGroupView;
    selectedItems: readonly MobileFavoriteItem[];
}): FavoriteTransferInput {
    return {
        kind,
        mode,
        source: {
            location: transferLocation(sourceGroup.source),
            group: transferGroupName(sourceGroup)
        },
        target: {
            location: transferLocation(targetGroup.source),
            group: transferGroupName(targetGroup),
            favoriteType:
                targetGroup.source === 'remote'
                    ? mobileFavoriteGroupType(kind, targetGroup)
                    : null
        },
        items: selectedItems.map((item) => ({
            key: item.key,
            entityId: item.id,
            entity: (item.seedData ?? null) as RawJson | null
        }))
    };
}

export function buildMobileFavoriteTransferBatches({
    kind,
    mode,
    items,
    targetGroup,
    remoteGroups,
    localGroups
}: {
    kind: FavoriteEntityKind;
    mode: FavoriteTransferMode;
    items: readonly MobileFavoriteItem[];
    targetGroup: MobileFavoriteGroupView;
    remoteGroups: readonly MobileFavoriteGroupView[];
    localGroups: readonly MobileFavoriteGroupView[];
}): FavoriteTransferInput[] {
    return groupMobileFavoriteItemsBySourceGroup(items).map((batchItems) =>
        buildMobileFavoriteTransferInput({
            kind,
            mode,
            sourceGroup: resolveMobileFavoriteSourceGroup({
                item: batchItems[0],
                remoteGroups,
                localGroups
            }),
            targetGroup,
            selectedItems: batchItems
        })
    );
}

export function buildMobileFavoriteTransferTargets({
    remoteGroups,
    localGroups,
    selectedSource,
    selectedGroupKey
}: {
    remoteGroups: readonly MobileFavoriteGroupView[];
    localGroups: readonly MobileFavoriteGroupView[];
    selectedSource: MobileFavoriteSource;
    selectedGroupKey: string;
}): MobileFavoriteGroupView[] {
    return [...remoteGroups, ...localGroups].filter(
        (group) =>
            group.source !== 'history' &&
            !(group.source === selectedSource && group.key === selectedGroupKey)
    );
}

/** 选中项里是否有人已经在别处被远端收藏（远端收藏唯一，复制 / 移动会撞车）。 */
export function selectedItemsHaveOnlineFavoriteConflict({
    selectedItems,
    selectedSource,
    selectedGroupKey,
    remoteFavoritesByObjectId
}: {
    selectedItems: readonly MobileFavoriteItem[];
    selectedSource: MobileFavoriteSource;
    selectedGroupKey: string;
    remoteFavoritesByObjectId: Record<string, MobileFavoriteRecord | undefined>;
}): boolean {
    return selectedItems.some((item) => {
        const remoteFavorite = remoteFavoritesByObjectId[item.id];
        if (!remoteFavorite) {
            return false;
        }
        if (selectedSource === 'remote' && item.groupKey === selectedGroupKey) {
            return false;
        }
        return true;
    });
}

export function filterMobileFavoriteTransferTargetsForOnlineUniqueness({
    targets,
    hasOnlineConflict
}: {
    targets: readonly MobileFavoriteGroupView[];
    hasOnlineConflict: boolean;
}): MobileFavoriteGroupView[] {
    if (!hasOnlineConflict) {
        return [...targets];
    }
    return targets.filter((target) => target.source !== 'remote');
}

export function buildMobileFavoriteMoveTargets(input: {
    remoteGroups: readonly MobileFavoriteGroupView[];
    localGroups: readonly MobileFavoriteGroupView[];
    selectedSource: MobileFavoriteSource;
    selectedGroupKey: string;
    selectedItems: readonly MobileFavoriteItem[];
    remoteFavoritesByObjectId: Record<string, MobileFavoriteRecord | undefined>;
}): MobileFavoriteGroupView[] {
    const baseTargets = buildMobileFavoriteTransferTargets(input);
    const hasOnlineConflict = selectedItemsHaveOnlineFavoriteConflict(input);
    return filterMobileFavoriteTransferTargetsForOnlineUniqueness({
        targets: baseTargets,
        hasOnlineConflict
    });
}

export function buildMobileFavoriteCopyTargets(input: {
    remoteGroups: readonly MobileFavoriteGroupView[];
    localGroups: readonly MobileFavoriteGroupView[];
    selectedSource: MobileFavoriteSource;
    selectedGroupKey: string;
    selectedItems: readonly MobileFavoriteItem[];
    remoteFavoritesByObjectId: Record<string, MobileFavoriteRecord | undefined>;
}): MobileFavoriteGroupView[] {
    const baseTargets = buildMobileFavoriteTransferTargets(input);
    const hasOnlineConflict =
        input.selectedSource === 'remote' ||
        selectedItemsHaveOnlineFavoriteConflict(input);
    return filterMobileFavoriteTransferTargetsForOnlineUniqueness({
        targets: baseTargets,
        hasOnlineConflict
    });
}

export function isMobileFavoriteMoveTargetOverCapacity(
    target: MobileFavoriteGroupView,
    additionalCount: number
): boolean {
    if (typeof target.capacity !== 'number' || target.capacity <= 0) {
        return false;
    }
    const currentCount = typeof target.count === 'number' ? target.count : 0;
    return currentCount + additionalCount > target.capacity;
}

const TRANSFER_SUCCESS_STATUSES = new Set<FavoriteTransferItemStatus>([
    'moved',
    'copied'
]);

export function summarizeMobileFavoriteTransferStatuses(
    results: readonly FavoriteTransferItemResult[]
): MobileFavoriteTransferStatusSummary {
    const summary: MobileFavoriteTransferStatusSummary = {
        succeeded: 0,
        skippedAlreadyPresent: 0,
        restoredToSource: 0,
        savedToLocalFallback: 0,
        targetAddedSourceDeleteFailed: 0,
        failed: 0
    };
    for (const result of results) {
        if (TRANSFER_SUCCESS_STATUSES.has(result.status)) {
            summary.succeeded += 1;
        } else if (result.status === 'skippedAlreadyPresent') {
            summary.skippedAlreadyPresent += 1;
        } else if (result.status === 'restoredToSource') {
            summary.restoredToSource += 1;
        } else if (result.status === 'savedToLocalFallback') {
            summary.savedToLocalFallback += 1;
        } else if (result.status === 'targetAddedSourceDeleteFailed') {
            summary.targetAddedSourceDeleteFailed += 1;
        } else if (result.status === 'failed') {
            summary.failed += 1;
        }
    }
    return summary;
}

export function buildMobileFavoriteTransferSuccessfulKeys(
    results: readonly FavoriteTransferItemResult[]
): Set<string> {
    return new Set(
        results
            .filter((result) => result.status !== 'failed')
            .map((result) => result.key)
            .filter(Boolean)
    );
}

export function buildMobileFavoriteTransferFailureDescription({
    results,
    selectedItems,
    fallbackMessage,
    maxItems = 5
}: {
    results: readonly FavoriteTransferItemResult[];
    selectedItems: readonly MobileFavoriteItem[];
    fallbackMessage: string;
    maxItems?: number;
}): string {
    const itemsByKey = new Map(selectedItems.map((item) => [item.key, item]));
    return results
        .filter((result) => result.status === 'failed')
        .slice(0, maxItems)
        .map((result) => {
            const item = itemsByKey.get(result.key);
            const label = item?.title || result.entityId || result.key;
            const message = result.message || fallbackMessage;
            return `${label} [${result.stage}]: ${message}`;
        })
        .join('\n');
}

/** 本地自定义顺序表（桌面 `buildCustomOrderByGroup`）。 */
export function buildMobileFavoriteCustomOrderByGroup(
    rows: readonly FavoriteRow[],
    kind: FavoriteEntityKind
): Record<string, string[]> {
    const orderByGroup: Record<string, string[]> = {};
    for (const row of rows) {
        const entityId = normalizeMobileFavoriteEntityId(
            kind === 'friend'
                ? row.userId
                : kind === 'avatar'
                  ? row.avatarId
                  : row.worldId
        );
        if (!entityId) {
            continue;
        }
        const ids = (orderByGroup[String(row.groupId)] ??= []);
        if (!ids.includes(entityId)) {
            ids.push(entityId);
        }
    }
    return orderByGroup;
}

export function moveMobileFavoritesToEdge(
    entityIds: readonly string[],
    selectedIds: ReadonlySet<string>,
    edge: 'top' | 'bottom'
): string[] {
    const selected = entityIds.filter((entityId) => selectedIds.has(entityId));
    const rest = entityIds.filter((entityId) => !selectedIds.has(entityId));
    return edge === 'top' ? [...selected, ...rest] : [...rest, ...selected];
}

export type MobileFavoriteDetailRequest = {
    kind: 'avatar' | 'world';
    favoriteIds: string[];
    requestedIds: string[];
    avatarTags: string[];
    groupTags: string[];
};

/** 远端详情要水合哪些 id（桌面 `selectRequestedRemoteEntityIds` + 本地可见项）。 */
export function buildMobileFavoriteDetailRequest({
    kind,
    snapshot,
    localWorldFavoritesByGroup,
    selectedSource,
    selectedGroupKey,
    visibleWorldIds,
    loadAllRemoteDetails
}: {
    kind: FavoriteEntityKind;
    snapshot: FavoriteBaselineSnapshot | null;
    localWorldFavoritesByGroup: Record<string, string[]>;
    selectedSource: MobileFavoriteSource;
    selectedGroupKey: string;
    visibleWorldIds: readonly string[];
    loadAllRemoteDetails: boolean;
}): MobileFavoriteDetailRequest | null {
    if (kind === 'friend' || !snapshot) {
        return null;
    }
    const remoteFavoritesById = normalizeMobileFavoriteRecords(
        snapshot.remoteFavoritesById
    );
    const collections = buildMobileFavoriteCollections(
        remoteFavoritesById,
        snapshot.favoritesSortOrder
    );
    const favoriteIds =
        kind === 'avatar'
            ? collections.favoriteAvatarIds
            : collections.favoriteWorldIds;

    const selectedRemoteEntityIds = (() => {
        const normalizedGroupKey =
            normalizeMobileFavoriteEntityId(selectedGroupKey);
        if (!normalizedGroupKey) {
            return [];
        }
        const ids = new Set<string>();
        for (const favorite of Object.values(remoteFavoritesById)) {
            const matchesKind =
                kind === 'avatar'
                    ? favorite.type === 'avatar'
                    : favorite.type === 'world' ||
                      favorite.type === 'vrcPlusWorld';
            if (
                !matchesKind ||
                normalizeMobileFavoriteEntityId(favorite.$groupKey) !==
                    normalizedGroupKey
            ) {
                continue;
            }
            const favoriteId = normalizeMobileFavoriteEntityId(
                favorite.favoriteId
            );
            if (favoriteId) {
                ids.add(favoriteId);
            }
        }
        return Array.from(ids);
    })();

    const requestedRemoteIds =
        kind === 'avatar'
            ? favoriteIds
            : loadAllRemoteDetails
              ? favoriteIds
              : selectedSource === 'remote'
                ? selectedRemoteEntityIds
                : [];

    const requestedIds = new Set(requestedRemoteIds);
    if (kind === 'world') {
        const localIds = loadAllRemoteDetails
            ? Object.values(localWorldFavoritesByGroup).flat()
            : [...visibleWorldIds];
        for (const worldId of localIds) {
            const normalized = normalizeMobileFavoriteEntityId(worldId);
            if (normalized) {
                requestedIds.add(normalized);
            }
        }
    }

    const avatarTags =
        kind === 'avatar'
            ? Array.from(
                  new Set(
                      Object.values(remoteFavoritesById)
                          .filter((favorite) => favorite.type === 'avatar')
                          .map((favorite) =>
                              Array.isArray(favorite.tags) &&
                              typeof favorite.tags[0] === 'string'
                                  ? favorite.tags[0].trim()
                                  : ''
                          )
                          .filter(Boolean)
                  )
              )
            : [];

    const groupTags = (() => {
        if (kind !== 'world') {
            return [];
        }
        const normalizedGroupKey =
            normalizeMobileFavoriteEntityId(selectedGroupKey);
        const selected: string[] = [];
        const rest: string[] = [];
        const seen = new Set<string>();
        for (const favorite of Object.values(remoteFavoritesById)) {
            if (favorite.type !== 'world' && favorite.type !== 'vrcPlusWorld') {
                continue;
            }
            const tag =
                Array.isArray(favorite.tags) &&
                typeof favorite.tags[0] === 'string'
                    ? favorite.tags[0].trim()
                    : '';
            if (!tag || seen.has(tag)) {
                continue;
            }
            seen.add(tag);
            if (
                normalizeMobileFavoriteEntityId(favorite.$groupKey) ===
                normalizedGroupKey
            ) {
                selected.push(tag);
            } else {
                rest.push(tag);
            }
        }
        return [...selected, ...rest];
    })();

    return {
        kind,
        favoriteIds,
        requestedIds: Array.from(requestedIds),
        avatarTags,
        groupTags
    };
}

/** 本地世界收藏快照 → 分组 + 组内 id（桌面 `loadLocalWorldFavoritesSnapshot`）。 */
export function buildMobileLocalWorldFavorites(snapshot: {
    favorites: readonly FavoriteRow[];
    groups: readonly LocalFavoriteGroup[];
}): {
    groups: LocalFavoriteGroup[];
    favoritesByGroup: Record<string, string[]>;
} {
    const favoritesByGroup: Record<string, string[]> = {};
    for (const group of snapshot.groups) {
        favoritesByGroup[String(group.id)] = [];
    }
    for (const row of snapshot.favorites) {
        const worldId = (row.worldId ?? '').trim();
        const ids = favoritesByGroup[String(row.groupId)];
        if (worldId && ids && !ids.includes(worldId)) {
            ids.unshift(worldId);
        }
    }
    return {
        groups: [...snapshot.groups],
        favoritesByGroup
    };
}

/** 某个实体当前被远端收藏在哪一组（用于「添加到收藏」面板与失败回滚）。 */
export function resolveMobileRemoteFavoriteGroup(
    remoteFavorite: MobileFavoriteRecord | null | undefined,
    groups: readonly MobileFavoriteGroupView[]
): MobileFavoriteGroupView | null {
    if (!remoteFavorite) {
        return null;
    }
    const groupKey = normalizeMobileFavoriteEntityId(remoteFavorite.$groupKey);
    const tag =
        Array.isArray(remoteFavorite.tags) && remoteFavorite.tags.length
            ? normalizeMobileFavoriteEntityId(remoteFavorite.tags[0])
            : '';
    const type = normalizeMobileFavoriteEntityId(remoteFavorite.type);
    const candidates = new Set(
        [
            groupKey,
            tag.includes(':') ? tag : '',
            type && tag ? `${type}:${tag}` : ''
        ].filter(Boolean)
    );
    return (
        groups.find((group) =>
            candidates.has(normalizeMobileFavoriteEntityId(group.key))
        ) || null
    );
}

/** 远端收藏记录按「实体 id」索引（桌面 `remoteFavoritesByObjectId`）。 */
export function buildMobileRemoteFavoritesByObjectId(
    remoteFavoritesById: Record<string, MobileFavoriteRecord>
): Record<string, MobileFavoriteRecord> {
    const byObjectId: Record<string, MobileFavoriteRecord> = {};
    for (const favorite of Object.values(remoteFavoritesById || {})) {
        const favoriteId = normalizeMobileFavoriteEntityId(favorite.favoriteId);
        if (favoriteId) {
            byObjectId[favoriteId] = favorite;
        }
    }
    return byObjectId;
}

/** 分组标签（带数量 / 容量）。 */
export function mobileFavoriteGroupLabel(
    group: MobileFavoriteGroupView
): string {
    if (typeof group.capacity === 'number' && group.capacity > 0) {
        return `${group.label} (${group.count ?? 0}/${group.capacity})`;
    }
    if (typeof group.count === 'number') {
        return `${group.label} (${group.count})`;
    }
    return group.label;
}
