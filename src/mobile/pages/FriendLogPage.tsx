import { FilterIcon, RefreshCwIcon, ServerOffIcon, XIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useShallow } from 'zustand/react/shallow';

import { Spinner } from '@/ui/shadcn/spinner';

import { useMobileAccountScope } from '../components/accounts/useMobileAccountScope';
import {
    FriendLogActionSheet,
    FriendLogDeleteConfirmSheet
} from '../components/friendlog/FriendLogActionSheet';
import { FriendLogFilterSheet } from '../components/friendlog/FriendLogFilterSheet';
import {
    FRIEND_LOG_FOOTER_HEIGHT,
    FRIEND_LOG_ROW_HEIGHT,
    FriendLogRow
} from '../components/friendlog/FriendLogRow';
import {
    countMobileFriendLogFilters,
    filterMobileFriendLogRowsByName,
    getMobileFriendLogRowKey,
    isMobileFriendLogSearchMode,
    resolveMobileFriendLogDisplayName,
    sortMobileFriendLogRows,
    type MobileFriendLogRow
} from '../components/friendlog/friendLogRowModel';
import { SettingsFailure } from '../components/settings/SettingsPrimitives';
import { VirtualRowList } from '../components/VirtualRowList';
import {
    applyMobileFriendLogFilters,
    clearMobileFriendLogFilters,
    deleteMobileFriendLogRow,
    loadMobileFriendLogLatest,
    loadOlderMobileFriendLogRows,
    MOBILE_FRIEND_LOG_DELETE_NONE,
    MOBILE_FRIEND_LOG_HOST_UNAVAILABLE,
    MOBILE_FRIEND_LOG_ROW_OWNER_MISSING,
    MOBILE_FRIEND_LOG_SCOPE_CHANGED,
    refreshMobileFriendLog,
    setMobileFriendLogTargetUser
} from '../runtime/mobileFriendLogController';
import { describeMobileCommandError } from '../runtime/mobileHost';
import {
    MOBILE_FRIEND_LOG_WINDOW_MAX,
    useMobileFriendLogStore,
    type MobileFriendLogFilters
} from '../state/mobileFriendLogStore';

type FriendLogListRow =
    | { kind: 'row'; key: string; row: MobileFriendLogRow }
    | { kind: 'footer'; key: string };

function getRowHeight(item: FriendLogListRow): number {
    return item.kind === 'row'
        ? FRIEND_LOG_ROW_HEIGHT
        : FRIEND_LOG_FOOTER_HEIGHT;
}

function getRowKey(item: FriendLogListRow): string {
    return item.key;
}

/**
 * 好友日志页（推入页）。
 *
 * 聚合态合并各账号的好友日志（行尾挂账号纹章）；聚焦某个账号后只显示该账号的
 * 好友日志。行级操作（删除）按行所属账号执行，聚合态下不会回退到活跃账号。
 *
 * 数据链路：`app__friend_log_history_query` 首屏 → 游标翻页 → 虚拟滚动；
 * 名称来自「当前快照」种子 + `app__friend_log_names_resolve`。
 */
export function FriendLogPage() {
    const { t } = useTranslation('mobile');
    const navigate = useNavigate();
    const {
        status,
        error,
        rows,
        hasMore,
        cursor,
        loadingMore,
        loadOlderFailed,
        refreshing,
        deletingRowKey,
        namesById,
        selectedTypes,
        targetUser,
        searchQuery,
        dateFrom,
        dateTo
    } = useMobileFriendLogStore(
        useShallow((state) => ({
            status: state.status,
            error: state.error,
            rows: state.rows,
            hasMore: state.hasMore,
            cursor: state.cursor,
            loadingMore: state.loadingMore,
            loadOlderFailed: state.loadOlderFailed,
            refreshing: state.refreshing,
            deletingRowKey: state.deletingRowKey,
            namesById: state.namesById,
            selectedTypes: state.selectedTypes,
            targetUser: state.targetUser,
            searchQuery: state.searchQuery,
            dateFrom: state.dateFrom,
            dateTo: state.dateTo
        }))
    );
    const scope = useMobileAccountScope();
    const [filterOpen, setFilterOpen] = useState(false);
    const [actionRow, setActionRow] = useState<MobileFriendLogRow | null>(null);
    const [deleteRow, setDeleteRow] = useState<MobileFriendLogRow | null>(null);
    const [actionError, setActionError] = useState<{
        message: string;
        detail: string | null;
    } | null>(null);

    // 账号范围变化（聚合 ↔ 聚焦 / 切会话账号）就按新范围重取首屏。
    const scopeKey = `${scope.mode}\u0000${scope.focusedUserId ?? ''}\u0000${scope.activeUserId}\u0000${scope.order.join(',')}`;
    useEffect(() => {
        void loadMobileFriendLogLatest();
    }, [scopeKey]);

    const filters: MobileFriendLogFilters = useMemo(
        () => ({ selectedTypes, targetUser, searchQuery, dateFrom, dateTo }),
        [dateFrom, dateTo, searchQuery, selectedTypes, targetUser]
    );
    const searchMode = isMobileFriendLogSearchMode(filters);
    const activeFilterCount = countMobileFriendLogFilters({
        selectedTypes,
        targetUserId: targetUser?.id ?? '',
        searchQuery,
        dateFrom,
        dateTo
    });

    const resolveName = useCallback(
        (row: MobileFriendLogRow) =>
            resolveMobileFriendLogDisplayName(row, namesById),
        [namesById]
    );

    const visibleRows = useMemo(() => {
        const filtered = filterMobileFriendLogRowsByName(
            rows,
            searchQuery,
            namesById
        );
        return searchMode ? sortMobileFriendLogRows(filtered) : filtered;
    }, [namesById, rows, searchMode, searchQuery]);

    const listRows = useMemo<FriendLogListRow[]>(() => {
        const next: FriendLogListRow[] = visibleRows.map((row) => ({
            kind: 'row',
            key: getMobileFriendLogRowKey(row),
            row
        }));
        if (visibleRows.length) {
            next.push({ kind: 'footer', key: 'footer' });
        }
        return next;
    }, [visibleRows]);

    const accountNamesById = useMemo(() => {
        const names: Record<string, string> = {};
        for (const account of scope.accounts) {
            names[account.userId] = account.displayName;
        }
        return names;
    }, [scope.accounts]);
    // 行上的账号标识只在合流态显示（聚焦态只有一种归属，没有意义）。
    const showOwnerMarks = scope.mode === 'aggregate';

    const windowFull = rows.length >= MOBILE_FRIEND_LOG_WINDOW_MAX;
    const canLoadOlder =
        hasMore && Boolean(cursor) && !searchMode && !windowFull;

    const handleOpenProfile = useCallback(
        (row: MobileFriendLogRow) => {
            setActionRow(null);
            navigate(`/friend/${encodeURIComponent(row.userId)}`);
        },
        [navigate]
    );

    const handleOnlyUser = useCallback(
        (row: MobileFriendLogRow) => {
            setActionRow(null);
            setMobileFriendLogTargetUser({
                id: row.userId,
                name: resolveName(row) || row.userId
            });
        },
        [resolveName]
    );

    const handleConfirmDelete = useCallback(
        (row: MobileFriendLogRow) => {
            setActionError(null);
            void deleteMobileFriendLogRow(row)
                .then(() => {
                    setDeleteRow(null);
                })
                .catch((failure: unknown) => {
                    setDeleteRow(null);
                    const code =
                        failure instanceof Error ? failure.message : '';
                    if (code === MOBILE_FRIEND_LOG_ROW_OWNER_MISSING) {
                        setActionError({
                            message: t('friendlog.delete.owner_missing'),
                            detail: null
                        });
                        return;
                    }
                    if (code === MOBILE_FRIEND_LOG_SCOPE_CHANGED) {
                        setActionError({
                            message: t('friendlog.delete.scope_changed'),
                            detail: null
                        });
                        return;
                    }
                    if (code === MOBILE_FRIEND_LOG_DELETE_NONE) {
                        setActionError({
                            message: t('friendlog.delete.none_deleted'),
                            detail: null
                        });
                        return;
                    }
                    setActionError({
                        message:
                            code === MOBILE_FRIEND_LOG_HOST_UNAVAILABLE
                                ? t('friendlog.host_unavailable')
                                : t('friendlog.delete.failed'),
                        detail: describeMobileCommandError(failure)
                    });
                });
        },
        [t]
    );

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="border-border flex shrink-0 items-center gap-2 border-b px-3 py-1.5">
                <span className="text-muted-foreground min-w-0 flex-1 truncate text-sm">
                    {visibleRows.length
                        ? t('friendlog.count', { count: visibleRows.length })
                        : ''}
                </span>
                <button
                    type="button"
                    aria-label={
                        activeFilterCount
                            ? t('friendlog.filter.button_active', {
                                  count: activeFilterCount
                              })
                            : t('friendlog.filter.button')
                    }
                    onClick={() => setFilterOpen(true)}
                    className="text-muted-foreground relative flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)]"
                >
                    <FilterIcon className="size-5" />
                    {activeFilterCount ? (
                        <span className="bg-primary text-primary-foreground absolute top-1 right-1 flex min-w-4 items-center justify-center rounded-full px-1 text-[10px] leading-4">
                            {activeFilterCount}
                        </span>
                    ) : null}
                </button>
                <button
                    type="button"
                    aria-label={t('friendlog.refresh')}
                    disabled={refreshing}
                    onClick={() => void refreshMobileFriendLog()}
                    className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)] disabled:opacity-60"
                >
                    {refreshing ? (
                        <Spinner className="size-5" />
                    ) : (
                        <RefreshCwIcon className="size-5" />
                    )}
                </button>
            </div>

            {targetUser ? (
                <div className="border-border flex shrink-0 items-center gap-2 border-b px-3 py-1">
                    <span className="text-muted-foreground min-w-0 flex-1 truncate text-xs">
                        {t('friendlog.target_user', {
                            name: targetUser.name || targetUser.id
                        })}
                    </span>
                    <button
                        type="button"
                        aria-label={t('friendlog.target_user_clear')}
                        onClick={() => setMobileFriendLogTargetUser(null)}
                        className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)]"
                    >
                        <XIcon className="size-4" />
                    </button>
                </div>
            ) : null}

            {actionError ? (
                <div className="border-border shrink-0 border-b px-3 py-1.5">
                    <SettingsFailure
                        message={actionError.message}
                        detail={actionError.detail}
                    />
                </div>
            ) : null}

            {status === 'loading' && !rows.length ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-3">
                    <Spinner className="size-6" />
                    <p className="text-sm">{t('friendlog.loading')}</p>
                </div>
            ) : status === 'host-unavailable' ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                    <ServerOffIcon className="size-7" />
                    <p className="text-foreground text-base font-medium">
                        {t('friendlog.host_unavailable')}
                    </p>
                    <p className="max-w-sm text-sm leading-relaxed">
                        {t('friendlog.host_unavailable_hint')}
                    </p>
                </div>
            ) : status === 'idle' ? (
                <div className="text-muted-foreground flex flex-1 items-center justify-center px-6 text-center">
                    <p className="text-sm">{t('friendlog.not_signed_in')}</p>
                </div>
            ) : status === 'error' && !rows.length ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
                    <SettingsFailure
                        message={t('friendlog.error')}
                        detail={error}
                    />
                    <button
                        type="button"
                        onClick={() => void loadMobileFriendLogLatest()}
                        className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        {t('common.retry')}
                    </button>
                </div>
            ) : (
                <>
                    {status === 'error' ? (
                        // 已加载的行保留（桌面口径），错误只占一条横幅。
                        <div className="border-border shrink-0 border-b px-3 py-1.5">
                            <SettingsFailure
                                message={t('friendlog.error')}
                                detail={error}
                            />
                        </div>
                    ) : null}
                    <VirtualRowList
                        rows={listRows}
                        getRowHeight={getRowHeight}
                        getRowKey={getRowKey}
                        ariaLabel={t('friendlog.title')}
                        renderRow={(item) =>
                            item.kind === 'row' ? (
                                <FriendLogRow
                                    row={item.row}
                                    displayName={resolveName(item.row)}
                                    ownerIdentity={
                                        showOwnerMarks && item.row.ownerUserId
                                            ? (scope.identitiesById[
                                                  item.row.ownerUserId
                                              ] ?? null)
                                            : null
                                    }
                                    ownerLabel={
                                        accountNamesById[item.row.ownerUserId]
                                    }
                                    pending={
                                        Boolean(deletingRowKey) &&
                                        deletingRowKey ===
                                            getMobileFriendLogRowKey(item.row)
                                    }
                                    onOpenActions={setActionRow}
                                />
                            ) : (
                                <div className="flex h-full items-center justify-center px-4">
                                    {loadingMore ? (
                                        <span className="text-muted-foreground flex items-center gap-2 text-sm">
                                            <Spinner className="size-4" />
                                            {t('friendlog.loading_more')}
                                        </span>
                                    ) : loadOlderFailed ? (
                                        <span className="flex items-center gap-2 text-sm">
                                            <span className="text-destructive">
                                                {t(
                                                    'friendlog.load_more_failed'
                                                )}
                                            </span>
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    void loadOlderMobileFriendLogRows()
                                                }
                                                className="border-border min-h-11 rounded-full border px-4 text-xs active:bg-[var(--state-pressed-surface)]"
                                            >
                                                {t('common.retry')}
                                            </button>
                                        </span>
                                    ) : canLoadOlder ? (
                                        <button
                                            type="button"
                                            onClick={() =>
                                                void loadOlderMobileFriendLogRows()
                                            }
                                            className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                                        >
                                            {t('friendlog.load_more')}
                                        </button>
                                    ) : windowFull && hasMore ? (
                                        <span className="flex items-center gap-2 text-xs">
                                            <span className="text-muted-foreground">
                                                {t('friendlog.window_full', {
                                                    count: MOBILE_FRIEND_LOG_WINDOW_MAX
                                                })}
                                            </span>
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    void loadMobileFriendLogLatest()
                                                }
                                                className="border-border min-h-11 rounded-full border px-4 active:bg-[var(--state-pressed-surface)]"
                                            >
                                                {t('friendlog.back_to_latest')}
                                            </button>
                                        </span>
                                    ) : (
                                        <span className="text-muted-foreground text-xs">
                                            {t('friendlog.all_loaded')}
                                        </span>
                                    )}
                                </div>
                            )
                        }
                        emptyState={
                            <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
                                <p className="text-sm">
                                    {activeFilterCount
                                        ? t('friendlog.empty_filtered')
                                        : t('friendlog.empty')}
                                </p>
                                {activeFilterCount ? (
                                    <button
                                        type="button"
                                        onClick={clearMobileFriendLogFilters}
                                        className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                                    >
                                        {t('friendlog.filter.clear')}
                                    </button>
                                ) : null}
                            </div>
                        }
                    />
                </>
            )}

            <FriendLogFilterSheet
                open={filterOpen}
                filters={filters}
                onApply={applyMobileFriendLogFilters}
                onClear={clearMobileFriendLogFilters}
                onClose={() => setFilterOpen(false)}
            />
            <FriendLogActionSheet
                row={actionRow}
                displayName={actionRow ? resolveName(actionRow) : ''}
                pending={Boolean(deletingRowKey)}
                onClose={() => setActionRow(null)}
                onOpenProfile={handleOpenProfile}
                onOnlyUser={handleOnlyUser}
                onRequestDelete={(row) => {
                    setActionRow(null);
                    setDeleteRow(row);
                }}
            />
            <FriendLogDeleteConfirmSheet
                row={deleteRow}
                pending={Boolean(deletingRowKey)}
                onCancel={() => setDeleteRow(null)}
                onConfirm={handleConfirmDelete}
            />
        </div>
    );
}
