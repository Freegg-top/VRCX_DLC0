import { RefreshCwIcon, UserXIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Spinner } from '@/ui/shadcn/spinner';

import { FEED_FILTER_OPTIONS, type MobileFeedFilterKey } from './feedRowModel';

function FilterChip({
    label,
    active,
    onClick
}: {
    label: string;
    active: boolean;
    onClick: () => void;
}) {
    return (
        <button
            type="button"
            aria-pressed={active}
            onClick={onClick}
            className={cn(
                'flex min-h-11 shrink-0 items-center rounded-full border px-3.5 text-sm transition-colors',
                active
                    ? 'border-primary bg-primary text-primary-foreground font-medium'
                    : 'border-border text-muted-foreground active:bg-[var(--state-pressed-surface)]'
            )}
        >
            {label}
        </button>
    );
}

/**
 * 动态顶栏：类型筛选（多选）+ 排除用户 + 刷新。
 *
 * 桌面是一排开关 + 搜索框 + 日期范围 + 视图切换；手机端只留「类型」这一维
 * （横向滚动的胶囊），右侧固定两个 44px 图标按钮。
 */
export function FeedFilterBar({
    filterKeys,
    refreshing,
    excludeCount,
    onToggle,
    onClear,
    onRefresh,
    onOpenExclude
}: {
    filterKeys: readonly MobileFeedFilterKey[];
    refreshing: boolean;
    excludeCount: number;
    onToggle: (key: MobileFeedFilterKey) => void;
    onClear: () => void;
    onRefresh: () => void;
    onOpenExclude: () => void;
}) {
    const { t } = useTranslation('mobile');
    const excludeLabel = excludeCount
        ? t('feed.exclude.button_selected', { count: excludeCount })
        : t('feed.exclude.button');

    return (
        <div className="border-border flex shrink-0 items-center gap-1 border-b px-1">
            <div
                role="group"
                aria-label={t('feed.filter_label')}
                className="flex min-w-0 flex-1 [scrollbar-width:none] items-center gap-1.5 overflow-x-auto overscroll-x-contain py-1.5 [&::-webkit-scrollbar]:hidden"
            >
                <FilterChip
                    label={t('feed.filter_all')}
                    active={!filterKeys.length}
                    onClick={onClear}
                />
                {FEED_FILTER_OPTIONS.map((option) => (
                    <FilterChip
                        key={option.key}
                        label={t(`feed.filter.${option.key}`)}
                        active={filterKeys.includes(option.key)}
                        onClick={() => onToggle(option.key)}
                    />
                ))}
            </div>
            <button
                type="button"
                aria-label={excludeLabel}
                onClick={onOpenExclude}
                className="text-muted-foreground relative flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)]"
            >
                <UserXIcon className="size-5" />
                {excludeCount ? (
                    <span className="bg-primary text-primary-foreground absolute top-1 right-1 flex min-w-4 items-center justify-center rounded-full px-1 text-[10px] leading-4">
                        {excludeCount > 99 ? '99+' : excludeCount}
                    </span>
                ) : null}
            </button>
            <button
                type="button"
                aria-label={t('feed.refresh')}
                disabled={refreshing}
                onClick={onRefresh}
                className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)] disabled:opacity-60"
            >
                {refreshing ? (
                    <Spinner className="size-5" />
                ) : (
                    <RefreshCwIcon className="size-5" />
                )}
            </button>
        </div>
    );
}
