// 群组频道的聊天区（已经在频道里时显示）：置顶栏 + 消息列表 + 输入区。
//
// 排版与临时频道的聊天栏一致（同样的 padding、字号、颜色与悬停操作条），
// 输入区、头像、回应胶囊、悬停操作条都直接复用频道聊天那一套低层部件；
// 消息列表自己实现 —— 群组消息自带发送者资料与角色标记。
//
// 管理动作（群主 / 管理员）：撤回自己的消息、删除任何人的消息、置顶 / 取消置顶。
// 请求没回来之前，对应的那条消息的按钮全部禁用。
// 禁言 / 封禁在右栏成员面板和点头像弹出的成员名片里，状态由频道页统一管
// （`useGroupChannelModeration`），这里只接收那份「我能对成员做什么」。

import { ArrowDown, MicOffIcon } from 'lucide-react';
import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState
} from 'react';
import { useTranslation } from 'react-i18next';

import type { ChannelReactionKind } from '@/features/party/channel/channelProtocol';
import type { ChannelChatMessage } from '@/features/party/channel/channelStore';
import { ChatComposer } from '@/features/party/chat/ChatComposer';
import { useMinuteNowMs } from '@/lib/useMinuteNowMs';
import { copyTextToClipboard } from '@/services/clipboardService';

import type { GroupChannelControllerApi } from '../groupChannelControllerApi';
import type { GroupChannelMessage, GroupChannelPresent } from './core';
import { runGroupChannelActionDetailed } from './core';
import { toastGroupChannelError } from './groupChannelFeedback';
import {
    GroupChannelBanDialog,
    GroupChannelMemberCard,
    GroupChannelMembersPopover,
    type GroupChannelMemberActions
} from './GroupChannelMembers';
import { GroupChannelMessageItem } from './GroupChannelMessageItem';
import {
    GroupChannelPinnedBar,
    GroupChannelPinnedList
} from './GroupChannelPinnedBar';
import {
    buildGroupChannelRows,
    groupChannelComposerMembers,
    groupChannelMutedUntilText,
    groupChannelQuoteText,
    hasGroupChannelReaction,
    isGroupChannelModerator,
    type GroupChannelActiveView
} from './groupChannelUiUtils';
import { useGroupChannelModeration } from './useGroupChannelModeration';

/** 距离底部不超过这么多像素就算「在底部」。 */
const SCROLL_BOTTOM_THRESHOLD_PX = 24;
/** 点引用 / 置顶跳过去之后高亮多久。 */
const HIGHLIGHT_MS = 1600;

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

export function GroupChannelChat({
    active,
    myUserId,
    memberActions,
    membersAnchor = null,
    onCloseMembers,
    density = 'full'
}: {
    active: GroupChannelActiveView;
    myUserId: string | null;
    /**
     * 频道页统一管的成员管理状态（禁言 / 封禁），成员名片和右栏成员面板共用。
     * 不传时聊天区自己管一份（没有右栏的页面，比如放映厅页）。
     */
    memberActions?: GroupChannelMemberActions;
    /** 顶栏「在线成员」按钮：点开后的浮层挂在这里（同一层渲染，免得被列表裁掉）。 */
    membersAnchor?: HTMLElement | null;
    onCloseMembers?: () => void;
    /** 输入区的紧凑程度：频道页用完整版；放映厅右侧的窄栏用紧凑版（和普通频道的放映厅一致）。 */
    density?: 'full' | 'slim';
}) {
    const { t, i18n } = useTranslation();
    const language = i18n?.language ?? 'en';
    const nowMs = useMinuteNowMs();
    const pageVisible = usePageVisible();
    const [replyToSeq, setReplyToSeq] = useState<number | null>(null);
    const [memberCard, setMemberCard] = useState<{
        userId: string;
        anchor: HTMLElement;
        member: GroupChannelPresent;
    } | null>(null);
    const [pinnedAnchor, setPinnedAnchor] = useState<HTMLElement | null>(null);
    const [highlight, setHighlight] = useState<{
        seq: number;
        nonce: number;
    } | null>(null);
    const [atBottom, setAtBottom] = useState(true);
    const [busySeqs, setBusySeqs] = useState<ReadonlySet<number>>(
        () => new Set()
    );
    const [unpinningAll, setUnpinningAll] = useState(false);
    const scrollRef = useRef<HTMLDivElement | null>(null);
    const stickToBottomRef = useRef(true);
    const preserveScrollRef = useRef<{ height: number; top: number } | null>(
        null
    );

    const snapshot = active.snapshot;
    const myRole = snapshot.me.role;
    const canModerate = isGroupChannelModerator(myRole);
    // 频道页把成员管理状态统一管一份传进来；没传（放映厅页）就自己管一份。
    const ownModeration = useGroupChannelModeration({ myRole, myUserId, t });
    const actions = memberActions ?? ownModeration.memberActions;
    const ownsModeration = memberActions === undefined;
    const pinnedSeqs = useMemo(
        () => snapshot.channel.pinned ?? [],
        [snapshot.channel.pinned]
    );

    const messages = useMemo(() => {
        const rows: GroupChannelMessage[] = [];
        for (const seq of active.order) {
            const message = active.messages[seq];
            if (message) {
                rows.push(message);
            }
        }
        return rows;
    }, [active.order, active.messages]);

    const messagesBySeq = useMemo(() => {
        const map = new Map<number, GroupChannelMessage>();
        for (const message of messages) {
            map.set(message.seq, message);
        }
        return map;
    }, [messages]);

    const namesById = useMemo(() => {
        const map = new Map<string, string>();
        for (const member of active.present) {
            map.set(member.userId, member.displayName);
        }
        for (const message of messages) {
            map.set(message.from.userId, message.from.displayName);
        }
        return map;
    }, [active.present, messages]);

    const presentById = useMemo(() => {
        const map = new Map(
            active.present.map((member) => [member.userId, member])
        );
        return map;
    }, [active.present]);

    const rows = useMemo(
        () => buildGroupChannelRows(messages, snapshot.me.lastReadSeq),
        [messages, snapshot.me.lastReadSeq]
    );

    const pinnedMessages = useMemo(
        () =>
            pinnedSeqs
                .map((seq) => messagesBySeq.get(seq))
                .filter(
                    (message): message is GroupChannelMessage =>
                        message !== undefined
                ),
        [pinnedSeqs, messagesBySeq]
    );

    const composerMembers = useMemo(
        () => groupChannelComposerMembers(active.present),
        [active.present]
    );

    const latestSeq = messages.length ? messages[messages.length - 1].seq : 0;
    const canMarkRead = latestSeq > snapshot.me.lastReadSeq;

    // 我自己被禁言：到解除时间为止，输入区不可用。
    const mutedUntilMs = snapshot.me.mutedUntilMs;
    const amMuted = typeof mutedUntilMs === 'number' && mutedUntilMs > nowMs;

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

    // 打开时滚到底；新消息到达时如果本来就在底部就跟着滚到底；
    // 「加载更早的消息」之后保持原来的阅读位置。
    useLayoutEffect(() => {
        const element = scrollRef.current;
        if (!element) {
            return;
        }
        const preserve = preserveScrollRef.current;
        preserveScrollRef.current = null;
        if (preserve && !stickToBottomRef.current) {
            element.scrollTop =
                element.scrollHeight - preserve.height + preserve.top;
            return;
        }
        if (stickToBottomRef.current) {
            element.scrollTop = element.scrollHeight;
        }
    }, [messages]);

    // 在底部且页面可见时，把已读位置推到最新。
    useEffect(() => {
        if (!atBottom || !pageVisible || !canMarkRead) {
            return;
        }
        void runGroupChannelActionDetailed((controller) =>
            controller.markRead(latestSeq)
        );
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
        (userId: string, anchor: HTMLElement, member: GroupChannelPresent) => {
            setMemberCard((current) =>
                current?.userId === userId ? null : { userId, anchor, member }
            );
        },
        []
    );

    const handleLoadOlder = useCallback(() => {
        const element = scrollRef.current;
        if (element) {
            preserveScrollRef.current = {
                height: element.scrollHeight,
                top: element.scrollTop
            };
        }
        void runGroupChannelActionDetailed((controller) =>
            controller.loadOlder()
        ).then((outcome) => {
            if (!outcome.ok) {
                preserveScrollRef.current = null;
                toastGroupChannelError(t, outcome.error);
            }
        });
    }, [t]);

    const handleSend = useCallback(
        (
            text: string,
            options: { replyTo: number | null; mentions: string[] }
        ) => {
            if (amMuted) {
                return;
            }
            scrollToBottom();
            setReplyToSeq(null);
            void runGroupChannelActionDetailed((controller) =>
                controller.sendMessage(text, options)
            ).then((outcome) => {
                if (!outcome.ok) {
                    toastGroupChannelError(t, outcome.error);
                }
            });
        },
        [amMuted, scrollToBottom, t]
    );

    const handleSendImage = useCallback(
        async (file: File): Promise<boolean> => {
            if (amMuted) {
                return false;
            }
            scrollToBottom();
            const outcome = await runGroupChannelActionDetailed((controller) =>
                controller.sendImage(file)
            );
            if (!outcome.ok) {
                toastGroupChannelError(t, outcome.error);
                return false;
            }
            return true;
        },
        [amMuted, scrollToBottom, t]
    );

    const handleToggleReaction = useCallback(
        (seq: number, kind: ChannelReactionKind) => {
            const message = messagesBySeq.get(seq);
            const on = message
                ? !hasGroupChannelReaction(message, kind, myUserId)
                : true;
            void runGroupChannelActionDetailed((controller) =>
                controller.toggleReaction(seq, kind, on)
            ).then((outcome) => {
                if (!outcome.ok) {
                    toastGroupChannelError(t, outcome.error);
                }
            });
        },
        [messagesBySeq, myUserId, t]
    );

    const handleCopy = useCallback(
        (text: string) => {
            void copyTextToClipboard(text, {
                successMessage: t('view.channel.chat.copied')
            });
        },
        [t]
    );

    /** 对某条消息发一次请求：请求期间这条消息的操作条禁用；失败弹提示。 */
    const runMessageAction = useCallback(
        async (
            seq: number,
            action: (controller: GroupChannelControllerApi) => Promise<void>
        ): Promise<boolean> => {
            setBusySeqs((current) => {
                const next = new Set(current);
                next.add(seq);
                return next;
            });
            const outcome = await runGroupChannelActionDetailed(action);
            setBusySeqs((current) => {
                if (!current.has(seq)) {
                    return current;
                }
                const next = new Set(current);
                next.delete(seq);
                return next;
            });
            if (!outcome.ok) {
                toastGroupChannelError(t, outcome.error);
                return false;
            }
            return true;
        },
        [t]
    );

    // 作者撤回与管理员删除走同一个接口：由服务端按身份决定标成 `recalled` 还是 `deleted`。
    const handleRemove = useCallback(
        (seq: number) => {
            void runMessageAction(seq, (controller) =>
                controller.deleteMessage(seq)
            );
        },
        [runMessageAction]
    );

    const handleTogglePin = useCallback(
        (seq: number, pinned: boolean) => {
            const next = pinned
                ? pinnedSeqs.filter((value) => value !== seq)
                : [seq, ...pinnedSeqs].slice(0, 5);
            void runMessageAction(seq, (controller) =>
                controller.setPinned(next)
            );
        },
        [pinnedSeqs, runMessageAction]
    );

    const handleUnpinAll = useCallback(async () => {
        setUnpinningAll(true);
        const outcome = await runGroupChannelActionDetailed((controller) =>
            controller.setPinned([])
        );
        setUnpinningAll(false);
        if (!outcome.ok) {
            toastGroupChannelError(t, outcome.error);
        }
    }, [t]);

    const replySource =
        replyToSeq === null ? null : (messagesBySeq.get(replyToSeq) ?? null);
    const replyTo = useMemo<ChannelChatMessage | null>(() => {
        if (!replySource) {
            return null;
        }
        return {
            seq: replySource.seq,
            fromUserId: replySource.from.userId,
            kind: 'text',
            atMs: replySource.atMs,
            // 输入区的引用预览只认频道消息的结构：正文换成群组这边的预览文字。
            text: groupChannelQuoteText(replySource, t),
            image: null,
            item: null,
            replyTo: null,
            mentions: [],
            reactions: [],
            removed: null
        };
    }, [replySource, t]);
    const replyAuthorName = replySource
        ? replySource.from.displayName || replySource.from.userId
        : '';

    // 人已经不在在线名单里（离线 / 被封）时，用点开名片时带上来的发送者资料。
    const memberCardMember = memberCard
        ? (presentById.get(memberCard.userId) ?? memberCard.member)
        : null;
    return (
        <>
            <GroupChannelPinnedBar
                pinned={pinnedMessages}
                onOpen={(anchor) => setPinnedAnchor(anchor)}
                canUnpin={canModerate}
                onUnpin={(seq) => handleTogglePin(seq, true)}
            />
            <div className="relative flex min-h-0 flex-1 flex-col">
                <div
                    ref={scrollRef}
                    data-testid="group-channel-scroll"
                    onScroll={handleScroll}
                    className="min-h-0 flex-1 overflow-y-auto px-4 pt-2.5"
                >
                    {active.hasOlder ? (
                        <div className="mb-1 flex justify-center">
                            <button
                                type="button"
                                data-testid="group-load-older"
                                disabled={active.loadingOlder}
                                onClick={handleLoadOlder}
                                className="text-content-tertiary hover:text-foreground rounded-full px-3 py-1 text-[11px] transition-colors disabled:opacity-50"
                            >
                                {active.loadingOlder
                                    ? t('view.channel_group.list.loading_older')
                                    : t('view.channel_group.list.load_older')}
                            </button>
                        </div>
                    ) : null}
                    {rows.length ? (
                        rows.map((row) => (
                            <GroupChannelMessageItem
                                key={row.key}
                                row={row}
                                replyTarget={
                                    row.message.replyTo === null
                                        ? undefined
                                        : messagesBySeq.get(row.message.replyTo)
                                }
                                namesById={namesById}
                                myUserId={myUserId}
                                canModerate={canModerate}
                                pinnedSeqs={pinnedSeqs}
                                highlighted={highlight?.seq === row.message.seq}
                                nowMs={nowMs}
                                language={language}
                                disabled={
                                    busySeqs.has(row.message.seq) ||
                                    unpinningAll
                                }
                                onReply={(message) =>
                                    setReplyToSeq(message.seq)
                                }
                                onJumpTo={handleJumpTo}
                                onOpenMember={handleOpenMember}
                                onToggleReaction={handleToggleReaction}
                                onCopy={handleCopy}
                                onRecall={handleRemove}
                                onDelete={handleRemove}
                                onTogglePin={handleTogglePin}
                                onUnpinAll={() => {
                                    void handleUnpinAll();
                                }}
                            />
                        ))
                    ) : (
                        <div
                            data-testid="group-channel-empty"
                            className="text-content-tertiary flex h-full min-h-[120px] items-center justify-center text-[12px]"
                        >
                            {t('view.channel_group.list.empty')}
                        </div>
                    )}
                </div>
                {!atBottom && active.unread > 0 ? (
                    <button
                        type="button"
                        data-testid="group-new-messages"
                        onClick={scrollToBottom}
                        className="absolute right-5 bottom-4 flex h-[26px] items-center gap-1.5 rounded-full bg-[#4f8cff] pr-3 pl-2.5 text-[12px] text-white shadow-lg"
                    >
                        <ArrowDown className="size-3" />
                        {t('view.channel.chat.new_messages', {
                            count: active.unread
                        })}
                    </button>
                ) : null}
            </div>
            {amMuted ? (
                <div
                    className="border-stroke-subtle text-content-secondary mx-4 mb-2 flex shrink-0 items-center gap-2 rounded-[10px] border px-3 py-2 text-[12px]"
                    data-testid="group-composer-muted"
                >
                    <MicOffIcon className="size-3.5 shrink-0 text-[#f59e0b]" />
                    {t('view.channel_group.composer_muted', {
                        time: groupChannelMutedUntilText(
                            mutedUntilMs as number,
                            language
                        )
                    })}
                </div>
            ) : null}
            <div
                className={amMuted ? 'shrink-0 opacity-50' : 'shrink-0'}
                aria-disabled={amMuted}
                inert={amMuted}
                data-testid="group-composer"
            >
                <ChatComposer
                    density={density}
                    channelTitle={snapshot.channel.title}
                    members={composerMembers}
                    myUserId={myUserId}
                    replyTo={replyTo}
                    replyAuthorName={replyAuthorName}
                    onCancelReply={() => setReplyToSeq(null)}
                    onSend={handleSend}
                    onSendImage={handleSendImage}
                    onTyping={() => undefined}
                />
            </div>
            {memberCard && memberCardMember ? (
                <GroupChannelMemberCard
                    member={memberCardMember}
                    anchor={memberCard.anchor}
                    onClose={() => setMemberCard(null)}
                    actions={actions}
                />
            ) : null}
            {pinnedAnchor ? (
                <GroupChannelPinnedList
                    pinned={pinnedMessages}
                    anchor={pinnedAnchor}
                    onClose={() => setPinnedAnchor(null)}
                    onJump={handleJumpTo}
                    canUnpin={canModerate}
                    onUnpin={(seq) => handleTogglePin(seq, true)}
                />
            ) : null}
            {membersAnchor ? (
                <GroupChannelMembersPopover
                    present={active.present}
                    anchor={membersAnchor}
                    onClose={() => onCloseMembers?.()}
                    actions={actions}
                />
            ) : null}
            {ownsModeration ? (
                <GroupChannelBanDialog
                    request={ownModeration.banRequest}
                    busy={ownModeration.banBusy}
                    onConfirm={ownModeration.confirmBan}
                    onCancel={ownModeration.dismissBan}
                />
            ) : null}
        </>
    );
}
