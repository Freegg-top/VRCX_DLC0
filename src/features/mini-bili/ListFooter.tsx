// 列表末尾的自动翻页区：哨兵元素 + 加载中 / 出错重试 / 已经到底。
//
// 真正的触发逻辑在 `useInfiniteLoad`；这里只负责把三种状态画出来。
// 分页出错时不会自动重试，只留「重试」这一个手动入口。

import { RotateCwIcon, TriangleAlertIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/ui/shadcn/button';
import { Spinner } from '@/ui/shadcn/spinner';

import { useInfiniteLoad } from './useInfiniteLoad';
import type { MiniBiliErrorText } from './useMiniBili';

export function ListFooter({
    loading,
    loadingMore,
    error,
    hasMore,
    itemCount,
    onLoadMore,
    testId
}: {
    loading: boolean;
    loadingMore: boolean;
    error: MiniBiliErrorText;
    hasMore: boolean;
    itemCount: number;
    /** 拉下一页（出错时的「重试」也走它）。 */
    onLoadMore: () => void;
    testId: string;
}) {
    const { t } = useTranslation();
    const sentinelRef = useInfiniteLoad({
        hasMore,
        loading: loading || loadingMore,
        error,
        itemCount,
        onLoadMore
    });

    return (
        <div className="flex min-w-0 flex-col items-center gap-2">
            {/* 哨兵：只要还有下一页就留着，观察器盯着它 */}
            <div
                ref={sentinelRef}
                className="h-px w-full"
                data-testid={testId}
                aria-hidden="true"
            />

            {loadingMore ? (
                <p
                    className="text-muted-foreground flex items-center gap-1.5 text-xs"
                    data-testid="mini-bili-load-more-loading"
                >
                    <Spinner className="size-3.5" />
                    {t('view.mini_bili.load_more_loading')}
                </p>
            ) : null}

            {error !== null ? (
                <div
                    className="flex min-w-0 flex-wrap items-center justify-center gap-2"
                    data-testid="mini-bili-load-more-error"
                >
                    <p className="text-destructive flex min-w-0 items-start gap-1.5 text-xs break-words">
                        <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                        <span className="min-w-0">
                            {error || t('view.freegg_music.error_generic')}
                        </span>
                    </p>
                    <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        data-testid="mini-bili-load-more-retry"
                        onClick={onLoadMore}
                    >
                        <RotateCwIcon data-icon="inline-start" />
                        {t('view.freegg_music.retry')}
                    </Button>
                </div>
            ) : null}

            {!hasMore && itemCount > 0 && error === null ? (
                <p
                    className="text-muted-foreground text-xs"
                    data-testid="mini-bili-load-more-end"
                >
                    {t('view.mini_bili.load_more_end')}
                </p>
            ) : null}
        </div>
    );
}
