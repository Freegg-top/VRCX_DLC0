// 输入 `@` 后弹出的成员选择浮层（频道成员，支持键盘上下选择）。

import { useTranslation } from 'react-i18next';

import type { ChannelMember } from '@/features/party/channel/channelProtocol';
import { cn } from '@/lib/utils';

import { ChatAvatar } from './ChatAvatar';

type ChatMentionPickerProps = {
    members: readonly ChannelMember[];
    activeIndex: number;
    onSelect: (member: ChannelMember) => void;
    onHighlight: (index: number) => void;
};

export function ChatMentionPicker({
    members,
    activeIndex,
    onSelect,
    onHighlight
}: ChatMentionPickerProps) {
    const { t } = useTranslation();
    return (
        <div
            data-testid="chat-mention-picker"
            className="border-stroke-default bg-popover absolute bottom-[calc(100%+6px)] left-0 z-20 w-[210px] rounded-[9px] border p-1 shadow-2xl"
        >
            {members.length ? (
                members.map((member, index) => (
                    <button
                        key={member.userId}
                        type="button"
                        data-mention-option={member.userId}
                        onMouseEnter={() => onHighlight(index)}
                        onClick={() => onSelect(member)}
                        className={cn(
                            'text-foreground flex h-[30px] w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12px]',
                            index === activeIndex && 'bg-[#4f8cff]/16'
                        )}
                    >
                        <ChatAvatar
                            userId={member.userId}
                            displayName={member.displayName}
                            avatarUrl={member.avatarUrl}
                            size="xs"
                        />
                        <span className="truncate">{member.displayName}</span>
                        <span className="text-content-tertiary ml-auto shrink-0 text-[11px]">
                            {member.stage && !member.synced
                                ? t('view.channel.chat.not_synced')
                                : member.stage === 'watch'
                                  ? t('view.channel.chat.in_watch')
                                  : member.stage === 'listen'
                                    ? t('view.channel.chat.in_listen')
                                    : t('view.channel.chat.online')}
                        </span>
                    </button>
                ))
            ) : (
                <div className="text-content-tertiary px-2 py-1.5 text-[12px]">
                    {t('view.channel.chat.mention_empty')}
                </div>
            )}
        </div>
    );
}
