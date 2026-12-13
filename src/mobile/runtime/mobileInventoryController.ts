import { resolveProfileDecorationMutation } from '@/domain/entities/inventory';
import { unwrapVrchatResponse } from '@/repositories/vrchatRequest';
import { subscribeRuntimeEvent } from '@/services/runtime-event-bridge/subscription';
import { VRCHAT_API_DEFAULT_PAGE_SIZE } from '@/shared/constants/pagination';
import { isRecord } from '@/shared/utils/record';

import {
    commands,
    type HttpApiExecuteResponse,
    type InventoryListParams
} from '../bindings';
import {
    readMobileAccountBoundOwner,
    type MobileAccountBoundOwner
} from '../components/accounts/mobileAccountBoundOwner';
import {
    buildMobileInventoryListParams,
    mobileInventoryScopeKey,
    normalizeMobileFileRows,
    resolveMobileInventorySubTab,
    resolveMobileInventoryTab,
    sortMobilePrintRows,
    type MobileInventoryCategory,
    type MobileInventoryRow,
    type MobileInventoryTabDefinition,
    type MobilePrintRow
} from '../components/inventory/inventoryModel';
import {
    mobileInventoryVisibleCount,
    useMobileInventoryStore
} from '../state/mobileInventoryStore';
import {
    describeMobileCommandError,
    isMobileHostAvailable
} from './mobileHost';

/**
 * 物品栏页控制器：命令 + 副作用，事实仍然在后端。
 *
 * 口径照桌面 `useInventoryPageState` / `useGalleryInventoryActions`：
 *
 * - 取数按**聚焦账号**（`readMobileAccountBoundOwner()`）：`actingUserId` 只在聚焦的是
 *   **其他**账号时才带（缺省 = 主会话，字段整个不存在，零回归）；拍立得的 `userId`
 *   同样跟着动作身份走（桌面注释：路径上的 userId 也必须是读取账号）；
 * - 聚合态（外壳已整页锁定）与未登录：**不发任何命令**，绝不悄悄回退到当前会话账号；
 * - 宿主不可用（浏览器预览）落到 `host-unavailable`，不发命令、不白屏；
 * - 迟到的结果丢弃：每个作用域一份请求序号 + 换账号 / 登出时的代际号；
 * - 动作失败**保留已加载的行**，只把失败写到 `feedback`（页面顶部一行）；
 * - 归档 / 拆礼包 / 装备成功后重取当前作用域（桌面同口径）。
 *
 * 与桌面有意不同的两点（都在报告里写明）：
 *
 * - 库存页签按页取（`n=100` + `offset`），不做桌面 `collect` 的全量拉取；
 * - 动作结果不进 toast（手机端没有 toast 服务），改成页面顶部的状态行。
 */

/** 进行中的请求序号：迟到的结果直接丢弃（按作用域分开记）。 */
const scopeSeq = new Map<string, number>();

/** 代际号：登出 / 换账号 / 换视角时 +1，之后到达的旧结果一律丢弃。 */
let generation = 0;

/** 批量删除的取消标记（桌面 `cancelledRef`）。 */
let bulkCancelled = false;

/** 装备 / 卸下的并发闸（桌面 `profileDecorationMutationPendingRef`）。 */
let profileDecorationPending = false;

function nextScopeSeq(key: string): number {
    const next = (scopeSeq.get(key) ?? 0) + 1;
    scopeSeq.set(key, next);
    return next;
}

function isSameOwner(
    left: MobileAccountBoundOwner,
    right: MobileAccountBoundOwner
): boolean {
    return (
        left.ownerUserId === right.ownerUserId &&
        left.actingUserId === right.actingUserId &&
        left.locked === right.locked
    );
}

function isCurrentResult(
    owner: MobileAccountBoundOwner,
    key: string,
    seq: number,
    gen: number
): boolean {
    if (gen !== generation) {
        return false;
    }
    if ((scopeSeq.get(key) ?? 0) !== seq) {
        return false;
    }
    return isSameOwner(owner, readMobileAccountBoundOwner());
}

/** 只有确实要切身份时才带 `actingUserId`（桌面 `actingUserIdFields`）。 */
function actingFields(owner: MobileAccountBoundOwner): {
    actingUserId?: string;
} {
    return owner.actingUserId ? { actingUserId: owner.actingUserId } : {};
}

function parseMediaJson<T>(response: HttpApiExecuteResponse, path: string): T {
    return unwrapVrchatResponse<T>(response, path, {
        fallbackMessage: 'Media request failed'
    }).json;
}

/**
 * 当前可用的取数账号；宿主不可用 / 聚合态 / 未登录时返回 `null`（调用方据此不发命令）。
 */
function resolveOwner(): MobileAccountBoundOwner | null {
    const store = useMobileInventoryStore.getState();
    if (!isMobileHostAvailable()) {
        store.setHostUnavailable(true);
        return null;
    }
    store.setHostUnavailable(false);
    const owner = readMobileAccountBoundOwner();
    if (owner.locked || !owner.ownerUserId) {
        store.setOwner('', null);
        return null;
    }
    store.setOwner(owner.ownerUserId, owner.actingUserId);
    return owner;
}

function activeScope(): {
    category: MobileInventoryCategory;
    tab: string;
    key: string;
} {
    const state = useMobileInventoryStore.getState();
    const category = state.activeCategory;
    const tab = resolveMobileInventorySubTab(
        category,
        state.activeSubTabs[category],
        state.visibility
    );
    return { category, tab, key: mobileInventoryScopeKey(category, tab) };
}

function isScopeLoaded(key: string): boolean {
    const state = useMobileInventoryStore.getState();
    return key === 'prints'
        ? state.prints.loaded
        : Boolean(state.scopes[key]?.loaded);
}

async function fetchFileRows(
    definition: MobileInventoryTabDefinition,
    owner: MobileAccountBoundOwner
): Promise<MobileInventoryRow[]> {
    const rows: MobileInventoryRow[] = [];
    for (const tag of definition.fileTags ?? []) {
        const response = await commands.appVrchatMediaFilesGet({
            params: { n: VRCHAT_API_DEFAULT_PAGE_SIZE, tag },
            ...actingFields(owner)
        });
        const json = parseMediaJson<unknown>(response, `files/${tag}`);
        if (Array.isArray(json)) {
            rows.push(...(json as MobileInventoryRow[]));
        }
    }
    return normalizeMobileFileRows(rows);
}

async function fetchInventoryRows(
    definition: MobileInventoryTabDefinition,
    owner: MobileAccountBoundOwner,
    offset: number
): Promise<{ rows: MobileInventoryRow[]; totalCount: number | null }> {
    const params: InventoryListParams = buildMobileInventoryListParams(
        definition.params,
        { n: VRCHAT_API_DEFAULT_PAGE_SIZE, offset }
    );
    const response = await commands.appVrchatMediaInventoryItemsGet({
        params,
        ...actingFields(owner)
    });
    const json = parseMediaJson<unknown>(response, 'inventory');
    const data = isRecord(json) ? json.data : null;
    const rows = Array.isArray(data) ? (data as MobileInventoryRow[]) : [];
    const totalCount = isRecord(json) ? Number(json.totalCount) : Number.NaN;
    return {
        rows,
        totalCount: Number.isFinite(totalCount) ? totalCount : null
    };
}

async function fetchPrintRows(
    owner: MobileAccountBoundOwner
): Promise<MobilePrintRow[]> {
    const response = await commands.appVrchatMediaPrintsGet({
        // 拍立得列表的账号在请求路径里（prints/user/{userId}）：只切动作身份不够，
        // 路径上的 userId 也必须是当前读取账号（桌面 `refreshPrints` 同口径）。
        userId: owner.actingUserId || owner.ownerUserId,
        n: VRCHAT_API_DEFAULT_PAGE_SIZE,
        ...actingFields(owner)
    });
    const json = parseMediaJson<unknown>(response, 'prints');
    const rows = Array.isArray(json) ? (json as MobilePrintRow[]) : [];
    return sortMobilePrintRows(rows);
}

/** 拉拍立得（三个筛选子页签共用这一份数据）。 */
async function loadPrints(owner: MobileAccountBoundOwner): Promise<void> {
    const store = useMobileInventoryStore.getState();
    const key = 'prints';
    const seq = nextScopeSeq(key);
    const gen = generation;
    store.beginPrintsLoad();
    try {
        const rows = await fetchPrintRows(owner);
        if (!isCurrentResult(owner, key, seq, gen)) {
            return;
        }
        useMobileInventoryStore.getState().setPrintsRows(rows);
    } catch (error) {
        if (!isCurrentResult(owner, key, seq, gen)) {
            return;
        }
        useMobileInventoryStore
            .getState()
            .setPrintsError(describeMobileCommandError(error));
    }
}

/**
 * 拉一个分类 + 子页签的行。
 *
 * `append` = 「加载更多」翻下一页（只有库存页签会翻页；文件 / 拍立得桌面就是一次取完）。
 */
export async function loadMobileInventoryScope(
    category: MobileInventoryCategory,
    tab: string,
    options: { append?: boolean } = {}
): Promise<void> {
    const definition = resolveMobileInventoryTab(category, tab);
    if (!definition) {
        return;
    }
    const owner = resolveOwner();
    if (!owner) {
        return;
    }

    if (definition.source === 'prints') {
        await loadPrints(owner);
        return;
    }

    const store = useMobileInventoryStore.getState();
    const key = mobileInventoryScopeKey(category, tab);
    const append = Boolean(options.append);
    const seq = nextScopeSeq(key);
    const gen = generation;
    const existing = store.scopes[key];
    const offset = append
        ? (existing?.nextOffset ?? existing?.rows.length ?? 0)
        : 0;

    if (append) {
        store.setScopeLoadingMore(key, true);
    } else {
        store.beginScopeLoad(key);
    }

    try {
        if (definition.source === 'empty') {
            if (!isCurrentResult(owner, key, seq, gen)) {
                return;
            }
            useMobileInventoryStore.getState().setScopeRows(key, [], {
                append: false,
                hasMoreServer: false,
                nextOffset: 0
            });
            return;
        }

        if (definition.source === 'file') {
            const rows = await fetchFileRows(definition, owner);
            if (!isCurrentResult(owner, key, seq, gen)) {
                return;
            }
            useMobileInventoryStore.getState().setScopeRows(key, rows, {
                append: false,
                hasMoreServer: false,
                nextOffset: 0
            });
            return;
        }

        const { rows, totalCount } = await fetchInventoryRows(
            definition,
            owner,
            offset
        );
        if (!isCurrentResult(owner, key, seq, gen)) {
            return;
        }
        const loaded = append
            ? (useMobileInventoryStore.getState().scopes[key]?.rows.length ??
                  0) + rows.length
            : rows.length;
        const hasMoreServer =
            rows.length >= VRCHAT_API_DEFAULT_PAGE_SIZE &&
            (totalCount === null || loaded < totalCount);
        useMobileInventoryStore.getState().setScopeRows(key, rows, {
            append,
            hasMoreServer,
            nextOffset: offset + rows.length
        });
    } catch (error) {
        if (!isCurrentResult(owner, key, seq, gen)) {
            return;
        }
        useMobileInventoryStore
            .getState()
            .setScopeError(key, describeMobileCommandError(error));
    }
}

/** 拉当前分类 / 子页签（已加载过的作用域不重复发命令）。 */
export async function loadMobileInventoryActive(
    options: {
        force?: boolean;
    } = {}
): Promise<void> {
    const { category, tab, key } = activeScope();
    if (!options.force && isScopeLoaded(key)) {
        return;
    }
    await loadMobileInventoryScope(category, tab);
    if (category === 'prints') {
        void loadMobilePrintFavorites();
    }
}

/** 刷新当前作用域（保留已加载的行，失败只给一行提示）。 */
export async function refreshMobileInventory(): Promise<void> {
    useMobileInventoryStore.getState().setFeedback(null);
    await loadMobileInventoryActive({ force: true });
}

/** 切分类。 */
export function setMobileInventoryCategory(
    category: MobileInventoryCategory
): void {
    const store = useMobileInventoryStore.getState();
    if (store.activeCategory === category) {
        return;
    }
    store.setActiveCategory(category);
    store.setFeedback(null);
    if (category !== 'prints') {
        // 选择模式只对拍立得有意义：离开拍立得分类时收掉，避免选择条挂在别的分类上。
        store.setSelectionMode(false);
    }
    void loadMobileInventoryActive();
}

/** 切子页签（拍立得的三个筛选共用同一份数据，不会重复发命令）。 */
export function setMobileInventorySubTab(
    category: MobileInventoryCategory,
    tab: string
): void {
    const store = useMobileInventoryStore.getState();
    const current = resolveMobileInventorySubTab(
        category,
        store.activeSubTabs[category],
        store.visibility
    );
    if (current === tab) {
        return;
    }
    store.setActiveSubTab(category, tab);
    store.setFeedback(null);
    if (store.activeCategory === category) {
        void loadMobileInventoryActive();
    }
}

/**
 * 「加载更多」：先把已加载的行多渲染一页；渲染完了且服务端还有下一页时再翻一页。
 */
export function showMoreMobileInventory(): void {
    const state = useMobileInventoryStore.getState();
    const { category, tab, key } = activeScope();
    const total =
        key === 'prints'
            ? state.prints.rows.length
            : (state.scopes[key]?.rows.length ?? 0);
    const visible = mobileInventoryVisibleCount(state.visibleCountByScope, key);
    if (visible < total) {
        state.showMore(key);
        return;
    }
    if (key !== 'prints' && state.scopes[key]?.hasMoreServer) {
        state.showMore(key);
        void loadMobileInventoryScope(category, tab, { append: true });
    }
}

/** 读取桌面那对机器级偏好：「显示 VRC 表情 / 贴纸」（默认关）。 */
export async function loadMobileInventoryVisibility(): Promise<void> {
    const store = useMobileInventoryStore.getState();
    if (!isMobileHostAvailable()) {
        return;
    }
    try {
        const rows = await commands.appConfigListValues();
        const byKey = new Map(rows.map((row) => [row.key, row.value]));
        store.setVisibility({
            // 键归一照桌面 `configRepository`：去掉 `VRCX_` 前缀后小写。
            showVrcEmojis: byKey.get('config:vrcx_showvrcemojis') === 'true',
            showVrcStickers: byKey.get('config:vrcx_showvrcstickers') === 'true'
        });
    } catch (error) {
        console.debug(
            '[mobile-inventory] read visibility preference failed:',
            error
        );
        store.setVisibility({ showVrcEmojis: false, showVrcStickers: false });
    }
}

/** 拍立得收藏夹（本机 per-owner 表，不发远程请求）。 */
export async function loadMobilePrintFavorites(): Promise<void> {
    const owner = resolveOwner();
    if (!owner) {
        return;
    }
    const gen = generation;
    try {
        const state = await commands.appVrchatPrintsFavoritesList(
            owner.actingUserId
        );
        if (gen !== generation) {
            return;
        }
        useMobileInventoryStore.getState().setFavoriteState(state);
    } catch (error) {
        console.debug('[mobile-inventory] load print favorites failed:', error);
    }
}

/** 订阅后端的拍立得自动清理事件（页面挂载期间有效）。 */
export function bindMobilePrintCleanup(): () => void {
    let disposed = false;
    let unsubscribe: (() => void) | null = null;
    void subscribeRuntimeEvent('printsAutoCleanup', (payload) => {
        if (disposed) {
            return;
        }
        useMobileInventoryStore.getState().setLastCleanup(payload);
    })
        .then((off) => {
            if (disposed) {
                off();
                return;
            }
            unsubscribe = off;
        })
        .catch((error: unknown) => {
            console.debug(
                '[mobile-inventory] subscribe print cleanup failed:',
                error
            );
        });
    return () => {
        disposed = true;
        unsubscribe?.();
        unsubscribe = null;
    };
}

function finishAction(key: string, gen: number): void {
    if (gen !== generation) {
        return;
    }
    const store = useMobileInventoryStore.getState();
    if (store.mutatingKey === key) {
        store.setMutatingKey('');
    }
}

/** 归档 / 取消归档（桌面 `archiveInventoryItem`：成功后重取当前作用域）。 */
export async function archiveMobileInventoryItem(
    inventoryId: string,
    archived: boolean
): Promise<void> {
    const normalizedId = inventoryId.trim();
    if (!normalizedId) {
        return;
    }
    const owner = resolveOwner();
    if (!owner) {
        return;
    }
    const store = useMobileInventoryStore.getState();
    const key = `inventory:${normalizedId}`;
    const gen = generation;
    store.setMutatingKey(key);
    try {
        await commands.appVrchatMediaInventoryItemUpdate({
            inventoryId: normalizedId,
            params: { isArchived: Boolean(archived) },
            ...actingFields(owner)
        });
        if (
            gen !== generation ||
            !isSameOwner(owner, readMobileAccountBoundOwner())
        ) {
            return;
        }
        useMobileInventoryStore.getState().setFeedback({
            tone: 'success',
            key: archived
                ? 'inventory.notice_archived'
                : 'inventory.notice_unarchived'
        });
        const scope = activeScope();
        await loadMobileInventoryScope(scope.category, scope.tab);
    } catch (error) {
        if (gen !== generation) {
            return;
        }
        useMobileInventoryStore.getState().setFeedback({
            tone: 'error',
            key: 'inventory.error_archive',
            detail: describeMobileCommandError(error)
        });
    } finally {
        finishAction(key, gen);
    }
}

/** 拆开礼包（桌面 `consumeInventoryBundle`：成功后重取当前作用域）。 */
export async function consumeMobileInventoryBundle(
    inventoryId: string
): Promise<void> {
    const normalizedId = inventoryId.trim();
    if (!normalizedId) {
        return;
    }
    const owner = resolveOwner();
    if (!owner) {
        return;
    }
    const store = useMobileInventoryStore.getState();
    const key = `inventory:${normalizedId}`;
    const gen = generation;
    store.setMutatingKey(key);
    try {
        await commands.appVrchatMediaInventoryBundleConsume({
            inventoryId: normalizedId,
            ...actingFields(owner)
        });
        if (
            gen !== generation ||
            !isSameOwner(owner, readMobileAccountBoundOwner())
        ) {
            return;
        }
        useMobileInventoryStore.getState().setFeedback({
            tone: 'success',
            key: 'inventory.notice_bundle_consumed'
        });
        const scope = activeScope();
        await loadMobileInventoryScope(scope.category, scope.tab);
    } catch (error) {
        if (gen !== generation) {
            return;
        }
        useMobileInventoryStore.getState().setFeedback({
            tone: 'error',
            key: 'inventory.error_consume_bundle',
            detail: describeMobileCommandError(error)
        });
    } finally {
        finishAction(key, gen);
    }
}

/**
 * 装备 / 卸下资料装饰（桌面 `setProfileDecorationEquipped`）。
 *
 * 判定跟着**取数账号**走（`actingUserId || ownerUserId`）：行是按动作身份拉回来的，
 * holder 校验必须用同一个账号，否则聚焦副号时会把副号的装扮当成「别人的」。
 */
export async function setMobileProfileDecorationEquipped(
    row: MobileInventoryRow
): Promise<void> {
    const owner = resolveOwner();
    if (!owner) {
        return;
    }
    const ownerUserId = owner.actingUserId || owner.ownerUserId;
    const mutation = resolveProfileDecorationMutation(row, ownerUserId);
    if (!mutation || profileDecorationPending) {
        return;
    }

    const store = useMobileInventoryStore.getState();
    const key = `inventory:${mutation.inventoryId}`;
    const gen = generation;
    const isUnequip = mutation.action === 'unequip';
    profileDecorationPending = true;
    store.setProfileDecorationPending(true);
    store.setMutatingKey(key);
    try {
        if (isUnequip) {
            await commands.appVrchatMediaProfileDecorationUnequip({
                equipSlot: mutation.equipSlot,
                ...actingFields(owner)
            });
        } else {
            await commands.appVrchatMediaProfileDecorationEquip({
                inventoryId: mutation.inventoryId,
                equipSlot: mutation.equipSlot,
                ...actingFields(owner)
            });
        }
        if (
            gen !== generation ||
            !isSameOwner(owner, readMobileAccountBoundOwner())
        ) {
            return;
        }
        useMobileInventoryStore.getState().setFeedback({
            tone: 'success',
            key: isUnequip
                ? 'inventory.notice_unequipped'
                : 'inventory.notice_equipped'
        });
        // 桌面：重取「个人资料装饰」作用域 + 刷新当前用户快照（装备结果会体现在资料上）。
        await loadMobileInventoryScope('cosmetics', 'profile-decorations');
        if (!owner.actingUserId) {
            // 只有主会话才能刷新当前用户快照（命令不带账号参数），失败不影响结果。
            void commands.appCurrentUserRefresh().catch((error: unknown) => {
                console.debug(
                    '[mobile-inventory] refresh current user failed:',
                    error
                );
            });
        }
    } catch (error) {
        if (gen !== generation) {
            return;
        }
        useMobileInventoryStore.getState().setFeedback({
            tone: 'error',
            key: 'inventory.error_profile_decoration',
            detail: describeMobileCommandError(error)
        });
    } finally {
        profileDecorationPending = false;
        if (gen === generation) {
            const next = useMobileInventoryStore.getState();
            next.setProfileDecorationPending(false);
            finishAction(key, gen);
        }
    }
}

/** 删除自定义表情 / 贴纸（确认面板由页面负责，桌面同口径）。 */
export async function deleteMobileInventoryFile(fileId: string): Promise<void> {
    const normalizedId = fileId.trim();
    if (!normalizedId) {
        return;
    }
    const owner = resolveOwner();
    if (!owner) {
        return;
    }
    const store = useMobileInventoryStore.getState();
    const key = `file:${normalizedId}`;
    const gen = generation;
    store.setMutatingKey(key);
    try {
        await commands.appVrchatMediaFileDelete({
            fileId: normalizedId,
            ...actingFields(owner)
        });
        if (
            gen !== generation ||
            !isSameOwner(owner, readMobileAccountBoundOwner())
        ) {
            return;
        }
        const next = useMobileInventoryStore.getState();
        next.removeScopeRow(activeScope().key, normalizedId);
        next.setFeedback({
            tone: 'success',
            key: 'inventory.notice_file_deleted'
        });
    } catch (error) {
        if (gen !== generation) {
            return;
        }
        useMobileInventoryStore.getState().setFeedback({
            tone: 'error',
            key: 'inventory.error_delete_file',
            detail: describeMobileCommandError(error)
        });
    } finally {
        finishAction(key, gen);
    }
}

/**
 * 删除拍立得（桌面 `deletePrint`）：删完顺手把收藏清掉（收藏夹是本机 per-owner 表，
 * 留着会变成指向已删除拍立得的死条目；清失败就只把 id 从镜像里摘掉）。
 */
export async function deleteMobilePrint(printId: string): Promise<void> {
    const normalizedId = printId.trim();
    if (!normalizedId) {
        return;
    }
    const owner = resolveOwner();
    if (!owner) {
        return;
    }
    const store = useMobileInventoryStore.getState();
    const key = `prints:${normalizedId}`;
    const gen = generation;
    store.setMutatingKey(key);
    try {
        await commands.appVrchatMediaPrintDelete({
            printId: normalizedId,
            ...actingFields(owner)
        });
        if (
            gen !== generation ||
            !isSameOwner(owner, readMobileAccountBoundOwner())
        ) {
            return;
        }
        const next = useMobileInventoryStore.getState();
        next.removePrint(normalizedId);
        try {
            const state = await commands.appVrchatPrintsFavoriteSet({
                printId: normalizedId,
                favorite: false,
                ...actingFields(owner)
            });
            if (gen === generation) {
                useMobileInventoryStore.getState().setFavoriteState(state);
            }
        } catch (favoriteError) {
            console.warn(
                'Failed to clear favorite for deleted print:',
                favoriteError
            );
            useMobileInventoryStore.getState().removeFavoriteId(normalizedId);
        }
        useMobileInventoryStore.getState().setFeedback({
            tone: 'success',
            key: 'inventory.notice_print_deleted'
        });
    } catch (error) {
        if (gen !== generation) {
            return;
        }
        useMobileInventoryStore.getState().setFeedback({
            tone: 'error',
            key: 'inventory.error_delete_print',
            detail: describeMobileCommandError(error)
        });
    } finally {
        finishAction(key, gen);
    }
}

/** 单张拍立得收藏 / 取消收藏（桌面 `handleFavoriteToggle`）。 */
export async function setMobilePrintFavorite(
    printId: string,
    favorite: boolean
): Promise<void> {
    const normalizedId = printId.trim();
    if (!normalizedId) {
        return;
    }
    const owner = resolveOwner();
    if (!owner) {
        return;
    }
    const store = useMobileInventoryStore.getState();
    const key = `prints-favorite:${normalizedId}`;
    const gen = generation;
    store.setMutatingKey(key);
    try {
        const state = await commands.appVrchatPrintsFavoriteSet({
            printId: normalizedId,
            favorite,
            ...actingFields(owner)
        });
        if (gen !== generation) {
            return;
        }
        const next = useMobileInventoryStore.getState();
        next.setFavoriteState(state);
        if (favorite && !state.favoriteIds.includes(normalizedId)) {
            next.setFeedback({
                tone: 'error',
                key: 'inventory.error_favorite_limit',
                values: { max: state.maxFavorites }
            });
            return;
        }
        next.setFeedback({
            tone: 'success',
            key: favorite
                ? 'inventory.notice_favorited'
                : 'inventory.notice_unfavorited'
        });
    } catch (error) {
        if (gen !== generation) {
            return;
        }
        useMobileInventoryStore.getState().setFeedback({
            tone: 'error',
            key: 'inventory.error_print_favorite',
            detail: describeMobileCommandError(error)
        });
    } finally {
        finishAction(key, gen);
    }
}

/** 批量收藏 / 取消收藏（桌面 `setFavoriteSelection`）。 */
export async function setMobilePrintFavoritesBulk(
    printIds: readonly string[],
    favorite: boolean
): Promise<void> {
    const ids = printIds.map((id) => id.trim()).filter(Boolean);
    if (!ids.length) {
        return;
    }
    const owner = resolveOwner();
    if (!owner) {
        return;
    }
    const store = useMobileInventoryStore.getState();
    if (store.bulkRunning) {
        return;
    }
    const gen = generation;
    store.setBulkRunning(true);
    try {
        const result = await commands.appVrchatPrintsFavoritesSet({
            printIds: ids,
            favorite,
            ...actingFields(owner)
        });
        if (gen !== generation) {
            return;
        }
        const next = useMobileInventoryStore.getState();
        next.setFavoriteState(result.state);
        if (result.skipped > 0) {
            next.setFeedback({
                tone: 'warning',
                key: 'inventory.notice_favorite_skipped',
                values: {
                    count: result.skipped,
                    max: result.state.maxFavorites
                }
            });
            return;
        }
        next.setFeedback({
            tone: 'success',
            key: favorite
                ? 'inventory.notice_bulk_favorited'
                : 'inventory.notice_bulk_unfavorited',
            values: { count: result.applied }
        });
    } catch (error) {
        if (gen !== generation) {
            return;
        }
        useMobileInventoryStore.getState().setFeedback({
            tone: 'error',
            key: 'inventory.error_print_favorite',
            detail: describeMobileCommandError(error)
        });
    } finally {
        if (gen === generation) {
            useMobileInventoryStore.getState().setBulkRunning(false);
        }
    }
}

/** 取消正在进行的批量删除。 */
export function cancelMobilePrintsBulk(): void {
    bulkCancelled = true;
}

/**
 * 批量删除拍立得（桌面 `runGalleryBulkDelete`：逐张删、可取消、失败计数不清空列表）。
 */
export async function deleteMobilePrintsBulk(
    printIds: readonly string[]
): Promise<void> {
    const ids = printIds.map((id) => id.trim()).filter(Boolean);
    if (!ids.length) {
        return;
    }
    const owner = resolveOwner();
    if (!owner) {
        return;
    }
    const store = useMobileInventoryStore.getState();
    if (store.bulkRunning) {
        return;
    }
    const gen = generation;
    bulkCancelled = false;
    store.setBulkRunning(true);
    store.setBulkProgress({ done: 0, total: ids.length });
    let deleted = 0;
    let failed = 0;
    let lastError = '';
    try {
        for (const printId of ids) {
            if (bulkCancelled || gen !== generation) {
                break;
            }
            try {
                await commands.appVrchatMediaPrintDelete({
                    printId,
                    ...actingFields(owner)
                });
                deleted += 1;
                if (gen === generation) {
                    useMobileInventoryStore.getState().removePrint(printId);
                }
            } catch (error) {
                failed += 1;
                lastError = describeMobileCommandError(error);
            }
            if (gen === generation) {
                useMobileInventoryStore.getState().setBulkProgress({
                    done: deleted + failed,
                    total: ids.length
                });
            }
        }
        if (gen !== generation) {
            return;
        }
        const next = useMobileInventoryStore.getState();
        if (bulkCancelled) {
            next.setFeedback({
                tone: 'warning',
                key: 'inventory.notice_bulk_delete_cancelled',
                values: { count: deleted }
            });
            return;
        }
        if (failed > 0) {
            next.setFeedback({
                tone: 'error',
                key: 'inventory.notice_bulk_delete_partial',
                values: { succeeded: deleted, failed },
                detail: lastError
            });
            return;
        }
        next.setFeedback({
            tone: 'success',
            key: 'inventory.notice_bulk_deleted',
            values: { count: deleted }
        });
    } finally {
        if (gen === generation) {
            const next = useMobileInventoryStore.getState();
            next.setBulkRunning(false);
            next.setBulkProgress(null);
            next.clearSelection();
        }
    }
}

/** 打开详情抽屉（先用列表里的那一行立即可看，再补拉完整记录）。 */
export function openMobileInventoryDetail(
    kind: 'item' | 'print',
    row: MobileInventoryRow | MobilePrintRow
): void {
    const id = String(row?.id ?? '').trim();
    if (!id) {
        return;
    }
    useMobileInventoryStore.getState().openDetail({
        kind,
        id,
        loading: true,
        error: null,
        row,
        remote: null,
        template: null
    });
    void loadMobileInventoryDetail();
}

export function closeMobileInventoryDetail(): void {
    const detail = useMobileInventoryStore.getState().detail;
    if (detail) {
        scopeSeq.delete(`detail:${detail.id}`);
    }
    useMobileInventoryStore.getState().closeDetail();
}

async function loadMobileInventoryDetail(): Promise<void> {
    const detail = useMobileInventoryStore.getState().detail;
    if (!detail) {
        return;
    }
    const owner = resolveOwner();
    if (!owner) {
        useMobileInventoryStore.getState().setDetailLoading(false);
        return;
    }
    const key = `detail:${detail.id}`;
    const seq = nextScopeSeq(key);
    const gen = generation;

    try {
        if (detail.kind === 'print') {
            const response = await commands.appVrchatMediaPrintGet({
                printId: detail.id,
                ...actingFields(owner)
            });
            const json = parseMediaJson<unknown>(
                response,
                `prints/${detail.id}`
            );
            if (!isCurrentResult(owner, key, seq, gen)) {
                return;
            }
            useMobileInventoryStore
                .getState()
                .setDetailData({ remote: isRecord(json) ? json : null });
            return;
        }

        const row = (detail.row ?? {}) as MobileInventoryRow;
        const userId = String(row.holderId ?? '').trim() || owner.ownerUserId;
        const templateId = String(row.templateId ?? '').trim();
        const [itemResult, templateResult] = await Promise.allSettled([
            commands.appVrchatMediaUserInventoryItemGet({
                userId,
                inventoryId: detail.id,
                ...actingFields(owner)
            }),
            templateId
                ? commands.appVrchatMediaInventoryTemplateGet({
                      inventoryTemplateId: templateId,
                      ...actingFields(owner)
                  })
                : Promise.resolve(null)
        ]);
        if (!isCurrentResult(owner, key, seq, gen)) {
            return;
        }
        const remote =
            itemResult.status === 'fulfilled' && itemResult.value
                ? parseMediaJson<unknown>(
                      itemResult.value,
                      `user/${userId}/inventory/${detail.id}`
                  )
                : null;
        const template =
            templateResult.status === 'fulfilled' && templateResult.value
                ? parseMediaJson<unknown>(
                      templateResult.value,
                      `inventory/template/${templateId}`
                  )
                : null;
        if (itemResult.status === 'rejected') {
            throw itemResult.reason;
        }
        useMobileInventoryStore.getState().setDetailData({
            remote: isRecord(remote) ? remote : null,
            template: isRecord(template) ? template : null
        });
    } catch (error) {
        if (!isCurrentResult(owner, key, seq, gen)) {
            return;
        }
        useMobileInventoryStore
            .getState()
            .setDetailError(describeMobileCommandError(error));
    }
}

/**
 * 登出 / 换账号 / 换视角时清空镜像。
 *
 * `keepTabs` = 保留当前分类 / 子页签的选择（桌面换账号时只清行缓存，标签页不动）；
 * 其余（行、收藏夹、选择、详情、失败提示）一律作废，绝不跨账号残留。
 */
export function resetMobileInventory(
    options: { keepTabs?: boolean } = {}
): void {
    const previous = useMobileInventoryStore.getState();
    const { activeCategory, activeSubTabs } = previous;
    generation += 1;
    scopeSeq.clear();
    bulkCancelled = false;
    profileDecorationPending = false;
    previous.reset();
    if (options.keepTabs) {
        const next = useMobileInventoryStore.getState();
        next.setActiveCategory(activeCategory);
        for (const category of Object.keys(
            activeSubTabs
        ) as MobileInventoryCategory[]) {
            next.setActiveSubTab(category, activeSubTabs[category]);
        }
    }
}
