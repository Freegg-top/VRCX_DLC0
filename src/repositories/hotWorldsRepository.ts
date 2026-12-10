/**
 * 「热门世界」数据层。
 *
 * 旧版（VRCX_DLC）在 feed.js 里用三条 SQL 聚合 `{prefix}_feed_gps`：
 * 主榜单（Top 20）+ 周期前半/后半的唯一好友数对比（趋势），
 * 以及按世界过滤的好友名单。SQL 已原样移植到 Rust 持久层。
 *
 * 命令链：persistence → outbound-adapters::LocalDataStore →
 * runtime-host-desktop → src-tauri command（与 friend_network 同款）；
 * owner 由后端从活跃会话推导，前端只传 days / worldId。
 *
 * 多账号（第二波）：两个读命令带可选 `ownerUserIds`（聚焦单账号 / 聚合全部），
 * 单账号 / 总开关关时不传参数，仍由后端按活跃会话推导。
 */
import { commands } from '@/platform/tauri/bindings';
import { callWithOwnerScope } from '@/shared/accounts/ownerDataScope';
import { isRecord } from '@/shared/utils/record';
import { getOwnerDataScope } from '@/state/ownerDataScope';

/** 榜单行的趋势：rising / cooling / stable。 */
export type HotWorldTrend = 'rising' | 'cooling' | 'stable';

/** 「热门世界」榜单里的一行。 */
export type HotWorldRow = {
    worldId: string;
    worldName: string;
    /** 好友访问行数。 */
    visitCount: number;
    /** 访问过该世界的不同好友数。 */
    uniqueFriends: number;
    /** 最近一次访问（ISO 字符串）。 */
    lastVisited: string;
    trend: HotWorldTrend;
};

/** Sheet 好友详情里的一位好友。 */
export type HotWorldFriendDetailRow = {
    userId: string;
    displayName: string;
    /** 该好友在这个世界的访问次数。 */
    visitCount: number;
    /** 最近一次访问（ISO 字符串）。 */
    lastVisit: string;
    /**
     * 这条记录所属的本地账号（后端聚合时按「账号 × 好友」成行）。
     * 旧 bindings / 旧数据没有该字段时为空；UI 只在多账号 UI 可见时用它区分来源。
     */
    ownerUserId?: string;
};

function text(value: unknown): string {
    return typeof value === 'string' ? value : '';
}

function count(value: unknown): number {
    const parsed = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

function normalizeTrend(value: unknown): HotWorldTrend {
    return value === 'rising' || value === 'cooling' ? value : 'stable';
}

function normalizeWorldRow(value: unknown): HotWorldRow | null {
    if (!isRecord(value)) {
        return null;
    }
    const worldId = text(value.worldId).trim();
    if (!worldId) {
        return null;
    }
    return {
        worldId,
        worldName: text(value.worldName).trim() || worldId,
        visitCount: count(value.visitCount),
        uniqueFriends: count(value.uniqueFriends),
        lastVisited: text(value.lastVisited),
        trend: normalizeTrend(value.trend)
    };
}

function normalizeFriendRow(value: unknown): HotWorldFriendDetailRow | null {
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
        visitCount: count(value.visitCount),
        lastVisit: text(value.lastVisit),
        // 聚合态按「账号 × 好友」成行，同一好友会出现多次：保留 owner 供 UI 区分来源。
        ownerUserId: text(value.ownerUserId).trim() || undefined
    };
}

async function getHotWorlds(days: number): Promise<HotWorldRow[]> {
    const rows: unknown = await callWithOwnerScope(
        commands.appHotWorldsGet,
        getOwnerDataScope(),
        days
    );
    if (!Array.isArray(rows)) {
        return [];
    }
    return rows
        .map(normalizeWorldRow)
        .filter((row): row is HotWorldRow => row !== null);
}

async function getHotWorldFriendDetail(
    worldId: string,
    days: number
): Promise<HotWorldFriendDetailRow[]> {
    const normalizedWorldId = worldId.trim();
    if (!normalizedWorldId) {
        return [];
    }
    const rows: unknown = await callWithOwnerScope(
        commands.appHotWorldFriendDetail,
        getOwnerDataScope(),
        normalizedWorldId,
        days
    );
    if (!Array.isArray(rows)) {
        return [];
    }
    return rows
        .map(normalizeFriendRow)
        .filter((row): row is HotWorldFriendDetailRow => row !== null);
}

const hotWorldsRepository = Object.freeze({
    getHotWorlds,
    getHotWorldFriendDetail
});

export default hotWorldsRepository;
