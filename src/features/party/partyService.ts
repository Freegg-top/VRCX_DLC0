// 「一起听 / 一起看」的网络与轮询编排。
//
// 这里是唯一持有凭证、循环与定时器的地方：
//   - 登记在线 + 心跳（`POST /presence` 定时重登记，续期 `party_token`）
//   - 收件箱长轮询（`GET /inbox?wait_seconds=12`）
//   - 房间事件长轮询（`GET /rooms/{id}/events?since=…&wait_seconds=12`）
//
// 异步屏障：每个登记 / 房间操作在发起时都拿一个「操作令牌」（登记代际 + 当前 VRChat
// 身份 + 房间会话 id）。所有重试、成功回调、错误回调在动状态之前先校验令牌；开关关闭、
// 账号切换、离开房间、应用卸载都会让令牌失效，过期的响应一律丢弃。
// 在途的请求（Tauri 命令）无法取消，只能丢弃结果。
//
// 时钟、接口、通知、身份都从 `deps` 注入，测试里全部换假实现。

import i18n from '@/services/i18nService';
import { toast } from '@/services/toastService';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import {
    hasPartyLicense,
    partyApi,
    PartyApiError,
    partyApiErrorKind,
    PARTY_LONG_POLL_WAIT_SECONDS,
    type PartyApi
} from './partyApi';
import { usePartyStore, type PartyStoreApi } from './partyStore';
import {
    createListenPlayerPort,
    createPartySync,
    createWatchPlayerPort,
    DRIFT_CALIBRATION_INTERVAL_MS,
    fitSharedState,
    isWatchSharedState,
    normalizeSharedState,
    sameWatchMedia,
    sharedStateFromPort,
    type PartyPlayerPort,
    type PartySync
} from './partySync';
import {
    memberDisplayName,
    type PartyChatEntry,
    type PartyEvent,
    type PartyIdentity,
    type PartyInvite,
    type PartyKind,
    type PartyReactionKind,
    type PartyRoom,
    type PartySharedState
} from './partyTypes';
import { subscribeWatchPlayerAdapter } from './watchPlayerAdapter';

/** 退避：1 秒起，每次失败翻倍，最长 60 秒。 */
export const PARTY_BACKOFF_BASE_MS = 1000;
export const PARTY_BACKOFF_MAX_MS = 60_000;

/** 主动重新登记的间隔范围。 */
export const PARTY_HEARTBEAT_MIN_MS = 15_000;
export const PARTY_HEARTBEAT_MAX_MS = 25 * 60_000;
export const PARTY_HEARTBEAT_DEFAULT_MS = 60_000;

/** `p_` 凭证到期前提前这么久重新登记（服务端有效期 30 分钟 → 25 分钟时续）。 */
export const PARTY_TOKEN_EXPIRY_MARGIN_MS = 5 * 60_000;

/** 两次长轮询之间的间隔（服务端立刻返回时别把接口打爆）。 */
const POLL_GAP_MS = 300;
const POLL_GAP_HIDDEN_MS = 1000;
/** 房间事件长轮询返回空结果时的间隔（服务端长轮询本应挂起，这里只是兜底）。 */
const POLL_GAP_EMPTY_MS = 1000;

/** 记录「已经提示过」的邀请上限，超过就丢掉最旧的。 */
const SHOWN_INVITE_LIMIT = 300;

export type PartyClock = {
    now(): number;
    setTimeout(handler: () => void, ms: number): unknown;
    clearTimeout(handle: unknown): void;
    /** 窗口是否隐藏（隐藏时退避翻倍）。 */
    isHidden(): boolean;
};

export type PartyToastAction = {
    label: string;
    onClick: () => void;
};

export type PartyToastOptions = {
    type: 'info' | 'error' | 'success';
    title: string;
    /** 需要用户决定的通知（邀请）：不自动消失，带关闭按钮。 */
    sticky?: boolean;
    action?: PartyToastAction;
};

export type PartyNotifier = {
    toast(options: PartyToastOptions): void;
    navigate(path: string): void;
};

export type PartyControllerDeps = {
    api: PartyApi;
    store: PartyStoreApi;
    clock: PartyClock;
    notifier: PartyNotifier;
    translate: (key: string, values?: Record<string, unknown>) => string;
    getIdentity: () => PartyIdentity | null;
    hasLicense: () => boolean;
    getListenPort: () => PartyPlayerPort;
    /** 一起看的端口（动态解析注册表里的适配器；没注册时读不到状态）。 */
    getWatchPort: () => PartyPlayerPort;
    /** 对方是不是当前账号的 VRChat 好友（查好友名册）。 */
    isFriend: (userId: string) => boolean;
    /** 好友名册是否已载入（没载入时邀请既不提示也不拒绝）。 */
    isRosterReady: () => boolean;
};

/** 第 `failures` 次失败后要等多久（窗口隐藏时翻倍）。 */
export function backoffDelayMs(failures: number, hidden: boolean): number {
    const steps = Math.max(0, Math.trunc(failures) - 1);
    const base = Math.min(
        PARTY_BACKOFF_BASE_MS * 2 ** steps,
        PARTY_BACKOFF_MAX_MS
    );
    return hidden ? base * 2 : base;
}

/**
 * 距离下一次主动重新登记要等多久。
 *
 * 取「服务端给的心跳间隔」与「凭证到期前 5 分钟」里较早的那个：心跳保持在线状态，
 * 到期前主动续期保证 `p_` 凭证不会在用着用着失效。
 */
export function renewalDelayMs(
    heartbeatSeconds: unknown,
    expiresInSeconds: unknown
): number {
    const heartbeat = Number(heartbeatSeconds);
    const heartbeatMs =
        Number.isFinite(heartbeat) && heartbeat > 0
            ? Math.round(heartbeat * 1000)
            : PARTY_HEARTBEAT_DEFAULT_MS;
    const expiresIn = Number(expiresInSeconds);
    const beforeExpiryMs =
        Number.isFinite(expiresIn) && expiresIn > 0
            ? Math.round(expiresIn * 1000) - PARTY_TOKEN_EXPIRY_MARGIN_MS
            : PARTY_HEARTBEAT_MAX_MS;
    return Math.min(
        PARTY_HEARTBEAT_MAX_MS,
        Math.max(PARTY_HEARTBEAT_MIN_MS, Math.min(heartbeatMs, beforeExpiryMs))
    );
}

/** 我的 VRChat 身份：用户 ID、昵称、头像。 */
export function readPartyIdentity(): PartyIdentity | null {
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

type DelayScope = 'presence' | 'room';

type DelayEntry = {
    scope: DelayScope;
    handle: unknown;
    resolve: () => void;
};

type RoomSession = {
    /** 会话 id：每次进入房间都不同，用来判断异步回调是不是还属于当前会话。 */
    id: number;
    roomId: string;
    memberToken: string;
    /** 成员凭证失效（401）后改用重新登记拿到的 `party_token`。 */
    usePartyToken: boolean;
    /** 已经处理到的事件序号。 */
    since: number;
    /** 已经对齐过的共享状态版本号。 */
    stateRev: number;
    clientSeq: number;
};

/** 登记 / 收件箱 / 创建 / 加入这类用户级操作的令牌。 */
type PresenceToken = {
    generation: number;
    userId: string | null;
};

/** 房间内操作的令牌：用户级 + 当前会话。 */
type RoomToken = PresenceToken & {
    sessionId: number;
};

/**
 * 把长轮询返回的事件整理成可以安全执行的序列：按数值 `seq` 升序、去重，
 * 只保留严格大于 `since` 的；`seq` 无法识别的事件一律不执行。
 */
export function orderRoomEvents(raw: unknown, since: number): PartyEvent[] {
    if (!Array.isArray(raw)) {
        return [];
    }
    const bySeq = new Map<number, PartyEvent>();
    for (const entry of raw) {
        if (typeof entry !== 'object' || entry === null) {
            continue;
        }
        const seq = Number((entry as { seq?: unknown }).seq);
        if (!Number.isFinite(seq) || seq <= since) {
            continue;
        }
        if (!bySeq.has(seq)) {
            bySeq.set(seq, entry as PartyEvent);
        }
    }
    return [...bySeq.entries()]
        .sort((left, right) => left[0] - right[0])
        .map(([, event]) => event);
}

export function createPartyController(deps: PartyControllerDeps) {
    const { api, store, clock } = deps;

    let disposed = false;
    let started = false;
    let presenceGeneration = 0;
    let presenceRunning = false;
    /** 正在运行的收件箱循环实例（0 = 没有）。 */
    let inboxLoopToken = 0;
    let inboxLoopCounter = 0;
    let partyToken: string | null = null;
    let heartbeatMs = PARTY_HEARTBEAT_DEFAULT_MS;
    /** 正在进行的登记（同一代际里只发一次）。 */
    let registering: { generation: number; promise: Promise<void> } | null =
        null;
    let lastIdentityUserId: string | null = null;
    let lookupToken = 0;
    let pendingSends = 0;
    let pollFailed = false;
    let lastCalibrationAt = 0;
    let selfUserId = '';
    let session: RoomSession | null = null;
    let sessionCounter = 0;
    let sync: PartySync | null = null;
    let roomPort: PartyPlayerPort | null = null;
    let unsubscribeWatchAdapter: (() => void) | null = null;
    /** 一起看：加入房间之后是否已经把共享状态应用给了某个适配器。 */
    let watchStateApplied = false;
    /** 正在进行的创建 / 加入 / 离开操作数（>0 时按钮显示「进行中」）。 */
    let operationDepth = 0;
    let lastRateLimitToastAt = 0;
    let lastTooLargeToastAt = 0;
    let lastCloudRetryToastAt = 0;
    const shownInvites = new Map<string, number>();
    const delays = new Set<DelayEntry>();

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
        // 兑现 Promise 只是排微任务，循环本身不会重入，遍历中删除是安全的
        for (const entry of delays) {
            if (entry.scope !== scope) {
                continue;
            }
            delays.delete(entry);
            clock.clearTimeout(entry.handle);
            entry.resolve();
        }
    }

    // ───────────────────────── 小工具 ─────────────────────────

    function translate(key: string, values?: Record<string, unknown>): string {
        return deps.translate(key, values);
    }

    function notify(
        type: PartyToastOptions['type'],
        titleKey: string,
        values?: Record<string, unknown>
    ): void {
        deps.notifier.toast({ type, title: translate(titleKey, values) });
    }

    /** 限流提示：10 秒内只提示一次（退避期间不刷屏）。 */
    function notifyRateLimited(): void {
        const now = clock.now();
        if (now - lastRateLimitToastAt < 10_000) {
            return;
        }
        lastRateLimitToastAt = now;
        notify('error', 'view.party.error_rate_limited');
    }

    /** 内容过大提示：5 秒内只提示一次。 */
    function notifyTooLarge(): void {
        const now = clock.now();
        if (now - lastTooLargeToastAt < 5_000) {
            return;
        }
        lastTooLargeToastAt = now;
        notify('error', 'view.party.error_too_large');
    }

    /** 「重新登记后重试」仍然失败：10 秒内只提示一次。 */
    function notifyCloudRetry(): void {
        const now = clock.now();
        if (now - lastCloudRetryToastAt < 10_000) {
            return;
        }
        lastCloudRetryToastAt = now;
        notify('error', 'view.party.cloud_retry');
    }

    function identityUserId(): string | null {
        return deps.getIdentity()?.userId ?? null;
    }

    function presenceToken(): PresenceToken {
        return { generation: presenceGeneration, userId: identityUserId() };
    }

    function roomToken(current: RoomSession): RoomToken {
        return { ...presenceToken(), sessionId: current.id };
    }

    /** 开关还开着、没卸载、没换号、登记代际没变 —— 这个用户级操作的结果才有效。 */
    function isPresenceCurrent(token: PresenceToken): boolean {
        return (
            !disposed &&
            presenceGeneration === token.generation &&
            store.getState().enabled &&
            identityUserId() === token.userId
        );
    }

    /** 用户级仍然有效，并且操作发起时的那个房间会话还是当前会话。 */
    function isRoomCurrent(token: RoomToken): boolean {
        return isPresenceCurrent(token) && session?.id === token.sessionId;
    }

    /**
     * 登记阶段的致命错误：返回 true 表示已经处理完、不要再重试。
     * - notConfigured：没配卡密 / 没有身份；
     * - conflict：这个 VRChat 身份已绑定到另一个云端凭证，重试也没用。
     */
    function handleFatalPresenceError(error: unknown): boolean {
        const kind = partyApiErrorKind(error);
        if (kind === 'notConfigured') {
            finishPresence();
            return true;
        }
        if (kind === 'conflict') {
            presenceGeneration += 1;
            presenceRunning = false;
            inboxLoopToken = 0;
            partyToken = null;
            store.getState().setPresenceStatus('conflict');
            notify('error', 'view.party.error_conflict');
            return true;
        }
        return false;
    }

    function refreshSyncStatus(): void {
        store
            .getState()
            .setSyncStatus(
                pollFailed
                    ? 'reconnecting'
                    : pendingSends > 0
                      ? 'syncing'
                      : 'synced'
            );
    }

    function rememberInvite(inviteId: string, expiresAt: unknown): void {
        const parsed = Date.parse(String(expiresAt ?? ''));
        shownInvites.set(
            inviteId,
            Number.isFinite(parsed) ? parsed : clock.now() + 10 * 60_000
        );
        if (shownInvites.size > SHOWN_INVITE_LIMIT) {
            const oldest = shownInvites.keys().next().value;
            if (oldest !== undefined) {
                shownInvites.delete(oldest);
            }
        }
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

    function portFor(kind: PartyKind): PartyPlayerPort {
        return kind === 'listen' ? deps.getListenPort() : deps.getWatchPort();
    }

    function isHost(): boolean {
        const room = store.getState().room;
        return Boolean(room) && room?.host_user_id === selfUserId;
    }

    /** 房间请求用哪个凭证：成员凭证，失效后改用重新登记拿到的 `party_token`。 */
    function sessionCredential(current: RoomSession): string {
        return current.usePartyToken && partyToken
            ? partyToken
            : current.memberToken;
    }

    // ───────────────────────── 登记与心跳 ─────────────────────────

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

    /**
     * 登记在线（同一代际里同一时刻只发一次）。
     *
     * 始终用**原始云端凭证**（卡密 / Token）登记：服务端每次登记都会签发新的
     * `party_token` 并让旧的立即失效，用旧凭证去续期没有意义。心跳与「401 后重新
     * 登记」共用这一个入口；新代际（开关重开 / 换号）不会复用旧代际在途的登记。
     */
    async function register(token: PresenceToken): Promise<void> {
        if (registering && registering.generation === token.generation) {
            await registering.promise;
            return;
        }
        const identity = deps.getIdentity();
        if (!identity || identity.userId !== token.userId) {
            throw new PartyApiError(
                0,
                'notConfigured',
                'party identity is not available'
            );
        }
        const promise = api
            .registerPresence(
                {
                    user_id: identity.userId,
                    display_name: identity.displayName,
                    avatar_url: identity.avatarUrl,
                    consent: true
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

    /**
     * 用 `p_` 短期凭证发请求：401 时先看凭证是不是已经被别的请求换新了（是就直接用
     * 当前凭证重试），否则用原始云端凭证重新登记一次，再重试一次。重试仍然失败就提示
     * 「连接云端失败，正在重试」并把错误抛给调用方（循环会退避）。
     */
    async function withPartyCredential<T>(
        token: PresenceToken,
        run: (credential: string | null) => Promise<T>
    ): Promise<T> {
        const used = partyToken;
        try {
            return await run(used);
        } catch (error) {
            if (partyApiErrorKind(error) !== 'unauthorized' || !used) {
                throw error;
            }
            if (!isPresenceCurrent(token)) {
                throw error;
            }
            if (partyToken !== used) {
                return await run(partyToken);
            }
            let stale = false;
            try {
                await register(token);
                if (!isPresenceCurrent(token)) {
                    stale = true;
                    throw error;
                }
                return await run(partyToken);
            } catch (retryError) {
                // 重新登记或重试失败：提示后交给调用方退避（过期的操作不提示）
                if (!stale) {
                    notifyCloudRetry();
                }
                throw retryError;
            }
        }
    }

    /**
     * 房间内的请求（成员凭证）：401 时先看凭证是否已被换新，否则重新登记一次，再改用
     * 新的 `party_token` 重试一次。成员身份在服务端按 `user_id` 保留，不需要重新加入；
     * 之后这个房间就一直用 `party_token`（见 `usePartyToken`）。
     */
    async function withMemberCredential<T>(
        current: RoomSession,
        token: RoomToken,
        run: (credential: string) => Promise<T>
    ): Promise<T> {
        const used = sessionCredential(current);
        try {
            return await run(used);
        } catch (error) {
            if (partyApiErrorKind(error) !== 'unauthorized') {
                throw error;
            }
            if (!isRoomCurrent(token)) {
                throw error;
            }
            if (sessionCredential(current) !== used) {
                return await run(sessionCredential(current));
            }
            let stale = false;
            try {
                await register(token);
                if (!isRoomCurrent(token) || !partyToken) {
                    stale = true;
                    throw error;
                }
                const result = await run(partyToken);
                current.usePartyToken = true;
                return result;
            } catch (retryError) {
                if (!stale) {
                    notifyCloudRetry();
                }
                throw retryError;
            }
        }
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
        while (isPresenceCurrent(token)) {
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
                if (partyApiErrorKind(error) === 'rateLimited') {
                    notifyRateLimited();
                }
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

    /** 拆掉当前房间会话（同步）：停止同步引擎、端口订阅与房间轮询，清空界面。 */
    function teardownRoom(): void {
        flushDelays('room');
        sync?.stop();
        sync = null;
        roomPort = null;
        unsubscribeWatchAdapter?.();
        unsubscribeWatchAdapter = null;
        session = null;
        pendingSends = 0;
        pollFailed = false;
        watchStateApplied = false;
        store.setState({ room: null, chat: [], syncStatus: 'synced' });
    }

    function stopPresence(options: { offline: boolean }): void {
        presenceGeneration += 1;
        presenceRunning = false;
        inboxLoopToken = 0;
        lookupToken += 1;
        flushDelays('presence');
        // 退房 / 下线要用的凭证必须在清空之前捕获
        const token = partyToken;
        const current = session;
        const leaveCredential = current ? sessionCredential(current) : null;
        partyToken = null;
        // 先退房间再下线；退房失败也不阻塞下线
        const leaving =
            current && leaveCredential
                ? api
                      .leaveRoom(current.roomId, leaveCredential)
                      .catch(() => undefined)
                : Promise.resolve();
        if (options.offline && token) {
            void leaving.finally(() => {
                void api.presenceOffline(token).catch(() => undefined);
            });
        }
        teardownRoom();
        store.getState().resetSession();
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
            while (isPresenceCurrent(token) && partyToken) {
                try {
                    const result = await withPartyCredential(
                        token,
                        (credential) =>
                            api.getInbox(
                                { waitSeconds: PARTY_LONG_POLL_WAIT_SECONDS },
                                credential
                            )
                    );
                    if (!isPresenceCurrent(token)) {
                        return;
                    }
                    failures = 0;
                    handleInvites(
                        Array.isArray(result?.invites) ? result.invites : [],
                        token
                    );
                    await delay('presence', POLL_GAP_MS);
                } catch (error) {
                    if (!isPresenceCurrent(token)) {
                        return;
                    }
                    if (handleFatalPresenceError(error)) {
                        return;
                    }
                    failures += 1;
                    if (partyApiErrorKind(error) === 'rateLimited') {
                        notifyRateLimited();
                    }
                    await delay(
                        'presence',
                        backoffDelayMs(failures, clock.isHidden())
                    );
                }
            }
        } finally {
            // 只清理属于自己这个循环实例的运行标记：旧循环退出时不能把新循环的标记抹掉
            if (inboxLoopToken === loopToken) {
                inboxLoopToken = 0;
            }
        }
    }

    function handleInvites(invites: PartyInvite[], token: PresenceToken): void {
        const now = clock.now();
        for (const [id, expiresAt] of shownInvites) {
            if (expiresAt <= now) {
                shownInvites.delete(id);
            }
        }
        for (const invite of invites) {
            const inviteId = String(invite?.id ?? '').trim();
            if (!inviteId || shownInvites.has(inviteId)) {
                continue;
            }
            const expiresAt = Date.parse(String(invite.expires_at ?? ''));
            if (Number.isFinite(expiresAt) && expiresAt <= now) {
                continue;
            }
            if (!deps.isRosterReady()) {
                // 好友名册还没载入：先不处理，等下一轮再判断（避免把好友的邀请误拒）
                continue;
            }
            if (!deps.isFriend(String(invite.from_user_id ?? ''))) {
                // 非好友发来的邀请：直接忽略并拒绝，不弹提示
                rememberInvite(inviteId, invite.expires_at);
                void withPartyCredential(token, (credential) =>
                    api.declineInvite(inviteId, credential)
                ).catch(() => undefined);
                continue;
            }
            if (session) {
                // 已经在房间里：先不提示，离开房间后如果邀请还没过期再提示
                continue;
            }
            rememberInvite(inviteId, invite.expires_at);
            showInviteToast(invite);
        }
    }

    function showInviteToast(invite: PartyInvite): void {
        deps.notifier.toast({
            type: 'info',
            title: translate(
                invite.kind === 'watch'
                    ? 'view.party.invite_toast_watch'
                    : 'view.party.invite_toast_listen',
                {
                    name: invite.from_display_name || invite.from_user_id || '',
                    title: invite.title || ''
                }
            ),
            sticky: true,
            action: {
                label: translate('view.party.join_action'),
                onClick: () => {
                    void acceptInvite(invite.id);
                }
            }
        });
    }

    // ───────────────────────── 在线好友 ─────────────────────────

    async function refreshOnlineFriends(friendIds: string[]): Promise<void> {
        if (disposed || !store.getState().enabled || !partyToken) {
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
                api.lookupPresenceBatched(friendIds, credential)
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
            // 查询失败：单独的错误状态（面板提示并提供重试），不要显示成「没有好友」
            store.getState().setOnlineFriendsLoading(false);
            store.getState().setOnlineFriendsError(true);
        }
    }

    // ───────────────────────── 房间 ─────────────────────────

    /** 发一条房间事件（带递增的 client_seq；同步状态显示「同步中」）。 */
    function postRoomEvent(
        current: RoomSession,
        token: RoomToken,
        type: string,
        payload: unknown
    ): Promise<unknown> {
        current.clientSeq += 1;
        pendingSends += 1;
        refreshSyncStatus();
        return withMemberCredential(current, token, (credential) =>
            api.postEvent(
                current.roomId,
                { type, payload, client_seq: current.clientSeq },
                credential
            )
        ).finally(() => {
            pendingSends = Math.max(0, pendingSends - 1);
            refreshSyncStatus();
        });
    }

    /** 房间请求失败后的统一处理（调用方已经确认会话仍然有效）。 */
    function handleRoomRequestError(error: unknown): void {
        const kind = partyApiErrorKind(error);
        if (kind === 'gone' || kind === 'notFound') {
            handleRoomGone();
        } else if (kind === 'forbidden') {
            handleRoomLost();
        } else if (kind === 'payloadTooLarge') {
            notifyTooLarge();
        } else if (kind === 'rateLimited') {
            notifyRateLimited();
        }
    }

    function sendEvent(type: string, payload: unknown): void {
        const current = session;
        if (!current) {
            return;
        }
        const token = roomToken(current);
        void postRoomEvent(current, token, type, payload).catch(
            (error: unknown) => {
                // 旧房间的异步错误不能操作新房间
                if (!isRoomCurrent(token)) {
                    return;
                }
                handleRoomRequestError(error);
            }
        );
    }

    function pushSharedState(
        state: PartySharedState | null,
        done: (ok: boolean) => void
    ): void {
        const current = session;
        if (!current) {
            done(false);
            return;
        }
        const token = roomToken(current);
        void withMemberCredential(current, token, (credential) =>
            api.setRoomState(current.roomId, state, credential)
        )
            .then((result) => {
                if (!isRoomCurrent(token)) {
                    done(false);
                    return;
                }
                const room = store.getState().room;
                const stateRev = Number(result?.state_rev);
                if (room && Number.isFinite(stateRev)) {
                    store.getState().setRoom({ ...room, state_rev: stateRev });
                }
                done(true);
            })
            .catch((error: unknown) => {
                if (!isRoomCurrent(token)) {
                    done(false);
                    return;
                }
                handleRoomRequestError(error);
                done(false);
            });
    }

    function handleEvent(event: PartyEvent): void {
        const actions = sync?.handleEvent(event) ?? [];
        const room = store.getState().room;
        for (const action of actions) {
            const displayName = memberDisplayName(room, event.from_user_id);
            if (action.type === 'chat') {
                appendChat({
                    kind: 'text',
                    userId: event.from_user_id,
                    displayName,
                    text: action.text,
                    reaction: null,
                    self: false
                });
            } else if (action.type === 'reaction') {
                appendChat({
                    kind: 'reaction',
                    userId: event.from_user_id,
                    displayName,
                    text: '',
                    reaction: action.kind,
                    self: false
                });
            }
        }
    }

    function maybeCalibrate(): void {
        const now = clock.now();
        if (now - lastCalibrationAt < DRIFT_CALIBRATION_INTERVAL_MS) {
            return;
        }
        lastCalibrationAt = now;
        sync?.calibrate();
    }

    async function roomLoop(token: RoomToken, roomId: string): Promise<void> {
        let failures = 0;
        while (isRoomCurrent(token)) {
            maybeCalibrate();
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
                            roomId,
                            {
                                since: current.since,
                                waitSeconds: PARTY_LONG_POLL_WAIT_SECONDS
                            },
                            credential
                        )
                );
                if (!isRoomCurrent(token)) {
                    return;
                }
                failures = 0;
                pollFailed = false;
                applyRoomSummary(result.room);
                const events = orderRoomEvents(result?.events, current.since);
                // 共享状态以同一次响应的 `room.state` 为准（`state` 事件只带版本号）
                const stateRev = Number(result.room?.state_rev) || 0;
                if (stateRev > current.stateRev) {
                    current.stateRev = stateRev;
                    sync?.handleSharedState(
                        stateRev,
                        result.room?.state ?? null,
                        events.length > 0 ? events[events.length - 1]?.at : null
                    );
                }
                for (const event of events) {
                    current.since = event.seq;
                    handleEvent(event);
                    if (!isRoomCurrent(token)) {
                        return;
                    }
                }
                refreshSyncStatus();
                // 服务端长轮询本应挂起到有新事件；万一立刻返回空结果也要留间隔，
                // 否则会变成不间断的空转。
                await delay(
                    'room',
                    events.length === 0
                        ? POLL_GAP_EMPTY_MS
                        : clock.isHidden()
                          ? POLL_GAP_HIDDEN_MS
                          : POLL_GAP_MS
                );
            } catch (error) {
                if (!isRoomCurrent(token)) {
                    return;
                }
                const kind = partyApiErrorKind(error);
                if (kind === 'gone' || kind === 'notFound') {
                    handleRoomGone();
                    return;
                }
                if (kind === 'forbidden') {
                    handleRoomLost();
                    return;
                }
                // 401（凭证失效）已经在 withMemberCredential 里重新登记并重试过一次；
                // 仍然失败就退避重连，不退出房间
                failures += 1;
                pollFailed = true;
                refreshSyncStatus();
                await delay('room', backoffDelayMs(failures, clock.isHidden()));
            }
        }
    }

    /** 房间摘要变了（成员进出 / 房主换人）时更新界面。 */
    function applyRoomSummary(next: PartyRoom | null | undefined): void {
        if (!next || !session || next.id !== session.roomId) {
            return;
        }
        const previous = store.getState().room;
        store.getState().setRoom(next);
        if (previous && previous.host_user_id !== next.host_user_id) {
            sync?.notifyHostChanged();
        }
        if (
            previous &&
            next.members.length > previous.members.length &&
            isHost()
        ) {
            // 有新成员进来：立刻推一次最新的共享状态，让对方对齐进度
            sync?.forcePush();
        }
    }

    /** 一起看：适配器注册 / 更换时（端口已经重新绑定）决定怎么处理。 */
    function handleWatchAdapterChange(): void {
        const room = store.getState().room;
        if (!session || !sync || !roomPort || room?.kind !== 'watch') {
            return;
        }
        const state = normalizeSharedState('watch', room.state);
        if (!watchStateApplied) {
            // 加入房间时没有适配器：第一个适配器出现后立刻应用共享状态
            watchStateApplied = true;
            sync.applySharedState(state, null, { force: true });
            return;
        }
        if (!state || !isWatchSharedState(state)) {
            return;
        }
        const snapshot = roomPort.getSnapshot();
        if (snapshot && !sameWatchMedia(snapshot, state)) {
            // 用户自己打开了房间之外的视频：作为「换视频」广播出去
            sync.announceCurrentMedia();
            return;
        }
        // 同一个视频重新挂载（远端换视频之后）：对齐进度与播放状态
        sync.applySharedState(state, null);
    }

    function enterRoom(
        room: PartyRoom,
        memberToken: string,
        options: { applyState: boolean }
    ): void {
        selfUserId = identityUserId() ?? '';
        const current: RoomSession = {
            id: (sessionCounter += 1),
            roomId: room.id,
            memberToken,
            usePartyToken: false,
            since: Number(room.event_seq) || 0,
            stateRev: Number(room.state_rev) || 0,
            clientSeq: 0
        };
        session = current;
        pendingSends = 0;
        pollFailed = false;
        lastCalibrationAt = clock.now();
        watchStateApplied = false;
        store.setState({
            room,
            chat: [],
            syncStatus: 'synced',
            panelOpen: true
        });
        const port = portFor(room.kind);
        roomPort = port;
        sync = createPartySync({
            kind: room.kind,
            selfUserId,
            port,
            sendEvent,
            pushSharedState,
            isHost,
            clock,
            getSharedState: () => store.getState().room?.state ?? null
        });
        sync.start();
        if (room.kind === 'watch') {
            // 端口在 sync.start() 里先订阅了注册表，这里后订阅：新适配器出现时
            // 端口已经完成重新绑定
            unsubscribeWatchAdapter = subscribeWatchPlayerAdapter(() => {
                handleWatchAdapterChange();
            });
            watchStateApplied = port.getSnapshot() !== null;
        }
        if (options.applyState && room.state) {
            // 加入房间：强制完整应用共享队列
            sync.applySharedState(room.state, null, { force: true });
        }
        const token = roomToken(current);
        void roomLoop(token, room.id);
    }

    async function leaveRoomInternal(): Promise<void> {
        const current = session;
        const credential = current ? sessionCredential(current) : null;
        teardownRoom();
        if (!current || !credential) {
            return;
        }
        try {
            await api.leaveRoom(current.roomId, credential);
        } catch {
            // 房间可能已经解散 / 本来就不在里面
        }
    }

    function handleRoomGone(): void {
        void leaveRoomInternal();
        notify('error', 'view.party.room_gone');
    }

    function handleRoomLost(): void {
        void leaveRoomInternal();
        notify('error', 'view.party.room_lost');
    }

    async function createRoom(kind: PartyKind): Promise<void> {
        if (disposed || !store.getState().enabled || session) {
            return;
        }
        const state = sharedStateFromPort(portFor(kind));
        if (kind === 'watch' && !state) {
            notify('error', 'view.party.watch_adapter_missing');
            return;
        }
        const token = presenceToken();
        beginOperation('creating');
        try {
            const identity = deps.getIdentity();
            const title = translate(
                kind === 'watch'
                    ? 'view.party.default_room_title_watch'
                    : 'view.party.default_room_title_listen',
                { name: identity?.displayName ?? '' }
            );
            const result = await withPartyCredential(token, (credential) =>
                api.createRoom(
                    {
                        kind,
                        title,
                        ...(state ? { state: fitSharedState(state) } : {})
                    },
                    credential
                )
            );
            if (!isPresenceCurrent(token) || session) {
                // 响应到达时开关已关 / 已换号 / 期间已经进了别的房间：不进房间。
                // 服务端可能已经建好，用返回的成员凭证补发一次退房，避免留下孤儿成员。
                void api
                    .leaveRoom(result.room.id, result.member_token)
                    .catch(() => undefined);
                return;
            }
            enterRoom(result.room, result.member_token, { applyState: false });
        } catch (error) {
            if (!isPresenceCurrent(token)) {
                return;
            }
            const errorKind = partyApiErrorKind(error);
            if (errorKind === 'payloadTooLarge') {
                notify('error', 'view.party.error_too_large');
            } else if (errorKind === 'rateLimited') {
                notifyRateLimited();
            } else {
                notify('error', 'view.party.create_failed');
            }
        } finally {
            endOperation();
        }
    }

    async function invite(userId: string): Promise<void> {
        const current = session;
        if (!current || disposed) {
            return;
        }
        const token = roomToken(current);
        store.getState().setInvitingUserId(userId);
        try {
            await withMemberCredential(current, token, (credential) =>
                api.invite(current.roomId, userId, credential)
            );
            if (!isRoomCurrent(token)) {
                return;
            }
            notify('success', 'view.party.invite_sent');
        } catch (error) {
            if (!isRoomCurrent(token)) {
                return;
            }
            const errorKind = partyApiErrorKind(error);
            if (errorKind === 'notFound') {
                notify('error', 'view.party.invite_failed_offline');
            } else if (errorKind === 'rateLimited') {
                notify('error', 'view.party.invite_failed_rate_limited');
            } else if (errorKind === 'gone') {
                handleRoomGone();
            } else {
                notify('error', 'view.party.invite_failed');
            }
        } finally {
            if (session?.id === current.id) {
                store.getState().setInvitingUserId(null);
            }
        }
    }

    async function acceptInvite(inviteId: string): Promise<void> {
        if (disposed || !store.getState().enabled) {
            return;
        }
        const token = presenceToken();
        if (session) {
            await leaveRoomInternal();
        }
        beginOperation('joining');
        try {
            const result = await withPartyCredential(token, (credential) =>
                api.acceptInvite(inviteId, credential)
            );
            if (!isPresenceCurrent(token) || session) {
                // 开关已关 / 已换号 / 另一个邀请先进了房间：不覆盖，服务端那边补退房
                void api
                    .leaveRoom(result.room.id, result.member_token)
                    .catch(() => undefined);
                return;
            }
            rememberInvite(inviteId, null);
            enterRoom(result.room, result.member_token, { applyState: true });
            deps.notifier.navigate(
                result.room.kind === 'listen' ? '/netease-music' : '/mini-bili'
            );
            notify(
                'success',
                result.room.state
                    ? 'view.party.joined_synced'
                    : 'view.party.joined_no_state'
            );
        } catch (error) {
            if (!isPresenceCurrent(token)) {
                return;
            }
            const errorKind = partyApiErrorKind(error);
            if (errorKind === 'gone' || errorKind === 'notFound') {
                notify('error', 'view.party.invite_expired');
            } else if (errorKind === 'rateLimited') {
                notifyRateLimited();
            } else {
                notify('error', 'view.party.join_failed');
            }
        } finally {
            endOperation();
        }
    }

    async function leaveRoom(): Promise<void> {
        if (!session) {
            return;
        }
        beginOperation('leaving');
        try {
            await leaveRoomInternal();
            if (!disposed) {
                notify('info', 'view.party.left_room');
            }
        } finally {
            endOperation();
        }
    }

    // ───────────────────────── 聊天与表情 ─────────────────────────

    function appendChat(
        entry: Omit<PartyChatEntry, 'id' | 'at' | 'status'>
    ): string {
        const id = `${clock.now()}-${Math.random().toString(36).slice(2, 8)}`;
        store.getState().appendChat({
            ...entry,
            id,
            at: clock.now(),
            status: 'sent'
        });
        return id;
    }

    /** 追加一条自己发的聊天 / 表情（先标成「发送中」，结果回来再改）。 */
    function appendLocalChat(
        kind: 'text' | 'reaction',
        text: string,
        reaction: PartyReactionKind | null
    ): string {
        const id = `${clock.now()}-${Math.random().toString(36).slice(2, 8)}`;
        store.getState().appendChat({
            id,
            kind,
            userId: selfUserId,
            displayName: memberDisplayName(store.getState().room, selfUserId),
            text,
            reaction,
            at: clock.now(),
            self: true,
            status: 'pending'
        });
        return id;
    }

    function deliverChat(
        entryId: string,
        type: 'chat' | 'reaction',
        text: string,
        reaction: PartyReactionKind | null
    ): void {
        const current = session;
        if (!current) {
            store.getState().updateChat(entryId, { status: 'failed' });
            return;
        }
        const token = roomToken(current);
        const payload = type === 'chat' ? { text } : { kind: reaction };
        void postRoomEvent(current, token, type, payload)
            .then(() => {
                if (isRoomCurrent(token)) {
                    store.getState().updateChat(entryId, { status: 'sent' });
                }
            })
            .catch((error: unknown) => {
                if (!isRoomCurrent(token)) {
                    return;
                }
                // 发送失败：标成「未送达」，界面提供重试，不显示成正常消息
                store.getState().updateChat(entryId, { status: 'failed' });
                handleRoomRequestError(error);
            });
    }

    function sendChat(text: string): void {
        const trimmed = String(text ?? '')
            .trim()
            .slice(0, 500);
        if (!trimmed || !session) {
            return;
        }
        const entryId = appendLocalChat('text', trimmed, null);
        deliverChat(entryId, 'chat', trimmed, null);
    }

    function sendReaction(kind: PartyReactionKind): void {
        if (!session) {
            return;
        }
        const entryId = appendLocalChat('reaction', '', kind);
        deliverChat(entryId, 'reaction', '', kind);
    }

    function retryChat(entryId: string): void {
        const entry = store
            .getState()
            .chat.find((item) => item.id === entryId && item.self);
        if (!entry || entry.status !== 'failed' || !session) {
            return;
        }
        store.getState().updateChat(entryId, { status: 'pending' });
        deliverChat(
            entryId,
            entry.kind === 'text' ? 'chat' : 'reaction',
            entry.text,
            entry.reaction
        );
    }

    function pushQueueToRoom(): void {
        if (!session || !sync) {
            return;
        }
        const current = session;
        const token = roomToken(current);
        const pushed = sync.pushNow((ok) => {
            if (!isRoomCurrent(token)) {
                return;
            }
            notify(
                ok ? 'success' : 'error',
                ok
                    ? 'view.party.sync_queue_done'
                    : 'view.party.sync_queue_failed'
            );
        });
        if (!pushed && !sync.currentSharedState()) {
            notify('error', 'view.party.sync_queue_empty');
        }
    }

    // ───────────────────────── 对外接口 ─────────────────────────

    return {
        /** 应用启动时调用（可重复调用）。开关是开的就登记在线。 */
        init() {
            disposed = false;
            if (!started) {
                started = true;
                lastIdentityUserId = identityUserId();
            }
            if (store.getState().enabled) {
                startPresence();
            }
        },
        /** 应用卸载时调用：停止全部轮询并下线。 */
        dispose() {
            disposed = true;
            stopPresence({ offline: true });
            shownInvites.clear();
        },
        /** 「允许好友找到我」开关。 */
        setEnabled(enabled: boolean) {
            store.getState().setEnabled(enabled);
            if (enabled) {
                startPresence();
            } else {
                stopPresence({ offline: true });
            }
        },
        /** 账号切换 / 登出：下线、清空房间与邀请、用新身份重新登记。 */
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
        /** 云端 Token / 卡密配置变了：没配就不登记，配了才补登记。 */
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
        refreshOnlineFriends,
        createRoom,
        invite,
        acceptInvite,
        leaveRoom,
        sendChat,
        sendReaction,
        retryChat,
        pushQueueToRoom
    };
}

export type PartyController = ReturnType<typeof createPartyController>;

// ───────────────────────── 应用里的单例 ─────────────────────────

let navigateHandler: ((path: string) => void) | null = null;

const defaultClock: PartyClock = {
    now: () => Date.now(),
    setTimeout: (handler, ms) => setTimeout(handler, ms),
    clearTimeout: (handle) =>
        clearTimeout(handle as ReturnType<typeof setTimeout>),
    isHidden: () => typeof document !== 'undefined' && document.hidden === true
};

const defaultNotifier: PartyNotifier = {
    toast(options) {
        toast.add({
            type: options.type,
            title: options.title,
            ...(options.sticky
                ? { timeout: 0, data: { closeButton: true } }
                : {}),
            ...(options.action
                ? {
                      actionProps: {
                          children: options.action.label,
                          onClick: options.action.onClick
                      }
                  }
                : {})
        });
    },
    navigate(path) {
        navigateHandler?.(path);
    }
};

export const partyController = createPartyController({
    api: partyApi,
    store: usePartyStore,
    clock: defaultClock,
    notifier: defaultNotifier,
    translate: (key, values) => String(i18n.t(key, values)),
    getIdentity: readPartyIdentity,
    hasLicense: hasPartyLicense,
    getListenPort: () => createListenPlayerPort(),
    getWatchPort: () => createWatchPlayerPort(),
    isFriend: (userId) =>
        Boolean(useFriendRosterStore.getState().friendsById[userId]),
    isRosterReady: () => {
        const roster = useFriendRosterStore.getState();
        const userId = useRuntimeStore.getState().auth.currentUserId;
        return (
            Boolean(userId) &&
            roster.currentUserId === userId &&
            roster.loadStatus === 'ready'
        );
    }
});

/** 宿主把路由跳转交给控制器（收到邀请点「加入」时跳到对应页面）。 */
export function setPartyNavigate(
    navigate: ((path: string) => void) | null
): void {
    navigateHandler = navigate;
}
