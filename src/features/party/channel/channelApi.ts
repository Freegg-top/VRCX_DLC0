// 「频道」的云端接口封装（`https://api.freegg.top/v1/party/...`）。
//
// 所有请求都走现有的 Tauri 命令 `app__web_execute_external`（Rust 侧出网，仅 https +
// Bearer 授权）。这里只做三件事：拼地址与请求体、带上鉴权头、把 HTTP 状态码映射成
// `ChannelApiError`。
//
// 凭证有两类：登记前用 DLCX 云端的 Token / 卡密；登记后用 `POST /presence` 拿到的
// `party_token`（`p_` 开头）；进了频道后频道内的接口用加入频道时下发的 `memberToken`。
// 调用方（`channelController`）负责挑对凭证，这里只原样放进 `Authorization: Bearer <凭证>`。
//
// 错误码：400 → `unknown`，401 → `unauthorized`（控制器据此重新登记），403 → `forbidden`
// （`host_only` / `not_in_stage` 单独映射），
// 404 → `not_found`（邀请接口的 404 `target_offline` 单独映射），409 → `conflict`
// （`target_outdated` 单独映射），410 → `gone`，413 → `too_large`，429 → `rate_limited`，
// 网络错误 → `network`。

import { commands } from '@/platform/tauri/bindings';
import { DLCX_API_BASE, useDLCXSettingsStore } from '@/state/dlcxSettingsStore';

import type {
    ChannelEvent,
    ChannelEventsResponse,
    ChannelImageRef,
    ChannelInvite,
    ChannelJoinResult,
    ChannelPresence,
    ChannelReportBody,
    ChannelSnapshot,
    ChannelStageKind,
    ChannelVipSongPolicy,
    InboxInvite
} from './channelProtocol';
import type { ChannelErrorCode } from './channelStore';

/** 云端根路径下的接口前缀。 */
export const CHANNEL_API_PREFIX = '/v1/party';

/**
 * 长轮询的 `wait_seconds`。
 *
 * 出网通道（`crates/vrchat-client/src/web_client.rs` 的 `build_http_client_with_redirects`）
 * 只设了 `connect_timeout(10s)` 与 `read_timeout(30s)`，没有整请求超时；`read_timeout`
 * 管的是「两次读之间能空闲多久」，长轮询挂起期间服务端一个字节都不发，所以必须小于 30 秒。
 * 取 12 秒：低于读超时的一半，给 TLS 握手、代理与 GC 留足余量。
 */
export const CHANNEL_LONG_POLL_WAIT_SECONDS = 12;

/** 批量查询在线状态时单次请求的 id 上限（服务端限制）。 */
export const CHANNEL_LOOKUP_BATCH_SIZE = 200;

/**
 * 接口层的错误种类。`unauthorized` 不在 `ChannelErrorCode` 里：它只给控制器看的
 * （收到 401 先重新登记再重试），不会直接显示给用户。
 */
export type ChannelApiErrorKind = ChannelErrorCode | 'unauthorized';

export class ChannelApiError extends Error {
    readonly status: number;
    readonly kind: ChannelApiErrorKind;
    readonly detail: string | null;
    data: unknown;

    constructor(
        status: number,
        kind: ChannelApiErrorKind,
        detail: string | null,
        message: string,
        options?: ErrorOptions
    ) {
        super(message, options);
        this.name = 'ChannelApiError';
        this.status = status;
        this.kind = kind;
        this.detail = detail;
        this.data = null;
    }
}

export function isChannelApiError(value: unknown): value is ChannelApiError {
    return value instanceof ChannelApiError;
}

export function channelApiErrorKind(
    value: unknown
): ChannelApiErrorKind | null {
    return isChannelApiError(value) ? value.kind : null;
}

/** 把任意错误变成界面能用的 `ChannelErrorCode`。 */
export function channelApiErrorCode(value: unknown): ChannelErrorCode {
    const kind = channelApiErrorKind(value);
    if (kind === null) {
        return 'unknown';
    }
    return kind === 'unauthorized' ? 'not_logged_in' : kind;
}

export type ChannelTransportRequest = {
    url: string;
    method: 'GET' | 'POST';
    headers: Record<string, string>;
    body?: string;
};

export type ChannelTransportResponse = {
    status: number;
    data: string;
};

/** 出网通道（测试里换成假实现）。 */
export type ChannelTransport = (
    request: ChannelTransportRequest
) => Promise<ChannelTransportResponse>;

export type ChannelApiDeps = {
    transport: ChannelTransport;
    getApiBase: () => string;
    getLicenseKey: () => string;
};

type QueryParams = Record<string, string | number>;

type RequestOptions = {
    method?: ChannelTransportRequest['method'];
    query?: QueryParams;
    body?: unknown;
    credential?: string | null;
};

function buildUrl(base: string, path: string, query: QueryParams): string {
    const url = new URL(
        `${base.replace(/\/+$/, '')}${CHANNEL_API_PREFIX}${path}`
    );
    for (const [key, value] of Object.entries(query)) {
        url.searchParams.set(key, String(value));
    }
    return url.toString();
}

function statusToErrorKind(
    status: number,
    detail: string | null
): ChannelApiErrorKind {
    switch (status) {
        case 400:
            return 'unknown';
        case 401:
            return 'unauthorized';
        case 403:
            if (detail === 'host_only') {
                return 'host_only';
            }
            if (detail === 'not_in_stage') {
                return 'not_in_stage';
            }
            return 'forbidden';
        case 404:
            return detail === 'target_offline' ? 'target_offline' : 'not_found';
        case 409:
            return detail === 'target_outdated'
                ? 'target_outdated'
                : 'conflict';
        case 410:
            return 'gone';
        case 413:
            return 'too_large';
        case 429:
            return 'rate_limited';
        default:
            return status === -1 ? 'network' : 'unknown';
    }
}

function parseBody(data: string): unknown {
    try {
        return JSON.parse(data);
    } catch {
        return null;
    }
}

function errorDetail(parsed: unknown): string | null {
    if (
        parsed !== null &&
        typeof parsed === 'object' &&
        typeof (parsed as { detail?: unknown }).detail === 'string'
    ) {
        return (parsed as { detail: string }).detail;
    }
    return null;
}

async function request<T>(
    deps: ChannelApiDeps,
    path: string,
    options: RequestOptions = {}
): Promise<T> {
    const credential = String(options.credential ?? '').trim();
    const license = String(deps.getLicenseKey() || '').trim();
    const token = credential || license;
    if (!token) {
        throw new ChannelApiError(
            0,
            'not_configured',
            null,
            'channel credential is not configured'
        );
    }
    let url: string;
    try {
        url = buildUrl(deps.getApiBase(), path, options.query ?? {});
    } catch (error) {
        throw new ChannelApiError(
            0,
            'not_configured',
            null,
            'channel api base is not a valid URL',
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
    let response: ChannelTransportResponse;
    try {
        response = await deps.transport({ url, method, headers, body });
    } catch (error) {
        // 网络层错误在 Rust 侧被归一成命令失败，不带 HTTP 状态码
        throw new ChannelApiError(
            0,
            'network',
            null,
            `channel request failed: ${url}`,
            {
                cause: error
            }
        );
    }
    if (response.status < 200 || response.status >= 300) {
        const parsed = parseBody(String(response.data));
        const detail = errorDetail(parsed);
        const error = new ChannelApiError(
            response.status,
            statusToErrorKind(response.status, detail),
            detail,
            `channel server returned status ${response.status}`
        );
        error.data = parsed;
        throw error;
    }
    const parsed = parseBody(String(response.data));
    if (parsed === null || typeof parsed !== 'object') {
        throw new ChannelApiError(
            response.status,
            'unknown',
            null,
            'channel server returned invalid JSON'
        );
    }
    return parsed as T;
}

/** 把 id 列表切成每批不超过 `size` 个（去重、去空）。 */
export function chunkUserIds(
    userIds: readonly string[],
    size: number = CHANNEL_LOOKUP_BATCH_SIZE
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

export type ChannelPresenceInput = {
    user_id: string;
    display_name: string;
    avatar_url: string;
    consent: true;
    proto: 2;
};

export type ChannelPresenceResult = {
    party_token: string;
    expires_in: number;
    heartbeat_seconds: number;
};

export type ChannelUpdateInput = {
    title?: string;
    hostOnlyControls?: boolean;
    vipSongPolicy?: ChannelVipSongPolicy;
    pinned?: number[];
};

export type ChannelMessageBody =
    | {
          text: string;
          image?: never;
          replyTo: number | null;
          mentions: string[];
          clientSeq: number;
      }
    | {
          image: ChannelImageRef;
          text?: never;
          replyTo: number | null;
          mentions: string[];
          clientSeq: number;
      };

export type ChannelAcceptInviteChannelResult = {
    kind: 'channel';
    channel: ChannelSnapshot;
    memberToken: string;
    serverNowMs: number;
};

/** 旧版房间邀请的接受结果（新版不加入，只用于识别并返回 `target_outdated`）。 */
export type ChannelAcceptInviteLegacyResult = {
    kind?: string;
    room?: unknown;
    memberToken?: string;
    member_token?: string;
};

export type ChannelAcceptInviteResponse =
    | ChannelAcceptInviteChannelResult
    | ChannelAcceptInviteLegacyResult;

export type ChannelEventResponse = {
    event: ChannelEvent;
    channel: ChannelSnapshot;
    serverNowMs?: number;
};

export type ChannelMessageResponse = {
    event: ChannelEvent;
    channel: ChannelSnapshot;
};

export type ChannelImageUploadInput = {
    dataBase64: string;
    mime: string;
    width: number;
    height: number;
};

export type ChannelImageUploadResult = { image: ChannelImageRef };
export type ChannelImageResult = { dataBase64: string; mime: string };

export type ChannelApi = ReturnType<typeof createChannelApi>;

/**
 * 接口集合。`credential` 一律显式传：登记 / 收件箱 / 创建 / 加入 / 接受邀请用用户凭证
 * （`party_token` 或卡密），频道内接口用 `memberToken`。
 */
export function createChannelApi(deps: ChannelApiDeps) {
    const channelPath = (channelId: string, suffix = ''): string =>
        `/channels/${encodeURIComponent(channelId)}${suffix}`;

    return {
        /** 登记在线（也是心跳：定时重复登记以续期 `party_token`）。 */
        registerPresence(
            input: ChannelPresenceInput,
            credential?: string | null
        ): Promise<ChannelPresenceResult> {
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
        ): Promise<ChannelPresence[]> {
            const result = await request<{ online: ChannelPresence[] }>(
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
        ): Promise<ChannelPresence[]> {
            const merged: ChannelPresence[] = [];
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
        ): Promise<{ invites: InboxInvite[] }> {
            return request(deps, '/inbox', {
                query: { wait_seconds: options.waitSeconds ?? 0 },
                credential
            });
        },

        createChannel(
            input: { title: string },
            credential?: string | null
        ): Promise<ChannelJoinResult> {
            return request(deps, '/channels', {
                method: 'POST',
                body: { title: input.title },
                credential
            });
        },

        getChannel(
            channelId: string,
            memberToken: string
        ): Promise<{ channel: ChannelSnapshot; serverNowMs: number }> {
            return request(deps, channelPath(channelId), {
                credential: memberToken
            });
        },

        joinChannelByCode(
            code: string,
            credential?: string | null
        ): Promise<ChannelJoinResult> {
            return request(deps, '/channels/join-by-code', {
                method: 'POST',
                body: { code },
                credential
            });
        },

        joinChannel(
            channelId: string,
            credential?: string | null
        ): Promise<ChannelJoinResult> {
            return request(deps, channelPath(channelId, '/join'), {
                method: 'POST',
                credential
            });
        },

        leaveChannel(
            channelId: string,
            memberToken: string
        ): Promise<{ ok: true }> {
            return request(deps, channelPath(channelId, '/leave'), {
                method: 'POST',
                credential: memberToken
            });
        },

        invite(
            channelId: string,
            toUserId: string,
            memberToken: string
        ): Promise<{ invite: ChannelInvite }> {
            return request(deps, channelPath(channelId, '/invite'), {
                method: 'POST',
                body: { toUserId },
                credential: memberToken
            });
        },

        acceptInvite(
            inviteId: string,
            credential?: string | null
        ): Promise<ChannelAcceptInviteResponse> {
            return request(
                deps,
                `/invites/${encodeURIComponent(inviteId)}/accept`,
                { method: 'POST', credential }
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

        setStage(
            channelId: string,
            stage: ChannelStageKind | null,
            memberToken: string
        ): Promise<{ channel: ChannelSnapshot; serverNowMs: number }> {
            return request(deps, channelPath(channelId, '/stage'), {
                method: 'POST',
                body: { stage },
                credential: memberToken
            });
        },

        postEvent(
            channelId: string,
            input: {
                type: string;
                stage: ChannelStageKind | null;
                payload: unknown;
                clientSeq: number;
            },
            memberToken: string
        ): Promise<ChannelEventResponse> {
            return request(deps, channelPath(channelId, '/events'), {
                method: 'POST',
                body: input,
                credential: memberToken
            });
        },

        /** 拉取频道事件（长轮询）；同时带回完整快照。 */
        getEvents(
            channelId: string,
            options: { since: number; waitSeconds?: number },
            memberToken: string
        ): Promise<ChannelEventsResponse> {
            return request(deps, channelPath(channelId, '/events'), {
                query: {
                    since: options.since,
                    wait_seconds: options.waitSeconds ?? 0
                },
                credential: memberToken
            });
        },

        report(
            channelId: string,
            body: ChannelReportBody,
            memberToken: string
        ): Promise<{ channel: ChannelSnapshot; serverNowMs: number }> {
            return request(deps, channelPath(channelId, '/report'), {
                method: 'POST',
                body,
                credential: memberToken
            });
        },

        uploadImage(
            channelId: string,
            input: ChannelImageUploadInput,
            memberToken: string
        ): Promise<ChannelImageUploadResult> {
            return request(deps, channelPath(channelId, '/images'), {
                method: 'POST',
                body: input,
                credential: memberToken
            });
        },

        getImage(
            channelId: string,
            imageId: string,
            memberToken: string
        ): Promise<ChannelImageResult> {
            return request(
                deps,
                channelPath(
                    channelId,
                    `/images/${encodeURIComponent(imageId)}`
                ),
                { credential: memberToken }
            );
        },

        sendMessage(
            channelId: string,
            body: ChannelMessageBody,
            memberToken: string
        ): Promise<ChannelMessageResponse> {
            return request(deps, channelPath(channelId, '/messages'), {
                method: 'POST',
                body,
                credential: memberToken
            });
        },

        toggleReaction(
            channelId: string,
            seq: number,
            input: { kind: string; on: boolean },
            memberToken: string
        ): Promise<ChannelMessageResponse> {
            return request(
                deps,
                channelPath(
                    channelId,
                    `/messages/${encodeURIComponent(String(seq))}/reactions`
                ),
                { method: 'POST', body: input, credential: memberToken }
            );
        },

        deleteMessage(
            channelId: string,
            seq: number,
            memberToken: string
        ): Promise<ChannelMessageResponse> {
            return request(
                deps,
                channelPath(
                    channelId,
                    `/messages/${encodeURIComponent(String(seq))}/delete`
                ),
                { method: 'POST', credential: memberToken }
            );
        },

        typing(
            channelId: string,
            input: { on: boolean },
            memberToken: string
        ): Promise<{ ok: true }> {
            return request(deps, channelPath(channelId, '/typing'), {
                method: 'POST',
                body: input,
                credential: memberToken
            });
        },

        nudge(
            channelId: string,
            toUserId: string,
            memberToken: string
        ): Promise<ChannelMessageResponse> {
            return request(deps, channelPath(channelId, '/nudge'), {
                method: 'POST',
                body: { toUserId },
                credential: memberToken
            });
        },

        /**
         * 更新频道设置（仅房主）。云端同时接受 PATCH 与 POST（POST 是给只能
         * 出 GET/POST 的客户端出网通道用的别名），这里发 POST。
         */
        updateChannel(
            channelId: string,
            input: ChannelUpdateInput,
            memberToken: string
        ): Promise<{ channel: ChannelSnapshot }> {
            return request(deps, channelPath(channelId), {
                method: 'POST',
                body: input,
                credential: memberToken
            });
        },

        kickMember(
            channelId: string,
            userId: string,
            memberToken: string
        ): Promise<{ ok: true }> {
            return request(deps, channelPath(channelId, '/kick'), {
                method: 'POST',
                body: { userId },
                credential: memberToken
            });
        },

        transferHost(
            channelId: string,
            userId: string,
            memberToken: string
        ): Promise<{ channel: ChannelSnapshot }> {
            return request(deps, channelPath(channelId, '/transfer'), {
                method: 'POST',
                body: { userId },
                credential: memberToken
            });
        },

        dissolveChannel(
            channelId: string,
            memberToken: string
        ): Promise<{ ok: true }> {
            return request(deps, channelPath(channelId, '/dissolve'), {
                method: 'POST',
                credential: memberToken
            });
        }
    };
}

const defaultTransport: ChannelTransport = async (request) => {
    const response = await commands.appWebExecuteExternal({
        url: request.url,
        method: request.method,
        headers: request.headers,
        body: request.body ?? null
    });
    return { status: response.status, data: String(response.data ?? '') };
};

/** 应用里用的实例（云端地址与卡密取自 DLCX 设置）。 */
export const channelApi: ChannelApi = createChannelApi({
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
export function hasChannelLicense(): boolean {
    return Boolean(
        String(useDLCXSettingsStore.getState().licenseKey || '').trim()
    );
}
