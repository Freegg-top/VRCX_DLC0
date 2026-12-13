import { ImageIcon } from 'lucide-react';
import { useEffect, useState } from 'react';

import { cn } from '@/lib/utils';

/**
 * 商城 / 免费物品提示里的图片（缩略图 / banner / 详情大图）。
 *
 * 桌面用的是 `src/components/media/FadeInImage`（桌面组件树，移动端禁止 import），
 * 这里按触屏重做：加载失败退化成占位图标，地址变了重新给一次机会。
 *
 * `className` 作用在外层容器（决定尺寸 / 圆角 / 裁剪），`imageClassName` 作用在
 * `<img>` 上（默认铺满并裁剪）。
 */
export function StoreImage({
    src,
    alt,
    className,
    imageClassName,
    iconClassName
}: {
    src: string;
    alt: string;
    className?: string;
    imageClassName?: string;
    iconClassName?: string;
}) {
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        setFailed(false);
    }, [src]);

    return (
        <span
            className={cn(
                'bg-muted flex items-center justify-center overflow-hidden',
                className
            )}
        >
            {!src || failed ? (
                <ImageIcon
                    aria-label={alt}
                    className={cn(
                        'text-muted-foreground size-5',
                        iconClassName
                    )}
                />
            ) : (
                <img
                    src={src}
                    alt={alt}
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    decoding="async"
                    onError={() => setFailed(true)}
                    className={cn('size-full object-cover', imageClassName)}
                />
            )}
        </span>
    );
}
