import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { rowLocation } from '@/components/dialogs/previous-instances-table/previousInstancesRows';
import gameLogRepository from '@/repositories/gameLogRepository';
import { toast } from '@/services/toastService';
import { useModalStore } from '@/state/modalStore';
import { useOwnerDataScopeKey } from '@/state/ownerDataScope';

import type { InstanceHistoryEntryRow } from './instance-activity/instanceActivityTypes';
import {
    buildLocalDayInstanceHistoryDateRange,
    isEmptyInstanceHistoryDateRange,
    type InstanceHistoryDateRangeState
} from './instanceHistoryDateRange';
import {
    buildAvailableInstanceHistoryDays,
    sanitizeInstanceHistoryMode,
    selectDefaultInstanceHistoryDay
} from './instanceHistoryDayMode';
import { queryInstanceHistoryRows } from './instanceHistoryScopedQueries';

export function useInstanceHistoryRowsController({
    activeUserId,
    availableActivityDates,
    dateRangeState,
    endpoint,
    isSelfScope,
    mode,
    reloadDayData,
    reloadToken,
    selectedDay
}: {
    activeUserId: string;
    availableActivityDates: string[];
    dateRangeState: InstanceHistoryDateRangeState;
    endpoint: string;
    isSelfScope: boolean;
    mode: ReturnType<typeof sanitizeInstanceHistoryMode>;
    reloadDayData: () => void;
    reloadToken: number;
    selectedDay: string;
}) {
    const { t } = useTranslation();
    const confirm = useModalStore((state) => state.confirm);
    const [rows, setRows] = useState<InstanceHistoryEntryRow[]>([]);
    const [rowsQueryKey, setRowsQueryKey] = useState('');
    const [status, setStatus] = useState('idle');
    const [error, setError] = useState('');
    const [detailRow, setDetailRow] = useState<InstanceHistoryEntryRow | null>(
        null
    );
    const isDayMode = mode === 'day';
    // 数据范围（聚焦 / 聚合）由仓储层决定：范围切换必须重新查询，
    // 所以把它并进查询键（同时也是「丢弃过期结果」的判据）。
    const ownerScopeKey = useOwnerDataScopeKey();
    const historyScopeKey = `${endpoint}\u0000${activeUserId}\u0000${mode}\u0000${reloadToken}\u0000${ownerScopeKey}`;
    const fallbackAvailableDays = useMemo(
        () =>
            buildAvailableInstanceHistoryDays(
                rowsQueryKey.startsWith(`${historyScopeKey}\u0000`) ? rows : []
            ),
        [historyScopeKey, rows, rowsQueryKey]
    );
    const availableDays = availableActivityDates.length
        ? availableActivityDates
        : fallbackAvailableDays;
    const resolvedSelectedDay = selectDefaultInstanceHistoryDay(
        selectedDay,
        availableDays
    );
    const historyQueryDateRange = useMemo(
        () =>
            isDayMode
                ? buildLocalDayInstanceHistoryDateRange(resolvedSelectedDay)
                : dateRangeState.range,
        [dateRangeState.range, isDayMode, resolvedSelectedDay]
    );
    const isSearchDateRangeEmpty = isEmptyInstanceHistoryDateRange(
        dateRangeState.range
    );
    const isHistoryQueryDateRangeEmpty = isEmptyInstanceHistoryDateRange(
        historyQueryDateRange
    );
    const historyDateFrom = historyQueryDateRange.from?.toISOString() || '';
    const historyDateTo = historyQueryDateRange.to?.toISOString() || '';
    const historyQueryKey = `${historyScopeKey}\u0000${dateRangeState.source}\u0000${historyDateFrom}\u0000${historyDateTo}`;
    const isDateRangeNormalizationPending =
        !isDayMode &&
        ((dateRangeState.source === 'none' && isSearchDateRangeEmpty) ||
            (isSelfScope && dateRangeState.source === 'unbounded'));
    const historyQueryReady =
        Boolean(activeUserId) &&
        !isDateRangeNormalizationPending &&
        !(isDayMode && isHistoryQueryDateRangeEmpty);

    useEffect(() => {
        if (!activeUserId || !historyQueryReady) {
            setRows([]);
            setRowsQueryKey('');
            setStatus('idle');
            setError('');
            setDetailRow(null);
            return;
        }

        let active = true;
        setRows([]);
        setRowsQueryKey(historyQueryKey);
        setStatus('running');
        setError('');
        setDetailRow(null);

        queryInstanceHistoryRows({
            userId: activeUserId,
            dateFrom: historyDateFrom,
            dateTo: historyDateTo
        })
            .then((nextRows) => {
                if (!active) {
                    return;
                }
                setRows(nextRows);
                setStatus('ready');
            })
            .catch((loadError: unknown) => {
                if (!active) {
                    return;
                }
                setRows([]);
                setStatus('error');
                setError(
                    loadError instanceof Error
                        ? loadError.message
                        : t(
                              'view.instance_history.toast.failed_to_load_instance_history'
                          )
                );
            });

        return () => {
            active = false;
        };
    }, [
        activeUserId,
        historyDateFrom,
        historyDateTo,
        historyQueryKey,
        historyQueryReady,
        t
    ]);

    async function deleteRow(row: InstanceHistoryEntryRow) {
        const location = rowLocation(row);
        if (!location || !activeUserId) {
            return;
        }
        const result = await confirm({
            title: t(
                'dialog.previous_instances_table.modal.delete_instance_record'
            ),
            description: location,
            destructive: true,
            confirmText: t('common.actions.delete'),
            cancelText: t('common.actions.cancel')
        });
        if (!result.ok) {
            return;
        }
        if (!Array.isArray(row.events) || row.events.length === 0) {
            toast.add({
                type: 'error',
                title: t(
                    'dialog.previous_instances.error.this_user_instance_row_cannot_be_deleted_without_event_ids'
                )
            });
            return;
        }
        try {
            await gameLogRepository.deleteGameLogInstance({
                location,
                events: row.events
            });
            setRows((currentRows) =>
                currentRows.filter((item) => item !== row)
            );
            setDetailRow((current) => (current === row ? null : current));
            if (isDayMode) {
                reloadDayData();
            }
            toast.add({
                type: 'success',
                title: t(
                    'dialog.previous_instances.success.instance_record_deleted'
                )
            });
        } catch (deleteError) {
            toast.add({
                type: 'error',
                title:
                    deleteError instanceof Error
                        ? deleteError.message
                        : t(
                              'dialog.previous_instances_table.toast.failed_to_delete_instance_record'
                          )
            });
        }
    }

    const queryMatchesRows = rowsQueryKey === historyQueryKey;
    return {
        availableDays,
        deleteRow,
        detailRow: queryMatchesRows ? detailRow : null,
        error: queryMatchesRows ? error : '',
        resolvedSelectedDay,
        rows: queryMatchesRows ? rows : [],
        setDetailRow,
        status: !historyQueryReady
            ? 'idle'
            : queryMatchesRows
              ? status
              : 'running'
    };
}
