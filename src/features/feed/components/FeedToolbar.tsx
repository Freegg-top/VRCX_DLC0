import { StarIcon } from 'lucide-react';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { TableColumnVisibilityMenu } from '@/components/data-table/TableColumnVisibilityMenu';
import { DateRangeFilter } from '@/components/date-range-filter/DateRangeFilter';
import { FeedPersistenceDisabledIndicator } from '@/components/feed/FeedPersistenceDisabledIndicator';
import type { FeedTableInstance } from '@/components/feed/feedTypes';
import { PageToolbar, PageToolbarRow } from '@/components/layout/PageScaffold';
import {
    ToolbarActions,
    ToolbarViews
} from '@/components/layout/ToolbarControls';
import { cn } from '@/lib/utils';
import {
    FEED_FILTER_OPTIONS,
    type FeedFilterType
} from '@/repositories/feedRepository';
import { usePreferencesStore } from '@/state/preferencesStore';
import { Button } from '@/ui/shadcn/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/shadcn/tooltip';

import type { FeedViewMode } from '../feedColumnsState';
import type { FeedOwnerColumnMode } from '../feedTableState';
import { FeedHiddenUsersMenu } from './FeedHiddenUsersMenu';
import { FeedOwnerColumnMenu } from './FeedOwnerColumnMenu';
import { FeedSearchBox } from './FeedSearchBox';
import { FeedTypeFilterGroup } from './FeedTypeFilterGroup';
import { FeedViewModeToggle } from './FeedViewModeToggle';

type FeedToolbarProps = {
    columnLayout?: {
        columnOrderLocked: boolean;
        columnVisibility: Record<string, boolean>;
        table: FeedTableInstance;
        ownerColumnMode: FeedOwnerColumnMode;
        onOwnerColumnModeChange(mode: FeedOwnerColumnMode): void;
    };
    onViewModeChange(value: FeedViewMode): void;
    filterCommands: {
        onDateRangeChange(from: string, to: string): void;
        onClearSearch(): void;
        onCommitSearch(): void;
        onScopeChange(userIds: readonly string[]): void;
        onSearchDraftChange(value: string): void;
        onFeedFiltersChange(filters: FeedFilterType[]): void;
        onToggleFavoritesOnly(): void;
    };
    filterModel: {
        activeFilters: FeedFilterType[];
        dateFrom: string;
        dateTo: string;
        favoritesOnly: boolean;
        scopedUserIds: string[];
        searchDraft: string;
    };
    isSearching: boolean;
};

/**
 * 日期范围独立按钮（VRCX 式左侧按钮组）。
 *
 * `DateRangeFilter` 的触发器是输入组里的 icon-xs 按钮，脱离搜索框后用父级
 * 任意变体对齐到工具栏控件的尺寸与表面；按钮本体归 `DateRangeFilter` 所有，
 * 这里只做外观对齐，不改它的行为（有范围时仍走它自己的 secondary 态）。
 */
function FeedToolbarDateRange({
    dateFrom,
    dateTo,
    label,
    onChange
}: {
    dateFrom: string;
    dateTo: string;
    label: string;
    onChange(from: string, to: string): void;
}) {
    return (
        <div className="shrink-0 [&_[data-slot=button]]:size-8 [&_[data-slot=button]]:rounded-lg [&_[data-slot=button][data-variant=ghost]]:bg-[var(--vrcx-0-toolbar-control-surface)] [&_[data-slot=button][data-variant=ghost]]:text-[var(--content-primary)] hover:[&_[data-slot=button][data-variant=ghost]]:bg-[var(--vrcx-0-toolbar-control-hover-surface)]">
            <DateRangeFilter
                label={label}
                onChange={onChange}
                dateFrom={dateFrom}
                dateTo={dateTo}
            />
        </div>
    );
}

export const FeedToolbar = memo(function FeedToolbar({
    columnLayout,
    onViewModeChange,
    filterCommands,
    filterModel,
    isSearching
}: FeedToolbarProps) {
    const { t } = useTranslation();
    const feedPersistenceDisabled = usePreferencesStore(
        (state) => state.feedPersistenceDisabled
    );
    const {
        activeFilters,
        dateFrom,
        dateTo,
        favoritesOnly,
        scopedUserIds,
        searchDraft
    } = filterModel;
    const {
        onDateRangeChange,
        onClearSearch,
        onCommitSearch,
        onScopeChange,
        onSearchDraftChange,
        onFeedFiltersChange,
        onToggleFavoritesOnly
    } = filterCommands;
    const groupedFriendsLabel = t('view.feed.toolbar.grouped_friends_only');

    return (
        <PageToolbar className="@container/feed-toolbar">
            <PageToolbarRow>
                <ToolbarViews className="min-w-0 flex-wrap">
                    <FeedViewModeToggle
                        value="table"
                        onValueChange={onViewModeChange}
                    />
                    <FeedToolbarDateRange
                        dateFrom={dateFrom}
                        dateTo={dateTo}
                        label={t('view.feed.date_range')}
                        onChange={onDateRangeChange}
                    />
                    <Tooltip>
                        <TooltipTrigger
                            render={
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="icon"
                                    aria-label={groupedFriendsLabel}
                                    aria-pressed={favoritesOnly}
                                    disabled={scopedUserIds.length > 0}
                                    data-vrcx-0-control="toolbar"
                                    className={cn(
                                        'vrcx-0-toolbar-control shrink-0',
                                        favoritesOnly &&
                                            'vrcx-0-toolbar-control-active'
                                    )}
                                    onClick={onToggleFavoritesOnly}
                                />
                            }
                        >
                            <StarIcon
                                data-icon="icon"
                                className={cn(favoritesOnly && 'fill-current')}
                            />
                        </TooltipTrigger>
                        <TooltipContent>{groupedFriendsLabel}</TooltipContent>
                    </Tooltip>
                    <FeedHiddenUsersMenu />
                    <FeedTypeFilterGroup
                        activeFilters={activeFilters}
                        feedFilterOptions={FEED_FILTER_OPTIONS}
                        onChange={onFeedFiltersChange}
                    />
                </ToolbarViews>
                {/* 日期范围已独立成左侧按钮：搜索框里空出来的内嵌槽位收掉。 */}
                <div className="shrink-0 [&_[data-slot=input-group-addon]:empty]:hidden">
                    <FeedSearchBox
                        isSearching={isSearching}
                        scopedUserIds={scopedUserIds}
                        searchDraft={searchDraft}
                        onClearSearch={onClearSearch}
                        onCommitSearch={onCommitSearch}
                        onScopeChange={onScopeChange}
                        onSearchDraftChange={onSearchDraftChange}
                        dateFilter={null}
                    />
                </div>
                <ToolbarActions>
                    {feedPersistenceDisabled ? (
                        <FeedPersistenceDisabledIndicator />
                    ) : null}
                    {columnLayout ? (
                        <>
                            <FeedOwnerColumnMenu
                                mode={columnLayout.ownerColumnMode}
                                onModeChange={
                                    columnLayout.onOwnerColumnModeChange
                                }
                            />
                            <TableColumnVisibilityMenu
                                table={columnLayout.table}
                            />
                        </>
                    ) : null}
                </ToolbarActions>
            </PageToolbarRow>
        </PageToolbar>
    );
});
