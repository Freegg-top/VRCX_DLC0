import { create } from 'zustand';

import type { MobileSyncStatus } from '../bindings';

/**
 * 标题栏「上次同步」副标题的镜像。
 *
 * 事实是后端的 `app__mobile_sync_status_get`：前后台暂停态 + 最近一次补拉时间。
 * 只在「回前台 / 页面可见」时刷新一次，**不轮询**。
 */
type MobileSyncStatusState = {
    /** 是否已经成功取过一次（没取到之前不显示副标题）。 */
    ready: boolean;
    /** 当前是否处于后台（暂停态）。 */
    background: boolean;
    /** 最近一次补拉时间（ISO 字符串）；没有则显示「尚未同步」。 */
    lastCatchUpAt: string | null;
    setStatus: (status: MobileSyncStatus) => void;
    reset: () => void;
};

export const useMobileSyncStatusStore = create<MobileSyncStatusState>(
    (set) => ({
        ready: false,
        background: false,
        lastCatchUpAt: null,
        setStatus(status) {
            set({
                ready: true,
                background: status.background === true,
                lastCatchUpAt: status.lastCatchUpAt ?? null
            });
        },
        reset() {
            set({ ready: false, background: false, lastCatchUpAt: null });
        }
    })
);
