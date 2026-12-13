import { CheckCheckIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { PageToolbar, PageToolbarRow } from '@/components/layout/PageScaffold';
import {
    ToolbarActions,
    ToolbarRefreshButton,
    ToolbarSearch,
    ToolbarTabs,
    ToolbarViews,
    type ToolbarSegmentOption
} from '@/components/layout/ToolbarControls';
import { useVrcNotificationStore } from '@/state/vrcNotificationStore';
import { Button } from '@/ui/shadcn/button';
import { Spinner } from '@/ui/shadcn/spinner';

import type { NotificationLoadStatus } from '../notificationPageTypes';
import type { NotificationQuickFilter } from '../useNotificationFilters';
import type { NotificationQuickFilterCounts } from '../useNotificationRows';
import { NotificationTypeFilterDropdown } from './NotificationViewParts';

const QUICK_FILTERS: { value: NotificationQuickFilter; labelKey: string }[] = [
    { value: 'all', labelKey: 'view.notification.feed.all' },
    {
        value: 'action',
        labelKey: 'side_panel.notification_center.group_action'
    },
    { value: 'unread', labelKey: 'view.notification.feed.unread' }
];

type NotificationPageToolbarProps = {
    activeTypes: string[];
    quickFilterCounts: NotificationQuickFilterCounts;
    loadStatus: NotificationLoadStatus;
    notificationTypeLabel: (type: string) => string;
    onActiveTypesChange: (types: string[]) => void;
    onClearFilters: () => void;
    onMarkAllSeen: () => void;
    onRefresh: () => void;
    onSearchQueryChange: (value: string) => void;
    quickFilter: NotificationQuickFilter;
    searchQuery: string;
    canMarkAllSeen: boolean;
    isMarkingAllSeen: boolean;
};

export function NotificationPageToolbar({
    activeTypes,
    quickFilterCounts,
    searchQuery,
    notificationTypeLabel,
    loadStatus,
    quickFilter,
    canMarkAllSeen,
    isMarkingAllSeen,
    onActiveTypesChange,
    onSearchQueryChange,
    onMarkAllSeen,
    onRefresh,
    onClearFilters
}: NotificationPageToolbarProps) {
    const { t } = useTranslation();
    const quickFilterOptions: ToolbarSegmentOption<NotificationQuickFilter>[] =
        QUICK_FILTERS.map((entry) => ({
            value: entry.value,
            label: t(entry.labelKey),
            count:
                entry.value === 'all'
                    ? undefined
                    : quickFilterCounts[entry.value]
        }));
    const hasActiveFilters =
        activeTypes.length > 0 ||
        quickFilter !== 'all' ||
        Boolean(searchQuery.trim());
    // 聚焦 / 单账号态只标当前账号：按钮文字写明范围，避免用户以为跨账号清完了。
    const isSingleAccountScope = useVrcNotificationStore(
        (state) => state.viewScope.kind === 'owner'
    );
    const markAllSeenLabel = isMarkingAllSeen
        ? t('side_panel.notification_center.marking_all_read')
        : isSingleAccountScope
          ? t('side_panel.notification_center.mark_all_read_account')
          : t('side_panel.notification_center.mark_all_read');

    return (
        <PageToolbar>
            <PageToolbarRow>
                <ToolbarViews>
                    <ToolbarTabs options={quickFilterOptions} />
                    <NotificationTypeFilterDropdown
                        value={activeTypes}
                        onChange={onActiveTypesChange}
                        getTypeLabel={notificationTypeLabel}
                    />
                    {hasActiveFilters ? (
                        <Button
                            type="button"
                            variant="ghost"
                            onClick={onClearFilters}
                        >
                            {t('common.actions.clear')}
                        </Button>
                    ) : null}
                </ToolbarViews>

                <ToolbarSearch
                    value={searchQuery}
                    onValueChange={onSearchQueryChange}
                />

                <ToolbarActions>
                    <ToolbarRefreshButton
                        onRefresh={onRefresh}
                        loading={loadStatus === 'running'}
                        label={t('view.notification.refresh_tooltip')}
                    />
                    {/* 「全部已读」带文字：只有图标时用户找不到入口 */}
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        data-notification-mark-all-read=""
                        disabled={!canMarkAllSeen}
                        onClick={onMarkAllSeen}
                    >
                        {isMarkingAllSeen ? (
                            <Spinner className="size-3.5" />
                        ) : (
                            <CheckCheckIcon className="size-3.5" />
                        )}
                        {markAllSeenLabel}
                    </Button>
                </ToolbarActions>
            </PageToolbarRow>
        </PageToolbar>
    );
}
