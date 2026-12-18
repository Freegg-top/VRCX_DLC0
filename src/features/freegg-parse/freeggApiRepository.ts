import { commands } from '@/platform/tauri/bindings';

/**
 * freegg 网站接口的调用层。
 *
 * 「视频/直播解析」「歌单/单曲解析」两个页面的数据都来自 freegg 网站。请求一律
 * 经由程序侧的 `app__freegg_api_request` 发出：它会套用用户设置的代理，登录后
 * 自动带上网站账号的登录状态，并且只放行这两个功能用到的接口路径。
 *
 * 网站接口走直连域名 `https://api.freegg.top`（与程序侧 `FREEGG_API_BASE_URL`
 * 一致）：网站主域名经过加速通道，通道到服务器不稳时请求会卡几十秒。
 */

/**
 * 网站接口的域名。给 VRChat 播放器、录制任务用的播放地址也用它拼；
 * 浏览器里打开的网页链接仍然用网站主域名。
 */
export const FREEGG_ORIGIN = 'https://api.freegg.top';

/** 网站返回了错误（HTTP 非 2xx，或响应体里 `success: false`）。 */
export class FreeggApiError extends Error {
    status: number;

    constructor(status: number, message: string) {
        super(message);
        this.name = 'FreeggApiError';
        this.status = status;
    }
}

export type FreeggLoginInput = {
    username: string;
    password: string;
    remember: boolean;
};

export type FreeggSessionState = {
    loggedIn: boolean;
    username?: string | null;
    message?: string | null;
};

type FreeggRequestInput = {
    method: 'GET' | 'POST';
    /** 以 `/` 开头的路径，可带查询串。 */
    path: string;
    body?: unknown;
    /** 是否带上网站账号的登录状态，默认带上。 */
    auth?: boolean;
};

type FreeggRawResponse = {
    status: number;
    data: string;
};

function decodeMessage(data: string): string | null {
    try {
        const json: unknown = JSON.parse(data);
        if (
            json &&
            typeof json === 'object' &&
            typeof (json as { message?: unknown }).message === 'string'
        ) {
            return (json as { message: string }).message;
        }
    } catch {
        // 响应体不是 JSON（例如网关返回的纯文本）：没有可用的提示文案。
    }
    return null;
}

/** 发一次请求，原样返回状态码与响应体文本；非 2xx 不抛错。 */
export async function freeggRequest({
    method,
    path,
    body,
    auth = true
}: FreeggRequestInput): Promise<FreeggRawResponse> {
    return commands.appFreeggApiRequest({
        method,
        path,
        body: body === undefined ? null : JSON.stringify(body),
        auth
    });
}

/**
 * 网站经过 CDN 回源，空闲一段时间后的第一次请求经常回 52x（源站连接超时），
 * 紧接着重试就能成功。这类状态码自动重试一次，免得用户每次都要手动再点。
 */
const GATEWAY_TIMEOUT_STATUSES: readonly number[] = [522, 523, 524];
/** 两次重试之间的等待：源站冷启动可能要连着两次才通。 */
const GATEWAY_RETRY_DELAYS_MS: readonly number[] = [700, 1500];
const GATEWAY_TIMEOUT_ERROR_PATTERN = /HTTP 52[234]\b/;

function isGatewayTimeoutStatus(status: number): boolean {
    return GATEWAY_TIMEOUT_STATUSES.includes(status);
}

function delay(ms: number): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, ms);
    });
}

/** 单次请求的额外选项。 */
export type FreeggRequestOptions = {
    /**
     * 网关超时（52x）时是否自动重试，默认重试。
     *
     * 不幂等的操作要关掉：网关超时时源站可能已经执行成功，自动重试会再执行一遍，
     * 而前端拿不到第一次的结果（例如新建自选歌单后拿不到它的 id）。
     */
    retry?: boolean;
};

async function requestJson<T>(
    method: 'GET' | 'POST',
    path: string,
    body: unknown,
    auth: boolean,
    retry = true
): Promise<T> {
    let response = await freeggRequest({ method, path, body, auth });
    for (const retryDelay of retry ? GATEWAY_RETRY_DELAYS_MS : []) {
        if (!isGatewayTimeoutStatus(response.status)) {
            break;
        }
        await delay(retryDelay);
        response = await freeggRequest({ method, path, body, auth });
    }
    let json: unknown = null;
    try {
        json = JSON.parse(response.data);
    } catch {
        // 非 JSON 响应按「没有数据」处理，由下面的状态码判断给出提示。
    }
    const record =
        json && typeof json === 'object'
            ? (json as Record<string, unknown>)
            : null;
    if (
        response.status < 200 ||
        response.status >= 300 ||
        record?.success === false
    ) {
        throw new FreeggApiError(
            response.status,
            decodeMessage(response.data) ?? `HTTP ${response.status}`
        );
    }
    return record as T;
}

/** GET 一个 JSON 接口；出错时抛 `FreeggApiError`（带网站的提示文案）。 */
export function freeggGet<T>(
    path: string,
    auth = true,
    options?: FreeggRequestOptions
): Promise<T> {
    return requestJson<T>('GET', path, undefined, auth, options?.retry ?? true);
}

/** POST 一个 JSON 接口；出错时抛 `FreeggApiError`（带网站的提示文案）。 */
export function freeggPost<T>(
    path: string,
    body: unknown,
    auth = true,
    options?: FreeggRequestOptions
): Promise<T> {
    return requestJson<T>('POST', path, body, auth, options?.retry ?? true);
}

/** 登录 freegg 网站账号；登录态由程序侧保存，供之后需要登录的接口使用。 */
export async function freeggLogin(
    input: FreeggLoginInput
): Promise<FreeggSessionState> {
    try {
        return (await commands.appFreeggLogin(input)) as FreeggSessionState;
    } catch (error) {
        // 程序侧遇到网关超时会直接报错（文案里带 HTTP 52x）：与其它接口一样自动重试一次。
        if (!(
            error instanceof Error &&
            GATEWAY_TIMEOUT_ERROR_PATTERN.test(error.message)
        )) {
            throw error;
        }
        await delay(GATEWAY_RETRY_DELAYS_MS[0]);
        return (await commands.appFreeggLogin(input)) as FreeggSessionState;
    }
}

/** 退出 freegg 网站账号（清除本地保存的登录态）。 */
export async function freeggLogout(): Promise<void> {
    await commands.appFreeggLogout();
}

/** 本地记录的登录状态（不发网络请求）。 */
export async function freeggSessionGet(): Promise<FreeggSessionState> {
    return (await commands.appFreeggSessionGet()) as FreeggSessionState;
}

/** 把网站接口返回的相对地址补成完整地址。 */
export function freeggUrl(path: string): string {
    return `${FREEGG_ORIGIN}${path}`;
}
