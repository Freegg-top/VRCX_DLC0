// 一起看的播放器适配器注册表。
//
// 小B站的播放状态收在 `useMiniBili` 这个 hook 里，party 模块不改它；小B站页面在
// 打开视频时调用 `registerWatchPlayerAdapter(adapter)` 把播放器接进来，离开 / 卸载时
// 调用 `registerWatchPlayerAdapter(null)` 摘掉。没有注册适配器时，面板提示
// 「请先在小B站里打开一个视频」。
//
// 适配器形状（`WatchPlayerAdapter`）：
//   - `getState()`：当前播放的视频（没有就返回 null）；
//   - `applyState(state)`：把远端状态写回播放器（切视频 / 播放暂停 / 跳进度）；
//   - `subscribe(listener)`：本机播放状态变化时回调，返回注销函数。

import type { WatchPlayerAdapter } from './partyTypes';

let current: WatchPlayerAdapter | null = null;
const listeners = new Set<() => void>();

/** 注册（或用 `null` 注销）一起看的播放器适配器。 */
export function registerWatchPlayerAdapter(
    adapter: WatchPlayerAdapter | null
): void {
    if (current === adapter) {
        return;
    }
    current = adapter;
    for (const listener of listeners) {
        try {
            listener();
        } catch (error: unknown) {
            console.error('[party] watch adapter listener failed:', error);
        }
    }
}

/** 当前注册的适配器（没有则为 null）。 */
export function getWatchPlayerAdapter(): WatchPlayerAdapter | null {
    return current;
}

/** 适配器注册 / 注销时回调（面板据此刷新提示）。返回注销函数。 */
export function subscribeWatchPlayerAdapter(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}
