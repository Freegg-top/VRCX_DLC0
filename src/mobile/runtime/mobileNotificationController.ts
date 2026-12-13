import { useRuntimeStore } from '@/state/runtimeStore';

import {
    commands,
    type NotificationDoNotDisturbMode,
    type NotificationDoNotDisturbSnapshot
} from '../bindings';
import { useMobileNotificationStore } from '../state/mobileNotificationStore';

/**
 * 勿扰模式控制器（与桌面状态栏 `DoNotDisturbMenu` 同一组命令）。
 *
 * 读：`app__ancillary_runtime_snapshot_get().notificationDoNotDisturbState`；
 * 写：`app__notification_do_not_disturb_mode_set(mode)`，返回落库后的快照。
 * 两边都顺手同步进共享的 `runtimeStore` 镜像，避免界面与后端状态分叉。
 */

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error ?? '');
}

function applySnapshot(snapshot: NotificationDoNotDisturbSnapshot): void {
    useMobileNotificationStore.getState().setSnapshot({
        mode: snapshot.mode,
        endsAt: snapshot.endsAt ?? null,
        revision: snapshot.revision
    });
    useRuntimeStore.getState().setNotificationDoNotDisturb(snapshot);
}

export async function loadMobileDoNotDisturb(): Promise<void> {
    useMobileNotificationStore.getState().setLoading();
    try {
        const snapshot = await commands.appAncillaryRuntimeSnapshotGet();
        applySnapshot(snapshot.notificationDoNotDisturbState);
    } catch (error) {
        useMobileNotificationStore.getState().setError(errorMessage(error));
    }
}

export async function setMobileDoNotDisturbMode(
    mode: NotificationDoNotDisturbMode
): Promise<void> {
    const store = useMobileNotificationStore.getState();
    store.setSaving(true);
    try {
        applySnapshot(await commands.appNotificationDoNotDisturbModeSet(mode));
        store.setSaving(false);
    } catch (error) {
        store.setError(errorMessage(error));
        throw error;
    }
}
