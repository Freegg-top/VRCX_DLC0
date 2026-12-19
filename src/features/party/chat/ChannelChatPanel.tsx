// 频道聊天面板。
//
// `full`：频道聊天页中间那一栏（顶栏 + 置顶栏 + 消息列表 + 输入区）。
// `slim`：放映厅右侧的精简聊天（小顶栏 + 紧凑消息列表 + 一行输入）。
//
// 两种样式共用同一套消息渲染；数据全部来自 `useChannelStore`，
// 操作全部走 `channelController`。

import { ArrowDown, MessageSquare, Pin, UserPlus } from 'lucide-react';
import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    type JSX
} from 'react';
import { useTranslation } from 'react-i18next';

import type {
    ChannelMember,
    ChannelReactionKind
} from '@/features/party/channel/channelProtocol';
import {
    isChannelHost,
    latestConfirmedSeq,
    unreadMessageCount
} from '@/features/party/channel/channelSelectors';
import type { ChannelChatMessage } from '@/features/party/channel/channelStore';
import { useChannelStore } from '@/features/party/channel/channelStore';
import { useMinuteNowMs } from '@/lib/useMinuteNowMs';
import { copyTextToClipboard } from '@/services/clipboardService';
import { useRuntimeStore } from '@/state/runtimeStore';

import { ChatComposer } from './ChatComposer';
import { channelController } from './chatController';
import { toastChannelError, toastChannelResult } from './chatFeedback';
import { ChatInviteMenu } from './ChatInviteMenu';
import { ChatMemberCard } from './ChatMemberCard';
import { ChatMessageItem } from './ChatMessageItem';
import { ChatPinnedBar, ChatPinnedList } from './ChatPinnedBar';
import { ChatTypingRow } from './ChatTypingRow';
import { buildChatRows } from './chatUtils';

const EMPTY_MEMBERS: readonly ChannelMember[] = [];
const EMPTY_PINNED: readonly number[] = [];
const EMPTY_TYPING: readonly string[] = [];

/** 距离底部不超过这么多像素就算「在底部」。 */
const SCROLL_BOTTOM_THRESHOLD_PX = 24;
/** 点引用 / 置顶跳过去之后高亮多久。 */
const HIGHLIGHT_MS = 1600;

const HEADER_ICON_BUTTON_CLASS_NAME =
    'relative flex size-7 items-center justify-center rounded-[6px] text-content-secondary transition-colors hover:bg-foreground/10 hover:text-foreground';

function usePageVisible(): boolean {
    const [visible, setVisible] = useState(
        () => document.visibilityState !== 'hidden'
    );
    useEffect(() => {
        const handleChange = () => {
            setVisible(document.visibilityState !== 'hidden');
        };
        document.addEventListener('visibilitychange', handleChange);
        return () => {
            document.removeEventListener('visibilitychange', handleChange);
        };
    }, []);
    return visible;
}

export function ChannelChatPanel({
    variant
}: {
    variant: 'full' | 'slim';
}): JSX.Element {
    const { t } = useTranslation();
    const isFull = variant === 'full';
    const channel = useChannelStore((state) => state.channel);
    const messages = useChannelStore((state) => state.messages);
    const typingUserIds = useChannelStore((state) => state.typingUserIds);
    const lastReadSeq = useChannelStore((state) => state.lastReadSeq);
    const myUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const nowMs = useMinuteNowMs();
    const pageVisible = usePageVisible();

    const [replyToSeq, setReplyToSeq] = useState<number | null>(null);
    const [memberCard, setMemberCard] = useState<{
        userId: string;
        anchor: HTMLElement;
    } | null>(null);
    const [pinnedAnchor, setPinnedAnchor] = useState<HTMLElement | null>(null);
    const [inviteAnchor, setInviteAnchor] = useState<HTMLElement | null>(null);
    const [highlight, setHighlight] = useState<{
        seq: number;
        nonce: number;
    } | null>(null);
    const [atBottom, setAtBottom] = useState(true);
    const scrollRef = useRef<HTMLDivElement | null>(null);
    const stickToBottomRef = useRef(true);

    const members = channel?.members ?? EMPTY_MEMBERS;
    const pinnedSeqs = channel?.pinned ?? EMPTY_PINNED;

    const membersById = useMemo(() => {
        const map = new Map<string, ChannelMember>();
        for (const member of members) {
            map.set(member.userId, member);
        }
        return map;
    }, [members]);

    const messagesBySeq = useMemo(() => {
        const map = new Map<number, ChannelChatMessage>();
        for (const message of messages) {
            map.set(message.seq, message);
        }
        return map;
    }, [messages]);

    const rows = useMemo(
        () => buildChatRows(messages, lastReadSeq),
        [messages, lastReadSeq]
    );

    const pinnedMessages = useMemo(
        () =>
            pinnedSeqs
                .map((seq) => messagesBySeq.get(seq))
                .filter(
                    (message): message is ChannelChatMessage =>
                        message !== undefined
                ),
        [pinnedSeqs, messagesBySeq]
    );
    const missingPinnedSeqs = useMemo(
        () => pinnedSeqs.filter((seq) => !messagesBySeq.has(seq)),
        [pinnedSeqs, messagesBySeq]
    );

    const typingNames = useMemo(() => {
        const ids = typingUserIds ?? EMPTY_TYPING;
        return ids
            .filter((userId) => userId !== myUserId)
            .map((userId) => membersById.get(userId)?.displayName || userId);
    }, [typingUserIds, membersById, myUserId]);

    const unreadCount = unreadMessageCount(messages, lastReadSeq);
    const latestSeq = latestConfirmedSeq(messages);
    const canMarkRead = latestSeq > lastReadSeq;
    const isHost = isChannelHost(channel, myUserId);
    const inChannel = Boolean(channel);
    const channelTitle = channel?.title ?? '';

    const replyTo =
        replyToSeq === null ? null : (messagesBySeq.get(replyToSeq) ?? null);
    const replyAuthorName = replyTo
        ? membersById.get(replyTo.fromUserId)?.displayName || replyTo.fromUserId
        : '';

    const scrollToBottom = useCallback(() => {
        const element = scrollRef.current;
        if (!element) {
            return;
        }
        element.scrollTop = element.scrollHeight;
        stickToBottomRef.current = true;
        setAtBottom(true);
    }, []);

    const handleScroll = useCallback(() => {
        const element = scrollRef.current;
        if (!element) {
            return;
        }
        const bottom =
            element.scrollHeight - element.scrollTop - element.clientHeight <=
            SCROLL_BOTTOM_THRESHOLD_PX;
        stickToBottomRef.current = bottom;
        setAtBottom(bottom);
    }, []);

    // 新消息到达时，如果本来就在底部就跟着滚到底。
    useLayoutEffect(() => {
        const element = scrollRef.current;
        if (!element || !stickToBottomRef.current) {
            return;
        }
        element.scrollTop = element.scrollHeight;
    }, [messages]);

    // 在底部且页面可见时，把已读位置推到最新。
    useEffect(() => {
        if (!atBottom || !pageVisible || !canMarkRead) {
            return;
        }
        channelController.markRead();
    }, [atBottom, pageVisible, canMarkRead, latestSeq]);

    useEffect(() => {
        if (!highlight) {
            return undefined;
        }
        const timer = window.setTimeout(() => setHighlight(null), HIGHLIGHT_MS);
        return () => {
            window.clearTimeout(timer);
        };
    }, [highlight]);

    const handleJumpTo = useCallback((seq: number) => {
        const container = scrollRef.current;
        if (!container) {
            return;
        }
        const target = container.querySelector<HTMLElement>(
            `[data-seq="${seq}"]`
        );
        if (!target) {
            return;
        }
        if (typeof target.scrollIntoView === 'function') {
            target.scrollIntoView({ block: 'center' });
        }
        stickToBottomRef.current = false;
        setAtBottom(false);
        setHighlight({ seq, nonce: Date.now() });
    }, []);

    const handleOpenMember = useCallback(
        (userId: string, anchor: HTMLElement) => {
            setMemberCard((current) =>
                current?.userId === userId ? null : { userId, anchor }
            );
        },
        []
    );

    const handleSend = useCallback(
        (
            text: string,
            options: { replyTo: number | null; mentions: string[] }
        ) => {
            scrollToBottom();
            setReplyToSeq(null);
            void channelController
                .sendMessage(text, options)
                .catch(() => toastChannelError(t));
        },
        [scrollToBottom, t]
    );

    const handleSendImage = useCallback(
        async (file: File): Promise<boolean> => {
            scrollToBottom();
            try {
                await channelController.sendImage(file);
                return true;
            } catch {
                toastChannelError(t);
                return false;
            }
        },
        [scrollToBottom, t]
    );

    const handleToggleReaction = useCallback(
        (seq: number, kind: ChannelReactionKind) => {
            void channelController
                .toggleReaction(seq, kind)
                .catch(() => toastChannelError(t));
        },
        [t]
    );

    const handleCopy = useCallback(
        (text: string) => {
            void copyTextToClipboard(text, {
                successMessage: t('view.channel.chat.copied')
            });
        },
        [t]
    );

    const handleRecall = useCallback(
        (seq: number) => {
            void channelController
                .recallMessage(seq)
                .catch(() => toastChannelError(t));
        },
        [t]
    );

    const handleDelete = useCallback(
        (seq: number) => {
            void channelController
                .deleteMessage(seq)
                .catch(() => toastChannelError(t));
        },
        [t]
    );

    const handleTogglePin = useCallback(
        (seq: number, pinned: boolean) => {
            // 控制器只有「置顶一条」和「清空全部」两种入口，没有取消单条。
            void channelController
                .setPinnedMessage(pinned ? null : seq)
                .then((result) => {
                    toastChannelResult(t, result);
                })
                .catch(() => toastChannelError(t));
        },
        [t]
    );

    const handleUnpinAll = useCallback(() => {
        void channelController
            .setPinnedMessage(null)
            .then((result) => {
                toastChannelResult(t, result);
            })
            .catch(() => toastChannelError(t));
    }, [t]);

    const handleRetry = useCallback((localId: string) => {
        channelController.retryMessage(localId);
    }, []);

    const handleWatchActivity = useCallback(() => {
        void channelController
            .setStage('watch')
            .then((result) => {
                toastChannelResult(t, result);
            })
            .catch(() => toastChannelError(t));
    }, [t]);

    const listContent = rows.length ? (
        rows.map((row) => (
            <ChatMessageItem
                key={row.key}
                row={row}
                density={variant}
                channel={channel}
                membersById={membersById}
                messagesBySeq={messagesBySeq}
                myUserId={myUserId}
                isHost={isHost}
                pinnedSeqs={pinnedSeqs}
                highlighted={highlight?.seq === row.message.seq}
                inChannel={inChannel}
                nowMs={nowMs}
                onReply={(message) => setReplyToSeq(message.seq)}
                onJumpTo={handleJumpTo}
                onOpenMember={handleOpenMember}
                onToggleReaction={handleToggleReaction}
                onCopy={handleCopy}
                onRecall={handleRecall}
                onDelete={handleDelete}
                onTogglePin={handleTogglePin}
                onUnpinAll={handleUnpinAll}
                onRetry={handleRetry}
                onWatchActivity={handleWatchActivity}
            />
        ))
    ) : (
        <div
            data-testid="chat-empty"
            className="text-content-tertiary flex h-full min-h-[120px] items-center justify-center text-[12px]"
        >
            {t('view.channel.chat.empty')}
        </div>
    );

    return (
        <div className="bg-background text-foreground relative flex h-full min-h-0 min-w-0 flex-1 flex-col">
            {isFull ? (
                <header className="border-stroke-subtle flex h-11 shrink-0 items-center gap-2 border-b px-4">
                    <MessageSquare className="text-content-secondary size-3.5 shrink-0" />
                    <span className="text-foreground text-[14px] font-semibold">
                        {t('view.channel.common.chat_room')}
                    </span>
                    <span className="text-content-tertiary text-[12px]">
                        {t('view.channel.chat.subtitle')}
                    </span>
                    <span className="ml-auto" />
                    <button
                        type="button"
                        aria-label={t('view.channel.chat.pinned_title')}
                        title={t('view.channel.chat.pinned_title')}
                        onClick={(event) => {
                            const anchor = event.currentTarget;
                            setPinnedAnchor((current) =>
                                current ? null : anchor
                            );
                        }}
                        className={HEADER_ICON_BUTTON_CLASS_NAME}
                    >
                        <Pin className="size-3.5" />
                        {pinnedSeqs.length ? (
                            <span className="absolute top-px right-px flex h-3 min-w-3 items-center justify-center rounded-full bg-[#4f8cff] px-[3px] text-[9px] leading-none text-white">
                                {pinnedSeqs.length}
                            </span>
                        ) : null}
                    </button>
                    <button
                        type="button"
                        aria-label={t('view.channel.common.invite_friends')}
                        title={t('view.channel.common.invite_friends')}
                        onClick={(event) => {
                            const anchor = event.currentTarget;
                            setInviteAnchor((current) =>
                                current ? null : anchor
                            );
                        }}
                        className={HEADER_ICON_BUTTON_CLASS_NAME}
                    >
                        <UserPlus className="size-3.5" />
                    </button>
                </header>
            ) : (
                <header className="border-stroke-subtle text-foreground flex h-9 shrink-0 items-center gap-1.5 border-b px-3 text-[12px]">
                    <MessageSquare className="text-content-secondary size-3.5 shrink-0" />
                    <span className="truncate">{channelTitle}</span>
                    <span className="text-content-tertiary shrink-0">
                        {t('view.channel.chat.slim_title')}
                    </span>
                </header>
            )}
            {isFull ? (
                <ChatPinnedBar
                    pinned={pinnedMessages}
                    membersById={membersById}
                    onOpen={(anchor) => setPinnedAnchor(anchor)}
                />
            ) : null}
            <div className="relative flex min-h-0 flex-1 flex-col">
                <div
                    ref={scrollRef}
                    data-testid="channel-chat-scroll"
                    onScroll={handleScroll}
                    className={
                        isFull
                            ? 'min-h-0 flex-1 overflow-y-auto px-4 pt-2.5'
                            : 'min-h-0 flex-1 overflow-y-auto px-3 py-3'
                    }
                >
                    {listContent}
                    <ChatTypingRow names={typingNames} />
                </div>
                {isFull && !atBottom && unreadCount > 0 ? (
                    <button
                        type="button"
                        data-testid="chat-new-messages"
                        onClick={scrollToBottom}
                        className="absolute right-5 bottom-4 flex h-[26px] items-center gap-1.5 rounded-full bg-[#4f8cff] pr-3 pl-2.5 text-[12px] text-white shadow-lg"
                    >
                        <ArrowDown className="size-3" />
                        {t('view.channel.chat.new_messages', {
                            count: unreadCount
                        })}
                    </button>
                ) : null}
            </div>
            <ChatComposer
                density={variant}
                channelTitle={channelTitle}
                members={members}
                myUserId={myUserId}
                replyTo={replyTo}
                replyAuthorName={replyAuthorName}
                onCancelReply={() => setReplyToSeq(null)}
                onSend={handleSend}
                onSendImage={handleSendImage}
            />
            {memberCard ? (
                <ChatMemberCard
                    userId={memberCard.userId}
                    anchor={memberCard.anchor}
                    onClose={() => setMemberCard(null)}
                />
            ) : null}
            {pinnedAnchor ? (
                <ChatPinnedList
                    pinned={pinnedMessages}
                    missingSeqs={missingPinnedSeqs}
                    membersById={membersById}
                    anchor={pinnedAnchor}
                    onClose={() => setPinnedAnchor(null)}
                    onJump={handleJumpTo}
                />
            ) : null}
            {inviteAnchor ? (
                <ChatInviteMenu
                    anchor={inviteAnchor}
                    onClose={() => setInviteAnchor(null)}
                />
            ) : null}
        </div>
    );
}
