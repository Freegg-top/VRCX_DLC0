import {
    commands,
    type NotificationMarkSeenBatchItem,
    type NotificationMarkSeenItemResult
} from '@/platform/tauri/bindings';
import { PlatformCommandError } from '@/platform/tauri/errors';
import notificationPersistenceRepository, {
    NOTIFICATION_LIST_LOAD_LIMIT,
    NOTIFICATION_OLDER_PAGE_SIZE,
    notificationListCursorOf,
    type NotificationListCursor
} from '@/repositories/notificationPersistenceRepository';
import type {
    NotificationResponse,
    NotificationRow
} from '@/repositories/notificationPersistenceRepository';
import { refreshAccountCounts } from '@/services/accountRegistryService';
import { actingUserIdFields } from '@/services/actingIdentityService';
import i18n from '@/services/i18nService';
import {
    resolveNotificationActingUserId,
    sendNotificationButtonResponse
} from '@/services/notificationActionService';
import {
    setShellVrcUnseenNotificationCount,
    syncShellNotificationDot
} from '@/services/shellNotificationDotService';
import {
    resolveAccountScopeMode,
    type AccountScopeMode
} from '@/shared/accounts/accountScopePolicy';
import { isMultiAccountUiVisible } from '@/shared/accounts/multiAccountMode';
import { getDismissResponse } from '@/shared/utils/notificationResponse';
import {
    isNotificationExpired,
    isUnreadInvite,
    isUnseenNotification,
    RECENT_WINDOW_MS
} from '@/shared/utils/notificationSeen';
import { isRecord } from '@/shared/utils/record';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import {
    isRecentDismissible,
    type MarkAllSeenProgress,
    type MarkAllSeenResult,
    type MarkNotificationReadResult,
    markRowsSeen,
    mergeLoadedNotificationRows,
    type NotificationPatch,
    type NotificationViewScope,
    resolveNotificationOwnerUserId,
    useVrcNotificationStore
} from '@/state/vrcNotificationStore';

const pendingReadIds = new Set<string>();
let notificationScopeGeneration = 0;
let notificationRowsRevision = 0;

type RuntimeAuthSnapshot = {
    currentUserId?: string | null;
    currentUserEndpoint?: string;
};
type NotificationOperationScope = {
    currentUserId: string;
    currentUserEndpoint: string;
    generation: number;
};

/**
 * 通知查询的账号范围。
 *
 * 三态（聚焦 / 聚合 / 单账号）与 feed / ownerDataScope / 玩家管理**同源**
 * （accountScopePolicy），这里只负责物化成 owner 列表：
 *
 * - `single`：只看活跃账号（多账号 UI 不可见）；
 * - `focused`：只看聚焦账号 —— 聚焦的就是活跃账号时也只看它；
 * - `aggregate`：一次跨账号合流查询（`ownerUserIds` 全部账号），行上带归属。
 */
export type NotificationAccountScope = {
    mode: AccountScopeMode;
    /**
     * 要查询的账号：聚合态作为 `ownerUserIds` 整包传给一次合流查询；
     * 聚焦 / 单账号态只查 `ownerUserIds[0]`（不带 `ownerUserIds` 字段）。
     */
    ownerUserIds: string[];
};

function normalizeNotificationId(value: string | null | undefined): string {
    return value?.trim() ?? '';
}

function normalizeNotificationIds(value: string | string[]): string[] {
    return (Array.isArray(value) ? value : [value])
        .map((entry) => normalizeNotificationId(entry))
        .filter(Boolean);
}

function normalizeUserId(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

function getCurrentAuth(): RuntimeAuthSnapshot {
    return useRuntimeStore.getState().auth;
}

function captureNotificationScope(): NotificationOperationScope | null {
    const auth = getCurrentAuth();
    const currentUserId = String(auth.currentUserId || '');
    if (!currentUserId) {
        return null;
    }
    return {
        currentUserId,
        currentUserEndpoint: String(auth.currentUserEndpoint || ''),
        generation: notificationScopeGeneration
    };
}

function isCurrentNotificationScope(
    scope: NotificationOperationScope
): boolean {
    const auth = getCurrentAuth();
    return (
        notificationScopeGeneration === scope.generation &&
        String(auth.currentUserId || '') === scope.currentUserId &&
        String(auth.currentUserEndpoint || '') === scope.currentUserEndpoint
    );
}

/**
 * 解析通知的账号范围。
 *
 * 三态判定走 accountScopePolicy（与 feed / ownerDataScope / 玩家管理同源）；
 * 通知自己的细节只有一条：聚合态里当前活跃账号始终参与（它的实时推送要有归属）。
 *
 * 聚合态把全部账号作为 `ownerUserIds` 交给一次合流查询（跨账号统一排序、
 * 统一游标）；聚焦 / 单账号态保持历史行为（只传 `userId`）。
 * 多账号 UI 不可见（总开关关 / 单账号）时一律按单账号处理，行为与今天一致。
 */
export function resolveNotificationAccountScope(
    currentUserId: string | null | undefined
): NotificationAccountScope {
    const current = normalizeUserId(currentUserId);
    const registry = useAccountRegistryStore.getState();
    const multiAccountUi = isMultiAccountUiVisible(
        useMultiAccountStore.getState().enabled,
        registry.accounts.length
    );
    const focusedUserId = useAccountScopeStore.getState().focusedUserId;
    const mode = resolveAccountScopeMode({ multiAccountUi, focusedUserId });

    if (mode === 'single') {
        return { mode, ownerUserIds: [current] };
    }
    if (mode === 'focused') {
        // 聚焦任意账号（含活跃账号自己）都只查它 —— 绝不能落进聚合分支。
        return { mode, ownerUserIds: [normalizeUserId(focusedUserId)] };
    }

    const ownerUserIds: string[] = [];
    const pushOwner = (userId: string) => {
        const normalized = normalizeUserId(userId);
        if (normalized && !ownerUserIds.includes(normalized)) {
            ownerUserIds.push(normalized);
        }
    };
    for (const account of registry.accounts) {
        pushOwner(account.userId);
    }
    // 当前活跃账号始终参与：它的实时推送要有归属。
    pushOwner(current);
    return { mode, ownerUserIds };
}

function viewScopeOf(scope: NotificationAccountScope): NotificationViewScope {
    // 视图范围由三态决定（不再靠 owner 列表长度猜）：
    // 聚合 → 全部账号归并；聚焦 / 单账号 → 只看那一个账号。
    if (scope.mode === 'aggregate') {
        return { kind: 'all' };
    }
    return { kind: 'owner', ownerUserId: scope.ownerUserIds[0] ?? '' };
}

function canMarkNotificationRead(notification: NotificationRow): boolean {
    return isUnseenNotification(notification) || isUnreadInvite(notification);
}

/**
 * 已读动作之后立刻把注册表里的未读计数对齐后端（best-effort）。
 *
 * 根因：`AccountRecord.unreadNotificationCount` 过去只在 `loadAccountRegistry()`
 * 整表重载时重建，已读动作完全不碰注册表 —— 聚合卡 / 聚合面板的「未读 M」
 * 要等重开应用、切账号或账号增删才变（看起来就是「标了已读数字不动」）。
 *
 * 这里走轻量接口 `refreshAccountCounts()`：只重读 `app__account_overview_list`
 * 并 patch 计数，不重算身份、不回写配置、不重拉名册索引；计数口径不变。
 * 作用域已切换（切账号 / reset）时直接跳过，避免把旧范围的结果写进新会话。
 */
async function refreshBackendUnreadCounts(
    scope: NotificationOperationScope
): Promise<void> {
    if (!isCurrentNotificationScope(scope)) {
        return;
    }
    try {
        await refreshAccountCounts();
    } catch (error) {
        console.debug(
            '[vrc-notification] refresh account unread counts failed:',
            error
        );
    }
}

/**
 * 批量「全部已读」的目标口径 = **后端未读计数口径**
 * （`account_overview`：v1 `seen = 0 且未过期` + v2 `seen = 0 且未过期`）。
 *
 * 与单行「标为已读」动作的 UI 口径（`canMarkNotificationRead`：只认 v2 未读 /
 * v1 好友请求 / invite）**故意不同**：聚合卡片的「未读 M」按后端全量计数，批量动作
 * 必须把同一批行标掉数字才可能归零；单行动作口径保持不变。
 *
 * `seen !== true` 对齐后端 `COALESCE(seen, 0) = 0`（NULL / 0 都算未读）。
 */
function isBackendUnreadNotification(notification: NotificationRow): boolean {
    return notification?.seen !== true && !isNotificationExpired(notification);
}

function notificationMarkSeenBatchItem(
    notification: NotificationRow
): NotificationMarkSeenBatchItem | null {
    const id = normalizeNotificationId(notification.id);
    if (!id) {
        return null;
    }
    return {
        id,
        version: Number(notification.version) || 1
    };
}

function syncShellUnseenCount(unseenCount: number, force = false) {
    setShellVrcUnseenNotificationCount(unseenCount);
    if (force) {
        syncShellNotificationDot(true);
    }
}

function syncRowsChanged() {
    notificationRowsRevision += 1;
    syncShellUnseenCount(useVrcNotificationStore.getState().unseenCount);
}

/**
 * 切身份批次失败时原样透出后端文案。
 *
 * 平台层会把命令名拼进 `message`（`Tauri command failed: <命令>: <后端文案>`），
 * 而「该账号凭据已过期，请重新登录」/ stale 这类原因只有后端知道 —— 这里取
 * 结构化 payload（`PlatformCommandError.cause`）里的原始 message。
 * 主会话批次（未切身份）保持今天的错误对象不变，零回归。
 */
function actingBatchError(error: unknown): unknown {
    if (!(error instanceof PlatformCommandError)) {
        return error;
    }
    const cause = error.cause;
    if (!isRecord(cause) || typeof cause.message !== 'string') {
        return error;
    }
    const backendText = cause.message.trim();
    if (!backendText) {
        return error;
    }
    const backendError = new Error(backendText);
    backendError.name = error.name;
    backendError.cause = error;
    return backendError;
}

/**
 * 已读批量：**每批只含同一个账号的行**，按行所属账号切身份。
 *
 * `app__notification_mark_seen_batch` 的 input 带可选 `actingUserId`：
 * - 缺省 = 主会话（活跃账号的行，payload 与今天逐字节一致）；
 * - 带 owner = 后端用该账号的隔离客户端执行，**v1 / v2 行都写该账号分表并真正发远端**
 *   （前端不再自己跳过 v1）。
 *
 * 不同账号绝不混进同一个 batch —— 混批会写到错误的账号表里。
 */
async function runMarkReadBatch(
    scope: NotificationOperationScope,
    items: NotificationMarkSeenBatchItem[],
    ownerUserId: string
) {
    const ids = items.map((item) => item.id);
    for (const id of ids) {
        pendingReadIds.add(id);
    }
    markVrcNotificationsSeen(ids, ownerUserId);
    const clearPending = () => {
        for (const id of ids) {
            pendingReadIds.delete(id);
        }
    };
    const actingUserId = resolveNotificationActingUserId(ownerUserId);
    try {
        const result = await commands.appNotificationMarkSeenBatch({
            items,
            ...actingUserIdFields(actingUserId)
        });
        clearPending();
        return result;
    } catch (error) {
        clearPending();
        if (isCurrentNotificationScope(scope)) {
            await loadVrcNotificationsForCurrentUser().catch((error) => {
                console.debug(
                    '[vrc-notification] reload notifications failed:',
                    error
                );
            });
        }
        throw actingUserId ? actingBatchError(error) : error;
    }
}

type NotificationQueryRows = Awaited<
    ReturnType<typeof notificationPersistenceRepository.queryNotificationsPage>
>['items'];

/**
 * 聚合态的跨账号翻页游标（后端 `nextCursor` 原样保存、原样回传）。
 *
 * `aggregateCursorOwnerKey` 记录这份游标对应的账号集合：全局游标按账号位次编码，
 * 账号集合一变（增删账号）游标即失效，必须重置。
 */
let aggregateOlderCursor: NotificationListCursor | null = null;
let aggregateCursorOwnerKey = '';

function notificationOwnerKey(ownerUserIds: readonly string[]): string {
    // 后端按 user id 排序定位次：集合相同即等价，与传入顺序无关。
    return [...ownerUserIds].sort().join(',');
}

function resetAggregateCursor(): void {
    aggregateOlderCursor = null;
    aggregateCursorOwnerKey = '';
}

/**
 * 按行上的 `ownerUserId` 把一页合流结果分桶（聚合态）。
 *
 * 范围内每个账号都建桶（没有行的账号也要清空旧行）；归属解析不出的行丢弃 ——
 * 存进错误的账号桶会让已读 / 忽略这类写操作以错误账号执行。
 */
function bucketRowsByOwner(
    rows: NotificationQueryRows,
    ownerUserIds: readonly string[]
): Map<string, NotificationQueryRows> {
    const rowsByOwner = new Map<string, NotificationQueryRows>(
        ownerUserIds.map((ownerUserId) => [ownerUserId, []])
    );
    for (const row of rows) {
        const ownerUserId = normalizeUserId(row?.ownerUserId);
        if (!ownerUserId) {
            console.warn(
                '[vrc-notification] merged row without an owner account was skipped:',
                row?.id
            );
            continue;
        }
        const bucket = rowsByOwner.get(ownerUserId);
        if (bucket) {
            bucket.push(row);
        } else {
            rowsByOwner.set(ownerUserId, [row]);
        }
    }
    return rowsByOwner;
}

function applyLoadedRowsForOwner(
    ownerUserId: string,
    rows: NotificationQueryRows,
    olderCursor: NotificationListCursor | null,
    limit: number,
    rowsRevision: number
): void {
    let nextRows = markRowsSeen(rows, pendingReadIds);
    if (notificationRowsRevision !== rowsRevision) {
        nextRows = mergeLoadedNotificationRows(
            nextRows,
            useVrcNotificationStore.getState().rowsByOwner[ownerUserId] ?? []
        );
    }
    useVrcNotificationStore
        .getState()
        .setLoadedRowsForOwner(ownerUserId, nextRows, olderCursor, limit);
}

export async function loadVrcNotificationsForCurrentUser({
    fromTop = false
}: { fromTop?: boolean } = {}): Promise<NotificationRow[]> {
    const store = useVrcNotificationStore.getState();
    const scope = captureNotificationScope();
    if (!scope) {
        store.clearRows(
            'idle',
            i18n.t('view.notifications.toast.no_current_user_session')
        );
        notificationRowsRevision += 1;
        syncShellUnseenCount(0, true);
        return [];
    }

    const accountScope = resolveNotificationAccountScope(scope.currentUserId);
    store.setViewScope(viewScopeOf(accountScope));
    store.setLoadState('running', '');
    const rowsRevision = notificationRowsRevision;
    const limit = fromTop
        ? NOTIFICATION_LIST_LOAD_LIMIT
        : Math.max(NOTIFICATION_LIST_LOAD_LIMIT, store.loadedLimit);
    const ownerUserIds = accountScope.ownerUserIds;
    const isAggregate = accountScope.mode === 'aggregate';
    try {
        // 聚合态：一次跨账号合流查询（行带 ownerUserId、统一游标）；
        // 聚焦 / 单账号态：只传 userId，行为与今天一致。
        const page =
            await notificationPersistenceRepository.queryNotificationsPage(
                isAggregate
                    ? { userId: scope.currentUserId, ownerUserIds, limit }
                    : { userId: ownerUserIds[0] ?? '', limit }
            );
        const loadedRows = page.items;
        if (!isCurrentNotificationScope(scope)) {
            return loadedRows;
        }
        if (isAggregate) {
            // 全局游标原样保存（带 ownerUserId）：翻页时原样回传。
            const olderCursor = page.hasMore ? page.nextCursor : null;
            for (const [ownerUserId, rows] of bucketRowsByOwner(
                loadedRows,
                ownerUserIds
            )) {
                applyLoadedRowsForOwner(
                    ownerUserId,
                    rows,
                    olderCursor,
                    limit,
                    rowsRevision
                );
            }
            aggregateOlderCursor = olderCursor;
            aggregateCursorOwnerKey = notificationOwnerKey(ownerUserIds);
        } else {
            applyLoadedRowsForOwner(
                ownerUserIds[0] ?? '',
                loadedRows,
                loadedRows.length >= limit
                    ? notificationListCursorOf(loadedRows.at(-1))
                    : null,
                limit,
                rowsRevision
            );
            resetAggregateCursor();
        }
        notificationRowsRevision += 1;
        syncShellUnseenCount(
            useVrcNotificationStore.getState().unseenCount,
            true
        );
        return loadedRows;
    } catch (error) {
        if (!isCurrentNotificationScope(scope)) {
            return [];
        }
        const message =
            error instanceof Error
                ? error.message
                : 'Failed to load VRChat notifications.';
        if (notificationRowsRevision !== rowsRevision) {
            store.setLoadState('error', message);
            syncShellUnseenCount(
                useVrcNotificationStore.getState().unseenCount,
                true
            );
            throw error;
        }
        store.clearRows('error', message);
        notificationRowsRevision += 1;
        syncShellUnseenCount(0, true);
        throw error;
    }
}

let olderNotificationsRequest: Promise<void> | null = null;

export function loadOlderVrcNotificationsForCurrentUser(): Promise<void> {
    if (olderNotificationsRequest) {
        return olderNotificationsRequest;
    }
    const scope = captureNotificationScope();
    if (!scope) {
        return Promise.resolve();
    }
    const accountScope = resolveNotificationAccountScope(scope.currentUserId);

    if (accountScope.mode === 'aggregate') {
        const ownerUserIds = accountScope.ownerUserIds;
        const ownerKey = notificationOwnerKey(ownerUserIds);
        const cursor = aggregateOlderCursor;
        if (!cursor) {
            return Promise.resolve();
        }
        if (aggregateCursorOwnerKey !== ownerKey) {
            // 账号集合变了：全局游标里的账号位次失效，重置后从顶部重查。
            resetAggregateCursor();
            olderNotificationsRequest = loadVrcNotificationsForCurrentUser({
                fromTop: true
            })
                .then(() => undefined)
                .finally(() => {
                    olderNotificationsRequest = null;
                });
            return olderNotificationsRequest;
        }
        olderNotificationsRequest = (async () => {
            try {
                const page =
                    await notificationPersistenceRepository.queryNotificationsPage(
                        {
                            userId: scope.currentUserId,
                            ownerUserIds,
                            limit: NOTIFICATION_OLDER_PAGE_SIZE,
                            // 游标原样回传（含 ownerUserId），不自己重算。
                            cursor
                        }
                    );
                if (!isCurrentNotificationScope(scope)) {
                    return;
                }
                const latestScope = resolveNotificationAccountScope(
                    scope.currentUserId
                );
                if (
                    aggregateOlderCursor !== cursor ||
                    latestScope.mode !== 'aggregate' ||
                    notificationOwnerKey(latestScope.ownerUserIds) !== ownerKey
                ) {
                    // 游标 / 账号集合在查询期间被换掉（重新加载 / 切账号）：丢弃这一页。
                    return;
                }
                const olderCursor = page.hasMore ? page.nextCursor : null;
                for (const [ownerUserId, rows] of bucketRowsByOwner(
                    page.items,
                    ownerUserIds
                )) {
                    useVrcNotificationStore
                        .getState()
                        .appendOlderRowsForOwner(
                            ownerUserId,
                            markRowsSeen(rows, pendingReadIds),
                            olderCursor
                        );
                }
                aggregateOlderCursor = olderCursor;
                syncRowsChanged();
            } catch (error) {
                // 更早一页失败不打断列表（与旧实现「失败账号跳过」一致）。
                console.warn(
                    '[vrc-notification] failed to load older notifications:',
                    error
                );
            } finally {
                olderNotificationsRequest = null;
            }
        })();
        return olderNotificationsRequest;
    }

    const state = useVrcNotificationStore.getState();
    const ownerUserId = accountScope.ownerUserIds[0] ?? '';
    const cursor = state.olderCursorByOwner[ownerUserId] ?? null;
    if (!ownerUserId || !cursor) {
        return Promise.resolve();
    }
    olderNotificationsRequest = (async () => {
        try {
            const page =
                await notificationPersistenceRepository.queryNotificationsPage({
                    userId: ownerUserId,
                    limit: NOTIFICATION_OLDER_PAGE_SIZE,
                    cursor
                });
            if (!isCurrentNotificationScope(scope)) {
                return;
            }
            const currentCursor =
                useVrcNotificationStore.getState().olderCursorByOwner[
                    ownerUserId
                ];
            if (currentCursor !== cursor) {
                // 游标在查询期间被换掉（重新加载 / 切账号）：丢弃这一页。
                return;
            }
            useVrcNotificationStore
                .getState()
                .appendOlderRowsForOwner(
                    ownerUserId,
                    markRowsSeen(page.items, pendingReadIds),
                    page.items.length >= NOTIFICATION_OLDER_PAGE_SIZE
                        ? notificationListCursorOf(page.items.at(-1))
                        : null
                );
            syncRowsChanged();
        } catch (error) {
            console.warn(
                '[vrc-notification] failed to load older notifications:',
                error
            );
        } finally {
            olderNotificationsRequest = null;
        }
    })();
    return olderNotificationsRequest;
}

export async function refreshVrcNotificationsForCurrentUser(): Promise<
    NotificationRow[]
> {
    const scope = captureNotificationScope();
    if (!scope) {
        return loadVrcNotificationsForCurrentUser();
    }
    useVrcNotificationStore.getState().setLoadState('running', '');
    let syncFailed = false;
    let syncError: unknown;
    try {
        await commands.appNotificationSync();
    } catch (error) {
        syncFailed = true;
        syncError = error;
    }
    if (!isCurrentNotificationScope(scope)) {
        return [];
    }
    const rows = await loadVrcNotificationsForCurrentUser();
    if (!isCurrentNotificationScope(scope)) {
        return rows;
    }
    if (syncFailed) {
        useVrcNotificationStore
            .getState()
            .setLoadState(
                'error',
                syncError instanceof Error
                    ? syncError.message
                    : 'Failed to refresh VRChat notifications.'
            );
        throw syncError;
    }
    return rows;
}

export function setVrcNotificationCenterOpen(isCenterOpen: boolean): void {
    useVrcNotificationStore.getState().setCenterOpen(isCenterOpen);
    if (isCenterOpen) {
        refreshVrcNotificationsForCurrentUser().catch((error) => {
            console.debug(
                '[vrc-notification] refresh notifications failed:',
                error
            );
        });
    }
}

export function openVrcNotificationCenter(): void {
    setVrcNotificationCenterOpen(true);
}

/**
 * 通知行的归属账号：只认 store 里记录的 owner。
 *
 * 解析不出就返回 null——**绝不回落活跃会话账号**（那会以错误账号执行已读/忽略
 * 这类写操作）。调用方遇到 null 必须拒绝该行。
 */
function ownerUserIdOf(notification: NotificationRow): string | null {
    return (
        resolveNotificationOwnerUserId(
            useVrcNotificationStore.getState(),
            notification?.id
        ) ?? null
    );
}

const NOTIFICATION_OWNER_UNRESOLVED_MESSAGE =
    'Notification owner account could not be resolved; refresh and try again.';

export function upsertVrcNotification(
    notification: NotificationRow,
    ownerUserId?: string
): void {
    if (!notification?.id) {
        return;
    }
    const owner =
        normalizeUserId(ownerUserId) ||
        String(getCurrentAuth().currentUserId || '');
    if (!owner) {
        return;
    }
    useVrcNotificationStore.getState().upsertNotification(notification, owner);
    syncRowsChanged();
}

export function patchVrcNotification(
    id: string,
    fields: NotificationPatch
): void {
    const normalizedId = normalizeNotificationId(id);
    if (!normalizedId) {
        return;
    }
    useVrcNotificationStore.getState().patchNotification(normalizedId, fields);
    syncRowsChanged();
}

export function expireVrcNotifications(
    ids: string | string[],
    ownerUserId?: string
): void {
    const idSet = new Set(normalizeNotificationIds(ids));
    if (!idSet.size) {
        return;
    }
    useVrcNotificationStore
        .getState()
        .expireNotifications(idSet, normalizeUserId(ownerUserId) || undefined);
    syncRowsChanged();
}

export function markVrcNotificationsSeen(
    ids: string | string[],
    ownerUserId?: string
): void {
    const idSet = new Set(normalizeNotificationIds(ids));
    if (!idSet.size) {
        return;
    }
    useVrcNotificationStore
        .getState()
        .markNotificationsSeen(
            idSet,
            normalizeUserId(ownerUserId) || undefined
        );
    syncRowsChanged();
}

export async function markVrcNotificationRead(
    notification?: NotificationRow | null
): Promise<MarkNotificationReadResult> {
    const scope = captureNotificationScope();
    const item = notification
        ? notificationMarkSeenBatchItem(notification)
        : null;
    if (
        !scope ||
        !notification ||
        !item ||
        !canMarkNotificationRead(notification)
    ) {
        return { remoteFailed: false, message: '' };
    }
    const ownerUserId = ownerUserIdOf(notification);
    if (!ownerUserId) {
        return {
            remoteFailed: true,
            message: NOTIFICATION_OWNER_UNRESOLVED_MESSAGE
        };
    }
    let result: Awaited<ReturnType<typeof runMarkReadBatch>>;
    try {
        result = await runMarkReadBatch(scope, [item], ownerUserId);
    } finally {
        // 成功 / 远端失败 / 批次抛错都要对齐计数：本地 seen 写不进去时
        // 卡片数字保持原值，用户能直接看到「没标掉」。
        await refreshBackendUnreadCounts(scope);
    }
    const failed = result.items.find(
        (resultItem) => resultItem.state === 'remoteFailed'
    );
    if (failed && isCurrentNotificationScope(scope)) {
        useVrcNotificationStore.getState().flagReadFailure(failed.id);
    }
    return {
        remoteFailed: Boolean(failed),
        message: failed?.message || ''
    };
}

/**
 * 上游新增：把通知从抽屉里收起（不删数据，只是不再出现在抽屉列表）。
 *
 * 「全部已读」与单条清除都会顺手收起群组变更通知 —— 它们没有可标的已读态，
 * 留在抽屉里会一直顶着未读角标。
 */
export function hideVrcNotificationsFromDrawer(ids: string | string[]): void {
    const idSet = new Set(normalizeNotificationIds(ids));
    if (idSet.size) {
        useVrcNotificationStore.getState().hideFromDrawer(idSet);
    }
}

/**
 * 一次把多行标为已读（与单行 `markVrcNotificationRead` 同一通道）。
 *
 * 按行所属账号分组、每组各发一批：不同账号绝不混进同一个 batch。
 * 某个账号失败（凭据过期 / stale 等）只记一条 warn，其余账号照常发 ——
 * 这里是关面板时的静默收尾，不能因为一个账号把其它账号的已读也卡掉。
 */
export async function markVrcNotificationsRead(
    notifications: readonly NotificationRow[]
): Promise<void> {
    const scope = captureNotificationScope();
    if (!scope) {
        return;
    }
    const itemsByOwner = new Map<string, NotificationMarkSeenBatchItem[]>();
    for (const notification of notifications) {
        if (!notification || !canMarkNotificationRead(notification)) {
            continue;
        }
        const item = notificationMarkSeenBatchItem(notification);
        const ownerUserId = ownerUserIdOf(notification);
        if (!item || !ownerUserId) {
            // 归属不明的行直接拒绝：绝不以活跃账号代劳。
            continue;
        }
        const items = itemsByOwner.get(ownerUserId) ?? [];
        items.push(item);
        itemsByOwner.set(ownerUserId, items);
    }
    if (!itemsByOwner.size) {
        return;
    }
    try {
        for (const [ownerUserId, items] of itemsByOwner) {
            if (!isCurrentNotificationScope(scope)) {
                // 作用域已切换（切账号 / reset）：剩下的账号不能再以旧会话身份发。
                break;
            }
            try {
                await runMarkReadBatch(scope, items, ownerUserId);
            } catch (error) {
                console.warn(
                    `Failed to mark notifications read for ${ownerUserId}:`,
                    error
                );
            }
        }
    } finally {
        await refreshBackendUnreadCounts(scope);
    }
}

/**
 * 后端 `app__notification_mark_seen_batch` 的单批上限
 * （Rust `NOTIFICATION_MARK_SEEN_MAX_ITEMS`）：超限整批被拒，所以补拉出来的
 * 大批量必须按账号切片再发，不能把一个账号的全部未读塞进一个 batch。
 */
const NOTIFICATION_MARK_SEEN_BATCH_LIMIT = 1000;

/** 「全部已读」的一行目标：行 + 它自己的归属账号（补拉的行不在 store 里，归属必须自带）。 */
type NotificationMarkAllTarget = {
    notification: NotificationRow;
    ownerUserId: string;
};

/**
 * 补拉结果。
 *
 * - `rows`：作用域内**尚未加载**的未读行（已读判定沿用 `canMarkNotificationRead`）；
 * - `failedOwnerUserIds`：补拉失败的账号 —— 这些账号**一行都不标**（未读集合不完整，
 *   标了就是谎报已读）。
 */
type UnloadedUnreadBackfill = {
    rows: NotificationMarkAllTarget[];
    failedOwnerUserIds: Set<string>;
};

function cursorSortKey(cursor: NotificationListCursor): [number, string] {
    const millis = Date.parse(String(cursor?.createdAt ?? ''));
    return [Number.isFinite(millis) ? millis : 0, String(cursor?.id ?? '')];
}

/**
 * store 里已加载的行 → 单账号游标。
 *
 * 与 `notificationListCursorOf` 同口径（`id` + `createdAt` 缺一不可），只是 store 行
 * 的类型更宽松（`createdAt` 可能是 number / null，或只有 `created_at` 旧字段），
 * 这里收窄成后端认的字符串游标。
 */
function loadedRowCursor(
    row: NotificationRow | undefined
): NotificationListCursor | null {
    const id = normalizeNotificationId(row?.id);
    const createdAt = row?.createdAt ?? row?.created_at;
    if (
        !id ||
        createdAt === null ||
        createdAt === undefined ||
        createdAt === ''
    ) {
        return null;
    }
    return { createdAt: String(createdAt), id };
}

/**
 * 游标是否严格向更早推进（与后端 `(created_at, id)` 倒序口径一致）。
 *
 * 后端按「严格早于游标」筛行，正常情况下游标必然前进；万一游标不前进（后端异常 /
 * 口径变化）必须立刻停，否则补拉会变成无上限的翻页。
 */
function isStrictlyOlderCursor(
    next: NotificationListCursor,
    previous: NotificationListCursor | null
): boolean {
    if (!previous) {
        return true;
    }
    const [nextMillis, nextId] = cursorSortKey(next);
    const [previousMillis, previousId] = cursorSortKey(previous);
    if (nextMillis !== previousMillis) {
        return nextMillis < previousMillis;
    }
    return nextId < previousId;
}

/**
 * 把作用域内**尚未加载的未读通知**补齐（按账号分页拉取）。
 *
 * 根因：聚合卡片的「未读 M」是后端全量计数（v1+v2 里 `seen = 0` 且未过期的全部行），
 * 而「全部已读」过去只遍历 `store.rows`（已加载的那批），没翻到的未读永远清不掉。
 *
 * 补拉口径：
 * - 游标**明确为 null**（该账号已加载到底）→ 零查询；
 * - 游标非空（store 明知还有更早数据）→ 从**该账号自己**已加载的最后一行的游标起查
 *   （聚合态 store 里那份是全局游标，不能拿去当单账号游标用）；
 * - **从未加载过**（`olderCursorByOwner` 里没有这个账号）→ 从顶部起查（顺带吃到后端
 *   `includeUnseen`），补完再纳入标记；
 * - 逐页串行、沿用 `NOTIFICATION_OLDER_PAGE_SIZE` 与单账号游标推导（与
 *   `loadOlderVrcNotificationsForCurrentUser` 同款），不并发、不放大页；
 * - 收集口径与批量目标一致（后端未读计数口径，见 `isBackendUnreadNotification`）；
 * - 作用域在补拉期间被换掉（切账号 / reset）时返回 `null`，调用方什么都不标。
 */
async function collectUnloadedUnreadNotifications(
    scope: NotificationOperationScope,
    ownerUserIds: readonly string[]
): Promise<UnloadedUnreadBackfill | null> {
    const rows: NotificationMarkAllTarget[] = [];
    const failedOwnerUserIds = new Set<string>();

    for (const ownerUserId of ownerUserIds) {
        if (!ownerUserId) {
            continue;
        }
        const state = useVrcNotificationStore.getState();
        const cursors = state.olderCursorByOwner;
        const hasCursorEntry = Object.prototype.hasOwnProperty.call(
            cursors,
            ownerUserId
        );
        if (hasCursorEntry && !cursors[ownerUserId]) {
            // 游标明确为 null：该账号已加载到底，没有未加载的行，零查询。
            continue;
        }
        const loadedRows = state.rowsByOwner[ownerUserId] ?? [];
        const knownIds = new Set<string>();
        for (const row of loadedRows) {
            const id = normalizeNotificationId(row?.id);
            if (id) {
                knownIds.add(id);
            }
        }
        const ownerRows: NotificationMarkAllTarget[] = [];
        try {
            // 从未加载过 → 从顶部起查；否则接着已加载的最后一页往下翻。
            let cursor = hasCursorEntry
                ? loadedRowCursor(loadedRows.at(-1))
                : null;
            for (;;) {
                const page =
                    await notificationPersistenceRepository.queryNotificationsPage(
                        {
                            userId: ownerUserId,
                            limit: NOTIFICATION_OLDER_PAGE_SIZE,
                            cursor
                        }
                    );
                if (!isCurrentNotificationScope(scope)) {
                    return null;
                }
                const items = page?.items ?? [];
                for (const row of items) {
                    const id = normalizeNotificationId(row?.id);
                    if (!id || knownIds.has(id)) {
                        continue;
                    }
                    knownIds.add(id);
                    if (isBackendUnreadNotification(row)) {
                        ownerRows.push({ notification: row, ownerUserId });
                    }
                }
                // 单账号游标推导与既有「更早一页」一致：本页装满才继续翻。
                const nextCursor =
                    items.length >= NOTIFICATION_OLDER_PAGE_SIZE
                        ? notificationListCursorOf(items.at(-1))
                        : null;
                if (!nextCursor || !isStrictlyOlderCursor(nextCursor, cursor)) {
                    break;
                }
                cursor = nextCursor;
            }
            rows.push(...ownerRows);
        } catch (error) {
            // 该账号补拉失败：整账号跳过（已拉到的半截也不算数），绝不谎报已读。
            console.warn(
                `[vrc-notification] failed to backfill unread notifications for ${ownerUserId}:`,
                error
            );
            failedOwnerUserIds.add(ownerUserId);
        }
    }

    return { rows, failedOwnerUserIds };
}

function chunkMarkSeenItems(
    items: NotificationMarkSeenBatchItem[]
): NotificationMarkSeenBatchItem[][] {
    const chunks: NotificationMarkSeenBatchItem[][] = [];
    for (
        let index = 0;
        index < items.length;
        index += NOTIFICATION_MARK_SEEN_BATCH_LIMIT
    ) {
        chunks.push(
            items.slice(index, index + NOTIFICATION_MARK_SEEN_BATCH_LIMIT)
        );
    }
    return chunks;
}

/** 进行中的「全部已读」：补拉阶段还没有进度可看，用它挡住并发的第二次触发。 */
let markAllSeenInFlight: Promise<MarkAllSeenResult> | null = null;

export function markAllVrcNotificationsSeen(): Promise<MarkAllSeenResult> {
    if (markAllSeenInFlight) {
        // 与既有「进度进行中再点一次」同语义：直接静默返回，不重复标。
        return Promise.resolve({ failedCount: 0 });
    }
    const run = runMarkAllVrcNotificationsSeen();
    markAllSeenInFlight = run;
    const clear = () => {
        if (markAllSeenInFlight === run) {
            markAllSeenInFlight = null;
        }
    };
    run.then(clear, clear);
    return run;
}

async function runMarkAllVrcNotificationsSeen(): Promise<MarkAllSeenResult> {
    const store = useVrcNotificationStore.getState();
    const scope = captureNotificationScope();
    if (!scope || store.markAllSeenProgress) {
        return { failedCount: 0 };
    }
    // 上游新增：「全部已读」时把抽屉里的群组变更通知一并收起（它们没有可标的
    // 已读态，不收掉会一直顶着未读角标）。
    hideVrcNotificationsFromDrawer(
        Object.values(store.categories).flatMap((bucket) =>
            bucket.recent
                .filter((row) => row.type === 'groupChange')
                .map((row) => row.id ?? '')
        )
    );

    // 先补齐作用域内尚未加载的未读行（聚合态覆盖范围内每个账号，聚焦态只管聚焦账号）。
    const accountScope = resolveNotificationAccountScope(scope.currentUserId);
    const backfill = await collectUnloadedUnreadNotifications(
        scope,
        accountScope.ownerUserIds
    );
    if (!backfill || !isCurrentNotificationScope(scope)) {
        // 作用域在补拉期间被换掉：什么都不标（与既有「切账号后丢弃」一致）。
        return { failedCount: 0 };
    }

    const recentCutoff = Date.now() - RECENT_WINDOW_MS;
    // 批量目标口径 = 后端未读计数口径（v1+v2 里 seen=0 且未过期的全部行），
    // 外加既有的「最近可 dismiss 的已读行」（与今天一致）。
    const loadedTargets = useVrcNotificationStore
        .getState()
        .rows.filter(
            (notification) =>
                isBackendUnreadNotification(notification) ||
                isRecentDismissible(notification, recentCutoff)
        );
    const hasTargets = loadedTargets.length > 0 || backfill.rows.length > 0;
    if (!hasTargets) {
        // 没有任何可标的行；补拉失败的账号仍然要让用户看见（不能静默当作全部已读）。
        await refreshBackendUnreadCounts(scope);
        return { failedCount: backfill.failedOwnerUserIds.size };
    }

    const dismissTargets: {
        notification: NotificationRow;
        response: NotificationResponse;
        ownerUserId: string;
    }[] = [];
    const readRows: NotificationMarkAllTarget[] = [];
    /** 归属账号解析不出的行：整批拒绝（绝不以活跃账号代劳），计入失败。 */
    const unresolvedOwnerIds: string[] = [];
    const failedIds: string[] = [];
    /** 补拉失败的账号：一行都不标（未读集合不完整，标了就是谎报已读）。 */
    const skippedOwnerUserIds = backfill.failedOwnerUserIds;
    /** 因账号补拉失败而放弃的已加载行：只标记给 UI 看，不重复计入 failedCount。 */
    const skippedRowIds: string[] = [];
    /**
     * 分流：v2 未读行沿用既有「有 delete 响应就 dismiss」；**其余未读行（v1 的
     * message / boop / group.invite 等）一律走已读批次**（`seeNotification` 通道）——
     * 它们进不了单行「标为已读」的 UI 口径，但必须被批量标掉，否则卡片数字不归零。
     * 已读行仍按既有 `isRecentDismissible` 走 dismiss。
     */
    const classifyTarget = (
        notification: NotificationRow,
        ownerUserId: string
    ) => {
        const backendUnread = isBackendUnreadNotification(notification);
        const response =
            isUnseenNotification(notification) ||
            (!backendUnread && isRecentDismissible(notification, recentCutoff))
                ? getDismissResponse(notification.responses)
                : null;
        if (response) {
            dismissTargets.push({ notification, response, ownerUserId });
        } else {
            readRows.push({ notification, ownerUserId });
        }
    };

    for (const notification of loadedTargets) {
        const ownerUserId = ownerUserIdOf(notification);
        if (!ownerUserId) {
            // 归属不明的行整批拒绝（绝不以活跃账号代劳），计入失败让 UI 可见。
            unresolvedOwnerIds.push(normalizeNotificationId(notification.id));
            continue;
        }
        if (skippedOwnerUserIds.has(ownerUserId)) {
            // 该账号补拉失败：连已加载的行也不标，标记成失败让用户看得见。
            skippedRowIds.push(normalizeNotificationId(notification.id));
            continue;
        }
        classifyTarget(notification, ownerUserId);
    }
    for (const entry of backfill.rows) {
        if (skippedOwnerUserIds.has(entry.ownerUserId)) {
            continue;
        }
        classifyTarget(entry.notification, entry.ownerUserId);
    }

    const readItemsByOwner = new Map<string, NotificationMarkSeenBatchItem[]>();
    for (const entry of readRows) {
        const item = notificationMarkSeenBatchItem(entry.notification);
        if (!item) {
            continue;
        }
        const items = readItemsByOwner.get(entry.ownerUserId) ?? [];
        items.push(item);
        readItemsByOwner.set(entry.ownerUserId, items);
    }
    const readItemCount = Array.from(readItemsByOwner.values()).reduce(
        (total, items) => total + items.length,
        0
    );
    const dismissIds = dismissTargets.map((target) =>
        normalizeNotificationId(target.notification.id)
    );
    const updateProgress = (
        update: (progress: MarkAllSeenProgress) => MarkAllSeenProgress
    ) => {
        if (!isCurrentNotificationScope(scope)) {
            return;
        }
        store.updateMarkAllSeenProgress(update);
    };
    store.startMarkAllSeen({
        total: readItemCount + dismissIds.length,
        done: 0,
        activeId: '',
        queuedIds: dismissIds
    });

    const collectRemoteFailures = (
        results: NotificationMarkSeenItemResult[]
    ) => {
        for (const result of results) {
            if (result.state === 'remoteFailed') {
                failedIds.push(result.id);
                console.warn(
                    'Failed to mark VRChat notification as seen:',
                    result.message
                );
            }
        }
    };
    /** 副账号批次（切身份）失败时保留的第一条后端错误，收尾原样抛出。 */
    let actingBatchFailure: unknown = null;
    /**
     * 按账号跑一批已读。
     *
     * 主会话批次失败维持既有中断语义；副账号批次失败（凭据过期 / stale）
     * 只把该账号的行记为失败，**不牵连其它账号**，收尾时再原样抛出后端文案。
     */
    const runOwnerReadBatch = async (
        ownerUserId: string,
        items: NotificationMarkSeenBatchItem[]
    ) => {
        try {
            const result = await runMarkReadBatch(scope, items, ownerUserId);
            collectRemoteFailures(result.items);
        } catch (error) {
            if (!resolveNotificationActingUserId(ownerUserId)) {
                throw error;
            }
            for (const item of items) {
                failedIds.push(item.id);
            }
            actingBatchFailure ??= error;
            console.warn(
                `Failed to mark notifications seen for ${ownerUserId}:`,
                error
            );
        }
    };

    try {
        for (const [ownerUserId, items] of readItemsByOwner) {
            if (!items.length) {
                continue;
            }
            // 补拉可能让单个账号的未读超过后端单批上限：按账号切片，逐批发。
            for (const chunk of chunkMarkSeenItems(items)) {
                await runOwnerReadBatch(ownerUserId, chunk);
                updateProgress((progress) => ({
                    ...progress,
                    done: progress.done + chunk.length
                }));
            }
        }

        const failedDismissRows: {
            notification: NotificationRow;
            ownerUserId: string;
        }[] = [];
        for (const target of dismissTargets) {
            if (!isCurrentNotificationScope(scope)) {
                break;
            }
            const id = normalizeNotificationId(target.notification.id);
            updateProgress((progress) => ({
                ...progress,
                activeId: id,
                queuedIds: progress.queuedIds.filter(
                    (queuedId) => queuedId !== id
                )
            }));
            try {
                await sendNotificationButtonResponse({
                    currentUserId: target.ownerUserId,
                    notification: target.notification,
                    response: target.response
                });
                if (isCurrentNotificationScope(scope)) {
                    expireVrcNotifications(id, target.ownerUserId);
                }
            } catch (error) {
                if (isUnseenNotification(target.notification)) {
                    failedDismissRows.push({
                        notification: target.notification,
                        ownerUserId: target.ownerUserId
                    });
                } else {
                    failedIds.push(id);
                }
                console.warn('Failed to dismiss VRChat notification:', error);
            }
            updateProgress((progress) => ({
                ...progress,
                activeId: '',
                done: progress.done + 1
            }));
        }

        const fallbackItemsByOwner = new Map<
            string,
            NotificationMarkSeenBatchItem[]
        >();
        for (const entry of failedDismissRows) {
            const item = notificationMarkSeenBatchItem(entry.notification);
            if (!item) {
                continue;
            }
            const items = fallbackItemsByOwner.get(entry.ownerUserId) ?? [];
            items.push(item);
            fallbackItemsByOwner.set(entry.ownerUserId, items);
        }
        if (fallbackItemsByOwner.size && isCurrentNotificationScope(scope)) {
            for (const [ownerUserId, items] of fallbackItemsByOwner) {
                for (const chunk of chunkMarkSeenItems(items)) {
                    await runOwnerReadBatch(ownerUserId, chunk);
                }
            }
        }

        if (isCurrentNotificationScope(scope) && dismissIds.length) {
            await loadVrcNotificationsForCurrentUser();
        }
    } finally {
        if (isCurrentNotificationScope(scope)) {
            store.finishMarkAllSeen([
                ...failedIds,
                ...unresolvedOwnerIds,
                ...skippedRowIds
            ]);
        }
        // 无论成功、部分失败还是整批抛错：计数都要立刻对齐后端
        // （跳过 / 失败的账号数字保持原值，用户能直接看到「没清干净」）。
        await refreshBackendUnreadCounts(scope);
    }
    if (actingBatchFailure) {
        // 副账号批次失败：其它账号已经标完，这里原样抛出后端文案（凭据过期 / stale）。
        throw actingBatchFailure;
    }
    return {
        failedCount:
            failedIds.length +
            unresolvedOwnerIds.length +
            // 补拉失败的账号按账号计一次：即使一行都没加载到也要让 UI 知道没标完。
            skippedOwnerUserIds.size
    };
}

export function resetVrcNotificationState(): void {
    notificationScopeGeneration += 1;
    notificationRowsRevision += 1;
    resetAggregateCursor();
    // 与 store.reset() 清进度同语义：重置后允许立刻再点一次「全部已读」。
    markAllSeenInFlight = null;
    useVrcNotificationStore.getState().reset();
    syncShellUnseenCount(0);
}
