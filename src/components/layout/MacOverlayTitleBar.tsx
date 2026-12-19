import { usePrivacyLockCovering } from '@/state/privacyLockPhase';
import { useShellStore } from '@/state/shellStore';

import { TitleBarBuildBadge, useTitleBarActions } from './useTitleBarActions';

export function MacOverlayTitleBar() {
    const sidebarWindowMode = useShellStore(
        (state) => state.windowDisplayMode === 'sidebar'
    );
    const {
        actions,
        isSessionReady,
        alwaysOnTopButton,
        sidebarWindowModeButton,
        notificationAction,
        sidebarMoreMenuAction,
        simpleMode
    } = useTitleBarActions('px-2');
    const privacyLockCovering = usePrivacyLockCovering();

    return (
        <>
            <header
                data-app-titlebar="true"
                data-window-sidebar-mode={sidebarWindowMode || undefined}
                data-vrcx-0-surface="mac-titlebar"
                className="vrcx-0-titlebar text-foreground pointer-events-auto relative z-[60] flex h-8 shrink-0 items-center select-none"
            >
                <div
                    data-tauri-drag-region
                    className="flex h-full min-w-0 flex-1 items-center gap-2 pr-2 pl-[76px]"
                >
                    {sidebarWindowMode || simpleMode ? null : (
                        <TitleBarBuildBadge />
                    )}
                    <div
                        data-tauri-drag-region
                        className="h-full min-w-0 flex-1"
                    />
                </div>
                {privacyLockCovering ? null : sidebarWindowMode ? (
                    <div className="flex h-full shrink-0 items-center gap-1 px-2">
                        {isSessionReady ? sidebarMoreMenuAction : null}
                        {notificationAction}
                        {/* 简洁模式只留「切回完整模式」与「还原完整窗口」两个出口。 */}
                        {simpleMode ? null : alwaysOnTopButton}
                        {sidebarWindowModeButton}
                    </div>
                ) : (
                    actions
                )}
            </header>
        </>
    );
}
