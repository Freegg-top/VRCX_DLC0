import { UserIcon } from 'lucide-react';
import { useEffect, useState } from 'react';

import { cn } from '@/lib/utils';

const AVATAR_SIZE_CLASS = 'size-11';
const DOT_SIZE_CLASS = 'size-4';

function isHollowStatusDot(statusDotClassName: string): boolean {
    return statusDotClassName.includes('bg-background');
}

/**
 * 移动端头像 + 状态圆点。
 *
 * 桌面 `UserStatusAvatar` / `UserStatusDot` 属于桌面组件树（`src/components/**`），
 * 移动端按触屏尺寸重做：头像 44px（= 触控目标下限），状态点固定在右下角。
 * 颜色类仍复用共享的 `userStatusDotClassName`（`src/domain/friends/presence`）。
 */
export function MobileAvatar({
    imageUrl = '',
    name,
    statusDotClassName = '',
    className
}: {
    imageUrl?: string;
    name: string;
    statusDotClassName?: string;
    className?: string;
}) {
    const [failed, setFailed] = useState(false);
    const showImage = Boolean(imageUrl) && !failed;

    // 头像地址变了（资料补全后名册行才拿到 iconUrl）就重新给一次机会：
    // 之前加载失败的状态不能一直粘在这一行上。
    useEffect(() => {
        setFailed(false);
    }, [imageUrl]);

    return (
        <span className={cn('relative shrink-0', AVATAR_SIZE_CLASS, className)}>
            <span className="bg-muted border-border flex size-full items-center justify-center overflow-hidden rounded-full border">
                {showImage ? (
                    <img
                        src={imageUrl}
                        alt=""
                        referrerPolicy="no-referrer"
                        loading="lazy"
                        decoding="async"
                        onError={() => setFailed(true)}
                        className="size-full object-cover"
                    />
                ) : (
                    <UserIcon
                        aria-label={name}
                        className="text-muted-foreground size-5"
                    />
                )}
            </span>
            {statusDotClassName ? (
                <span
                    className={cn(
                        'border-background bg-background absolute right-0 bottom-0 rounded-full border-2',
                        DOT_SIZE_CLASS
                    )}
                >
                    <span
                        className={cn(
                            'absolute inset-0 rounded-full',
                            isHollowStatusDot(statusDotClassName) && 'border-2',
                            statusDotClassName
                        )}
                    />
                </span>
            ) : null}
        </span>
    );
}
