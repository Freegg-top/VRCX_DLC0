// 置顶栏（有置顶消息时显示在消息列表顶部）与点开后弹出的置顶列表。

import { Pin } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { ChannelMember } from '@/features/party/channel/channelProtocol';
import type { ChannelChatMessage } from '@/features/party/channel/channelStore';

import { ChatAvatar } from './ChatAvatar';
import { ChatPopover } from './ChatPopover';
import { chatQuotePreviewText } from './chatUtils';

function pinnedLine(
    message: ChannelChatMessage,
    membersById: ReadonlyMap<string, ChannelMember>,
    t: (key: string) => string
): { name: string; text: string } {
    return {
        name:
            membersById.get(message.fromUserId)?.displayName ||
            message.fromUserId,
        text: chatQuotePreviewText(message, t)
    };
}

type ChatPinnedBarProps = {
    pinned: readonly ChannelChatMessage[];
    membersById: ReadonlyMap<string, ChannelMember>;
    onOpen: (anchor: HTMLElement) => void;
};

export function ChatPinnedBar({
    pinned,
    membersById,
    onOpen
}: ChatPinnedBarProps) {
    const { t } = useTranslation();
    const latest = pinned[0];
    if (!latest) {
        return null;
    }
    const line = pinnedLine(latest, membersById, t);
    return (
        <button
            type="button"
            data-testid="chat-pinned-bar"
            onClick={(event) => onOpen(event.currentTarget)}
            className="border-stroke-subtle text-content-secondary hover:bg-foreground/[.03] flex h-7 w-full shrink-0 items-center gap-2 border-b px-4 text-left text-[12px] transition-colors"
        >
            <Pin className="size-3 shrink-0 text-[#f59e0b]" />
            <span className="truncate">
                {t('view.channel.chat.quote_line', line)}
            </span>
            {pinned.length > 1 ? (
                <span className="text-content-tertiary ml-auto shrink-0 text-[11px]">
                    {pinned.length}
                </span>
            ) : null}
        </button>
    );
}

type ChatPinnedListProps = {
    pinned: readonly ChannelChatMessage[];
    /** 置顶了、但已经不在消息列表里的 seq。 */
    missingSeqs: readonly number[];
    membersById: ReadonlyMap<string, ChannelMember>;
    anchor: HTMLElement | null;
    onClose: () => void;
    onJump: (seq: number) => void;
};

export function ChatPinnedList({
    pinned,
    missingSeqs,
    membersById,
    anchor,
    onClose,
    onJump
}: ChatPinnedListProps) {
    const { t } = useTranslation();
    return (
        <ChatPopover
            open
            anchor={anchor}
            onClose={onClose}
            align="end"
            className="border-stroke-default bg-popover w-[300px] rounded-[9px] border p-1 shadow-2xl"
        >
            <div className="text-content-tertiary px-2 py-1 text-[11px]">
                {t('view.channel.chat.pinned_title')}
            </div>
            {!pinned.length && !missingSeqs.length ? (
                <div className="text-content-tertiary px-2 py-1.5 text-[12px]">
                    {t('view.channel.chat.pinned_empty')}
                </div>
            ) : null}
            {pinned.map((message) => {
                const member = membersById.get(message.fromUserId);
                return (
                    <button
                        key={message.seq}
                        type="button"
                        data-pinned-seq={message.seq}
                        onClick={() => {
                            onJump(message.seq);
                            onClose();
                        }}
                        className="hover:bg-foreground/[.06] flex w-full items-start gap-2 rounded-[6px] px-2 py-1.5 text-left transition-colors"
                    >
                        <ChatAvatar
                            userId={message.fromUserId}
                            displayName={
                                member?.displayName || message.fromUserId
                            }
                            avatarUrl={member?.avatarUrl ?? null}
                            size="xs"
                            className="mt-0.5"
                        />
                        <span className="min-w-0">
                            <span className="text-content-tertiary block truncate text-[11px]">
                                {member?.displayName || message.fromUserId}
                            </span>
                            <span className="text-foreground block truncate text-[12px]">
                                {chatQuotePreviewText(message, t)}
                            </span>
                        </span>
                    </button>
                );
            })}
            {missingSeqs.map((seq) => (
                <div
                    key={seq}
                    className="text-content-tertiary px-2 py-1.5 text-[12px]"
                >
                    {t('view.channel.chat.quote_missing')}
                </div>
            ))}
        </ChatPopover>
    );
}
