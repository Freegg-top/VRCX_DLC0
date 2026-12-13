import {
    commands,
    type FriendLogHistoryRowOutput,
    type ResolvedFriendLogName
} from '../bindings';
import { resolveMobileRowActionIdentity } from '../components/accounts/mobileAccountScopeModel';
import {
    buildMobileFriendLogQuery,
    collectUnresolvedFriendLogUserIds,
    getMobileFriendLogRowKey,
    isMobileFriendLogSearchMode,
    mobileFriendLogCursorOf,
    normalizeFriendLogText,
    normalizeMobileFriendLogRows,
    resolveFriendLogDisplayNameCandidate,
    toMobileFriendLogDeleteEntry,
    type MobileFriendLogRow
} from '../components/friendlog/friendLogRowModel';
import {
    MOBILE_FRIEND_LOG_NAME_LOOKUP_LIMIT,
    MOBILE_FRIEND_LOG_PAGE_SIZE,
    MOBILE_FRIEND_LOG_WINDOW_MAX,
    useMobileFriendLogStore,
    type MobileFriendLogFilters,
    type MobileFriendLogTargetUser
} from '../state/mobileFriendLogStore';
import {
    describeMobileCommandError,
    ensureMobileUserTables,
    isMobileHostAvailable
} from './mobileHost';
import {
    mobileQueryScopeKey,
    readMobileQueryScope,
    type MobileQueryScope
} from './mobileQueryScope';

/**
 * 好友日志页控制器：命令 + 副作用，事实仍然在后端。
 *
 * - 首屏 / 刷新 / 筛选变化：`app__friend_log_history_query`
 *   （聚合 = `ownerUserIds` 全部账号合并 + 全局游标；聚焦 = `[focused]`；
 *   单账号 = 不传，走当前会话的表）；
 * - 更早：同一个命令带 `{createdAt, rowId}` 游标（rowId 是后端编码的全局 id）；
 * - 名称：先读「当前快照」`app__friend_log_current_list` 做种子，行上的名字仍是
 *   脏值时再 `app__friend_log_names_resolve`（带 `requestId`，被新一批顶掉时
 *   `app__friend_log_names_cancel`）；
 * - 删除：`app__friend_log_history_delete`，**按行所属账号**删（行上带
 *   `ownerUserId`），聚合态拿不到 owner 就拒绝，绝不回退到当前会话账号。
 *
 * 与桌面唯一的有意差异：
 * - 删除入参用 `sourceRowId`（该行在自己账号分表里的真实 id）。桌面聚合态直接
 *   禁用删除，所以没有这条路径；手机端聚合态允许按行删除，必须用真实 id，
 *   否则聚合编码后的全局 id 在分表里不存在。
 * - 桌面「隐藏删除好友」偏好 / 「较新的行被筛选挡住」探测依赖桌面偏好存储，
 *   手机端没有接，不做（不写假开关）。
 */

/** 行上动作被拒绝（拿不到行 owner）时抛给页面提示。 */
export const MOBILE_FRIEND_LOG_ROW_OWNER_MISSING = 'row-owner-missing';
/** 删除期间账号范围变了（行已经不属于当前窗口）。 */
export const MOBILE_FRIEND_LOG_SCOPE_CHANGED = 'scope-changed';
/** 后端一条都没删掉。 */
export const MOBILE_FRIEND_LOG_DELETE_NONE = 'delete-none';
/** 没有宿主（浏览器预览）。 */
export const MOBILE_FRIEND_LOG_HOST_UNAVAILABLE = 'host-unavailable';

/** 进行中的首屏请求序号：迟到的结果直接丢弃。 */
let requestSeq = 0;

function nextRequestSeq(): number {
    requestSeq += 1;
    return requestSeq;
}

function isCurrentRequest(seq: number): boolean {
    return seq === requestSeq;
}

/** 查询账号：聚焦 = 聚焦账号；聚合 / 单账号 = 当前会话账号（桌面同口径）。 */
function resolveQueryUserId(scope: MobileQueryScope): string {
    const owners = scope.ownerUserIds;
    if (owners && owners.length === 1) {
        return owners[0];
    }
    return scope.activeUserId;
}

function currentFilters(): MobileFriendLogFilters {
    const state = useMobileFriendLogStore.getState();
    return {
        selectedTypes: state.selectedTypes,
        targetUser: state.targetUser,
        searchQuery: state.searchQuery,
        dateFrom: state.dateFrom,
        dateTo: state.dateTo
    };
}

// ── 名称解析（当前快照种子 + names_resolve） ───────────────────────────────

/** 种子名称来自哪个账号（换账号 / 换范围就重取）。 */
let seedOwnerUserId = '';
let seedNamesById: Record<string, string> = {};
/** 已经向 `names_resolve` 问过的 userId（避免每次翻页重复问）。 */
let attemptedUserIds = new Set<string>();
let activeNameRequestId = '';

function nextNameRequestId(): string {
    const cryptoRef = globalThis.crypto;
    if (cryptoRef && typeof cryptoRef.randomUUID === 'function') {
        return cryptoRef.randomUUID();
    }
    return `friend-log-names-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/** 取消还在跑的名称解析（后端按 requestId 中断远端查询）。 */
function cancelActiveNameRequest(): void {
    const requestId = activeNameRequestId;
    activeNameRequestId = '';
    if (!requestId || !isMobileHostAvailable()) {
        return;
    }
    void commands.appFriendLogNamesCancel(requestId).catch(() => undefined);
}

function resetNameState(): void {
    cancelActiveNameRequest();
    seedOwnerUserId = '';
    seedNamesById = {};
    attemptedUserIds = new Set();
}

/** 读取「当前快照」做名称种子（失败静默：后面还有 names_resolve）。 */
async function ensureSeedNames(
    ownerUserId: string,
    seq: number
): Promise<void> {
    if (seedOwnerUserId === ownerUserId) {
        return;
    }
    seedOwnerUserId = ownerUserId;
    seedNamesById = {};
    attemptedUserIds = new Set();
    try {
        const rows = await commands.appFriendLogCurrentList(ownerUserId);
        if (!isCurrentRequest(seq)) {
            return;
        }
        const seeds: Record<string, string> = {};
        for (const entry of rows ?? []) {
            const userId = normalizeFriendLogText(entry?.userId);
            const name = resolveFriendLogDisplayNameCandidate(
                entry?.displayName,
                userId
            );
            if (userId && name) {
                seeds[userId] = name;
            }
        }
        seedNamesById = seeds;
    } catch (error) {
        console.debug('[mobile-friend-log] current snapshot failed:', error);
    }
}

/** 把已知的名字（种子 + 已解析）写回镜像。 */
function publishNames(resolved: readonly ResolvedFriendLogName[] = []): void {
    const store = useMobileFriendLogStore.getState();
    const next: Record<string, string> = { ...store.namesById };
    for (const [userId, name] of Object.entries(seedNamesById)) {
        next[userId] = name;
    }
    for (const row of resolved) {
        const userId = normalizeFriendLogText(row?.userId);
        const name = normalizeFriendLogText(row?.displayName);
        if (userId && name) {
            next[userId] = name;
        }
    }
    store.setNames(next);
}

/**
 * 给这一批行补名字。
 *
 * 只问「行上名字不可用、种子 / 镜像里也没有」的 userId，一次最多
 * `MOBILE_FRIEND_LOG_NAME_LOOKUP_LIMIT` 个；新一批开始前取消上一批。
 */
async function hydrateNames(
    ownerUserId: string,
    rows: readonly MobileFriendLogRow[],
    seq: number
): Promise<void> {
    if (!isMobileHostAvailable() || !ownerUserId) {
        return;
    }
    await ensureSeedNames(ownerUserId, seq);
    if (!isCurrentRequest(seq)) {
        return;
    }
    const known: Record<string, string> = {
        ...seedNamesById,
        ...useMobileFriendLogStore.getState().namesById
    };
    const missing = collectUnresolvedFriendLogUserIds(rows, known)
        .filter((userId) => !attemptedUserIds.has(userId))
        .slice(0, MOBILE_FRIEND_LOG_NAME_LOOKUP_LIMIT);
    if (!missing.length) {
        publishNames();
        return;
    }

    const requestId = nextNameRequestId();
    cancelActiveNameRequest();
    activeNameRequestId = requestId;
    try {
        const resolved = await commands.appFriendLogNamesResolve({
            requestId,
            userIds: missing
        });
        if (!isCurrentRequest(seq) || activeNameRequestId !== requestId) {
            return;
        }
        for (const userId of missing) {
            attemptedUserIds.add(userId);
        }
        publishNames(resolved ?? []);
    } catch (error) {
        // 名字解析失败不打扰：行上还有 userId 兜底。
        console.debug('[mobile-friend-log] resolve names failed:', error);
    } finally {
        if (activeNameRequestId === requestId) {
            activeNameRequestId = '';
        }
    }
}

// ── 列表 ───────────────────────────────────────────────────────────────────

/** 拉首屏（首屏 / 刷新 / 筛选变化 / 范围变化都走这里）。 */
export async function loadMobileFriendLogLatest(): Promise<void> {
    const store = useMobileFriendLogStore.getState();
    if (!isMobileHostAvailable()) {
        store.setStatus('host-unavailable');
        return;
    }
    const scope = readMobileQueryScope();
    const userId = resolveQueryUserId(scope);
    if (!userId) {
        store.setRows([]);
        store.setPaging(null, false);
        store.setLoadOlderFailed(false);
        store.setScope('', '');
        store.setStatus('idle');
        return;
    }

    const seq = nextRequestSeq();
    const filters = currentFilters();
    const searchMode = isMobileFriendLogSearchMode(filters);
    store.setLoadingMore(false);
    store.setLoadOlderFailed(false);
    if (!store.rows.length) {
        store.setStatus('loading');
    }
    try {
        if (scope.activeUserId) {
            await ensureMobileUserTables(scope.activeUserId);
        }
        const raw = await commands.appFriendLogHistoryQuery(
            buildMobileFriendLogQuery({
                userId,
                targetUserId: filters.targetUser?.id ?? '',
                selectedTypes: filters.selectedTypes,
                dateFrom: filters.dateFrom,
                dateTo: filters.dateTo,
                cursor: null,
                limit: searchMode ? null : MOBILE_FRIEND_LOG_PAGE_SIZE
            }),
            scope.ownerUserIds
        );
        if (!isCurrentRequest(seq)) {
            return;
        }
        const rows = normalizeMobileFriendLogRows(raw);
        const next = useMobileFriendLogStore.getState();
        next.setRows(rows);
        next.setPaging(
            rows.length ? mobileFriendLogCursorOf(rows[rows.length - 1]) : null,
            !searchMode && rows.length >= MOBILE_FRIEND_LOG_PAGE_SIZE
        );
        next.setScope(mobileQueryScopeKey(scope), userId);
        next.setStatus('ready');
        void hydrateNames(userId, rows, seq);
    } catch (error) {
        if (!isCurrentRequest(seq)) {
            return;
        }
        useMobileFriendLogStore
            .getState()
            .setStatus('error', describeMobileCommandError(error));
    }
}

/** 刷新：保留当前筛选，重取首屏。 */
export async function refreshMobileFriendLog(): Promise<void> {
    const store = useMobileFriendLogStore.getState();
    if (store.refreshing) {
        return;
    }
    store.setRefreshing(true);
    try {
        await loadMobileFriendLogLatest();
    } finally {
        useMobileFriendLogStore.getState().setRefreshing(false);
    }
}

/** 加载更早的一页（搜索态没有翻页：后端一次给全量）。 */
export async function loadOlderMobileFriendLogRows(): Promise<void> {
    const store = useMobileFriendLogStore.getState();
    if (
        store.loadingMore ||
        store.status !== 'ready' ||
        !store.hasMore ||
        !store.cursor ||
        isMobileFriendLogSearchMode(store) ||
        store.rows.length >= MOBILE_FRIEND_LOG_WINDOW_MAX
    ) {
        return;
    }
    if (!isMobileHostAvailable()) {
        store.setStatus('host-unavailable');
        return;
    }
    const scope = readMobileQueryScope();
    // 跨账号游标不能跨范围复用：范围变了就重取首屏。
    if (mobileQueryScopeKey(scope) !== store.scopeKey) {
        void loadMobileFriendLogLatest();
        return;
    }
    const userId = store.queryUserId || resolveQueryUserId(scope);
    if (!userId) {
        return;
    }
    const filters = currentFilters();
    const seq = requestSeq;
    store.setLoadingMore(true);
    store.setLoadOlderFailed(false);
    try {
        const raw = await commands.appFriendLogHistoryQuery(
            buildMobileFriendLogQuery({
                userId,
                targetUserId: filters.targetUser?.id ?? '',
                selectedTypes: filters.selectedTypes,
                dateFrom: filters.dateFrom,
                dateTo: filters.dateTo,
                cursor: store.cursor,
                limit: MOBILE_FRIEND_LOG_PAGE_SIZE
            }),
            scope.ownerUserIds
        );
        if (!isCurrentRequest(seq)) {
            return;
        }
        const older = normalizeMobileFriendLogRows(raw);
        const next = useMobileFriendLogStore.getState();
        const seen = new Set(next.rows.map(getMobileFriendLogRowKey));
        const appended = [
            ...next.rows,
            ...older.filter((row) => !seen.has(getMobileFriendLogRowKey(row)))
        ];
        next.setRows(appended);
        next.setPaging(
            older.length
                ? mobileFriendLogCursorOf(older[older.length - 1])
                : null,
            older.length >= MOBILE_FRIEND_LOG_PAGE_SIZE
        );
        if (older.length) {
            void hydrateNames(userId, older, seq);
        }
    } catch (error) {
        if (!isCurrentRequest(seq)) {
            return;
        }
        console.debug('[mobile-friend-log] load older failed:', error);
        useMobileFriendLogStore.getState().setLoadOlderFailed(true);
    } finally {
        if (isCurrentRequest(seq)) {
            useMobileFriendLogStore.getState().setLoadingMore(false);
        }
    }
}

// ── 筛选 ───────────────────────────────────────────────────────────────────

/** 写入整套筛选并重取首屏（抽屉点「应用」时一次写完，只重查一次）。 */
export function applyMobileFriendLogFilters(
    filters: MobileFriendLogFilters
): void {
    const store = useMobileFriendLogStore.getState();
    store.setFilters({
        selectedTypes: Array.from(
            new Set(
                filters.selectedTypes
                    .map((type) => normalizeFriendLogText(type))
                    .filter(Boolean)
            )
        ),
        targetUser: filters.targetUser
            ? {
                  id: normalizeFriendLogText(filters.targetUser.id),
                  name: normalizeFriendLogText(filters.targetUser.name)
              }
            : null,
        searchQuery: filters.searchQuery,
        dateFrom: filters.dateFrom,
        dateTo: filters.dateTo
    });
    store.setRows([]);
    store.setPaging(null, false);
    store.setLoadOlderFailed(false);
    void loadMobileFriendLogLatest();
}

/** 清空全部筛选（类型 / 目标用户 / 关键词 / 日期区间）。 */
export function clearMobileFriendLogFilters(): void {
    applyMobileFriendLogFilters({
        selectedTypes: [],
        targetUser: null,
        searchQuery: '',
        dateFrom: '',
        dateTo: ''
    });
}

/** 行动作「只看这个用户」。 */
export function setMobileFriendLogTargetUser(
    user: MobileFriendLogTargetUser | null
): void {
    const filters = currentFilters();
    applyMobileFriendLogFilters({ ...filters, targetUser: user });
}

// ── 行级操作 ───────────────────────────────────────────────────────────────

/**
 * 删除一条好友日志（按行所属账号）。
 *
 * 用户铁律：**行自带账号身份的动作按行执行，owner 缺失即拒绝** ——
 * 聚合态拿不到 `ownerUserId` 就抛 `MOBILE_FRIEND_LOG_ROW_OWNER_MISSING`，
 * 绝不悄悄落到当前会话账号上。
 */
export async function deleteMobileFriendLogRow(
    row: MobileFriendLogRow
): Promise<void> {
    if (!isMobileHostAvailable()) {
        throw new Error(MOBILE_FRIEND_LOG_HOST_UNAVAILABLE);
    }
    const scope = readMobileQueryScope();
    const identity = resolveMobileRowActionIdentity({
        mode: scope.mode,
        focusedUserId: scope.focusedUserId,
        activeUserId: scope.activeUserId,
        rowOwnerUserId: row.ownerUserId
    });
    if (!identity.ok) {
        throw new Error(MOBILE_FRIEND_LOG_ROW_OWNER_MISSING);
    }
    // 删除目标 = 行所属账号；行没带归属时才是当前视角账号（聚焦 / 单账号）。
    const ownerUserId =
        row.ownerUserId || identity.actingUserId || scope.activeUserId;
    if (!ownerUserId) {
        throw new Error(MOBILE_FRIEND_LOG_ROW_OWNER_MISSING);
    }

    const store = useMobileFriendLogStore.getState();
    // 行必须还属于当前窗口：范围变了 / 正在重取时不删（删的是另一个账号的表）。
    if (
        store.status !== 'ready' ||
        store.scopeKey !== mobileQueryScopeKey(scope)
    ) {
        throw new Error(MOBILE_FRIEND_LOG_SCOPE_CHANGED);
    }
    const rowKey = getMobileFriendLogRowKey(row);
    if (store.deletingRowKey) {
        return;
    }
    store.setDeletingRowKey(rowKey);
    try {
        const affected = Number(
            await commands.appFriendLogHistoryDelete(
                ownerUserId,
                toMobileFriendLogDeleteEntry(row)
            )
        );
        if (!Number.isFinite(affected) || affected <= 0) {
            throw new Error(MOBILE_FRIEND_LOG_DELETE_NONE);
        }
        const next = useMobileFriendLogStore.getState();
        next.setRows(
            next.rows.filter(
                (current) => getMobileFriendLogRowKey(current) !== rowKey
            )
        );
    } finally {
        useMobileFriendLogStore.getState().setDeletingRowKey('');
    }
}

/** 登出 / 切账号时清空镜像与名称状态。 */
export function resetMobileFriendLog(): void {
    requestSeq += 1;
    resetNameState();
    useMobileFriendLogStore.getState().reset();
}

/** 原始后端行（测试 / 调试用；界面只消费归一化后的行）。 */
export type MobileFriendLogRawRow = FriendLogHistoryRowOutput;
