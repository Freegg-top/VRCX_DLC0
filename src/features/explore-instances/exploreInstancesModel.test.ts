import { describe, expect, it } from 'vitest';

import {
    EXPLORE_SHELVES,
    buildFriendNamesByLocation,
    exploreInstanceFriendCount,
    getEventShelves,
    getInstanceShelves,
    groupExploreEventsByStart,
    hiddenUserIconCount,
    isEventShelf,
    isFollowedExploreEvent,
    isInstanceShelf,
    mergeExploreEvent,
    normalizeExploreInstance,
    visibleUserIcons
} from './exploreInstancesModel';

function instanceRow(overrides: Record<string, unknown> = {}) {
    return {
        id: 'wrld_a:1~region(use)',
        location: 'wrld_a:1~region(use)',
        world: { id: 'wrld_a', name: 'World A', thumbnailImageUrl: 'thumb-a' },
        n_users: 12,
        capacity: 20,
        ownerId: 'grp_owner',
        ownerName: 'Owner Group',
        ownerIconUrl: 'owner-icon',
        displayName: 'Movie night',
        categoryId: 'cat_1',
        vibeIds: ['vibe_1', 'vibe_missing'],
        dominantLanguage: 'en',
        userIcons: ['icon-1', 'icon-2'],
        friendOccupants: ['usr_friend'],
        ...overrides
    };
}

describe('explore shelves', () => {
    it('lists instance shelves before event shelves', () => {
        expect(EXPLORE_SHELVES.map((shelf) => shelf.kind)).toEqual([
            'instance',
            'instance',
            'event',
            'event'
        ]);
        expect(getInstanceShelves().map((shelf) => shelf.source)).toEqual([
            'discover',
            'active'
        ]);
        expect(getEventShelves().map((shelf) => shelf.scope)).toEqual([
            'live',
            'upcoming'
        ]);
        expect(isInstanceShelf(EXPLORE_SHELVES[0])).toBe(true);
        expect(isEventShelf(EXPLORE_SHELVES[2])).toBe(true);
    });

    it('gives every shelf a title and a subtitle key', () => {
        for (const shelf of EXPLORE_SHELVES) {
            expect(shelf.titleKey).toContain('view.explore_instances.shelf.');
            expect(shelf.subtitleKey).toContain(
                'view.explore_instances.shelf.'
            );
        }
    });
});

describe('normalizeExploreInstance', () => {
    it('maps the fields the instance card renders', () => {
        const instance = normalizeExploreInstance(instanceRow());

        expect(instance).toMatchObject({
            id: 'wrld_a:1~region(use)',
            location: 'wrld_a:1~region(use)',
            worldId: 'wrld_a',
            worldName: 'World A',
            worldThumbnailUrl: 'thumb-a',
            userCount: 12,
            capacity: 20,
            ownerId: 'grp_owner',
            ownerName: 'Owner Group',
            ownerIconUrl: 'owner-icon',
            displayName: 'Movie night',
            categoryId: 'cat_1',
            dominantLanguage: 'en'
        });
        expect(instance?.vibeIds).toEqual(['vibe_1', 'vibe_missing']);
        expect(instance?.userIcons).toEqual(['icon-1', 'icon-2']);
        expect(instance?.friendOccupants).toEqual(['usr_friend']);
    });

    it('falls back to the instance id and then to worldId + instanceId', () => {
        expect(
            normalizeExploreInstance({
                id: 'wrld_b:2~region(jp)',
                world: { id: 'wrld_b', name: 'World B' }
            })?.location
        ).toBe('wrld_b:2~region(jp)');
        expect(
            normalizeExploreInstance({
                world: { id: 'wrld_c', name: 'World C' },
                instanceId: '3'
            })?.location
        ).toBe('wrld_c:3');
    });

    it('drops rows without a usable instance location', () => {
        expect(
            normalizeExploreInstance({ world: { id: 'wrld_d' } })
        ).toBeNull();
        expect(normalizeExploreInstance({ id: '12345' })).toBeNull();
        expect(normalizeExploreInstance(null)).toBeNull();
        expect(normalizeExploreInstance('nope')).toBeNull();
    });

    it('prefers userCount over n_users and tolerates missing arrays', () => {
        const instance = normalizeExploreInstance(
            instanceRow({ userCount: 5, vibeIds: undefined, userIcons: 'x' })
        );

        expect(instance?.userCount).toBe(5);
        expect(instance?.vibeIds).toEqual([]);
        expect(instance?.userIcons).toEqual([]);
    });
});

describe('instance card counters', () => {
    it('takes the larger of roster friends and friend occupants', () => {
        const instance = normalizeExploreInstance(instanceRow())!;

        expect(exploreInstanceFriendCount(instance, [])).toBe(1);
        expect(exploreInstanceFriendCount(instance, ['a', 'b'])).toBe(2);
    });

    it('caps visible icons and counts the hidden remainder', () => {
        const icons = Array.from({ length: 10 }, (_, index) => `icon-${index}`);
        const instance = normalizeExploreInstance(
            instanceRow({ userIcons: icons, userCount: 12 })
        )!;

        expect(visibleUserIcons(instance)).toHaveLength(8);
        expect(hiddenUserIconCount(instance)).toBe(4);
    });

    it('never reports a negative hidden count', () => {
        const instance = normalizeExploreInstance(
            instanceRow({ userIcons: ['a', 'b'], userCount: 1 })
        )!;

        expect(hiddenUserIconCount(instance)).toBe(0);
    });
});

describe('buildFriendNamesByLocation', () => {
    it('groups names by real instance location only', () => {
        const map = buildFriendNamesByLocation(
            [
                { location: 'wrld_a:1', name: 'Alice' },
                { location: 'wrld_a:1', name: 'Bob' },
                { location: 'wrld_b:2', name: 'Carol' },
                { location: 'private', name: 'Dave' },
                { location: 'traveling', name: 'Erin' },
                { location: '', name: 'Frank' }
            ],
            (friend) => (friend as { location: string }).location,
            (friend) => (friend as { name: string }).name
        );

        expect([...map.keys()]).toEqual(['wrld_a:1', 'wrld_b:2']);
        expect(map.get('wrld_a:1')).toEqual(['Alice', 'Bob']);
        expect(map.get('wrld_b:2')).toEqual(['Carol']);
    });
});

describe('explore events', () => {
    it('groups by start time and sorts the groups ascending', () => {
        const groups = groupExploreEventsByStart([
            { id: 'e2', startsAt: '2026-01-02T10:00:00Z' },
            { id: 'e1', startsAt: '2026-01-01T10:00:00Z' },
            { id: 'e3', startsAt: '2026-01-01T10:00:00Z' },
            { id: 'e4' }
        ]);

        expect(groups.map((group) => group.key)).toEqual([
            '2026-01-01T10:00:00Z',
            '2026-01-02T10:00:00Z'
        ]);
        expect(groups[0].events.map((event) => event.id)).toEqual(['e1', 'e3']);
    });

    it('reads the follow state from userInterest', () => {
        expect(
            isFollowedExploreEvent({ userInterest: { isFollowing: true } })
        ).toBe(true);
        expect(
            isFollowedExploreEvent({ userInterest: { isFollowing: false } })
        ).toBe(false);
        expect(isFollowedExploreEvent({})).toBe(false);
    });

    it('merges a follow update back into the matching row only', () => {
        const items = [
            { id: 'e1', title: 'One', userInterest: { isFollowing: false } },
            { eventId: 'e2', title: 'Two' }
        ];

        const merged = mergeExploreEvent(
            items,
            { id: 'e1', userInterest: { isFollowing: true } },
            'e1'
        );

        expect(merged[0]).toMatchObject({
            title: 'One',
            userInterest: { isFollowing: true }
        });
        expect(merged[1]).toBe(items[1]);
    });
});
