import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import type { LoadStatus } from '@/domain/shared/types';
import { useFavoriteRevisionStore } from '@/state/favoriteRevisionStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import {
    fetchFavoriteRemoteDetailsChunk,
    type FavoriteRemoteDetailsById,
    type FavoriteRemoteEntityDetail
} from './useFavoriteRemoteDetails';

/**
 * 本地收藏世界的可用性探测（是否被删除 / 私有 / 未核实）。
 *
 * 走的是官方收藏同一个 hydrate 命令：`appFavoriteDetailsHydrate({ kind: 'world' })`，
 * 并且把 id 同时放进 `favoriteIds` 与 `requestedIds` —— 后端只会对 `favoriteIds`
 * 里的缺失 id 逐个探测（404 → deleted、200 → public / private、失败 → unverified），
 * 命中本地世界缓存的 id 则直接标记为「无 availability」，那样就永远查不出删除。
 *
 * 本地列表可能有几百个世界，所以按 {@link LOCAL_WORLD_AVAILABILITY_CHUNK_SIZE} 分块、
 * 逐块串行请求（后端每块内部并发 3），并且把结果按 scope 缓存在模块级：
 * 同一 scope 内已探测过的 id 不会再次发请求，切分组 / 重新挂载都直接复用。
 */
export const LOCAL_WORLD_AVAILABILITY_CHUNK_SIZE = 50;

const MAX_CACHED_SCOPES = 4;
const MAX_CACHED_IDS_PER_SCOPE = 2000;

interface LocalWorldAvailabilityEntry {
    detail?: FavoriteRemoteEntityDetail;
    availability?: string;
}

interface LocalWorldAvailabilityScope {
    entries: Map<string, LocalWorldAvailabilityEntry>;
    resolved: Set<string>;
    /** 在途探测：id → 所在分块的 promise（跨 effect 重跑共享，别把同一个 id 再发一次）。 */
    inflight: Map<string, Promise<void>>;
    /** 在途分块 key → promise：同一块只发一次。 */
    inflightChunks: Map<string, Promise<void>>;
}

export interface LocalWorldAvailabilityState {
    status: LoadStatus;
    data: FavoriteRemoteDetailsById;
    availabilityById: Record<string, string>;
    /** 已经探测完（可能什么都没有）的 id —— 用来区分「还在加载」与「详情不可用」。 */
    resolvedIds: string[];
}

interface UseLocalWorldAvailabilityOptions {
    ids: readonly string[];
    groupTags?: readonly string[];
    cacheKey?: string;
    enabled?: boolean;
}

const scopeCaches = new Map<string, LocalWorldAvailabilityScope>();

function scopeCache(scopeKey: string): LocalWorldAvailabilityScope {
    const existing = scopeCaches.get(scopeKey);
    if (existing) {
        return existing;
    }
    const scope: LocalWorldAvailabilityScope = {
        entries: new Map(),
        resolved: new Set(),
        inflight: new Map(),
        inflightChunks: new Map()
    };
    scopeCaches.set(scopeKey, scope);
    while (scopeCaches.size > MAX_CACHED_SCOPES) {
        // 还有请求在途的 scope 不能丢：重跑时靠它在途表去重，丢了就会重复发请求。
        const oldest = [...scopeCaches.keys()].find(
            (key) => key !== scopeKey && !scopeCaches.get(key)?.inflight.size
        );
        if (oldest === undefined) {
            break;
        }
        scopeCaches.delete(oldest);
    }
    return scope;
}

/** 测试用：清掉模块级缓存。 */
export function resetLocalWorldAvailabilityCache() {
    scopeCaches.clear();
}

function trimScope(scope: LocalWorldAvailabilityScope) {
    while (scope.entries.size > MAX_CACHED_IDS_PER_SCOPE) {
        const oldest = scope.entries.keys().next().value;
        if (oldest === undefined) {
            break;
        }
        scope.entries.delete(oldest);
    }
    while (scope.resolved.size > MAX_CACHED_IDS_PER_SCOPE) {
        const oldest = scope.resolved.values().next().value;
        if (oldest === undefined) {
            break;
        }
        scope.resolved.delete(oldest);
    }
}

function normalizeIds(ids: readonly string[]): string[] {
    const seen = new Set<string>();
    const normalized: string[] = [];
    for (const id of ids) {
        const value = String(id ?? '').trim();
        if (!value || seen.has(value)) {
            continue;
        }
        seen.add(value);
        normalized.push(value);
    }
    return normalized;
}

function chunkIds(ids: readonly string[], size: number): string[][] {
    const chunks: string[][] = [];
    for (let index = 0; index < ids.length; index += size) {
        chunks.push(ids.slice(index, index + size));
    }
    return chunks;
}

/**
 * 发起（或复用）一个分块探测，并把 id 与分块 key 登记进在途表。
 *
 * 登记先于发请求、也先于任何 await：可见 id 变化会重跑 effect，没有在途表的话
 * 新循环会用另一种分块把还没回来的 id 再请求一遍。
 * 结果照旧写回 scope（即使发起它的循环已经被取代），所以复用方直接 await 即可。
 */
function startAvailabilityChunk(
    scope: LocalWorldAvailabilityScope,
    chunkKey: string,
    chunk: string[],
    groupTags: readonly string[]
): Promise<void> {
    const existing = scope.inflightChunks.get(chunkKey);
    if (existing) {
        return existing;
    }
    let finish: () => void = () => {};
    const request = new Promise<void>((resolve) => {
        finish = resolve;
    });
    for (const id of chunk) {
        scope.inflight.set(id, request);
    }
    scope.inflightChunks.set(chunkKey, request);
    void (async () => {
        try {
            const result = await fetchFavoriteRemoteDetailsChunk(chunkKey, {
                kind: 'world',
                // 同时作为 favoriteIds：后端才会逐个探测这些 id。
                favoriteIds: chunk,
                requestedIds: chunk,
                avatarTags: [],
                groupTags: [...groupTags]
            });
            for (const id of chunk) {
                scope.resolved.add(id);
                const detail = result.data[id];
                const availability = result.availabilityById[id];
                if (detail || availability) {
                    scope.entries.set(id, { detail, availability });
                }
            }
        } catch (error: unknown) {
            // 整块失败（含限流）：标记为已探测但无结果，卡片显示「详情不可用」，
            // 下一个 scope（重载 / 修订号变化）才会重试。
            console.debug(
                '[favorites] local world availability chunk failed:',
                error
            );
            for (const id of chunk) {
                scope.resolved.add(id);
            }
        } finally {
            for (const id of chunk) {
                if (scope.inflight.get(id) === request) {
                    scope.inflight.delete(id);
                }
            }
            if (scope.inflightChunks.get(chunkKey) === request) {
                scope.inflightChunks.delete(chunkKey);
            }
            trimScope(scope);
            // 复用方要等结果落进 scope 之后才投影状态。
            finish();
        }
    })();
    return request;
}

function projectState(
    scope: LocalWorldAvailabilityScope,
    requestedIds: readonly string[],
    status: LoadStatus
): LocalWorldAvailabilityState {
    const data: FavoriteRemoteDetailsById = {};
    const availabilityById: Record<string, string> = {};
    const resolvedIds: string[] = [];
    for (const id of requestedIds) {
        if (scope.resolved.has(id)) {
            resolvedIds.push(id);
        }
        const entry = scope.entries.get(id);
        if (entry?.detail) {
            data[id] = entry.detail;
        }
        if (entry?.availability) {
            availabilityById[id] = entry.availability;
        }
    }
    return { status, data, availabilityById, resolvedIds };
}

function resolveStatus(
    scope: LocalWorldAvailabilityScope,
    requestedIds: readonly string[],
    fallback: LoadStatus
): LoadStatus {
    return requestedIds.some((id) => !scope.resolved.has(id))
        ? 'running'
        : fallback;
}

export function useLocalWorldAvailability({
    ids,
    groupTags = [],
    cacheKey = '',
    enabled = true
}: UseLocalWorldAvailabilityOptions): LocalWorldAvailabilityState {
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const endpoint = useRuntimeStore((state) => state.auth.currentUserEndpoint);
    const remoteDetailsRevision = useFavoriteRevisionStore(
        (state) => state.remoteDetailsRevisionByKind.world
    );
    const worldDetailsRevision = useFavoriteRevisionStore(
        (state) => state.worldDetailsRevision
    );
    const scopeKey = [
        'local-world-availability',
        currentUserId || '',
        endpoint || '',
        cacheKey,
        String(remoteDetailsRevision),
        String(worldDetailsRevision)
    ].join('::');
    const idsKey = useMemo(() => JSON.stringify(normalizeIds(ids)), [ids]);
    const requestedIds = useMemo(() => {
        const parsed: unknown = JSON.parse(idsKey);
        return Array.isArray(parsed)
            ? parsed.filter(
                  (value): value is string => typeof value === 'string'
              )
            : [];
    }, [idsKey]);
    const groupTagsRef = useRef(groupTags);
    useLayoutEffect(() => {
        groupTagsRef.current = groupTags;
    });

    const [stateEntry, setStateEntry] = useState(() => ({
        scopeKey,
        idsKey,
        value: projectState(
            scopeCache(scopeKey),
            requestedIds,
            enabled && requestedIds.length > 0 ? 'running' : 'idle'
        )
    }));
    const state =
        stateEntry.scopeKey === scopeKey && stateEntry.idsKey === idsKey
            ? stateEntry.value
            : projectState(
                  scopeCache(scopeKey),
                  requestedIds,
                  enabled && requestedIds.length > 0 ? 'running' : 'idle'
              );

    useEffect(() => {
        const scope = scopeCache(scopeKey);
        const pending = requestedIds.filter((id) => !scope.resolved.has(id));
        const setState = (value: LocalWorldAvailabilityState) =>
            setStateEntry({ scopeKey, idsKey, value });
        if (!enabled) {
            setState(projectState(scope, requestedIds, 'idle'));
            return;
        }
        if (pending.length === 0) {
            setState(projectState(scope, requestedIds, 'ready'));
            return;
        }

        let active = true;
        // 本轮已经发过请求的 id：结果回来前可能又被 trimScope 清出 resolved，
        // 但同一轮里不重复发。
        const started = new Set<string>();
        setState(projectState(scope, requestedIds, 'running'));
        void (async () => {
            for (;;) {
                if (!active) {
                    return;
                }
                // 已经在途的 id（上一个循环或别的实例发的）只等结果，不再发请求。
                const waiting: Promise<void>[] = [];
                const remaining: string[] = [];
                for (const id of requestedIds) {
                    if (scope.resolved.has(id)) {
                        continue;
                    }
                    const inflight = scope.inflight.get(id);
                    if (inflight) {
                        waiting.push(inflight);
                    } else if (!started.has(id)) {
                        remaining.push(id);
                    }
                }
                const [chunk] = chunkIds(
                    remaining,
                    LOCAL_WORLD_AVAILABILITY_CHUNK_SIZE
                );
                if (chunk?.length) {
                    for (const id of chunk) {
                        started.add(id);
                    }
                    const chunkKey = [scopeKey, 'chunk', chunk.join('|')].join(
                        '::'
                    );
                    waiting.push(
                        startAvailabilityChunk(
                            scope,
                            chunkKey,
                            chunk,
                            groupTagsRef.current
                        )
                    );
                }
                if (!waiting.length) {
                    setState(
                        projectState(
                            scope,
                            requestedIds,
                            resolveStatus(scope, requestedIds, 'ready')
                        )
                    );
                    return;
                }
                await Promise.all(waiting);
                if (!active) {
                    return;
                }
                setState(
                    projectState(
                        scope,
                        requestedIds,
                        resolveStatus(scope, requestedIds, 'ready')
                    )
                );
            }
        })();

        return () => {
            active = false;
        };
    }, [enabled, idsKey, requestedIds, scopeKey]);

    return state;
}
