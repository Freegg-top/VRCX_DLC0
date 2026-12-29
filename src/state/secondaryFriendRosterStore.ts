import { create } from 'zustand';

import { presenceSection, type PresenceEntry } from '@/domain/friends/presence';
import { isRecord } from '@/shared/utils/record';

/**
 * 副账号（非活跃会话账号）的实时好友名册。
 *
 * 活跃账号的名册仍在 friendRosterStore（富字段 + presence 修订号），这里只存
 * 「副账号 → 好友行」的最小切片：多账号并行在线后，每个在线账号各有一条 WS 通道，
 * 它们的 friend 投影都要落地到 UI，而不能像以前那样被门卫丢弃。
 *
 * 与主名册的三点刻意差异：
 * 1. presence 只有三档（online / active / offline）+ 位置，够合流视图分桶与显示即可；
 * 2. generation 按 owner 分桶 —— 副通道的 generation 与主通道不同源，
 *    不能拿主通道的 transport generation 校验，只能各自记「见过的最大值」；
 * 3. 水合行（来自落库名册快照）可能完全没有在场数据 → presence 为 null，
 *    合流时按离线归桶，但仍显示「上一次的记录」（名字 / 头像），不合成恒离线行。
 *
 * 档案字段（签名 / 装扮 / 横幅 / 徽章）放在行的 `profile` 组里：合流视图的行内
 * 小字、头像框 / 铭牌与资料卡的初始值都吃它，缺字段时按缺省展示，不合成假值。
 */

export type SecondaryPresenceKind = 'online' | 'active' | 'offline';

/** 副账号好友的在场信息（null = 还没有任何在场数据）。 */
export type SecondaryFriendPresence = {
    kind: SecondaryPresenceKind;
    location?: string | null;
    updatedAt?: string | null;
    /**
     * 当前这次在线的起点（epoch 毫秒），来自实时补丁 `presence.view.onlineSinceMs`。
     *
     * 只在 online 档（补丁的 online / pendingOffline）写入；未知 / 非在线一律
     * **不写这个键** —— 缺失 = 未知，消费侧据此回退到最后活跃时间，绝不能当 0。
     * 与水合来源的 {@link SecondaryFriendRow.hydratedOnlineSinceMs} 分开存：
     * 补丁优先、水合兜底，两个来源在行上始终可区分。
     */
    onlineSinceMs?: number;
    /**
     * `onlineSinceMs` 只是**下界**（只知道「现在在线」，起点是第一次看到他在线
     * 的时刻）时为 true；起点确切 / 未知时**不写这个键**。
     *
     * 与补丁来源的 `presence.view.onlineSinceLowerBound` 同义：水合来源的
     * `hydratedOnlineSinceMs` 是库里的确切起点，永远不带这个标记。
     */
    onlineSinceLowerBound?: boolean;
};

export type SecondaryFriendRow = {
    userId: string;
    displayName: string;
    avatarUrl?: string | null;
    presence: SecondaryFriendPresence | null;
    /** 档案字段组；载荷一个字段都没带时整体缺省（不给空对象，行比较更省）。 */
    profile?: SecondaryFriendProfile;
    /**
     * 水合行 `AccountFriendEntry.onlineSinceMs`（epoch 毫秒）。
     *
     * 后端只在该账号当前仍是在场档（`state` 为 `online` / `active`）且记录到的
     * 最近一条在场事件就是 `Online` 时给出；最新事件是 `Offline` / 没有历史事件
     * 时为 null —— 缺失 = 未知（不要当成 0）。
     *
     * 实时 presence 存在时也保留：消费侧按「补丁 `presence.onlineSinceMs` 优先、
     * 这里兜底」取值。
     */
    hydratedOnlineSinceMs?: number;
    /** 补丁 record 的 `last_activity`（REST 行自带；缺失 / 空串一律不写键）。 */
    lastActivity?: string | number;
    /** 补丁 record 的 `last_login`（同上）。 */
    lastLogin?: string | number;
    /**
     * 水合行 `lastSeenAt`（该账号最近一条在场变化时间，≈ `last_activity`）。
     *
     * 刻意**不**折进 `presence.updatedAt`：补丁的 `updatedAt` 是接收时间，
     * 两者混在一个字段里消费侧就分不出「上次活跃」和「刚收到」。
     */
    lastSeenAt?: string;
    /**
     * 水合行 `AccountFriendEntry.friendNumber`（好友序号；0 / 缺失 = 无序号）。
     *
     * 只在落库名册水合时补缺：实时补丁不带序号，内存里已有的值不被覆盖。
     */
    friendNumber?: number;
};

/**
 * 副账号好友行的档案字段组 —— FriendRecord 档案子集（`domain/friends/types`），
 * 字段存在才写入，缺失一律留空：
 * - 行内小字读 `statusDescription`（签名）；
 * - 行头像框 / 铭牌与资料卡装扮读 `iconFrame` / `nameplateEffect` / `profileEffect`；
 * - 资料卡横幅 / 徽章读 `bannerUrl` / `bannerType` / `bannerColor` / `badges`；
 * - 信任等级读 `trustLevel`（第二通道 / 落库名册只带等级字符串，没有 `$trustClass`，
 *   着色按等级名兜底）；载荷里的派生键 `$trustLevel` 同样收成这个字段。补丁带到的
 *   `tags` 一并保留（合成行据此现算等级）。
 *
 * 只声明本任务需要的子集：多带字段会让水合行凭空长出活跃账号才有的语义。
 */
export type SecondaryFriendProfile = {
    status?: string;
    statusDescription?: string;
    iconFrame?: string;
    nameplateEffect?: string;
    profileEffect?: string;
    bannerUrl?: string;
    bannerType?: string;
    bannerColor?: string;
    iconUrl?: string;
    trustLevel?: string;
    badges?: unknown[];
    tags?: string[];
    ageVerified?: boolean;
    allowAvatarCopying?: boolean;
};

/** 档案字符串字段（读取顺序与合成行铺字段时一致，便于逐字段比较）。 */
export const SECONDARY_PROFILE_STRING_FIELDS = [
    'status',
    'statusDescription',
    'iconFrame',
    'nameplateEffect',
    'profileEffect',
    'bannerUrl',
    'bannerType',
    'bannerColor',
    'iconUrl',
    'trustLevel'
] as const;

/** 档案布尔字段：`false` 是有效值，只有「不是布尔」才算缺失。 */
export const SECONDARY_PROFILE_BOOLEAN_FIELDS = [
    'ageVerified',
    'allowAvatarCopying'
] as const;

export type SecondaryRosterSlice = {
    rowsById: Record<string, SecondaryFriendRow>;
    /** 该账号通道自身见过的最大 generation（回退的旧批次整批丢弃）。 */
    lastGeneration: number;
    /** 行内容版本号：只有行真的变了才 +1。 */
    revision: number;
};

/** 实时补丁（与 Rust `FriendProjectionPatch` 兼容，字段全部按「可能缺失」读取）。 */
export type SecondaryFriendPatch = {
    userId?: string | null;
    record?: unknown;
    presence?: PresenceEntry | null;
};

/**
 * 水合行（`app__account_friend_rosters` 的 friends）。
 *
 * `state` / `location` / `lastSeenAt` 是后端并行改造后才会带出的在场字段，
 * bindings 重生成前类型里还没有 —— 这里声明成可选，读取时安全访问。
 *
 * 档案字段组（签名 / 装扮 / 横幅 / 徽章）同理：后端给 `AccountFriendEntry`
 * 补齐后才会出现在载荷里，这里按「字段存在则用」声明，bindings 重生成后
 * 与 `AccountFriendEntry` 逐字段核对即可（类型层面不会互相冲突：全可选）。
 *
 * `trustLevel` 对应后端 `AccountFriendEntry.trustLevel`（等级字符串，如
 * `Trusted User`）；`tags` 只有补丁 / 载荷真带时才读，没有就是没有。
 */
export type SecondaryRosterHydrationEntry = {
    userId?: string | null;
    displayName?: string | null;
    avatarUrl?: string | null;
    state?: string | null;
    location?: string | null;
    lastSeenAt?: string | null;
    /**
     * 当前这次在线的起点（epoch 毫秒，`AccountFriendEntry.onlineSinceMs`）。
     * null / 缺省 = 未知（最新事件是 Offline 或没有历史事件），不要当成 0。
     */
    onlineSinceMs?: number | null;
    /**
     * 好友序号（`AccountFriendEntry.friendNumber`）。库值是唯一权威：后端已改成
     * 「已有行只信库值」，实时补丁不带序号，也绝不能覆盖它。0 / 缺失 = 无序号。
     */
    friendNumber?: number | null;
    /**
     * 落库名册行**当前不带**这两个键（`AccountFriendEntry` 只有 `lastSeenAt`）：
     * 声明成可选只是为了水合能按「补丁优先、水合只补缺」兜底 —— 后端哪天补上
     * 就能直接生效，今天读到的一律是 undefined。
     */
    last_activity?: string | number | null;
    last_login?: string | number | null;
    status?: string | null;
    statusDescription?: string | null;
    iconFrame?: string | null;
    nameplateEffect?: string | null;
    profileEffect?: string | null;
    bannerUrl?: string | null;
    bannerType?: string | null;
    bannerColor?: string | null;
    iconUrl?: string | null;
    trustLevel?: string | null;
    badges?: readonly unknown[] | null;
    tags?: readonly unknown[] | null;
    ageVerified?: boolean | null;
    allowAvatarCopying?: boolean | null;
};

export type SecondaryRosterHydrationOwner = {
    ownerUserId?: string | null;
    friends?: readonly SecondaryRosterHydrationEntry[] | null;
};

type SecondaryFriendRosterState = {
    rostersByOwner: Record<string, SecondaryRosterSlice>;
    /** 从落库名册快照灌入（排除活跃账号：它的实时名册在 friendRosterStore）。 */
    hydrateRosters(
        rosters: readonly SecondaryRosterHydrationOwner[] | null | undefined,
        options?: { excludeOwnerUserId?: string | null }
    ): void;
    /** 应用某个副账号通道的实时补丁；generation 回退（更小）时整批丢弃。 */
    applyPatches(
        ownerUserId: string,
        patches: readonly SecondaryFriendPatch[] | null | undefined,
        generation: number
    ): void;
    removeFriends(
        ownerUserId: string,
        userIds: readonly string[] | null | undefined
    ): void;
    /** 账号被移除 / 凭据删除后清掉对应切片。 */
    clearOwner(ownerUserId: string): void;
    /** 只保留给定账号的切片（注册表重载时用，顺带清掉已移除账号）。 */
    pruneOwners(keepOwnerUserIds: Iterable<string>): void;
    resetSecondaryRosters(): void;
};

const EMPTY_ROSTERS: Record<string, SecondaryRosterSlice> = {};

function normalizeId(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

function normalizeOptionalString(value: unknown): string | null {
    const normalized = normalizeId(value);
    return normalized || null;
}

function normalizePresenceKind(value: unknown): SecondaryPresenceKind | null {
    if (typeof value !== 'string') {
        return null;
    }
    switch (value.trim().toLowerCase()) {
        case 'online':
            return 'online';
        case 'active':
            return 'active';
        case 'offline':
            return 'offline';
        default:
            return null;
    }
}

/**
 * 在线起点（epoch 毫秒）：只有有限正数才算「已知」。
 *
 * null / 缺省 / 非数字 / 非正数一律按未知返回 undefined —— 消费侧据此回退到
 * 最后活跃时间。后端从不给 0，这里也不合成 0。
 */
function normalizeOnlineSinceMs(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) && value > 0
        ? value
        : undefined;
}

/**
 * 好友序号（`AccountFriendEntry.friendNumber`）：只有有限正整数才算「有号」。
 *
 * 0 / 缺失 / 非数字一律按「无序号」返回 undefined —— 消费侧据此退回 0，
 * 不会把无序号的好友钉进排序里。
 */
function normalizeFriendNumber(value: unknown): number | undefined {
    return typeof value === 'number' &&
        Number.isFinite(value) &&
        value > 0 &&
        Number.isInteger(value)
        ? value
        : undefined;
}

/**
 * 活动时间戳（`last_activity` / `last_login`）：非空字符串 / 有限数字保留，
 * 空串与 null 一律按缺失（后端缺失时不写空串，这里也不合成）。
 */
function normalizeActivityValue(value: unknown): string | number | undefined {
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : undefined;
    }
    if (typeof value === 'string') {
        return value.trim() || undefined;
    }
    return undefined;
}

/** 实时 presence → 精简在场：桶取 presenceSection，位置取实例 tag。 */
function presenceFromEntry(entry: PresenceEntry): SecondaryFriendPresence {
    const view = entry.view;
    const kind = presenceSection(view);
    // 只有 online / pendingOffline 带 place；其余档位没有位置可言。
    const location =
        view.kind === 'online' || view.kind === 'pendingOffline'
            ? normalizeOptionalString(view.place?.location?.tag)
            : null;
    const presence: SecondaryFriendPresence = {
        kind,
        location,
        updatedAt: new Date().toISOString()
    };
    // 在线起点只有在线档才有；未知就**不写这个键**（缺失 = 未知，不是 0）。
    const onlineSinceMs =
        view.kind === 'online' || view.kind === 'pendingOffline'
            ? normalizeOnlineSinceMs(view.onlineSinceMs)
            : undefined;
    if (onlineSinceMs !== undefined) {
        presence.onlineSinceMs = onlineSinceMs;
        // 起点只是下界时必须带上标记：消费侧据此显示「至少在线 X」。
        if (
            (view.kind === 'online' || view.kind === 'pendingOffline') &&
            view.onlineSinceLowerBound === true
        ) {
            presence.onlineSinceLowerBound = true;
        }
    }
    return presence;
}

/** 落库行 → 在场：只有带 state 字段时才算有在场数据。 */
function presenceFromHydration(
    entry: SecondaryRosterHydrationEntry
): SecondaryFriendPresence | null {
    const kind = normalizePresenceKind(entry.state);
    if (!kind) {
        return null;
    }
    return {
        kind,
        location: normalizeOptionalString(entry.location),
        updatedAt: normalizeOptionalString(entry.lastSeenAt)
    };
}

function isSamePresence(
    left: SecondaryFriendPresence | null,
    right: SecondaryFriendPresence | null
): boolean {
    if (left === right) {
        return true;
    }
    if (!left || !right) {
        return false;
    }
    return (
        left.kind === right.kind &&
        (left.location ?? null) === (right.location ?? null) &&
        (left.updatedAt ?? null) === (right.updatedAt ?? null) &&
        // 起点变了必须算「行变了」，否则补丁只改起点时行会被判没变而丢更新。
        (left.onlineSinceMs ?? null) === (right.onlineSinceMs ?? null) &&
        // 同理：只改「起点是下界」标记（确切 ↔ 下界）也是一次真实变化。
        (left.onlineSinceLowerBound ?? false) ===
            (right.onlineSinceLowerBound ?? false)
    );
}

/**
 * 读等级字符串。
 *
 * 两种写法都要认：水合行（后端 `AccountFriendEntry`）用 `trustLevel`；第二通道的
 * 基线 / 补丁 record 用派生键 `$trustLevel`（Rust `derived_keys::TRUST_LEVEL`）。
 * 派生键非空时优先 —— 它是后端按 tags 折算过的权威值。
 */
function readTrustLevel(source: Record<string, unknown>): string | null {
    const derived = source.$trustLevel;
    if (typeof derived === 'string' && derived.trim()) {
        return derived;
    }
    return typeof source.trustLevel === 'string' ? source.trustLevel : null;
}

/**
 * 从载荷（水合行 / 实时补丁 record）里读档案字段组。
 *
 * 「字段存在则用」：只有类型对得上的值才写入 —— 字符串原样保留（空串是「好友
 * 清空了签名」的有效值），布尔保留 `false`，数组按引用拷贝一份（不把整份载荷
 * 挂在行上）。null / 类型不符一律当缺失，避免把后端「没记录」误当成「清空」。
 */
function readProfileFields(
    source: unknown
): SecondaryFriendProfile | undefined {
    if (!isRecord(source)) {
        return undefined;
    }
    let profile: SecondaryFriendProfile | undefined;
    for (const field of SECONDARY_PROFILE_STRING_FIELDS) {
        const value = source[field];
        if (typeof value === 'string') {
            profile ??= {};
            profile[field] = value;
        }
    }
    // 等级统一收成 `trustLevel`（派生键 `$trustLevel` 优先），消费方只认这一个名字。
    const trustLevel = readTrustLevel(source);
    if (trustLevel !== null) {
        profile ??= {};
        profile.trustLevel = trustLevel;
    }
    for (const field of SECONDARY_PROFILE_BOOLEAN_FIELDS) {
        const value = source[field];
        if (typeof value === 'boolean') {
            profile ??= {};
            profile[field] = value;
        }
    }
    if (Array.isArray(source.badges)) {
        profile ??= {};
        profile.badges = [...source.badges];
    }
    if (Array.isArray(source.tags)) {
        // 标签只留字符串项：等级 / 管理员 / 捣乱者判定都按字符串标签查。
        const tags = source.tags.filter(
            (entry): entry is string => typeof entry === 'string'
        );
        profile ??= {};
        profile.tags = tags;
    }
    return profile;
}

function isSameProfileArray(
    left: readonly unknown[] | undefined,
    right: readonly unknown[] | undefined
): boolean {
    if (left === right) {
        return true;
    }
    if (!left || !right || left.length !== right.length) {
        return false;
    }
    // 徽章 / 标签是每次载荷都换引用的数组：内容相同就不能算「行变了」，否则每条
    // 补丁都会让合流名册的 revision +1（整列表重渲染）。
    return JSON.stringify(left) === JSON.stringify(right);
}

function isSameProfile(
    left: SecondaryFriendProfile | undefined,
    right: SecondaryFriendProfile | undefined
): boolean {
    if (left === right) {
        return true;
    }
    if (!left || !right) {
        return false;
    }
    for (const field of SECONDARY_PROFILE_STRING_FIELDS) {
        if (left[field] !== right[field]) {
            return false;
        }
    }
    for (const field of SECONDARY_PROFILE_BOOLEAN_FIELDS) {
        if (left[field] !== right[field]) {
            return false;
        }
    }
    return (
        isSameProfileArray(left.badges, right.badges) &&
        isSameProfileArray(left.tags, right.tags)
    );
}

/**
 * 合并档案字段组。
 *
 * `incomingWins` 决定谁优先：实时补丁（更准）压过落库快照，反之水合只补
 * 内存里没有的字段 —— 落库快照可能比第二通道的实时投影旧，不能反向覆盖。
 * 内容没变时返回旧引用，行比较因此不会因为等价载荷而判「变了」。
 */
function mergeProfile(
    existing: SecondaryFriendProfile | undefined,
    incoming: SecondaryFriendProfile | undefined,
    incomingWins: boolean
): SecondaryFriendProfile | undefined {
    if (!incoming) {
        return existing;
    }
    if (!existing) {
        return incoming;
    }
    const merged: SecondaryFriendProfile = {};
    for (const field of SECONDARY_PROFILE_STRING_FIELDS) {
        const value = incomingWins
            ? (incoming[field] ?? existing[field])
            : (existing[field] ?? incoming[field]);
        if (value !== undefined) {
            merged[field] = value;
        }
    }
    for (const field of SECONDARY_PROFILE_BOOLEAN_FIELDS) {
        const value = incomingWins
            ? (incoming[field] ?? existing[field])
            : (existing[field] ?? incoming[field]);
        if (value !== undefined) {
            merged[field] = value;
        }
    }
    const badges = incomingWins
        ? (incoming.badges ?? existing.badges)
        : (existing.badges ?? incoming.badges);
    if (badges) {
        merged.badges = badges;
    }
    const tags = incomingWins
        ? (incoming.tags ?? existing.tags)
        : (existing.tags ?? incoming.tags);
    if (tags) {
        merged.tags = tags;
    }
    return isSameProfile(existing, merged) ? existing : merged;
}

function isSameRow(
    left: SecondaryFriendRow | undefined,
    right: SecondaryFriendRow
): boolean {
    return Boolean(
        left &&
        left.displayName === right.displayName &&
        (left.avatarUrl ?? null) === (right.avatarUrl ?? null) &&
        isSamePresence(left.presence, right.presence) &&
        isSameProfile(left.profile, right.profile) &&
        // 新字段同样参与「行变了没有」的判定：只有它们变了也要 +1，
        // 否则补丁 / 水合带来的起点与活动时间会被判成没变而丢更新。
        (left.hydratedOnlineSinceMs ?? null) ===
            (right.hydratedOnlineSinceMs ?? null) &&
        (left.lastActivity ?? null) === (right.lastActivity ?? null) &&
        (left.lastLogin ?? null) === (right.lastLogin ?? null) &&
        (left.lastSeenAt ?? null) === (right.lastSeenAt ?? null) &&
        (left.friendNumber ?? null) === (right.friendNumber ?? null)
    );
}

function createSlice(
    rowsById: Record<string, SecondaryFriendRow>,
    lastGeneration: number,
    revision: number
): SecondaryRosterSlice {
    return { rowsById, lastGeneration, revision };
}

export const useSecondaryFriendRosterStore = create<SecondaryFriendRosterState>(
    (set, get) => ({
        rostersByOwner: EMPTY_ROSTERS,
        hydrateRosters(rosters, { excludeOwnerUserId = null } = {}) {
            if (!Array.isArray(rosters)) {
                return;
            }
            const excluded = normalizeId(excludeOwnerUserId);
            const current = get().rostersByOwner;
            let nextRosters: Record<string, SecondaryRosterSlice> | null = null;

            for (const roster of rosters) {
                const ownerUserId = normalizeId(roster?.ownerUserId);
                if (!ownerUserId || ownerUserId === excluded) {
                    continue;
                }
                const entries = Array.isArray(roster?.friends)
                    ? roster.friends
                    : [];
                const slice = current[ownerUserId];
                // 水合只补基础字段：已经在内存里的实时 presence 更准，不能被
                // 落库快照（可能没有在场字段）覆盖掉。
                const rowsById: Record<string, SecondaryFriendRow> = {
                    ...slice?.rowsById
                };
                let changed = !slice;
                for (const entry of entries) {
                    const userId = normalizeId(entry?.userId);
                    if (!userId) {
                        continue;
                    }
                    const existing = rowsById[userId];
                    const nextRow: SecondaryFriendRow = {
                        userId,
                        displayName:
                            normalizeId(entry?.displayName) ||
                            existing?.displayName ||
                            userId,
                        avatarUrl:
                            normalizeOptionalString(entry?.avatarUrl) ??
                            existing?.avatarUrl ??
                            null,
                        presence:
                            existing?.presence ??
                            presenceFromHydration(entry ?? {}),
                        // 档案字段组同理：内存里已有的（来自实时补丁）更准，
                        // 落库快照只补缺的字段。
                        profile: mergeProfile(
                            existing?.profile,
                            readProfileFields(entry),
                            false
                        ),
                        // 水合来源的在线起点 / 最后在场时间：与实时 presence 分开存
                        // （补丁压不过它们，消费侧「补丁优先、水合兜底」），水合自己
                        // 重灌时按最新快照更新。未知一律不写键 —— 不填 0 / 空串。
                        hydratedOnlineSinceMs:
                            normalizeOnlineSinceMs(entry?.onlineSinceMs) ??
                            existing?.hydratedOnlineSinceMs,
                        lastSeenAt:
                            normalizeOptionalString(entry?.lastSeenAt) ??
                            existing?.lastSeenAt ??
                            undefined,
                        // 活动时间：补丁 record 的值优先，水合只补缺 —— 落库名册
                        // 行重灌时**绝不能**把实时值抹掉（行对象是整条重建的）。
                        lastActivity:
                            existing?.lastActivity ??
                            normalizeActivityValue(entry?.last_activity),
                        lastLogin:
                            existing?.lastLogin ??
                            normalizeActivityValue(entry?.last_login),
                        // 好友序号同理：库值权威，水合只补缺（补丁不带序号）。
                        friendNumber:
                            normalizeFriendNumber(entry?.friendNumber) ??
                            existing?.friendNumber
                    };
                    if (isSameRow(existing, nextRow)) {
                        continue;
                    }
                    rowsById[userId] = nextRow;
                    changed = true;
                }
                if (!changed) {
                    continue;
                }
                nextRosters ??= { ...current };
                nextRosters[ownerUserId] = createSlice(
                    rowsById,
                    slice?.lastGeneration ?? 0,
                    (slice?.revision ?? 0) + 1
                );
            }

            if (nextRosters) {
                set({ rostersByOwner: nextRosters });
            }
        },
        applyPatches(ownerUserId, patches, generation) {
            const normalizedOwner = normalizeId(ownerUserId);
            if (!normalizedOwner || !Array.isArray(patches)) {
                return;
            }
            set((state) => {
                const slice = state.rostersByOwner[normalizedOwner];
                const seenGeneration = slice?.lastGeneration ?? 0;
                const nextGeneration =
                    Number.isFinite(generation) && generation > 0
                        ? Math.max(seenGeneration, generation)
                        : seenGeneration;
                // 副通道 generation 只能和自己比：比已见过的更小 = 旧批次回退，丢弃。
                if (
                    Number.isFinite(generation) &&
                    generation > 0 &&
                    generation < seenGeneration
                ) {
                    return state;
                }

                let rowsById = slice?.rowsById ?? {};
                let changed = false;
                for (const patch of patches) {
                    const userId = normalizeId(patch?.userId);
                    if (!userId) {
                        continue;
                    }
                    const record = isRecord(patch?.record) ? patch.record : {};
                    const existing = rowsById[userId];
                    // 补丁里没有基础字段的未知好友：先建最小行（名字回落 id），等水合补齐。
                    const nextRow: SecondaryFriendRow = {
                        userId,
                        displayName:
                            normalizeId(record.displayName) ||
                            existing?.displayName ||
                            userId,
                        avatarUrl:
                            normalizeOptionalString(
                                record.iconUrl ??
                                    record.avatarUrl ??
                                    record.userIcon
                            ) ??
                            existing?.avatarUrl ??
                            null,
                        presence: patch?.presence
                            ? presenceFromEntry(patch.presence)
                            : (existing?.presence ?? null),
                        // 补丁 record 与活跃账号名册同源（Rust `FriendRecord`），
                        // 带到的档案字段比落库快照新，直接压过；没带的字段保留旧值。
                        profile: mergeProfile(
                            existing?.profile,
                            readProfileFields(record),
                            true
                        ),
                        // 最小 record 透出的 last_activity / last_login：带了就压过
                        // 旧值（补丁更新），没带保留旧值 —— 后端「缺失」不是「清空」。
                        lastActivity:
                            normalizeActivityValue(record.last_activity) ??
                            existing?.lastActivity,
                        lastLogin:
                            normalizeActivityValue(record.last_login) ??
                            existing?.lastLogin,
                        // 水合来源的字段补丁既不覆盖也不清空。
                        hydratedOnlineSinceMs: existing?.hydratedOnlineSinceMs,
                        lastSeenAt: existing?.lastSeenAt
                    };
                    if (isSameRow(existing, nextRow)) {
                        continue;
                    }
                    if (!changed) {
                        rowsById = { ...rowsById };
                        changed = true;
                    }
                    rowsById[userId] = nextRow;
                }

                if (!changed && nextGeneration === seenGeneration) {
                    return state;
                }
                return {
                    rostersByOwner: {
                        ...state.rostersByOwner,
                        [normalizedOwner]: createSlice(
                            rowsById,
                            nextGeneration,
                            (slice?.revision ?? 0) + (changed ? 1 : 0)
                        )
                    }
                };
            });
        },
        removeFriends(ownerUserId, userIds) {
            const normalizedOwner = normalizeId(ownerUserId);
            if (!normalizedOwner || !Array.isArray(userIds)) {
                return;
            }
            set((state) => {
                const slice = state.rostersByOwner[normalizedOwner];
                if (!slice) {
                    return state;
                }
                let rowsById = slice.rowsById;
                let changed = false;
                for (const rawUserId of userIds) {
                    const userId = normalizeId(rawUserId);
                    if (!userId || !rowsById[userId]) {
                        continue;
                    }
                    if (!changed) {
                        rowsById = { ...rowsById };
                        changed = true;
                    }
                    delete rowsById[userId];
                }
                if (!changed) {
                    return state;
                }
                return {
                    rostersByOwner: {
                        ...state.rostersByOwner,
                        [normalizedOwner]: createSlice(
                            rowsById,
                            slice.lastGeneration,
                            slice.revision + 1
                        )
                    }
                };
            });
        },
        clearOwner(ownerUserId) {
            const normalizedOwner = normalizeId(ownerUserId);
            if (!normalizedOwner) {
                return;
            }
            set((state) => {
                if (!state.rostersByOwner[normalizedOwner]) {
                    return state;
                }
                const nextRosters = { ...state.rostersByOwner };
                delete nextRosters[normalizedOwner];
                return { rostersByOwner: nextRosters };
            });
        },
        pruneOwners(keepOwnerUserIds) {
            const keep = new Set<string>();
            for (const ownerUserId of keepOwnerUserIds) {
                const normalized = normalizeId(ownerUserId);
                if (normalized) {
                    keep.add(normalized);
                }
            }
            set((state) => {
                const owners = Object.keys(state.rostersByOwner);
                if (owners.every((ownerUserId) => keep.has(ownerUserId))) {
                    return state;
                }
                const nextRosters: Record<string, SecondaryRosterSlice> = {};
                for (const ownerUserId of owners) {
                    if (keep.has(ownerUserId)) {
                        nextRosters[ownerUserId] =
                            state.rostersByOwner[ownerUserId];
                    }
                }
                return { rostersByOwner: nextRosters };
            });
        },
        resetSecondaryRosters() {
            set({ rostersByOwner: EMPTY_ROSTERS });
        }
    })
);
