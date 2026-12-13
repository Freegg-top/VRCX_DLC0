import { commands } from '../bindings';
import { useMobileWorldNameStore } from '../state/mobileWorldNameStore';

/**
 * 移动端世界名解析。
 *
 * 口径与桌面 `accountPresenceService` / `useActivityWorldNames` 一致：
 * `app__world_summaries_get` 只读本地 world 摘要表（不发网络请求），
 * `ownerUserIds` 传 null = 当前活跃会话。
 *
 * - 去重：已解析 / TTL 内尝试过的 worldId 直接跳过；
 * - 批处理：同一渲染周期内的请求合并成一批，单批上限 `BATCH_SIZE`；
 * - 失败降级：命令缺失或抛错时整批记为「已尝试」，行内退回不显示世界名，
 *   不会把好友列表打成错误态。
 */

const BATCH_SIZE = 40;
/** 未命中 / 失败的世界在 10 分钟内不再重试。 */
const MISS_TTL_MS = 10 * 60 * 1000;

const queue = new Set<string>();
let flushScheduled = false;

function scheduleFlush(): void {
    if (flushScheduled) {
        return;
    }
    flushScheduled = true;
    // 微任务合并：同一渲染周期里所有行提出的 worldId 合成一批。
    void Promise.resolve().then(() => {
        void flush();
    });
}

async function resolveChunk(chunk: string[]): Promise<void> {
    const attemptedAt = Date.now();
    try {
        const summaries = await commands.appWorldSummariesGet(chunk, null);
        const names: Record<string, string> = {};
        const attemptedAtById: Record<string, number> = {};
        for (const worldId of chunk) {
            const name = String(summaries?.[worldId]?.name ?? '').trim();
            if (name) {
                names[worldId] = name;
            }
            attemptedAtById[worldId] = attemptedAt;
        }
        useMobileWorldNameStore.getState().mergeNames(names, attemptedAtById);
    } catch (error) {
        console.debug('[mobile-worlds] resolve world names failed:', error);
        useMobileWorldNameStore.getState().markAttempted(chunk, attemptedAt);
    }
}

async function flush(): Promise<void> {
    flushScheduled = false;
    const ids = [...queue];
    queue.clear();
    for (let index = 0; index < ids.length; index += BATCH_SIZE) {
        await resolveChunk(ids.slice(index, index + BATCH_SIZE));
    }
}

/** 请求一批世界名（幂等：已解析 / 近期尝试过的自动跳过）。 */
export function requestMobileWorldNames(worldIds: readonly string[]): void {
    const { namesById, attemptedAtById } = useMobileWorldNameStore.getState();
    const now = Date.now();
    let queued = false;
    for (const rawId of worldIds) {
        const worldId = String(rawId ?? '').trim();
        if (!worldId || namesById[worldId]) {
            continue;
        }
        const attemptedAt = attemptedAtById[worldId];
        if (attemptedAt && now - attemptedAt < MISS_TTL_MS) {
            continue;
        }
        queue.add(worldId);
        queued = true;
    }
    if (queued) {
        scheduleFlush();
    }
}
