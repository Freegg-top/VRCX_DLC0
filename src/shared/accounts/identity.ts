import { getColourFromUserID } from '@/shared/utils/colour';

/**
 * 多账号身份系统（阶段①②，前端侧）。
 *
 * 这里只有纯派生逻辑：槽位、缩写、持久化载荷的清洗与解析。
 * 读写配置、会话状态等带 IO 的事情放在 services / state 层，
 * 以满足 shared 不得依赖上层模块的边界约束。
 */

/** 设计稿已验证的槽位数量：md5 → %6。 */
export const ACCOUNT_SLOT_COUNT = 6;

/** 槽位编号（1..6），与 `--account-slot-1..6` 一一对应。 */
export type AccountSlot = 1 | 2 | 3 | 4 | 5 | 6;

/** 槽位下标（0..5），内部计算用。 */
export type AccountSlotIndex = number;

/**
 * 会话三态。
 * - active：实时会话（环全彩）
 * - warm：温备（后台 worker 保持数据新鲜；syncing 时右下角同步图标慢旋）
 * - offline：离线（仅历史数据）
 */
export type AccountSessionState = 'active' | 'warm' | 'offline';

/**
 * 温备同步态，与 Rust 侧 `AccountSyncStatus` 对齐（阶段②③）。
 * - idle：凭据可用，当前没有正在进行的同步（可能从未同步过）
 * - syncing：worker 正在为该账号拉取数据
 * - stale_credentials：同步时 VRChat 返回 401，cookie 快照已失效，需重新登录
 * - realtime：该账号开启了独立实时通道，且当前 WS 连接在线（阶段③+）
 * - logged_out：按账号登出（保留凭据）：`accountRealtime_<userId>` 显式为
 *   false，温备与实时通道都跳过该账号（UI 按离线展示）
 */
export type AccountSyncStatus =
    | 'idle'
    | 'syncing'
    | 'stale_credentials'
    | 'realtime'
    | 'logged_out';

const ACCOUNT_SYNC_STATUSES: readonly AccountSyncStatus[] = [
    'idle',
    'syncing',
    'stale_credentials',
    'realtime',
    'logged_out'
];

/** 判断任意值是否为合法同步态（Rust 契约之外的取值一律视为未知）。 */
export function isAccountSyncStatus(
    value: unknown
): value is AccountSyncStatus {
    return ACCOUNT_SYNC_STATUSES.includes(value as AccountSyncStatus);
}

/**
 * 会话态推导（新规格 2026-12-09 定案：「在线开关」= 活跃与否的唯一判据）。
 * - realtime / idle / syncing：在线（实时通道或温备在工作）→ 'active'
 * - stale_credentials：凭据失效，只剩历史数据 → 'offline'
 * - logged_out：按账号登出（保留凭据），温备与通道都已停 → 'offline'
 * - 未知（overview 读取失败 / 旧数据）：按「仅历史数据」处理
 */
export function resolveWarmSessionState(
    syncStatus: AccountSyncStatus | undefined
): AccountSessionState {
    return syncStatus === 'realtime' ||
        syncStatus === 'idle' ||
        syncStatus === 'syncing'
        ? 'active'
        : 'offline';
}

/** 缩写类型：CJK/谚文取 1 字，其余取前 2 个字素并大写。 */
export type AccountAbbreviationKind = 'cjk' | 'latin';

/** 账号记录：UI 的数据源。 */
export type AccountRecord = {
    userId: string;
    displayName: string;
    username: string;
    avatarUrl: string | null;
    session: AccountSessionState;
    /**
     * 本地数据量摘要，来自 `app__account_overview_list`。
     * 读取失败（降级到当前账号单条记录）时为 null，UI 需容忍未知。
     */
    friendCount: number | null;
    feedCount: number | null;
    unreadNotificationCount: number | null;
    /**
     * 本账号最近一次温备同步成功的时间（RFC3339）；从未同步过为 null。
     * overview 读取失败（降级到当前账号单条记录）时缺省。
     */
    lastSyncedAt?: string | null;
    /** 温备同步 worker / 独立实时通道的实时状态；overview 读取失败时缺省（按未知处理）。 */
    syncStatus?: AccountSyncStatus;
};

/** 派生出的身份：槽位 + 缩写。 */
export type AccountIdentity = {
    userId: string;
    slot: AccountSlot;
    abbreviation: string;
    abbreviationKind: AccountAbbreviationKind;
};

/** 持久化到配置（键 `accountIdentity`）的单条载荷。 */
export type AccountIdentityEntry = {
    slot: AccountSlot;
    abbreviation: string;
    abbreviationKind: AccountAbbreviationKind;
};

export type AccountIdentityMap = Record<string, AccountIdentityEntry>;

const CJK_OR_HANGUL_PATTERN =
    /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}|\p{Script=Bopomofo}|\p{Script=Yi}/u;

let graphemeSegmenter: Intl.Segmenter | null | undefined;

function getGraphemeSegmenter(): Intl.Segmenter | null {
    if (graphemeSegmenter !== undefined) {
        return graphemeSegmenter;
    }
    graphemeSegmenter =
        typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
            ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
            : null;
    return graphemeSegmenter;
}

/** 按字素切分前 count 个字符；Intl.Segmenter 不可用时退化为码点切分。 */
export function takeGraphemes(value: string, count: number): string {
    if (!value || count <= 0) {
        return '';
    }
    const segmenter = getGraphemeSegmenter();
    if (!segmenter) {
        return Array.from(value).slice(0, count).join('');
    }
    const graphemes: string[] = [];
    for (const segment of segmenter.segment(value)) {
        graphemes.push(segment.segment);
        if (graphemes.length >= count) {
            break;
        }
    }
    return graphemes.join('');
}

function normalizeText(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

function normalizeUserId(value: unknown): string {
    return normalizeText(value);
}

/** 把槽位下标夹到合法范围（0..5）。 */
export function normalizeAccountSlotIndex(value: number): AccountSlotIndex {
    if (!Number.isFinite(value)) {
        return 0;
    }
    const wrapped = Math.abs(Math.trunc(value)) % ACCOUNT_SLOT_COUNT;
    return wrapped;
}

export function toAccountSlot(index: AccountSlotIndex): AccountSlot {
    return (normalizeAccountSlotIndex(index) + 1) as AccountSlot;
}

/**
 * 槽位派生：md5(userId) → %6。
 *
 * 冲突时按 k = 1..6 逐个重掷（线性回绕探测），保证 ≤6 个账号时必然拿到空槽；
 * 全部占用（账号数 > 6）时回退到基准槽。
 * 同一 userId 在同样的已占用集合下结果稳定。
 */
export function deriveAccountSlotIndex(
    userId: string,
    takenSlotIndices: Iterable<number> = []
): AccountSlotIndex {
    const normalized = normalizeUserId(userId);
    const base = normalizeAccountSlotIndex(
        getColourFromUserID(normalized) % ACCOUNT_SLOT_COUNT
    );
    const taken = new Set<number>();
    for (const index of takenSlotIndices) {
        taken.add(normalizeAccountSlotIndex(index));
    }
    if (!taken.has(base)) {
        return base;
    }
    for (let attempt = 1; attempt <= ACCOUNT_SLOT_COUNT; attempt += 1) {
        const candidate = (base + attempt) % ACCOUNT_SLOT_COUNT;
        if (!taken.has(candidate)) {
            return candidate;
        }
    }
    return base;
}

/** 槽位派生（1..6 编号版本）。 */
export function deriveAccountSlot(
    userId: string,
    takenSlots: Iterable<AccountSlot | number> = []
): AccountSlot {
    const takenIndices: number[] = [];
    for (const slot of takenSlots) {
        takenIndices.push(Number(slot) - 1);
    }
    return toAccountSlot(deriveAccountSlotIndex(userId, takenIndices));
}

export type AccountAbbreviationSource = {
    displayName?: string | null;
    username?: string | null;
    userId?: string | null;
};

/**
 * 缩写派生：displayName || username || userId 的首字素。
 * CJK / 谚文取 1 字；其余取前 2 个字素并大写。
 */
export function deriveAccountAbbreviation(source: AccountAbbreviationSource): {
    text: string;
    kind: AccountAbbreviationKind;
} {
    const candidate =
        normalizeText(source.displayName) ||
        normalizeText(source.username) ||
        normalizeText(source.userId);
    if (!candidate) {
        return { text: '?', kind: 'latin' };
    }
    const firstGrapheme = takeGraphemes(candidate, 1);
    if (CJK_OR_HANGUL_PATTERN.test(firstGrapheme)) {
        return { text: firstGrapheme, kind: 'cjk' };
    }
    return { text: takeGraphemes(candidate, 2).toUpperCase(), kind: 'latin' };
}

function isAccountSlot(value: unknown): value is AccountSlot {
    return (
        typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= 1 &&
        value <= ACCOUNT_SLOT_COUNT
    );
}

/** 清洗持久化的 `accountIdentity`（未知结构一律丢弃）。 */
export function sanitizeAccountIdentityMap(value: unknown): AccountIdentityMap {
    const map: AccountIdentityMap = {};
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return map;
    }
    for (const [rawUserId, rawEntry] of Object.entries(
        value as Record<string, unknown>
    )) {
        const userId = normalizeUserId(rawUserId);
        if (!userId || !rawEntry || typeof rawEntry !== 'object') {
            continue;
        }
        const entry = rawEntry as Record<string, unknown>;
        if (!isAccountSlot(entry.slot)) {
            continue;
        }
        const abbreviation = normalizeText(entry.abbreviation);
        const abbreviationKind =
            entry.abbreviationKind === 'cjk' ? 'cjk' : 'latin';
        map[userId] = {
            slot: entry.slot,
            abbreviation: abbreviation || '?',
            abbreviationKind
        };
    }
    return map;
}

/** 清洗持久化的 `accountOrder`（去重、丢弃空值）。 */
export function sanitizeAccountOrder(value: unknown): string[] {
    if (!Array.isArray(value)) {
        return [];
    }
    const order: string[] = [];
    for (const entry of value) {
        const userId = normalizeUserId(entry);
        if (userId && !order.includes(userId)) {
            order.push(userId);
        }
    }
    return order;
}

/** 按持久化顺序排列账号；未知 ID 丢弃，新账号按传入顺序追加。 */
export function resolveAccountOrder(
    records: readonly AccountRecord[],
    persistedOrder: readonly string[] = []
): string[] {
    const knownIds = new Set(
        records.map((record) => normalizeUserId(record.userId)).filter(Boolean)
    );
    const order: string[] = [];
    for (const userId of persistedOrder) {
        const normalized = normalizeUserId(userId);
        if (
            normalized &&
            knownIds.has(normalized) &&
            !order.includes(normalized)
        ) {
            order.push(normalized);
        }
    }
    for (const record of records) {
        const userId = normalizeUserId(record.userId);
        if (userId && knownIds.has(userId) && !order.includes(userId)) {
            order.push(userId);
        }
    }
    return order;
}

export type ResolveAccountIdentitiesInput = {
    records: readonly AccountRecord[];
    order?: readonly string[];
    persisted?: AccountIdentityMap;
};

export type ResolvedAccountIdentities = {
    order: string[];
    identities: AccountIdentity[];
    identityMap: AccountIdentityMap;
};

/**
 * 结合持久化槽位与实时派生，得到稳定的身份表。
 *
 * 持久化槽位仍然空闲时直接沿用（跨会话稳定）；被占用或缺失时重新派生，
 * 并把结果回写到 identityMap 供持久化。
 */
export function resolveAccountIdentities({
    records,
    order = [],
    persisted = {}
}: ResolveAccountIdentitiesInput): ResolvedAccountIdentities {
    const recordsById = new Map<string, AccountRecord>();
    for (const record of records) {
        const userId = normalizeUserId(record.userId);
        if (userId && !recordsById.has(userId)) {
            recordsById.set(userId, record);
        }
    }

    const resolvedOrder = resolveAccountOrder(records, order);
    const takenIndices = new Set<number>();
    const identities: AccountIdentity[] = [];
    const identityMap: AccountIdentityMap = {};

    for (const userId of resolvedOrder) {
        const record = recordsById.get(userId);
        if (!record) {
            continue;
        }
        const persistedEntry = persisted[userId];
        const persistedIndex = persistedEntry ? persistedEntry.slot - 1 : null;
        const slotIndex =
            persistedIndex !== null && !takenIndices.has(persistedIndex)
                ? persistedIndex
                : deriveAccountSlotIndex(userId, takenIndices);
        takenIndices.add(slotIndex);

        const derived = deriveAccountAbbreviation({
            displayName: record.displayName,
            username: record.username,
            userId
        });
        const abbreviation =
            derived.text || persistedEntry?.abbreviation || '?';
        const identity: AccountIdentity = {
            userId,
            slot: toAccountSlot(slotIndex),
            abbreviation,
            abbreviationKind: derived.kind
        };
        identities.push(identity);
        identityMap[userId] = {
            slot: identity.slot,
            abbreviation: identity.abbreviation,
            abbreviationKind: identity.abbreviationKind
        };
    }

    return { order: resolvedOrder, identities, identityMap };
}

/** 身份查找表（userId → identity）。 */
export function indexAccountIdentities(
    identities: readonly AccountIdentity[]
): Record<string, AccountIdentity> {
    const index: Record<string, AccountIdentity> = {};
    for (const identity of identities) {
        index[identity.userId] = identity;
    }
    return index;
}
