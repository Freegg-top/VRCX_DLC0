import { create } from 'zustand';

import type {
    FavoriteGroupMap,
    FavoriteRecord,
    FavoriteStore,
    FavoriteStoreState,
    LocalFavoriteGroup,
    StoredLocalFavoriteKind
} from '@/domain/favorites/types';
import { isMultiAccountUiVisible } from '@/shared/accounts/multiAccountMode';
import { createDefaultFavoriteCachedRef } from '@/shared/utils/entityTransforms';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { resolveActiveAccountUserId } from '@/state/runtimeSessionStateStore';
import {
    useRuntimeStore,
    type CurrentUserSnapshotState
} from '@/state/runtimeStore';

import {
    buildRemoteFavoriteCollections,
    cloneFavoriteLimits,
    flattenFavoriteGroups,
    hasFavoriteStoreData,
    initialFavoriteStoreState,
    isObjectRecord,
    normalizeFavoriteGroupMap,
    normalizeFavoriteGroups,
    normalizeFavoriteRecordMap,
    normalizeFavoriteStoreId,
    normalizeLocalFavoriteGroups,
    normalizeRecord,
    normalizeStringArray,
    recomputeGroupCounts,
    recomputeGroupCountsFromMap,
    withLocalFavoriteGroupKeys
} from './favoriteStoreModel';

export type { FavoriteStore } from '@/domain/favorites/types';

type LocalFavoriteUpdate = {
    favorites: FavoriteGroupMap;
    groups: LocalFavoriteGroup[];
};

function updateLocalFavorites(
    state: FavoriteStoreState,
    kind: StoredLocalFavoriteKind,
    update: (
        favorites: FavoriteGroupMap,
        groups: LocalFavoriteGroup[]
    ) => LocalFavoriteUpdate
): FavoriteStoreState {
    if (kind !== 'friend' && kind !== 'avatar') {
        return state;
    }
    const current =
        kind === 'friend'
            ? {
                  favorites: state.localFriendFavorites,
                  groups: state.localFriendFavoriteGroups
              }
            : {
                  favorites: state.localAvatarFavorites,
                  groups: state.localAvatarFavoriteGroups
              };
    const next = update(current.favorites, current.groups);
    if (
        next.favorites === current.favorites &&
        next.groups === current.groups
    ) {
        return state;
    }
    const sameMembers =
        next.favorites === current.favorites &&
        next.groups.length === current.groups.length &&
        next.groups.every(
            (group, index) => group.id === current.groups[index].id
        );
    if (sameMembers) {
        return kind === 'friend'
            ? { ...state, localFriendFavoriteGroups: next.groups }
            : { ...state, localAvatarFavoriteGroups: next.groups };
    }
    const favorites = withLocalFavoriteGroupKeys(next.groups, next.favorites);
    const list = flattenFavoriteGroups(favorites);
    return kind === 'friend'
        ? {
              ...state,
              localFriendFavorites: favorites,
              localFriendFavoriteGroups: next.groups,
              localFriendFavoritesList: list
          }
        : {
              ...state,
              localAvatarFavorites: favorites,
              localAvatarFavoriteGroups: next.groups,
              localAvatarFavoritesList: list
          };
}

/**
 * 收藏数据的「账号维度」（多账号）。
 *
 * 收藏快照是**某个账号的**数据：页面、右栏收藏 tab、收藏变更事件都按这个账号对齐。
 * - 聚焦态（多账号 UI 可见 + 已聚焦）→ 聚焦账号；
 * - 聚合态 / 单账号 → 当前提供会话的账号（会话轮换后跟着后端镜像走）。
 *
 * 放在 store 里而不是页面里：右栏收藏 tab 只读这个 store，切换聚焦时它必须**同步**
 * 丢掉上一个账号的收藏，不能等某个页面挂载后才清。
 *
 * 判定拆成「纯函数 + 命令式包装」两半：页面用订阅到的值喂纯函数（hook 依赖可静态
 * 分析），服务层用命令式包装（调用时现算，永远拿最新范围）。
 */

function readMultiAccountUiVisible(): boolean {
    return isMultiAccountUiVisible(
        useMultiAccountStore.getState().enabled,
        useAccountRegistryStore.getState().accounts.length
    );
}

/** 纯函数：收藏目标账号 = 聚焦账号（聚焦态）或会话账号（聚合态 / 单账号）。 */
export function resolveFavoritesTargetUserIdFrom({
    multiAccountUi,
    focusedUserId,
    sessionUserId
}: {
    multiAccountUi: boolean;
    focusedUserId: string | null;
    sessionUserId: string | null;
}): string {
    if (multiAccountUi) {
        const focused = normalizeFavoriteStoreId(focusedUserId);
        if (focused) {
            return focused;
        }
    }
    return normalizeFavoriteStoreId(sessionUserId);
}

/** 纯函数：目标账号的 currentUserSnapshot。 */
export function resolveFavoritesTargetUserSnapshotFrom({
    account,
    sessionSnapshot,
    sessionUserId,
    targetUserId
}: {
    account?: { displayName?: string; username?: string } | null;
    sessionSnapshot: CurrentUserSnapshotState | null;
    sessionUserId: string;
    targetUserId: string;
}): CurrentUserSnapshotState | null {
    if (!targetUserId || targetUserId === sessionUserId) {
        return sessionSnapshot ?? null;
    }
    // 聚焦到别的账号时**不能**拿活跃账号的快照顶替（后端用它取显示名，串号会直接把
    // 别人的名字写进收藏详情），改用注册表里该账号的记录合成最小快照。
    return {
        id: targetUserId,
        displayName: account?.displayName || '',
        username: account?.username || ''
    };
}

/** 聚焦态下的收藏账号；未聚焦 / 多账号 UI 不可见时为空串。 */
export function resolveFocusedFavoritesUserId(): string {
    return resolveFavoritesTargetUserIdFrom({
        multiAccountUi: readMultiAccountUiVisible(),
        focusedUserId: useAccountScopeStore.getState().focusedUserId,
        sessionUserId: ''
    });
}

/** 收藏页的目标账号：聚焦账号（聚焦态）或会话账号（聚合态 / 单账号）。 */
export function resolveFavoritesTargetUserId(): string {
    return resolveFavoritesTargetUserIdFrom({
        multiAccountUi: readMultiAccountUiVisible(),
        focusedUserId: useAccountScopeStore.getState().focusedUserId,
        sessionUserId:
            resolveActiveAccountUserId() ??
            useRuntimeStore.getState().auth.currentUserId
    });
}

/** 目标账号的 currentUserSnapshot（会话账号原样给运行时快照，零回归）。 */
export function resolveFavoritesTargetUserSnapshot(
    targetUserId: string
): CurrentUserSnapshotState | null {
    const auth = useRuntimeStore.getState().auth;
    return resolveFavoritesTargetUserSnapshotFrom({
        account: useAccountRegistryStore.getState().accountsById[targetUserId],
        sessionSnapshot: auth.currentUserSnapshot,
        sessionUserId:
            normalizeFavoriteStoreId(resolveActiveAccountUserId()) ||
            normalizeFavoriteStoreId(auth.currentUserId),
        targetUserId
    });
}

/**
 * 写入是否属于「别的账号」。
 *
 * 只在聚焦态生效：聚焦期间，任何带着**其它账号** id 的加载态 / 快照（启动 baseline、
 * 后台刷新等全局写入方仍在为会话账号写）一律丢弃，否则聚焦 bgsxbz 会被活跃账号的
 * 收藏覆盖。未聚焦 / 单账号一律放行 —— 与今天的行为逐字节一致。
 * id 缺失（无法判定归属）的写入同样放行。
 */
function isForeignToFocusedFavoritesScope(ownerUserId: unknown): boolean {
    const focusedUserId = resolveFocusedFavoritesUserId();
    if (!focusedUserId) {
        return false;
    }
    const owner = normalizeFavoriteStoreId(ownerUserId);
    return Boolean(owner) && owner !== focusedUserId;
}

/**
 * 「聚焦账号 ≠ 会话账号」时，未接 acting 的写命令的安全锁（**临时**）。
 *
 * 后端 `remove_favorites_selection` / transfer / `appFavoriteImportStart` 还没接
 * `actingUserId`：聚焦非活跃账号时它们会静默写到**会话账号**。在 acting 到位之前，
 * 这三个写操作一律禁用并提示，绝不允许跨账号写。
 *
 * 解除条件：后端三个命令接上 actingUserId 后，把这里的判定改为恒 false，
 * 并删掉调用点（`useFavoritesBulkActions` / `favoriteImportService` / 两个入口的禁用）。
 */
export const ACTING_UNSUPPORTED_WRITE_LOCKED_I18N_KEY =
    'accounts.focused.acting_write_locked';

/** 纯函数：与 `resolveActingUserId()` 同一口径（聚焦账号 ≠ 会话账号）。 */
export function isActingUnsupportedWriteLockedFrom({
    focusedUserId,
    multiAccountUi,
    sessionUserId
}: {
    focusedUserId: string | null;
    multiAccountUi: boolean;
    sessionUserId: string | null;
}): boolean {
    if (!multiAccountUi) {
        return false;
    }
    const focused = normalizeFavoriteStoreId(focusedUserId);
    if (!focused) {
        return false;
    }
    return focused !== normalizeFavoriteStoreId(sessionUserId);
}

/** 命令式读取：服务层在真正发命令前现算。 */
export function isActingUnsupportedWriteLocked(): boolean {
    return isActingUnsupportedWriteLockedFrom({
        focusedUserId: useAccountScopeStore.getState().focusedUserId,
        multiAccountUi: readMultiAccountUiVisible(),
        sessionUserId:
            resolveActiveAccountUserId() ??
            useRuntimeStore.getState().auth.currentUserId
    });
}

/**
 * 目标账号变化后的全局补拉。
 *
 * 收藏页没打开时右栏收藏 tab 也要拿到聚焦账号的收藏，所以重拉不能只挂在页面控制器上。
 * 这里用动态 import：favoriteBootstrapService 静态依赖本 store，静态 import 会成环；
 * 动态 import 只在目标真的变化时把服务拉进来。
 *
 * 在途标记（`isFavoritesTargetReloadPending`）让页面控制器知道「全局补拉已经在跑」，
 * 不再发第二个请求 —— 服务侧的去重键只合并**并发**请求，串行到达的两次是合不上的。
 */
let pendingTargetReloadUserId = '';
let pendingTargetReload: Promise<void> | null = null;

async function reloadFavoritesForTarget(targetUserId: string): Promise<void> {
    const { bootstrapFavorites } =
        await import('@/services/favoriteBootstrapService');
    await bootstrapFavorites({
        userId: targetUserId,
        endpoint: useRuntimeStore.getState().auth.currentUserEndpoint || '',
        currentUserSnapshot: resolveFavoritesTargetUserSnapshot(targetUserId)
    });
}

function startFavoritesTargetReload(targetUserId: string): void {
    pendingTargetReloadUserId = targetUserId;
    const promise = reloadFavoritesForTarget(targetUserId)
        .catch(() => undefined)
        .finally(() => {
            if (pendingTargetReload === promise) {
                pendingTargetReload = null;
                pendingTargetReloadUserId = '';
            }
        });
    pendingTargetReload = promise;
}

/** 目标账号的全局补拉是否在途（页面控制器据此避免重复发请求）。 */
export function isFavoritesTargetReloadPending(targetUserId: string): boolean {
    return (
        pendingTargetReload !== null &&
        pendingTargetReloadUserId === targetUserId
    );
}

export const useFavoriteStore = create<FavoriteStore>((set, get) => ({
    ...initialFavoriteStoreState,
    setFavoritesLoading(currentUserId, detail = '') {
        if (isForeignToFocusedFavoritesScope(currentUserId)) {
            return;
        }
        set((state) => {
            const normalizedCurrentUserId =
                normalizeFavoriteStoreId(currentUserId) || null;
            const isSameUser =
                normalizeFavoriteStoreId(state.currentUserId) ===
                normalizedCurrentUserId;
            const hasFavoriteData = hasFavoriteStoreData(state);

            if (isSameUser && hasFavoriteData) {
                return {
                    ...state,
                    currentUserId: normalizedCurrentUserId,
                    loadStatus: 'running',
                    detail
                };
            }

            return {
                ...initialFavoriteStoreState,
                currentUserId: normalizedCurrentUserId,
                loadStatus: 'running',
                detail
            };
        });
    },
    setFavoritesSnapshot(snapshot = {}) {
        if (isForeignToFocusedFavoritesScope(snapshot.currentUserId)) {
            return;
        }
        const remoteFavoritesById = normalizeFavoriteRecordMap(
            snapshot.remoteFavoritesById
        );
        const remoteCollections = buildRemoteFavoriteCollections(
            remoteFavoritesById,
            snapshot.favoritesSortOrder
        );
        const hasSnapshotFavoriteFriendIds = Array.isArray(
            snapshot.favoriteFriendIds
        );
        const hasSnapshotGroupedFavoriteFriendIds = isObjectRecord(
            snapshot.groupedFavoriteFriendIdsByGroupKey
        );
        const favoriteFriendIds = hasSnapshotFavoriteFriendIds
            ? normalizeStringArray(snapshot.favoriteFriendIds)
            : remoteCollections.favoriteFriendIds;
        const groupedFavoriteFriendIdsByGroupKey =
            hasSnapshotGroupedFavoriteFriendIds
                ? normalizeFavoriteGroupMap(
                      snapshot.groupedFavoriteFriendIdsByGroupKey
                  )
                : remoteCollections.groupedFavoriteFriendIdsByGroupKey;
        const favoriteFriendGroups = normalizeFavoriteGroups(
            snapshot.favoriteFriendGroups
        );
        const favoriteWorldGroups = normalizeFavoriteGroups(
            snapshot.favoriteWorldGroups
        );
        const favoriteAvatarGroups = normalizeFavoriteGroups(
            snapshot.favoriteAvatarGroups
        );
        const localAvatarFavoriteGroups = normalizeLocalFavoriteGroups(
            snapshot.localAvatarFavoriteGroups
        );
        const localFriendFavoriteGroups = normalizeLocalFavoriteGroups(
            snapshot.localFriendFavoriteGroups
        );

        const nextState: Partial<FavoriteStore> = {
            currentUserId:
                normalizeFavoriteStoreId(snapshot.currentUserId) || null,
            loadStatus: 'ready',
            detail: typeof snapshot.detail === 'string' ? snapshot.detail : '',
            lastLoadedAt: new Date().toISOString(),
            favoriteLimits: cloneFavoriteLimits(snapshot.favoriteLimits),
            remoteFavoritesById,
            ...remoteCollections,
            favoriteFriendIds,
            groupedFavoriteFriendIdsByGroupKey,
            cachedFavoriteGroupsById: normalizeRecord(
                snapshot.cachedFavoriteGroupsById
            ),
            favoriteFriendGroups: hasSnapshotGroupedFavoriteFriendIds
                ? recomputeGroupCountsFromMap(
                      favoriteFriendGroups,
                      groupedFavoriteFriendIdsByGroupKey
                  )
                : recomputeGroupCounts(
                      favoriteFriendGroups,
                      remoteFavoritesById
                  ),
            favoriteWorldGroups: recomputeGroupCounts(
                favoriteWorldGroups,
                remoteFavoritesById
            ),
            favoriteAvatarGroups: recomputeGroupCounts(
                favoriteAvatarGroups,
                remoteFavoritesById
            ),
            localAvatarFavorites: withLocalFavoriteGroupKeys(
                localAvatarFavoriteGroups,
                normalizeFavoriteGroupMap(snapshot.localAvatarFavorites)
            ),
            localFriendFavorites: withLocalFavoriteGroupKeys(
                localFriendFavoriteGroups,
                normalizeFavoriteGroupMap(snapshot.localFriendFavorites)
            ),
            localAvatarFavoriteGroups,
            localFriendFavoriteGroups,
            localAvatarFavoritesList: normalizeStringArray(
                snapshot.localAvatarFavoritesList
            ),
            localFriendFavoritesList: normalizeStringArray(
                snapshot.localFriendFavoritesList
            )
        };
        set(nextState);
    },
    setFavoritesError(detail) {
        set((state) => ({
            ...state,
            loadStatus: 'error',
            detail,
            lastLoadedAt: new Date().toISOString()
        }));
    },
    resetFavorites() {
        set(initialFavoriteStoreState);
    },
    addLocalFavorite({ kind, groupId, entityId }) {
        const normalizedEntityId = normalizeFavoriteStoreId(entityId);
        if (!normalizedEntityId) {
            return;
        }
        set((state) =>
            updateLocalFavorites(state, kind, (favorites, groups) => {
                const key = String(groupId);
                if (!(key in favorites)) {
                    return { favorites, groups };
                }
                return {
                    favorites: {
                        ...favorites,
                        [key]: Array.from(
                            new Set([normalizedEntityId, ...favorites[key]])
                        )
                    },
                    groups
                };
            })
        );
    },
    removeLocalFavorite({ kind, groupId, entityId }) {
        const normalizedEntityId = normalizeFavoriteStoreId(entityId);
        set((state) =>
            updateLocalFavorites(state, kind, (favorites, groups) => {
                const key = String(groupId);
                if (!(key in favorites)) {
                    return { favorites, groups };
                }
                return {
                    favorites: {
                        ...favorites,
                        [key]: favorites[key].filter(
                            (value) => value !== normalizedEntityId
                        )
                    },
                    groups
                };
            })
        );
    },
    createLocalFavoriteGroup(group) {
        const kind = group.kind;
        if (kind === 'world') {
            return;
        }
        set((state) =>
            updateLocalFavorites(state, kind, (favorites, groups) =>
                groups.some((existing) => existing.id === group.id)
                    ? { favorites, groups }
                    : { favorites, groups: [...groups, group] }
            )
        );
    },
    renameLocalFavoriteGroup({ kind, groupId, name }) {
        const normalizedName = normalizeFavoriteStoreId(name);
        if (!normalizedName) {
            return;
        }
        set((state) =>
            updateLocalFavorites(state, kind, (favorites, groups) => ({
                favorites,
                groups: groups.map((group) =>
                    group.id === groupId
                        ? { ...group, name: normalizedName }
                        : group
                )
            }))
        );
    },
    deleteLocalFavoriteGroup({ kind, groupId }) {
        set((state) =>
            updateLocalFavorites(state, kind, (favorites, groups) => ({
                favorites,
                groups: groups.filter((group) => group.id !== groupId)
            }))
        );
    },
    removeRemoteFavorite(objectId) {
        set((state) => {
            const normalizedObjectId = normalizeFavoriteStoreId(objectId);
            if (!normalizedObjectId) {
                return state;
            }

            const ref =
                state.remoteFavoritesByObjectId[normalizedObjectId] ||
                state.remoteFavoritesById[normalizedObjectId] ||
                null;
            if (!ref?.favoriteId) {
                return state;
            }

            const favoriteRecordId = normalizeFavoriteStoreId(ref.id);
            const remoteFavoritesById: Record<string, FavoriteRecord> = {
                ...state.remoteFavoritesById
            };
            if (favoriteRecordId) {
                delete remoteFavoritesById[favoriteRecordId];
            }

            const remoteCollections = buildRemoteFavoriteCollections(
                remoteFavoritesById,
                state.favoritesSortOrder
            );

            const nextState = {
                ...state,
                remoteFavoritesById,
                ...remoteCollections,
                favoriteFriendGroups: recomputeGroupCounts(
                    state.favoriteFriendGroups,
                    remoteFavoritesById
                ),
                favoriteWorldGroups: recomputeGroupCounts(
                    state.favoriteWorldGroups,
                    remoteFavoritesById
                ),
                favoriteAvatarGroups: recomputeGroupCounts(
                    state.favoriteAvatarGroups,
                    remoteFavoritesById
                )
            };
            return nextState;
        });
    },
    addRemoteFavorite(json) {
        set((state) => {
            const ref = createDefaultFavoriteCachedRef(
                isObjectRecord(json) ? json : {}
            );
            if (!ref.id || !ref.favoriteId) {
                return state;
            }

            const remoteFavoritesById: Record<string, FavoriteRecord> = {
                ...state.remoteFavoritesById
            };
            const previousRef = state.remoteFavoritesByObjectId[ref.favoriteId];
            if (previousRef?.id && previousRef.id !== ref.id) {
                delete remoteFavoritesById[previousRef.id];
            }
            remoteFavoritesById[ref.id] = ref;

            const remoteCollections = buildRemoteFavoriteCollections(
                remoteFavoritesById,
                [ref.favoriteId, ...state.favoritesSortOrder]
            );

            const nextState = {
                ...state,
                remoteFavoritesById,
                ...remoteCollections,
                favoriteFriendGroups: recomputeGroupCounts(
                    state.favoriteFriendGroups,
                    remoteFavoritesById
                ),
                favoriteWorldGroups: recomputeGroupCounts(
                    state.favoriteWorldGroups,
                    remoteFavoritesById
                ),
                favoriteAvatarGroups: recomputeGroupCounts(
                    state.favoriteAvatarGroups,
                    remoteFavoritesById
                )
            };
            return nextState;
        });
    },
    setLocalFavoritesForKind(kind, { localFavorites, localFavoriteGroups }) {
        set((state) =>
            updateLocalFavorites(state, kind, () => ({
                favorites: localFavorites,
                groups: localFavoriteGroups
            }))
        );
    },
    isInAnyLocalFriendGroup(userId) {
        const normalizedUserId =
            typeof userId === 'string'
                ? userId.trim()
                : String(userId ?? '').trim();
        if (!normalizedUserId) {
            return false;
        }

        const localFriendFavorites = get().localFriendFavorites;
        for (const values of Object.values(localFriendFavorites)) {
            if (Array.isArray(values) && values.includes(normalizedUserId)) {
                return true;
            }
        }
        return false;
    }
}));

/**
 * 切换聚焦账号时清空上一个账号的收藏。
 *
 * 触发链路：聚焦 / 多账号开关 / 账号增减 → 目标账号变了 → store 里若还留着别的账号的
 * 收藏就整份清空（回到 initial 状态），页面随后按新账号重新 bootstrap。
 * 只在「聚焦维度」变化时动作：会话账号轮换由既有的登录链路与 setFavoritesLoading
 * 负责，这里不重复插一脚（零回归）。
 */
let lastFocusedFavoritesUserId = resolveFocusedFavoritesUserId();

function syncFocusedFavoritesScope(): void {
    const focusedUserId = resolveFocusedFavoritesUserId();
    if (focusedUserId === lastFocusedFavoritesUserId) {
        return;
    }
    lastFocusedFavoritesUserId = focusedUserId;

    const state = useFavoriteStore.getState();
    const ownerUserId = normalizeFavoriteStoreId(state.currentUserId);
    if (ownerUserId && ownerUserId !== focusedUserId) {
        state.resetFavorites();
    }

    // 全局补拉：右栏收藏 tab 只读这个 store，收藏页没打开时也要按新目标账号载入。
    const targetUserId = resolveFavoritesTargetUserId();
    if (
        targetUserId &&
        normalizeFavoriteStoreId(useFavoriteStore.getState().currentUserId) !==
            targetUserId
    ) {
        startFavoritesTargetReload(targetUserId);
    }
}

useAccountScopeStore.subscribe(syncFocusedFavoritesScope);
useMultiAccountStore.subscribe(syncFocusedFavoritesScope);
useAccountRegistryStore.subscribe(syncFocusedFavoritesScope);
