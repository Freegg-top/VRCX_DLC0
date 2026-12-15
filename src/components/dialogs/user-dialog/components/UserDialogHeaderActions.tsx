import {
    BanIcon,
    EyeIcon,
    EyeOffIcon,
    FlagIcon,
    HandIcon,
    HistoryIcon,
    MailPlusIcon,
    MailQuestionIcon,
    MessageSquarePlusIcon,
    MessageSquareTextIcon,
    MessageSquareXIcon,
    MousePointerClickIcon,
    NotebookPenIcon,
    PencilIcon,
    RefreshCwIcon,
    RotateCcwIcon,
    ScanEyeIcon,
    SettingsIcon,
    ShieldAlertIcon,
    ShieldIcon,
    UserIcon,
    UserCheckIcon,
    UserCogIcon,
    UserPlusIcon,
    UserRoundMinusIcon,
    UserXIcon,
    UsersRoundIcon,
    VolumeXIcon,
    XIcon
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useAccountBoundActionLock } from '@/components/accounts/accountBoundActionLock';
import { FavoriteActionSub } from '@/components/favorites/FavoriteActionMenu';

import {
    EntityActionDropdown,
    EntityActionItem,
    EntityActionSeparator,
    EntityActionSub
} from '../../EntityDialogScaffold';
import { useUserDialogThemeColors } from '../userDialogThemeContext';
import type {
    UserHeaderCommands,
    UserHeaderModel
} from './UserDialogHeaderSection';

type UserActionMenuModel = Pick<
    UserHeaderModel,
    | 'profile'
    | 'loadStatus'
    | 'actionStatus'
    | 'moderationState'
    | 'extendedModerationState'
    | 'avatarOverrideState'
    | 'isCurrentUser'
    | 'isFriend'
    | 'isWatched'
    | 'watchStatus'
    | 'friendRequestState'
    | 'canInviteFromCurrentLocation'
    | 'currentUserAccountStanding'
    | 'currentUserBoopingEnabled'
    | 'currentAvatarTarget'
    | 'fallbackAvatarTarget'
    | 'recentDialogShortcut'
>;

type UserActionMenuCommands = Pick<
    UserHeaderCommands,
    | 'onRefresh'
    | 'onEditMemo'
    | 'onShowAvatarAuthor'
    | 'onOpenFallbackAvatar'
    | 'onEditSelfStatus'
    | 'onEditSelfProfile'
    | 'onFriendRequest'
    | 'onInvite'
    | 'onInviteMessage'
    | 'onInviteRequest'
    | 'onInviteRequestMessage'
    | 'onBoop'
    | 'onUnfriend'
    | 'onInviteToGroup'
    | 'onGroupModeration'
    | 'onShowInstanceHistory'
    | 'onModeration'
    | 'onAvatarOverride'
    | 'onExtendedModeration'
    | 'onReportUser'
    | 'onShowVrchatAccount'
    | 'onToggleWatch'
>;

function AccountStandingAlertIcon() {
    return <ShieldAlertIcon className="text-amber-500" />;
}

export function UserDialogHeaderActions({
    actionMenuModel: model,
    actionMenuCommands: commands
}: {
    actionMenuModel: UserActionMenuModel;
    actionMenuCommands: UserActionMenuCommands;
}) {
    const { t } = useTranslation();
    const {
        profile,
        loadStatus,
        actionStatus,
        moderationState,
        extendedModerationState,
        avatarOverrideState,
        isCurrentUser,
        isFriend,
        isWatched,
        watchStatus,
        friendRequestState,
        canInviteFromCurrentLocation,
        currentUserAccountStanding,
        currentUserBoopingEnabled,
        currentAvatarTarget,
        fallbackAvatarTarget,
        recentDialogShortcut
    } = model;
    const {
        onRefresh,
        onEditMemo,
        onShowAvatarAuthor,
        onOpenFallbackAvatar,
        onEditSelfStatus,
        onEditSelfProfile,
        onFriendRequest,
        onInvite,
        onInviteMessage,
        onInviteRequest,
        onInviteRequestMessage,
        onBoop,
        onUnfriend,
        onInviteToGroup,
        onGroupModeration,
        onShowInstanceHistory,
        onModeration,
        onAvatarOverride,
        onExtendedModeration,
        onReportUser,
        onShowVrchatAccount,
        onToggleWatch
    } = commands;
    const isBusy = loadStatus === 'running' || actionStatus !== 'idle';
    const accountStandingAlert =
        isCurrentUser &&
        Boolean(currentUserAccountStanding) &&
        currentUserAccountStanding !== 'good';
    // 聚合态只读（用户定案）：资料卡动作区里所有必须绑定账号身份的动作
    // （好友请求 / 邀请 / Boop / 群组 / 屏蔽 / 关注 / 收藏 / 删好友 / 举报 /
    //  改自己的状态与资料 / 备注）全部禁用 + 提示「聚焦账号后可用」。
    // 纯导航 / 只读项（刷新、看作者、看模型、看历史实例、看账号页）不受影响。
    const { locked: accountActionsLocked, lockHint } =
        useAccountBoundActionLock();
    const actionsDisabled = actionStatus !== 'idle' || accountActionsLocked;
    const lockedTitle = lockHint || undefined;
    const hasAvatarOverride =
        avatarOverrideState.hideAvatar || avatarOverrideState.showAvatar;
    // 老版「…」按钮是描边图标按钮：图标色取玩家主题的 iconColor（没有主题色时保持默认）。
    const themeColors = useUserDialogThemeColors();
    const triggerStyle = themeColors?.iconColor
        ? { color: themeColors.iconColor }
        : undefined;

    return (
        <>
            <EntityActionDropdown
                busy={isBusy}
                dangerous={moderationState.block}
                indicator={
                    friendRequestState.incoming ||
                    friendRequestState.outgoing ||
                    accountStandingAlert
                }
                triggerStyle={triggerStyle}
            >
                {accountActionsLocked ? (
                    <div
                        data-account-bound-actions-hint=""
                        className="text-muted-foreground px-1.5 py-1 text-xs"
                    >
                        {lockHint}
                    </div>
                ) : null}
                {!isCurrentUser ? (
                    <>
                        <FavoriteActionSub
                            kind="friend"
                            entityId={profile.id ?? ''}
                            entity={profile}
                            localOnly={!isFriend}
                        />
                        {/* 仅非好友可关注；好友已由 friend 徽章表达关系。
                            位于收藏子菜单正下方（用户定案 2026-12-08）。 */}
                        {!isFriend ? (
                            <EntityActionItem
                                title={lockedTitle}
                                icon={ScanEyeIcon}
                                // 关注列表未就绪（加载中/加载失败回到 idle）时禁用，防止把关注点反。
                                disabled={
                                    actionsDisabled || watchStatus !== 'ready'
                                }
                                onClick={onToggleWatch}
                            >
                                {t(
                                    isWatched
                                        ? 'dialog.user.actions.unwatch'
                                        : 'dialog.user.actions.watch'
                                )}
                            </EntityActionItem>
                        ) : null}
                        <EntityActionSeparator />
                    </>
                ) : null}
                <EntityActionItem
                    icon={RefreshCwIcon}
                    disabled={loadStatus === 'running'}
                    onClick={onRefresh}
                >
                    {t('common.actions.refresh')}
                </EntityActionItem>
                <EntityActionItem
                    icon={NotebookPenIcon}
                    title={lockedTitle}
                    disabled={accountActionsLocked}
                    onClick={onEditMemo}
                >
                    {t('dialog.user.actions.edit_note_memo')}
                </EntityActionItem>
                {currentAvatarTarget ? (
                    <EntityActionItem
                        icon={UserIcon}
                        onClick={() => {
                            onShowAvatarAuthor();
                        }}
                    >
                        {t('dialog.user.actions.show_avatar_author')}
                    </EntityActionItem>
                ) : null}
                {fallbackAvatarTarget ? (
                    <EntityActionItem
                        icon={UserIcon}
                        onClick={onOpenFallbackAvatar}
                    >
                        {t('dialog.user.actions.show_fallback_avatar')}
                    </EntityActionItem>
                ) : null}
                {!isCurrentUser ? (
                    <EntityActionItem
                        icon={HistoryIcon}
                        onClick={onShowInstanceHistory}
                    >
                        {t('dialog.user.actions.show_previous_instances')}
                    </EntityActionItem>
                ) : null}
                {isCurrentUser ? (
                    <>
                        <EntityActionSeparator />
                        <EntityActionItem
                            title={lockedTitle}
                            icon={PencilIcon}
                            disabled={actionsDisabled}
                            onClick={onEditSelfStatus}
                        >
                            {t('dialog.user.action.edit_social_status')}
                        </EntityActionItem>
                        <EntityActionItem
                            title={lockedTitle}
                            icon={PencilIcon}
                            disabled={actionsDisabled}
                            onClick={onEditSelfProfile}
                        >
                            {t('dialog.user.actions.edit_profile')}
                        </EntityActionItem>
                        <EntityActionItem
                            icon={
                                accountStandingAlert
                                    ? AccountStandingAlertIcon
                                    : UserCogIcon
                            }
                            onClick={onShowVrchatAccount}
                        >
                            {t('dialog.user.actions.vrchat_account')}
                        </EntityActionItem>
                    </>
                ) : null}
                {!isCurrentUser ? (
                    <>
                        <EntityActionSeparator />
                        {!isFriend && friendRequestState.incoming ? (
                            <>
                                <EntityActionItem
                                    title={lockedTitle}
                                    icon={UserCheckIcon}
                                    disabled={actionsDisabled}
                                    onClick={() => onFriendRequest('accept')}
                                >
                                    {t(
                                        'dialog.user.actions.accept_friend_request'
                                    )}
                                </EntityActionItem>
                                <EntityActionItem
                                    title={lockedTitle}
                                    icon={UserXIcon}
                                    destructive
                                    disabled={actionsDisabled}
                                    onClick={() => onFriendRequest('decline')}
                                >
                                    {t(
                                        'dialog.user.actions.decline_friend_request'
                                    )}
                                </EntityActionItem>
                            </>
                        ) : !isFriend && friendRequestState.outgoing ? (
                            <EntityActionItem
                                title={lockedTitle}
                                icon={XIcon}
                                disabled={actionsDisabled}
                                onClick={() => onFriendRequest('cancel')}
                            >
                                {t('dialog.user.actions.cancel_friend_request')}
                            </EntityActionItem>
                        ) : !isFriend ? (
                            <EntityActionItem
                                title={lockedTitle}
                                icon={UserPlusIcon}
                                shortcut={recentDialogShortcut(
                                    'Send Friend Request'
                                )}
                                disabled={actionsDisabled}
                                onClick={() => onFriendRequest('send')}
                            >
                                {t('dialog.user.actions.send_friend_request')}
                            </EntityActionItem>
                        ) : null}
                        {isFriend ? (
                            <>
                                <EntityActionItem
                                    title={lockedTitle}
                                    icon={MailPlusIcon}
                                    shortcut={recentDialogShortcut('Invite')}
                                    disabled={
                                        actionsDisabled ||
                                        !canInviteFromCurrentLocation
                                    }
                                    onClick={onInvite}
                                >
                                    {t('dialog.user.actions.invite')}
                                </EntityActionItem>
                                <EntityActionItem
                                    title={lockedTitle}
                                    icon={MessageSquarePlusIcon}
                                    shortcut={recentDialogShortcut(
                                        'Invite Message'
                                    )}
                                    disabled={
                                        actionsDisabled ||
                                        !canInviteFromCurrentLocation
                                    }
                                    onClick={onInviteMessage}
                                >
                                    {t('dialog.invite_message.header')}
                                </EntityActionItem>
                                <EntityActionItem
                                    title={lockedTitle}
                                    icon={MailQuestionIcon}
                                    shortcut={recentDialogShortcut(
                                        'Request Invite'
                                    )}
                                    disabled={actionsDisabled}
                                    onClick={onInviteRequest}
                                >
                                    {t('dialog.user.actions.request_invite')}
                                </EntityActionItem>
                                <EntityActionItem
                                    title={lockedTitle}
                                    icon={MessageSquareTextIcon}
                                    shortcut={recentDialogShortcut(
                                        'Request Invite Message'
                                    )}
                                    disabled={actionsDisabled}
                                    onClick={onInviteRequestMessage}
                                >
                                    {t('dialog.invite_request_message.header')}
                                </EntityActionItem>
                                <EntityActionItem
                                    title={lockedTitle}
                                    icon={MousePointerClickIcon}
                                    disabled={
                                        actionsDisabled ||
                                        !currentUserBoopingEnabled
                                    }
                                    onClick={onBoop}
                                >
                                    {t('dialog.user.actions.send_boop')}
                                </EntityActionItem>
                            </>
                        ) : null}
                        <EntityActionSeparator />
                        <EntityActionSub
                            icon={UsersRoundIcon}
                            label={t('dialog.user.actions.group_actions')}
                            disabled={actionsDisabled}
                        >
                            <EntityActionItem
                                title={lockedTitle}
                                icon={UsersRoundIcon}
                                disabled={actionsDisabled}
                                onClick={() => {
                                    onInviteToGroup();
                                }}
                            >
                                {t('dialog.user.actions.invite_to_group')}
                            </EntityActionItem>
                            <EntityActionItem
                                title={lockedTitle}
                                icon={SettingsIcon}
                                disabled={actionsDisabled}
                                onClick={onGroupModeration}
                            >
                                {t('dialog.user.actions.group_moderation')}
                            </EntityActionItem>
                        </EntityActionSub>
                        <EntityActionSub
                            icon={ShieldIcon}
                            label={t('dialog.user.actions.moderation_actions')}
                            disabled={actionsDisabled}
                        >
                            <EntityActionItem
                                title={lockedTitle}
                                icon={BanIcon}
                                destructive={!moderationState.block}
                                disabled={
                                    actionsDisabled ||
                                    (!moderationState.block &&
                                        Boolean(profile.$isModerator))
                                }
                                onClick={() =>
                                    onModeration(
                                        'block',
                                        !moderationState.block
                                    )
                                }
                            >
                                {t(
                                    moderationState.block
                                        ? 'dialog.user.actions.moderation_unblock'
                                        : 'dialog.user.actions.moderation_block'
                                )}
                            </EntityActionItem>
                            <EntityActionItem
                                title={lockedTitle}
                                icon={VolumeXIcon}
                                disabled={
                                    actionsDisabled ||
                                    (!moderationState.mute &&
                                        Boolean(profile.$isModerator))
                                }
                                onClick={() =>
                                    onModeration('mute', !moderationState.mute)
                                }
                            >
                                {t(
                                    moderationState.mute
                                        ? 'dialog.user.actions.moderation_unmute'
                                        : 'dialog.user.actions.moderation_mute'
                                )}
                            </EntityActionItem>
                            {hasAvatarOverride ? (
                                <EntityActionItem
                                    title={lockedTitle}
                                    icon={RotateCcwIcon}
                                    disabled={actionsDisabled}
                                    onClick={() =>
                                        onAvatarOverride?.(
                                            avatarOverrideState.hideAvatar
                                                ? 'hideAvatar'
                                                : 'showAvatar'
                                        )
                                    }
                                >
                                    {t(
                                        'dialog.user.actions.reset_avatar_visibility'
                                    )}
                                </EntityActionItem>
                            ) : (
                                <>
                                    <EntityActionItem
                                        title={lockedTitle}
                                        icon={EyeOffIcon}
                                        disabled={actionsDisabled}
                                        onClick={() =>
                                            onAvatarOverride?.('hideAvatar')
                                        }
                                    >
                                        {t(
                                            'dialog.user.actions.moderation_hide_avatar'
                                        )}
                                    </EntityActionItem>
                                    <EntityActionItem
                                        title={lockedTitle}
                                        icon={EyeIcon}
                                        disabled={actionsDisabled}
                                        onClick={() =>
                                            onAvatarOverride?.('showAvatar')
                                        }
                                    >
                                        {t(
                                            'dialog.user.actions.moderation_show_avatar'
                                        )}
                                    </EntityActionItem>
                                </>
                            )}
                            <EntityActionItem
                                title={lockedTitle}
                                icon={HandIcon}
                                disabled={actionsDisabled}
                                onClick={() =>
                                    onExtendedModeration?.(
                                        'interactOff',
                                        !extendedModerationState.interactOff
                                    )
                                }
                            >
                                {t(
                                    extendedModerationState.interactOff
                                        ? 'dialog.user.actions.moderation_enable_avatar_interaction'
                                        : 'dialog.user.actions.moderation_disable_avatar_interaction'
                                )}
                            </EntityActionItem>
                            <EntityActionItem
                                title={lockedTitle}
                                icon={MessageSquareXIcon}
                                disabled={actionsDisabled}
                                onClick={() =>
                                    onExtendedModeration?.(
                                        'muteChat',
                                        !extendedModerationState.muteChat
                                    )
                                }
                            >
                                {t(
                                    extendedModerationState.muteChat
                                        ? 'dialog.user.actions.moderation_enable_chatbox'
                                        : 'dialog.user.actions.moderation_disable_chatbox'
                                )}
                            </EntityActionItem>
                        </EntityActionSub>
                        <EntityActionSeparator />
                        {isFriend ? (
                            <EntityActionItem
                                title={lockedTitle}
                                icon={UserRoundMinusIcon}
                                destructive
                                disabled={actionsDisabled}
                                onClick={onUnfriend}
                            >
                                {t('dialog.user.actions.unfriend')}
                            </EntityActionItem>
                        ) : null}
                        <EntityActionItem
                            title={lockedTitle}
                            icon={FlagIcon}
                            destructive
                            disabled={actionsDisabled}
                            onClick={onReportUser}
                        >
                            {t('dialog.user.actions.report_user')}
                        </EntityActionItem>
                    </>
                ) : null}
            </EntityActionDropdown>
        </>
    );
}
