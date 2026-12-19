// 聊天里的头像：没有可用地址时用「渐变底 + 显示名第一个字」占位。

import { cn } from '@/lib/utils';
import { Avatar, AvatarFallback, AvatarImage } from '@/ui/shadcn/avatar';

import { avatarGradient, avatarInitial, safeChatAvatarUrl } from './chatUtils';

export type ChatAvatarSize = 'xs' | 'sm' | 'md' | 'lg';

const SIZE_CLASS_NAMES: Record<ChatAvatarSize, string> = {
    xs: 'size-5 text-[10px]',
    sm: 'size-6 text-[11px]',
    md: 'size-8 text-[14px]',
    lg: 'size-10 text-[15px]'
};

type ChatAvatarProps = {
    userId: string;
    displayName: string;
    avatarUrl: string | null;
    size?: ChatAvatarSize;
    className?: string;
};

export function ChatAvatar({
    userId,
    displayName,
    avatarUrl,
    size = 'md',
    className
}: ChatAvatarProps) {
    const src = safeChatAvatarUrl(avatarUrl);
    return (
        <Avatar
            className={cn(
                'after:border-transparent',
                SIZE_CLASS_NAMES[size],
                className
            )}
        >
            {src ? <AvatarImage src={src} alt="" /> : null}
            <AvatarFallback
                className="font-medium text-white"
                style={{ background: avatarGradient(userId) }}
            >
                {avatarInitial(displayName)}
            </AvatarFallback>
        </Avatar>
    );
}
