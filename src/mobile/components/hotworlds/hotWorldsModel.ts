import { isRecord } from '@/shared/utils/record';

/**
 * 「热门世界」图表页的纯逻辑（移动端）。
 *
 * 桌面这一页的数据层是 `src/repositories/hotWorldsRepository.ts`，但它的 import 闭包里
 * 带着桌面 bindings（`@/platform/tauri/bindings`）与桌面 `ownerDataScope`，手机端不能引入
 * （见 `src/mobile/importBoundary.test.ts`），所以命令由
 * `runtime/mobileHotWorldsController.ts` 经 `../bindings` 直接调，行归一化 / 世界名补全
 * 按**同一套规则**在这里重写一份。
 *
 * 后端口径（`crates/persistence/src/hot_worlds.rs`）：
 * - 榜单按 `unique_friends DESC, visit_count DESC` 排序后 `LIMIT 20`；
 * - `trend` 比较所选周期前半段与后半段的唯一好友数（rising / cooling / stable）；
 * - 好友详情按 (账号 × 好友) 成行，`visit_count DESC`。
 */

/** 榜单行的趋势：rising / cooling / stable。 */
export type MobileHotWorldTrend = 'rising' | 'cooling' | 'stable';

/** 「热门世界」榜单里的一行。 */
export type MobileHotWorldRow = {
    worldId: string;
    worldName: string;
    /**
     * `worldName` 其实是世界 ID（后端 `world_name` 存的就是 `wrld_xxx`）。
     *
     * true 时界面照常显示这串 ID 并给「名称未缓存」提示；批量解析回来后
     * 由 `applyMobileResolvedWorldNames` 翻成 false。
     */
    worldNameIsId: boolean;
    /** 好友访问行数。 */
    visitCount: number;
    /** 访问过该世界的不同好友数。 */
    uniqueFriends: number;
    /** 最近一次访问（ISO 字符串）。 */
    lastVisited: string;
    trend: MobileHotWorldTrend;
};

/** 好友详情面板里的一位好友。 */
export type MobileHotWorldFriendRow = {
    userId: string;
    displayName: string;
    /** 该好友在这个世界的访问次数。 */
    visitCount: number;
    /** 最近一次访问（ISO 字符串）。 */
    lastVisit: string;
    /** 这条记录所属的本地账号（聚合态按「账号 × 好友」成行）；未知为空串。 */
    ownerUserId: string;
};

/** 可选周期（天），与桌面 `HOT_WORLD_DAY_OPTIONS` 一致。 */
export const MOBILE_HOT_WORLD_DAY_OPTIONS = [7, 30, 90] as const;

export type MobileHotWorldDayOption =
    (typeof MOBILE_HOT_WORLD_DAY_OPTIONS)[number];

/** 缺省周期：与桌面 `DEFAULT_DAYS` 一致。 */
export const MOBILE_HOT_WORLD_DEFAULT_DAYS: MobileHotWorldDayOption = 30;

/** 合法周期 → 周期；非法值返回 null（调用方忽略，桌面 `isDayOption` 同口径）。 */
export function normalizeMobileHotWorldDays(
    value: unknown
): MobileHotWorldDayOption | null {
    const parsed = typeof value === 'number' ? value : Number(value);
    return (MOBILE_HOT_WORLD_DAY_OPTIONS as readonly number[]).includes(parsed)
        ? (parsed as MobileHotWorldDayOption)
        : null;
}

function text(value: unknown): string {
    return typeof value === 'string' ? value : '';
}

function count(value: unknown): number {
    const parsed = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

function normalizeTrend(value: unknown): MobileHotWorldTrend {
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

function normalizeWorldRow(value: unknown): MobileHotWorldRow | null {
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
        // 缺名先回落成 ID（榜单口径不变），worldNameIsId 告诉界面这不是真名字。
        worldName: rawName || worldId,
        worldNameIsId: needsWorldNameResolution(rawName),
        visitCount: count(value.visitCount),
        uniqueFriends: count(value.uniqueFriends),
        lastVisited: text(value.lastVisited),
        trend: normalizeTrend(value.trend)
    };
}

function normalizeFriendRow(value: unknown): MobileHotWorldFriendRow | null {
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
        ownerUserId: text(value.ownerUserId).trim()
    };
}

/** `app__hot_worlds_get` 的返回值 → 榜单行（脏行 / 无 worldId 的行直接丢掉）。 */
export function normalizeMobileHotWorldRows(
    value: unknown
): MobileHotWorldRow[] {
    if (!Array.isArray(value)) {
        return [];
    }
    return value
        .map(normalizeWorldRow)
        .filter((row): row is MobileHotWorldRow => row !== null);
}

/** `app__hot_world_friend_detail` 的返回值 → 好友行。 */
export function normalizeMobileHotWorldFriendRows(
    value: unknown
): MobileHotWorldFriendRow[] {
    if (!Array.isArray(value)) {
        return [];
    }
    return value
        .map(normalizeFriendRow)
        .filter((row): row is MobileHotWorldFriendRow => row !== null);
}

/**
 * 把解析回来的名字并回榜单行（纯函数）。
 *
 * 解析不到的行原样返回：继续显示 ID，且 `worldNameIsId` 保持 true。
 * 没有可并入的名字时返回同一个数组引用，不触发无谓的重渲染。
 */
export function applyMobileResolvedWorldNames(
    rows: MobileHotWorldRow[],
    names: ReadonlyMap<string, string>
): MobileHotWorldRow[] {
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

/** 顶部统计 + 条形基准（与桌面 `stats` / `maxFriends` 同口径）。 */
export function buildMobileHotWorldStats(rows: readonly MobileHotWorldRow[]): {
    totalVisits: number;
    risingCount: number;
    coolingCount: number;
    maxFriends: number;
} {
    let totalVisits = 0;
    let risingCount = 0;
    let coolingCount = 0;
    for (const row of rows) {
        totalVisits += row.visitCount;
        if (row.trend === 'rising') {
            risingCount += 1;
        } else if (row.trend === 'cooling') {
            coolingCount += 1;
        }
    }
    return {
        totalVisits,
        risingCount,
        coolingCount,
        // 榜单已按唯一好友数降序：第一行就是基准；空榜单 / 0 好友时按 1 兜底。
        maxFriends: rows.length ? Math.max(1, rows[0].uniqueFriends) : 1
    };
}

/** 条形宽度：按唯一好友数相对榜首的比例，最小 4%（桌面 `barWidth` 同口径）。 */
export function mobileHotWorldBarWidth(
    uniqueFriends: number,
    maxFriends: number
): string {
    return `${Math.max(4, (uniqueFriends / maxFriends) * 100)}%`;
}

/** 好友行 key：聚合态同一好友在两个账号下各占一行，必须带 owner。 */
export function mobileHotWorldFriendRowKey(
    friend: MobileHotWorldFriendRow
): string {
    return `${friend.ownerUserId}:${friend.userId}`;
}
