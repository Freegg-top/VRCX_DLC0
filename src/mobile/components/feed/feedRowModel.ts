import { replaceBioSymbols } from '@/shared/utils/string';
import { resolveUserPresenceStatus } from '@/shared/utils/userStatus';

import type { FeedFilter, FeedLiveEntry, FeedRowOutput } from '../../bindings';

/**
 * 动态行的纯逻辑（无 React / 无 IPC）：行主键、类型归类、详情文案、筛选与排除。
 *
 * 桌面那套在 `src/components/feed/feedRows.ts` + `FeedDetailCell.tsx`（桌面组件树，
 * 移动端不得 import），这里按同一口径重写一份最小实现：
 *
 * - 顶栏开关项与原始类型的关系沿用桌面 `FEED_FILTER_OPTIONS`
 *   （「共同好友」一个开关覆盖四个原始类型）；
 * - 去重键与 Rust `feed_row_content_key` 逐字节一致（共同好友用 `friendId`，
 *   其余用 `location`），实时增量才能和持久化行去重；
 * - 详情列按桌面 `FeedDetailCell` 的分支给「主行 + 次行」两段文字。
 */

export type MobileFeedFilterKey =
    | 'GPS'
    | 'Online'
    | 'Offline'
    | 'Status'
    | 'Avatar'
    | 'Bio'
    | 'GroupChange'
    | 'Mutual';

export const FEED_MUTUAL_TYPES = Object.freeze([
    'MutualFriend',
    'MutualFriendshipStart',
    'MutualFriendshipEnd',
    'MutualOptOut'
] as const);

export type FeedMutualType = (typeof FEED_MUTUAL_TYPES)[number];

export type MobileFeedFilterOption = {
    key: MobileFeedFilterKey;
    /** 该开关项覆盖的原始类型（顺序即 `FeedFilter` 的声明顺序）。 */
    types: readonly FeedFilter[];
};

export const FEED_FILTER_OPTIONS: readonly MobileFeedFilterOption[] =
    Object.freeze([
        { key: 'GPS', types: ['GPS'] },
        { key: 'Online', types: ['Online'] },
        { key: 'Offline', types: ['Offline'] },
        { key: 'Status', types: ['Status'] },
        { key: 'Avatar', types: ['Avatar'] },
        { key: 'Bio', types: ['Bio'] },
        { key: 'GroupChange', types: ['GroupChange'] },
        { key: 'Mutual', types: FEED_MUTUAL_TYPES }
    ]);

/** 位置类行（排除用户的「只隐藏位置变动」口径）。 */
const LOCATION_ROW_TYPES = new Set(['GPS', 'Online', 'Offline']);

export type TranslateFn = (
    key: string,
    options?: Record<string, unknown>
) => string;

/**
 * 实时投影里允许进列表的类型。
 *
 * 与桌面 `feedLiveMergeService.liveRowMatches` 的 `isFeedFilterType` 门卫同口径：
 * `OnPlayerJoining` / `instance.closed` 这类实时活动事件后端**不落库**
 * （`crates/persistence/src/feed/write.rs` 直接拒绝），放进来会在下次刷新时凭空消失。
 */
export const MOBILE_FEED_LIVE_TYPES: ReadonlySet<string> = new Set(
    FEED_FILTER_OPTIONS.flatMap((option) => option.types)
);

export function isFeedLiveRowType(value: unknown): boolean {
    return MOBILE_FEED_LIVE_TYPES.has(normalizeFeedText(value));
}

export function normalizeFeedText(value: unknown): string {
    return typeof value === 'string'
        ? value.trim()
        : String(value ?? '').trim();
}

export function isFeedMutualType(value: unknown): value is FeedMutualType {
    return (FEED_MUTUAL_TYPES as readonly string[]).includes(
        normalizeFeedText(value)
    );
}

/** 开关项 → 后端查询用的原始类型列表（空选择 = 不过滤）。 */
export function resolveFeedFilterTypes(
    keys: readonly MobileFeedFilterKey[]
): FeedFilter[] {
    const types: FeedFilter[] = [];
    for (const option of FEED_FILTER_OPTIONS) {
        if (keys.includes(option.key)) {
            types.push(...option.types);
        }
    }
    return types;
}

/** 行类型是否落在已选开关项里；未选任何开关项 = 全部放行。 */
export function feedRowMatchesFilterKeys(
    row: FeedRowOutput,
    keys: readonly MobileFeedFilterKey[]
): boolean {
    if (!keys.length) {
        return true;
    }
    const type = normalizeFeedText(row.type);
    return resolveFeedFilterTypes(keys).some((filter) => filter === type);
}

export function feedRowIsLocationType(row: FeedRowOutput): boolean {
    return LOCATION_ROW_TYPES.has(normalizeFeedText(row.type));
}

/** 去重键的第 4 段：共同好友四类用 `friendId`，其余用 `location`。 */
function feedRowKeyPair(row: FeedRowOutput): string {
    return isFeedMutualType(row.type)
        ? normalizeFeedText(row.friendId)
        : normalizeFeedText(row.location);
}

/** 内容键：与 Rust `feed_row_content_key` 一致（不带 owner）。 */
export function feedRowContentKey(row: FeedRowOutput): string {
    return `${normalizeFeedText(row.type)}:${normalizeFeedText(row.created_at)}:${normalizeFeedText(row.userId)}:${feedRowKeyPair(row)}`;
}

/**
 * 行主键：持久化行用 `row:<type>:<sourceRank>:<rowId>`，
 * 实时行（没有 rowId）退化成内容键。
 */
export function feedRowKey(row: FeedRowOutput): string {
    const type = normalizeFeedText(row.type);
    if (row.rowId != null) {
        return `row:${type}:${row.sourceRank ?? ''}:${row.rowId}`;
    }
    return feedRowContentKey(row);
}

export function feedRowCreatedAtMs(row: FeedRowOutput): number {
    const parsed = Date.parse(normalizeFeedText(row.created_at));
    return Number.isFinite(parsed) ? parsed : 0;
}

export function resolveFeedUserId(row: FeedRowOutput): string {
    const direct = normalizeFeedText(row.userId);
    if (direct) {
        return direct;
    }
    const displayName = normalizeFeedText(row.displayName);
    return displayName.startsWith('usr_') ? displayName : '';
}

/** 行上的展示名；无效（空 / 等于 userId / `Unknown`）时返回空串，交给调用方回落。 */
export function resolveFeedDisplayNameCandidate(
    value: unknown,
    userId: string
): string {
    const normalized = normalizeFeedText(value);
    if (
        !normalized ||
        normalized === userId ||
        normalized === 'Unknown' ||
        normalized.startsWith('usr_')
    ) {
        return '';
    }
    return normalized;
}

/** 实时投影的修正 id（与桌面 `feedEntryCorrectionId` 同格式）。 */
export function feedRowCorrectionId(row: FeedRowOutput): string {
    const type = normalizeFeedText(row.type);
    if (type === 'instance.closed') {
        const record = row as unknown as Record<string, unknown>;
        return `id:${normalizeFeedText(record.id)}`;
    }
    return `${type}:${normalizeFeedText(row.created_at)}:${normalizeFeedText(row.userId)}:${normalizeFeedText(row.location)}:`;
}

function optionalText(value: unknown): string | undefined {
    const normalized = normalizeFeedText(value);
    return normalized || undefined;
}

function optionalNumber(value: unknown): number | undefined {
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : undefined;
    }
    if (typeof value !== 'string' || !value.trim()) {
        return undefined;
    }
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * 实时条目 → 统一行。
 *
 * 字段映射与桌面 `feedLiveMergeService.liveEntryRow` 一致：群组变更把 `groupId`
 * 放进 `location` 列（它是去重键的一部分），共同好友带上 B 的字段。
 */
export function liveEntryToFeedRow(entry: FeedLiveEntry): FeedRowOutput {
    const row: FeedRowOutput = {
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
            row.time = optionalNumber(entry.time) ?? null;
            break;
        case 'GPS':
            row.location = optionalText(entry.location);
            row.worldName = optionalText(entry.worldName);
            row.previousLocation = optionalText(entry.previousLocation);
            row.groupName = optionalText(entry.groupName);
            row.time = optionalNumber(entry.time) ?? null;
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
    if (isFeedMutualType(entry.type)) {
        const fields = entry as unknown as Record<string, unknown>;
        row.friendId = optionalText(fields.friendId);
        row.friendDisplayName = optionalText(fields.friendDisplayName);
    }
    return row;
}

/** 类型文案键（`feed.type.*`）；未知类型落到 `unknown`。 */
export function feedRowTypeLabelKey(row: FeedRowOutput): string {
    const type = normalizeFeedText(row.type);
    if (!type) {
        return 'feed.type.unknown';
    }
    return `feed.type.${type.replace(/[.\s]/g, '_')}`;
}

const STATUS_LABEL_KEYS: Record<string, string> = {
    active: 'feed.status.active',
    'state-active': 'feed.status.state_active',
    'join me': 'feed.status.join_me',
    'ask me': 'feed.status.ask_me',
    busy: 'feed.status.busy',
    offline: 'feed.status.offline'
};

function feedStatusLabel(status: unknown, t: TranslateFn): string {
    const normalized = resolveUserPresenceStatus(status);
    const key = STATUS_LABEL_KEYS[normalized];
    return key ? t(key) : normalizeFeedText(status);
}

/** 位置展示：上线行的 `offline` 位置不展示（与桌面 `resolveFeedLocationForDisplay` 一致）。 */
function resolveFeedLocationForDisplay(row: FeedRowOutput): string {
    const location = normalizeFeedText(row.location);
    const type = normalizeFeedText(row.type);
    if (type === 'Online' && location.toLowerCase().startsWith('offline')) {
        return '';
    }
    return location;
}

function locationDetail(row: FeedRowOutput): string {
    const worldName = normalizeFeedText(row.worldName);
    const groupName = normalizeFeedText(row.groupName);
    const joined = [worldName, groupName].filter(Boolean).join(' · ');
    return joined || resolveFeedLocationForDisplay(row);
}

export type FeedRowDetail = {
    /** 主行：位置 / 状态 / 模型 / 简介 / 群组 / 共同好友谓语。 */
    primary: string;
    /** 次行：上一次的旧值（桌面是展开行才看得到，手机端固定给一行）。 */
    secondary: string;
};

/** 详情文案：主行 + 次行（都可能是空串）。 */
export function resolveFeedRowDetail(
    row: FeedRowOutput,
    t: TranslateFn
): FeedRowDetail {
    const type = normalizeFeedText(row.type);
    switch (type) {
        case 'GPS': {
            const previous = normalizeFeedText(row.previousLocation);
            return {
                primary: locationDetail(row),
                secondary: previous
                    ? t('feed.detail.previous_location', { value: previous })
                    : ''
            };
        }
        case 'Online':
        case 'Offline':
        case 'OnPlayerJoining':
        case 'instance.closed':
            return { primary: locationDetail(row), secondary: '' };
        case 'Status': {
            const status = normalizeFeedText(row.status);
            const description = normalizeFeedText(row.statusDescription);
            const previousStatus = normalizeFeedText(row.previousStatus);
            const previousDescription = normalizeFeedText(
                row.previousStatusDescription
            );
            if (description === previousDescription) {
                // 只有状态变了：主行给「旧 → 新」，次行空。
                const from = feedStatusLabel(previousStatus, t);
                const to = feedStatusLabel(status, t);
                return {
                    primary: [from, to].filter(Boolean).join(' → '),
                    secondary: ''
                };
            }
            return {
                primary:
                    [feedStatusLabel(status, t), description]
                        .filter(Boolean)
                        .join(' · ') || description,
                secondary: previousDescription
                    ? t('feed.detail.previous_status', {
                          value: previousDescription
                      })
                    : ''
            };
        }
        case 'Avatar': {
            const previous = normalizeFeedText(row.previousAvatarName);
            return {
                primary: normalizeFeedText(row.avatarName),
                secondary: previous
                    ? t('feed.detail.previous_avatar', { value: previous })
                    : ''
            };
        }
        case 'Bio': {
            const previous = replaceBioSymbols(
                normalizeFeedText(row.previousBio)
            );
            return {
                primary: replaceBioSymbols(normalizeFeedText(row.bio)),
                secondary: previous
                    ? t('feed.detail.previous_bio', { value: previous })
                    : ''
            };
        }
        case 'GroupChange': {
            const groupId = normalizeFeedText(row.location);
            const groupName = normalizeFeedText(row.groupName) || groupId;
            const changeType = row.changeType === 'left' ? 'left' : 'joined';
            return {
                primary: groupName,
                secondary: t(`feed.group_change.${changeType}`)
            };
        }
        default:
            break;
    }
    if (isFeedMutualType(type)) {
        const userA = resolveFeedUserId(row);
        const userB = normalizeFeedText(row.friendId);
        const nameA =
            resolveFeedDisplayNameCandidate(row.displayName, userA) ||
            normalizeFeedText(row.displayName);
        const nameB =
            resolveFeedDisplayNameCandidate(row.friendDisplayName, userB) ||
            normalizeFeedText(row.friendDisplayName);
        const showB =
            type !== 'MutualOptOut' &&
            Boolean(nameB) &&
            (!userB || userB !== userA);
        const predicateKey =
            type === 'MutualFriendshipEnd'
                ? 'feed.mutual_end_predicate'
                : type === 'MutualOptOut'
                  ? 'feed.mutual_opt_out_suffix'
                  : 'feed.mutual_start_predicate';
        return {
            primary: `${nameA}${showB ? `${t('feed.mutual_and')}${nameB}` : ''}${t(predicateKey)}`,
            secondary: ''
        };
    }
    return { primary: locationDetail(row), secondary: '' };
}

/** 实时修正能改的字段（与桌面 `applyFeedEntryPatch` 同一口径）。 */
export type FeedRowPatchFields = {
    displayName?: string | null;
    worldName?: string | null;
};

const WORLD_NAME_PATCH_TYPES = new Set([
    'Online',
    'Offline',
    'GPS',
    'OnPlayerJoining',
    'instance.closed'
]);

/** 把一条实时修正应用到行上（只改有值的字段）。 */
export function applyFeedRowPatch(
    row: FeedRowOutput,
    fields: FeedRowPatchFields
): FeedRowOutput {
    const type = normalizeFeedText(row.type);
    let next = row;
    const displayName = normalizeFeedText(fields.displayName);
    if (displayName && type !== 'instance.closed') {
        next = { ...next, displayName };
    }
    const worldName = normalizeFeedText(fields.worldName);
    if (worldName && WORLD_NAME_PATCH_TYPES.has(type)) {
        next = { ...next, worldName };
    }
    return next;
}

/** 时间倒序（稳定排序：同时间戳保持原有相对顺序）。 */
export function sortFeedRowsDescending(
    rows: readonly FeedRowOutput[]
): FeedRowOutput[] {
    return [...rows].sort(
        (left, right) => feedRowCreatedAtMs(right) - feedRowCreatedAtMs(left)
    );
}

/**
 * 实时行并入窗口：同内容键的旧行（持久化行）被实时行顶掉，整段保持时间倒序。
 *
 * 与桌面 `mergeFeedDeltas` 的 upsert 分支一致：按 `feedRowContentKey` 去重，
 * 实时行胜出（新名字 / 新世界名以实时修正为准）。
 */
export function mergeLiveFeedRows(
    current: readonly FeedRowOutput[],
    incoming: readonly FeedRowOutput[]
): FeedRowOutput[] {
    if (!incoming.length) {
        return [...current];
    }
    const incomingKeys = new Set(incoming.map(feedRowContentKey));
    const kept = current.filter(
        (row) => !incomingKeys.has(feedRowContentKey(row))
    );
    return sortFeedRowsDescending([...incoming, ...kept]);
}

/** 向后追加更早的一页：按行主键与内容键去重，整段保持时间倒序。 */
export function appendOlderFeedRows(
    current: readonly FeedRowOutput[],
    next: readonly FeedRowOutput[]
): FeedRowOutput[] {
    if (!next.length) {
        return [...current];
    }
    const seenRowKeys = new Set(current.map(feedRowKey));
    const seenContentKeys = new Set(current.map(feedRowContentKey));
    const appended: FeedRowOutput[] = [];
    for (const row of next) {
        const rowKey = feedRowKey(row);
        const contentKey = feedRowContentKey(row);
        if (seenRowKeys.has(rowKey) || seenContentKeys.has(contentKey)) {
            continue;
        }
        seenRowKeys.add(rowKey);
        seenContentKeys.add(contentKey);
        appended.push(row);
    }
    return sortFeedRowsDescending([...current, ...appended]);
}
