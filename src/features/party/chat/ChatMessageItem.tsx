// 消息列表里的一行：时间分隔线、「以下为新消息」、头像 + 名字 + 时间、正文、回应、悬停操作条。
// 完整版与精简版共用；系统行、被撤回 / 删除的消息与活动卡片在这里各自渲染成另一种样子。

import { Fragment, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type {
    ChannelMember,
    ChannelReactionKind,
    ChannelSnapshot
} from '@/features/party/channel/channelProtocol';
import { memberDisplayName } from '@/features/party/channel/channelSelectors';
import type { ChannelChatMessage } from '@/features/party/channel/channelStore';
import { cn } from '@/lib/utils';

import { ChatActivityCard } from './ChatActivityCard';
import { ChatAvatar } from './ChatAvatar';
import { ChatMessageBody } from './ChatMessageBody';
import { ChatMessageToolbar } from './ChatMessageToolbar';
import { ChatReactionPills } from './ChatReactions';
import {
    chatQuotePreviewText,
    formatChatClock,
    formatChatDivider,
    type ChatDensity,
    type ChatRow
} from './chatUtils';

type ChatMessageItemProps = {
    row: ChatRow;
    density: ChatDensity;
    channel: ChannelSnapshot | null;
    membersById: ReadonlyMap<string, ChannelMember>;
    messagesBySeq: ReadonlyMap<number, ChannelChatMessage>;
    myUserId: string | null;
    isHost: boolean;
    pinnedSeqs: readonly number[];
    highlighted: boolean;
    inChannel: boolean;
    nowMs: number;
    onReply: (message: ChannelChatMessage) => void;
    onJumpTo: (seq: number) => void;
    onOpenMember: (userId: string, anchor: HTMLElement) => void;
    onToggleReaction: (seq: number, kind: ChannelReactionKind) => void;
    onCopy: (text: string) => void;
    onRecall: (seq: number) => void;
    onDelete: (seq: number) => void;
    onTogglePin: (seq: number, pinned: boolean) => void;
    onUnpinAll: () => void;
    onRetry: (localId: string) => void;
    onWatchActivity: () => void;
};

/** 系统行（居中灰字）的一句话。 */
function systemLineText(
    message: ChannelChatMessage,
    channel: ChannelSnapshot | null,
    t: (key: string, options?: Record<string, unknown>) => string
): string {
    const system = message.system;
    if (!system) {
        return '';
    }
    const name = memberDisplayName(channel, message.fromUserId);
    switch (system.type) {
        case 'joined':
            return t('view.channel.chat.system_joined', { name });
        case 'left':
            return t('view.channel.chat.system_left', { name });
        case 'host_changed':
            return t('view.channel.chat.system_host_changed', { name });
        case 'nudge':
            return t('view.channel.chat.system_nudge', {
                name,
                target: system.targetUserId
                    ? memberDisplayName(channel, system.targetUserId)
                    : ''
            });
        case 'recalled':
            return t('view.channel.chat.system_recalled', { name });
        case 'deleted':
            return t('view.channel.chat.system_deleted');
        default:
            return '';
    }
}

export function ChatMessageItem({
    row,
    density,
    channel,
    membersById,
    messagesBySeq,
    myUserId,
    isHost,
    pinnedSeqs,
    highlighted,
    inChannel,
    nowMs,
    onReply,
    onJumpTo,
    onOpenMember,
    onToggleReaction,
    onCopy,
    onRecall,
    onDelete,
    onTogglePin,
    onUnpinAll,
    onRetry,
    onWatchActivity
}: ChatMessageItemProps) {
    const { t, i18n } = useTranslation();
    const [hovered, setHovered] = useState(false);
    const [focusWithin, setFocusWithin] = useState(false);
    const message = row.message;
    const isFull = density === 'full';
    const author = membersById.get(message.fromUserId);
    const displayName = author?.displayName || message.fromUserId;
    const isMine = Boolean(myUserId && message.fromUserId === myUserId);
    const mentionsMe = Boolean(
        myUserId && (message.mentions ?? []).includes(myUserId)
    );
    const language = i18n?.language ?? 'en';

    const timeDivider = row.showTimeDivider ? (
        <div className="my-2 flex justify-center">
            <span
                className={cn(
                    'text-content-tertiary text-[11px]',
                    !isFull && 'bg-foreground/[.04] rounded-full px-2 py-px'
                )}
            >
                {formatChatDivider(message.atMs, nowMs, language, {
                    today: t('view.channel.chat.today'),
                    yesterday: t('view.channel.chat.yesterday')
                })}
            </span>
        </div>
    ) : null;

    const unreadDivider = row.showUnreadDivider ? (
        <div
            data-testid="chat-unread-divider"
            className="mt-3.5 mb-0.5 flex items-center gap-2.5"
        >
            <i className="h-px flex-1 bg-[#ec4141]/40" />
            <span className="text-[11px] text-[#ec4141]">
                {t('view.channel.chat.unread_divider')}
            </span>
            <i className="h-px flex-1 bg-[#ec4141]/40" />
        </div>
    ) : null;

    if (row.kind === 'system') {
        return (
            <Fragment>
                {isFull ? unreadDivider : null}
                <div
                    data-testid="chat-system-message"
                    data-seq={message.seq}
                    className="text-content-tertiary my-2 flex justify-center text-center text-[11px]"
                >
                    {systemLineText(message, channel, t)}
                </div>
            </Fragment>
        );
    }

    if (row.kind === 'removed') {
        return (
            <Fragment>
                {timeDivider}
                {isFull ? unreadDivider : null}
                <div
                    data-testid="chat-removed-message"
                    data-seq={message.seq}
                    className="text-content-tertiary my-2 flex justify-center text-[11px]"
                >
                    {message.removed === 'recalled'
                        ? t('view.channel.chat.recalled', { name: displayName })
                        : t('view.channel.chat.deleted')}
                </div>
            </Fragment>
        );
    }

    if (row.kind === 'activity') {
        return (
            <Fragment>
                {timeDivider}
                {isFull ? unreadDivider : null}
                <div
                    data-testid="chat-activity-message"
                    data-seq={message.seq}
                    className={cn(
                        'grid gap-x-2.5',
                        isFull
                            ? 'mt-2.5 grid-cols-[32px_minmax(0,1fr)]'
                            : 'mt-2 grid-cols-[24px_minmax(0,1fr)]'
                    )}
                >
                    <span />
                    <div className="min-w-0">
                        <ChatActivityCard
                            item={message.item}
                            actorName={displayName}
                            density={density}
                            onWatch={onWatchActivity}
                        />
                    </div>
                </div>
            </Fragment>
        );
    }

    const replyTarget =
        message.replyTo == null
            ? undefined
            : messagesBySeq.get(message.replyTo);
    const replyAuthor = replyTarget
        ? membersById.get(replyTarget.fromUserId)
        : undefined;
    const isPinned = pinnedSeqs.includes(message.seq);
    const canAct = !message.pending && !message.failed;
    const canCopy = message.kind === 'text' && Boolean(message.text);

    return (
        <Fragment>
            {timeDivider}
            {isFull ? unreadDivider : null}
            <div
                data-testid="chat-message"
                data-seq={message.seq}
                data-author={message.fromUserId}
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
                    isFull
                        ? 'grid-cols-[32px_minmax(0,1fr)]'
                        : 'grid-cols-[24px_minmax(0,1fr)]',
                    row.showHeader ? 'mt-2.5' : 'mt-0',
                    highlighted && 'bg-[#4f8cff]/15'
                )}
            >
                {mentionsMe ? (
                    <span
                        aria-hidden="true"
                        data-testid="chat-mention-me"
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
                                message.fromUserId,
                                event.currentTarget
                            )
                        }
                        className="mt-0.5 self-start rounded-full"
                    >
                        <ChatAvatar
                            userId={message.fromUserId}
                            displayName={displayName}
                            avatarUrl={author?.avatarUrl ?? null}
                            size={isFull ? 'md' : 'sm'}
                        />
                    </button>
                ) : (
                    <span />
                )}
                <div className="min-w-0">
                    {row.showHeader ? (
                        <div className="flex h-5 items-baseline gap-2">
                            <button
                                type="button"
                                onClick={(event) =>
                                    onOpenMember(
                                        message.fromUserId,
                                        event.currentTarget
                                    )
                                }
                                className={cn(
                                    'truncate font-medium hover:underline',
                                    isFull
                                        ? 'text-foreground text-[13px]'
                                        : 'text-content-secondary text-[11px]'
                                )}
                            >
                                {displayName}
                            </button>
                            {isFull ? (
                                <time className="text-content-tertiary shrink-0 text-[11px]">
                                    {formatChatClock(message.atMs, language)}
                                </time>
                            ) : null}
                        </div>
                    ) : null}
                    {message.replyTo != null ? (
                        <button
                            type="button"
                            onClick={() => onJumpTo(message.replyTo as number)}
                            className="border-stroke-strong text-content-secondary hover:text-foreground my-[1px] mb-[3px] flex max-w-full items-center gap-2 border-l-2 py-px pl-2 text-left text-[12px] leading-[1.5] transition-colors"
                        >
                            <span className="truncate">
                                {replyTarget
                                    ? t('view.channel.chat.quote_line', {
                                          name:
                                              replyAuthor?.displayName ||
                                              replyTarget.fromUserId,
                                          text: chatQuotePreviewText(
                                              replyTarget,
                                              t
                                          )
                                      })
                                    : chatQuotePreviewText(replyTarget, t)}
                            </span>
                        </button>
                    ) : null}
                    <ChatMessageBody
                        message={message}
                        density={density}
                        membersById={membersById}
                        inChannel={inChannel}
                        myUserId={myUserId}
                    />
                    <ChatReactionPills
                        reactions={message.reactions ?? []}
                        myUserId={myUserId}
                        onToggle={(kind) => onToggleReaction(message.seq, kind)}
                    />
                    {message.failed ? (
                        <div className="mt-1 flex items-center gap-2 text-[11px] text-[#ec4141]">
                            <span>{t('view.channel.chat.not_delivered')}</span>
                            {message.localId ? (
                                <button
                                    type="button"
                                    onClick={() =>
                                        onRetry(message.localId as string)
                                    }
                                    className="underline underline-offset-2"
                                >
                                    {t('view.channel.chat.retry')}
                                </button>
                            ) : null}
                        </div>
                    ) : null}
                </div>
                {canAct ? (
                    <ChatMessageToolbar
                        visible={hovered || focusWithin}
                        density={density}
                        canCopy={canCopy}
                        isMine={isMine}
                        canDelete={isHost && !isMine}
                        canPin={isHost}
                        isPinned={isPinned}
                        hasPinned={pinnedSeqs.length > 0}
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
                ) : null}
            </div>
        </Fragment>
    );
}
