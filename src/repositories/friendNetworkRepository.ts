/**
 * 「好友的好友」数据层。
 *
 * 旧版（VRCX_DLC）用两张按账号前缀分表的 SQLite 表：
 * - `{prefix}_friend_network_user`（user_id, mutual_ids, last_fetched_at, opted_out）
 * - `{prefix}_friend_network_owner`（owner_id, display_name, last_seen）
 * 以及一条全量日志聚合查询（gamelog_join_leave 的 OnPlayerJoined 去重）。
 *
 * 命令链：persistence → outbound-adapters::LocalDataStore → runtime-host-desktop
 * → src-tauri command（与 watched_users 同款）；owner 由后端从活跃会话推导。
 *
 * 多账号（第二波）：两个读命令带可选 `ownerUserIds` —— 聚焦只查该账号、
 * 聚合合并全部账号；单账号 / 总开关关时不传参数，仍由后端按活跃会话推导。
 * 写命令（save）仍是单账号写，保持不传。
 */
import { commands } from '@/platform/tauri/bindings';
import { callWithOwnerScope } from '@/shared/accounts/ownerDataScope';
import { isRecord } from '@/shared/utils/record';
import { getOwnerDataScope } from '@/state/ownerDataScope';

/** 日志里同房遇到过、且还不是好友的玩家（旧版 getMetUsers 的行）。 */
export type FriendNetworkMetUserRow = {
    userId: string;
    displayName: string;
    /** 同房次数（COUNT(DISTINCT location)）。 */
    joinCount: number;
    /** 上次同房时间（ISO 字符串）。 */
    lastSeen: string;
};

/** 已持久化的反查结果（旧版 getAnalyzedUsers 的行）。 */
export type FriendNetworkAnalysisRow = {
    userId: string;
    /** TA 是我哪些好友的好友。 */
    friendIds: string[];
    lastFetchedAt: string;
    /** 对方关闭了共同好友显示（403/404），视为最终答案。 */
    optedOut: boolean;
};

export type FriendNetworkAnalysisSaveInput = {
    userId: string;
    friendIds: string[];
    optedOut: boolean;
};

function text(value: unknown): string {
    return typeof value === 'string' ? value : '';
}

function count(value: unknown): number {
    const parsed = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

function stringList(value: unknown): string[] {
    if (!Array.isArray(value)) {
        return [];
    }
    const seen = new Set<string>();
    const ids: string[] = [];
    for (const entry of value) {
        const id = text(entry).trim();
        if (!id || seen.has(id)) {
            continue;
        }
        seen.add(id);
        ids.push(id);
    }
    return ids;
}

function normalizeMetUserRow(value: unknown): FriendNetworkMetUserRow | null {
    if (!isRecord(value)) {
        return null;
    }
    const userId = text(value.userId).trim();
    if (!userId) {
        return null;
    }
    return {
        userId,
        displayName: text(value.displayName).trim() || userId,
        joinCount: count(value.joinCount),
        lastSeen: text(value.lastSeen)
    };
}

function normalizeAnalysisRow(value: unknown): FriendNetworkAnalysisRow | null {
    if (!isRecord(value)) {
        return null;
    }
    const userId = text(value.userId).trim();
    if (!userId) {
        return null;
    }
    return {
        userId,
        friendIds: stringList(value.friendIds),
        lastFetchedAt: text(value.lastFetchedAt),
        optedOut: value.optedOut === true
    };
}

async function getMetUsers(): Promise<FriendNetworkMetUserRow[]> {
    const rows: unknown = await callWithOwnerScope(
        commands.appFriendNetworkMetUsersGet,
        getOwnerDataScope()
    );
    if (!Array.isArray(rows)) {
        return [];
    }
    return rows
        .map(normalizeMetUserRow)
        .filter((row): row is FriendNetworkMetUserRow => row !== null);
}

async function getAnalysis(): Promise<FriendNetworkAnalysisRow[]> {
    const rows: unknown = await callWithOwnerScope(
        commands.appFriendNetworkAnalysisGet,
        getOwnerDataScope()
    );
    if (!Array.isArray(rows)) {
        return [];
    }
    return rows
        .map(normalizeAnalysisRow)
        .filter((row): row is FriendNetworkAnalysisRow => row !== null);
}

async function saveAnalysis(
    input: FriendNetworkAnalysisSaveInput
): Promise<void> {
    const userId = input.userId.trim();
    if (!userId) {
        return;
    }
    // 反查结果写归属账号：聚焦时写该账号，聚合/单账号缺省（活跃会话）。
    const scope = getOwnerDataScope();
    await commands.appFriendNetworkAnalysisSave(
        {
            userId,
            friendIds: stringList(input.friendIds),
            optedOut: input.optedOut === true
        },
        scope && scope.length === 1 ? scope[0] : null
    );
}

const friendNetworkRepository = Object.freeze({
    getMetUsers,
    getAnalysis,
    saveAnalysis
});

export default friendNetworkRepository;
