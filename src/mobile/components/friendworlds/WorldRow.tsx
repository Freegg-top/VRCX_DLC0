import { GlobeIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { formatDateTime, timeToText } from '@/lib/dateTime';
import { cn } from '@/lib/utils';

import type { MobileFriendWorldsRow } from './friendWorldsModel';

/** 行高（px）：缩略图 48 + 上下留白，≥ 44px 触控目标。 */
export const FRIEND_WORLD_ROW_HEIGHT = 76;

/** 「加载更多」页脚行高（px）。 */
export const FRIEND_WORLD_FOOTER_HEIGHT = 64;

function WorldThumb({ url, name }: { url: string; name: string }) {
    const [failed, setFailed] = useState(false);

    // 地址变了（摘要补全后）就重新给一次机会：之前的加载失败不能粘在这一行上。
    useEffect(() => {
        setFailed(false);
    }, [url]);

    const showImage = Boolean(url) && !failed;
    return (
        <span className="bg-muted border-border flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-md border">
            {showImage ? (
                <img
                    src={url}
                    alt=""
                    aria-label={name}
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    decoding="async"
                    onError={() => setFailed(true)}
                    className="size-full object-cover"
                />
            ) : (
                <GlobeIcon className="text-muted-foreground size-5" />
            )}
        </span>
    );
}

/**
 * 某个世界的一行：缩略图 + 世界名 + 次数 / 最近一次 + 累计时长。
 *
 * 手机端还没有世界详情页的落点，所以这一行**不提供任何跳转**（不给假按钮）；
 * 桌面在这里点开世界对话框。
 */
export function WorldRow({
    row,
    name,
    thumbnailUrl
}: {
    row: MobileFriendWorldsRow;
    name: string;
    thumbnailUrl: string;
}) {
    const { t } = useTranslation('mobile');

    return (
        <div className="flex h-full w-full items-center gap-3 px-4">
            <WorldThumb url={thumbnailUrl} name={name} />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-sm font-medium">{name}</span>
                    {row.isCurrent ? (
                        <span
                            className={cn(
                                'bg-primary text-primary-foreground shrink-0 rounded-full px-1.5 py-0.5',
                                'text-[10px] leading-none'
                            )}
                        >
                            {t('friendworlds.current_badge')}
                        </span>
                    ) : null}
                </div>
                <span className="text-muted-foreground truncate text-xs tabular-nums">
                    {t('friendworlds.visits', { count: row.visitCount })}
                    {' · '}
                    {t('friendworlds.last_seen', {
                        time: formatDateTime(row.lastSeenAt, {
                            year: 'numeric',
                            month: '2-digit',
                            day: '2-digit'
                        })
                    })}
                </span>
            </div>
            <span className="shrink-0 text-sm font-medium tabular-nums">
                {timeToText(row.totalTimeMs / 1000)}
            </span>
        </div>
    );
}
