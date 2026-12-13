import {
    isAccountSyncStatus,
    resolveAccountIdentities,
    resolveWarmSessionState,
    sanitizeAccountIdentityMap,
    sanitizeAccountOrder,
    type AccountIdentity,
    type AccountRecord
} from '@/shared/accounts/identity';
import { safeJsonParse } from '@/shared/utils/json';
import { useRuntimeStore } from '@/state/runtimeStore';

import {
    commands,
    type AccountFriendRoster,
    type AccountOverview,
    type AccountPresence,
    type AccountSyncStatus,
    type ConfigReadEntry,
    type SavedAuthSnapshot
} from '../bindings';
import {
    resolveMobileAccountScopeMode,
    type MobileAccountRosterSlice
} from '../components/accounts/mobileAccountScopeModel';
import {
    buildMobileRosterSlice,
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import {
    normalizeMobileAccountSyncMode,
    type MobileAccountSyncMode
} from '../state/mobileAccountSyncMode';
import { loadMobileAccountScopePreviewMock } from './mobileAccountScopePreviewFlag';
import {
    describeMobileCommandError,
    isMobileHostAvailable
} from './mobileHost';
import { invalidateMobileAccountScopeMirrors } from './mobileRuntimeBridge';

/**
 * 移动端账号范围（聚合 / 聚焦）控制器。
 *
 * 命令（全部在移动命令面里）：
 * - `app__account_overview_list`：每个已保存账号的数据量摘要 + 温备同步状态；
 * - `app__account_presence_list`：每个账号的实时在场（聚合卡 / 切换器状态点）；
 * - `app__account_friend_rosters`：各账号的落库好友名册（合流 / 聚焦副号的行）；
 * - `app__account_multi_account_settings_get`：多账号总开关；
 * - `app__account_realtime_settings_get`：单账号实时通道开关（决定行是否降级离线）；
 * - `app__runtime_session_state`：谁在提供内部会话（活跃账号）；
 * - `app__vrchat_auth_saved_snapshot_get`：账号显示名 / 头像；
 * - `app__config_list_values`：`accountIdentity` / `accountOrder`（与桌面同一份
 *   身份槽位与顺序，手机端不自己排账号）。
 *
 * 范围切换是**会话内**的：聚焦不落库，冷启动回到默认（活跃账号）。
 * 切换时作废列表页镜像（见 `invalidateMobileAccountScopeMirrors`），
 * 避免「聚焦 A 却显示 B 的数据」。
 */

const ACCOUNT_IDENTITY_CONFIG_KEY = 'accountIdentity';
const ACCOUNT_ORDER_CONFIG_KEY = 'accountOrder';

/** 在场轮询间隔：后端通道快照无推送事件，30 秒拉一次足够新鲜。 */
const PRESENCE_POLL_INTERVAL_MS = 30_000;

let hydratePromise: Promise<void> | null = null;
let presenceTimer: ReturnType<typeof setInterval> | null = null;
let watchSubscribers = 0;

function normalizeUserId(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

function normalizeCount(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function normalizeSyncStatus(value: unknown): AccountSyncStatus | null {
    return isAccountSyncStatus(value) ? value : null;
}

function currentSessionUserId(): string {
    const auth = useRuntimeStore.getState().auth;
    return normalizeUserId(auth.currentUserId || auth.currentUserSnapshot?.id);
}

function readConfigValue(
    entries: readonly ConfigReadEntry[],
    key: string
): unknown {
    const entry = entries.find((candidate) => candidate?.key === key);
    return entry ? safeJsonParse(entry.value) : null;
}

function buildAccountRecords({
    overviews,
    saved
}: {
    overviews: readonly AccountOverview[];
    saved: SavedAuthSnapshot | null;
}): AccountRecord[] {
    const savedById = new Map(
        (saved?.savedCredentialsList ?? []).map((credential) => [
            normalizeUserId(credential?.user?.id),
            credential.user
        ])
    );
    const overviewById = new Map<string, AccountOverview>();
    for (const overview of overviews) {
        const userId = normalizeUserId(overview?.ownerUserId);
        if (userId) {
            overviewById.set(userId, overview);
        }
    }
    // 账号集合 = overview ∪ 已存凭据：overview 读取失败时仍能列出账号
    // （桌面注册表同样会降级到「已存凭据 + 当前会话」）。
    const userIds = [
        ...new Set([...overviewById.keys(), ...savedById.keys()])
    ].filter(Boolean);

    return userIds.map((userId) => {
        const overview = overviewById.get(userId);
        const user = savedById.get(userId);
        const syncStatus =
            normalizeSyncStatus(overview?.syncStatus) ?? undefined;
        return {
            userId,
            displayName:
                normalizeUserId(user?.displayName) ||
                normalizeUserId(user?.username) ||
                userId,
            username: normalizeUserId(user?.username),
            avatarUrl: normalizeUserId(user?.iconUrl) || null,
            session: resolveWarmSessionState(syncStatus),
            friendCount: normalizeCount(overview?.friendCount),
            feedCount: normalizeCount(overview?.feedCount),
            unreadNotificationCount: normalizeCount(
                overview?.unreadNotificationCount
            ),
            lastSyncedAt: overview?.lastSyncedAt ?? null,
            syncStatus
        };
    });
}

function presenceIndex(
    presences: readonly AccountPresence[]
): Record<
    string,
    Pick<
        MobileScopeAccount,
        'presenceState' | 'presenceStatusDescription' | 'presenceLocation'
    >
> {
    const index: Record<
        string,
        Pick<
            MobileScopeAccount,
            'presenceState' | 'presenceStatusDescription' | 'presenceLocation'
        >
    > = {};
    for (const presence of presences) {
        const userId = normalizeUserId(presence?.ownerUserId);
        if (!userId) {
            continue;
        }
        index[userId] = {
            presenceState: presence.state ?? 'offline',
            presenceStatusDescription: String(
                presence.statusDescription ?? ''
            ).trim(),
            presenceLocation: String(presence.location ?? '').trim()
        };
    }
    return index;
}

function rostersByOwner(
    rosters: readonly AccountFriendRoster[]
): Record<string, MobileAccountRosterSlice> {
    const index: Record<string, MobileAccountRosterSlice> = {};
    for (const roster of rosters) {
        const ownerUserId = normalizeUserId(roster?.ownerUserId);
        if (!ownerUserId) {
            continue;
        }
        index[ownerUserId] = buildMobileRosterSlice(
            roster.friendUserIds ?? [],
            roster.friends ?? []
        );
    }
    return index;
}

async function readSyncModes(
    userIds: readonly string[]
): Promise<Record<string, MobileAccountSyncMode | null>> {
    const entries = await Promise.all(
        userIds.map(
            async (userId): Promise<[string, MobileAccountSyncMode | null]> => {
                try {
                    const mode =
                        await commands.appMobileAccountSyncModeGet(userId);
                    return [userId, normalizeMobileAccountSyncMode(mode)];
                } catch (error) {
                    console.debug(
                        '[mobile-accounts] read account sync mode failed:',
                        error
                    );
                    // 读失败 = 未知：不按「显式停用」处理，也不当作在线。
                    return [userId, null];
                }
            }
        )
    );
    return Object.fromEntries(entries);
}

/**
 * 幂等水合账号范围镜像（首帧 / 会话变化 / 抽屉打开时调用）。
 *
 * 没有宿主（本地浏览器预览）时落到空账号的单账号形态，不把页面打成错误态。
 */
export function hydrateMobileAccountScope(): Promise<void> {
    if (hydratePromise) {
        return hydratePromise;
    }
    hydratePromise = runHydrate().finally(() => {
        hydratePromise = null;
    });
    return hydratePromise;
}

async function runHydrate(): Promise<void> {
    const store = useMobileAccountScopeStore.getState();
    if (await loadMobileAccountScopePreviewMock()) {
        // 本地视觉自检：假数据已经就位，不碰后端。
        return;
    }
    if (!isMobileHostAvailable()) {
        store.setSnapshot({
            multiAccountEnabled: true,
            accounts: [],
            order: [],
            identitiesById: {},
            rostersByOwner: {}
        });
        return;
    }
    store.setLoading();
    try {
        const [
            overviews,
            multiAccount,
            saved,
            presences,
            rosters,
            sessionState,
            configs
        ] = await Promise.all([
            commands
                .appAccountOverviewList()
                .catch(() => [] as AccountOverview[]),
            commands
                .appAccountMultiAccountSettingsGet()
                .catch(() => ({ enabled: true })),
            commands.appVrchatAuthSavedSnapshotGet().catch(() => null),
            commands
                .appAccountPresenceList()
                .catch(() => [] as AccountPresence[]),
            commands
                .appAccountFriendRosters()
                .catch(() => [] as AccountFriendRoster[]),
            commands.appRuntimeSessionState().catch(() => null),
            commands.appConfigListValues().catch(() => [] as ConfigReadEntry[])
        ]);

        const records = buildAccountRecords({ overviews, saved });
        const persistedOrder = sanitizeAccountOrder(
            readConfigValue(configs, ACCOUNT_ORDER_CONFIG_KEY)
        );
        const persistedIdentity = sanitizeAccountIdentityMap(
            readConfigValue(configs, ACCOUNT_IDENTITY_CONFIG_KEY)
        );
        const resolved = resolveAccountIdentities({
            records,
            order: persistedOrder,
            persisted: persistedIdentity
        });
        const identitiesById: Record<string, AccountIdentity> = {};
        for (const identity of resolved.identities) {
            identitiesById[identity.userId] = identity;
        }

        const presenceByUserId = presenceIndex(presences);
        const syncModes = await readSyncModes(resolved.order);
        const sessionUserId = currentSessionUserId();
        const activeAccountUserId =
            normalizeUserId(sessionState?.activeAccountUserId) || sessionUserId;
        const recordById = new Map(
            records.map((record) => [record.userId, record])
        );

        const accounts: MobileScopeAccount[] = resolved.order
            .map((userId) => recordById.get(userId))
            .filter((record): record is AccountRecord => Boolean(record))
            .map((record) => ({
                userId: record.userId,
                displayName: record.displayName,
                username: record.username,
                iconUrl: record.avatarUrl ?? '',
                isCurrent: record.userId === activeAccountUserId,
                presenceState:
                    presenceByUserId[record.userId]?.presenceState ?? 'offline',
                presenceStatusDescription:
                    presenceByUserId[record.userId]
                        ?.presenceStatusDescription ?? '',
                presenceLocation:
                    presenceByUserId[record.userId]?.presenceLocation ?? '',
                friendCount: record.friendCount,
                feedCount: record.feedCount,
                unreadNotificationCount: record.unreadNotificationCount,
                syncStatus: record.syncStatus ?? null,
                syncMode: syncModes[record.userId] ?? null
            }));

        store.setSnapshot({
            multiAccountEnabled: multiAccount?.enabled !== false,
            accounts,
            order: resolved.order,
            identitiesById,
            rostersByOwner: rostersByOwner(rosters)
        });

        // 聚焦账号不在账号列表里 / 多账号 UI 不可见：聚焦能力失效，回到合流。
        const next = useMobileAccountScopeStore.getState();
        if (
            next.focusedUserId &&
            !accounts.some((account) => account.userId === next.focusedUserId)
        ) {
            next.setFocusedUserId(null);
        }
    } catch (error) {
        useMobileAccountScopeStore
            .getState()
            .setError(describeMobileCommandError(error));
    }
}

/** 只刷一次在场（账号自己的状态点 / 聚合卡）。 */
export async function refreshMobileAccountPresence(): Promise<void> {
    if (!isMobileHostAvailable()) {
        return;
    }
    try {
        const presences = await commands.appAccountPresenceList();
        useMobileAccountScopeStore
            .getState()
            .setPresence(presenceIndex(presences));
    } catch (error) {
        console.debug('[mobile-accounts] presence refresh failed:', error);
    }
}

/** 命令式读当前范围三态（控制器 / 动作服务层用）。 */
export function readMobileAccountScopeMode() {
    const state = useMobileAccountScopeStore.getState();
    return resolveMobileAccountScopeMode({
        multiAccountEnabled: state.multiAccountEnabled,
        accountCount: state.accounts.length,
        focusedUserId: state.focusedUserId
    });
}

/**
 * 聚焦某个账号（`null` = 回到合流）。
 *
 * 多账号 UI 不可见（总开关关 / 账号数 < 2）时聚焦能力本身失效（桌面口径）：
 * 传入的账号被忽略，范围落回单账号。
 */
export function focusMobileAccountScope(userId: string | null): void {
    const state = useMobileAccountScopeStore.getState();
    const target = normalizeUserId(userId) || null;
    const mode = resolveMobileAccountScopeMode({
        multiAccountEnabled: state.multiAccountEnabled,
        accountCount: state.accounts.length,
        focusedUserId: target
    });
    const next = mode === 'single' ? null : target;
    if (next === state.focusedUserId) {
        return;
    }
    state.setFocusedUserId(next);
    // 换了视角：作废列表页镜像（动态 / 通知 / 搜索），不留旧账号的数据。
    invalidateMobileAccountScopeMirrors();
}

/** 回到合流视图。 */
export function restoreMobileMergedScope(): void {
    focusMobileAccountScope(null);
}

/** 登出 / 会话切换：清空账号范围镜像（聚焦是会话内的临时筛选）。 */
export function resetMobileAccountScope(): void {
    useMobileAccountScopeStore.getState().reset();
}

/**
 * 订阅在场轮询（引用计数；全部退订后停表）。
 * 返回取消函数。
 */
export function startMobileAccountScopeWatch(): () => void {
    watchSubscribers += 1;
    if (presenceTimer === null) {
        void refreshMobileAccountPresence();
        presenceTimer = setInterval(() => {
            void refreshMobileAccountPresence();
        }, PRESENCE_POLL_INTERVAL_MS);
    }
    let released = false;
    return () => {
        if (released) {
            return;
        }
        released = true;
        watchSubscribers = Math.max(0, watchSubscribers - 1);
        if (watchSubscribers === 0 && presenceTimer !== null) {
            clearInterval(presenceTimer);
            presenceTimer = null;
        }
    };
}
