import {
    commands,
    type FeedFilter,
    type FeedRowOutput,
    type RealtimeFeedProjection
} from '../bindings';
import { resolveMobileRowActionIdentity } from '../components/accounts/mobileAccountScopeModel';
import {
    appendOlderFeedRows,
    applyFeedRowPatch,
    feedRowCorrectionId,
    feedRowMatchesFilterKeys,
    isFeedLiveRowType,
    liveEntryToFeedRow,
    mergeLiveFeedRows,
    normalizeFeedText,
    resolveFeedFilterTypes,
    resolveFeedUserId,
    type MobileFeedFilterKey
} from '../components/feed/feedRowModel';
import {
    MOBILE_FEED_LATEST_MAX_ROWS,
    MOBILE_FEED_OLDER_PAGE_SIZE,
    MOBILE_FEED_PAGE_SIZE,
    MOBILE_FEED_WINDOW_MAX,
    useMobileFeedStore
} from '../state/mobileFeedStore';
import {
    currentMobileUserId,
    describeMobileCommandError,
    ensureMobileUserTables,
    isMobileHostAvailable
} from './mobileHost';
import {
    isMobileListPreviewMockActive,
    loadMobileListPreviewMock
} from './mobilePreviewFlag';
import {
    mobileQueryScopeKey,
    readMobileQueryScope,
    type MobileQueryScope
} from './mobileQueryScope';

/**
 * 动态页控制器：命令 + 副作用，事实仍然在后端。
 *
 * - 首屏：`app__feed_latest_query`（最新一页 + 翻页游标）；
 * - 更早：`app__feed_rows_query`（`mode: 'lookup'`，游标原样回传）；
 * - 实时：`realtimeFeedProjection` 事件 → 顶部插入（不在顶部时先攒着）；
 * - 排除用户：与桌面设置页同一份配置（`config:vrcx_feedhiddenusers` /
 *   `config:vrcx_feedhiddenusershideall`），查询时按桌面口径拆成
 *   `excludedUserIds`（隐藏全部动态）或 `locationHiddenUserIds`（只隐藏位置变动）；
 * - 多账号：聚合 / 聚焦副号时按 `mobileQueryScope` 传 `ownerUserIds`
 *   （后端一次跨账号查询 + 全局游标，前端不自己拼）；范围在整页翻页期间保持不变，
 *   范围变了就重取首屏。**聚合态失败 = 整页报错但保留已加载的行**（桌面口径）。
 *
 * 命令一律从 `@/mobile/bindings` 取；宿主不可用时落到 `host-unavailable` 空态。
 */

const FEED_HIDDEN_USERS_CONFIG_KEY = 'config:vrcx_feedhiddenusers';
const FEED_HIDDEN_USERS_HIDE_ALL_CONFIG_KEY =
    'config:vrcx_feedhiddenusershideall';

/** 进行中的首屏 / 刷新请求序号：迟到的结果直接丢弃。 */
let requestSeq = 0;

function nextRequestSeq(): number {
    requestSeq += 1;
    return requestSeq;
}

function isCurrentRequest(seq: number): boolean {
    return seq === requestSeq;
}

/** 跨账号范围字段：单账号（`null`）时**整个键不存在**（payload 与今天逐字节一致）。 */
function ownerScopeFields(scope: MobileQueryScope): {
    ownerUserIds?: string[];
} {
    return scope.ownerUserIds ? { ownerUserIds: scope.ownerUserIds } : {};
}

type FeedQueryScope = {
    filters: FeedFilter[] | undefined;
    excludedUserIds: string[];
    locationHiddenUserIds: string[];
};

/** 当前筛选 + 排除名单 → 后端查询参数（桌面 `useFeedHiddenUserFilters` 口径）。 */
function currentQueryScope(): FeedQueryScope {
    const state = useMobileFeedStore.getState();
    const filters = resolveFeedFilterTypes(state.filterKeys);
    return {
        filters: filters.length ? filters : undefined,
        excludedUserIds: state.excludeHideAll ? state.excludedUserIds : [],
        locationHiddenUserIds: state.excludeHideAll ? [] : state.excludedUserIds
    };
}

function parseHiddenUserIds(value: string | undefined): string[] {
    if (!value) {
        return [];
    }
    try {
        const parsed: unknown = JSON.parse(value);
        if (!Array.isArray(parsed)) {
            return [];
        }
        const seen = new Set<string>();
        const userIds: string[] = [];
        for (const entry of parsed) {
            const userId =
                typeof entry === 'string'
                    ? entry.trim()
                    : normalizeFeedText(
                          (entry as { userId?: unknown } | null)?.userId
                      );
            if (!userId || seen.has(userId)) {
                continue;
            }
            seen.add(userId);
            userIds.push(userId);
        }
        return userIds;
    } catch {
        return [];
    }
}

/** 从配置里读一次排除名单（与桌面设置页同一份，不新造第二份）。 */
export async function hydrateMobileFeedExclusions(): Promise<void> {
    if (isMobileListPreviewMockActive()) {
        return;
    }
    const store = useMobileFeedStore.getState();
    if (!isMobileHostAvailable()) {
        store.setExclusions({
            excludedUserIds: [],
            excludeHideAll: false,
            excludeReady: true
        });
        return;
    }
    try {
        const entries = await commands.appConfigListValues();
        const byKey = new Map(entries.map((entry) => [entry.key, entry.value]));
        useMobileFeedStore.getState().setExclusions({
            excludedUserIds: parseHiddenUserIds(
                byKey.get(FEED_HIDDEN_USERS_CONFIG_KEY)
            ),
            excludeHideAll:
                byKey.get(FEED_HIDDEN_USERS_HIDE_ALL_CONFIG_KEY) === 'true',
            excludeReady: true
        });
    } catch (error) {
        console.debug('[mobile-feed] hydrate exclusions failed:', error);
        useMobileFeedStore.getState().setExclusions({
            excludedUserIds: [],
            excludeHideAll: false,
            excludeReady: true
        });
    }
}

async function writeFeedExclusions(
    excludedUserIds: string[],
    excludeHideAll: boolean
): Promise<void> {
    const previous = useMobileFeedStore.getState();
    const nextExcluded = [
        ...new Set(excludedUserIds.map((id) => id.trim()))
    ].filter(Boolean);
    // 先改镜像再落库：写失败时回滚。
    previous.setExclusions({
        excludedUserIds: nextExcluded,
        excludeHideAll,
        excludeReady: true
    });
    try {
        await commands.appConfigSetValues([
            {
                key: FEED_HIDDEN_USERS_CONFIG_KEY,
                value: JSON.stringify(nextExcluded)
            },
            {
                key: FEED_HIDDEN_USERS_HIDE_ALL_CONFIG_KEY,
                value: excludeHideAll ? 'true' : 'false'
            }
        ]);
    } catch (error) {
        useMobileFeedStore.getState().setExclusions({
            excludedUserIds: previous.excludedUserIds,
            excludeHideAll: previous.excludeHideAll,
            excludeReady: true
        });
        throw error;
    }
    await loadMobileFeedLatest();
}

/** 排除 / 取消排除某个用户（写配置后重查当前窗口）。 */
export async function setMobileFeedUserExcluded(
    userId: string,
    excluded: boolean
): Promise<void> {
    if (isMobileListPreviewMockActive()) {
        const preview = useMobileFeedStore.getState();
        const normalized = userId.trim();
        preview.setExclusions({
            excludedUserIds: excluded
                ? [...new Set([...preview.excludedUserIds, normalized])]
                : preview.excludedUserIds.filter((id) => id !== normalized),
            excludeHideAll: preview.excludeHideAll,
            excludeReady: true
        });
        return;
    }
    if (!isMobileHostAvailable()) {
        return;
    }
    const state = useMobileFeedStore.getState();
    const normalized = userId.trim();
    if (!normalized) {
        return;
    }
    const next = excluded
        ? [...state.excludedUserIds, normalized]
        : state.excludedUserIds.filter((id) => id !== normalized);
    await writeFeedExclusions(next, state.excludeHideAll);
}

/** 聚合态行上动作被拒绝（拿不到行 owner）时抛给页面提示。 */
export const MOBILE_FEED_ROW_OWNER_MISSING = 'row-owner-missing';

/**
 * 行上动作：从这一行排除 / 取消排除该用户。
 *
 * 用户铁律：**行自带账号身份的动作按行执行，owner 缺失即拒绝**。排除名单本身是
 * 全局配置（与桌面设置页同一份），但聚合态下「这一行属于谁」必须有答案 ——
 * 拿不到 owner 就拒绝，不回退到当前会话账号。
 */
export async function setMobileFeedRowUserExcluded(
    row: FeedRowOutput,
    excluded: boolean
): Promise<void> {
    const scope = readMobileQueryScope({ onlyAccountsWithData: true });
    const identity = resolveMobileRowActionIdentity({
        mode: scope.mode,
        focusedUserId: scope.focusedUserId,
        activeUserId: scope.activeUserId,
        rowOwnerUserId: normalizeFeedText(row.ownerUserId)
    });
    if (!identity.ok) {
        throw new Error(MOBILE_FEED_ROW_OWNER_MISSING);
    }
    await setMobileFeedUserExcluded(resolveFeedUserId(row), excluded);
}

/** 切换「隐藏全部动态 / 只隐藏位置变动」。 */
export async function setMobileFeedExcludeHideAll(
    hideAll: boolean
): Promise<void> {
    if (isMobileListPreviewMockActive()) {
        const preview = useMobileFeedStore.getState();
        preview.setExclusions({
            excludedUserIds: preview.excludedUserIds,
            excludeHideAll: hideAll,
            excludeReady: true
        });
        return;
    }
    if (!isMobileHostAvailable()) {
        return;
    }
    const state = useMobileFeedStore.getState();
    await writeFeedExclusions(state.excludedUserIds, hideAll);
}

/** 拉最新一页（首屏 / 刷新 / 筛选或排除名单变化后都走这里）。 */
export async function loadMobileFeedLatest(): Promise<void> {
    if (await loadMobileListPreviewMock()) {
        return;
    }
    const store = useMobileFeedStore.getState();
    if (!isMobileHostAvailable()) {
        store.setStatus('host-unavailable');
        return;
    }
    const userId = currentMobileUserId();
    if (!userId) {
        store.setRows([]);
        store.setPaging(null, false);
        store.setStatus('idle');
        return;
    }

    const seq = nextRequestSeq();
    const scope = currentQueryScope();
    const ownerScope = readMobileQueryScope({ onlyAccountsWithData: true });
    if (!store.rows.length) {
        store.setStatus('loading');
    }
    try {
        await ensureMobileUserTables(userId);
        const result = await commands.appFeedLatestQuery({
            userId,
            ...ownerScopeFields(ownerScope),
            filters: scope.filters,
            excludedUserIds: scope.excludedUserIds,
            locationHiddenUserIds: scope.locationHiddenUserIds,
            maxRows: MOBILE_FEED_LATEST_MAX_ROWS
        });
        if (!isCurrentRequest(seq)) {
            return;
        }
        const next = useMobileFeedStore.getState();
        next.setRows(result.rows);
        next.setPaging(result.persistedCursor, result.persistedHasMore);
        next.setVisibleCount(MOBILE_FEED_PAGE_SIZE);
        next.setPendingRows([]);
        next.setScopeOwnerKey(mobileQueryScopeKey(ownerScope));
        next.setStatus('ready');
    } catch (error) {
        if (!isCurrentRequest(seq)) {
            return;
        }
        // 失败只标记错误态：**保留已加载的行**（桌面口径；首次加载就失败时
        // 没有可保留的行，页面自然回到空态 + 错误展示）。
        useMobileFeedStore
            .getState()
            .setStatus('error', describeMobileCommandError(error));
    }
}

/** 刷新：保留当前筛选与排除名单，重取最新一页。 */
export async function refreshMobileFeed(): Promise<void> {
    if (isMobileListPreviewMockActive()) {
        return;
    }
    const store = useMobileFeedStore.getState();
    if (store.refreshing) {
        return;
    }
    store.setRefreshing(true);
    try {
        await loadMobileFeedLatest();
    } finally {
        useMobileFeedStore.getState().setRefreshing(false);
    }
}

/**
 * 「加载更多」：先把客户端已加载窗口多渲染一页；窗口用完且后端还有更早的行时
 * 再翻一页后端游标。
 */
export async function loadMoreMobileFeedRows(): Promise<void> {
    if (isMobileListPreviewMockActive()) {
        return;
    }
    const store = useMobileFeedStore.getState();
    if (store.loadingMore || store.status !== 'ready') {
        return;
    }
    if (store.visibleCount < store.rows.length) {
        store.setVisibleCount(
            Math.min(
                store.rows.length,
                store.visibleCount + MOBILE_FEED_PAGE_SIZE
            )
        );
        return;
    }
    if (!store.hasMore || !store.cursor) {
        return;
    }
    if (store.rows.length >= MOBILE_FEED_WINDOW_MAX) {
        return;
    }
    if (!isMobileHostAvailable()) {
        store.setStatus('host-unavailable');
        return;
    }
    const userId = currentMobileUserId();
    if (!userId) {
        return;
    }

    const seq = requestSeq;
    const scope = currentQueryScope();
    const ownerScope = readMobileQueryScope({ onlyAccountsWithData: true });
    // 跨账号游标不能跨范围复用：范围变了（切账号 / 聚合 ↔ 聚焦）就重取首屏。
    if (mobileQueryScopeKey(ownerScope) !== store.scopeOwnerKey) {
        void loadMobileFeedLatest();
        return;
    }
    store.setLoadingMore(true);
    try {
        const page = await commands.appFeedRowsQuery({
            userId,
            ...ownerScopeFields(ownerScope),
            mode: 'lookup',
            filters: scope.filters,
            excludedUserIds: scope.excludedUserIds,
            locationHiddenUserIds: scope.locationHiddenUserIds,
            maxEntries: MOBILE_FEED_OLDER_PAGE_SIZE,
            cursor: store.cursor
        });
        if (!isCurrentRequest(seq)) {
            return;
        }
        const next = useMobileFeedStore.getState();
        const rows = appendOlderFeedRows(next.rows, page.rows);
        next.setRows(rows);
        next.setPaging(page.cursor, page.hasMore);
        next.setVisibleCount(
            Math.min(rows.length, next.visibleCount + MOBILE_FEED_PAGE_SIZE)
        );
    } catch (error) {
        console.debug('[mobile-feed] load older rows failed:', error);
        const next = useMobileFeedStore.getState();
        if (!next.rows.length || ownerScope.ownerUserIds) {
            // 聚合 / 聚焦副号：整页报错但**保留已加载的行**（桌面口径），
            // 同时作废翻页游标（这一页没拿到，不能拿旧游标再翻）。
            next.setPaging(next.cursor, false);
            next.setStatus('error', describeMobileCommandError(error));
        }
    } finally {
        useMobileFeedStore.getState().setLoadingMore(false);
    }
}

/** 切换类型筛选（多选）；选择变化后重查当前窗口。 */
export function toggleMobileFeedFilterKey(key: MobileFeedFilterKey): void {
    const store = useMobileFeedStore.getState();
    const next = store.filterKeys.includes(key)
        ? store.filterKeys.filter((entry) => entry !== key)
        : [...store.filterKeys, key];
    store.setFilterKeys(next);
    void loadMobileFeedLatest();
}

/** 清空类型筛选（= 全部类型）。 */
export function clearMobileFeedFilterKeys(): void {
    const store = useMobileFeedStore.getState();
    if (!store.filterKeys.length) {
        return;
    }
    store.setFilterKeys([]);
    void loadMobileFeedLatest();
}

/** 列表是否停在顶部（由页面滚动位置驱动）。 */
export function setMobileFeedViewingTop(viewingTop: boolean): void {
    const store = useMobileFeedStore.getState();
    if (store.viewingTop === viewingTop) {
        return;
    }
    store.setViewingTop(viewingTop);
    if (viewingTop) {
        flushMobileFeedPendingRows();
    }
}

/** 把攒着的实时行插进窗口顶部。 */
export function flushMobileFeedPendingRows(): void {
    const store = useMobileFeedStore.getState();
    if (!store.pendingRows.length) {
        return;
    }
    const rows = mergeLiveFeedRows(store.rows, store.pendingRows);
    store.setRows(rows);
    store.setPendingRows([]);
}

/**
 * 实时投影：把新事件插到顶部。
 *
 * - 只接**当前范围**内的账号通道（单账号 = 当前会话；聚合 = 全部账号；
 *   聚焦副号 = 只有它），行上盖上归属账号；
 * - 类型不在持久化口径内的实时活动事件（`OnPlayerJoining` / `instance.closed`）
 *   与桌面一样丢弃；
 * - 筛选与排除名单在客户端再过一遍（后端只管持久化查询）；
 * - 用户不在顶部时先攒进 `pendingRows`，滚回顶部再合并。
 */
export function ingestMobileFeedProjection(
    payload: RealtimeFeedProjection
): void {
    const store = useMobileFeedStore.getState();
    if (store.status !== 'ready') {
        return;
    }
    const ownerUserId = normalizeFeedText(payload.ownerUserId);
    const ownerScope = readMobileQueryScope({ onlyAccountsWithData: true });
    if (ownerUserId && !ownerScope.ownerAccountIds.includes(ownerUserId)) {
        return;
    }

    const incoming: FeedRowOutput[] = [];
    for (const upsert of payload.upserts ?? []) {
        const entry = upsert?.entry;
        if (!entry) {
            continue;
        }
        const base = liveEntryToFeedRow(entry);
        // 合流行要能看出是哪个账号的（单账号不写这个键）。
        const row = ownerUserId ? { ...base, ownerUserId } : base;
        if (!isFeedLiveRowType(row.type)) {
            continue;
        }
        if (!feedRowMatchesFilterKeys(row, store.filterKeys)) {
            continue;
        }
        const userId = normalizeFeedText(row.userId);
        if (userId && store.excludedUserIds.includes(userId)) {
            // 「隐藏全部动态」→ 全部丢弃；「只隐藏位置变动」→ 只丢位置类。
            if (store.excludeHideAll || row.type === 'GPS') {
                continue;
            }
        }
        incoming.push(row);
    }

    const patches = (payload.patches ?? []).filter(
        (patch) => patch?.id && patch.fields
    );
    const applyPatches = (rows: FeedRowOutput[]): FeedRowOutput[] => {
        if (!patches.length) {
            return rows;
        }
        const byId = new Map(patches.map((patch) => [patch.id, patch.fields]));
        let changed = false;
        const next = rows.map((row) => {
            const fields = byId.get(feedRowCorrectionId(row));
            if (!fields) {
                return row;
            }
            changed = true;
            return applyFeedRowPatch(row, fields);
        });
        return changed ? next : rows;
    };

    if (store.viewingTop) {
        // 停在顶部：新行直接插进窗口顶部。
        const nextRows = applyPatches(
            incoming.length
                ? mergeLiveFeedRows(store.rows, incoming)
                : store.rows
        );
        if (nextRows !== store.rows) {
            store.setRows(nextRows);
        }
        return;
    }

    // 不在顶部：新行先攒着（避免正在读的行被顶走），已加载行只吃实时修正。
    const nextPending = applyPatches(
        incoming.length
            ? mergeLiveFeedRows(store.pendingRows, incoming)
            : store.pendingRows
    );
    if (nextPending !== store.pendingRows) {
        store.setPendingRows(nextPending);
    }
    const patchedRows = applyPatches(store.rows);
    if (patchedRows !== store.rows) {
        store.setRows(patchedRows);
    }
}

/** 登出 / 切账号时清空镜像。 */
export function resetMobileFeed(): void {
    requestSeq += 1;
    useMobileFeedStore.getState().reset();
}
