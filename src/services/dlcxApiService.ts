// DLCX 云端 API 客户端 (移植自旧版 dlcxApi.js)。
// 所有请求走 app__web_execute_external (Rust 侧代理出网, 仅 https + Bearer 授权,
// 天然无 CORS 问题), 六态错误统一走 DLCXApiError。

import {
    commands,
    type ExternalApiExecuteResponse
} from '@/platform/tauri/bindings';
import {
    DLCX_API_BASE,
    useDLCXSettingsStore,
    type DLCXLicenseStatus
} from '@/state/dlcxSettingsStore';

/**
 * DLCX API 统一错误. kind 供上层分支处理:
 * notConfigured 引导去配置 license, unauthorized/forbidden 提示授权问题,
 * notFound 目标不存在, network 出网失败, server 其余服务端异常。
 */
export type DLCXApiErrorKind =
    | 'unauthorized'
    | 'forbidden'
    | 'notFound'
    | 'server'
    | 'network'
    | 'notConfigured';

export class DLCXApiError extends Error {
    readonly status: number;
    readonly kind: DLCXApiErrorKind;
    data: unknown;

    constructor(
        status: number,
        kind: DLCXApiErrorKind,
        message: string,
        options?: ErrorOptions
    ) {
        super(message, options);
        this.name = 'DLCXApiError';
        this.status = status;
        this.kind = kind;
        this.data = null;
    }
}

/** 当前配置的云端 API 根地址, 留空回退内置默认值。 */
export function getApiBase(): string {
    const base = String(useDLCXSettingsStore.getState().apiBase || '').trim();
    return (base || DLCX_API_BASE).replace(/\/+$/, '');
}

type QueryParams = Record<string, string | number>;

/**
 * 组装请求 URL. query 值经 URLSearchParams 编码 (location 中的冒号会转为 %3A)。
 * path 参数必须已经 encodeURIComponent。
 */
function buildUrl(path: string, query: QueryParams = {}): string {
    const url = new URL(getApiBase() + path);
    for (const [key, value] of Object.entries(query)) {
        url.searchParams.set(key, String(value));
    }
    return url.toString();
}

/** 当前 license key (trim 后)。 */
function getLicenseKey(): string {
    return String(useDLCXSettingsStore.getState().licenseKey || '').trim();
}

function setLicenseStatus(status: DLCXLicenseStatus) {
    useDLCXSettingsStore.getState().setLicenseStatus(status);
}

function isDLCXApiError(value: unknown): value is DLCXApiError {
    return value instanceof DLCXApiError;
}

export function getDLCXApiErrorKind(value: unknown): string {
    return isDLCXApiError(value) ? value.kind : '';
}

export function getDLCXApiErrorData(value: unknown): unknown {
    return isDLCXApiError(value) ? value.data : null;
}

export function getDLCXApiErrorStatus(value: unknown): number {
    return isDLCXApiError(value) ? value.status : 0;
}

type RequestOptions = {
    method?: 'GET' | 'POST';
    body?: unknown;
};

/**
 * 发送带 Bearer license 的请求并统一映射状态码。
 * 401/403 时同步回写全局 license 状态, 200 视为 license 有效。
 */
async function request<T = unknown>(
    path: string,
    query: QueryParams = {},
    options: RequestOptions = {}
): Promise<T> {
    const license = getLicenseKey();
    if (!license) {
        throw new DLCXApiError(
            0,
            'notConfigured',
            'DLCX license key is not configured'
        );
    }
    let url: string;
    try {
        url = buildUrl(path, query);
    } catch (error) {
        // 非法 apiBase (如手滑填入非 URL 文本) → 统一映射为 notConfigured, 不抛裸 TypeError
        throw new DLCXApiError(
            0,
            'notConfigured',
            'DLCX apiBase is not a valid URL',
            { cause: error }
        );
    }
    let response: ExternalApiExecuteResponse;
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
        // 网络层错误在 Rust 侧被归一为命令失败, 不携带 HTTP 状态码
        throw new DLCXApiError(0, 'network', `DLCX request failed: ${url}`, {
            cause: error
        });
    }
    if (response.status === 401) {
        setLicenseStatus('invalid');
        throw new DLCXApiError(
            401,
            'unauthorized',
            'DLCX license key is invalid'
        );
    }
    if (response.status === 403) {
        setLicenseStatus('expired');
        throw new DLCXApiError(
            403,
            'forbidden',
            'DLCX license key is revoked or expired'
        );
    }
    if (response.status === 404) {
        throw new DLCXApiError(
            404,
            'notFound',
            `DLCX target not found: ${path}`
        );
    }
    if (response.status !== 200) {
        const apiError = new DLCXApiError(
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
        throw new DLCXApiError(
            response.status,
            'server',
            'DLCX returned invalid JSON',
            { cause: error }
        );
    }
}

/** 历史记录分页游标: 数字为旧版 offset；游标对象优先使用 before_at/before_location。 */
export type HistoryCursor = {
    at: string;
    location: string;
};

export type DLCXHistoryEntry = {
    at?: string;
    detected_at?: string;
    location?: string;
    world_id?: string;
    instance_id?: string;
    world?: { id?: string; name?: string } | string;
    raw?: Record<string, unknown> | null;
    [key: string]: unknown;
};

export type DLCXHistoryPayload = {
    user?: Record<string, unknown> | null;
    history?: DLCXHistoryEntry[];
    previous_names?: DLCXPreviousName[];
    archive?: string;
    count?: number;
    has_more?: boolean;
    next_cursor?: { at: string; location: string } | null;
};

export type DLCXPreviousName = {
    display_name?: string;
    first_seen?: string;
    last_seen?: string;
    observations?: number;
};

/**
 * 查询单个玩家的全站观测历史。
 * User 不存在时 kind 为 notFound (HTTP 404)。
 */
export async function getUserHistory(
    userId: string,
    limit = 200,
    offsetOrCursor: number | HistoryCursor | null = 0
): Promise<DLCXHistoryPayload> {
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
    return request<DLCXHistoryPayload>(
        `/v1/user/${encodeURIComponent(userId)}/history`,
        query
    );
}

/** 读取 license 剩余额度 (如 search_remaining)。 */
export async function getLicenseInfo(): Promise<{
    search_remaining?: number | null;
    [key: string]: unknown;
}> {
    return request('/v1/license/info');
}

export type DLCXSearchStatus =
    | 'pending'
    | 'running'
    | 'partial'
    | 'done'
    | 'error';

/** 创建单个玩家的轻量异步搜索，返回 search_id 与初始状态。隔离玩家时 404。 */
export async function createSearch(
    userId: string
): Promise<{ search_id: string; status: DLCXSearchStatus }> {
    return request(
        `/v1/user/${encodeURIComponent(userId)}/search`,
        {},
        {
            method: 'POST'
        }
    );
}

/** 按搜索 ID 查询轻量搜索状态、进度和 partial/done 结果。 */
export async function getSearchStatus(searchId: string): Promise<{
    id: string;
    user_id: string;
    status: DLCXSearchStatus;
    progress: unknown;
    result?: DLCXHistoryPayload;
}> {
    return request(`/v1/search/${encodeURIComponent(searchId)}`);
}

/** 提交单个玩家的全量异步回溯工单 (查询区块)。隔离玩家时 404。 */
export async function triggerLookup(userId: string): Promise<unknown> {
    return request(
        `/v1/user/${encodeURIComponent(userId)}/lookup`,
        {},
        { method: 'POST' }
    );
}

/** 查询单个玩家的异步回溯进度与结果。 */
export async function getLookupStatus(userId: string): Promise<unknown> {
    return request(`/v1/user/${encodeURIComponent(userId)}/lookup-status`);
}

/** 查询管理员隔离名单, 供客户端在展示云端数据前统一过滤。 */
export async function getIsolatedUsers(): Promise<{ user_ids?: string[] }> {
    return request('/v1/isolated');
}

export type DLCXConnectionEntry = {
    other_id: string;
    display_name: string;
    avatar_url: string;
    instance_id: string;
    co_seen_count: number;
    first_seen: string;
    last_seen: string;
};

/** 查询单个玩家的同处 (co-seen) 关系列表。 */
export async function getUserConnections(
    userId: string,
    limit = 50
): Promise<{ results: DLCXConnectionEntry[] }> {
    return request(`/v1/connections/${encodeURIComponent(userId)}`, { limit });
}

export type DLCXRosterEntry = {
    user_id: string;
    display_name: string;
    at: string;
    location: string;
    world_id: string;
};

/**
 * 查询某实例内的观测名单. loc 为完整 location (如 wrld_xxx:12345), 冒号自动 URL 编码；
 * 不存在的 loc 返回 200 + 空 results。display_name 可能为空串 (UI 须兜底显示 user_id)。
 */
export async function getInstanceRoster(
    loc: string,
    limit = 200
): Promise<{ results: DLCXRosterEntry[] }> {
    return request(`/v1/instance/${encodeURIComponent(loc)}`, { limit });
}

function mapProbeStatus(status: number): DLCXLicenseStatus {
    if (status === 200) {
        return 'ok';
    }
    if (status === 401) {
        return 'invalid';
    }
    if (status === 403) {
        return 'expired';
    }
    return 'offline';
}

/**
 * License 认证探测: 借一个不存在的观测 world (契约保证 200 + 空名单) 发轻量请求，
 * 按状态码映射 license 状态并写回 store, 不抛错。
 * 未配置 license 时不发请求, 直接记为 invalid。
 */
export async function probeLicense(): Promise<DLCXLicenseStatus> {
    const license = getLicenseKey();
    if (!license) {
        setLicenseStatus('invalid');
        return 'invalid';
    }
    setLicenseStatus('checking');
    let result: DLCXLicenseStatus;
    try {
        const response = await commands.appWebExecuteExternal({
            url: buildUrl(
                `/v1/instance/${encodeURIComponent('wrld_dlcx-probe:0')}`,
                {
                    limit: 1
                }
            ),
            method: 'GET',
            headers: { Authorization: `Bearer ${license}` }
        });
        result = mapProbeStatus(response.status);
    } catch {
        result = 'offline';
    }
    setLicenseStatus(result);
    return result;
}
