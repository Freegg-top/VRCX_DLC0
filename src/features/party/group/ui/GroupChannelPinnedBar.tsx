// 群组频道的置顶栏（有置顶消息时显示在消息列表顶部）与点开后弹出的置顶列表。
//
// 排版与临时频道的 `ChatPinnedBar` 一致，区别只在消息结构（群组消息自带发送者资料）；
// 群主 / 管理员可以直接在置顶栏和置顶列表里取消置顶。

import { Pin, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { ChatAvatar } from '@/features/party/chat/ChatAvatar';
import { ChatPopover } from '@/features/party/chat/ChatPopover';

import type { GroupChannelMessage } from './core';
import { groupChannelQuoteText } from './groupChannelUiUtils';

function pinnedLine(
    message: GroupChannelMessage,
    t: (key: string) => string
): { name: string; text: string } {
    return {
        name: message.from.displayName || message.from.userId,
        text: groupChannelQuoteText(message, t)
    };
}

export function GroupChannelPinnedBar({
    pinned,
    onOpen,
    canUnpin = false,
    onUnpin
}: {
    pinned: readonly GroupChannelMessage[];
    onOpen: (anchor: HTMLElement) => void;
    /** 群主 / 管理员：置顶栏右侧出现「取消置顶」。 */
    canUnpin?: boolean;
    onUnpin?: (seq: number) => void;
}) {
    const { t } = useTranslation();
    const latest = pinned[0];
    if (!latest) {
        return null;
    }
    const line = pinnedLine(latest, t);
    return (
        <div className="border-stroke-subtle text-content-secondary flex h-7 w-full shrink-0 items-center gap-2 border-b px-4 text-[12px]">
            <button
                type="button"
                data-testid="group-pinned-bar"
                onClick={(event) => onOpen(event.currentTarget)}
                className="hover:bg-foreground/[.03] -mx-1 flex h-full min-w-0 flex-1 items-center gap-2 rounded px-1 text-left transition-colors"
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
            {canUnpin && onUnpin ? (
                <button
                    type="button"
                    data-testid="group-pinned-unpin"
                    aria-label={t('view.channel.chat.unpin')}
                    title={t('view.channel.chat.unpin')}
                    onClick={() => onUnpin(latest.seq)}
                    className="text-content-tertiary hover:bg-foreground/10 hover:text-foreground flex size-5 shrink-0 items-center justify-center rounded transition-colors"
                >
                    <X className="size-3" />
                </button>
            ) : null}
        </div>
    );
}

export function GroupChannelPinnedList({
    pinned,
    anchor,
    onClose,
    onJump,
    canUnpin = false,
    onUnpin
}: {
    pinned: readonly GroupChannelMessage[];
    anchor: HTMLElement | null;
    onClose: () => void;
    onJump: (seq: number) => void;
    canUnpin?: boolean;
    onUnpin?: (seq: number) => void;
}) {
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
            {!pinned.length ? (
                <div className="text-content-tertiary px-2 py-1.5 text-[12px]">
                    {t('view.channel.chat.pinned_empty')}
                </div>
            ) : null}
            {pinned.map((message) => {
                const displayName =
                    message.from.displayName || message.from.userId;
                return (
                    <div
                        key={message.seq}
                        data-pinned-seq={message.seq}
                        className="hover:bg-foreground/[.06] flex w-full items-start gap-2 rounded-[6px] px-2 py-1.5 transition-colors"
                    >
                        <button
                            type="button"
                            data-testid={`group-pinned-item-${message.seq}`}
                            onClick={() => {
                                onJump(message.seq);
                                onClose();
                            }}
                            className="flex min-w-0 flex-1 items-start gap-2 text-left"
                        >
                            <ChatAvatar
                                userId={message.from.userId}
                                displayName={displayName}
                                avatarUrl={message.from.avatarUrl}
                                size="xs"
                                className="mt-0.5"
                            />
                            <span className="min-w-0">
                                <span className="text-content-tertiary block truncate text-[11px]">
                                    {displayName}
                                </span>
                                <span className="text-foreground block truncate text-[12px]">
                                    {groupChannelQuoteText(message, t)}
                                </span>
                            </span>
                        </button>
                        {canUnpin && onUnpin ? (
                            <button
                                type="button"
                                data-testid={`group-pinned-unpin-${message.seq}`}
                                aria-label={t('view.channel.chat.unpin')}
                                title={t('view.channel.chat.unpin')}
                                onClick={() => onUnpin(message.seq)}
                                className="text-content-tertiary hover:bg-foreground/10 hover:text-foreground mt-0.5 flex size-5 shrink-0 items-center justify-center rounded transition-colors"
                            >
                                <X className="size-3" />
                            </button>
                        ) : null}
                    </div>
                );
            })}
        </ChatPopover>
    );
}
