import {
    BookmarkIcon,
    ClockIcon,
    EraserIcon,
    HistoryIcon,
    SquarePenIcon
} from 'lucide-react';
import type { ComponentType, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { useAccountBoundActionLock } from '@/components/accounts/accountBoundActionLock';
import type { SocialStatusPreset } from '@/components/dialogs/user-dialog/userProfileFields';
import type { SidebarFriendRecord } from '@/components/friends/friendStatusModel';
import { LaunchModeContextMenuGroup } from '@/components/launch/LaunchModeContextMenuGroup';
import type { UserStatus } from '@/platform/tauri/bindings';
import { isActionRecent } from '@/services/recentActionService';
import { userStatusIndicatorClassName } from '@/shared/utils/userStatus';

const statusOptions = [
    { value: 'join me', labelKey: 'dialog.user.status.join_me' },
    { value: 'active', labelKey: 'dialog.user.status.online' },
    { value: 'ask me', labelKey: 'dialog.user.status.ask_me' },
    { value: 'busy', labelKey: 'dialog.user.status.busy' }
] satisfies ReadonlyArray<{ value: UserStatus; labelKey: string }>;

export type StatusPreset = SocialStatusPreset;

export function resolveCurrentUserStatusLabelKey(
    status: string | null | undefined
): string {
    const option = statusOptions.find((row) => row.value === status);
    return option ? option.labelKey : 'dialog.user.status.online';
}

type ContextMenuItemComponent = ComponentType<{
    children?: ReactNode;
    checked?: boolean;
    closeOnClick?: boolean;
    disabled?: boolean;
    /** 禁用原因（聚合态锁定提示）；菜单项禁用时不接收指针事件，另由提示行承担。 */
    title?: string;
    onClick?: () => void;
}>;

type ContextMenuContainerComponent = ComponentType<{
    children?: ReactNode;
}>;

type ContextMenuSubTriggerComponent = ComponentType<{
    children?: ReactNode;
    /** 禁用原因提示（聚合态锁定）。 */
    title?: string;
}>;

type ContextMenuSeparatorComponent = ComponentType;

function statusPresetLabel(
    preset: StatusPreset | null | undefined,
    t: (key: string) => string
) {
    if (preset?.statusDescription) {
        return preset.statusDescription;
    }
    const option = statusOptions.find((row) => row.value === preset?.status);
    return option ? t(option.labelKey) : preset?.status || '';
}

function StatusMenuIcon({ status }: { status: string }) {
    return (
        <span className="mr-2 flex size-4 shrink-0 items-center justify-center">
            <i
                aria-hidden="true"
                className={userStatusIndicatorClassName(status)}
            />
        </span>
    );
}

export function CurrentUserActionItems({
    friend,
    onOpen,
    onChangeStatus,
    onSetStatusDescription,
    onEditSocialStatus,
    onApplyStatusPreset,
    MenuItem,
    CheckboxItem,
    Group,
    Separator,
    Sub,
    SubTrigger,
    SubContent,
    statusPresets = [],
    showOpen = true,
    locked = false,
    lockHint = ''
}: {
    friend: SidebarFriendRecord & { statusHistory?: unknown };
    onOpen?: () => void;
    onChangeStatus?: (status: UserStatus) => void;
    onSetStatusDescription?: (statusDescription: string) => void;
    onEditSocialStatus?: () => void;
    onApplyStatusPreset?: (preset: StatusPreset) => void;
    MenuItem: ContextMenuItemComponent;
    CheckboxItem: ContextMenuItemComponent;
    Group: ContextMenuContainerComponent;
    Separator: ContextMenuSeparatorComponent;
    Sub: ContextMenuContainerComponent;
    SubTrigger: ContextMenuSubTriggerComponent;
    SubContent: ContextMenuContainerComponent;
    statusPresets?: StatusPreset[];
    showOpen?: boolean;
    /**
     * 聚合态锁定：改状态 / 改签名 / 状态预设都必须绑定账号身份。
     * （聚合态自卡通常不出这张菜单；在线账号 < 2 时会退到这条路径，所以仍要锁。）
     */
    locked?: boolean;
    lockHint?: string;
}) {
    const { t } = useTranslation();
    const statusHistory = Array.isArray(friend?.statusHistory)
        ? friend.statusHistory.slice(0, 10)
        : [];
    const lockedTitle = lockHint || undefined;

    return (
        <>
            {locked ? (
                <div
                    data-account-bound-actions-hint=""
                    className="text-muted-foreground px-1.5 py-1 text-xs"
                >
                    {lockHint}
                </div>
            ) : null}
            {showOpen ? (
                <>
                    <Group>
                        <MenuItem onClick={onOpen}>
                            {t('common.actions.view_profile')}
                        </MenuItem>
                    </Group>
                    <Separator />
                </>
            ) : null}
            <Group>
                {statusOptions.map((option) => (
                    <CheckboxItem
                        key={option.value}
                        checked={friend?.status === option.value}
                        closeOnClick
                        disabled={locked}
                        title={lockedTitle}
                        onClick={() => {
                            onChangeStatus?.(option.value);
                        }}
                    >
                        <StatusMenuIcon status={option.value} />
                        {t(option.labelKey)}
                    </CheckboxItem>
                ))}
            </Group>
            <Separator />
            <Group>
                <MenuItem
                    disabled={locked}
                    title={lockedTitle}
                    onClick={onEditSocialStatus}
                >
                    <SquarePenIcon className="mr-2 opacity-70" />
                    {t('dialog.user.action.edit_social_status')}
                </MenuItem>
                {friend?.statusDescription ? (
                    <MenuItem
                        disabled={locked}
                        title={lockedTitle}
                        onClick={() => {
                            onSetStatusDescription?.('');
                        }}
                    >
                        <EraserIcon className="mr-2 opacity-70" />
                        {t('side_panel.status_menu.clear_description')}
                    </MenuItem>
                ) : null}
                {statusHistory.length ? (
                    <Sub>
                        <SubTrigger title={lockedTitle}>
                            <HistoryIcon className="mr-2 opacity-70" />
                            {t('side_panel.status_menu.recently_used')}
                        </SubTrigger>
                        <SubContent>
                            {statusHistory.map((item, index) => (
                                <CheckboxItem
                                    key={`${item}:${index}`}
                                    checked={friend?.statusDescription === item}
                                    closeOnClick
                                    disabled={locked}
                                    title={lockedTitle}
                                    onClick={() => {
                                        onSetStatusDescription?.(String(item));
                                    }}
                                >
                                    <span className="max-w-52 truncate">
                                        {String(item)}
                                    </span>
                                </CheckboxItem>
                            ))}
                        </SubContent>
                    </Sub>
                ) : null}
                {statusPresets.length ? (
                    <Sub>
                        <SubTrigger title={lockedTitle}>
                            <BookmarkIcon className="mr-2 opacity-70" />
                            {t('side_panel.status_menu.presets')}
                        </SubTrigger>
                        <SubContent>
                            {statusPresets.map((preset, index) => (
                                <MenuItem
                                    key={`${preset?.status || 'status'}:${preset?.statusDescription || ''}:${index}`}
                                    disabled={locked}
                                    title={lockedTitle}
                                    onClick={() => {
                                        onApplyStatusPreset?.(preset);
                                    }}
                                >
                                    <StatusMenuIcon
                                        status={preset.status || 'active'}
                                    />
                                    <span className="max-w-52 truncate">
                                        {statusPresetLabel(preset, t)}
                                    </span>
                                </MenuItem>
                            ))}
                        </SubContent>
                    </Sub>
                ) : null}
            </Group>
        </>
    );
}

export function FriendActionItems({
    friend,
    friendLocation,
    canUseFriendLocation,
    canSendInvite,
    canRequestInvite,
    canBoop,
    onOpen,
    onSelfInvite,
    onInvite,
    onRequestInvite,
    onBoop,
    MenuItem,
    Group,
    Separator,
    recentActionVersion = 0
}: {
    friend: SidebarFriendRecord;
    friendLocation: string;
    canUseFriendLocation?: boolean;
    canSendInvite?: boolean;
    canRequestInvite?: boolean;
    canBoop?: boolean;
    onOpen?: () => void;
    onSelfInvite?: (location: string) => void;
    onInvite?: (friend: SidebarFriendRecord) => void;
    onRequestInvite?: (friend: SidebarFriendRecord) => void;
    onBoop?: (friend: SidebarFriendRecord) => void;
    MenuItem: ContextMenuItemComponent;
    Group: ContextMenuContainerComponent;
    Separator: ContextMenuSeparatorComponent;
    recentActionVersion?: number;
}) {
    const { t } = useTranslation();
    // 聚合态只读：邀请 / 请求邀请 / Boop / 自我邀请都必须绑定账号身份。
    const { locked: accountActionsLocked, lockHint } =
        useAccountBoundActionLock();
    const recentInvite =
        recentActionVersion >= 0 && isActionRecent(friend?.id, 'Invite');
    const recentRequestInvite =
        recentActionVersion >= 0 &&
        isActionRecent(friend?.id, 'Request Invite');
    return (
        <>
            <Group>
                <MenuItem onClick={onOpen}>
                    {t('common.actions.view_profile')}
                </MenuItem>
            </Group>
            <Separator />
            <LaunchModeContextMenuGroup
                disabled={!canUseFriendLocation}
                errorMessage={t(
                    'component.friends_sidebar.toast.failed_to_launch_instance'
                )}
                location={friendLocation}
            />
            <Separator />
            <Group>
                <MenuItem
                    title={lockHint || undefined}
                    disabled={!canUseFriendLocation || accountActionsLocked}
                    onClick={() => {
                        onSelfInvite?.(friendLocation);
                    }}
                >
                    {t('dialog.user.info.self_invite_tooltip')}
                </MenuItem>
            </Group>
            <Separator />
            <Group>
                {accountActionsLocked ? (
                    <div
                        data-account-bound-actions-hint=""
                        className="text-muted-foreground px-1.5 py-1 text-xs"
                    >
                        {lockHint}
                    </div>
                ) : null}
                <MenuItem
                    title={lockHint || undefined}
                    disabled={!canSendInvite || accountActionsLocked}
                    onClick={() => {
                        onInvite?.(friend);
                    }}
                >
                    <span className="min-w-0 flex-1">
                        {t('dialog.user.actions.invite')}
                    </span>
                    {recentInvite ? (
                        <ClockIcon className="text-muted-foreground ml-auto" />
                    ) : null}
                </MenuItem>
                <MenuItem
                    title={lockHint || undefined}
                    disabled={!canRequestInvite || accountActionsLocked}
                    onClick={() => {
                        onRequestInvite?.(friend);
                    }}
                >
                    <span className="min-w-0 flex-1">
                        {t('dialog.user.actions.request_invite')}
                    </span>
                    {recentRequestInvite ? (
                        <ClockIcon className="text-muted-foreground ml-auto" />
                    ) : null}
                </MenuItem>
                <MenuItem
                    title={lockHint || undefined}
                    disabled={!canBoop || accountActionsLocked}
                    onClick={() => {
                        onBoop?.(friend);
                    }}
                >
                    {t('dialog.user.actions.send_boop')}
                </MenuItem>
            </Group>
        </>
    );
}
