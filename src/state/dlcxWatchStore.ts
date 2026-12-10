import { create } from 'zustand';

import { useDLCXSettingsStore } from '@/state/dlcxSettingsStore';

/**
 * DLCX 云端观测 (SSE) 连接状态机取值。
 *
 * off 未启用 / connecting 握手中 / live 流式接收中 /
 * reconnecting 退避等待重连 / error 网络或服务端异常 (仍在退避重连) /
 * expired 403 永久停止 / invalid 401 永久停止 / notConfigured 未配置 license。
 */
export type DlcxWatchConnectionState =
    | 'off'
    | 'connecting'
    | 'live'
    | 'reconnecting'
    | 'error'
    | 'expired'
    | 'invalid'
    | 'notConfigured';

/**
 * 传输层引擎端口: 由 `src/services/dlcxWatch.ts` 在模块加载时注册。
 *
 * 状态层不静态依赖服务层 (架构约定: IPC 调用与跨 store 副作用都在
 * `src/services/`), 这里只留一个注册口, 避免 store ↔ service 循环依赖。
 */
export type DlcxWatchEngine = {
    start: () => void;
    stop: () => void;
};

export type DlcxWatchStoreState = {
    connectionState: DlcxWatchConnectionState;
    lastError: string | null;
    /** 开始订阅 (幂等): 未配置 license / apiBase 时只记为 notConfigured, 不连接。 */
    start: () => void;
    /** 停止订阅并断流。 */
    stop: () => void;
};

const initialState: Pick<DlcxWatchStoreState, 'connectionState' | 'lastError'> =
    {
        connectionState: 'off',
        lastError: null
    };

let engine: DlcxWatchEngine | null = null;

/** 传输层注册引擎 (应用启动初始化协调器时随服务模块加载完成)。 */
export function registerDlcxWatchEngine(next: DlcxWatchEngine | null): void {
    engine = next;
}

/** 当前配置的连接前提 (trim 后); 未配置时对应字段为空串。 */
export function readDlcxWatchSettings(): {
    licenseKey: string;
    apiBase: string;
} {
    const settings = useDLCXSettingsStore.getState();
    return {
        licenseKey: String(settings.licenseKey || '').trim(),
        apiBase: String(settings.apiBase || '').trim()
    };
}

/** 配置是否满足连接前提。 */
export function isDlcxWatchConfigured(): boolean {
    const { licenseKey, apiBase } = readDlcxWatchSettings();
    return Boolean(licenseKey) && Boolean(apiBase);
}

/** 停流 / 空闲时的状态: 已配置为 off, 否则 notConfigured。 */
export function resolveDlcxWatchIdleState(): DlcxWatchConnectionState {
    return isDlcxWatchConfigured() ? 'off' : 'notConfigured';
}

export const useDlcxWatchStore = create<DlcxWatchStoreState>()((set) => ({
    ...initialState,
    start() {
        if (!isDlcxWatchConfigured()) {
            set({ connectionState: 'notConfigured', lastError: null });
            return;
        }
        if (!engine) {
            // 协调器未初始化 (服务模块未加载) 时不静默吞掉调用。
            console.warn(
                '[dlcx] watch engine is not registered; start() ignored'
            );
            return;
        }
        engine.start();
    },
    stop() {
        if (!engine) {
            set({ connectionState: resolveDlcxWatchIdleState() });
            return;
        }
        engine.stop();
    }
}));

/** 重置 store (测试用)。 */
export function resetDlcxWatchStoreForTests(): void {
    useDlcxWatchStore.setState(initialState);
}
