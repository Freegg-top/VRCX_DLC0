import { commands } from '../bindings';
import {
    applyMobileResolvedWorldNames,
    isWorldIdLikeName,
    normalizeMobileHotWorldDays,
    normalizeMobileHotWorldFriendRows,
    normalizeMobileHotWorldRows,
    type MobileHotWorldRow
} from '../components/hotworlds/hotWorldsModel';
import {
    MOBILE_HOT_WORLDS_PAGE_STEP,
    MOBILE_HOT_WORLD_FRIENDS_PAGE_STEP,
    useMobileHotWorldsStore
} from '../state/mobileHotWorldsStore';
import {
    describeMobileCommandError,
    isMobileHostAvailable
} from './mobileHost';
import {
    mobileQueryScopeKey,
    readMobileQueryScope,
    type MobileQueryScope
} from './mobileQueryScope';

/**
 * 「热门世界」图表页控制器：命令 + 副作用，事实仍然在后端。
 *
 * - 榜单：`app__hot_worlds_get(days, ownerUserIds)` —— 后端按唯一好友数降序给 Top 20；
 * - 好友详情：`app__hot_world_friend_detail(worldId, days, ownerUserIds)` —— 某个世界里
 *   访问过的好友名单（聚合态按「账号 × 好友」成行）；
 * - 世界名补全：`app__world_summaries_get(worldIds, ownerUserIds)` 只读本地摘要表，
 *   **不阻塞榜单**（桌面 `resolveWorldNames` 同口径）：只查名字其实是 ID 的行，
 *   解析回来做局部更新，查不到就继续显示 ID；
 * - 账号范围走列表页那套 `readMobileQueryScope()`：单账号 / 聚焦活跃账号不传
 *   `ownerUserIds`，聚焦副号传 `[聚焦账号]`，聚合态传全部账号（后端跨账号合并）。
 *   桌面**没有**给这一页加账号门，所以这里不做聚合态整页锁定；
 * - 宿主不可用（浏览器预览）时落到 `host-unavailable` 空态，不发命令、不白屏。
 *
 * 与桌面唯一的有意差异（移动端统一口径）：命令失败时**保留已加载的行**（刷新失败不清空
 * 榜单，只在页面上方给一行失败提示），首次加载就失败才整页落到失败态 —— 桌面是失败即清空。
 */

/** 进行中的榜单请求序号：迟到的结果直接丢弃。 */
let requestSeq = 0;

/** 进行中的好友详情请求序号。 */
let detailSeq = 0;

function nextRequestSeq(): number {
    requestSeq += 1;
    return requestSeq;
}

function isCurrentRequest(seq: number): boolean {
    return seq === requestSeq;
}

/** 取数期间账号范围是否已经变了（范围变了旧结果不能落到界面上）。 */
function isScopeCurrent(scope: MobileQueryScope): boolean {
    return (
        mobileQueryScopeKey(readMobileQueryScope()) ===
        mobileQueryScopeKey(scope)
    );
}

/**
 * 批量补世界名（不阻塞榜单）：只查名字其实是 ID 的行，一次请求。
 *
 * 解析回来后局部更新榜单行（已打开的好友详情面板标题跟着榜单行走）；
 * 等待期间换了周期 / 范围或再次拉榜，这份结果直接丢弃。命令失败静默：
 * 榜单继续显示 ID，不为了一个名字打断页面。
 */
async function resolveWorldNames(
    rows: readonly MobileHotWorldRow[],
    scope: MobileQueryScope,
    seq: number
): Promise<void> {
    const pendingIds = [
        ...new Set(
            rows
                .filter((row) => row.worldNameIsId)
                .map((row) => row.worldId.trim())
                .filter((worldId) => worldId !== '')
        )
    ];
    if (pendingIds.length === 0) {
        return;
    }
    try {
        const summaries = await commands.appWorldSummariesGet(
            pendingIds,
            scope.ownerUserIds
        );
        if (!isCurrentRequest(seq) || !isScopeCurrent(scope)) {
            return;
        }
        const names = new Map<string, string>();
        for (const worldId of pendingIds) {
            const name = String(summaries?.[worldId]?.name ?? '').trim();
            // 只有拿到「真名字」才并回：摘要缺失 / 名字为空 / 缓存里仍是 ID 形态都算没解析到。
            if (name && !isWorldIdLikeName(name)) {
                names.set(worldId, name);
            }
        }
        if (names.size === 0) {
            return;
        }
        const next = useMobileHotWorldsStore.getState();
        next.setWorlds(applyMobileResolvedWorldNames(next.worlds, names));
    } catch (error) {
        console.warn(
            '[mobile-hot-worlds] failed to resolve world names:',
            error
        );
    }
}

/** 拉当前周期的榜单（进页面 / 换周期 / 刷新都走这里）。 */
export async function loadMobileHotWorlds(): Promise<void> {
    const store = useMobileHotWorldsStore.getState();
    if (!isMobileHostAvailable()) {
        store.setStatus('host-unavailable');
        return;
    }
    const scope = readMobileQueryScope();
    if (!scope.activeUserId) {
        // 未登录：没有可查的账号，不发命令（桌面 `currentUserId` 为空时同样不取数）。
        store.clearRows();
        store.setStatus('idle');
        return;
    }

    const seq = nextRequestSeq();
    const days = store.days;
    if (store.worlds.length > 0) {
        // 已有行：保持可看，只清掉上一次的失败提示。
        store.setStatus('ready');
    } else {
        store.setStatus('loading');
    }

    try {
        const rows = await commands.appHotWorldsGet(days, scope.ownerUserIds);
        if (!isCurrentRequest(seq) || !isScopeCurrent(scope)) {
            return;
        }
        const next = useMobileHotWorldsStore.getState();
        next.setWorlds(normalizeMobileHotWorldRows(rows));
        next.setStatus('ready');
        // 榜单已经上屏，名字解析在后面慢慢补（不阻塞渲染）。
        void resolveWorldNames(
            useMobileHotWorldsStore.getState().worlds,
            scope,
            seq
        );
        // 刷出来的榜单里已经没有这个世界：开着的好友详情面板跟着关掉。
        const current = useMobileHotWorldsStore.getState();
        if (
            current.selectedWorldId &&
            !current.worlds.some(
                (world) => world.worldId === current.selectedWorldId
            )
        ) {
            closeMobileHotWorldDetail();
        }
    } catch (error) {
        if (!isCurrentRequest(seq)) {
            return;
        }
        // 失败只标记错误态：**保留已加载的行**（首次加载本来就没有行 → 整页失败态）。
        useMobileHotWorldsStore
            .getState()
            .setStatus('error', describeMobileCommandError(error));
    }
}

/** 切换周期：上一个周期的榜单与好友详情全部作废后重拉（桌面 days 变化同口径）。 */
export function setMobileHotWorldsDays(days: number): void {
    const normalized = normalizeMobileHotWorldDays(days);
    if (normalized === null) {
        return;
    }
    const store = useMobileHotWorldsStore.getState();
    if (store.days === normalized) {
        return;
    }
    store.setDays(normalized);
    detailSeq += 1;
    store.clearRows();
    void loadMobileHotWorlds();
}

/** 「加载更多」：多渲染一页榜单。 */
export function showMoreMobileHotWorlds(): void {
    const store = useMobileHotWorldsStore.getState();
    store.setVisibleCount(store.visibleCount + MOBILE_HOT_WORLDS_PAGE_STEP);
}

/** 刷新：保留当前周期与已加载的行，重取一次榜单。 */
export async function refreshMobileHotWorlds(): Promise<void> {
    const store = useMobileHotWorldsStore.getState();
    if (store.refreshing) {
        return;
    }
    store.setRefreshing(true);
    try {
        await loadMobileHotWorlds();
    } finally {
        useMobileHotWorldsStore.getState().setRefreshing(false);
    }
}

/** 打开某个世界的好友详情面板（按当前周期与账号范围取名单）。 */
export async function openMobileHotWorldDetail(worldId: string): Promise<void> {
    const normalized = String(worldId ?? '').trim();
    if (!normalized || !isMobileHostAvailable()) {
        return;
    }
    const store = useMobileHotWorldsStore.getState();
    store.setSelectedWorldId(normalized);
    store.setFriendDetail([]);
    store.setDetailVisibleCount(MOBILE_HOT_WORLD_FRIENDS_PAGE_STEP);
    store.setDetailStatus('loading');

    const seq = ++detailSeq;
    const scope = readMobileQueryScope();
    const days = store.days;
    try {
        const rows = await commands.appHotWorldFriendDetail(
            normalized,
            days,
            scope.ownerUserIds
        );
        if (seq !== detailSeq || !isScopeCurrent(scope)) {
            return;
        }
        const next = useMobileHotWorldsStore.getState();
        next.setFriendDetail(normalizeMobileHotWorldFriendRows(rows));
        next.setDetailStatus('ready');
    } catch (error) {
        if (seq !== detailSeq) {
            return;
        }
        const next = useMobileHotWorldsStore.getState();
        next.setFriendDetail([]);
        next.setDetailStatus('error', describeMobileCommandError(error));
    }
}

/** 关闭好友详情面板（进行中的请求一并作废）。 */
export function closeMobileHotWorldDetail(): void {
    detailSeq += 1;
    const store = useMobileHotWorldsStore.getState();
    store.setSelectedWorldId('');
    store.setFriendDetail([]);
    store.setDetailStatus('idle');
    store.setDetailVisibleCount(MOBILE_HOT_WORLD_FRIENDS_PAGE_STEP);
}

/** 好友详情「加载更多」：多渲染一页好友。 */
export function showMoreMobileHotWorldDetail(): void {
    const store = useMobileHotWorldsStore.getState();
    store.setDetailVisibleCount(
        store.detailVisibleCount + MOBILE_HOT_WORLD_FRIENDS_PAGE_STEP
    );
}

/** 登出 / 换账号 / 换视角时清空镜像（用户选的周期保留）。 */
export function resetMobileHotWorlds(): void {
    requestSeq += 1;
    detailSeq += 1;
    useMobileHotWorldsStore.getState().reset();
}
