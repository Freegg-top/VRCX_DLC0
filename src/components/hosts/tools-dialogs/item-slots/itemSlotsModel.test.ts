import { describe, expect, it } from 'vitest';

import {
    GROUP_COUNT,
    MAX_SLOTS_PER_GROUP,
    applyItemSlotsDrop,
    canPlaceItem,
    createDefaultGroups,
    hasOverLimitGroup,
    itemSlotsGroupKey,
    parseItemSlotsGroup,
    removeItemAt,
    renameGroupAt,
    serializeItemSlotsGroup,
    splitPaletteSections,
    type ItemSlotsEntry,
    type ItemSlotsGroup
} from './itemSlotsModel';

function groups(...ids: string[][]): ItemSlotsGroup[] {
    return ids.map((groupIds, index) => ({
        name: `Custom ${index + 1}`,
        ids: groupIds
    }));
}

function entry(id: string, isUgc: boolean): ItemSlotsEntry {
    return { id, name: id, imageUrl: '', isUgc };
}

describe('item slots registry model', () => {
    it('creates three default groups', () => {
        expect(createDefaultGroups()).toEqual([
            { name: 'Custom 1', ids: [] },
            { name: 'Custom 2', ids: [] },
            { name: 'Custom 3', ids: [] }
        ]);
        expect(createDefaultGroups()).toHaveLength(GROUP_COUNT);
    });

    it('builds the per-account registry keys', () => {
        expect(itemSlotsGroupKey('usr_self', 'emoji', 0)).toBe(
            'usr_self_UI.Emojis.CustomGroup0'
        );
        expect(itemSlotsGroupKey('usr_self', 'sticker', 2)).toBe(
            'usr_self_UI.Stickers.CustomGroup2'
        );
    });

    it('parses stored groups and strips trailing NULs', () => {
        expect(
            parseItemSlotsGroup(
                '{"name":"Favs","ids":["a","b"]}\u0000\u0000',
                0
            )
        ).toEqual({ name: 'Favs', ids: ['a', 'b'] });
    });

    it('deduplicates ids and falls back for missing names', () => {
        expect(parseItemSlotsGroup('{"ids":["a","a","b"]}', 1)).toEqual({
            name: 'Custom 2',
            ids: ['a', 'b']
        });
    });

    it('falls back to an empty group for empty or broken values', () => {
        expect(parseItemSlotsGroup(null, 0)).toEqual({
            name: 'Custom 1',
            ids: []
        });
        expect(parseItemSlotsGroup('', 2)).toEqual({
            name: 'Custom 3',
            ids: []
        });
        expect(parseItemSlotsGroup('not json', 2)).toEqual({
            name: 'Custom 3',
            ids: []
        });
        expect(parseItemSlotsGroup('{"ids":"nope"}', 0)).toEqual({
            name: 'Custom 1',
            ids: []
        });
    });

    it('serializes with a trimmed name and a default fallback', () => {
        expect(
            serializeItemSlotsGroup({ name: '  Favs  ', ids: ['a'] }, 0)
        ).toBe('{"name":"Favs","ids":["a"]}');
        expect(serializeItemSlotsGroup({ name: '   ', ids: [] }, 1)).toBe(
            '{"name":"Custom 2","ids":[]}'
        );
    });
});

describe('item slots placement rules', () => {
    it('rejects duplicates and respects the limit for center drops', () => {
        const current = groups(['a', 'b'], []);
        expect(canPlaceItem(current, 0, 'a')).toBe(false);
        expect(canPlaceItem(current, 0, 'a', 1)).toBe(false);
        expect(canPlaceItem(current, 0, 'c')).toBe(true);
        expect(canPlaceItem(current, 1, 'c')).toBe(true);
    });

    it('allows replacing an occupied slot even when the group is full', () => {
        const full = groups(
            Array.from({ length: MAX_SLOTS_PER_GROUP }, (_, i) => `id${i}`)
        );
        expect(canPlaceItem(full, 0, 'new')).toBe(false);
        expect(canPlaceItem(full, 0, 'new', 3)).toBe(true);
    });

    it('flags groups over the limit', () => {
        expect(hasOverLimitGroup(groups(['a'], []))).toBe(false);
        expect(
            hasOverLimitGroup(
                groups(
                    Array.from(
                        { length: MAX_SLOTS_PER_GROUP + 1 },
                        (_, i) => `id${i}`
                    )
                )
            )
        ).toBe(true);
    });

    it('removes and renames without mutating the input', () => {
        const current = groups(['a', 'b'], ['c']);
        expect(removeItemAt(current, 0, 1)).toEqual([
            { name: 'Custom 1', ids: ['a'] },
            { name: 'Custom 2', ids: ['c'] }
        ]);
        expect(renameGroupAt(current, 1, 'Renamed')[1].name).toBe('Renamed');
        expect(current).toEqual(groups(['a', 'b'], ['c']));
    });
});

describe('item slots drop rules', () => {
    it('rejects a drop without a source', () => {
        expect(applyItemSlotsDrop(groups([], []), null, { group: 0 })).toBe(
            null
        );
    });

    it('appends a palette item dropped on the group center', () => {
        expect(
            applyItemSlotsDrop(
                groups(['a'], []),
                { type: 'palette', itemId: 'b' },
                { group: 0 }
            )
        ).toEqual([
            { name: 'Custom 1', ids: ['a', 'b'] },
            { name: 'Custom 2', ids: [] }
        ]);
    });

    it('replaces the slot under a palette drop', () => {
        expect(
            applyItemSlotsDrop(
                groups(['a', 'b'], []),
                { type: 'palette', itemId: 'c' },
                { group: 0, index: 1 }
            )?.[0].ids
        ).toEqual(['a', 'c']);
    });

    it('rejects a palette item already in the group or over the limit', () => {
        expect(
            applyItemSlotsDrop(
                groups(['a'], []),
                { type: 'palette', itemId: 'a' },
                { group: 0 }
            )
        ).toBe(null);
        const full = groups(
            Array.from({ length: MAX_SLOTS_PER_GROUP }, (_, i) => `id${i}`)
        );
        expect(
            applyItemSlotsDrop(
                full,
                { type: 'palette', itemId: 'new' },
                { group: 0 }
            )
        ).toBe(null);
    });

    it('rejects a palette item dropped outside every target', () => {
        expect(
            applyItemSlotsDrop(
                groups(['a'], []),
                { type: 'palette', itemId: 'b' },
                null
            )
        ).toBe(null);
    });

    it('removes a slot item dropped outside every target', () => {
        expect(
            applyItemSlotsDrop(
                groups(['a', 'b'], []),
                { type: 'slot', group: 0, index: 0 },
                null
            )?.[0].ids
        ).toEqual(['b']);
    });

    it('reorders inside the same group and rejects a no-op', () => {
        const current = groups(['a', 'b', 'c'], []);
        expect(
            applyItemSlotsDrop(
                current,
                { type: 'slot', group: 0, index: 0 },
                { group: 0, index: 2 }
            )?.[0].ids
        ).toEqual(['b', 'c', 'a']);
        expect(
            applyItemSlotsDrop(
                current,
                { type: 'slot', group: 0, index: 1 },
                { group: 0, index: 1 }
            )
        ).toBe(null);
    });

    it('moves a slot item to the end when dropped on its own group center', () => {
        expect(
            applyItemSlotsDrop(
                groups(['a', 'b', 'c'], []),
                { type: 'slot', group: 0, index: 0 },
                { group: 0 }
            )?.[0].ids
        ).toEqual(['b', 'c', 'a']);
    });

    it('moves a slot item across groups and rejects a full target', () => {
        expect(
            applyItemSlotsDrop(
                groups(['a', 'b'], ['c']),
                { type: 'slot', group: 0, index: 1 },
                { group: 1 }
            )
        ).toEqual([
            { name: 'Custom 1', ids: ['a'] },
            { name: 'Custom 2', ids: ['c', 'b'] }
        ]);

        const full = groups(
            ['a'],
            Array.from({ length: MAX_SLOTS_PER_GROUP }, (_, i) => `id${i}`)
        );
        expect(
            applyItemSlotsDrop(
                full,
                { type: 'slot', group: 0, index: 0 },
                { group: 1 }
            )
        ).toBe(null);
    });
});

describe('item slots palette sections', () => {
    it('splits UGC and VRChat items and drops empty sections', () => {
        expect(
            splitPaletteSections([
                entry('a', true),
                entry('b', false),
                entry('c', true)
            ])
        ).toEqual([
            { key: 'ugc', items: [entry('a', true), entry('c', true)] },
            { key: 'vrc', items: [entry('b', false)] }
        ]);
        expect(splitPaletteSections([entry('a', true)])).toEqual([
            { key: 'ugc', items: [entry('a', true)] }
        ]);
        expect(splitPaletteSections([])).toEqual([]);
    });
});
