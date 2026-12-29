import {
    CopyIcon,
    EyeIcon,
    EyeOffIcon,
    ExternalLinkIcon,
    GlobeIcon,
    UserIcon,
    UsersIcon
} from 'lucide-react';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { useAccountBoundActionLock } from '@/components/accounts/accountBoundActionLock';
import { AccountSigil } from '@/components/accounts/AccountSigil';
import { useAccountIdentity } from '@/components/accounts/useAccounts';
import { DataTableSortButton } from '@/components/data-table/DataTableSortButton';
import {
    LogFilterMenuItems,
    type LogFilterCommands
} from '@/components/data-table/LogFilterContextMenu';
import { DeferredContextMenu } from '@/components/DeferredContextMenu';
import { FeedDetailCell } from '@/components/feed/FeedDetailCell';
import {
    isUnknownFeedUserDisplayName,
    normalizeFeedId as normalizeId,
    resolveFeedUserDisplayName,
    resolveFeedUserId,
    unknownFeedUserDisplayName
} from '@/components/feed/feedRows';
import type {
    FeedFriendActions,
    FeedFriendActionTarget,
    FeedRow
} from '@/components/feed/feedTypes';
import { FeedWatchedBadge } from '@/components/feed/FeedWatchedBadge';
import { useIsWatchedFeedUser } from '@/components/feed/useWatchedFeedBadge';
import { LaunchModeContextMenuGroup } from '@/components/launch/LaunchModeContextMenuGroup';
import { resolveFriendPresenceLocation } from '@/domain/friends/presence';
import { useKnownUserFact } from '@/lib/useKnownUser';
import { cn } from '@/lib/utils';
import userProfileRepository from '@/repositories/userProfileRepository';
import { resolveActingUserId } from '@/services/actingIdentityService';
import { copyTextToClipboard } from '@/services/clipboardService';
import {
    openGroupDialog,
    openUserDialog,
    openWorldDialog
} from '@/services/dialogService';
import { userImage } from '@/services/entityMediaService';
import { parseLocation } from '@/shared/utils/location';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { usePreferencesStore } from '@/state/preferencesStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Avatar, AvatarFallback, AvatarImage } from '@/ui/shadcn/avatar';
import { Button } from '@/ui/shadcn/button';
import {
    ContextMenuContent,
    ContextMenuGroup,
    ContextMenuItem,
    ContextMenuSeparator
} from '@/ui/shadcn/context-menu';

import {
    FEED_ROW_OWNER_UNRESOLVED_MESSAGE,
    resolveFeedRowOwnerUserId,
    sessionActionGateApplies
} from '../feedRowActionIdentity';
import { FeedExpandedRow } from './FeedExpandedRow';

async function copyFeedText(text: string, successMessage: string) {
    const value = text.trim();
    if (!value) {
        return;
    }
    await copyTextToClipboard(value, { successMessage });
}

/**
 * 聚合态菜单里的「执行账号」提示。
 *
 * 聚合视图里这一组动作会严格以**该行所属账号**执行（不需要先聚焦），
 * 所以菜单里必须点名 —— 与来源列同一套纹章；账号不在注册表时只显示 id。
 * 不新增 i18n 键：只展示账号自己的名字。
 */
function FeedActionAccountHint({ ownerUserId }: { ownerUserId: string }) {
    const identity = useAccountIdentity(ownerUserId);
    const account = useAccountRegistryStore(
        (state) => state.accountsById[ownerUserId] ?? null
    );
    const label =
        account?.displayName || account?.username || ownerUserId || '';

    return (
        <div
            data-feed-action-account={ownerUserId}
            className="text-muted-foreground flex items-center gap-1.5 px-1.5 py-1 text-xs"
        >
            {identity ? (
                <AccountSigil identity={identity} size={14} label={label} />
            ) : null}
            <span className="truncate">{label}</span>
        </div>
    );
}

function FeedUserLink({
    actions,
    avatarSize = 28,
    cachedDisplayName = '',
    className = '',
    filterCommands,
    row,
    showAvatar = false
}: {
    actions: FeedFriendActions;
    avatarSize?: number;
    cachedDisplayName?: string;
    className?: string;
    filterCommands?: LogFilterCommands;
    row: FeedRow;
    showAvatar?: boolean;
}) {
    const { t } = useTranslation();
    const userId = resolveFeedUserId(row);
    const currentEndpoint = useRuntimeStore(
        (state) => state.auth.currentUserEndpoint
    );
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const friend = useFriendRosterStore((state) =>
        userId ? state.friendsById[userId] || null : null
    );
    const knownUser = useKnownUserFact(userId, { endpoint: currentEndpoint });
    const displayUser = friend
        ? {
              ...knownUser,
              ...friend,
              displayName: friend.displayName || knownUser?.displayName,
              username: friend.username || knownUser?.username
          }
        : knownUser;
    const displayName = resolveFeedUserDisplayName(
        row,
        displayUser,
        cachedDisplayName
    );
    const location = resolveFriendPresenceLocation(friend || knownUser, {
        preferTraveling: true
    });
    const parsedLocation = parseLocation(location);
    const worldTarget = parsedLocation.worldId || '';
    const worldDialogTarget =
        parsedLocation.isRealInstance && parsedLocation.tag
            ? parsedLocation.tag
            : worldTarget;
    const groupTarget = parsedLocation.groupId || '';
    // 聚合态（用户定案）：邀请 / 请求邀请 / Boop 的身份由**数据行**唯一确定 ——
    // 严格以该行所属账号执行（不需要先聚焦）；行 owner 缺失时拒绝执行，
    // 绝不回退到活跃会话账号。自我邀请的命令没有身份字段，聚合态仍锁定。
    const { locked: accountActionsLocked, lockHint: ownerActionHint } =
        useAccountBoundActionLock();
    const rowOwnerUserId = resolveFeedRowOwnerUserId(row);
    const rowOwnerMissing = accountActionsLocked && !rowOwnerUserId;
    const selfUserId = accountActionsLocked
        ? rowOwnerUserId
        : normalizeId(currentUserId);
    const isCurrentUser = Boolean(userId && userId === selfUserId);
    // 邀请的位置按 acting 账号解析（聚合态行 owner / 聚焦账号），所以活跃会话的
    // 「当前实例」门只在 acting 账号就是会话账号时才适用。
    const sessionGateApplies = sessionActionGateApplies({
        aggregateLocked: accountActionsLocked,
        focusedActingUserId: resolveActingUserId() || ''
    });
    const canUseFriendLocation = Boolean(
        !isCurrentUser &&
        parsedLocation.isRealInstance &&
        parsedLocation.worldId &&
        parsedLocation.instanceId &&
        actions.canUseFeedFriendLocation(location)
    );
    const isHiddenFromFeed = actions.isFeedUserHidden(userId);
    const hideAllFromFeed = usePreferencesStore(
        (state) => state.feedHiddenUsersHideAll
    );
    // 「关注」徽标只给**非好友的关注玩家**（老项目 Feed 列的行为）；好友不标。
    const isWatchedUser = useIsWatchedFeedUser({
        currentUserId: normalizeId(currentUserId),
        rowOwnerUserId,
        userId
    });
    const showWatchedBadge = Boolean(userId) && !friend && isWatchedUser;

    useEffect(() => {
        if (!userId || !isUnknownFeedUserDisplayName(displayName)) {
            return;
        }

        userProfileRepository.getUserProfile({ userId }).catch((error) => {
            console.debug('[feed] resolve unknown user profile failed:', error);
        });
    }, [currentEndpoint, displayName, userId]);

    const userLabel = displayName || unknownFeedUserDisplayName();
    const imageUrl = showAvatar ? userImage(displayUser || null, 64) : '';
    // 动作目标必须带**行**的 ownerUserId：好友名册记录里没有 owner 字段，
    // 直接用 friend 会把行归属丢掉（聚合态就无从判断「以谁的身份执行」）。
    const actionTarget: FeedFriendActionTarget = friend
        ? { ...row, ...friend, ownerUserId: row?.ownerUserId }
        : row;

    return (
        <DeferredContextMenu
            trigger={
                <Button
                    type="button"
                    variant="ghost"
                    className={cn(
                        'hover:text-content-primary h-auto max-w-full justify-start self-start p-0 text-left font-medium hover:bg-transparent',
                        showAvatar && 'gap-2',
                        className
                    )}
                    disabled={!userId}
                    onClick={() =>
                        openUserDialog({
                            userId,
                            title: userLabel,
                            seedData: displayUser || null
                        })
                    }
                >
                    {showAvatar ? (
                        <Avatar
                            size="default"
                            style={{
                                height: avatarSize,
                                width: avatarSize
                            }}
                        >
                            {imageUrl ? (
                                <AvatarImage src={imageUrl} alt="" />
                            ) : null}
                            <AvatarFallback
                                className={cn(
                                    avatarSize >= 40 ? 'text-xs' : 'text-[10px]'
                                )}
                            >
                                <UserIcon
                                    className={
                                        avatarSize >= 40 ? 'size-4' : 'size-3.5'
                                    }
                                />
                            </AvatarFallback>
                        </Avatar>
                    ) : null}
                    <span
                        className={cn(
                            'truncate',
                            showAvatar ? 'min-w-0 flex-1' : 'max-w-full'
                        )}
                    >
                        {userLabel}
                    </span>
                    {/* 徽标紧跟名字：名字截断、徽标不缩（Badge 自带 shrink-0）。 */}
                    {showWatchedBadge ? (
                        <FeedWatchedBadge className="ml-1" />
                    ) : null}
                </Button>
            }
        >
            <ContextMenuContent className="w-max max-w-[calc(100vw-1rem)] min-w-56">
                <ContextMenuGroup>
                    <ContextMenuItem
                        disabled={!userId}
                        onClick={() =>
                            openUserDialog({
                                userId,
                                title: userLabel,
                                seedData: displayUser || null
                            })
                        }
                    >
                        <UserIcon />
                        {t('table.playerList.user')}
                    </ContextMenuItem>
                    <ContextMenuItem
                        disabled={!worldTarget}
                        onClick={() =>
                            openWorldDialog({
                                worldId: worldDialogTarget,
                                title:
                                    normalizeId(friend?.worldName) ||
                                    worldTarget
                            })
                        }
                    >
                        <GlobeIcon />
                        {t('table.playerList.location')}
                    </ContextMenuItem>
                    <ContextMenuItem
                        disabled={!groupTarget}
                        onClick={() =>
                            openGroupDialog({
                                groupId: groupTarget,
                                title: undefined
                            })
                        }
                    >
                        <UsersIcon />
                        {t('side_panel.groups')}
                    </ContextMenuItem>
                </ContextMenuGroup>
                <ContextMenuSeparator />
                <LaunchModeContextMenuGroup
                    disabled={!canUseFriendLocation}
                    errorMessage={t(
                        'view.feed.toast.failed_to_launch_instance'
                    )}
                    location={location}
                    shortName={parsedLocation.shortName || ''}
                />
                <ContextMenuSeparator />
                <ContextMenuGroup>
                    {/* 自我邀请的命令没有身份字段：聚合态仍锁定，提示留在这一项上方。 */}
                    {accountActionsLocked ? (
                        <div
                            data-account-bound-actions-hint=""
                            className="text-muted-foreground px-1.5 py-1 text-xs"
                        >
                            {ownerActionHint}
                        </div>
                    ) : null}
                    <ContextMenuItem
                        title={ownerActionHint || undefined}
                        disabled={!canUseFriendLocation || accountActionsLocked}
                        onClick={() => {
                            actions.selfInviteFeedFriendLocation(location);
                        }}
                    >
                        <ExternalLinkIcon />
                        {t('dialog.launch.self_invite')}
                    </ContextMenuItem>
                </ContextMenuGroup>
                <ContextMenuSeparator />
                <ContextMenuGroup>
                    {/* 聚合态：这一组动作严格以「该行所属账号」执行，菜单里直接点名。 */}
                    {accountActionsLocked && rowOwnerUserId ? (
                        <FeedActionAccountHint ownerUserId={rowOwnerUserId} />
                    ) : null}
                    {rowOwnerMissing ? (
                        <div
                            data-feed-row-owner-hint=""
                            className="text-muted-foreground px-1.5 py-1 text-xs"
                        >
                            {FEED_ROW_OWNER_UNRESOLVED_MESSAGE}
                        </div>
                    ) : null}
                    <ContextMenuItem
                        title={
                            rowOwnerMissing
                                ? FEED_ROW_OWNER_UNRESOLVED_MESSAGE
                                : undefined
                        }
                        disabled={
                            rowOwnerMissing ||
                            isCurrentUser ||
                            // 身份不是会话账号时（聚合态行 owner / 聚焦非活跃账号），
                            // 活跃会话的「当前实例」门不适用 —— 由 hook 按 acting 账号校验。
                            (sessionGateApplies &&
                                !actions.canSendInviteFromFeed)
                        }
                        onClick={() => {
                            actions.sendFeedFriendInvite(actionTarget);
                        }}
                    >
                        <ExternalLinkIcon />
                        {t('dialog.user.actions.invite')}
                    </ContextMenuItem>
                    <ContextMenuItem
                        title={
                            rowOwnerMissing
                                ? FEED_ROW_OWNER_UNRESOLVED_MESSAGE
                                : undefined
                        }
                        disabled={rowOwnerMissing || isCurrentUser}
                        onClick={() => {
                            actions.requestFeedFriendInvite(actionTarget);
                        }}
                    >
                        <ExternalLinkIcon />
                        {t('dialog.user.actions.request_invite')}
                    </ContextMenuItem>
                    <ContextMenuItem
                        title={
                            rowOwnerMissing
                                ? FEED_ROW_OWNER_UNRESOLVED_MESSAGE
                                : undefined
                        }
                        disabled={
                            rowOwnerMissing ||
                            isCurrentUser ||
                            // Boop 的门保持既有语义（只看是否聚合态）：
                            // 聚焦态的 canBoopFromFeed 仍取活跃会话，本次不改。
                            (!accountActionsLocked && !actions.canBoopFromFeed)
                        }
                        onClick={() => {
                            actions.sendFeedFriendBoop(actionTarget);
                        }}
                    >
                        <ExternalLinkIcon />
                        {t('dialog.user.actions.send_boop')}
                    </ContextMenuItem>
                </ContextMenuGroup>
                <ContextMenuSeparator />
                {!isCurrentUser ? (
                    <>
                        <ContextMenuGroup>
                            <ContextMenuItem
                                disabled={!userId}
                                onClick={() => {
                                    if (!userId) {
                                        return;
                                    }
                                    if (isHiddenFromFeed) {
                                        void actions.removeFeedHiddenUser(
                                            userId
                                        );
                                        return;
                                    }
                                    void actions.addFeedHiddenUser(userId);
                                }}
                            >
                                {isHiddenFromFeed ? (
                                    <EyeIcon />
                                ) : (
                                    <EyeOffIcon />
                                )}
                                {t(
                                    hideAllFromFeed
                                        ? isHiddenFromFeed
                                            ? 'view.feed.context.unhide_user_all'
                                            : 'view.feed.context.hide_user_all'
                                        : isHiddenFromFeed
                                          ? 'view.feed.context.unhide_user'
                                          : 'view.feed.context.hide_user'
                                )}
                            </ContextMenuItem>
                        </ContextMenuGroup>
                        <ContextMenuSeparator />
                    </>
                ) : null}
                <ContextMenuGroup>
                    <ContextMenuItem
                        disabled={!displayName}
                        onClick={() => {
                            copyFeedText(
                                displayName,
                                t('view.feed.dynamic.value_copied', {
                                    value: t('dialog.user.info.display_name')
                                })
                            );
                        }}
                    >
                        <CopyIcon />
                        {t('dialog.user.info.copy_display_name')}
                    </ContextMenuItem>
                </ContextMenuGroup>
                <LogFilterMenuItems
                    commands={filterCommands}
                    target={{ userId, userName: userLabel }}
                />
            </ContextMenuContent>
        </DeferredContextMenu>
    );
}

function FeedUserAvatarButton({
    avatarSize = 32,
    className = '',
    row
}: {
    avatarSize?: number;
    className?: string;
    row: FeedRow;
}) {
    const userId = resolveFeedUserId(row);
    const currentEndpoint = useRuntimeStore(
        (state) => state.auth.currentUserEndpoint
    );
    const friend = useFriendRosterStore((state) =>
        userId ? state.friendsById[userId] || null : null
    );
    const knownUser = useKnownUserFact(userId, { endpoint: currentEndpoint });
    const displayUser = friend
        ? {
              ...knownUser,
              ...friend,
              displayName: friend.displayName || knownUser?.displayName,
              username: friend.username || knownUser?.username
          }
        : knownUser;
    const displayName = resolveFeedUserDisplayName(row, displayUser);

    useEffect(() => {
        if (!userId || !isUnknownFeedUserDisplayName(displayName)) {
            return;
        }

        userProfileRepository.getUserProfile({ userId }).catch((error) => {
            console.debug('[feed] resolve unknown user profile failed:', error);
        });
    }, [currentEndpoint, displayName, userId]);

    const userLabel = displayName || unknownFeedUserDisplayName();
    const imageUrl = userImage(displayUser || null, 64);

    return (
        <Button
            type="button"
            variant="ghost"
            className={cn('h-auto w-auto shrink-0 rounded-full p-0', className)}
            disabled={!userId}
            onClick={() =>
                openUserDialog({
                    userId,
                    title: userLabel,
                    seedData: displayUser || null
                })
            }
        >
            <Avatar
                size="default"
                style={{
                    height: avatarSize,
                    width: avatarSize
                }}
            >
                {imageUrl ? <AvatarImage src={imageUrl} alt="" /> : null}
                <AvatarFallback
                    className={cn(avatarSize >= 40 ? 'text-xs' : 'text-[10px]')}
                >
                    <UserIcon
                        className={avatarSize >= 40 ? 'size-4' : 'size-3.5'}
                    />
                </AvatarFallback>
            </Avatar>
        </Button>
    );
}

export {
    FeedDetailCell,
    FeedExpandedRow,
    FeedUserAvatarButton,
    FeedUserLink,
    DataTableSortButton as SortButton
};
