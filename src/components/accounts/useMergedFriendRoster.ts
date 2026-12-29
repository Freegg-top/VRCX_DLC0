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
    /**
     * 账号的实时开关是否被**显式关掉**（右键「设为离线」/ 设置页开关写 false）。
     *
     * 只有这一种账号的行会一律降级为离线 —— 通道已经停了，行上的 presence 是
     * 停通道前最后一次补丁的旧值。显式 true、未知（没读过开关）、温备 / idle
     * 账号都不算：它们保持原行为（行上有 presence 就照旧显示）。
     *
     * 缺省 = 没有任何账号被显式关掉（纯函数默认不降级）。
     */
    isOwnerExplicitlyOffline?(ownerUserId: string): boolean;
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
 * **账号被显式「设为离线」时一律离线**（`ownerExplicitlyOffline`）：通道停了之后
 * 行上留着的是停通道前最后一次补丁的旧值，照旧显示会让「设为离线」后的好友状态
 * 停在之前的样子（bug）。行本身保留（名字 / 头像 / 最后活跃），只是不在场。
 *
 * 其余账号（显式在线 / 开关未知 / 温备 idle）一律**保持原行为**：
 * - 行上有真实 presence → 按它自己的档位走；
 * - 没有在场数据（落库快照行 / 实时补丁还没到）→ 按 owner 是否在线归「活跃中 / 离线」
 *   （owner 的实时通道在线说明这份名册正在被刷新，只是这一行还没收到 presence）。
 *
 * 在线起点取「补丁 `presence.onlineSinceMs` 优先、水合 `row.hydratedOnlineSinceMs`
 * 兜底」，再并上跨账号聚合出来的起点（`fallbackStart`）。三处都取不到就是**未知**
 * —— 保持 `null`，绝不填 0：侧栏「最后活跃」据此回退到最后活跃时间。
 *
 * 起点是**下界**（「只知道现在在线」）时带上 `onlineSinceLowerBound: true`，
 * 确切起点不带这个键（与后端口径一致）。
 */
function presenceViewOf(
    row: SecondaryFriendRow,
    ownerOnline: boolean,
    fallbackStart: OnlineStart | null = null,
    ownerExplicitlyOffline = false
): PresenceView {
    if (ownerExplicitlyOffline) {
        return { kind: 'offline', sinceMs: null };
    }
    const presence = row.presence;
    if (!presence) {
        return ownerOnline
            ? { kind: 'active', platform: '' }
            : { kind: 'offline', sinceMs: null };
    }
    if (presence.kind === 'offline') {
        return { kind: 'offline', sinceMs: null };
    }
    if (presence.kind === 'active') {
        return { kind: 'active', platform: '' };
    }
    const start = pickOnlineStart([
        ...ownOnlineStartsOf(row),
        ...(fallbackStart ? [fallbackStart] : [])
    ]);
    return {
        kind: 'online',
        place: {
            location: parseLocation(presence.location ?? ''),
            travelingTo: null
        },
        platform: '',
        onlineSinceMs: start?.sinceMs ?? null,
        ...(start?.lowerBound ? { onlineSinceLowerBound: true } : {})
    };
}

/** 在线起点（epoch 毫秒）：只有有限正数才算已知；0 / 非数字一律按未知。 */
function readOnlineSinceMs(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) && value > 0
        ? value
        : null;
}

/** 一条在线起点候选：值 + 是否只是下界（「只知道现在在线」）。 */
type OnlineStart = { sinceMs: number; lowerBound: boolean };

/** 起点候选：未知（非有限正数）时返回 null。 */
function onlineStartOf(
    value: unknown,
    lowerBound: boolean
): OnlineStart | null {
    const sinceMs = readOnlineSinceMs(value);
    return sinceMs === null ? null : { sinceMs, lowerBound };
}

/**
 * 候选里挑一个起点：**确切起点优先于下界起点**；同一类里取最新的那个
 * （最晚开始在线 = 最近活跃）。空候选返回 null（起点未知）。
 */
function pickOnlineStart(
    candidates: readonly OnlineStart[]
): OnlineStart | null {
    let best: OnlineStart | null = null;
    for (const candidate of candidates) {
        if (!best) {
            best = candidate;
            continue;
        }
        if (candidate.lowerBound !== best.lowerBound) {
            if (!candidate.lowerBound) {
                best = candidate;
            }
            continue;
        }
        if (candidate.sinceMs > best.sinceMs) {
            best = candidate;
        }
    }
    return best;
}

/**
 * 副账号行**自己**的在线起点候选（只在在线档才给）。
 *
 * 补丁 `presence.onlineSinceMs`（带它自己的下界标记）与水合
 * `row.hydratedOnlineSinceMs`（库里最近一条 Online 事件 = 确切起点）并列。
 */
function ownOnlineStartsOf(row: SecondaryFriendRow): OnlineStart[] {
    const presence = row.presence;
    if (presence?.kind !== 'online') {
        return [];
    }
    const starts: OnlineStart[] = [];
    const patchStart = onlineStartOf(
        presence.onlineSinceMs,
        presence.onlineSinceLowerBound === true
    );
    if (patchStart) {
        starts.push(patchStart);
    }
    const hydratedStart = onlineStartOf(row.hydratedOnlineSinceMs, false);
    if (hydratedStart) {
        starts.push(hydratedStart);
    }
    return starts;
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
 * `undefined` = 缺失（不写键）；`onlineStart: null` = 起点未知。
 */
type MergedRowActivity = {
    /**
     * 各账号在线起点里挑出来的那个：**确切起点优先于下界起点**，同一类里取最新的
     * （最晚开始在线 = 最近活跃）；全未知为 null。
     */
    onlineStart: OnlineStart | null;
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
): Omit<MergedRowActivity, 'onlineStart'> {
    const lastActivity = readActivityValue(row.lastActivity);
    const lastLogin = readActivityValue(row.lastLogin);
    const lastSeenAt = readActivityValue(row.lastSeenAt);
    return {
        lastActivity: lastActivity ?? lastLogin ?? lastSeenAt,
        lastLogin
    };
}

/** 活跃账号富行的在线起点（online / pendingOffline 才带），连同它的下界标记。 */
function activeRowOnlineStart(row: FriendRecord): OnlineStart | null {
    const presence = row.$presence;
    return presence?.kind === 'online' || presence?.kind === 'pendingOffline'
        ? onlineStartOf(
              presence.onlineSinceMs,
              presence.onlineSinceLowerBound === true
          )
        : null;
}

/**
 * 活跃账号行借用别人的在线起点：只换一份 `$presence`（**不改原行**，活跃名册
 * store 里的引用保持不变），起点连同它的下界标记一起写进去。
 */
function withBorrowedOnlineStart(
    row: FriendRecord,
    start: OnlineStart
): FriendRecord {
    const presence = row.$presence;
    if (presence?.kind !== 'online' && presence?.kind !== 'pendingOffline') {
        return row;
    }
    return {
        ...row,
        $presence: {
            ...presence,
            onlineSinceMs: start.sinceMs,
            onlineSinceLowerBound: start.lowerBound
        }
    };
}

/**
 * 合流行跨账号聚合：同一好友在多个账号下都出现时，排序数据取各账号里最新的那个。
 *
 * - 在线起点：**确切起点优先于下界起点**，同一类里取 max（最晚开始在线 = 最近活跃）；
 *   只认**在线档**的行，离线 / 活跃中行不带起点（拿旧会话的起点当本次起点会把在线
 *   时长算错）。被显式「设为离线」的账号行一律按离线算（见 {@link presenceViewOf}），
 *   同样不带起点。
 * - `last_activity` / `last_login` 取 max；一个账号都没有就保持缺失。
 *
 * 在场档位 / 显示行仍由 `rowRank` 决胜（在线状态是全局事实、取最新观察），
 * 这里只补排序键，并给「选中行自己没有起点」的显示行当借用来源。
 */
function aggregateRowActivity(
    friendId: string,
    owners: readonly string[],
    activeUserId: string,
    activeOwnerExplicitlyOffline: boolean,
    friendsById: FriendRosterById,
    secondaryRosters: Record<string, SecondaryRosterSlice>,
    isOwnerExplicitlyOffline: (ownerUserId: string) => boolean
): MergedRowActivity {
    const onlineStarts: OnlineStart[] = [];
    const lastActivityValues: ActivityValue[] = [];
    const lastLoginValues: ActivityValue[] = [];

    for (const ownerUserId of owners) {
        if (ownerUserId === activeUserId) {
            const row = friendsById[friendId];
            if (!row) {
                continue;
            }
            const start = activeOwnerExplicitlyOffline
                ? null
                : activeRowOnlineStart(row);
            if (start) {
                onlineStarts.push(start);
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
        if (!isOwnerExplicitlyOffline(ownerUserId)) {
            onlineStarts.push(...ownOnlineStartsOf(row));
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
        onlineStart: pickOnlineStart(onlineStarts),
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
 * - 在线起点按「确切优先于下界、同类取最新」挑；这一行自己没有起点时，聚合值
 *   就是「退而借用其它在线账号行的起点」（连同它的下界标记）；
 * - 都没有就**不写这个键**（保持缺失，不写空串）—— 侧栏「都未知 → 按显示名
 *   兜底」的既有行为原样保留。
 *
 * `ownerExplicitlyOffline`：账号被显式「设为离线」时整行降级为离线（见
 * {@link presenceViewOf}）；其余账号保持原行为。
 */
function createSecondaryFriendRow(
    row: SecondaryFriendRow,
    ownerOnline: boolean,
    aggregate?: MergedRowActivity,
    ownerExplicitlyOffline = false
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
            aggregate?.onlineStart ?? null,
            ownerExplicitlyOffline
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
 * 活跃账号被显式「设为离线」时的名册：行原样保留（富字段 / 顺序），只是全部离线。
 *
 * 活跃账号原先直接透传（同一批引用）；被显式关掉时它的实时通道同样停了，
 * 内存名册里的在场同样停在停通道前的那一刻，必须与副账号同款降级
 * （否则「设为离线」后该账号的好友状态还是之前的）。
 */
function buildOfflineActiveRoster({
    friendsById,
    orderedFriendIds
}: Pick<
    MergedRosterActiveSource,
    'friendsById' | 'orderedFriendIds'
>): MergedFriendRoster {
    const offlineFriendsById: FriendRosterById = {};
    for (const [friendId, row] of Object.entries(friendsById)) {
        // 不改原行（活跃名册 store 里的引用）：只换一份 $presence。
        offlineFriendsById[friendId] = {
            ...row,
            $presence: { kind: 'offline', sinceMs: null }
        };
    }
    return {
        friendsById: offlineFriendsById,
        onlineIds: [],
        activeIds: [],
        // 全量归离线桶（orderedFriendIds 即三桶拼接，顺序沿用名册既有排序）。
        offlineIds: [...orderedFriendIds],
        orderedFriendIds,
        ownersByFriendId: null,
        isMerged: false,
        scope: 'active'
    };
}

/** 没有账号被显式关掉时的默认判据（纯函数缺省不降级）。 */
const NO_EXPLICITLY_OFFLINE_OWNER = () => false;

/**
 * 合并名册：活跃账号的内存名册（富字段）+ 各副账号的实时名册行。
 *
 * - 同一好友被多账号共有时只出一行：**按 presence 档位决胜**（online / active
 *   压过 offline），同档位内活跃账号优先、其余按账号顺序；显示行取胜出 owner 的
 *   那一行（含它的 presence）。
 * - 在线起点：选中行自己有起点就用它自己的（活跃账号行原样透传）；**选中行没有
 *   起点时退而借用其它在线账号行的起点**（连同它的下界标记），确切起点优先于下界
 *   起点，都没有才是未知（null）。
 * - 行按真实 presence 分桶；没有在场数据的行按 owner 是否在线归「活跃中 / 离线」。
 * - **被显式「设为离线」的账号，它名下的行一律离线**（不论行上留着什么旧
 *   presence）：通道停了，旧值不能再当现状显示；行本身保留，只是显示为离线。
 *   显式在线 / 开关未知 / 温备 idle 的账号**保持原行为**。
 * - 聚焦态：直接取该账号自己的行（保留 presence），不再回退「合成简行」；
 *   切片缺失（落库名册里没有这个 owner / 还没水合）时给一份**空名册**，
 *   绝不回退合流 —— 回退会把别的账号的好友显示在聚焦账号名下。
 * - 单账号 / 聚焦活跃账号：原样返回同一批引用，不触发任何额外重渲染
 *   （活跃账号被显式「设为离线」时改为整份降级为离线，见
 *   {@link buildOfflineActiveRoster}）。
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
    isOwnerExplicitlyOffline = NO_EXPLICITLY_OFFLINE_OWNER,
    focusedUserId
}: BuildMergedFriendRosterInput): MergedFriendRoster {
    const activeUserId = normalizeId(rawActiveUserId);
    const focused = normalizeId(focusedUserId);
    const isMultiAccount = accountOrder.length >= 2;
    // 活跃账号自己被显式「设为离线」时，它的行与副账号同款降级（原先直接透传）。
    // 没有活跃账号 id 时不降级：没有归属可判，保持既有行为。
    const activeOwnerExplicitlyOffline = activeUserId
        ? isOwnerExplicitlyOffline(activeUserId)
        : false;

    // 零改动路径：单账号，或聚焦的正是活跃账号（它本来只看自己的名册）。
    if (!isMultiAccount || (focused && focused === activeUserId)) {
        if (activeOwnerExplicitlyOffline) {
            return buildOfflineActiveRoster({ friendsById, orderedFriendIds });
        }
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
            isOwnerOnline(focused),
            isOwnerExplicitlyOffline(focused)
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
     * 账号是否在线不直接决定选行 —— 只有被**显式「设为离线」**的账号例外：
     * 它的行一律按 offline 算（行上的旧 presence 不作数）。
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
            const bucket = activeOwnerExplicitlyOffline
                ? 'offline'
                : bucketOf(row);
            return BUCKET_RANK[bucket] * BUCKET_RANK_WEIGHT + ownerPriority;
        }
        const row = secondaryRosters[ownerUserId]?.rowsById[friendId];
        if (!row) {
            return null;
        }
        const bucket = bucketOfView(
            presenceViewOf(
                row,
                isOwnerOnline(ownerUserId),
                null,
                isOwnerExplicitlyOffline(ownerUserId)
            )
        );
        return BUCKET_RANK[bucket] * BUCKET_RANK_WEIGHT + ownerPriority;
    };

    const mergedFriendsById: FriendRosterById = {};
    const secondaryRows: FriendRecord[] = [];
    const activeKept = new Set<string>();

    /**
     * 活跃账号显示行「自己没起点」时可借用的起点（来自其它在线账号的行）。
     *
     * 只在选中行是在线档（online / pendingOffline）且它自己的 `onlineSinceMs`
     * 未知时才去聚合；其余情况返回 null（调用方原引用透传）。跨账号挑起点时
     * **确切起点优先于下界起点**，同一类里取最新的那个。
     */
    const borrowOnlineStartFor = (
        friendId: string,
        owners: readonly string[]
    ): OnlineStart | null => {
        const presence = friendsById[friendId]?.$presence;
        if (
            activeOwnerExplicitlyOffline ||
            (presence?.kind !== 'online' &&
                presence?.kind !== 'pendingOffline') ||
            readOnlineSinceMs(presence.onlineSinceMs) !== null
        ) {
            return null;
        }
        return aggregateRowActivity(
            friendId,
            owners,
            activeUserId,
            activeOwnerExplicitlyOffline,
            friendsById,
            secondaryRosters,
            isOwnerExplicitlyOffline
        ).onlineStart;
    };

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
            // 活跃账号未被显式关掉：原引用透传（不克隆、不改写）。被显式「设为
            // 离线」：降级成离线行。
            const activeRow = friendsById[friendId];
            if (activeOwnerExplicitlyOffline) {
                mergedFriendsById[friendId] = {
                    ...activeRow,
                    $presence: { kind: 'offline', sinceMs: null }
                };
            } else {
                // 选中行自己没有起点时退而借用其它在线账号行的起点（连同它的下界
                // 标记）；都没有就原引用透传（行为与今天完全一致）。
                const borrowedStart = borrowOnlineStartFor(friendId, owners);
                mergedFriendsById[friendId] = borrowedStart
                    ? withBorrowedOnlineStart(activeRow, borrowedStart)
                    : activeRow;
            }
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
                activeOwnerExplicitlyOffline,
                friendsById,
                secondaryRosters,
                isOwnerExplicitlyOffline
            ),
            isOwnerExplicitlyOffline(displayOwner)
        );
        mergedFriendsById[friendId] = synthesized;
        secondaryRows.push(synthesized);
    }
    secondaryRows.sort(compareSecondaryRows);

    // 活跃账号的行沿用它自己名册的桶顺序（已按好友编号 / 名字排好），
    // 副账号行按显示名追加在各自桶的后面。
    // 活跃账号被显式「设为离线」时它的行全部归离线桶（顺序仍按名册既有排序）。
    const mergedOnlineIds = activeOwnerExplicitlyOffline
        ? []
        : filterIds(onlineIds, activeKept);
    const mergedActiveIds = activeOwnerExplicitlyOffline
        ? []
        : filterIds(activeIds, activeKept);
    const mergedOfflineIds = activeOwnerExplicitlyOffline
        ? filterIds(orderedFriendIds, activeKept)
        : filterIds(offlineIds, activeKept);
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
 * 聚焦某个副账号：整份名册按真实 presence 分桶。
 *
 * 账号被显式「设为离线」时整份名册一律离线（行上的旧 presence 不作数，见
 * {@link presenceViewOf}）；其余账号保持原行为（行上有 presence 照旧显示，
 * 没有在场数据的行按 owner 是否在线归「活跃中 / 离线」）。
 */
function buildFocusedRoster(
    slice: SecondaryRosterSlice,
    ownerOnline: boolean,
    ownerExplicitlyOffline = false
): MergedFriendRoster {
    const friendsById: FriendRosterById = {};
    const onlineIds: string[] = [];
    const activeIds: string[] = [];
    const offlineIds: string[] = [];
    const rows = Object.values(slice.rowsById ?? {})
        .map((row) =>
            createSecondaryFriendRow(
                row,
                ownerOnline,
                undefined,
                ownerExplicitlyOffline
            )
        )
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
 *
 * 注意：它只管「没有在场数据」的行归哪一桶；**行上已有 presence 时不参与**
 * （旧 presence 是否还作数由 {@link createOwnerExplicitlyOfflineResolver} 判）。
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
 * 账号的实时开关是否被**显式关掉**（`enabledByUserId[owner] === false`）。
 *
 * 只有这一种账号的行会一律降级为离线：用户点了「设为离线」，通道已经停了，
 * 行上的 presence 是停通道前最后一次补丁的旧值。
 *
 * 显式 true、**未知（undefined：没读过开关 / 读失败）**、温备 / idle（不是
 * realtime 但也没被关掉）一律为 false —— 它们的行保持原行为，行上有 presence
 * 就照旧显示。
 */
export function createOwnerExplicitlyOfflineResolver(
    realtimeEnabledByUserId: Record<string, boolean>
): (ownerUserId: string) => boolean {
    return (ownerUserId: string): boolean =>
        realtimeEnabledByUserId[ownerUserId] === false;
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

    const isOwnerExplicitlyOffline = useMemo(
        () => createOwnerExplicitlyOfflineResolver(realtimeEnabledByUserId),
        [realtimeEnabledByUserId]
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
                isOwnerExplicitlyOffline,
                focusedUserId
            }),
        [
            accountOrder,
            activeIds,
            activeUserId,
            focusedUserId,
            friendsById,
            isOwnerExplicitlyOffline,
            isOwnerOnline,
            offlineIds,
            onlineIds,
            orderedFriendIds,
            secondaryRosters
        ]
    );
}
