import { useMemo } from 'react';

import type { PresenceView } from '@/domain/friends/presence';
import {
    SECONDARY_ROSTER_ROW_FLAG,
    type FriendRecord,
    type FriendRosterById
} from '@/domain/friends/types';
import type { AccountRecord } from '@/shared/accounts/identity';
import { parseLocation } from '@/shared/utils/location';
import { computeTrustLevel } from '@/shared/utils/userTransforms';
import { useAccountRealtimeStore } from '@/state/accountRealtimeStore';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import {
    useSecondaryFriendRosterStore,
    type SecondaryFriendRow,
    type SecondaryRosterSlice
} from '@/state/secondaryFriendRosterStore';

import { useMultiAccountUi } from './useMultiAccountMode';

/** 多账号 UI 不可见时使用的空账号顺序（引用稳定，避免 memo 失效）。 */
const EMPTY_ACCOUNT_ORDER: readonly string[] = [];

/** 活跃账号的内存名册（friendRosterStore）：字段最全的权威来源。 */
export type MergedRosterActiveSource = {
    /** 活跃账号 id（名册归属者）；未登录 / 名册未载入时为 null。 */
    activeUserId: string | null;
    friendsById: FriendRosterById;
    onlineIds: readonly string[];
    activeIds: readonly string[];
    offlineIds: readonly string[];
    orderedFriendIds: readonly string[];
};

/**
 * 合并名册的数据视角（决定消费方该用谁的名册载入状态）。
 *
 * - `active`：单账号 / 聚焦活跃账号 —— 原样返回活跃账号名册；
 * - `merged`：多账号合流（未聚焦）；
 * - `focused`：聚焦某个副账号 —— 只看它自己的名册切片；切片缺失时是**空名册**，
 *   绝不回退合流（回退会把别的账号的好友显示在聚焦账号名下）。
 */
export type MergedRosterScope = 'active' | 'merged' | 'focused';

export type MergedFriendRoster = {
    friendsById: FriendRosterById;
    onlineIds: readonly string[];
    activeIds: readonly string[];
    offlineIds: readonly string[];
    orderedFriendIds: readonly string[];
    /**
     * friendId → 归属账号 userId 列表（按账号显示顺序）。
     * 仅合流态给出：行尾纹章直接吃这份归属，不再逐行回查索引。
     * 其余路径为 null —— 行继续走 useFriendAccountIdentities（行为与今天一致）。
     */
    ownersByFriendId: Record<string, readonly string[]> | null;
    /** 合流态：多账号且未聚焦。 */
    isMerged: boolean;
    /** 数据视角：见 {@link MergedRosterScope}。 */
    scope: MergedRosterScope;
};

export type BuildMergedFriendRosterInput = MergedRosterActiveSource & {
    /** 账号显示顺序（决定纹章与合并的遍历顺序）。 */
    accountOrder: readonly string[];
    /** 各副账号的实时名册切片（活跃账号不在其中）。 */
    secondaryRosters: Record<string, SecondaryRosterSlice>;
    /** 账号是否在线（决定「没有在场数据」的行归哪一桶）。 */
    isOwnerOnline(ownerUserId: string): boolean;
    /** 聚焦账号；null 为合流。 */
    focusedUserId: string | null;
};

const EMPTY_OWNERS: readonly string[] = [];

/** 聚焦账号没有名册切片时用的空切片（引用稳定，避免 memo 失效）。 */
const EMPTY_SECONDARY_SLICE: SecondaryRosterSlice = {
    rowsById: {},
    lastGeneration: 0,
    revision: 0
};

type RosterBucket = 'online' | 'active' | 'offline';

/** presence 档位排序：online / active 压过 offline（选行决胜的第一关键字）。 */
const BUCKET_RANK: Record<RosterBucket, number> = {
    online: 0,
    active: 1,
    offline: 2
};

/** 档位权重：保证「档位」永远压过「账号优先级」这一档。 */
const BUCKET_RANK_WEIGHT = 1000;

function normalizeId(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

/**
 * 副账号行的精简在场 → 主名册的 PresenceView。
 *
 * 没有在场数据（落库快照行 / 实时补丁还没到）时**不能一律算离线**：
 * owner 的实时通道在线说明这份名册正在被刷新，只是这一行还没收到 presence，
 * 归「活跃中」；owner 离线才归离线。显示名 / 头像照旧保留。
 *
 * 在线起点（`onlineSinceMs`）取「补丁 `presence.onlineSinceMs` 优先、水合
 * `row.hydratedOnlineSinceMs` 兜底」，合流行再并上各账号聚合出来的最新起点
 * （`aggregateOnlineSinceMs`）。三处都取不到就是**未知** —— 保持 `null`，
 * 绝不填 0：侧栏「最后活跃」据此回退到最后活跃时间。
 */
function presenceViewOf(
    row: SecondaryFriendRow,
    ownerOnline: boolean,
    aggregateOnlineSinceMs: number | null = null
): PresenceView {
    const presence = row.presence;
    if (!presence) {
        return ownerOnline
            ? { kind: 'active', platform: '' }
            : { kind: 'offline' };
    }
    if (presence.kind === 'offline') {
        return { kind: 'offline' };
    }
    if (presence.kind === 'active') {
        return { kind: 'active', platform: '' };
    }
    return {
        kind: 'online',
        place: {
            location: parseLocation(presence.location ?? ''),
            travelingTo: null
        },
        platform: '',
        onlineSinceMs: latestOnlineSinceMs(
            presence.onlineSinceMs,
            row.hydratedOnlineSinceMs,
            aggregateOnlineSinceMs
        )
    };
}

/** 在线起点（epoch 毫秒）：只有有限正数才算已知；0 / 非数字一律按未知。 */
function readOnlineSinceMs(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) && value > 0
        ? value
        : null;
}

/** 候选起点里最新的那个（最晚开始在线 = 最近活跃）；全未知返回 null。 */
function latestOnlineSinceMs(
    ...candidates: readonly (number | null | undefined)[]
): number | null {
    let latest: number | null = null;
    for (const candidate of candidates) {
        const value = readOnlineSinceMs(candidate);
        if (value !== null && (latest === null || value > latest)) {
            latest = value;
        }
    }
    return latest;
}

/** 活动时间值（侧栏排序认字符串 / 数字两种写法）。 */
type ActivityValue = string | number;

/** 活动值归一化：非空字符串 / 有限数字保留，空串与其它类型按缺失。 */
function readActivityValue(value: unknown): ActivityValue | undefined {
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : undefined;
    }
    if (typeof value === 'string') {
        return value.trim() || undefined;
    }
    return undefined;
}

/** 时间戳可比键：数字按自身，字符串按 `Date.parse`；解析不出返回 null。 */
function activityKey(value: ActivityValue): number | null {
    if (typeof value === 'number') {
        return value;
    }
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
}

/**
 * 各账号里最新的那个活动值。
 *
 * 能解析出时间的取最大；全都解析不出时保留第一个（按账号顺序，顺序稳定）——
 * 绝不因为「比不出先后」就丢掉值，也绝不合成空串。
 */
function latestActivityValue(
    values: readonly ActivityValue[]
): ActivityValue | undefined {
    let latest: ActivityValue | undefined;
    let latestKey: number | null = null;
    for (const value of values) {
        const key = activityKey(value);
        if (key === null) {
            latest ??= value;
            continue;
        }
        if (latestKey === null || key > latestKey) {
            latest = value;
            latestKey = key;
        }
    }
    return latest;
}

/**
 * 合成行的排序数据（只喂排序，不改行的在场档位 / 显示字段）。
 *
 * `undefined` = 缺失（不写键）；`onlineSinceMs: null` = 起点未知。
 */
type MergedRowActivity = {
    /** 各账号在线起点里最新的那个（最晚开始在线 = 最近活跃）；全未知为 null。 */
    onlineSinceMs: number | null;
    /** 各账号「最后活跃」里最新的那个；全缺失为 undefined。 */
    lastActivity?: ActivityValue;
    /** 各账号 `last_login` 里最新的那个；全缺失为 undefined。 */
    lastLogin?: ActivityValue;
};

/**
 * 单条副账号行自己的排序数据。
 *
 * `last_activity` 优先 record 的 `lastActivity`，其次 `lastLogin`，再次水合的
 * `lastSeenAt`（离线行的等价数据）；`last_login` 只认真实的 `lastLogin`。
 */
function ownActivityOf(
    row: SecondaryFriendRow
): Omit<MergedRowActivity, 'onlineSinceMs'> {
    const lastActivity = readActivityValue(row.lastActivity);
    const lastLogin = readActivityValue(row.lastLogin);
    const lastSeenAt = readActivityValue(row.lastSeenAt);
    return {
        lastActivity: lastActivity ?? lastLogin ?? lastSeenAt,
        lastLogin
    };
}

/** 活跃账号富行的在线起点（online / pendingOffline 才带）。 */
function activeRowOnlineSinceMs(row: FriendRecord): number | null {
    const presence = row.$presence;
    return presence?.kind === 'online' || presence?.kind === 'pendingOffline'
        ? readOnlineSinceMs(presence.onlineSinceMs)
        : null;
}

/**
 * 合流行跨账号聚合：同一好友在多个账号下都出现时，排序数据取各账号里最新的那个。
 *
 * - 在线起点取 max（最晚开始在线 = 最近活跃）；只认**在线档**的行，
 *   离线 / 活跃中行不带起点（拿旧会话的起点当本次起点会把在线时长算错）。
 * - `last_activity` / `last_login` 取 max；一个账号都没有就保持缺失。
 *
 * 在场档位 / 显示行仍由 `rowRank` 决胜（在线状态是全局事实、取最新观察），
 * 这里只补排序键。
 */
function aggregateRowActivity(
    friendId: string,
    owners: readonly string[],
    activeUserId: string,
    friendsById: FriendRosterById,
    secondaryRosters: Record<string, SecondaryRosterSlice>,
    isOwnerOnline: (ownerUserId: string) => boolean
): MergedRowActivity {
    const onlineStarts: number[] = [];
    const lastActivityValues: ActivityValue[] = [];
    const lastLoginValues: ActivityValue[] = [];

    for (const ownerUserId of owners) {
        if (ownerUserId === activeUserId) {
            const row = friendsById[friendId];
            if (!row) {
                continue;
            }
            const since = activeRowOnlineSinceMs(row);
            if (since !== null) {
                onlineStarts.push(since);
            }
            const lastActivity = readActivityValue(row.last_activity);
            const lastLogin = readActivityValue(row.last_login);
            if (lastActivity !== undefined) {
                lastActivityValues.push(lastActivity);
            }
            if (lastLogin !== undefined) {
                lastLoginValues.push(lastLogin);
            }
            continue;
        }
        const row = secondaryRosters[ownerUserId]?.rowsById[friendId];
        if (!row) {
            continue;
        }
        const view = presenceViewOf(row, isOwnerOnline(ownerUserId));
        if (view.kind === 'online' && view.onlineSinceMs !== null) {
            onlineStarts.push(view.onlineSinceMs);
        }
        const own = ownActivityOf(row);
        if (own.lastActivity !== undefined) {
            lastActivityValues.push(own.lastActivity);
        }
        if (own.lastLogin !== undefined) {
            lastLoginValues.push(own.lastLogin);
        }
    }

    return {
        onlineSinceMs: onlineStarts.length ? Math.max(...onlineStarts) : null,
        lastActivity: latestActivityValue(lastActivityValues),
        lastLogin: latestActivityValue(lastLoginValues)
    };
}

/**
 * 行上可能带的信任字段。
 *
 * 后端本轮给副账号名册契约 `AccountFriendEntry` 补 `trustLevel`（如
 * `Trusted User`）；state 层把它铺进 `row.profile` 或行本身。这里两种位置都读，
 * 这样 state 层选哪种铺法都不用再改合成行。
 */
type SecondaryRowTrustSource = {
    trustLevel?: unknown;
    tags?: unknown;
    developerType?: unknown;
    friendNumber?: unknown;
    $friendNumber?: unknown;
};

function trustSourceOf(row: SecondaryFriendRow): SecondaryRowTrustSource[] {
    const sources: SecondaryRowTrustSource[] = [];
    if (row.profile) {
        sources.push(row.profile);
    }
    // 弱类型（全是可选字段）需要显式过 unknown 才能装下名册行本身。
    sources.push(row as unknown as SecondaryRowTrustSource);
    return sources;
}

/**
 * 行上的 tags（字符串数组）；没带或**空数组**都返回 undefined。
 *
 * 空数组按「缺失」处理：store 层会原样保留显式空数组，但空 tags 推不出任何信任
 * 档（`computeTrustLevel([])` 只会得到 `x-tag-untrusted`），而类名一旦非空就会
 * 压过 `trustLevel` 兜底 —— 那一行会一直是灰的。
 */
function readSecondaryTags(row: SecondaryFriendRow): string[] | undefined {
    for (const source of trustSourceOf(row)) {
        if (Array.isArray(source.tags)) {
            const tags = source.tags.filter(
                (tag): tag is string => typeof tag === 'string'
            );
            if (tags.length > 0) {
                return tags;
            }
        }
    }
    return undefined;
}

function readSecondaryTrustString(
    row: SecondaryFriendRow,
    field: 'trustLevel' | 'developerType'
): string {
    for (const source of trustSourceOf(row)) {
        const value = source[field];
        if (typeof value === 'string' && value.trim()) {
            return value.trim();
        }
    }
    return '';
}

/** 好友编号（排序用）：补丁 / 水合带了就用，没有再退回 0。 */
function readSecondaryFriendNumber(row: SecondaryFriendRow): number {
    for (const source of trustSourceOf(row)) {
        const value = source.$friendNumber ?? source.friendNumber;
        const parsed =
            typeof value === 'number'
                ? value
                : Number.parseInt(String(value ?? ''), 10);
        if (Number.isFinite(parsed) && parsed > 0) {
            return Math.trunc(parsed);
        }
    }
    return 0;
}

/**
 * 副账号行 → 合流列表可渲染的 FriendRecord。
 *
 * 档案字段组（签名 / 装扮 / 横幅 / 徽章）原样铺到合成行上：行内小字、头像框 /
 * 铭牌直接读它，资料卡也拿它当初始值（按需拉取仍会覆盖）。字段缺失就不铺，
 * 消费方按缺省展示 —— 不合成「空签名」「无装扮」这类假值。
 *
 * 信任字段（信任色）过去写死成空串，副账号好友行一律回落灰色。现在：
 * - 行带**非空** `tags` → 按 tags 推导信任档（与活跃账号名册同一条
 *   `computeTrustLevel`），`$trustClass` 有值、优先于等级；
 * - 行只带 `trustLevel`（后端新契约）→ 原样带出 `$trustLevel`，`$trustClass`
 *   留空串，交给 trustColors 的等级兜底；**此时 tags 必须是 undefined 而不是 []**
 *   —— `resolveTrustNameColour` 见到数组就按 tags 现算（空数组 → untrusted），
 *   会把等级兜底挡掉。
 *
 * 排序用的活动时间（`last_activity` / `last_login`）与在线起点：
 * - 传入 `aggregate`（合流行）时用跨账号聚合值，否则用这一行自己的；
 * - 都没有就**不写这个键**（保持缺失，不写空串）—— 侧栏「都未知 → 按显示名
 *   兜底」的既有行为原样保留。
 */
function createSecondaryFriendRow(
    row: SecondaryFriendRow,
    ownerOnline: boolean,
    aggregate?: MergedRowActivity
): FriendRecord {
    const tags = readSecondaryTags(row);
    const developerType = readSecondaryTrustString(row, 'developerType');
    const explicitTrustLevel = readSecondaryTrustString(row, 'trustLevel');
    const trust = tags ? computeTrustLevel(tags, developerType) : null;
    const trustLevel = explicitTrustLevel || trust?.trustLevel || '';

    const own = ownActivityOf(row);
    const lastActivity = aggregate?.lastActivity ?? own.lastActivity;
    const lastLogin = aggregate?.lastLogin ?? own.lastLogin;

    const record: FriendRecord = {
        id: row.userId,
        displayName: row.displayName || row.userId,
        username: '',
        last_platform: '',
        ...row.profile,
        // 档案里若带 tags / developerType，会被下面两条覆盖成「按缺失处理」的版本。
        // 没带 tags / 空 tags 时给 undefined（不是 []）：见上方说明。
        tags: tags as string[],
        developerType,
        // 名册头像（Rust 契约带出；头像渲染走 userImage(iconUrl) 同款链路）。
        // 头像优先用名册缩略图，档案里的 iconUrl 只做兜底，避免行头像换成全尺寸图。
        iconUrl: row.avatarUrl || row.profile?.iconUrl || undefined,
        [SECONDARY_ROSTER_ROW_FLAG]: true,
        $presence: presenceViewOf(
            row,
            ownerOnline,
            aggregate?.onlineSinceMs ?? null
        ),
        $trustLevel: trustLevel,
        // 与活跃名册同款：两种写法都带，trustColors 的兜底认哪个都能命中。
        trustLevel,
        $trustClass: trust?.trustClass ?? '',
        $friendNumber: readSecondaryFriendNumber(row),
        $trustSortNum: trust?.trustSortNum ?? 0,
        $isModerator: trust?.isModerator ?? false,
        $isTroll: trust?.isTroll ?? false,
        $isProbableTroll: trust?.isProbableTroll ?? false,
        $platform: ''
    };

    // 缺失就整个不写：侧栏把「字段不存在」当未知，写空串会被当成「待得最久」。
    if (lastActivity !== undefined) {
        record.last_activity = lastActivity;
    }
    if (lastLogin !== undefined) {
        record.last_login = lastLogin;
    }
    return record;
}

/** 副账号行按显示名排序（与名册 store 的兜底排序思路一致），保证顺序稳定。 */
function compareSecondaryRows(left: FriendRecord, right: FriendRecord): number {
    const nameComparison = String(left.displayName || '')
        .toLowerCase()
        .localeCompare(String(right.displayName || '').toLowerCase());
    if (nameComparison !== 0) {
        return nameComparison;
    }
    return left.id.localeCompare(right.id);
}

function bucketOfView(view: PresenceView): RosterBucket {
    switch (view.kind) {
        case 'online':
        case 'pendingOffline':
            return 'online';
        case 'active':
            return 'active';
        default:
            return 'offline';
    }
}

function bucketOf(row: FriendRecord): RosterBucket {
    return bucketOfView(row.$presence);
}

function filterIds(
    ids: readonly string[],
    kept: ReadonlySet<string>
): string[] {
    return ids.filter((id) => kept.has(id));
}

/**
 * 合并名册：活跃账号的内存名册（富字段）+ 各副账号的实时名册行。
 *
 * - 同一好友被多账号共有时只出一行：**按 presence 档位决胜**（online / active
 *   压过 offline），同档位内活跃账号优先、其余按账号顺序；显示行取胜出 owner 的
 *   那一行（含它的 presence）。
 * - 行按真实 presence 分桶；没有在场数据的行按 owner 是否在线归「活跃中 / 离线」。
 * - 聚焦态：直接取该账号自己的行（保留 presence），不再回退「合成简行」；
 *   切片缺失（落库名册里没有这个 owner / 还没水合）时给一份**空名册**，
 *   绝不回退合流 —— 回退会把别的账号的好友显示在聚焦账号名下。
 * - 单账号：原样返回同一批引用，不触发任何额外重渲染。
 */
export function buildMergedFriendRoster({
    activeUserId: rawActiveUserId,
    friendsById,
    onlineIds,
    activeIds,
    offlineIds,
    orderedFriendIds,
    accountOrder,
    secondaryRosters,
    isOwnerOnline,
    focusedUserId
}: BuildMergedFriendRosterInput): MergedFriendRoster {
    const activeUserId = normalizeId(rawActiveUserId);
    const focused = normalizeId(focusedUserId);
    const isMultiAccount = accountOrder.length >= 2;

    // 零改动路径：单账号，或聚焦的正是活跃账号（它本来只看自己的名册）。
    if (!isMultiAccount || (focused && focused === activeUserId)) {
        return {
            friendsById,
            onlineIds,
            activeIds,
            offlineIds,
            orderedFriendIds,
            ownersByFriendId: null,
            isMerged: false,
            scope: 'active'
        };
    }

    // 活跃账号不在注册表顺序里（凭据尚未落库等）时补到最前，保证它的归属不丢。
    const ownerOrder =
        activeUserId && !accountOrder.includes(activeUserId)
            ? [activeUserId, ...accountOrder]
            : accountOrder;

    // 聚焦非活跃账号：只看它自己的名册行（保留实时 presence），不下发纹章。
    // 切片缺失（该账号没有落库名册 / 还没水合）时给空名册：宁可空，也不能把
    // 别的账号的好友显示在聚焦账号名下。
    if (focused) {
        const slice = secondaryRosters[focused];
        return buildFocusedRoster(
            slice ?? EMPTY_SECONDARY_SLICE,
            isOwnerOnline(focused)
        );
    }

    // friendId → 归属账号（按账号显示顺序）。
    const ownersByFriend = new Map<string, string[]>();
    for (const ownerUserId of ownerOrder) {
        const friendIds =
            ownerUserId === activeUserId
                ? Object.keys(friendsById)
                : Object.keys(secondaryRosters[ownerUserId]?.rowsById ?? {});
        for (const friendId of friendIds) {
            const owners = ownersByFriend.get(friendId);
            if (owners) {
                owners.push(ownerUserId);
            } else {
                ownersByFriend.set(friendId, [ownerUserId]);
            }
        }
    }

    /**
     * 某个 owner 那一行的选行权重（越小越优先）。
     *
     * 第一关键字是**这一行自己的 presence 档位**（online / active 压过 offline），
     * 第二关键字才是账号优先级（活跃账号优先，其余按账号显示顺序）。
     * 账号是否在线不再直接决定选行 —— 它只影响「没有在场数据」的行归哪一桶。
     */
    const rowRank = (ownerUserId: string, friendId: string): number | null => {
        const ownerPriority =
            ownerUserId === activeUserId
                ? 0
                : ownerOrder.indexOf(ownerUserId) + 1;
        if (ownerUserId === activeUserId) {
            const row = friendsById[friendId];
            if (!row) {
                return null;
            }
            return (
                BUCKET_RANK[bucketOf(row)] * BUCKET_RANK_WEIGHT + ownerPriority
            );
        }
        const row = secondaryRosters[ownerUserId]?.rowsById[friendId];
        if (!row) {
            return null;
        }
        const bucket = bucketOfView(
            presenceViewOf(row, isOwnerOnline(ownerUserId))
        );
        return BUCKET_RANK[bucket] * BUCKET_RANK_WEIGHT + ownerPriority;
    };

    const mergedFriendsById: FriendRosterById = {};
    const secondaryRows: FriendRecord[] = [];
    const activeKept = new Set<string>();
    for (const [friendId, owners] of ownersByFriend) {
        let displayOwner: string | null = null;
        let bestRank = Number.POSITIVE_INFINITY;
        for (const ownerUserId of owners) {
            const rank = rowRank(ownerUserId, friendId);
            if (rank === null || rank >= bestRank) {
                continue;
            }
            bestRank = rank;
            displayOwner = ownerUserId;
        }
        if (!displayOwner) {
            continue;
        }
        if (displayOwner === activeUserId && friendsById[friendId]) {
            mergedFriendsById[friendId] = friendsById[friendId];
            activeKept.add(friendId);
            continue;
        }
        const row = secondaryRosters[displayOwner]?.rowsById[friendId];
        if (!row) {
            continue;
        }
        const synthesized = createSecondaryFriendRow(
            row,
            isOwnerOnline(displayOwner),
            // 合流行：排序数据跨账号聚合（起点 / 活动取各账号最新的那个）。
            aggregateRowActivity(
                friendId,
                owners,
                activeUserId,
                friendsById,
                secondaryRosters,
                isOwnerOnline
            )
        );
        mergedFriendsById[friendId] = synthesized;
        secondaryRows.push(synthesized);
    }
    secondaryRows.sort(compareSecondaryRows);

    // 活跃账号的行沿用它自己名册的桶顺序（已按好友编号 / 名字排好），
    // 副账号行按显示名追加在各自桶的后面。
    const mergedOnlineIds = filterIds(onlineIds, activeKept);
    const mergedActiveIds = filterIds(activeIds, activeKept);
    const mergedOfflineIds = filterIds(offlineIds, activeKept);
    for (const row of secondaryRows) {
        const bucket = bucketOf(row);
        if (bucket === 'online') {
            mergedOnlineIds.push(row.id);
        } else if (bucket === 'active') {
            mergedActiveIds.push(row.id);
        } else {
            mergedOfflineIds.push(row.id);
        }
    }
    const mergedOrderedIds = [
        ...mergedOnlineIds,
        ...mergedActiveIds,
        ...mergedOfflineIds
    ];

    // 归属：按账号顺序列出真正拥有该好友的账号（活跃账号以内存名册为准）。
    const ownersByFriendId: Record<string, readonly string[]> = {};
    for (const friendId of mergedOrderedIds) {
        const owners = ownersByFriend.get(friendId) ?? EMPTY_OWNERS;
        ownersByFriendId[friendId] = owners.length ? owners : EMPTY_OWNERS;
    }

    return {
        friendsById: mergedFriendsById,
        onlineIds: mergedOnlineIds,
        activeIds: mergedActiveIds,
        offlineIds: mergedOfflineIds,
        orderedFriendIds: mergedOrderedIds,
        ownersByFriendId,
        isMerged: true,
        scope: 'merged'
    };
}

/**
 * 聚焦某个副账号：整份名册按真实 presence 分桶
 * （没有在场数据的行按 owner 是否在线归「活跃中 / 离线」）。
 */
function buildFocusedRoster(
    slice: SecondaryRosterSlice,
    ownerOnline: boolean
): MergedFriendRoster {
    const friendsById: FriendRosterById = {};
    const onlineIds: string[] = [];
    const activeIds: string[] = [];
    const offlineIds: string[] = [];
    const rows = Object.values(slice.rowsById ?? {})
        .map((row) => createSecondaryFriendRow(row, ownerOnline))
        .sort(compareSecondaryRows);
    for (const row of rows) {
        friendsById[row.id] = row;
        const bucket = bucketOf(row);
        if (bucket === 'online') {
            onlineIds.push(row.id);
        } else if (bucket === 'active') {
            activeIds.push(row.id);
        } else {
            offlineIds.push(row.id);
        }
    }
    return {
        friendsById,
        onlineIds,
        activeIds,
        offlineIds,
        orderedFriendIds: [...onlineIds, ...activeIds, ...offlineIds],
        ownersByFriendId: null,
        isMerged: false,
        scope: 'focused'
    };
}

/**
 * 账号是否在线（决定「没有在场数据」的行归哪一桶）。
 *
 * - 显式写过的开关最优先：`false` = 离线 —— 右键「设为离线」对活跃账号同样生效；
 * - 活跃会话账号：主通道在线，恒 true；
 * - 副账号：镜像未水合时以注册表的通道状态为准
 *   （`syncStatus === 'realtime'` = 独立实时通道在线）。
 */
export function createOwnerOnlineResolver({
    activeUserId,
    realtimeEnabledByUserId,
    accountsById
}: {
    activeUserId: string | null;
    realtimeEnabledByUserId: Record<string, boolean>;
    accountsById: Record<string, Pick<AccountRecord, 'syncStatus'> | undefined>;
}): (ownerUserId: string) => boolean {
    const normalizedActiveUserId = normalizeId(activeUserId);
    return (ownerUserId: string): boolean => {
        const enabled = realtimeEnabledByUserId[ownerUserId];
        if (enabled === false) {
            return false;
        }
        if (ownerUserId === normalizedActiveUserId) {
            return true;
        }
        if (enabled === true) {
            return true;
        }
        return accountsById[ownerUserId]?.syncStatus === 'realtime';
    };
}

/**
 * 合并名册选择器（好友侧栏的数据源）。
 *
 * 输入是活跃账号的现有名册（引用稳定）+ 副账号的实时名册切片，
 * 输出按账号视角合并后的统一形状；全部输入引用不变时返回同一个对象，
 * 避免实时事件引发整列表重渲染。
 */
export function useMergedFriendRoster(
    active: MergedRosterActiveSource
): MergedFriendRoster {
    const registryOrder = useAccountRegistryStore((state) => state.order);
    const accountsById = useAccountRegistryStore((state) => state.accountsById);
    const secondaryRosters = useSecondaryFriendRosterStore(
        (state) => state.rostersByOwner
    );
    const realtimeEnabledByUserId = useAccountRealtimeStore(
        (state) => state.enabledByUserId
    );
    const scopeFocusedUserId = useAccountScopeStore(
        (state) => state.focusedUserId
    );
    // 多账号 UI 不可见（单账号 / 总开关关）时按单账号处理：
    // 不合并名册、不下发归属、聚焦态忽略 —— 行为与今天完全一致。
    const multiAccountUi = useMultiAccountUi();
    const accountOrder = multiAccountUi ? registryOrder : EMPTY_ACCOUNT_ORDER;
    const focusedUserId = multiAccountUi ? scopeFocusedUserId : null;
    const {
        activeUserId,
        friendsById,
        onlineIds,
        activeIds,
        offlineIds,
        orderedFriendIds
    } = active;

    const isOwnerOnline = useMemo(
        () =>
            createOwnerOnlineResolver({
                activeUserId,
                realtimeEnabledByUserId,
                accountsById
            }),
        [accountsById, activeUserId, realtimeEnabledByUserId]
    );

    return useMemo(
        () =>
            buildMergedFriendRoster({
                activeUserId,
                friendsById,
                onlineIds,
                activeIds,
                offlineIds,
                orderedFriendIds,
                accountOrder,
                secondaryRosters,
                isOwnerOnline,
                focusedUserId
            }),
        [
            accountOrder,
            activeIds,
            activeUserId,
            focusedUserId,
            friendsById,
            isOwnerOnline,
            offlineIds,
            onlineIds,
            orderedFriendIds,
            secondaryRosters
        ]
    );
}
