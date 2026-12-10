// DLCX 云端观测 SSE 客户端单例 (移植自旧版 dlcxWatch.js)。
//
// 传输由 Rust 侧命令 app_dlcx_watch_start / app_dlcx_watch_stop 承担 (出网、鉴权、
// HTTP 状态码判定都在后端), 前端只负责:
// - 生命周期: 握手 15s 超时、指数退避重连 (1s → 60s)、页面隐藏断流、连接前先停旧流
// - SSE 帧解析: 半行缓冲 + 1MB 上限 (超限视为协议异常, 丢弃缓冲并强制重连)
// - 第一道过滤: beacon id 去重 + 关注/黑名单谓词, 未命中不产生任何下游工作
// 状态写入 dlcxWatchStore (底栏指示读取), 不在模块内自建 UI 状态。
//
// 后端契约要点 (与 Rust 侧对齐):
// - connecting 在 start 命令返回前同步发出 → 必须先订阅事件再调 start
// - start 覆盖旧流时旧流不补发 closed, stop 不发事件 → 不会有过期事件误触发重连
// - error / closed 进退避重连; invalid(401) / expired(403) 是永久态
// - start 命令 reject (非法 base_url / 空 license / 命令缺失) 不发事件, 属配置错误
//   → 置 error + lastError 并停止订阅, 不进退避重连 (配置修好后由调用方再次 start)
// - 窗口不可见 / 后台模式下事件不投递 → 页面隐藏时先断流
// - 后端不自动重连, 重连完全由本模块负责

import { commands } from '@/platform/tauri/bindings';
import { subscribeRuntimeEvent } from '@/services/runtime-event-bridge/subscription';
import type {
    DlcxWatchChunkEventPayload,
    DlcxWatchStateEventPayload
} from '@/services/runtime-event-bridge/types';
import {
    isDlcxWatchConfigured,
    readDlcxWatchSettings,
    registerDlcxWatchEngine,
    resolveDlcxWatchIdleState,
    useDlcxWatchStore,
    type DlcxWatchConnectionState
} from '@/state/dlcxWatchStore';

import {
    BeaconIdDeduper,
    SSE_DATA_EVENTS,
    parseSseChunk,
    type DlcxBeacon
} from './dlcxWatchCore';

const RECONNECT_MIN_MS = 1000;
const RECONNECT_MAX_MS = 60000;
const DEDUPER_CAPACITY = 1024;
// 握手超时: 后端迟迟不给 live 状态时按网络错误进退避重连。
const HANDSHAKE_TIMEOUT_MS = 15000;
// SSE 半行缓冲上限: 超过视为协议异常, 丢弃缓冲并强制重连
// (同时缓解半行残留导致的 parseSseChunk O(n²) 反复扫描)。
const MAX_BUFFER_CHARS = 1024 * 1024;

const STATE_EVENT = 'dlcx-watch-state';
const CHUNK_EVENT = 'dlcx-watch-chunk';

/**
 * 后端命令契约 (名字与 Rust 侧一字不差: app_dlcx_watch_start / app_dlcx_watch_stop)。
 *
 * bindings.ts 尚未重生成时这两个命令在类型上缺失, 这里只做窄类型投影,
 * 不改 bindings.ts; 运行时仍按「命令不存在」兜底为连接失败。
 */
type DlcxWatchCommands = {
    appDlcxWatchStart: (
        baseUrl: string,
        licenseKey: string
    ) => Promise<unknown>;
    appDlcxWatchStop: () => Promise<unknown>;
};

function watchCommands(): DlcxWatchCommands {
    return commands as unknown as DlcxWatchCommands;
}

let desiredRunning = false;
/** connect() 在飞 (订阅 / start 命令未 settle)。 */
let connecting = false;
let streamLive = false;
/** 每次 connect / 断流自增, 用于丢弃过期的异步回调与定时器。 */
let generation = 0;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let handshakeTimer: ReturnType<typeof setTimeout> | null = null;
let backoffMs = RECONNECT_MIN_MS;
let buffer = '';
let visibilityHooked = false;
let subscribePromise: Promise<void> | null = null;
let stateUnlisten: (() => void) | null = null;
let chunkUnlisten: (() => void) | null = null;

/** 第一道过滤谓词: 返回 false 的 beacon 在本层直接丢弃。 */
let beaconFilter: ((userId: string) => boolean) | null = null;
/** 过滤命中后的分发回调 (dlcxCoordinator)。 */
let beaconHandler: ((beacon: DlcxBeacon) => void) | null = null;

const beaconDeduper = new BeaconIdDeduper(DEDUPER_CAPACITY);

function setConnectionState(
    state: DlcxWatchConnectionState,
    error: string | null = null
): void {
    useDlcxWatchStore.setState({ connectionState: state, lastError: error });
}

function isPageHidden(): boolean {
    return typeof document !== 'undefined' && document.hidden === true;
}

function passesFilter(userId: string): boolean {
    if (!beaconFilter) {
        return true;
    }
    try {
        return Boolean(beaconFilter(userId));
    } catch {
        return false;
    }
}

function clearReconnectTimer(): void {
    if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
    }
}

function clearHandshakeTimer(): void {
    if (handshakeTimer !== null) {
        clearTimeout(handshakeTimer);
        handshakeTimer = null;
    }
}

/** 让所有在飞回调 / 定时器失效 (断流、永久停止、缓冲失控时调用)。 */
function invalidateStream(): void {
    generation += 1;
    connecting = false;
    streamLive = false;
    clearHandshakeTimer();
}

/** 通知后端断流 (命令缺失或失败都静默, 由重连兜底)。 */
function callStopCommand(): void {
    try {
        const stop = watchCommands().appDlcxWatchStop;
        if (typeof stop !== 'function') {
            return;
        }
        void Promise.resolve(stop()).catch(() => undefined);
    } catch {
        // ignore
    }
}

async function callStartCommand(
    baseUrl: string,
    licenseKey: string
): Promise<void> {
    const start = watchCommands().appDlcxWatchStart;
    if (typeof start !== 'function') {
        throw new Error('DLCX watch commands are unavailable');
    }
    await start(baseUrl, licenseKey);
}

function scheduleReconnect(): void {
    clearReconnectTimer();
    reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        if (desiredRunning && !isPageHidden()) {
            void connect();
        }
    }, backoffMs);
    backoffMs = Math.min(backoffMs * 2, RECONNECT_MAX_MS);
}

function scheduleReconnectOrIdle(
    state: DlcxWatchConnectionState,
    message: string | null
): void {
    if (desiredRunning && !isPageHidden()) {
        setConnectionState(state, message);
        scheduleReconnect();
        return;
    }
    setConnectionState(resolveDlcxWatchIdleState());
}

/** 握手被授权层拒绝 (401/403): 永久停止, 不再重连。 */
function permanentStop(
    state: 'invalid' | 'expired',
    message: string | null
): void {
    desiredRunning = false;
    clearReconnectTimer();
    invalidateStream();
    callStopCommand();
    buffer = '';
    setConnectionState(state, message);
}

function handleHandshakeTimeout(): void {
    invalidateStream();
    callStopCommand();
    buffer = '';
    scheduleReconnectOrIdle('error', 'DLCX watch handshake timed out');
}

/** 流结束 (后端 error / closed): 仍在订阅且页面可见时进退避重连。 */
function handleStreamEnded(
    state: 'error' | 'closed',
    message: string | null,
    httpStatus: number | null
): void {
    if (httpStatus === 401) {
        permanentStop('invalid', message);
        return;
    }
    if (httpStatus === 403) {
        permanentStop('expired', message);
        return;
    }
    invalidateStream();
    buffer = '';
    scheduleReconnectOrIdle(
        state === 'error' ? 'error' : 'reconnecting',
        message
    );
}

/** 半行缓冲失控 (服务端异常/恶意流): 丢弃缓冲并强制重连。 */
function handleBufferOverflow(): void {
    invalidateStream();
    callStopCommand();
    buffer = '';
    scheduleReconnectOrIdle('reconnecting', 'DLCX watch buffer overflow');
}

function normalizeStatePayload(payload: DlcxWatchStateEventPayload | unknown): {
    state: string;
    message: string | null;
    httpStatus: number | null;
} {
    const record =
        payload && typeof payload === 'object'
            ? (payload as Record<string, unknown>)
            : {};
    return {
        state: typeof record.state === 'string' ? record.state : '',
        message:
            typeof record.message === 'string' && record.message
                ? record.message
                : null,
        httpStatus:
            typeof record.httpStatus === 'number' ? record.httpStatus : null
    };
}

function handleStateEvent(payload: DlcxWatchStateEventPayload): void {
    if (!desiredRunning) {
        return;
    }
    const { state, message, httpStatus } = normalizeStatePayload(payload);
    switch (state) {
        case 'connecting':
            setConnectionState('connecting', message);
            return;
        case 'live':
            streamLive = true;
            clearHandshakeTimer();
            backoffMs = RECONNECT_MIN_MS;
            setConnectionState('live', null);
            return;
        case 'invalid':
            permanentStop('invalid', message);
            return;
        case 'expired':
            permanentStop('expired', message);
            return;
        case 'error':
        case 'closed':
            handleStreamEnded(state, message, httpStatus);
            return;
        default:
            return;
    }
}

function handleBeaconData(data: string): void {
    let parsed: unknown;
    try {
        parsed = JSON.parse(data);
    } catch {
        return;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return;
    }
    const beacon = parsed as DlcxBeacon;
    if (!beacon.user_id) {
        return;
    }
    if (!beaconDeduper.isNew(beacon.id)) {
        return;
    }
    if (!passesFilter(String(beacon.user_id))) {
        return;
    }
    beaconHandler?.(beacon);
}

function handleChunkEvent(payload: DlcxWatchChunkEventPayload): void {
    if (!desiredRunning) {
        return;
    }
    const chunk =
        payload && typeof payload === 'object' ? payload.chunk : undefined;
    if (typeof chunk !== 'string' || !chunk) {
        return;
    }
    buffer += chunk;
    if (buffer.length > MAX_BUFFER_CHARS) {
        handleBufferOverflow();
        return;
    }
    const { events, rest } = parseSseChunk(buffer);
    buffer = rest;
    for (const event of events) {
        if (SSE_DATA_EVENTS.has(event.event)) {
            handleBeaconData(event.data);
        }
    }
}

async function ensureSubscribed(): Promise<void> {
    if (subscribePromise) {
        return subscribePromise;
    }
    subscribePromise = (async () => {
        const [offState, offChunk] = await Promise.all([
            subscribeRuntimeEvent(STATE_EVENT, handleStateEvent),
            subscribeRuntimeEvent(CHUNK_EVENT, handleChunkEvent)
        ]);
        stateUnlisten = offState;
        chunkUnlisten = offChunk;
    })().catch((error: unknown) => {
        subscribePromise = null;
        throw error;
    });
    return subscribePromise;
}

function startHandshakeTimer(token: number): void {
    clearHandshakeTimer();
    if (streamLive) {
        return;
    }
    handshakeTimer = setTimeout(() => {
        handshakeTimer = null;
        if (token !== generation) {
            return;
        }
        handleHandshakeTimeout();
    }, HANDSHAKE_TIMEOUT_MS);
}

/**
 * 订阅或 start 命令失败: 永久错误, 不进退避重连。
 *
 * 后端对非法 base_url / 空 license 直接 reject 且不发任何事件 (配置错误),
 * 命令缺失同理 —— 继续重试只会让配错地址时无限重试, 因此这里置 error +
 * lastError 并停止订阅; 只有后端事件 error / closed 才进退避重连,
 * invalid / expired 保持各自的永久态。
 * 恢复方式: 配置修好后由调用方再次 start() (设置页 / 启动接线)。
 */
function handleStartFailure(error: unknown): void {
    const message =
        error instanceof Error ? error.message : String(error ?? '') || null;
    desiredRunning = false;
    clearReconnectTimer();
    invalidateStream();
    buffer = '';
    setConnectionState('error', message);
}

async function connect(): Promise<void> {
    if (!desiredRunning || connecting) {
        return;
    }
    if (!isDlcxWatchConfigured()) {
        desiredRunning = false;
        setConnectionState('notConfigured');
        return;
    }
    if (isPageHidden()) {
        // 页面隐藏期间不建流, 恢复可见时由 visibilitychange 重新连接
        setConnectionState(resolveDlcxWatchIdleState());
        return;
    }
    const { licenseKey, apiBase } = readDlcxWatchSettings();
    const token = ++generation;
    connecting = true;
    streamLive = false;
    buffer = '';
    setConnectionState('connecting');
    try {
        // connecting 事件在 start 命令返回前同步发出, 必须先订阅再调 start
        await ensureSubscribed();
        if (token !== generation) {
            return;
        }
        // 连接前先停旧流, 避免两条流并行推事件 (stop 幂等且不发事件)
        callStopCommand();
        await callStartCommand(apiBase, licenseKey);
        if (token !== generation) {
            return;
        }
        startHandshakeTimer(token);
    } catch (error) {
        if (token === generation) {
            handleStartFailure(error);
        }
    } finally {
        if (token === generation) {
            connecting = false;
        }
    }
}

function handleVisibilityChange(): void {
    if (isPageHidden()) {
        invalidateStream();
        clearReconnectTimer();
        callStopCommand();
        buffer = '';
        if (desiredRunning) {
            setConnectionState(resolveDlcxWatchIdleState());
        }
        return;
    }
    if (desiredRunning && !connecting && reconnectTimer === null) {
        backoffMs = RECONNECT_MIN_MS;
        void connect();
    }
}

function hookVisibility(): void {
    if (visibilityHooked || typeof document === 'undefined') {
        return;
    }
    document.addEventListener('visibilitychange', handleVisibilityChange);
    visibilityHooked = true;
}

function unhookVisibility(): void {
    if (!visibilityHooked) {
        return;
    }
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    visibilityHooked = false;
}

/**
 * 开始订阅 (幂等): 条件不满足时记录状态但不连接。
 */
function start(): void {
    if (desiredRunning) {
        return;
    }
    if (!isDlcxWatchConfigured()) {
        setConnectionState('notConfigured');
        return;
    }
    desiredRunning = true;
    backoffMs = RECONNECT_MIN_MS;
    hookVisibility();
    void connect();
}

/**
 * 停止订阅并断流 (401/403 后也会走 permanentStop, 状态覆盖为对应永久态)。
 */
function stop(): void {
    desiredRunning = false;
    clearReconnectTimer();
    invalidateStream();
    unhookVisibility();
    callStopCommand();
    buffer = '';
    setConnectionState(resolveDlcxWatchIdleState());
}

/** 强制重连 (license / apiBase 变更后)。 */
function restart(): void {
    stop();
    start();
}

/** 重置去重缓存 (license 换新后由 restart 隐式完成; 单测/登出可显式调用)。 */
function resetAuthFailureState(): void {
    beaconDeduper.clear();
}

/** 注册第一道过滤谓词: 返回 false 的 beacon 在本层直接丢弃。 */
function setBeaconFilter(
    predicate: ((userId: string) => boolean) | null
): void {
    beaconFilter = typeof predicate === 'function' ? predicate : null;
}

/** 注册命中后的分发回调 (dlcxCoordinator)。 */
function onBeacon(handler: ((beacon: DlcxBeacon) => void) | null): void {
    beaconHandler = typeof handler === 'function' ? handler : null;
}

/** 当前是否处于「用户要求保持订阅」的状态 (协调器据此决定是否重连/停流)。 */
function isDesiredRunning(): boolean {
    return desiredRunning;
}

/** 重置模块级单例状态 (仅测试用)。 */
function resetDlcxWatchForTests(): void {
    desiredRunning = false;
    invalidateStream();
    clearReconnectTimer();
    unhookVisibility();
    buffer = '';
    backoffMs = RECONNECT_MIN_MS;
    beaconDeduper.clear();
    beaconFilter = null;
    beaconHandler = null;
    stateUnlisten?.();
    stateUnlisten = null;
    chunkUnlisten?.();
    chunkUnlisten = null;
    subscribePromise = null;
    useDlcxWatchStore.setState({ connectionState: 'off', lastError: null });
}

registerDlcxWatchEngine({ start, stop });

export {
    isDesiredRunning,
    onBeacon,
    resetAuthFailureState,
    resetDlcxWatchForTests,
    restart,
    setBeaconFilter,
    start,
    stop
};
