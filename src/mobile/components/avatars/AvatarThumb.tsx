import { PersonStandingIcon } from 'lucide-react';
import { useEffect, useState } from 'react';

import { cn } from '@/lib/utils';

/**
 * 模型缩略图（两页共用）。
 *
 * 桌面用的是带淡入的 `FadeInImage`（桌面组件树），手机端按触屏重做：封面加载失败
 * 就退化成占位图标，地址变了再给一次机会（与 `MobileAvatar` 同一口径）。
 */
export function AvatarThumb({
    url,
    alt,
    className
}: {
    url: string;
    alt: string;
    className?: string;
}) {
    const [failed, setFailed] = useState(false);
    const showImage = Boolean(url) && !failed;

    useEffect(() => {
        setFailed(false);
    }, [url]);

    return (
        <span
            className={cn(
                'bg-muted border-border flex shrink-0 items-center justify-center overflow-hidden rounded-md border',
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
                    className="size-full object-cover"
                />
            ) : (
                <PersonStandingIcon
                    aria-label={alt}
                    className="text-muted-foreground size-5"
                />
            )}
        </span>
    );
}
