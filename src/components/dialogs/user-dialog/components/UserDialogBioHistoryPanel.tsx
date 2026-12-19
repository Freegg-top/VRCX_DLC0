import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { formatDateTime, formatRelativeTime } from '@/lib/dateTime';
import { cn } from '@/lib/utils';
import selfProfileRepository from '@/repositories/selfProfileRepository';

import {
    useBioHistoryExpanded,
    useBioHistoryHighlightScroll,
    useBioHistoryTruncation
} from './userDialogBioHistoryEntry';
import { UserDialogBioHistoryEntryBody } from './UserDialogBioHistoryEntryBody';
import { UserDialogBioHistoryEntryHeader } from './UserDialogBioHistoryEntryHeader';
import type { UserDialogBioHistoryRow } from './userDialogBioHistorySource';
import { INFO_DASH, UserDialogInfoCard } from './UserDialogInfoCard';

export type UserDialogBioHistorySectionProps = {
    userId: string;
    /** 定位到某一条历史（例如从好友动态点进来）：那一条自动展开。 */
    highlightRowId?: number | string | null;
};

/**
 * 一条简介变更：时间行 + 内容行。
 *
 * 正文（红绿差异 / 基线标注 / 清空占位）走 `UserDialogBioHistoryEntryBody`，
 * 与详情页共用一套；这里只负责这张卡片的时间口径（正文相对时间、title 绝对时间）。
 */
function BioHistoryEntry({
    expanded,
    highlighted,
    onToggle,
    row
}: {
    expanded: boolean;
    highlighted: boolean;
    onToggle: () => void;
    row: UserDialogBioHistoryRow;
}) {
    const { i18n } = useTranslation();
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
    const { contentRef, isTruncated } =
        useBioHistoryTruncation<HTMLPreElement>(!expanded);

    return (
        <li
            className={cn(
                'flex min-w-0 flex-col gap-1 py-2 first:pt-0 last:pb-0',
                highlighted && 'bg-muted/40 -mx-1 rounded-md px-1'
            )}
            data-bio-history-highlighted={highlighted ? 'true' : undefined}
        >
            <UserDialogBioHistoryEntryHeader
                changedAtText={changedAtText}
                changedAtTitle={changedAtTitle}
                createdAt={row.createdAt}
                expanded={expanded}
                onToggle={onToggle}
                // 没被截断的条目没有可展开的内容：不放按钮。
                showToggle={expanded || isTruncated}
            />
            <UserDialogBioHistoryEntryBody
                contentRef={contentRef}
                expanded={expanded}
                row={row}
            />
        </li>
    );
}

/**
 * 自己的「简介变更历史」卡片（只在看自己资料时挂载）。
 *
 * 所有条目都列出来，每一条默认只露开头几行（「展开」只展开它自己）；全部收起时
 * 列表在卡片内部滚动并封顶高度，有条目展开时放开高度让整条完整显示。
 *
 * 任意玩家的入口在「VRCX 信息」里的「简介变更历史」行（`UserDialogBioHistoryTab`）；
 * 这里保留的是自己资料页上紧跟简介的那张卡片。
 */
export function UserDialogBioHistoryPanel({
    highlightRowId = null,
    userId
}: UserDialogBioHistorySectionProps) {
    const { t } = useTranslation();
    const [rows, setRows] = useState<UserDialogBioHistoryRow[]>([]);
    const [loaded, setLoaded] = useState(false);
    const expanded = useBioHistoryExpanded({
        highlightRowId,
        resetKey: userId
    });
    const listRef = useBioHistoryHighlightScroll(highlightRowId, rows);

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
                    /* 上下各留 2px：行高按小数排版时内容会比容器高出 1px，不留余量的话短列表也会冒出滚动条。 */
                    <ul
                        ref={listRef}
                        className={cn(
                            'divide-border/40 @container m-0 flex min-w-0 list-none flex-col divide-y px-0 py-0.5',
                            expanded.hasExpanded
                                ? 'max-h-none'
                                : 'max-h-60 overflow-y-auto overscroll-contain'
                        )}
                    >
                        {rows.map((row) => (
                            <BioHistoryEntry
                                key={row.id}
                                expanded={expanded.isExpanded(row.id)}
                                highlighted={
                                    highlightRowId !== null &&
                                    String(row.id) === String(highlightRowId)
                                }
                                onToggle={() => expanded.toggle(row.id)}
                                row={row}
                            />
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
