import { TriangleAlertIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/**
 * 重查失败但已加载的行被保留（见 useFeedRows）时的提示条。
 *
 * 空态分支里已经有错误文案，所以这里只在列表真的渲染了行时出现，
 * 避免同一屏出现两条错误提示。
 *
 * 表格壳与虚拟列表壳共用这一份：两边的渲染结构、属性与 class 必须逐字一致。
 */
export function FeedLoadErrorNotice() {
    const { t } = useTranslation();

    return (
        <div
            role="alert"
            data-feed-load-error=""
            className="border-destructive/40 bg-destructive/10 text-destructive flex shrink-0 items-start gap-2 rounded-md border px-3 py-2 text-sm"
        >
            <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
            <span className="min-w-0">
                {t('view.feed.error.feed_query_failed')}
            </span>
        </div>
    );
}
