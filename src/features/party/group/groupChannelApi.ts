// 「群组频道」的云端接口封装（`https://api.freegg.top/v1/party/group-channels/...`）。
//
// 传输层与 `channelApi.ts` 完全一致：所有请求都走现有的 Tauri 命令
// `app__web_execute_external`（Rust 侧出网，仅 https + Bearer 授权）。这里只做三件事：
// 拼地址与请求体、带上鉴权头、把 HTTP 状态码映射成 `GroupChannelApiError`。
//
// 凭证：群组频道不另发成员凭证，每个请求都带频道的 `party_token`（约定 §3.1：一张卡密
// 可能绑定多个 VRChat 账号，直接拿卡密调用时服务器分不出是哪个账号，所以**不再退回卡密**）。
// 调用方（`groupChannelController`）负责取凭证：显式传 `credential`；没传时用 deps 里的
// `getCredential`（单例接频道控制器的 `getPartyCredential()`，界面直接调接口也走得通）。
// 两者都拿不到 → `presence_disabled`，一个请求都不发。
//
// 错误码：400 → `unknown`，401 → `unauthorized`，403 → `forbidden`
// （`not_a_member` / `muted` / `reverify_required` / `host_only` / `not_in_stage` 单独映射），
// 404 → `not_found`（`target_offline` 单独映射），409 → `already_exists` / `banned` /
// `expired` / `target_outdated` / `target_banned`（其余 `unknown`），
// 413 → `too_large`，429 → `rate_limited`，503 → `busy` / `verify_unavailable`，
// 504 → `verify_timeout`，网络错误 → `network`。
//
// 出网通道只能发 GET / POST（`crates/contracts/src/external_api.rs` 的
// `normalize_translation_method`），所以撤回消息、置顶、改设置一律走约定的 POST 子路径
// （`/{groupId}/messages/{seq}/delete`、`/{groupId}/pinned`、`/{groupId}/settings`）。

import { commands } from '@/platform/tauri/bindings';
import { DLCX_API_BASE, useDLCXSettingsStore } from '@/state/dlcxSettingsStore';

import type {
    ChannelTransport,
    ChannelTransportRequest,
    ChannelTransportResponse
} from '../channel/channelApi';
import {
    GROUP_CHANNEL_API_PREFIX,
    GROUP_CHANNEL_EXPORT_PAGE,
    GROUP_CHANNEL_HISTORY_PAGE,
    GROUP_CHANNEL_LIST_PAGE,
    GROUP_CHANNEL_LOOKUP_BATCH_SIZE,
    GROUP_CHANNEL_LONG_POLL_WAIT_SECONDS,
    normalizeGroupStageSnapshot,
    type ChannelStageKind,
    type GroupCard,
    type GroupChannelApiErrorKind,
    type GroupChannelControlInput,
    type GroupChannelErrorCode,
    type GroupChannelEvent,
    type GroupChannelInfo,
    type GroupChannelInvite,
    type GroupChannelListItem,
    type GroupChannelMe,
    type GroupChannelMessage,
    type GroupChannelPresent,
    type GroupChannelReportInput,
    type GroupChannelSnapshot,
    type GroupVerifySubmission,
    type LookupEntry,
    type StageSnapshot
} from './groupChannelProtocol';

/** 出网通道（测试里换成假实现）；与频道共用同一种形状。 */
export type GroupChannelTransport = ChannelTransport;
export type GroupChannelTransportRequest = ChannelTransportRequest;
export type GroupChannelTransportResponse = ChannelTransportResponse;

/**
 * 接口层依赖。传输层形状与频道一致；凭证改成了「频道的 `party_token`」，所以没有
 * `getLicenseKey`：卡密不再被接受，拿不到 `party_token` 直接报 `presence_disabled`。
 */
export type GroupChannelApiDeps = {
    transport: GroupChannelTransport;
    getApiBase: () => string;
    /** 没显式传 `credential` 时用（单例接频道控制器的 `getPartyCredential()`）。 */
    getCredential?: () => Promise<string | null> | string | null;
};

export class GroupChannelApiError extends Error {
    readonly status: number;
    readonly kind: GroupChannelApiErrorKind;
    /** 与 `kind` 相同：界面按 `error.code` 也能拿到错误码。 */
    readonly code: GroupChannelApiErrorKind;
    readonly detail: string | null;
    data: unknown;

    constructor(
        status: number,
        kind: GroupChannelApiErrorKind,
        detail: string | null,
        message: string,
        options?: ErrorOptions
    ) {
        super(message, options);
        this.name = 'GroupChannelApiError';
        this.status = status;
        this.kind = kind;
        this.code = kind;
        this.detail = detail;
        this.data = null;
    }
}

export function isGroupChannelApiError(
    value: unknown
): value is GroupChannelApiError {
    return value instanceof GroupChannelApiError;
}

export function groupChannelApiErrorKind(
    value: unknown
): GroupChannelApiErrorKind | null {
    return isGroupChannelApiError(value) ? value.kind : null;
}

/** 把任意错误变成界面能用的 `GroupChannelErrorCode`。 */
export function groupChannelApiErrorCode(
    value: unknown
): GroupChannelErrorCode {
    const kind = groupChannelApiErrorKind(value);
    if (kind === null) {
        return 'unknown';
    }
    if (kind === 'unauthorized') {
        return 'not_logged_in';
    }
    if (kind === 'expired') {
        return 'unknown';
    }
    return kind;
}

type QueryParams = Record<string, string | number>;

type RequestOptions = {
    method?: GroupChannelTransportRequest['method'];
    query?: QueryParams;
    body?: unknown;
    /** 显式传的凭证；`null` = 调用方确认没有凭证（不再问 deps）。 */
    credential?: string | null;
};

function buildUrl(base: string, path: string, query: QueryParams): string {
    const url = new URL(
        `${base.replace(/\/+$/, '')}${GROUP_CHANNEL_API_PREFIX}${path}`
    );
    for (const [key, value] of Object.entries(query)) {
        url.searchParams.set(key, String(value));
    }
    return url.toString();
}

function statusToErrorKind(
    status: number,
    detail: string | null
): GroupChannelApiErrorKind {
    switch (status) {
        case 400:
            return 'unknown';
        case 401:
            return 'unauthorized';
        case 403:
            if (detail === 'not_a_member') {
                return 'not_a_member';
            }
            if (detail === 'muted') {
                return 'muted';
            }
            if (detail === 'reverify_required') {
                return 'reverify_required';
            }
            if (detail === 'host_only') {
                return 'host_only';
            }
            if (detail === 'not_in_stage') {
                return 'not_in_stage';
            }
            return 'forbidden';
        case 404:
            if (detail === 'target_offline') {
                return 'target_offline';
            }
            return 'not_found';
        case 409:
            if (detail === 'already_exists') {
                return 'already_exists';
            }
            if (detail === 'banned') {
                return 'banned';
            }
            if (detail === 'expired') {
                return 'expired';
            }
            if (detail === 'target_outdated') {
                return 'target_outdated';
            }
            if (detail === 'target_banned') {
                return 'target_banned';
            }
            return 'unknown';
        case 413:
            return 'too_large';
        case 429:
            return 'rate_limited';
        case 503:
            return detail === 'verify_unavailable'
                ? 'verify_unavailable'
                : 'busy';
        case 504:
            return 'verify_timeout';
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
    deps: GroupChannelApiDeps,
    path: string,
    options: RequestOptions = {}
): Promise<T> {
    // 显式传了 `credential`（含 `null` = 确认没有）就不再问 deps；没传才用 deps 的取凭证函数
    const resolved =
        options.credential === undefined
            ? await deps.getCredential?.()
            : options.credential;
    const token = String(resolved ?? '').trim();
    if (!token) {
        // 一张卡密可能绑定多个 VRChat 账号：服务器分不出是哪个账号，必须带 party_token
        throw new GroupChannelApiError(
            0,
            'presence_disabled',
            null,
            'group channel requires the channel party token'
        );
    }
    let url: string;
    try {
        url = buildUrl(deps.getApiBase(), path, options.query ?? {});
    } catch (error) {
        throw new GroupChannelApiError(
            0,
            'not_configured',
            null,
            'group channel api base is not a valid URL',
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
    let response: GroupChannelTransportResponse;
    try {
        response = await deps.transport({ url, method, headers, body });
    } catch (error) {
        // 网络层错误在 Rust 侧被归一成命令失败，不带 HTTP 状态码
        throw new GroupChannelApiError(
            0,
            'network',
            null,
            `group channel request failed: ${url}`,
            { cause: error }
        );
    }
    if (response.status < 200 || response.status >= 300) {
        const parsed = parseBody(String(response.data));
        const detail = errorDetail(parsed);
        const error = new GroupChannelApiError(
            response.status,
            statusToErrorKind(response.status, detail),
            detail,
            `group channel server returned status ${response.status}`
        );
        error.data = parsed;
        throw error;
    }
    const parsed = parseBody(String(response.data));
    if (parsed === null || typeof parsed !== 'object') {
        throw new GroupChannelApiError(
            response.status,
            'unknown',
            null,
            'group channel server returned invalid JSON'
        );
    }
    return parsed as T;
}

/** 把群 id 列表切成每批不超过 `size` 个（去重、去空）。 */
export function chunkGroupIds(
    groupIds: readonly string[],
    size: number = GROUP_CHANNEL_LOOKUP_BATCH_SIZE
): string[][] {
    const limit = Math.max(1, Math.trunc(size));
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const raw of groupIds) {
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

function asArray<T>(value: unknown): T[] {
    return Array.isArray(value) ? (value as T[]) : [];
}

export type GroupChannelEventsResponse = {
    events: GroupChannelEvent[];
    present: GroupChannelPresent[];
    eventSeq: number;
};

/** 「我已核实加入的群组频道」的一页（`GET /?offset=&limit=`）。 */
export type GroupChannelListResponse = {
    channels: GroupChannelListItem[];
    total: number;
    hasMore: boolean;
};

export type GroupChannelPingResponse = {
    present: GroupChannelPresent[];
    eventSeq: number;
};

export type GroupChannelMessageResponse = {
    message: GroupChannelMessage;
};

export type GroupChannelInfoResponse = {
    channel: GroupChannelInfo;
};

/** `POST /{groupId}/invites` 的返回：发出去的那条邀请（约定 §9）。 */
export type GroupChannelInviteResponse = {
    invite: GroupChannelInvite;
};

export type GroupChannelReadResponse = {
    unread: number;
};

export type GroupChannelImageUploadInput = {
    dataBase64: string;
    mime: string;
    width: number;
    height: number;
};

export type GroupChannelImageResult = {
    dataBase64: string;
    mime: string;
};

export type GroupChannelMuteResult = {
    member: { userId: string; mutedUntilMs: number | null };
};

export type GroupChannelBanResult = {
    member: { userId: string; banned: boolean };
};

export type GroupChannelExportResponse = {
    messages: GroupChannelMessage[];
    lastSeq: number;
    hasMore: boolean;
};

/** `POST /{groupId}/stage` 的返回：两个活动的快照 + 我在这个频道里的身份。 */
export type GroupChannelStageResponse = {
    listen: StageSnapshot;
    watch: StageSnapshot;
    me: GroupChannelMe;
};

/** `POST /{groupId}/events`（控制事件）的返回：变化之后的活动快照。 */
export type GroupChannelControlResponse = {
    snapshot: StageSnapshot;
};

/** `POST /{groupId}/report` 的返回：服务端算出的同步标记 + 两个活动的快照。 */
export type GroupChannelReportResponse = {
    synced: boolean;
    listen: StageSnapshot;
    watch: StageSnapshot;
};

export type GroupChannelCreateInput = {
    displayName: string;
    avatarUrl: string | null;
    groupName: string;
    groupIconUrl: string | null;
};

export type GroupChannelJoinInput = {
    displayName: string;
    avatarUrl: string | null;
    waitSeconds?: number;
};

export type GroupChannelUpdateInput = {
    title?: string;
    hostOnlyControls?: boolean;
    vipSongPolicy?: 'skip' | 'trial';
    /** 「加入频道前核实群成员身份」（服务器还没上线时不认识这个字段，会原样忽略）。 */
    verifyRequired?: boolean;
};

export type GroupChannelApi = ReturnType<typeof createGroupChannelApi>;

/**
 * 接口集合。`credential` 一律可选：传了就用（`party_token`），不传用卡密。
 * 名字 = 约定里路径的驼峰形式。
 */
export function createGroupChannelApi(deps: GroupChannelApiDeps) {
    const groupPath = (groupId: string, suffix = ''): string =>
        `/${encodeURIComponent(groupId)}${suffix}`;

    const memberPath = (groupId: string, userId: string, action: string) =>
        groupPath(groupId, `/members/${encodeURIComponent(userId)}/${action}`);

    const messagePath = (groupId: string, seq: number, suffix = '') =>
        groupPath(
            groupId,
            `/messages/${encodeURIComponent(String(seq))}${suffix}`
        );

    return {
        /**
         * 我已核实加入的群组频道（一页）。列表分页：`GET /?offset=0&limit=200` →
         * `{ channels, total, hasMore }`，不再静默截断；控制器负责翻页。
         */
        async list(
            options: { offset?: number; limit?: number } = {},
            credential?: string | null
        ): Promise<GroupChannelListResponse> {
            const result = await request<{
                channels?: unknown;
                total?: unknown;
                hasMore?: unknown;
            }>(deps, '/', {
                query: {
                    offset: options.offset ?? 0,
                    limit: options.limit ?? GROUP_CHANNEL_LIST_PAGE
                },
                credential
            });
            return {
                channels: asArray<GroupChannelListItem>(result.channels),
                total: Number(result.total) || 0,
                hasMore: result.hasMore === true
            };
        },

        /** 批量查询频道存不存在（单次最多 100 个，超过自动分批并合并）。 */
        async lookup(
            groupIds: readonly string[],
            credential?: string | null
        ): Promise<Record<string, LookupEntry>> {
            const merged: Record<string, LookupEntry> = {};
            for (const chunk of chunkGroupIds(groupIds)) {
                const result = await request<{ channels?: unknown }>(
                    deps,
                    '/lookup',
                    { query: { group_ids: chunk.join(',') }, credential }
                );
                const channels = result.channels;
                if (channels === null || typeof channels !== 'object') {
                    continue;
                }
                for (const [groupId, entry] of Object.entries(
                    channels as Record<string, LookupEntry>
                )) {
                    if (groupId) {
                        merged[groupId] = entry;
                    }
                }
            }
            return merged;
        },

        /** 创建频道（仅群主；已存在 → 409 `already_exists`）。 */
        create(
            groupId: string,
            input: GroupChannelCreateInput,
            credential?: string | null
        ): Promise<GroupChannelSnapshot> {
            return request(deps, groupPath(groupId), {
                method: 'POST',
                body: input,
                credential
            });
        },

        /** 加入频道；需要核实时会发起核实并等待（`waitSeconds` 0–25）。 */
        join(
            groupId: string,
            input: GroupChannelJoinInput,
            credential?: string | null
        ): Promise<GroupChannelSnapshot> {
            return request(deps, groupPath(groupId, '/join'), {
                method: 'POST',
                body: input,
                credential
            });
        },

        /** 当前状态。 */
        snapshot(
            groupId: string,
            credential?: string | null
        ): Promise<GroupChannelSnapshot> {
            return request(deps, groupPath(groupId), { credential });
        },

        /** 比 `before` 更早的消息（升序，最多 `limit` 条）。 */
        async messages(
            groupId: string,
            options: { before: number; limit?: number },
            credential?: string | null
        ): Promise<GroupChannelMessage[]> {
            const result = await request<{ messages?: unknown }>(
                deps,
                groupPath(groupId, '/messages'),
                {
                    query: {
                        before: options.before,
                        limit: options.limit ?? GROUP_CHANNEL_HISTORY_PAGE
                    },
                    credential
                }
            );
            return asArray<GroupChannelMessage>(result.messages);
        },

        /** 拉取频道事件（长轮询）；同时算作一次在线心跳。 */
        async events(
            groupId: string,
            options: { since: number; waitSeconds?: number },
            credential?: string | null
        ): Promise<GroupChannelEventsResponse> {
            const result = await request<GroupChannelEventsResponse>(
                deps,
                groupPath(groupId, '/events'),
                {
                    query: {
                        since: options.since,
                        wait_seconds:
                            options.waitSeconds ??
                            GROUP_CHANNEL_LONG_POLL_WAIT_SECONDS
                    },
                    credential
                }
            );
            return {
                events: asArray<GroupChannelEvent>(result.events),
                present: asArray<GroupChannelPresent>(result.present),
                eventSeq: Number(result.eventSeq) || 0
            };
        },

        /** 在线心跳（客户端不打开长轮询时每 30 秒调一次）。 */
        async ping(
            groupId: string,
            credential?: string | null
        ): Promise<GroupChannelPingResponse> {
            const result = await request<GroupChannelPingResponse>(
                deps,
                groupPath(groupId, '/ping'),
                { method: 'POST', credential }
            );
            return {
                present: asArray<GroupChannelPresent>(result.present),
                eventSeq: Number(result.eventSeq) || 0
            };
        },

        /** 把 lastReadSeq 推到 `seq`。 */
        markRead(
            groupId: string,
            seq: number,
            credential?: string | null
        ): Promise<GroupChannelReadResponse> {
            return request(deps, groupPath(groupId, '/read'), {
                method: 'POST',
                body: { seq },
                credential
            });
        },

        /** 文字消息（1–1000 字）。 */
        sendMessage(
            groupId: string,
            input: {
                text: string;
                replyTo?: number | null;
                mentions?: string[];
            },
            credential?: string | null
        ): Promise<GroupChannelMessageResponse> {
            return request(deps, groupPath(groupId, '/messages'), {
                method: 'POST',
                body: input,
                credential
            });
        },

        /** 图片消息（压缩后 ≤ 256KB）。 */
        sendImage(
            groupId: string,
            input: GroupChannelImageUploadInput,
            credential?: string | null
        ): Promise<GroupChannelMessageResponse> {
            return request(deps, groupPath(groupId, '/images'), {
                method: 'POST',
                body: input,
                credential
            });
        },

        /** 取一张聊天图片。 */
        loadImage(
            groupId: string,
            imageId: string,
            credential?: string | null
        ): Promise<GroupChannelImageResult> {
            return request(
                deps,
                groupPath(groupId, `/images/${encodeURIComponent(imageId)}`),
                { credential }
            );
        },

        /** 表情回应（`on` = 点上 / 取消）。 */
        toggleReaction(
            groupId: string,
            seq: number,
            input: { emoji: string; on: boolean },
            credential?: string | null
        ): Promise<GroupChannelMessageResponse> {
            return request(deps, messagePath(groupId, seq, '/reactions'), {
                method: 'POST',
                body: input,
                credential
            });
        },

        /** 撤回自己的消息（`recalled`）或删除任何人的消息（`deleted`）。 */
        deleteMessage(
            groupId: string,
            seq: number,
            credential?: string | null
        ): Promise<GroupChannelMessageResponse> {
            // 出网通道只能发 GET / POST：走约定的 POST 子路径
            return request(deps, messagePath(groupId, seq, '/delete'), {
                method: 'POST',
                credential
            });
        },

        /** 举报群组里发生的事（公告 / 开房 / 活动卡片）；按 (groupId, type, key) 去重。 */
        reportCard(
            groupId: string,
            card: GroupCard,
            credential?: string | null
        ): Promise<GroupChannelMessageResponse> {
            return request(deps, groupPath(groupId, '/cards'), {
                method: 'POST',
                body: { card },
                credential
            });
        },

        /** 置顶消息（owner / manager；最多 5 条）。 */
        setPinned(
            groupId: string,
            seqs: number[],
            credential?: string | null
        ): Promise<GroupChannelInfoResponse> {
            return request(deps, groupPath(groupId, '/pinned'), {
                method: 'POST',
                body: { seqs },
                credential
            });
        },

        /** 改频道设置（仅 owner）。 */
        updateChannel(
            groupId: string,
            input: GroupChannelUpdateInput,
            credential?: string | null
        ): Promise<GroupChannelInfoResponse> {
            return request(deps, groupPath(groupId, '/settings'), {
                method: 'POST',
                body: input,
                credential
            });
        },

        /** 禁言成员（1–43200 分钟）。 */
        mute(
            groupId: string,
            userId: string,
            minutes: number,
            credential?: string | null
        ): Promise<GroupChannelMuteResult> {
            return request(deps, memberPath(groupId, userId, 'mute'), {
                method: 'POST',
                body: { minutes },
                credential
            });
        },

        unmute(
            groupId: string,
            userId: string,
            credential?: string | null
        ): Promise<GroupChannelMuteResult> {
            return request(deps, memberPath(groupId, userId, 'unmute'), {
                method: 'POST',
                credential
            });
        },

        /** 封禁成员；被封者立即移出在线名单，之后进入 → 409 `banned`。 */
        ban(
            groupId: string,
            userId: string,
            reason?: string,
            credential?: string | null
        ): Promise<GroupChannelBanResult> {
            return request(deps, memberPath(groupId, userId, 'ban'), {
                method: 'POST',
                body: reason === undefined ? {} : { reason },
                credential
            });
        },

        unban(
            groupId: string,
            userId: string,
            credential?: string | null
        ): Promise<GroupChannelBanResult> {
            return request(deps, memberPath(groupId, userId, 'unban'), {
                method: 'POST',
                credential
            });
        },

        /** 备份用导出（owner / manager）：按 seq 升序，含已撤回 / 删除的标记。 */
        async exportMessages(
            groupId: string,
            options: { afterSeq: number; limit?: number },
            credential?: string | null
        ): Promise<GroupChannelExportResponse> {
            const result = await request<GroupChannelExportResponse>(
                deps,
                groupPath(groupId, '/export'),
                {
                    query: {
                        after_seq: options.afterSeq,
                        limit: options.limit ?? GROUP_CHANNEL_EXPORT_PAGE
                    },
                    credential
                }
            );
            return {
                messages: asArray<GroupChannelMessage>(result.messages),
                lastSeq: Number(result.lastSeq) || 0,
                hasMore: result.hasMore === true
            };
        },

        /** 核实人提交核实结果（服务器校验提交者与请求是否有效）。 */
        submitVerify(
            input: GroupVerifySubmission,
            credential?: string | null
        ): Promise<{ ok: true }> {
            return request(deps, '/verify', {
                method: 'POST',
                body: input,
                credential
            });
        },

        /**
         * 邀请对方进入频道（约定 §9）。
         *
         * 对方必须是 VRChat 群成员且有在线的频道登记；不是成员时由界面先发 VRChat 入群邀请。
         * 失败：`target_offline`（对方不在线 / 没开「允许好友找到我」）、`target_outdated`
         * （对方客户端太旧）、`target_banned`（对方被这个频道封禁）、`forbidden` / `muted` /
         * `rate_limited` / `busy` …。
         */
        inviteToChannel(
            groupId: string,
            userId: string,
            credential?: string | null
        ): Promise<GroupChannelInviteResponse> {
            return request(deps, groupPath(groupId, '/invites'), {
                method: 'POST',
                body: { userId },
                credential
            });
        },

        /**
         * 进入 / 退出活动（`null` = 只待在频道里，不参加任何活动）。
         * 必须是已核实且未被禁言的成员；被封禁 → 409 `banned`；活动人数已满 → 503 `busy`。
         */
        async setStage(
            groupId: string,
            stage: ChannelStageKind | null,
            credential?: string | null
        ): Promise<GroupChannelStageResponse> {
            const result = await request<Partial<GroupChannelStageResponse>>(
                deps,
                groupPath(groupId, '/stage'),
                { method: 'POST', body: { stage }, credential }
            );
            return {
                listen: normalizeGroupStageSnapshot(result.listen),
                watch: normalizeGroupStageSnapshot(result.watch),
                me: (result.me ?? {}) as GroupChannelMe
            };
        },

        /**
         * 发一条控制事件（`queue_replace` / `queue_add` / `track` / `play` / `pause` /
         * `seek` / `tick`）。推导规则、清单上限（500 条）、`queue_add` 的去重与 `playNow`、
         * 超限 413 `too_large` 都与临时频道一致。
         */
        async sendControl(
            groupId: string,
            event: GroupChannelControlInput,
            credential?: string | null
        ): Promise<GroupChannelControlResponse> {
            const result = await request<{ snapshot?: unknown }>(
                deps,
                groupPath(groupId, '/events'),
                { method: 'POST', body: event, credential }
            );
            return { snapshot: normalizeGroupStageSnapshot(result.snapshot) };
        },

        /** 进度上报（参加者每 5 秒一次）；只对参加者有效，其他人 403 `not_in_stage`。 */
        async report(
            groupId: string,
            report: GroupChannelReportInput,
            credential?: string | null
        ): Promise<GroupChannelReportResponse> {
            const result = await request<Partial<GroupChannelReportResponse>>(
                deps,
                groupPath(groupId, '/report'),
                { method: 'POST', body: report, credential }
            );
            return {
                synced: result.synced === true,
                listen: normalizeGroupStageSnapshot(result.listen),
                watch: normalizeGroupStageSnapshot(result.watch)
            };
        }
    };
}

const defaultTransport: GroupChannelTransport = async (request) => {
    const response = await commands.appWebExecuteExternal({
        url: request.url,
        method: request.method,
        headers: request.headers,
        body: request.body ?? null
    });
    return { status: response.status, data: String(response.data ?? '') };
};

/**
 * 没显式传凭证时（界面直接调接口，比如聊天图片）用频道控制器的 `party_token`。
 * 动态引入：接口层不静态依赖频道控制器，模块图里没有环。
 */
async function defaultCredential(): Promise<string | null> {
    try {
        const { channelController } =
            await import('../channel/channelController');
        return await channelController.getPartyCredential();
    } catch (error) {
        console.debug('[group-channel] party credential unavailable:', error);
        return null;
    }
}

/** 应用里用的实例（云端地址取自 DLCX 设置，凭证取自频道控制器的 `party_token`）。 */
export const groupChannelApi: GroupChannelApi = createGroupChannelApi({
    transport: defaultTransport,
    getApiBase() {
        const base = String(
            useDLCXSettingsStore.getState().apiBase || ''
        ).trim();
        return base || DLCX_API_BASE;
    },
    getCredential: defaultCredential
});

/** 当前是否配置了云端 Token / 卡密（没配就什么都不做）。 */
export function hasGroupChannelLicense(): boolean {
    return Boolean(
        String(useDLCXSettingsStore.getState().licenseKey || '').trim()
    );
}
