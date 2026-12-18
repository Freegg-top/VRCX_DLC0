// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { publishPreferenceChanged } from '@/shared/events/preferenceEvents';

import {
    PLAYER_LIST_STORAGE_KEY,
    readPersistedPlayerListState
} from './playerListState';
import { usePlayerListTableState } from './usePlayerListTableState';

beforeEach(() => {
    localStorage.clear();
});

afterEach(() => {
    cleanup();
});

describe('usePlayerListTableState', () => {
    it('defaults to the icon column sorting and ignores the alphabetical preference', () => {
        const { result } = renderHook(() => usePlayerListTableState());
        expect(result.current.sorting).toEqual([{ id: 'icon', desc: true }]);

        // 老版 PlayerList 不看「实例用户按字母排序」开关：切开关不影响房内玩家列表排序
        act(() => {
            publishPreferenceChanged(
                'VRCX_instanceUsersSortAlphabetical',
                true
            );
        });
        expect(result.current.sorting).toEqual([{ id: 'icon', desc: true }]);
    });

    it('persists the icon column sorting', () => {
        const { result } = renderHook(() => usePlayerListTableState());

        act(() => {
            result.current.setSorting([{ id: 'icon', desc: false }]);
        });

        expect(result.current.sorting).toEqual([{ id: 'icon', desc: false }]);
        expect(readPersistedPlayerListState().sorting).toEqual([
            { id: 'icon', desc: false }
        ]);
    });

    it('restores a saved sorting instead of forcing the icon column', () => {
        localStorage.setItem(
            PLAYER_LIST_STORAGE_KEY,
            JSON.stringify({ sorting: [{ id: 'displayName', desc: false }] })
        );

        const { result } = renderHook(() => usePlayerListTableState());

        expect(result.current.sorting).toEqual([
            { id: 'displayName', desc: false }
        ]);
    });
});
