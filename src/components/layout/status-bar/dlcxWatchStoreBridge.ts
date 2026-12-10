// DLCX 实时流 store 的安全桥接。
//
// 契约方: src/state/dlcxWatchStore.ts (由另一位代理落地), 导出 useDlcxWatchStore,
// state 至少包含 connectionState 与 lastError。该文件本轮可能还不存在, 且不在本
// 任务的修改范围内, 因此这里不做静态 import (否则编译直接失败), 而是用
// import.meta.glob 在构建期按需解析:
//   - 文件不存在 → 匹配为空, 退化为「无实时流」(connectionState 恒为 off);
//   - 文件存在   → 懒加载真实 store 并订阅其 connectionState。
// 对方落地后无需改动本文件; 若导出名与契约不符, 仍按 off 兜底, 不会崩。

import { useEffect, useState, useSyncExternalStore } from 'react';

import {
    normalizeDlcxConnectionState,
    type DlcxWatchConnectionState
} from './dlcxStatus';

export type { DlcxWatchConnectionState };

export type DlcxWatchState = {
    connectionState: DlcxWatchConnectionState;
    lastError: string | null;
};

type DlcxWatchStore = {
    getState: () => DlcxWatchState;
    subscribe: (
        listener: (state: DlcxWatchState, previous: DlcxWatchState) => void
    ) => () => void;
};

const WATCH_STORE_MODULES = import.meta.glob<unknown>([
    '../../../state/dlcxWatchStore.ts',
    '../../../state/dlcxWatchStore.tsx'
]);

function isDlcxWatchStore(value: unknown): value is DlcxWatchStore {
    if (!value || (typeof value !== 'function' && typeof value !== 'object')) {
        return false;
    }
    const candidate = value as Partial<DlcxWatchStore>;
    return (
        typeof candidate.getState === 'function' &&
        typeof candidate.subscribe === 'function'
    );
}

function pickStore(module: unknown): DlcxWatchStore | null {
    if (!module || typeof module !== 'object') {
        return null;
    }
    const exports = module as Record<string, unknown>;
    // 契约导出名优先, 其次容忍其他 zustand store 形态的导出。
    const preferred = exports.useDlcxWatchStore;
    if (isDlcxWatchStore(preferred)) {
        return preferred;
    }
    for (const value of Object.values(exports)) {
        if (isDlcxWatchStore(value)) {
            return value;
        }
    }
    return null;
}

let resolvedStore: DlcxWatchStore | null | undefined;
let pendingStore: Promise<DlcxWatchStore | null> | null = null;

/** 懒加载实时流 store; 契约文件缺失或加载失败时返回 null。 */
export function loadDlcxWatchStore(): Promise<DlcxWatchStore | null> {
    if (resolvedStore !== undefined) {
        return Promise.resolve(resolvedStore);
    }
    if (!pendingStore) {
        pendingStore = Promise.all(
            Object.values(WATCH_STORE_MODULES).map((load) => load())
        )
            .then((modules) => {
                for (const module of modules) {
                    const store = pickStore(module);
                    if (store) {
                        resolvedStore = store;
                        return store;
                    }
                }
                resolvedStore = null;
                return null;
            })
            .catch((error: unknown) => {
                console.warn(
                    '[dlcx] failed to load the realtime watch store:',
                    error
                );
                resolvedStore = null;
                return null;
            });
    }
    return pendingStore;
}

function noopSubscribe() {
    return () => {};
}

function readConnectionState(
    store: DlcxWatchStore | null
): DlcxWatchConnectionState {
    if (!store) {
        return 'off';
    }
    try {
        return normalizeDlcxConnectionState(store.getState()?.connectionState);
    } catch {
        return 'off';
    }
}

/**
 * 订阅实时流连接态。store 尚未落地 / 加载失败时恒为 'off'
 * (已配置 key 时底栏显示「已暂停」, 与旧版未连流时的表现一致)。
 */
export function useDlcxWatchConnectionState(): DlcxWatchConnectionState {
    const [store, setStore] = useState<DlcxWatchStore | null>(null);

    useEffect(() => {
        let active = true;
        void loadDlcxWatchStore().then((resolved) => {
            if (active) {
                // zustand store 本身是函数, 必须用 updater 形式写入,
                // 否则 React 会把它当状态更新函数调用。
                setStore(() => resolved);
            }
        });
        return () => {
            active = false;
        };
    }, []);

    return useSyncExternalStore(store ? store.subscribe : noopSubscribe, () =>
        readConnectionState(store)
    );
}

/** 测试用: 重置模块级缓存。 */
export function resetDlcxWatchStoreBridgeForTests() {
    resolvedStore = undefined;
    pendingStore = null;
}
