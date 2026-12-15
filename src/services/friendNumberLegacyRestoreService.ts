import { commands } from '@/platform/tauri/bindings';
import type {
    FriendNumberLegacyRestorePreview,
    FriendNumberLegacyRestoreResult
} from '@/platform/tauri/bindings';
import { throwIfAccountBoundActionLocked } from '@/services/accountBoundActionGuard';
import { isRecord } from '@/shared/utils/record';

/**
 * 「从老版数据恢复好友序号」的命令封装（检查 + 执行）。
 *
 * 后端命令（bindings 已生成，返回类型就是下面的两个）：
 *
 * - `app__friend_numbers_legacy_restore_preview(actingUserId: string)`
 * - `app__friend_numbers_legacy_restore_apply(actingUserId: string)`
 *
 * 两个命令都按 **acting 账号**执行：apply 会改写该账号的好友序号并先备份数据库，
 * 所以聚合态一律拦下（UI 入口已禁用，这里在发命令前再拦一道）。
 */

export type {
    FriendNumberLegacyRestorePreview,
    FriendNumberLegacyRestoreResult
};

/** 不经过后端就能判定的失败原因（UI 据此给本地化文案）。 */
export type FriendNumberLegacyRestoreFailureReason =
    | 'no_account'
    | 'invalid_result';

export class FriendNumberLegacyRestoreError extends Error {
    readonly reason: FriendNumberLegacyRestoreFailureReason;

    constructor(reason: FriendNumberLegacyRestoreFailureReason) {
        super(`friend numbers legacy restore failed: ${reason}`);
        this.name = 'FriendNumberLegacyRestoreError';
        this.reason = reason;
    }
}

function toCount(value: unknown): number {
    const parsed = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

function toText(value: unknown): string | null {
    if (typeof value !== 'string') {
        return null;
    }
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
}

/** 清洗 preview 返回值；形状不合法（null / 非对象）时抛错，绝不假装「可恢复 0 位」。 */
export function normalizeLegacyRestorePreview(
    value: unknown
): FriendNumberLegacyRestorePreview {
    if (!isRecord(value)) {
        throw new FriendNumberLegacyRestoreError('invalid_result');
    }
    return {
        available: value.available === true,
        reason: toText(value.reason),
        legacyDbPath: toText(value.legacyDbPath),
        matched: toCount(value.matched),
        toChange: toCount(value.toChange),
        unchanged: toCount(value.unchanged),
        targetOnly: toCount(value.targetOnly),
        legacyOnly: toCount(value.legacyOnly),
        invalidSource: toCount(value.invalidSource),
        conflicts: toCount(value.conflicts),
        currentMax: toCount(value.currentMax),
        legacyMax: toCount(value.legacyMax),
        historyMax: toCount(value.historyMax),
        counter: toCount(value.counter)
    };
}

/** 清洗 apply 返回值；形状不合法时抛错。 */
export function normalizeLegacyRestoreResult(
    value: unknown
): FriendNumberLegacyRestoreResult {
    if (!isRecord(value)) {
        throw new FriendNumberLegacyRestoreError('invalid_result');
    }
    return {
        total: toCount(value.total),
        changed: toCount(value.changed),
        keptTargetOnly: toCount(value.keptTargetOnly),
        reassigned: toCount(value.reassigned),
        backupPath: toText(value.backupPath)
    };
}

function resolveActingUserId(actingUserId: string): string {
    throwIfAccountBoundActionLocked();
    const userId = actingUserId.trim();
    if (!userId) {
        throw new FriendNumberLegacyRestoreError('no_account');
    }
    return userId;
}

/** 只读检查：老版数据是否可用、能恢复多少位。不改任何数据。 */
export async function previewFriendNumberLegacyRestore(
    actingUserId: string
): Promise<FriendNumberLegacyRestorePreview> {
    const userId = resolveActingUserId(actingUserId);
    return normalizeLegacyRestorePreview(
        await commands.appFriendNumbersLegacyRestorePreview(userId)
    );
}

/** 真正执行：后端会先备份数据库，再把该账号的好友序号改回老号。 */
export async function applyFriendNumberLegacyRestore(
    actingUserId: string
): Promise<FriendNumberLegacyRestoreResult> {
    const userId = resolveActingUserId(actingUserId);
    return normalizeLegacyRestoreResult(
        await commands.appFriendNumbersLegacyRestoreApply(userId)
    );
}
