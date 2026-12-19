// 频道会话控制器：在线登记 / 凭证轮换 / 收件箱与频道事件长轮询、发送排队、
// 聊天与图片、放映厅清单操作、存储，以及驱动两个同步引擎。
//
// 异步屏障：每个登记 / 频道操作在发起时拿一个「操作令牌」（登记代际 + 当前 VRChat
// 身份 [+ 频道会话 id]）。所有重试、成功回调、错误回调在动状态之前先校验令牌；开关关闭、
// 账号切换、离开频道、应用卸载都会让令牌失效，过期的响应一律丢弃。

import type { MouseEvent } from 'react';

import { readStoredText, writeStoredText } from '@/lib/browserStorage';
import i18n from '@/services/i18nService';
import { toast } from '@/services/toastService';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import {
    channelApi,
    channelApiErrorCode,
    channelApiErrorKind,
    ChannelApiError,
    CHANNEL_LONG_POLL_WAIT_SECONDS,
    hasChannelLicense,
    type ChannelApi,
    type ChannelMessageBody,
    type ChannelMessageResponse,
    type ChannelUpdateInput
} from './channelApi';
import type {
    ChannelControllerApi,
    ChannelInviteOutcome,
    SendMessageOptions
} from './channelControllerApi';
import {
    clearChannelImageCache,
    compressChannelImage,
    loadCachedChannelImage,
    type CompressedChannelImage
} from './channelImageCache';
import type {
    ChannelEvent,
    ChannelIdentity,
    ChannelInvite,
    ChannelJoinResult,
    ChannelMessage,
    ChannelReactionKind,
    ChannelSnapshot,
    ChannelStageKind,
    InboxInvite,
    StageState,
    WatchItem
} from './channelProtocol';
import {
    channelErrorTextKey,
    latestConfirmedSeq,
    projectStagePositionMs
} from './channelSelectors';
import {
    CHANNEL_MAX_MESSAGE_CHARS,
    CHANNEL_MAX_PINNED,
    CHANNEL_MAX_QUEUE,
    CHANNEL_ROUTE,
    CHANNEL_STORAGE_KEYS,
    CINEMA_ROUTE,
    useChannelStore,
    type ChannelChatMessage,
    type ChannelErrorCode,
    type ChannelJoinOutcome,
    type ChannelResult,
    type ChannelSystemLineType,
    type RecentChannel
} from './channelStore';
import {
    createListenStageSync,
    createWatchStageSync,
    normalizeVipSongPolicy,
    STAGE_CONTROL_EVENT_TYPES,
    STAGE_STATE_MAX_BYTES,
    stageStateJsonBytes,
    type StageControlEventType,
    type StageSyncEngine
} from './stageSync';
import type { ListenPlayerLike, StageQueueItem } from './stageSyncPorts';

/** 退避：1 秒起，每次失败翻倍，最长 60 秒。 */
export const CHANNEL_BACKOFF_BASE_MS = 1000;
export const CHANNEL_BACKOFF_MAX_MS = 60_000;

/** 主动重新登记的间隔范围。 */
export const CHANNEL_HEARTBEAT_MIN_MS = 15_000;
export const CHANNEL_HEARTBEAT_MAX_MS = 25 * 60_000;
export const CHANNEL_HEARTBEAT_DEFAULT_MS = 60_000;

/** `p_` 凭证到期前提前这么久重新登记（服务端有效期 30 分钟 → 25 分钟时续）。 */
export const CHANNEL_TOKEN_EXPIRY_MARGIN_MS = 5 * 60_000;

const POLL_GAP_MS = 300;
const POLL_GAP_HIDDEN_MS = 1000;
const POLL_GAP_EMPTY_MS = 1000;
const TYPING_TTL_MS = 5000;
const TYPING_SEND_INTERVAL_MS = 3000;
const SHOWN_INVITE_LIMIT = 300;
const RECENT_CHANNEL_LIMIT = 10;
const CONTROL_RETRY_MAX_ATTEMPTS = 5;
const CONTROL_RETRY_BASE_MS = 1000;
const CONTROL_RETRY_MAX_MS = 15_000;

export type ChannelClock = {
    now(): number;
    setTimeout(handler: () => void, ms: number): unknown;
    clearTimeout(handle: unknown): void;
    isHidden(): boolean;
};

export type ChannelToastAction = {
    label: string;
    onClick: () => void;
};

export type ChannelToastOptions = {
    type: 'info' | 'error' | 'success';
    title: string;
    sticky?: boolean;
    actions?: ChannelToastAction[];
};

export type ChannelNotifier = {
    toast(options: ChannelToastOptions): void;
    navigate(path: string): void;
};

export type ChannelControllerDeps = {
    api: ChannelApi;
    store: typeof useChannelStore;
    clock: ChannelClock;
    notifier: ChannelNotifier;
    translate: (key: string, values?: Record<string, unknown>) => string;
    getIdentity: () => ChannelIdentity | null;
    hasLicense: () => boolean;
    getFriendIds: () => string[];
    getListenPlayer?: () => ListenPlayerLike;
    compressImage?: (file: Blob) => Promise<CompressedChannelImage>;
};

type PresenceToken = {
    generation: number;
    userId: string | null;
};

type ChannelToken = PresenceToken & {
    sessionId: number;
};

type ChannelSession = {
    id: number;
    channelId: string;
    memberToken: string;
    since: number;
    clientSeq: number;
    selfUserId: string;
};

type DelayScope = 'presence' | 'channel';

type DelayEntry = {
    scope: DelayScope;
    handle: unknown;
    resolve: () => void;
};

/** 控制器对外发出的控制事件：同步引擎的几种，加上放映厅点播用的 `queue_add`。 */
type OutgoingControlType = StageControlEventType | 'queue_add';

type SendJob = {
    kind: 'control' | 'message' | 'ordered';
    stage?: ChannelStageKind;
    type?: OutgoingControlType;
    session: ChannelSession;
    token: ChannelToken;
    run: (session: ChannelSession, token: ChannelToken) => Promise<void>;
    onError?: (
        error: unknown,
        session: ChannelSession,
        token: ChannelToken
    ) => void;
    /** 任务结束（成功、失败或取消）时调用一次。 */
    done?: (result: ChannelResult) => void;
};

/** 距第 `failures` 次失败后要等多久（窗口隐藏时翻倍）。 */
export function backoffDelayMs(failures: number, hidden: boolean): number {
    const steps = Math.max(0, Math.trunc(failures) - 1);
    const base = Math.min(
        CHANNEL_BACKOFF_BASE_MS * 2 ** steps,
        CHANNEL_BACKOFF_MAX_MS
    );
    return hidden ? base * 2 : base;
}

/** 距离下一次主动重新登记要等多久。 */
export function renewalDelayMs(
    heartbeatSeconds: unknown,
    expiresInSeconds: unknown
): number {
    const heartbeat = Number(heartbeatSeconds);
    const heartbeatMs =
        Number.isFinite(heartbeat) && heartbeat > 0
            ? Math.round(heartbeat * 1000)
            : CHANNEL_HEARTBEAT_DEFAULT_MS;
    const expiresIn = Number(expiresInSeconds);
    const beforeExpiryMs =
        Number.isFinite(expiresIn) && expiresIn > 0
            ? Math.round(expiresIn * 1000) - CHANNEL_TOKEN_EXPIRY_MARGIN_MS
            : CHANNEL_HEARTBEAT_MAX_MS;
    return Math.min(
        CHANNEL_HEARTBEAT_MAX_MS,
        Math.max(
            CHANNEL_HEARTBEAT_MIN_MS,
            Math.min(heartbeatMs, beforeExpiryMs)
        )
    );
}

/** 我的 VRChat 身份：用户 ID、昵称、头像。 */
export function readChannelIdentity(): ChannelIdentity | null {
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

function payloadRecord(payload: unknown): Record<string, unknown> {
    return payload !== null && typeof payload === 'object'
        ? (payload as Record<string, unknown>)
        : {};
}

function isChannelControlType(type: string): type is StageControlEventType {
    return STAGE_CONTROL_EVENT_TYPES.includes(type);
}

function normalizeChannelEvents(
    raw: unknown,
    since: number,
    reset: boolean
): ChannelEvent[] {
    if (!Array.isArray(raw)) {
        return [];
    }
    const bySeq = new Map<number, ChannelEvent>();
    const ephemeral: ChannelEvent[] = [];
    for (const entry of raw) {
        if (typeof entry !== 'object' || entry === null) {
            continue;
        }
        const event = entry as ChannelEvent;
        const seq = Number(event.seq);
        if (!Number.isFinite(seq)) {
            if (event.type === 'typing') {
                ephemeral.push(event);
            }
            continue;
        }
        if (!reset && seq <= since) {
            if (event.type === 'typing') {
                ephemeral.push(event);
            }
            continue;
        }
        if (!bySeq.has(seq)) {
            bySeq.set(seq, event);
        }
    }
    return [
        ...[...bySeq.entries()]
            .sort((left, right) => left[0] - right[0])
            .map(([, event]) => event),
        ...ephemeral
    ];
}

function sortChatMessages(
    list: readonly ChannelChatMessage[]
): ChannelChatMessage[] {
    const confirmed = list
        .filter((message) => !message.pending && message.seq > 0)
        .sort((left, right) => left.seq - right.seq);
    const local = list.filter(
        (message) => message.pending === true || message.seq <= 0
    );
    return [...confirmed, ...local];
}

function readLastReadMap(): Record<string, number> {
    try {
        const raw = readStoredText(CHANNEL_STORAGE_KEYS.lastRead);
        if (!raw) {
            return {};
        }
        const parsed = JSON.parse(raw) as unknown;
        if (
            parsed === null ||
            typeof parsed !== 'object' ||
            Array.isArray(parsed)
        ) {
            return {};
        }
        const result: Record<string, number> = {};
        for (const [key, value] of Object.entries(
            parsed as Record<string, unknown>
        )) {
            const seq = Number(value);
            if (key && Number.isFinite(seq) && seq >= 0) {
                result[key] = Math.floor(seq);
            }
        }
        return result;
    } catch {
        return {};
    }
}

function persistLastRead(channelId: string, seq: number): void {
    try {
        const map = readLastReadMap();
        map[channelId] = Math.max(0, Math.floor(seq));
        writeStoredText(CHANNEL_STORAGE_KEYS.lastRead, JSON.stringify(map));
    } catch {
        // 本地存储不可用时只影响下次启动的已读位置
    }
}

function readRecentChannels(): RecentChannel[] {
    try {
        const raw = readStoredText(CHANNEL_STORAGE_KEYS.recent);
        if (!raw) {
            return [];
        }
        const parsed = JSON.parse(raw) as unknown;
        if (!Array.isArray(parsed)) {
            return [];
        }
        const list: RecentChannel[] = [];
        for (const entry of parsed) {
            if (entry === null || typeof entry !== 'object') {
                continue;
            }
            const record = entry as Record<string, unknown>;
            const id = String(record.id ?? '').trim();
            if (!id) {
                continue;
            }
            list.push({
                id,
                code: String(record.code ?? ''),
                title: String(record.title ?? ''),
                memberCount: Number.isFinite(Number(record.memberCount))
                    ? Number(record.memberCount)
                    : 0,
                visitedAtMs: Number.isFinite(Number(record.visitedAtMs))
                    ? Number(record.visitedAtMs)
                    : 0
            });
        }
        return list
            .sort((left, right) => right.visitedAtMs - left.visitedAtMs)
            .slice(0, RECENT_CHANNEL_LIMIT);
    } catch {
        return [];
    }
}

function persistRecentChannels(list: readonly RecentChannel[]): void {
    try {
        writeStoredText(
            CHANNEL_STORAGE_KEYS.recent,
            JSON.stringify(list.slice(0, RECENT_CHANNEL_LIMIT))
        );
    } catch {
        // 忽略本地存储失败
    }
}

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

export function createChannelController(
    deps: ChannelControllerDeps
): ChannelControllerApi {
    const { api, store, clock } = deps;

    let disposed = false;
    let started = false;
    let presenceGeneration = 0;
    let presenceRunning = false;
    let inboxLoopToken = 0;
    let inboxLoopCounter = 0;
    let partyToken: string | null = null;
    let heartbeatMs = CHANNEL_HEARTBEAT_DEFAULT_MS;
    let registering: { generation: number; promise: Promise<void> } | null =
        null;
    let lastIdentityUserId: string | null = null;
    let lookupToken = 0;
    let selfUserId = '';
    let session: ChannelSession | null = null;
    let sessionCounter = 0;
    let operationDepth = 0;
    let lastTypingSentAt = Number.NEGATIVE_INFINITY;
    let navigateOverride: ((path: string) => void) | null = null;
    let channelTickTimer: unknown = null;
    let sendPumpRunning = false;
    let sendQueue: SendJob[] = [];
    let attachedStage: ChannelStageKind | null = null;
    /** setStage 成功后的短暂保护：早先发起的长轮询快照可能还没包含新活动。 */
    let stageExpectation: {
        stage: ChannelStageKind | null;
        until: number;
    } | null = null;
    let pendingByClientSeq = new Map<number, string>();
    let pendingByLocalId = new Map<string, number>();
    let typingExpiry = new Map<string, number>();
    let localMessageSeed = 0;
    const shownInvites = new Map<string, number>();
    const delays = new Set<DelayEntry>();

    const engines: Record<ChannelStageKind, StageSyncEngine> = {
        listen: createListenStageSync({
            sendEvent: (type, payload) =>
                handleEngineSendEvent('listen', type, payload),
            sendReport: (body) => sendStageReport(body),
            now: () => clock.now(),
            getServerNowMs: () => serverNow(),
            player: deps.getListenPlayer?.(),
            getChannelSettings: () => {
                const channel = store.getState().channel;
                if (!channel) {
                    return null;
                }
                return {
                    vipSongPolicy: normalizeVipSongPolicy(
                        channel.vipSongPolicy
                    ),
                    hostOnlyControls: channel.hostOnlyControls === true,
                    hostUserId: channel.hostUserId
                };
            },
            translate: (key, values) => translate(key, values),
            toast: (key, values) => {
                deps.notifier.toast({
                    type: 'info',
                    title: translate(key, values)
                });
            }
        }),
        watch: createWatchStageSync({
            sendEvent: (type, payload) =>
                handleEngineSendEvent('watch', type, payload),
            sendReport: (body) => sendStageReport(body),
            now: () => clock.now(),
            getServerNowMs: () => serverNow()
        })
    };

    // ───────────────────────── 基础小工具 ─────────────────────────

    function translate(key: string, values?: Record<string, unknown>): string {
        return deps.translate(key, values);
    }

    function go(path: string): void {
        if (navigateOverride) {
            navigateOverride(path);
        } else {
            deps.notifier.navigate(path);
        }
    }

    function serverNow(): number {
        return clock.now() + (store.getState().clockOffsetMs ?? 0);
    }

    function identityUserId(): string | null {
        return deps.getIdentity()?.userId ?? null;
    }

    function presenceToken(): PresenceToken {
        return { generation: presenceGeneration, userId: identityUserId() };
    }

    function channelToken(current: ChannelSession): ChannelToken {
        return { ...presenceToken(), sessionId: current.id };
    }

    function isPresenceCurrent(token: PresenceToken): boolean {
        return (
            !disposed &&
            presenceGeneration === token.generation &&
            identityUserId() === token.userId
        );
    }

    function isChannelCurrent(token: ChannelToken): boolean {
        return isPresenceCurrent(token) && session?.id === token.sessionId;
    }

    function toastErrorCode(code: ChannelErrorCode): void {
        deps.notifier.toast({
            type: 'error',
            title: translate(channelErrorTextKey(code))
        });
    }

    function noSessionCode(): ChannelErrorCode {
        if (!deps.getIdentity()) {
            return 'not_logged_in';
        }
        if (!deps.hasLicense()) {
            return 'not_configured';
        }
        return 'not_found';
    }

    function failure(code: ChannelErrorCode): ChannelResult {
        store.getState().setError(code);
        return { ok: false, code };
    }

    function joinFailure(code: ChannelErrorCode): ChannelJoinOutcome {
        store.getState().setError(code);
        return { ok: false, code };
    }

    function handleMutationError(
        error: unknown,
        options: { forbiddenMeansKicked?: boolean } = {}
    ): void {
        const kind = channelApiErrorKind(error);
        const code = channelApiErrorCode(error);
        if (kind === 'gone' || kind === 'not_found') {
            handleChannelGone('dissolved');
            return;
        }
        if (kind === 'forbidden' && options.forbiddenMeansKicked) {
            handleChannelGone('kicked');
            return;
        }
        store.getState().setError(code);
    }

    /** 控制事件 403 是否意味着已经不在频道里（而不是仅房主 / 不在该活动）。 */
    function controlForbiddenMeansKicked(stage: ChannelStageKind): boolean {
        const channel = store.getState().channel;
        if (!channel) {
            return true;
        }
        const me = channel.members.find(
            (member) => member.userId === selfUserId
        );
        if (!me) {
            return true;
        }
        if (me.stage !== stage) {
            return false;
        }
        if (channel.hostOnlyControls && channel.hostUserId !== selfUserId) {
            return false;
        }
        return true;
    }

    function beginOperation(busy: 'creating' | 'joining' | 'leaving'): void {
        operationDepth += 1;
        store.getState().setBusy(busy);
    }

    function endOperation(): void {
        operationDepth = Math.max(0, operationDepth - 1);
        if (operationDepth === 0) {
            store.getState().setBusy(null);
        }
    }

    function rememberInvite(inviteId: string, expiresAtMs?: number): void {
        const expiry =
            expiresAtMs !== undefined && Number.isFinite(expiresAtMs)
                ? expiresAtMs
                : clock.now() + 10 * 60_000;
        shownInvites.set(inviteId, expiry);
        if (shownInvites.size > SHOWN_INVITE_LIMIT) {
            const oldest = shownInvites.keys().next().value;
            if (oldest !== undefined) {
                shownInvites.delete(oldest);
            }
        }
    }

    function pruneShownInvites(now: number): void {
        for (const [id, expiresAt] of shownInvites) {
            if (expiresAt <= now) {
                shownInvites.delete(id);
            }
        }
    }

    // ───────────────────────── 定时器 ─────────────────────────

    function delay(scope: DelayScope, ms: number): Promise<void> {
        return new Promise<void>((resolve) => {
            const entry: DelayEntry = {
                scope,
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

    function flushDelays(scope: DelayScope): void {
        for (const entry of delays) {
            if (entry.scope !== scope) {
                continue;
            }
            delays.delete(entry);
            clock.clearTimeout(entry.handle);
            entry.resolve();
        }
    }

    // ───────────────────────── 登记与凭证 ─────────────────────────

    function applyPresenceResult(result: {
        party_token?: unknown;
        expires_in?: unknown;
        heartbeat_seconds?: unknown;
    }): void {
        const token = String(result?.party_token ?? '').trim();
        if (token) {
            partyToken = token;
        }
        heartbeatMs = renewalDelayMs(
            result?.heartbeat_seconds,
            result?.expires_in
        );
    }

    async function register(token: PresenceToken): Promise<void> {
        if (registering && registering.generation === token.generation) {
            await registering.promise;
            return;
        }
        const identity = deps.getIdentity();
        if (!identity || identity.userId !== token.userId) {
            throw new ChannelApiError(
                0,
                'not_configured',
                null,
                'channel identity is not available'
            );
        }
        const promise = api
            .registerPresence(
                {
                    user_id: identity.userId,
                    display_name: identity.displayName,
                    avatar_url: identity.avatarUrl,
                    consent: true,
                    proto: 2
                },
                null
            )
            .then((result) => {
                if (isPresenceCurrent(token)) {
                    applyPresenceResult(result);
                }
            });
        registering = { generation: token.generation, promise };
        try {
            await promise;
        } finally {
            if (registering?.promise === promise) {
                registering = null;
            }
        }
    }

    async function withPartyCredential<T>(
        token: PresenceToken,
        run: (credential: string | null) => Promise<T>
    ): Promise<T> {
        const used = partyToken;
        try {
            return await run(used);
        } catch (error) {
            if (channelApiErrorKind(error) !== 'unauthorized') {
                throw error;
            }
            if (!isPresenceCurrent(token)) {
                throw error;
            }
            if (partyToken !== used) {
                return await run(partyToken);
            }
            if (!deps.hasLicense() || !store.getState().enabled) {
                throw error;
            }
            await register(token);
            if (!isPresenceCurrent(token) || !partyToken) {
                throw error;
            }
            return await run(partyToken);
        }
    }

    /** 401 响应里的 detail（优先 ChannelApiError.detail，其次 data.detail）。 */
    function errorDetailText(error: unknown): string | null {
        if (!(error instanceof ChannelApiError)) {
            return null;
        }
        const direct =
            typeof error.detail === 'string' ? error.detail.trim() : '';
        if (direct) {
            return direct;
        }
        const data = error.data;
        if (data && typeof data === 'object' && !Array.isArray(data)) {
            const detail = (data as { detail?: unknown }).detail;
            if (typeof detail === 'string' && detail.trim()) {
                return detail.trim();
            }
        }
        return null;
    }

    function isExpiredMemberTokenDetail(detail: string): boolean {
        const normalized = detail.trim().toLowerCase();
        return normalized === 'party token expired' || normalized === 'expired';
    }

    async function withMemberCredential<T>(
        current: ChannelSession,
        token: ChannelToken,
        run: (credential: string) => Promise<T>
    ): Promise<T> {
        const used = current.memberToken;
        try {
            return await run(used);
        } catch (error) {
            if (channelApiErrorKind(error) !== 'unauthorized') {
                throw error;
            }
            if (!isChannelCurrent(token)) {
                throw error;
            }
            if (current.memberToken !== used) {
                return await run(current.memberToken);
            }
            const detail = errorDetailText(error);
            if (detail === null) {
                // 拿不到 detail 时保守处理：不自动重新加入，交给调用方 / 轮询退避
                throw error;
            }
            if (!isExpiredMemberTokenDetail(detail)) {
                // revoked / 签名无效 / 成员不存在 / 代次不匹配：按被移出处理，
                // 不能再自动邀请码加入（否则被踢会失效）
                handleChannelGone('kicked');
                throw error;
            }
            if (!deps.hasLicense() || !store.getState().enabled) {
                throw error;
            }
            // 成员接口只接受频道专用凭证：凭证自然过期时先重新登记在线，
            // 再用邀请码幂等加入同一个频道，换取新的 memberToken 后重试。
            await register(token);
            if (!isChannelCurrent(token) || !partyToken) {
                throw error;
            }
            const snapshot = store.getState().channel;
            if (
                !snapshot ||
                snapshot.id !== current.channelId ||
                !snapshot.code
            ) {
                throw error;
            }
            let joined: ChannelJoinResult;
            try {
                joined = await api.joinChannelByCode(snapshot.code, partyToken);
            } catch (joinError) {
                if (isChannelCurrent(token)) {
                    const kind = channelApiErrorKind(joinError);
                    if (kind === 'gone' || kind === 'not_found') {
                        handleChannelGone('dissolved');
                    } else if (kind === 'forbidden') {
                        handleChannelGone('kicked');
                    }
                }
                throw joinError;
            }
            if (
                !joined ||
                joined.channel?.id !== current.channelId ||
                !joined.memberToken
            ) {
                throw error;
            }
            current.memberToken = joined.memberToken;
            return await run(current.memberToken);
        }
    }

    function handleFatalPresenceError(error: unknown): boolean {
        const kind = channelApiErrorKind(error);
        if (kind === 'not_configured' || kind === 'not_logged_in') {
            finishPresence();
            return true;
        }
        if (kind === 'conflict') {
            presenceGeneration += 1;
            presenceRunning = false;
            inboxLoopToken = 0;
            partyToken = null;
            store.getState().setPresenceStatus('conflict');
            toastErrorCode('conflict');
            return true;
        }
        return false;
    }

    function finishPresence(): void {
        presenceGeneration += 1;
        presenceRunning = false;
        inboxLoopToken = 0;
        partyToken = null;
        store.getState().setPresenceStatus('off');
    }

    async function presenceLoop(token: PresenceToken): Promise<void> {
        let failures = 0;
        while (isPresenceCurrent(token) && store.getState().enabled) {
            if (!deps.hasLicense()) {
                finishPresence();
                return;
            }
            try {
                await register(token);
                if (!isPresenceCurrent(token)) {
                    return;
                }
                failures = 0;
                store.getState().setPresenceStatus('online');
                ensureInboxLoop(token);
                await delay('presence', heartbeatMs);
            } catch (error) {
                if (!isPresenceCurrent(token)) {
                    return;
                }
                if (handleFatalPresenceError(error)) {
                    return;
                }
                failures += 1;
                store.getState().setPresenceStatus('error');
                await delay(
                    'presence',
                    backoffDelayMs(failures, clock.isHidden())
                );
            }
        }
    }

    function startPresence(): void {
        if (disposed || presenceRunning || !store.getState().enabled) {
            return;
        }
        if (!deps.hasLicense() || !deps.getIdentity()) {
            store.getState().setPresenceStatus('off');
            return;
        }
        presenceRunning = true;
        const generation = (presenceGeneration += 1);
        const token: PresenceToken = {
            generation,
            userId: identityUserId()
        };
        store.getState().setPresenceStatus('connecting');
        void presenceLoop(token);
    }

    function stopPresence(options: { offline: boolean }): void {
        presenceGeneration += 1;
        presenceRunning = false;
        inboxLoopToken = 0;
        lookupToken += 1;
        flushDelays('presence');
        const token = partyToken;
        const current = session;
        const leaveCredential = current ? current.memberToken : null;
        partyToken = null;
        let leaving: Promise<unknown> = Promise.resolve();
        if (current && leaveCredential) {
            leaving = api
                .leaveChannel(current.channelId, leaveCredential)
                .catch(() => undefined);
        }
        if (options.offline && token) {
            void leaving.finally(() => {
                void api.presenceOffline(token).catch(() => undefined);
            });
        }
        teardownChannelSession();
        store.getState().setPresenceStatus('off');
        store.getState().setOnlineFriends([]);
        store.getState().setOnlineFriendsLoading(false);
        store.getState().setOnlineFriendsError(false);
        store.getState().setInvitingUserId(null);
        store.getState().setError(null);
    }

    // ───────────────────────── 收件箱 ─────────────────────────

    function ensureInboxLoop(token: PresenceToken): void {
        if (inboxLoopToken !== 0 || !partyToken) {
            return;
        }
        const loopToken = (inboxLoopCounter += 1);
        inboxLoopToken = loopToken;
        void inboxLoop(token, loopToken);
    }

    async function inboxLoop(
        token: PresenceToken,
        loopToken: number
    ): Promise<void> {
        let failures = 0;
        try {
            while (
                isPresenceCurrent(token) &&
                store.getState().enabled &&
                partyToken
            ) {
                try {
                    const result = await withPartyCredential(
                        token,
                        (credential) =>
                            api.getInbox(
                                { waitSeconds: CHANNEL_LONG_POLL_WAIT_SECONDS },
                                credential
                            )
                    );
                    if (!isPresenceCurrent(token)) {
                        return;
                    }
                    failures = 0;
                    const invites = Array.isArray(result?.invites)
                        ? result.invites
                        : [];
                    store.getState().setInvites(invites);
                    handleInvites(invites);
                    await delay('presence', POLL_GAP_MS);
                } catch (error) {
                    if (!isPresenceCurrent(token)) {
                        return;
                    }
                    if (handleFatalPresenceError(error)) {
                        return;
                    }
                    failures += 1;
                    await delay(
                        'presence',
                        backoffDelayMs(failures, clock.isHidden())
                    );
                }
            }
        } finally {
            if (inboxLoopToken === loopToken) {
                inboxLoopToken = 0;
            }
        }
    }

    function handleInvites(invites: InboxInvite[]): void {
        const now = clock.now();
        pruneShownInvites(now);
        for (const invite of invites) {
            if (!invite || invite.kind !== 'channel') {
                continue;
            }
            const inviteId = String(invite.id ?? '').trim();
            if (!inviteId || shownInvites.has(inviteId)) {
                continue;
            }
            const expiresAtMs = Number(invite.expires_at) * 1000;
            if (Number.isFinite(expiresAtMs) && expiresAtMs <= now) {
                continue;
            }
            rememberInvite(inviteId, expiresAtMs);
            showInviteToast(invite);
        }
    }

    function showInviteToast(invite: ChannelInvite): void {
        const name = invite.from_display_name || invite.from_user_id || '';
        deps.notifier.toast({
            type: 'info',
            title: translate('view.channel.core.invite_toast', {
                name,
                title: invite.title || ''
            }),
            actions: [
                {
                    label: translate('view.channel.core.join'),
                    onClick: () => {
                        void controller?.acceptInvite(invite.id);
                    }
                }
            ]
        });
    }

    // ───────────────────────── 在线好友 ─────────────────────────

    async function refreshOnlineFriends(): Promise<void> {
        if (
            disposed ||
            !store.getState().enabled ||
            !partyToken ||
            !deps.hasLicense()
        ) {
            store.getState().setOnlineFriends([]);
            store.getState().setOnlineFriendsLoading(false);
            store.getState().setOnlineFriendsError(false);
            return;
        }
        const token = presenceToken();
        const request = (lookupToken += 1);
        store.getState().setOnlineFriendsLoading(true);
        store.getState().setOnlineFriendsError(false);
        try {
            const online = await withPartyCredential(token, (credential) =>
                api.lookupPresenceBatched(deps.getFriendIds(), credential)
            );
            if (request !== lookupToken || !isPresenceCurrent(token)) {
                return;
            }
            store.getState().setOnlineFriends(online);
            store.getState().setOnlineFriendsLoading(false);
            store.getState().setOnlineFriendsError(false);
        } catch {
            if (request !== lookupToken || !isPresenceCurrent(token)) {
                return;
            }
            store.getState().setOnlineFriendsLoading(false);
            store.getState().setOnlineFriendsError(true);
        }
    }

    // ───────────────────────── 同步引擎回调 ─────────────────────────

    function handleEngineSendEvent(
        stage: ChannelStageKind,
        type: string,
        payload: unknown
    ): void {
        if (!session || attachedStage !== stage) {
            return;
        }
        if (!isChannelControlType(type)) {
            return;
        }
        enqueueControl(stage, type, payload);
    }

    function sendStageReport(body: {
        stage: ChannelStageKind;
        rev: number;
        positionMs: number;
        playing: boolean;
    }): void {
        const current = session;
        if (!current) {
            return;
        }
        const token = channelToken(current);
        void withMemberCredential(current, token, (credential) =>
            api.report(current.channelId, body, credential)
        )
            .then((result) => {
                if (!isChannelCurrent(token)) {
                    return;
                }
                if (result?.channel) {
                    acceptChannelSnapshot(
                        result.channel,
                        Number.isFinite(Number(result.serverNowMs))
                            ? Number(result.serverNowMs)
                            : undefined
                    );
                }
                updateStageSyncView();
            })
            .catch((error: unknown) => {
                if (!isChannelCurrent(token)) {
                    return;
                }
                const kind = channelApiErrorKind(error);
                if (kind === 'gone' || kind === 'not_found') {
                    handleChannelGone('dissolved');
                } else if (kind === 'forbidden') {
                    handleChannelGone('kicked');
                }
            });
    }

    // ───────────────────────── 发送队列 ─────────────────────────

    function nextClientSeq(current: ChannelSession): number {
        current.clientSeq += 1;
        return current.clientSeq;
    }

    function isRetryableControlError(error: unknown): boolean {
        if (!(error instanceof ChannelApiError)) {
            return false;
        }
        if (error.kind === 'network' || error.kind === 'rate_limited') {
            return true;
        }
        return (
            error.status === 408 || (error.status >= 500 && error.status <= 599)
        );
    }

    function dropPendingControls(predicate: (job: SendJob) => boolean): void {
        for (let index = sendQueue.length - 1; index >= 0; index -= 1) {
            const job = sendQueue[index];
            if (job.kind === 'control' && predicate(job)) {
                sendQueue.splice(index, 1);
                job.done?.({ ok: false, code: 'not_found' });
            }
        }
    }

    function enqueueControl(
        stage: ChannelStageKind,
        type: OutgoingControlType,
        payload: unknown,
        onResult?: (result: ChannelResult) => void
    ): void {
        const current = session;
        if (!current) {
            onResult?.({ ok: false, code: noSessionCode() });
            return;
        }
        const token = channelToken(current);
        let carriedAdds: SendJob[] = [];
        if (type === 'queue_replace') {
            // 点播的 queue_add 不能被整份清单替换吞掉：先摘出来，等新的
            // queue_replace 入队后再放回去，保证顺序是 queue_replace → queue_add。
            const remaining: SendJob[] = [];
            for (const job of sendQueue) {
                if (
                    job.kind === 'control' &&
                    job.stage === stage &&
                    job.type === 'queue_add'
                ) {
                    carriedAdds.push(job);
                } else {
                    remaining.push(job);
                }
            }
            if (carriedAdds.length > 0) {
                sendQueue.length = 0;
                sendQueue.push(...remaining);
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
            const hasOtherControl = sendQueue.some(
                (job) =>
                    job.kind === 'control' &&
                    job.stage === stage &&
                    job.type !== 'tick'
            );
            if (hasOtherControl) {
                return;
            }
            dropPendingControls(
                (job) => job.stage === stage && job.type === 'tick'
            );
        }
        const clientSeq = nextClientSeq(current);
        const channelId = current.channelId;
        const job: SendJob = {
            kind: 'control',
            stage,
            type,
            session: current,
            token,
            run: async (sess) => {
                let response: Awaited<
                    ReturnType<ChannelApi['postEvent']>
                > | null = null;
                let attempt = 0;
                for (;;) {
                    try {
                        response = await withMemberCredential(
                            sess,
                            token,
                            (credential) =>
                                api.postEvent(
                                    channelId,
                                    { type, stage, payload, clientSeq },
                                    credential
                                )
                        );
                        break;
                    } catch (error) {
                        if (!isChannelCurrent(token)) {
                            throw error;
                        }
                        attempt += 1;
                        if (
                            attempt >= CONTROL_RETRY_MAX_ATTEMPTS ||
                            !isRetryableControlError(error)
                        ) {
                            throw error;
                        }
                        const waitMs = Math.min(
                            CONTROL_RETRY_BASE_MS * 2 ** (attempt - 1),
                            CONTROL_RETRY_MAX_MS
                        );
                        await delay('channel', waitMs);
                        if (!isChannelCurrent(token)) {
                            throw error;
                        }
                    }
                }
                if (!isChannelCurrent(token)) {
                    throw new ChannelApiError(
                        0,
                        'not_found',
                        null,
                        'channel session changed'
                    );
                }
                if (!response) {
                    return;
                }
                if (response.channel) {
                    applyChannelFromResponse(
                        response.channel,
                        response.serverNowMs === undefined
                            ? undefined
                            : Number(response.serverNowMs)
                    );
                }
            },
            onError: (error) => {
                if (!isChannelCurrent(token)) {
                    return;
                }
                handleMutationError(error, {
                    forbiddenMeansKicked: controlForbiddenMeansKicked(stage)
                });
            },
            done: onResult
        };
        sendQueue.push(job);
        if (carriedAdds.length > 0) {
            sendQueue.push(...carriedAdds);
            carriedAdds = [];
        }
        void pumpSendQueue();
    }

    function enqueueOrderedJob(
        run: (session: ChannelSession, token: ChannelToken) => Promise<void>,
        onError?: (
            error: unknown,
            session: ChannelSession,
            token: ChannelToken
        ) => void
    ): Promise<void> {
        const current = session;
        if (!current) {
            return Promise.resolve();
        }
        const token = channelToken(current);
        let resolveDone: () => void = () => undefined;
        const done = new Promise<void>((resolve) => {
            resolveDone = resolve;
        });
        sendQueue.push({
            kind: 'ordered',
            session: current,
            token,
            run,
            onError:
                onError ??
                ((error) => {
                    if (isChannelCurrent(token)) {
                        handleMutationError(error);
                    }
                }),
            done: resolveDone
        });
        void pumpSendQueue();
        return done;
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
                if (!isChannelCurrent(job.token)) {
                    job.done?.({ ok: false, code: 'not_found' });
                    continue;
                }
                try {
                    await job.run(job.session, job.token);
                    job.done?.({ ok: true });
                } catch (error) {
                    try {
                        job.onError?.(error, job.session, job.token);
                    } catch (inner: unknown) {
                        console.error('[channel] send job error:', inner);
                    }
                    job.done?.({
                        ok: false,
                        code: channelApiErrorCode(error)
                    });
                }
            }
        } finally {
            sendPumpRunning = false;
        }
    }

    // ───────────────────────── 频道事件与快照 ─────────────────────────

    function updateStageSyncView(nowServerMs: number = serverNow()): void {
        const state = store.getState();
        const stage = state.myStage;
        if (!stage) {
            return;
        }
        if (!attachedStage || attachedStage !== stage) {
            store.getState().setStageSync(stage, {
                status:
                    state.connection === 'online' ? 'syncing' : 'reconnecting',
                driftMs: null
            });
            return;
        }
        store
            .getState()
            .setStageSync(
                stage,
                engines[stage].getSyncView(nowServerMs, state.connection)
            );
    }

    function syncStageAttachment(channel: ChannelSnapshot): {
        attachedNow: boolean;
        stage: ChannelStageKind | null;
    } {
        const me = channel.members.find(
            (member) => member.userId === selfUserId
        );
        let nextStage: ChannelStageKind | null = me ? (me.stage ?? null) : null;
        if (stageExpectation) {
            if (nextStage === stageExpectation.stage) {
                stageExpectation = null;
            } else if (clock.now() < stageExpectation.until) {
                nextStage = stageExpectation.stage;
            } else {
                stageExpectation = null;
            }
        }
        if (store.getState().myStage !== nextStage) {
            store.getState().setMyStage(nextStage);
        }
        let attachedNow = false;
        if (nextStage !== attachedStage) {
            if (attachedStage) {
                engines[attachedStage].detach();
            }
            attachedStage = nextStage;
            if (nextStage) {
                engines[nextStage].attach(selfUserId);
                attachedNow = true;
            }
        }
        return { attachedNow, stage: nextStage };
    }

    /** 快照里缺失 / 非法的 VIP 歌曲处理方式统一按 `skip` 存进界面状态。 */
    function normalizeChannelSnapshot(
        channel: ChannelSnapshot
    ): ChannelSnapshot {
        const policy = normalizeVipSongPolicy(channel.vipSongPolicy);
        if (channel.vipSongPolicy === policy) {
            return channel;
        }
        return { ...channel, vipSongPolicy: policy };
    }

    /**
     * 所有写入频道快照的入口共用的单调屏障：同频道下 eventSeq 小于当前快照的
     * 旧响应直接忽略，避免慢响应覆盖较新的长轮询快照。
     */
    function acceptChannelSnapshot(
        channel: ChannelSnapshot,
        serverNowMs?: number
    ): boolean {
        const current = session;
        if (!current || !channel || channel.id !== current.channelId) {
            return false;
        }
        if (!channel.members.some((member) => member.userId === selfUserId)) {
            handleChannelGone('kicked');
            return false;
        }
        const existing = store.getState().channel;
        if (
            existing &&
            existing.id === channel.id &&
            channel.eventSeq < existing.eventSeq
        ) {
            return false;
        }
        const nowLocal = clock.now();
        if (serverNowMs !== undefined && Number.isFinite(serverNowMs)) {
            store.getState().setClockOffsetMs(serverNowMs - nowLocal);
        }
        store.getState().setChannel(normalizeChannelSnapshot(channel));
        return true;
    }

    function applyChannelFromResponse(
        channel: ChannelSnapshot,
        serverNowMs?: number
    ): void {
        const current = session;
        if (!current || !channel || channel.id !== current.channelId) {
            return;
        }
        if (!acceptChannelSnapshot(channel, serverNowMs)) {
            return;
        }
        const nowServer = clock.now() + (store.getState().clockOffsetMs ?? 0);
        const { attachedNow } = syncStageAttachment(channel);
        if (attachedStage && channel[attachedStage]) {
            engines[attachedStage].onSnapshot(channel[attachedStage], {
                reset: attachedNow,
                serverNowMs: nowServer
            });
        }
        updateStageSyncView(nowServer);
    }

    function recountPendingSends(): void {
        const count = store
            .getState()
            .messages.filter((message) => message.pending === true).length;
        store.getState().setPendingSends(count);
    }

    function upsertConfirmedMessage(
        message: ChannelMessage,
        options: {
            pendingLocalId?: string;
            pendingClientSeq?: number;
        } = {}
    ): void {
        let localId = options.pendingLocalId;
        if (!localId && options.pendingClientSeq !== undefined) {
            localId = pendingByClientSeq.get(options.pendingClientSeq);
        }
        const list = store.getState().messages;
        const next = list.filter(
            (entry) =>
                entry.seq !== message.seq &&
                (!localId || entry.localId !== localId)
        );
        next.push({ ...message });
        store.getState().setMessages(sortChatMessages(next));
        if (localId) {
            const clientSeq = pendingByLocalId.get(localId);
            if (clientSeq !== undefined) {
                pendingByClientSeq.delete(clientSeq);
            }
            pendingByLocalId.delete(localId);
        }
        if (options.pendingClientSeq !== undefined) {
            pendingByClientSeq.delete(options.pendingClientSeq);
        }
        recountPendingSends();
    }

    function makeSystemRow(
        event: ChannelEvent,
        type: ChannelSystemLineType,
        fromUserId: string,
        targetUserId?: string
    ): ChannelChatMessage {
        const atMs = Number(event.atMs);
        return {
            seq: Number.isFinite(Number(event.seq)) ? Number(event.seq) : 0,
            fromUserId,
            kind: 'text',
            atMs: Number.isFinite(atMs) ? atMs : serverNow(),
            text: null,
            image: null,
            item: null,
            replyTo: null,
            mentions: [],
            reactions: [],
            removed: null,
            system:
                targetUserId !== undefined ? { type, targetUserId } : { type }
        };
    }

    function appendSystemRow(
        event: ChannelEvent,
        type: ChannelSystemLineType,
        fromUserId: string,
        targetUserId?: string
    ): void {
        const row = makeSystemRow(event, type, fromUserId, targetUserId);
        const next = store
            .getState()
            .messages.filter((entry) => entry.seq !== row.seq);
        next.push(row);
        store.getState().setMessages(sortChatMessages(next));
        recountPendingSends();
    }

    function applyMessageEvent(
        event: ChannelEvent,
        pending?: { localId: string; clientSeq: number }
    ): void {
        const message = payloadRecord(event.payload).message as
            | ChannelMessage
            | undefined;
        if (!message || typeof message.seq !== 'number') {
            if (pending) {
                markLocalMessageFailed(pending.localId, pending.clientSeq);
            }
            return;
        }
        if (event.type === 'message_update' && message.removed) {
            const previous = store
                .getState()
                .messages.find(
                    (entry) =>
                        entry.seq === message.seq && entry.pending !== true
                );
            if (previous && (previous.removed ?? null) !== message.removed) {
                appendSystemRow(event, message.removed, message.fromUserId);
            }
        }
        const clientSeq =
            pending?.clientSeq ??
            (typeof event.clientSeq === 'number' ? event.clientSeq : undefined);
        upsertConfirmedMessage(message, {
            ...(pending ? { pendingLocalId: pending.localId } : {}),
            ...(clientSeq !== undefined ? { pendingClientSeq: clientSeq } : {})
        });
    }

    function markLocalMessageFailed(localId: string, _clientSeq: number): void {
        const list = store
            .getState()
            .messages.map((message) =>
                message.localId === localId
                    ? { ...message, pending: false, failed: true }
                    : message
            );
        store.getState().setMessages(sortChatMessages(list));
        recountPendingSends();
    }

    function rebuildMessagesFromEvents(events: ChannelEvent[]): void {
        const confirmed = new Map<number, ChannelChatMessage>();
        const addSystem = (
            event: ChannelEvent,
            type: ChannelSystemLineType,
            fromUserId: string,
            targetUserId?: string
        ) => {
            const seq = Number(event.seq);
            if (!Number.isFinite(seq)) {
                return;
            }
            confirmed.set(
                seq,
                makeSystemRow(event, type, fromUserId, targetUserId)
            );
        };
        for (const event of events) {
            if (event.type === 'message' || event.type === 'message_update') {
                const message = payloadRecord(event.payload).message as
                    | ChannelMessage
                    | undefined;
                if (!message || typeof message.seq !== 'number') {
                    continue;
                }
                if (event.type === 'message_update' && message.removed) {
                    const previous = confirmed.get(message.seq);
                    if (
                        previous &&
                        (previous.removed ?? null) !== message.removed
                    ) {
                        addSystem(event, message.removed, message.fromUserId);
                    }
                }
                confirmed.set(message.seq, { ...message });
            } else if (event.type === 'member_joined') {
                const payload = payloadRecord(event.payload);
                const member = payload.member as
                    | { userId?: unknown }
                    | undefined;
                const userId = String(member?.userId ?? '');
                if (userId) {
                    addSystem(event, 'joined', userId);
                }
            } else if (event.type === 'member_left') {
                const userId = String(
                    payloadRecord(event.payload).userId ?? ''
                );
                if (userId) {
                    addSystem(event, 'left', userId);
                }
            } else if (event.type === 'host_changed') {
                const userId = String(
                    payloadRecord(event.payload).userId ?? ''
                );
                if (userId) {
                    addSystem(event, 'host_changed', userId);
                }
            } else if (event.type === 'nudge') {
                const payload = payloadRecord(event.payload);
                const target = payload.toUserId;
                if (typeof target === 'string' && target) {
                    addSystem(event, 'nudge', event.fromUserId, target);
                }
            }
        }
        const local = store
            .getState()
            .messages.filter(
                (message) =>
                    message.localId !== undefined &&
                    (message.pending === true ||
                        message.failed === true ||
                        message.seq <= 0)
            );
        store
            .getState()
            .setMessages(sortChatMessages([...confirmed.values(), ...local]));
        recountPendingSends();
    }

    function handleTypingEvent(event: ChannelEvent): void {
        const payload = payloadRecord(event.payload);
        const on = payload.on === true;
        const userId = event.fromUserId;
        if (!userId || userId === selfUserId) {
            return;
        }
        if (on) {
            typingExpiry.set(userId, clock.now() + TYPING_TTL_MS);
        } else {
            typingExpiry.delete(userId);
        }
        store.getState().setTypingUserIds([...typingExpiry.keys()]);
    }

    function pruneTyping(now: number): void {
        let changed = false;
        for (const [userId, expiresAt] of typingExpiry) {
            if (expiresAt <= now) {
                typingExpiry.delete(userId);
                changed = true;
            }
        }
        if (changed) {
            store.getState().setTypingUserIds([...typingExpiry.keys()]);
        }
    }

    function handleChannelEvent(event: ChannelEvent): boolean {
        switch (event.type) {
            case 'dissolved':
                handleChannelGone('dissolved');
                return false;
            case 'member_joined': {
                const payload = payloadRecord(event.payload);
                const member = payload.member as
                    | { userId?: unknown }
                    | undefined;
                const userId = String(member?.userId ?? '');
                if (userId) {
                    appendSystemRow(event, 'joined', userId);
                }
                return true;
            }
            case 'member_left': {
                const payload = payloadRecord(event.payload);
                const userId = String(payload.userId ?? '');
                if (userId === selfUserId) {
                    handleChannelGone('kicked');
                    return false;
                }
                if (userId) {
                    appendSystemRow(event, 'left', userId);
                }
                return true;
            }
            case 'host_changed': {
                const userId = String(
                    payloadRecord(event.payload).userId ?? ''
                );
                if (userId) {
                    appendSystemRow(event, 'host_changed', userId);
                }
                return true;
            }
            case 'message':
            case 'message_update':
                applyMessageEvent(event);
                return true;
            case 'typing':
                handleTypingEvent(event);
                return true;
            case 'nudge': {
                const payload = payloadRecord(event.payload);
                const targetUserId = String(payload.toUserId ?? '');
                if (targetUserId) {
                    appendSystemRow(
                        event,
                        'nudge',
                        event.fromUserId,
                        targetUserId
                    );
                }
                if (
                    payload.toUserId === selfUserId &&
                    event.fromUserId !== selfUserId
                ) {
                    const channel = store.getState().channel;
                    const member = channel?.members.find(
                        (entry) => entry.userId === event.fromUserId
                    );
                    deps.notifier.toast({
                        type: 'info',
                        title: translate('view.channel.core.nudged', {
                            name: member?.displayName || event.fromUserId || ''
                        })
                    });
                }
                return true;
            }
            default:
                if (
                    event.stage &&
                    event.stage === attachedStage &&
                    isChannelControlType(event.type)
                ) {
                    engines[event.stage].onEvent(event);
                }
                return true;
        }
    }

    function recordRecentChannel(channel: ChannelSnapshot): void {
        const entry: RecentChannel = {
            id: channel.id,
            code: channel.code,
            title: channel.title,
            memberCount: channel.members.length,
            visitedAtMs: clock.now()
        };
        const existing = readRecentChannels();
        const next = [
            entry,
            ...existing.filter((item) => item.id !== channel.id)
        ].slice(0, RECENT_CHANNEL_LIMIT);
        persistRecentChannels(next);
        store.getState().setRecentChannels(next);
    }

    function startTickLoop(): void {
        if (channelTickTimer !== null) {
            return;
        }
        const schedule = () => {
            channelTickTimer = clock.setTimeout(() => {
                channelTickTimer = null;
                if (disposed || !session) {
                    return;
                }
                const nowLocal = clock.now();
                pruneTyping(nowLocal);
                const nowServer =
                    nowLocal + (store.getState().clockOffsetMs ?? 0);
                if (attachedStage) {
                    engines[attachedStage].tick(nowServer);
                    updateStageSyncView(nowServer);
                }
                if (session && !disposed) {
                    schedule();
                }
            }, 1000);
        };
        schedule();
    }

    function stopTickTimer(): void {
        if (channelTickTimer !== null) {
            clock.clearTimeout(channelTickTimer);
            channelTickTimer = null;
        }
    }

    function teardownChannelSession(): void {
        flushDelays('channel');
        stopTickTimer();
        engines.listen.detach();
        engines.watch.detach();
        attachedStage = null;
        stageExpectation = null;
        for (const job of sendQueue) {
            job.done?.({ ok: false, code: 'not_found' });
        }
        sendQueue = [];
        pendingByClientSeq.clear();
        pendingByLocalId.clear();
        typingExpiry.clear();
        session = null;
        selfUserId = '';
        clearChannelImageCache();
        store.getState().setPendingSends(0);
        store.getState().resetSession();
        store.getState().setConnection('off');
    }

    function handleChannelGone(reason: 'dissolved' | 'kicked'): void {
        if (!session) {
            return;
        }
        teardownChannelSession();
        deps.notifier.toast({
            type: 'error',
            title: translate(
                reason === 'kicked'
                    ? 'view.channel.core.kicked'
                    : 'view.channel.core.dissolved'
            )
        });
    }

    async function channelEventLoop(token: ChannelToken): Promise<void> {
        let failures = 0;
        while (isChannelCurrent(token)) {
            const current = session;
            if (!current || current.id !== token.sessionId) {
                return;
            }
            try {
                const result = await withMemberCredential(
                    current,
                    token,
                    (credential) =>
                        api.getEvents(
                            current.channelId,
                            {
                                since: current.since,
                                waitSeconds: CHANNEL_LONG_POLL_WAIT_SECONDS
                            },
                            credential
                        )
                );
                if (!isChannelCurrent(token)) {
                    return;
                }
                failures = 0;
                const channel = result?.channel;
                if (!channel || channel.id !== current.channelId) {
                    await delay('channel', POLL_GAP_EMPTY_MS);
                    continue;
                }
                if (
                    !channel.members.some(
                        (member) => member.userId === selfUserId
                    )
                ) {
                    handleChannelGone('kicked');
                    return;
                }
                const nowLocal = clock.now();
                if (Number.isFinite(Number(result.serverNowMs))) {
                    store
                        .getState()
                        .setClockOffsetMs(
                            Number(result.serverNowMs) - nowLocal
                        );
                }
                const nowServer =
                    nowLocal + (store.getState().clockOffsetMs ?? 0);
                store.getState().setConnection('online');
                const accepted = acceptChannelSnapshot(channel);
                const reset = result.reset === true;
                const events = normalizeChannelEvents(
                    result.events,
                    current.since,
                    reset
                );
                if (!accepted) {
                    // 慢响应里的旧快照：不覆盖较新的 store / 引擎状态，只推进事件游标
                    for (const event of events) {
                        if (event.type === 'typing') {
                            continue;
                        }
                        const seq = Number(event.seq);
                        if (Number.isFinite(seq)) {
                            current.since = Math.max(current.since, seq);
                        }
                    }
                    updateStageSyncView(nowServer);
                } else if (reset) {
                    if (events.some((event) => event.type === 'dissolved')) {
                        handleChannelGone('dissolved');
                        return;
                    }
                    syncStageAttachment(channel);
                    rebuildMessagesFromEvents(events);
                    let maxSeq = Number(channel.eventSeq) || current.since;
                    for (const event of events) {
                        if (event.type === 'typing') {
                            continue;
                        }
                        const seq = Number(event.seq);
                        if (Number.isFinite(seq)) {
                            maxSeq = Math.max(maxSeq, seq);
                        }
                    }
                    current.since = maxSeq;
                    if (attachedStage && channel[attachedStage]) {
                        engines[attachedStage].onSnapshot(
                            channel[attachedStage],
                            { reset: true, serverNowMs: nowServer }
                        );
                    }
                    updateStageSyncView(nowServer);
                } else {
                    const { attachedNow } = syncStageAttachment(channel);
                    for (const event of events) {
                        if (event.type === 'typing') {
                            if (!handleChannelEvent(event)) {
                                return;
                            }
                            continue;
                        }
                        const seq = Number(event.seq);
                        if (Number.isFinite(seq)) {
                            current.since = Math.max(current.since, seq);
                        }
                        if (!handleChannelEvent(event)) {
                            return;
                        }
                        if (!isChannelCurrent(token)) {
                            return;
                        }
                    }
                    if (attachedStage && channel[attachedStage]) {
                        engines[attachedStage].onSnapshot(
                            channel[attachedStage],
                            { reset: attachedNow, serverNowMs: nowServer }
                        );
                    }
                    updateStageSyncView(nowServer);
                }
                await delay(
                    'channel',
                    events.length === 0
                        ? POLL_GAP_EMPTY_MS
                        : clock.isHidden()
                          ? POLL_GAP_HIDDEN_MS
                          : POLL_GAP_MS
                );
            } catch (error) {
                if (!isChannelCurrent(token)) {
                    return;
                }
                const kind = channelApiErrorKind(error);
                if (kind === 'gone' || kind === 'not_found') {
                    handleChannelGone('dissolved');
                    return;
                }
                if (kind === 'forbidden') {
                    handleChannelGone('kicked');
                    return;
                }
                failures += 1;
                store.getState().setConnection('reconnecting');
                updateStageSyncView();
                await delay(
                    'channel',
                    backoffDelayMs(failures, clock.isHidden())
                );
            }
        }
    }

    async function leaveChannelInternal(): Promise<void> {
        const current = session;
        if (!current) {
            return;
        }
        const credential = current.memberToken;
        teardownChannelSession();
        if (!credential) {
            return;
        }
        try {
            await api.leaveChannel(current.channelId, credential);
        } catch {
            // 频道可能已经解散 / 本来就不在里面
        }
    }

    function enterChannel(
        result: ChannelJoinResult,
        options: { navigateTo?: string } = {}
    ): void {
        const channel = result.channel;
        const nowLocal = clock.now();
        const serverNowMs = Number(result.serverNowMs);
        const offset = Number.isFinite(serverNowMs)
            ? serverNowMs - nowLocal
            : null;
        selfUserId = identityUserId() ?? '';
        const current: ChannelSession = {
            id: (sessionCounter += 1),
            channelId: channel.id,
            memberToken: result.memberToken,
            since: Number(channel.eventSeq) || 0,
            clientSeq: 0,
            selfUserId
        };
        session = current;
        stageExpectation = null;
        sendQueue = [];
        pendingByClientSeq.clear();
        pendingByLocalId.clear();
        typingExpiry.clear();
        lastTypingSentAt = Number.NEGATIVE_INFINITY;
        store.getState().setClockOffsetMs(offset);
        store.getState().setChannel(normalizeChannelSnapshot(channel));
        store.getState().setConnection('connecting');
        store.getState().setMessages([]);
        store.getState().setTypingUserIds([]);
        store.getState().setPendingSends(0);
        store.getState().setError(null);
        const lastRead = readLastReadMap()[channel.id] ?? 0;
        store
            .getState()
            .setLastReadSeq(
                Number.isFinite(lastRead) && lastRead > 0
                    ? Math.floor(lastRead)
                    : 0
            );
        recordRecentChannel(channel);
        const nowServer = nowLocal + (store.getState().clockOffsetMs ?? 0);
        const { attachedNow } = syncStageAttachment(channel);
        if (attachedNow && attachedStage && channel[attachedStage]) {
            engines[attachedStage].onSnapshot(channel[attachedStage], {
                reset: true,
                serverNowMs: nowServer
            });
        }
        startTickLoop();
        void channelEventLoop(channelToken(current));
        if (options.navigateTo) {
            go(options.navigateTo);
        }
    }

    function requireJoinReady(): ChannelErrorCode | null {
        const identity = deps.getIdentity();
        if (!identity || !identity.userId) {
            return 'not_logged_in';
        }
        if (!deps.hasLicense()) {
            return 'not_configured';
        }
        return null;
    }

    function messageDefaults(options?: SendMessageOptions): {
        replyTo: number | null;
        mentions: string[];
    } {
        return {
            replyTo:
                typeof options?.replyTo === 'number' ? options.replyTo : null,
            mentions: Array.isArray(options?.mentions)
                ? options.mentions.map(String).filter(Boolean)
                : []
        };
    }

    function appendLocalMessage(message: ChannelChatMessage): void {
        store.getState().setMessages([...store.getState().messages, message]);
        recountPendingSends();
    }

    function queueMessageSend(
        localId: string,
        payload: {
            text?: string;
            image?: { id: string; width: number; height: number };
            replyTo: number | null;
            mentions: string[];
        },
        reuseClientSeq?: number
    ): Promise<void> {
        const current = session;
        if (!current) {
            const list = store
                .getState()
                .messages.map((message) =>
                    message.localId === localId
                        ? { ...message, pending: false, failed: true }
                        : message
                );
            store.getState().setMessages(sortChatMessages(list));
            recountPendingSends();
            return Promise.resolve();
        }
        const token = channelToken(current);
        const clientSeq =
            typeof reuseClientSeq === 'number'
                ? reuseClientSeq
                : nextClientSeq(current);
        pendingByClientSeq.set(clientSeq, localId);
        pendingByLocalId.set(localId, clientSeq);
        const channelId = current.channelId;
        const body: ChannelMessageBody = payload.image
            ? {
                  image: payload.image,
                  replyTo: payload.replyTo,
                  mentions: payload.mentions,
                  clientSeq
              }
            : {
                  text: payload.text ?? '',
                  replyTo: payload.replyTo,
                  mentions: payload.mentions,
                  clientSeq
              };
        let resolveDone: () => void = () => undefined;
        const done = new Promise<void>((resolve) => {
            resolveDone = resolve;
        });
        const job: SendJob = {
            kind: 'message',
            session: current,
            token,
            run: async (sess, sessionToken) => {
                let response: ChannelMessageResponse;
                try {
                    response = await withMemberCredential(
                        sess,
                        sessionToken,
                        (credential) =>
                            api.sendMessage(channelId, body, credential)
                    );
                } catch (error) {
                    if (!isChannelCurrent(sessionToken)) {
                        return;
                    }
                    markLocalMessageFailed(localId, clientSeq);
                    handleMutationError(error, {
                        forbiddenMeansKicked: true
                    });
                    return;
                }
                if (!isChannelCurrent(sessionToken)) {
                    return;
                }
                if (response?.channel) {
                    applyChannelFromResponse(response.channel);
                }
                if (response?.event) {
                    applyMessageEvent(response.event, { localId, clientSeq });
                } else {
                    markLocalMessageFailed(localId, clientSeq);
                }
            },
            done: resolveDone
        };
        sendQueue.push(job);
        void pumpSendQueue();
        return done;
    }

    function applyReactionResponse(response: ChannelMessageResponse): void {
        if (response?.channel) {
            applyChannelFromResponse(response.channel);
        }
        if (response?.event) {
            applyMessageEvent(response.event);
        }
    }

    function currentWatchState(): StageState | null {
        if (session && attachedStage === 'watch') {
            const engineState = engines.watch.getCurrentState();
            if (engineState) {
                return engineState;
            }
        }
        const watch = store.getState().channel?.watch;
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
            currentUid: watch.state.currentUid,
            positionMs: projectStagePositionMs(watch, serverNow()),
            playing: watch.state.playing
        };
    }

    function watchStateError(state: StageState): ChannelErrorCode | null {
        if (state.queue.length > CHANNEL_MAX_QUEUE) {
            return 'queue_too_long';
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

    function publishWatchState(state: StageState): ChannelResult {
        if (!session) {
            return failure(noSessionCode());
        }
        const invalid = watchStateError(state);
        if (invalid) {
            return failure(invalid);
        }
        if (attachedStage === 'watch') {
            engines.watch.publishState(state, { applyLocal: true });
            return { ok: true };
        }
        enqueueControl('watch', 'queue_replace', {
            queue: state.queue,
            currentUid: state.currentUid,
            positionMs: state.positionMs,
            playing: state.playing
        });
        return { ok: true };
    }

    async function updateChannelWith(
        input: ChannelUpdateInput
    ): Promise<ChannelResult> {
        const current = session;
        if (!current) {
            return failure(noSessionCode());
        }
        const token = channelToken(current);
        store.getState().setError(null);
        try {
            const result = await withMemberCredential(
                current,
                token,
                (credential) =>
                    api.updateChannel(current.channelId, input, credential)
            );
            if (!isChannelCurrent(token)) {
                return { ok: false, code: noSessionCode() };
            }
            if (result?.channel && result.channel.id === current.channelId) {
                if (acceptChannelSnapshot(result.channel)) {
                    syncStageAttachment(result.channel);
                }
            }
            return { ok: true };
        } catch (error) {
            if (!isChannelCurrent(token)) {
                return {
                    ok: false,
                    code: channelApiErrorCode(error)
                };
            }
            const code = channelApiErrorCode(error);
            handleMutationError(error);
            return { ok: false, code };
        }
    }

    let controller: ChannelControllerApi | null = null;

    // ───────────────────────── 对外接口 ─────────────────────────

    controller = {
        init() {
            disposed = false;
            if (!started) {
                started = true;
                lastIdentityUserId = identityUserId();
            }
            const recent = readRecentChannels();
            if (
                recent.length > 0 ||
                store.getState().recentChannels.length === 0
            ) {
                store.getState().setRecentChannels(recent);
            }
            if (store.getState().enabled) {
                startPresence();
            }
        },
        dispose() {
            disposed = true;
            stopPresence({ offline: true });
            shownInvites.clear();
            clearChannelImageCache();
        },
        handleIdentityChange() {
            const userId = identityUserId();
            if (userId === lastIdentityUserId) {
                return;
            }
            lastIdentityUserId = userId;
            const enabled = store.getState().enabled;
            stopPresence({ offline: true });
            shownInvites.clear();
            if (enabled && userId) {
                startPresence();
            }
        },
        refreshConfig() {
            if (!store.getState().enabled || disposed) {
                return;
            }
            if (!deps.hasLicense()) {
                if (presenceRunning) {
                    stopPresence({ offline: true });
                }
                return;
            }
            startPresence();
        },
        setNavigate(navigate) {
            navigateOverride = navigate;
        },
        /**
         * 给别的模块（群组频道）用的 `party_token`：一份当前有效的在线登记凭证。
         *
         * 已经登记过就直接给；没有就按现有的登记路径登记一次（并发登记会复用同一个请求）。
         * 「允许好友找到我」没打开、没登录、没配卡密、控制器已卸载 → 返回 null，不做任何
         * 登记之外的事。登记失败也返回 null（调用方据此提示用户）。
         */
        async getPartyCredential(): Promise<string | null> {
            if (disposed || !store.getState().enabled) {
                return null;
            }
            if (!deps.hasLicense() || !deps.getIdentity()) {
                return null;
            }
            const token = presenceToken();
            if (!isPresenceCurrent(token)) {
                return null;
            }
            if (!partyToken) {
                try {
                    await register(token);
                } catch {
                    // 登记失败（网络 / 冲突等）：交给调用方按「拿不到凭证」处理
                    return null;
                }
            }
            if (!isPresenceCurrent(token)) {
                return null;
            }
            return partyToken;
        },
        setEnabled(next: boolean) {
            store.getState().setEnabled(next);
            if (next) {
                startPresence();
            } else {
                stopPresence({ offline: true });
            }
        },
        refreshOnlineFriends,
        async createChannel(title?: string): Promise<ChannelJoinOutcome> {
            if (disposed) {
                return joinFailure(noSessionCode());
            }
            const notReady = requireJoinReady();
            if (notReady) {
                return joinFailure(notReady);
            }
            if (session) {
                await leaveChannelInternal();
            }
            const identity = deps.getIdentity();
            const token = presenceToken();
            const channelTitle =
                clampText(title, 80) ||
                translate('view.channel.core.default_title', {
                    name: identity?.displayName ?? ''
                });
            beginOperation('creating');
            store.getState().setError(null);
            try {
                const result = await withPartyCredential(token, (credential) =>
                    api.createChannel({ title: channelTitle }, credential)
                );
                if (!isPresenceCurrent(token) || session) {
                    void api
                        .leaveChannel(result.channel.id, result.memberToken)
                        .catch(() => undefined);
                    return joinFailure('conflict');
                }
                enterChannel(result);
                return { ok: true, channel: result.channel };
            } catch (error) {
                if (!isPresenceCurrent(token)) {
                    return joinFailure(channelApiErrorCode(error));
                }
                const code = channelApiErrorCode(error);
                store.getState().setError(code);
                return { ok: false, code };
            } finally {
                endOperation();
            }
        },
        async joinByCode(code: string): Promise<ChannelJoinOutcome> {
            if (disposed) {
                return joinFailure(noSessionCode());
            }
            const notReady = requireJoinReady();
            if (notReady) {
                return joinFailure(notReady);
            }
            const trimmed = String(code ?? '').trim();
            if (!trimmed) {
                return joinFailure('unknown');
            }
            if (session) {
                await leaveChannelInternal();
            }
            const token = presenceToken();
            beginOperation('joining');
            store.getState().setError(null);
            try {
                const result = await withPartyCredential(token, (credential) =>
                    api.joinChannelByCode(trimmed, credential)
                );
                if (!isPresenceCurrent(token) || session) {
                    void api
                        .leaveChannel(result.channel.id, result.memberToken)
                        .catch(() => undefined);
                    return joinFailure('conflict');
                }
                enterChannel(result);
                return { ok: true, channel: result.channel };
            } catch (error) {
                if (!isPresenceCurrent(token)) {
                    return joinFailure(channelApiErrorCode(error));
                }
                const code = channelApiErrorCode(error);
                store.getState().setError(code);
                return { ok: false, code };
            } finally {
                endOperation();
            }
        },
        async acceptInvite(inviteId: string): Promise<ChannelJoinOutcome> {
            if (disposed) {
                return joinFailure(noSessionCode());
            }
            const notReady = requireJoinReady();
            if (notReady) {
                return joinFailure(notReady);
            }
            const id = String(inviteId ?? '').trim();
            if (!id) {
                return joinFailure('unknown');
            }
            if (session) {
                await leaveChannelInternal();
            }
            const token = presenceToken();
            beginOperation('joining');
            store.getState().setError(null);
            try {
                const result = await withPartyCredential(token, (credential) =>
                    api.acceptInvite(id, credential)
                );
                if (!isPresenceCurrent(token) || session) {
                    if (
                        result &&
                        'memberToken' in result &&
                        typeof result.memberToken === 'string' &&
                        'channel' in result &&
                        result.channel
                    ) {
                        void api
                            .leaveChannel(result.channel.id, result.memberToken)
                            .catch(() => undefined);
                    }
                    return joinFailure('conflict');
                }
                if (
                    !result ||
                    result.kind !== 'channel' ||
                    !('channel' in result) ||
                    !result.channel ||
                    !result.memberToken
                ) {
                    rememberInvite(id);
                    removeInviteFromStore(id);
                    return { ok: false, code: 'target_outdated' };
                }
                rememberInvite(id);
                removeInviteFromStore(id);
                enterChannel(result, { navigateTo: CHANNEL_ROUTE });
                return { ok: true, channel: result.channel };
            } catch (error) {
                if (!isPresenceCurrent(token)) {
                    return joinFailure(channelApiErrorCode(error));
                }
                const kind = channelApiErrorKind(error);
                const code = channelApiErrorCode(error);
                if (kind === 'gone' || kind === 'not_found') {
                    removeInviteFromStore(id);
                }
                store.getState().setError(code);
                return { ok: false, code };
            } finally {
                endOperation();
            }
        },
        async declineInvite(inviteId: string): Promise<void> {
            const id = String(inviteId ?? '').trim();
            if (!id) {
                return;
            }
            rememberInvite(id);
            removeInviteFromStore(id);
            if (!deps.hasLicense() || !deps.getIdentity()) {
                return;
            }
            const token = presenceToken();
            try {
                await withPartyCredential(token, (credential) =>
                    api.declineInvite(id, credential)
                );
            } catch {
                // 忽略了就算了
            }
        },
        async leaveChannel(): Promise<void> {
            if (!session) {
                return;
            }
            beginOperation('leaving');
            try {
                await leaveChannelInternal();
            } finally {
                endOperation();
            }
        },
        async invite(userId: string): Promise<ChannelInviteOutcome> {
            const current = session;
            if (!current || disposed) {
                return { ok: false, code: noSessionCode() };
            }
            const target = String(userId ?? '').trim();
            if (!target) {
                return { ok: false, code: 'unknown' };
            }
            const token = channelToken(current);
            store.getState().setInvitingUserId(target);
            store.getState().setError(null);
            try {
                await withMemberCredential(current, token, (credential) =>
                    api.invite(current.channelId, target, credential)
                );
                if (!isChannelCurrent(token)) {
                    return { ok: false, code: noSessionCode() };
                }
                return { ok: true };
            } catch (error) {
                if (!isChannelCurrent(token)) {
                    return {
                        ok: false,
                        code: channelApiErrorCode(error)
                    };
                }
                const kind = channelApiErrorKind(error);
                const code = channelApiErrorCode(error);
                if (kind === 'gone' || kind === 'not_found') {
                    handleChannelGone('dissolved');
                } else if (kind === 'forbidden') {
                    handleChannelGone('kicked');
                } else {
                    store.getState().setError(code);
                }
                return { ok: false, code };
            } finally {
                if (session?.id === current.id) {
                    store.getState().setInvitingUserId(null);
                }
            }
        },
        async setStage(stage): Promise<ChannelResult> {
            const current = session;
            if (!current || disposed) {
                return failure(noSessionCode());
            }
            const token = channelToken(current);
            store.getState().setError(null);
            try {
                const result = await withMemberCredential(
                    current,
                    token,
                    (credential) =>
                        api.setStage(current.channelId, stage, credential)
                );
                if (!isChannelCurrent(token)) {
                    return failure('not_found');
                }
                const channel = result?.channel;
                if (channel && channel.id === current.channelId) {
                    acceptChannelSnapshot(
                        channel,
                        Number.isFinite(Number(result?.serverNowMs))
                            ? Number(result.serverNowMs)
                            : undefined
                    );
                }
                if (!isChannelCurrent(token)) {
                    return { ok: false, code: 'forbidden' };
                }
                const nowLocal = clock.now();
                const nowServer =
                    nowLocal + (store.getState().clockOffsetMs ?? 0);
                store.getState().setMyStage(stage);
                stageExpectation = {
                    stage,
                    until: nowLocal + 5000
                };
                const changed = attachedStage !== stage;
                if (changed) {
                    if (attachedStage) {
                        engines[attachedStage].detach();
                    }
                    attachedStage = stage;
                    if (stage) {
                        engines[stage].attach(selfUserId);
                    }
                }
                const snapshotChannel =
                    store.getState().channel ?? channel ?? null;
                if (stage && snapshotChannel?.[stage]) {
                    engines[stage].onSnapshot(snapshotChannel[stage], {
                        reset: changed,
                        serverNowMs: nowServer
                    });
                }
                updateStageSyncView(nowServer);
                if (stage) {
                    go(stage === 'listen' ? '/netease-music' : CINEMA_ROUTE);
                }
                return { ok: true };
            } catch (error) {
                if (!isChannelCurrent(token)) {
                    return { ok: false, code: channelApiErrorCode(error) };
                }
                const code = channelApiErrorCode(error);
                handleMutationError(error, { forbiddenMeansKicked: true });
                return { ok: false, code };
            }
        },
        markRead() {
            const channelId =
                session?.channelId ?? store.getState().channel?.id ?? '';
            if (!channelId) {
                return;
            }
            const latest = latestConfirmedSeq(store.getState().messages);
            store.getState().setLastReadSeq(latest);
            persistLastRead(channelId, latest);
        },
        async sendMessage(
            text: string,
            options?: SendMessageOptions
        ): Promise<void> {
            const current = session;
            if (!current) {
                return;
            }
            const trimmed = clampText(text, CHANNEL_MAX_MESSAGE_CHARS);
            if (!trimmed) {
                return;
            }
            const { replyTo, mentions } = messageDefaults(options);
            localMessageSeed += 1;
            const localId = `local-${clock.now()}-${localMessageSeed}`;
            const localMessage: ChannelChatMessage = {
                seq: 0,
                fromUserId: selfUserId,
                kind: 'text',
                atMs: clock.now(),
                text: trimmed,
                image: null,
                item: null,
                replyTo,
                mentions,
                reactions: [],
                removed: null,
                localId,
                pending: true
            };
            appendLocalMessage(localMessage);
            await queueMessageSend(localId, {
                text: trimmed,
                replyTo,
                mentions
            });
        },
        retryMessage(localId: string) {
            if (!session) {
                return;
            }
            const message = store
                .getState()
                .messages.find((entry) => entry.localId === localId);
            if (!message || !message.failed) {
                return;
            }
            if (message.kind === 'text' && !message.text) {
                return;
            }
            if (message.kind === 'image' && !message.image) {
                return;
            }
            const next = store
                .getState()
                .messages.map((entry) =>
                    entry.localId === localId
                        ? { ...entry, failed: false, pending: true }
                        : entry
                );
            store.getState().setMessages(sortChatMessages(next));
            recountPendingSends();
            void queueMessageSend(
                localId,
                {
                    ...(message.kind === 'image'
                        ? {
                              image: {
                                  id: message.image?.id ?? '',
                                  width: message.image?.width ?? 0,
                                  height: message.image?.height ?? 0
                              }
                          }
                        : { text: message.text ?? '' }),
                    replyTo: message.replyTo,
                    mentions: message.mentions
                },
                pendingByLocalId.get(localId)
            );
        },
        async sendImage(file: Blob): Promise<void> {
            const current = session;
            if (!current) {
                return;
            }
            const compress = deps.compressImage ?? compressChannelImage;
            let compressed: CompressedChannelImage;
            try {
                compressed = await compress(file);
            } catch {
                store.getState().setError('image_limit');
                return;
            }
            if (!isChannelCurrent(channelToken(current))) {
                return;
            }
            const token = channelToken(current);
            let image: { id: string; width: number; height: number };
            try {
                const result = await withMemberCredential(
                    current,
                    token,
                    (credential) =>
                        api.uploadImage(
                            current.channelId,
                            {
                                dataBase64: compressed.dataBase64,
                                mime: compressed.mime,
                                width: compressed.width,
                                height: compressed.height
                            },
                            credential
                        )
                );
                if (!isChannelCurrent(token)) {
                    return;
                }
                if (!result?.image?.id) {
                    store.getState().setError('unknown');
                    return;
                }
                image = {
                    id: result.image.id,
                    width: result.image.width,
                    height: result.image.height
                };
            } catch (error) {
                if (!isChannelCurrent(token)) {
                    return;
                }
                const kind = channelApiErrorKind(error);
                if (kind === 'gone' || kind === 'not_found') {
                    handleChannelGone('dissolved');
                    return;
                }
                if (kind === 'forbidden') {
                    handleChannelGone('kicked');
                    return;
                }
                const code = channelApiErrorCode(error);
                store.getState().setError(code);
                return;
            }
            if (!isChannelCurrent(token)) {
                return;
            }
            localMessageSeed += 1;
            const localId = `local-${clock.now()}-${localMessageSeed}`;
            const localMessage: ChannelChatMessage = {
                seq: 0,
                fromUserId: selfUserId,
                kind: 'image',
                atMs: clock.now(),
                text: null,
                image,
                item: null,
                replyTo: null,
                mentions: [],
                reactions: [],
                removed: null,
                localId,
                pending: true
            };
            appendLocalMessage(localMessage);
            await queueMessageSend(localId, {
                image,
                replyTo: null,
                mentions: []
            });
        },
        async toggleReaction(
            seq: number,
            kind: ChannelReactionKind
        ): Promise<void> {
            const current = session;
            if (!current) {
                return;
            }
            const message = store
                .getState()
                .messages.find((entry) => entry.seq === seq);
            const mine = Boolean(
                message?.reactions
                    .find((reaction) => reaction.kind === kind)
                    ?.userIds.includes(selfUserId)
            );
            const on = !mine;
            await enqueueOrderedJob(
                async (sess, sessionToken) => {
                    const response = await withMemberCredential(
                        sess,
                        sessionToken,
                        (credential) =>
                            api.toggleReaction(
                                current.channelId,
                                seq,
                                { kind, on },
                                credential
                            )
                    );
                    if (!isChannelCurrent(sessionToken)) {
                        return;
                    }
                    applyReactionResponse(response);
                },
                (error, _sess, sessionToken) => {
                    if (!isChannelCurrent(sessionToken)) {
                        return;
                    }
                    handleMutationError(error, {
                        forbiddenMeansKicked: true
                    });
                }
            );
        },
        async recallMessage(seq: number): Promise<void> {
            await deleteMessageRequest(seq);
        },
        async deleteMessage(seq: number): Promise<void> {
            await deleteMessageRequest(seq);
        },
        async sendNudge(userId: string): Promise<void> {
            const current = session;
            if (!current) {
                return;
            }
            const target = String(userId ?? '').trim();
            if (!target) {
                return;
            }
            await enqueueOrderedJob(
                async (sess, sessionToken) => {
                    const response = await withMemberCredential(
                        sess,
                        sessionToken,
                        (credential) =>
                            api.nudge(current.channelId, target, credential)
                    );
                    if (!isChannelCurrent(sessionToken)) {
                        return;
                    }
                    if (response?.channel) {
                        applyChannelFromResponse(response.channel);
                    }
                },
                (error, _sess, sessionToken) => {
                    if (!isChannelCurrent(sessionToken)) {
                        return;
                    }
                    handleMutationError(error, {
                        forbiddenMeansKicked: true
                    });
                }
            );
        },
        notifyTyping() {
            const current = session;
            if (!current || disposed) {
                return;
            }
            const now = clock.now();
            if (now - lastTypingSentAt < TYPING_SEND_INTERVAL_MS) {
                return;
            }
            lastTypingSentAt = now;
            const token = channelToken(current);
            void withMemberCredential(current, token, (credential) =>
                api.typing(current.channelId, { on: true }, credential)
            ).catch(() => undefined);
        },
        loadImage(imageId: string): Promise<string | null> {
            const current = session;
            if (!current) {
                return Promise.resolve(null);
            }
            const id = String(imageId ?? '').trim();
            if (!id) {
                return Promise.resolve(null);
            }
            const channelId = current.channelId;
            const token = channelToken(current);
            return loadCachedChannelImage(`${channelId}:${id}`, async () => {
                if (!isChannelCurrent(token)) {
                    return null;
                }
                const result = await withMemberCredential(
                    current,
                    token,
                    (credential) => api.getImage(channelId, id, credential)
                );
                if (!result?.dataBase64) {
                    return null;
                }
                return result;
            });
        },
        async renameChannel(title: string): Promise<ChannelResult> {
            const trimmed = clampText(title, 80);
            if (!trimmed) {
                return failure('unknown');
            }
            return updateChannelWith({ title: trimmed });
        },
        async setHostOnlyControls(next: boolean): Promise<ChannelResult> {
            return updateChannelWith({ hostOnlyControls: Boolean(next) });
        },
        async setVipSongPolicy(
            policy: 'skip' | 'trial'
        ): Promise<ChannelResult> {
            return updateChannelWith({
                vipSongPolicy: normalizeVipSongPolicy(policy)
            });
        },
        async setPinnedMessage(seq: number | null): Promise<ChannelResult> {
            const current = store.getState().channel;
            if (!current) {
                return failure(noSessionCode());
            }
            const existing = current.pinned ?? [];
            let pinned: number[];
            if (seq === null) {
                pinned = [];
            } else if (existing.includes(seq)) {
                pinned = existing.filter((entry) => entry !== seq);
            } else {
                pinned = [seq, ...existing].slice(0, CHANNEL_MAX_PINNED);
            }
            return updateChannelWith({ pinned });
        },
        async kickMember(userId: string): Promise<ChannelResult> {
            const current = session;
            if (!current) {
                return failure(noSessionCode());
            }
            const target = String(userId ?? '').trim();
            if (!target) {
                return failure('unknown');
            }
            const token = channelToken(current);
            store.getState().setError(null);
            try {
                await withMemberCredential(current, token, (credential) =>
                    api.kickMember(current.channelId, target, credential)
                );
                return { ok: true };
            } catch (error) {
                if (!isChannelCurrent(token)) {
                    return { ok: false, code: channelApiErrorCode(error) };
                }
                const code = channelApiErrorCode(error);
                handleMutationError(error);
                return { ok: false, code };
            }
        },
        async transferHost(userId: string): Promise<ChannelResult> {
            const current = session;
            if (!current) {
                return failure(noSessionCode());
            }
            const target = String(userId ?? '').trim();
            if (!target) {
                return failure('unknown');
            }
            const token = channelToken(current);
            store.getState().setError(null);
            try {
                const result = await withMemberCredential(
                    current,
                    token,
                    (credential) =>
                        api.transferHost(current.channelId, target, credential)
                );
                if (!isChannelCurrent(token)) {
                    return { ok: false, code: noSessionCode() };
                }
                if (
                    result?.channel &&
                    result.channel.id === current.channelId
                ) {
                    if (acceptChannelSnapshot(result.channel)) {
                        syncStageAttachment(result.channel);
                    }
                }
                return { ok: true };
            } catch (error) {
                if (!isChannelCurrent(token)) {
                    return { ok: false, code: channelApiErrorCode(error) };
                }
                const code = channelApiErrorCode(error);
                handleMutationError(error);
                return { ok: false, code };
            }
        },
        async dissolveChannel(): Promise<void> {
            const current = session;
            if (!current) {
                return;
            }
            const token = channelToken(current);
            try {
                await withMemberCredential(current, token, (credential) =>
                    api.dissolveChannel(current.channelId, credential)
                );
                if (isChannelCurrent(token)) {
                    teardownChannelSession();
                }
            } catch (error) {
                if (!isChannelCurrent(token)) {
                    return;
                }
                const kind = channelApiErrorKind(error);
                if (kind === 'gone' || kind === 'not_found') {
                    teardownChannelSession();
                    return;
                }
                store.getState().setError(channelApiErrorCode(error));
            }
        },
        async enqueueWatchItems(
            items: WatchItem[],
            playNow: boolean
        ): Promise<ChannelResult> {
            if (!session) {
                return failure(noSessionCode());
            }
            if (!Array.isArray(items) || items.length === 0) {
                return { ok: true };
            }
            const base = currentWatchState();
            const queue = (base?.queue ?? []).slice() as WatchItem[];
            if (queue.length + items.length > CHANNEL_MAX_QUEUE) {
                return failure('queue_too_long');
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
                    addedBy: String(raw.addedBy || selfUserId)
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
                return failure(invalid);
            }
            // 点播走独立的 `queue_add` 事件：频道里的任何成员都可以发，不要求正在放映厅里；
            // 等服务器确认后再返回，调用方的成功提示才准确。
            const result = await new Promise<ChannelResult>((resolve) => {
                enqueueControl(
                    'watch',
                    'queue_add',
                    { items: added, playNow: Boolean(playNow) },
                    resolve
                );
            });
            return result.ok ? { ok: true } : failure(result.code);
        },
        async removeWatchItem(uid: string): Promise<ChannelResult> {
            if (!session) {
                return failure(noSessionCode());
            }
            const base = currentWatchState();
            const queue = (base?.queue ?? []).slice() as WatchItem[];
            const index = queue.findIndex((item) => item.uid === uid);
            if (index < 0) {
                return failure('not_found');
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
            return publishWatchState({
                kind: 'watch',
                queue: nextQueue,
                currentUid,
                positionMs,
                playing
            });
        },
        async moveWatchItem(
            uid: string,
            overUid: string
        ): Promise<ChannelResult> {
            if (!session) {
                return failure(noSessionCode());
            }
            const base = currentWatchState();
            const queue = (base?.queue ?? []).slice() as WatchItem[];
            const moved = reorderWatchQueue(queue, uid, overUid);
            if (!moved) {
                return failure('not_found');
            }
            return publishWatchState({
                kind: 'watch',
                queue: moved,
                currentUid: base?.currentUid ?? null,
                positionMs: base?.positionMs ?? 0,
                playing: base?.playing ?? false
            });
        },
        async playWatchItem(uid: string): Promise<ChannelResult> {
            if (!session) {
                return failure(noSessionCode());
            }
            if (store.getState().myStage !== 'watch') {
                // 不在放映厅里：整份清单替换会被服务端拒绝，而 queue_add 又无法表达
                // 「播放已有的某一条」，所以直接告诉调用方原因，不发注定失败的事件。
                return failure('not_in_stage');
            }
            const base = currentWatchState();
            const queue = (base?.queue ?? []).slice() as WatchItem[];
            const index = queue.findIndex((item) => item.uid === uid);
            if (index < 0) {
                return failure('not_found');
            }
            const sameCurrent = base?.currentUid === uid;
            return publishWatchState({
                kind: 'watch',
                queue,
                currentUid: uid,
                positionMs: sameCurrent ? (base?.positionMs ?? 0) : 0,
                playing: true
            });
        },
        async shareLocalQueueToChannel(): Promise<ChannelResult> {
            if (!session) {
                return failure(noSessionCode());
            }
            const local = engines.listen.readLocalState();
            if (!local) {
                return failure('not_found');
            }
            const queue = local.queue as StageQueueItem[];
            if (queue.length > CHANNEL_MAX_QUEUE) {
                return failure('queue_too_long');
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
                return failure('too_large');
            }
            if (attachedStage === 'listen') {
                engines.listen.publishState(state, {
                    forceQueueReplace: true,
                    applyLocal: false
                });
            } else {
                enqueueControl('listen', 'queue_replace', {
                    queue: state.queue,
                    currentUid: state.currentUid,
                    positionMs: state.positionMs,
                    playing: state.playing
                });
            }
            return { ok: true };
        }
    };

    function removeInviteFromStore(inviteId: string): void {
        const invites = store.getState().invites;
        if (!invites.some((invite) => invite.id === inviteId)) {
            return;
        }
        store
            .getState()
            .setInvites(invites.filter((invite) => invite.id !== inviteId));
    }

    async function deleteMessageRequest(seq: number): Promise<void> {
        const current = session;
        if (!current) {
            return;
        }
        await enqueueOrderedJob(async (sess, sessionToken) => {
            const response = await withMemberCredential(
                sess,
                sessionToken,
                (credential) =>
                    api.deleteMessage(current.channelId, seq, credential)
            );
            if (!isChannelCurrent(sessionToken)) {
                return;
            }
            applyReactionResponse(response);
        });
    }

    return controller;
}

const defaultClock: ChannelClock = {
    now: () => Date.now(),
    setTimeout: (handler, ms) => setTimeout(handler, ms),
    clearTimeout: (handle) =>
        clearTimeout(handle as ReturnType<typeof setTimeout>),
    isHidden: () => typeof document !== 'undefined' && document.hidden === true
};

const defaultNotifier: ChannelNotifier = {
    toast(options) {
        const action = options.actions?.[0];
        let toastId: string | null = null;
        toastId = toast.add({
            type: options.type,
            title: options.title,
            ...(options.sticky
                ? { timeout: 0, data: { closeButton: true } }
                : {}),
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
    },
    navigate() {
        // 应用在挂载时通过 `setNavigate` 注入路由跳转
    }
};

export const channelController: ChannelControllerApi = createChannelController({
    api: channelApi,
    store: useChannelStore,
    clock: defaultClock,
    notifier: defaultNotifier,
    translate: (key, values) => String(i18n.t(key, values)),
    getIdentity: readChannelIdentity,
    hasLicense: hasChannelLicense,
    getFriendIds: () =>
        Object.keys(useFriendRosterStore.getState().friendsById ?? {})
});
