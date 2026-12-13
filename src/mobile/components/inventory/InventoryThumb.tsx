import type { LucideIcon } from 'lucide-react';
import { useEffect, useState } from 'react';

import { cn } from '@/lib/utils';

/**
 * 行内缩略图（物品 / 表情 / 贴纸 / 拍立得共用）。
 *
 * 图片地址可能失效或需要登录态：加载失败就退化成占位图标，不留破图。
 * 地址变了（刷新 / 补拉）就重新给一次机会，之前的失败不粘在这一行上。
 */
export function InventoryThumb({
    url,
    alt,
    Icon,
    className,
    fit = 'cover'
}: {
    url: string;
    alt: string;
    Icon: LucideIcon;
    className?: string;
    fit?: 'cover' | 'contain';
}) {
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        setFailed(false);
    }, [url]);

    const showImage = Boolean(url) && !failed;

    return (
        <span
            className={cn(
                'bg-muted border-border flex shrink-0 items-center justify-center overflow-hidden rounded-lg border',
                className
            )}
        >
            {showImage ? (
                <img
                    src={url}
                    alt={alt}
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    decoding="async"
                    onError={() => setFailed(true)}
                    className={cn(
                        'size-full',
                        fit === 'contain' ? 'object-contain' : 'object-cover'
                    )}
                />
            ) : (
                <Icon
                    className="text-muted-foreground size-5"
                    aria-hidden="true"
                />
            )}
        </span>
    );
}
