// 频道里用到的头像：云端带回来的地址过校验后显示图片，取不到就显示渐变底 + 首字。
//
// 旧版 `partyAvatar.ts` 的校验规则原样保留：只接受 `https://` 开头的地址，其它一律
// 当作没有头像。

import { UserIcon } from 'lucide-react';

import { cn } from '@/lib/utils';
import { Avatar, AvatarFallback, AvatarImage } from '@/ui/shadcn/avatar';

/** 只接受 `https://` 开头的头像地址。 */
export function safeAvatarUrl(value: unknown): string | null {
    if (typeof value !== 'string') {
        return null;
    }
    const trimmed = value.trim();
    if (!trimmed.toLowerCase().startsWith('https://')) {
        return null;
    }
    try {
        return new URL(trimmed).protocol === 'https:' ? trimmed : null;
    } catch {
        return null;
    }
}

const AVATAR_GRADIENTS = [
    'from-[#4f8cff] to-[#7b5cff]',
    'from-[#f59e0b] to-[#ef4444]',
    'from-[#84cc16] to-[#22c55e]',
    'from-[#6366f1] to-[#1e3a8a]',
    'from-[#fb7299] to-[#7c3aed]',
    'from-[#a8a29e] to-[#57534e]'
] as const;

/** 同一个人每次都拿到同一个渐变（按 user_id 取模）。 */
function gradientClassFor(seed: string): string {
    let hash = 0;
    for (let index = 0; index < seed.length; index += 1) {
        hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
    }
    return AVATAR_GRADIENTS[hash % AVATAR_GRADIENTS.length];
}

export type ChannelAvatarProps = {
    userId: string;
    name: string;
    avatarUrl?: string | null;
    /** 直径（像素）。 */
    size?: number;
    className?: string;
};

export function ChannelAvatar({
    userId,
    name,
    avatarUrl,
    size = 28,
    className
}: ChannelAvatarProps) {
    const url = safeAvatarUrl(avatarUrl);
    const initial = (name || userId || '').trim().slice(0, 1).toUpperCase();
    return (
        <Avatar
            className={cn('overflow-hidden', className)}
            style={{ width: size, height: size }}
        >
            {url ? <AvatarImage src={url} alt="" loading="lazy" /> : null}
            <AvatarFallback
                className={cn(
                    'bg-gradient-to-br font-medium text-white',
                    gradientClassFor(userId || name)
                )}
                style={{ fontSize: Math.max(9, Math.round(size * 0.42)) }}
            >
                {initial || (
                    <UserIcon aria-hidden="true" className="size-1/2" />
                )}
            </AvatarFallback>
        </Avatar>
    );
}
