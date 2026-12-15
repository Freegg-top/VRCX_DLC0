import { StarIcon } from 'lucide-react';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { TableColumnVisibilityMenu } from '@/components/data-table/TableColumnVisibilityMenu';
import { DateRangeFilter } from '@/components/date-range-filter/DateRangeFilter';
import { FeedPersistenceDisabledIndicator } from '@/components/feed/FeedPersistenceDisabledIndicator';
import type { FeedTableInstance } from '@/components/feed/feedTypes';
import { PageToolbar, PageToolbarRow } from '@/components/layout/PageScaffold';
import { ToolbarViews } from '@/components/layout/ToolbarControls';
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
import { FeedOwnerColumnMenuItems } from './FeedOwnerColumnMenu';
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
            {/*
                单行不换行（对齐老版 VRCX）：窗口变窄时类型筛选改为横向滚动，
                搜索框始终留在第一行，不会被挤到第二行。
            */}
            <PageToolbarRow className="flex-nowrap">
                {/*
                    左侧组不伸缩：日期范围（最左）→ 视图切换 → 仅已分组好友 →
                    排除用户 → 显示选项（来源三态并在这个面板里）。
                */}
                <ToolbarViews className="flex-none flex-nowrap">
                    <FeedToolbarDateRange
                        dateFrom={dateFrom}
                        dateTo={dateTo}
                        label={t('view.feed.date_range')}
                        onChange={onDateRangeChange}
                    />
                    {/*
                        视图切换在窄窗口下先让位（它本来就在「显示选项」面板里），
                        把宽度还给类型筛选和搜索框。
                    */}
                    <div className="contents @max-[520px]/feed-toolbar:hidden">
                        <FeedViewModeToggle
                            value="table"
                            onValueChange={onViewModeChange}
                        />
                    </div>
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
                    {columnLayout ? (
                        <TableColumnVisibilityMenu
                            table={columnLayout.table}
                            // 按钮现在在左侧组里：面板朝右开，免得盖到左侧导航上。
                            align="start"
                            extraGroups={
                                <FeedOwnerColumnMenuItems
                                    mode={columnLayout.ownerColumnMode}
                                    onModeChange={
                                        columnLayout.onOwnerColumnModeChange
                                    }
                                />
                            }
                        />
                    ) : null}
                    {feedPersistenceDisabled ? (
                        <FeedPersistenceDisabledIndicator />
                    ) : null}
                </ToolbarViews>
                {/* 中间：放不下就横向滚动，不换行；窄窗口下至少保住一条可滚动宽度。 */}
                <FeedTypeFilterGroup
                    activeFilters={activeFilters}
                    feedFilterOptions={FEED_FILTER_OPTIONS}
                    onChange={onFeedFiltersChange}
                    className="min-w-24"
                />
                {/*
                    最右搜索框（老版 flex: 0.4）：与类型筛选按 1 : 0.4 分剩余空间。
                    窄窗口下搜索框下限收窄，让类型筛选保住一条可横向滚动的宽度，
                    搜索框仍然锁在第一行。日期范围已独立成左侧按钮。
                */}
                <div className="ml-2 min-w-28 flex-[0.4_0.4_0%] [&_[data-slot=input-group-addon]:empty]:hidden">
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
            </PageToolbarRow>
        </PageToolbar>
    );
});
