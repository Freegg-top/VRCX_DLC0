import { commands } from '../bindings';
import { readMobileAccountBoundOwner } from '../components/accounts/mobileAccountBoundOwner';
import {
    mergeMobileCloudRows,
    normalizeMobileCloudNextCursor,
    normalizeMobileCloudTargetId,
    parseMobileCloudTargetIds,
    selectMobileCloudAvailable,
    type MobileCloudConnectionEntry,
    type MobileCloudHistoryPayload,
    type MobileCloudRosterEntry
} from '../components/cloudlookup/cloudLookupModel';
import {
    MOBILE_CLOUD_COMPANIONS_LIMIT,
    MOBILE_CLOUD_HISTORY_PAGE_SIZE,
    MOBILE_CLOUD_ROSTER_LIMIT,
    useMobileCloudLookupStore
} from '../state/mobileCloudLookupStore';
import {
    MOBILE_DLCX_DEFAULT_API_BASE,
    useMobileDlcxStore
} from '../state/mobileDlcxStore';
import { loadMobileDlcxSettings } from './mobileDlcxController';
import {
    describeMobileCommandError,
    isMobileHostAvailable
} from './mobileHost';

/**
 * 云端 DLCX 查询页控制器：命令 + 副作用，事实仍然在后端 / 云端。
 *
 * 口径逐条照桌面 `src/features/cloud-lookup/**`：
 * - **卡密门**：复用第 1 波的 `mobileDlcxStore`（卡密 / 接口地址 / 授权状态）；
 *   `available = 有卡密 && 状态 ∈ {ok, unknown, checking}`（桌面 `selectDLCXAvailable`）。
 *   不可用时所有云端区块不发请求、搜索状态回到 idle。
 * - **目标列表**：落库在 configs 表 `VRCX_oversee_cloudLookupTargets`（与桌面同一个键）。
 * - **轻量搜索（云端历史回溯）**：额度检查 → 二次确认 → `POST /v1/user/{id}/search`
 *   → 每 2s 轮询 `GET /v1/search/{id}`；partial 触发历史刷新并继续轮询，done 终态；
 *   网络 / 5xx 退避重试 3 次（1s 起）；失败后可用 search_id「继续查询」。
 * - **全量回溯工单**：二次确认 → `POST /v1/user/{id}/lookup` → 每 3s 轮询
 *   `GET /v1/user/{id}/lookup-status`；退避重试 3 次（1.5s 起）。
 * - **历史**：`GET /v1/user/{id}/history`（200/页），游标 `before_at + before_location`
 *   优先、否则 offset；搜索 / 回溯完成后重取，已加载多页时合并去重。
 * - **同行 / 实例名册**：先取隔离名单（5 分钟缓存）；**fail-closed** —— 名单不可知
 *   （无授权 / 网络失败）时同行与名册数据一律不展示，只给「隔离名单暂不可用」。
 * - **账号范围**：桌面把整页包在 `AccountBoundPageGate` 里（聚合态整页不可用）；
 *   控制器用 `readMobileAccountBoundOwner()`，`locked` 时**不发任何命令**。
 * - **宿主不可用**（浏览器预览）：落到 `host-unavailable` 空态，不发命令、不白屏。
 *
 * 与桌面唯一的有意差异：页面离开时停止轮询、重新进入时按镜像里的 search_id /
 * 运行中的工单自动续轮询（桌面组件卸载即丢弃状态；手机端镜像常驻，续轮询才不会卡在
 * 「进行中」）。其余失败 / 空态 / 迟到结果丢弃口径与桌面一致。
 */

/* ------------------------------------------------------------------ */
/* 云端 API 客户端（桌面 `services/dlcxApiService` 的移动端等价实现）        */
/* ------------------------------------------------------------------ */

/**
 * 云端错误种类（与桌面 `DLCXApiErrorKind` 同值）：
 * notConfigured 引导去配置卡密，unauthorized / forbidden 提示授权问题，
 * notFound 目标不存在，network 出网失败，server 其余服务端异常。
 */
export type MobileDlcxApiErrorKind =
    | 'unauthorized'
    | 'forbidden'
    | 'notFound'
    | 'server'
    | 'network'
    | 'notConfigured';

export class MobileDlcxApiError extends Error {
    readonly status: number;
    readonly kind: MobileDlcxApiErrorKind;
    data: unknown;

    constructor(
        status: number,
        kind: MobileDlcxApiErrorKind,
        message: string,
        options?: ErrorOptions
    ) {
        super(message, options);
        this.name = 'MobileDlcxApiError';
        this.status = status;
        this.kind = kind;
        this.data = null;
    }
}

function isMobileDlcxApiError(value: unknown): value is MobileDlcxApiError {
    return value instanceof MobileDlcxApiError;
}

export function getMobileDlcxApiErrorKind(value: unknown): string {
    return isMobileDlcxApiError(value) ? value.kind : '';
}

export function getMobileDlcxApiErrorStatus(value: unknown): number {
    return isMobileDlcxApiError(value) ? value.status : 0;
}

export function getMobileDlcxApiErrorData(value: unknown): unknown {
    return isMobileDlcxApiError(value) ? value.data : null;
}

type QueryParams = Record<string, string | number>;

type RequestOptions = {
    method?: 'GET' | 'POST';
    body?: unknown;
};

/** 当前配置的云端 API 根地址（留空回退内置默认值）。 */
function currentApiBase(): string {
    const base = String(useMobileDlcxStore.getState().apiBase || '').trim();
    return (base || MOBILE_DLCX_DEFAULT_API_BASE).replace(/\/+$/, '');
}

function currentLicenseKey(): string {
    return String(useMobileDlcxStore.getState().licenseKey || '').trim();
}

/** 401 / 403 / 200 回写卡密状态（设置页「云端 DLCX」看到的是同一份）。 */
function setLicenseStatus(status: 'ok' | 'invalid' | 'expired'): void {
    useMobileDlcxStore.getState().setLicenseStatus(status);
}

/** 组装请求 URL：query 值经 URLSearchParams 编码（location 里的冒号会转成 %3A）。 */
function buildUrl(path: string, query: QueryParams = {}): string {
    const url = new URL(currentApiBase() + path);
    for (const [key, value] of Object.entries(query)) {
        url.searchParams.set(key, String(value));
    }
    return url.toString();
}

/**
 * 带 Bearer 卡密发请求并统一映射状态码。
 * 401 / 403 同步回写卡密状态，200 视为卡密有效。
 */
async function request<T = unknown>(
    path: string,
    query: QueryParams = {},
    options: RequestOptions = {}
): Promise<T> {
    const license = currentLicenseKey();
    if (!license) {
        throw new MobileDlcxApiError(
            0,
            'notConfigured',
            'DLCX license key is not configured'
        );
    }
    let url: string;
    try {
        url = buildUrl(path, query);
    } catch (error) {
        throw new MobileDlcxApiError(
            0,
            'notConfigured',
            'DLCX apiBase is not a valid URL',
            { cause: error }
        );
    }
    let response: { status: number; data: string };
    try {
        const headers: Record<string, string> = {
            Authorization: `Bearer ${license}`
        };
        let body: string | undefined;
        if (options.body !== undefined) {
            headers['Content-Type'] = 'application/json';
            body = JSON.stringify(options.body);
        }
        response = await commands.appWebExecuteExternal({
            url,
            method: options.method || 'GET',
            headers,
            body
        });
    } catch (error) {
        // 网络层错误在 Rust 侧被归一为命令失败，不携带 HTTP 状态码。
        throw new MobileDlcxApiError(
            0,
            'network',
            `DLCX request failed: ${url}`,
            { cause: error }
        );
    }
    if (response.status === 401) {
        setLicenseStatus('invalid');
        throw new MobileDlcxApiError(
            401,
            'unauthorized',
            'DLCX license key is invalid'
        );
    }
    if (response.status === 403) {
        setLicenseStatus('expired');
        throw new MobileDlcxApiError(
            403,
            'forbidden',
            'DLCX license key is revoked or expired'
        );
    }
    if (response.status === 404) {
        throw new MobileDlcxApiError(
            404,
            'notFound',
            `DLCX target not found: ${path}`
        );
    }
    if (response.status !== 200) {
        const apiError = new MobileDlcxApiError(
            response.status,
            'server',
            `DLCX server returned status ${response.status}`
        );
        try {
            apiError.data = JSON.parse(String(response.data));
        } catch {
            apiError.data = null;
        }
        throw apiError;
    }
    setLicenseStatus('ok');
    try {
        return JSON.parse(String(response.data)) as T;
    } catch (error) {
        throw new MobileDlcxApiError(
            response.status,
            'server',
            'DLCX returned invalid JSON',
            { cause: error }
        );
    }
}

type HistoryCursor = { at: string; location: string };

/** 查询单个玩家的全站观测历史（用户不存在时 kind 为 notFound）。 */
function getUserHistory(
    userId: string,
    limit = 200,
    offsetOrCursor: number | HistoryCursor | null = 0
): Promise<MobileCloudHistoryPayload> {
    const hasCursor =
        offsetOrCursor !== null &&
        typeof offsetOrCursor === 'object' &&
        offsetOrCursor.at != null &&
        offsetOrCursor.location != null;
    const query: QueryParams = hasCursor
        ? {
              limit,
              before_at: (offsetOrCursor as HistoryCursor).at,
              before_location: (offsetOrCursor as HistoryCursor).location
          }
        : { limit, offset: Number(offsetOrCursor) || 0 };
    return request<MobileCloudHistoryPayload>(
        `/v1/user/${encodeURIComponent(userId)}/history`,
        query
    );
}

/** 读取卡密剩余额度（`search_remaining`）。 */
function getLicenseInfo(): Promise<{
    search_remaining?: number | null;
    [key: string]: unknown;
}> {
    return request('/v1/license/info');
}

/** 创建单个玩家的轻量异步搜索（隔离玩家时 404）。 */
function createSearch(userId: string): Promise<{
    search_id?: string;
    status?: string;
}> {
    return request(
        `/v1/user/${encodeURIComponent(userId)}/search`,
        {},
        { method: 'POST' }
    );
}

/** 按搜索 ID 查询轻量搜索状态。 */
function getSearchStatus(searchId: string): Promise<{ status?: string }> {
    return request(`/v1/search/${encodeURIComponent(searchId)}`);
}

/** 提交单个玩家的全量异步回溯工单（隔离玩家时 404）。 */
function triggerLookup(userId: string): Promise<unknown> {
    return request(
        `/v1/user/${encodeURIComponent(userId)}/lookup`,
        {},
        { method: 'POST' }
    );
}

type LookupStatusPayload = {
    status?: string;
    progress?: Record<string, unknown> | null;
    result?: Record<string, unknown> | null;
};

/** 查询单个玩家的异步回溯进度。 */
function getLookupStatus(userId: string): Promise<LookupStatusPayload> {
    return request(`/v1/user/${encodeURIComponent(userId)}/lookup-status`);
}

/** 查询管理员隔离名单，供展示云端数据前统一过滤。 */
function getIsolatedUsers(): Promise<{ user_ids?: string[] }> {
    return request('/v1/isolated');
}

/** 查询单个玩家的同处（co-seen）关系列表。 */
function getUserConnections(
    userId: string,
    limit = 50
): Promise<{ results?: MobileCloudConnectionEntry[] }> {
    return request(`/v1/connections/${encodeURIComponent(userId)}`, { limit });
}

/** 查询某实例内的观测名单（不存在的 location 返回 200 + 空 results）。 */
function getInstanceRoster(
    loc: string,
    limit = 200
): Promise<{ results?: MobileCloudRosterEntry[] }> {
    return request(`/v1/instance/${encodeURIComponent(loc)}`, { limit });
}

/* ------------------------------------------------------------------ */
/* 隔离名单缓存（fail-closed）                                           */
/* ------------------------------------------------------------------ */

const ISOLATED_LIST_TTL_MS = 5 * 60 * 1000;

type IsolatedListCache = {
    key: string;
    ids: Set<string> | null;
    fetchedAt: number;
};

let isolatedListCache: IsolatedListCache | null = null;
let isolatedListPending: {
    key: string;
    promise: Promise<Set<string> | null>;
} | null = null;
let isolatedListGeneration = 0;

/** 缓存键带卡密 + 接口地址：授权 / 地址一变，旧名单自动作废（桌面靠失效回调）。 */
function isolatedCacheKey(): string {
    return `${currentApiBase()}\u0000${currentLicenseKey()}`;
}

/**
 * 拉取管理员隔离名单并缓存 5 分钟。
 * 无授权 / 网络失败返回 null —— 调用方必须把 null 当作「名单不可知」而非「名单为空」。
 */
export function getMobileIsolatedUserIds(): Promise<Set<string> | null> {
    const key = isolatedCacheKey();
    if (
        isolatedListCache &&
        isolatedListCache.key === key &&
        Date.now() - isolatedListCache.fetchedAt < ISOLATED_LIST_TTL_MS
    ) {
        return Promise.resolve(isolatedListCache.ids);
    }
    if (isolatedListPending && isolatedListPending.key === key) {
        return isolatedListPending.promise;
    }
    const generation = isolatedListGeneration;
    const promise = getIsolatedUsers()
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
            if (generation === isolatedListGeneration) {
                isolatedListCache = { key, ids, fetchedAt: Date.now() };
            }
            return ids;
        })
        .catch(() => {
            // fail-closed：失败不缓存，下次调用重试；期间调用方按不可知处理。
            return null;
        })
        .finally(() => {
            if (isolatedListPending?.promise === promise) {
                isolatedListPending = null;
            }
        });
    isolatedListPending = { key, promise };
    return promise;
}

/** 判断隔离名单是否包含该用户（`null` = 名单不可知，由调用方决定兜底）。 */
export function isMobileUserIsolated(
    userId: string,
    isolatedIds: Set<string> | null
): boolean {
    if (!isolatedIds || !userId) {
        return false;
    }
    return isolatedIds.has(userId.trim().toLowerCase());
}

/** 清除隔离名单缓存（授权变更 / 测试用）。 */
export function clearMobileCloudIsolatedCache(): void {
    isolatedListGeneration += 1;
    isolatedListCache = null;
    isolatedListPending = null;
}

/* ------------------------------------------------------------------ */
/* 每个目标的运行期（轮询 / 序号 / 并发守卫），镜像之外不落任何状态          */
/* ------------------------------------------------------------------ */

const SEARCH_POLL_INTERVAL_MS = 2000;
const SEARCH_POLL_RETRY_BASE_MS = 1000;
const LOOKUP_POLL_INTERVAL_MS = 3000;
const LOOKUP_POLL_RETRY_BASE_MS = 1500;
const MAX_POLL_RETRIES = 3;

type TargetRuntime = {
    searchVersion: number;
    searchTimer: number | null;
    searchRetryAttempt: number;
    searchInFlight: boolean;
    lookupVersion: number;
    lookupTimer: number | null;
    lookupRetryAttempt: number;
    lookupInFlight: boolean;
    /** 历史 / 同行的请求序号：迟到结果直接丢弃。 */
    historySeq: number;
    historyInFlight: boolean;
    companionsSeq: number;
    companionsInFlight: boolean;
};

const runtimes = new Map<string, TargetRuntime>();

function runtimeOf(userId: string): TargetRuntime {
    const existing = runtimes.get(userId);
    if (existing) {
        return existing;
    }
    const created: TargetRuntime = {
        searchVersion: 0,
        searchTimer: null,
        searchRetryAttempt: 0,
        searchInFlight: false,
        lookupVersion: 0,
        lookupTimer: null,
        lookupRetryAttempt: 0,
        lookupInFlight: false,
        historySeq: 0,
        historyInFlight: false,
        companionsSeq: 0,
        companionsInFlight: false
    };
    runtimes.set(userId, created);
    return created;
}

function clearTimer(runtime: TargetRuntime, kind: 'search' | 'lookup'): void {
    const key = kind === 'search' ? 'searchTimer' : 'lookupTimer';
    const timer = runtime[key];
    if (timer !== null) {
        window.clearTimeout(timer);
        runtime[key] = null;
    }
}

/** 停掉某个目标的轮询并让在途响应作废（不改镜像状态）。 */
function stopTargetPolling(userId: string): void {
    const runtime = runtimes.get(userId);
    if (!runtime) {
        return;
    }
    runtime.searchVersion += 1;
    runtime.lookupVersion += 1;
    runtime.searchInFlight = false;
    runtime.lookupInFlight = false;
    clearTimer(runtime, 'search');
    clearTimer(runtime, 'lookup');
}

/** 名册请求序号 + 并发守卫（整页只有一份）。 */
let rosterSeq = 0;
let rosterInFlight = false;

/* ------------------------------------------------------------------ */
/* 卡密门                                                               */
/* ------------------------------------------------------------------ */

/** 当前卡密是否允许发云端请求（桌面 `selectDLCXAvailable` 同口径）。 */
export function isMobileCloudAvailable(): boolean {
    const { licenseKey, licenseStatus } = useMobileDlcxStore.getState();
    return selectMobileCloudAvailable({ licenseKey, licenseStatus });
}

/** 有没有确定的账号可查（聚合态 / 未登录 = 没有，桌面由 `AccountBoundPageGate` 整页拦下）。 */
function hasCloudOwner(): boolean {
    const owner = readMobileAccountBoundOwner();
    return !owner.locked && Boolean(owner.ownerUserId);
}

/** 任何云端请求的共同前置：宿主可用 + 有确定账号 + 卡密可用。 */
function canQueryCloud(): boolean {
    return (
        isMobileHostAvailable() && hasCloudOwner() && isMobileCloudAvailable()
    );
}

/**
 * 卡密可用性变化时的收敛（桌面 `available` 变 false 时把搜索状态机复位）。
 * 不可用时停掉全部轮询、搜索 / 回溯回到 idle；恢复可用时不动数据。
 */
export function syncMobileCloudAvailability(available: boolean): void {
    if (available) {
        return;
    }
    const store = useMobileCloudLookupStore.getState();
    for (const userId of store.targets) {
        stopTargetPolling(userId);
        const runtime = runtimes.get(userId);
        if (runtime) {
            runtime.historySeq += 1;
            runtime.historyInFlight = false;
            runtime.companionsSeq += 1;
            runtime.companionsInFlight = false;
        }
        store.updateTarget(userId, {
            searchState: 'idle',
            searchErrorKind: '',
            canResume: false,
            quotaLoading: false,
            lookupState: 'idle',
            lookupErrorKind: '',
            lookupSubmitting: false,
            lookupProgress: null
        });
        store.patchHistory(userId, { loading: false, loadingMore: false });
        store.patchCompanions(userId, { loading: false });
    }
    rosterSeq += 1;
    rosterInFlight = false;
    store.patchRoster({ loading: false });
}

/* ------------------------------------------------------------------ */
/* 目标列表                                                             */
/* ------------------------------------------------------------------ */

/** 旧版配置键（与桌面 `DLCX_CONFIG_KEYS.cloudLookupTargets` 一致）。 */
const TARGETS_CONFIG_KEY = 'VRCX_oversee_cloudLookupTargets';

/** `VRCX_xxx` → 后端 configs 表里的 `config:vrcx_xxx`（全小写）。 */
function toConfigDbKey(key: string): string {
    const trimmed = key.trim();
    if (trimmed.startsWith('config:')) {
        return `config:${trimmed.slice(7).toLowerCase()}`;
    }
    const stripped = trimmed.startsWith('VRCX_') ? trimmed.slice(5) : trimmed;
    return `config:vrcx_${stripped.toLowerCase()}`;
}

function canWriteTargets(): boolean {
    if (!isMobileHostAvailable()) {
        return false;
    }
    const owner = readMobileAccountBoundOwner();
    return !owner.locked && Boolean(owner.ownerUserId);
}

/** 进页面：读卡密 / 接口地址（第 1 波的同一份设置）+ 读目标列表。 */
export async function loadMobileCloudLookup(): Promise<void> {
    const store = useMobileCloudLookupStore.getState();
    if (!isMobileHostAvailable()) {
        store.setStatus('host-unavailable');
        return;
    }
    const owner = readMobileAccountBoundOwner();
    if (owner.locked || !owner.ownerUserId) {
        // 聚合态 / 未登录：没有确定的账号，不发命令。
        store.setOwnerUserId('');
        store.setTargets([]);
        store.setStatus('idle');
        return;
    }
    const hadTargets = store.targets.length > 0;
    store.setOwnerUserId(owner.ownerUserId);
    store.setStatus(hadTargets ? 'ready' : 'loading');
    try {
        await loadMobileDlcxSettings();
        const rows = await commands.appConfigListValues();
        const values = new Map(
            (rows ?? []).map((row) => [String(row.key), String(row.value)])
        );
        const raw = values.get(toConfigDbKey(TARGETS_CONFIG_KEY));
        const next = useMobileCloudLookupStore.getState();
        next.setTargets(parseMobileCloudTargetIds(raw ?? '[]'));
        next.setStatus('ready');
    } catch (error) {
        // 失败只标记错误态：已加载的目标保留（与移动端列表页同一收敛）。
        useMobileCloudLookupStore
            .getState()
            .setStatus('error', describeMobileCommandError(error));
    }
}

export type MobileCloudAddTargetResult =
    | 'added'
    | 'duplicate'
    | 'invalid'
    | 'failed';

/** 添加查询目标（只写目标列表，绝不创建云端搜索 —— 桌面 `input_hint` 同口径）。 */
export async function addMobileCloudLookupTarget(
    userId: string
): Promise<MobileCloudAddTargetResult> {
    const id = normalizeMobileCloudTargetId(userId);
    if (!id) {
        return 'invalid';
    }
    if (!canWriteTargets()) {
        return 'failed';
    }
    const previous = useMobileCloudLookupStore.getState().targets;
    if (previous.includes(id)) {
        return 'duplicate';
    }
    const next = [...previous, id];
    useMobileCloudLookupStore.getState().setTargets(next);
    try {
        await commands.appConfigSetValues([
            {
                key: toConfigDbKey(TARGETS_CONFIG_KEY),
                value: JSON.stringify(next)
            }
        ]);
        return 'added';
    } catch (error) {
        console.debug('[mobile-cloud-lookup] add target failed:', error);
        useMobileCloudLookupStore.getState().setTargets(previous);
        return 'failed';
    }
}

/** 移除查询目标（停掉它的轮询；本地云端观测数据不受影响）。 */
export async function removeMobileCloudLookupTarget(
    userId: string
): Promise<boolean> {
    const id = normalizeMobileCloudTargetId(userId);
    if (!id || !canWriteTargets()) {
        return false;
    }
    const previous = useMobileCloudLookupStore.getState().targets;
    if (!previous.includes(id)) {
        return false;
    }
    const next = previous.filter((entry) => entry !== id);
    stopTargetPolling(id);
    // 让这个目标在途的历史 / 同行请求作废（否则迟到的结果会把已移除的目标写回镜像）。
    const runtime = runtimes.get(id);
    if (runtime) {
        runtime.historySeq += 1;
        runtime.historyInFlight = false;
        runtime.companionsSeq += 1;
        runtime.companionsInFlight = false;
    }
    useMobileCloudLookupStore.getState().setTargets(next);
    try {
        await commands.appConfigSetValues([
            {
                key: toConfigDbKey(TARGETS_CONFIG_KEY),
                value: JSON.stringify(next)
            }
        ]);
        runtimes.delete(id);
        return true;
    } catch (error) {
        console.debug('[mobile-cloud-lookup] remove target failed:', error);
        useMobileCloudLookupStore.getState().setTargets(previous);
        return false;
    }
}

/* ------------------------------------------------------------------ */
/* 二次确认（桌面 `useModalStore().confirm` 的移动端等价物）               */
/* ------------------------------------------------------------------ */

/** 确认面板要展示的文案键 + 插值（由页面翻译后放进底部面板）。 */
export type MobileCloudConfirmRequest = {
    titleKey: string;
    descriptionKey: string;
    descriptionParams: Record<string, string | number>;
    confirmKey: string;
    destructive?: boolean;
};

/** 由页面提供：弹出底部确认面板，用户点「确定」才 resolve(true)。 */
export type MobileCloudConfirm = (
    request: MobileCloudConfirmRequest
) => Promise<boolean>;

async function requestConfirm(
    confirm: MobileCloudConfirm,
    request: MobileCloudConfirmRequest
): Promise<boolean> {
    try {
        return await confirm(request);
    } catch (error) {
        console.debug('[mobile-cloud-lookup] confirm failed:', error);
        return false;
    }
}

/* ------------------------------------------------------------------ */
/* 轻量搜索（云端历史回溯）                                              */
/* ------------------------------------------------------------------ */

type CreateSearchErrorKind =
    | 'createQuota'
    | 'createBusy'
    | 'createFailed'
    | 'createIsolated';

function mapCreateSearchError(error: unknown): CreateSearchErrorKind {
    const data = getMobileDlcxApiErrorData(error) as Record<
        string,
        unknown
    > | null;
    const code = String(
        data?.code || data?.error || data?.detail || ''
    ).toLowerCase();
    if (
        getMobileDlcxApiErrorStatus(error) === 409 ||
        code.includes('busy') ||
        code.includes('in_progress')
    ) {
        return 'createBusy';
    }
    if (
        getMobileDlcxApiErrorStatus(error) === 429 ||
        code.includes('quota') ||
        code.includes('limit') ||
        code.includes('remaining')
    ) {
        return 'createQuota';
    }
    return 'createFailed';
}

function isRetryablePollError(error: unknown): boolean {
    return (
        getMobileDlcxApiErrorKind(error) === 'network' ||
        getMobileDlcxApiErrorStatus(error) >= 500
    );
}

function scheduleSearchPoll(
    userId: string,
    version: number,
    delay: number
): void {
    const runtime = runtimeOf(userId);
    clearTimer(runtime, 'search');
    runtime.searchTimer = window.setTimeout(() => {
        runtime.searchTimer = null;
        void pollSearch(userId, version);
    }, delay);
}

async function pollSearch(userId: string, version: number): Promise<void> {
    const runtime = runtimeOf(userId);
    const target = useMobileCloudLookupStore.getState().targetsById[userId];
    if (
        runtime.searchVersion !== version ||
        !target?.searchId ||
        runtime.searchInFlight
    ) {
        return;
    }
    runtime.searchInFlight = true;
    try {
        const payload = await getSearchStatus(target.searchId);
        if (runtime.searchVersion !== version) {
            return;
        }
        runtime.searchRetryAttempt = 0;
        const rawStatus = String(payload?.status || '');
        const store = useMobileCloudLookupStore.getState();
        if (rawStatus === 'partial') {
            store.updateTarget(userId, { searchState: 'partial' });
            scheduleSearchPoll(userId, version, SEARCH_POLL_INTERVAL_MS);
            store.bumpRefreshToken(userId);
            return;
        }
        if (rawStatus === 'done') {
            store.updateTarget(userId, {
                searchState: 'done',
                canResume: false
            });
            clearTimer(runtime, 'search');
            store.bumpRefreshToken(userId);
            return;
        }
        if (rawStatus === 'error') {
            store.updateTarget(userId, {
                searchState: 'error',
                searchErrorKind: 'searchFailed',
                canResume: false
            });
            clearTimer(runtime, 'search');
            return;
        }
        if (rawStatus === 'pending' || rawStatus === 'running') {
            store.updateTarget(userId, { searchState: 'pending' });
            scheduleSearchPoll(userId, version, SEARCH_POLL_INTERVAL_MS);
            return;
        }
        store.updateTarget(userId, {
            searchState: 'error',
            searchErrorKind: 'unknownStatus',
            canResume: false
        });
        clearTimer(runtime, 'search');
    } catch (error) {
        if (runtime.searchVersion !== version) {
            return;
        }
        if (
            runtime.searchRetryAttempt < MAX_POLL_RETRIES &&
            isRetryablePollError(error)
        ) {
            runtime.searchRetryAttempt += 1;
            useMobileCloudLookupStore.getState().updateTarget(userId, {
                searchState: 'pending'
            });
            scheduleSearchPoll(
                userId,
                version,
                SEARCH_POLL_RETRY_BASE_MS *
                    2 ** (runtime.searchRetryAttempt - 1)
            );
            return;
        }
        clearTimer(runtime, 'search');
        useMobileCloudLookupStore.getState().updateTarget(userId, {
            searchState: 'error',
            searchErrorKind: 'pollFailed'
        });
    } finally {
        runtime.searchInFlight = false;
    }
}

/**
 * 开始一次云端历史回溯：额度检查 → 二次确认 → 创建搜索 → 轮询。
 * 任何一步失败都只落错误种类，不创建重复搜索（桌面 `startSearch` 同口径）。
 */
export async function startMobileCloudSearch({
    userId,
    displayName,
    confirm
}: {
    userId: string;
    displayName: string;
    confirm: MobileCloudConfirm;
}): Promise<void> {
    const store = useMobileCloudLookupStore.getState();
    const current = store.targetsById[userId];
    if (
        !canQueryCloud() ||
        current?.quotaLoading ||
        current?.searchState === 'pending' ||
        current?.searchState === 'partial'
    ) {
        return;
    }
    const runtime = runtimeOf(userId);
    runtime.searchVersion += 1;
    const version = runtime.searchVersion;
    clearTimer(runtime, 'search');
    runtime.searchRetryAttempt = 0;
    runtime.searchInFlight = false;
    store.updateTarget(userId, {
        searchId: '',
        canResume: false,
        searchErrorKind: '',
        quotaLoading: true
    });
    try {
        let remaining: number | string | null | undefined;
        try {
            const license = await getLicenseInfo();
            remaining = license?.search_remaining as
                | number
                | string
                | null
                | undefined;
        } catch {
            if (runtime.searchVersion !== version) {
                return;
            }
            clearTimer(runtime, 'search');
            useMobileCloudLookupStore.getState().updateTarget(userId, {
                searchState: 'error',
                searchErrorKind: 'quotaUnavailable'
            });
            return;
        }
        if (runtime.searchVersion !== version) {
            return;
        }
        if (
            remaining === null ||
            remaining === undefined ||
            remaining === '' ||
            !Number.isFinite(Number(remaining))
        ) {
            useMobileCloudLookupStore.getState().updateTarget(userId, {
                searchState: 'error',
                searchErrorKind: 'quotaUnavailable'
            });
            return;
        }
        if (Number(remaining) <= 0) {
            useMobileCloudLookupStore.getState().updateTarget(userId, {
                searchState: 'error',
                searchErrorKind: 'noQuota'
            });
            return;
        }
        const ok = await requestConfirm(confirm, {
            titleKey: 'cloudlookup.backfill_confirm_title',
            descriptionKey: 'cloudlookup.backfill_confirm_description',
            descriptionParams: {
                name: displayName,
                count: Number(remaining)
            },
            confirmKey: 'cloudlookup.backfill'
        });
        if (!ok || runtime.searchVersion !== version) {
            return;
        }
        useMobileCloudLookupStore.getState().updateTarget(userId, {
            canResume: true
        });
        let payload: { search_id?: string } | null = null;
        try {
            payload = await createSearch(userId);
        } catch (error) {
            if (runtime.searchVersion !== version) {
                useMobileCloudLookupStore
                    .getState()
                    .updateTarget(userId, { canResume: false });
                return;
            }
            let errorKind: string = mapCreateSearchError(error);
            if (
                errorKind === 'createFailed' &&
                getMobileDlcxApiErrorStatus(error) === 404
            ) {
                // 云端对隔离玩家返回 404：名单可知时给一句明确的「已被隔离」。
                const isolatedIds = await getMobileIsolatedUserIds();
                if (isMobileUserIsolated(userId, isolatedIds)) {
                    errorKind = 'createIsolated';
                }
            }
            useMobileCloudLookupStore.getState().updateTarget(userId, {
                searchState: 'error',
                searchErrorKind: errorKind
            });
            return;
        }
        if (!payload?.search_id) {
            useMobileCloudLookupStore.getState().updateTarget(userId, {
                searchState: 'error',
                searchErrorKind: 'createFailed',
                canResume: false
            });
            return;
        }
        useMobileCloudLookupStore.getState().updateTarget(userId, {
            searchId: String(payload.search_id),
            searchState: 'pending'
        });
        scheduleSearchPoll(userId, version, SEARCH_POLL_INTERVAL_MS);
    } finally {
        if (runtime.searchVersion === version) {
            useMobileCloudLookupStore
                .getState()
                .updateTarget(userId, { quotaLoading: false });
        }
    }
}

/** 取消回溯（只停本地轮询，云端搜索仍在跑）。 */
export function cancelMobileCloudSearch(userId: string): void {
    const runtime = runtimeOf(userId);
    runtime.searchVersion += 1;
    runtime.searchInFlight = false;
    clearTimer(runtime, 'search');
    useMobileCloudLookupStore.getState().updateTarget(userId, {
        searchState: 'cancelled',
        canResume: false,
        quotaLoading: false
    });
}

/** 继续查询：拿已有的 search_id 重新开始轮询（不创建新搜索）。 */
export function continueMobileCloudSearch(userId: string): void {
    const store = useMobileCloudLookupStore.getState();
    const target = store.targetsById[userId];
    if (!canQueryCloud() || !target?.searchId || !target.canResume) {
        return;
    }
    const runtime = runtimeOf(userId);
    runtime.searchVersion += 1;
    const version = runtime.searchVersion;
    clearTimer(runtime, 'search');
    runtime.searchRetryAttempt = 0;
    runtime.searchInFlight = false;
    store.updateTarget(userId, {
        searchErrorKind: '',
        searchState: 'pending'
    });
    void pollSearch(userId, version);
}

/* ------------------------------------------------------------------ */
/* 全量回溯工单                                                         */
/* ------------------------------------------------------------------ */

function scheduleLookupPoll(
    userId: string,
    version: number,
    delay: number
): void {
    const runtime = runtimeOf(userId);
    clearTimer(runtime, 'lookup');
    runtime.lookupTimer = window.setTimeout(() => {
        runtime.lookupTimer = null;
        void pollLookup(userId, version);
    }, delay);
}

/** 应用一次回溯状态载荷；返回 true 表示已进入终态，调用方应停止轮询。 */
function applyLookupStatus(
    userId: string,
    payload: LookupStatusPayload
): boolean {
    const rawStatus = String(payload?.status || '')
        .trim()
        .toLowerCase();
    const progress = payload?.progress;
    const store = useMobileCloudLookupStore.getState();
    if (progress && typeof progress === 'object') {
        const scanned = progress.scanned;
        const total = progress.total;
        if (
            total !== undefined &&
            total !== null &&
            scanned !== undefined &&
            scanned !== null
        ) {
            store.updateTarget(userId, {
                lookupProgress: {
                    scanned: Number(scanned) || 0,
                    total: Number(total) || 0
                }
            });
        }
    }
    if (rawStatus === 'done') {
        store.updateTarget(userId, {
            lookupState: 'done',
            lookupProgress: null
        });
        store.bumpRefreshToken(userId);
        return true;
    }
    if (rawStatus === 'error') {
        store.updateTarget(userId, {
            lookupState: 'error',
            lookupErrorKind: 'lookupFailed'
        });
        return true;
    }
    if (
        rawStatus === 'pending' ||
        rawStatus === 'running' ||
        rawStatus === 'partial' ||
        rawStatus === ''
    ) {
        store.updateTarget(userId, { lookupState: 'running' });
        return false;
    }
    store.updateTarget(userId, {
        lookupState: 'error',
        lookupErrorKind: 'lookupUnknownStatus'
    });
    return true;
}

async function pollLookup(userId: string, version: number): Promise<void> {
    const runtime = runtimeOf(userId);
    if (runtime.lookupVersion !== version || runtime.lookupInFlight) {
        return;
    }
    runtime.lookupInFlight = true;
    try {
        const payload = await getLookupStatus(userId);
        if (runtime.lookupVersion !== version) {
            return;
        }
        runtime.lookupRetryAttempt = 0;
        const finished = applyLookupStatus(userId, payload || {});
        if (!finished) {
            scheduleLookupPoll(userId, version, LOOKUP_POLL_INTERVAL_MS);
        }
    } catch (error) {
        if (runtime.lookupVersion !== version) {
            return;
        }
        if (
            runtime.lookupRetryAttempt < MAX_POLL_RETRIES &&
            isRetryablePollError(error)
        ) {
            runtime.lookupRetryAttempt += 1;
            scheduleLookupPoll(
                userId,
                version,
                LOOKUP_POLL_RETRY_BASE_MS *
                    2 ** (runtime.lookupRetryAttempt - 1)
            );
            return;
        }
        useMobileCloudLookupStore.getState().updateTarget(userId, {
            lookupState: 'error',
            lookupErrorKind: 'pollFailed'
        });
    } finally {
        runtime.lookupInFlight = false;
    }
}

/**
 * 提交一份全量回溯工单：二次确认 → 提交 → 轮询进度（桌面 `submitLookup` 同口径）。
 * 失败只落错误种类（忙碌 / 授权 / 网络 / 未知状态），不重复提交。
 */
export async function startMobileCloudLookupJob({
    userId,
    displayName,
    confirm
}: {
    userId: string;
    displayName: string;
    confirm: MobileCloudConfirm;
}): Promise<void> {
    const store = useMobileCloudLookupStore.getState();
    const current = store.targetsById[userId];
    if (
        !canQueryCloud() ||
        current?.lookupSubmitting ||
        current?.lookupState === 'running'
    ) {
        return;
    }
    const runtime = runtimeOf(userId);
    runtime.lookupVersion += 1;
    const version = runtime.lookupVersion;
    clearTimer(runtime, 'lookup');
    runtime.lookupRetryAttempt = 0;
    runtime.lookupInFlight = false;
    store.updateTarget(userId, {
        lookupErrorKind: '',
        lookupProgress: null,
        lookupSubmitting: true
    });
    try {
        const ok = await requestConfirm(confirm, {
            titleKey: 'cloudlookup.lookup_confirm_title',
            descriptionKey: 'cloudlookup.lookup_confirm_description',
            descriptionParams: { name: displayName },
            confirmKey: 'cloudlookup.lookup_submit'
        });
        if (!ok || runtime.lookupVersion !== version) {
            return;
        }
        try {
            await triggerLookup(userId);
        } catch (error) {
            if (runtime.lookupVersion !== version) {
                return;
            }
            const data = getMobileDlcxApiErrorData(error) as Record<
                string,
                unknown
            > | null;
            const code = String(data?.code || '').toLowerCase();
            const kind = getMobileDlcxApiErrorKind(error);
            let errorKind: string;
            if (
                getMobileDlcxApiErrorStatus(error) === 409 ||
                code.includes('busy')
            ) {
                errorKind = 'lookupBusy';
            } else if (kind === 'unauthorized' || kind === 'forbidden') {
                errorKind = 'authorization';
            } else if (kind === 'network') {
                errorKind = 'network';
            } else if (kind === 'notFound') {
                // 隔离玩家返回 404：名单可知时给一句明确的「已被隔离」。
                const isolatedIds = await getMobileIsolatedUserIds();
                errorKind = isMobileUserIsolated(userId, isolatedIds)
                    ? 'lookupIsolated'
                    : 'lookupFailed';
            } else {
                errorKind = 'lookupFailed';
            }
            useMobileCloudLookupStore.getState().updateTarget(userId, {
                lookupState: 'error',
                lookupErrorKind: errorKind
            });
            return;
        }
        if (runtime.lookupVersion !== version) {
            return;
        }
        useMobileCloudLookupStore
            .getState()
            .updateTarget(userId, { lookupState: 'running' });
        scheduleLookupPoll(userId, version, LOOKUP_POLL_INTERVAL_MS);
    } finally {
        if (runtime.lookupVersion === version) {
            useMobileCloudLookupStore
                .getState()
                .updateTarget(userId, { lookupSubmitting: false });
        }
    }
}

/** 取消全量回溯（只停本地轮询）。 */
export function cancelMobileCloudLookupJob(userId: string): void {
    const runtime = runtimeOf(userId);
    runtime.lookupVersion += 1;
    runtime.lookupInFlight = false;
    clearTimer(runtime, 'lookup');
    useMobileCloudLookupStore.getState().updateTarget(userId, {
        lookupState: 'cancelled'
    });
}

/* ------------------------------------------------------------------ */
/* 历史                                                                 */
/* ------------------------------------------------------------------ */

function applyHistoryPayload(
    userId: string,
    payload: MobileCloudHistoryPayload,
    append: boolean,
    mergeLoadedPages: boolean
): void {
    const store = useMobileCloudLookupStore.getState();
    const current = store.targetsById[userId]?.history;
    const rows = payload.history ?? [];
    const entries = mergeLoadedPages
        ? mergeMobileCloudRows(rows, current?.entries ?? [])
        : append
          ? mergeMobileCloudRows(current?.entries ?? [], rows)
          : rows.slice();
    const patch: Parameters<typeof store.patchHistory>[1] = {
        entries,
        initialized: true,
        errorKind: '',
        failedOperation: ''
    };
    if (payload.user != null) {
        patch.user = payload.user;
    }
    if (Object.prototype.hasOwnProperty.call(payload, 'previous_names')) {
        patch.previousNames = Array.isArray(payload.previous_names)
            ? payload.previous_names
            : [];
    }
    if (typeof payload.archive === 'string') {
        patch.archive = payload.archive;
    }
    if (!mergeLoadedPages) {
        const nextCursor = normalizeMobileCloudNextCursor(payload.next_cursor);
        patch.nextCursor = nextCursor;
        patch.hasMore =
            payload.has_more === true &&
            (nextCursor !== null ||
                rows.length >= MOBILE_CLOUD_HISTORY_PAGE_SIZE);
        patch.pageCount = append ? (current?.pageCount ?? 1) + 1 : 1;
    }
    store.patchHistory(userId, patch);
}

function historyErrorKind(error: unknown): string {
    const kind = (error as { kind?: string })?.kind;
    return kind || getMobileDlcxApiErrorKind(error) || 'server';
}

/** 首屏历史（搜索 / 回溯完成后也走这里；已加载多页时与旧页合并去重）。 */
export async function loadMobileCloudHistory(userId: string): Promise<void> {
    const runtime = runtimeOf(userId);
    const history =
        useMobileCloudLookupStore.getState().targetsById[userId]?.history;
    if (!canQueryCloud() || runtime.historyInFlight) {
        return;
    }
    runtime.historySeq += 1;
    const seq = runtime.historySeq;
    const mergeLoadedPages = (history?.pageCount ?? 0) > 1;
    runtime.historyInFlight = true;
    useMobileCloudLookupStore
        .getState()
        .patchHistory(userId, { loading: true, errorKind: '' });
    try {
        const payload = await getUserHistory(
            userId,
            MOBILE_CLOUD_HISTORY_PAGE_SIZE,
            0
        );
        if (runtime.historySeq !== seq) {
            return;
        }
        if (!Array.isArray(payload?.history)) {
            throw Object.assign(
                new Error('History payload is missing its history array.'),
                { kind: 'server' }
            );
        }
        applyHistoryPayload(userId, payload, false, mergeLoadedPages);
    } catch (error) {
        if (runtime.historySeq !== seq) {
            return;
        }
        // 失败保留已加载的记录（桌面同口径：已有记录会保留，可重试）。
        useMobileCloudLookupStore.getState().patchHistory(userId, {
            errorKind: historyErrorKind(error),
            failedOperation: 'initial'
        });
    } finally {
        if (runtime.historySeq === seq) {
            runtime.historyInFlight = false;
            useMobileCloudLookupStore
                .getState()
                .patchHistory(userId, { loading: false });
        }
    }
}

/** 「加载更多」：按游标（否则按已加载条数）再取一页。 */
export async function loadMoreMobileCloudHistory(
    userId: string
): Promise<void> {
    const runtime = runtimeOf(userId);
    const history =
        useMobileCloudLookupStore.getState().targetsById[userId]?.history;
    if (
        !canQueryCloud() ||
        !history?.initialized ||
        !history.hasMore ||
        runtime.historyInFlight
    ) {
        return;
    }
    runtime.historySeq += 1;
    const seq = runtime.historySeq;
    const page = history.nextCursor || history.entries.length;
    runtime.historyInFlight = true;
    useMobileCloudLookupStore
        .getState()
        .patchHistory(userId, { loadingMore: true, errorKind: '' });
    try {
        const payload = await getUserHistory(
            userId,
            MOBILE_CLOUD_HISTORY_PAGE_SIZE,
            page
        );
        if (runtime.historySeq !== seq) {
            return;
        }
        if (!Array.isArray(payload?.history)) {
            throw Object.assign(
                new Error('History payload is missing its history array.'),
                { kind: 'server' }
            );
        }
        applyHistoryPayload(userId, payload, true, false);
    } catch (error) {
        if (runtime.historySeq !== seq) {
            return;
        }
        useMobileCloudLookupStore.getState().patchHistory(userId, {
            errorKind: historyErrorKind(error),
            failedOperation: 'more'
        });
    } finally {
        if (runtime.historySeq === seq) {
            runtime.historyInFlight = false;
            useMobileCloudLookupStore
                .getState()
                .patchHistory(userId, { loadingMore: false });
        }
    }
}

/** 重试：失败的是「加载更多」就重打那一页，否则重打首屏。 */
export function retryMobileCloudHistory(userId: string): void {
    const history =
        useMobileCloudLookupStore.getState().targetsById[userId]?.history;
    if (history?.failedOperation === 'more' && history.initialized) {
        void loadMoreMobileCloudHistory(userId);
        return;
    }
    void loadMobileCloudHistory(userId);
}

/* ------------------------------------------------------------------ */
/* 高频同行                                                             */
/* ------------------------------------------------------------------ */

/**
 * 高频同行（co-seen）：先取隔离名单（fail-closed），再取关系列表并按同处次数倒序。
 * 名单不可知（null）时**完全不展示**同行数据，只给「隔离名单暂不可用」。
 */
export async function loadMobileCloudCompanions(userId: string): Promise<void> {
    const runtime = runtimeOf(userId);
    if (!canQueryCloud() || runtime.companionsInFlight) {
        return;
    }
    runtime.companionsSeq += 1;
    const seq = runtime.companionsSeq;
    runtime.companionsInFlight = true;
    useMobileCloudLookupStore
        .getState()
        .patchCompanions(userId, { loading: true, errorKind: '' });
    try {
        const isolatedIds = await getMobileIsolatedUserIds();
        if (runtime.companionsSeq !== seq) {
            return;
        }
        if (isolatedIds === null) {
            useMobileCloudLookupStore.getState().patchCompanions(userId, {
                entries: [],
                isolationBlocked: true,
                initialized: true
            });
            return;
        }
        const payload = await getUserConnections(
            userId,
            MOBILE_CLOUD_COMPANIONS_LIMIT
        );
        if (runtime.companionsSeq !== seq) {
            return;
        }
        const rows = Array.isArray(payload?.results) ? payload.results : [];
        const entries = rows
            .filter(
                (row) =>
                    row?.other_id &&
                    !isolatedIds.has(String(row.other_id).trim().toLowerCase())
            )
            .slice()
            .sort(
                (a, b) =>
                    (Number(b.co_seen_count) || 0) -
                    (Number(a.co_seen_count) || 0)
            );
        useMobileCloudLookupStore.getState().patchCompanions(userId, {
            entries,
            isolationBlocked: false,
            initialized: true
        });
    } catch (error) {
        if (runtime.companionsSeq !== seq) {
            return;
        }
        useMobileCloudLookupStore.getState().patchCompanions(userId, {
            errorKind: getMobileDlcxApiErrorKind(error) || 'server'
        });
    } finally {
        if (runtime.companionsSeq === seq) {
            runtime.companionsInFlight = false;
            useMobileCloudLookupStore
                .getState()
                .patchCompanions(userId, { loading: false });
        }
    }
}

/* ------------------------------------------------------------------ */
/* 实例名册                                                             */
/* ------------------------------------------------------------------ */

/** 按 location 查询实例名册；隔离名单不可知时不渲染名册数据（fail-closed）。 */
export async function queryMobileCloudRoster(
    rawLocation: string
): Promise<void> {
    const location = String(rawLocation ?? '').trim();
    if (!canQueryCloud() || !location || rosterInFlight) {
        return;
    }
    rosterSeq += 1;
    const seq = rosterSeq;
    rosterInFlight = true;
    useMobileCloudLookupStore
        .getState()
        .patchRoster({ location, loading: true, errorKind: '' });
    try {
        const isolatedIds = await getMobileIsolatedUserIds();
        if (rosterSeq !== seq) {
            return;
        }
        if (isolatedIds === null) {
            useMobileCloudLookupStore.getState().patchRoster({
                entries: [],
                isolationBlocked: true,
                initialized: true
            });
            return;
        }
        const payload = await getInstanceRoster(
            location,
            MOBILE_CLOUD_ROSTER_LIMIT
        );
        if (rosterSeq !== seq) {
            return;
        }
        const rows = Array.isArray(payload?.results) ? payload.results : [];
        useMobileCloudLookupStore.getState().patchRoster({
            entries: rows.filter(
                (row) =>
                    row?.user_id &&
                    !isolatedIds.has(String(row.user_id).trim().toLowerCase())
            ),
            isolationBlocked: false,
            initialized: true
        });
    } catch (error) {
        if (rosterSeq !== seq) {
            return;
        }
        useMobileCloudLookupStore.getState().patchRoster({
            errorKind: getMobileDlcxApiErrorKind(error) || 'server'
        });
    } finally {
        if (rosterSeq === seq) {
            rosterInFlight = false;
            useMobileCloudLookupStore
                .getState()
                .patchRoster({ loading: false });
        }
    }
}

/* ------------------------------------------------------------------ */
/* 生命周期                                                             */
/* ------------------------------------------------------------------ */

/**
 * 重新进入页面时按镜像续轮询（搜索仍在跑 / 回溯工单仍在跑）。
 * 页面离开时调 `stopMobileCloudLookupPolling`，轮询不无限期挂在后台。
 */
export function resumeMobileCloudLookupPolling(): void {
    if (!canQueryCloud()) {
        return;
    }
    const state = useMobileCloudLookupStore.getState();
    for (const userId of state.targets) {
        const target = state.targetsById[userId];
        if (!target) {
            continue;
        }
        const runtime = runtimeOf(userId);
        if (
            (target.searchState === 'pending' ||
                target.searchState === 'partial') &&
            target.searchId
        ) {
            runtime.searchVersion += 1;
            const version = runtime.searchVersion;
            clearTimer(runtime, 'search');
            runtime.searchRetryAttempt = 0;
            runtime.searchInFlight = false;
            void pollSearch(userId, version);
        }
        if (target.lookupState === 'running') {
            runtime.lookupVersion += 1;
            const version = runtime.lookupVersion;
            clearTimer(runtime, 'lookup');
            runtime.lookupRetryAttempt = 0;
            runtime.lookupInFlight = false;
            void pollLookup(userId, version);
        }
    }
}

/**
 * 页面离开：停掉全部轮询并让在途的轮询响应作废（不改镜像里的状态）。
 *
 * 历史 / 同行 / 名册这类一次性请求**不拦**：它们完成时把结果写回镜像，
 * 用户回到页面时直接看到（轮询才是需要停的长跑）。
 */
export function stopMobileCloudLookupPolling(): void {
    // 先复制一份 key：`stopTargetPolling` 会从 `runtimes` 里删掉当前账号，
    // 不能边迭代边改（用 `Array.from` 而不是展开，`oxlint` 的 no-useless-spread 会拦后者）。
    for (const userId of Array.from(runtimes.keys())) {
        stopTargetPolling(userId);
    }
}

/** 登出 / 换账号 / 换视角时清空镜像（迟到的旧结果全部作废）。 */
export function resetMobileCloudLookup(): void {
    for (const userId of Array.from(runtimes.keys())) {
        stopTargetPolling(userId);
    }
    runtimes.clear();
    rosterSeq += 1;
    rosterInFlight = false;
    useMobileCloudLookupStore.getState().reset();
}
