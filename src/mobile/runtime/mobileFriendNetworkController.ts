import { unwrapVrchatResponse } from '@/repositories/vrchatRequest';
import { userImage } from '@/shared/utils/entityMedia';
import { isRecord } from '@/shared/utils/record';
import { useRuntimeStore } from '@/state/runtimeStore';

import { commands } from '../bindings';
import { readMobileAccountBoundOwner } from '../components/accounts/mobileAccountBoundOwner';
import type {
    MobileFriendNetworkAnalysisEntry,
    MobileFriendNetworkCloudRow
} from '../components/friendnetwork/friendNetworkModel';
import {
    MOBILE_DLCX_DEFAULT_API_BASE,
    useMobileDlcxStore
} from '../state/mobileDlcxStore';
import {
    MOBILE_FRIEND_NETWORK_PAGE_STEP,
    emptyMobileFriendNetworkCloud,
    useMobileFriendNetworkStore
} from '../state/mobileFriendNetworkStore';
import { loadMobileDlcxSettings } from './mobileDlcxController';
import {
    describeMobileCommandError,
    isMobileHostAvailable
} from './mobileHost';

/**
 * 好友网络页控制器：命令 + 副作用，事实仍然在后端。
 *
 * 桌面是 `src/features/charts/friend-network/`（引擎 + 池子 + 云端三块）。手机端
 * 按同一机制重写（`src/features/**` 不允许进移动入口），命令面用 `../bindings`：
 *
 * - 候选池：**只有实例房主信号**（用户定规砍掉「遇到过的玩家」—— 那是电脑端游戏日志
 *   派生数据，手机拿不到）。池子由页面从当前视角账号的名册现算，控制器只收 id 列表；
 * - 反查引擎（模块级单例，跨页面导航存活）：对池内每个目标查
 *   `app__user_mutual_friends_list_get`（= TA 是我哪些好友的好友），1 人/秒限速，
 *   后台自动推进直至覆盖全部，结果逐条落库（`app__friend_network_analysis_save`）；
 * - 持久化：读一次 `app__friend_network_analysis_get`（按取数账号），14 天保鲜期内
 *   不重复反查；403/404 记成 `unavailable` 且**不落库**（不把目标钉死成「没有」）；
 * - 云端预测：选中好友的云端同处关系（`/v1/connections/{friendId}`），开关 / 卡密
 *   不可用时零请求，隔离名单不可知时 fail-closed（不展示任何云端行）；
 * - 行档案：`app__vrchat_user_get`（按取数账号身份），失败静默，行回退 id。
 *
 * 宿主不可用（浏览器预览）落到 `host-unavailable` 空态；聚合态（页面已被外壳锁住）
 * 不发任何命令，绝不悄悄回退到当前会话账号。
 */

/** 持久化结果的保鲜期：14 天内不重复反查（桌面 `FRIEND_NETWORK_STALE_MS`）。 */
export const MOBILE_FRIEND_NETWORK_STALE_MS = 14 * 24 * 60 * 60 * 1000;

/** 反查限速：1 人/秒（桌面 `LOOKUP_DELAY_MS`）。 */
const LOOKUP_DELAY_MS = 1000;

/** 云端预测的条数上限（桌面 `CLOUD_MUTUAL_PREDICTION_LIMIT`）。 */
export const MOBILE_CLOUD_PREDICTION_LIMIT = 200;

const CLOUD_TTL_MS = 5 * 60 * 1000;
const ISOLATED_LIST_TTL_MS = 5 * 60 * 1000;
const PROFILE_TTL_MS = 60 * 1000;

/** 进行中的请求序号：迟到的结果直接丢弃。 */
let loadSeq = 0;
let cloudSeq = 0;

const results = new Map<string, MobileFriendNetworkAnalysisEntry>();
const queue: string[] = [];
const queuedIds = new Set<string>();
/** 本轮已经入队过的目标：名册漂移触发的补池只入队**新出现**的目标。 */
const attemptedIds = new Set<string>();
let persistedRows = new Map<
    string,
    { friendIds: string[]; lastFetchedAt: string; optedOut: boolean }
>();
let persistedFreshIds = new Set<string>();
let persistedLoadPromise: Promise<void> | null = null;
let persistenceUnavailable = false;
let engineOwnerUserId = '';
let loopRunning = false;
/** 每次重置 / 取消都换新令牌：旧循环醒来后立即退出，不再写入新状态。 */
let loopToken = 0;

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, ms);
    });
}

function text(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

/** 当前取数账号（与页面 hook 同一口径的命令式读取）。 */
function currentOwner() {
    return readMobileAccountBoundOwner();
}

/** 反查目标账号（= 结果归属账号）；聚合态 / 未登录为空串。 */
function resolveTargetOwnerUserId(): string {
    const owner = currentOwner();
    return owner.locked ? '' : owner.ownerUserId;
}

function isSessionActive(): boolean {
    return (
        Boolean(engineOwnerUserId) &&
        resolveTargetOwnerUserId() === engineOwnerUserId
    );
}

/** 目标玩家关闭了共同好友显示（403/404）：官方接口不可用，不是「没有共同好友」。 */
function isMutualsUnavailable(error: unknown): boolean {
    const message =
        error instanceof Error ? error.message : String(error ?? '');
    return /403|404/.test(message) || /unavailable/i.test(message);
}

function isFresh(row: { lastFetchedAt: string }): boolean {
    const fetchedAt = Date.parse(row.lastFetchedAt || '');
    if (!Number.isFinite(fetchedAt)) {
        return false;
    }
    const age = Date.now() - fetchedAt;
    return age >= 0 && age < MOBILE_FRIEND_NETWORK_STALE_MS;
}

function bumpResults(): void {
    useMobileFriendNetworkStore.getState().bumpAnalysisVersion();
}

function setProgress(patch: {
    running?: boolean;
    done?: number;
    total?: number;
}): void {
    useMobileFriendNetworkStore.getState().setAnalysis(patch);
}

/** 读取已持久化的反查结果（每个账号只读一次）。 */
async function ensurePersistedLoaded(): Promise<void> {
    if (!persistedLoadPromise) {
        const owner = currentOwner();
        persistedLoadPromise = commands
            .appFriendNetworkAnalysisGet(owner.ownerUserIds)
            .then((rows) => {
                const byUserId = new Map<
                    string,
                    {
                        friendIds: string[];
                        lastFetchedAt: string;
                        optedOut: boolean;
                    }
                >();
                const fresh = new Set<string>();
                for (const row of rows ?? []) {
                    const userId = text(row?.userId);
                    if (!userId) {
                        continue;
                    }
                    const normalized = {
                        friendIds: Array.isArray(row.friendIds)
                            ? row.friendIds
                                  .map((id) => text(id))
                                  .filter(Boolean)
                            : [],
                        lastFetchedAt: text(row.lastFetchedAt),
                        optedOut: row.optedOut === true
                    };
                    byUserId.set(userId, normalized);
                    if (isFresh(normalized)) {
                        fresh.add(userId);
                    }
                }
                persistedRows = byUserId;
                persistedFreshIds = fresh;
            })
            .catch((error: unknown) => {
                // 持久化读取失败：本次会话从零开始分析，页面给一行失败提示。
                persistedLoadPromise = null;
                useMobileFriendNetworkStore
                    .getState()
                    .setLoadError(describeMobileCommandError(error));
                console.error(
                    '[mobile-friend-network] failed to load persisted analysis:',
                    error
                );
            });
    }
    await persistedLoadPromise;
}

/**
 * 用已持久化且未过期的结果填充内存（避免重复反查）。
 * 过期的条目保持未分析状态，等待本轮重新反查。
 *
 * 旧版本把 403/404 的目标写成 `optedOut: true` 落库；这里按 `unavailable`
 * 读回（不是 `none`），保鲜期内同样不重复反查，但它们不再被当成「确实没有」。
 */
function seedPersistedResults(userIds: readonly string[]): void {
    let changed = false;
    for (const userId of userIds) {
        if (results.has(userId)) {
            continue;
        }
        const row = persistedRows.get(userId);
        if (!row || !persistedFreshIds.has(userId)) {
            continue;
        }
        const friendIds = new Set(row.friendIds);
        results.set(userId, {
            state: row.optedOut
                ? 'unavailable'
                : friendIds.size
                  ? 'some'
                  : 'none',
            friendIds: row.optedOut ? new Set() : friendIds
        });
        changed = true;
    }
    if (changed) {
        bumpResults();
    }
}

async function persistAnalysis(
    userId: string,
    friendIds: string[],
    optedOut: boolean,
    expectedOwnerUserId: string
): Promise<void> {
    if (persistenceUnavailable) {
        return;
    }
    // 落库前再核对一次归属：等待期间切了聚焦账号 / 登出就整条丢弃，
    // 绝不能把 A 账号抓到的结果写进 B 账号的分表。
    if (resolveTargetOwnerUserId() !== expectedOwnerUserId) {
        return;
    }
    try {
        const owner = currentOwner();
        // 写命令按账号分表：聚焦 = 该账号，单账号 / 聚合 = 不传（活跃会话）。
        const saveOwnerUserId =
            owner.ownerUserIds && owner.ownerUserIds.length === 1
                ? owner.ownerUserIds[0]
                : null;
        await commands.appFriendNetworkAnalysisSave(
            { userId, friendIds, optedOut },
            saveOwnerUserId
        );
    } catch (error) {
        // 持久化命令缺失 / 失败时降级为「仅本次会话」，不打断反查本身。
        persistenceUnavailable = true;
        useMobileFriendNetworkStore.getState().setPersistenceUnavailable(true);
        console.error(
            '[mobile-friend-network] failed to persist analysis:',
            userId,
            error
        );
    }
}

function pushTarget(userId: string): boolean {
    if (results.has(userId) || queuedIds.has(userId)) {
        return false;
    }
    queuedIds.add(userId);
    attemptedIds.add(userId);
    queue.push(userId);
    setProgress({
        total:
            useMobileFriendNetworkStore.getState().analysis.done + queue.length
    });
    return true;
}

function readMutualFriendId(row: unknown): string {
    return isRecord(row) ? text(row.id) : '';
}

async function runLoop(): Promise<void> {
    const token = ++loopToken;
    loopRunning = true;
    setProgress({ running: true });
    while (queue.length) {
        if (token !== loopToken) {
            // 已被 reset / cancel 接手：队列与进度都由它们清理 / 复位，
            // 旧循环直接退出，绝不能再碰共享队列（否则会清掉新一轮已入队的目标）。
            return;
        }
        if (!isSessionActive()) {
            // 登出 / 切换账号 / 换了聚焦账号：清空队列。
            queue.length = 0;
            queuedIds.clear();
            break;
        }
        const userId = queue.shift();
        if (!userId) {
            continue;
        }
        queuedIds.delete(userId);
        try {
            // 抓取身份：聚焦非活跃账号时以该账号身份请求（`actingUserId`），
            // 否则缺省走主会话 —— 与归属账号严格同账号。
            const actingUserId = currentOwner().actingUserId;
            const { rows } = await commands.appUserMutualFriendsListGet(
                { userId },
                actingUserId
            );
            if (token !== loopToken) {
                // 已被 reset / cancel 接手：状态由它们复位。
                return;
            }
            if (!isSessionActive()) {
                queue.length = 0;
                queuedIds.clear();
                break;
            }
            const friendIds = new Set<string>();
            for (const row of rows ?? []) {
                const id = readMutualFriendId(row);
                if (id) {
                    friendIds.add(id);
                }
            }
            results.set(userId, {
                state: friendIds.size ? 'some' : 'none',
                friendIds
            });
            bumpResults();
            void persistAnalysis(
                userId,
                [...friendIds],
                false,
                engineOwnerUserId
            );
        } catch (error) {
            if (token !== loopToken) {
                return;
            }
            if (!isSessionActive()) {
                // 归属账号换了，403/404 这类「最终答案」也不能记到新账号名下。
                queue.length = 0;
                queuedIds.clear();
                break;
            }
            if (isMutualsUnavailable(error)) {
                // 403/404：对方未公开 / 接口不可用 —— 记成 unavailable 而不是 none，
                // 并且**不落库**（不写 optedOut）：这些目标下次加载仍会重新反查，
                // 云端同处关系也能把它们补回查询结果。
                results.set(userId, {
                    state: 'unavailable',
                    friendIds: new Set()
                });
                bumpResults();
            } else {
                // 瞬态失败：保持未分析状态，后续刷新可重试。
                console.error(
                    '[mobile-friend-network] analysis failed:',
                    userId,
                    error
                );
            }
        }
        setProgress({
            done: useMobileFriendNetworkStore.getState().analysis.done + 1
        });
        await sleep(LOOKUP_DELAY_MS);
    }
    if (token !== loopToken) {
        return;
    }
    loopRunning = false;
    setProgress({ running: false });
}

/** 登出 / 切换账号 / 换视角时清空引擎，防止旧账号数据污染新账号。 */
function resetEngine(): void {
    loopToken += 1;
    queue.length = 0;
    queuedIds.clear();
    attemptedIds.clear();
    results.clear();
    persistedRows = new Map();
    persistedFreshIds = new Set();
    persistedLoadPromise = null;
    persistenceUnavailable = false;
    engineOwnerUserId = '';
    loopRunning = false;
    useMobileFriendNetworkStore.getState().setAnalysis({
        running: false,
        done: 0,
        total: 0
    });
}

/**
 * 入队反查并保持后台循环运行到队列清空。
 *
 * @param userIds 池内玩家 id
 * @param options force: 跳过持久化保鲜集，已分析过的也重查；
 *                onlyUnattempted: 只入队本轮没试过的目标（名册漂移补池用）
 */
async function startAnalysis(
    userIds: readonly string[],
    {
        force = false,
        onlyUnattempted = false
    }: { force?: boolean; onlyUnattempted?: boolean } = {}
): Promise<void> {
    const targetOwnerUserId = resolveTargetOwnerUserId();
    if (!targetOwnerUserId) {
        return;
    }
    if (engineOwnerUserId && engineOwnerUserId !== targetOwnerUserId) {
        resetEngine();
    }
    engineOwnerUserId = targetOwnerUserId;
    await ensurePersistedLoaded();
    if (!isSessionActive()) {
        return;
    }
    for (const userId of userIds) {
        const id = text(userId);
        if (!id) {
            continue;
        }
        if (!force && persistedFreshIds.has(id)) {
            continue;
        }
        if (onlyUnattempted && attemptedIds.has(id)) {
            continue;
        }
        pushTarget(id);
    }
    if (queue.length && !loopRunning) {
        void runLoop();
    }
}

/* ------------------------------------------------------------------ */
/* 云端预测（桌面 `services/dlcxMutualFallback` 的移动端等价物）           */
/* ------------------------------------------------------------------ */

type CloudResult = {
    state: 'disabled' | 'unavailable' | 'ready';
    rows: MobileFriendNetworkCloudRow[];
};

const EMPTY_CLOUD_RESULT: CloudResult = { state: 'disabled', rows: [] };
const UNAVAILABLE_CLOUD_RESULT: CloudResult = {
    state: 'unavailable',
    rows: []
};

const cloudCache = new Map<
    string,
    { rows: MobileFriendNetworkCloudRow[]; fetchedAt: number }
>();
const cloudPending = new Map<string, Promise<CloudResult>>();
let cloudGeneration = 0;

let isolatedCache: { ids: Set<string> | null; fetchedAt: number } | null = null;
let isolatedPending: Promise<Set<string> | null> | null = null;
let isolatedGeneration = 0;

const AVAILABLE_LICENSE_STATUSES = new Set(['ok', 'unknown', 'checking']);

/** 云端数据总开关：`enableTrace` 与卡密门控同时满足才允许请求 / 展示云端行。 */
function selectMobileCloudEnabled(): boolean {
    const dlcx = useMobileDlcxStore.getState();
    const licenseKey = String(dlcx.licenseKey || '').trim();
    return (
        (dlcx.features.enableTrace ?? true) &&
        Boolean(licenseKey) &&
        AVAILABLE_LICENSE_STATUSES.has(dlcx.licenseStatus)
    );
}

/** 设置页的 DLCX 镜像还没水合时先读一次配置（口径照第 1 波的 `DlcxSettingsSection`）。 */
async function ensureCloudSettings(): Promise<void> {
    if (useMobileDlcxStore.getState().status === 'idle') {
        await loadMobileDlcxSettings();
    }
}

/** 带 Bearer 卡密的云端请求（走 `app__web_execute_external`，后端代理出网）。 */
async function dlcxRequest<T>(
    path: string,
    query: Record<string, string | number> = {}
): Promise<T> {
    const dlcx = useMobileDlcxStore.getState();
    const license = String(dlcx.licenseKey || '').trim();
    if (!license) {
        throw new Error('DLCX license key is not configured');
    }
    const base = String(dlcx.apiBase || MOBILE_DLCX_DEFAULT_API_BASE).replace(
        /\/+$/,
        ''
    );
    const url = new URL(base + path);
    for (const [key, value] of Object.entries(query)) {
        url.searchParams.set(key, String(value));
    }
    const response = await commands.appWebExecuteExternal({
        url: url.toString(),
        method: 'GET',
        headers: { Authorization: `Bearer ${license}` }
    });
    if (response.status === 401) {
        useMobileDlcxStore.getState().setLicenseStatus('invalid');
        throw new Error('DLCX license key is invalid');
    }
    if (response.status === 403) {
        useMobileDlcxStore.getState().setLicenseStatus('expired');
        throw new Error('DLCX license key is revoked or expired');
    }
    if (response.status !== 200) {
        throw new Error(`DLCX server returned status ${response.status}`);
    }
    useMobileDlcxStore.getState().setLicenseStatus('ok');
    return JSON.parse(String(response.data)) as T;
}

type DlcxConnectionEntry = {
    other_id?: string;
    display_name?: string;
    avatar_url?: string;
    co_seen_count?: number;
    last_seen?: string;
};

/** 云端响应 → 行列表。隔离名单为 null（不可知）时返回空数组（fail-closed）。 */
function buildCloudRows(
    payload: {
        results?: readonly Partial<DlcxConnectionEntry>[] | null;
    } | null,
    userId: string,
    isolatedIds: Set<string> | null
): MobileFriendNetworkCloudRow[] {
    if (!isolatedIds) {
        return [];
    }
    const target = String(userId || '')
        .trim()
        .toLowerCase();
    const seen = new Set<string>();
    const rows: MobileFriendNetworkCloudRow[] = [];
    for (const entry of payload?.results || []) {
        const otherId = String(entry?.other_id || '').trim();
        if (!otherId || seen.has(otherId)) {
            continue;
        }
        if (otherId.toLowerCase() === target) {
            continue;
        }
        if (isolatedIds.has(otherId.trim().toLowerCase())) {
            continue;
        }
        seen.add(otherId);
        const count = Number(entry?.co_seen_count);
        rows.push({
            id: otherId,
            displayName: String(entry?.display_name || otherId),
            iconUrl: String(entry?.avatar_url || ''),
            coSeenCount: Number.isFinite(count) ? Math.max(0, count) : 0,
            lastSeen: String(entry?.last_seen || '')
        });
    }
    return rows;
}

function filterIsolatedRows(
    rows: readonly MobileFriendNetworkCloudRow[],
    isolatedIds: Set<string>
): MobileFriendNetworkCloudRow[] {
    return rows.filter(
        (row) =>
            !isolatedIds.has(
                String(row.id || '')
                    .trim()
                    .toLowerCase()
            )
    );
}

/**
 * 拉取管理员隔离名单并缓存 5 分钟。
 * 无授权 / 网络失败返回 null —— 调用方必须把 null 当作「名单不可知」而非「名单为空」。
 */
function getIsolatedIds(): Promise<Set<string> | null> {
    if (
        isolatedCache &&
        Date.now() - isolatedCache.fetchedAt < ISOLATED_LIST_TTL_MS
    ) {
        return Promise.resolve(isolatedCache.ids);
    }
    if (isolatedPending) {
        return isolatedPending;
    }
    const generation = isolatedGeneration;
    const request = dlcxRequest<{ user_ids?: string[] }>('/v1/isolated')
        .then((payload) => {
            const ids = new Set(
                (Array.isArray(payload?.user_ids) ? payload.user_ids : [])
                    .map((id) =>
                        String(id || '')
                            .trim()
                            .toLowerCase()
                    )
                    .filter(Boolean)
            );
            if (generation === isolatedGeneration) {
                isolatedCache = { ids, fetchedAt: Date.now() };
            }
            return ids;
        })
        .catch(() => {
            // fail-closed：失败不缓存，下次调用重试；期间调用方按不可知处理。
            return null;
        })
        .finally(() => {
            if (isolatedPending === request) {
                isolatedPending = null;
            }
        });
    isolatedPending = request;
    return request;
}

async function fetchCloudRows(
    userId: string,
    limit: number,
    isolatedIds: Set<string>,
    key: string,
    generation: number
): Promise<CloudResult> {
    try {
        const payload = await dlcxRequest<{
            results?: DlcxConnectionEntry[];
        }>(`/v1/connections/${encodeURIComponent(userId)}`, { limit });
        const rows = buildCloudRows(payload, userId, isolatedIds);
        // 名单缓存被 invalidate 后，迟到的响应不能再写进缓存。
        if (generation === cloudGeneration) {
            cloudCache.delete(key);
            cloudCache.set(key, { rows, fetchedAt: Date.now() });
        }
        return { state: 'ready', rows };
    } catch {
        // 云端只是静默回退：失败不缓存，保留官方结果，下次可重试。
        return { state: 'unavailable', rows: [] };
    }
}

/**
 * 读取某位好友的云端同处关系。
 *
 * - 开关 / 卡密不可用 → `disabled`（零云端请求）；
 * - 隔离名单不可知 / 请求失败 → `unavailable`（fail-closed，绝不返回行）；
 * - 成功 → `ready` + 已剔除隔离玩家的行。
 */
async function loadCloudRows(
    userId: string,
    limit: number = MOBILE_CLOUD_PREDICTION_LIMIT
): Promise<CloudResult> {
    const id = text(userId);
    if (!id) {
        return EMPTY_CLOUD_RESULT;
    }
    if (!selectMobileCloudEnabled()) {
        return EMPTY_CLOUD_RESULT;
    }
    // 名单必须先于请求解析：不可知就 fail-closed，一个云端行都不给。
    const isolatedIds = await getIsolatedIds();
    if (isolatedIds === null) {
        return UNAVAILABLE_CLOUD_RESULT;
    }
    const key = `${id}:${limit}`;
    const cached = cloudCache.get(key);
    if (cached && Date.now() - cached.fetchedAt < CLOUD_TTL_MS) {
        // 命中缓存也要按当前名单重新过滤：名单在 TTL 内可能更新。
        cloudCache.delete(key);
        cloudCache.set(key, cached);
        return {
            state: 'ready',
            rows: filterIsolatedRows(cached.rows, isolatedIds)
        };
    }
    cloudCache.delete(key);
    const inFlight = cloudPending.get(key);
    if (inFlight) {
        const result = await inFlight;
        return result.state === 'ready'
            ? {
                  state: 'ready',
                  rows: filterIsolatedRows(result.rows, isolatedIds)
              }
            : result;
    }
    const generation = cloudGeneration;
    const request = fetchCloudRows(id, limit, isolatedIds, key, generation);
    cloudPending.set(key, request);
    try {
        return await request;
    } finally {
        if (cloudPending.get(key) === request) {
            cloudPending.delete(key);
        }
    }
}

/** 清空云端同处 / 隔离名单缓存（强制重新查询、登出 / 换账号时）。 */
function clearCloudCaches(): void {
    cloudGeneration += 1;
    cloudCache.clear();
    cloudPending.clear();
    isolatedGeneration += 1;
    isolatedCache = null;
    isolatedPending = null;
}

/* ------------------------------------------------------------------ */
/* 行档案                                                                */
/* ------------------------------------------------------------------ */

const profileInFlight = new Map<string, Promise<void>>();

/**
 * 结果行的实时档案（头像 / 展示名）。
 *
 * 与桌面行同口径：实时档案优先，取不到就回退池子里的名字（房主信号没有名字 → id）。
 * 动作身份按取数账号给（`actingUserId`），缺省 = 主会话；失败静默，不打断列表。
 */
export function loadMobileFriendNetworkProfile(userId: string): Promise<void> {
    const id = text(userId);
    if (!id) {
        return Promise.resolve();
    }
    const store = useMobileFriendNetworkStore.getState();
    const existing = store.profilesById[id];
    if (existing && Date.now() - existing.fetchedAt < PROFILE_TTL_MS) {
        return Promise.resolve();
    }
    if (!isMobileHostAvailable()) {
        return Promise.resolve();
    }
    const owner = currentOwner();
    if (owner.locked || !owner.ownerUserId) {
        return Promise.resolve();
    }
    const key = `${id}::${owner.actingUserId ?? ''}`;
    const inFlight = profileInFlight.get(key);
    if (inFlight) {
        return inFlight;
    }

    const task = (async () => {
        try {
            const response = await commands.appVrchatUserGet({
                userId: id,
                force: false,
                dialog: true,
                // 候选对象是「好友的好友」，按非好友取（后端据此选查询类型）。
                isFriend: false,
                ...(owner.actingUserId
                    ? { actingUserId: owner.actingUserId }
                    : {})
            });
            const json = unwrapVrchatResponse(response, `users/${id}`, {
                fallbackMessage: 'VRChat user request failed'
            }).json;
            const record = isRecord(json) ? json : {};
            useMobileFriendNetworkStore.getState().setProfile(id, {
                displayName: text(record.displayName),
                iconUrl: userImage(
                    record as { iconUrl?: string | null },
                    96,
                    useRuntimeStore.getState().auth.currentUserEndpoint
                ),
                fetchedAt: Date.now()
            });
        } catch (error) {
            console.debug(
                '[mobile-friend-network] profile load failed:',
                error
            );
        } finally {
            profileInFlight.delete(key);
        }
    })();
    profileInFlight.set(key, task);
    return task;
}

/* ------------------------------------------------------------------ */
/* 对外动作                                                              */
/* ------------------------------------------------------------------ */

/** 进页面先对一次口径：宿主是否可用 / 有没有确定的取数账号（不发命令）。 */
export function syncMobileFriendNetworkStatus(): void {
    const store = useMobileFriendNetworkStore.getState();
    if (!isMobileHostAvailable()) {
        store.setStatus('host-unavailable');
        return;
    }
    const owner = currentOwner();
    if (owner.locked || !owner.ownerUserId) {
        // 聚合态 / 未登录：没有确定的取数账号，不发命令。
        store.setOwnerUserId('');
        store.setStatus('idle');
        return;
    }
    store.setOwnerUserId(owner.ownerUserId);
    if (store.status === 'host-unavailable') {
        store.setStatus('idle');
    }
}

/**
 * 「开始查询」：读一次已保存的反查结果（保鲜期内直接用），再把整池入队反查。
 *
 * 桌面这一步是 `loadMetUsers()`（读日志 + 重建池子 + 起反查）；手机端池子由页面
 * 从名册现算，所以这里只做后半段。显式触发 = 新的一轮：之前瞬态失败的目标也会重试。
 */
export async function loadMobileFriendNetworkPool(
    poolUserIds: readonly string[]
): Promise<void> {
    const store = useMobileFriendNetworkStore.getState();
    if (!isMobileHostAvailable()) {
        store.setStatus('host-unavailable');
        return;
    }
    const owner = currentOwner();
    if (owner.locked || !owner.ownerUserId) {
        store.setOwnerUserId('');
        store.setLoaded(false);
        store.setStatus('idle');
        return;
    }
    if (store.loading) {
        return;
    }

    const seq = ++loadSeq;
    const expectedOwnerUserId = owner.ownerUserId;
    store.setOwnerUserId(expectedOwnerUserId);
    store.setActionError(null);
    store.setLoading(true);
    store.setLoadError(null);
    if (!store.loaded) {
        store.setStatus('loading');
    }

    try {
        attemptedIds.clear();
        await ensurePersistedLoaded();
        if (
            seq !== loadSeq ||
            resolveTargetOwnerUserId() !== expectedOwnerUserId
        ) {
            // 等待期间登出 / 切换账号 / 换了视角：丢弃旧范围的数据。
            return;
        }
        seedPersistedResults(poolUserIds);
        useMobileFriendNetworkStore.getState().setLoaded(true);
        useMobileFriendNetworkStore.getState().setStatus('ready');
        await startAnalysis(poolUserIds);
        // 桌面云端预测的 effect 依赖 `metLoaded`：池子加载完成时若已经选着好友，
        // 补拉一次 TA 的云端同处关系。
        const selectedFriendId =
            useMobileFriendNetworkStore.getState().selectedFriendId;
        if (selectedFriendId) {
            void loadMobileFriendNetworkCloud(selectedFriendId);
        }
    } catch (error) {
        if (seq !== loadSeq) {
            return;
        }
        const detail = describeMobileCommandError(error);
        const next = useMobileFriendNetworkStore.getState();
        if (next.loaded) {
            // 已有数据：保留已加载的结果，只给一行失败提示。
            next.setActionError('query', detail);
        } else {
            // 首次加载就失败：整页失败态（带重试）。
            next.setStatus('error', detail);
        }
    } finally {
        if (seq === loadSeq) {
            useMobileFriendNetworkStore.getState().setLoading(false);
        }
    }
}

/**
 * 名册漂移后补池（桌面「名册同步完成后重建池子」的等价物）。
 *
 * 只入队**新出现**的目标：本轮已经试过的目标不重复反查（池子现算后触发比桌面频繁）。
 * 要整池重查请走 {@link refreshMobileFriendNetwork}。
 */
export function syncMobileFriendNetworkPool(
    poolUserIds: readonly string[]
): void {
    const store = useMobileFriendNetworkStore.getState();
    if (!store.loaded || !isMobileHostAvailable()) {
        return;
    }
    const owner = currentOwner();
    if (owner.locked || !owner.ownerUserId) {
        return;
    }
    if (engineOwnerUserId && engineOwnerUserId !== owner.ownerUserId) {
        // 换账号由页面调 reset 接手，这里不越权清理。
        return;
    }
    void startAnalysis(poolUserIds, { onlyUnattempted: true });
}

/**
 * 「强制重新查询」：清掉内存结果，再以 force 模式重新入队（绕过持久化保鲜集）。
 *
 * 同时作废云端预测缓存（桌面 `invalidateCloudPredictions`），并重拉当前选中好友的
 * 云端同处关系。
 */
export async function refreshMobileFriendNetwork(
    poolUserIds: readonly string[]
): Promise<void> {
    const store = useMobileFriendNetworkStore.getState();
    if (!isMobileHostAvailable()) {
        store.setStatus('host-unavailable');
        return;
    }
    const owner = currentOwner();
    if (owner.locked || !owner.ownerUserId) {
        return;
    }
    if (store.loading || store.analysis.running) {
        return;
    }

    store.setActionError(null);
    try {
        for (const rawId of poolUserIds) {
            const userId = text(rawId);
            if (!userId) {
                continue;
            }
            results.delete(userId);
            persistedFreshIds.delete(userId);
            attemptedIds.delete(userId);
        }
        bumpResults();
        clearCloudCaches();
        await startAnalysis(poolUserIds, { force: true });
        const selectedFriendId =
            useMobileFriendNetworkStore.getState().selectedFriendId;
        if (selectedFriendId) {
            void loadMobileFriendNetworkCloud(selectedFriendId);
        }
    } catch (error) {
        useMobileFriendNetworkStore
            .getState()
            .setActionError('refresh', describeMobileCommandError(error));
    }
}

/**
 * 取消正在跑的反查。
 *
 * 桌面没有取消按钮（只有登出 / 换账号时的 `reset` 会清空队列与结果）。手机端按任务
 * 要求给一个取消：停掉队列与后台循环，**保留已经查到的结果**（不落库的语义不变）。
 */
export function cancelMobileFriendNetworkAnalysis(): void {
    if (!loopRunning && !queue.length) {
        return;
    }
    loopToken += 1;
    queue.length = 0;
    queuedIds.clear();
    loopRunning = false;
    setProgress({ running: false });
}

/** 选中好友（清空云端预测，重置分页）；传空串 = 取消选择。 */
export function selectMobileFriendNetworkFriend(userId: string): void {
    const normalized = text(userId);
    const store = useMobileFriendNetworkStore.getState();
    if (store.selectedFriendId === normalized) {
        return;
    }
    store.setSelectedFriendId(normalized);
    store.setVisibleCount(MOBILE_FRIEND_NETWORK_PAGE_STEP);
    store.setActionError(null);
    // 换好友 / 取消选择：作废在途的云端请求（迟到的结果不能写回新选择）。
    cloudSeq += 1;
    store.setCloud({ ...emptyMobileFriendNetworkCloud });
    if (normalized) {
        void loadMobileFriendNetworkCloud(normalized);
    }
}

/** 「加载更多」：多渲染一页。 */
export function showMoreMobileFriendNetwork(): void {
    const store = useMobileFriendNetworkStore.getState();
    store.setVisibleCount(store.visibleCount + MOBILE_FRIEND_NETWORK_PAGE_STEP);
}

/**
 * 拉取选中好友的云端同处关系（预测「谁可能是 TA 的好友」）。
 *
 * 开关 / 卡密不可用时一个请求都不发；隔离名单不可知 → fail-closed，不展示云端行。
 * 池子还没加载（`loaded`）时同样不请求（桌面 `metLoaded` 门控）。
 */
export async function loadMobileFriendNetworkCloud(
    friendId: string
): Promise<void> {
    const id = text(friendId);
    const store = useMobileFriendNetworkStore.getState();
    if (!id) {
        store.setCloud({ ...emptyMobileFriendNetworkCloud });
        return;
    }
    if (!isMobileHostAvailable()) {
        return;
    }
    const owner = currentOwner();
    if (owner.locked || !owner.ownerUserId) {
        store.setCloud({ ...emptyMobileFriendNetworkCloud });
        return;
    }
    if (!useMobileFriendNetworkStore.getState().loaded) {
        store.setCloud({ ...emptyMobileFriendNetworkCloud });
        return;
    }

    await ensureCloudSettings();
    const enabled = selectMobileCloudEnabled();
    useMobileFriendNetworkStore.getState().setCloudEnabled(enabled);
    if (!enabled) {
        useMobileFriendNetworkStore
            .getState()
            .setCloud({
                friendId: id,
                status: 'idle',
                rows: [],
                isolatedIds: null
            });
        return;
    }

    const seq = ++cloudSeq;
    useMobileFriendNetworkStore
        .getState()
        .setCloud({
            friendId: id,
            status: 'running',
            rows: [],
            isolatedIds: null
        });
    const [result, isolatedIds] = await Promise.all([
        loadCloudRows(id, MOBILE_CLOUD_PREDICTION_LIMIT),
        getIsolatedIds()
    ]);
    if (seq !== cloudSeq) {
        return;
    }
    const next = useMobileFriendNetworkStore.getState();
    next.setCloud({
        friendId: id,
        status:
            result.state === 'ready' && isolatedIds ? 'ready' : 'unavailable',
        rows: result.state === 'ready' ? result.rows : [],
        isolatedIds
    });
}

/** 当前内存里的反查结果（只读视图；配合 `analysis.version` 订阅）。 */
export function getMobileFriendNetworkResults(): ReadonlyMap<
    string,
    MobileFriendNetworkAnalysisEntry
> {
    return results;
}

/** 登出 / 换账号 / 换视角时清空镜像与引擎。 */
export function resetMobileFriendNetwork(): void {
    loadSeq += 1;
    cloudSeq += 1;
    profileInFlight.clear();
    clearCloudCaches();
    resetEngine();
    useMobileFriendNetworkStore.getState().reset();
}
