import { isFeedMutualType } from '@/components/feed/feedRows';
import type { FeedReadModelResult } from '@/domain/feed/readModel';
import type { FeedRowOutput as FeedRow } from '@/platform/tauri/bindings';
import {
    isFeedFilterType,
    type FeedFilterType
} from '@/repositories/feedRepository';
import { useFeedLiveStore } from '@/state/feedLiveStore';
import type {
    FeedLiveEntry,
    FeedLiveEntryPayload,
    FeedLivePatch
} from '@/state/feedLiveTypes';

type FeedLiveMergeOptions = {
    rows: FeedRow[];
    userId: string;
    /**
     * 实时行的账号范围：缺省/空列表保持单账号语义（只放行当前账号）；
     * 非空时只放行列表内账号（聚焦态 = 单个账号，合流态 = 全部账号）。
     */
    ownerUserIds?: readonly string[] | null;
    filters?: readonly FeedFilterType[];
    favoriteUserIds?: readonly string[];
    scopedUserIds?: readonly string[];
    excludedFavoriteUserIds?: readonly string[];
    locationHiddenUserIds?: readonly string[];
    search?: string;
    dateFrom?: string;
    dateTo?: string;
    favoritesOnly?: boolean;
    maxRows: number;
};

export type FeedLiveMergeOptionsBuilder = (input: {
    liveEntries: FeedLiveEntry[];
    rows: FeedRow[];
}) => FeedLiveMergeOptions;

type FeedDelta =
    | { kind: 'upsert'; sequence: number; entry: FeedLiveEntry }
    | { kind: 'patch'; sequence: number; patch: FeedLivePatch };

function normalizeText(value: unknown): string {
    return typeof value === 'string'
        ? value.trim()
        : String(value ?? '').trim();
}

function optionalText(value: unknown): string | undefined {
    const normalized = normalizeText(value);
    return normalized || undefined;
}

function optionalNumber(value: unknown): number | undefined {
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : undefined;
    }
    if (typeof value !== 'string' || !value.trim()) {
        return undefined;
    }
    const number = Number(value);
    return Number.isFinite(number) ? number : undefined;
}

function liveEntryRow(entry: FeedLiveEntryPayload): FeedRow {
    const row: FeedRow = {
        created_at: optionalText(entry.created_at),
        type: optionalText(entry.type),
        ownerUserId: optionalText(entry.ownerUserId)
    };
    if (entry.type !== 'instance.closed') {
        row.userId = optionalText(entry.userId);
        row.displayName = optionalText(entry.displayName);
    }
    switch (entry.type) {
        case 'Online':
        case 'Offline':
            row.location = optionalText(entry.location);
            row.worldName = optionalText(entry.worldName);
            row.groupName = optionalText(entry.groupName);
            row.time = optionalNumber(entry.time);
            break;
        case 'GPS':
            row.location = optionalText(entry.location);
            row.worldName = optionalText(entry.worldName);
            row.previousLocation = optionalText(entry.previousLocation);
            row.groupName = optionalText(entry.groupName);
            row.time = optionalNumber(entry.time);
            break;
        case 'Status':
            row.status = optionalText(entry.status);
            row.statusDescription = optionalText(entry.statusDescription);
            row.previousStatus = optionalText(entry.previousStatus);
            row.previousStatusDescription = optionalText(
                entry.previousStatusDescription
            );
            break;
        case 'Bio':
            row.bio = optionalText(entry.bio);
            row.previousBio = optionalText(entry.previousBio);
            break;
        case 'Avatar':
            row.ownerId = optionalText(entry.ownerId);
            row.previousOwnerId = optionalText(entry.previousOwnerId);
            row.avatarName = optionalText(entry.avatarName);
            row.previousAvatarName = optionalText(entry.previousAvatarName);
            row.currentAvatarImageUrl = optionalText(
                entry.currentAvatarImageUrl
            );
            row.previousCurrentAvatarImageUrl = optionalText(
                entry.previousCurrentAvatarImageUrl
            );
            break;
        case 'GroupChange':
            // 群组变更复用统一行的 location 列承载 groupId：
            // 这是 correctionId/contentKey 去重键的一部分，不能丢弃。
            row.location = optionalText(entry.groupId);
            row.groupName = optionalText(entry.groupName);
            row.changeType = optionalText(entry.changeType);
            break;
        case 'OnPlayerJoining':
        case 'instance.closed':
            row.location = optionalText(entry.location);
            row.worldName = optionalText(entry.worldName);
            break;
        default:
            break;
    }
    // 共同好友事件（MutualFriend / MutualFriendshipStart / MutualFriendshipEnd /
    // MutualOptOut）的 B 也要带上，否则实时推送的行在详情列会退化成「A 成为好友」。
    // 三个新变体要等后端落地后重新生成 bindings，这里按字段名读，不依赖联合类型收窄。
    if (isFeedMutualType(entry.type)) {
        const fields = entry as unknown as Record<string, unknown>;
        row.friendId = optionalText(fields.friendId);
        row.friendDisplayName = optionalText(fields.friendDisplayName);
    }
    return row;
}

// 去重键（contentKey / correctionId）刻意不带 owner：跨账号去重由 Rust 侧合流
// 查询的 owner 键负责（`feed_row_content_key(row, include_owner)`），前端这里
// 只处理同账号内的实时增量，保持既有键格式零回归。
//
// 第 4 段的取值必须与 Rust `feed_row_content_key` 逐字节一致：共同好友四类用
// `friendId`（OptOut 没有 B，取空串），其余类型用 `location`。
function feedRowKeyPair(row: FeedRow): string {
    return isFeedMutualType(row.type)
        ? (row.friendId ?? '')
        : (row.location ?? '');
}

function feedRowContentKey(row: FeedRow): string {
    return `${row.type ?? ''}:${row.created_at ?? ''}:${row.userId ?? ''}:${feedRowKeyPair(row)}`;
}

function feedRowCorrectionId(row: FeedRow): string {
    if (row.rowId != null) {
        return row.sourceRank != null
            ? `row:${row.type ?? ''}:${row.sourceRank}:${row.rowId}`
            : `row:${row.type ?? ''}:${row.rowId}`;
    }
    return `${row.type ?? ''}:${row.created_at ?? ''}:${row.userId ?? ''}:${feedRowKeyPair(row)}:`;
}

function feedSearchMatches(row: FeedRow, search: string): boolean {
    const query = search.trim().toUpperCase();
    if (!query) {
        return true;
    }
    if (
        (query.startsWith('WRLD_') || query.startsWith('GRP_')) &&
        normalizeText(row.location).toUpperCase().includes(query)
    ) {
        return true;
    }
    return [
        row.displayName,
        row.worldName,
        row.groupName,
        row.status,
        row.statusDescription,
        row.previousStatus,
        row.previousStatusDescription,
        row.bio,
        row.previousBio,
        row.avatarName
    ].some((value) => normalizeText(value).toUpperCase().includes(query));
}

/**
 * 实时行的账号归属是否在本次范围里。
 *
 * 语义与 Rust 侧 `FeedLiveQueryMatcher::matches_owner` 对齐：
 * - 无范围（单账号）：只放行当前账号，空 owner 的旧条目宽容放行；
 * - 有范围：只放行列表内账号；空 owner 的旧条目仅当当前账号也在列表内时放行。
 */
function liveRowOwnerMatches(
    rowOwnerUserId: string,
    currentUserId: string,
    scopeOwnerUserIds: readonly string[] | null | undefined
): boolean {
    const scope = (scopeOwnerUserIds ?? [])
        .map(normalizeText)
        .filter((userId) => Boolean(userId));
    if (scope.length === 0) {
        return !rowOwnerUserId || rowOwnerUserId === currentUserId;
    }
    if (!rowOwnerUserId) {
        return scope.includes(currentUserId);
    }
    return scope.includes(rowOwnerUserId);
}

function liveRowMatches(
    row: FeedRow,
    options: FeedLiveMergeOptions,
    favoriteUserIds: ReadonlySet<string>,
    scopedUserIds: ReadonlySet<string>,
    excludedUserIds: ReadonlySet<string>,
    locationHiddenUserIds: ReadonlySet<string>
): boolean {
    const entryType = normalizeText(row.type);
    if (!isFeedFilterType(entryType)) {
        return false;
    }
    if (
        !liveRowOwnerMatches(
            normalizeText(row.ownerUserId),
            normalizeText(options.userId),
            options.ownerUserIds
        )
    ) {
        return false;
    }
    if (options.filters?.length && !options.filters.includes(entryType)) {
        return false;
    }
    const userId = normalizeText(row.userId);
    if (options.favoritesOnly && !favoriteUserIds.has(userId)) {
        return false;
    }
    if (scopedUserIds.size && !scopedUserIds.has(userId)) {
        return false;
    }
    if (userId && excludedUserIds.has(userId)) {
        return false;
    }
    if (entryType === 'GPS' && userId && locationHiddenUserIds.has(userId)) {
        return false;
    }
    const createdAt = normalizeText(row.created_at);
    if (options.dateFrom && createdAt && createdAt < options.dateFrom) {
        return false;
    }
    if (options.dateTo && createdAt && createdAt > options.dateTo) {
        return false;
    }
    return feedSearchMatches(row, options.search ?? '');
}

function mergeFeedDeltas(
    options: FeedLiveMergeOptions,
    liveEntries: FeedLiveEntry[],
    livePatches: FeedLivePatch[],
    minLiveSequence: number
): FeedReadModelResult<FeedRow> {
    const favoriteUserIds = new Set(options.favoriteUserIds ?? []);
    const scopedUserIds = new Set(options.scopedUserIds ?? []);
    const excludedUserIds = new Set(options.excludedFavoriteUserIds ?? []);
    const locationHiddenUserIds = new Set(options.locationHiddenUserIds ?? []);
    const deltas: FeedDelta[] = [
        ...liveEntries.map((entry) => ({
            kind: 'upsert' as const,
            sequence: entry.sequence,
            entry
        })),
        ...livePatches.map((patch) => ({
            kind: 'patch' as const,
            sequence: patch.sequence,
            patch
        }))
    ]
        .filter((delta) => delta.sequence > minLiveSequence)
        .sort((left, right) => left.sequence - right.sequence);
    let rows = options.rows;
    let maxSequence = minLiveSequence;
    for (const delta of deltas) {
        maxSequence = Math.max(maxSequence, delta.sequence);
        if (delta.kind === 'patch') {
            rows = rows.map((row) =>
                feedRowCorrectionId(row) === delta.patch.id
                    ? {
                          ...row,
                          displayName:
                              optionalText(delta.patch.fields.displayName) ??
                              row.displayName,
                          worldName:
                              optionalText(delta.patch.fields.worldName) ??
                              row.worldName
                      }
                    : row
            );
            continue;
        }
        const row = liveEntryRow(delta.entry.entry);
        // 事件投影自带 owner 时以它为准；否则回落到推送时打上的账号归属
        // （realtimePresenceService 用 projection 的 ownerUserId 标记整批增量）。
        const entryOwnerUserId = normalizeText(delta.entry.ownerUserId);
        if (entryOwnerUserId && !normalizeText(row.ownerUserId)) {
            row.ownerUserId = entryOwnerUserId;
        }
        if (
            !liveRowMatches(
                row,
                options,
                favoriteUserIds,
                scopedUserIds,
                excludedUserIds,
                locationHiddenUserIds
            )
        ) {
            continue;
        }
        const key = feedRowContentKey(row);
        rows = [
            row,
            ...rows.filter((entry) => feedRowContentKey(entry) !== key)
        ];
    }
    return {
        rows: rows.slice(0, Math.max(0, options.maxRows)),
        maxSequence
    };
}

export async function mergeFeedRowsWithLiveEntries({
    buildMergeOptions,
    minLiveSequence,
    requestIsCurrent,
    rows
}: {
    buildMergeOptions: FeedLiveMergeOptionsBuilder;
    minLiveSequence: number;
    requestIsCurrent(): boolean;
    rows: FeedRow[];
}): Promise<FeedReadModelResult<FeedRow> | null> {
    if (!requestIsCurrent()) {
        return null;
    }
    const snapshot = useFeedLiveStore.getState();
    return mergeFeedRowsWithSnapshot({
        buildMergeOptions,
        liveEntries: snapshot.entries,
        livePatches: snapshot.patches,
        minLiveSequence,
        rows
    });
}

export function mergeFeedRowsWithSnapshot({
    buildMergeOptions,
    liveEntries,
    livePatches,
    minLiveSequence,
    rows
}: {
    buildMergeOptions: FeedLiveMergeOptionsBuilder;
    liveEntries: FeedLiveEntry[];
    livePatches: FeedLivePatch[];
    minLiveSequence: number;
    rows: FeedRow[];
}): FeedReadModelResult<FeedRow> {
    return mergeFeedDeltas(
        buildMergeOptions({
            liveEntries,
            rows
        }),
        liveEntries,
        livePatches,
        minLiveSequence
    );
}

export async function prepareFeedRowsForCommit({
    buildMergeOptions,
    onMergeRound,
    requestIsCurrent,
    result
}: {
    buildMergeOptions: FeedLiveMergeOptionsBuilder;
    onMergeRound(): void;
    requestIsCurrent(): boolean;
    result: FeedReadModelResult<FeedRow>;
}): Promise<FeedReadModelResult<FeedRow> | null> {
    let nextResult = result;
    while (requestIsCurrent()) {
        onMergeRound();
        if (useFeedLiveStore.getState().version <= nextResult.maxSequence) {
            return nextResult;
        }
        const mergedResult = await mergeFeedRowsWithLiveEntries({
            buildMergeOptions,
            minLiveSequence: nextResult.maxSequence,
            requestIsCurrent,
            rows: nextResult.rows
        });
        if (!mergedResult) {
            return null;
        }
        nextResult = mergedResult;
    }
    return null;
}
