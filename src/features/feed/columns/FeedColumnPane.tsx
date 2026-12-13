import type { useSortable } from '@dnd-kit/sortable';
import {
    ArrowUpToLineIcon,
    GripVerticalIcon,
    MoreHorizontalIcon,
    RssIcon,
    SettingsIcon,
    Trash2Icon
} from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import type {
    FeedFriendActions,
    FeedLocationActionPayload
} from '@/components/feed/feedTypes';
import { EmptyState } from '@/components/layout/PageScaffold';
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
import { useColumnViewport } from './useColumnViewport';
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
    const columnRowsResetKey = useMemo(
        () => buildFeedColumnQueryKey(column),
        [column]
    );
    const rowKeys = useFeedColumnRowKeys(rows);
    const newRowKeys = useFeedNewTopRowKeys(rows, columnRowsResetKey);
    const {
        newCount,
        scrollToLatest,
        showLatestButton,
        totalHeight,
        viewportRef,
        virtualItems
    } = useColumnViewport({
        itemStep: densityConfig.rowHeight,
        loadOlder,
        resetKey: columnRowsResetKey,
        rowKeys,
        rows
    });
    const scopeLabel =
        column.friendScope.kind === 'favorites'
            ? column.friendScope.groupKeys === 'all'
                ? t('view.feed.columns.all_favorites')
                : t('view.feed.columns.groups_count', {
                      count: column.friendScope.groupKeys.length
                  })
            : t('view.feed.columns.all_friends');
    const excludedGroupKeys = column.friendScope.excludedFavoriteGroupKeys;
    const exclusionLabel =
        excludedGroupKeys === 'all'
            ? t('view.feed.columns.except_all_favorites')
            : Array.isArray(excludedGroupKeys) && excludedGroupKeys.length
              ? t('view.feed.columns.except_groups_count', {
                    count: excludedGroupKeys.length
                })
              : '';
    const typeLabels = column.feedTypes.map((type) =>
        t(`view.feed.filters.${type}`)
    );
    const columnCoversAllFeed =
        column.friendScope.kind === 'all' &&
        !exclusionLabel &&
        FEED_FILTER_TYPES.every((type) => column.feedTypes.includes(type));
    const visibleTypeLabels = typeLabels.slice(0, 3);
    const hiddenTypeCount = Math.max(
        0,
        typeLabels.length - visibleTypeLabels.length
    );

    return (
        <section
            className="border-border/60 bg-background/35 group/feed-column relative flex h-full min-h-0 shrink-0 flex-col overflow-hidden rounded-md border"
            style={{ width: column.width }}
        >
            <div className="border-border/70 bg-muted/20 group/feed-column-header flex shrink-0 flex-col gap-1.5 border-b px-3 py-2">
                <div className="flex min-w-0 items-start gap-1">
                    <div className="min-w-0 flex-1 text-left">
                        <div className="text-foreground truncate text-sm leading-5 font-semibold">
                            {column.title}
                        </div>
                        <div className="flex min-w-0 items-center gap-1 overflow-hidden">
                            <span
                                className="border-border/60 bg-background/60 text-muted-foreground shrink-0 truncate rounded-sm border px-1.5 py-0 text-[10px] leading-4 font-medium"
                                title={scopeLabel}
                            >
                                {scopeLabel}
                            </span>
                            {exclusionLabel ? (
                                <span
                                    className="border-border/45 bg-muted/30 text-muted-foreground max-w-28 shrink-0 truncate rounded-sm border px-1.5 py-0 text-[10px] leading-4"
                                    title={exclusionLabel}
                                >
                                    {exclusionLabel}
                                </span>
                            ) : null}
                            <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
                                {visibleTypeLabels.map((label, index) => (
                                    <span
                                        key={`${column.feedTypes[index]}:${label}`}
                                        className="border-border/45 bg-muted/25 text-muted-foreground max-w-20 shrink-0 truncate rounded-sm border px-1.5 py-0 text-[10px] leading-4"
                                        title={label}
                                    >
                                        {label}
                                    </span>
                                ))}
                                {hiddenTypeCount ? (
                                    <span className="border-border/45 bg-muted/25 text-muted-foreground shrink-0 truncate rounded-sm border px-1.5 py-0 text-[10px] leading-4">
                                        +{hiddenTypeCount}
                                    </span>
                                ) : null}
                            </div>
                        </div>
                    </div>
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="text-muted-foreground hover:text-foreground shrink-0 cursor-grab opacity-0 transition-opacity group-hover/feed-column-header:opacity-100 focus-visible:opacity-100"
                        aria-label={t(
                            'nav_menu.custom_nav.dynamic.drag_value',
                            {
                                value: column.title
                            }
                        )}
                        {...dragHandleProps?.attributes}
                        {...dragHandleProps?.listeners}
                    >
                        <GripVerticalIcon data-icon="icon" />
                    </Button>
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
                                <DropdownMenuItem
                                    onClick={() => onEdit(column.id)}
                                >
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
            </div>
            <div className="relative min-h-0 flex-1">
                {showLatestButton ? (
                    <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="bg-popover/95 absolute top-2 left-1/2 z-20 h-7 -translate-x-1/2 rounded-full border px-3 text-xs shadow-md backdrop-blur"
                        onClick={scrollToLatest}
                    >
                        <ArrowUpToLineIcon data-icon="inline-start" />
                        {newCount > 0
                            ? t('table.label.new_items_count', {
                                  count: newCount
                              })
                            : t('view.feed.columns.latest')}
                    </Button>
                ) : null}
                <div
                    ref={viewportRef}
                    className={cn(
                        'h-full min-h-0 overflow-y-auto',
                        loadStatus === 'error' && 'text-destructive'
                    )}
                >
                    {loadStatus === 'running' ? (
                        <div className="text-muted-foreground flex h-full items-center justify-center gap-2 text-sm">
                            <Spinner />
                            {t('view.feed.loading.loading_feed_rows')}
                        </div>
                    ) : rows.length ? (
                        <div
                            className="relative"
                            style={{ height: totalHeight }}
                        >
                            {virtualItems.map((item) => (
                                <div
                                    key={item.key}
                                    // 行高写死但行内长文本不裁剪会溢到下一行：
                                    // 裁剪放在定位包装层，item 自身不用动。
                                    className="absolute right-0 left-0 min-w-0 overflow-hidden"
                                    style={{
                                        height: densityConfig.rowHeight,
                                        top: item.top
                                    }}
                                >
                                    <FeedColumnItem
                                        actions={actions}
                                        animateEntry={newRowKeys.has(
                                            item.baseKey
                                        )}
                                        loadingPreviousInstancesKey={
                                            loadingPreviousInstancesKey
                                        }
                                        densityConfig={densityConfig}
                                        onOpenPreviousInstances={
                                            onOpenPreviousInstances
                                        }
                                        row={item.row}
                                        showTypeHint={
                                            column.feedTypes.length > 1
                                        }
                                        timeDisplayMode={timeDisplayMode}
                                    />
                                </div>
                            ))}
                        </div>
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
                    {loadingOlder ? (
                        <div className="text-muted-foreground flex justify-center py-2">
                            <Spinner />
                        </div>
                    ) : null}
                    {!hasMore && rows.length ? <div className="h-2" /> : null}
                </div>
            </div>
        </section>
    );
}
