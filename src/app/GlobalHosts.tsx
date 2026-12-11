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
import { VrcNotificationCenterHost } from '@/features/notifications/VrcNotificationCenterHost';
import { PrivacyLockDialogHost } from '@/features/privacy-lock/PrivacyLockDialogHost';
import { PrivacyLockOverlay } from '@/features/privacy-lock/PrivacyLockOverlay';
import { CommunityThemeUpdateToastHost } from '@/features/themes/CommunityThemeUpdateToastHost';
import { FreeStoreItemNoticeHost } from '@/features/vrchat-store/free-store/FreeStoreItemNoticeHost';
import { VrchatStoreDialogHost } from '@/features/vrchat-store/VrchatStoreDialogHost';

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
        </>
    );
}
