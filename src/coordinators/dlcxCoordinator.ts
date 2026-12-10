// DLCX 云端监察分发/聚合协调器 (移植自旧版 dlcxCoordinator.js):
// 订阅 dlcxWatch 的过滤后 beacon 流, 实现
// - D3 关注提醒: 2.5s 窗口按 location 聚合同房名单, toast 推送
// - D6 黑名单告警: 命中 VRChat block 名单的目标时弹独立样式的 warning toast
//
// REST 调用纪律: 仅对过滤命中的事件使用 getInstanceRoster, 且同 location 30s 内
// 只调一次; 任何路径都不允许对每条未过滤事件发起 REST 请求 (先过滤后渲染, 次序不可反)。
//
// 启动只做接线 (过滤谓词 / 分发回调 / 设置与授权态订阅), 不主动建流 ——
// watch store 的 start() 由设置页 / 底栏触发, 未配 key 时保持 notConfigured。

import { userFactKey } from '@/domain/users/userFacts';
import gameLogRepository from '@/repositories/gameLogRepository';
import vrchatModerationRepository from '@/repositories/vrchatModerationRepository';
import { getInstanceRoster } from '@/services/dlcxApiService';
import {
    isDesiredRunning,
    onBeacon,
    resetAuthFailureState,
    restart,
    setBeaconFilter,
    stop
} from '@/services/dlcxWatch';
import {
    BeaconWindowAggregator,
    PresenceToastDeduper,
    classifyBeacon,
    type DlcxBeacon
} from '@/services/dlcxWatchCore';
import i18n from '@/services/i18nService';
import { subscribeModerationSyncChanges } from '@/services/moderationSyncService';
import { toast } from '@/services/toastService';
import { parseLocation } from '@/shared/utils/location';
import {
    useDLCXSettingsStore,
    type DLCXSettingsStoreState
} from '@/state/dlcxSettingsStore';
import { useDLCXWatchlistStore } from '@/state/dlcxWatchlistStore';
import { useDlcxWatchStore } from '@/state/dlcxWatchStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useUserFactsStore } from '@/state/userFactsStore';

const WINDOW_MS = 2500;
const ROSTER_TTL_MS = 30 * 1000;
const SAME_LOCATION_TTL_MS = 10 * 60 * 1000;
const BLOCK_TOAST_DURATION_MS = 12000;
const CO_ROOM_MAX_NAMES = 3;
const BLOCK_ROSTER_MAX_NAMES = 5;
const NAME_CACHE_TTL_MS = 5 * 60 * 1000;
// 黑名单缓存保鲜期: 过滤热路径只读内存集合, 过期后异步重取 (不等结果)。
const BLOCK_SET_TTL_MS = 60 * 1000;
// 各内存缓存 FIFO 上限, 防长期运行内存增长
const CACHE_MAX_ENTRIES = 300;

/**
 * 设置读取按可选字段处理: 开关键缺失时默认 true, 不依赖 store 的字段是否已落地。
 */
type DlcxWatchSettings = Partial<DLCXSettingsStoreState> & {
    enableWatchPush?: boolean;
    enableBlockAlerts?: boolean;
};

/** userId -> 本地解析缓存 */
const nameCache = new Map<string, { name: string; fetchedAt: number }>();
/** worldId -> 世界名缓存 */
const worldNameCache = new Map<string, string>();
/** location -> 在场名单缓存 */
const rosterCache = new Map<
    string,
    { fetchedAt: number; nameById: Map<string, string> }
>();
/** location -> 在飞 roster 请求 */
const rosterPending = new Map<string, Promise<Map<string, string> | null>>();

let blockedUserIds = new Set<string>();
/** 黑名单行自带的展示名 (本地库), 命中时可省一次 roster 请求。 */
let blockedDisplayNames = new Map<string, string>();
let blockSetFetchedAt = 0;
let blockSetPending: Promise<void> | null = null;
let watchlistRef: unknown = null;
let watchUserIds = new Set<string>();

let initialized = false;
let aggregator: BeaconWindowAggregator<DlcxBeacon> | null = null;
let toastDeduper: PresenceToastDeduper | null = null;
let licenseAlertShown = false;
let unsubscribers: Array<() => void> = [];

/**
 * FIFO 上限写入: 超限时淘汰最早写入的键。
 */
function cacheSetBounded<V>(map: Map<string, V>, key: string, value: V): void {
    if (!map.has(key) && map.size >= CACHE_MAX_ENTRIES) {
        const oldest = map.keys().next().value;
        if (typeof oldest === 'string') {
            map.delete(oldest);
        }
    }
    map.set(key, value);
}

/**
 * 包装异步处理器: 顶层兜底 catch, 防 unhandled rejection。
 */
function safeAsyncHandler<A extends unknown[]>(
    handler: (...args: A) => Promise<void>
): (...args: A) => void {
    return (...args: A) => {
        try {
            void Promise.resolve()
                .then(() => handler(...args))
                .catch((error: unknown) => {
                    console.error('[dlcx] async handler failed:', error);
                });
        } catch (error) {
            console.error('[dlcx] async handler failed:', error);
        }
    };
}

function normalizeUserId(value: unknown): string {
    return String(value ?? '')
        .trim()
        .toLowerCase();
}

function readSettings(): DlcxWatchSettings {
    return useDLCXSettingsStore.getState() as DlcxWatchSettings;
}

/** 关注提醒开关: 键缺失时默认开启。 */
function isWatchPushEnabled(
    state: DlcxWatchSettings = readSettings()
): boolean {
    return state?.enableWatchPush !== false;
}

/** 黑名单告警开关: 键缺失时默认开启。 */
function isBlockAlertsEnabled(
    state: DlcxWatchSettings = readSettings()
): boolean {
    return state?.enableBlockAlerts !== false;
}

/**
 * 关注名单集合 (云端名单 store, 按 watchlist 引用缓存, 热路径不再每条 new Set)。
 */
function getWatchUserIdSet(): ReadonlySet<string> {
    const list = useDLCXWatchlistStore.getState().watchlist;
    if (list === watchlistRef) {
        return watchUserIds;
    }
    watchlistRef = list;
    const ids = new Set<string>();
    if (Array.isArray(list)) {
        for (const entry of list) {
            const id = normalizeUserId(entry);
            if (id) {
                ids.add(id);
            }
        }
    }
    watchUserIds = ids;
    return watchUserIds;
}

function currentUserId(): string {
    return String(useRuntimeStore.getState().auth.currentUserId || '').trim();
}

/**
 * 重取 VRChat 屏蔽名单 (本地库, 无网络)。
 * 失败时保留旧缓存, 不影响过滤热路径。
 */
async function refreshBlockedUserIds(): Promise<void> {
    const ownerUserId = currentUserId();
    if (!ownerUserId) {
        blockedUserIds = new Set();
        blockedDisplayNames = new Map();
        blockSetFetchedAt = Date.now();
        return;
    }
    try {
        const rows =
            await vrchatModerationRepository.getAllLocalModerations(
                ownerUserId
            );
        const ids = new Set<string>();
        const names = new Map<string, string>();
        for (const row of rows) {
            const id = normalizeUserId(row?.userId);
            if (!id || row?.block !== true) {
                continue;
            }
            ids.add(id);
            const displayName = String(row.displayName || '').trim();
            if (displayName) {
                names.set(id, displayName);
            }
        }
        blockedUserIds = ids;
        blockedDisplayNames = names;
        blockSetFetchedAt = Date.now();
    } catch (error) {
        console.warn('[dlcx] failed to refresh blocked users:', error);
        // 保留旧缓存, 下次调用再试
        blockSetFetchedAt = 0;
    }
}

function ensureBlockSetFresh(): void {
    if (blockSetPending || Date.now() - blockSetFetchedAt < BLOCK_SET_TTL_MS) {
        return;
    }
    blockSetPending = refreshBlockedUserIds().finally(() => {
        blockSetPending = null;
    });
}

/**
 * 黑名单集合 (登录后本地库才有数据, 加载前视为空集)。
 */
function getBlockedUserIdSet(): ReadonlySet<string> {
    ensureBlockSetFresh();
    return blockedUserIds;
}

/**
 * Location 的在场名单 (userId -> display_name), 30s 缓存 + 在飞去重。
 * 失败返回 null, 调用方自行兜底。
 */
function getRoster(location: string): Promise<Map<string, string> | null> {
    const cached = rosterCache.get(location);
    if (cached && Date.now() - cached.fetchedAt < ROSTER_TTL_MS) {
        return Promise.resolve(cached.nameById);
    }
    let pending = rosterPending.get(location);
    if (!pending) {
        pending = getInstanceRoster(location)
            .then((json) => {
                const nameById = new Map<string, string>();
                for (const row of json?.results || []) {
                    if (row?.user_id) {
                        nameById.set(row.user_id, row.display_name || '');
                    }
                }
                cacheSetBounded(rosterCache, location, {
                    fetchedAt: Date.now(),
                    nameById
                });
                return nameById;
            })
            .catch(() => null)
            .finally(() => {
                rosterPending.delete(location);
            });
        rosterPending.set(location, pending);
    }
    return pending;
}

function readKnownDisplayName(userId: string): string {
    const runtime = useRuntimeStore.getState();
    const endpoint = runtime.auth.currentUserEndpoint;
    const fact =
        useUserFactsStore.getState().usersByKey[userFactKey(endpoint, userId)];
    const factName = String(fact?.displayName || '').trim();
    if (factName) {
        return factName;
    }
    const friend = useFriendRosterStore.getState().friendsById[userId];
    const friendName = String(friend?.displayName || '').trim();
    if (friendName) {
        return friendName;
    }
    return blockedDisplayNames.get(userId) || '';
}

/**
 * 显示名解析顺序: 内存档案 / 好友名册 → 本地日志库 → 云端 roster → 空串
 * (调用方截短 user_id)。全程先本地后云端, 云端只在过滤命中后才会被触达。
 */
async function resolveDisplayName(
    userId: string,
    location: string
): Promise<string> {
    if (!userId) {
        return '';
    }
    const known = readKnownDisplayName(userId);
    if (known) {
        return known;
    }
    const cached = nameCache.get(userId);
    if (cached && Date.now() - cached.fetchedAt < NAME_CACHE_TTL_MS) {
        return cached.name;
    }
    let name = '';
    try {
        const rows = await gameLogRepository.getAllUserStats({
            userIds: [userId]
        });
        name = String(rows?.[0]?.displayName || '').trim();
    } catch {
        name = '';
    }
    if (!name) {
        const roster = await getRoster(location);
        name = roster?.get(userId) || '';
    }
    cacheSetBounded(nameCache, userId, { name, fetchedAt: Date.now() });
    return name;
}

function shortenWorldId(worldId: string): string {
    const id = String(worldId || '');
    return id.length <= 10 ? id : `${id.slice(0, 10)}…`;
}

/**
 * 世界名: 本地映射缓存 → 本地日志库 → world_id 截短兜底。
 */
async function resolveWorldName(
    worldId: unknown,
    location: string
): Promise<string> {
    const id =
        String(worldId || '').trim() || parseLocation(location).worldId || '';
    if (!id) {
        return shortenWorldId(location);
    }
    const cached = worldNameCache.get(id);
    if (typeof cached === 'string') {
        return cached;
    }
    let name = '';
    try {
        name = (await gameLogRepository.getWorldNameByWorldId(id)) || '';
    } catch {
        name = '';
    }
    const display = name || shortenWorldId(id);
    cacheSetBounded(worldNameCache, id, display);
    return display;
}

/**
 * User_id 截短兜底显示。
 */
function fallbackDisplayName(userId: string): string {
    const id = String(userId || '');
    return id.length <= 12 ? id : `${id.slice(0, 12)}…`;
}

/**
 * 同房名单文案: ≤3 人列出全部, 超出取前 3 + "等 N 人" (文案走 i18n, 分隔符由语言文案决定)。
 * 名单本体用 ", " 连接 (多语通用), 具体措辞在 view.dlcx.push.watch_with* 键内。
 */
function formatCoRoomNames(
    names: string[],
    t: (key: string, named?: Record<string, unknown>) => string
): string {
    if (names.length <= CO_ROOM_MAX_NAMES) {
        return t('view.dlcx.push.watch_with', { names: names.join(', ') });
    }
    return t('view.dlcx.push.watch_with_more', {
        names: names.slice(0, CO_ROOM_MAX_NAMES).join(', '),
        count: names.length
    });
}

function translate(key: string, named?: Record<string, unknown>): string {
    return named ? i18n.t(key, named) : i18n.t(key);
}

function beaconUserId(beacon: DlcxBeacon): string {
    return normalizeUserId(beacon.user_id);
}

function beaconLocation(beacon: DlcxBeacon): string {
    return String(beacon.location || '');
}

/**
 * D3 窗口关闭: 同 location 的命中事件聚合为一条 toast。
 */
async function handleWatchFlush(
    location: string,
    beacons: DlcxBeacon[]
): Promise<void> {
    const t = translate;
    // 同 user_id + location 10 分钟去重
    const unique = beacons.filter((beacon) =>
        toastDeduper?.shouldNotify(beaconUserId(beacon), location)
    );
    if (!unique.length) {
        return;
    }
    const main = unique[0];
    const worldName = await resolveWorldName(main.world_id, location);
    let mainName = await resolveDisplayName(beaconUserId(main), location);
    if (!mainName) {
        mainName = fallbackDisplayName(beaconUserId(main));
    }
    const title = t('view.dlcx.push.watch_title', {
        name: mainName,
        world: worldName
    });

    // 同房其他命中事件 (副行)
    const otherIds = [
        ...new Set(unique.slice(1).map((beacon) => beaconUserId(beacon)))
    ];
    let description = '';
    if (otherIds.length) {
        const names: string[] = [];
        for (const userId of otherIds) {
            let name = await resolveDisplayName(userId, location);
            if (!name) {
                name = fallbackDisplayName(userId);
            }
            names.push(name);
        }
        description = formatCoRoomNames(names, t);
    }
    if (description) {
        toast.add({ type: 'info', title, description });
    } else {
        toast.add({ type: 'info', title });
    }
}

/**
 * D6 黑名单告警: 独立样式 (warning + 更长 timeout), 副行带在场名单前 5 人。
 */
async function handleBlockBeacon(beacon: DlcxBeacon): Promise<void> {
    const t = translate;
    const userId = beaconUserId(beacon);
    const location = beaconLocation(beacon);
    if (!toastDeduper?.shouldNotify(userId, location)) {
        return;
    }
    const worldName = await resolveWorldName(beacon.world_id, location);
    let name = await resolveDisplayName(userId, location);
    if (!name) {
        name = fallbackDisplayName(userId);
    }
    const title = t('view.dlcx.push.block_title', { name });
    const description = t('view.dlcx.push.block_world', { world: worldName });

    const roster = await getRoster(location);
    if (roster && roster.size) {
        const names: string[] = [];
        for (const [rosterUserId, displayName] of roster) {
            if (normalizeUserId(rosterUserId) === userId) {
                continue;
            }
            names.push(displayName || fallbackDisplayName(rosterUserId));
            if (names.length >= BLOCK_ROSTER_MAX_NAMES) {
                break;
            }
        }
        if (names.length) {
            // toast description 不渲染 \n, 多行信息用 ' · ' 单行连接
            const rosterLine = t('view.dlcx.push.block_roster', {
                names: names.join(', ')
            });
            toast.add({
                type: 'warning',
                title,
                description: `${description} · ${rosterLine}`,
                timeout: BLOCK_TOAST_DURATION_MS
            });
            return;
        }
    }
    toast.add({
        type: 'warning',
        title,
        description,
        timeout: BLOCK_TOAST_DURATION_MS
    });
}

/**
 * 过滤命中后的分发入口: 命中分类决定进入 D3 窗口 / D6 告警。
 */
function dispatchBeacon(beacon: DlcxBeacon): void {
    const userId = beaconUserId(beacon);
    const kind = classifyBeacon({
        userId,
        watchSet: getWatchUserIdSet(),
        blockSet: getBlockedUserIdSet(),
        enableWatchPush: isWatchPushEnabled(),
        enableBlockAlerts: isBlockAlertsEnabled()
    });
    if (!kind) {
        return;
    }
    if (kind === 'both') {
        // block 优先: 同命中两名单时只发 D6 告警, 不再聚合 D3, 避免双通道互相抑制/重复提醒
        safeAsyncHandler(handleBlockBeacon)(beacon);
        return;
    }
    if (kind === 'watch') {
        aggregator?.add(beacon);
        return;
    }
    safeAsyncHandler(handleBlockBeacon)(beacon);
}

/**
 * 依据设置开关同步 SSE 连接: 关注提醒与黑名单提醒全关或未配置 license 时停流。
 * 只在用户已经启动过订阅时生效 —— 开机与开关恢复都不主动建流。
 */
function syncWatchConnection(): void {
    const license = String(readSettings().licenseKey || '').trim();
    const enabled = isWatchPushEnabled() || isBlockAlertsEnabled();
    if (!license || !enabled) {
        licenseAlertShown = false;
        if (isDesiredRunning()) {
            stop();
        }
    }
}

function showLicenseAlert(state: 'invalid' | 'expired'): void {
    if (licenseAlertShown) {
        return;
    }
    licenseAlertShown = true;
    toast.add({
        type: 'error',
        title: i18n.t(
            state === 'invalid'
                ? 'view.dlcx.push.license_invalid'
                : 'view.dlcx.push.license_expired'
        )
    });
}

function subscribeSettings(): void {
    unsubscribers.push(
        useDLCXSettingsStore.subscribe((state, previous) => {
            const settings = state as DlcxWatchSettings;
            const previousSettings = previous as DlcxWatchSettings;
            const license = String(settings.licenseKey ?? '');
            const previousLicense = String(previousSettings.licenseKey ?? '');
            if (license !== previousLicense) {
                // 换新 key: 重置永久停止态与去重缓存, 已在订阅时重连
                resetAuthFailureState();
                licenseAlertShown = false;
                if (isDesiredRunning()) {
                    restart();
                }
                return;
            }
            const apiBase = String(settings.apiBase ?? '');
            const previousApiBase = String(previousSettings.apiBase ?? '');
            if (apiBase !== previousApiBase) {
                if (isDesiredRunning()) {
                    restart();
                }
                return;
            }
            if (
                isWatchPushEnabled(settings) !==
                    isWatchPushEnabled(previousSettings) ||
                isBlockAlertsEnabled(settings) !==
                    isBlockAlertsEnabled(previousSettings)
            ) {
                syncWatchConnection();
            }
            if (
                settings.licenseStatus !== previousSettings.licenseStatus &&
                (settings.licenseStatus === 'ok' ||
                    settings.licenseStatus === 'unknown')
            ) {
                licenseAlertShown = false;
            }
        })
    );
}

function subscribeWatchState(): void {
    unsubscribers.push(
        useDlcxWatchStore.subscribe((state, previous) => {
            if (state.connectionState === previous.connectionState) {
                return;
            }
            // 401/403 永久停止: 同步全局 license 状态 + 一次性 toast
            if (
                state.connectionState === 'invalid' ||
                state.connectionState === 'expired'
            ) {
                useDLCXSettingsStore
                    .getState()
                    .setLicenseStatus(state.connectionState);
                showLicenseAlert(state.connectionState);
            }
        })
    );
}

function subscribeBlockList(): void {
    unsubscribers.push(
        subscribeModerationSyncChanges(() => {
            blockSetFetchedAt = 0;
            ensureBlockSetFresh();
        })
    );
    unsubscribers.push(
        useRuntimeStore.subscribe((state, previous) => {
            if (state.auth.currentUserId !== previous.auth.currentUserId) {
                blockSetFetchedAt = 0;
                ensureBlockSetFresh();
            }
        })
    );
}

/**
 * 初始化协调器 (AppBootstrap 调用一次, 幂等)。
 * 只接线不建流: 订阅由设置页 / 底栏通过 dlcxWatchStore.start() 触发。
 */
export function initDLCXCoordinator(): void {
    if (initialized) {
        return;
    }
    initialized = true;

    toastDeduper = new PresenceToastDeduper(SAME_LOCATION_TTL_MS);
    aggregator = new BeaconWindowAggregator<DlcxBeacon>({
        windowMs: WINDOW_MS,
        onFlush: safeAsyncHandler(handleWatchFlush)
    });

    setBeaconFilter((userId) => {
        const normalized = normalizeUserId(userId);
        return (
            classifyBeacon({
                userId: normalized,
                watchSet: getWatchUserIdSet(),
                blockSet: getBlockedUserIdSet(),
                enableWatchPush: isWatchPushEnabled(),
                enableBlockAlerts: isBlockAlertsEnabled()
            }) !== null
        );
    });
    onBeacon(dispatchBeacon);

    subscribeSettings();
    subscribeWatchState();
    subscribeBlockList();

    // 云端关注名单 / 黑名单只读本地配置与本地库, 启动时各拉一次即可;
    // 名单未就绪时过滤谓词按空集处理, 不会误报。
    void useDLCXWatchlistStore
        .getState()
        .ensureLoaded()
        .catch((error: unknown) => {
            console.warn('[dlcx] failed to load the cloud watchlist:', error);
        });
    blockSetFetchedAt = 0;
    ensureBlockSetFresh();
}

/**
 * 重置模块级单例状态 (仅测试用: 每个用例需要独立的 store 与协调器状态)。
 */
export function resetDLCXCoordinatorForTests(): void {
    for (const unsubscribe of unsubscribers) {
        unsubscribe();
    }
    unsubscribers = [];
    aggregator?.reset();
    aggregator = null;
    toastDeduper?.clear();
    toastDeduper = null;
    nameCache.clear();
    worldNameCache.clear();
    rosterCache.clear();
    rosterPending.clear();
    blockedUserIds = new Set();
    blockedDisplayNames = new Map();
    blockSetFetchedAt = 0;
    blockSetPending = null;
    watchlistRef = null;
    watchUserIds = new Set();
    initialized = false;
    licenseAlertShown = false;
    setBeaconFilter(null);
    onBeacon(null);
    stop();
}
