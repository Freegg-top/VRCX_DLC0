import { parseLocation } from '@/shared/utils/location';
import { useRuntimeStore } from '@/state/runtimeStore';

import {
    commands,
    type NotificationActionOutcome,
    type NotificationListCursor,
    type NotificationMarkSeenBatchItem,
    type RealtimeNotificationProjection
} from '../bindings';
import { resolveMobileRowActionIdentity } from '../components/accounts/mobileAccountScopeModel';
import {
    canMarkMobileNotificationRead,
    isBackendUnreadNotification,
    normalizeNotificationText,
    notificationResponseSlot,
    notificationSenderName,
    notificationTargetOf,
    sortNotificationRowsDescending,
    type MobileNotificationActionKey,
    type MobileNotificationRow
} from '../components/notifications/notificationRowModel';
import {
    MOBILE_NOTIFICATION_BACKFILL_PAGE_SIZE,
    MOBILE_NOTIFICATION_MARK_SEEN_CHUNK,
    MOBILE_NOTIFICATION_OLDER_PAGE_SIZE,
    MOBILE_NOTIFICATION_PAGE_LIMIT,
    useMobileNotificationsStore
} from '../state/mobileNotificationsStore';
import { refreshMobileFriendRoster } from './mobileFriendRosterController';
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
 * 通知页控制器：命令 + 副作用，事实仍然在后端。
 *
 * - 列表：`app__notification_list_query`（首屏带 `includeUnseen`，翻页用游标）；
 * - 同步：`app__notification_sync`（刷新时先向 VRChat 拉一次再重查）；
 * - 已读：单行 / 批量都走 `app__notification_mark_seen_batch`；
 * - 计数：未读数取 `app__account_overview_list` 的**后端计数口径**，
 *   每次已读 / 动作之后立刻重读（桌面 `refreshAccountCounts` 的同一口径）；
 * - 动作：接受邀请 / 接受邀请请求 / 接受好友请求 / 回应 boop / 隐藏并过期；
 * - 实时：`realtimeNotificationProjection` 事件 → 新通知插顶部、已读 / 过期同步；
 * - 多账号：聚合 / 聚焦副号按 `mobileQueryScope` 传 `ownerUserIds`
 *   （后端按 owner 合并 + 统一游标）；未读数按账号分别取、聚合态显示合计；
 *   「全部已读」覆盖范围内**所有账号**（按行 owner 分批、以该账号身份标记）；
 *   行上动作按**行 owner** 执行，聚合态拿不到 owner 即拒绝。
 *
 * 单账号 / 聚焦活跃账号：所有动作都以当前账号身份发出，不带 `actingUserId`
 * （缺省 = 活跃会话，与桌面单账号路径逐字节一致）。
 */

/** 聚合态行上动作被拒绝（拿不到行 owner）时抛给页面提示。 */
export const MOBILE_NOTIFICATION_ROW_OWNER_MISSING = 'row-owner-missing';

/** 跨账号范围字段：单账号（`null`）时**整个键不存在**（payload 与今天逐字节一致）。 */
function ownerScopeFields(scope: MobileQueryScope): {
    ownerUserIds?: string[];
} {
    return scope.ownerUserIds ? { ownerUserIds: scope.ownerUserIds } : {};
}

/**
 * 行上动作的身份与数据归属。
 *
 * - `ownerUserId`：这一行属于哪个账号的分表（单账号查询行上为空 → 当前会话账号）；
 * - `actingUserId`：以谁的身份执行（聚合态 = 行 owner；聚焦 = 聚焦账号；
 *   单账号 / 聚焦活跃账号 = 不传）。
 * 聚合态拿不到行 owner → 拒绝（不回退到当前会话账号）。
 */
function resolveRowIdentity(
    row: MobileNotificationRow,
    scope: MobileQueryScope
): { ownerUserId: string; actingUserId: string | undefined } {
    const rowOwnerUserId = normalizeNotificationText(row.ownerUserId);
    const identity = resolveMobileRowActionIdentity({
        mode: scope.mode,
        focusedUserId: scope.focusedUserId,
        activeUserId: scope.activeUserId,
        rowOwnerUserId
    });
    if (!identity.ok) {
        throw new Error(MOBILE_NOTIFICATION_ROW_OWNER_MISSING);
    }
    return {
        ownerUserId: rowOwnerUserId || scope.activeUserId,
        actingUserId: identity.actingUserId
    };
}

/** 补拉未读行的最大页数（防止后端游标异常时无限翻页）。 */
const MAX_BACKFILL_PAGES = 50;

let requestSeq = 0;

function nextRequestSeq(): number {
    requestSeq += 1;
    return requestSeq;
}

function isCurrentRequest(seq: number): boolean {
    return seq === requestSeq;
}

function markSeenItemOf(
    row: MobileNotificationRow
): NotificationMarkSeenBatchItem | null {
    const id = normalizeNotificationText(row.id);
    if (!id) {
        return null;
    }
    return { id, version: Number(row.version) || 1 };
}

function withRowPatch(
    rows: readonly MobileNotificationRow[],
    id: string,
    patch: Partial<MobileNotificationRow>
): MobileNotificationRow[] {
    let changed = false;
    const next = rows.map((row) => {
        if (normalizeNotificationText(row.id) !== id) {
            return row;
        }
        changed = true;
        return { ...row, ...patch };
    });
    return changed ? next : [...rows];
}

function cursorSortKey(cursor: NotificationListCursor): [number, string] {
    const millis = Date.parse(String(cursor?.createdAt ?? ''));
    return [Number.isFinite(millis) ? millis : 0, String(cursor?.id ?? '')];
}

/** 游标是否严格向更早推进（与后端 `(created_at, id)` 倒序口径一致）。 */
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
 * 未读计数：后端口径（v1 + v2 里 `seen = 0` 且未过期的全部行）。
 *
 * 按账号分别取（`app__account_overview_list` 每个账号一条），聚合态显示**合计**；
 * 聚焦副号只看该账号；单账号只看当前会话账号。
 */
export async function refreshMobileUnreadCount(): Promise<void> {
    if (isMobileListPreviewMockActive()) {
        return;
    }
    if (!isMobileHostAvailable()) {
        return;
    }
    const scope = readMobileQueryScope();
    if (!scope.activeUserId) {
        useMobileNotificationsStore.getState().setUnreadCount(null);
        return;
    }
    try {
        const overviews = await commands.appAccountOverviewList();
        const wanted = new Set(scope.ownerAccountIds);
        let total = 0;
        let matched = false;
        for (const entry of overviews) {
            const ownerUserId = normalizeNotificationText(entry.ownerUserId);
            if (!wanted.has(ownerUserId)) {
                continue;
            }
            matched = true;
            total += Number(entry.unreadNotificationCount) || 0;
        }
        useMobileNotificationsStore
            .getState()
            .setUnreadCount(matched ? total : 0);
    } catch (error) {
        console.debug('[mobile-notifications] unread count failed:', error);
    }
}

/** 拉首屏（不做远端同步，只读本地通知表）。 */
export async function loadMobileNotifications(): Promise<void> {
    if (await loadMobileListPreviewMock()) {
        return;
    }
    const store = useMobileNotificationsStore.getState();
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
    const ownerScope = readMobileQueryScope();
    if (!store.rows.length) {
        store.setStatus('loading');
    }
    try {
        await ensureMobileUserTables(userId);
        const page = await commands.appNotificationListQuery({
            userId,
            ...ownerScopeFields(ownerScope),
            limit: MOBILE_NOTIFICATION_PAGE_LIMIT,
            perTableLimit: MOBILE_NOTIFICATION_PAGE_LIMIT * 2,
            includeUnseen: true,
            cursor: null
        });
        if (!isCurrentRequest(seq)) {
            return;
        }
        const next = useMobileNotificationsStore.getState();
        next.setRows(sortNotificationRowsDescending(page.items ?? []));
        next.setPaging(page.nextCursor ?? null, page.hasMore === true);
        next.setScopeOwnerKey(mobileQueryScopeKey(ownerScope));
        next.setStatus('ready');
        void refreshMobileUnreadCount();
    } catch (error) {
        if (!isCurrentRequest(seq)) {
            return;
        }
        useMobileNotificationsStore
            .getState()
            .setStatus('error', describeMobileCommandError(error));
    }
}

/** 刷新：先向 VRChat 同步一次，再重查首屏。 */
export async function refreshMobileNotifications(): Promise<void> {
    if (isMobileListPreviewMockActive()) {
        return;
    }
    const store = useMobileNotificationsStore.getState();
    if (store.refreshing) {
        return;
    }
    store.setRefreshing(true);
    try {
        if (isMobileHostAvailable() && currentMobileUserId()) {
            try {
                await commands.appNotificationSync();
            } catch (error) {
                // 远端同步失败不阻断本地列表：用户仍然能看到已有通知。
                console.debug('[mobile-notifications] sync failed:', error);
            }
        }
        await loadMobileNotifications();
    } finally {
        useMobileNotificationsStore.getState().setRefreshing(false);
    }
}

/** 翻更早的一页。 */
export async function loadOlderMobileNotifications(): Promise<void> {
    if (isMobileListPreviewMockActive()) {
        return;
    }
    const store = useMobileNotificationsStore.getState();
    if (store.loadingMore || store.status !== 'ready') {
        return;
    }
    if (!store.hasMore || !store.cursor) {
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
    const cursor = store.cursor;
    const ownerScope = readMobileQueryScope();
    // 跨账号游标不能跨范围复用：范围变了（切账号 / 聚合 ↔ 聚焦）就重取首屏。
    if (mobileQueryScopeKey(ownerScope) !== store.scopeOwnerKey) {
        void loadMobileNotifications();
        return;
    }
    store.setLoadingMore(true);
    try {
        const page = await commands.appNotificationListQuery({
            userId,
            ...ownerScopeFields(ownerScope),
            limit: MOBILE_NOTIFICATION_OLDER_PAGE_SIZE,
            perTableLimit: MOBILE_NOTIFICATION_OLDER_PAGE_SIZE * 2,
            includeUnseen: false,
            cursor
        });
        if (!isCurrentRequest(seq)) {
            return;
        }
        const next = useMobileNotificationsStore.getState();
        const known = new Set(next.rows.map((row) => row.id));
        const appended = (page.items ?? []).filter((row) => !known.has(row.id));
        next.setRows(
            sortNotificationRowsDescending([...next.rows, ...appended])
        );
        next.setPaging(page.nextCursor ?? null, page.hasMore === true);
    } catch (error) {
        console.debug('[mobile-notifications] load older failed:', error);
    } finally {
        useMobileNotificationsStore.getState().setLoadingMore(false);
    }
}

function setPending(id: string, pending: boolean): void {
    const store = useMobileNotificationsStore.getState();
    const next = pending
        ? [...new Set([...store.pendingIds, id])]
        : store.pendingIds.filter((entry) => entry !== id);
    store.setPendingIds(next);
}

/** 单行「标为已读」（UI 口径：`canMarkMobileNotificationRead`）。 */
export async function markMobileNotificationRead(id: string): Promise<void> {
    if (isMobileListPreviewMockActive()) {
        return;
    }
    const store = useMobileNotificationsStore.getState();
    const normalizedId = normalizeNotificationText(id);
    const row = store.rows.find(
        (entry) => normalizeNotificationText(entry.id) === normalizedId
    );
    if (!row || !canMarkMobileNotificationRead(row)) {
        return;
    }
    if (store.pendingIds.includes(normalizedId)) {
        return;
    }
    const item = markSeenItemOf(row);
    if (!item) {
        return;
    }
    if (!isMobileHostAvailable()) {
        throw new Error('host-unavailable');
    }
    // 行上动作按行 owner 执行（聚合态拿不到 owner 就拒绝）。
    const scope = readMobileQueryScope();
    const { actingUserId } = resolveRowIdentity(row, scope);

    setPending(normalizedId, true);
    const previousRows = store.rows;
    store.setRows(withRowPatch(previousRows, normalizedId, { seen: true }));
    try {
        const result = await commands.appNotificationMarkSeenBatch({
            items: [item],
            ...(actingUserId ? { actingUserId } : {})
        });
        const failed = result.items.find(
            (entry) => entry.state === 'remoteFailed'
        );
        if (failed) {
            throw new Error(failed.message || 'mark seen failed');
        }
    } catch (error) {
        useMobileNotificationsStore.getState().setRows(previousRows);
        throw error;
    } finally {
        setPending(normalizedId, false);
        await refreshMobileUnreadCount();
    }
}

/**
 * 补齐「已加载窗口之外」的未读行。
 *
 * 「全部已读」的目标口径是后端未读计数（v1 + v2 里 `seen = 0` 且未过期），
 * 只标已加载的那批永远清不掉数字，所以这里从顶部起把未读行翻完再一起标。
 */
async function collectBackendUnreadRows(
    userId: string,
    scope: MobileQueryScope
): Promise<MobileNotificationRow[]> {
    const seenIds = new Set<string>();
    const rows: MobileNotificationRow[] = [];
    let cursor: NotificationListCursor | null = null;
    for (let page = 0; page < MAX_BACKFILL_PAGES; page += 1) {
        const result = await commands.appNotificationListQuery({
            userId,
            ...ownerScopeFields(scope),
            limit: MOBILE_NOTIFICATION_BACKFILL_PAGE_SIZE,
            perTableLimit: MOBILE_NOTIFICATION_BACKFILL_PAGE_SIZE * 2,
            includeUnseen: !cursor,
            cursor
        });
        for (const row of result.items ?? []) {
            const id = normalizeNotificationText(row.id);
            if (!id || seenIds.has(id)) {
                continue;
            }
            seenIds.add(id);
            if (isBackendUnreadNotification(row)) {
                rows.push(row);
            }
        }
        const nextCursor = result.nextCursor ?? null;
        if (!result.hasMore || !nextCursor) {
            break;
        }
        if (!isStrictlyOlderCursor(nextCursor, cursor)) {
            break;
        }
        cursor = nextCursor;
    }
    return rows;
}

/**
 * 批量「全部已读」：覆盖后端计数口径（已加载行 + 补拉到的未读行）。
 *
 * 聚合 / 聚焦副号：补拉用同一份跨账号范围（后端按 owner 合并），
 * 再**按行 owner 分批、以该账号身份**标记 —— 「全部已读」要覆盖范围内所有账号，
 * 不是只清当前会话账号。
 */
export async function markAllMobileNotificationsRead(): Promise<void> {
    if (isMobileListPreviewMockActive()) {
        return;
    }
    const store = useMobileNotificationsStore.getState();
    if (store.markingAll) {
        return;
    }
    if (!isMobileHostAvailable()) {
        throw new Error('host-unavailable');
    }
    const userId = currentMobileUserId();
    if (!userId) {
        return;
    }

    store.setMarkingAll(true);
    const previousRows = store.rows;
    const scope = readMobileQueryScope();
    try {
        const targets = await collectBackendUnreadRows(userId, scope);
        if (!targets.length) {
            return;
        }
        // 乐观更新：已加载窗口里的目标行立刻变已读。
        const targetIds = new Set(
            targets.map((row) => normalizeNotificationText(row.id))
        );
        useMobileNotificationsStore
            .getState()
            .setRows(
                previousRows.map((row) =>
                    targetIds.has(normalizeNotificationText(row.id))
                        ? { ...row, seen: true }
                        : row
                )
            );

        // 按行 owner 分组：每组以该账号的身份标记（单账号只有一组、不传 actingUserId）。
        const batches = new Map<
            string,
            {
                actingUserId: string | undefined;
                items: NotificationMarkSeenBatchItem[];
            }
        >();
        let unattributable = 0;
        for (const row of targets) {
            const item = markSeenItemOf(row);
            if (!item) {
                continue;
            }
            let identity: {
                ownerUserId: string;
                actingUserId: string | undefined;
            };
            try {
                identity = resolveRowIdentity(row, scope);
            } catch {
                // 聚合态拿不到行 owner：拒绝（不悄悄落到当前会话账号上）。
                unattributable += 1;
                continue;
            }
            const key = identity.actingUserId ?? '';
            const batch = batches.get(key);
            if (batch) {
                batch.items.push(item);
            } else {
                batches.set(key, {
                    actingUserId: identity.actingUserId,
                    items: [item]
                });
            }
        }

        let failedCount = unattributable;
        for (const batch of batches.values()) {
            for (
                let index = 0;
                index < batch.items.length;
                index += MOBILE_NOTIFICATION_MARK_SEEN_CHUNK
            ) {
                const chunk = batch.items.slice(
                    index,
                    index + MOBILE_NOTIFICATION_MARK_SEEN_CHUNK
                );
                const result = await commands.appNotificationMarkSeenBatch({
                    items: chunk,
                    ...(batch.actingUserId
                        ? { actingUserId: batch.actingUserId }
                        : {})
                });
                failedCount += Number(result.failed) || 0;
            }
        }
        if (failedCount > 0) {
            throw new Error(`${failedCount}`);
        }
    } catch (error) {
        // 失败时回到后端真相：重查首屏，避免界面停在「看起来全已读」。
        useMobileNotificationsStore.getState().setRows(previousRows);
        await loadMobileNotifications().catch(() => undefined);
        throw error;
    } finally {
        useMobileNotificationsStore.getState().setMarkingAll(false);
        await refreshMobileUnreadCount();
    }
}

function unwrapActionOutcome(outcome: NotificationActionOutcome): void {
    if (outcome.status === 'remoteFailed') {
        throw new Error(outcome.remoteError || 'VRChat request failed');
    }
    if (outcome.status === 'remoteOkLocalFailed') {
        throw new Error(outcome.localError || 'Local update failed');
    }
}

/**
 * 执行一条行动作。
 *
 * 成功后该行在后端已经「隐藏并过期」，这里直接从窗口里摘掉，再刷新未读计数。
 * 失败原样抛出，由页面显示文案。
 */
export async function runMobileNotificationAction(
    row: MobileNotificationRow,
    key: MobileNotificationActionKey
): Promise<void> {
    if (isMobileListPreviewMockActive()) {
        return;
    }
    const id = normalizeNotificationText(row.id);
    if (!id) {
        return;
    }
    if (key === 'mark-read') {
        await markMobileNotificationRead(id);
        return;
    }
    const store = useMobileNotificationsStore.getState();
    if (store.pendingIds.includes(id)) {
        return;
    }
    if (!isMobileHostAvailable()) {
        throw new Error('host-unavailable');
    }
    const userId = currentMobileUserId();
    if (!userId) {
        throw new Error('no-current-user');
    }

    // 行上动作按**行 owner** 执行（聚合态拿不到 owner 就拒绝，不回退到当前会话）。
    const scope = readMobileQueryScope();
    const { ownerUserId, actingUserId } = resolveRowIdentity(row, scope);
    const actingFields = actingUserId ? { actingUserId } : {};

    const target = notificationTargetOf(row);
    setPending(id, true);
    try {
        switch (key) {
            case 'accept-invite':
                unwrapActionOutcome(
                    await commands.appNotificationInviteResponseSend({
                        ownerUserId,
                        target,
                        responseSlot: notificationResponseSlot(row),
                        ...actingFields
                    })
                );
                break;
            case 'accept-request-invite': {
                // 邀请请求要发到「我当前所在的实例」；不在实例里时后端只做隐藏 + 过期。
                const location = String(
                    useRuntimeStore.getState().gameState.currentLocation ?? ''
                ).trim();
                const parsed = parseLocation(location);
                unwrapActionOutcome(
                    await commands.appNotificationRequestInviteAccept({
                        ownerUserId,
                        target,
                        instanceId: parsed.isRealInstance ? location : '',
                        worldId: parsed.worldId,
                        ...actingFields
                    })
                );
                break;
            }
            case 'accept-friend-request': {
                const result =
                    await commands.appSocialFriendRequestNotificationAccept({
                        notificationId: id,
                        targetUserId: normalizeNotificationText(
                            row.senderUserId
                        ),
                        targetDisplayName: notificationSenderName(row),
                        ...actingFields
                    });
                if (result.status === 'notFound') {
                    // 远端已经处理过：按「已处理」收尾，不算失败。
                    console.debug(
                        '[mobile-notifications] friend request already resolved'
                    );
                } else if (ownerUserId === scope.activeUserId) {
                    // 接受成功：后端兜底路径只把好友写进本地表、不发实时事件，
                    // 这里补一次名册基线，新好友才会出现在好友列表里。
                    // 副账号的行由它自己的通道 / 名册切片负责，不刷当前会话名册。
                    void refreshMobileFriendRoster();
                }
                break;
            }
            case 'reply-boop':
                unwrapActionOutcome(
                    await commands.appNotificationBoopReply({
                        ownerUserId,
                        target,
                        ...actingFields
                    })
                );
                break;
            case 'decline':
            case 'hide':
                unwrapActionOutcome(
                    await commands.appNotificationHideAndExpire({
                        ownerUserId,
                        target,
                        ...actingFields
                    })
                );
                break;
            default:
                break;
        }
        const next = useMobileNotificationsStore.getState();
        next.setRows(next.rows.filter((entry) => entry.id !== row.id));
    } finally {
        setPending(id, false);
        await refreshMobileUnreadCount();
    }
}

/**
 * 实时投影：新通知插顶部，已读 / 过期同步到已加载窗口。
 *
 * 只接**当前范围**内的账号通道（单账号 = 当前会话；聚合 = 全部账号；
 * 聚焦副号 = 只有它），新行盖上归属账号；`realtimeNotificationProjection`
 * 的 `notification` 是原始 JSON，这里按行字段读，缺字段就跳过。
 */
export function ingestMobileNotificationProjection(
    payload: RealtimeNotificationProjection
): void {
    const store = useMobileNotificationsStore.getState();
    if (store.status !== 'ready') {
        return;
    }
    const ownerUserId = normalizeNotificationText(payload.ownerUserId);
    const ownerScope = readMobileQueryScope();
    if (ownerUserId && !ownerScope.ownerAccountIds.includes(ownerUserId)) {
        return;
    }

    let rows = store.rows;
    let changed = false;

    for (const upsert of payload.upserts ?? []) {
        const raw = upsert?.notification;
        if (!raw || typeof raw !== 'object') {
            continue;
        }
        const record = raw as Record<string, unknown>;
        const id = normalizeNotificationText(record.id);
        if (!id) {
            continue;
        }
        const merged = {
            ...(upsert.insertDefaults &&
            typeof upsert.insertDefaults === 'object'
                ? (upsert.insertDefaults as Record<string, unknown>)
                : {}),
            ...record,
            // 合流行要能看出是哪个账号的（单账号不写这个键）。
            ...(ownerUserId ? { ownerUserId } : {})
        } as unknown as MobileNotificationRow;
        const existingIndex = rows.findIndex((row) => row.id === id);
        if (existingIndex >= 0) {
            rows = rows.map((row, index) =>
                index === existingIndex ? { ...row, ...merged } : row
            );
        } else {
            rows = [merged, ...rows];
        }
        changed = true;
    }

    const expiredIds = new Set(
        (payload.expiredIds ?? []).map((id) => normalizeNotificationText(id))
    );
    const seenIds = new Set(
        (payload.seenIds ?? []).map((id) => normalizeNotificationText(id))
    );
    if (expiredIds.size || seenIds.size) {
        rows = rows.map((row) => {
            const id = normalizeNotificationText(row.id);
            if (expiredIds.has(id)) {
                changed = true;
                return { ...row, expired: true };
            }
            if (seenIds.has(id)) {
                changed = true;
                return { ...row, seen: true };
            }
            return row;
        });
    }

    if (changed) {
        store.setRows(sortNotificationRowsDescending(rows));
    }
    if (changed || payload.clearMenuIfNoUnseen) {
        void refreshMobileUnreadCount();
    }
}

/** 登出 / 切账号时清空镜像。 */
export function resetMobileNotifications(): void {
    requestSeq += 1;
    useMobileNotificationsStore.getState().reset();
}
