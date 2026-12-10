// 隔离名单缓存 (移植自旧版 dlcxUserCardData.js 的隔离名单部分):
// fail-closed —— 名单不可知 (null) 时云端同行数据一律不展示。

import { getIsolatedUsers } from '@/services/dlcxApiService';

const ISOLATED_LIST_TTL_MS = 5 * 60 * 1000;

type IsolatedListCache = { ids: Set<string> | null; fetchedAt: number };

let isolatedListCache: IsolatedListCache | null = null;
let isolatedListPending: Promise<Set<string> | null> | null = null;
let isolatedListGeneration = 0;

/**
 * 拉取管理员隔离名单并缓存 5 分钟. 无授权/网络失败返回 null,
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
 * 判断隔离名单是否包含该用户。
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

/** 清除隔离名单缓存 (授权变更时调用)。 */
export function clearIsolatedUserCache() {
    isolatedListGeneration += 1;
    isolatedListCache = null;
    isolatedListPending = null;
}
