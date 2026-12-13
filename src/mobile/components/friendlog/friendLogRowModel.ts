import {
    FRIEND_LOG_TYPES,
    type FriendLogType
} from '@/domain/friends/friendLog';
import { toIsoRangeEnd, toIsoRangeStart } from '@/lib/dateRange';
import { isUserId } from '@/shared/constants/vrchatIds';

import type {
    FriendLogHistoryCursor,
    FriendLogHistoryEntryInput,
    FriendLogHistoryQueryInput,
    FriendLogHistoryRowOutput
} from '../../bindings';

/**
 * 好友日志行的纯逻辑（无 React / 无 IPC）：行归一化、行主键、排序、名称解析、
 * 查询入参与删除入参。
 *
 * 桌面那套在 `src/features/friends/friendLogRows.ts` + `useFriendLogRows.ts`
 * （桌面特性模块，移动端不得 import），这里按同一口径重写移动端需要的最小部分：
 *
 * - 行主键带**归属账号 + 真实 row id**：聚合态不同账号的 rowId 会撞号，
 *   只按 rowId 去重 / 标记删除会把别的账号的同名行一起吃掉；
 * - 游标用后端给的**全局** row id（聚合态是编码后的全局 id），
 *   删除用 `sourceRowId`（该行在自己账号分表里的真实 id）——
 *   `app__friend_log_history_delete` 是按 owner 分表删的；
 * - 「昵称脏值」判定照桌面：行上的 displayName 是 user id / 空 / `Unknown` 时
 *   当作缺失，交给「当前快照」与 `app__friend_log_names_resolve` 去解析。
 */

/** 归一化后的好友日志行（`FriendLogHistoryRowOutput` 的移动端镜像）。 */
export type MobileFriendLogRow = {
    /** 跨账号全局唯一的游标用 row id（单账号 = 真实 row id）。 */
    rowId: number;
    /** 该行在自己账号分表里的真实 row id（行主键 / 删除用）。 */
    sourceRowId: number;
    createdAt: string;
    type: string;
    userId: string;
    displayName: string;
    previousDisplayName: string;
    trustLevel: string;
    previousTrustLevel: string;
    friendNumber: number;
    /** 行所属账号（单账号 = 查询账号；聚合 = 该行所在的 owner 分表）。 */
    ownerUserId: string;
};

export function normalizeFriendLogText(value: unknown): string {
    return typeof value === 'string'
        ? value.trim()
        : String(value ?? '').trim();
}

function toInt(value: unknown): number {
    const parsed = Number.parseInt(String(value ?? 0), 10);
    return Number.isFinite(parsed) ? parsed : 0;
}

/** 后端行 → 移动端行；没有 userId 的行直接丢弃（桌面同口径）。 */
export function normalizeMobileFriendLogRow(
    row: FriendLogHistoryRowOutput | null | undefined
): MobileFriendLogRow | null {
    const userId = normalizeFriendLogText(row?.userId);
    if (!userId) {
        return null;
    }
    return {
        rowId: toInt(row?.rowId),
        sourceRowId: toInt(row?.sourceRowId),
        createdAt: normalizeFriendLogText(row?.createdAt),
        type: normalizeFriendLogText(row?.type),
        userId,
        displayName: normalizeFriendLogText(row?.displayName),
        previousDisplayName: normalizeFriendLogText(row?.previousDisplayName),
        trustLevel: normalizeFriendLogText(row?.trustLevel),
        previousTrustLevel: normalizeFriendLogText(row?.previousTrustLevel),
        friendNumber: toInt(row?.friendNumber),
        ownerUserId: normalizeFriendLogText(row?.ownerUserId)
    };
}

/** 后端行数组 → 移动端行数组（丢掉没有 userId 的行）。 */
export function normalizeMobileFriendLogRows(
    rows: readonly FriendLogHistoryRowOutput[] | null | undefined
): MobileFriendLogRow[] {
    const next: MobileFriendLogRow[] = [];
    for (const row of rows ?? []) {
        const normalized = normalizeMobileFriendLogRow(row);
        if (normalized) {
            next.push(normalized);
        }
    }
    return next;
}

/**
 * 行的唯一标识（带归属账号 + 真实 row id）。
 *
 * 聚合态下不同账号的 rowId 会撞号（各账号分表各自自增），行 key 必须带归属，
 * 否则虚拟列表会出现重复 key（行错位、删除态串行）。
 */
export function getMobileFriendLogRowKey(row: MobileFriendLogRow): string {
    const owner = row.ownerUserId;
    if (row.sourceRowId > 0) {
        return `${owner}:row:${row.sourceRowId}`;
    }
    return `${owner}:composite:${row.createdAt}:${row.type}:${row.userId}`;
}

/** 翻页游标：取该行的**全局** row id（聚合态下后端按它反解 owner 位次）。 */
export function mobileFriendLogCursorOf(
    row: MobileFriendLogRow
): FriendLogHistoryCursor {
    return { createdAt: row.createdAt, rowId: row.rowId };
}

/** 搜索态的排序口径：时间倒序，同时间按全局 row id 倒序（桌面 `sortRows`）。 */
export function sortMobileFriendLogRows(
    rows: readonly MobileFriendLogRow[]
): MobileFriendLogRow[] {
    return [...rows].sort((left, right) => {
        const leftTs = Date.parse(left.createdAt);
        const rightTs = Date.parse(right.createdAt);
        if (
            Number.isFinite(leftTs) &&
            Number.isFinite(rightTs) &&
            leftTs !== rightTs
        ) {
            return rightTs - leftTs;
        }
        return right.rowId - left.rowId;
    });
}

export function isMobileFriendLogType(value: unknown): value is FriendLogType {
    return FRIEND_LOG_TYPES.some((type) => type === value);
}

/** 桌面同款分组（筛选抽屉按这三组陈列类型）。 */
export const MOBILE_FRIEND_LOG_TYPE_GROUPS: ReadonlyArray<{
    labelKey: string;
    types: readonly FriendLogType[];
}> = Object.freeze([
    {
        labelKey: 'friendlog.filter.group_relationships',
        types: ['Friend', 'Unfriend']
    },
    {
        labelKey: 'friendlog.filter.group_requests',
        types: ['FriendRequest', 'CancelFriendRequest']
    },
    {
        labelKey: 'friendlog.filter.group_profile_changes',
        types: ['DisplayName', 'TrustLevel']
    }
]);

/**
 * 行上的 displayName 是否可用。
 *
 * 旧版本会把原始 user id（或界面回填的 id / `Unknown`）写进行里，
 * 这类值一律当作缺失，交给「当前快照」与 `app__friend_log_names_resolve`。
 */
export function resolveFriendLogDisplayNameCandidate(
    value: unknown,
    userId: string
): string {
    const normalized = normalizeFriendLogText(value);
    const normalizedUserId = normalizeFriendLogText(userId);
    if (
        !normalized ||
        normalized === normalizedUserId ||
        normalized === 'Unknown' ||
        isUserId(normalized)
    ) {
        return '';
    }
    return normalized;
}

/** 行 → 展示名（行自带 → 名称表）；都没有时返回空串（界面给「未知用户」）。 */
export function resolveMobileFriendLogDisplayName(
    row: MobileFriendLogRow,
    namesById: Readonly<Record<string, string>>
): string {
    const own = resolveFriendLogDisplayNameCandidate(
        row.displayName,
        row.userId
    );
    if (own) {
        return own;
    }
    return namesById[row.userId] ?? '';
}

/** 需要外部解析名称的 userId（行上的名字不可用、名称表里也没有）。 */
export function collectUnresolvedFriendLogUserIds(
    rows: readonly MobileFriendLogRow[],
    namesById: Readonly<Record<string, string>>
): string[] {
    const seen = new Set<string>();
    const missing: string[] = [];
    for (const row of rows) {
        const userId = row.userId;
        if (!userId || seen.has(userId)) {
            continue;
        }
        seen.add(userId);
        if (resolveFriendLogDisplayNameCandidate(row.displayName, userId)) {
            continue;
        }
        if (namesById[userId]) {
            continue;
        }
        missing.push(userId);
    }
    return missing;
}

/** 客户端关键词过滤（桌面口径：按**解析后的**展示名匹配）。 */
export function filterMobileFriendLogRowsByName(
    rows: readonly MobileFriendLogRow[],
    query: string,
    namesById: Readonly<Record<string, string>>
): MobileFriendLogRow[] {
    const needle = query.trim().toLowerCase();
    if (!needle) {
        return [...rows];
    }
    return rows.filter((row) =>
        resolveMobileFriendLogDisplayName(row, namesById)
            .toLowerCase()
            .includes(needle)
    );
}

export type MobileFriendLogQueryInput = {
    userId: string;
    targetUserId?: string;
    selectedTypes?: readonly string[];
    dateFrom?: string;
    dateTo?: string;
    cursor?: FriendLogHistoryCursor | null;
    limit?: number | null;
};

/**
 * 筛选 → 后端查询入参（桌面 `useFriendLogRows` 的口径）。
 *
 * 关键词**不进后端**（桌面也是在客户端按解析后的名字过滤）；日期区间按本地
 * 零点 / 23:59:59.999 转 ISO。
 */
export function buildMobileFriendLogQuery({
    userId,
    targetUserId = '',
    selectedTypes = [],
    dateFrom = '',
    dateTo = '',
    cursor = null,
    limit = null
}: MobileFriendLogQueryInput): FriendLogHistoryQueryInput {
    const types = Array.from(
        new Set(selectedTypes.map((type) => normalizeFriendLogText(type)))
    ).filter(Boolean);
    return {
        userId: normalizeFriendLogText(userId),
        targetUserId: normalizeFriendLogText(targetUserId),
        types,
        excludedTypes: [],
        dateFrom: toIsoRangeStart(dateFrom),
        dateTo: toIsoRangeEnd(dateTo),
        cursor,
        limit
    };
}

/**
 * 行 → 删除入参。
 *
 * `rowId` 用**真实 row id**（`sourceRowId`）：删除命令按 owner 分表删，
 * 聚合态下的全局 id 在分表里不存在；真实 id 不可用时退回
 * `created_at + type + user_id` 复合键（后端两种都认）。
 */
export function toMobileFriendLogDeleteEntry(
    row: MobileFriendLogRow
): FriendLogHistoryEntryInput {
    return {
        rowId: row.sourceRowId > 0 ? row.sourceRowId : 0,
        createdAt: row.createdAt,
        type: row.type,
        userId: row.userId,
        displayName: row.displayName,
        previousDisplayName: row.previousDisplayName,
        trustLevel: row.trustLevel,
        previousTrustLevel: row.previousTrustLevel,
        friendNumber: row.friendNumber
    };
}

/** 「搜索态」：有关键词或日期区间时后端一次给全量，前端排序（桌面同口径）。 */
export function isMobileFriendLogSearchMode(filters: {
    searchQuery: string;
    dateFrom: string;
    dateTo: string;
}): boolean {
    return Boolean(
        filters.searchQuery.trim() || filters.dateFrom || filters.dateTo
    );
}

/** 当前筛选的生效项数（工具栏角标）。 */
export function countMobileFriendLogFilters(filters: {
    selectedTypes: readonly string[];
    targetUserId: string;
    searchQuery: string;
    dateFrom: string;
    dateTo: string;
}): number {
    let count = 0;
    if (filters.selectedTypes.length) {
        count += 1;
    }
    if (filters.targetUserId) {
        count += 1;
    }
    if (filters.searchQuery.trim()) {
        count += 1;
    }
    if (filters.dateFrom || filters.dateTo) {
        count += 1;
    }
    return count;
}
