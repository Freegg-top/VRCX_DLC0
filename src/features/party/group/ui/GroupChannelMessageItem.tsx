// 群组频道消息列表里的一行：时间分隔线、「以下为新消息」、头像 + 名字 + 角色标记 + 时间、
// 正文、回应、悬停操作条；系统行与被撤回 / 删除的消息各自渲染成居中灰字。
//
// 排版与临时频道的 `ChatMessageItem` 保持一致（同 padding、字号、颜色），
// 头像、回应胶囊、悬停操作条这些低层部件直接复用频道聊天的那一套。

import { CrownIcon, ShieldIcon } from 'lucide-react';
import { Fragment, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { ChannelReactionKind } from '@/features/party/channel/channelProtocol';
import { ChatAvatar } from '@/features/party/chat/ChatAvatar';
import { ChatMessageToolbar } from '@/features/party/chat/ChatMessageToolbar';
import { ChatReactionPills } from '@/features/party/chat/ChatReactions';
import {
    formatChatClock,
    formatChatDivider
} from '@/features/party/chat/chatUtils';
import { cn } from '@/lib/utils';

import type {
    GroupChannelMessage,
    GroupChannelPresent,
    GroupChannelRole
} from './core';
import { GroupChannelMessageBody } from './GroupChannelMessageBody';
import {
    groupChannelQuoteText,
    groupChannelReactions,
    groupChannelRoleKey,
    type GroupChannelRow
} from './groupChannelUiUtils';

/** 群主 / 管理员标记（普通成员不显示）。 */
export function GroupChannelRoleBadge({ role }: { role: GroupChannelRole }) {
    const { t } = useTranslation();
    const key = groupChannelRoleKey(role);
    if (!key) {
        return null;
    }
    const Icon = role === 'owner' ? CrownIcon : ShieldIcon;
    return (
        <span
            data-testid="group-role-badge"
            data-role={role}
            className={cn(
                'inline-flex h-[16px] shrink-0 items-center gap-1 rounded-[4px] px-1 text-[10px] leading-none font-medium',
                role === 'owner'
                    ? 'bg-[#f59e0b]/16 text-[#f59e0b]'
                    : 'bg-[#4f8cff]/16 text-[#4f8cff]'
            )}
        >
            <Icon className="size-2.5" />
            {t(key)}
        </span>
    );
}

type GroupChannelMessageItemProps = {
    row: GroupChannelRow;
    replyTarget: GroupChannelMessage | undefined;
    namesById: ReadonlyMap<string, string>;
    myUserId: string | null;
    canModerate: boolean;
    pinnedSeqs: readonly number[];
    highlighted: boolean;
    nowMs: number;
    language: string;
    /** 这条消息正在撤回 / 删除 / 置顶：操作条禁用。 */
    disabled?: boolean;
    onReply: (message: GroupChannelMessage) => void;
    onJumpTo: (seq: number) => void;
    /** `member` 是这条消息的发送者资料：人不在在线名单里（离线 / 被封）也能打开名片。 */
    onOpenMember: (
        userId: string,
        anchor: HTMLElement,
        member: GroupChannelPresent
    ) => void;
    onToggleReaction: (seq: number, kind: ChannelReactionKind) => void;
    onCopy: (text: string) => void;
    onRecall: (seq: number) => void;
    onDelete: (seq: number) => void;
    onTogglePin: (seq: number, pinned: boolean) => void;
    onUnpinAll: () => void;
};

export function GroupChannelMessageItem({
    row,
    replyTarget,
    namesById,
    myUserId,
    canModerate,
    pinnedSeqs,
    highlighted,
    nowMs,
    language,
    disabled = false,
    onReply,
    onJumpTo,
    onOpenMember,
    onToggleReaction,
    onCopy,
    onRecall,
    onDelete,
    onTogglePin,
    onUnpinAll
}: GroupChannelMessageItemProps) {
    const { t } = useTranslation();
    const [hovered, setHovered] = useState(false);
    const [focusWithin, setFocusWithin] = useState(false);
    const message = row.message;
    const displayName = message.from.displayName || message.from.userId;
    const isMine = Boolean(myUserId && message.from.userId === myUserId);
    const mentionsMe = Boolean(
        myUserId && (message.mentions ?? []).includes(myUserId)
    );
    // 打开成员名片时带上发送者资料：人已经不在在线名单里（离线 / 被封）也能管。
    const senderMember: GroupChannelPresent = {
        userId: message.from.userId,
        displayName: message.from.displayName,
        avatarUrl: message.from.avatarUrl,
        role: message.from.role
    };

    const timeDivider = row.showTimeDivider ? (
        <div className="my-2 flex justify-center">
            <span className="text-content-tertiary text-[11px]">
                {formatChatDivider(message.atMs, nowMs, language, {
                    today: t('view.channel.chat.today'),
                    yesterday: t('view.channel.chat.yesterday')
                })}
            </span>
        </div>
    ) : null;

    const unreadDivider = row.showUnreadDivider ? (
        <div
            data-testid="group-unread-divider"
            className="mt-3.5 mb-0.5 flex items-center gap-2.5"
        >
            <i className="h-px flex-1 bg-[#ec4141]/40" />
            <span className="text-[11px] text-[#ec4141]">
                {t('view.channel.chat.unread_divider')}
            </span>
            <i className="h-px flex-1 bg-[#ec4141]/40" />
        </div>
    ) : null;

    // 系统行：居中灰字，不显示头像与名字。
    if (message.kind === 'system') {
        return (
            <Fragment>
                {unreadDivider}
                <div
                    data-testid="group-system-message"
                    data-seq={message.seq}
                    className="text-content-tertiary my-2 flex justify-center text-center text-[11px]"
                >
                    {message.text}
                </div>
            </Fragment>
        );
    }

    // 被撤回 / 删除的消息：正文不再下发，只留一行说明。
    if (message.removed) {
        return (
            <Fragment>
                {timeDivider}
                {unreadDivider}
                <div
                    data-testid="group-removed-message"
                    data-seq={message.seq}
                    data-removed={message.removed}
                    className="text-content-tertiary my-2 flex justify-center text-[11px]"
                >
                    {message.removed === 'recalled'
                        ? t('view.channel_group.message.recalled', {
                              name: displayName
                          })
                        : t('view.channel_group.message.deleted')}
                </div>
            </Fragment>
        );
    }

    const isPinned = pinnedSeqs.includes(message.seq);
    const canCopy = message.kind === 'text' && Boolean(message.text);
    const replyAuthorName = replyTarget
        ? replyTarget.from.displayName || replyTarget.from.userId
        : '';

    return (
        <Fragment>
            {timeDivider}
            {unreadDivider}
            <div
                data-testid="group-message"
                data-seq={message.seq}
                data-author={message.from.userId}
                onMouseEnter={() => setHovered(true)}
                onMouseLeave={() => setHovered(false)}
                onFocus={(event) => {
                    if (
                        !event.currentTarget.contains(
                            event.relatedTarget as Node | null
                        )
                    ) {
                        setFocusWithin(true);
                    }
                }}
                onBlur={(event) => {
                    if (
                        !event.currentTarget.contains(
                            event.relatedTarget as Node | null
                        )
                    ) {
                        setFocusWithin(false);
                    }
                }}
                className={cn(
                    'group hover:bg-foreground/[.035] relative -mx-2 grid gap-x-2.5 rounded-lg px-2 py-[3px]',
                    'grid-cols-[32px_minmax(0,1fr)]',
                    row.showHeader ? 'mt-2.5' : 'mt-0',
                    highlighted && 'bg-[#4f8cff]/15'
                )}
            >
                {mentionsMe ? (
                    <span
                        aria-hidden="true"
                        data-testid="group-mention-me"
                        className="absolute top-1 bottom-1 left-0 w-[2px] rounded-full bg-[#4f8cff]"
                    />
                ) : null}
                {row.showHeader ? (
                    <button
                        type="button"
                        aria-label={t('view.channel.chat.open_member_card', {
                            name: displayName
                        })}
                        onClick={(event) =>
                            onOpenMember(
                                message.from.userId,
                                event.currentTarget,
                                senderMember
                            )
                        }
                        className="mt-0.5 self-start rounded-full"
                    >
                        <ChatAvatar
                            userId={message.from.userId}
                            displayName={displayName}
                            avatarUrl={message.from.avatarUrl}
                            size="md"
                        />
                    </button>
                ) : (
                    <span />
                )}
                <div className="min-w-0">
                    {row.showHeader ? (
                        <div className="flex h-5 items-center gap-2">
                            <button
                                type="button"
                                onClick={(event) =>
                                    onOpenMember(
                                        message.from.userId,
                                        event.currentTarget,
                                        senderMember
                                    )
                                }
                                className="text-foreground truncate text-[13px] font-medium hover:underline"
                            >
                                {displayName}
                            </button>
                            <GroupChannelRoleBadge role={message.from.role} />
                            <time className="text-content-tertiary shrink-0 text-[11px]">
                                {formatChatClock(message.atMs, language)}
                            </time>
                        </div>
                    ) : null}
                    {message.replyTo !== null ? (
                        <button
                            type="button"
                            data-testid="group-reply-line"
                            onClick={() => onJumpTo(message.replyTo as number)}
                            className="border-stroke-strong text-content-secondary hover:text-foreground my-[1px] mb-[3px] flex max-w-full items-center gap-2 border-l-2 py-px pl-2 text-left text-[12px] leading-[1.5] transition-colors"
                        >
                            <span className="truncate">
                                {replyTarget
                                    ? t('view.channel.chat.quote_line', {
                                          name: replyAuthorName,
                                          text: groupChannelQuoteText(
                                              replyTarget,
                                              t
                                          )
                                      })
                                    : groupChannelQuoteText(replyTarget, t)}
                            </span>
                        </button>
                    ) : null}
                    <GroupChannelMessageBody
                        message={message}
                        namesById={namesById}
                        nowMs={nowMs}
                        language={language}
                    />
                    <ChatReactionPills
                        reactions={groupChannelReactions(message)}
                        myUserId={myUserId}
                        onToggle={(kind) => onToggleReaction(message.seq, kind)}
                    />
                </div>
                <ChatMessageToolbar
                    visible={hovered || focusWithin}
                    density="full"
                    canCopy={canCopy}
                    isMine={isMine}
                    // 群主 / 管理员可以删除任何人的消息，自己的也一样（服务器按身份决定标成什么）。
                    canDelete={canModerate}
                    canPin={canModerate}
                    isPinned={isPinned}
                    hasPinned={pinnedSeqs.length > 0}
                    disabled={disabled}
                    // 普通成员看别人的消息：「更多」里一条都没有，不显示空菜单。
                    showMore={isMine || canModerate}
                    onReply={() => onReply(message)}
                    onCopy={() => onCopy(message.text ?? '')}
                    onToggleReaction={(kind) =>
                        onToggleReaction(message.seq, kind)
                    }
                    onRecall={() => onRecall(message.seq)}
                    onDelete={() => onDelete(message.seq)}
                    onTogglePin={() => onTogglePin(message.seq, isPinned)}
                    onUnpinAll={onUnpinAll}
                />
            </div>
        </Fragment>
    );
}
