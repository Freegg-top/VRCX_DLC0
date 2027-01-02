import { useMediaAutoPauseStore } from '@/features/media-auto-pause/mediaAutoPauseStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import type { MiniBiliRestorableView } from './useMiniBili';

export type { MiniBiliRestorableView };

let pendingSnapshot: MiniBiliRestorableView | null = null;

/** 与 `useIsMediaAutoPaused('bili')` 同一判定，供卸载清理阶段同步读取。 */
export function isBiliAutoPauseActiveNow(): boolean {
    const settings = useMediaAutoPauseStore.getState();
    return (
        settings.loaded &&
        useRuntimeStore.getState().gameState.isGameRunning === true &&
        settings.autoPauseEnabled &&
        !settings.backgroundPlayback &&
        !settings.sessionResumed.bili
    );
}

export function saveMiniBiliPauseSnapshot(view: MiniBiliRestorableView): void {
    pendingSnapshot = { ...view };
}

export function consumeMiniBiliPauseSnapshot(): MiniBiliRestorableView | null {
    const snapshot = pendingSnapshot;
    pendingSnapshot = null;
    return snapshot;
}

export function clearMiniBiliPauseSnapshot(): void {
    pendingSnapshot = null;
}
