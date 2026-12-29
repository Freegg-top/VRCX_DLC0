import type { useSortable } from '@dnd-kit/sortable';
import {
    ArrowUpToLineIcon,
    MoreHorizontalIcon,
    RssIcon,
    SettingsIcon,
    Trash2Icon
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { getFeedRowId } from '@/components/feed/feedRows';
import type {
    FeedFriendActions,
    FeedLocationActionPayload
} from '@/components/feed/feedTypes';
import { EmptyState } from '@/components/layout/PageScaffold';
import { useVirtualSidebarRows } from '@/components/sidebar/useVirtualSidebarRows';
import { cn } from '@/lib/utils';
import { FEED_FILTER_TYPES } from '@/repositories/feedRepository';
import type { FeedTimeDisplayModePreference } from '@/state/preferencesStore';
import { HintTooltip } from '@/ui/hint-tooltip';
import { Button } from '@/ui/shadcn/button';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuItem,
    DropdownMenuTrigger
} from '@/ui/shadcn/dropdown-menu';
import { Spinner } from '@/ui/shadcn/spinner';

import type { FeedColumnDensityConfig } from '../feedColumnsDensity';
import type { FeedColumnConfig } from '../feedColumnsState';
import { useFeedNewTopRowKeys } from '../useFeedNewTopRowKeys';
import { FeedColumnItem } from './FeedColumnItem';
import { useFeedColumnRowKeys } from './feedColumnRowKeys';
import {
    buildFeedColumnQueryKey,
    useFeedColumnRows
} from './useFeedColumnRows';

type FeedColumnPaneProps = {
    actions: FeedFriendActions;
    column: FeedColumnConfig;
    densityConfig: FeedColumnDensityConfig;
    dragHandleProps?: {
        attributes?: ReturnType<typeof useSortable>['attributes'];
        listeners?: NonNullable<ReturnType<typeof useSortable>['listeners']>;
    };
    loadingPreviousInstancesKey: string;
    onDelete(columnId: string): void;
    onEdit(columnId: string): void;
    onOpenPreviousInstances(payload?: FeedLocationActionPayload): void;
    timeDisplayMode: FeedTimeDisplayModePreference;
};

export function FeedColumnPane({
    actions,
    column,
    densityConfig,
    dragHandleProps,
    loadingPreviousInstancesKey,
    onDelete,
    onEdit,
    onOpenPreviousInstances,
    timeDisplayMode
}: FeedColumnPaneProps) {
    const { t } = useTranslation();
    const { hasMore, loadOlder, loadingOlder, loadStatus, rows } =
        useFeedColumnRows(column);
    // 重置键与 useFeedColumnRows 的查询键同源（排序 + 归一化后的稳定键），
    // 列配置内容不变时不会误触发视口复位。
    const resetKey = useMemo(() => buildFeedColumnQueryKey(column), [column]);
    // 分栏行是绝对定位的：撞键会让 React 复用错 DOM、位置与内容错配，
    // 所以 React key 用补过序号后缀的唯一键，动画 / 新动态计数仍按基础键。
    const rowKeys = useFeedColumnRowKeys(rows);
    const newRowKeys = useFeedNewTopRowKeys(rows, resetKey);
    const rowHeight = densityConfig.rowHeight;
    const keyedRows = useMemo(
        () =>
            rows.map((row, index) => ({
                baseKey: getFeedRowId(row),
                key: rowKeys[index] ?? getFeedRowId(row),
                row
            })),
        [rowKeys, rows]
    );
    const estimateSize = useCallback(() => rowHeight, [rowHeight]);
    const { scrollToStart, scrollTop, totalSize, viewportRef, virtualItems } =
        useVirtualSidebarRows(keyedRows, estimateSize, {
            preserveScrollAnchor: true,
            anchorThreshold: rowHeight,
            resetKey
        });
    const [viewportElement, setViewportElement] =
        useState<HTMLDivElement | null>(null);
    const setViewportRef = useCallback(
        (element: HTMLDivElement | null) => {
            setViewportElement(element);
            viewportRef(element);
        },
        [viewportRef]
    );
    const sentinelRef = useRef<HTMLDivElement | null>(null);
    const atTop = scrollTop <= rowHeight;
    const [seenTopKey, setSeenTopKey] = useState('');
    const topKey = keyedRows[0]?.key ?? '';

    useEffect(() => {
        if (atTop) {
            setSeenTopKey(topKey);
        }
    }, [atTop, topKey]);

    const newCount = atTop
        ? 0
        : Math.max(
              0,
              keyedRows.findIndex((item) => item.key === seenTopKey)
          );

    useEffect(() => {
        const sentinel = sentinelRef.current;
        if (
            !hasMore ||
            loadingOlder ||
            !viewportElement ||
            !sentinel ||
            typeof IntersectionObserver !== 'function'
        ) {
            return;
        }
        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some((entry) => entry.isIntersecting)) {
                    loadOlder();
                }
            },
            { root: viewportElement, rootMargin: `${rowHeight * 8}px` }
        );
        observer.observe(sentinel);
        return () => observer.disconnect();
    }, [
        hasMore,
        loadOlder,
        loadingOlder,
        rowHeight,
        rows.length,
        viewportElement
    ]);

    const columnCoversAllFeed =
        column.friendScope.kind === 'all' &&
        !column.friendScope.excludedFavoriteGroupKeys?.length &&
        FEED_FILTER_TYPES.every((type) => column.feedTypes.includes(type));
    const showTypeHint = column.feedTypes.length > 1;

    return (
        <section
            className="bg-background/35 flex h-full min-h-0 shrink-0 flex-col overflow-hidden rounded-md border"
            style={{ width: column.width }}
        >
            {/* 顶栏按上游的新交互：标题本身即拖拽把手，配置 / 删除收进「更多」菜单。
                （我们原来的范围 / 排除 / 类型标签条随上游重写一起去掉。） */}
            <div className="flex shrink-0 items-center gap-1 border-b py-1 pr-1 pl-3">
                <div
                    className="text-foreground min-w-0 flex-1 cursor-grab truncate text-sm leading-7 font-semibold"
                    {...dragHandleProps?.attributes}
                    {...dragHandleProps?.listeners}
                    aria-label={t('nav_menu.custom_nav.dynamic.drag_value', {
                        value: column.title
                    })}
                >
                    {column.title}
                </div>
                <DropdownMenu>
                    <HintTooltip label={t('accessibility.more')}>
                        <DropdownMenuTrigger
                            render={
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon-sm"
                                    className="text-muted-foreground hover:text-foreground"
                                >
                                    <MoreHorizontalIcon data-icon="icon" />
                                </Button>
                            }
                        />
                    </HintTooltip>
                    <DropdownMenuContent align="end">
                        <DropdownMenuGroup>
                            <DropdownMenuItem onClick={() => onEdit(column.id)}>
                                <SettingsIcon data-icon="inline-start" />
                                {t('common.actions.configure')}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                                variant="destructive"
                                onClick={() => onDelete(column.id)}
                            >
                                <Trash2Icon data-icon="inline-start" />
                                {t('common.actions.delete')}
                            </DropdownMenuItem>
                        </DropdownMenuGroup>
                    </DropdownMenuContent>
                </DropdownMenu>
            </div>
            <div className="relative min-h-0 flex-1">
                {atTop ? null : (
                    <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="bg-popover absolute top-2 left-1/2 z-20 h-7 -translate-x-1/2 rounded-full border px-3 text-xs shadow-md"
                        onClick={scrollToStart}
                    >
                        <ArrowUpToLineIcon data-icon="inline-start" />
                        {newCount > 0
                            ? t('table.label.new_items_count', {
                                  count: newCount
                              })
                            : t('view.feed.columns.latest')}
                    </Button>
                )}
                <div
                    ref={setViewportRef}
                    className={cn(
                        'h-full min-h-0 overflow-y-auto [overflow-anchor:none]',
                        loadStatus === 'error' && 'text-destructive'
                    )}
                >
                    {loadStatus === 'running' ? (
                        <div className="text-muted-foreground flex h-full items-center justify-center gap-2 text-sm">
                            <Spinner />
                            {t('view.feed.loading.loading_feed_rows')}
                        </div>
                    ) : rows.length ? (
                        <>
                            <div
                                className="relative"
                                style={{ height: totalSize }}
                            >
                                {virtualItems.map(({ key, row, start }) => (
                                    <div
                                        key={key}
                                        // 行高写死但行内长文本不裁剪会溢到下一行：
                                        // 裁剪放在定位包装层，item 自身不用动。
                                        className="absolute right-0 left-0 min-w-0 overflow-hidden"
                                        style={{
                                            transform: `translateY(${start}px)`
                                        }}
                                    >
                                        <FeedColumnItem
                                            actions={actions}
                                            // 动画按基础行键判定（newRowKeys 存的是
                                            // getFeedRowId 的结果，key 带去重后缀）。
                                            animateEntry={newRowKeys.has(
                                                row.baseKey
                                            )}
                                            densityConfig={densityConfig}
                                            loadingPreviousInstancesKey={
                                                loadingPreviousInstancesKey
                                            }
                                            onOpenPreviousInstances={
                                                onOpenPreviousInstances
                                            }
                                            row={row.row}
                                            showTypeHint={showTypeHint}
                                            timeDisplayMode={timeDisplayMode}
                                        />
                                    </div>
                                ))}
                            </div>
                            <div
                                ref={sentinelRef}
                                className="text-muted-foreground flex min-h-2 justify-center py-1"
                            >
                                {loadingOlder ? <Spinner /> : null}
                            </div>
                        </>
                    ) : loadStatus === 'error' ? (
                        <div className="text-muted-foreground flex h-full items-center justify-center px-4 text-center text-sm">
                            {t('view.feed.error.feed_query_failed')}
                        </div>
                    ) : columnCoversAllFeed ? (
                        <EmptyState
                            variant="panel"
                            className="h-full"
                            icon={RssIcon}
                            title={t('empty_state.feed_title')}
                            description={t('empty_state.feed_description')}
                        />
                    ) : (
                        <EmptyState
                            variant="panel"
                            className="h-full"
                            title={t('view.feed.columns.empty_title')}
                            description={t(
                                'view.feed.columns.empty_description'
                            )}
                        >
                            <Button
                                type="button"
                                variant="link"
                                onClick={() => onEdit(column.id)}
                            >
                                {t('common.actions.configure')}
                            </Button>
                        </EmptyState>
                    )}
                </div>
            </div>
        </section>
    );
}
