// @vitest-environment jsdom

// 行右键「仅看此类型 / 排除此类型」的整组映射（useFeedPageController.rowFilterCommands）。
// 顶栏把四个共同好友类型合并成一个开关项，所以行右键必须整组生效 —— 这里用真实的
// useFeedFilters 走一遍 setFeedFilters，只把表格 / 查询相关的 hook 换成最小替身。

import type {
    ColumnSizingState,
    ExpandedState,
    PaginationState,
    SortingState
} from '@tanstack/react-table';
import { act, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import {
    FEED_FILTER_TYPES,
    FEED_MUTUAL_FILTER_TYPES
} from '@/repositories/feedRepository';

vi.mock('../components/FeedColumns', () => ({
    useFeedColumns: () => [
        { accessorKey: 'type', id: 'type' },
        { accessorKey: 'created_at', id: 'created_at' },
        { accessorKey: 'displayName', id: 'displayName' }
    ]
}));

vi.mock('../useFeedFriendActions', () => ({
    useFeedFriendActions: () => ({})
}));

vi.mock('../useFeedPreviousInstancesDialog', () => ({
    useFeedPreviousInstancesDialog: () => ({
        loadingKey: '',
        openPreviousInstancesForLocation: vi.fn()
    })
}));

vi.mock('../useFeedRows', () => ({
    useFeedRows: () => ({
        friendLogNamesById: {},
        hasMore: false,
        hasUnloadedLatest: false,
        isFavoritesLoaded: true,
        loadOlder: vi.fn(),
        loadStatus: 'ready',
        loadingOlder: false,
        newSinceLeftCount: 0,
        normalQueryKey: 'normal',
        reloadLatest: vi.fn(),
        searchMode: true,
        setViewingLatest: vi.fn(),
        rows: []
    })
}));

vi.mock('../useFeedTableMeta', () => ({
    useFeedTableMeta: () => ({ knownUsersById: {}, friendLogNamesById: {} })
}));

vi.mock('../useFeedTableState', () => ({
    useFeedTableState: () => {
        const [columnSizing, setColumnSizing] = useState<ColumnSizingState>({});
        const [expanded, setExpanded] = useState<ExpandedState>({});
        const [pagination, setPagination] = useState<PaginationState>({
            pageIndex: 0,
            pageSize: 20
        });
        const [sorting, setSorting] = useState<SortingState>([]);

        return {
            columnSizing,
            expanded,
            pageSizes: [20],
            pagination,
            preferencesReady: true,
            setColumnSizing,
            setExpanded,
            setPagination,
            setSorting,
            sorting
        };
    }
}));

import { useFeedFilters } from '../useFeedFilters';
import { useFeedPageController } from '../useFeedPageController';

const MUTUAL_TYPE_SET: ReadonlySet<string> = new Set(FEED_MUTUAL_FILTER_TYPES);
const NON_MUTUAL_TYPES = FEED_FILTER_TYPES.filter(
    (type) => !MUTUAL_TYPE_SET.has(type)
);

function useRowFilterCommands() {
    const filters = useFeedFilters();
    const controller = useFeedPageController({
        routeScopedUserIds: [],
        setRouteScopedUserIds: vi.fn(),
        filters
    });
    return { filters, commands: controller.rowFilterCommands };
}

describe('feed row type filter commands', () => {
    it.each([...FEED_MUTUAL_FILTER_TYPES])(
        'turns on the whole mutual group for onlyType(%s)',
        (type) => {
            const { result } = renderHook(() => useRowFilterCommands());

            act(() => {
                result.current.commands.onlyType?.(type);
            });

            expect(result.current.filters.activeFilters).toEqual([
                ...FEED_MUTUAL_FILTER_TYPES
            ]);
        }
    );

    it('keeps onlyType single for the other types', () => {
        const { result } = renderHook(() => useRowFilterCommands());

        act(() => {
            result.current.commands.onlyType?.('GPS');
        });

        expect(result.current.filters.activeFilters).toEqual(['GPS']);
    });

    it('ignores onlyType for unknown types', () => {
        const { result } = renderHook(() => useRowFilterCommands());

        act(() => {
            result.current.commands.onlyType?.('SomethingNew');
        });

        expect(result.current.filters.activeFilters).toEqual([]);
    });

    it('removes the whole mutual group for excludeType', () => {
        const { result } = renderHook(() => useRowFilterCommands());
        act(() => {
            result.current.filters.setFeedFilters([
                'GPS',
                'MutualFriend',
                'MutualFriendshipEnd'
            ]);
        });

        act(() => {
            result.current.commands.excludeType?.('MutualFriendshipStart');
        });

        expect(result.current.filters.activeFilters).toEqual(['GPS']);
    });

    it('removes the mutual group from an unfiltered feed', () => {
        const { result } = renderHook(() => useRowFilterCommands());

        act(() => {
            result.current.commands.excludeType?.('MutualOptOut');
        });

        expect(result.current.filters.activeFilters).toEqual(NON_MUTUAL_TYPES);
    });

    it('keeps excludeType single for the other types', () => {
        const { result } = renderHook(() => useRowFilterCommands());
        act(() => {
            result.current.filters.setFeedFilters(['GPS', 'Online']);
        });

        act(() => {
            result.current.commands.excludeType?.('GPS');
        });

        expect(result.current.filters.activeFilters).toEqual(['Online']);
    });

    it('blocks excluding a group that would leave nothing to show', () => {
        const { result } = renderHook(() => useRowFilterCommands());
        act(() => {
            result.current.filters.setFeedFilters(['MutualFriend']);
        });

        // 整组去掉后没有剩余类型 → 不给排除入口（否则会变成「全部」）。
        expect(
            result.current.commands.canExcludeType?.('MutualFriendshipEnd')
        ).toBe(false);

        act(() => {
            result.current.filters.setFeedFilters(['GPS', 'MutualFriend']);
        });
        expect(
            result.current.commands.canExcludeType?.('MutualFriendshipEnd')
        ).toBe(true);
        // 排除 GPS 后还剩共同好友整组。
        expect(result.current.commands.canExcludeType?.('GPS')).toBe(true);
    });
});
