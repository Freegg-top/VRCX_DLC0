// 群组频道会话控制器：频道列表 / 查询、创建与加入前的群主核对、快照与事件长轮询、
// 在线心跳、聊天与图片、管理操作、导出，以及「核实人」处理（收到收件箱里的
// `group_verify` 条目后，用自己的 VRChat 登录查完再把结果交回服务器）。
//
// 一起听 / 放映厅（约定 §7）：控制事件串行发送（`clientSeq` 按人单调递增）、进度上报
// 每 5 秒一次、同步引擎复用临时频道的那一套（`groupStageSync.ts`），端口接到这里。
//
// 异步屏障：每个操作在发起时拿一个「操作令牌」（代际 + 当前 VRChat 身份 [+ 会话 id]）。
// 所有成功 / 失败回调在动状态之前先校验令牌；账号切换、关闭频道、应用卸载都会让令牌
// 失效，过期的响应一律丢弃。
//
// 核实人处理全程对用户无感：只记 `console.debug`，不弹提示、不抛异常。

import type { MouseEvent } from 'react';

import { commands } from '@/platform/tauri/bindings';
import { unwrapVrchatGroupResponse } from '@/repositories/group-profile/shared';
import { isVrchatRequestError } from '@/repositories/vrchatRequest';
import i18n from '@/services/i18nService';
import { toast } from '@/services/toastService';
import { isRecord } from '@/shared/utils/record';
import { useRuntimeStore } from '@/state/runtimeStore';

import {
    clearCachedChannelImagesByPrefix,
    compressChannelImage,
    loadCachedChannelImage,
    type CompressedChannelImage
} from '../channel/channelImageCache';
import type {
    ChannelReportBody,
    ChannelStageKind,
    StageState,
    WatchItem
} from '../channel/channelProtocol';
import { projectStagePositionMs } from '../channel/channelSelectors';
import {
    CHANNEL_MAX_QUEUE,
    useChannelStore,
    type ChannelConnection
} from '../channel/channelStore';
import {
    normalizeVipSongPolicy,
    STAGE_CONTROL_EVENT_TYPES,
    STAGE_STATE_MAX_BYTES,
    stageStateJsonBytes,
    type StageChannelSettings
} from '../channel/stageSync';
import type {
    ListenPlayerLike,
    StageQueueItem
} from '../channel/stageSyncPorts';
import { channelNavigate } from '../shell/navigation';
import {
    groupChannelApi,
    groupChannelApiErrorCode,
    groupChannelApiErrorKind,
    GroupChannelApiError,
    hasGroupChannelLicense,
    type GroupChannelApi,
    type GroupChannelStageResponse,
    type GroupChannelUpdateInput
} from './groupChannelApi';
import type {
    GroupChannelControllerApi,
    GroupChannelSendOptions
} from './groupChannelControllerApi';
import {
    GROUP_CHANNEL_EXPORT_MAX_PAGES,
    GROUP_CHANNEL_EXPORT_PAGE,
    GROUP_CHANNEL_HISTORY_PAGE,
    GROUP_CHANNEL_IMAGE_MAX_BYTES,
    GROUP_CHANNEL_JOIN_WAIT_SECONDS,
    GROUP_CHANNEL_LIST_MAX_PAGES,
    GROUP_CHANNEL_LIST_PAGE,
    GROUP_CHANNEL_LONG_POLL_WAIT_SECONDS,
    GROUP_CHANNEL_MAX_MESSAGE_CHARS,
    GROUP_CHANNEL_MAX_PINNED,
    GROUP_CHANNEL_MAX_TITLE_CHARS,
    GROUP_CHANNEL_REPORT_INTERVAL_MS,
    GROUP_CHANNEL_STAGE_TICK_INTERVAL_MS,
    buildGroupChannelRoute,
    isGroupChannelInviteInboxItem,
    isGroupChannelStageEvent,
    isGroupVerifyInboxItem,
    normalizeGroupStageKind,
    normalizeGroupStageSnapshot,
    type GroupCard,
    type GroupChannelControlDraft,
    type GroupChannelControlType,
    type GroupChannelErrorCode,
    type GroupChannelEvent,
    type GroupChannelIdentity,
    type GroupChannelInviteInboxItem,
    type GroupChannelListItem,
    type GroupChannelMessage,
    type GroupChannelProfile,
    type GroupChannelReportInput,
    type GroupChannelSnapshot,
    type GroupChannelStageEvent,
    type GroupVerifyInboxItem,
    type LookupEntry,
    type StageSnapshot
} from './groupChannelProtocol';
import { selectLastSeq, useGroupChannelStore } from './groupChannelStore';
import {
    createGroupStageEngines,
    type GroupStageEngines
} from './groupStageSync';

/** 群组频道图片在共用图片缓存里的键前缀（离开频道 / 切账号时按前缀清）。 */
const GROUP_IMAGE_CACHE_PREFIX = 'group:';

/** 群组频道的压缩预算（256KB，比临时频道的 300KB 严）。 */
async function compressGroupImage(file: Blob): Promise<CompressedChannelImage> {
    return compressChannelImage(file, {
        maxBytes: GROUP_CHANNEL_IMAGE_MAX_BYTES
    });
}

/** 退避：1 秒起，每次失败翻倍，最长 60 秒（与频道一致）。 */
export const GROUP_CHANNEL_BACKOFF_BASE_MS = 1000;
export const GROUP_CHANNEL_BACKOFF_MAX_MS = 60_000;

/** 长轮询之间的间隔（有事件 / 没事件 / 窗口隐藏）。 */
const POLL_GAP_MS = 300;
const POLL_GAP_HIDDEN_MS = 1000;
const POLL_GAP_EMPTY_MS = 1000;

/** 没有长轮询在飞时，每隔这么久发一次在线心跳（约定：30 秒）。 */
export const GROUP_CHANNEL_PING_INTERVAL_MS = 30_000;

/** 核实人查 VRChat 的总时限；超时就放弃这一次（请求本身 30 秒后也作废）。 */
export const GROUP_CHANNEL_VERIFY_TIMEOUT_MS = 20_000;

/** 已处理过的核实请求最多记多少条（超出按过期时间清理）。 */
const VERIFY_MEMORY_LIMIT = 200;

/**
 * 已经提示过的「邀请进入频道」最多记多少条。
 *
 * 与服务器同时存活的邀请上限对齐（约定 §9：默认 5000 条）。超过这个数只记日志，
 * **不淘汰仍未过期的记录** —— 挤掉一条仍在有效期内的去重记录，下一轮收件箱批次就会
 * 把同一条邀请再弹一遍。
 */
const SHOWN_INVITE_LIMIT = 5000;

export type GroupChannelClock = {
    now(): number;
    setTimeout(handler: () => void, ms: number): unknown;
    clearTimeout(handle: unknown): void;
    isHidden(): boolean;
};

/** 提示条上的按钮（与频道控制器的写法一致）。 */
export type GroupChannelToastAction = {
    label: string;
    onClick: () => void;
};

/** 控制器对外发出的一条提示（缺省用全局 toast）。 */
export type GroupChannelNotifyPayload = {
    type: 'info' | 'error' | 'success';
    title: string;
    actions?: GroupChannelToastAction[];
};

/** VRChat 群组相关的三个命令（测试里换成假实现）。 */
export type GroupChannelHttpResponse = { status: number; data: string };

export type GroupChannelVrchatCommands = {
    groupGet(input: { groupId: string }): Promise<GroupChannelHttpResponse>;
    groupMemberRoleIdsGet(input: {
        groupId: string;
        userId: string;
    }): Promise<string[] | null>;
    groupRolesGet(input: {
        groupId: string;
    }): Promise<GroupChannelHttpResponse>;
};

/** 控制事件发送失败时最多重试几次（只重试网络 / 限速这类「再发一次也许就行」的错）。 */
const GROUP_CONTROL_RETRY_MAX_ATTEMPTS = 3;
const GROUP_CONTROL_RETRY_BASE_MS = 1000;
const GROUP_CONTROL_RETRY_MAX_MS = 8000;

/**
 * 403 里表示「你已经不再是这个频道的成员」的明细。
 *
 * 403 本身只说明「这次操作没权限」（比如不是群主 / 管理员），不能当成员没了；
 * 只有服务器明说成员没了（`not_a_member` / 被踢 / 被移出 / 被封禁）才拆会话。
 */
const MEMBER_GONE_FORBIDDEN_DETAILS = new Set([
    'not_a_member',
    'member_gone',
    'kicked',
    'removed',
    'banned'
]);

/** 临时频道的错误码里，群组频道也认得的那几个（其余一律按 `unknown` 报）。 */
const TEMPORARY_STAGE_CODES = new Set<string>([
    'not_logged_in',
    'not_configured',
    'network',
    'rate_limited',
    'too_large',
    'not_found',
    'forbidden',
    'host_only',
    'not_in_stage'
]);

/**
 * 这个错误是不是「我的成员身份没了」——会话没救了，拆掉而不是退避重试。
 *
 * `banned`（被群主封禁）/ `not_a_member`（核实被撤销、被移出频道）都是终态：继续轮询
 * 只会一直撞同一堵墙，界面还停在一个不会再更新的房间里。
 */
export function isTerminalMembershipError(error: unknown): boolean {
    const kind = groupChannelApiErrorKind(error);
    if (kind === 'banned' || kind === 'not_a_member') {
        return true;
    }
    if (kind === 'forbidden' && error instanceof GroupChannelApiError) {
        return MEMBER_GONE_FORBIDDEN_DETAILS.has(textOf(error.detail));
    }
    return false;
}

export type GroupChannelControllerDeps = {
    api: GroupChannelApi;
    store: typeof useGroupChannelStore;
    clock: GroupChannelClock;
    getIdentity: () => GroupChannelIdentity | null;
    hasLicense: () => boolean;
    vrchat: GroupChannelVrchatCommands;
    /**
     * 请求用的凭证：频道的 `party_token`（单例接 `channelController.getPartyCredential()`）。
     * 拿不到（返回 null / 空串）时不再退回卡密，直接失败 `presence_disabled`。
     */
    getCredential?: () => Promise<string | null> | string | null;
    /** 订阅收件箱条目（缺省订阅频道 store 的 `invites`）。 */
    subscribeInbox?: (
        listener: (items: readonly unknown[]) => void
    ) => () => void;
    compressImage?: (file: Blob) => Promise<CompressedChannelImage>;
    /** 一起听引擎用的播放器（缺省用全局的网易云播放核心）。 */
    getListenPlayer?: () => ListenPlayerLike;
    /**
     * 进入群组频道的活动前先退出临时频道的活动（缺省：临时频道里确实在活动里时调
     * `channelController.setStage(null)`）。必须退成功：抛异常或返回 `{ ok: false }`
     * 都会让群组频道的活动进不去（两套同步引擎不能同时抢同一个播放器）。
     */
    leaveChannelStage?: () => Promise<unknown> | unknown;
    /**
     * 订阅「我在临时频道里参加的活动」（缺省订阅频道 store 的 `myStage`）。
     * 临时频道那边进了活动而我还在群组频道的活动里时，自动退出群组频道的活动。
     */
    subscribeChannelStage?: (
        listener: (stage: ChannelStageKind | null) => void
    ) => () => void;
    /** 一起听引擎的翻译函数（缺省用 i18n）。 */
    translate?: (key: string, values?: Record<string, unknown>) => string;
    /** 一起听引擎的提示（缺省用全局 toast）。 */
    toast?: (key: string, values?: Record<string, unknown>) => void;
    /**
     * 控制器主动发出的一条提示（缺省用全局 toast）。
     * 收件箱里的「邀请进入频道」用它弹标题 + 「加入频道」按钮。
     */
    notify?: (payload: GroupChannelNotifyPayload) => void;
    /**
     * 点「加入频道」时的路由跳转：路径 + 路由状态（缺省走 `ChannelHost` 登记的跳转函数，
     * 与频道控制器 `go()` 同一套机制）。
     */
    navigateTo?: (path: string, state?: unknown) => void;
};

type GroupChannelToken = {
    generation: number;
    userId: string | null;
    sessionId: number;
};

type GroupChannelSession = {
    id: number;
    groupId: string;
    /** 长轮询的 `since`。 */
    since: number;
    selfUserId: string;
    /** 我发的控制事件的序号（同一个人在频道内单调递增）。 */
    clientSeq: number;
};

type DelayEntry = {
    handle: unknown;
    resolve: () => void;
};

type SendJob = {
    token: GroupChannelToken;
    run: () => Promise<void>;
    /** `null` = 成功；否则是抛给调用方的错误。 */
    done: (error: GroupChannelApiError | null) => void;
};

/** 排队串行发送的控制事件。 */
type GroupControlJob = {
    stage: ChannelStageKind;
    type: GroupChannelControlType;
    token: GroupChannelToken;
    clientSeq: number;
    run: () => Promise<void>;
    /** `null` = 成功；否则是抛给调用方的错误。 */
    done: (error: GroupChannelApiError | null) => void;
};

/** 距第 `failures` 次失败后要等多久（窗口隐藏时翻倍）。 */
export function groupBackoffDelayMs(failures: number, hidden: boolean): number {
    const steps = Math.max(0, Math.trunc(failures) - 1);
    const base = Math.min(
        GROUP_CHANNEL_BACKOFF_BASE_MS * 2 ** steps,
        GROUP_CHANNEL_BACKOFF_MAX_MS
    );
    return hidden ? base * 2 : base;
}

/** 我的 VRChat 身份：用户 ID、昵称、头像（与频道控制器的读法一致）。 */
export function readGroupChannelIdentity(): GroupChannelIdentity | null {
    const auth = useRuntimeStore.getState().auth;
    const userId = String(auth.currentUserId || '').trim();
    if (!userId) {
        return null;
    }
    const snapshot = auth.currentUserSnapshot;
    const displayName =
        String(
            auth.currentUserDisplayName || snapshot?.displayName || ''
        ).trim() || userId;
    const avatarUrl = String(
        snapshot?.currentAvatarThumbnailImageUrl ||
            snapshot?.profilePicOverride ||
            snapshot?.iconUrl ||
            snapshot?.userIcon ||
            ''
    ).trim();
    return { userId, displayName, avatarUrl };
}

function clampText(value: unknown, max: number): string {
    return String(value ?? '')
        .trim()
        .slice(0, max);
}

function textOf(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

/** VRChat 群组资料里的群主 id（`ownerId` 或 `owner.id`）。 */
export function readGroupOwnerId(json: unknown): string {
    if (!isRecord(json)) {
        return '';
    }
    const direct = textOf(json.ownerId);
    if (direct) {
        return direct;
    }
    const owner = isRecord(json.owner) ? json.owner : null;
    return textOf(owner?.id) || textOf(owner?.userId) || textOf(owner?.user_id);
}

/** 群组资料里的群名与图标（创建频道时上报）。 */
function readGroupNameAndIcon(json: unknown): {
    groupName: string;
    groupIconUrl: string | null;
} {
    if (!isRecord(json)) {
        return { groupName: '', groupIconUrl: null };
    }
    const groupName = textOf(json.name) || textOf(json.displayName);
    const icon = textOf(json.iconUrl);
    return { groupName, groupIconUrl: icon || null };
}

/**
 * 我的成员资料里是不是还没有昵称（空串 / 就是用户 id）。
 *
 * 服务器只在 join 时记下成员的昵称与头像：以前用别的客户端加入、或当时没上报昵称时，
 * 频道里显示的就是一串 `usr_…`（左栏的「群主 usr_…」）。这时重新 join 一次，
 * 让服务器按这次上报的资料刷新。我不在线时 `present` 里没有我，
 * 按 `me` 推出来的资料同样没有昵称，也算需要刷新。
 */
export function needsSelfProfileRefresh(
    snapshot: GroupChannelSnapshot,
    selfUserId: string
): boolean {
    const id = textOf(selfUserId);
    if (!id) {
        return false;
    }
    const entry = (snapshot.present ?? []).find(
        (member) => textOf(member?.userId) === id
    );
    const name = textOf(entry?.displayName);
    return !name || name === id;
}

/** 身份组里哪些是管理身份组（`isManagementRole`）。 */
export function readManagementRoleIds(json: unknown): string[] {
    if (!Array.isArray(json)) {
        return [];
    }
    const ids: string[] = [];
    for (const role of json) {
        if (!isRecord(role) || role.isManagementRole !== true) {
            continue;
        }
        const id = textOf(role.id);
        if (id) {
            ids.push(id);
        }
    }
    return ids;
}

function vrchatFailureCode(error: unknown): GroupChannelErrorCode {
    if (isVrchatRequestError(error)) {
        if (error.status === 401 || error.status === 403) {
            return 'not_logged_in';
        }
        if (error.status === 404) {
            return 'not_found';
        }
        return 'unknown';
    }
    return 'network';
}

/** 把待播清单里的 `uid` 挪到 `overUid` 的位置；找不到时返回 null。 */
function reorderWatchQueue(
    queue: readonly WatchItem[],
    uid: string,
    overUid: string
): WatchItem[] | null {
    const from = queue.findIndex((item) => item.uid === uid);
    const to = queue.findIndex((item) => item.uid === overUid);
    if (from < 0 || to < 0) {
        return null;
    }
    if (from === to) {
        return queue.slice();
    }
    const next = queue.slice();
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    return next;
}

export function createGroupChannelController(
    deps: GroupChannelControllerDeps
): GroupChannelControllerApi {
    const { api, store, clock } = deps;

    let disposed = false;
    let started = false;
    let generation = 0;
    let lastIdentityUserId: string | null = null;
    let session: GroupChannelSession | null = null;
    let sessionCounter = 0;
    let eventsLoopCounter = 0;
    let eventsLoopToken = 0;
    let pollInFlight = false;
    let pingTimer: unknown = null;
    let joinToken = 0;
    /** 每次 `open()` 加一：并发打开时只有最后一次请求可以落地。 */
    let openGeneration = 0;
    /** 已读游标（只增不减）：迟到的旧 markRead 响应不能把游标拉回去。 */
    let readCursor = 0;
    let sendPumpRunning = false;
    let sendQueue: SendJob[] = [];
    let unsubscribeInbox: (() => void) | null = null;
    const delays = new Set<DelayEntry>();
    /** 已处理过的核实请求 id → 过期时刻（毫秒）。 */
    const handledVerifyRequests = new Map<string, number>();
    /** 已经提示过的「邀请进入频道」id → 过期时刻（毫秒）。 */
    const shownInvites = new Map<string, number>();
    /**
     * 已经为哪些群补报过自己的昵称 / 头像（`open()` 里发现成员资料没有昵称时 join 一次）。
     * 每次打开最多补一次，同一个会话里也不会反复补 —— 不会变成 join 风暴。
     */
    const selfProfileRefreshAttempted = new Set<string>();

    // ── 一起听 / 放映厅 ──
    /** 当前会话的同步引擎（打开频道时按群 id 建一份，关闭时丢掉）。 */
    let engines: GroupStageEngines | null = null;
    /** 我在这个频道里参加的活动；没参加为 null。 */
    let attachedStage: ChannelStageKind | null = null;
    /** 控制事件的串行发送队列。 */
    let controlQueue: GroupControlJob[] = [];
    let controlPumpRunning = false;
    /** 云端时间 − 本机时间（毫秒）：由活动事件 / 快照的云端时间戳估出来；还没估过为 null。 */
    let stageClockOffsetMs: number | null = null;
    let stageTickTimer: unknown = null;
    let stageReportTimer: unknown = null;
    let unsubscribeChannelStage: (() => void) | null = null;
    /** 长轮询是否正常（同步状态里「连接中断」用）。 */
    let connection: ChannelConnection = 'online';

    // ───────────────────────── 基础小工具 ─────────────────────────

    function identityUserId(): string | null {
        return deps.getIdentity()?.userId ?? null;
    }

    /** 控制器自己发提示时用的翻译（缺省用 i18n）。 */
    function translateText(
        key: string,
        values?: Record<string, unknown>
    ): string {
        return deps.translate
            ? deps.translate(key, values)
            : String(i18n.t(key, values));
    }

    /**
     * 当前请求要用的 `party_token`。拿不到就失败 `presence_disabled`（卡密可能绑定多个
     * VRChat 账号，服务器分不出是哪个账号，所以绝不退回卡密）。
     */
    async function requireCredential(): Promise<string> {
        const value = await deps.getCredential?.();
        const text = value === null || value === undefined ? '' : String(value);
        const token = text.trim();
        if (!token) {
            throw actionError('presence_disabled');
        }
        return token;
    }

    /**
     * 取凭证并确认会话还在：取凭证是异步的，这期间可能已经切了账号 / 关了频道 / 卸载，
     * 那就不能再拿新身份的凭证去发旧会话的请求（否则会拿错账号的 party_token）。
     * 返回 `null` = 会话已失效，调用方直接收手。
     */
    async function sessionCredential(
        token: GroupChannelToken
    ): Promise<string | null> {
        if (!isSessionCurrent(token)) {
            return null;
        }
        const credential = await requireCredential();
        return isSessionCurrent(token) ? credential : null;
    }

    /** 同上，但只要求身份没变（创建 / 加入 / 列表 / 查询这些不属于某个会话）。 */
    async function operationCredential(
        token: GroupChannelToken
    ): Promise<string | null> {
        if (!isCurrent(token)) {
            return null;
        }
        const credential = await requireCredential();
        return isCurrent(token) ? credential : null;
    }

    /** 这次失败是不是「成员核实过期了，需要重新核实」。 */
    function isReverifyRequired(error: unknown): boolean {
        return groupChannelApiErrorKind(error) === 'reverify_required';
    }

    /**
     * 成员接口统一走这里：遇到 `reverify_required`（核实超过 30 天）就自动重新加入一次
     * （走核实人流程，`joining.status` 会反映进度），成功后再把原来的请求重试一次；
     * 重新加入失败就把它的错误抛出去。每个调用最多重试一次，不会死循环。
     *
     * 成员身份没了（被封禁 / 被移出频道）时顺手把会话拆掉：再重试也没用。
     */
    async function withReverify<T>(
        groupId: string,
        token: GroupChannelToken,
        run: () => Promise<T>
    ): Promise<T> {
        try {
            return await run();
        } catch (error) {
            if (!isReverifyRequired(error)) {
                failSessionIfTerminal(error);
                throw error;
            }
            // 身份已经变了（切账号 / 卸载）就别替新身份去重新加入
            if (!isCurrent(token)) {
                throw error;
            }
            try {
                await controller.join(groupId);
            } catch (joinError) {
                failSessionIfTerminal(joinError);
                throw joinError;
            }
            try {
                return await run();
            } catch (retryError) {
                failSessionIfTerminal(retryError);
                throw retryError;
            }
        }
    }

    // ───────────────────────── 消息版本（防旧响应覆盖新事件） ─────────────────────────

    /** 消息 seq → 最近一次由事件流写入它的事件 seq。 */
    const messageRevisions = new Map<number, number>();

    function noteMessageEvent(
        message: GroupChannelMessage,
        eventSeq: number
    ): void {
        const seq = Number(message?.seq);
        if (Number.isFinite(seq) && seq > 0 && Number.isFinite(eventSeq)) {
            messageRevisions.set(
                seq,
                Math.max(messageRevisions.get(seq) ?? 0, eventSeq)
            );
        }
    }

    /**
     * 请求发起时的事件游标之后，事件流有没有更新过这条消息。
     * 有的话，迟到的接口响应（回应 / 撤回 / 历史分页）就不能再覆盖事件里的新状态。
     */
    function canApplyMessage(
        message: GroupChannelMessage,
        sinceEventSeq: number
    ): boolean {
        const seq = Number(message?.seq);
        if (!Number.isFinite(seq) || seq <= 0) {
            return false;
        }
        return (messageRevisions.get(seq) ?? 0) <= sinceEventSeq;
    }

    /** 把接口返回的消息写进 store（只写没被更新的事件盖掉的那些）。 */
    function applyResponseMessages(
        messages: readonly GroupChannelMessage[],
        sinceEventSeq: number
    ): void {
        const list = messages.filter((message) =>
            canApplyMessage(message, sinceEventSeq)
        );
        if (list.length > 0) {
            store.getState().upsertMessages(list);
            syncUnread();
        }
    }

    /** 未读数 = 最新消息 seq − 已读游标（与服务端 `max(0, lastSeq - lastReadSeq)` 一致）。 */
    function syncUnread(): void {
        const active = store.getState().active;
        if (!active) {
            return;
        }
        const lastSeq = Math.max(
            selectLastSeq(store.getState()),
            Number(active.snapshot.channel.lastSeq) || 0
        );
        const lastReadSeq = Number(active.snapshot.me.lastReadSeq) || 0;
        store.getState().setUnread(Math.max(0, lastSeq - lastReadSeq));
    }

    function operationToken(): GroupChannelToken {
        return {
            generation,
            userId: identityUserId(),
            sessionId: session?.id ?? 0
        };
    }

    function sessionToken(current: GroupChannelSession): GroupChannelToken {
        return {
            generation,
            userId: identityUserId(),
            sessionId: current.id
        };
    }

    function isCurrent(token: GroupChannelToken): boolean {
        return (
            !disposed &&
            generation === token.generation &&
            identityUserId() === token.userId
        );
    }

    function isSessionCurrent(token: GroupChannelToken): boolean {
        return isCurrent(token) && session?.id === token.sessionId;
    }

    /** 操作失败时抛的错误：`kind` / `code` 就是界面要翻译的错误码。 */
    function actionError(code: GroupChannelErrorCode): GroupChannelApiError {
        return new GroupChannelApiError(
            0,
            code,
            null,
            `group channel action failed (${code})`
        );
    }

    function notReadyCode(): GroupChannelErrorCode | null {
        if (!deps.getIdentity()?.userId) {
            return 'not_logged_in';
        }
        if (!deps.hasLicense()) {
            return 'not_configured';
        }
        return null;
    }

    function delay(ms: number): Promise<void> {
        return new Promise<void>((resolve) => {
            const entry: DelayEntry = {
                handle: null,
                resolve: () => resolve()
            };
            entry.handle = clock.setTimeout(() => {
                delays.delete(entry);
                resolve();
            }, ms);
            delays.add(entry);
        });
    }

    function flushDelays(): void {
        for (const entry of delays) {
            delays.delete(entry);
            clock.clearTimeout(entry.handle);
            entry.resolve();
        }
    }

    /** 给一个 Promise 加时限；超时返回 `null`（不取消底层请求，只是不再等它）。 */
    function withDeadline<T>(
        promise: Promise<T>,
        ms: number
    ): Promise<T | null> {
        return new Promise<T | null>((resolve, reject) => {
            let settled = false;
            const handle = clock.setTimeout(() => {
                if (settled) {
                    return;
                }
                settled = true;
                resolve(null);
            }, ms);
            promise.then(
                (value) => {
                    if (settled) {
                        return;
                    }
                    settled = true;
                    clock.clearTimeout(handle);
                    resolve(value);
                },
                (error: unknown) => {
                    if (settled) {
                        return;
                    }
                    settled = true;
                    clock.clearTimeout(handle);
                    reject(error);
                }
            );
        });
    }

    // ───────────────────────── 会话与轮询 ─────────────────────────

    function stopPingTimer(): void {
        if (pingTimer !== null) {
            clock.clearTimeout(pingTimer);
            pingTimer = null;
        }
    }

    function teardownSession(): void {
        generation += 1;
        eventsLoopToken = 0;
        pollInFlight = false;
        flushDelays();
        stopPingTimer();
        for (const job of sendQueue) {
            job.done(actionError('not_found'));
        }
        sendQueue = [];
        session = null;
        messageRevisions.clear();
        readCursor = 0;
        teardownStage();
        // 群组频道的图片地址是按身份取回来的：离开频道就释放，别让下一个身份看到
        clearCachedChannelImagesByPrefix(GROUP_IMAGE_CACHE_PREFIX);
    }

    /**
     * 成员身份没了（被封禁 / 被移出频道）：这个会话没救了。
     *
     * 拆掉会话（停长轮询 / 心跳 / 进度上报、拆同步引擎、清 `active`），把原因记进 store，
     * 界面据此显示错误卡而不是一个不会再更新的房间；不再退避重试 —— 重试只会一直撞
     * 同一堵墙。返回 true = 会话已经拆掉，调用方不要再重试。
     */
    function failSessionIfTerminal(error: unknown): boolean {
        if (!isTerminalMembershipError(error)) {
            return false;
        }
        const current = session;
        const active = store.getState().active;
        const groupId = current?.groupId ?? textOf(active?.groupId);
        if (!current && !active) {
            // 还没有会话（比如 open() 自己就失败了）：错误照常抛给界面
            return false;
        }
        console.debug(
            '[group-channel] membership ended, closing the session:',
            groupChannelApiErrorCode(error)
        );
        teardownSession();
        store.getState().closeActive();
        if (groupId) {
            store
                .getState()
                .setSessionError(groupId, groupChannelApiErrorCode(error));
        }
        return true;
    }

    function startPingLoop(current: GroupChannelSession): void {
        stopPingTimer();
        const token = sessionToken(current);
        const schedule = () => {
            pingTimer = clock.setTimeout(() => {
                pingTimer = null;
                if (!isSessionCurrent(token)) {
                    return;
                }
                // 有长轮询在飞时它本身就是心跳
                if (!pollInFlight) {
                    void withReverify(current.groupId, token, async () => {
                        const credential = await sessionCredential(token);
                        if (!credential) {
                            throw actionError('not_found');
                        }
                        return api.ping(current.groupId, credential);
                    })
                        .then((result) => {
                            if (!isSessionCurrent(token)) {
                                return;
                            }
                            store.getState().setPresent(result.present);
                        })
                        .catch(() => {
                            // 心跳失败交给长轮询的退避处理
                        });
                }
                if (isSessionCurrent(token)) {
                    schedule();
                }
            }, GROUP_CHANNEL_PING_INTERVAL_MS);
        };
        schedule();
    }

    function applyEvents(
        current: GroupChannelSession,
        events: readonly GroupChannelEvent[]
    ): boolean {
        let needsSnapshot = false;
        let touched = false;
        for (const event of events) {
            if (!isRecord(event)) {
                continue;
            }
            const seq = Number(event.seq);
            if (Number.isFinite(seq)) {
                current.since = Math.max(current.since, seq);
            }
            const type = String(event.type ?? '');
            if (type === 'message' || type === 'message_update') {
                const message = (event as { message?: GroupChannelMessage })
                    .message;
                if (message) {
                    // 记下「这条消息被哪个事件改过」：迟到的接口响应不能盖掉更新的事件
                    noteMessageEvent(message, seq);
                    store.getState().upsertMessages([message]);
                    touched = true;
                }
            } else if (type === 'channel_updated') {
                needsSnapshot = true;
            } else if (type === 'stage') {
                if (isGroupChannelStageEvent(event)) {
                    handleStageEvent(event);
                    touched = true;
                }
            }
        }
        if (touched) {
            syncUnread();
        }
        return needsSnapshot;
    }

    async function eventsLoop(
        current: GroupChannelSession,
        token: GroupChannelToken,
        loopToken: number
    ): Promise<void> {
        let failures = 0;
        /**
         * 这一轮失败周期里已经重新加入成功过；轮询成功或重新加入失败时重置。
         * （加入成功但下一个请求仍说核实过期 → 不再重复 join，只退避；
         *   加入本身失败了 → 退避之后允许再试一次。）
         */
        let reverifyAttempted = false;
        try {
            while (isSessionCurrent(token) && eventsLoopToken === loopToken) {
                try {
                    pollInFlight = true;
                    const credential = await sessionCredential(token);
                    if (!credential) {
                        pollInFlight = false;
                        return;
                    }
                    const result = await api.events(
                        current.groupId,
                        {
                            since: current.since,
                            waitSeconds: GROUP_CHANNEL_LONG_POLL_WAIT_SECONDS
                        },
                        credential
                    );
                    pollInFlight = false;
                    if (!isSessionCurrent(token)) {
                        return;
                    }
                    failures = 0;
                    reverifyAttempted = false;
                    connection = 'online';
                    const needsSnapshot = applyEvents(current, result.events);
                    // 在线名单不持久化：哪怕 events 为空也要用响应里的 present
                    store.getState().setPresent(result.present);
                    if (Number.isFinite(Number(result.eventSeq))) {
                        current.since = Math.max(
                            current.since,
                            Number(result.eventSeq)
                        );
                    }
                    if (needsSnapshot) {
                        try {
                            const snapshot = await withReverify(
                                current.groupId,
                                token,
                                async () => {
                                    const refreshCredential =
                                        await sessionCredential(token);
                                    if (!refreshCredential) {
                                        throw actionError('not_found');
                                    }
                                    return api.snapshot(
                                        current.groupId,
                                        refreshCredential
                                    );
                                }
                            );
                            if (!isSessionCurrent(token)) {
                                return;
                            }
                            store.getState().applySnapshot(snapshot);
                            syncStageFromSnapshot(snapshot);
                        } catch {
                            // 快照刷新失败不影响这一轮事件
                        }
                    }
                    await delay(
                        result.events.length === 0
                            ? POLL_GAP_EMPTY_MS
                            : clock.isHidden()
                              ? POLL_GAP_HIDDEN_MS
                              : POLL_GAP_MS
                    );
                } catch (error) {
                    pollInFlight = false;
                    if (!isSessionCurrent(token)) {
                        return;
                    }
                    // 成员身份没了（被封禁 / 被移出频道）：拆掉会话，不再退避重试
                    if (failSessionIfTerminal(error)) {
                        return;
                    }
                    if (isReverifyRequired(error)) {
                        // 核实过期：暂停轮询重新加入（走核实人流程），成功后再恢复。
                        // 同一轮失败里只加入一次：加入成功但核实人迟迟没结果时，
                        // 反复 join + 立刻再轮询会变成风暴。
                        if (!reverifyAttempted) {
                            reverifyAttempted = true;
                            try {
                                await controller.join(current.groupId);
                            } catch (joinError) {
                                console.debug(
                                    '[group-channel] re-verify failed:',
                                    groupChannelApiErrorCode(joinError)
                                );
                                if (failSessionIfTerminal(joinError)) {
                                    return;
                                }
                                // 这次重新加入没成功（多半是网络）：闸门放回去，
                                // 退避之后允许再试一次 —— 一次网络抖动不该让频道
                                // 一直卡在「核实过期」直到被关掉重开。
                                reverifyAttempted = false;
                                failures += 1;
                                await delay(
                                    groupBackoffDelayMs(
                                        failures,
                                        clock.isHidden()
                                    )
                                );
                                continue;
                            }
                            if (!isSessionCurrent(token)) {
                                return;
                            }
                            continue;
                        }
                        failures += 1;
                        console.debug(
                            '[group-channel] still reverify_required, backing off'
                        );
                        await delay(
                            groupBackoffDelayMs(failures, clock.isHidden())
                        );
                        continue;
                    }
                    failures += 1;
                    connection = 'reconnecting';
                    updateStageSyncView();
                    console.debug(
                        '[group-channel] events poll failed:',
                        groupChannelApiErrorCode(error)
                    );
                    await delay(
                        groupBackoffDelayMs(failures, clock.isHidden())
                    );
                }
            }
        } finally {
            if (eventsLoopToken === loopToken) {
                eventsLoopToken = 0;
                pollInFlight = false;
            }
        }
    }

    function startEventsLoop(current: GroupChannelSession): void {
        const loopToken = (eventsLoopCounter += 1);
        eventsLoopToken = loopToken;
        void eventsLoop(current, sessionToken(current), loopToken);
    }

    // ───────────────────────── 发送队列 ─────────────────────────

    /** 排队串行发送；失败时让返回的 Promise 以 `GroupChannelApiError` 拒绝。 */
    function enqueueSend(
        token: GroupChannelToken,
        run: () => Promise<void>
    ): Promise<void> {
        return new Promise<void>((resolve, reject) => {
            sendQueue.push({
                token,
                run,
                done: (error) => {
                    if (error) {
                        reject(error);
                    } else {
                        resolve();
                    }
                }
            });
            void pumpSendQueue();
        });
    }

    async function pumpSendQueue(): Promise<void> {
        if (sendPumpRunning) {
            return;
        }
        sendPumpRunning = true;
        try {
            while (sendQueue.length > 0) {
                const job = sendQueue.shift();
                if (!job) {
                    break;
                }
                if (!isSessionCurrent(job.token)) {
                    job.done(actionError('not_found'));
                    continue;
                }
                try {
                    await job.run();
                    job.done(null);
                } catch (error) {
                    job.done(actionError(groupChannelApiErrorCode(error)));
                }
            }
        } finally {
            sendPumpRunning = false;
        }
    }

    /** 打开着的频道（没有就返回失败）。 */
    function requireSession(): {
        current: GroupChannelSession;
        token: GroupChannelToken;
    } | null {
        const current = session;
        if (!current || disposed) {
            return null;
        }
        return { current, token: sessionToken(current) };
    }

    function noSessionCode(): GroupChannelErrorCode {
        return notReadyCode() ?? 'not_found';
    }

    /** 控制器已卸载 / 还没登录 / 没配卡密时的统一失败码。 */
    function unavailableCode(): GroupChannelErrorCode {
        return notReadyCode() ?? 'unknown';
    }

    /** 把任意错误变成调用方能用的 `GroupChannelApiError`（原本就是的保留 `kind` / `status`）。 */
    function toActionError(error: unknown): GroupChannelApiError {
        return error instanceof GroupChannelApiError
            ? error
            : actionError(groupChannelApiErrorCode(error));
    }

    /** 打开着的就是这个群的频道（否则失败）。 */
    function requireGroupSession(groupId: string): {
        current: GroupChannelSession;
        token: GroupChannelToken;
    } {
        const found = requireSession();
        if (!found || found.current.groupId !== textOf(groupId)) {
            throw actionError(noSessionCode());
        }
        return found;
    }

    /** 打开了某个频道（不带群 id 的便捷方法用；没打开就失败）。 */
    function requireOpenSession(): {
        current: GroupChannelSession;
        token: GroupChannelToken;
    } {
        const found = requireSession();
        if (!found) {
            throw actionError(noSessionCode());
        }
        return found;
    }

    // ───────────────────────── 一起听 / 放映厅 ─────────────────────────

    /** 云端时间（进度外推用）：本机时间 + 由活动事件估出来的偏移。 */
    function serverNow(): number {
        return clock.now() + (stageClockOffsetMs ?? 0);
    }

    /**
     * 记一次云端时间戳，刷新偏移。
     *
     * 每次观测 = 真实偏移 − 单程延迟，所以取「见过的最大值」最接近真实偏移；补拉回来的
     * 旧事件（`atMs` 远早于现在）不会把云端时间拉回去。
     */
    function noteServerTime(serverMs: unknown): void {
        const value = Number(serverMs);
        if (!Number.isFinite(value) || value <= 0) {
            return;
        }
        const offset = value - clock.now();
        const previous = stageClockOffsetMs;
        if (previous === null || offset > previous) {
            stageClockOffsetMs = offset;
            // 界面用它外推进度：变化不大时不写 store，免得每次事件都重渲染
            if (previous === null || Math.abs(offset - previous) >= 500) {
                store.getState().setClockOffsetMs(offset);
            }
        }
    }

    /** 把引擎算出的同步情况写进 store（界面显示「已同步 / 同步中 / 连接中断」）。 */
    function updateStageSyncView(nowServerMs: number = serverNow()): void {
        const stage = attachedStage;
        if (!stage || !engines) {
            return;
        }
        store
            .getState()
            .setStageSync(
                stage,
                engines[stage].getSyncView(nowServerMs, connection)
            );
    }

    function isControlType(type: string): type is GroupChannelControlType {
        return type === 'queue_add' || STAGE_CONTROL_EVENT_TYPES.includes(type);
    }

    /** 引擎要用的频道设置：谁能发控制事件（群主 / 管理员），VIP 歌曲怎么处理。 */
    function readStageSettings(
        current: GroupChannelSession
    ): StageChannelSettings | null {
        const active = store.getState().active;
        if (!active || active.groupId !== current.groupId) {
            return null;
        }
        const channel = active.snapshot.channel;
        const role = active.snapshot.me?.role ?? null;
        // 「仅房主可控制」打开时只有群主 / 管理员能发控制事件
        const canControl = role === 'owner' || role === 'manager';
        return {
            vipSongPolicy: normalizeVipSongPolicy(channel?.vipSongPolicy),
            hostOnlyControls: channel?.hostOnlyControls === true,
            hostUserId: canControl ? current.selfUserId : ''
        };
    }

    /** 引擎发的控制事件：只发我正在参加的那个活动的。 */
    function handleEngineControl(
        stage: ChannelStageKind,
        type: string,
        payload: unknown
    ): void {
        const current = session;
        if (!current || disposed || attachedStage !== stage) {
            return;
        }
        if (!isControlType(type)) {
            return;
        }
        void enqueueControl(stage, type, payload).catch((error: unknown) => {
            console.debug(
                '[group-channel] stage control failed:',
                groupChannelApiErrorCode(error)
            );
        });
    }

    /** 给当前会话建一组同步引擎（端口接到这个控制器，放映厅播放器按群 id 取）。 */
    function createEnginesForSession(
        current: GroupChannelSession
    ): GroupStageEngines {
        return createGroupStageEngines({
            groupId: current.groupId,
            sendControl: (stage, type, payload) =>
                handleEngineControl(stage, type, payload),
            sendReport: (body) => {
                void sendStageReport(body).catch((error: unknown) => {
                    handleStageError(body.stage, error);
                });
            },
            now: () => clock.now(),
            getServerNowMs: () => serverNow(),
            player: deps.getListenPlayer?.(),
            getChannelSettings: () => readStageSettings(current),
            translate: (key, values) => deps.translate?.(key, values) ?? key,
            toast: (key, values) => deps.toast?.(key, values)
        });
    }

    /** 换活动（`null` = 退出活动）：拆掉旧引擎、接上新引擎并起 / 停定时器。 */
    function setAttachedStage(next: ChannelStageKind | null): boolean {
        if (next === attachedStage) {
            return false;
        }
        const previous = attachedStage;
        if (previous && engines) {
            engines[previous].detach();
            store
                .getState()
                .setStageSync(previous, { status: 'synced', driftMs: null });
        }
        attachedStage = next;
        if (next && engines) {
            engines[next].attach(session?.selfUserId ?? '');
        }
        store.getState().setMeStage(next);
        if (next) {
            startStageLoops();
        } else {
            stopStageLoops();
        }
        return true;
    }

    /** 本地退出活动（服务器已经把人移出活动 / 明确说不在活动里）。 */
    function leaveStageLocally(): void {
        setAttachedStage(null);
    }

    /** 活动请求失败：服务器说「你不在这个活动里」时本地也退出来，其余只记日志。 */
    function handleStageError(stage: ChannelStageKind, error: unknown): void {
        if (
            groupChannelApiErrorKind(error) === 'not_in_stage' &&
            attachedStage === stage
        ) {
            leaveStageLocally();
            return;
        }
        console.debug(
            '[group-channel] stage request failed:',
            groupChannelApiErrorCode(error)
        );
    }

    /** 进入 / 退出活动接口的返回：写进 store、接上引擎。 */
    function applyStageResponse(
        result: GroupChannelStageResponse,
        requested: ChannelStageKind | null
    ): void {
        const current = session;
        if (!current || !engines) {
            return;
        }
        const listen = normalizeGroupStageSnapshot(result.listen);
        const watch = normalizeGroupStageSnapshot(result.watch);
        noteServerTime(listen.anchorServerMs);
        noteServerTime(watch.anchorServerMs);
        const meStage =
            result.me?.stage === undefined
                ? requested
                : normalizeGroupStageKind(result.me.stage);
        store.getState().applyStageSnapshots({
            listen,
            watch,
            me: {
                stage: meStage,
                synced:
                    result.me?.synced === undefined
                        ? undefined
                        : result.me.synced === true
            }
        });
        const attachedNow = setAttachedStage(meStage);
        if (!meStage) {
            return;
        }
        engines[meStage].onSnapshot(meStage === 'watch' ? watch : listen, {
            reset: attachedNow,
            serverNowMs: serverNow()
        });
        updateStageSyncView();
    }

    /** 整份快照（打开频道 / 频道设置变了重新取）：按 `me.stage` 接上或退出活动。 */
    function syncStageFromSnapshot(
        snapshot: GroupChannelSnapshot,
        options: { reset?: boolean } = {}
    ): void {
        const current = session;
        if (!current || !engines) {
            return;
        }
        const meStage = normalizeGroupStageKind(snapshot.me?.stage);
        const attachedNow = setAttachedStage(meStage);
        if (!meStage) {
            return;
        }
        const stageSnapshot = normalizeGroupStageSnapshot(snapshot[meStage]);
        noteServerTime(stageSnapshot.anchorServerMs);
        engines[meStage].onSnapshot(stageSnapshot, {
            reset: options.reset === true || attachedNow,
            serverNowMs: serverNow()
        });
        updateStageSyncView();
    }

    /** 长轮询带回来的活动事件：写进 store，再交给引擎。 */
    function handleStageEvent(event: GroupChannelStageEvent): void {
        const stage = normalizeGroupStageKind(event.stage);
        if (!stage) {
            return;
        }
        const snapshot = normalizeGroupStageSnapshot(event.snapshot);
        noteServerTime(event.atMs);
        noteServerTime(snapshot.anchorServerMs);
        store.getState().applyStageSnapshot(stage, snapshot);
        const current = session;
        if (!current || !engines || attachedStage !== stage) {
            return;
        }
        if (!snapshot.participants.includes(current.selfUserId)) {
            // 参加者名单里没有我了（60 秒没上报 / 被移出活动）：本地也退出来
            leaveStageLocally();
            return;
        }
        // 自己的回声不重复应用：控制事件的响应已经把这份状态写进去了
        if (event.fromUserId === current.selfUserId) {
            return;
        }
        engines[stage].onSnapshot(snapshot, { serverNowMs: serverNow() });
        updateStageSyncView();
    }

    /** 活动快照到了（控制事件的响应）：写进 store，引擎正在这个活动里就一并交给它。 */
    function applyControlSnapshot(
        stage: ChannelStageKind,
        snapshot: StageSnapshot
    ): void {
        const normalized = normalizeGroupStageSnapshot(snapshot);
        noteServerTime(normalized.anchorServerMs);
        store.getState().applyStageSnapshot(stage, normalized);
        if (engines && attachedStage === stage) {
            engines[stage].onSnapshot(normalized, { serverNowMs: serverNow() });
            updateStageSyncView();
        }
    }

    /** 发一次进度上报；返回的快照只写进 store（引擎靠事件与控制响应更新）。 */
    async function sendStageReport(body: ChannelReportBody): Promise<void> {
        const current = session;
        if (!current || disposed) {
            throw actionError(noSessionCode());
        }
        const token = sessionToken(current);
        const result = await withReverify(current.groupId, token, async () => {
            const credential = await sessionCredential(token);
            if (!credential) {
                throw actionError('not_found');
            }
            return api.report(current.groupId, body, credential);
        });
        if (!isSessionCurrent(token)) {
            throw actionError('not_found');
        }
        const listen = normalizeGroupStageSnapshot(result.listen);
        const watch = normalizeGroupStageSnapshot(result.watch);
        noteServerTime(listen.anchorServerMs);
        noteServerTime(watch.anchorServerMs);
        store.getState().applyStageSnapshots({
            listen,
            watch,
            me: { synced: result.synced === true }
        });
    }

    /** 按引擎当前掌握的状态拼一份上报体；还没应用过远端状态 / 没有播放器时返回 null。 */
    function stageReportBody(
        stage: ChannelStageKind
    ): ChannelReportBody | null {
        const engine = engines?.[stage];
        if (!engine) {
            return null;
        }
        const rev = engine.getAppliedRev();
        if (rev === null) {
            return null;
        }
        const local = engine.readLocalState();
        if (!local) {
            return null;
        }
        return {
            stage,
            rev,
            positionMs: Math.max(0, Math.round(Number(local.positionMs) || 0)),
            playing: local.playing === true
        };
    }

    /** 参加活动期间：引擎每秒驱动一次 + 每 5 秒上报一次进度。 */
    function startStageLoops(): void {
        if (stageTickTimer === null) {
            const scheduleTick = () => {
                stageTickTimer = clock.setTimeout(() => {
                    stageTickTimer = null;
                    const stage = attachedStage;
                    if (!session || !stage || !engines) {
                        return;
                    }
                    engines[stage].tick(serverNow());
                    updateStageSyncView();
                    if (session && attachedStage) {
                        scheduleTick();
                    }
                }, GROUP_CHANNEL_STAGE_TICK_INTERVAL_MS);
            };
            scheduleTick();
        }
        if (stageReportTimer === null) {
            const scheduleReport = () => {
                stageReportTimer = clock.setTimeout(() => {
                    stageReportTimer = null;
                    const stage = attachedStage;
                    if (!session || !stage) {
                        return;
                    }
                    const body = stageReportBody(stage);
                    if (body) {
                        void sendStageReport(body).catch((error: unknown) => {
                            handleStageError(stage, error);
                        });
                    }
                    if (session && attachedStage) {
                        scheduleReport();
                    }
                }, GROUP_CHANNEL_REPORT_INTERVAL_MS);
            };
            scheduleReport();
        }
    }

    function stopStageLoops(): void {
        if (stageTickTimer !== null) {
            clock.clearTimeout(stageTickTimer);
            stageTickTimer = null;
        }
        if (stageReportTimer !== null) {
            clock.clearTimeout(stageReportTimer);
            stageReportTimer = null;
        }
    }

    /** 会话没了：停定时器、拆引擎、让排队中的控制事件失败。 */
    function teardownStage(): void {
        stopStageLoops();
        if (engines) {
            engines.listen.detach();
            engines.watch.detach();
        }
        engines = null;
        attachedStage = null;
        for (const job of controlQueue) {
            job.done(actionError('not_found'));
        }
        controlQueue = [];
        stageClockOffsetMs = null;
        connection = 'online';
    }

    // ── 控制事件的串行发送（规则与临时频道一致） ──

    function isRetryableControlError(error: unknown): boolean {
        if (!(error instanceof GroupChannelApiError)) {
            return false;
        }
        // 只重试「再发一次也许就行」的错；`busy`（人数已满）/ `host_only` / `not_in_stage`
        // 这类重试也没用，直接把错误交给调用方
        if (error.kind === 'network' || error.kind === 'rate_limited') {
            return true;
        }
        return error.status === 408;
    }

    function dropPendingControls(
        predicate: (job: GroupControlJob) => boolean
    ): void {
        for (let index = controlQueue.length - 1; index >= 0; index -= 1) {
            const job = controlQueue[index];
            if (predicate(job)) {
                controlQueue.splice(index, 1);
                job.done(actionError('not_found'));
            }
        }
    }

    /**
     * 排队发一条控制事件；服务器确认后才 resolve，失败时以 `GroupChannelApiError` 拒绝。
     * 同一频道的事件串行发送，`clientSeq` 按人单调递增。
     */
    function enqueueControl(
        stage: ChannelStageKind,
        type: GroupChannelControlType,
        payload: unknown
    ): Promise<void> {
        const current = session;
        if (!current || disposed) {
            return Promise.reject(actionError(noSessionCode()));
        }
        const token = sessionToken(current);
        let carriedAdds: GroupControlJob[] = [];
        if (type === 'queue_replace') {
            // 点播的 queue_add 不能被整份清单替换吞掉：先摘出来，等新的 queue_replace
            // 入队后再放回去，保证顺序是 queue_replace → queue_add
            const remaining: GroupControlJob[] = [];
            for (const job of controlQueue) {
                if (job.stage === stage && job.type === 'queue_add') {
                    carriedAdds.push(job);
                } else {
                    remaining.push(job);
                }
            }
            if (carriedAdds.length > 0) {
                controlQueue.length = 0;
                controlQueue.push(...remaining);
            }
            // 只有携带完整状态的 queue_replace 才能替换旧的结构事件
            dropPendingControls((job) => job.stage === stage);
        } else if (type === 'track') {
            // track 不带清单：不能吞掉待发的 queue_replace；只合并更早的 track
            dropPendingControls(
                (job) => job.stage === stage && job.type === 'track'
            );
        } else if (type === 'play' || type === 'pause') {
            // play/pause 带播放状态与位置，可吞掉更早的播放状态 / 纯位置事件
            dropPendingControls(
                (job) =>
                    job.stage === stage &&
                    (job.type === 'play' ||
                        job.type === 'pause' ||
                        job.type === 'seek' ||
                        job.type === 'tick')
            );
        } else if (type === 'seek') {
            // seek / tick 不携带播放状态，绝不能删掉待发的 play / pause
            dropPendingControls(
                (job) =>
                    job.stage === stage &&
                    (job.type === 'seek' || job.type === 'tick')
            );
        } else if (type === 'tick') {
            const hasOtherControl = controlQueue.some(
                (job) => job.stage === stage && job.type !== 'tick'
            );
            if (hasOtherControl) {
                return Promise.resolve();
            }
            dropPendingControls(
                (job) => job.stage === stage && job.type === 'tick'
            );
        }
        current.clientSeq += 1;
        const clientSeq = current.clientSeq;
        const groupId = current.groupId;
        const promise = new Promise<void>((resolve, reject) => {
            controlQueue.push({
                stage,
                type,
                token,
                clientSeq,
                run: async () => {
                    let attempt = 0;
                    for (;;) {
                        try {
                            const response = await withReverify(
                                groupId,
                                token,
                                async () => {
                                    const credential =
                                        await sessionCredential(token);
                                    if (!credential) {
                                        throw actionError('not_found');
                                    }
                                    return api.sendControl(
                                        groupId,
                                        { stage, clientSeq, type, payload },
                                        credential
                                    );
                                }
                            );
                            if (!isSessionCurrent(token)) {
                                throw actionError('not_found');
                            }
                            applyControlSnapshot(stage, response.snapshot);
                            return;
                        } catch (error) {
                            if (!isSessionCurrent(token)) {
                                throw error;
                            }
                            attempt += 1;
                            if (
                                attempt >= GROUP_CONTROL_RETRY_MAX_ATTEMPTS ||
                                !isRetryableControlError(error)
                            ) {
                                throw error;
                            }
                            await delay(
                                Math.min(
                                    GROUP_CONTROL_RETRY_BASE_MS *
                                        2 ** (attempt - 1),
                                    GROUP_CONTROL_RETRY_MAX_MS
                                )
                            );
                            if (!isSessionCurrent(token)) {
                                throw error;
                            }
                        }
                    }
                },
                done: (error) => {
                    if (error) {
                        reject(error);
                    } else {
                        resolve();
                    }
                }
            });
            if (carriedAdds.length > 0) {
                controlQueue.push(...carriedAdds);
                carriedAdds = [];
            }
        });
        void pumpControlQueue();
        return promise;
    }

    async function pumpControlQueue(): Promise<void> {
        if (controlPumpRunning) {
            return;
        }
        controlPumpRunning = true;
        try {
            while (controlQueue.length > 0) {
                const job = controlQueue.shift();
                if (!job) {
                    break;
                }
                if (!isSessionCurrent(job.token)) {
                    job.done(actionError('not_found'));
                    continue;
                }
                try {
                    await job.run();
                    job.done(null);
                } catch (error) {
                    if (
                        groupChannelApiErrorKind(error) === 'not_in_stage' &&
                        attachedStage === job.stage
                    ) {
                        // 服务器说我已经不在这个活动里了：本地也退出来
                        leaveStageLocally();
                    }
                    job.done(toActionError(error));
                }
            }
        } finally {
            controlPumpRunning = false;
        }
    }

    // ── 放映厅清单 ──

    function currentWatchState(): StageState | null {
        if (session && attachedStage === 'watch' && engines) {
            const engineState = engines.watch.getCurrentState();
            if (engineState) {
                return engineState;
            }
        }
        const watch = store.getState().active?.watch ?? null;
        if (!watch) {
            return null;
        }
        if (!watch.state) {
            return {
                kind: 'watch',
                queue: [],
                currentUid: null,
                positionMs: 0,
                playing: false
            };
        }
        return {
            kind: 'watch',
            queue: (watch.state.queue ?? []) as WatchItem[],
            currentUid: watch.state.currentUid ?? null,
            positionMs: projectStagePositionMs(watch, serverNow()),
            playing: watch.state.playing === true
        };
    }

    function watchStateError(state: StageState): GroupChannelErrorCode | null {
        if (state.queue.length > CHANNEL_MAX_QUEUE) {
            return 'too_large';
        }
        if (
            stageStateJsonBytes({
                kind: 'watch',
                queue: state.queue as StageQueueItem[],
                currentUid: state.currentUid,
                positionMs: state.positionMs,
                playing: state.playing
            }) > STAGE_STATE_MAX_BYTES
        ) {
            return 'too_large';
        }
        return null;
    }

    /** 整份替换待播清单：在放映厅里就交给引擎（顺带应用到本机），否则直接发控制事件。 */
    function publishWatchState(state: StageState): Promise<void> {
        const invalid = watchStateError(state);
        if (invalid) {
            return Promise.reject(actionError(invalid));
        }
        if (attachedStage === 'watch' && engines) {
            engines.watch.publishState(state, { applyLocal: true });
            return Promise.resolve();
        }
        return enqueueControl('watch', 'queue_replace', {
            queue: state.queue,
            currentUid: state.currentUid,
            positionMs: state.positionMs,
            playing: state.playing
        });
    }

    /** 临时频道控制器按它的习惯返回 `{ ok: false, code }` 时取它的错误码；其余返回 null。 */
    function temporaryStageFailureCode(
        result: unknown
    ): GroupChannelErrorCode | null {
        if (!isRecord(result) || result.ok !== false) {
            return null;
        }
        const code = textOf(result.code);
        return TEMPORARY_STAGE_CODES.has(code)
            ? (code as GroupChannelErrorCode)
            : 'unknown';
    }

    /**
     * 换到另一个群组频道之前，先把当前频道里我参加的活动退掉。
     *
     * 尽力而为：退不掉也照常收掉旧会话（旧引擎已经拆了，本机不会两套引擎抢播放器；
     * 服务器那边没人上报，60 秒后自己把我移出活动）。不能因为旧活动退不掉就不让开新频道。
     */
    async function leaveAttachedStageBeforeSwitch(): Promise<void> {
        const current = session;
        if (!current || !attachedStage || disposed) {
            return;
        }
        const token = sessionToken(current);
        try {
            const credential = await sessionCredential(token);
            if (!credential) {
                return;
            }
            await api.setStage(current.groupId, null, credential);
        } catch (error) {
            console.debug(
                '[group-channel] leaving the previous group stage failed:',
                groupChannelApiErrorCode(error)
            );
        }
    }

    /**
     * 进入群组频道的活动前，先退出临时频道的活动（同一个人同一时间只参加一个）。
     *
     * 必须确认退成功：抛异常、或临时频道控制器返回 `{ ok: false, code }` 都算失败。
     * 退不掉还接着进群组频道的活动，两套同步引擎会同时抢同一个播放器（一起听还会
     * 两边各报一次进度），所以这里直接把错误抛给调用方 —— 群组频道的活动不进。
     */
    async function leaveTemporaryChannelStage(): Promise<void> {
        if (!deps.leaveChannelStage) {
            return;
        }
        let result: unknown;
        try {
            result = await deps.leaveChannelStage();
        } catch (error) {
            console.debug(
                '[group-channel] leaving the channel stage failed:',
                error
            );
            // 抛异常 = 这次退出没完成（网络 / 临时频道控制器没加载起来）
            throw error instanceof GroupChannelApiError
                ? error
                : actionError('network');
        }
        const code = temporaryStageFailureCode(result);
        if (code) {
            console.debug(
                '[group-channel] leaving the channel stage failed:',
                code
            );
            throw actionError(code);
        }
    }

    function defaultSubscribeChannelStage(
        listener: (stage: ChannelStageKind | null) => void
    ): () => void {
        let previous = useChannelStore.getState().myStage;
        return useChannelStore.subscribe((state) => {
            if (state.myStage === previous) {
                return;
            }
            previous = state.myStage;
            listener(state.myStage ?? null);
        });
    }

    function subscribeChannelStageIfNeeded(): void {
        if (unsubscribeChannelStage) {
            return;
        }
        const subscribe =
            deps.subscribeChannelStage ?? defaultSubscribeChannelStage;
        unsubscribeChannelStage = subscribe((stage) => {
            const current = session;
            if (!stage || !current || !attachedStage || disposed) {
                return;
            }
            // 临时频道那边进了活动：群组频道这边先退出来
            void controller
                .setStage(current.groupId, null)
                .catch((error: unknown) => {
                    console.debug(
                        '[group-channel] leaving the group stage failed:',
                        groupChannelApiErrorCode(error)
                    );
                });
        });
    }

    function unsubscribeChannelStageIfNeeded(): void {
        if (!unsubscribeChannelStage) {
            return;
        }
        try {
            unsubscribeChannelStage();
        } catch {
            // 忽略退订失败
        }
        unsubscribeChannelStage = null;
    }

    // ───────────────────────── 群主核对（客户端必做） ─────────────────────────

    async function readGroupOwner(groupId: string): Promise<{
        code: GroupChannelErrorCode | null;
        ownerId: string;
        groupName: string;
        groupIconUrl: string | null;
    }> {
        try {
            const response = await deps.vrchat.groupGet({ groupId });
            const json = unwrapVrchatGroupResponse(
                response,
                `groups/${encodeURIComponent(groupId)}`
            ).json;
            const { groupName, groupIconUrl } = readGroupNameAndIcon(json);
            return {
                code: null,
                ownerId: readGroupOwnerId(json),
                groupName,
                groupIconUrl
            };
        } catch (error) {
            return {
                code: vrchatFailureCode(error),
                ownerId: '',
                groupName: '',
                groupIconUrl: null
            };
        }
    }

    function profileFields(
        profile: GroupChannelProfile | undefined,
        identity: GroupChannelIdentity
    ): { displayName: string; avatarUrl: string | null } {
        return {
            displayName:
                clampText(profile?.displayName, 64) || identity.displayName,
            avatarUrl:
                profile?.avatarUrl === undefined
                    ? identity.avatarUrl || null
                    : profile.avatarUrl
        };
    }

    // ───────────────────────── 核实人处理 ─────────────────────────

    function pruneVerifyRequests(now: number): void {
        for (const [id, expiresAtMs] of handledVerifyRequests) {
            if (expiresAtMs <= now) {
                handledVerifyRequests.delete(id);
            }
        }
        while (handledVerifyRequests.size > VERIFY_MEMORY_LIMIT) {
            const oldest = handledVerifyRequests.keys().next().value;
            if (oldest === undefined) {
                break;
            }
            handledVerifyRequests.delete(oldest);
        }
    }

    function rememberVerifyRequest(
        requestId: string,
        expiresAtMs: number
    ): void {
        handledVerifyRequests.set(requestId, expiresAtMs);
        pruneVerifyRequests(clock.now());
    }

    /**
     * 这一条核实请求现在要不要处理。
     * 过期 / 已经处理过 / 没有当前身份 / 目标是我自己（申请人不能核实自己）→ 不处理。
     */
    function shouldHandleVerifyItem(item: GroupVerifyInboxItem): boolean {
        if (disposed) {
            return false;
        }
        const selfUserId = identityUserId();
        if (!selfUserId) {
            return false;
        }
        const requestId = textOf(item.request_id);
        const groupId = textOf(item.group_id);
        const targetUserId = textOf(item.target_user_id);
        if (!requestId || !groupId || !targetUserId) {
            return false;
        }
        if (targetUserId === selfUserId) {
            return false;
        }
        const now = clock.now();
        const expiresAtMs = Number(item.expires_at) * 1000;
        if (Number.isFinite(expiresAtMs) && expiresAtMs <= now) {
            return false;
        }
        if (handledVerifyRequests.has(requestId)) {
            return false;
        }
        return true;
    }

    /**
     * 用自己的 VRChat 登录查目标用户在这个群里的身份。
     *
     * - 绑定返回 `null`：Rust 侧现在**只有确认的 404「不是成员」**才返回 null（其它失败都
     *   会抛错），所以这个 `null` 可信，直接下「不是成员」的结论，申请人立刻拿到
     *   `not_a_member`，不用白等 20 秒超时。
     * - 绑定抛错 / 其它接口失败：查不出结论，**什么都不提交**，让服务器那边自己超时
     *   （一个错误的否定结论会把人挡在频道外）。
     */
    async function runWitnessChecks(
        groupId: string,
        targetUserId: string
    ): Promise<{
        isMember: boolean;
        isOwner: boolean;
        isManager: boolean;
        roleIds: string[];
    }> {
        const rawRoleIds = await deps.vrchat.groupMemberRoleIdsGet({
            groupId,
            userId: targetUserId
        });
        if (rawRoleIds === null) {
            // 确认不是这个群组的成员
            return {
                isMember: false,
                isOwner: false,
                isManager: false,
                roleIds: []
            };
        }
        if (!Array.isArray(rawRoleIds)) {
            // 既不是 null 也不是数组：认不出这是什么，按「查失败」处理，不下结论
            throw new Error('unexpected member role ids payload');
        }
        const roleIds = rawRoleIds
            .map((roleId) => textOf(roleId))
            .filter(Boolean);
        const rolesJson = unwrapVrchatGroupResponse(
            await deps.vrchat.groupRolesGet({ groupId }),
            `groups/${encodeURIComponent(groupId)}/roles`
        ).json;
        const managementIds = new Set(readManagementRoleIds(rolesJson));
        const isManager = roleIds.some((roleId) => managementIds.has(roleId));
        const groupJson = unwrapVrchatGroupResponse(
            await deps.vrchat.groupGet({ groupId }),
            `groups/${encodeURIComponent(groupId)}`
        ).json;
        const isOwner = readGroupOwnerId(groupJson) === targetUserId;
        return { isMember: true, isOwner, isManager, roleIds };
    }

    /** 处理一条核实请求；任何失败都只记日志，绝不抛给用户。 */
    async function handleVerifyItem(item: GroupVerifyInboxItem): Promise<void> {
        const requestId = textOf(item.request_id);
        const groupId = textOf(item.group_id);
        const targetUserId = textOf(item.target_user_id);
        const expiresAtMs = Number(item.expires_at) * 1000;
        rememberVerifyRequest(
            requestId,
            Number.isFinite(expiresAtMs) ? expiresAtMs : clock.now() + 60_000
        );
        const token = operationToken();
        try {
            const result = await withDeadline(
                runWitnessChecks(groupId, targetUserId),
                GROUP_CHANNEL_VERIFY_TIMEOUT_MS
            );
            if (result === null) {
                // 查 VRChat 超时：不下结论，服务器那边自己超时（VRChat 报错走下面的 catch）
                console.debug(
                    '[group-channel] verify timed out:',
                    requestId,
                    groupId
                );
                return;
            }
            if (!isCurrent(token)) {
                return;
            }
            const credential = await operationCredential(token);
            if (!credential) {
                return;
            }
            await api.submitVerify(
                {
                    requestId,
                    groupId,
                    targetUserId,
                    isMember: result.isMember,
                    isOwner: result.isOwner,
                    isManager: result.isManager,
                    roleIds: result.roleIds
                },
                credential
            );
            console.debug(
                '[group-channel] verify submitted:',
                requestId,
                result.isMember,
                result.isOwner,
                result.isManager
            );
        } catch (error) {
            console.debug(
                '[group-channel] verify failed:',
                requestId,
                groupChannelApiErrorCode(error)
            );
        }
    }

    // ───────────────────────── 邀请进入频道（收件箱里的 group_channel_invite） ─────────────────────────

    /** 清掉已过期的去重记录；超过上限只记日志，不淘汰仍未过期的记录。 */
    function pruneShownInvites(now: number): void {
        for (const [id, expiresAtMs] of shownInvites) {
            if (expiresAtMs <= now) {
                shownInvites.delete(id);
            }
        }
        if (shownInvites.size > SHOWN_INVITE_LIMIT) {
            console.debug(
                '[group-channel] shown invite ids over the limit:',
                shownInvites.size
            );
        }
    }

    function rememberInvite(inviteId: string, expiresAtMs: number): void {
        shownInvites.set(inviteId, expiresAtMs);
    }

    /**
     * 这一条「邀请进入频道」现在要不要提示。
     *
     * 过期 / 已经提示过 / 不是发给我的 / 没有当前身份 → 不提示（收件箱会一直带着没过期
     * 的邀请，所以必须按 id 去重，否则每次长轮询都会再弹一次）。
     */
    function shouldShowInviteItem(item: GroupChannelInviteInboxItem): boolean {
        if (disposed) {
            return false;
        }
        const selfUserId = identityUserId();
        if (!selfUserId) {
            return false;
        }
        const inviteId = textOf(item.id);
        const groupId = textOf(item.group_id);
        if (!inviteId || !groupId) {
            return false;
        }
        if (textOf(item.to_user_id) !== selfUserId) {
            return false;
        }
        const now = clock.now();
        const expiresAtMs = Number(item.expires_at) * 1000;
        if (Number.isFinite(expiresAtMs) && expiresAtMs <= now) {
            return false;
        }
        return !shownInvites.has(inviteId);
    }

    /** 弹一条「某某邀请你加入频道」+「加入频道」按钮；点按钮带路由状态跳到那个频道。 */
    function showInviteItem(item: GroupChannelInviteInboxItem): void {
        const inviteId = textOf(item.id);
        const groupId = textOf(item.group_id);
        const expiresAtMs = Number(item.expires_at) * 1000;
        rememberInvite(
            inviteId,
            Number.isFinite(expiresAtMs)
                ? expiresAtMs
                : clock.now() + 10 * 60_000
        );
        const name =
            textOf(item.from_display_name) || textOf(item.from_user_id);
        const notify = deps.notify ?? defaultNotify;
        const navigateTo = deps.navigateTo ?? channelNavigate;
        notify({
            type: 'info',
            title: translateText('view.channel_group.invite_toast', {
                name,
                title: textOf(item.channel_title)
            }),
            actions: [
                {
                    label: translateText('view.channel_group.state.join'),
                    onClick: () => {
                        navigateTo(buildGroupChannelRoute(groupId), {
                            groupChannelInvite: true
                        });
                    }
                }
            ]
        });
    }

    function handleInboxItems(items: readonly unknown[]): void {
        // 每批收件箱处理前先清掉已过期的去重记录。
        pruneShownInvites(clock.now());
        for (const item of items) {
            if (isGroupVerifyInboxItem(item)) {
                if (shouldHandleVerifyItem(item)) {
                    void handleVerifyItem(item);
                }
                continue;
            }
            if (!isGroupChannelInviteInboxItem(item)) {
                continue;
            }
            if (shouldShowInviteItem(item)) {
                showInviteItem(item);
            }
        }
    }

    function defaultSubscribeInbox(
        listener: (items: readonly unknown[]) => void
    ): () => void {
        let previous = useChannelStore.getState().invites;
        return useChannelStore.subscribe((state) => {
            if (state.invites === previous) {
                return;
            }
            previous = state.invites;
            listener(state.invites as readonly unknown[]);
        });
    }

    function subscribeInboxIfNeeded(): void {
        if (unsubscribeInbox) {
            return;
        }
        const subscribe = deps.subscribeInbox ?? defaultSubscribeInbox;
        unsubscribeInbox = subscribe((items) => {
            handleInboxItems(items);
        });
    }

    function unsubscribeInboxIfNeeded(): void {
        if (!unsubscribeInbox) {
            return;
        }
        try {
            unsubscribeInbox();
        } catch {
            // 忽略退订失败
        }
        unsubscribeInbox = null;
    }

    // ───────────────────────── 对外接口 ─────────────────────────

    const controller: GroupChannelControllerApi = {
        init() {
            disposed = false;
            if (!started) {
                started = true;
                lastIdentityUserId = identityUserId();
            }
            subscribeInboxIfNeeded();
            subscribeChannelStageIfNeeded();
        },

        dispose() {
            disposed = true;
            teardownSession();
            unsubscribeInboxIfNeeded();
            unsubscribeChannelStageIfNeeded();
            handledVerifyRequests.clear();
            shownInvites.clear();
            selfProfileRefreshAttempted.clear();
            store.getState().resetSession();
        },

        handleIdentityChange() {
            const userId = identityUserId();
            if (userId === lastIdentityUserId) {
                return;
            }
            lastIdentityUserId = userId;
            joinToken += 1;
            teardownSession();
            handledVerifyRequests.clear();
            // 换账号后收件箱是另一个人的：邀请去重记录也要清掉，新账号的邀请重新提示。
            shownInvites.clear();
            selfProfileRefreshAttempted.clear();
            store.getState().resetSession();
        },

        async refreshList(): Promise<void> {
            const notReady = disposed ? unavailableCode() : notReadyCode();
            if (notReady) {
                throw actionError(notReady);
            }
            const token = operationToken();
            // 列表分页：`GET /?offset=0&limit=200`，翻到 hasMore 为 false（最多 50 页）
            const list: GroupChannelListItem[] = [];
            try {
                for (
                    let page = 0;
                    page < GROUP_CHANNEL_LIST_MAX_PAGES;
                    page += 1
                ) {
                    const credential = await operationCredential(token);
                    if (!credential) {
                        throw actionError(unavailableCode());
                    }
                    const result = await api.list(
                        { offset: list.length, limit: GROUP_CHANNEL_LIST_PAGE },
                        credential
                    );
                    const channels = Array.isArray(result.channels)
                        ? result.channels
                        : [];
                    list.push(...channels);
                    if (!result.hasMore || channels.length === 0) {
                        break;
                    }
                }
            } catch (error) {
                throw actionError(groupChannelApiErrorCode(error));
            }
            if (!isCurrent(token)) {
                throw actionError(unavailableCode());
            }
            store.getState().setList(list);
        },

        async lookup(
            groupIds: readonly string[]
        ): Promise<Record<string, LookupEntry>> {
            const ids = (groupIds ?? [])
                .map((groupId) => textOf(groupId))
                .filter(Boolean);
            if (ids.length === 0 || disposed) {
                return {};
            }
            const state = store.getState();
            // 没聚焦账号 / 没配卡密：以前只是悄悄返回空对象，界面会一直停在
            // 「正在读取频道信息…」。现在把原因写进 store，界面才能给出「重试」。
            if (!deps.getIdentity()?.userId) {
                state.setLookupFailure(ids, 'no_account');
                return {};
            }
            if (!deps.hasLicense()) {
                state.setLookupFailure(ids, 'not_configured');
                return {};
            }
            const token = operationToken();
            state.setLookupLoading(ids);
            try {
                const credential = await operationCredential(token);
                if (!credential) {
                    // 取凭证期间身份变了：新的查询会自己写状态，这里不记失败。
                    return {};
                }
                const entries = await api.lookup(ids, credential);
                if (isCurrent(token)) {
                    store.getState().mergeLookup(entries);
                    store.getState().clearLookupStatus(ids);
                }
                return entries;
            } catch (error) {
                const kind = groupChannelApiErrorKind(error);
                console.debug('[group-channel] lookup failed:', kind);
                if (isCurrent(token)) {
                    store
                        .getState()
                        .setLookupFailure(
                            ids,
                            kind === null || kind === 'expired'
                                ? 'unknown'
                                : kind
                        );
                }
                return {};
            }
        },

        /**
         * 邀请对方进入频道（约定 §9）。不需要当前正开着这个频道的会话。
         * 失败不抛异常：把错误码交给界面翻译成一句话。
         */
        async inviteToChannel(
            groupId: string,
            userId: string
        ): Promise<{ ok: true } | { ok: false; error: GroupChannelApiError }> {
            const id = textOf(groupId);
            const target = textOf(userId);
            const notReady = disposed ? unavailableCode() : notReadyCode();
            if (notReady) {
                return { ok: false, error: actionError(notReady) };
            }
            if (!id || !target) {
                return { ok: false, error: actionError('not_found') };
            }
            const token = operationToken();
            try {
                const credential = await operationCredential(token);
                if (!credential) {
                    return {
                        ok: false,
                        error: actionError(unavailableCode())
                    };
                }
                await api.inviteToChannel(id, target, credential);
                return { ok: true };
            } catch (error) {
                return { ok: false, error: toActionError(error) };
            }
        },

        async create(
            groupId: string,
            profile?: GroupChannelProfile
        ): Promise<GroupChannelSnapshot> {
            const id = textOf(groupId);
            const notReady = disposed ? unavailableCode() : notReadyCode();
            if (notReady) {
                throw actionError(notReady);
            }
            const identity = deps.getIdentity();
            if (!identity || !id) {
                throw actionError('not_found');
            }
            const token = operationToken();
            const request = (joinToken += 1);
            store.getState().setJoining(id, 'creating');
            const owner = await readGroupOwner(id);
            if (request !== joinToken || !isCurrent(token)) {
                throw actionError('not_found');
            }
            if (owner.code) {
                store.getState().setJoiningError(owner.code);
                throw actionError(owner.code);
            }
            if (!owner.ownerId || owner.ownerId !== identity.userId) {
                store.getState().setJoiningError('creator_not_owner');
                throw actionError('creator_not_owner');
            }
            const fields = profileFields(profile, identity);
            let snapshot: GroupChannelSnapshot;
            try {
                const credential = await operationCredential(token);
                if (!credential) {
                    throw actionError('not_found');
                }
                snapshot = await api.create(
                    id,
                    {
                        displayName: fields.displayName,
                        avatarUrl: fields.avatarUrl,
                        groupName:
                            clampText(profile?.groupName, 120) ||
                            owner.groupName,
                        groupIconUrl:
                            profile?.groupIconUrl === undefined
                                ? owner.groupIconUrl
                                : profile.groupIconUrl
                    },
                    credential
                );
            } catch (error) {
                const code = groupChannelApiErrorCode(error);
                if (request === joinToken && isCurrent(token)) {
                    store.getState().setJoiningError(code);
                }
                throw actionError(code);
            }
            if (request !== joinToken || !isCurrent(token)) {
                throw actionError('not_found');
            }
            store.getState().clearJoining();
            return snapshot;
        },

        async join(
            groupId: string,
            profile?: GroupChannelProfile
        ): Promise<GroupChannelSnapshot> {
            const id = textOf(groupId);
            const notReady = disposed ? unavailableCode() : notReadyCode();
            if (notReady) {
                throw actionError(notReady);
            }
            const identity = deps.getIdentity();
            if (!identity || !id) {
                throw actionError('not_found');
            }
            const token = operationToken();
            const request = (joinToken += 1);
            store.getState().setJoining(id, 'joining');
            // 重新申请加入 = 用户在重试：上一次「被终止」的原因已经过期
            store.getState().clearSessionError(id);
            // 防抢注：频道创建者必须就是群主
            let entries: Record<string, LookupEntry>;
            try {
                const credential = await operationCredential(token);
                if (!credential) {
                    throw actionError('not_found');
                }
                entries = await api.lookup([id], credential);
            } catch (error) {
                const code = groupChannelApiErrorCode(error);
                if (request === joinToken && isCurrent(token)) {
                    store.getState().setJoiningError(code);
                }
                throw actionError(code);
            }
            if (request !== joinToken || !isCurrent(token)) {
                throw actionError('not_found');
            }
            store.getState().mergeLookup(entries);
            const entry = entries[id];
            if (!entry || entry.exists !== true) {
                store.getState().setJoiningError('not_found');
                throw actionError('not_found');
            }
            const owner = await readGroupOwner(id);
            if (request !== joinToken || !isCurrent(token)) {
                throw actionError('not_found');
            }
            if (owner.code) {
                store.getState().setJoiningError(owner.code);
                throw actionError(owner.code);
            }
            if (!owner.ownerId || entry.createdByUserId !== owner.ownerId) {
                store.getState().setJoiningError('creator_not_owner');
                throw actionError('creator_not_owner');
            }
            const fields = profileFields(profile, identity);
            store.getState().setJoining(id, 'verifying');
            let snapshot: GroupChannelSnapshot;
            try {
                const credential = await operationCredential(token);
                if (!credential) {
                    throw actionError('not_found');
                }
                snapshot = await api.join(
                    id,
                    {
                        displayName: fields.displayName,
                        avatarUrl: fields.avatarUrl,
                        waitSeconds: GROUP_CHANNEL_JOIN_WAIT_SECONDS
                    },
                    credential
                );
            } catch (error) {
                const code = groupChannelApiErrorCode(error);
                if (request === joinToken && isCurrent(token)) {
                    store.getState().setJoiningError(code);
                }
                throw actionError(code);
            }
            if (request !== joinToken || !isCurrent(token)) {
                throw actionError('not_found');
            }
            store.getState().clearJoining();
            return snapshot;
        },

        async open(groupId: string): Promise<GroupChannelSnapshot> {
            const id = textOf(groupId);
            const notReady = disposed ? unavailableCode() : notReadyCode();
            if (notReady) {
                throw actionError(notReady);
            }
            if (!id) {
                throw actionError('not_found');
            }
            // 重新打开 = 用户在重试：上一次「被终止」的原因已经过期
            store.getState().clearSessionError(id);
            // 同一个频道已经开着（页面在会话建立后还会再调一次 open）：先不收，
            // 群主复核通过就沿用现有会话；复核不过再在下面收掉，不留旧会话。
            // 打开的是别的频道：立刻收掉旧会话。
            const reopeningActive =
                Boolean(session) &&
                session?.groupId === id &&
                store.getState().active?.groupId === id;
            if (session && !reopeningActive) {
                // 换频道而我还停在旧频道的活动里（比如在网易云页一起听，又去开另一个群）：
                // 先把旧活动退掉，别让服务器那边以为我同时在两个频道的活动里。
                await leaveAttachedStageBeforeSwitch();
                teardownSession();
                store.getState().closeActive();
            }
            // 并发打开时只有最后一次请求可以落地（最新请求的频道优先）
            const request = (openGeneration += 1);
            const superseded = () => openGeneration !== request;
            const token = operationToken();
            let snapshot: GroupChannelSnapshot;
            try {
                snapshot = await withReverify(id, token, async () => {
                    const credential = await operationCredential(token);
                    if (!credential) {
                        throw actionError('not_found');
                    }
                    return api.snapshot(id, credential);
                });
            } catch (error) {
                throw actionError(groupChannelApiErrorCode(error));
            }
            if (superseded()) {
                // 已经有更新的 open 接管了：什么都不装，直接把快照交回去
                return snapshot;
            }
            if (!isCurrent(token)) {
                throw actionError('not_found');
            }
            // 每次打开都要重新向 VRChat 核对：频道创建者是否仍是群主（防抢注 / 群主换人）
            const owner = await readGroupOwner(id);
            if (superseded()) {
                return snapshot;
            }
            if (!isCurrent(token)) {
                throw actionError('not_found');
            }
            if (owner.code) {
                if (reopeningActive && session?.groupId === id) {
                    teardownSession();
                    store.getState().closeActive();
                }
                throw actionError(owner.code);
            }
            if (
                !owner.ownerId ||
                snapshot.channel?.createdByUserId !== owner.ownerId
            ) {
                if (reopeningActive && session?.groupId === id) {
                    teardownSession();
                    store.getState().closeActive();
                }
                throw actionError('creator_not_owner');
            }
            // 我的成员资料里还没有昵称（左栏会显示成「群主 usr_…」）：重新 join 一次，
            // 让服务器按这次上报的昵称 / 头像刷新。失败不影响进频道。
            const selfUserIdForRefresh =
                textOf(snapshot.me?.userId) || (identityUserId() ?? '');
            if (
                selfUserIdForRefresh &&
                !selfProfileRefreshAttempted.has(id) &&
                needsSelfProfileRefresh(snapshot, selfUserIdForRefresh)
            ) {
                selfProfileRefreshAttempted.add(id);
                let refreshed: GroupChannelSnapshot | null = null;
                try {
                    refreshed = await controller.join(id);
                } catch {
                    // 补报失败就算了：频道照常打开，但别把 join 的错误留在状态卡上
                    if (isCurrent(token)) {
                        store.getState().clearJoining();
                    }
                }
                if (superseded()) {
                    return snapshot;
                }
                if (!isCurrent(token)) {
                    throw actionError('not_found');
                }
                if (refreshed) {
                    // 服务器已经按这次 join 刷新了资料：把我自己的那条在线记录换成新的，
                    // 不用等下一轮心跳左栏才显示对名字。
                    const mine = (refreshed.present ?? []).find(
                        (member) =>
                            textOf(member?.userId) === selfUserIdForRefresh
                    );
                    if (mine && textOf(mine.displayName)) {
                        snapshot = {
                            ...snapshot,
                            present: (snapshot.present ?? []).map((member) =>
                                textOf(member?.userId) === selfUserIdForRefresh
                                    ? {
                                          ...member,
                                          displayName: mine.displayName,
                                          avatarUrl:
                                              mine.avatarUrl ?? member.avatarUrl
                                      }
                                    : member
                            )
                        };
                    }
                }
            }
            if (reopeningActive && session?.groupId === id) {
                // 重复打开同一个频道：保留心跳与长轮询，只刷新快照（不重新起循环，
                // 否则页面会在「已进入 → 重新打开 → 关闭」之间来回）。
                store.getState().applySnapshot(snapshot);
                syncStageFromSnapshot(snapshot);
                return snapshot;
            }
            const selfUserId = identityUserId() ?? '';
            const current: GroupChannelSession = {
                id: (sessionCounter += 1),
                groupId: id,
                since: Number(snapshot.eventSeq) || 0,
                selfUserId,
                clientSeq: 0
            };
            session = current;
            readCursor = Number(snapshot.me?.lastReadSeq) || 0;
            for (const message of snapshot.recent ?? []) {
                noteMessageEvent(message, current.since);
            }
            store.getState().openActive(id, snapshot);
            // 断线重连后服务器可能还记着我在某个活动里：按快照接上引擎
            engines = createEnginesForSession(current);
            syncStageFromSnapshot(snapshot, { reset: true });
            startEventsLoop(current);
            startPingLoop(current);
            return snapshot;
        },

        close() {
            teardownSession();
            store.getState().closeActive();
        },

        async loadOlder(): Promise<void> {
            const found = requireSession();
            if (!found) {
                throw actionError(noSessionCode());
            }
            const { current, token } = found;
            const state = store.getState();
            const active = state.active;
            if (!active || active.groupId !== current.groupId) {
                throw actionError('not_found');
            }
            if (active.loadingOlder) {
                return;
            }
            const oldest = active.order.length > 0 ? active.order[0] : 0;
            if (oldest <= 1) {
                state.setLoadingOlder(false);
                return;
            }
            state.setLoadingOlder(true);
            const sinceEventSeq = current.since;
            let messages: GroupChannelMessage[];
            try {
                messages = await withReverify(
                    current.groupId,
                    token,
                    async () => {
                        const credential = await sessionCredential(token);
                        if (!credential) {
                            throw actionError('not_found');
                        }
                        return api.messages(
                            current.groupId,
                            {
                                before: oldest,
                                limit: GROUP_CHANNEL_HISTORY_PAGE
                            },
                            credential
                        );
                    }
                );
            } catch (error) {
                if (isSessionCurrent(token)) {
                    store.getState().setLoadingOlder(false);
                }
                throw actionError(groupChannelApiErrorCode(error));
            }
            if (!isSessionCurrent(token)) {
                throw actionError('not_found');
            }
            store.getState().prependOlder(
                // 历史分页也可能迟到：只写没被更新的事件改过的那些
                messages.filter((message) =>
                    canApplyMessage(message, sinceEventSeq)
                ),
                messages.length >= GROUP_CHANNEL_HISTORY_PAGE
            );
        },

        async sendMessage(
            text: string,
            options?: GroupChannelSendOptions
        ): Promise<void> {
            const found = requireSession();
            if (!found) {
                throw actionError(noSessionCode());
            }
            const body = clampText(text, GROUP_CHANNEL_MAX_MESSAGE_CHARS);
            if (!body) {
                throw actionError('unknown');
            }
            const { current, token } = found;
            await enqueueSend(token, async () => {
                const sinceEventSeq = current.since;
                const response = await withReverify(
                    current.groupId,
                    token,
                    async () => {
                        const credential = await sessionCredential(token);
                        if (!credential) {
                            // 会话在取凭证期间失效（切账号 / 关闭 / 卸载）：不拿新身份的凭证发旧请求
                            return null;
                        }
                        return api.sendMessage(
                            current.groupId,
                            {
                                text: body,
                                replyTo:
                                    typeof options?.replyTo === 'number'
                                        ? options.replyTo
                                        : null,
                                mentions: Array.isArray(options?.mentions)
                                    ? options.mentions
                                          .map(String)
                                          .filter(Boolean)
                                    : []
                            },
                            credential
                        );
                    }
                );
                if (!isSessionCurrent(token) || !response?.message) {
                    return;
                }
                applyResponseMessages([response.message], sinceEventSeq);
            });
        },

        async sendImage(file: Blob): Promise<void> {
            const found = requireSession();
            if (!found) {
                throw actionError(noSessionCode());
            }
            const { current, token } = found;
            let compressed: CompressedChannelImage;
            try {
                compressed = await (deps.compressImage ?? compressGroupImage)(
                    file
                );
            } catch {
                throw actionError('too_large');
            }
            // 群组频道的图片上限比临时频道严：上传前本地先卡一道，省得白跑一趟 413
            if (compressed.bytes > GROUP_CHANNEL_IMAGE_MAX_BYTES) {
                throw actionError('too_large');
            }
            if (!isSessionCurrent(token)) {
                throw actionError('not_found');
            }
            await enqueueSend(token, async () => {
                const sinceEventSeq = current.since;
                const response = await withReverify(
                    current.groupId,
                    token,
                    async () => {
                        const credential = await sessionCredential(token);
                        if (!credential) {
                            return null;
                        }
                        return api.sendImage(
                            current.groupId,
                            {
                                dataBase64: compressed.dataBase64,
                                mime: compressed.mime,
                                width: compressed.width,
                                height: compressed.height
                            },
                            credential
                        );
                    }
                );
                if (!isSessionCurrent(token) || !response?.message) {
                    return;
                }
                applyResponseMessages([response.message], sinceEventSeq);
            });
        },

        async loadImage(imageId: string): Promise<string | null> {
            const id = textOf(imageId);
            const current = session;
            if (!id || !current || disposed) {
                return null;
            }
            const token = sessionToken(current);
            // 键里带身份：换账号后同一张图必须重新取，不能复用上一个身份的地址
            const selfUserId = identityUserId() ?? '';
            return loadCachedChannelImage(
                `${GROUP_IMAGE_CACHE_PREFIX}${selfUserId}:${current.groupId}:${id}`,
                async () => {
                    const result = await withReverify(
                        current.groupId,
                        token,
                        async () => {
                            const credential = await sessionCredential(token);
                            if (!credential) {
                                return null;
                            }
                            return api.loadImage(
                                current.groupId,
                                id,
                                credential
                            );
                        }
                    );
                    if (!isSessionCurrent(token)) {
                        return null;
                    }
                    return result;
                }
            );
        },

        async toggleReaction(
            seq: number,
            emoji: string,
            on?: boolean
        ): Promise<void> {
            const found = requireSession();
            if (!found) {
                throw actionError(noSessionCode());
            }
            const { current, token } = found;
            const name = textOf(emoji);
            if (!name || !Number.isFinite(Number(seq))) {
                throw actionError('unknown');
            }
            const active = store.getState().active;
            const message = active?.messages[Number(seq)];
            const selfUserId = identityUserId() ?? '';
            const alreadyOn = Boolean(
                message?.reactions?.[name]?.includes(selfUserId)
            );
            const next = on === undefined ? !alreadyOn : Boolean(on);
            await enqueueSend(token, async () => {
                const sinceEventSeq = current.since;
                const response = await withReverify(
                    current.groupId,
                    token,
                    async () => {
                        const credential = await sessionCredential(token);
                        if (!credential) {
                            return null;
                        }
                        return api.toggleReaction(
                            current.groupId,
                            Number(seq),
                            { emoji: name, on: next },
                            credential
                        );
                    }
                );
                if (!isSessionCurrent(token) || !response?.message) {
                    return;
                }
                applyResponseMessages([response.message], sinceEventSeq);
            });
        },

        async deleteMessage(seq: number): Promise<void> {
            const found = requireSession();
            if (!found) {
                throw actionError(noSessionCode());
            }
            const { current, token } = found;
            if (!Number.isFinite(Number(seq))) {
                throw actionError('unknown');
            }
            await enqueueSend(token, async () => {
                const sinceEventSeq = current.since;
                const response = await withReverify(
                    current.groupId,
                    token,
                    async () => {
                        const credential = await sessionCredential(token);
                        if (!credential) {
                            return null;
                        }
                        return api.deleteMessage(
                            current.groupId,
                            Number(seq),
                            credential
                        );
                    }
                );
                if (!isSessionCurrent(token) || !response?.message) {
                    return;
                }
                applyResponseMessages([response.message], sinceEventSeq);
            });
        },

        async reportCard(card: GroupCard): Promise<void> {
            const found = requireSession();
            if (!found) {
                throw actionError(noSessionCode());
            }
            const { current, token } = found;
            await enqueueSend(token, async () => {
                const sinceEventSeq = current.since;
                const response = await withReverify(
                    current.groupId,
                    token,
                    async () => {
                        const credential = await sessionCredential(token);
                        if (!credential) {
                            return null;
                        }
                        return api.reportCard(
                            current.groupId,
                            card,
                            credential
                        );
                    }
                );
                if (!isSessionCurrent(token) || !response?.message) {
                    return;
                }
                applyResponseMessages([response.message], sinceEventSeq);
            });
        },

        async markRead(seq?: number): Promise<void> {
            const found = requireSession();
            if (!found) {
                throw actionError(noSessionCode());
            }
            const { current, token } = found;
            const state = store.getState();
            const target = Number.isFinite(Number(seq))
                ? Math.floor(Number(seq))
                : selectLastSeq(state);
            if (target <= 0) {
                return;
            }
            let result: { unread: number };
            try {
                result = await withReverify(
                    current.groupId,
                    token,
                    async () => {
                        const credential = await sessionCredential(token);
                        if (!credential) {
                            throw actionError('not_found');
                        }
                        return api.markRead(
                            current.groupId,
                            target,
                            credential
                        );
                    }
                );
            } catch (error) {
                throw actionError(groupChannelApiErrorCode(error));
            }
            if (!isSessionCurrent(token)) {
                throw actionError('not_found');
            }
            // 已读游标只增不减：迟到的旧响应不能把游标拉回去
            if (target < readCursor) {
                return;
            }
            readCursor = target;
            const active = store.getState().active;
            const snapshot = active?.snapshot;
            if (snapshot) {
                store.getState().applySnapshot({
                    ...snapshot,
                    me: { ...snapshot.me, lastReadSeq: target },
                    unread: Number(result.unread) || 0
                });
            } else {
                store.getState().setUnread(Number(result.unread) || 0);
            }
        },

        async setPinned(seqs: number[]): Promise<void> {
            const found = requireSession();
            if (!found) {
                throw actionError(noSessionCode());
            }
            const { current, token } = found;
            const list: number[] = [];
            for (const raw of Array.isArray(seqs) ? seqs : []) {
                const seq = Number(raw);
                if (!Number.isFinite(seq) || seq <= 0 || list.includes(seq)) {
                    continue;
                }
                list.push(Math.floor(seq));
                if (list.length >= GROUP_CHANNEL_MAX_PINNED) {
                    break;
                }
            }
            await enqueueSend(token, async () => {
                const response = await withReverify(
                    current.groupId,
                    token,
                    async () => {
                        const credential = await sessionCredential(token);
                        if (!credential) {
                            return null;
                        }
                        return api.setPinned(current.groupId, list, credential);
                    }
                );
                if (!isSessionCurrent(token)) {
                    return;
                }
                if (response?.channel) {
                    store.getState().applyChannelInfo(response.channel);
                }
            });
        },

        async updateChannel(input: GroupChannelUpdateInput): Promise<void> {
            const found = requireSession();
            if (!found) {
                throw actionError(noSessionCode());
            }
            const { current, token } = found;
            const body: GroupChannelUpdateInput = {};
            if (input?.title !== undefined) {
                const title = clampText(
                    input.title,
                    GROUP_CHANNEL_MAX_TITLE_CHARS
                );
                if (!title) {
                    throw actionError('unknown');
                }
                body.title = title;
            }
            if (input?.hostOnlyControls !== undefined) {
                body.hostOnlyControls = Boolean(input.hostOnlyControls);
            }
            if (input?.vipSongPolicy !== undefined) {
                body.vipSongPolicy = input.vipSongPolicy;
            }
            if (input?.verifyRequired !== undefined) {
                body.verifyRequired = Boolean(input.verifyRequired);
            }
            await enqueueSend(token, async () => {
                const response = await withReverify(
                    current.groupId,
                    token,
                    async () => {
                        const credential = await sessionCredential(token);
                        if (!credential) {
                            return null;
                        }
                        return api.updateChannel(
                            current.groupId,
                            body,
                            credential
                        );
                    }
                );
                if (!isSessionCurrent(token)) {
                    return;
                }
                if (response?.channel) {
                    // 服务器回的频道里还没带这个字段时按刚提交的值记，免得界面上的开关弹回去。
                    const channel =
                        body.verifyRequired !== undefined &&
                        response.channel.verifyRequired === undefined
                            ? {
                                  ...response.channel,
                                  verifyRequired: body.verifyRequired
                              }
                            : response.channel;
                    store.getState().applyChannelInfo(channel);
                }
            });
        },

        async mute(userId: string, minutes: number): Promise<void> {
            const found = requireSession();
            if (!found) {
                throw actionError(noSessionCode());
            }
            const { current, token } = found;
            const target = textOf(userId);
            const value = Math.floor(Number(minutes));
            if (!target || !Number.isFinite(value) || value <= 0) {
                throw actionError('unknown');
            }
            await enqueueSend(token, async () => {
                await withReverify(current.groupId, token, async () => {
                    const credential = await sessionCredential(token);
                    if (!credential) {
                        return null;
                    }
                    return api.mute(current.groupId, target, value, credential);
                });
            });
        },

        async unmute(userId: string): Promise<void> {
            const found = requireSession();
            if (!found) {
                throw actionError(noSessionCode());
            }
            const { current, token } = found;
            const target = textOf(userId);
            if (!target) {
                throw actionError('unknown');
            }
            await enqueueSend(token, async () => {
                await withReverify(current.groupId, token, async () => {
                    const credential = await sessionCredential(token);
                    if (!credential) {
                        return null;
                    }
                    return api.unmute(current.groupId, target, credential);
                });
            });
        },

        async ban(userId: string, reason?: string): Promise<void> {
            const found = requireSession();
            if (!found) {
                throw actionError(noSessionCode());
            }
            const { current, token } = found;
            const target = textOf(userId);
            if (!target) {
                throw actionError('unknown');
            }
            const text =
                reason === undefined ? undefined : clampText(reason, 200);
            await enqueueSend(token, async () => {
                await withReverify(current.groupId, token, async () => {
                    const credential = await sessionCredential(token);
                    if (!credential) {
                        return null;
                    }
                    return api.ban(current.groupId, target, text, credential);
                });
            });
        },

        async unban(userId: string): Promise<void> {
            const found = requireSession();
            if (!found) {
                throw actionError(noSessionCode());
            }
            const { current, token } = found;
            const target = textOf(userId);
            if (!target) {
                throw actionError('unknown');
            }
            await enqueueSend(token, async () => {
                await withReverify(current.groupId, token, async () => {
                    const credential = await sessionCredential(token);
                    if (!credential) {
                        return null;
                    }
                    return api.unban(current.groupId, target, credential);
                });
            });
        },

        async exportAll(): Promise<GroupChannelMessage[]> {
            const found = requireSession();
            if (!found) {
                throw new GroupChannelApiError(
                    0,
                    'not_found',
                    null,
                    'group channel is not open'
                );
            }
            const { current, token } = found;
            const all: GroupChannelMessage[] = [];
            const seen = new Set<number>();
            let afterSeq = 0;
            let truncated = false;
            for (
                let page = 0;
                page < GROUP_CHANNEL_EXPORT_MAX_PAGES;
                page += 1
            ) {
                const result = await withReverify(
                    current.groupId,
                    token,
                    async () => {
                        const credential = await sessionCredential(token);
                        if (!credential) {
                            throw actionError('not_found');
                        }
                        return api.exportMessages(
                            current.groupId,
                            { afterSeq, limit: GROUP_CHANNEL_EXPORT_PAGE },
                            credential
                        );
                    }
                );
                if (!isSessionCurrent(token)) {
                    // 会话变了（关闭 / 切账号）：半份备份不能当成功交出去
                    throw actionError('not_found');
                }
                const messages = Array.isArray(result.messages)
                    ? result.messages
                    : [];
                let lastSeq = afterSeq;
                for (const message of messages) {
                    const seq = Number(message?.seq);
                    if (!Number.isFinite(seq) || seq <= 0 || seen.has(seq)) {
                        continue;
                    }
                    seen.add(seq);
                    all.push(message);
                    lastSeq = Math.max(lastSeq, seq);
                }
                if (
                    !result.hasMore ||
                    messages.length === 0 ||
                    lastSeq <= afterSeq
                ) {
                    truncated = false;
                    break;
                }
                afterSeq = lastSeq;
                // 翻到页数上限还没完：明确告诉调用方这份备份不完整
                truncated = page === GROUP_CHANNEL_EXPORT_MAX_PAGES - 1;
            }
            if (truncated) {
                throw actionError('export_truncated');
            }
            return all;
        },

        // ── 一起听 / 放映厅（约定 §7） ──

        async setStage(
            groupId: string,
            stage: ChannelStageKind | null
        ): Promise<GroupChannelStageResponse> {
            const { current, token } = requireGroupSession(groupId);
            const next = stage === null ? null : normalizeGroupStageKind(stage);
            if (stage !== null && next === null) {
                throw actionError('unknown');
            }
            if (next !== null) {
                // 同一个人同一时间只参加一个活动：先退出临时频道的活动。
                // 退不掉就直接失败（不接着发群组频道的 setStage，也不接引擎）。
                await leaveTemporaryChannelStage();
            }
            let result: GroupChannelStageResponse;
            try {
                result = await withReverify(
                    current.groupId,
                    token,
                    async () => {
                        const credential = await sessionCredential(token);
                        if (!credential) {
                            throw actionError('not_found');
                        }
                        return api.setStage(current.groupId, next, credential);
                    }
                );
            } catch (error) {
                throw toActionError(error);
            }
            if (!isSessionCurrent(token)) {
                throw actionError('not_found');
            }
            applyStageResponse(result, next);
            return result;
        },

        async sendControl(
            groupId: string,
            event: GroupChannelControlDraft
        ): Promise<void> {
            requireGroupSession(groupId);
            const stage = normalizeGroupStageKind(event?.stage);
            const type = String(event?.type ?? '');
            if (!stage || !isControlType(type)) {
                throw actionError('unknown');
            }
            await enqueueControl(stage, type, event.payload ?? null);
        },

        async report(
            groupId: string,
            report: GroupChannelReportInput
        ): Promise<void> {
            requireGroupSession(groupId);
            try {
                await sendStageReport(report);
            } catch (error) {
                throw toActionError(error);
            }
        },

        async enqueueWatchItems(
            items: WatchItem[],
            playNow: boolean
        ): Promise<void> {
            const { current } = requireOpenSession();
            if (!Array.isArray(items) || items.length === 0) {
                return;
            }
            const base = currentWatchState();
            const queue = (base?.queue ?? []).slice() as WatchItem[];
            if (queue.length + items.length > CHANNEL_MAX_QUEUE) {
                throw actionError('too_large');
            }
            const used = new Set(queue.map((item) => item.uid));
            let seed = 0;
            const added: WatchItem[] = [];
            for (const raw of items) {
                seed += 1;
                let uid =
                    String(raw.uid ?? '').trim() ||
                    `watch-${raw.bvid || 'video'}-${clock.now()}-${seed}`;
                while (used.has(uid)) {
                    seed += 1;
                    uid = `${uid}-${seed}`;
                }
                used.add(uid);
                added.push({
                    uid,
                    bvid: String(raw.bvid ?? ''),
                    cid: raw.cid ?? null,
                    title: String(raw.title ?? ''),
                    cover: String(raw.cover ?? ''),
                    durationMs: Math.max(0, Number(raw.durationMs) || 0),
                    live: Boolean(raw.live),
                    addedBy: String(raw.addedBy || current.selfUserId)
                });
            }
            // 本机先按「加进去之后」的状态做一遍长度 / 大小校验（与服务端上限一致）
            const invalid = watchStateError({
                kind: 'watch',
                queue: [...queue, ...added],
                currentUid: playNow ? added[0].uid : (base?.currentUid ?? null),
                positionMs: playNow ? 0 : (base?.positionMs ?? 0),
                playing: playNow ? true : (base?.playing ?? false)
            });
            if (invalid) {
                throw actionError(invalid);
            }
            // 点播走独立的 `queue_add` 事件：频道里的任何成员都可以发，不要求正在放映厅里；
            // 等服务器确认后才返回，调用方的成功提示才准确
            await enqueueControl('watch', 'queue_add', {
                items: added,
                playNow: Boolean(playNow)
            });
        },

        async removeWatchItem(uid: string): Promise<void> {
            requireOpenSession();
            const base = currentWatchState();
            const queue = (base?.queue ?? []).slice() as WatchItem[];
            const index = queue.findIndex((item) => item.uid === uid);
            if (index < 0) {
                throw actionError('not_found');
            }
            const nextQueue = queue.filter((item) => item.uid !== uid);
            let currentUid = base?.currentUid ?? null;
            let positionMs = base?.positionMs ?? 0;
            let playing = base?.playing ?? false;
            if (currentUid === uid) {
                if (nextQueue.length === 0) {
                    currentUid = null;
                    positionMs = 0;
                    playing = false;
                } else {
                    const nextIndex = Math.min(index, nextQueue.length - 1);
                    currentUid = nextQueue[nextIndex].uid;
                    positionMs = 0;
                }
            }
            await publishWatchState({
                kind: 'watch',
                queue: nextQueue,
                currentUid,
                positionMs,
                playing
            });
        },

        async moveWatchItem(uid: string, overUid: string): Promise<void> {
            requireOpenSession();
            const base = currentWatchState();
            const queue = (base?.queue ?? []).slice() as WatchItem[];
            const moved = reorderWatchQueue(queue, uid, overUid);
            if (!moved) {
                throw actionError('not_found');
            }
            await publishWatchState({
                kind: 'watch',
                queue: moved,
                currentUid: base?.currentUid ?? null,
                positionMs: base?.positionMs ?? 0,
                playing: base?.playing ?? false
            });
        },

        async playWatchItem(uid: string): Promise<void> {
            requireOpenSession();
            if (attachedStage !== 'watch') {
                // 不在放映厅里：整份清单替换会被服务端拒绝，而 queue_add 又无法表达
                // 「播放已有的某一条」，所以直接告诉调用方原因，不发注定失败的事件
                throw actionError('not_in_stage');
            }
            const base = currentWatchState();
            const queue = (base?.queue ?? []).slice() as WatchItem[];
            const index = queue.findIndex((item) => item.uid === uid);
            if (index < 0) {
                throw actionError('not_found');
            }
            const sameCurrent = base?.currentUid === uid;
            await publishWatchState({
                kind: 'watch',
                queue,
                currentUid: uid,
                positionMs: sameCurrent ? (base?.positionMs ?? 0) : 0,
                playing: true
            });
        },

        async shareLocalQueueToChannel(): Promise<void> {
            requireOpenSession();
            const local = engines?.listen.readLocalState() ?? null;
            if (!local) {
                throw actionError('not_found');
            }
            const queue = local.queue as StageQueueItem[];
            if (queue.length > CHANNEL_MAX_QUEUE) {
                throw actionError('too_large');
            }
            const state: StageState = {
                kind: 'listen',
                queue: queue.slice() as StageState['queue'],
                currentUid: local.currentUid,
                positionMs: local.positionMs,
                playing: local.playing
            };
            if (
                stageStateJsonBytes({
                    kind: 'listen',
                    queue,
                    currentUid: state.currentUid,
                    positionMs: state.positionMs,
                    playing: state.playing
                }) > STAGE_STATE_MAX_BYTES
            ) {
                throw actionError('too_large');
            }
            if (attachedStage === 'listen' && engines) {
                engines.listen.publishState(state, {
                    forceQueueReplace: true,
                    applyLocal: false
                });
                return;
            }
            await enqueueControl('listen', 'queue_replace', {
                queue: state.queue,
                currentUid: state.currentUid,
                positionMs: state.positionMs,
                playing: state.playing
            });
        },

        async setHostOnlyControls(next: boolean): Promise<void> {
            await controller.updateChannel({
                hostOnlyControls: Boolean(next)
            });
        }
    };

    return controller;
}

const defaultClock: GroupChannelClock = {
    now: () => Date.now(),
    setTimeout: (handler, ms) => setTimeout(handler, ms),
    clearTimeout: (handle) =>
        clearTimeout(handle as ReturnType<typeof setTimeout>),
    isHidden: () => typeof document !== 'undefined' && document.hidden === true
};

/** 缺省提示：全局 toast（带按钮的写法与频道控制器一致）。 */
const defaultNotify = (payload: GroupChannelNotifyPayload): void => {
    const action = payload.actions?.[0];
    let toastId: string | null = null;
    toastId = toast.add({
        type: payload.type,
        title: payload.title,
        ...(action
            ? {
                  actionProps: {
                      children: action.label,
                      onClick: (event: MouseEvent<HTMLButtonElement>) => {
                          event.preventDefault();
                          action.onClick();
                          if (toastId) {
                              toast.close(toastId);
                          }
                      }
                  }
              }
            : {})
    });
};

const defaultVrchat: GroupChannelVrchatCommands = {
    groupGet(input) {
        return commands.appVrchatGroupGet({ groupId: input.groupId });
    },
    groupMemberRoleIdsGet(input) {
        return commands.appVrchatGroupMemberRoleIdsGet({
            groupId: input.groupId,
            userId: input.userId
        });
    },
    groupRolesGet(input) {
        return commands.appVrchatGroupRolesGet({ groupId: input.groupId });
    }
};

/**
 * 应用里用的实例：凭证取频道控制器的 `party_token`（动态引入，模块图里不静态依赖频道控制器）。
 */
export const groupChannelController: GroupChannelControllerApi =
    createGroupChannelController({
        api: groupChannelApi,
        store: useGroupChannelStore,
        clock: defaultClock,
        getIdentity: readGroupChannelIdentity,
        hasLicense: hasGroupChannelLicense,
        vrchat: defaultVrchat,
        async getCredential() {
            try {
                const { channelController } =
                    await import('../channel/channelController');
                return await channelController.getPartyCredential();
            } catch (error) {
                console.debug(
                    '[group-channel] party credential unavailable:',
                    error
                );
                return null;
            }
        },
        translate: (key, values) => String(i18n.t(key, values)),
        toast: (key, values) => {
            toast.add({ type: 'info', title: String(i18n.t(key, values)) });
        },
        // 进入群组频道的活动前先退出临时频道的活动（临时频道里确实在活动里才调）
        async leaveChannelStage() {
            if (!useChannelStore.getState().myStage) {
                return null;
            }
            const { channelController } =
                await import('../channel/channelController');
            return channelController.setStage(null);
        }
    });
