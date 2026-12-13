import { commands } from '@/platform/tauri/bindings';
import type { AccountFriendRoster } from '@/platform/tauri/bindings';
import authRepository from '@/repositories/authRepository';
import configRepository from '@/repositories/configRepository';
import { refreshAccountPresences } from '@/services/accountPresenceService';
import { writeAccountRealtimeEnabled } from '@/services/accountRealtimeService';
import { deleteSavedAuthSnapshot } from '@/services/authSnapshotService';
import i18n from '@/services/i18nService';
import {
    markAccountRemoved,
    readRemovedAccountIds
} from '@/services/removedAccountsService';
import { toast } from '@/services/toastService';
import {
    buildFriendEntriesByOwner,
    buildFriendRosterIndex,
    friendRosterIndexToRecord,
    type FriendRosterIndex,
    type FriendRosterOwnerEntry
} from '@/shared/accounts/friendRosterIndex';
import {
    isAccountSyncStatus,
    resolveAccountIdentities,
    resolveWarmSessionState,
    sanitizeAccountIdentityMap,
    sanitizeAccountOrder,
    type AccountIdentity,
    type AccountRecord,
    type AccountSessionState,
    type AccountSyncStatus
} from '@/shared/accounts/identity';
import { SECOND_MS, MINUTE_MS } from '@/shared/constants/time';
import { safeJsonParse } from '@/shared/utils/json';
import { useAccountRealtimeStore } from '@/state/accountRealtimeStore';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useModalStore } from '@/state/modalStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSecondaryFriendRosterStore } from '@/state/secondaryFriendRosterStore';
import { useVrcNotificationStore } from '@/state/vrcNotificationStore';

const ACCOUNT_IDENTITY_CONFIG_KEY = 'accountIdentity';
const ACCOUNT_ORDER_CONFIG_KEY = 'accountOrder';

/** 温备同步状态的常规轮询间隔：worker 15 分钟一轮，5 分钟拉一次足够新鲜。 */
const SYNC_STATUS_POLL_INTERVAL_MS = 5 * MINUTE_MS;
/**
 * 有账号正在温备同步时的短轮询间隔：实际同步几十秒即完成，
 * 若仍按 5 分钟轮询，UI 会挂着「同步中…」最长 5 分钟才回到空闲态。
 */
const SYNC_STATUS_ACTIVE_POLL_INTERVAL_MS = 15 * SECOND_MS;

let loadPromise: Promise<void> | null = null;
let reloadPromise: Promise<void> | null = null;
let reloadQueued = false;
let syncStatusPollTimer: ReturnType<typeof setTimeout> | null = null;
let syncStatusPollSubscribers = 0;
let syncStatusRefreshPromise: Promise<void> | null = null;
let countsRefreshPromise: Promise<void> | null = null;
let rosterIndexPromise: Promise<FriendRosterIndex> | null = null;

function readPersistedJson(value: string | null): unknown {
    if (!value) {
        return null;
    }
    return safeJsonParse(value);
}

function normalizeUserId(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

function normalizeCount(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** RFC3339 时间戳清洗：非字符串一律视为「从未同步」。 */
function normalizeTimestamp(value: unknown): string | null {
    return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** 同步态清洗：契约外的取值视为未知（UI 按「仅历史数据」处理）。 */
function normalizeSyncStatus(value: unknown): AccountSyncStatus | undefined {
    return isAccountSyncStatus(value) ? value : undefined;
}

/** 当前会话账号 id（未登录为空串）。 */
function activeSessionUserId(): string {
    const auth = useRuntimeStore.getState().auth;
    return normalizeUserId(auth.currentUserId || auth.currentUserSnapshot?.id);
}

/**
 * 把注册表里的后端未读计数镜像进通知 store。
 *
 * 通知侧的「全部已读」按钮可用性（`selectCanMarkAllSeen`）必须与**卡片数字同源**：
 * 计数口径是后端 `account_overview`（v1+v2 里 `seen = 0` 且未过期的全部行），
 * 已加载行推不出这个口径，所以由这里把按账号的计数交给通知 store，
 * 让按钮在「卡片有数字」时一定可点。
 */
function mirrorBackendUnreadCounts(): void {
    const counts: Record<string, number> = {};
    for (const account of useAccountRegistryStore.getState().accounts) {
        counts[account.userId] = account.unreadNotificationCount ?? 0;
    }
    useVrcNotificationStore.getState().setBackendUnreadCounts(counts);
}

/** 一轮 `app__account_overview_list` 的增量补丁：同步状态 + 数据量摘要。 */
type OverviewSnapshot = {
    states: Record<
        string,
        {
            lastSyncedAt: string | null;
            syncStatus: AccountSyncStatus | undefined;
        }
    >;
    counts: Record<
        string,
        {
            friendCount: number | null;
            feedCount: number | null;
            unreadNotificationCount: number | null;
        }
    >;
};

/** 读取并清洗一轮 overview（读取失败时返回 null，调用方静默保留现状）。 */
async function readOverviewSnapshot(): Promise<OverviewSnapshot | null> {
    const overviews = await readAccountOverviews();
    if (!overviews) {
        return null;
    }
    const states: OverviewSnapshot['states'] = {};
    const counts: OverviewSnapshot['counts'] = {};
    for (const overview of overviews) {
        const userId = normalizeUserId(overview?.ownerUserId);
        if (!userId) {
            continue;
        }
        states[userId] = {
            lastSyncedAt: normalizeTimestamp(overview.lastSyncedAt),
            syncStatus: normalizeSyncStatus(overview.syncStatus)
        };
        counts[userId] = {
            friendCount: normalizeCount(overview.friendCount),
            feedCount: normalizeCount(overview.feedCount),
            unreadNotificationCount: normalizeCount(
                overview.unreadNotificationCount
            )
        };
    }
    return { states, counts };
}

/** 当前会话账号（活跃态）的展示资料；未登录时为 null。 */
function currentUserProfile(): {
    userId: string;
    displayName: string;
    username: string;
    avatarUrl: string | null;
} | null {
    const auth = useRuntimeStore.getState().auth;
    const snapshot = auth.currentUserSnapshot;
    const userId = normalizeUserId(auth.currentUserId || snapshot?.id);
    if (!userId) {
        return null;
    }
    return {
        userId,
        displayName:
            snapshot?.displayName || auth.currentUserDisplayName || userId,
        username: snapshot?.username || '',
        avatarUrl:
            snapshot?.currentAvatarThumbnailImageUrl ||
            snapshot?.currentAvatarImageUrl ||
            snapshot?.profilePicOverride ||
            snapshot?.iconUrl ||
            snapshot?.userIcon ||
            null
    };
}

/**
 * 真实账号列表：`app__account_overview_list` 对 saved credentials 里每个账号
 * 各查一次自己的 `{prefix}_*` 表，返回数据量摘要。
 *
 * 读取失败时返回 null —— 调用方静默降级为「仅当前账号」，单账号用户不会看到报错。
 */
async function readAccountOverviews() {
    try {
        const overviews = await commands.appAccountOverviewList();
        return Array.isArray(overviews) ? overviews : null;
    } catch (error) {
        console.warn('Failed to read the account overview list:', error);
        return null;
    }
}

/**
 * 各已保存账号的好友名册 id 快照（`app__account_friend_rosters`）。
 *
 * 读取失败时返回 null —— 调用方静默降级为空索引（不显示纹章）。
 */
async function readFriendRosters(): Promise<AccountFriendRoster[] | null> {
    try {
        const rosters = await commands.appAccountFriendRosters();
        return Array.isArray(rosters) ? rosters : null;
    } catch (error) {
        console.warn('Failed to read the account friend rosters:', error);
        return null;
    }
}

/**
 * 当前活跃账号的内存名册（friendRosterStore）。
 *
 * 活跃账号的实时名册在内存里，Rust 快照读的是落库数据；
 * 并入索引可补齐「活跃账号不在已保存凭据里」或快照滞后的情况。
 */
function activeRosterEntry(): FriendRosterOwnerEntry | null {
    const { currentUserId, friendsById } = useFriendRosterStore.getState();
    const ownerUserId = normalizeUserId(currentUserId);
    if (!ownerUserId) {
        return null;
    }
    return { ownerUserId, friendUserIds: Object.keys(friendsById ?? {}) };
}

/**
 * 载入好友归属索引（friendId → 归属账号列表）与各账号名册行
 * （ownerUserId → { userId, displayName }[]），并写入 accountRegistryStore。
 *
 * 一次拉全量名册（几百个 id，量很轻）；并发调用共享同一个 Promise，
 * 结果缓存在 store 里供好友行与合流好友列表订阅。失败一律静默降级为空 ——
 * 宁可少显示纹章 / 少显示其他账号的好友，也不显示错误的归属关系。
 *
 * 已移除账号（removedAccounts）的名册整份丢弃：合流好友与纹章都不再出现
 * 它们的数据，但数据库里的名册表原样保留（重新添加即恢复）。
 */
export function loadFriendRosterIndex(): Promise<FriendRosterIndex> {
    if (!rosterIndexPromise) {
        rosterIndexPromise = (async () => {
            const [rosters, removedIds] = await Promise.all([
                readFriendRosters(),
                readRemovedAccountIds()
            ]);
            const registry = useAccountRegistryStore.getState();
            if (!rosters) {
                registry.setFriendOwnersByUserId({});
                registry.setFriendEntriesByOwner({});
                return new Map<string, string[]>();
            }
            const removed = new Set(removedIds);
            const visibleRosters = rosters.filter(
                (roster) => !removed.has(normalizeUserId(roster?.ownerUserId))
            );
            const active = activeRosterEntry();
            // 活跃账号的内存名册同样受移除名单约束（移除当前会话账号后，
            // 它的名册不再参与合流归属）。
            const visibleActive =
                active && !removed.has(active.ownerUserId) ? active : null;
            const index = buildFriendRosterIndex(
                visibleActive
                    ? [...visibleRosters, visibleActive]
                    : visibleRosters
            );
            registry.setFriendOwnersByUserId(friendRosterIndexToRecord(index));
            // 合流视图用：活跃账号以内存名册为准，这里只留非活跃账号的名册行。
            registry.setFriendEntriesByOwner(
                buildFriendEntriesByOwner(visibleRosters, {
                    excludeOwnerUserId: visibleActive?.ownerUserId ?? null
                })
            );
            // 副账号实时名册：同一份落库名册行灌进 secondaryFriendRosterStore
            // （活跃账号排除，它走 friendRosterStore）。行里已有的实时 presence
            // 不会被落库快照覆盖；随后清掉不在可见名单里的 owner 切片 ——
            // 账号被移除 / 凭据删除后，它的好友不再出现在合流视图里。
            const secondaryStore = useSecondaryFriendRosterStore.getState();
            const activeOwnerUserId = visibleActive?.ownerUserId ?? null;
            secondaryStore.hydrateRosters(visibleRosters, {
                excludeOwnerUserId: activeOwnerUserId
            });
            secondaryStore.pruneOwners(
                visibleRosters
                    .map((roster) => normalizeUserId(roster?.ownerUserId))
                    .filter(
                        (ownerUserId) =>
                            ownerUserId && ownerUserId !== activeOwnerUserId
                    )
            );
            return index;
        })().finally(() => {
            rosterIndexPromise = null;
        });
    }
    return rosterIndexPromise;
}

/** 已保存凭据里的展示资料（昵称 / 用户名 / 头像），仅用于补全 UI，失败不影响账号列表。 */
async function readSavedAccountProfiles() {
    try {
        const snapshot = await authRepository.getSavedAuthSnapshot();
        const profiles = new Map<
            string,
            {
                displayName: string;
                username: string;
                avatarUrl: string | null;
            }
        >();
        for (const entry of snapshot.savedCredentialsList) {
            const userId = normalizeUserId(entry?.user?.id);
            if (!userId || profiles.has(userId)) {
                continue;
            }
            profiles.set(userId, {
                displayName:
                    entry.user.displayName || entry.user.username || '',
                username: entry.user.username || '',
                avatarUrl: entry.user.iconUrl || null
            });
        }
        return profiles;
    } catch (error) {
        // 展示资料缺失只影响昵称/头像，不影响账号列表本身。
        console.warn('Failed to read saved account profiles:', error);
        return new Map<
            string,
            { displayName: string; username: string; avatarUrl: string | null }
        >();
    }
}

/**
 * 组装账号记录。
 *
 * 账号集合以 `app__account_overview_list` 为准（真实 saved credentials），
 * 当前会话账号若不在其中（例如凭据尚未落库）仍会补一条，保证单账号降级可用。
 * 会话态：当前活跃账号 → 'active'，其余按温备同步状态推导
 * （idle / syncing → 'warm'，stale_credentials → 'offline'）。
 *
 * `removedIds`（配置 removedAccounts）里的账号整条丢弃：账号区、聚合卡、
 * 合流好友与 Feed 的数据源都在这份记录上，过滤后它们自然不再显示该账号。
 */
async function collectAccountRecords(
    removedIds: readonly string[] = []
): Promise<AccountRecord[]> {
    const current = currentUserProfile();
    const [overviews, profiles] = await Promise.all([
        readAccountOverviews(),
        readSavedAccountProfiles()
    ]);
    const removed = new Set(removedIds);
    const records: AccountRecord[] = [];
    const seen = new Set<string>();

    const pushRecord = (
        userId: string,
        profile: {
            displayName: string;
            username: string;
            avatarUrl: string | null;
        },
        counts: {
            friendCount: number | null;
            feedCount: number | null;
            unreadNotificationCount: number | null;
        },
        sync: {
            lastSyncedAt: string | null;
            syncStatus: AccountSyncStatus | undefined;
        }
    ) => {
        if (!userId || seen.has(userId) || removed.has(userId)) {
            return;
        }
        seen.add(userId);
        const isCurrent = Boolean(current && userId === current.userId);
        const session: AccountSessionState = isCurrent
            ? 'active'
            : resolveWarmSessionState(sync.syncStatus);
        records.push({
            userId,
            displayName: profile.displayName || profile.username || userId,
            username: profile.username,
            avatarUrl: profile.avatarUrl,
            session,
            ...counts,
            lastSyncedAt: sync.lastSyncedAt,
            syncStatus: sync.syncStatus
        });
    };

    for (const overview of overviews ?? []) {
        const userId = normalizeUserId(overview?.ownerUserId);
        if (!userId) {
            continue;
        }
        const profile =
            profiles.get(userId) ??
            (current && userId === current.userId
                ? current
                : { displayName: '', username: '', avatarUrl: null });
        pushRecord(
            userId,
            profile,
            {
                friendCount: normalizeCount(overview.friendCount),
                feedCount: normalizeCount(overview.feedCount),
                unreadNotificationCount: normalizeCount(
                    overview.unreadNotificationCount
                )
            },
            {
                lastSyncedAt: normalizeTimestamp(overview.lastSyncedAt),
                syncStatus: normalizeSyncStatus(overview.syncStatus)
            }
        );
    }

    if (current) {
        pushRecord(
            current.userId,
            current,
            {
                friendCount: null,
                feedCount: null,
                unreadNotificationCount: null
            },
            { lastSyncedAt: null, syncStatus: undefined }
        );
    }

    return records;
}

async function readPersistedAccountState() {
    const [rawIdentity, rawOrder, removedIds] = await Promise.all([
        configRepository.getString(ACCOUNT_IDENTITY_CONFIG_KEY, '{}'),
        configRepository.getString(ACCOUNT_ORDER_CONFIG_KEY, '[]'),
        readRemovedAccountIds()
    ]);
    return {
        identityMap: sanitizeAccountIdentityMap(readPersistedJson(rawIdentity)),
        order: sanitizeAccountOrder(readPersistedJson(rawOrder)),
        removedIds
    };
}

async function persistAccountState(
    identityMap: Record<string, unknown>,
    order: string[]
) {
    await configRepository.setMany([
        [ACCOUNT_IDENTITY_CONFIG_KEY, JSON.stringify(identityMap)],
        [ACCOUNT_ORDER_CONFIG_KEY, JSON.stringify(order)]
    ]);
}

/**
 * 载入账号注册表：`app__account_overview_list` 的真实账号 + 当前会话，
 * 派生身份（槽位/缩写）并在变化时回写配置。
 *
 * 任何一步失败都不会抛给 UI：账号集合为空时保留空注册表，
 * 单账号用户继续走既有单账号路径。
 */
export async function loadAccountRegistry(): Promise<void> {
    const persisted = await readPersistedAccountState();
    const records = await collectAccountRecords(persisted.removedIds);
    const resolved = resolveAccountIdentities({
        records,
        order: persisted.order,
        persisted: persisted.identityMap
    });

    // 当前活跃会话账号（温备状态补丁只跳过它；realtime 账号状态仍随轮询更新）
    useAccountRegistryStore.getState().setAccountRegistry({
        accounts: records,
        identities: resolved.identities,
        order: resolved.order,
        activeSessionUserId: activeSessionUserId()
    });
    mirrorBackendUnreadCounts();

    // 聚焦账号消失（登出 / 移除）时回到合流，避免视角悬空。
    const focusedUserId = useAccountScopeStore.getState().focusedUserId;
    if (
        focusedUserId &&
        !records.some((item) => item.userId === focusedUserId)
    ) {
        useAccountScopeStore.getState().restoreMergedView();
    }

    const identityChanged =
        JSON.stringify(resolved.identityMap) !==
        JSON.stringify(persisted.identityMap);
    const orderChanged =
        JSON.stringify(resolved.order) !== JSON.stringify(persisted.order);
    if (identityChanged || orderChanged) {
        try {
            await persistAccountState(resolved.identityMap, resolved.order);
        } catch (error) {
            console.warn('Failed to persist account identity:', error);
        }
    }

    // 好友归属索引跟随注册表加载链：账号集合变化后名册归属也要重算。
    await loadFriendRosterIndex();
}

/** 幂等载入（并发调用共享同一个 Promise）。 */
export function ensureAccountRegistryLoaded(): Promise<void> {
    if (!loadPromise) {
        loadPromise = loadAccountRegistry().catch((error: unknown) => {
            loadPromise = null;
            console.warn('Failed to load the account registry:', error);
        });
    }
    return loadPromise;
}

/**
 * 配置或会话变化后强制重载。
 *
 * shell 水合点、侧栏账号区与聚合侧栏头都挂 `useAccounts()`，会话变化时会同时触发重载：
 * 并发调用共享同一个 Promise（不并行打两遍 IPC，也避免较慢的那次覆盖较新结果）；
 * 重载进行期间又有人请求重载时记一笔，跑完补一轮 —— 保证最终落在最新状态。
 */
export function reloadAccountRegistry(): Promise<void> {
    if (reloadPromise) {
        reloadQueued = true;
        return reloadPromise;
    }
    reloadPromise = (async () => {
        do {
            reloadQueued = false;
            loadPromise = null;
            await ensureAccountRegistryLoaded();
        } while (reloadQueued);
    })().finally(() => {
        reloadPromise = null;
    });
    return reloadPromise;
}

/**
 * 把一组账号顺序落到注册表镜像（只换顺序，不重算身份）。
 *
 * 身份（槽位 / 缩写）跟着账号走，排序不会让色环换色 —— 这里只把
 * `identities` 按新顺序重排，保证 `identitiesById` 与 `order` 同序。
 * 传入顺序里未知 / 重复 / 空的 id 一律丢弃，缺失的账号按当前顺序补在末尾。
 */
function applyAccountOrder(order: readonly string[]): string[] {
    const registry = useAccountRegistryStore.getState();
    const known = new Set(registry.accounts.map((account) => account.userId));
    const nextOrder = sanitizeAccountOrder(order).filter((userId) =>
        known.has(userId)
    );
    for (const account of registry.accounts) {
        if (!nextOrder.includes(account.userId)) {
            nextOrder.push(account.userId);
        }
    }

    const identitiesById = registry.identitiesById;
    const identities: AccountIdentity[] = [];
    const placed = new Set<string>();
    for (const userId of nextOrder) {
        const identity = identitiesById[userId];
        if (identity) {
            identities.push(identity);
            placed.add(userId);
        }
    }
    for (const identity of registry.identities) {
        if (!placed.has(identity.userId)) {
            identities.push(identity);
        }
    }

    useAccountRegistryStore.getState().setAccountRegistry({
        accounts: registry.accounts,
        identities,
        order: nextOrder,
        activeSessionUserId: registry.activeSessionUserId
    });
    return nextOrder;
}

/**
 * 持久化账号显示顺序（设置页「账号」卡的拖拽 / 键盘排序）。
 *
 * 链路：配置 `accountOrder` → `loadAccountRegistry` 的 `resolveAccountOrder`
 * → `accountRegistryStore.order` → 右栏账号头像簇 / 聚合面板成员行 /
 * Feed 来源列等全部消费方（它们都订阅 store 的 `order`）。
 *
 * 1. 写配置前先乐观更新 store：消费方立刻跟随，不必等 IPC 往返；
 * 2. 写配置失败 → 原样回滚到调用前的顺序并抛出，由调用方给出可读提示；
 * 3. 写成功后再重载一次注册表：并发载入若用旧顺序回写了配置，
 *    重载队列会补跑一轮读到最新值，配置与 store 最终落在同一顺序。
 *
 * 返回真正落库的顺序（已按当前账号集合清洗过）。
 */
export async function persistAccountOrder(
    nextOrder: readonly string[]
): Promise<string[]> {
    const registry = useAccountRegistryStore.getState();
    const previousOrder = registry.order;
    const resolved = applyAccountOrder(nextOrder);
    if (
        resolved.length === previousOrder.length &&
        resolved.every((userId, index) => userId === previousOrder[index])
    ) {
        return resolved;
    }

    try {
        await configRepository.setString(
            ACCOUNT_ORDER_CONFIG_KEY,
            JSON.stringify(resolved)
        );
    } catch (error) {
        // 顺序没落库：把注册表镜像退回原顺序，UI 不会停在「看起来排好了」的状态。
        applyAccountOrder(previousOrder);
        throw error;
    }

    try {
        await reloadAccountRegistry();
    } catch (error) {
        // 配置已经写成功，重载失败不回滚（顺序仍然持久化，下一次载入会读到）。
        console.warn(
            'Failed to reload the account registry after reordering:',
            error
        );
    }
    return resolved;
}

/**
 * 温备同步状态的轻量刷新。
 *
 * 只重读 `app__account_overview_list`，把 `syncStatus` / `lastSyncedAt` 与
 * 数据量摘要（好友 / feed / 未读通知）一并合并进现有记录 —— 不重算身份、不写配置，
 * 账号集合变化仍由 loadAccountRegistry 负责。
 * 任一温备账号的 `lastSyncedAt` 变化说明它的名册可能刚同步完，顺带重拉好友归属索引。
 * 读取失败时静默保留现有状态（账号区的图标 / tooltip 不闪断）。
 */
export async function refreshAccountSyncStates(): Promise<void> {
    if (syncStatusRefreshPromise) {
        return syncStatusRefreshPromise;
    }
    syncStatusRefreshPromise = (async () => {
        const snapshot = await readOverviewSnapshot();
        if (!snapshot) {
            return;
        }
        const { states, counts } = snapshot;
        // 任一非会话账号的同步时间变化 → 它的名册可能已更新，需要重拉归属索引。
        // 只有当前会话账号跳过（其名册由内存里的 friendRosterStore 覆盖）；
        // 其余在线账号（温备/实时通道）都要比对（新规格：在线即活跃）。
        const { accountsById } = useAccountRegistryStore.getState();
        const sessionUserId = activeSessionUserId();
        let rosterStale = false;
        for (const [userId, patch] of Object.entries(states)) {
            const account = accountsById[userId];
            if (!account || userId === sessionUserId) {
                continue;
            }
            if (account.lastSyncedAt !== patch.lastSyncedAt) {
                rosterStale = true;
                break;
            }
        }
        const registry = useAccountRegistryStore.getState();
        registry.patchAccountSyncStates(states, sessionUserId);
        // 计数必须一起 patch：过去轮询只更新同步态，把未读 / feed / 好友数丢掉，
        // 已读后卡片数字要等下一次整表重载才会变。
        registry.patchAccountCounts(counts);
        mirrorBackendUnreadCounts();
        if (rosterStale) {
            // 一轮温备刚写入新数据：除名册归属索引外，合流 feed 等订阅
            // warmSyncRevision 的视图也要重新查询，让新落库的行自动出现。
            useAccountRegistryStore.getState().bumpWarmSyncRevision();
            await loadFriendRosterIndex();
        }
    })().finally(() => {
        syncStatusRefreshPromise = null;
    });
    return syncStatusRefreshPromise;
}

/**
 * 只刷新数据量摘要（好友 / feed / 未读通知）的轻量接口。
 *
 * 用途：「全部已读」/ 单行已读之后立刻把注册表里的未读计数对齐后端，
 * 不必走 `reloadAccountRegistry()`（那会重算身份、回写配置、重拉名册索引）。
 * 计数口径不变：仍然是 `app__account_overview_list` 的后端口径。
 */
export async function refreshAccountCounts(): Promise<void> {
    if (countsRefreshPromise) {
        return countsRefreshPromise;
    }
    countsRefreshPromise = (async () => {
        const snapshot = await readOverviewSnapshot();
        if (!snapshot) {
            return;
        }
        useAccountRegistryStore.getState().patchAccountCounts(snapshot.counts);
        mirrorBackendUnreadCounts();
    })().finally(() => {
        countsRefreshPromise = null;
    });
    return countsRefreshPromise;
}

/** 是否有账号正在温备同步（决定下一轮轮询间隔）。 */
function hasSyncingAccount(): boolean {
    const { accounts } = useAccountRegistryStore.getState();
    return accounts.some((account) => account.syncStatus === 'syncing');
}

/**
 * 自适应调度下一轮轮询：有账号 syncing 时用 15 秒短间隔，
 * 否则回到 5 分钟常规间隔。
 */
function scheduleSyncStatusPoll(): void {
    const intervalMs = hasSyncingAccount()
        ? SYNC_STATUS_ACTIVE_POLL_INTERVAL_MS
        : SYNC_STATUS_POLL_INTERVAL_MS;
    syncStatusPollTimer = globalThis.setTimeout(() => {
        syncStatusPollTimer = null;
        void refreshAccountSyncStates().finally(() => {
            // 刷新结束后按最新同步状态决定下一轮间隔；
            // 订阅者全部退出、或已有新调度（退订后重订阅）则不再续期。
            if (syncStatusPollSubscribers > 0 && syncStatusPollTimer === null) {
                scheduleSyncStatusPoll();
            }
        });
    }, intervalMs);
}

/**
 * 订阅温备同步状态轮询（引用计数，多个账号区组件共用同一个定时器）。
 *
 * 轮询间隔自适应：任一账号 `syncStatus === 'syncing'` 时 15 秒一次，
 * 无 syncing 时回到 5 分钟。返回取消函数；最后一个订阅者退出时停表。
 */
export function startAccountSyncStatusWatch(): () => void {
    syncStatusPollSubscribers += 1;
    if (syncStatusPollTimer === null) {
        scheduleSyncStatusPoll();
    }
    return () => {
        syncStatusPollSubscribers = Math.max(0, syncStatusPollSubscribers - 1);
        if (syncStatusPollSubscribers === 0 && syncStatusPollTimer !== null) {
            globalThis.clearTimeout(syncStatusPollTimer);
            syncStatusPollTimer = null;
        }
    };
}

/**
 * 「从列表移除」的实际动作（确认已在调用方完成）。
 *
 * 顺序（用户定案）：
 * 1. 先下线：把「在线」开关（configs `accountRealtime_<userId>`）写 false，
 *    停掉第二实时通道并让温备 worker 跳过该账号 —— 无论当前是否在线都显式写
 *    一次（幂等），避免隐藏后后台还在为它拉数据；
 * 2. 再删凭据：`app__vrchat_auth_saved_credential_delete`（Rust 侧删除整条
 *    saved credential，含登录参数与 cookies），**必须在隐藏之前**完成；
 * 3. 最后写移除名单（配置 `removedAccounts`）并重载注册表 —— 账号区 / 聚合卡 /
 *    合流好友 / Feed / presence 全部按名单过滤，聚焦在该账号时自动回合流。
 *
 * 数据库里的历史数据表一律不动：重新添加同一账号即可无缝恢复。
 *
 * 删凭据失败时中止（不写移除名单）：凭据还在却把账号藏起来会让人无从清理，
 * 此时只弹错误 toast。
 */
async function removeAccountFromListNow(userId: string): Promise<boolean> {
    try {
        await writeAccountRealtimeEnabled(userId, false);
        useAccountRealtimeStore.getState().setEnabled(userId, false);
    } catch (error) {
        // 下线失败不阻断移除：账号本来可能是离线的，隐藏与删凭据照常进行。
        console.warn(
            'Failed to take the account offline before removal:',
            error
        );
    }

    try {
        await deleteSavedAuthSnapshot(userId);
    } catch (error) {
        console.warn('Failed to delete the saved credential:', error);
        toast.add({
            type: 'error',
            title: i18n.t('accounts.remove_failed')
        });
        return false;
    }

    try {
        await markAccountRemoved(userId);
    } catch (error) {
        console.warn('Failed to persist the removed account list:', error);
        toast.add({
            type: 'error',
            title: i18n.t('accounts.remove_failed')
        });
        return false;
    }

    // 重载注册表：过滤已移除账号 + 聚焦账号消失时回合流 + 重算好友归属索引。
    try {
        await reloadAccountRegistry();
    } catch (error) {
        console.warn(
            'Failed to reload the account registry after removal:',
            error
        );
    }
    // 同步态与 presence 立即对齐（不必等下一轮轮询）。
    try {
        await refreshAccountSyncStates();
    } catch (error) {
        console.warn('Failed to refresh the account sync states:', error);
    }
    try {
        await refreshAccountPresences();
    } catch (error) {
        console.warn('Failed to refresh the account presences:', error);
    }
    return true;
}

/**
 * 「从列表移除…」：确认对话框 → 下线 → 删凭据 → 隐藏。
 *
 * 返回是否真的移除了（用户取消或删凭据失败时为 false）。
 * `displayName` 只用于确认框文案，缺失时回落 userId。
 */
export async function removeAccountFromList(
    userId: string,
    displayName?: string
): Promise<boolean> {
    const normalized = normalizeUserId(userId);
    if (!normalized) {
        return false;
    }
    const name = normalizeUserId(displayName) || normalized;
    const result = await useModalStore.getState().confirm({
        title: i18n.t('accounts.remove_confirm.title', { name }),
        description: i18n.t('accounts.remove_confirm.description'),
        confirmText: i18n.t('accounts.remove_confirm.confirm'),
        cancelText: i18n.t('common.actions.cancel'),
        destructive: true
    });
    if (!result.ok) {
        return false;
    }
    return removeAccountFromListNow(normalized);
}
