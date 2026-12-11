import {
    setTaskbarOverlayNotification,
    setTrayIconNotification
} from '@/services/shellIntegrationService';
import { isFriendLogDotActive } from '@/state/friendLogStore';
import { type NotificationLayout, useShellStore } from '@/state/shellStore';

type ShellNotificationDotState = ReturnType<typeof useShellStore.getState>;

function notificationDotActive(state: ShellNotificationDotState): boolean {
    const hasUnreadVrcNotifications = state.vrcUnseenNotificationCount > 0;
    // 好友日志红点按账号待读 + 当前视图范围求值（聚焦 / 聚合 / 单账号），
    // notifiedMenus 里的 'friend-log' 只保留给直接调 notifyShellMenu 的旧路径。
    const hasFriendLogDot =
        state.notifiedMenus.includes('friend-log') || isFriendLogDotActive();
    if (state.notificationLayout === 'notification-center') {
        return Boolean(hasUnreadVrcNotifications || hasFriendLogDot);
    }
    return Boolean(
        hasUnreadVrcNotifications ||
        state.notifiedMenus.includes('notification') ||
        hasFriendLogDot
    );
}

export function syncShellNotificationDot(force = false): void {
    const state = useShellStore.getState();
    const active = notificationDotActive(state);
    const nextTrayIconNotify = state.notificationIconDot && active;
    const nextTaskbarIconNotify = state.taskbarIconDot && active;
    if (
        force ||
        useShellStore.getState().trayIconNotify !== nextTrayIconNotify
    ) {
        state.setTrayIconNotify(nextTrayIconNotify);
        setTrayIconNotification(nextTrayIconNotify).catch((error) => {
            console.debug(
                '[shell-notification-dot] set tray icon notification failed:',
                error
            );
        });
    }
    if (
        force ||
        useShellStore.getState().taskbarIconNotify !== nextTaskbarIconNotify
    ) {
        state.setTaskbarIconNotify(nextTaskbarIconNotify);
        setTaskbarOverlayNotification(nextTaskbarIconNotify).catch((error) => {
            console.debug(
                '[shell-notification-dot] set taskbar overlay notification failed:',
                error
            );
        });
    }
}

export function setShellNotificationLayout(
    notificationLayout: NotificationLayout
): void {
    useShellStore.getState().setNotificationLayout(notificationLayout);
    syncShellNotificationDot(true);
}

export function setShellNotificationIconDot(
    notificationIconDot: boolean
): void {
    useShellStore.getState().setNotificationIconDot(notificationIconDot);
    syncShellNotificationDot(true);
}

export function setShellTaskbarIconDot(taskbarIconDot: boolean): void {
    useShellStore.getState().setTaskbarIconDot(taskbarIconDot);
    syncShellNotificationDot(true);
}

export function setShellVrcUnseenNotificationCount(unseenCount: number): void {
    useShellStore.getState().setVrcUnseenNotificationCount(unseenCount);
    syncShellNotificationDot();
}

export function notifyShellMenu(index: string): void {
    if (!index) {
        return;
    }
    useShellStore.getState().notifyMenu(index);
    syncShellNotificationDot();
}

export function removeShellMenuNotify(index: string): void {
    if (!index || !useShellStore.getState().notifiedMenus.includes(index)) {
        return;
    }
    useShellStore.getState().removeNotify(index);
    syncShellNotificationDot();
}

export function clearShellMenuNotifications(): void {
    useShellStore.getState().clearAllNotifications();
    syncShellNotificationDot();
}
