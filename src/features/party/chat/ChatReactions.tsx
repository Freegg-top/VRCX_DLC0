// 表情回应：消息下方的胶囊（图标 + 人数）与悬停条里点开的那一排图标。
// 界面一律用 lucide 线性图标，不用 emoji 字符。

import {
    Hand,
    Heart,
    PartyPopper,
    Smile,
    ThumbsUp,
    type LucideIcon
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type {
    ChannelReaction,
    ChannelReactionKind
} from '@/features/party/channel/channelProtocol';
import { CHANNEL_REACTION_KINDS } from '@/features/party/channel/channelProtocol';
import { cn } from '@/lib/utils';

export const CHAT_REACTION_ICONS: Record<ChannelReactionKind, LucideIcon> = {
    smile: Smile,
    thumb: ThumbsUp,
    heart: Heart,
    hand: Hand,
    party: PartyPopper
};

function reactionLabelKey(kind: ChannelReactionKind): string {
    return `view.channel.chat.reaction_${kind}`;
}

type ChatReactionPillsProps = {
    reactions: readonly ChannelReaction[];
    myUserId: string | null;
    onToggle: (kind: ChannelReactionKind) => void;
    className?: string;
};

/** 消息下方已有的回应；点胶囊 = 切换（我点过的高亮）。 */
export function ChatReactionPills({
    reactions,
    myUserId,
    onToggle,
    className
}: ChatReactionPillsProps) {
    const { t } = useTranslation();
    if (!reactions.length) {
        return null;
    }
    return (
        <div className={cn('mt-1.5 flex flex-wrap gap-1.5', className)}>
            {reactions.map((reaction) => {
                const Icon = CHAT_REACTION_ICONS[reaction.kind];
                const mine = Boolean(
                    myUserId && reaction.userIds.includes(myUserId)
                );
                return (
                    <button
                        key={reaction.kind}
                        type="button"
                        data-reaction={reaction.kind}
                        aria-pressed={mine}
                        aria-label={t(reactionLabelKey(reaction.kind))}
                        onClick={() => onToggle(reaction.kind)}
                        className={cn(
                            'inline-flex h-[22px] items-center gap-1 rounded-full border px-2 pl-1.5 text-[11px] transition-colors',
                            mine
                                ? 'border-[#4f8cff]/45 bg-[#4f8cff]/16 text-[#4f8cff] dark:text-[#9cc0ff]'
                                : 'border-stroke-default bg-foreground/[.03] text-content-secondary hover:bg-foreground/[.06] hover:text-foreground'
                        )}
                    >
                        <Icon className="size-3" />
                        <span>{reaction.count}</span>
                    </button>
                );
            })}
        </div>
    );
}

type ChatReactionPickerProps = {
    onPick: (kind: ChannelReactionKind) => void;
    className?: string;
};

/** 悬停条里点开的一排 5 个回应。 */
export function ChatReactionPicker({
    onPick,
    className
}: ChatReactionPickerProps) {
    const { t } = useTranslation();
    return (
        <div
            className={cn(
                'border-stroke-default bg-popover flex items-center gap-0.5 rounded-[7px] border p-0.5 shadow-lg',
                className
            )}
        >
            {CHANNEL_REACTION_KINDS.map((kind) => {
                const Icon = CHAT_REACTION_ICONS[kind];
                return (
                    <button
                        key={kind}
                        type="button"
                        data-reaction={kind}
                        aria-label={t(reactionLabelKey(kind))}
                        onClick={() => onPick(kind)}
                        className="text-content-secondary hover:bg-foreground/10 hover:text-foreground flex size-6 items-center justify-center rounded transition-colors"
                    >
                        <Icon className="size-3.5" />
                    </button>
                );
            })}
        </div>
    );
}
