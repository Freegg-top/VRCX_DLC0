/**
 * 「群组中的好友」后台任务的限速与 429 熔断。
 *
 * v-next 没有现成的 rate limiter（`src/lib/useThrottledValue` 只是 UI 节流），
 * 这里按旧版 `createRateLimiter({ limitPerInterval: 1, intervalMs: 1000 })` +
 * `groupApiBreaker` 的语义实现一个模块级版本：
 * - 全局 1 次请求/秒：好友群组快照拉取与群组成员数补拉共用同一个槽位，
 *   避免两条后台链路叠加把群组接口打到限流；
 * - 任一请求 429 → 全部群组后台任务统一冷却（60s 起，连续 429 翻倍，上限 15 分钟），
 *   任一请求成功即重置。
 */
import { isRecord } from '@/shared/utils/record';

/** 可调参数（测试里把间隔压到 0，避免真的等秒）。 */
export const friendGroupsPacing = {
    /** 两次群组接口请求之间的最小间隔。 */
    intervalMs: 1000,
    /** 429 冷却基数与上限（指数退避）。 */
    cooldownBaseMs: 60_000,
    cooldownMaxMs: 15 * 60_000,
    maxCooldownLevel: 4,
    /** 冷却期间的轮询步长。 */
    cooldownPollMs: 1000,
    /** 单个任务等待冷却的最长时间，超时放弃本轮（旧版 20 分钟上限）。 */
    waitDeadlineMs: 20 * 60_000
};

let nextSlotAt = 0;
let cooldownUntil = 0;
let cooldownLevel = 0;

export function sleep(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
        setTimeout(resolve, Math.max(0, ms));
    });
}

/**
 * 预约下一个请求槽位（1 次/秒）。并发调用会拿到互不重叠的槽位，
 * 因此不需要额外的队列锁。
 */
export async function waitForApiSlot(): Promise<void> {
    const now = Date.now();
    const start = Math.max(now, nextSlotAt);
    nextSlotAt = start + Math.max(0, friendGroupsPacing.intervalMs);
    const wait = start - now;
    if (wait > 0) {
        await sleep(wait);
    }
}

export function isGroupApiCoolingDown(): boolean {
    return Date.now() < cooldownUntil;
}

/** 记录一次 429：已在冷却中则升级退避等级，否则从基数重新开始。 */
export function markGroupApi429(): void {
    const wasCoolingDown = isGroupApiCoolingDown();
    cooldownLevel = wasCoolingDown
        ? Math.min(cooldownLevel + 1, friendGroupsPacing.maxCooldownLevel)
        : 0;
    const backoffMs = Math.min(
        friendGroupsPacing.cooldownBaseMs * 2 ** cooldownLevel,
        friendGroupsPacing.cooldownMaxMs
    );
    cooldownUntil = Date.now() + backoffMs;
}

export function markGroupApiSuccess(): void {
    cooldownLevel = 0;
    cooldownUntil = 0;
}

/** 登出 / 切换账号时清空限速与熔断状态。 */
export function resetFriendGroupsPacing(): void {
    nextSlotAt = 0;
    cooldownUntil = 0;
    cooldownLevel = 0;
}

/**
 * 识别群组接口的 429。
 *
 * v-next 的错误有两种形态：`VrchatRequestError`（带 `status`）与
 * `PlatformCommandError`（带 `statusCode`）；响应头不透出，故读不到
 * Retry-After，只能按退避等级冷却。
 */
export function isRateLimitedError(error: unknown): boolean {
    if (isRecord(error)) {
        if (error.status === 429 || error.statusCode === 429) {
            return true;
        }
    }
    const message =
        error instanceof Error ? error.message : String(error ?? '');
    return message.includes('429');
}
