// 放映厅播放器的注册表。
//
// 放映厅页面挂载播放器时调用 `registerCinemaPlayer(handle)`，卸载时传 `null`。
// 「一起看」的同步引擎只认这里的 `CinemaPlayerHandle`，不再借用小B站视频页的播放器
// （旧版「一起看」同步不上，就是因为接收端依赖小B站里恰好打开着的那个播放器）。

import type { CinemaPlayerHandle } from './channelProtocol';

let current: CinemaPlayerHandle | null = null;
const listeners = new Set<() => void>();

/** 注册（或用 `null` 注销）放映厅播放器。 */
export function registerCinemaPlayer(handle: CinemaPlayerHandle | null): void {
    if (current === handle) {
        return;
    }
    current = handle;
    for (const listener of listeners) {
        try {
            listener();
        } catch (error: unknown) {
            console.error('[channel] cinema player listener failed:', error);
        }
    }
}

/** 当前注册的播放器；放映厅页面没打开时为 null。 */
export function getCinemaPlayer(): CinemaPlayerHandle | null {
    return current;
}

/** 播放器注册 / 注销时回调。返回注销函数。 */
export function subscribeCinemaPlayer(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}
