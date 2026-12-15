import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    rawValues: new Map<string, string>(),
    getRawValue: vi.fn(),
    setMany: vi.fn()
}));

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getRawValue: mocks.getRawValue,
        setMany: mocks.setMany
    }
}));

import {
    DEFAULT_SIDEBAR_SORT_METHODS,
    LEGACY_SIDEBAR_SORT_METHODS_KEY,
    loadSidebarSortMethods,
    parseLegacySidebarSortMethods,
    resolveSidebarSortMethods,
    SIDEBAR_SORT_METHOD_KEYS
} from './sidebarSortMethodService';

describe('parseLegacySidebarSortMethods', () => {
    it('maps the legacy method names onto our keys', () => {
        expect(
            parseLegacySidebarSortMethods(
                '["Sort Private to Bottom","Sort by Time in Instance","Sort by Last Active"]'
            )
        ).toEqual([
            'Sort Private to Bottom',
            'Sort by Time in Instance',
            'Sort by Last Active'
        ]);
    });

    it('skips unknown entries and keeps the remaining order', () => {
        expect(
            parseLegacySidebarSortMethods(
                '["Sort by Last Seen","Sort by Friend Number","Sort by Status",""]'
            )
        ).toEqual(['Sort by Last Seen', 'Sort by Status']);
    });

    it('treats a missing key, invalid JSON and non-arrays as no legacy config', () => {
        expect(parseLegacySidebarSortMethods(null)).toBeNull();
        expect(parseLegacySidebarSortMethods('')).toBeNull();
        expect(parseLegacySidebarSortMethods('not json')).toBeNull();
        expect(parseLegacySidebarSortMethods('{"a":1}')).toBeNull();
    });

    it('keeps an explicitly empty legacy chain as an empty chain', () => {
        expect(parseLegacySidebarSortMethods('[]')).toEqual([]);
    });
});

describe('resolveSidebarSortMethods', () => {
    it('falls back to the legacy default chain when nothing is stored', () => {
        expect(resolveSidebarSortMethods([null, null, null], null)).toEqual({
            methods: DEFAULT_SIDEBAR_SORT_METHODS,
            legacySlotIndexes: []
        });
    });

    it('inherits the legacy chain for the slots that were never stored', () => {
        expect(
            resolveSidebarSortMethods(
                [null, null, null],
                '["Sort by Last Active","Sort by Time in Instance",""]'
            )
        ).toEqual({
            methods: ['Sort by Last Active', 'Sort by Time in Instance', ''],
            legacySlotIndexes: [0, 1, 2]
        });
    });

    it('never overwrites a stored slot, and fills only the missing ones', () => {
        expect(
            resolveSidebarSortMethods(
                ['Sort Alphabetically', null, 'None'],
                '["Sort by Status","Sort by Location","Sort by Last Seen"]'
            )
        ).toEqual({
            methods: ['Sort Alphabetically', 'Sort by Location', 'None'],
            legacySlotIndexes: [1]
        });
    });

    it('treats an empty stored slot as stored (the user cleared it)', () => {
        expect(
            resolveSidebarSortMethods(
                ['Sort by Status', '', null],
                '["Sort by Status","Sort by Location","Sort by Last Seen"]'
            )
        ).toEqual({
            methods: ['Sort by Status', '', 'Sort by Last Seen'],
            legacySlotIndexes: [2]
        });
    });

    it('normalizes an unrecognized stored value to no sorting', () => {
        expect(
            resolveSidebarSortMethods(['Sort by Time', null, null], null)
        ).toEqual({
            methods: ['', 'Sort by Time in Instance', 'Sort by Last Active'],
            legacySlotIndexes: []
        });
    });
});

describe('loadSidebarSortMethods', () => {
    beforeEach(() => {
        mocks.rawValues.clear();
        mocks.getRawValue
            .mockReset()
            .mockImplementation(async (key: string) =>
                mocks.rawValues.has(key) ? mocks.rawValues.get(key)! : null
            );
        mocks.setMany.mockReset().mockResolvedValue(undefined);
    });

    it('migrates the legacy chain once and persists the new keys', async () => {
        mocks.rawValues.set(
            LEGACY_SIDEBAR_SORT_METHODS_KEY,
            '["Sort by Last Seen","Sort by Location",""]'
        );

        await expect(loadSidebarSortMethods()).resolves.toEqual([
            'Sort by Last Seen',
            'Sort by Location',
            ''
        ]);
        expect(mocks.setMany).toHaveBeenCalledTimes(1);
        expect(mocks.setMany).toHaveBeenCalledWith([
            [SIDEBAR_SORT_METHOD_KEYS[0], 'Sort by Last Seen'],
            [SIDEBAR_SORT_METHOD_KEYS[1], 'Sort by Location'],
            [SIDEBAR_SORT_METHOD_KEYS[2], '']
        ]);
    });

    it('does not write anything when every slot is already stored', async () => {
        mocks.rawValues.set(
            LEGACY_SIDEBAR_SORT_METHODS_KEY,
            '["Sort by Status"]'
        );
        mocks.rawValues.set(SIDEBAR_SORT_METHOD_KEYS[0], 'Sort Alphabetically');
        mocks.rawValues.set(SIDEBAR_SORT_METHOD_KEYS[1], '');
        mocks.rawValues.set(SIDEBAR_SORT_METHOD_KEYS[2], 'None');

        await expect(loadSidebarSortMethods()).resolves.toEqual([
            'Sort Alphabetically',
            '',
            'None'
        ]);
        expect(mocks.setMany).not.toHaveBeenCalled();
    });

    it('still returns the resolved chain when persisting fails', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        mocks.rawValues.set(
            LEGACY_SIDEBAR_SORT_METHODS_KEY,
            '["Sort by Status","",""]'
        );
        mocks.setMany.mockRejectedValue(new Error('db locked'));

        await expect(loadSidebarSortMethods()).resolves.toEqual([
            'Sort by Status',
            '',
            ''
        ]);
        expect(warn).toHaveBeenCalled();
        warn.mockRestore();
    });
});
