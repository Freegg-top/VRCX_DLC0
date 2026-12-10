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
 *
 * 世界名补全：历史数据里有一部分行的 `world_name` 存的就是世界 ID 本身（或为空），
 * 榜单上会直接显示 `wrld_***`。这里用一次批量 `appWorldSummariesGet`
 * （只读本地库、不发网络请求）按当前 owner scope 补名：
 * 榜单不等待解析结果，解析回来后由页面状态局部更新；查不到就保持 ID 并给提示。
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
    /**
     * `worldName` 其实是世界 ID（后端 `world_name` 为空，或存的就是 `wrld_xxx`）。
     *
     * true 时 UI 先照常显示这串 ID，并在 title 里给出「名称未缓存」提示；
     * 批量解析回来后仓储层把它翻成 false（见 `applyResolvedWorldNames`）。
     * 缺省按 false 处理 —— 旧数据 / 其它构造方不必补这个字段。
     */
    worldNameIsId?: boolean;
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

/** 世界 ID 形态：`wrld_` 开头（大小写不敏感）。 */
const WORLD_ID_PATTERN = /^wrld_/i;

/** 这串文本是不是其实存的是世界 ID（`wrld_xxx`）。 */
export function isWorldIdLikeName(value: unknown): boolean {
    const name = text(value).trim();
    return name !== '' && WORLD_ID_PATTERN.test(name);
}

/** 需要解析真实世界名：后端没给名字（空），或给的就是世界 ID 本身。 */
export function needsWorldNameResolution(value: unknown): boolean {
    return text(value).trim() === '' || isWorldIdLikeName(value);
}

function normalizeWorldRow(value: unknown): HotWorldRow | null {
    if (!isRecord(value)) {
        return null;
    }
    const worldId = text(value.worldId).trim();
    if (!worldId) {
        return null;
    }
    const rawName = text(value.worldName).trim();
    return {
        worldId,
        // 缺名先回落成 ID（榜单口径不变），worldNameIsId 告诉 UI 这不是真名字。
        worldName: rawName || worldId,
        worldNameIsId: needsWorldNameResolution(rawName),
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

/**
 * 批量解析世界名（一次请求，不逐行打）。
 *
 * 走本地 world 摘要缓存 `appWorldSummariesGet`，按当前 owner scope 查
 * （单账号 / 聚焦 / 聚合与榜单同口径），不发网络请求。
 *
 * - 只有拿到「真名字」的世界才进结果：摘要缺失、名字为空、或缓存里的名字
 *   本身还是 ID 形态（脏数据）都当作没解析到，由 UI 保持显示 ID + 提示。
 * - 命令失败不抛：返回空 Map，页面继续显示 ID（不为了一个名字打断榜单）。
 */
async function resolveWorldNames(
    worldIds: readonly string[]
): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    const pendingIds = [
        ...new Set(worldIds.map((worldId) => text(worldId).trim()))
    ].filter((worldId) => worldId !== '');
    if (pendingIds.length === 0) {
        return names;
    }
    let summaries: Awaited<ReturnType<typeof commands.appWorldSummariesGet>>;
    try {
        summaries = await callWithOwnerScope(
            commands.appWorldSummariesGet,
            getOwnerDataScope(),
            pendingIds
        );
    } catch (error) {
        console.warn('[hot-worlds] failed to resolve world names:', error);
        return names;
    }
    for (const worldId of pendingIds) {
        const name = text(summaries?.[worldId]?.name).trim();
        if (name && !isWorldIdLikeName(name)) {
            names.set(worldId, name);
        }
    }
    return names;
}

/**
 * 把解析回来的名字并回榜单行（纯函数，供页面状态做局部更新）。
 *
 * 解析不到的行原样返回：继续显示 ID，且 `worldNameIsId` 保持 true，
 * UI 据此给「名称未缓存」提示。没有可并入的名字时返回同一个数组引用，
 * 不触发无谓的重渲染。
 */
export function applyResolvedWorldNames(
    rows: HotWorldRow[],
    names: ReadonlyMap<string, string>
): HotWorldRow[] {
    if (names.size === 0) {
        return rows;
    }
    return rows.map((row) => {
        const name = names.get(row.worldId);
        if (!name || (row.worldName === name && !row.worldNameIsId)) {
            return row;
        }
        return { ...row, worldName: name, worldNameIsId: false };
    });
}

const hotWorldsRepository = Object.freeze({
    getHotWorlds,
    getHotWorldFriendDetail,
    resolveWorldNames
});

export default hotWorldsRepository;
