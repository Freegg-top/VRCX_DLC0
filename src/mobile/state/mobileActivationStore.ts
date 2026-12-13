import { create } from 'zustand';

import type { MobileNotificationTarget } from '../bindings';

/**
 * 「用户点了系统通知」留下的待跳转目标。
 *
 * `app__mobile_notification_activation_take` 是**一次消费**语义：后端只给一次，
 * 前端拿到后必须自己攥住，直到能跳为止 —— 冷启动时命令在会话就绪之前就能取到，
 * 而路由要等外壳挂载（`MobilePageHeader` 注册导航器）才存在。
 */
type MobileActivationState = {
    target: MobileNotificationTarget | null;
    /** 通知所属账号；与当前会话不一致时仍然按当前会话跳（多账号聚合是后续波次）。 */
    ownerUserId: string;
    setActivation: (
        activation: {
            ownerUserId: string;
            target: MobileNotificationTarget;
        } | null
    ) => void;
    clear: () => void;
};

export const useMobileActivationStore = create<MobileActivationState>(
    (set) => ({
        target: null,
        ownerUserId: '',
        setActivation(activation) {
            if (!activation) {
                set({ target: null, ownerUserId: '' });
                return;
            }
            set({
                target: activation.target,
                ownerUserId: String(activation.ownerUserId ?? '').trim()
            });
        },
        clear() {
            set({ target: null, ownerUserId: '' });
        }
    })
);
