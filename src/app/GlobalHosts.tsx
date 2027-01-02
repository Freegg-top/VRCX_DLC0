import { AppToaster } from '@/components/hosts/AppToaster';
import { BackgroundRouteResumeHost } from '@/components/hosts/BackgroundRouteResumeHost';
import { CommunityThemeSafetyHost } from '@/components/hosts/CommunityThemeSafetyHost';
import { DialogHost } from '@/components/hosts/DialogHost';
import { FriendProfileLoadHost } from '@/components/hosts/FriendProfileLoadHost';
import { LaunchDialogHost } from '@/components/hosts/LaunchDialogHost';
import { LinuxRenderingTrialHost } from '@/components/hosts/LinuxRenderingTrialHost';
import { ModalHost } from '@/components/hosts/ModalHost';
import { PostUpdateChangelogToastHost } from '@/components/hosts/PostUpdateChangelogToastHost';
import { PreviousInstancesDialogHost } from '@/components/hosts/PreviousInstancesDialogHost';
import { SystemDialogsHost } from '@/components/hosts/SystemDialogsHost';
import { ToolsDialogsHost } from '@/components/hosts/ToolsDialogsHost';
import { AggregateIdentityPanel } from '@/features/accounts-aggregate/AggregateIdentityPanel';
import { AddAccountDialog } from '@/features/accounts/AddAccountDialog';
import { AnnualRecapHost } from '@/features/annual-recap/AnnualRecapHost';
import { AssistantDialogHost } from '@/features/assistant/AssistantDialogHost';
import { WebsiteLoginDialogHost } from '@/features/freegg-parse/music-parse/WebsiteLoginDialogHost';
import { LinkParseDialogHost } from '@/features/link-parse/LinkParseDialogHost';
import { MediaAutoPauseHost } from '@/features/media-auto-pause/MediaAutoPauseHost';
import { LocalNowPlayingBridge } from '@/features/netease-music/mini/LocalNowPlayingBridge';
import { NeteasePlayerHost } from '@/features/netease-music/player';
import { VrcNotificationCenterHost } from '@/features/notifications/VrcNotificationCenterHost';
import { ChannelHost } from '@/features/party/ChannelHost';
import { PrivacyLockDialogHost } from '@/features/privacy-lock/PrivacyLockDialogHost';
import { PrivacyLockOverlay } from '@/features/privacy-lock/PrivacyLockOverlay';
import { CommunityThemeUpdateToastHost } from '@/features/themes/CommunityThemeUpdateToastHost';
import { FreeStoreItemNoticeHost } from '@/features/vrchat-store/free-store/FreeStoreItemNoticeHost';
import { VrchatStoreDialogHost } from '@/features/vrchat-store/VrchatStoreDialogHost';

import { TextContextMenuHost } from './TextContextMenuHost';

export function GlobalHosts() {
    return (
        <>
            <AppToaster />
            <CommunityThemeSafetyHost />
            <CommunityThemeUpdateToastHost />
            <BackgroundRouteResumeHost />
            <ModalHost />
            <DialogHost />
            <AddAccountDialog />
            <AggregateIdentityPanel />
            <LinuxRenderingTrialHost />
            <FriendProfileLoadHost />
            <VrcNotificationCenterHost />
            <PostUpdateChangelogToastHost />
            <LaunchDialogHost />
            <PreviousInstancesDialogHost />
            <SystemDialogsHost />
            <ToolsDialogsHost />
            <AssistantDialogHost />
            <AnnualRecapHost />
            <PrivacyLockDialogHost />
            <PrivacyLockOverlay />
            {/* 商城 / 免费物品提示：对话框本体在 features 里（components 禁止 import features）。 */}
            <VrchatStoreDialogHost />
            <FreeStoreItemNoticeHost />
            {/* 「解析链接」弹窗：小B站 / 网易云 / 媒体库的入口共用，全局只挂一次。 */}
            <LinkParseDialogHost />
            {/* freegg 网站账号登录：媒体工具里「登录网站账号」的入口共用。 */}
            <WebsiteLoginDialogHost />
            {/* 玩 VRChat 自动暂停：先于网易云播放宿主挂载，启动时就能拦住恢复队列的歌词请求。 */}
            <MediaAutoPauseHost />
            {/* 网易云播放核心挂在应用层：离开网易云页面、把窗口收进托盘后音乐继续播。 */}
            <NeteasePlayerHost />
            {/* 把正在播放的歌同步给底栏：在任何页面都能看到并控制播放。 */}
            <LocalNowPlayingBridge />
            {/* 频道：控制器生命周期、在线好友定时刷新、操作失败提示（顶栏胶囊在标题栏里）。 */}
            <ChannelHost />
            {/* 全局文字右键菜单：复制 / 粘贴 / 快捷搜索，全应用只挂一次。 */}
            <TextContextMenuHost />
        </>
    );
}
