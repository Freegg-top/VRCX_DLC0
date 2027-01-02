import { useTranslation } from 'react-i18next';

import { BoopEmojiDialog } from '../../BoopEmojiDialog';
import { InviteMessageDialog } from '../../InviteMessageDialog';
import { CurrentUserSocialStatusDialog } from '../UserSelfEditDialogs';
import type { useUserDialogActions } from '../useUserDialogActions';
import type { useUserDialogMemoState } from '../useUserDialogMemoState';
import type { useUserDialogSelfActions } from '../useUserDialogSelfActions';
import { UserDialogGroupInviteDialog } from './UserDialogGroupInviteDialog';
import { UserDialogGroupQuickModerationDialog } from './UserDialogGroupQuickModerationDialog';
import { UserNoteMemoDialog } from './UserNoteMemoDialog';
import { UserReportDialog } from './UserReportDialog';
import { UserVrchatAccountDialog } from './UserVrchatAccountDialog';

type UserActionsState = ReturnType<typeof useUserDialogActions>;
type SelfActionsState = ReturnType<typeof useUserDialogSelfActions>;

type UserDialogContentDialogsProps = {
    vrchatAccountDialog: {
        open: boolean;
        onOpenChange: (open: boolean) => void;
        currentUserId: string;
        contentFilters: unknown;
        hideContentFilterSettings: boolean;
    };
    actionStatus: string;
    boopDialog: {
        request: UserActionsState['boopDialogRequest'];
        isLocalUserVrcPlusSupporter: boolean;
        onOpenChange: UserActionsState['handleBoopDialogOpenChange'];
        onSend: UserActionsState['sendUserBoopEmoji'];
    };
    groupQuickModerationDialog: {
        open: boolean;
        endpoint: string;
        currentUserId: string;
        targetUserId: string;
        targetLabel?: string;
        targetImageUrl: string;
        onOpenChange: (open: boolean) => void;
        onDetailedManagement: (groupId: string) => void;
    };
    groupInviteDialog: {
        open: boolean;
        endpoint: string;
        currentUserId: string;
        targetUserId: string;
        targetLabel?: string;
        onOpenChange: (open: boolean) => void;
    };
    noteMemoDialog: ReturnType<typeof useUserDialogMemoState>['memoDialog'];
    reportDialog: {
        open: boolean;
        targetUserId: string;
        targetLabel?: string;
        onOpenChange: (open: boolean) => void;
    };
    socialStatusDialog: SelfActionsState['socialStatusDialog'];
    inviteMessageDialog: {
        request: UserActionsState['inviteMessageRequest'];
        onOpenChange: UserActionsState['handleInviteMessageDialogOpenChange'];
        normalizedCurrentUserId: string;
        currentEndpoint: string;
        allowImageUpload: boolean;
        targetLabel?: string;
        onUse: UserActionsState['selectInviteMessage'];
    };
};

export function UserDialogContentDialogs({
    vrchatAccountDialog,
    actionStatus,
    boopDialog,
    groupInviteDialog,
    groupQuickModerationDialog,
    noteMemoDialog,
    reportDialog,
    socialStatusDialog,
    inviteMessageDialog
}: UserDialogContentDialogsProps) {
    const { t } = useTranslation();

    return (
        <>
            <UserNoteMemoDialog
                open={noteMemoDialog.open}
                targetLabel={noteMemoDialog.targetLabel}
                note={noteMemoDialog.note}
                memo={noteMemoDialog.memo}
                saving={noteMemoDialog.saving}
                onOpenChange={noteMemoDialog.onOpenChange}
                onNoteChange={noteMemoDialog.onNoteChange}
                onMemoChange={noteMemoDialog.onMemoChange}
                onCancel={noteMemoDialog.onCancel}
                onSave={noteMemoDialog.onSave}
            />
            <CurrentUserSocialStatusDialog
                controller={socialStatusDialog}
                actionStatus={actionStatus}
            />
            <InviteMessageDialog
                open={Boolean(inviteMessageDialog.request)}
                onOpenChange={inviteMessageDialog.onOpenChange}
                currentUserId={
                    inviteMessageDialog.request?.context?.messageOwnerUserId ||
                    inviteMessageDialog.normalizedCurrentUserId
                }
                endpoint={
                    inviteMessageDialog.request?.context?.endpoint ||
                    inviteMessageDialog.currentEndpoint
                }
                messageType={
                    inviteMessageDialog.request?.messageType || 'message'
                }
                targetLabel={
                    inviteMessageDialog.request?.context?.targetLabel ||
                    inviteMessageDialog.targetLabel ||
                    t('dialog.user.label.this_user')
                }
                // 老版 VRCX 的做法：选消息时可以直接改这条消息的内容（改的是对应槽位里保存的消息），
                // 不用再去「工具 → 编辑邀请消息」里改。
                allowEdit
                allowImageUpload={Boolean(inviteMessageDialog.allowImageUpload)}
                onUse={inviteMessageDialog.onUse}
            />
            <BoopEmojiDialog
                open={Boolean(boopDialog.request)}
                isLocalUserVrcPlusSupporter={
                    boopDialog.isLocalUserVrcPlusSupporter
                }
                targetLabel={
                    boopDialog.request?.targetLabel ||
                    t('dialog.user.label.this_user')
                }
                sendDisabled={actionStatus !== 'idle'}
                onOpenChange={boopDialog.onOpenChange}
                onSend={boopDialog.onSend}
            />
            <UserDialogGroupInviteDialog
                open={Boolean(groupInviteDialog.open)}
                endpoint={groupInviteDialog.endpoint}
                currentUserId={groupInviteDialog.currentUserId}
                targetUserId={groupInviteDialog.targetUserId}
                targetLabel={groupInviteDialog.targetLabel}
                onOpenChange={groupInviteDialog.onOpenChange}
            />
            <UserDialogGroupQuickModerationDialog
                open={Boolean(groupQuickModerationDialog.open)}
                endpoint={groupQuickModerationDialog.endpoint}
                currentUserId={groupQuickModerationDialog.currentUserId}
                targetUserId={groupQuickModerationDialog.targetUserId}
                targetLabel={groupQuickModerationDialog.targetLabel}
                targetImageUrl={groupQuickModerationDialog.targetImageUrl}
                onOpenChange={groupQuickModerationDialog.onOpenChange}
                onDetailedManagement={
                    groupQuickModerationDialog.onDetailedManagement
                }
            />
            <UserReportDialog
                open={reportDialog.open}
                targetUserId={reportDialog.targetUserId}
                targetLabel={reportDialog.targetLabel}
                onOpenChange={reportDialog.onOpenChange}
            />
            <UserVrchatAccountDialog {...vrchatAccountDialog} />
        </>
    );
}
