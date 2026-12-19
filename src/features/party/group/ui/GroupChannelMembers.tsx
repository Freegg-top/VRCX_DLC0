// 群组频道里的成员界面：点头像 / 名字弹出的成员名片，以及封禁确认框。
//
// 管理动作（群主 / 管理员）：禁言（10 分钟 / 1 小时 / 1 天 / 7 天）、解除禁言、
// 封禁（先确认）、解除封禁。能不能对某个人动手按约定 §1：群主能动任何人，
// 管理员只能动普通成员；对自己的那一行没有管理动作。
//
// 右栏成员面板（`GroupChannelMembersPanel.tsx`）和这里共用同一份「我能对成员做什么」
// （`GroupChannelMemberActions`，状态在 `useGroupChannelModeration.ts`）。
//
// 服务器不返回「谁被禁言了」，所以已禁言 / 已封禁的标记只记这次会话里我做过的事。

import { BanIcon, MicOffIcon, UserIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ChatAvatar } from '@/features/party/chat/ChatAvatar';
import { ChatPopover } from '@/features/party/chat/ChatPopover';
import { openUserDialog } from '@/services/dialogService';
import {
    AlertDialog,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle
} from '@/ui/shadcn/alert-dialog';
import { Button } from '@/ui/shadcn/button';

import type { GroupChannelPresent, GroupChannelRole } from './core';
import { GroupChannelRoleBadge } from './GroupChannelMessageItem';
import {
    canModerateGroupChannelMember,
    isGroupChannelModerator
} from './groupChannelUiUtils';
import type { GroupChannelBanRequest } from './useGroupChannelModeration';

/** 禁言时长（分钟）：10 分钟 / 1 小时 / 1 天 / 7 天。 */
export const GROUP_CHANNEL_MUTE_DURATIONS = [
    { key: 'view.channel_group.mod_mute_10m', minutes: 10 },
    { key: 'view.channel_group.mod_mute_1h', minutes: 60 },
    { key: 'view.channel_group.mod_mute_1d', minutes: 1440 },
    { key: 'view.channel_group.mod_mute_7d', minutes: 10080 }
] as const;

/** 界面把「我能对成员做什么」打包传进来（状态在 `useGroupChannelModeration`，记的是这次会话里我做过的事）。 */
export type GroupChannelMemberActions = {
    myRole: GroupChannelRole | null;
    myUserId: string | null;
    /** userId → 禁言到什么时候（毫秒）。 */
    mutedUntilById: ReadonlyMap<string, number>;
    /** userId → 名字：我这次会话里封禁过的人（被封的人会被移出在线名单）。 */
    bannedNamesById: ReadonlyMap<string, string>;
    /** 正在对这个成员发请求：他的管理按钮全部禁用。 */
    busyUserId: string | null;
    nowMs: number;
    onMute: (userId: string, minutes: number) => void;
    onUnmute: (userId: string) => void;
    onRequestBan: (userId: string, displayName: string) => void;
    onUnban: (userId: string) => void;
};

/** 我能不能对这个人动手（自己那一行永远不行）。 */
export function groupChannelMemberCanAct(
    actions: GroupChannelMemberActions,
    member: Pick<GroupChannelPresent, 'userId' | 'role'>
): boolean {
    return (
        member.userId !== actions.myUserId &&
        canModerateGroupChannelMember(actions.myRole, member.role)
    );
}

/** 这次会话里我禁言过他、而且还没到解除时间。 */
export function groupChannelMemberIsMuted(
    actions: GroupChannelMemberActions,
    userId: string
): boolean {
    const until = actions.mutedUntilById.get(userId);
    return typeof until === 'number' && until > actions.nowMs;
}

/** 打开这个人的 VRChat 资料卡。 */
export function openGroupChannelMemberProfile(
    member: Pick<GroupChannelPresent, 'userId' | 'displayName'>
): void {
    const displayName = member.displayName || member.userId;
    openUserDialog({
        userId: member.userId,
        title: displayName,
        seedData: {
            id: member.userId,
            displayName
        }
    });
}

const MARKER_CLASS_NAME =
    'inline-flex h-[16px] shrink-0 items-center gap-1 rounded-[4px] px-1 text-[10px] leading-none font-medium';

/** 「已禁言」小标记（`testIdPrefix` 用来区分名片和右栏面板里的同一颗标记）。 */
export function MutedMarker({
    userId,
    actions,
    testIdPrefix = 'group-member'
}: {
    userId: string;
    actions: GroupChannelMemberActions;
    testIdPrefix?: string;
}) {
    const { t } = useTranslation();
    if (!groupChannelMemberIsMuted(actions, userId)) {
        return null;
    }
    return (
        <span
            data-testid={`${testIdPrefix}-muted-${userId}`}
            className={`${MARKER_CLASS_NAME} bg-[#f59e0b]/16 text-[#f59e0b]`}
        >
            <MicOffIcon className="size-2.5" />
            {t('view.channel_group.mod_muted_badge')}
        </span>
    );
}

/** 「已封禁」小标记。 */
export function BannedMarker({
    userId,
    testIdPrefix = 'group-member'
}: {
    userId: string;
    testIdPrefix?: string;
}) {
    const { t } = useTranslation();
    return (
        <span
            data-testid={`${testIdPrefix}-banned-${userId}`}
            className={`${MARKER_CLASS_NAME} bg-[#ec4141]/16 text-[#ec4141]`}
        >
            <BanIcon className="size-2.5" />
            {t('view.channel_group.mod_banned_badge')}
        </span>
    );
}

const ROW_ACTION_BUTTON_CLASS_NAME =
    'text-content-secondary hover:bg-foreground/10 hover:text-foreground flex h-7 w-full items-center gap-1.5 rounded-[6px] px-2 text-left text-[12px] transition-colors disabled:pointer-events-none disabled:opacity-50';

const DURATION_BUTTON_CLASS_NAME =
    'border-stroke-default text-content-secondary hover:bg-foreground/[.06] hover:text-foreground flex h-6 items-center justify-center rounded-[6px] border text-[11px] transition-colors disabled:pointer-events-none disabled:opacity-50';

const ICON_ACTION_BUTTON_CLASS_NAME =
    'text-content-secondary hover:bg-foreground/10 hover:text-foreground flex size-6 shrink-0 items-center justify-center rounded transition-colors disabled:pointer-events-none disabled:opacity-50';

/**
 * 在线成员列表里的一行：我能管的人右侧出现「禁言」（点开选时长）与「封禁」。
 *
 * 时长选项直接展开在浮层里，不用下拉菜单 —— 菜单是挂在 body 上的浮层，
 * 点它会被这个浮层当成「点了外面」而先关掉。
 */
function MemberRow({
    member,
    actions
}: {
    member: GroupChannelPresent;
    actions: GroupChannelMemberActions;
}) {
    const { t } = useTranslation();
    const [expanded, setExpanded] = useState(false);
    const displayName = member.displayName || member.userId;
    const canAct = groupChannelMemberCanAct(actions, member);
    const busy = actions.busyUserId === member.userId;
    return (
        <div
            data-testid={`group-member-${member.userId}`}
            className="hover:bg-foreground/[.06] rounded-[6px] transition-colors"
        >
            <div className="flex w-full items-center gap-2 px-2 py-1.5">
                <ChatAvatar
                    userId={member.userId}
                    displayName={displayName}
                    avatarUrl={member.avatarUrl}
                    size="sm"
                />
                <span className="min-w-0 flex-1">
                    <span className="text-foreground block truncate text-[12px]">
                        {displayName}
                    </span>
                </span>
                <GroupChannelRoleBadge role={member.role} />
                <MutedMarker userId={member.userId} actions={actions} />
                {canAct ? (
                    <span className="flex shrink-0 items-center gap-0.5">
                        <button
                            type="button"
                            data-testid={`group-member-mute-${member.userId}`}
                            aria-label={t('view.channel_group.mod_mute')}
                            title={t('view.channel_group.mod_mute')}
                            aria-expanded={expanded}
                            disabled={busy}
                            onClick={() => setExpanded((open) => !open)}
                            className={ICON_ACTION_BUTTON_CLASS_NAME}
                        >
                            <MicOffIcon className="size-3.5" />
                        </button>
                        <button
                            type="button"
                            data-testid={`group-member-ban-${member.userId}`}
                            aria-label={t('view.channel_group.mod_ban')}
                            title={t('view.channel_group.mod_ban')}
                            disabled={busy}
                            onClick={() =>
                                actions.onRequestBan(member.userId, displayName)
                            }
                            className="text-content-secondary flex size-6 shrink-0 items-center justify-center rounded transition-colors hover:bg-[#ec4141]/16 hover:text-[#ec4141] disabled:pointer-events-none disabled:opacity-50"
                        >
                            <BanIcon className="size-3.5" />
                        </button>
                    </span>
                ) : null}
            </div>
            {canAct && expanded ? (
                <div
                    className="grid grid-cols-4 gap-1 px-2 pb-1.5"
                    data-testid={`group-member-mute-options-${member.userId}`}
                >
                    {GROUP_CHANNEL_MUTE_DURATIONS.map((duration) => (
                        <button
                            key={duration.minutes}
                            type="button"
                            data-testid={`group-member-mute-${member.userId}-${duration.minutes}`}
                            disabled={busy}
                            onClick={() =>
                                actions.onMute(member.userId, duration.minutes)
                            }
                            className={DURATION_BUTTON_CLASS_NAME}
                        >
                            {t(duration.key)}
                        </button>
                    ))}
                    {groupChannelMemberIsMuted(actions, member.userId) ? (
                        <button
                            type="button"
                            data-testid={`group-member-unmute-${member.userId}`}
                            disabled={busy}
                            onClick={() => actions.onUnmute(member.userId)}
                            className={`${ROW_ACTION_BUTTON_CLASS_NAME} col-span-4`}
                        >
                            <MicOffIcon className="size-3.5" />
                            {t('view.channel_group.mod_unmute')}
                        </button>
                    ) : null}
                </div>
            ) : null}
        </div>
    );
}

/**
 * 顶栏「在线成员」按钮点开的浮层。频道页已经改成右栏成员面板，这个浮层留给没有右栏的
 * 页面用（放映厅页）。
 */
export function GroupChannelMembersPopover({
    present,
    anchor,
    onClose,
    actions
}: {
    present: readonly GroupChannelPresent[];
    anchor: HTMLElement | null;
    onClose: () => void;
    actions: GroupChannelMemberActions;
}) {
    const { t } = useTranslation();
    // 我刚封禁的人：服务器把他移出在线名单之前，先在这里隐藏。
    const visible = present.filter(
        (member) => !actions.bannedNamesById.has(member.userId)
    );
    const bannedEntries = [...actions.bannedNamesById.entries()];
    const canUnban = isGroupChannelModerator(actions.myRole);
    return (
        <ChatPopover
            open
            anchor={anchor}
            onClose={onClose}
            align="end"
            className="border-stroke-default bg-popover w-[260px] rounded-[9px] border p-1 shadow-2xl"
        >
            <div className="text-content-tertiary px-2 py-1 text-[11px]">
                {t('view.channel_group.members.title', {
                    count: visible.length
                })}
            </div>
            {!visible.length ? (
                <div className="text-content-tertiary px-2 py-1.5 text-[12px]">
                    {t('view.channel_group.members.empty')}
                </div>
            ) : null}
            <div className="max-h-[280px] overflow-y-auto">
                {visible.map((member) => (
                    <MemberRow
                        key={member.userId}
                        member={member}
                        actions={actions}
                    />
                ))}
            </div>
            {canUnban && bannedEntries.length ? (
                <div
                    className="border-stroke-subtle mt-1 border-t pt-1"
                    data-testid="group-banned-section"
                >
                    <div className="text-content-tertiary px-2 py-1 text-[11px]">
                        {t('view.channel_group.mod_banned_section')}
                    </div>
                    {bannedEntries.map(([userId, name]) => (
                        <div
                            key={userId}
                            data-testid={`group-banned-${userId}`}
                            className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5"
                        >
                            <span className="text-foreground min-w-0 flex-1 truncate text-[12px]">
                                {name}
                            </span>
                            <BannedMarker userId={userId} />
                            <button
                                type="button"
                                data-testid={`group-member-unban-${userId}`}
                                disabled={actions.busyUserId === userId}
                                onClick={() => actions.onUnban(userId)}
                                className="text-content-secondary hover:bg-foreground/10 hover:text-foreground h-6 shrink-0 rounded px-2 text-[11px] transition-colors disabled:pointer-events-none disabled:opacity-50"
                            >
                                {t('view.channel_group.mod_unban')}
                            </button>
                        </div>
                    ))}
                </div>
            ) : null}
        </ChatPopover>
    );
}

export function GroupChannelMemberCard({
    member,
    anchor,
    onClose,
    actions
}: {
    member: GroupChannelPresent;
    anchor: HTMLElement | null;
    onClose: () => void;
    actions: GroupChannelMemberActions;
}) {
    const { t } = useTranslation();
    const displayName = member.displayName || member.userId;
    const canAct = groupChannelMemberCanAct(actions, member);
    const banned = actions.bannedNamesById.has(member.userId);
    const busy = actions.busyUserId === member.userId;
    return (
        <ChatPopover
            open
            anchor={anchor}
            onClose={onClose}
            className="border-stroke-default bg-popover w-[240px] rounded-[9px] border p-2 shadow-2xl"
        >
            <div className="flex items-center gap-2.5">
                <ChatAvatar
                    userId={member.userId}
                    displayName={displayName}
                    avatarUrl={member.avatarUrl}
                    size="lg"
                />
                <div className="min-w-0">
                    <div className="text-foreground truncate text-[13px] font-medium">
                        {displayName}
                    </div>
                    <div className="mt-1 flex items-center gap-1">
                        <GroupChannelRoleBadge role={member.role} />
                        <MutedMarker userId={member.userId} actions={actions} />
                        {banned ? (
                            <BannedMarker userId={member.userId} />
                        ) : null}
                    </div>
                </div>
            </div>
            <div className="border-stroke-subtle mt-2 flex items-center gap-1 border-t pt-2">
                <button
                    type="button"
                    data-testid="group-member-open-profile"
                    onClick={() => {
                        openGroupChannelMemberProfile(member);
                        onClose();
                    }}
                    className="text-content-secondary hover:bg-foreground/[.06] hover:text-foreground flex h-7 flex-1 items-center gap-1.5 rounded-[6px] px-2 text-[12px] transition-colors"
                >
                    <UserIcon className="size-3.5" />
                    {t('view.channel_group.members.open_profile')}
                </button>
            </div>
            {canAct ? (
                <div
                    className="border-stroke-subtle mt-2 border-t pt-2"
                    data-testid={`group-member-moderation-${member.userId}`}
                >
                    {banned ? (
                        <button
                            type="button"
                            data-testid={`group-member-unban-${member.userId}`}
                            disabled={busy}
                            onClick={() => actions.onUnban(member.userId)}
                            className={ROW_ACTION_BUTTON_CLASS_NAME}
                        >
                            {t('view.channel_group.mod_unban')}
                        </button>
                    ) : (
                        <>
                            <div className="text-content-tertiary px-2 text-[11px]">
                                {t('view.channel_group.mod_mute')}
                            </div>
                            <div className="mt-1 grid grid-cols-4 gap-1">
                                {GROUP_CHANNEL_MUTE_DURATIONS.map(
                                    (duration) => (
                                        <button
                                            key={duration.minutes}
                                            type="button"
                                            data-testid={`group-member-mute-${member.userId}-${duration.minutes}`}
                                            disabled={busy}
                                            onClick={() =>
                                                actions.onMute(
                                                    member.userId,
                                                    duration.minutes
                                                )
                                            }
                                            className={
                                                DURATION_BUTTON_CLASS_NAME
                                            }
                                        >
                                            {t(duration.key)}
                                        </button>
                                    )
                                )}
                            </div>
                            {groupChannelMemberIsMuted(
                                actions,
                                member.userId
                            ) ? (
                                <button
                                    type="button"
                                    data-testid={`group-member-unmute-${member.userId}`}
                                    disabled={busy}
                                    onClick={() =>
                                        actions.onUnmute(member.userId)
                                    }
                                    className={`${ROW_ACTION_BUTTON_CLASS_NAME} mt-1`}
                                >
                                    <MicOffIcon className="size-3.5" />
                                    {t('view.channel_group.mod_unmute')}
                                </button>
                            ) : null}
                            <button
                                type="button"
                                data-testid={`group-member-ban-${member.userId}`}
                                disabled={busy}
                                onClick={() =>
                                    actions.onRequestBan(
                                        member.userId,
                                        displayName
                                    )
                                }
                                className="text-content-secondary mt-1 flex h-7 w-full items-center gap-1.5 rounded-[6px] px-2 text-left text-[12px] transition-colors hover:bg-[#ec4141]/16 hover:text-[#ec4141] disabled:pointer-events-none disabled:opacity-50"
                            >
                                <BanIcon className="size-3.5" />
                                {t('view.channel_group.mod_ban')}
                            </button>
                        </>
                    )}
                </div>
            ) : null}
        </ChatPopover>
    );
}

/** 封禁确认框：聊天区的成员名片和右栏成员面板都走这一个。 */
export function GroupChannelBanDialog({
    request,
    busy,
    onConfirm,
    onCancel
}: {
    request: GroupChannelBanRequest | null;
    busy: boolean;
    onConfirm: () => void;
    onCancel: () => void;
}) {
    const { t } = useTranslation();
    return (
        <AlertDialog
            open={request !== null}
            onOpenChange={(next) => {
                if (!next && !busy) {
                    onCancel();
                }
            }}
        >
            <AlertDialogContent data-testid="group-ban-dialog">
                <AlertDialogHeader>
                    <AlertDialogTitle>
                        {t('view.channel_group.mod_ban_title', {
                            name: request?.displayName ?? ''
                        })}
                    </AlertDialogTitle>
                    <AlertDialogDescription>
                        {t('view.channel_group.mod_ban_description')}
                    </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <Button
                        variant="outline"
                        data-testid="group-ban-cancel"
                        disabled={busy}
                        onClick={onCancel}
                    >
                        {t('confirm.cancel_button')}
                    </Button>
                    <Button
                        variant="destructive"
                        data-testid="group-ban-confirm"
                        disabled={busy}
                        onClick={onConfirm}
                    >
                        {t('view.channel_group.mod_ban_confirm')}
                    </Button>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}
