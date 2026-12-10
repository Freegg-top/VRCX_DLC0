import { commands } from '@/platform/tauri/bindings';
import { isRecord } from '@/shared/utils/record';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import {
    readStoreRuntimeSessionState,
    useRuntimeSessionStateStore,
    type RuntimeSessionState
} from '@/state/runtimeSessionStateStore';
import { useRuntimeStore } from '@/state/runtimeStore';

/**
 * 后端运行时会话态（`appRuntimeSessionState`）的特性探测读取。
 *
 * 契约：`{ activeAccountUserId: string | null, onlineAccountIds: string[] }`
 * —— 「正在提供会话的账号」+「当前在线的账号集合」。后端在关掉正在提供会话的
 * 账号时会自动轮换，前端只负责把结果渲染出来。
 *
 * 特性探测：bindings 尚未生成该命令时**一次 IPC 都不发**，直接用 store 现有数据
 * 兜底（runtimeStore.auth.currentUserId + accountRegistryStore 在线集合）；
 * 命令生成后自动切换到命令结果，无需再改调用方。
 */

/** 命令可用时的轮询间隔：兜住前端尚未被通知到的会话轮换。 */
const POLL_INTERVAL_MS = 30_000;

type RuntimeSessionStateCommand = () => Promise<unknown>;

function resolveCommand(): RuntimeSessionStateCommand | null {
    const candidate = (commands as unknown as Record<string, unknown>)
        .appRuntimeSessionState;
    return typeof candidate === 'function'
        ? (candidate as RuntimeSessionStateCommand)
        : null;
}

/** bindings 里是否已经有 `appRuntimeSessionState`（命令到位与否的唯一判据）。 */
export function isRuntimeSessionStateCommandAvailable(): boolean {
    return resolveCommand() !== null;
}

function normalizeUserId(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

/** 清洗命令返回值；形状不合法（null / 非对象）时返回 null 交给兜底。 */
function normalizeCommandState(value: unknown): RuntimeSessionState | null {
    if (!isRecord(value)) {
        return null;
    }
    const activeAccountUserId =
        normalizeUserId(value.activeAccountUserId) || null;
    const rawOnlineIds = Array.isArray(value.onlineAccountIds)
        ? value.onlineAccountIds
        : [];
    const onlineAccountIds: string[] = [];
    for (const entry of rawOnlineIds) {
        const userId = normalizeUserId(entry);
        if (userId && !onlineAccountIds.includes(userId)) {
            onlineAccountIds.push(userId);
        }
    }
    return { activeAccountUserId, onlineAccountIds };
}

/** 读一次会话态：命令可用且返回合法 → 命令结果；否则 store 兜底。 */
export async function readRuntimeSessionState(): Promise<RuntimeSessionState> {
    const command = resolveCommand();
    if (command) {
        try {
            const normalized = normalizeCommandState(await command());
            if (normalized) {
                return normalized;
            }
        } catch (error) {
            console.warn('Failed to read the runtime session state:', error);
        }
    }
    return readStoreRuntimeSessionState();
}

let refreshPromise: Promise<void> | null = null;
let watchStarted = false;
let pollTimer: ReturnType<typeof setInterval> | null = null;

/** 刷新镜像 store（并发调用共享同一个 Promise）。 */
export function refreshRuntimeSessionState(): Promise<void> {
    if (refreshPromise) {
        return refreshPromise;
    }
    refreshPromise = (async () => {
        const command = resolveCommand();
        if (command) {
            try {
                const normalized = normalizeCommandState(await command());
                if (normalized) {
                    useRuntimeSessionStateStore
                        .getState()
                        .setRuntimeSessionState({
                            ...normalized,
                            source: 'command'
                        });
                    return;
                }
            } catch (error) {
                console.warn(
                    'Failed to refresh the runtime session state:',
                    error
                );
            }
        }
        useRuntimeSessionStateStore.getState().setRuntimeSessionState({
            ...readStoreRuntimeSessionState(),
            source: 'store'
        });
    })().finally(() => {
        refreshPromise = null;
    });
    return refreshPromise;
}

function startWatch(): void {
    if (watchStarted) {
        return;
    }
    watchStarted = true;

    // 会话账号变化（登录 / 登出 / 后端轮换后的投影）→ 刷新。
    useRuntimeStore.subscribe((state, previousState) => {
        if (state.auth.currentUserId !== previousState.auth.currentUserId) {
            void refreshRuntimeSessionState();
        }
    });
    // 账号集合变化（新增 / 移除 / 在线开关）→ 刷新。
    useAccountRegistryStore.subscribe((state, previousState) => {
        if (state.accounts !== previousState.accounts) {
            void refreshRuntimeSessionState();
        }
    });

    if (resolveCommand() && typeof globalThis.setInterval === 'function') {
        pollTimer = globalThis.setInterval(() => {
            void refreshRuntimeSessionState();
        }, POLL_INTERVAL_MS);
    }
}

/**
 * 幂等载入：首个调用方启动订阅并读一次。
 *
 * 与 multiAccountSettingsService 的水合模式一致：读取失败不打断渲染，
 * 一律回落到 store 兜底数据。
 */
export function ensureRuntimeSessionStateLoaded(): Promise<void> {
    startWatch();
    return refreshRuntimeSessionState();
}

/** 测试用：停掉订阅与轮询，让下一次 ensure 重新开始。 */
export function resetRuntimeSessionStateWatch(): void {
    if (pollTimer !== null) {
        globalThis.clearInterval(pollTimer);
        pollTimer = null;
    }
    watchStarted = false;
    refreshPromise = null;
    useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
}
