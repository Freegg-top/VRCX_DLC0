// DLCX 客户端众包实时名单上报 (移植自旧版 services/dlcxIngest.js)。
//
// 数据来源: 新版把「当前实例快照」维护在 runtimeStore.gameState (游戏日志投影
// currentLocation + currentLocationPlayers), 登录态在 sessionStore, 自身身份在
// runtimeStore.auth —— 全部在前端, 无需新增后端命令。
//
// 网络: 走 appWebExecuteExternal (Rust 侧代理出网, 仅 https + Bearer)。dlcxApiService
// 的 request() 把非 200 视为错误, 而上报的成功码是 202, 因此这里自带 raw execute 路径,
// 自己按 202 / 401 / 403 / 其它分别处理, 且不回写全局 license 状态。
//
// 纪律: 开关关闭 / 未登录 / 未配 license 时不发任何请求; 只报公开实例; 世界发现只报
// 严格 wrld_UUID; 任何失败都静默降级 (只落 dlcxIngestStore 状态), 不影响主流程。

import { commands } from '@/platform/tauri/bindings';
import {
    useDLCXIngestStore,
    type DLCXIngestChannel,
    type DLCXIngestChannelState,
    type DLCXIngestStatus
} from '@/state/dlcxIngestStore';
import { DLCX_API_BASE, useDLCXSettingsStore } from '@/state/dlcxSettingsStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSessionStore } from '@/state/sessionStore';

export const INGEST_POLL_INTERVAL_MS = 60 * 1000;
export const INGEST_HEARTBEAT_MS = 5 * 60 * 1000;
export const INGEST_RETRY_BASE_MS = 30 * 1000;
export const INGEST_RETRY_MAX_MS = 120 * 1000;
/** 上报协议里的客户端标识 (与旧版保持一致, 服务端据此区分来源)。 */
export const INGEST_CLIENT_VERSION = 'vrcx-dlc/2026.11.24';

const USR_ID_REGEX = /^usr_[a-z0-9-]+$/i;
const WORLD_ID_REGEX =
    /^wrld_[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const INSTANCE_LOCATION_REGEX = /^wrld_[^:]+:.+$/i;
const PRIVATE_LOCATION_MARKERS = ['~private', '~friends', '~hidden'] as const;

/**
 * 仅允许 VRChat 实例 location, 并在客户端预过滤所有私密实例标记。
 */
export function isPublicInstanceLocation(location: unknown): boolean {
    const value = String(location || '').trim();
    if (!INSTANCE_LOCATION_REGEX.test(value)) {
        return false;
    }
    const lower = value.toLowerCase();
    return !PRIVATE_LOCATION_MARKERS.some((marker) => lower.includes(marker));
}

/**
 * 匿名世界发现只保留 location 冒号前且严格符合 wrld_UUID 的世界 ID。
 * 实例类型、实例 ID、region、用户 ID 等后缀绝不会进入 payload。
 */
export function buildWorldDiscoveryPayload(
    location: unknown
): { worlds: string[] } | null {
    const worldId = String(location || '')
        .split(':', 1)[0]
        .trim();
    return WORLD_ID_REGEX.test(worldId) ? { worlds: [worldId] } : null;
}

function validUserId(userId: unknown): string {
    const value = String(userId || '').trim();
    return USR_ID_REGEX.test(value) ? value : '';
}

export type IngestSnapshotUser = { name: string; id?: string };

export type IngestSnapshot = {
    location: string;
    users: IngestSnapshotUser[];
};

/** 房内玩家条目 (兼容 runtimeStore 的 CurrentInstanceRosterPlayer)。 */
export type IngestSnapshotPlayer = {
    userId?: unknown;
    id?: unknown;
    displayName?: unknown;
};

export type IngestSelfIdentity = {
    id?: unknown;
    displayName?: unknown;
};

export type IngestSnapshotInput = {
    location: unknown;
    players: readonly IngestSnapshotPlayer[] | null | undefined;
    self: IngestSelfIdentity | null | undefined;
};

/**
 * 由「当前实例快照」生成上报名单。roster 只取房内玩家条目, 登录账号不在名单时不会被
 * 补入; 自己的条目用当前用户校正名字与 ID (条目缺 ID 且名字匹配时同样校正)。
 * 显示名是去重键。
 */
export function buildSnapshot(
    input: IngestSnapshotInput
): IngestSnapshot | null {
    try {
        const selfName = String(input?.self?.displayName || '').trim();
        const selfId = validUserId(input?.self?.id);
        const users: IngestSnapshotUser[] = [];
        const names = new Set<string>();
        for (const player of input?.players || []) {
            let name = String(player?.displayName || '').trim();
            // playerList 的键在旧版是 map key, 新版落在条目的 id 上 (可能是
            // display:名字 形式的占位键, 因此必须过一遍 usr_ 校验)。
            let id = validUserId(player?.userId || player?.id);
            if (
                selfId &&
                (id === selfId || (!id && selfName && name === selfName))
            ) {
                id = selfId;
                name = selfName || name;
            }
            if (!name || names.has(name)) {
                continue;
            }
            users.push(id ? { name, id } : { name });
            names.add(name);
        }
        return {
            location: String(input?.location || '').trim(),
            users
        };
    } catch {
        return null;
    }
}

export type IngestPayloadUser = { name: string; id: string } | string;

export type IngestPayload = {
    reporter: string;
    location: string;
    n_users: number;
    users: IngestPayloadUser[];
    client_ts: number;
    client: string;
};

/**
 * 构建契约 payload。reporter 固定为 VRCX 登录账号 (允许不在 roster 内, 服务端兜底);
 * roster 仅来自快照, 同名项合并, 无有效 usr_ ID 时仅报名字。
 */
export function buildIngestPayload({
    location,
    users: snapshotUsers,
    self,
    clientTs = Date.now()
}: {
    location: string;
    users: readonly IngestSnapshotUser[];
    self: IngestSelfIdentity | null | undefined;
    clientTs?: number;
}): IngestPayload | null {
    const reporter = validUserId(self?.id);
    if (!reporter || !location) {
        return null;
    }

    const users: IngestPayloadUser[] = [];
    const names = new Set<string>();
    for (const entry of snapshotUsers) {
        const name = String(entry?.name || '').trim();
        if (!name || names.has(name)) {
            continue;
        }
        const id = validUserId(entry?.id);
        users.push(id ? { name, id } : name);
        names.add(name);
    }
    return {
        reporter,
        location,
        n_users: users.length,
        users,
        client_ts: clientTs,
        client: INGEST_CLIENT_VERSION
    };
}

/**
 * 快照对比键: location + 按 id/name 排序的名单, 与名单顺序无关。
 */
export function getSnapshotKey(snapshot: IngestSnapshot): string {
    const users = snapshot.users.map((entry) => [
        validUserId(entry.id),
        entry.name
    ]);
    users.sort((left, right) => {
        const idOrder = left[0].localeCompare(right[0]);
        return idOrder || left[1].localeCompare(right[1]);
    });
    return JSON.stringify([snapshot.location, users]);
}

/**
 * 网络失败退避: 30s → 60s → 120s 封顶, 附加最多 20% 随机抖动。
 *
 * @param attempt 已连续失败次数 (从 1 开始)
 */
export function getIngestRetryDelay(
    attempt: number,
    random: number = Math.random()
): number {
    const exponent = Math.max(0, Math.min(2, attempt - 1));
    const base = Math.min(
        INGEST_RETRY_MAX_MS,
        INGEST_RETRY_BASE_MS * 2 ** exponent
    );
    return base + Math.floor(base * 0.2 * Math.max(0, Math.min(1, random)));
}

/**
 * raw execute: 直接调 appWebExecuteExternal 并返回 HTTP 状态码。
 * 命令 reject (网络失败 / 非 https / 非法 base) 交给调用方按网络错误处理。
 */
async function executeIngestRequest(
    path: string,
    payload: unknown
): Promise<number> {
    const settings = useDLCXSettingsStore.getState();
    const license = String(settings.licenseKey || '').trim();
    const apiBase = (
        String(settings.apiBase || '').trim() || DLCX_API_BASE
    ).replace(/\/+$/, '');
    const response = await commands.appWebExecuteExternal({
        url: `${apiBase}${path}`,
        method: 'POST',
        headers: {
            Authorization: `Bearer ${license}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
    });
    return Number(response?.status) || 0;
}

// ---------------------------------------------------------------------------
// 状态机 (模块级单例, 与旧版一致; 测试用 resetDLCXIngestForTests 隔离)
// ---------------------------------------------------------------------------

let trackedLocation = '';
let lastSuccessfulSnapshotKey = '';
let lastSuccessfulReportAt = 0;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryAttempt = 0;
let activeRequestId = 0;
let nextRequestId = 0;
let queuedReport = false;
let queuedImmediateReport = false;
let queuedForcedReport = false;
let initialized = false;
let settingsReady = false;
let authStopped = false;
let authWarningShown = false;
let unsubscribers: Array<() => void> = [];

let discoveryTrackedLocation = '';
let lastSuccessfulWorldId = '';
let lastSuccessfulDiscoveryAt = 0;
let discoveryPollTimer: ReturnType<typeof setInterval> | null = null;
let activeDiscoveryRequestId = 0;
let nextDiscoveryRequestId = 0;
let queuedDiscoveryReport = false;
let queuedImmediateDiscoveryReport = false;
let queuedForcedDiscoveryReport = false;
let discoveryAuthStopped = false;

function setChannelState(
    channel: DLCXIngestChannel,
    patch: Partial<DLCXIngestChannelState>
): void {
    useDLCXIngestStore.getState().setChannel(channel, patch);
}

function isLoggedIn(): boolean {
    return Boolean(useSessionStore.getState().isLoggedIn);
}

function channelEnabled(channel: DLCXIngestChannel): boolean {
    const settings = useDLCXSettingsStore.getState();
    return Boolean(
        channel === 'ingest'
            ? settings.ingestEnabled
            : settings.discoveryEnabled
    );
}

function hasLicenseKey(): boolean {
    return Boolean(
        String(useDLCXSettingsStore.getState().licenseKey || '').trim()
    );
}

/** 静止态: 没有在飞请求也没有待定重试时展示的状态。 */
function restingStatus(channel: DLCXIngestChannel): DLCXIngestStatus {
    if (!channelEnabled(channel)) {
        return 'off';
    }
    if (!hasLicenseKey()) {
        return 'notConfigured';
    }
    if (channel === 'ingest' ? authStopped : discoveryAuthStopped) {
        return 'rejected';
    }
    return 'idle';
}

function applyRestingStatus(channel: DLCXIngestChannel): void {
    setChannelState(channel, { status: restingStatus(channel) });
}

/** 清空通道状态并回落到静止态 (开关关闭 / 登出 / 初始化)。 */
function resetChannelState(channel: DLCXIngestChannel): void {
    useDLCXIngestStore.getState().resetChannel(channel);
    applyRestingStatus(channel);
}

function clearRetry() {
    if (retryTimer !== null) {
        clearTimeout(retryTimer);
        retryTimer = null;
    }
}

function stopPolling() {
    if (pollTimer !== null) {
        clearInterval(pollTimer);
        pollTimer = null;
    }
}

/**
 * 登出或关闭开关时撤销比较状态、定时器及在飞请求的结果处理。
 */
function clearIngestState() {
    trackedLocation = '';
    lastSuccessfulSnapshotKey = '';
    lastSuccessfulReportAt = 0;
    clearRetry();
    stopPolling();
    retryAttempt = 0;
    activeRequestId = 0;
    queuedReport = false;
    queuedImmediateReport = false;
    queuedForcedReport = false;
}

function stopDiscoveryPolling() {
    if (discoveryPollTimer !== null) {
        clearInterval(discoveryPollTimer);
        discoveryPollTimer = null;
    }
}

/**
 * 世界发现使用独立清理状态; 关闭开关/登出后在飞响应不能再更新状态或触发后续请求。
 */
function clearDiscoveryState() {
    discoveryTrackedLocation = '';
    lastSuccessfulWorldId = '';
    lastSuccessfulDiscoveryAt = 0;
    stopDiscoveryPolling();
    activeDiscoveryRequestId = 0;
    queuedDiscoveryReport = false;
    queuedImmediateDiscoveryReport = false;
    queuedForcedDiscoveryReport = false;
}

function canReport(): boolean {
    try {
        const settings = useDLCXSettingsStore.getState();
        return Boolean(
            settingsReady &&
            initialized &&
            isLoggedIn() &&
            settings.ingestEnabled &&
            String(settings.licenseKey || '').trim() &&
            !authStopped
        );
    } catch {
        return false;
    }
}

function canDiscoverWorlds(): boolean {
    try {
        const settings = useDLCXSettingsStore.getState();
        return Boolean(
            settingsReady &&
            initialized &&
            isLoggedIn() &&
            settings.discoveryEnabled &&
            String(settings.licenseKey || '').trim() &&
            !discoveryAuthStopped
        );
    } catch {
        return false;
    }
}

/** 读取前端维护的当前实例快照 (游戏日志投影 → runtimeStore.gameState)。 */
function readSnapshotSource(): IngestSnapshotInput {
    const { auth, gameState } = useRuntimeStore.getState();
    return {
        location: gameState.currentLocation,
        players: gameState.currentLocationPlayers,
        self: {
            id: auth.currentUserId,
            displayName: auth.currentUserDisplayName
        }
    };
}

function buildCurrentReport(): {
    payload: IngestPayload;
    snapshotKey: string;
} | null {
    try {
        const source = readSnapshotSource();
        const snapshot = buildSnapshot(source);
        if (
            !snapshot ||
            !isPublicInstanceLocation(snapshot.location) ||
            !snapshot.users.length
        ) {
            return null;
        }
        const payload = buildIngestPayload({
            location: snapshot.location,
            users: snapshot.users,
            self: source.self
        });
        return payload
            ? { payload, snapshotKey: getSnapshotKey(snapshot) }
            : null;
    } catch {
        return null;
    }
}

function scheduleBackoff() {
    clearRetry();
    if (!canReport()) {
        applyRestingStatus('ingest');
        return;
    }
    retryAttempt += 1;
    const delay = getIngestRetryDelay(retryAttempt);
    setChannelState('ingest', {
        status: 'retrying',
        retryAttempt,
        nextRetryAt: Date.now() + delay
    });
    retryTimer = setTimeout(() => {
        retryTimer = null;
        void requestReport(false, false).catch((error) => {
            console.debug('[dlcx] retry report failed:', error);
        });
    }, delay);
}

/**
 * 发送当前快照。轮询仅在快照较上次成功上报变化或心跳到期时发送;
 * immediate 用于换房/显式开启, 可绕过退避并强制发送。
 */
async function requestReport(
    immediate: boolean,
    force: boolean
): Promise<void> {
    if (!canReport()) {
        applyRestingStatus('ingest');
        return;
    }
    if (activeRequestId) {
        queuedReport = true;
        queuedImmediateReport ||= immediate;
        queuedForcedReport ||= force || immediate;
        return;
    }
    if (retryTimer !== null && !immediate) {
        return;
    }
    if (immediate) {
        clearRetry();
    }

    const report = buildCurrentReport();
    if (!report) {
        applyRestingStatus('ingest');
        return;
    }
    const heartbeatDue =
        Date.now() - lastSuccessfulReportAt >= INGEST_HEARTBEAT_MS;
    if (
        !immediate &&
        !force &&
        !heartbeatDue &&
        report.snapshotKey === lastSuccessfulSnapshotKey
    ) {
        applyRestingStatus('ingest');
        return;
    }

    const requestId = ++nextRequestId;
    activeRequestId = requestId;
    let flushQueued = false;
    setChannelState('ingest', {
        status: 'sending',
        lastAttemptAt: Date.now()
    });

    try {
        const status = await executeIngestRequest(
            '/v1/ingest/instance',
            report.payload
        );
        if (activeRequestId !== requestId) {
            // 请求已作废 (开关关闭 / 登出 / 换凭证): 不再写状态, 除非没有新请求接管。
            if (!activeRequestId && retryTimer === null) {
                applyRestingStatus('ingest');
            }
            return;
        }
        if (status === 202) {
            retryAttempt = 0;
            lastSuccessfulSnapshotKey = report.snapshotKey;
            lastSuccessfulReportAt = Date.now();
            authStopped = false;
            authWarningShown = false;
            flushQueued = true;
            setChannelState('ingest', {
                status: 'ok',
                lastStatus: 202,
                lastSuccessAt: lastSuccessfulReportAt,
                retryAttempt: 0,
                nextRetryAt: null
            });
        } else if (status === 401 || status === 403) {
            authStopped = true;
            clearRetry();
            stopPolling();
            setChannelState('ingest', {
                status: 'rejected',
                lastStatus: status,
                nextRetryAt: null
            });
            if (!authWarningShown) {
                authWarningShown = true;
                console.debug('[dlcx] ingest stopped: license rejected');
            }
        } else if (status >= 500) {
            setChannelState('ingest', { lastStatus: status });
            scheduleBackoff();
        } else {
            // 400/429 等响应不重试本周期; 后续轮询仍可触发.
            setChannelState('ingest', {
                status: 'deferred',
                lastStatus: status
            });
        }
    } catch {
        if (activeRequestId === requestId) {
            setChannelState('ingest', { lastStatus: 0 });
            scheduleBackoff();
        }
    } finally {
        if (activeRequestId === requestId) {
            activeRequestId = 0;
            const shouldFlush = flushQueued && queuedReport;
            const queuedImmediate = queuedImmediateReport;
            const queuedForce = queuedForcedReport;
            queuedReport = false;
            queuedImmediateReport = false;
            queuedForcedReport = false;
            if (shouldFlush) {
                void requestReport(queuedImmediate, queuedForce).catch(
                    () => {}
                );
            }
        }
    }
}

function reportNow() {
    try {
        void requestReport(true, true).catch((error) => {
            console.debug('[dlcx] report now failed:', error);
        });
    } catch {
        // 同步异常也不能泄漏到主流程.
    }
}

function startPolling() {
    if (pollTimer !== null || !canReport()) {
        return;
    }
    pollTimer = setInterval(() => {
        void requestReport(false, false).catch((error) => {
            console.debug('[dlcx] polling report failed:', error);
        });
    }, INGEST_POLL_INTERVAL_MS);
}

function reportNowIfReady() {
    if (canReport()) {
        startPolling();
        reportNow();
        return;
    }
    applyRestingStatus('ingest');
}

/**
 * 世界发现与 roster 上报完全分离: 不读取玩家名单, 不发送 location 原串。
 * immediate 用于开启与换房; 轮询仅在世界变化或 5 分钟心跳到期时发送。
 */
async function requestWorldDiscovery(
    immediate: boolean,
    force: boolean
): Promise<void> {
    if (!canDiscoverWorlds()) {
        applyRestingStatus('discovery');
        return;
    }
    if (activeDiscoveryRequestId) {
        queuedDiscoveryReport = true;
        queuedImmediateDiscoveryReport ||= immediate;
        queuedForcedDiscoveryReport ||= force || immediate;
        return;
    }

    let payload: { worlds: string[] } | null;
    try {
        payload = buildWorldDiscoveryPayload(
            useRuntimeStore.getState().gameState.currentLocation
        );
    } catch {
        return;
    }
    if (!payload) {
        applyRestingStatus('discovery');
        return;
    }
    const worldId = payload.worlds[0];
    const heartbeatDue =
        Date.now() - lastSuccessfulDiscoveryAt >= INGEST_HEARTBEAT_MS;
    if (
        !immediate &&
        !force &&
        !heartbeatDue &&
        worldId === lastSuccessfulWorldId
    ) {
        applyRestingStatus('discovery');
        return;
    }

    const requestId = ++nextDiscoveryRequestId;
    activeDiscoveryRequestId = requestId;
    setChannelState('discovery', {
        status: 'sending',
        lastAttemptAt: Date.now()
    });

    try {
        const status = await executeIngestRequest('/v1/ingest/world', payload);
        if (activeDiscoveryRequestId !== requestId) {
            if (!activeDiscoveryRequestId) {
                applyRestingStatus('discovery');
            }
            return;
        }
        if (status === 202) {
            lastSuccessfulWorldId = worldId;
            lastSuccessfulDiscoveryAt = Date.now();
            discoveryAuthStopped = false;
            setChannelState('discovery', {
                status: 'ok',
                lastStatus: 202,
                lastSuccessAt: lastSuccessfulDiscoveryAt
            });
        } else if (status === 401 || status === 403) {
            // ingest scope 鉴权失败时停止本周期; 静默等待 license/apiBase 变化.
            discoveryAuthStopped = true;
            stopDiscoveryPolling();
            setChannelState('discovery', {
                status: 'rejected',
                lastStatus: status
            });
        } else {
            // 其他失败不额外重试, 后续 60s 轮询可自然再试.
            setChannelState('discovery', {
                status: 'deferred',
                lastStatus: status
            });
        }
    } catch {
        if (activeDiscoveryRequestId === requestId) {
            // 网络失败静默降级, 后续轮询再试.
            setChannelState('discovery', {
                status: 'deferred',
                lastStatus: 0
            });
        }
    } finally {
        if (activeDiscoveryRequestId === requestId) {
            activeDiscoveryRequestId = 0;
            const shouldFlush = queuedDiscoveryReport;
            const queuedImmediate = queuedImmediateDiscoveryReport;
            const queuedForce = queuedForcedDiscoveryReport;
            queuedDiscoveryReport = false;
            queuedImmediateDiscoveryReport = false;
            queuedForcedDiscoveryReport = false;
            if (shouldFlush) {
                void requestWorldDiscovery(queuedImmediate, queuedForce).catch(
                    () => {}
                );
            }
        }
    }
}

function reportWorldDiscoveryNow() {
    try {
        void requestWorldDiscovery(true, true).catch((error) => {
            console.debug('[dlcx] world discovery now failed:', error);
        });
    } catch {
        // 同步异常也不能泄漏到主流程.
    }
}

function startDiscoveryPolling() {
    if (discoveryPollTimer !== null || !canDiscoverWorlds()) {
        return;
    }
    discoveryPollTimer = setInterval(() => {
        void requestWorldDiscovery(false, false).catch((error) => {
            console.debug('[dlcx] polling world discovery failed:', error);
        });
    }, INGEST_POLL_INTERVAL_MS);
}

function reportWorldDiscoveryNowIfReady() {
    if (canDiscoverWorlds()) {
        startDiscoveryPolling();
        reportWorldDiscoveryNow();
        return;
    }
    applyRestingStatus('discovery');
}

/**
 * 换房通知 (由协调器在 gameState.currentLocation 变化时调用)。
 * join/left 已由房内名单快照覆盖, 因而无需额外维护 roster 或 dirty 标记;
 * 下一次 60s 轮询自然发现变化。
 */
export function notifyIngestLocation(location: unknown): void {
    try {
        if (!isLoggedIn()) {
            return;
        }
        const next = String(location || '').trim();
        if (next === trackedLocation && next === discoveryTrackedLocation) {
            return;
        }
        if (next !== trackedLocation) {
            trackedLocation = next;
            clearRetry();
            retryAttempt = 0;
            queuedReport = false;
            queuedImmediateReport = false;
            queuedForcedReport = false;
            reportNowIfReady();
        }
        if (next !== discoveryTrackedLocation) {
            discoveryTrackedLocation = next;
            queuedDiscoveryReport = false;
            queuedImmediateDiscoveryReport = false;
            queuedForcedDiscoveryReport = false;
            reportWorldDiscoveryNowIfReady();
        }
    } catch {
        // 上报模块任何异常都不得影响主功能.
    }
}

function subscribeSettings(): void {
    unsubscribers.push(
        useDLCXSettingsStore.subscribe((state, previous) => {
            if (state.ingestEnabled !== previous.ingestEnabled) {
                if (!state.ingestEnabled) {
                    clearIngestState();
                    resetChannelState('ingest');
                } else if (settingsReady) {
                    reportNowIfReady();
                } else {
                    applyRestingStatus('ingest');
                }
            }
            if (state.discoveryEnabled !== previous.discoveryEnabled) {
                if (!state.discoveryEnabled) {
                    clearDiscoveryState();
                    resetChannelState('discovery');
                } else if (settingsReady) {
                    reportWorldDiscoveryNowIfReady();
                } else {
                    applyRestingStatus('discovery');
                }
            }
            if (
                state.licenseKey !== previous.licenseKey ||
                state.apiBase !== previous.apiBase
            ) {
                authStopped = false;
                authWarningShown = false;
                retryAttempt = 0;
                clearRetry();
                discoveryAuthStopped = false;
                // 作废旧凭证的在飞请求, 防止迟到的 401/403 阻塞新配置.
                activeRequestId = 0;
                activeDiscoveryRequestId = 0;
                queuedReport = false;
                queuedImmediateReport = false;
                queuedForcedReport = false;
                queuedDiscoveryReport = false;
                queuedImmediateDiscoveryReport = false;
                queuedForcedDiscoveryReport = false;
                if (settingsReady) {
                    reportNowIfReady();
                    reportWorldDiscoveryNowIfReady();
                } else {
                    applyRestingStatus('ingest');
                    applyRestingStatus('discovery');
                }
            }
        })
    );
}

function subscribeSession(): void {
    unsubscribers.push(
        useSessionStore.subscribe((state, previous) => {
            if (state.isLoggedIn === previous.isLoggedIn) {
                return;
            }
            if (!state.isLoggedIn) {
                clearIngestState();
                clearDiscoveryState();
                resetChannelState('ingest');
                resetChannelState('discovery');
                return;
            }
            if (settingsReady) {
                startPolling();
                startDiscoveryPolling();
            }
            applyRestingStatus('ingest');
            applyRestingStatus('discovery');
        })
    );
}

/**
 * 初始化 (AppBootstrap → 协调器调用一次, 幂等)。
 * 开关关闭或登出立即清理; 换 license/apiBase 后解除鉴权停止态。
 */
export function initDLCXIngest(): void {
    if (initialized) {
        return;
    }
    initialized = true;

    subscribeSettings();
    subscribeSession();
    applyRestingStatus('ingest');
    applyRestingStatus('discovery');

    void useDLCXSettingsStore
        .getState()
        .ensureLoaded()
        .then(() => {
            if (!initialized) {
                return;
            }
            settingsReady = true;
            applyRestingStatus('ingest');
            applyRestingStatus('discovery');
            reportNowIfReady();
            reportWorldDiscoveryNowIfReady();
        })
        .catch(() => {
            // 配置不可用时保持关闭, 不影响主流程.
            applyRestingStatus('ingest');
            applyRestingStatus('discovery');
        });
}

/**
 * 测试隔离: 清理全部状态及订阅, 允许重新初始化。
 */
export function resetDLCXIngestForTests(): void {
    clearIngestState();
    clearDiscoveryState();
    for (const unsubscribe of unsubscribers) {
        unsubscribe();
    }
    unsubscribers = [];
    initialized = false;
    settingsReady = false;
    authStopped = false;
    authWarningShown = false;
    discoveryAuthStopped = false;
    nextRequestId = 0;
    nextDiscoveryRequestId = 0;
    useDLCXIngestStore.getState().resetChannel('ingest');
    useDLCXIngestStore.getState().resetChannel('discovery');
}
