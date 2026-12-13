import { ArrowUpIcon, ServerOffIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';

import { Spinner } from '@/ui/shadcn/spinner';

import type { FeedRowOutput } from '../bindings';
import { MobileAccountMark } from '../components/accounts/MobileAccountMark';
import { useMobileAccountScope } from '../components/accounts/useMobileAccountScope';
import { FeedExcludeSheet } from '../components/feed/FeedExcludeSheet';
import { FeedFilterBar } from '../components/feed/FeedFilterBar';
import { FEED_ROW_HEIGHT, FeedRow } from '../components/feed/FeedRow';
import { FeedRowActionSheet } from '../components/feed/FeedRowActionSheet';
import {
    feedRowKey,
    normalizeFeedText,
    resolveFeedUserId
} from '../components/feed/feedRowModel';
import { VirtualRowList } from '../components/VirtualRowList';
import {
    clearMobileFeedFilterKeys,
    hydrateMobileFeedExclusions,
    loadMobileFeedLatest,
    loadMoreMobileFeedRows,
    MOBILE_FEED_ROW_OWNER_MISSING,
    refreshMobileFeed,
    setMobileFeedExcludeHideAll,
    setMobileFeedRowUserExcluded,
    setMobileFeedUserExcluded,
    setMobileFeedViewingTop,
    toggleMobileFeedFilterKey
} from '../runtime/feedController';
import {
    MOBILE_FEED_WINDOW_MAX,
    useMobileFeedStore
} from '../state/mobileFeedStore';

/** 「加载更多」尾行高度（px）。 */
const FEED_FOOTER_HEIGHT = 72;

type FeedListRow =
    | { kind: 'row'; key: string; row: FeedRowOutput }
    | { kind: 'footer'; key: string };

function getRowHeight(row: FeedListRow): number {
    return row.kind === 'row' ? FEED_ROW_HEIGHT : FEED_FOOTER_HEIGHT;
}

function getRowKey(row: FeedListRow): string {
    return row.key;
}

/**
 * 动态页。
 *
 * 数据链路：首屏 `app__feed_latest_query` → 客户端分页（一次多渲染一页）→
 * 窗口用完再走 `app__feed_rows_query` 翻后端游标；实时事件由运行时桥投递到
 * 控制器，停在顶部时直接插到列表顶部，否则攒成「N 条新动态」气泡。
 */
export function FeedPage() {
    const { t } = useTranslation('mobile');
    const {
        status,
        error,
        rows,
        visibleCount,
        cursor,
        hasMore,
        loadingMore,
        refreshing,
        pendingRows,
        filterKeys,
        excludedUserIds,
        excludeHideAll
    } = useMobileFeedStore(
        useShallow((state) => ({
            status: state.status,
            error: state.error,
            rows: state.rows,
            visibleCount: state.visibleCount,
            cursor: state.cursor,
            hasMore: state.hasMore,
            loadingMore: state.loadingMore,
            refreshing: state.refreshing,
            pendingRows: state.pendingRows,
            filterKeys: state.filterKeys,
            excludedUserIds: state.excludedUserIds,
            excludeHideAll: state.excludeHideAll
        }))
    );

    const [actionRow, setActionRow] = useState<FeedRowOutput | null>(null);
    const [excludeOpen, setExcludeOpen] = useState(false);
    const [actionError, setActionError] = useState<string | null>(null);
    const listWrapperRef = useRef<HTMLDivElement>(null);
    const scrollContainerRef = useRef<HTMLElement | null>(null);
    const {
        mode: scopeMode,
        identitiesById,
        accounts
    } = useMobileAccountScope();
    // 行上的账号标识只在合流态显示（聚焦态只有一种归属，没有意义）。
    const showOwnerMarks = scopeMode === 'aggregate';
    const accountNamesById = useMemo(() => {
        const names: Record<string, string> = {};
        for (const account of accounts) {
            names[account.userId] = account.displayName;
        }
        return names;
    }, [accounts]);

    const listReady = status === 'ready';

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            if (!useMobileFeedStore.getState().excludeReady) {
                await hydrateMobileFeedExclusions();
            }
            if (cancelled) {
                return;
            }
            await loadMobileFeedLatest();
        })();
        return () => {
            cancelled = true;
        };
    }, []);

    // VirtualRowList 的根节点就是滚动容器；这里挂原生监听跟踪「是否在顶部」。
    useEffect(() => {
        if (!listReady) {
            return;
        }
        const container = listWrapperRef.current
            ?.firstElementChild as HTMLElement | null;
        scrollContainerRef.current = container;
        if (!container) {
            return;
        }
        const handleScroll = () => {
            setMobileFeedViewingTop(container.scrollTop <= 8);
        };
        handleScroll();
        container.addEventListener('scroll', handleScroll, { passive: true });
        return () => {
            container.removeEventListener('scroll', handleScroll);
            scrollContainerRef.current = null;
            setMobileFeedViewingTop(true);
        };
    }, [listReady]);

    const listRows = useMemo<FeedListRow[]>(() => {
        const visible = rows.slice(0, visibleCount);
        const next: FeedListRow[] = visible.map((row) => ({
            kind: 'row',
            key: feedRowKey(row),
            row
        }));
        if (visible.length) {
            next.push({ kind: 'footer', key: 'footer' });
        }
        return next;
    }, [rows, visibleCount]);

    const remainingInWindow = Math.max(0, rows.length - visibleCount);
    const canLoadOlder =
        hasMore && Boolean(cursor) && rows.length < MOBILE_FEED_WINDOW_MAX;
    const actionRowUserId = actionRow ? resolveFeedUserId(actionRow) : '';
    const actionRowExcluded = Boolean(
        actionRowUserId && excludedUserIds.includes(actionRowUserId)
    );

    const handleToggleExclude = (userId: string, excluded: boolean) => {
        void setMobileFeedUserExcluded(userId, excluded).catch(
            (error: unknown) => {
                console.warn('[mobile-feed] update exclusions failed:', error);
            }
        );
    };

    /** 行上动作：按行 owner 执行；聚合态拿不到 owner 就拒绝并提示。 */
    const handleRowToggleExclude = (_userId: string, excluded: boolean) => {
        const row = actionRow;
        if (!row) {
            return;
        }
        setActionError(null);
        void setMobileFeedRowUserExcluded(row, excluded).catch(
            (error: unknown) => {
                if (
                    error instanceof Error &&
                    error.message === MOBILE_FEED_ROW_OWNER_MISSING
                ) {
                    setActionError(t('accounts.row_action.owner_missing'));
                    return;
                }
                console.warn('[mobile-feed] update exclusions failed:', error);
                setActionError(t('accounts.row_action.failed'));
            }
        );
    };

    const handleToggleHideAll = (hideAll: boolean) => {
        void setMobileFeedExcludeHideAll(hideAll).catch((error: unknown) => {
            console.warn('[mobile-feed] update exclusions failed:', error);
        });
    };

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <FeedFilterBar
                filterKeys={filterKeys}
                refreshing={refreshing}
                excludeCount={excludedUserIds.length}
                onToggle={toggleMobileFeedFilterKey}
                onClear={clearMobileFeedFilterKeys}
                onRefresh={() => void refreshMobileFeed()}
                onOpenExclude={() => setExcludeOpen(true)}
            />

            {status === 'loading' ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-3">
                    <Spinner className="size-6" />
                    <p className="text-sm">{t('feed.loading')}</p>
                </div>
            ) : status === 'host-unavailable' ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                    <ServerOffIcon className="size-7" />
                    <p className="text-foreground text-base font-medium">
                        {t('feed.host_unavailable')}
                    </p>
                    <p className="max-w-sm text-sm leading-relaxed">
                        {t('feed.host_unavailable_hint')}
                    </p>
                </div>
            ) : status === 'error' && !rows.length ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
                    <p className="text-sm">
                        {error
                            ? t('feed.error_detail', { message: error })
                            : t('feed.error')}
                    </p>
                    <button
                        type="button"
                        onClick={() => void loadMobileFeedLatest()}
                        className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        {t('common.retry')}
                    </button>
                </div>
            ) : (
                <div
                    ref={listWrapperRef}
                    className="relative flex min-h-0 flex-1 flex-col"
                >
                    {actionError ? (
                        <p
                            role="alert"
                            className="text-destructive border-border shrink-0 border-b px-4 py-1.5 text-xs"
                        >
                            {actionError}
                        </p>
                    ) : null}
                    {status === 'error' ? (
                        // 聚合 / 聚焦副号：整页报错但保留已加载的行（桌面口径）。
                        <div
                            role="alert"
                            className="border-border flex shrink-0 items-center gap-2 border-b px-4 py-1.5"
                        >
                            <span className="text-destructive min-w-0 flex-1 truncate text-xs">
                                {error
                                    ? t('feed.error_detail', { message: error })
                                    : t('feed.error')}
                            </span>
                            <button
                                type="button"
                                onClick={() => void loadMobileFeedLatest()}
                                className="border-border min-h-11 shrink-0 rounded-full border px-4 text-xs active:bg-[var(--state-pressed-surface)]"
                            >
                                {t('common.retry')}
                            </button>
                        </div>
                    ) : null}
                    {pendingRows.length ? (
                        <button
                            type="button"
                            onClick={() =>
                                scrollContainerRef.current?.scrollTo({
                                    top: 0,
                                    behavior: 'smooth'
                                })
                            }
                            className="bg-primary text-primary-foreground absolute top-2 left-1/2 z-10 flex min-h-11 -translate-x-1/2 items-center gap-1.5 rounded-full px-4 text-sm shadow-md"
                        >
                            <ArrowUpIcon className="size-4" />
                            <span>
                                {t('feed.new_rows', {
                                    count: pendingRows.length
                                })}
                            </span>
                        </button>
                    ) : null}
                    <VirtualRowList
                        rows={listRows}
                        getRowHeight={getRowHeight}
                        getRowKey={getRowKey}
                        ariaLabel={t('feed.title')}
                        renderRow={(row) =>
                            row.kind === 'row' ? (
                                <div className="relative h-full w-full">
                                    <FeedRow
                                        row={row.row}
                                        onOpenActions={setActionRow}
                                    />
                                    {showOwnerMarks &&
                                    normalizeFeedText(row.row.ownerUserId) ? (
                                        // 行归属账号角标：压在头像左上角，不占版式。
                                        <span className="bg-background pointer-events-none absolute top-[23px] left-[11px] flex rounded-full p-px">
                                            {identitiesById[
                                                normalizeFeedText(
                                                    row.row.ownerUserId
                                                )
                                            ] ? (
                                                <MobileAccountMark
                                                    identity={
                                                        identitiesById[
                                                            normalizeFeedText(
                                                                row.row
                                                                    .ownerUserId
                                                            )
                                                        ]
                                                    }
                                                    size={14}
                                                    label={
                                                        accountNamesById[
                                                            normalizeFeedText(
                                                                row.row
                                                                    .ownerUserId
                                                            )
                                                        ] ?? undefined
                                                    }
                                                />
                                            ) : null}
                                        </span>
                                    ) : null}
                                </div>
                            ) : (
                                <div className="flex h-full items-center justify-center px-4">
                                    {loadingMore ? (
                                        <span className="text-muted-foreground flex items-center gap-2 text-sm">
                                            <Spinner className="size-4" />
                                            {t('feed.loading_more')}
                                        </span>
                                    ) : remainingInWindow > 0 ? (
                                        <button
                                            type="button"
                                            onClick={() =>
                                                void loadMoreMobileFeedRows()
                                            }
                                            className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                                        >
                                            {t('feed.load_more_remaining', {
                                                count: remainingInWindow
                                            })}
                                        </button>
                                    ) : canLoadOlder ? (
                                        <button
                                            type="button"
                                            onClick={() =>
                                                void loadMoreMobileFeedRows()
                                            }
                                            className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                                        >
                                            {t('feed.load_more_backend')}
                                        </button>
                                    ) : (
                                        <span className="text-muted-foreground text-xs">
                                            {t('feed.all_loaded')}
                                        </span>
                                    )}
                                </div>
                            )
                        }
                        emptyState={
                            <div className="text-muted-foreground flex flex-1 items-center justify-center px-6">
                                <p className="text-sm">
                                    {filterKeys.length
                                        ? t('feed.empty_filtered')
                                        : t('feed.empty')}
                                </p>
                            </div>
                        }
                    />
                </div>
            )}

            <FeedRowActionSheet
                row={actionRow}
                excluded={actionRowExcluded}
                onClose={() => setActionRow(null)}
                onToggleExclude={handleRowToggleExclude}
            />
            <FeedExcludeSheet
                open={excludeOpen}
                excludedUserIds={excludedUserIds}
                hideAll={excludeHideAll}
                onClose={() => setExcludeOpen(false)}
                onToggleUser={handleToggleExclude}
                onToggleHideAll={handleToggleHideAll}
            />
        </div>
    );
}
