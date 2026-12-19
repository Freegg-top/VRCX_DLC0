// 消息右上角的悬停操作条：回复、表情回应、复制文字、更多。
// 精简版（放映厅）只留「更多」，其余动作收进菜单里。

import { Copy, CornerUpLeft, MoreHorizontal, SmilePlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { ChannelReactionKind } from '@/features/party/channel/channelProtocol';
import { cn } from '@/lib/utils';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger
} from '@/ui/shadcn/dropdown-menu';

import { ChatReactionPicker } from './ChatReactions';
import type { ChatDensity } from './chatUtils';

type ChatMessageToolbarProps = {
    /** 鼠标停在消息上、或焦点在消息里时显示（样式由 CSS 悬停 / 焦点兜底）。 */
    visible: boolean;
    density: ChatDensity;
    /** 这条消息有没有可复制的文字。 */
    canCopy: boolean;
    /** 我自己发的消息：显示「撤回」。 */
    isMine: boolean;
    /** 我是房主、且这条是别人的消息：显示「删除」。 */
    canDelete: boolean;
    /** 我是房主：显示「置顶 / 取消置顶」。 */
    canPin: boolean;
    isPinned: boolean;
    /** 频道里现在有没有置顶消息（决定「取消全部置顶」出不出现）。 */
    hasPinned: boolean;
    onReply: () => void;
    onCopy: () => void;
    onToggleReaction: (kind: ChannelReactionKind) => void;
    onRecall: () => void;
    onDelete: () => void;
    onTogglePin: () => void;
    onUnpinAll: () => void;
    /** 这条消息正在处理中（撤回 / 删除 / 置顶的请求还没回来）：整条操作条禁用。 */
    disabled?: boolean;
    /** 「更多」菜单里一条都没有时传 false：不显示一个点了没东西的空菜单。 */
    showMore?: boolean;
    className?: string;
};

const ICON_BUTTON_CLASS_NAME =
    'flex h-[22px] w-6 items-center justify-center rounded text-content-secondary transition-colors hover:bg-foreground/10 hover:text-foreground';

export function ChatMessageToolbar({
    visible,
    density,
    canCopy,
    isMine,
    canDelete,
    canPin,
    isPinned,
    hasPinned,
    onReply,
    onCopy,
    onToggleReaction,
    onRecall,
    onDelete,
    onTogglePin,
    onUnpinAll,
    disabled = false,
    showMore = true,
    className
}: ChatMessageToolbarProps) {
    const { t } = useTranslation();
    const [pickerOpen, setPickerOpen] = useState(false);
    const isFull = density === 'full';

    // 操作条一直挂在消息上（显示与否交给 CSS），鼠标移开时收起回应选择。
    useEffect(() => {
        if (!visible) {
            setPickerOpen(false);
        }
    }, [visible]);

    return (
        <div
            aria-hidden={!visible}
            className={cn(
                'absolute -top-[13px] right-2 z-10 items-center gap-1',
                visible
                    ? 'flex'
                    : 'hidden group-focus-within:flex group-hover:flex',
                className
            )}
        >
            {isFull && pickerOpen ? (
                <ChatReactionPicker
                    onPick={(kind) => {
                        setPickerOpen(false);
                        onToggleReaction(kind);
                    }}
                />
            ) : null}
            <div className="border-stroke-default bg-popover flex items-center gap-0.5 rounded-[7px] border p-0.5 shadow-lg">
                {isFull ? (
                    <>
                        <button
                            type="button"
                            aria-label={t('view.channel.chat.reply')}
                            title={t('view.channel.chat.reply')}
                            disabled={disabled}
                            onClick={onReply}
                            className={ICON_BUTTON_CLASS_NAME}
                        >
                            <CornerUpLeft className="size-3.5" />
                        </button>
                        <button
                            type="button"
                            aria-label={t('view.channel.chat.react')}
                            title={t('view.channel.chat.react')}
                            aria-expanded={pickerOpen}
                            disabled={disabled}
                            onClick={() => setPickerOpen((open) => !open)}
                            className={ICON_BUTTON_CLASS_NAME}
                        >
                            <SmilePlus className="size-3.5" />
                        </button>
                        {canCopy ? (
                            <button
                                type="button"
                                aria-label={t('view.channel.chat.copy')}
                                title={t('view.channel.chat.copy')}
                                disabled={disabled}
                                onClick={onCopy}
                                className={ICON_BUTTON_CLASS_NAME}
                            >
                                <Copy className="size-3.5" />
                            </button>
                        ) : null}
                    </>
                ) : null}
                {showMore ? (
                    <DropdownMenu>
                        <DropdownMenuTrigger
                            aria-label={t('view.channel.chat.more')}
                            title={t('view.channel.chat.more')}
                            disabled={disabled}
                            className={ICON_BUTTON_CLASS_NAME}
                        >
                            <MoreHorizontal className="size-3.5" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="min-w-36">
                            {!isFull && canCopy ? (
                                <DropdownMenuItem
                                    disabled={disabled}
                                    onClick={onCopy}
                                >
                                    {t('view.channel.chat.copy')}
                                </DropdownMenuItem>
                            ) : null}
                            {isMine ? (
                                <DropdownMenuItem
                                    disabled={disabled}
                                    onClick={onRecall}
                                >
                                    {t('view.channel.chat.recall')}
                                </DropdownMenuItem>
                            ) : null}
                            {canDelete ? (
                                <DropdownMenuItem
                                    variant="destructive"
                                    disabled={disabled}
                                    onClick={onDelete}
                                >
                                    {t('view.channel.chat.delete')}
                                </DropdownMenuItem>
                            ) : null}
                            {canPin ? (
                                <DropdownMenuItem
                                    disabled={disabled}
                                    onClick={onTogglePin}
                                >
                                    {t(
                                        isPinned
                                            ? 'view.channel.chat.unpin'
                                            : 'view.channel.chat.pin'
                                    )}
                                </DropdownMenuItem>
                            ) : null}
                            {canPin && hasPinned && !isPinned ? (
                                <DropdownMenuItem
                                    disabled={disabled}
                                    onClick={onUnpinAll}
                                >
                                    {t('view.channel.chat.unpin_all')}
                                </DropdownMenuItem>
                            ) : null}
                        </DropdownMenuContent>
                    </DropdownMenu>
                ) : null}
            </div>
        </div>
    );
}
