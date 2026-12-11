import { useEffect, useRef, useState } from 'react';

import { usePersistedTableColumnSizing } from '@/components/data-table/dataTablePersistence';
import { useConfigBoolPreference } from '@/lib/useConfigPreference';

import {
    defaultPlayerListSorting,
    PLAYER_LIST_COLUMN_IDS as COLUMN_IDS,
    readPersistedPlayerListState,
    sanitizePlayerListColumnOrder,
    sanitizePlayerListColumnVisibility,
    sanitizePlayerListSorting,
    writePersistedPlayerListState
} from './playerListState';

function isSameSorting(
    left: { id: string; desc: boolean }[],
    right: { id: string; desc: boolean }[]
) {
    return (
        left.length === right.length &&
        left.every(
            (entry, index) =>
                entry.id === right[index]?.id &&
                entry.desc === right[index]?.desc
        )
    );
}

export function usePlayerListTableState() {
    const [persistedState] = useState(() => readPersistedPlayerListState());
    const hasWrittenSortingRef = useRef(false);
    const hasWrittenTableStateRef = useRef(false);
    const [instanceUsersSortAlphabetical] = useConfigBoolPreference(
        'VRCX_instanceUsersSortAlphabetical',
        false
    );
    const appliedDefaultSortingRef = useRef(
        defaultPlayerListSorting(instanceUsersSortAlphabetical)
    );
    const previousAlphabeticalRef = useRef(instanceUsersSortAlphabetical);

    const [sorting, setSorting] = useState(() =>
        sanitizePlayerListSorting(
            persistedState.sorting,
            instanceUsersSortAlphabetical
        )
    );
    const [columnVisibility, setColumnVisibility] = useState(() =>
        sanitizePlayerListColumnVisibility(persistedState.columnVisibility)
    );
    const [columnOrder, setColumnOrder] = useState(() =>
        sanitizePlayerListColumnOrder(persistedState.columnOrder)
    );
    const [columnSizing, setColumnSizing] = usePersistedTableColumnSizing({
        columnIds: COLUMN_IDS,
        initialValue: persistedState.columnSizing,
        writePersistedState: writePersistedPlayerListState
    });
    const [columnOrderLocked, setColumnOrderLocked] = useState(
        () => persistedState.columnOrderLocked === true
    );

    useEffect(() => {
        if (!hasWrittenSortingRef.current) {
            hasWrittenSortingRef.current = true;
            return;
        }

        writePersistedPlayerListState({
            sorting: sanitizePlayerListSorting(sorting)
        });
    }, [sorting]);

    // 偏好切换时，只有用户仍停留在默认排序上才跟着换默认；手动排过序的保持不动。
    useEffect(() => {
        if (previousAlphabeticalRef.current === instanceUsersSortAlphabetical) {
            return;
        }
        previousAlphabeticalRef.current = instanceUsersSortAlphabetical;
        const previousDefault = appliedDefaultSortingRef.current;
        const nextDefault = defaultPlayerListSorting(
            instanceUsersSortAlphabetical
        );
        appliedDefaultSortingRef.current = nextDefault;
        setSorting((current) =>
            isSameSorting(current, previousDefault) ? nextDefault : current
        );
    }, [instanceUsersSortAlphabetical]);

    useEffect(() => {
        if (!hasWrittenTableStateRef.current) {
            hasWrittenTableStateRef.current = true;
            return;
        }

        writePersistedPlayerListState({
            columnOrder: sanitizePlayerListColumnOrder(columnOrder),
            columnOrderLocked,
            columnVisibility:
                sanitizePlayerListColumnVisibility(columnVisibility)
        });
    }, [columnOrder, columnOrderLocked, columnVisibility]);

    function resetLayout() {
        setColumnVisibility(sanitizePlayerListColumnVisibility({}));
        setColumnOrder([...COLUMN_IDS]);
        setColumnSizing({});
    }

    return {
        columnOrder,
        columnOrderLocked,
        columnSizing,
        columnVisibility,
        resetLayout,
        setColumnOrder,
        setColumnOrderLocked,
        setColumnSizing,
        setColumnVisibility,
        setSorting,
        sorting
    };
}
