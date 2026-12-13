import type { TFunction } from 'i18next';
import {
    LockIcon,
    RefreshCwIcon,
    SearchIcon,
    ServerOffIcon,
    XIcon
} from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Spinner } from '@/ui/shadcn/spinner';

import type { RemoteModerationRow } from '../bindings';
import { ModerationActionSheet } from '../components/moderation/ModerationActionSheet';
import {
    filterModerationRows,
    getMobileModerationRowKey,
    moderationTypeLabelKey
} from '../components/moderation/moderationModel';
import {
    ModerationRow,
    MODERATION_ROW_HEIGHT
} from '../components/moderation/ModerationRow';
import { ModerationTypeFilterBar } from '../components/moderation/ModerationTypeFilterBar';
import { useMobileModeration } from '../components/moderation/useMobileModeration';
import {
    SettingsFailure,
    SettingsStatus
} from '../components/settings/SettingsPrimitives';
import { VirtualRowList } from '../components/VirtualRowList';
import type { MobileModerationNotice } from '../state/mobileModerationStore';

/**
 * 拉黑与举报页（推入页）。
 *
 * 名单是单账号数据：外壳在聚合态整页锁定，这里按**聚焦账号**取数与执行动作
 * （聚焦账号可能不是当前会话账号）。
 *
 * 桌面是带排序 / 列显隐的数据表格；手机端只保留三件事：类型筛选、关键词搜索、
 * 行上的「解除 / 移除」，列表按固定行高虚拟滚动。
 */

function getRowHeight(): number {
    return MODERATION_ROW_HEIGHT;
}

function noticeText(
    notice: MobileModerationNotice,
    t: TFunction<'mobile'>
): string {
    const values = { ...notice.values };
    if (values.type) {
        values.type = t(moderationTypeLabelKey(values.type));
    }
    return t(`moderation.${notice.messageKey}`, values);
}

export function ModerationPage() {
    const { t } = useTranslation('mobile');
    const {
        status,
        scopeReason,
        rows,
        errorDetail,
        staleDetail,
        refreshing,
        pendingKeys,
        notice,
        accountLabel,
        reload,
        remove
    } = useMobileModeration();
    const [search, setSearch] = useState('');
    const [selectedTypes, setSelectedTypes] = useState<string[]>([]);
    const [activeRow, setActiveRow] = useState<RemoteModerationRow | null>(
        null
    );

    const query = search.trim();
    const filteredRows = useMemo(
        () =>
            filterModerationRows(rows, {
                selectedTypes,
                searchQuery: query
            }),
        [query, rows, selectedTypes]
    );
    const isFiltered = selectedTypes.length > 0 || Boolean(query);

    const handleRemove = useCallback(
        (row: RemoteModerationRow) => {
            // 面板自己就是确认步骤：点下即关闭，结果（成功 / 失败原因）显示在页面上。
            setActiveRow(null);
            void remove(row);
        },
        [remove]
    );

    const activeRowKey = activeRow ? getMobileModerationRowKey(activeRow) : '';

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="border-border shrink-0 border-b px-4 py-2">
                <div className="flex items-center gap-2">
                    <div className="relative flex min-w-0 flex-1 items-center">
                        <SearchIcon className="text-muted-foreground pointer-events-none absolute left-3 size-4" />
                        <input
                            type="search"
                            value={search}
                            onChange={(event) => setSearch(event.target.value)}
                            placeholder={t('moderation.search_placeholder')}
                            aria-label={t('moderation.search_placeholder')}
                            className="border-input bg-background placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/40 h-11 w-full rounded-full border pr-12 pl-9 text-base outline-none focus-visible:ring-3 [&::-webkit-search-cancel-button]:hidden"
                        />
                        {search ? (
                            <button
                                type="button"
                                aria-label={t('moderation.search_clear')}
                                onClick={() => setSearch('')}
                                className="text-muted-foreground absolute right-0 flex size-11 items-center justify-center rounded-full"
                            >
                                <XIcon className="size-4" />
                            </button>
                        ) : null}
                    </div>
                    <button
                        type="button"
                        aria-label={t('moderation.refresh')}
                        disabled={refreshing}
                        onClick={() => void reload()}
                        className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)] disabled:opacity-60"
                    >
                        {refreshing ? (
                            <Spinner className="size-5" />
                        ) : (
                            <RefreshCwIcon className="size-5" />
                        )}
                    </button>
                </div>
            </div>

            <ModerationTypeFilterBar
                selectedTypes={selectedTypes}
                onChange={setSelectedTypes}
            />

            {status === 'ready' && rows.length ? (
                <p className="text-muted-foreground border-border shrink-0 border-b px-3 py-1.5 text-xs">
                    {isFiltered
                        ? t('moderation.count_filtered', {
                              count: filteredRows.length,
                              total: rows.length
                          })
                        : t('moderation.count', { count: rows.length })}
                </p>
            ) : null}

            {notice ? (
                <div className="border-border shrink-0 border-b px-3 py-1.5">
                    {notice.tone === 'success' ? (
                        <SettingsStatus tone="success">
                            {noticeText(notice, t)}
                        </SettingsStatus>
                    ) : (
                        <SettingsFailure
                            message={noticeText(notice, t)}
                            detail={notice.detail}
                        />
                    )}
                </div>
            ) : null}

            {status === 'ready' && staleDetail ? (
                <div className="border-border shrink-0 border-b px-3 py-1.5">
                    <SettingsFailure
                        tone="muted"
                        message={t('moderation.remote_failed')}
                        detail={staleDetail}
                    />
                </div>
            ) : null}

            {status === 'idle' || status === 'loading' ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-3">
                    <Spinner className="size-6" />
                    <p className="text-sm">{t('moderation.loading')}</p>
                </div>
            ) : status === 'host-unavailable' ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                    <ServerOffIcon className="size-7" />
                    <p className="text-foreground text-base font-medium">
                        {t('moderation.host_unavailable')}
                    </p>
                    <p className="max-w-sm text-sm leading-relaxed">
                        {t('moderation.host_unavailable_hint')}
                    </p>
                </div>
            ) : status === 'scope-unavailable' ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                    <LockIcon className="size-7" />
                    <p className="text-foreground text-base font-medium">
                        {scopeReason === 'aggregate'
                            ? t('moderation.aggregate_locked')
                            : t('moderation.no_account')}
                    </p>
                    <p className="max-w-sm text-sm leading-relaxed">
                        {scopeReason === 'aggregate'
                            ? t('moderation.aggregate_locked_hint')
                            : t('moderation.no_account_hint')}
                    </p>
                </div>
            ) : status === 'error' ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6">
                    <SettingsFailure
                        message={t('moderation.error')}
                        detail={errorDetail}
                    />
                    <button
                        type="button"
                        onClick={() => void reload()}
                        className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        {t('common.retry')}
                    </button>
                </div>
            ) : (
                <VirtualRowList
                    rows={filteredRows}
                    getRowHeight={getRowHeight}
                    getRowKey={(row) => getMobileModerationRowKey(row)}
                    ariaLabel={t('moderation.title')}
                    renderRow={(row) => (
                        <ModerationRow
                            row={row}
                            pending={pendingKeys.includes(
                                getMobileModerationRowKey(row)
                            )}
                            onOpen={setActiveRow}
                        />
                    )}
                    emptyState={
                        <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                            <p className="text-foreground text-base font-medium">
                                {isFiltered
                                    ? t('moderation.empty_filtered')
                                    : t('moderation.empty')}
                            </p>
                            {isFiltered ? (
                                <p className="max-w-sm text-sm leading-relaxed">
                                    {t('moderation.empty_filtered_hint')}
                                </p>
                            ) : null}
                        </div>
                    }
                />
            )}

            <ModerationActionSheet
                row={activeRow}
                accountLabel={accountLabel}
                pending={Boolean(
                    activeRowKey && pendingKeys.includes(activeRowKey)
                )}
                onClose={() => setActiveRow(null)}
                onRemove={handleRemove}
            />
        </div>
    );
}
