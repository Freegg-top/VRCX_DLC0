import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

// 词级差异只有好友动态那一处实现（红绿标记的样式也只定义在全局样式里）：
// 这里直接复用，免得两套差异逻辑各写各的、日后走样。
// eslint-disable-next-line no-restricted-imports
import { formatDifferenceHtml } from '@/features/feed/components/FeedDifferenceHtml';
import { formatDateTime, formatRelativeTime } from '@/lib/dateTime';
import selfProfileRepository from '@/repositories/selfProfileRepository';
import { replaceBioSymbols } from '@/shared/utils/string';

import type { UserDialogBioHistoryRow } from './userDialogBioHistorySource';
import { INFO_DASH, UserDialogInfoCard } from './UserDialogInfoCard';

export type UserDialogBioHistorySectionProps = {
    userId: string;
};

/**
 * 一条简介变更：时间行 + 内容行。
 *
 * - 有旧值：红绿词级差异（与好友动态展开行的口径一致，走 `formatDifferenceHtml`）。
 * - 没有旧值（该账号第一条记录）：灰字标注「首次记录的简介」，后面跟简介原文。
 * - 新值为空：补一个破折号占位，清空简介也能看出是一次变更。
 */
function BioHistoryEntry({ row }: { row: UserDialogBioHistoryRow }) {
    const { i18n, t } = useTranslation();
    const locale = i18n.resolvedLanguage || i18n.language;
    // 与信息页其它时间行同口径：正文显示相对时间，绝对时间放 title。
    const changedAtText = formatRelativeTime(row.createdAt, {
        appLocale: locale || undefined,
        fallback: INFO_DASH
    });
    const changedAtTitle = formatDateTime(
        row.createdAt,
        { dateStyle: 'medium', timeStyle: 'medium' },
        { appLocale: locale || undefined, fallback: INFO_DASH }
    );
    const bio = replaceBioSymbols(row.value);
    const isEmpty = !bio.trim();
    const diffHtml = row.previousKnown
        ? formatDifferenceHtml(replaceBioSymbols(row.previousValue), bio)
        : '';

    return (
        <li className="flex min-w-0 flex-col gap-1 py-1.5 first:pt-0 last:pb-0">
            <span
                className="text-muted-foreground text-xs leading-none"
                title={changedAtTitle}
            >
                <time dateTime={row.createdAt}>{changedAtText}</time>
            </span>
            {row.previousKnown ? null : (
                <span className="text-muted-foreground text-xs">
                    {t('dialog.user.info.bio_history_baseline')}
                </span>
            )}
            {diffHtml ? (
                <pre
                    className="text-muted-foreground m-0 min-w-0 font-sans text-xs break-words whitespace-pre-wrap"
                    dangerouslySetInnerHTML={{ __html: diffHtml }}
                />
            ) : null}
            {row.previousKnown || isEmpty ? null : (
                <pre className="text-muted-foreground m-0 min-w-0 font-sans text-xs break-words whitespace-pre-wrap">
                    {bio}
                </pre>
            )}
            {isEmpty ? (
                <span className="text-muted-foreground text-xs">
                    {INFO_DASH}
                </span>
            ) : null}
        </li>
    );
}

/**
 * 自己的「简介变更历史」卡片（只在看自己资料时挂载）。
 *
 * 列表在卡片内部滚动并封顶高度：历史再长也不会把资料页撑到没法用。
 *
 * 任意玩家的入口在「VRCX 信息」里的「简介变更历史」行（`UserDialogBioHistoryTab`）；
 * 这里保留的是自己资料页上紧跟简介的那张卡片。
 */
export function UserDialogBioHistoryPanel({
    userId
}: UserDialogBioHistorySectionProps) {
    const { t } = useTranslation();
    const [rows, setRows] = useState<UserDialogBioHistoryRow[]>([]);
    const [loaded, setLoaded] = useState(false);

    useEffect(() => {
        let active = true;
        setRows([]);
        setLoaded(false);
        if (!userId) {
            setLoaded(true);
            return undefined;
        }
        selfProfileRepository
            .getSelfProfileBioHistory(userId)
            .then((nextRows) => {
                if (!active) {
                    return;
                }
                setRows(nextRows);
                setLoaded(true);
            })
            .catch((error) => {
                // 读取失败按「没有记录」处理：资料页不能因为历史面板报错而不可用。
                console.debug(
                    '[user-dialog] load self bio history failed:',
                    error
                );
                if (!active) {
                    return;
                }
                setRows([]);
                setLoaded(true);
            });
        return () => {
            active = false;
        };
    }, [userId]);

    return (
        <UserDialogInfoCard
            title={t('dialog.user.info.bio_history_title')}
            contentClassName="gap-0"
        >
            {loaded ? (
                rows.length ? (
                    // 上下各留 2px：行高按小数排版时内容会比容器高出 1px，不留余量的话短列表也会冒出滚动条。
                    <ul className="m-0 flex max-h-60 min-w-0 list-none flex-col overflow-y-auto overscroll-contain px-0 py-0.5">
                        {rows.map((row) => (
                            <BioHistoryEntry key={row.id} row={row} />
                        ))}
                    </ul>
                ) : (
                    <span className="text-muted-foreground text-xs">
                        {t('dialog.user.info.bio_history_empty')}
                    </span>
                )
            ) : null}
        </UserDialogInfoCard>
    );
}
