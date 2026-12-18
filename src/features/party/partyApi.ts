// 「一起听 / 一起看」的云端接口封装（`https://api.freegg.top/v1/party/...`）。
//
// 所有请求都走现有的 Tauri 命令 `app__web_execute_external`（Rust 侧出网，仅 https +
// Bearer 授权、只放行 GET / POST）。这里只做三件事：拼地址与请求体、带上鉴权头、
// 把 HTTP 状态码映射成 `PartyApiError`。
//
// 凭证有两类：登记前用 DLCX 云端的 Token / 卡密；登记后用 `POST /presence` 拿到的
// `party_token`（`p_` 开头）；进了房间后房间内的接口用 `member_token`。调用方
// （`partyService`）负责挑对凭证，这里只原样放进 `Authorization: Bearer <凭证>`。
//
// 与 `dlcxApiService` 的区别：这里**不回写**全局 license 状态 —— 房间内接口用
// `p_` 短期凭证，401 不代表卡密失效。

import { commands } from '@/platform/tauri/bindings';
import { DLCX_API_BASE, useDLCXSettingsStore } from '@/state/dlcxSettingsStore';

import type {
    PartyEvent,
    PartyInvite,
    PartyKind,
    PartyPresence,
    PartyRoom,
    PartySharedState
} from './partyTypes';

/** 云端根路径下的接口前缀。 */
export const PARTY_API_PREFIX = '/v1/party';

/**
 * 长轮询的 `wait_seconds`。
 *
 * 出网通道（`crates/vrchat-client/src/web_client.rs` 的 `build_http_client_with_redirects`）
 * 只设了 `connect_timeout(10s)` 与 `read_timeout(30s)`，没有整请求超时；`read_timeout`
 * 管的是「两次读之间能空闲多久」，长轮询挂起期间服务端一个字节都不发，所以必须小于 30 秒。
 * 取 12 秒：低于读超时的一半，给 TLS 握手、代理与 GC 留足余量。
 */
export const PARTY_LONG_POLL_WAIT_SECONDS = 12;

/** 批量查询在线状态时单次请求的 id 上限（服务端限制）。 */
export const PARTY_LOOKUP_BATCH_SIZE = 200;

export type PartyApiErrorKind =
    | 'unauthorized'
    | 'forbidden'
    | 'notFound'
    | 'conflict'
    | 'gone'
    | 'payloadTooLarge'
    | 'rateLimited'
    | 'server'
    | 'network'
    | 'notConfigured';

export class PartyApiError extends Error {
    readonly status: number;
    readonly kind: PartyApiErrorKind;
    data: unknown;

    constructor(
        status: number,
        kind: PartyApiErrorKind,
        message: string,
        options?: ErrorOptions
    ) {
        super(message, options);
        this.name = 'PartyApiError';
        this.status = status;
        this.kind = kind;
        this.data = null;
    }
}

export function isPartyApiError(value: unknown): value is PartyApiError {
    return value instanceof PartyApiError;
}

export function partyApiErrorKind(value: unknown): PartyApiErrorKind | null {
    return isPartyApiError(value) ? value.kind : null;
}

export type PartyTransportRequest = {
    url: string;
    method: 'GET' | 'POST';
    headers: Record<string, string>;
    body?: string;
};

export type PartyTransportResponse = {
    status: number;
    data: string;
};

/** 出网通道（测试里换成假实现）。 */
export type PartyTransport = (
    request: PartyTransportRequest
) => Promise<PartyTransportResponse>;

export type PartyApiDeps = {
    transport: PartyTransport;
    getApiBase: () => string;
    getLicenseKey: () => string;
};

type QueryParams = Record<string, string | number>;

type RequestOptions = {
    method?: 'GET' | 'POST';
    query?: QueryParams;
    body?: unknown;
    credential?: string | null;
};

function buildUrl(base: string, path: string, query: QueryParams): string {
    const url = new URL(
        `${base.replace(/\/+$/, '')}${PARTY_API_PREFIX}${path}`
    );
    for (const [key, value] of Object.entries(query)) {
        url.searchParams.set(key, String(value));
    }
    return url.toString();
}

function statusToErrorKind(status: number): PartyApiErrorKind {
    switch (status) {
        case 401:
            return 'unauthorized';
        case 403:
            return 'forbidden';
        case 404:
            return 'notFound';
        case 409:
            // 登记时这个 VRChat 身份已经绑在另一个云端凭证上
            return 'conflict';
        case 410:
            return 'gone';
        case 413:
            return 'payloadTooLarge';
        case 429:
            return 'rateLimited';
        default:
            return 'server';
    }
}

function parseBody(data: string): unknown {
    try {
        return JSON.parse(data);
    } catch {
        return null;
    }
}

async function request<T>(
    deps: PartyApiDeps,
    path: string,
    options: RequestOptions = {}
): Promise<T> {
    const credential = String(options.credential ?? '').trim();
    const license = String(deps.getLicenseKey() || '').trim();
    const token = credential || license;
    if (!token) {
        throw new PartyApiError(
            0,
            'notConfigured',
            'party credential is not configured'
        );
    }
    let url: string;
    try {
        url = buildUrl(deps.getApiBase(), path, options.query ?? {});
    } catch (error) {
        throw new PartyApiError(
            0,
            'notConfigured',
            'party api base is not a valid URL',
            { cause: error }
        );
    }
    const method = options.method ?? 'GET';
    const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`
    };
    let body: string | undefined;
    if (options.body !== undefined) {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(options.body);
    }
    let response: PartyTransportResponse;
    try {
        response = await deps.transport({ url, method, headers, body });
    } catch (error) {
        // 网络层错误在 Rust 侧被归一成命令失败，不带 HTTP 状态码
        throw new PartyApiError(0, 'network', `party request failed: ${url}`, {
            cause: error
        });
    }
    if (response.status < 200 || response.status >= 300) {
        const error = new PartyApiError(
            response.status,
            statusToErrorKind(response.status),
            `party server returned status ${response.status}`
        );
        error.data = parseBody(String(response.data));
        throw error;
    }
    const parsed = parseBody(String(response.data));
    if (parsed === null || typeof parsed !== 'object') {
        throw new PartyApiError(
            response.status,
            'server',
            'party server returned invalid JSON'
        );
    }
    return parsed as T;
}

/** 把 id 列表切成每批不超过 `size` 个（去重、去空）。 */
export function chunkUserIds(
    userIds: readonly string[],
    size: number = PARTY_LOOKUP_BATCH_SIZE
): string[][] {
    const limit = Math.max(1, Math.trunc(size));
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const raw of userIds) {
        const id = String(raw ?? '').trim();
        if (!id || seen.has(id)) {
            continue;
        }
        seen.add(id);
        unique.push(id);
    }
    const chunks: string[][] = [];
    for (let start = 0; start < unique.length; start += limit) {
        chunks.push(unique.slice(start, start + limit));
    }
    return chunks;
}

export type PartyPresenceInput = {
    user_id: string;
    display_name: string;
    avatar_url: string;
    consent: true;
};

export type PartyPresenceResult = {
    party_token: string;
    expires_in: number;
    heartbeat_seconds: number;
};

export type PartyRoomResult = {
    room: PartyRoom;
    member_token: string;
};

export type PartyEventsResult = {
    events: PartyEvent[];
    room: PartyRoom;
};

export type PartyApi = ReturnType<typeof createPartyApi>;

/**
 * 接口集合。`credential` 一律显式传：登记 / 收件箱 / 创建 / 加入用用户凭证
 * （`party_token` 或卡密），房间内接口用 `member_token`。
 */
export function createPartyApi(deps: PartyApiDeps) {
    return {
        /** 登记在线（也是心跳：定时重复登记以续期 `party_token`）。 */
        registerPresence(
            input: PartyPresenceInput,
            credential?: string | null
        ): Promise<PartyPresenceResult> {
            return request(deps, '/presence', {
                method: 'POST',
                body: input,
                credential
            });
        },

        /** 下线（停止登记）。 */
        presenceOffline(credential?: string | null): Promise<{ ok: true }> {
            return request(deps, '/presence/offline', {
                method: 'POST',
                credential
            });
        },

        /** 批量查询哪些 id 已登记在线（单次最多 200 个）。 */
        async lookupPresence(
            userIds: string[],
            credential?: string | null
        ): Promise<PartyPresence[]> {
            const result = await request<{ online: PartyPresence[] }>(
                deps,
                '/presence/lookup',
                { method: 'POST', body: { user_ids: userIds }, credential }
            );
            return Array.isArray(result.online) ? result.online : [];
        },

        /** 超过 200 个 id 时分批查询并合并（按首次出现顺序去重）。 */
        async lookupPresenceBatched(
            userIds: readonly string[],
            credential?: string | null
        ): Promise<PartyPresence[]> {
            const merged: PartyPresence[] = [];
            const seen = new Set<string>();
            for (const chunk of chunkUserIds(userIds)) {
                const online = await this.lookupPresence(chunk, credential);
                for (const entry of online) {
                    const id = String(entry?.user_id ?? '');
                    if (!id || seen.has(id)) {
                        continue;
                    }
                    seen.add(id);
                    merged.push(entry);
                }
            }
            return merged;
        },

        /** 收件箱；`waitSeconds > 0` 时没有邀请就挂起到超时。 */
        getInbox(
            options: { waitSeconds?: number } = {},
            credential?: string | null
        ): Promise<{ invites: PartyInvite[] }> {
            return request(deps, '/inbox', {
                query: { wait_seconds: options.waitSeconds ?? 0 },
                credential
            });
        },

        /** 创建房间；`state` 是房主当前的播放状态。 */
        createRoom(
            input: { kind: PartyKind; title: string; state?: PartySharedState },
            credential?: string | null
        ): Promise<PartyRoomResult> {
            return request(deps, '/rooms', {
                method: 'POST',
                body: input,
                credential
            });
        },

        /**
         * 读取房间摘要。**只有房间成员能调用**（非成员 403），所以加入房间前不要用它
         * 探房间 —— 房间对象从 `createRoom` / `joinRoom` / `acceptInvite` 的返回值拿。
         */
        getRoom(
            roomId: string,
            memberToken: string
        ): Promise<{ room: PartyRoom }> {
            return request(deps, `/rooms/${encodeURIComponent(roomId)}`, {
                credential: memberToken
            });
        },

        joinRoom(
            roomId: string,
            credential?: string | null
        ): Promise<PartyRoomResult> {
            return request(deps, `/rooms/${encodeURIComponent(roomId)}/join`, {
                method: 'POST',
                credential
            });
        },

        leaveRoom(roomId: string, memberToken: string): Promise<{ ok: true }> {
            return request(deps, `/rooms/${encodeURIComponent(roomId)}/leave`, {
                method: 'POST',
                credential: memberToken
            });
        },

        /** 邀请某个在线用户；目标不在线 404，60 秒内重复邀请 429。 */
        invite(
            roomId: string,
            toUserId: string,
            memberToken: string
        ): Promise<{ invite: PartyInvite }> {
            return request(
                deps,
                `/rooms/${encodeURIComponent(roomId)}/invite`,
                {
                    method: 'POST',
                    body: { to_user_id: toUserId },
                    credential: memberToken
                }
            );
        },

        acceptInvite(
            inviteId: string,
            credential?: string | null
        ): Promise<PartyRoomResult> {
            return request(
                deps,
                `/invites/${encodeURIComponent(inviteId)}/accept`,
                {
                    method: 'POST',
                    credential
                }
            );
        },

        declineInvite(
            inviteId: string,
            credential?: string | null
        ): Promise<{ ok: true }> {
            return request(
                deps,
                `/invites/${encodeURIComponent(inviteId)}/decline`,
                { method: 'POST', credential }
            );
        },

        /** 发送房间事件；payload 超过 16KB 服务端返回 413。 */
        postEvent(
            roomId: string,
            input: { type: string; payload: unknown; client_seq: number },
            memberToken: string
        ): Promise<{ event: PartyEvent }> {
            return request(
                deps,
                `/rooms/${encodeURIComponent(roomId)}/events`,
                {
                    method: 'POST',
                    body: input,
                    credential: memberToken
                }
            );
        },

        /** 拉取房间事件（长轮询）；同时带回房间摘要。 */
        getEvents(
            roomId: string,
            options: { since: number; waitSeconds?: number },
            memberToken: string
        ): Promise<PartyEventsResult> {
            return request(
                deps,
                `/rooms/${encodeURIComponent(roomId)}/events`,
                {
                    query: {
                        since: options.since,
                        wait_seconds: options.waitSeconds ?? 0
                    },
                    credential: memberToken
                }
            );
        },

        /** 房主更新共享状态；服务端会广播一条 `state` 事件。 */
        setRoomState(
            roomId: string,
            state: PartySharedState | null,
            memberToken: string
        ): Promise<{ state_rev: number }> {
            return request(deps, `/rooms/${encodeURIComponent(roomId)}/state`, {
                method: 'POST',
                body: { state },
                credential: memberToken
            });
        }
    };
}

const defaultTransport: PartyTransport = async (request) => {
    const response = await commands.appWebExecuteExternal({
        url: request.url,
        method: request.method,
        headers: request.headers,
        body: request.body ?? null
    });
    return { status: response.status, data: String(response.data ?? '') };
};

/** 应用里用的实例（云端地址与卡密取自 DLCX 设置）。 */
export const partyApi = createPartyApi({
    transport: defaultTransport,
    getApiBase() {
        const base = String(
            useDLCXSettingsStore.getState().apiBase || ''
        ).trim();
        return base || DLCX_API_BASE;
    },
    getLicenseKey() {
        return String(useDLCXSettingsStore.getState().licenseKey || '').trim();
    }
});

/** 当前是否配置了云端 Token / 卡密（没配就不登记、不轮询）。 */
export function hasPartyLicense(): boolean {
    return Boolean(
        String(useDLCXSettingsStore.getState().licenseKey || '').trim()
    );
}
