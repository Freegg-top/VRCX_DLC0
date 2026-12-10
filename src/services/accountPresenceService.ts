import {
    commands,
    type AccountPresence as AccountPresenceContract,
    type AccountPresenceState
} from '@/platform/tauri/bindings';
import { readRemovedAccountIds } from '@/services/removedAccountsService';
import { callWithOptionalOwnerScope } from '@/shared/accounts/ownerDataScope';
import { SECOND_MS } from '@/shared/constants/time';
import { isRecord } from '@/shared/utils/record';
import { getOwnerDataScope } from '@/state/ownerDataScope';

/**
 * 各账号实时在场（B 线契约 `appAccountPresenceList`）。
 *
 * presence 是后端内存快照（活跃账号取主 realtime 投影，副号取第二通道快照），
 * 没有前端事件可订阅，因此这里用「引用计数单例 + 定间隔轮询」把快照喂给 UI
 * （样板：accountRegistryService 的温备同步状态轮询）。
 *
 * 副号快照常常只有 `worldId` 没有 `worldName`，这里用 worldId 查本地 world 缓存
 * （`appWorldSummariesGet`，只读本地库、不发网络请求）补名；查不到就保持 null，
 * 由副行文案回退到位置原文。
 *
 * 已移除账号（配置 removedAccounts）的在场记录整条丢弃：聚合卡 / 聚焦卡
 * 不会再显示它们的实时状态。
 *
 * presence 还带该账号自己的档案装扮字段（头像框 / 铭牌 / 横幅 / 资料特效…），
 * 供聚焦态自卡显示该账号的个性装扮（活跃自卡走 currentUser 快照，两者同款字段名）。
 * 字段可选：类型对得上才收，脏数据丢弃 —— 消费方按「字段存在则用」处理。
 */

/** presence 轮询间隔：通道快照无推送事件，30 秒拉一次足够新鲜。 */
const PRESENCE_POLL_INTERVAL_MS = 30 * SECOND_MS;

const PRESENCE_STATES: readonly AccountPresenceState[] = [
    'online',
    'idle',
    'offline'
];

/**
 * presence 附带的档案装扮字段（后端契约新增，可选、camelCase、空缺省）。
 *
 * bindings 尚未重生成时先按后端约定的字段名在本地声明；重生成后
 * `AccountPresenceRecord` 与契约取交集，同名同型即可无缝对齐，
 * 消费方（聚焦自卡 / 资料卡种子）不需要再改。
 */
export type AccountPresenceProfileFields = {
    iconFrame?: string | null;
    nameplateEffect?: string | null;
    profileEffect?: string | null;
    bannerUrl?: string | null;
    bannerType?: string | null;
    bannerColor?: string | null;
    iconUrl?: string | null;
    badges?: unknown[] | null;
    /** 账号自己的信任等级标签（`Trusted User` / `Known User` / …）；缺键 = 未知。 */
    trustLevel?: string | null;
    /** 账号自己的用户标签原样（信任等级依据）。 */
    tags?: string[] | null;
};

/** 服务层内部使用的在场记录：契约字段 + 档案装扮字段。 */
export type AccountPresenceRecord = AccountPresenceContract &
    AccountPresenceProfileFields;

/** userId → presence 映射（组件只消费这份快照）。 */
export type AccountPresenceMap = Record<string, AccountPresenceRecord>;

/** 档案装扮里的文本字段白名单（类型对得上才收）。 */
const PROFILE_TEXT_FIELDS = [
    'bannerColor',
    'bannerType',
    'bannerUrl',
    'iconFrame',
    'iconUrl',
    'nameplateEffect',
    'profileEffect',
    'trustLevel'
] as const;

type ProfileTextField = (typeof PROFILE_TEXT_FIELDS)[number];

/** 参与快照指纹 / 投影继承的全部档案字段。 */
const PROFILE_FIELD_KEYS = [...PROFILE_TEXT_FIELDS, 'badges', 'tags'] as const;

const EMPTY_SNAPSHOT: AccountPresenceMap = Object.freeze({});

function normalizeText(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

function normalizeNullableText(value: unknown): string | null {
    const text = normalizeText(value);
    return text || null;
}

function normalizeState(value: unknown): AccountPresenceState {
    return PRESENCE_STATES.includes(value as AccountPresenceState)
        ? (value as AccountPresenceState)
        : 'offline';
}

/**
 * 清洗单个档案文本字段；`undefined` = 该字段不收（缺失或脏数据）。
 *
 * - 缺失 / 类型不符（数字、对象、布尔…）→ 不收：脏数据直接丢弃，
 *   不让它污染自卡装扮（消费方按「字段存在则用」处理）。
 * - 显式 null / 空串 → null：后端明确表示「没装备」。
 */
function sanitizeProfileText(
    row: Record<string, unknown>,
    key: ProfileTextField
): string | null | undefined {
    const raw = row[key];
    if (raw === undefined || (raw !== null && typeof raw !== 'string')) {
        return undefined;
    }
    return raw === null ? null : normalizeNullableText(raw);
}

/**
 * 清洗徽章数组；非数组一律不收，数组里只保留对象条目
 * （渲染方 `isRenderableBadge` 也只认对象，脏条目在这里先滤掉）。
 */
function sanitizeProfileBadges(value: unknown): unknown[] | null | undefined {
    if (value === undefined || (value !== null && !Array.isArray(value))) {
        return undefined;
    }
    return value === null ? null : value.filter(isRecord);
}

/** 清洗标签数组：只保留非空字符串（信任等级按它折算，脏条目在这里先滤掉）。 */
function sanitizeProfileTags(value: unknown): string[] | null | undefined {
    if (value === undefined || (value !== null && !Array.isArray(value))) {
        return undefined;
    }
    if (value === null) {
        return null;
    }
    const tags = value
        .filter((entry): entry is string => typeof entry === 'string')
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0);
    return tags;
}

/** 清洗单条在场记录；缺 ownerUserId 的脏数据直接丢弃。 */
function sanitizePresence(value: unknown): AccountPresenceRecord | null {
    if (!value || typeof value !== 'object') {
        return null;
    }
    const row = value as Record<string, unknown>;
    const ownerUserId = normalizeText(row.ownerUserId);
    if (!ownerUserId) {
        return null;
    }
    const base: AccountPresenceContract = {
        ownerUserId,
        state: normalizeState(row.state),
        statusDescription: normalizeText(row.statusDescription),
        location: normalizeText(row.location),
        worldId: normalizeNullableText(row.worldId),
        worldName: normalizeNullableText(row.worldName)
    };
    const profile: AccountPresenceProfileFields = {};
    for (const key of PROFILE_TEXT_FIELDS) {
        const text = sanitizeProfileText(row, key);
        if (text !== undefined) {
            profile[key] = text;
        }
    }
    const badges = sanitizeProfileBadges(row.badges);
    if (badges !== undefined) {
        profile.badges = badges;
    }
    const tags = sanitizeProfileTags(row.tags);
    if (tags !== undefined) {
        profile.tags = tags;
    }
    // 断言而非直接标注：bindings 重生成后契约可能把档案字段声明成必填
    //（Rust `Option<T>` → `T | null`），而这里按「字段存在才写」构造，
    // 用断言让两种契约形态都能通过类型检查。
    return { ...base, ...profile } as AccountPresenceRecord;
}

/**
 * 用本地 world 缓存补 `worldName`（只补缺名的那几条）。
 *
 * 缓存查不到时保持 null —— 调用方（accountPresenceLine）回退到位置原文，
 * 不为了一个名字去打 VRChat 接口。
 */
async function resolveWorldNames(
    presences: AccountPresenceRecord[]
): Promise<AccountPresenceRecord[]> {
    const pendingIds = Array.from(
        new Set(
            presences
                .filter((presence) => presence.worldId && !presence.worldName)
                .map((presence) => presence.worldId as string)
        )
    );
    if (pendingIds.length === 0) {
        return presences;
    }
    let summaries: Awaited<ReturnType<typeof commands.appWorldSummariesGet>>;
    try {
        // 聚合态=全部账号的摘要合并（各账号 presence 的世界名都要能解析）。
        summaries = await callWithOptionalOwnerScope(
            commands.appWorldSummariesGet,
            getOwnerDataScope(),
            pendingIds
        );
    } catch (error: unknown) {
        console.warn('Failed to resolve presence world names:', error);
        return presences;
    }
    const namesById = new Map<string, string>();
    for (const worldId of pendingIds) {
        const name = normalizeText(summaries?.[worldId]?.name);
        if (name) {
            namesById.set(worldId, name);
        }
    }
    if (namesById.size === 0) {
        return presences;
    }
    return presences.map((presence) => {
        const name = presence.worldId
            ? namesById.get(presence.worldId)
            : undefined;
        return name ? { ...presence, worldName: name } : presence;
    });
}

/**
 * 直调命令读一次快照；失败返回 null（区别于「读到空数组」）。
 *
 * 失败时调用方保留上一份快照：副行不会闪回同步状态文案。
 * 读到的记录按「已移除账号」名单过滤（名单读失败时不过滤，保持原有展示）。
 */
async function fetchAccountPresences(): Promise<
    AccountPresenceRecord[] | null
> {
    try {
        const rows = await commands.appAccountPresenceList();
        if (!Array.isArray(rows)) {
            return [];
        }
        const presences: AccountPresenceRecord[] = [];
        for (const row of rows) {
            const presence = sanitizePresence(row);
            if (presence) {
                presences.push(presence);
            }
        }
        let removed: Set<string>;
        try {
            removed = new Set(await readRemovedAccountIds());
        } catch (error: unknown) {
            console.warn('Failed to read the removed account list:', error);
            removed = new Set();
        }
        const visible = presences.filter(
            (presence) => !removed.has(presence.ownerUserId)
        );
        return resolveWorldNames(visible);
    } catch (error: unknown) {
        console.warn('Failed to load account presences:', error);
        return null;
    }
}

// —— 引用计数轮询单例（多个组件共用一个定时器、一份快照） ——

let snapshot: AccountPresenceMap = EMPTY_SNAPSHOT;
let snapshotKey = '';
let refreshPromise: Promise<void> | null = null;
let pollTimer: ReturnType<typeof setTimeout> | null = null;
let pollSubscribers = 0;
const snapshotListeners = new Set<() => void>();

/**
 * 快照内容指纹：内容没变就不换引用（useSyncExternalStore 要求引用稳定）。
 *
 * 档案装扮字段也要进指纹：该账号换上 / 换下头像框、铭牌时快照必须换引用，
 * 自卡才会立刻重渲染（否则要等下一次在场变化才刷新）。
 */
function presenceKey(presences: AccountPresenceRecord[]): string {
    return JSON.stringify(
        presences.map((presence) => [
            presence.ownerUserId,
            presence.state,
            presence.statusDescription,
            presence.location,
            presence.worldId,
            presence.worldName,
            ...PROFILE_FIELD_KEYS.map((key) => presence[key] ?? null)
        ])
    );
}

function buildSnapshot(presences: AccountPresenceRecord[]): AccountPresenceMap {
    const next: AccountPresenceMap = {};
    for (const presence of presences) {
        next[presence.ownerUserId] = presence;
    }
    return next;
}

function notifySnapshotListeners(): void {
    for (const listener of snapshotListeners) {
        listener();
    }
}

/** 立即刷新一次快照（并发调用合并成一次命令）。 */
export function refreshAccountPresences(): Promise<void> {
    if (!refreshPromise) {
        refreshPromise = (async () => {
            const rows = await fetchAccountPresences();
            if (!rows) {
                // 命令失败：保留上一份快照，避免副行闪回同步状态文案。
                return;
            }
            const nextKey = presenceKey(rows);
            if (nextKey === snapshotKey) {
                return;
            }
            snapshotKey = nextKey;
            snapshot = buildSnapshot(rows);
            notifySnapshotListeners();
        })().finally(() => {
            refreshPromise = null;
        });
    }
    return refreshPromise;
}

/** 调度下一轮轮询；订阅者全部退出、或已有新调度时不再续期。 */
function schedulePresencePoll(): void {
    pollTimer = globalThis.setTimeout(() => {
        pollTimer = null;
        void refreshAccountPresences().finally(() => {
            if (pollSubscribers > 0 && pollTimer === null) {
                schedulePresencePoll();
            }
        });
    }, PRESENCE_POLL_INTERVAL_MS);
}

/**
 * 订阅 presence 轮询（引用计数，聚合卡 / 聚焦卡等多个消费者共用同一个定时器）。
 *
 * 首个订阅者立即拉一次（挂载即有数据），之后每 30 秒一轮；
 * 返回取消函数，最后一个订阅者退出时停表。
 */
export function startAccountPresenceWatch(): () => void {
    pollSubscribers += 1;
    if (pollSubscribers === 1) {
        void refreshAccountPresences();
        schedulePresencePoll();
    }
    return () => {
        pollSubscribers = Math.max(0, pollSubscribers - 1);
        if (pollSubscribers === 0 && pollTimer !== null) {
            globalThis.clearTimeout(pollTimer);
            pollTimer = null;
        }
    };
}

/** 订阅快照变化（useSyncExternalStore 用）。 */
export function subscribeAccountPresences(listener: () => void): () => void {
    snapshotListeners.add(listener);
    return () => {
        snapshotListeners.delete(listener);
    };
}

/** 当前快照（内容不变时返回同一个引用）。 */
export function getAccountPresenceSnapshot(): AccountPresenceMap {
    return snapshot;
}

// —— per-owner 自身实时投影（接线位）——
//
// 后端将新增「每个在线账号各自的自身实时投影」事件（事件名与 payload 字段以后端
// 报告为准）。事件名未定之前，这里提供**可注入的挂载点**：事件桥拿到 payload 后
// 直接调 `applyAccountSelfProjection(payload)`，快照与订阅者立刻更新，
// 不必等下一轮 30 秒轮询 —— 自卡（聚合卡 / 聚焦卡）因此能实时跟随。
//
// payload 复用轮询快照的字段（ownerUserId / state / statusDescription /
// location / worldId / worldName）+ 档案装扮字段（可选）；缺 ownerUserId 的脏载荷直接丢弃。

export type AccountSelfProjectionHandler = (
    presence: AccountPresenceRecord
) => void;

const selfProjectionHandlers = new Set<AccountSelfProjectionHandler>();

/** 注册自身投影回调（返回取消函数）；事件桥 / 调试面板可注入。 */
export function registerAccountSelfProjectionHandler(
    handler: AccountSelfProjectionHandler
): () => void {
    selfProjectionHandlers.add(handler);
    return () => {
        selfProjectionHandlers.delete(handler);
    };
}

/**
 * 投影载荷里「整字段缺失」的档案装扮沿用上一份快照的值。
 *
 * 后端契约对装扮字段是 `Option` + `skip_serializing_if`（None 不序列化，
 * 契约注释明确写「前端保留现值」）；事件投影也可能来自档案还没拉到的快照。
 * 整条替换会让自卡在下一次在场变化时把头像框 / 铭牌闪掉。
 * 显式 null / 空串（载荷明确说「没装备」）照收，不继承；
 * 轮询快照是完整状态，走 buildSnapshot 整条替换，不经过这里。
 */
function inheritMissingProfileFields(
    previous: AccountPresenceRecord | undefined,
    next: AccountPresenceRecord
): AccountPresenceRecord {
    if (!previous) {
        return next;
    }
    let merged: AccountPresenceRecord | null = null;
    for (const key of PROFILE_FIELD_KEYS) {
        if (next[key] !== undefined || previous[key] === undefined) {
            continue;
        }
        merged ??= { ...next };
        (merged as Record<string, unknown>)[key] = previous[key];
    }
    return merged ?? next;
}

/** 把一条 presence 并入当前快照；内容没变时不换引用（useSyncExternalStore 要求稳定）。 */
function applyPresenceToSnapshot(presence: AccountPresenceRecord): boolean {
    const next: AccountPresenceMap = {
        ...snapshot,
        [presence.ownerUserId]: presence
    };
    const nextKey = presenceKey(Object.values(next));
    if (nextKey === snapshotKey) {
        return false;
    }
    snapshotKey = nextKey;
    snapshot = next;
    notifySnapshotListeners();
    return true;
}

/**
 * 应用一条 per-owner 自身实时投影。
 *
 * @returns 快照是否发生变化（脏载荷返回 false）。
 */
export function applyAccountSelfProjection(payload: unknown): boolean {
    const sanitized = sanitizePresence(payload);
    if (!sanitized) {
        return false;
    }
    // 载荷没带的档案装扮字段沿用旧值（见 inheritMissingProfileFields）。
    const presence = inheritMissingProfileFields(
        snapshot[sanitized.ownerUserId],
        sanitized
    );
    const changed = applyPresenceToSnapshot(presence);
    for (const handler of selfProjectionHandlers) {
        try {
            handler(presence);
        } catch (error: unknown) {
            console.warn('Account self projection handler failed:', error);
        }
    }
    if (presence.worldId && !presence.worldName) {
        // 与轮询同款：缺世界名时查本地缓存补名（只读本地库，不发网络请求）。
        void resolveWorldNames([presence])
            .then((rows) => {
                const resolved = rows[0];
                if (resolved) {
                    applyPresenceToSnapshot(resolved);
                }
            })
            .catch(() => undefined);
    }
    return changed;
}

/** 测试用：停表并清空快照，让下一次订阅从干净状态开始。 */
export function resetAccountPresenceWatch(): void {
    if (pollTimer !== null) {
        globalThis.clearTimeout(pollTimer);
        pollTimer = null;
    }
    pollSubscribers = 0;
    snapshotListeners.clear();
    selfProjectionHandlers.clear();
    snapshot = EMPTY_SNAPSHOT;
    snapshotKey = '';
    refreshPromise = null;
}
