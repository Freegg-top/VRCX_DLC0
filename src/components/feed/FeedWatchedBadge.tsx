import { EyeIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Badge } from '@/ui/shadcn/badge';

/**
 * 「关注」徽标：好友动态里**非好友的关注玩家**名字后面的标记（老项目 Feed 列的行为）。
 *
 * 样式沿用老项目：outline Badge + 1.7 描边 Eye + 10px + muted。
 * 高度保持 Badge 默认的 20px，与用户名行（text-sm / 分栏行的 h-5）同高，不撑破行高。
 */
export function FeedWatchedBadge({ className }: { className?: string }) {
    const { t } = useTranslation();

    return (
        <Badge
            variant="outline"
            data-feed-watched-badge=""
            className={cn(
                'text-muted-foreground gap-0.5 px-1.5 py-0 text-[10px] font-normal',
                className
            )}
        >
            <EyeIcon aria-hidden="true" className="size-3" strokeWidth={1.7} />
            {t('view.feed.watched_badge')}
        </Badge>
    );
}
