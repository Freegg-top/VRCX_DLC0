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
 * （accountScopePolicy），这里只负责物化成「每个账号各查一次」的 owner 列表：
 *
 * - `single`：只看活跃账号（多账号 UI 不可见）；
 * - `focused`：只看聚焦账号 —— 聚焦的就是活跃账号时也只看它；
 * - `aggregate`：每个账号各查一次再客户端归并。
 */
export type NotificationAccountScope = {
    mode: AccountScopeMode;
    /** 要查询的账号（每个账号各发一次 `queryNotifications`）。 */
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
 * 每个账号各发一次查询（`queryNotifications` 支持显式 userId），
 * 再在客户端按时间归并（跨账号没有统一游标）。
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
    ReturnType<typeof notificationPersistenceRepository.queryNotifications>
>;

type OwnerPage = {
    ownerUserId: string;
    rows: NotificationQueryRows;
    failed: boolean;
    error: unknown;
};

async function queryOwnerPage(
    ownerUserId: string,
    limit: number,
    cursor: NotificationListCursor | null
): Promise<OwnerPage> {
    try {
        return {
            ownerUserId,
            rows: await notificationPersistenceRepository.queryNotifications({
                userId: ownerUserId,
                limit,
                ...(cursor ? { cursor } : {})
            }),
            failed: false,
            error: null
        };
    } catch (error) {
        return { ownerUserId, rows: [], failed: true, error };
    }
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
    try {
        const pages = await Promise.all(
            ownerUserIds.map((ownerUserId) =>
                queryOwnerPage(ownerUserId, limit, null)
            )
        );
        const loadedRows = pages.flatMap((page) => page.rows);
        if (!isCurrentNotificationScope(scope)) {
            return loadedRows;
        }
        const allFailed =
            pages.length > 0 && pages.every((page) => page.failed);
        if (allFailed) {
            throw pages[0].error;
        }
        for (const page of pages) {
            if (page.failed) {
                // 单个账号失败不影响其它账号的展示（与 feed 合流一致）。
                console.warn(
                    `Failed to query notifications for ${page.ownerUserId}:`,
                    page.error
                );
                continue;
            }
            let rows = markRowsSeen(page.rows, pendingReadIds);
            if (notificationRowsRevision !== rowsRevision) {
                rows = mergeLoadedNotificationRows(
                    rows,
                    useVrcNotificationStore.getState().rowsByOwner[
                        page.ownerUserId
                    ] ?? []
                );
            }
            useVrcNotificationStore
                .getState()
                .setLoadedRowsForOwner(
                    page.ownerUserId,
                    rows,
                    page.rows.length >= limit
                        ? notificationListCursorOf(page.rows.at(-1))
                        : null,
                    limit
                );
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
    const state = useVrcNotificationStore.getState();
    const accountScope = resolveNotificationAccountScope(scope.currentUserId);
    const ownerUserIds = accountScope.ownerUserIds.filter(
        (ownerUserId) => state.olderCursorByOwner[ownerUserId] != null
    );
    if (!ownerUserIds.length) {
        return Promise.resolve();
    }
    const cursors = new Map(
        ownerUserIds.map((ownerUserId) => [
            ownerUserId,
            state.olderCursorByOwner[ownerUserId] ?? null
        ])
    );
    olderNotificationsRequest = (async () => {
        try {
            const pages = await Promise.all(
                ownerUserIds.map((ownerUserId) =>
                    queryOwnerPage(
                        ownerUserId,
                        NOTIFICATION_OLDER_PAGE_SIZE,
                        cursors.get(ownerUserId) ?? null
                    )
                )
            );
            if (!isCurrentNotificationScope(scope)) {
                return;
            }
            for (const page of pages) {
                if (page.failed) {
                    continue;
                }
                const currentCursor =
                    useVrcNotificationStore.getState().olderCursorByOwner[
                        page.ownerUserId
                    ];
                if (currentCursor !== cursors.get(page.ownerUserId)) {
                    // 游标在查询期间被换掉（重新加载 / 切账号）：丢弃这一页。
                    continue;
                }
                useVrcNotificationStore
                    .getState()
                    .appendOlderRowsForOwner(
                        page.ownerUserId,
                        markRowsSeen(page.rows, pendingReadIds),
                        page.rows.length >= NOTIFICATION_OLDER_PAGE_SIZE
                            ? notificationListCursorOf(page.rows.at(-1))
                            : null
                    );
            }
            syncRowsChanged();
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
    const result = await runMarkReadBatch(scope, [item], ownerUserId);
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

export async function markAllVrcNotificationsSeen(): Promise<MarkAllSeenResult> {
    const store = useVrcNotificationStore.getState();
    const scope = captureNotificationScope();
    const recentCutoff = Date.now() - RECENT_WINDOW_MS;
    const targetRows = store.rows.filter(
        (notification) =>
            canMarkNotificationRead(notification) ||
            isRecentDismissible(notification, recentCutoff)
    );
    if (!scope || store.markAllSeenProgress || !targetRows.length) {
        return { failedCount: 0 };
    }

    const dismissTargets: {
        notification: NotificationRow;
        response: NotificationResponse;
        ownerUserId: string;
    }[] = [];
    const readRows: { notification: NotificationRow; ownerUserId: string }[] =
        [];
    /** 归属账号解析不出的行：整批拒绝（绝不以活跃账号代劳），计入失败。 */
    const unresolvedOwnerIds: string[] = [];
    for (const notification of targetRows) {
        const response =
            isUnseenNotification(notification) ||
            isRecentDismissible(notification, recentCutoff)
                ? getDismissResponse(notification.responses)
                : null;
        const ownerUserId = ownerUserIdOf(notification);
        if (!ownerUserId) {
            // 归属不明的行整批拒绝（绝不以活跃账号代劳），计入失败让 UI 可见。
            unresolvedOwnerIds.push(normalizeNotificationId(notification.id));
            continue;
        }
        if (response) {
            dismissTargets.push({ notification, response, ownerUserId });
        } else {
            readRows.push({ notification, ownerUserId });
        }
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

    const failedIds: string[] = [];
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
            await runOwnerReadBatch(ownerUserId, items);
            updateProgress((progress) => ({
                ...progress,
                done: progress.done + items.length
            }));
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
                await runOwnerReadBatch(ownerUserId, items);
            }
        }

        if (isCurrentNotificationScope(scope) && dismissIds.length) {
            await loadVrcNotificationsForCurrentUser();
        }
    } finally {
        if (isCurrentNotificationScope(scope)) {
            store.finishMarkAllSeen([...failedIds, ...unresolvedOwnerIds]);
        }
    }
    if (actingBatchFailure) {
        // 副账号批次失败：其它账号已经标完，这里原样抛出后端文案（凭据过期 / stale）。
        throw actingBatchFailure;
    }
    return { failedCount: failedIds.length + unresolvedOwnerIds.length };
}

export function resetVrcNotificationState(): void {
    notificationScopeGeneration += 1;
    notificationRowsRevision += 1;
    useVrcNotificationStore.getState().reset();
    syncShellUnseenCount(0);
}
