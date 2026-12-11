// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { onPreferenceChanged } from '@/shared/events/preferenceEvents';

const configMocks = vi.hoisted(() => ({
    setString: vi.fn((_key: string, _value: string) => Promise.resolve(null))
}));

vi.mock('@/repositories/configRepository', () => ({
    default: {
        setString: configMocks.setString,
        setBool: vi.fn(() => Promise.resolve(null))
    }
}));

import type { SidePanelPreferences } from './side-panel/sidePanelTypes';
import { useSidePanelSettingsState } from './useSidePanelSettingsState';

const BASE_PREFS: SidePanelPreferences = {
    sidebarGroupByInstance: true,
    isHideFriendsInSameInstance: true,
    isSameInstanceAboveFavorites: false,
    isSidebarDivideByFriendGroup: false,
    sidebarCompactRows: false,
    sidebarSortMethod1: 'Sort by Status',
    sidebarSortMethod2: 'Sort Alphabetically',
    sidebarSortMethod3: '',
    sidebarFavoriteGroups: [],
    sidebarFavoriteGroupOrder: []
};

function renderSettingsState(initialPrefs: SidePanelPreferences = BASE_PREFS) {
    return renderHook(() => {
        const [prefs, setPrefs] = useState(initialPrefs);
        const state = useSidePanelSettingsState({
            allFavoriteGroupKeys: [],
            orderedFavoriteGroupItems: [],
            prefs,
            resolvedSidebarFavoriteGroups: [],
            setPrefs
        });
        return { prefs, ...state };
    });
}

function writtenSortKeys() {
    return configMocks.setString.mock.calls.map(([key, value]) => [key, value]);
}

describe('useSidePanelSettingsState sort preferences', () => {
    afterEach(() => {
        cleanup();
        configMocks.setString.mockClear();
    });

    it('persists the selected sort method and broadcasts the change', async () => {
        const events: Array<[string, unknown]> = [];
        const unsubscribe = onPreferenceChanged(
            ['sidebarSortMethod1', 'sidebarSortMethod2', 'sidebarSortMethod3'],
            (value, detail) => events.push([detail.key ?? '', value])
        );
        const { result } = renderSettingsState();

        act(() => {
            result.current.updateStringPreference(
                'sidebarSortMethod1',
                'Sort by Last Active'
            );
        });
        await Promise.resolve();
        await Promise.resolve();

        expect(result.current.prefs.sidebarSortMethod1).toBe(
            'Sort by Last Active'
        );
        expect(writtenSortKeys()).toEqual([
            ['sidebarSortMethod1', 'Sort by Last Active']
        ]);
        expect(events).toEqual([['sidebarSortMethod1', 'Sort by Last Active']]);
        unsubscribe();
    });

    it('clears a secondary method that duplicates the primary one', () => {
        const { result } = renderSettingsState();

        act(() => {
            result.current.updateStringPreference(
                'sidebarSortMethod2',
                'Sort by Status'
            );
        });

        expect(result.current.prefs.sidebarSortMethod2).toBe('');
        expect(writtenSortKeys()).toEqual([['sidebarSortMethod2', '']]);
    });

    it('cascades: clearing the primary method clears the secondary and tertiary', () => {
        const { result } = renderSettingsState({
            ...BASE_PREFS,
            sidebarSortMethod1: 'Sort by Status',
            sidebarSortMethod2: 'Sort Alphabetically',
            sidebarSortMethod3: 'Sort by Location'
        });

        act(() => {
            result.current.updateStringPreference('sidebarSortMethod1', '');
        });

        expect(result.current.prefs.sidebarSortMethod1).toBe('');
        expect(result.current.prefs.sidebarSortMethod2).toBe('');
        expect(result.current.prefs.sidebarSortMethod3).toBe('');
        expect(writtenSortKeys()).toEqual([
            ['sidebarSortMethod1', ''],
            ['sidebarSortMethod2', ''],
            ['sidebarSortMethod3', '']
        ]);
    });

    it('cascades: clearing the secondary method clears the tertiary', () => {
        const { result } = renderSettingsState({
            ...BASE_PREFS,
            sidebarSortMethod1: 'Sort by Status',
            sidebarSortMethod2: 'Sort Alphabetically',
            sidebarSortMethod3: 'Sort by Location'
        });

        act(() => {
            result.current.updateStringPreference('sidebarSortMethod2', '');
        });

        expect(result.current.prefs.sidebarSortMethod2).toBe('');
        expect(result.current.prefs.sidebarSortMethod3).toBe('');
        expect(writtenSortKeys()).toEqual([
            ['sidebarSortMethod2', ''],
            ['sidebarSortMethod3', '']
        ]);
    });
});
