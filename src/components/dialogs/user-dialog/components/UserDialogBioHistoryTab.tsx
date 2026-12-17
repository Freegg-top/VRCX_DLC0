import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { DialogErrorState } from '@/components/dialogs/previous-instances-table/PreviousInstancesViewParts';
import { PageBackButton } from '@/components/layout/PageScaffold';
import { formatDateTime, formatRelativeTime } from '@/lib/dateTime';
import { replaceBioSymbols } from '@/shared/utils/string';
import { Spinner } from '@/ui/shadcn/spinner';

import { EntityDialogTabContent } from '../../EntityDialogScaffold';
import {
    loadBioHistoryRows,
    type UserDialogBioHistoryRow
} from './userDialogBioHistorySource';
import { INFO_DASH } from './UserDialogInfoCard';
import { UserDialogTabCard } from './UserDialogTabCard';

type BioHistoryLoadStatus = 'idle' | 'running' | 'ready' | 'error';

/**
 * 详情页里的一条简介变更：时间行 + 旧简介（标「之前」）+ 新简介。
 *
 * 与简介下方的卡片不同：这里不画红绿差异，两段简介都按原文列出，方便直接选中
 * 复制；清空的简介用破折号占位，看得出是一次变更。
 */
function BioHistoryDetailEntry({ row }: { row: UserDialogBioHistoryRow }) {
    const { i18n, t } = useTranslation();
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
    const bio = replaceBioSymbols(row.value);
    const previousBio = replaceBioSymbols(row.previousValue);

    return (
        <li className="flex min-w-0 flex-col gap-1.5 py-2 first:pt-0 last:pb-0">
            <span
                className="text-muted-foreground text-xs leading-none"
                title={changedAtTitle}
            >
                <time dateTime={row.createdAt}>{changedAtText}</time>
            </span>
            {row.previousKnown ? (
                <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-muted-foreground text-[11px] leading-none">
                        {t('dialog.user.info.bio_history_previous')}
                    </span>
                    <pre className="text-muted-foreground m-0 min-w-0 font-sans text-xs break-words whitespace-pre-wrap select-text">
                        {previousBio.trim() ? previousBio : INFO_DASH}
                    </pre>
                </div>
            ) : (
                <span className="text-muted-foreground text-xs">
                    {t('dialog.user.info.bio_history_baseline')}
                </span>
            )}
            <pre className="text-foreground/90 m-0 min-w-0 font-sans text-xs break-words whitespace-pre-wrap select-text">
                {bio.trim() ? bio : INFO_DASH}
            </pre>
        </li>
    );
}

/**
 * 「简介变更历史」详情页（从「VRCX 信息」里那一行进来，对所有玩家开放）。
 *
 * 隐藏页签：标签栏里没有它，返回按钮回到信息页，与动态 / 房间历史同一套骨架。
 */
export function UserDialogBioHistoryTab({
    active,
    isCurrentUser,
    onBack,
    userId
}: {
    active: boolean;
    isCurrentUser: boolean;
    onBack: () => void;
    userId: string;
}) {
    const { t } = useTranslation();
    const [rows, setRows] = useState<UserDialogBioHistoryRow[]>([]);
    const [loadStatus, setLoadStatus] = useState<BioHistoryLoadStatus>('idle');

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
                    <ul className="m-0 flex min-h-0 flex-1 list-none flex-col overflow-y-auto overscroll-contain px-0 py-0.5">
                        {rows.map((row) => (
                            <BioHistoryDetailEntry key={row.id} row={row} />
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
