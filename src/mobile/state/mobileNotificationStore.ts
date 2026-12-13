import { create } from 'zustand';

import type { NotificationDoNotDisturbMode } from '../bindings';

/**
 * 设置页「通知」区块的勿扰状态。
 *
 * 只有勿扰有后端能力（`app__notification_do_not_disturb_mode_set` +
 * `app__ancillary_runtime_snapshot_get` 里的 `notificationDoNotDisturbState`）；
 * 渠道开关在安卓上没有对应命令，界面不画。
 */
type MobileNotificationState = {
    status: 'idle' | 'loading' | 'ready' | 'error';
    error: string | null;
    mode: NotificationDoNotDisturbMode;
    endsAt: string | null;
    revision: number;
    saving: boolean;
    setLoading: () => void;
    setError: (error: string) => void;
    setSnapshot: (snapshot: {
        mode: NotificationDoNotDisturbMode;
        endsAt: string | null;
        revision: number;
    }) => void;
    setSaving: (saving: boolean) => void;
};

export const useMobileNotificationStore = create<MobileNotificationState>(
    (set) => ({
        status: 'idle',
        error: null,
        mode: 'off',
        endsAt: null,
        revision: 0,
        saving: false,
        setLoading() {
            set({ status: 'loading', error: null });
        },
        setError(error) {
            set({ status: 'error', error, saving: false });
        },
        setSnapshot(snapshot) {
            set({ status: 'ready', error: null, ...snapshot });
        },
        setSaving(saving) {
            set({ saving });
        }
    })
);
