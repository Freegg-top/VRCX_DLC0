import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { DialogErrorState } from '@/components/dialogs/previous-instances-table/PreviousInstancesViewParts';
import { PageBackButton } from '@/components/layout/PageScaffold';
import { formatDateTime, formatRelativeTime } from '@/lib/dateTime';
import { cn } from '@/lib/utils';
import { Spinner } from '@/ui/shadcn/spinner';

import { EntityDialogTabContent } from '../../EntityDialogScaffold';
import {
    useBioHistoryExpanded,
    useBioHistoryHighlightScroll,
    useBioHistoryTruncation
} from './userDialogBioHistoryEntry';
import { UserDialogBioHistoryEntryBody } from './UserDialogBioHistoryEntryBody';
import { UserDialogBioHistoryEntryHeader } from './UserDialogBioHistoryEntryHeader';
import {
    loadBioHistoryRows,
    type UserDialogBioHistoryRow
} from './userDialogBioHistorySource';
import { INFO_DASH } from './UserDialogInfoCard';
import { UserDialogTabCard } from './UserDialogTabCard';

type BioHistoryLoadStatus = 'idle' | 'running' | 'ready' | 'error';

/**
 * 详情页里的一条简介变更：时间行 + 内容行。
 *
 * 正文与简介下方那张卡片完全一致（走 `UserDialogBioHistoryEntryBody`）：
 * 有旧值时画红绿差异（红删除线 = 删掉的、绿底 = 新加的），没有旧值时标「首次记录的简介」
 * 并列出原文，清空的简介用破折号占位。两处只有时间口径不同：详情页位置宽裕，
 * 正文显示绝对时间、相对时间放 title。
 */
function BioHistoryDetailEntry({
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
    // 详情页位置宽裕：正文显示绝对时间，相对时间放 title。
    const changedAtText = formatDateTime(
        row.createdAt,
        { dateStyle: 'medium', timeStyle: 'medium' },
        { appLocale: locale || undefined, fallback: INFO_DASH }
    );
    const changedAtTitle = formatRelativeTime(row.createdAt, {
        appLocale: locale || undefined,
        fallback: INFO_DASH
    });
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
 * 「简介变更历史」详情页（从「VRCX 信息」里那一行进来，对所有玩家开放）。
 *
 * 隐藏页签：标签栏里没有它，返回按钮回到信息页，与动态 / 房间历史同一套骨架。
 * 所有条目都列出来，每一条默认只露开头几行（「展开」只展开它自己）。
 */
export function UserDialogBioHistoryTab({
    active,
    highlightRowId = null,
    isCurrentUser,
    onBack,
    userId
}: {
    active: boolean;
    highlightRowId?: number | string | null;
    isCurrentUser: boolean;
    onBack: () => void;
    userId: string;
}) {
    const { t } = useTranslation();
    const [rows, setRows] = useState<UserDialogBioHistoryRow[]>([]);
    const [loadStatus, setLoadStatus] = useState<BioHistoryLoadStatus>('idle');
    const expanded = useBioHistoryExpanded({
        highlightRowId,
        resetKey: `${userId}:${isCurrentUser}`
    });
    const listRef = useBioHistoryHighlightScroll(highlightRowId, rows);

    useEffect(() => {
        if (!active || !userId) {
            return undefined;
        }

        let requestActive = true;
        setRows([]);
        setLoadStatus('running');

        loadBioHistoryRows(userId, isCurrentUser)
            .then((nextRows) => {
                if (!requestActive) {
                    return;
                }
                setRows(nextRows);
                setLoadStatus('ready');
            })
            .catch((error: unknown) => {
                if (!requestActive) {
                    return;
                }
                console.debug('[user-dialog] load bio history failed:', error);
                setRows([]);
                setLoadStatus('error');
            });

        return () => {
            requestActive = false;
        };
    }, [active, isCurrentUser, userId]);

    return (
        <EntityDialogTabContent value="bio-history" frame>
            <UserDialogTabCard scroll={false}>
                <div className="flex min-h-8 items-center gap-2">
                    <PageBackButton
                        label={t('dialog.user.info.header')}
                        onClick={onBack}
                    />
                    <span className="text-muted-foreground text-sm font-medium">
                        {t('dialog.user.info.bio_history_title')}
                    </span>
                </div>

                {loadStatus === 'running' ? (
                    <div className="text-muted-foreground flex min-h-52 flex-1 items-center justify-center gap-2 text-sm">
                        <Spinner className="size-4" />
                        {t('common.loading')}
                    </div>
                ) : loadStatus === 'error' ? (
                    <DialogErrorState>
                        {t('dialog.user.info.bio_history_load_failed')}
                    </DialogErrorState>
                ) : rows.length ? (
                    <ul
                        ref={listRef}
                        className="divide-border/40 @container m-0 flex min-h-0 flex-1 list-none flex-col divide-y overflow-y-auto overscroll-contain px-0 py-0.5"
                    >
                        {rows.map((row) => (
                            <BioHistoryDetailEntry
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
                ) : loadStatus === 'ready' ? (
                    <div className="text-muted-foreground flex min-h-40 flex-none items-center justify-center rounded-md border border-dashed px-4 text-center text-sm">
                        {t('dialog.user.info.bio_history_empty')}
                    </div>
                ) : null}
            </UserDialogTabCard>
        </EntityDialogTabContent>
    );
}
