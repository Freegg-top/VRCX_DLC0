import type { FriendLogType } from '@/domain/friends/friendLog';
import {
    commands,
    type FriendLogHistoryCursor,
    type FriendLogHistoryEntryInput,
    type FriendLogHistoryQueryInput,
    type FriendLogHistoryRowOutput
} from '@/platform/tauri/bindings';
import { callWithOptionalOwnerScope } from '@/shared/accounts/ownerDataScope';

export interface FriendLogHistoryRow {
    rowId: number;
    created_at: string;
    type: FriendLogType | string;
    userId: string;
    displayName: string;
    friendNumber: number;
    previousDisplayName?: string;
    trustLevel?: string;
    previousTrustLevel?: string;
    /**
     * 行所属账号（聚合态每行都带；单账号路径后端不带 → 缺省）。
     * 行级操作（删除）与行 key 都按它区分，聚合态下不同账号的 rowId 会撞号。
     */
    ownerUserId?: string;
}

interface FriendLogHistoryEntry {
    rowId?: number | string | null;
    created_at?: string | null;
    type?: FriendLogType | string | null;
    userId?: string | null;
    displayName?: string | null;
    friendNumber?: number | string | null;
    previousDisplayName?: string | null;
    trustLevel?: string | null;
    previousTrustLevel?: string | null;
}

interface FriendLogHistoryOptions {
    targetUserId?: string;
    types?: string[];
    excludedTypes?: string[];
    dateFrom?: string;
    dateTo?: string;
    cursor?: FriendLogHistoryCursor | null;
    limit?: number;
    /**
     * 查询范围（多账号）：`null` / 缺省 = 现状单账号（`userId` 选表）；
     * 非空数组 = 合并这些账号的好友日志（后端每行带 `ownerUserId`）。
     */
    ownerUserIds?: string[] | null;
}

type FriendLogHistorySourceRow = FriendLogHistoryRowOutput;

function valueAsInt(value: unknown): number {
    return Number.parseInt(String(value ?? 0), 10) || 0;
}

function normalizeFriendLogHistoryRow(
    row: FriendLogHistorySourceRow
): FriendLogHistoryRow {
    const normalizedRow: FriendLogHistoryRow = {
        rowId: row.rowId,
        created_at: row.createdAt,
        type: row.type,
        userId: row.userId,
        displayName: row.displayName,
        friendNumber: row.friendNumber
    };

    const ownerUserId =
        typeof row.ownerUserId === 'string' ? row.ownerUserId.trim() : '';
    if (ownerUserId) {
        normalizedRow.ownerUserId = ownerUserId;
    }

    if (normalizedRow.type === 'DisplayName') {
        normalizedRow.previousDisplayName = row.previousDisplayName;
    } else if (normalizedRow.type === 'TrustLevel') {
        normalizedRow.trustLevel = row.trustLevel;
        normalizedRow.previousTrustLevel = row.previousTrustLevel;
    }

    return normalizedRow;
}

function normalizeFriendLogHistoryEntryForRuntime(
    entry: FriendLogHistoryEntry | null | undefined
): FriendLogHistoryEntryInput {
    return {
        rowId: valueAsInt(entry?.rowId),
        createdAt: entry?.created_at ?? '',
        type: entry?.type ?? '',
        userId: entry?.userId ?? '',
        displayName: entry?.displayName ?? '',
        previousDisplayName: entry?.previousDisplayName ?? '',
        trustLevel: entry?.trustLevel ?? '',
        previousTrustLevel: entry?.previousTrustLevel ?? '',
        friendNumber: valueAsInt(entry?.friendNumber)
    };
}

// bindings 已带末位 `ownerUserIds`，签名与 ScopedCommand 一致，无需再断言。
const friendLogHistoryQueryCommand = commands.appFriendLogHistoryQuery;

async function getFriendLogHistory(
    userId: string,
    options: FriendLogHistoryOptions = {}
): Promise<FriendLogHistoryRow[]> {
    const normalizedUserId = userId.trim();
    const normalizedTargetUserId = options.targetUserId?.trim() ?? '';
    const normalizedTypes = Array.from(new Set(options.types ?? []));

    const rows = await callWithOptionalOwnerScope(
        friendLogHistoryQueryCommand,
        options.ownerUserIds ?? null,
        {
            userId: normalizedUserId,
            targetUserId: normalizedTargetUserId,
            types: normalizedTypes,
            excludedTypes: options.excludedTypes ?? [],
            dateFrom: options.dateFrom ?? '',
            dateTo: options.dateTo ?? '',
            cursor: options.cursor ?? null,
            limit: options.limit ?? null
        }
    );

    return rows
        .map(normalizeFriendLogHistoryRow)
        .filter((row) => row.userId.trim());
}

async function deleteFriendLogHistory(
    userId: string,
    entry: FriendLogHistoryEntry | null | undefined
) {
    return commands.appFriendLogHistoryDelete(
        userId.trim(),
        normalizeFriendLogHistoryEntryForRuntime(entry)
    );
}

const friendLogHistoryRepository = {
    getFriendLogHistory,
    deleteFriendLogHistory
};

export default friendLogHistoryRepository;
