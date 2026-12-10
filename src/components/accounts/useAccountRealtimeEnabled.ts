import { useCallback, useEffect, useState } from 'react';

import {
    readAccountRealtimeEnabled,
    writeAccountRealtimeEnabled
} from '@/services/accountRealtimeService';
import { refreshAccountSyncStates } from '@/services/accountRegistryService';
import { useAccountRealtimeStore } from '@/state/accountRealtimeStore';

export type AccountRealtimeToggle = {
    /** undefined = 尚未读到 Rust 侧的值；实时通道是实验特性，默认关。 */
    enabled: boolean | undefined;
    /** 写入进行中（禁用控件，避免连点）。 */
    saving: boolean;
    setEnabled(next: boolean): void;
};

/**
 * 单账号「在线」开关（独立实时通道）的共享状态。
 *
 * 真值在 Rust 侧配置（configs `accountRealtime_<userId>`，默认关，跨启动记忆）；
 * 这里把读写收敛到一处，并把结果镜像进 accountRealtimeStore，
 * 让「设置页账号卡」与「标题栏头像右键菜单」两个入口共用同一份状态。
 *
 * - 挂载 / `reloadToken` 变化时各读一次配置；
 * - 切换时乐观更新，命令失败回滚到切换前的值；
 * - 成功后立刻对齐一次同步态（realtime / idle），不必等下一轮温备轮询。
 */
export function useAccountRealtimeEnabled(
    userId: string,
    reloadToken = 0
): AccountRealtimeToggle {
    const enabled = useAccountRealtimeStore(
        (state) => state.enabledByUserId[userId]
    );
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        let active = true;
        readAccountRealtimeEnabled(userId)
            .then((value) => {
                if (active) {
                    useAccountRealtimeStore
                        .getState()
                        .setEnabled(userId, value);
                }
            })
            .catch((error: unknown) => {
                // 读取失败保持默认关，不打断账号列表。
                console.warn(
                    'Failed to read the account realtime setting:',
                    error
                );
                if (active) {
                    useAccountRealtimeStore
                        .getState()
                        .setEnabled(userId, false);
                }
            });
        return () => {
            active = false;
        };
    }, [userId, reloadToken]);

    const setEnabled = useCallback(
        (next: boolean) => {
            const previous =
                useAccountRealtimeStore.getState().enabledByUserId[userId];
            useAccountRealtimeStore.getState().setEnabled(userId, next);
            setSaving(true);
            writeAccountRealtimeEnabled(userId, next)
                .then((saved) => {
                    useAccountRealtimeStore
                        .getState()
                        .setEnabled(userId, saved);
                    // 通道开关变化后立刻对齐一次同步态（realtime / idle）。
                    void refreshAccountSyncStates();
                })
                .catch((error: unknown) => {
                    console.warn(
                        'Failed to update the account realtime setting:',
                        error
                    );
                    useAccountRealtimeStore
                        .getState()
                        .setEnabled(userId, previous ?? false);
                })
                .finally(() => {
                    setSaving(false);
                });
        },
        [userId]
    );

    return { enabled, saving, setEnabled };
}
