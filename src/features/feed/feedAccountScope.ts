import {
    getFeedRowCreatedAtMs,
    normalizeFeedId
} from '@/components/feed/feedRows';
import type { FeedRow } from '@/components/feed/feedTypes';
import { resolveAccountScopeMode } from '@/shared/accounts/accountScopePolicy';
import type { AccountRecord } from '@/shared/accounts/identity';

/**
 * Feed 的账号归属与合流范围。
 *
 * 合流态（`owner_user_ids` 非空）由后端一次查询完成跨账号合并：行上带
 * `owner_user_id`，翻页用后端返回的全局游标（编码 id，账号位次按 user id
 * 排序），前端只负责按时间重排与窗口裁剪。本文件只放纯函数，IO 在
 * useFeedRows / repository。
 */

/**
 * 行归属账号。
 *
 * 合流查询的行带 `owner_user_id`；单账号查询（`owner_user_ids = None`）的行
 * 该列为 NULL，此时视为当前登录账号 —— 与 Rust 侧 live 匹配门的宽容语义一致。
 */
export function resolveFeedRowOwnerId(
    row: FeedRow | null | undefined,
    currentUserId: string | null | undefined
): string {
    return normalizeFeedId(row?.ownerUserId) || normalizeFeedId(currentUserId);
}

/**
 * Feed 查询的账号范围。
 *
 * - `single`：现有单账号查询（账号数 <2，或聚焦的就是当前账号）——零改动。
 * - `multi`：一次跨账号合流查询（聚焦其它账号，或合流且账号数 ≥2），
 *   `ownerUserIds` 在整页翻页期间必须保持不变。
 */
export type FeedAccountScope =
    | { kind: 'single' }
    | { kind: 'multi'; ownerUserIds: string[] };

/** 账号是否有可查的动态数据；摘要未知（降级路径）时按有数据处理。 */
export function accountHasFeedData(account: AccountRecord): boolean {
    return account.feedCount === null || account.feedCount > 0;
}

/**
 * 解析 Feed 的账号范围。
 *
 * 三态判定（聚焦 / 聚合 / 单账号）走 accountScopePolicy，与 ownerDataScope /
 * 通知 / 玩家管理同源；这里只保留 Feed 自己的差异化细节：
 *
 * - 聚焦态只查聚焦账号（聚焦的就是当前账号时复用现有单账号查询，零改动）；
 * - 聚合态只把「有数据」的账号放进 `ownerUserIds`（当前活跃账号始终参与，
 *   保证实时行有归属）。
 */
export function resolveFeedAccountScope({
    accounts,
    focusedUserId,
    currentUserId
}: {
    accounts: readonly AccountRecord[];
    focusedUserId: string | null;
    currentUserId: string | null | undefined;
}): FeedAccountScope {
    const current = normalizeFeedId(currentUserId);
    const focused = normalizeFeedId(focusedUserId);
    // 调用方（useFeedRows）在多账号 UI 不可见时传空账号列表并清空聚焦态，
    // 所以「账号数 ≥ 2」在这里等价于「多账号 UI 可见」。
    const mode = resolveAccountScopeMode({
        multiAccountUi: accounts.length >= 2,
        focusedUserId
    });

    if (mode === 'single') {
        return { kind: 'single' };
    }

    if (mode === 'focused') {
        // 聚焦当前账号等价于现有单账号查询，保持零改动。
        return focused === current
            ? { kind: 'single' }
            : { kind: 'multi', ownerUserIds: [focused] };
    }

    const ownerUserIds: string[] = [];
    const pushOwner = (userId: string) => {
        const normalized = normalizeFeedId(userId);
        if (normalized && !ownerUserIds.includes(normalized)) {
            ownerUserIds.push(normalized);
        }
    };
    for (const account of accounts) {
        if (accountHasFeedData(account)) {
            pushOwner(account.userId);
        }
    }
    pushOwner(current);

    // 全部账号都没有数据时回落到现有单账号查询（仍能看到当前账号的实时行）。
    if (ownerUserIds.length === 0) {
        return { kind: 'single' };
    }
    return { kind: 'multi', ownerUserIds };
}

/**
 * 单账号范围下的行归属归一（纯显示层，不改入参）。
 *
 * 单账号查询（`owner_user_ids = None`）的持久化行 `owner_user_id` 为 NULL，
 * 而实时推送的行带 owner —— 来源列纹章只在实时行显示。单账号范围下空 owner
 * 一律视为该账号本身（与 resolveFeedRowOwnerId 的宽容语义一致）；
 * 已有值的行（含合流态带 owner 的行）原样保留。ownerUserId 为空时整体原样返回。
 */
export function fillSingleScopeRowOwners(
    rows: readonly FeedRow[],
    ownerUserId: string | null | undefined
): FeedRow[] {
    const fallbackOwner = normalizeFeedId(ownerUserId);
    if (!fallbackOwner) {
        return [...rows];
    }
    let changed = false;
    const nextRows = rows.map((row) => {
        // 只补空 owner（null / undefined / 空白串），已有值不动。
        if (normalizeFeedId(row?.ownerUserId)) {
            return row;
        }
        changed = true;
        return { ...row, ownerUserId: fallbackOwner };
    });
    return changed ? nextRows : [...rows];
}

function resolveRowId(row: FeedRow): number {
    return typeof row.rowId === 'number' ? row.rowId : Number.NEGATIVE_INFINITY;
}

/**
 * 归并比较器：created_at DESC，同一时间按 rowId DESC，再按归属账号兜底保证确定性。
 *
 * 合流行的 `rowId` 是后端编码的跨账号全局 id（高位账号位次、低位真实 id），
 * 降序与后端的 `source_rank DESC → owner_user_id DESC → 真实 id DESC` 同构；
 * 单账号行仍是真实 row id，行为与历史一致。
 */
export function compareFeedRowsByRecency(
    left: FeedRow,
    right: FeedRow
): number {
    const timeDiff = getFeedRowCreatedAtMs(right) - getFeedRowCreatedAtMs(left);
    if (timeDiff !== 0) {
        return timeDiff;
    }
    const rowIdDiff = resolveRowId(right) - resolveRowId(left);
    if (rowIdDiff !== 0) {
        return rowIdDiff;
    }
    return normalizeFeedId(left.ownerUserId).localeCompare(
        normalizeFeedId(right.ownerUserId)
    );
}

/** 客户端归并：按时间倒序排好（不改动入参）。 */
export function mergeFeedRowsByRecency(rows: readonly FeedRow[]): FeedRow[] {
    return [...rows].sort(compareFeedRowsByRecency);
}
