import { type RefObject } from 'react';
import { useTranslation } from 'react-i18next';

// 词级差异只有好友动态那一处实现（红绿标记的样式也只定义在全局样式里）：
// 这里直接复用，免得两套差异逻辑各写各的、日后走样。
// eslint-disable-next-line no-restricted-imports
import { formatDifferenceHtml } from '@/features/feed/components/FeedDifferenceHtml';
import { cn } from '@/lib/utils';
import { replaceBioSymbols } from '@/shared/utils/string';

import { BIO_HISTORY_CLAMP_CLASS_NAME } from './userDialogBioHistoryEntry';
import type { UserDialogBioHistoryRow } from './userDialogBioHistorySource';
import { INFO_DASH } from './UserDialogInfoCard';

/**
 * 一条简介变更的正文：自己的简介下方那张卡片与「简介变更历史」详情页共用。
 *
 * - 有旧值：红绿差异（与好友动态展开行的口径一致，走 `formatDifferenceHtml`）；
 * - 没有旧值（该账号第一条记录）：灰字标注「首次记录的简介」，后面跟简介原文；
 * - 新值为空：补一个破折号占位，清空简介也能看出是一次变更。
 *
 * 正文可选中复制；收起态由调用方给的 `contentRef` 量尺寸（是否被截断决定这条
 * 有没有「展开」按钮），时间行也留在调用方 —— 两处的时间口径不同。
 */
export function UserDialogBioHistoryEntryBody({
    contentRef,
    expanded,
    row
}: {
    contentRef: RefObject<HTMLPreElement | null>;
    expanded: boolean;
    row: UserDialogBioHistoryRow;
}) {
    const { t } = useTranslation();
    const bio = replaceBioSymbols(row.value);
    const isEmpty = !bio.trim();
    const diffHtml = row.previousKnown
        ? formatDifferenceHtml(replaceBioSymbols(row.previousValue), bio)
        : '';
    const bioClassName = cn(
        'm-0 min-w-0 font-sans text-xs break-words whitespace-pre-wrap select-text',
        !expanded && BIO_HISTORY_CLAMP_CLASS_NAME
    );

    return (
        <>
            {row.previousKnown ? null : (
                <span className="text-muted-foreground text-xs">
                    {t('dialog.user.info.bio_history_baseline')}
                </span>
            )}
            {diffHtml ? (
                <pre
                    ref={contentRef}
                    className={cn(bioClassName, 'bio-history-diff')}
                    data-bio-history-content=""
                    dangerouslySetInnerHTML={{ __html: diffHtml }}
                />
            ) : null}
            {row.previousKnown || isEmpty ? null : (
                <pre
                    ref={contentRef}
                    className={bioClassName}
                    data-bio-history-content=""
                >
                    {bio}
                </pre>
            )}
            {isEmpty ? (
                <span className="text-muted-foreground text-xs">
                    {INFO_DASH}
                </span>
            ) : null}
        </>
    );
}
