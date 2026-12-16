import { useCallback, useEffect, useSyncExternalStore } from 'react';

import { normalizeInstanceCounts } from '@/components/user-hover-card/userHoverCardModel';
import vrchatInstanceRepository from '@/repositories/vrchatInstanceRepository';

export type InstancePopulation = NonNullable<
    ReturnType<typeof normalizeInstanceCounts>
>;

export type InstancePopulationFetcher = (
    worldId: string,
    instanceId: string
) => Promise<InstancePopulation | null>;

/**
 * 房间人数的自动刷新间隔。只刷新屏幕上还挂着好友行的房间：行卸载（滚出屏幕）即停，
 * 不会为了看不见的行在后台持续打接口。
 */
export const INSTANCE_POPULATION_REFRESH_MS = 30_000;

/**
 * 房间人数缓存有效期，与刷新间隔一致：TTL 内的重新挂载不重复打接口，
 * 定时刷新到点时缓存刚好过期，可以直接发新请求。
 */
export const INSTANCE_POPULATION_TTL_MS = INSTANCE_POPULATION_REFRESH_MS;

type PopulationEntry = {
    population: InstancePopulation | null;
    fetchedAt: number;
    /** 在途请求：同一房间的其它行直接复用它，不再发第二次。 */
    pending: Promise<InstancePopulation | null> | null;
};

export type InstancePopulationStore = {
    subscribe: (listener: () => void) => () => void;
    getPopulation: (
        worldId: string,
        instanceId: string
    ) => InstancePopulation | null;
    ensurePopulation: (worldId: string, instanceId: string) => void;
    clear: () => void;
};

async function fetchInstancePopulation(
    worldId: string,
    instanceId: string
): Promise<InstancePopulation | null> {
    const response = await vrchatInstanceRepository.getInstance({
        worldId,
        instanceId
    });
    return normalizeInstanceCounts(response.json);
}

function populationKey(worldId: string, instanceId: string) {
    return `${worldId}:${instanceId}`;
}

/**
 * 房间人数的模块级缓存（按 worldId:instanceId）。
 *
 * 侧栏好友行可能成百上千、且同一房间里往往坐着好几个好友，逐行打接口既慢又吵：
 * 这里按房间去重 —— 同一 key 只有一条在途请求，60 秒内的重新挂载（滚动出屏再回来）
 * 直接读缓存。失败也记一笔，避免行反复挂载时对着坏接口重试。
 */
export function createInstancePopulationStore({
    fetchPopulation = fetchInstancePopulation,
    now = () => Date.now(),
    ttlMs = INSTANCE_POPULATION_TTL_MS
}: {
    fetchPopulation?: InstancePopulationFetcher;
    now?: () => number;
    ttlMs?: number;
} = {}): InstancePopulationStore {
    const entries = new Map<string, PopulationEntry>();
    const listeners = new Set<() => void>();

    function emit() {
        // Set 迭代期间允许增删：回调里取消订阅的监听器不会再被调用。
        for (const listener of listeners) {
            listener();
        }
    }

    function getPopulation(worldId: string, instanceId: string) {
        return (
            entries.get(
                populationKey(worldId?.trim() ?? '', instanceId?.trim() ?? '')
            )?.population ?? null
        );
    }

    function ensurePopulation(worldId: string, instanceId: string) {
        const normalizedWorldId = worldId?.trim() ?? '';
        const normalizedInstanceId = instanceId?.trim() ?? '';
        if (!normalizedWorldId || !normalizedInstanceId) {
            return;
        }
        const key = populationKey(normalizedWorldId, normalizedInstanceId);
        const entry = entries.get(key);
        if (entry?.pending) {
            return;
        }
        if (entry && now() - entry.fetchedAt < ttlMs) {
            return;
        }
        const settle = (population: InstancePopulation | null) => {
            entries.set(key, { population, fetchedAt: now(), pending: null });
            emit();
            return population;
        };
        const pending = fetchPopulation(normalizedWorldId, normalizedInstanceId)
            .then(settle)
            .catch((error) => {
                console.debug(
                    '[instance-population] load instance population failed:',
                    error
                );
                return settle(null);
            });
        // 重新请求期间继续显示旧值，避免徽标闪烁。
        entries.set(key, {
            population: entry?.population ?? null,
            fetchedAt: entry?.fetchedAt ?? 0,
            pending
        });
    }

    function subscribe(listener: () => void) {
        listeners.add(listener);
        return () => {
            listeners.delete(listener);
        };
    }

    function clear() {
        entries.clear();
        emit();
    }

    return { subscribe, getPopulation, ensurePopulation, clear };
}

const instancePopulationStore = createInstancePopulationStore();

/** 测试用：清空模块级缓存，避免用例之间互相读到对方的房间人数。 */
export function resetInstancePopulationStore() {
    instancePopulationStore.clear();
}

/**
 * 某房间当前人数（`nUsers/capacity`，容量未知时只有人数）。
 *
 * 加载中与失败都返回 null —— 行上不渲染占位，避免高度抖动。
 */
export function useInstancePopulation(
    worldId: string,
    instanceId: string,
    enabled: boolean
): InstancePopulation | null {
    const normalizedWorldId = worldId?.trim() ?? '';
    const normalizedInstanceId = instanceId?.trim() ?? '';
    const active =
        enabled && Boolean(normalizedWorldId) && Boolean(normalizedInstanceId);
    const getSnapshot = useCallback(
        () =>
            active
                ? instancePopulationStore.getPopulation(
                      normalizedWorldId,
                      normalizedInstanceId
                  )
                : null,
        [active, normalizedInstanceId, normalizedWorldId]
    );
    const population = useSyncExternalStore(
        instancePopulationStore.subscribe,
        getSnapshot,
        getSnapshot
    );

    useEffect(() => {
        if (!active) {
            return undefined;
        }
        instancePopulationStore.ensurePopulation(
            normalizedWorldId,
            normalizedInstanceId
        );
        // 房间里的人来了又走：行还挂着就定时重取，否则人数会一直停在首次加载的值。
        const timer = window.setInterval(() => {
            instancePopulationStore.ensurePopulation(
                normalizedWorldId,
                normalizedInstanceId
            );
        }, INSTANCE_POPULATION_REFRESH_MS);
        return () => {
            window.clearInterval(timer);
        };
    }, [active, normalizedInstanceId, normalizedWorldId]);

    return population;
}
