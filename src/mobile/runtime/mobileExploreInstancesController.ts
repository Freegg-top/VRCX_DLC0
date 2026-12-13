import { unwrapVrchatResponse } from '@/repositories/vrchatRequest';
import { isRecord } from '@/shared/utils/record';

import { commands, type CalendarDiscoverParams } from '../bindings';
import { readMobileAccountBoundOwner } from '../components/accounts/mobileAccountBoundOwner';
import {
    getExploreEventGroupId,
    getExploreEventId,
    isEventShelf,
    isFollowedExploreEvent,
    isInstanceShelf,
    MOBILE_EXPLORE_DEFAULT_SHELF_ID,
    normalizeExploreInstance,
    type MobileExploreEventRecord,
    type MobileExploreInstanceRecord,
    type MobileExploreInstanceShelfSource,
    type MobileExploreEventShelfScope
} from '../components/explore/exploreInstancesModel';
import {
    useMobileExploreInstancesStore,
    type MobileExploreShelfEntry,
    type MobileExploreStatus
} from '../state/mobileExploreInstancesStore';
import {
    describeMobileCommandError,
    isMobileHostAvailable
} from './mobileHost';

/**
 * 「探索实例」页控制器：命令 + 副作用，事实仍然在后端。
 *
 * 逐条保留的桌面机制（`features/explore-instances/useExploreInstances`）：
 * - 每个货架一份状态（`items / nextCursor / isLoading / hasLoaded / error`）；
 * - 切页签懒加载：未加载过才拉，已加载过 / 加载中不再请求；
 * - 实例货架 → `instances/discover` / `instances/active`（后端一次性返回，无游标）；
 * - 活动货架 → `calendar/discover`，带 `n = 30` + `nextCursor` 游标追加；
 * - 关注 / 取消关注后按 id 把返回的活动合并回当前货架（桌面 `updateEvent`）；
 * - 实例分类 / 氛围选项只拉一次（桌面 effect 的 `[]` 依赖）。
 *
 * 账号口径：整页账号绑定 —— `readMobileAccountBoundOwner()` 的 `locked`（聚合态）
 * 或没有确定账号时**不发任何命令**，绝不悄悄回退到当前会话账号；聚焦非活跃账号时
 * 以该账号的隔离客户端请求（`actingUserId`），与桌面 `resolveActingUserId()` 同口径。
 *
 * 与桌面唯一的有意差异（移动端统一口径）：失败时**保留已加载的行**，页面上方给一行
 * 失败提示；只有首次加载就失败才整页落到失败态（桌面是整页换成「加载此栏失败」）。
 */

/** 活动货架每页条数（与桌面 `EVENT_PAGE_SIZE` 一致）。 */
const EVENT_PAGE_SIZE = 30;

/** 进行中的请求序号（按货架）：迟到的结果直接丢弃。 */
const requestSeqByShelf = new Map<string, number>();

/** 换账号 / 登出时的批次序号：旧批次的所有结果作废。 */
let epoch = 0;

/** 分类 / 氛围选项是否已经成功拉过（成功一次后不再重拉）。 */
let createOptionsLoaded = false;

function nextShelfSeq(shelfId: string): number {
    const next = (requestSeqByShelf.get(shelfId) ?? 0) + 1;
    requestSeqByShelf.set(shelfId, next);
    return next;
}

function isCurrentShelfRequest(
    shelfId: string,
    seq: number,
    requestEpoch: number
): boolean {
    return requestEpoch === epoch && requestSeqByShelf.get(shelfId) === seq;
}

/** 货架状态 → 页面主状态（加载中且已有行时保持 ready：行要留着看）。 */
function statusOfEntry(entry: MobileExploreShelfEntry): MobileExploreStatus {
    if (entry.isLoading) {
        return entry.items.length ? 'ready' : 'loading';
    }
    if (entry.error) {
        return 'error';
    }
    return entry.hasLoaded ? 'ready' : 'idle';
}

/** 按当前选中的货架重算页面主状态（不覆盖「未连接宿主」）。 */
function syncActiveStatus(): void {
    const state = useMobileExploreInstancesStore.getState();
    if (state.status === 'host-unavailable') {
        return;
    }
    const entry =
        state.entries.find(
            (candidate) => candidate.shelf.id === state.activeShelfId
        ) ?? state.entries[0];
    if (!entry) {
        state.setStatus('idle');
        return;
    }
    state.setStatus(statusOfEntry(entry), entry.errorDetail);
}

function loadInstanceRows(
    source: MobileExploreInstanceShelfSource,
    actingUserId: string | null
): Promise<unknown[]> {
    // 聚焦非活跃账号 → 以该账号的隔离客户端请求；缺省走活跃会话（桌面同口径）。
    return source === 'active'
        ? commands.appVrchatInstancesActiveGet(actingUserId)
        : commands.appVrchatInstancesDiscoverGet(actingUserId);
}

type DiscoverEventPage = {
    nextCursor?: unknown;
    results?: unknown;
};

async function loadEventRows(
    scope: MobileExploreEventShelfScope,
    nextCursor: string,
    actingUserId: string | null
): Promise<{
    items: MobileExploreEventRecord[];
    nextCursor: string;
}> {
    const params: CalendarDiscoverParams = {
        scope,
        n: EVENT_PAGE_SIZE,
        upcomingSort: scope === 'upcoming' ? 'startTime_ascending' : null,
        requireLinkedInstance: null,
        nextCursor: nextCursor || null
    };
    const page = unwrapVrchatResponse<DiscoverEventPage>(
        await commands.appVrchatToolsCalendarDiscoverGet(
            { params },
            actingUserId
        ),
        'calendar/discover',
        { fallbackMessage: 'VRChat tool request failed' }
    ).json;
    const rows = Array.isArray(page?.results) ? page.results : [];
    return {
        items: rows.filter(isRecord) as MobileExploreEventRecord[],
        nextCursor: typeof page?.nextCursor === 'string' ? page.nextCursor : ''
    };
}

/**
 * 拉某个货架的内容（`append` = 活动货架的下一页游标）。
 *
 * 宿主不可用（浏览器预览）时落到 `host-unavailable` 空态，不发命令、不白屏。
 */
export async function loadMobileExploreShelf(
    shelfId: string,
    { append = false }: { append?: boolean } = {}
): Promise<void> {
    const store = useMobileExploreInstancesStore.getState();
    const entry = store.entries.find(
        (candidate) => candidate.shelf.id === shelfId
    );
    if (!entry) {
        return;
    }
    if (!isMobileHostAvailable()) {
        store.setStatus('host-unavailable');
        return;
    }
    const owner = readMobileAccountBoundOwner();
    if (owner.locked || !owner.ownerUserId) {
        // 聚合态 / 未登录：没有确定的取数账号，不发命令。
        store.setOwnerUserId('');
        store.setStatus('idle');
        return;
    }
    if (entry.isLoading) {
        // 桌面守卫：同一个货架不并发请求。
        return;
    }

    const seq = nextShelfSeq(shelfId);
    const requestEpoch = epoch;
    store.setOwnerUserId(owner.ownerUserId);
    store.beginShelfLoad(shelfId);
    syncActiveStatus();

    try {
        if (isInstanceShelf(entry.shelf)) {
            const rows = await loadInstanceRows(
                entry.shelf.source,
                owner.actingUserId
            );
            const items = rows
                .map((row) => normalizeExploreInstance(row))
                .filter(
                    (item): item is MobileExploreInstanceRecord => item !== null
                );
            if (!isCurrentShelfRequest(shelfId, seq, requestEpoch)) {
                return;
            }
            useMobileExploreInstancesStore
                .getState()
                .completeShelfLoad(shelfId, {
                    items,
                    nextCursor: '',
                    append: false
                });
        } else {
            const page = await loadEventRows(
                entry.shelf.scope,
                append ? entry.nextCursor : '',
                owner.actingUserId
            );
            if (!isCurrentShelfRequest(shelfId, seq, requestEpoch)) {
                return;
            }
            useMobileExploreInstancesStore
                .getState()
                .completeShelfLoad(shelfId, {
                    items: page.items,
                    nextCursor: page.nextCursor,
                    append
                });
        }
        syncActiveStatus();
    } catch (error) {
        if (!isCurrentShelfRequest(shelfId, seq, requestEpoch)) {
            return;
        }
        const detail = describeMobileCommandError(error);
        const next = useMobileExploreInstancesStore.getState();
        next.failShelfLoad(shelfId, detail);
        next.setStatus('error', detail);
    }
}

/** 切换货架（懒加载：未加载过才拉）。 */
export function selectMobileExploreShelf(shelfId: string): void {
    const store = useMobileExploreInstancesStore.getState();
    const entry = store.entries.find(
        (candidate) => candidate.shelf.id === shelfId
    );
    if (!entry) {
        return;
    }
    if (store.activeShelfId !== shelfId) {
        store.setActiveShelfId(shelfId);
    }
    if (!entry.hasLoaded && !entry.isLoading) {
        void loadMobileExploreShelf(shelfId);
        return;
    }
    syncActiveStatus();
}

/**
 * 「加载更多」：先展开客户端窗口，窗口已到底且活动货架还有游标时再取下一页。
 */
export function showMoreMobileExploreShelf(shelfId: string): void {
    const store = useMobileExploreInstancesStore.getState();
    const entry = store.entries.find(
        (candidate) => candidate.shelf.id === shelfId
    );
    if (!entry) {
        return;
    }
    if (entry.items.length > entry.visibleCount) {
        store.showMoreShelf(shelfId);
        return;
    }
    if (entry.nextCursor && !entry.isLoading) {
        void loadMobileExploreShelf(shelfId, { append: true });
    }
}

/** 刷新当前货架（保留已加载的行）。 */
export async function refreshMobileExploreShelf(): Promise<void> {
    const store = useMobileExploreInstancesStore.getState();
    const shelfId = store.activeShelfId || MOBILE_EXPLORE_DEFAULT_SHELF_ID;
    if (!shelfId || store.refreshing) {
        return;
    }
    store.setRefreshing(true);
    try {
        await loadMobileExploreShelf(shelfId);
    } finally {
        useMobileExploreInstancesStore.getState().setRefreshing(false);
    }
}

/**
 * 实例分类 / 氛围选项（公开字典，与账号无关）。
 *
 * 桌面走仓储的实体缓存；手机端没有缓存层，成功拉一次后记在镜像里不再重拉，
 * 失败不阻断页面（卡片上的分类 / 氛围徽章退化成不显示）。
 */
export async function loadMobileExploreCreateOptions(): Promise<void> {
    if (createOptionsLoaded || !isMobileHostAvailable()) {
        return;
    }
    const owner = readMobileAccountBoundOwner();
    if (owner.locked || !owner.ownerUserId) {
        return;
    }
    try {
        const options = await commands.appVrchatInstanceCreateOptionsGet();
        createOptionsLoaded = true;
        useMobileExploreInstancesStore.getState().setCreateOptions(
            (options?.categories ?? []).map((option) => ({
                id: String(option?.id ?? ''),
                name: String(option?.name ?? '')
            })),
            (options?.vibes ?? []).map((option) => ({
                id: String(option?.id ?? ''),
                name: String(option?.name ?? '')
            }))
        );
    } catch (error) {
        console.debug('[mobile-explore] load create options failed:', error);
    }
}

/** 进页面：补一次分类 / 氛围 + 懒加载当前货架（已加载过不重复请求）。 */
export async function startMobileExplore(): Promise<void> {
    void loadMobileExploreCreateOptions();
    const store = useMobileExploreInstancesStore.getState();
    const shelfId = store.activeShelfId || MOBILE_EXPLORE_DEFAULT_SHELF_ID;
    if (!shelfId) {
        return;
    }
    const entry = store.entries.find(
        (candidate) => candidate.shelf.id === shelfId
    );
    if (entry && (entry.hasLoaded || entry.isLoading)) {
        syncActiveStatus();
        return;
    }
    await loadMobileExploreShelf(shelfId);
}

/**
 * 关注 / 取消关注活动（桌面 `toggleFollow` + `updateEvent`）。
 *
 * 聚合态（`locked`）或缺少活动 / 群组 id 时拒绝，不发命令。
 */
export async function toggleMobileExploreEventFollow(
    event: MobileExploreEventRecord
): Promise<void> {
    const groupId = getExploreEventGroupId(event);
    const eventId = getExploreEventId(event);
    if (!groupId || !eventId) {
        return;
    }
    const owner = readMobileAccountBoundOwner();
    if (owner.locked || !owner.ownerUserId) {
        return;
    }
    const store = useMobileExploreInstancesStore.getState();
    if (store.followBusyEventIds.includes(eventId)) {
        return;
    }
    const shelfId = resolveFollowShelfId(
        store.entries,
        store.activeShelfId,
        eventId
    );
    if (!shelfId) {
        return;
    }
    store.setFollowBusy(eventId, true);
    store.setFollowError(null);
    try {
        const response = await commands.appVrchatToolsGroupEventFollow({
            groupId,
            eventId,
            isFollowing: !isFollowedExploreEvent(event),
            // 聚焦非活跃账号 → 以该账号身份关注；缺省不带字段（桌面 `actingUserIdFields`）。
            ...(owner.actingUserId ? { actingUserId: owner.actingUserId } : {})
        });
        const updated = unwrapVrchatResponse<unknown>(
            response,
            `calendar/${encodeURIComponent(groupId)}/${encodeURIComponent(eventId)}/follow`,
            { fallbackMessage: 'VRChat tool request failed' }
        ).json;
        if (!isRecord(updated)) {
            return;
        }
        useMobileExploreInstancesStore
            .getState()
            .mergeShelfEvent(
                shelfId,
                { ...event, ...(updated as MobileExploreEventRecord) },
                eventId
            );
    } catch (error) {
        useMobileExploreInstancesStore
            .getState()
            .setFollowError(describeMobileCommandError(error));
    } finally {
        useMobileExploreInstancesStore.getState().setFollowBusy(eventId, false);
    }
}

function isEventShelfOf(
    entries: readonly MobileExploreShelfEntry[],
    shelfId: string
): boolean {
    const entry = entries.find((candidate) => candidate.shelf.id === shelfId);
    return Boolean(entry && isEventShelf(entry.shelf));
}

/**
 * 关注态回写到哪个货架：桌面写「当前货架」；这里在当前货架不是活动货架时
 * 回落到「装着这条活动的活动货架」，找不到就不发命令。
 */
function resolveFollowShelfId(
    entries: readonly MobileExploreShelfEntry[],
    activeShelfId: string,
    eventId: string
): string {
    if (isEventShelfOf(entries, activeShelfId)) {
        return activeShelfId;
    }
    const holder = entries.find(
        (entry) =>
            isEventShelf(entry.shelf) &&
            entry.items.some(
                (item) =>
                    getExploreEventId(item as MobileExploreEventRecord) ===
                    eventId
            )
    );
    return holder?.shelf.id ?? '';
}

/** 登出 / 换账号 / 换视角时清空镜像（迟到的旧结果一并作废）。 */
export function resetMobileExploreInstances(): void {
    epoch += 1;
    requestSeqByShelf.clear();
    useMobileExploreInstancesStore.getState().reset();
}

/** 测试用：清掉「分类已拉过」的记忆。 */
export function resetMobileExploreCreateOptionsCache(): void {
    createOptionsLoaded = false;
}
