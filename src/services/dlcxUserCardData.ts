// 用户资料卡「云端观测」摘要 (移植自旧版 VRCX-src\src\services\dlcxUserCardData.js):
// getUserHistory(id, 1) → first/last seen + count, 5 分钟 TTL 缓存, 隔离名单 fail-closed。
//
// 隔离名单缓存放在本模块而不是复用 `@/features/cloud-lookup/dlcxIsolated`:
// .oxlintrc.json 禁止 services/state 依赖 feature 模块, 所以这里按旧版
// dlcxUserCardData.js 的原样实现同一套 fail-closed 缓存 (语义与 dlcxIsolated 一致:
// 请求失败 = 名单不可知, 云端数据一律不展示)。

import {
    getIsolatedUsers,
    getUserHistory,
    type DLCXHistoryEntry,
    type DLCXHistoryPayload
} from '@/services/dlcxApiService';
import {
    selectDLCXAvailable,
    type DLCXLicenseStatus
} from '@/state/dlcxSettingsStore';

const CLOUD_OBSERVATION_TTL_MS = 5 * 60 * 1000;
const CLOUD_OBSERVATION_CACHE_LIMIT = 50;
const ISOLATED_LIST_TTL_MS = 5 * 60 * 1000;

export type CloudObservationSummary = {
    firstSeen: string;
    lastSeen: string;
    count?: number;
    lastLocation?: string;
    lastWorldId?: string;
};

const observationCache = new Map<
    string,
    { summary: CloudObservationSummary | null; fetchedAt: number }
>();
const pendingObservations = new Map<
    string,
    Promise<CloudObservationSummary | null>
>();

// 隔离区名单缓存: fetchedAt 为 0 表示从未加载, ids 为 null 表示请求失败。
// 请求失败视为「名单不可知」: fail-closed, 云端观测数据一律不展示。
let isolatedListCache: { ids: Set<string> | null; fetchedAt: number } | null =
    null;
let isolatedListPending: Promise<Set<string> | null> | null = null;
let isolatedListGeneration = 0;

/**
 * 拉取管理员隔离名单并缓存 5 分钟。无授权/网络失败返回 null,
 * 调用方必须把 null 当作「名单不可知」而非「名单为空」处理。
 */
export function getIsolatedUserIds(): Promise<Set<string> | null> {
    if (
        isolatedListCache &&
        Date.now() - isolatedListCache.fetchedAt < ISOLATED_LIST_TTL_MS
    ) {
        return Promise.resolve(isolatedListCache.ids);
    }
    if (isolatedListPending) {
        return isolatedListPending;
    }
    const generation = isolatedListGeneration;
    const request = getIsolatedUsers()
        .then((payload) => {
            const ids = new Set(
                (Array.isArray(payload?.user_ids) ? payload.user_ids : [])
                    .map((id) =>
                        String(id || '')
                            .trim()
                            .toLowerCase()
                    )
                    .filter(Boolean)
            );
            if (generation === isolatedListGeneration) {
                isolatedListCache = { ids, fetchedAt: Date.now() };
            }
            return ids;
        })
        .catch(() => {
            // fail-closed: 失败不缓存, 下次调用重试; 期间调用方按不可知处理
            return null;
        })
        .finally(() => {
            if (isolatedListPending === request) {
                isolatedListPending = null;
            }
        });
    isolatedListPending = request;
    return isolatedListPending;
}

/**
 * 判断隔离名单是否可用且包含该用户。
 * isolatedIds 为 null 表示名单不可知, 由调用方决定兜底策略。
 */
export function isUserIsolated(
    userId: string,
    isolatedIds: Set<string> | null
): boolean {
    if (!isolatedIds || !userId) {
        return false;
    }
    return isolatedIds.has(userId.trim().toLowerCase());
}

/** 清除隔离名单缓存 (授权变更/登出时调用)。 */
export function clearIsolatedUserCache() {
    isolatedListGeneration += 1;
    isolatedListCache = null;
    isolatedListPending = null;
}

/**
 * Unknown/checking licenses are allowed to attempt a request. Empty keys and
 * known unusable/offline states keep every cloud-only UI element hidden.
 */
export function isDLCXLicenseAvailable(settings: {
    licenseKey?: string;
    licenseStatus?: DLCXLicenseStatus;
}): boolean {
    return selectDLCXAvailable({
        licenseKey: String(settings?.licenseKey || ''),
        licenseStatus: settings?.licenseStatus ?? 'unknown'
    });
}

/**
 * API contract: user.first_seen/last_seen are full-table aggregates and are
 * independent of the history limit. History timestamps are only fallbacks.
 */
export function buildCloudObservationSummary(
    payload: DLCXHistoryPayload | null | undefined
): CloudObservationSummary | null {
    const history = (payload?.history || [])
        .filter((entry) => Number.isFinite(Date.parse(String(entry?.at || ''))))
        .sort((a, b) => Date.parse(String(a.at)) - Date.parse(String(b.at)));
    const historyTimes = history.map((entry) => String(entry.at));
    const latestHistory = history[history.length - 1];
    const user = (payload?.user ?? null) as Record<string, unknown> | null;
    const firstSeen = String(user?.first_seen || historyTimes[0] || '');
    const lastSeen = String(
        user?.last_seen || historyTimes[historyTimes.length - 1] || ''
    );
    if (!firstSeen && !lastSeen) {
        return null;
    }
    const lastLocation = String(latestHistory?.location || '');
    const lastWorldId = String(latestHistory?.world_id || '');
    const rawCount =
        user?.observation_count ??
        user?.observationCount ??
        payload?.count ??
        (payload as { total?: unknown } | null | undefined)?.total;
    const hasCount =
        rawCount !== undefined && rawCount !== null && rawCount !== '';
    const count = Number(rawCount);
    return {
        firstSeen,
        lastSeen,
        ...(hasCount && Number.isFinite(count) && count >= 0 ? { count } : {}),
        ...(lastLocation ? { lastLocation } : {}),
        ...(lastWorldId ? { lastWorldId } : {})
    };
}

function cacheObservation(
    userId: string,
    summary: CloudObservationSummary | null
) {
    observationCache.delete(userId);
    observationCache.set(userId, { summary, fetchedAt: Date.now() });
    while (observationCache.size > CLOUD_OBSERVATION_CACHE_LIMIT) {
        const oldestKey = observationCache.keys().next().value;
        if (oldestKey === undefined) {
            break;
        }
        observationCache.delete(oldestKey);
    }
}

/**
 * Fetches one history entry and converts it to the compact user-card summary.
 * Successful empty responses are cached too; request failures are silent and
 * remain retryable on the next tab activation.
 */
export function getCloudObservationSummary(
    userId: string
): Promise<CloudObservationSummary | null> {
    const id = String(userId || '');
    if (!id) {
        return Promise.resolve(null);
    }
    // 先查隔离名单: 隔离玩家的历史缓存也必须在本次展示前失效。
    return getIsolatedUserIds().then((isolatedIds) => {
        if (isolatedIds === null || isUserIsolated(id, isolatedIds)) {
            observationCache.delete(id);
            return null;
        }
        const cached = observationCache.get(id);
        if (
            cached &&
            Date.now() - cached.fetchedAt < CLOUD_OBSERVATION_TTL_MS
        ) {
            // 刷新 LRU 顺序
            observationCache.delete(id);
            observationCache.set(id, cached);
            return cached.summary;
        }
        observationCache.delete(id);
        const pending = pendingObservations.get(id);
        if (pending) {
            return pending;
        }
        const request = getUserHistory(id, 1)
            .then((payload: DLCXHistoryPayload) => {
                const summary = buildCloudObservationSummary(payload);
                cacheObservation(id, summary);
                return summary;
            })
            .catch(() => null);
        pendingObservations.set(id, request);
        request.finally(() => {
            if (pendingObservations.get(id) === request) {
                pendingObservations.delete(id);
            }
        });
        return request;
    });
}

/** Clears module state between explicit test scenarios. */
export function clearCloudObservationCache() {
    observationCache.clear();
    pendingObservations.clear();
    clearIsolatedUserCache();
}

export type { DLCXHistoryEntry };
