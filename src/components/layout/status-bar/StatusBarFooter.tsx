import { forwardRef } from 'react';

import { cn } from '@/lib/utils';

import { BackgroundModeButton } from './BackgroundModeButton';
import {
    DataDirMigrationSegment,
    FriendProfileLoadSegment,
    MutualGraphSegment,
    ProfileBackupSegment,
    WorldCollectionImportSegment
} from './BackgroundTaskSegments';
import { ChatboxToggle } from './ChatboxToggle';
import {
    RealtimeConnectionSegment,
    ServersSegment
} from './ConnectionSegments';
import { DesktopWidgetToggle } from './DesktopWidgetToggle';
import { DlcxSegment } from './DlcxSegment';
import { DoNotDisturbMenu } from './DoNotDisturbMenu';
import { GameIsolationToggle } from './GameIsolationToggle';
import {
    InstanceQueueSegment,
    SteamVrSegment,
    VrchatSegment
} from './GameSegments';
import { NowPlayingSegment } from './NowPlayingSegment';
import { OfflineRecordIndicator } from './OfflineRecordIndicator';
import { ProxySegment } from './ProxySegment';
import type { StatusBarFooterProps } from './statusBarTypes';
import { AppUptimeSegment, ClocksSegment } from './TimeSegments';
import { ZoomSegment } from './ZoomSegment';

/**
 * 在共享的 `StatusBarFooterProps` 上补一个简洁模式开关（类型定义文件不在本文件
 * 的改动范围）：渲染时隐藏低频段，不改用户保存的 `visibility`。
 */
type StatusBarFooterComponentProps = StatusBarFooterProps & {
    simpleMode?: boolean;
};

export const StatusBarFooter = forwardRef<
    HTMLElement,
    StatusBarFooterComponentProps
>(function StatusBarFooter(
    {
        appStartedAt,
        className,
        clocks,
        proxyEditorOpen,
        sidebarWindowMode = false,
        simpleMode = false,
        visibility,
        onProxyEditorOpenChange,
        onUpdateClockTimezone,
        ...props
    },
    ref
) {
    // 服务器状态与 WebSocket 拆成两段：普通窗口里 WebSocket 要排在 SteamVR 之后
    // （照旧版 VRCX 的位置），侧边栏窗口里两者仍然挨在一起。
    // 简洁模式下 visibility 已被覆盖（servers=false），侧边栏窗口的「常显」
    // 也让位给覆盖值 —— 两种窗口形态的规则保持一致。
    const servers =
        (!simpleMode && sidebarWindowMode) || visibility.servers ? (
            <ServersSegment />
        ) : null;
    const websocket =
        (!simpleMode && sidebarWindowMode) || visibility.ws ? (
            <RealtimeConnectionSegment />
        ) : null;

    const sessionActions = (
        <>
            {simpleMode ? null : <ChatboxToggle />}
            <DoNotDisturbMenu />
            {simpleMode ? null : <GameIsolationToggle />}
            {simpleMode ? null : <BackgroundModeButton />}
        </>
    );

    if (sidebarWindowMode) {
        return (
            <footer
                ref={ref}
                data-vrcx-0-surface="statusbar"
                className={cn(
                    'vrcx-0-statusbar flex h-8 shrink-0 items-center border-t px-2 text-xs',
                    className
                )}
                {...props}
            >
                {servers}
                {websocket}
                <div className="ml-auto flex shrink-0 items-center">
                    {simpleMode ? null : <DesktopWidgetToggle />}
                    {sessionActions}
                </div>
            </footer>
        );
    }

    return (
        <footer
            ref={ref}
            data-vrcx-0-surface="statusbar"
            className={cn(
                'vrcx-0-statusbar @container/statusbar text-xs backdrop-blur',
                className
            )}
            {...props}
        >
            <div className="flex min-h-6 flex-col gap-1 overflow-hidden @2xl/statusbar:flex-row @2xl/statusbar:items-center @2xl/statusbar:justify-between">
                <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
                    {servers}
                    {visibility.dlcx ? <DlcxSegment /> : null}
                    {visibility.vrchat ? <VrchatSegment /> : null}
                    {visibility.steamvr ? <SteamVrSegment /> : null}
                    {websocket}
                    {visibility.instanceQueue ? <InstanceQueueSegment /> : null}
                    {visibility.nowPlaying ? <NowPlayingSegment /> : null}
                </div>

                <div className="flex shrink-0 items-center justify-end gap-1 overflow-hidden">
                    {/* 后台任务段：只在有任务时出现，简洁模式保留。 */}
                    <DataDirMigrationSegment />
                    <ProfileBackupSegment />
                    <WorldCollectionImportSegment />
                    <FriendProfileLoadSegment />
                    <MutualGraphSegment />
                    {visibility.clocks ? (
                        <ClocksSegment
                            clocks={clocks}
                            onUpdateClockTimezone={onUpdateClockTimezone}
                        />
                    ) : null}
                    {visibility.zoom ? <ZoomSegment /> : null}
                    {visibility.uptime ? (
                        <AppUptimeSegment startedAtMs={appStartedAt} />
                    ) : null}
                    {simpleMode ? null : <DesktopWidgetToggle />}
                    {simpleMode ? null : <OfflineRecordIndicator />}
                    <ProxySegment
                        open={proxyEditorOpen}
                        onOpenChange={onProxyEditorOpenChange}
                    />
                    {sessionActions}
                </div>
            </div>
        </footer>
    );
});
