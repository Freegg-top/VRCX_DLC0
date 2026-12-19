// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { FavoriteItem } from './favoritesTypes';
import { useFavoritesSelectionState } from './useFavoritesSelectionState';

function worldItem(id: string): FavoriteItem {
    return {
        key: `remote:worlds:${id}`,
        id,
        kind: 'world',
        source: 'remote',
        groupKey: 'remote:worlds',
        groupLabel: 'Worlds',
        title: `World ${id}`
    };
}

const items = [worldItem('wrld_a'), worldItem('wrld_b'), worldItem('wrld_c')];
const REMOTE_GROUP_TOKEN = 'world:remote:remote:worlds:usr_self:';
const LOCAL_GROUP_TOKEN = 'world:local:local:7:usr_self:';

function renderSelection(
    initialToken = REMOTE_GROUP_TOKEN,
    contentItems = items
) {
    return renderHook(
        ({ resetToken, items: currentItems }) =>
            useFavoritesSelectionState({
                contentItems: currentItems,
                kind: 'world',
                resetToken
            }),
        {
            initialProps: { resetToken: initialToken, items: contentItems }
        }
    );
}

function selectedIds(result: {
    current: { selectedContentItems: FavoriteItem[] };
}) {
    return result.current.selectedContentItems.map((item) => item.id);
}

describe('favorites selection bulk mode', () => {
    it('enters and exits bulk mode, clearing the selection on exit', () => {
        const { result } = renderSelection();

        expect(result.current.bulkModeActive).toBe(false);
        act(() => result.current.enterBulkMode());
        act(() => result.current.selectItem(items[0].key, true));
        act(() => result.current.selectItem(items[1].key, true));

        expect(result.current.bulkModeActive).toBe(true);
        expect(selectedIds(result)).toEqual(['wrld_a', 'wrld_b']);

        act(() => result.current.exitBulkMode());

        expect(result.current.bulkModeActive).toBe(false);
        expect(result.current.selectedKeys).toEqual([]);
    });

    it('selects all visible items and toggles them off again', () => {
        const { result } = renderSelection();
        act(() => result.current.enterBulkMode());

        act(() => result.current.toggleSelectAll());
        expect(result.current.isAllSelected).toBe(true);
        expect(selectedIds(result)).toEqual(['wrld_a', 'wrld_b', 'wrld_c']);

        act(() => result.current.toggleSelectAll());
        expect(result.current.hasSelection).toBe(false);
    });

    it('selects a range with shift-click', () => {
        const { result } = renderSelection();
        act(() => result.current.enterBulkMode());

        act(() => result.current.selectItem(items[0].key, true));
        act(() =>
            result.current.selectItem(items[2].key, true, { shift: true })
        );

        expect(selectedIds(result)).toEqual(['wrld_a', 'wrld_b', 'wrld_c']);
    });

    it('clears the selection and leaves bulk mode when the group changes', () => {
        const { result, rerender } = renderSelection();
        act(() => result.current.enterBulkMode());
        act(() => result.current.selectItem(items[0].key, true));
        expect(result.current.bulkModeActive).toBe(true);

        rerender({ resetToken: LOCAL_GROUP_TOKEN, items });

        expect(result.current.bulkModeActive).toBe(false);
        expect(result.current.selectedKeys).toEqual([]);
    });

    it('clears the selection and leaves bulk mode when the account changes', () => {
        const { result, rerender } = renderSelection();
        act(() => result.current.enterBulkMode());
        act(() => result.current.selectItem(items[0].key, true));

        rerender({
            resetToken: 'world:remote:remote:worlds:usr_other:',
            items
        });

        expect(result.current.bulkModeActive).toBe(false);
        expect(result.current.selectedKeys).toEqual([]);
    });
});
