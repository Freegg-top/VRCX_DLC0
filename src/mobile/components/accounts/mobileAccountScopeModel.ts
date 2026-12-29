import { presenceSection, type PresenceView } from '@/domain/friends/presence';
import {
    SECONDARY_ROSTER_ROW_FLAG,
    type FriendRecord,
    type FriendRosterById
} from '@/domain/friends/types';
import { resolveAccountScopeMode } from '@/shared/accounts/accountScopePolicy';
import type { AccountIdentity } from '@/shared/accounts/identity';
import { isMultiAccountUiVisible } from '@/shared/accounts/multiAccountMode';
import { parseLocation } from '@/shared/utils/location';
import type { SecondaryFriendRow } from '@/state/secondaryFriendRosterStore';

import type { AccountFriendEntry } from '../../bindings';

/**
 * 移动端账号范围（聚合 / 聚焦）的纯逻辑。
 *
 * 口径与桌面同源，**不自创语义**：
 * - 三态判定走 `shared/accounts/accountScopePolicy`（single / focused / aggregate）；
 * - 多账号 UI 是否可见走 `shared/accounts/multiAccountMode`（总开关开 + 账号数 ≥ 2）；
 * - 合流名册的选行 / 分桶规则照桌面 `useMergedFriendRoster`：
 *   同一好友被多账号共有时只出一行，按 presence 档位决胜（online / active 压过
 *   offline），同档位内活跃账号优先、其余按账号顺序；
 *   聚焦非活跃账号只看它自己的切片，切片缺失给**空名册**（绝不回退合流）。
 *
 * 手机端与桌面唯一的有意差异：副账号名册来自 `app__account_friend_rosters`
 * 的落库快照（`state` / `location` 是「最后已知」而非实时在场），
 * 手机端没有订阅第二通道的实时好友投影，因此副账号行显示的是最后已知状态。
 */

/** 账号范围三态（与桌面 `AccountScopeMode` 同名同义）。 */
export type MobileAccountScopeMode = 'single' | 'focused' | 'aggregate';

/** 归一化 userId：非字符串 / 空白一律视为空。 */
export function normalizeScopeUserId(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

/** 原始事实 → 三态（聚合 / 聚焦 / 单账号）。 */
export function resolveMobileAccountScopeMode({
    multiAccountEnabled,
    accountCount,
    focusedUserId
}: {
    multiAccountEnabled: boolean;
    accountCount: number;
    focusedUserId: string | null | undefined;
}): MobileAccountScopeMode {
    return resolveAccountScopeMode({
        multiAccountUi: isMultiAccountUiVisible(
            multiAccountEnabled,
            accountCount
        ),
        focusedUserId
    });
}

/**
 * 聚焦账号是否就是当前会话账号。
 *
 * 聚焦活跃账号自己时走主会话原路径（不切身份），与桌面 `actingIdentityService`
 * 的收敛规则一致。
 */
export function isFocusedActiveAccount({
    focusedUserId,
    activeUserId
}: {
    focusedUserId: string | null | undefined;
    activeUserId: string | null | undefined;
}): boolean {
    const focused = normalizeScopeUserId(focusedUserId);
    return Boolean(focused) && focused === normalizeScopeUserId(activeUserId);
}

/** 行自带账号身份的动作该以谁的身份执行。 */
export type MobileRowActionIdentity =
    | { ok: true; actingUserId: string | undefined }
    | { ok: false; reason: 'missing-owner' };

/**
 * 行上自带账号身份的动作（如某行通知的接受 / 某行好友的邀请）以谁的身份执行。
 *
 * 用户铁律：**行自带账号身份的动作按行执行，owner 缺失即拒绝**。
 * - `single`：不切身份（`actingUserId` 缺省 = 活跃会话，不传字段）；
 * - `focused`：以聚焦账号身份执行；聚焦的就是活跃账号时同样不传字段；
 * - `aggregate`：聚合态没有「以哪个账号执行」的默认答案 —— 只认行上的 owner，
 *   owner 缺失就拒绝（不给假按钮，也不悄悄落到内部会话账号上）。
 */
export function resolveMobileRowActionIdentity({
    mode,
    focusedUserId,
    activeUserId,
    rowOwnerUserId
}: {
    mode: MobileAccountScopeMode;
    focusedUserId: string | null | undefined;
    activeUserId: string | null | undefined;
    rowOwnerUserId: string | null | undefined;
}): MobileRowActionIdentity {
    const active = normalizeScopeUserId(activeUserId);
    if (mode === 'single') {
        return { ok: true, actingUserId: undefined };
    }
    if (mode === 'focused') {
        const focused = normalizeScopeUserId(focusedUserId);
        return {
            ok: true,
            actingUserId: focused && focused !== active ? focused : undefined
        };
    }
    const owner = normalizeScopeUserId(rowOwnerUserId);
    if (!owner) {
        return { ok: false, reason: 'missing-owner' };
    }
    return { ok: true, actingUserId: owner === active ? undefined : owner };
}

/** 某账号的名册切片（`app__account_friend_rosters` 的行按 userId 建索引）。 */
export type MobileAccountRosterSlice = {
    rowsById: Record<string, AccountFriendEntry>;
};

const EMPTY_IDENTITIES: readonly AccountIdentity[] = [];

/**
 * 归属账号 id 列表 → 账号标识（按账号显示顺序保序、去重）。
 *
 * 合流态行尾标识的数据源：owners 来自合并名册本身（与实际渲染的行同源）。
 * 聚焦态 / 单账号不显示标识（当前只看一个账号，标识没有意义）。
 */
export function resolveOwnerIdentities({
    owners,
    order,
    identitiesById
}: {
    owners: readonly string[] | null | undefined;
    order: readonly string[];
    identitiesById: Record<string, AccountIdentity>;
}): readonly AccountIdentity[] {
    if (!owners || owners.length === 0) {
        return EMPTY_IDENTITIES;
    }
    const identities: AccountIdentity[] = [];
    for (const userId of order) {
        const identity = identitiesById[userId];
        if (identity && owners.includes(userId)) {
            identities.push(identity);
        }
    }
    return identities.length ? identities : EMPTY_IDENTITIES;
}

/** 合并名册的数据视角（决定消费方该用谁的名册载入状态）。 */
export type MobileMergedRosterScope = 'active' | 'merged' | 'focused';

export type MobileMergedRoster = {
    friendsById: FriendRosterById;
    onlineIds: string[];
    activeIds: string[];
    offlineIds: string[];
    orderedFriendIds: string[];
    /**
     * friendId → 归属账号 userId 列表（按账号显示顺序）。
     * 仅合流态给出；其余路径为 null（行上的账号标识没有意义）。
     */
    ownersByFriendId: Record<string, readonly string[]> | null;
    /** 合流态：多账号且未聚焦。 */
    isMerged: boolean;
    scope: MobileMergedRosterScope;
};

export type BuildMobileMergedRosterInput = {
    /** 活跃账号 id（名册归属者）；未登录 / 名册未载入时为 null。 */
    activeUserId: string | null;
    friendsById: FriendRosterById;
    onlineIds: readonly string[];
    activeIds: readonly string[];
    offlineIds: readonly string[];
    orderedFriendIds: readonly string[];
    /** 账号显示顺序（决定账号标识与合并的遍历顺序）。 */
    accountOrder: readonly string[];
    /** 各账号的名册切片（活跃账号的内存名册不在其中）。 */
    rostersByOwner: Record<string, MobileAccountRosterSlice>;
    /**
     * 各副账号的**实时**名册行（`state/secondaryFriendRosterStore`，第二通道的
     * `realtimeFriendProjection` 补丁）。有实时行时压过落库行的「最后已知状态」。
     */
    liveRowsByOwner?: Record<
        string,
        { rowsById: Record<string, SecondaryFriendRow> }
    >;
    /** 账号是否在线（决定「没有在场数据」的行归哪一桶）。 */
    isOwnerOnline(ownerUserId: string): boolean;
    /** 账号的实时开关是否被**显式关掉**（它的行一律降级为离线）。 */
    isOwnerExplicitlyOffline(ownerUserId: string): boolean;
    /** 聚焦账号；null 为合流。 */
    focusedUserId: string | null;
};

const EMPTY_OWNERS: readonly string[] = [];
const EMPTY_ROSTER_SLICE: MobileAccountRosterSlice = { rowsById: {} };

/**
 * 第二通道实时行 → 落库行的字段形状（在场 / 档案以实时为准，缺项回退落库行）。
 *
 * 后端契约写得很清楚：落库行的 `state` / `location` 是**历史回放**，
 * 「在线账号的实时在场仍以实时投影为准」。手机端已经订阅了
 * `realtimeFriendProjection`（带 `ownerUserId` 的副通道补丁会落到
 * `secondaryFriendRosterStore`），这里把实时行叠到落库行上，避免在线副号的
 * 好友一直显示旧状态。
 */
export function liveRowToAccountEntry(
    row: SecondaryFriendRow,
    base?: AccountFriendEntry
): AccountFriendEntry {
    const presence = row.presence;
    const kind = presence?.kind;
    const state =
        kind === 'online' || kind === 'active' || kind === 'offline'
            ? kind
            : (base?.state ?? null);
    const profile = row.profile;
    return {
        userId: row.userId,
        displayName: row.displayName || base?.displayName || row.userId,
        avatarUrl: row.avatarUrl ?? base?.avatarUrl ?? '',
        friendNumber: base?.friendNumber ?? 0,
        state,
        location:
            presence && presence.kind !== 'offline'
                ? (presence.location ?? base?.location ?? null)
                : (base?.location ?? null),
        onlineSinceMs:
            presence?.onlineSinceMs ??
            row.hydratedOnlineSinceMs ??
            base?.onlineSinceMs ??
            null,
        lastSeenAt: row.lastSeenAt ?? base?.lastSeenAt ?? null,
        status: profile?.status ?? base?.status ?? null,
        statusDescription:
            profile?.statusDescription ?? base?.statusDescription ?? null,
        trustLevel: profile?.trustLevel ?? base?.trustLevel ?? null,
        iconFrame: profile?.iconFrame ?? base?.iconFrame ?? null,
        nameplateEffect:
            profile?.nameplateEffect ?? base?.nameplateEffect ?? null,
        profileEffect: profile?.profileEffect ?? base?.profileEffect ?? null,
        bannerUrl: profile?.bannerUrl ?? base?.bannerUrl ?? null,
        bannerType: profile?.bannerType ?? base?.bannerType ?? null,
        bannerColor: profile?.bannerColor ?? base?.bannerColor ?? null,
        iconUrl: profile?.iconUrl ?? base?.iconUrl ?? null,
        badges: (profile?.badges ?? base?.badges ?? null) as
            | AccountFriendEntry['badges']
            | null,
        ageVerified: profile?.ageVerified ?? base?.ageVerified ?? null,
        allowAvatarCopying:
            profile?.allowAvatarCopying ?? base?.allowAvatarCopying ?? null
    };
}

/** 落库切片 + 实时行 → 实际参与合并的切片。 */
function withLiveRows(
    slice: MobileAccountRosterSlice,
    liveRows: Record<string, SecondaryFriendRow> | undefined
): MobileAccountRosterSlice {
    if (!liveRows) {
        return slice;
    }
    let rowsById: Record<string, AccountFriendEntry> | null = null;
    for (const [friendId, row] of Object.entries(liveRows)) {
        if (!row || !normalizeScopeUserId(row.userId)) {
            continue;
        }
        rowsById ??= { ...slice.rowsById };
        rowsById[friendId] = liveRowToAccountEntry(
            row,
            slice.rowsById[friendId]
        );
    }
    return rowsById ? { rowsById } : slice;
}

/** 档位权重：保证「档位」永远压过「账号优先级」这一档。 */
const BUCKET_RANK_WEIGHT = 1000;
const BUCKET_RANK: Record<'online' | 'active' | 'offline', number> = {
    online: 0,
    active: 1,
    offline: 2
};

type RosterBucket = 'online' | 'active' | 'offline';

function bucketOfView(view: PresenceView): RosterBucket {
    return presenceSection(view);
}

/** 在线起点（epoch 毫秒）：只有有限正数才算已知；0 / 非数字一律按未知。 */
function readOnlineSinceMs(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) && value > 0
        ? value
        : null;
}

/**
 * 落库名册行 → 主名册的 PresenceView。
 *
 * 与桌面 `presenceViewOf` 同口径：
 * - 账号被显式「设为离线」→ 一律离线（行上留着的是停通道前的旧值）；
 * - 行上有最后已知在场（`state`）→ 按它自己的档位走；
 * - 没有在场历史 → 按 owner 是否在线归「活跃中 / 离线」。
 */
export function accountEntryPresenceView(
    entry: AccountFriendEntry,
    ownerOnline: boolean,
    ownerExplicitlyOffline = false
): PresenceView {
    if (ownerExplicitlyOffline) {
        return { kind: 'offline', sinceMs: null };
    }
    const state = String(entry.state ?? '')
        .trim()
        .toLowerCase();
    if (state === 'offline') {
        return { kind: 'offline', sinceMs: null };
    }
    if (state === 'online' || state === 'active') {
        const location = String(entry.location ?? '').trim();
        const parsed = location ? parseLocation(location) : null;
        if (parsed && !parsed.isOffline) {
            return {
                kind: 'online',
                place: { location: parsed, travelingTo: null },
                platform: '',
                onlineSinceMs: readOnlineSinceMs(entry.onlineSinceMs)
            };
        }
        return { kind: 'active', platform: '' };
    }
    return ownerOnline
        ? { kind: 'active', platform: '' }
        : { kind: 'offline', sinceMs: null };
}

function readText(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

/**
 * 落库名册行 → 合流列表可渲染的 FriendRecord。
 *
 * 字段存在才写，缺失一律留空：不合成「空签名」「无装扮」这类假值。
 * `SECONDARY_ROSTER_ROW_FLAG` 标出这条行来自非活跃账号的名册快照 ——
 * 消费方（资料卡）据此把行里的状态 / 签名当「初始值」而不是权威值。
 */
export function createAccountFriendRow(
    entry: AccountFriendEntry,
    ownerOnline: boolean,
    ownerExplicitlyOffline = false
): FriendRecord {
    const userId = normalizeScopeUserId(entry.userId);
    const trustLevel = readText(entry.trustLevel);
    const record: FriendRecord = {
        id: userId,
        displayName: readText(entry.displayName) || userId,
        username: '',
        last_platform: '',
        // 空数组会让信任色现算成 untrusted，压过等级兜底 —— 按「未知」给 undefined。
        tags: undefined as unknown as string[],
        iconUrl:
            readText(entry.avatarUrl) || readText(entry.iconUrl) || undefined,
        [SECONDARY_ROSTER_ROW_FLAG]: true,
        $presence: accountEntryPresenceView(
            entry,
            ownerOnline,
            ownerExplicitlyOffline
        ),
        $trustLevel: trustLevel,
        trustLevel,
        $trustClass: '',
        $friendNumber: 0,
        $trustSortNum: 0,
        $isModerator: false,
        $isTroll: false,
        $isProbableTroll: false,
        $platform: ''
    };

    const profileText: Array<
        [
            (
                | 'status'
                | 'statusDescription'
                | 'iconFrame'
                | 'nameplateEffect'
                | 'profileEffect'
                | 'bannerUrl'
                | 'bannerType'
                | 'bannerColor'
            ),
            unknown
        ]
    > = [
        ['status', entry.status],
        ['statusDescription', entry.statusDescription],
        ['iconFrame', entry.iconFrame],
        ['nameplateEffect', entry.nameplateEffect],
        ['profileEffect', entry.profileEffect],
        ['bannerUrl', entry.bannerUrl],
        ['bannerType', entry.bannerType],
        ['bannerColor', entry.bannerColor]
    ];
    for (const [key, value] of profileText) {
        const text = readText(value);
        if (text) {
            record[key] = text;
        }
    }
    if (typeof entry.ageVerified === 'boolean') {
        record.ageVerified = entry.ageVerified;
    }
    if (typeof entry.allowAvatarCopying === 'boolean') {
        record.allowAvatarCopying = entry.allowAvatarCopying;
    }
    if (Array.isArray(entry.badges) && entry.badges.length) {
        record.badges = entry.badges as unknown[];
    }
    const lastSeenAt = readText(entry.lastSeenAt);
    if (lastSeenAt) {
        record.last_activity = lastSeenAt;
    }
    return record;
}

/** 副账号行按显示名排序（保证顺序稳定）。 */
function compareRows(left: FriendRecord, right: FriendRecord): number {
    const nameComparison = String(left.displayName || '')
        .toLowerCase()
        .localeCompare(String(right.displayName || '').toLowerCase());
    if (nameComparison !== 0) {
        return nameComparison;
    }
    return left.id.localeCompare(right.id);
}

function filterIds(
    ids: readonly string[],
    kept: ReadonlySet<string>
): string[] {
    return ids.filter((id) => kept.has(id));
}

function passthroughActiveRoster(
    input: BuildMobileMergedRosterInput
): MobileMergedRoster {
    return {
        friendsById: input.friendsById,
        onlineIds: [...input.onlineIds],
        activeIds: [...input.activeIds],
        offlineIds: [...input.offlineIds],
        orderedFriendIds: [...input.orderedFriendIds],
        ownersByFriendId: null,
        isMerged: false,
        scope: 'active'
    };
}

/**
 * 聚焦某个非活跃账号：整份名册按真实 presence 分桶；切片缺失时是空名册。
 */
function buildFocusedRoster(
    slice: MobileAccountRosterSlice,
    ownerOnline: boolean,
    ownerExplicitlyOffline: boolean
): MobileMergedRoster {
    const friendsById: FriendRosterById = {};
    const onlineIds: string[] = [];
    const activeIds: string[] = [];
    const offlineIds: string[] = [];
    const rows = Object.values(slice.rowsById ?? {})
        .map((entry) =>
            createAccountFriendRow(entry, ownerOnline, ownerExplicitlyOffline)
        )
        .filter((row) => Boolean(row.id))
        .sort(compareRows);
    for (const row of rows) {
        friendsById[row.id] = row;
        const bucket = bucketOfView(row.$presence);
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
 * 合并名册：活跃账号的内存名册（富字段）+ 各账号的落库名册行。
 *
 * - 同一好友被多账号共有时只出一行：**按 presence 档位决胜**，同档位内活跃账号
 *   优先、其余按账号显示顺序；显示行取胜出 owner 的那一行。
 * - 活跃账号的行原引用透传（不克隆、不改写），副账号行合成。
 * - 聚焦非活跃账号：只看它自己的切片；切片缺失给**空名册**，绝不回退合流
 *   （回退会把别的账号的好友显示在聚焦账号名下）。
 * - 单账号 / 聚焦活跃账号：原样返回活跃账号名册。
 */
export function buildMobileMergedRoster(
    input: BuildMobileMergedRosterInput
): MobileMergedRoster {
    const activeUserId = normalizeScopeUserId(input.activeUserId);
    const focused = normalizeScopeUserId(input.focusedUserId);
    const isMultiAccount = input.accountOrder.length >= 2;

    // 零改动路径：单账号，或聚焦的正是活跃账号（它本来只看自己的名册）。
    if (!isMultiAccount || (focused && focused === activeUserId)) {
        return passthroughActiveRoster(input);
    }

    // 活跃账号不在账号顺序里（凭据尚未落库等）时补到最前，保证它的归属不丢。
    const ownerOrder =
        activeUserId && !input.accountOrder.includes(activeUserId)
            ? [activeUserId, ...input.accountOrder]
            : [...input.accountOrder];

    // 落库切片 + 第二通道实时行（按 owner 记忆，只叠一次）。
    const effectiveRosters = new Map<string, MobileAccountRosterSlice>();
    const rosterOf = (ownerUserId: string): MobileAccountRosterSlice => {
        let slice = effectiveRosters.get(ownerUserId);
        if (!slice) {
            slice = withLiveRows(
                input.rostersByOwner[ownerUserId] ?? EMPTY_ROSTER_SLICE,
                input.liveRowsByOwner?.[ownerUserId]?.rowsById
            );
            effectiveRosters.set(ownerUserId, slice);
        }
        return slice;
    };

    if (focused) {
        return buildFocusedRoster(
            rosterOf(focused),
            input.isOwnerOnline(focused),
            input.isOwnerExplicitlyOffline(focused)
        );
    }

    // friendId → 归属账号（按账号显示顺序）。
    const ownersByFriend = new Map<string, string[]>();
    for (const ownerUserId of ownerOrder) {
        const friendIds =
            ownerUserId === activeUserId
                ? Object.keys(input.friendsById)
                : Object.keys(rosterOf(ownerUserId).rowsById);
        for (const friendId of friendIds) {
            const owners = ownersByFriend.get(friendId);
            if (owners) {
                owners.push(ownerUserId);
            } else {
                ownersByFriend.set(friendId, [ownerUserId]);
            }
        }
    }

    /** 某个 owner 那一行的选行权重（越小越优先）。 */
    const rowRank = (ownerUserId: string, friendId: string): number | null => {
        const ownerPriority =
            ownerUserId === activeUserId
                ? 0
                : ownerOrder.indexOf(ownerUserId) + 1;
        if (ownerUserId === activeUserId) {
            const row = input.friendsById[friendId];
            if (!row) {
                return null;
            }
            return (
                BUCKET_RANK[bucketOfView(row.$presence)] * BUCKET_RANK_WEIGHT +
                ownerPriority
            );
        }
        const entry = rosterOf(ownerUserId).rowsById[friendId];
        if (!entry) {
            return null;
        }
        return (
            BUCKET_RANK[
                bucketOfView(
                    accountEntryPresenceView(
                        entry,
                        input.isOwnerOnline(ownerUserId),
                        input.isOwnerExplicitlyOffline(ownerUserId)
                    )
                )
            ] *
                BUCKET_RANK_WEIGHT +
            ownerPriority
        );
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
        if (displayOwner === activeUserId && input.friendsById[friendId]) {
            // 活跃账号的行：原引用透传。
            mergedFriendsById[friendId] = input.friendsById[friendId];
            activeKept.add(friendId);
            continue;
        }
        const entry = rosterOf(displayOwner).rowsById[friendId];
        if (!entry) {
            continue;
        }
        const synthesized = createAccountFriendRow(
            entry,
            input.isOwnerOnline(displayOwner),
            input.isOwnerExplicitlyOffline(displayOwner)
        );
        mergedFriendsById[friendId] = synthesized;
        secondaryRows.push(synthesized);
    }
    secondaryRows.sort(compareRows);

    // 活跃账号的行沿用它自己名册的桶顺序，副账号行按显示名追加在各自桶的后面。
    const mergedOnlineIds = filterIds(input.onlineIds, activeKept);
    const mergedActiveIds = filterIds(input.activeIds, activeKept);
    const mergedOfflineIds = filterIds(input.offlineIds, activeKept);
    for (const row of secondaryRows) {
        const bucket = bucketOfView(row.$presence);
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
