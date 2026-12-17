// 页面右下角的悬浮控件：回到顶部 / 刷新当前列表。
//
// 往下滚一段之后才出现（淡入 + 轻微上滑），两个按钮都带提示与无障碍名字，
// 键盘可以正常聚焦操作。

import { ArrowUpIcon, RefreshCwIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Button } from '@/ui/shadcn/button';
import {
    Tooltip,
    TooltipContent,
    TooltipProvider,
    TooltipTrigger
} from '@/ui/shadcn/tooltip';

export function ScrollControls({
    visible,
    refreshing,
    onRefresh,
    onBackToTop
}: {
    /** 列表已经往下滚了一段才显示。 */
    visible: boolean;
    /** 正在重新拉第一页。 */
    refreshing: boolean;
    onRefresh: () => void;
    onBackToTop: () => void;
}) {
    const { t } = useTranslation();

    return (
        <TooltipProvider delay={100}>
            <div
                className={cn(
                    'pointer-events-none absolute right-4 bottom-4 z-20 flex flex-col gap-1.5 transition-all duration-200',
                    visible
                        ? 'translate-y-0 opacity-100'
                        : 'translate-y-2 opacity-0'
                )}
                data-testid="mini-bili-scroll-controls"
                data-visible={visible}
            >
                <Tooltip>
                    <TooltipTrigger
                        render={
                            <Button
                                type="button"
                                variant="secondary"
                                size="icon-sm"
                                className="pointer-events-auto rounded-(--bili-radius-control) bg-(--bili-surface) shadow-(--bili-shadow-sticky) transition-colors hover:bg-(--bili-surface-hover)"
                                disabled={!visible}
                                aria-label={t('view.mini_bili.refresh_feed')}
                                data-testid="mini-bili-refresh-feed"
                                onClick={onRefresh}
                            />
                        }
                    >
                        <RefreshCwIcon
                            className={cn(refreshing && 'animate-spin')}
                        />
                    </TooltipTrigger>
                    <TooltipContent>
                        {t('view.mini_bili.refresh_feed')}
                    </TooltipContent>
                </Tooltip>

                <Tooltip>
                    <TooltipTrigger
                        render={
                            <Button
                                type="button"
                                variant="secondary"
                                size="icon-sm"
                                className="pointer-events-auto rounded-(--bili-radius-control) bg-(--bili-surface) shadow-(--bili-shadow-sticky) transition-colors hover:bg-(--bili-surface-hover)"
                                disabled={!visible}
                                aria-label={t('view.mini_bili.back_to_top')}
                                data-testid="mini-bili-back-to-top"
                                onClick={onBackToTop}
                            />
                        }
                    >
                        <ArrowUpIcon />
                    </TooltipTrigger>
                    <TooltipContent>
                        {t('view.mini_bili.back_to_top')}
                    </TooltipContent>
                </Tooltip>
            </div>
        </TooltipProvider>
    );
}
