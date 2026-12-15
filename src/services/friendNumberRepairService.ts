import { commands } from '@/platform/tauri/bindings';
import { throwIfAccountBoundActionLocked } from '@/services/accountBoundActionGuard';
import { isRecord } from '@/shared/utils/record';

/**
 * 「按 VRChat 官方好友序重新编号」的命令封装。
 *
 * 后端命令：`app__friend_numbers_repair(actingUserId: string)`
 * → `{ total, renumbered, changed, appended, orderedCount }`：
 * 按 `currentUser.friends` 的官方好友序重新给**该账号**的好友编号，已有的号会被重排。
 * `renumbered` 是命中官方好友序的人数，`changed` 才是序号真正被改动的人数。
 * 老用户迁移后后端会自动修一次，这里是给用户的手动兜底入口。
 *
 * 用带类型的局部别名调用（与 favoriteImportService / dlcxWatch 同一手法）：
 * 命令不存在时（旧版本、测试替身）返回 `null`，界面给「当前版本还不支持」
 * 的提示，而不是抛「不是函数」。
 */

/** 重新编号的结构化结果（计数一律是非负整数）。 */
export type FriendNumberRepairResult = {
    /** 该账号的好友总数。 */
    total: number;
    /** 命中官方好友序、拿到 `1..=N` 编号的好友数。 */
    renumbered: number;
    /** 编号**真正被改动**的好友数（界面上「调整了 N 位」用的是这个）。 */
    changed: number;
    /** 排在官方好友序之后、补在末尾的好友数。 */
    appended: number;
    /** 官方好友序（`currentUser.friends`）给出的位置数。 */
    orderedCount: number;
};

/** 不经过后端就能判定的失败原因（UI 据此给本地化文案）。 */
export type FriendNumberRepairFailureReason =
    | 'no_account'
    | 'command_unavailable'
    | 'invalid_result';

export class FriendNumberRepairError extends Error {
    readonly reason: FriendNumberRepairFailureReason;

    constructor(reason: FriendNumberRepairFailureReason) {
        super(`friend numbers repair failed: ${reason}`);
        this.name = 'FriendNumberRepairError';
        this.reason = reason;
    }
}

/** bindings 生成后的正式签名（命令级尾参 `actingUserId`，不是 input 字段）。 */
type FriendNumbersRepairCommand = (actingUserId: string) => Promise<unknown>;

function friendNumbersRepairCommand(): FriendNumbersRepairCommand | null {
    const candidate = (commands as unknown as Record<string, unknown>)
        .appFriendNumbersRepair;
    return typeof candidate === 'function'
        ? (candidate as FriendNumbersRepairCommand)
        : null;
}

function toCount(value: unknown): number {
    const parsed = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

/** 清洗命令返回值；形状不合法（null / 非对象）时抛错，绝不假装「共 0 位」。 */
export function normalizeFriendNumberRepairResult(
    value: unknown
): FriendNumberRepairResult {
    if (!isRecord(value)) {
        throw new FriendNumberRepairError('invalid_result');
    }
    return {
        total: toCount(value.total),
        renumbered: toCount(value.renumbered),
        changed: toCount(value.changed),
        appended: toCount(value.appended),
        orderedCount: toCount(value.orderedCount)
    };
}

/**
 * 以 `actingUserId` 的身份重新编号该账号的好友编号。
 *
 * 聚合态只读：重排会改写某个账号的数据，必须以聚焦账号的身份执行，
 * UI 入口已禁用，这里在真正发命令前再拦一道（与其它账号绑定动作一致）。
 */
export async function repairFriendNumbers(
    actingUserId: string
): Promise<FriendNumberRepairResult> {
    throwIfAccountBoundActionLocked();
    const userId = actingUserId.trim();
    if (!userId) {
        throw new FriendNumberRepairError('no_account');
    }
    const command = friendNumbersRepairCommand();
    if (!command) {
        throw new FriendNumberRepairError('command_unavailable');
    }
    return normalizeFriendNumberRepairResult(await command(userId));
}
