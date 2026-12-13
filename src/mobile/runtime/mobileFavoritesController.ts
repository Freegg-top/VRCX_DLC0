import { tauriClient } from '@/platform/tauri/client';
import { unwrapVrchatResponse } from '@/repositories/vrchatRequest';
import { normalizeVrchatEndpointDomain } from '@/shared/vrchatEndpoint';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import {
    commands,
    type FavoriteBaselineSnapshot,
    type FavoriteEntityKind,
    type FavoriteGroupVisibility,
    type FavoritesChangedPayload,
    type LocalFavoriteGroup,
    type RawJson
} from '../bindings';
import {
    readMobileAccountBoundOwner,
    type MobileAccountBoundOwner
} from '../components/accounts/mobileAccountBoundOwner';
import {
    buildMobileFavoriteBulkRemoveInput,
    buildMobileFavoriteCustomOrderByGroup,
    buildMobileFavoriteLocalGroups,
    buildMobileFavoriteRemoteGroups,
    buildMobileFavoriteTransferBatches,
    buildMobileFavoriteTransferFailureDescription,
    buildMobileFavoriteTransferSuccessfulKeys,
    buildMobileLocalWorldFavorites,
    buildMobileRemoteFavoritesByObjectId,
    hasDisplayableMobileFavoriteDetail,
    mobileFavoriteBulkRemoveSuccessfulKeys,
    normalizeMobileFavoriteDetailMap,
    normalizeMobileFavoriteEntityId,
    normalizeMobileFavoriteGroupMap,
    normalizeMobileFavoriteRecords,
    resolveMobileFavoriteAddType,
    resolveMobileRemoteFavoriteGroup,
    summarizeMobileFavoriteTransferStatuses,
    type MobileFavoriteDetailRequest,
    type MobileFavoriteGroupView,
    type MobileFavoriteItem,
    type MobileFavoriteProfile,
    type MobileFavoriteSeedData,
    type MobileFavoriteSource
} from '../components/favorites/favoritesModel';
import { useMobileAccountScopeStore } from '../state/mobileAccountScopeStore';
import {
    MOBILE_FAVORITES_PAGE_STEP,
    useMobileFavoritesStore,
    type MobileFavoritesNotice
} from '../state/mobileFavoritesStore';
import {
    describeMobileCommandError,
    isMobileHostAvailable
} from './mobileHost';

/**
 * 收藏页控制器：命令 + 副作用，事实仍然在后端。
 *
 * 取数口径（照桌面 `favoriteBootstrapService` / `useFavoritesCollectionsState` /
 * `useLocalWorldFavorites`）：
 *
 * - 基线：`app__social_favorites_baseline_get({ userId, endpoint,
 *   currentUserSnapshot, friendRosterById }, actingUserId)` —— 按**聚焦账号**取；
 *   聚焦副号时 `friendRosterById` 传空（后端回退到收藏自身的 id），目标账号的
 *   `currentUserSnapshot` 用账号范围里的记录合成最小快照（绝不拿活跃账号的顶替）；
 * - 本地世界收藏：`app__favorite_local_snapshot('world', ownerUserIds)`；
 * - 模型本地历史：`app__avatar_history_list(ownerUserId)`；
 * - 远端详情：`app__favorite_details_hydrate`（按当前分组 / 可见窗口要 id，
 *   桌面 `useFavoriteRemoteDetails` 同口径），模型再用
 *   `app__avatar_resolve_summaries` 补本地缓存兜底；
 * - 收藏好友里名册没有的人：`app__vrchat_users_get_cached` 批量补，仍缺再逐个
 *   `app__vrchat_user_get`（桌面 `useKnownUserFacts` + `userProfileRepository`）。
 *
 * 写口径：
 * - 远端收藏 / 远端分组：`app__vrchat_favorite_*`（`actingUserId` 命令尾参）；
 * - 本地收藏：`app__local_favorite_add/remove`（`ownerUserId` 命令尾参）；
 * - 批量：`app__favorites_remove_selection` / `app__favorites_transfer_selection`；
 * - 本地分组 / 自定义顺序：`app__local_favorite_group_*` / `app__local_favorite_reorder`
 *   （这四个命令桌面与移动端都没有 owner 形参 —— 聚焦副号时与桌面一样落在主会话）。
 *
 * 聚合态（页面已被外壳锁住）不发任何命令，绝不悄悄回退到当前会话账号。
 */

/** 进行中的加载序号：迟到的结果直接丢弃。 */
let loadSeq = 0;

/** 详情水合 / 用户补全的批次序号：换账号后迟到的结果直接丢弃。 */
let detailSeq = 0;

/** 收藏变更事件对账的防抖定时器。 */
let reconcileTimer: ReturnType<typeof setTimeout> | null = null;

const FAVORITES_RECONCILE_DEBOUNCE_MS = 400;

/** 未命中的用户 / 模型兜底在 10 分钟内不再重试。 */
const MISS_TTL_MS = 10 * 60 * 1000;

/** 单次补拉远端用户资料的上限（避免一次进页面打太多请求）。 */
const REMOTE_USER_FETCH_CAP = 20;

const userMissAt = new Map<string, number>();
const avatarFallbackMissAt = new Map<string, number>();
const inflightDetailKeys = new Map<string, Promise<void>>();

function nextLoadSeq(): number {
    loadSeq += 1;
    return loadSeq;
}

function isCurrentLoad(seq: number): boolean {
    return seq === loadSeq;
}

/** 当前取数账号（与页面 hook 同一口径的命令式读取）。 */
export function currentMobileFavoritesOwner(): MobileAccountBoundOwner {
    return readMobileAccountBoundOwner();
}

function sessionUserId(): string {
    const auth = useRuntimeStore.getState().auth;
    return normalizeMobileFavoriteEntityId(
        auth.currentUserId || auth.currentUserSnapshot?.id
    );
}

/** 目标账号的 currentUserSnapshot（桌面 `resolveFavoritesTargetUserSnapshotFrom`）。 */
function targetUserSnapshot(owner: MobileAccountBoundOwner): RawJson | null {
    const auth = useRuntimeStore.getState().auth;
    const session = sessionUserId();
    if (!owner.ownerUserId || owner.ownerUserId === session) {
        return (auth.currentUserSnapshot ?? null) as RawJson | null;
    }
    const account = useMobileAccountScopeStore
        .getState()
        .accounts.find((entry) => entry.userId === owner.ownerUserId);
    return {
        id: owner.ownerUserId,
        displayName: account?.displayName || '',
        username: account?.username || ''
    } as RawJson;
}

function setNotice(notice: MobileFavoritesNotice | null): void {
    useMobileFavoritesStore.getState().setNotice(notice);
}

function actionFailureNotice(
    messageKey: string,
    error: unknown,
    values?: Record<string, unknown>
): MobileFavoritesNotice {
    return {
        tone: 'error',
        messageKey,
        ...(values ? { values } : {}),
        detail: describeMobileCommandError(error)
    };
}

/** 写动作前的统一门：宿主可用 + 有确定账号（聚合态一律拒绝）。 */
function readWritableOwner(): MobileAccountBoundOwner | null {
    if (!isMobileHostAvailable()) {
        return null;
    }
    const owner = currentMobileFavoritesOwner();
    if (owner.locked || !owner.ownerUserId) {
        return null;
    }
    return owner;
}

export type LoadMobileFavoritesOptions = {
    /** 显式指定类别（导入页按 URL 取；缺省用页面当前选中的那一类）。 */
    kind?: FavoriteEntityKind;
    /** 手动刷新：世界类顺带刷新本地世界详情缓存（桌面 `refreshFavorites`）。 */
    refreshLocalWorldDetails?: boolean;
};

/**
 * 加载（或刷新）收藏基线 + 当前类别的本地数据。
 *
 * - 宿主不可用（浏览器预览）→ `host-unavailable`，不发命令、不白屏；
 * - 聚合态 / 未登录 → 不发命令；
 * - 已有快照时失败只标记错误态（**保留已加载的行**），首次加载失败才整页失败；
 * - 迟到的旧结果直接丢弃。
 */
export async function loadMobileFavorites(
    options: LoadMobileFavoritesOptions = {}
): Promise<void> {
    const store = useMobileFavoritesStore.getState();
    if (!isMobileHostAvailable()) {
        store.setStatus('host-unavailable');
        return;
    }
    const owner = currentMobileFavoritesOwner();
    if (owner.locked || !owner.ownerUserId) {
        store.setOwnerUserId('');
        store.setSnapshot(null);
        store.setStatus('idle');
        return;
    }

    const kind = options.kind ?? store.kind;
    const seq = nextLoadSeq();
    const hadSnapshot = Boolean(store.snapshot);
    store.setOwnerUserId(owner.ownerUserId);
    if (hadSnapshot) {
        store.setStatus('ready');
    } else {
        store.setStatus('loading');
    }

    try {
        const endpoint = String(
            useRuntimeStore.getState().auth.currentUserEndpoint ?? ''
        );
        // 聚焦副号时不能拿活跃账号的名册去映射副号的收藏好友（桌面同口径）。
        const friendRosterById = owner.actingUserId
            ? {}
            : (useFriendRosterStore.getState().friendsById as RawJson);
        const baseline = await commands.appSocialFavoritesBaselineGet(
            {
                userId: owner.ownerUserId,
                endpoint,
                currentUserSnapshot: targetUserSnapshot(owner),
                friendRosterById
            },
            owner.actingUserId
        );
        if (!isCurrentLoad(seq)) {
            return;
        }
        const next = useMobileFavoritesStore.getState();
        if (baseline.stale || !baseline.snapshot) {
            // 后端判定陈旧：按失败处理（保留已加载的行）。
            next.setStatus(
                'error',
                baseline.snapshot
                    ? null
                    : 'Favorites baseline is not available.'
            );
            return;
        }
        next.setSnapshot(baseline.snapshot);

        if (options.refreshLocalWorldDetails && kind === 'world') {
            await commands.appFavoriteLocalWorldDetailsRefresh();
            if (!isCurrentLoad(seq)) {
                return;
            }
        }

        if (kind === 'world') {
            const localSnapshot = await commands.appFavoriteLocalSnapshot(
                'world',
                owner.ownerUserIds
            );
            if (!isCurrentLoad(seq)) {
                return;
            }
            const local = buildMobileLocalWorldFavorites(localSnapshot);
            useMobileFavoritesStore
                .getState()
                .setLocalWorldFavorites(local.groups, local.favoritesByGroup);
        }

        if (kind === 'avatar') {
            await loadMobileAvatarHistory(owner.ownerUserId, seq);
        }

        useMobileFavoritesStore.getState().setStatus('ready');
    } catch (error) {
        if (!isCurrentLoad(seq)) {
            return;
        }
        useMobileFavoritesStore
            .getState()
            .setStatus('error', describeMobileCommandError(error));
    }
}

async function loadMobileAvatarHistory(
    ownerUserId: string,
    seq: number
): Promise<void> {
    const store = useMobileFavoritesStore.getState();
    store.setAvatarHistoryLoading(true);
    try {
        const rows = await commands.appAvatarHistoryList(ownerUserId, 500);
        if (!isCurrentLoad(seq)) {
            return;
        }
        const history: MobileFavoriteSeedData[] = [];
        for (const row of rows ?? []) {
            if (row && typeof row === 'object') {
                history.push({
                    ...(row as unknown as Record<string, unknown>)
                });
            }
        }
        useMobileFavoritesStore.getState().setAvatarHistory(history);
    } catch (error) {
        console.debug('[mobile-favorites] load avatar history failed:', error);
        if (isCurrentLoad(seq)) {
            useMobileFavoritesStore.getState().setAvatarHistory([]);
        }
    } finally {
        if (isCurrentLoad(seq)) {
            useMobileFavoritesStore.getState().setAvatarHistoryLoading(false);
        }
    }
}

/** 手动刷新：保留当前类别 / 分组 / 排序，重取一次。 */
export async function refreshMobileFavorites(): Promise<void> {
    const store = useMobileFavoritesStore.getState();
    if (store.refreshing) {
        return;
    }
    store.setRefreshing(true);
    try {
        await loadMobileFavorites({ refreshLocalWorldDetails: true });
        const next = useMobileFavoritesStore.getState();
        if (next.status === 'ready') {
            setNotice({
                tone: 'success',
                messageKey: 'favorites.notice.refreshed'
            });
        }
    } finally {
        useMobileFavoritesStore.getState().setRefreshing(false);
    }
}

/** 静默对账（收藏变更事件 / 写动作之后）。 */
export async function reconcileMobileFavorites(): Promise<void> {
    await loadMobileFavorites();
}

function scheduleReconcile(): void {
    if (reconcileTimer !== null) {
        clearTimeout(reconcileTimer);
    }
    reconcileTimer = setTimeout(() => {
        reconcileTimer = null;
        void reconcileMobileFavorites();
    }, FAVORITES_RECONCILE_DEBOUNCE_MS);
}

/**
 * 绑定收藏变更事件（`favoritesChanged`）。
 *
 * 桌面把变更打进收藏 store 再按 revision 对账；手机端没有那套镜像，直接按
 * 400ms 防抖静默重取一次基线（同一口径的「写完要对账」）。
 *
 * 每次挂载各自订阅 / 退订（`tauriClient.events` 内部按事件名合并底层订阅），
 * 订阅还没回来就卸载时立刻退订，不留尾巴。
 */
export function bindMobileFavoritesEvents(): () => void {
    let disposed = false;
    let unsubscribe: (() => void) | null = null;

    void tauriClient.events
        .subscribe<FavoritesChangedPayload>('favoritesChanged', (payload) => {
            if (disposed || !payload) {
                return;
            }
            const owner = currentMobileFavoritesOwner();
            if (owner.locked || !owner.ownerUserId) {
                return;
            }
            const auth = useRuntimeStore.getState().auth;
            const matchesOwner =
                normalizeMobileFavoriteEntityId(payload.ownerUserId) ===
                owner.ownerUserId;
            const matchesEndpoint =
                normalizeVrchatEndpointDomain(payload.endpoint) ===
                normalizeVrchatEndpointDomain(auth.currentUserEndpoint);
            if (!matchesOwner || !matchesEndpoint) {
                return;
            }
            scheduleReconcile();
        })
        .then((fn) => {
            if (disposed) {
                try {
                    fn();
                } catch (error) {
                    console.debug(
                        '[mobile-favorites] stale unsubscribe failed:',
                        error
                    );
                }
                return;
            }
            unsubscribe = fn;
        })
        .catch((error: unknown) => {
            console.debug('[mobile-favorites] event subscribe failed:', error);
        });

    return () => {
        disposed = true;
        if (reconcileTimer !== null) {
            clearTimeout(reconcileTimer);
            reconcileTimer = null;
        }
        if (unsubscribe) {
            try {
                unsubscribe();
            } catch (error) {
                console.debug(
                    '[mobile-favorites] event unsubscribe failed:',
                    error
                );
            }
            unsubscribe = null;
        }
    };
}

/** 切换类别（世界 / 模型 / 好友）：选择 / 搜索 / 分页清空后重取。 */
export function setMobileFavoritesKind(kind: FavoriteEntityKind): void {
    const store = useMobileFavoritesStore.getState();
    if (store.kind === kind) {
        return;
    }
    store.setKind(kind);
    void loadMobileFavorites({ kind });
}

export function selectMobileFavoritesGroup(
    source: MobileFavoriteSource,
    key: string
): void {
    useMobileFavoritesStore.getState().setSelectedGroup(source, key);
}

export function setMobileFavoritesSort(value: unknown): void {
    const store = useMobileFavoritesStore.getState();
    store.setSortValue(
        // 排序值按类别归一化（players 只有世界类可用）。
        normalizeSortForKind(store.kind, value)
    );
    void loadMobileFavoriteCustomOrder();
}

function normalizeSortForKind(
    kind: FavoriteEntityKind,
    value: unknown
): 'name' | 'date' | 'players' | 'custom' {
    const normalized = String(value ?? '').trim();
    const allowed =
        kind === 'world'
            ? ['name', 'date', 'players', 'custom']
            : ['name', 'date', 'custom'];
    return (allowed.includes(normalized) ? normalized : 'date') as
        | 'name'
        | 'date'
        | 'players'
        | 'custom';
}

export function setMobileFavoritesSearchQuery(query: string): void {
    useMobileFavoritesStore.getState().setSearchQuery(query);
}

export function setMobileFavoritesSearchMode(mode: 'name' | 'tag'): void {
    useMobileFavoritesStore.getState().setSearchMode(mode);
}

/** 「加载更多」：多渲染一页。 */
export function showMoreMobileFavorites(): void {
    const store = useMobileFavoritesStore.getState();
    store.setVisibleCount(store.visibleCount + MOBILE_FAVORITES_PAGE_STEP);
}

export function toggleMobileFavoriteSelection(key: string): void {
    useMobileFavoritesStore.getState().toggleSelectedKey(key);
}

export function setMobileFavoriteSelection(keys: string[]): void {
    useMobileFavoritesStore.getState().setSelectedKeys(keys);
}

export function clearMobileFavoriteSelection(): void {
    useMobileFavoritesStore.getState().setSelectedKeys([]);
}

export function clearMobileFavoritesNotice(): void {
    setNotice(null);
}

/** 本地自定义顺序（`sortValue === 'custom'` 时才拉，桌面同口径）。 */
export async function loadMobileFavoriteCustomOrder(): Promise<void> {
    const store = useMobileFavoritesStore.getState();
    if (store.sortValue !== 'custom') {
        store.setCustomOrderByGroup(null);
        return;
    }
    if (!isMobileHostAvailable()) {
        return;
    }
    const owner = currentMobileFavoritesOwner();
    if (owner.locked || !owner.ownerUserId) {
        return;
    }
    const kind = store.kind;
    const seq = detailSeq;
    try {
        const rows = await commands.appFavoriteLocalCustomOrder(
            kind,
            owner.ownerUserIds
        );
        if (seq !== detailSeq) {
            return;
        }
        useMobileFavoritesStore
            .getState()
            .setCustomOrderByGroup(
                buildMobileFavoriteCustomOrderByGroup(rows ?? [], kind)
            );
    } catch (error) {
        console.debug('[mobile-favorites] load custom order failed:', error);
    }
}

/**
 * 按当前视图要远端详情（幂等：同一批请求并发只发一次）。
 *
 * 桌面 `useFavoriteRemoteDetails` 按「收藏 id 全集 + 请求 id（当前分组 / 可见窗口）」
 * 水合；手机端只有渲染出来的分组会触发，所以滚动 / 换分组到哪里就水合到哪里。
 */
export function requestMobileFavoriteDetails(
    request: MobileFavoriteDetailRequest | null
): void {
    if (!request || !request.requestedIds.length) {
        useMobileFavoritesStore.getState().setDetailsStatus('ready');
        return;
    }
    if (!isMobileHostAvailable()) {
        return;
    }
    const owner = currentMobileFavoritesOwner();
    if (owner.locked || !owner.ownerUserId) {
        return;
    }
    const requestKey = [
        request.kind,
        owner.ownerUserId,
        request.favoriteIds.join('|'),
        request.requestedIds.join('|'),
        request.avatarTags.join('|'),
        request.groupTags.join('|')
    ].join('::');
    if (inflightDetailKeys.has(requestKey)) {
        return;
    }

    const store = useMobileFavoritesStore.getState();
    store.setDetailsStatus('running');
    const seq = detailSeq;
    const task = (async () => {
        try {
            const output = await commands.appFavoriteDetailsHydrate({
                kind: request.kind,
                favoriteIds: request.favoriteIds,
                requestedIds: request.requestedIds,
                avatarTags: request.avatarTags,
                groupTags: request.groupTags
            });
            if (seq !== detailSeq) {
                return;
            }
            const details = normalizeMobileFavoriteDetailMap(
                output.detailsById as Record<string, unknown>
            );
            const availabilityById: Record<string, string> = {};
            for (const [key, value] of Object.entries(
                output.availabilityById || {}
            )) {
                const id = normalizeMobileFavoriteEntityId(key);
                const status = String(value ?? '').trim();
                if (id && status) {
                    availabilityById[id] = status;
                }
            }
            const next = useMobileFavoritesStore.getState();
            next.mergeDetails(details, availabilityById);
            next.setDetailsStatus('ready');
        } catch (error) {
            console.debug('[mobile-favorites] hydrate details failed:', error);
            if (seq === detailSeq) {
                useMobileFavoritesStore.getState().setDetailsStatus('error');
            }
        } finally {
            inflightDetailKeys.delete(requestKey);
        }
    })();
    inflightDetailKeys.set(requestKey, task);
}

/** 模型详情兜底：远端水合没给结果的，用本地缓存摘要补（桌面 `useAvatarDetailFallbacks`）。 */
export function requestMobileFavoriteAvatarFallbacks(
    avatarIds: readonly string[]
): void {
    if (!avatarIds.length || !isMobileHostAvailable()) {
        return;
    }
    const owner = currentMobileFavoritesOwner();
    if (owner.locked || !owner.ownerUserId) {
        return;
    }
    const store = useMobileFavoritesStore.getState();
    const now = Date.now();
    const ids: string[] = [];
    for (const rawId of avatarIds) {
        const avatarId = normalizeMobileFavoriteEntityId(rawId);
        if (!avatarId) {
            continue;
        }
        if (hasDisplayableMobileFavoriteDetail(store.detailsById[avatarId])) {
            continue;
        }
        if (
            hasDisplayableMobileFavoriteDetail(
                store.avatarFallbacksById[avatarId]
            )
        ) {
            continue;
        }
        const attemptedAt = avatarFallbackMissAt.get(avatarId);
        if (attemptedAt && now - attemptedAt < MISS_TTL_MS) {
            continue;
        }
        ids.push(avatarId);
    }
    if (!ids.length) {
        return;
    }
    const seq = detailSeq;
    void commands
        .appAvatarResolveSummaries(ids)
        .then((summaries) => {
            if (seq !== detailSeq) {
                return;
            }
            const fallbacks: Record<string, MobileFavoriteSeedData> = {};
            for (const [key, value] of Object.entries(summaries || {})) {
                if (!hasDisplayableMobileFavoriteDetail(value)) {
                    avatarFallbackMissAt.set(key, Date.now());
                    continue;
                }
                const id =
                    normalizeMobileFavoriteEntityId(
                        (value as Record<string, unknown>).id
                    ) || normalizeMobileFavoriteEntityId(key);
                if (id) {
                    fallbacks[id] = { ...(value as Record<string, unknown>) };
                }
            }
            for (const id of ids) {
                if (!fallbacks[id]) {
                    avatarFallbackMissAt.set(id, Date.now());
                }
            }
            if (Object.keys(fallbacks).length) {
                useMobileFavoritesStore
                    .getState()
                    .mergeAvatarFallbacks(fallbacks);
            }
        })
        .catch((error: unknown) => {
            console.debug(
                '[mobile-favorites] resolve avatar fallbacks failed:',
                error
            );
            const attemptedAt = Date.now();
            for (const id of ids) {
                avatarFallbackMissAt.set(id, attemptedAt);
            }
        });
}

/** 收藏好友里名册没有的人：先批量读缓存，仍缺再逐个远端补（桌面同口径）。 */
export function requestMobileFavoriteUsers(
    userIds: readonly string[],
    friendsById: Record<string, unknown>
): void {
    if (!userIds.length || !isMobileHostAvailable()) {
        return;
    }
    const owner = currentMobileFavoritesOwner();
    if (owner.locked || !owner.ownerUserId) {
        return;
    }
    const store = useMobileFavoritesStore.getState();
    const now = Date.now();
    const unknownIds: string[] = [];
    for (const rawId of userIds) {
        const userId = normalizeMobileFavoriteEntityId(rawId);
        if (!userId || userId === owner.ownerUserId) {
            continue;
        }
        const friend = friendsById[userId] as
            | { displayName?: string }
            | undefined;
        if (friend?.displayName) {
            continue;
        }
        if (store.knownUsersById[userId]?.displayName) {
            continue;
        }
        const attemptedAt = userMissAt.get(userId);
        if (attemptedAt && now - attemptedAt < MISS_TTL_MS) {
            continue;
        }
        unknownIds.push(userId);
    }
    if (!unknownIds.length) {
        return;
    }

    const seq = detailSeq;
    void (async () => {
        const resolved = new Set<string>();
        try {
            const cached = await commands.appVrchatUsersGetCached(unknownIds);
            if (seq !== detailSeq) {
                return;
            }
            const users: Record<string, MobileFavoriteProfile> = {};
            for (const [key, value] of Object.entries(cached || {})) {
                if (!value || typeof value !== 'object') {
                    continue;
                }
                const record = value as Record<string, unknown>;
                const id =
                    normalizeMobileFavoriteEntityId(record.id) ||
                    normalizeMobileFavoriteEntityId(key);
                const displayName = normalizeMobileFavoriteEntityId(
                    record.displayName
                );
                if (id && displayName) {
                    users[id] = record as MobileFavoriteProfile;
                    resolved.add(id);
                }
            }
            if (Object.keys(users).length) {
                useMobileFavoritesStore.getState().mergeKnownUsers(users);
            }
        } catch (error) {
            console.debug('[mobile-favorites] cached users failed:', error);
        }

        const remaining = unknownIds
            .filter((id) => !resolved.has(id))
            .slice(0, REMOTE_USER_FETCH_CAP);
        for (const userId of remaining) {
            if (seq !== detailSeq) {
                return;
            }
            try {
                const response = await commands.appVrchatUserGet({
                    userId,
                    dialog: true,
                    isFriend: false
                });
                const json = unwrapFavoriteUserResponse(response, userId);
                const displayName = normalizeMobileFavoriteEntityId(
                    json.displayName
                );
                if (displayName) {
                    useMobileFavoritesStore.getState().mergeKnownUsers({
                        [userId]: json as MobileFavoriteProfile
                    });
                } else {
                    userMissAt.set(userId, Date.now());
                }
            } catch (error) {
                console.debug(
                    '[mobile-favorites] resolve favorite user failed:',
                    error
                );
                userMissAt.set(userId, Date.now());
            }
        }
    })();
}

function unwrapFavoriteUserResponse(
    response: Parameters<typeof unwrapVrchatResponse>[0],
    userId: string
): Record<string, unknown> {
    const result = unwrapVrchatResponse<Record<string, unknown>>(
        response,
        `users/${encodeURIComponent(userId)}`,
        { fallbackMessage: 'VRChat user request failed' }
    );
    return result.json && typeof result.json === 'object' ? result.json : {};
}

export type MobileFavoriteActionResult = {
    ok: boolean;
    notice: MobileFavoritesNotice | null;
};

/** 单条移出（本地 / 远端；桌面 `handleRemoveLocalFavorite` / `handleRemoveRemoteFavorite`）。 */
export async function removeMobileFavorite(
    item: MobileFavoriteItem
): Promise<MobileFavoriteActionResult> {
    const store = useMobileFavoritesStore.getState();
    if (store.busyKey) {
        return { ok: false, notice: null };
    }
    if (item.source === 'history') {
        return { ok: false, notice: null };
    }
    const owner = readWritableOwner();
    if (!owner) {
        return { ok: false, notice: null };
    }
    store.setBusyKey(item.key);
    try {
        if (item.source === 'local') {
            await commands.appLocalFavoriteRemove(
                {
                    kind: item.kind,
                    entityId: item.id,
                    groupId: Number(item.groupKey)
                },
                owner.actingUserId
            );
        } else {
            await commands.appVrchatFavoriteDelete(
                { objectId: item.id },
                owner.actingUserId
            );
        }
        useMobileFavoritesStore.getState().setBusyKey('');
        clearMobileFavoriteSelection();
        const notice: MobileFavoritesNotice = {
            tone: 'success',
            messageKey:
                item.source === 'local'
                    ? 'favorites.notice.local_removed'
                    : 'favorites.notice.remote_removed'
        };
        setNotice(notice);
        void reconcileMobileFavorites();
        return { ok: true, notice };
    } catch (error) {
        useMobileFavoritesStore.getState().setBusyKey('');
        const notice = actionFailureNotice(
            'favorites.error.remove_failed',
            error
        );
        setNotice(notice);
        return { ok: false, notice };
    }
}

export type MobileFavoriteBulkRemoveResult = {
    ok: boolean;
    succeeded: number;
    failed: number;
    removedKeys: Set<string>;
    lastError: string | null;
    notice: MobileFavoritesNotice;
};

/** 批量移出（桌面 `bulkRemoveSelection`）。 */
export async function bulkRemoveMobileFavorites(
    items: readonly MobileFavoriteItem[]
): Promise<MobileFavoriteBulkRemoveResult> {
    const owner = readWritableOwner();
    const selectedItems = items.filter((item) => item.source !== 'history');
    const failure = (error: unknown): MobileFavoriteBulkRemoveResult => {
        const notice = actionFailureNotice(
            'favorites.notice.bulk_removed_partial',
            error,
            { succeeded: 0, failed: selectedItems.length }
        );
        setNotice(notice);
        return {
            ok: false,
            succeeded: 0,
            failed: selectedItems.length,
            removedKeys: new Set<string>(),
            lastError: describeMobileCommandError(error),
            notice
        };
    };
    if (!owner || !selectedItems.length) {
        return {
            ok: false,
            succeeded: 0,
            failed: 0,
            removedKeys: new Set<string>(),
            lastError: null,
            notice: {
                tone: 'error',
                messageKey: 'favorites.error.remove_failed'
            }
        };
    }

    try {
        const result = await commands.appFavoritesRemoveSelection(
            buildMobileFavoriteBulkRemoveInput({
                items: selectedItems,
                kind: selectedItems[0].kind
            }),
            owner.actingUserId
        );
        const removedKeys = mobileFavoriteBulkRemoveSuccessfulKeys(result);
        const next = useMobileFavoritesStore.getState();
        if (removedKeys.size) {
            next.setSelectedKeys(
                next.selectedKeys.filter((key) => !removedKeys.has(key))
            );
        }
        const notice: MobileFavoritesNotice =
            result.failed === 0
                ? {
                      tone: 'success',
                      messageKey: 'favorites.notice.bulk_removed',
                      values: { count: result.succeeded }
                  }
                : {
                      tone: 'error',
                      messageKey: 'favorites.notice.bulk_removed_partial',
                      values: {
                          succeeded: result.succeeded,
                          failed: result.failed
                      },
                      detail: result.lastError
                  };
        setNotice(notice);
        void reconcileMobileFavorites();
        return {
            ok: result.failed === 0,
            succeeded: result.succeeded,
            failed: result.failed,
            removedKeys,
            lastError: result.lastError,
            notice
        };
    } catch (error) {
        return failure(error);
    }
}

export type MobileFavoriteTransferResult = {
    ok: boolean;
    succeeded: number;
    failed: number;
    summary: {
        succeeded: number;
        skippedAlreadyPresent: number;
        restoredToSource: number;
        savedToLocalFallback: number;
        targetAddedSourceDeleteFailed: number;
        failed: number;
    };
    failureDescription: string;
    lastError: string | null;
    successfulKeys: Set<string>;
};

/** 批量移动 / 复制到别的分组（桌面 `bulkTransferSelection`）。 */
export async function transferMobileFavorites({
    items,
    targetGroup,
    mode,
    remoteGroups,
    localGroups
}: {
    items: readonly MobileFavoriteItem[];
    targetGroup: MobileFavoriteGroupView;
    mode: 'move' | 'copy';
    remoteGroups: readonly MobileFavoriteGroupView[];
    localGroups: readonly MobileFavoriteGroupView[];
}): Promise<MobileFavoriteTransferResult> {
    const owner = readWritableOwner();
    const selectedItems = items.filter((item) => item.source !== 'history');
    if (!owner || !selectedItems.length) {
        return {
            ok: false,
            succeeded: 0,
            failed: selectedItems.length,
            summary: {
                succeeded: 0,
                skippedAlreadyPresent: 0,
                restoredToSource: 0,
                savedToLocalFallback: 0,
                targetAddedSourceDeleteFailed: 0,
                failed: selectedItems.length
            },
            failureDescription: '',
            lastError: null,
            successfulKeys: new Set<string>()
        };
    }

    const kind = selectedItems[0].kind;
    const batches = buildMobileFavoriteTransferBatches({
        kind,
        mode,
        items: selectedItems,
        targetGroup,
        remoteGroups,
        localGroups
    });

    try {
        const result = await commands.appFavoritesTransferSelection(
            { batches },
            owner.actingUserId
        );
        const successfulKeys = buildMobileFavoriteTransferSuccessfulKeys(
            result.items
        );
        const summary = summarizeMobileFavoriteTransferStatuses(result.items);
        const next = useMobileFavoritesStore.getState();
        if (successfulKeys.size) {
            next.setSelectedKeys(
                next.selectedKeys.filter((key) => !successfulKeys.has(key))
            );
        }
        void reconcileMobileFavorites();
        return {
            ok: result.failed === 0,
            succeeded: result.succeeded,
            failed: result.failed,
            summary,
            failureDescription: buildMobileFavoriteTransferFailureDescription({
                results: result.items,
                selectedItems,
                fallbackMessage: ''
            }),
            lastError: result.lastError,
            successfulKeys
        };
    } catch (error) {
        return {
            ok: false,
            succeeded: 0,
            failed: selectedItems.length,
            summary: {
                succeeded: 0,
                skippedAlreadyPresent: 0,
                restoredToSource: 0,
                savedToLocalFallback: 0,
                targetAddedSourceDeleteFailed: 0,
                failed: selectedItems.length
            },
            failureDescription: '',
            lastError: describeMobileCommandError(error),
            successfulKeys: new Set<string>()
        };
    }
}

/** 新建本地分组（桌面 `confirmCreateLocalGroup`：重名直接拒绝）。 */
export async function createMobileLocalFavoriteGroup(
    name: string
): Promise<MobileFavoriteActionResult> {
    const owner = readWritableOwner();
    const nextName = name.trim();
    const store = useMobileFavoritesStore.getState();
    if (!owner || !nextName) {
        return { ok: false, notice: null };
    }
    if (
        store.localWorldGroups.some((group) => group.name === nextName) ||
        (store.snapshot &&
            (store.kind === 'avatar'
                ? store.snapshot.localAvatarFavoriteGroups
                : store.kind === 'friend'
                  ? store.snapshot.localFriendFavoriteGroups
                  : []
            ).some((group) => group.name === nextName))
    ) {
        const notice: MobileFavoritesNotice = {
            tone: 'error',
            messageKey: 'favorites.error.group_name_exists',
            values: { name: nextName }
        };
        setNotice(notice);
        return { ok: false, notice };
    }
    try {
        const group = await commands.appLocalFavoriteGroupCreate({
            kind: store.kind,
            name: nextName
        });
        useMobileFavoritesStore
            .getState()
            .setSelectedGroup('local', String(group.id));
        const notice: MobileFavoritesNotice = {
            tone: 'success',
            messageKey: 'favorites.notice.group_created'
        };
        setNotice(notice);
        await loadMobileFavorites();
        return { ok: true, notice };
    } catch (error) {
        const notice = actionFailureNotice(
            'favorites.error.group_create_failed',
            error
        );
        setNotice(notice);
        return { ok: false, notice };
    }
}

/** 重命名本地分组（桌面 `handleLocalGroupRename`）。 */
export async function renameMobileLocalFavoriteGroup(
    group: MobileFavoriteGroupView,
    name: string
): Promise<MobileFavoriteActionResult> {
    const owner = readWritableOwner();
    const nextName = name.trim();
    if (!owner || !nextName || nextName === group.label) {
        return { ok: false, notice: null };
    }
    try {
        await commands.appLocalFavoriteGroupRename({
            kind: useMobileFavoritesStore.getState().kind,
            groupId: Number(group.key),
            name: nextName
        });
        const notice: MobileFavoritesNotice = {
            tone: 'success',
            messageKey: 'favorites.notice.group_renamed'
        };
        setNotice(notice);
        await loadMobileFavorites();
        return { ok: true, notice };
    } catch (error) {
        const notice = actionFailureNotice(
            'favorites.error.group_rename_failed',
            error
        );
        setNotice(notice);
        return { ok: false, notice };
    }
}

/** 删除本地分组（桌面 `handleLocalGroupDelete`）。 */
export async function deleteMobileLocalFavoriteGroup(
    group: MobileFavoriteGroupView
): Promise<MobileFavoriteActionResult> {
    const owner = readWritableOwner();
    if (!owner) {
        return { ok: false, notice: null };
    }
    try {
        await commands.appLocalFavoriteGroupDelete({
            kind: useMobileFavoritesStore.getState().kind,
            groupId: Number(group.key)
        });
        const next = useMobileFavoritesStore.getState();
        if (
            next.selectedSource === 'local' &&
            next.selectedGroupKey === group.key
        ) {
            next.setSelectedGroup('local', '');
        }
        const notice: MobileFavoritesNotice = {
            tone: 'success',
            messageKey: 'favorites.notice.group_deleted'
        };
        setNotice(notice);
        await loadMobileFavorites();
        return { ok: true, notice };
    } catch (error) {
        const notice = actionFailureNotice(
            'favorites.error.group_delete_failed',
            error
        );
        setNotice(notice);
        return { ok: false, notice };
    }
}

/** 本地分组排序（桌面 `handleLocalGroupReorder`：失败回滚到服务端顺序）。 */
export async function reorderMobileLocalFavoriteGroups(
    groupKeys: readonly string[]
): Promise<MobileFavoriteActionResult> {
    const owner = readWritableOwner();
    if (!owner || !groupKeys.length) {
        return { ok: false, notice: null };
    }
    try {
        await commands.appLocalFavoriteGroupReorder({
            kind: useMobileFavoritesStore.getState().kind,
            groupIds: groupKeys.map(Number)
        });
        const notice: MobileFavoritesNotice = {
            tone: 'success',
            messageKey: 'favorites.notice.group_order_saved'
        };
        setNotice(notice);
        await loadMobileFavorites();
        return { ok: true, notice };
    } catch (error) {
        const notice = actionFailureNotice(
            'favorites.error.group_order_failed',
            error
        );
        setNotice(notice);
        await loadMobileFavorites();
        return { ok: false, notice };
    }
}

/** 远端分组改名（桌面 `handleRemoteGroupRename`）。 */
export async function renameMobileRemoteFavoriteGroup(
    group: MobileFavoriteGroupView,
    name: string
): Promise<MobileFavoriteActionResult> {
    const owner = readWritableOwner();
    const nextName = name.trim();
    if (!owner || !nextName || nextName === group.label) {
        return { ok: false, notice: null };
    }
    try {
        await commands.appVrchatFavoriteGroupSave(
            {
                type: resolveMobileFavoriteAddType(
                    group,
                    useMobileFavoritesStore.getState().kind
                ),
                group: group.name,
                displayName: nextName,
                visibility: null
            },
            owner.actingUserId
        );
        const notice: MobileFavoritesNotice = {
            tone: 'success',
            messageKey: 'favorites.notice.remote_group_renamed'
        };
        setNotice(notice);
        await loadMobileFavorites();
        return { ok: true, notice };
    } catch (error) {
        const notice = actionFailureNotice(
            'favorites.error.remote_group_rename_failed',
            error
        );
        setNotice(notice);
        return { ok: false, notice };
    }
}

/** 远端分组可见性（桌面 `handleRemoteGroupVisibility`）。 */
export async function setMobileRemoteFavoriteGroupVisibility(
    group: MobileFavoriteGroupView,
    visibility: FavoriteGroupVisibility
): Promise<MobileFavoriteActionResult> {
    const owner = readWritableOwner();
    if (!owner || group.visibility === visibility) {
        return { ok: false, notice: null };
    }
    try {
        await commands.appVrchatFavoriteGroupSave(
            {
                type: resolveMobileFavoriteAddType(
                    group,
                    useMobileFavoritesStore.getState().kind
                ),
                group: group.name,
                displayName: null,
                visibility
            },
            owner.actingUserId
        );
        const notice: MobileFavoritesNotice = {
            tone: 'success',
            messageKey: 'favorites.notice.remote_group_visibility'
        };
        setNotice(notice);
        await loadMobileFavorites();
        return { ok: true, notice };
    } catch (error) {
        const notice = actionFailureNotice(
            'favorites.error.remote_group_visibility_failed',
            error
        );
        setNotice(notice);
        return { ok: false, notice };
    }
}

/** 清空远端分组（桌面 `handleRemoteGroupClear`）。 */
export async function clearMobileRemoteFavoriteGroup(
    group: MobileFavoriteGroupView
): Promise<MobileFavoriteActionResult> {
    const owner = readWritableOwner();
    if (!owner) {
        return { ok: false, notice: null };
    }
    try {
        await commands.appVrchatFavoriteGroupClear(
            {
                type: resolveMobileFavoriteAddType(
                    group,
                    useMobileFavoritesStore.getState().kind
                ),
                group: group.name
            },
            owner.actingUserId
        );
        const notice: MobileFavoritesNotice = {
            tone: 'success',
            messageKey: 'favorites.notice.remote_group_cleared'
        };
        setNotice(notice);
        await loadMobileFavorites();
        return { ok: true, notice };
    } catch (error) {
        const notice = actionFailureNotice(
            'favorites.error.remote_group_clear_failed',
            error
        );
        setNotice(notice);
        return { ok: false, notice };
    }
}

/** 清空模型本地历史（桌面 `handleAvatarHistoryClear`）。 */
export async function clearMobileAvatarHistory(): Promise<MobileFavoriteActionResult> {
    const owner = readWritableOwner();
    if (!owner) {
        return { ok: false, notice: null };
    }
    try {
        await commands.appAvatarHistoryClear(owner.ownerUserId);
        const next = useMobileFavoritesStore.getState();
        next.setAvatarHistory([]);
        if (next.selectedSource === 'history') {
            next.setSelectedGroup('history', '');
        }
        const notice: MobileFavoritesNotice = {
            tone: 'success',
            messageKey: 'favorites.notice.avatar_history_cleared'
        };
        setNotice(notice);
        return { ok: true, notice };
    } catch (error) {
        const notice = actionFailureNotice(
            'favorites.error.avatar_history_clear_failed',
            error
        );
        setNotice(notice);
        return { ok: false, notice };
    }
}

/**
 * 保存本地自定义顺序（桌面 `useLocalFavoriteCustomOrder.reorderGroup`：
 * 先乐观落镜像，失败回滚成服务端顺序）。
 */
export async function saveMobileFavoriteOrder(
    groupKey: string,
    entityIds: readonly string[]
): Promise<MobileFavoriteActionResult> {
    const owner = readWritableOwner();
    if (!owner) {
        return { ok: false, notice: null };
    }
    const store = useMobileFavoritesStore.getState();
    const kind = store.kind;
    const previous = store.customOrderByGroup;
    // 乐观更新：立刻按新顺序渲染。
    store.setCustomOrderByGroup({
        ...previous,
        [groupKey]: [...entityIds]
    });
    try {
        await commands.appLocalFavoriteReorder({
            kind,
            groupId: Number(groupKey),
            entityIds: [...entityIds]
        });
        return {
            ok: true,
            notice: {
                tone: 'success',
                messageKey: 'favorites.notice.order_saved'
            }
        };
    } catch (error) {
        // 回滚：重新拉一次服务端顺序。
        useMobileFavoritesStore.getState().setCustomOrderByGroup(previous);
        const notice = actionFailureNotice(
            'favorites.error.order_failed',
            error
        );
        setNotice(notice);
        await loadMobileFavoriteCustomOrder();
        return { ok: false, notice };
    }
}

/** 登出 / 换账号 / 换视角时清空镜像。 */
export function resetMobileFavorites(): void {
    loadSeq += 1;
    detailSeq += 1;
    inflightDetailKeys.clear();
    userMissAt.clear();
    avatarFallbackMissAt.clear();
    if (reconcileTimer !== null) {
        clearTimeout(reconcileTimer);
        reconcileTimer = null;
    }
    useMobileFavoritesStore.getState().reset();
}

/* ------------------------------------------------------------------ *
 * 「添加到收藏」（可复用件：世界详情等页面挂 FavoriteToggleButton）
 * ------------------------------------------------------------------ */

/** 面板里的本地分组（带组内成员 id，判断「已在这一组」用）。 */
export type MobileFavoriteToggleLocalGroup = MobileFavoriteGroupView & {
    memberIds: string[];
};

export type MobileFavoriteToggleState = {
    kind: FavoriteEntityKind;
    targetId: string;
    /** 远端收藏记录（已收藏时）。 */
    remoteFavorite: Record<string, unknown> | null;
    /** 远端收藏所在的分组（已收藏时）。 */
    remoteGroup: MobileFavoriteGroupView | null;
    remoteGroups: MobileFavoriteGroupView[];
    localGroups: MobileFavoriteToggleLocalGroup[];
    /** 已在哪些本地分组里（groupKey 列表）。 */
    localGroupKeys: string[];
    /** 是否已收藏（远端或任一本地分组）。 */
    favorited: boolean;
};

/** 没有任何本地分组时自动新建的分组名（桌面 `DEFAULT_LOCAL_GROUP_NAME`）。 */
const DEFAULT_LOCAL_GROUP_NAME = 'Favorites';

async function loadToggleGroups(
    kind: FavoriteEntityKind,
    owner: MobileAccountBoundOwner,
    snapshot: FavoriteBaselineSnapshot | null
): Promise<{
    remoteGroups: MobileFavoriteGroupView[];
    localGroups: MobileFavoriteToggleLocalGroup[];
}> {
    const remoteFavoritesById = normalizeMobileFavoriteRecords(
        snapshot?.remoteFavoritesById
    );
    const remoteGroups = buildMobileFavoriteRemoteGroups({
        kind,
        snapshot,
        remoteFavoritesById
    });

    let localWorldGroups: LocalFavoriteGroup[] = [];
    let localWorldFavoritesByGroup: Record<string, string[]> = {};
    if (kind === 'world') {
        const localSnapshot = await commands.appFavoriteLocalSnapshot(
            'world',
            owner.ownerUserIds
        );
        const local = buildMobileLocalWorldFavorites(localSnapshot);
        localWorldGroups = local.groups;
        localWorldFavoritesByGroup = local.favoritesByGroup;
    }

    const memberIdsByKey =
        kind === 'world'
            ? localWorldFavoritesByGroup
            : normalizeMobileFavoriteGroupMap(
                  kind === 'avatar'
                      ? snapshot?.localAvatarFavorites
                      : snapshot?.localFriendFavorites
              );
    const localGroups = buildMobileFavoriteLocalGroups({
        kind,
        snapshot,
        localWorldGroups,
        localWorldFavoritesByGroup
    }).map((group) => ({
        ...group,
        memberIds: memberIdsByKey[group.key] ?? []
    }));

    return { remoteGroups, localGroups };
}

/**
 * 读「添加到收藏」面板要的状态（桌面 `FavoriteActionMenu` 的 `useFavoriteMenu`）。
 *
 * 不落收藏页的镜像：面板自己渲染这份状态，收藏页下次进入时照常重取。
 */
export async function loadMobileFavoriteToggleState({
    kind,
    targetId
}: {
    kind: FavoriteEntityKind;
    targetId: string;
}): Promise<MobileFavoriteToggleState | null> {
    if (!isMobileHostAvailable()) {
        return null;
    }
    const owner = currentMobileFavoritesOwner();
    if (owner.locked || !owner.ownerUserId) {
        return null;
    }
    const normalizedId = normalizeMobileFavoriteEntityId(targetId);
    if (!normalizedId) {
        return null;
    }
    try {
        const endpoint = String(
            useRuntimeStore.getState().auth.currentUserEndpoint ?? ''
        );
        const baseline = await commands.appSocialFavoritesBaselineGet(
            {
                userId: owner.ownerUserId,
                endpoint,
                currentUserSnapshot: targetUserSnapshot(owner),
                friendRosterById: owner.actingUserId
                    ? {}
                    : (useFriendRosterStore.getState().friendsById as RawJson)
            },
            owner.actingUserId
        );
        const snapshot = baseline.snapshot;
        const remoteFavoritesById = normalizeMobileFavoriteRecords(
            snapshot?.remoteFavoritesById
        );
        const remoteFavoritesByObjectId =
            buildMobileRemoteFavoritesByObjectId(remoteFavoritesById);
        const { remoteGroups, localGroups } = await loadToggleGroups(
            kind,
            owner,
            snapshot
        );
        const remoteFavorite = remoteFavoritesByObjectId[normalizedId] || null;
        const remoteGroup = resolveMobileRemoteFavoriteGroup(
            remoteFavorite,
            remoteGroups
        );
        const localGroupKeys = localGroups
            .filter((group) => group.memberIds.includes(normalizedId))
            .map((group) => group.key);

        return {
            kind,
            targetId: normalizedId,
            remoteFavorite,
            remoteGroup,
            remoteGroups,
            localGroups,
            localGroupKeys,
            favorited: Boolean(remoteFavorite) || localGroupKeys.length > 0
        };
    } catch (error) {
        console.debug('[mobile-favorites] load toggle state failed:', error);
        return null;
    }
}

/** 面板里可选的目标。 */
export type MobileFavoriteToggleTarget =
    | { location: 'remote'; group: MobileFavoriteGroupView }
    | { location: 'local'; groupKey: string }
    | { location: 'local-new'; name: string }
    | { location: 'none' };

export type MobileFavoriteToggleResult = {
    ok: boolean;
    notice: MobileFavoritesNotice;
    /** 远端移动失败后是否已回滚到原来的分组。 */
    restored: boolean;
};

function toggleFailure(
    messageKey: string,
    error: unknown,
    restored = false
): MobileFavoriteToggleResult {
    return {
        ok: false,
        restored,
        notice: {
            tone: 'error',
            messageKey,
            detail: describeMobileCommandError(error)
        }
    };
}

/** 把实体详情写进收藏缓存（桌面 `persistWorldDetails` / `persistAvatarDetails`）。 */
async function persistMobileFavoriteEntity(
    kind: FavoriteEntityKind,
    entity: unknown,
    fallbackEntityId: string
): Promise<void> {
    if (kind !== 'world' && kind !== 'avatar') {
        return;
    }
    if (!entity || typeof entity !== 'object' || Array.isArray(entity)) {
        return;
    }
    try {
        await commands.appFavoriteCacheSnapshot({
            kind,
            entity: entity as RawJson,
            fallbackEntityId
        });
    } catch (error) {
        console.debug('[mobile-favorites] cache snapshot failed:', error);
    }
}

async function addRemoteFavorite(
    kind: FavoriteEntityKind,
    targetId: string,
    group: MobileFavoriteGroupView,
    actingUserId: string | null
): Promise<void> {
    await commands.appVrchatFavoriteAdd(
        {
            type: resolveMobileFavoriteAddType(group, kind),
            favoriteId: targetId,
            tags: group.name
        },
        actingUserId
    );
}

/**
 * 把实体收藏到指定分组 / 从指定分组移出（桌面 `setRemoteFavoriteGroup` /
 * `addLocalFavoriteToGroup` / `removeLocalFavoriteFromGroup`）。
 *
 * 远端移动 = 先删后加；加失败时**回滚**到原来的远端分组（`restored`），与桌面同口径。
 */
export async function applyMobileFavoriteToggle({
    kind,
    targetId,
    entity,
    target,
    state
}: {
    kind: FavoriteEntityKind;
    targetId: string;
    /** 实体详情（有就顺手写进收藏缓存，收藏页立刻能显示名字 / 缩略图）。 */
    entity?: unknown;
    target: MobileFavoriteToggleTarget;
    /** 面板已经读到的状态；缺省时现读一次。 */
    state?: MobileFavoriteToggleState | null;
}): Promise<MobileFavoriteToggleResult> {
    const owner = readWritableOwner();
    const normalizedId = normalizeMobileFavoriteEntityId(targetId);
    if (!owner || !normalizedId) {
        return {
            ok: false,
            restored: false,
            notice: {
                tone: 'error',
                messageKey: 'favorites.toggle.failed'
            }
        };
    }
    const current =
        state ?? (await loadMobileFavoriteToggleState({ kind, targetId }));

    if (target.location === 'remote') {
        const group = target.group;
        const isCurrent =
            Boolean(current?.remoteFavorite) &&
            current?.remoteGroup?.key === group.key;
        if (isCurrent) {
            // 再点一次当前分组 = 取消远端收藏。
            try {
                await commands.appVrchatFavoriteDelete(
                    { objectId: normalizedId },
                    owner.actingUserId
                );
            } catch (error) {
                return toggleFailure('favorites.toggle.remove_failed', error);
            }
            return {
                ok: true,
                restored: false,
                notice: {
                    tone: 'success',
                    messageKey: 'favorites.toggle.removed'
                }
            };
        }

        const previousGroup = current?.remoteGroup ?? null;
        const hadRemote = Boolean(current?.remoteFavorite);
        if (hadRemote) {
            try {
                await commands.appVrchatFavoriteDelete(
                    { objectId: normalizedId },
                    owner.actingUserId
                );
            } catch (error) {
                return toggleFailure('favorites.toggle.failed', error);
            }
        }
        try {
            await addRemoteFavorite(
                kind,
                normalizedId,
                group,
                owner.actingUserId
            );
        } catch (error) {
            if (!hadRemote || !previousGroup) {
                return toggleFailure('favorites.toggle.add_failed', error);
            }
            // 回滚：放回原来的远端分组。
            let restored = false;
            try {
                await addRemoteFavorite(
                    kind,
                    normalizedId,
                    previousGroup,
                    owner.actingUserId
                );
                restored = true;
            } catch {
                restored = false;
            }
            return toggleFailure(
                restored
                    ? 'favorites.toggle.move_failed_restored'
                    : 'favorites.toggle.move_failed_not_restored',
                error,
                restored
            );
        }
        await persistMobileFavoriteEntity(kind, entity, normalizedId);
        return {
            ok: true,
            restored: false,
            notice: {
                tone: 'success',
                messageKey: hadRemote
                    ? 'favorites.toggle.moved'
                    : 'favorites.toggle.added'
            }
        };
    }

    if (target.location === 'local') {
        const groupKey = target.groupKey;
        const alreadyIn = current?.localGroupKeys.includes(groupKey) ?? false;
        try {
            if (alreadyIn) {
                await commands.appLocalFavoriteRemove(
                    { kind, entityId: normalizedId, groupId: Number(groupKey) },
                    owner.actingUserId
                );
                return {
                    ok: true,
                    restored: false,
                    notice: {
                        tone: 'success',
                        messageKey: 'favorites.toggle.local_removed'
                    }
                };
            }
            await persistMobileFavoriteEntity(kind, entity, normalizedId);
            await commands.appLocalFavoriteAdd(
                { kind, entityId: normalizedId, groupId: Number(groupKey) },
                owner.actingUserId
            );
            return {
                ok: true,
                restored: false,
                notice: {
                    tone: 'success',
                    messageKey: 'favorites.toggle.local_added'
                }
            };
        } catch (error) {
            return toggleFailure(
                alreadyIn
                    ? 'favorites.toggle.local_remove_failed'
                    : 'favorites.toggle.local_add_failed',
                error
            );
        }
    }

    if (target.location === 'local-new') {
        const name = target.name.trim();
        if (!name) {
            return toggleFailure('favorites.toggle.local_add_failed', null);
        }
        if (current?.localGroups.some((group) => group.label === name)) {
            return {
                ok: false,
                restored: false,
                notice: {
                    tone: 'error',
                    messageKey: 'favorites.error.group_name_exists',
                    values: { name }
                }
            };
        }
        try {
            const group = await commands.appLocalFavoriteGroupCreate({
                kind,
                name
            });
            await persistMobileFavoriteEntity(kind, entity, normalizedId);
            await commands.appLocalFavoriteAdd(
                { kind, entityId: normalizedId, groupId: group.id },
                owner.actingUserId
            );
            return {
                ok: true,
                restored: false,
                notice: {
                    tone: 'success',
                    messageKey: 'favorites.toggle.local_added'
                }
            };
        } catch (error) {
            return toggleFailure('favorites.toggle.local_add_failed', error);
        }
    }

    // location === 'none'：取消全部收藏（远端 + 所在的本地分组）。
    const failures: string[] = [];
    if (current?.remoteFavorite) {
        try {
            await commands.appVrchatFavoriteDelete(
                { objectId: normalizedId },
                owner.actingUserId
            );
        } catch (error) {
            failures.push(describeMobileCommandError(error));
        }
    }
    for (const groupKey of current?.localGroupKeys ?? []) {
        try {
            await commands.appLocalFavoriteRemove(
                { kind, entityId: normalizedId, groupId: Number(groupKey) },
                owner.actingUserId
            );
        } catch (error) {
            failures.push(describeMobileCommandError(error));
        }
    }
    if (failures.length) {
        return {
            ok: false,
            restored: false,
            notice: {
                tone: 'error',
                messageKey: 'favorites.toggle.remove_failed',
                detail: failures.join('\n')
            }
        };
    }
    return {
        ok: true,
        restored: false,
        notice: {
            tone: 'success',
            messageKey: 'favorites.toggle.removed'
        }
    };
}

/**
 * 一键「收藏 / 取消收藏」（不带分组选择）。
 *
 * - 已收藏 → 取消全部（远端 + 所在的本地分组）；
 * - 未收藏 → 优先放进第一个还没满的远端分组；没有远端分组时放进第一个本地分组；
 *   本地分组也没有就新建一个 `Favorites`（桌面同口径）。
 *
 * 面板里选具体分组请用 {@link applyMobileFavoriteToggle}。
 */
export async function toggleMobileFavorite({
    kind,
    targetId,
    entity
}: {
    kind: FavoriteEntityKind;
    targetId: string;
    entity?: unknown;
}): Promise<MobileFavoriteToggleResult> {
    const state = await loadMobileFavoriteToggleState({ kind, targetId });
    if (!state) {
        return {
            ok: false,
            restored: false,
            notice: {
                tone: 'error',
                messageKey: 'favorites.toggle.failed'
            }
        };
    }
    if (state.favorited) {
        return applyMobileFavoriteToggle({
            kind,
            targetId,
            entity,
            target: { location: 'none' },
            state
        });
    }
    const remoteTarget = state.remoteGroups.find(
        (group) =>
            !(
                Number(group.capacity) > 0 &&
                Number(group.count) >= Number(group.capacity)
            )
    );
    if (remoteTarget) {
        return applyMobileFavoriteToggle({
            kind,
            targetId,
            entity,
            target: { location: 'remote', group: remoteTarget },
            state
        });
    }
    const localTarget = state.localGroups[0];
    if (localTarget) {
        return applyMobileFavoriteToggle({
            kind,
            targetId,
            entity,
            target: { location: 'local', groupKey: localTarget.key },
            state
        });
    }
    return applyMobileFavoriteToggle({
        kind,
        targetId,
        entity,
        target: { location: 'local-new', name: DEFAULT_LOCAL_GROUP_NAME },
        state
    });
}
