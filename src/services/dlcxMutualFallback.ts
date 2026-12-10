// 云端共同好友回退（移植自旧版 VRCX-src）：
//   - `services/dlcxUserCardData.js` 的 `shouldLoadCloudMutualFallback`
//   - `services/dlcxUserData.js` 的 `buildCloudConnectionMap` / 隔离名单 fail-closed
//   - `views/FriendNetwork/friendNetworkCloud.js` 的云端预测行
//
// 两个消费方共用同一套请求与过滤：
//   1. 资料卡「共同好友」页签：官方 403/404（或官方失败且没有历史行可用）时，
//      作为最后一级回退，行上明确标注「云端」来源；
//   2. 「好友的好友」：选中好友的云端同处关系，作为官方反查之外的预测行。
//
// 三条硬约束（任何改动都不得破坏）：
//   - 隔离名单 fail-closed：名单不可知（null）时一律不返回任何云端行；
//   - 受 `dlcxSettingsStore` 的 `enableTrace` + license 门控：未配卡密时零云端请求；
//   - 失败不缓存：网络/授权失败保持可重试，只有成功结果进 5 分钟 TTL 缓存。

import {
    getUserConnections,
    type DLCXConnectionEntry
} from '@/services/dlcxApiService';
import {
    getIsolatedUserIds,
    isDLCXLicenseAvailable,
    isUserIsolated
} from '@/services/dlcxUserCardData';
import {
    registerDLCXCloudCacheInvalidator,
    useDLCXSettingsStore,
    type DLCXLicenseStatus
} from '@/state/dlcxSettingsStore';

/** 资料卡共同好友回退的条数上限（旧版 UserDialogMutualFriendsTab 用 50）。 */
export const CLOUD_MUTUAL_FALLBACK_LIMIT = 50;
/** 「好友的好友」云端预测的条数上限（旧版 FriendNetwork.vue 用 200）。 */
export const CLOUD_MUTUAL_PREDICTION_LIMIT = 200;

const CLOUD_MUTUAL_TTL_MS = 5 * 60 * 1000;

/** 云端同处关系行（已剔除目标自身、重复项与隔离玩家）。 */
export type CloudMutualFallbackRow = {
    id: string;
    displayName: string;
    /** 云端头像 URL；资料卡列表按 `iconUrl` 取图。 */
    iconUrl: string;
    /** 云端同处次数（co_seen_count）。 */
    coSeenCount: number;
    /** 云端最后一次同处时间（ISO 字符串，可能为空）。 */
    lastSeen: string;
};

/**
 * `disabled` = 开关/卡密不可用（调用方必须完全不请求云端）；
 * `unavailable` = 隔离名单不可知或请求失败（fail-closed，不展示任何云端行）；
 * `ready` = 名单可知且请求成功（`rows` 可能为空 = 云端确实没有同处关系）。
 */
export type CloudMutualFallbackState = 'disabled' | 'unavailable' | 'ready';

export type CloudMutualFallbackResult = {
    state: CloudMutualFallbackState;
    rows: CloudMutualFallbackRow[];
};

export type CloudMutualFallbackSettings = {
    enableTrace?: boolean;
    licenseKey: string;
    licenseStatus: DLCXLicenseStatus;
};

const EMPTY_RESULT: CloudMutualFallbackResult = {
    state: 'disabled',
    rows: []
};

const UNAVAILABLE_RESULT: CloudMutualFallbackResult = {
    state: 'unavailable',
    rows: []
};

type CacheEntry = {
    rows: CloudMutualFallbackRow[];
    fetchedAt: number;
};

const cache = new Map<string, CacheEntry>();
const pending = new Map<string, Promise<CloudMutualFallbackResult>>();
let cacheGeneration = 0;

/**
 * 云端数据总开关：`enableTrace`（设置页「云端追踪」，可能尚未落地 → 缺省开启）
 * 与 license 门控同时满足才允许请求/展示云端行。
 */
export function selectCloudMutualFallbackEnabled(
    state: CloudMutualFallbackSettings
): boolean {
    return (
        (state.enableTrace ?? true) &&
        isDLCXLicenseAvailable({
            licenseKey: state.licenseKey,
            licenseStatus: state.licenseStatus
        })
    );
}

/**
 * 官方共同好友接口「不可用」判定（403/404 = 对方未公开 / 接口不存在）。
 * 后端把这两态统一成 `VRChat mutual friends request is unavailable (403 or 404).`；
 * 普通网络错误必须继续走可重试路径，不能被这条判定吞掉。
 */
export function isOfficialMutualsUnavailable(error: unknown): boolean {
    const message =
        error instanceof Error ? error.message : String(error ?? '');
    return /403|404/.test(message) || /unavailable/i.test(message);
}

/**
 * 是否应当请求云端回退（旧版 `shouldLoadCloudMutualFallback` 的语义）。
 *
 * 云端是第三级、也是最后一级回退：官方失败 **且** 历史快照拿不出任何行时才用。
 * 历史快照没有保鲜策略，所以官方成功时永远不需要云端。
 */
export function shouldLoadCloudMutualFallback(options: {
    officialSucceeded: boolean;
    historicalCount: number;
    enableTrace?: boolean;
    licenseKey?: string;
    licenseStatus?: DLCXLicenseStatus;
}): boolean {
    return (
        !options.officialSucceeded &&
        options.historicalCount === 0 &&
        (options.enableTrace ?? true) &&
        isDLCXLicenseAvailable({
            licenseKey: options.licenseKey,
            licenseStatus: options.licenseStatus
        })
    );
}

/**
 * 云端响应 → 行列表。隔离名单为 null（不可知）时返回空数组（fail-closed）。
 */
export function buildCloudMutualFallbackRows(
    payload:
        | { results?: readonly Partial<DLCXConnectionEntry>[] | null }
        | null
        | undefined,
    userId: string,
    isolatedIds: Set<string> | null
): CloudMutualFallbackRow[] {
    if (!isolatedIds) {
        return [];
    }
    const target = String(userId || '')
        .trim()
        .toLowerCase();
    const seen = new Set<string>();
    const rows: CloudMutualFallbackRow[] = [];
    for (const entry of payload?.results || []) {
        const otherId = String(entry?.other_id || '').trim();
        if (!otherId || seen.has(otherId)) {
            continue;
        }
        if (otherId.toLowerCase() === target) {
            continue;
        }
        if (isUserIsolated(otherId, isolatedIds)) {
            continue;
        }
        seen.add(otherId);
        const count = Number(entry?.co_seen_count);
        rows.push({
            id: otherId,
            displayName: String(entry?.display_name || otherId),
            iconUrl: String(entry?.avatar_url || ''),
            coSeenCount: Number.isFinite(count) ? Math.max(0, count) : 0,
            lastSeen: String(entry?.last_seen || '')
        });
    }
    return rows;
}

function filterIsolatedRows(
    rows: readonly CloudMutualFallbackRow[],
    isolatedIds: Set<string>
): CloudMutualFallbackRow[] {
    return rows.filter((row) => !isUserIsolated(row.id, isolatedIds));
}

function cacheRows(key: string, rows: CloudMutualFallbackRow[]) {
    cache.delete(key);
    cache.set(key, { rows, fetchedAt: Date.now() });
}

async function fetchCloudMutualFallback(
    userId: string,
    limit: number,
    isolatedIds: Set<string>,
    key: string,
    generation: number
): Promise<CloudMutualFallbackResult> {
    try {
        const payload = await getUserConnections(userId, limit);
        const rows = buildCloudMutualFallbackRows(payload, userId, isolatedIds);
        // 名单缓存被 invalidate 后，迟到的响应不能再写进缓存。
        if (generation === cacheGeneration) {
            cacheRows(key, rows);
        }
        return { state: 'ready', rows };
    } catch {
        // 云端只是静默回退：失败不缓存，保留官方失败/未公开的原提示，下次可重试。
        return { state: 'unavailable', rows: [] };
    }
}

/**
 * 读取某位玩家的云端同处关系（资料卡回退与好友的好友预测共用）。
 *
 * - 开关/卡密不可用 → `disabled`（零云端请求）；
 * - 隔离名单不可知 / 请求失败 → `unavailable`（fail-closed，绝不返回行）；
 * - 成功 → `ready` + 已剔除隔离玩家的行。
 */
export async function loadCloudMutualFallback(
    userId: string,
    { limit = CLOUD_MUTUAL_FALLBACK_LIMIT }: { limit?: number } = {}
): Promise<CloudMutualFallbackResult> {
    const id = String(userId || '').trim();
    if (!id) {
        return EMPTY_RESULT;
    }
    if (
        !selectCloudMutualFallbackEnabled(
            useDLCXSettingsStore.getState() as CloudMutualFallbackSettings
        )
    ) {
        return EMPTY_RESULT;
    }
    // 名单必须先于请求解析：不可知就 fail-closed，一个云端行都不给。
    const isolatedIds = await getIsolatedUserIds();
    if (isolatedIds === null) {
        return UNAVAILABLE_RESULT;
    }
    const key = `${id}:${limit}`;
    const cached = cache.get(key);
    if (cached && Date.now() - cached.fetchedAt < CLOUD_MUTUAL_TTL_MS) {
        // 命中缓存也要按当前名单重新过滤：名单在 TTL 内可能更新。
        cache.delete(key);
        cache.set(key, cached);
        return {
            state: 'ready',
            rows: filterIsolatedRows(cached.rows, isolatedIds)
        };
    }
    cache.delete(key);
    const inFlight = pending.get(key);
    if (inFlight) {
        const result = await inFlight;
        return result.state === 'ready'
            ? {
                  state: 'ready',
                  rows: filterIsolatedRows(result.rows, isolatedIds)
              }
            : result;
    }
    const generation = cacheGeneration;
    const request = fetchCloudMutualFallback(
        id,
        limit,
        isolatedIds,
        key,
        generation
    );
    pending.set(key, request);
    try {
        return await request;
    } finally {
        if (pending.get(key) === request) {
            pending.delete(key);
        }
    }
}

/** 清空云端同处缓存（授权/地址变更、登出时由 store 统一回调）。 */
export function clearCloudMutualFallbackCache() {
    cacheGeneration += 1;
    cache.clear();
    pending.clear();
}

registerDLCXCloudCacheInvalidator(clearCloudMutualFallbackCache);
