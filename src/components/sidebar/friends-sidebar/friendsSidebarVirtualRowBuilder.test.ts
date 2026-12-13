import { describe, expect, it } from 'vitest';

import { buildFriendsSidebarVirtualRows } from './friendsSidebarVirtualRowBuilder';

const t = (key: string) => key;

describe('friendsSidebarVirtualRowBuilder', () => {
    it('builds loading skeleton rows before the footer', () => {
        const rows = buildFriendsSidebarVirtualRows({
            activeRows: [],
            currentUser: null,
            currentUserId: 'usr_me',
            favoriteGroupSections: [],
            favoriteRows: [],
            loadStatus: 'running',
            offlineRows: [],
            onlineRows: [],
            openGroups: {},
            prefs: {},
            rowsLength: 0,
            sameInstanceGroups: [],
            t
        });

        expect(rows.map((row) => row.type)).toEqual([
            'skeleton',
            'skeleton',
            'skeleton',
            'skeleton',
            'skeleton',
            'skeleton',
            'footer'
        ]);
    });

    it('orders same-instance and favorite sections from preferences and marks current user rows', () => {
        const rows = buildFriendsSidebarVirtualRows({
            activeRows: [{ id: 'usr_active' }],
            currentUser: {
                id: 'usr_me',
                displayName: 'Me',
                location: 'wrld_live:1',
                status: 'join me'
            },
            currentUserId: 'usr_me',
            favoriteGroupSections: [
                {
                    key: 'remote:favorites',
                    label: 'Favorites',
                    rows: [{ id: 'usr_favorite' }]
                }
            ],
            favoriteRows: [{ id: 'usr_favorite' }],
            loadStatus: 'ready',
            offlineRows: [{ id: 'usr_offline' }],
            onlineRows: [{ id: 'usr_online' }],
            openGroups: {
                sameInstance: true,
                favorites: true,
                online: false,
                active: true,
                offline: true
            },
            prefs: {
                isSameInstanceAboveFavorites: true,
                isSidebarDivideByFriendGroup: true
            },
            rowsLength: 5,
            sameInstanceGroups: [
                {
                    location: 'wrld_live:1',
                    rows: [{ id: 'usr_same' }],
                    isCurrentInstance: true
                }
            ],
            t
        });

        expect(rows.map((row) => row.key)).toEqual([
            'section:sameInstance',
            'instance:wrld_live:1:0',
            'friend:sameInstance:wrld_live:1:0:currentUser:usr_me',
            'friend:sameInstance:wrld_live:1:0:usr_same',
            'section:favorites',
            'favorite-group:remote:favorites',
            'friend:favorites:remote:favorites:usr_favorite',
            'section:online',
            'section:active',
            'friend:active:usr_active',
            'section:offline',
            'friend:offline:usr_offline',
            'footer'
        ]);
        expect(rows[0]).toMatchObject({
            type: 'section'
        });
        expect(rows[1]).toMatchObject({
            type: 'instance-header',
            count: 2,
            isCurrentInstance: true
        });
        expect(rows[2]).toMatchObject({
            isCurrentUser: true,
            isGroupByInstance: true
        });
        expect(rows[3]).toMatchObject({
            isGroupByInstance: true,
            instanceLocation: 'wrld_live:1'
        });
    });

    it('pins the same-instance section first while the current instance group exists', () => {
        const rows = buildFriendsSidebarVirtualRows({
            activeRows: [],
            currentUser: {
                id: 'usr_me',
                displayName: 'Me',
                location: 'wrld_live:1'
            },
            currentUserId: 'usr_me',
            favoriteGroupSections: [],
            favoriteRows: [{ id: 'usr_favorite' }],
            loadStatus: 'ready',
            offlineRows: [],
            onlineRows: [],
            openGroups: {
                sameInstance: true,
                favorites: true
            },
            prefs: {
                isSameInstanceAboveFavorites: false
            },
            rowsLength: 2,
            sameInstanceGroups: [
                {
                    location: 'wrld_live:1',
                    rows: [{ id: 'usr_same' }],
                    isCurrentInstance: true
                }
            ],
            t
        });

        expect(
            rows
                .filter((row) => row.type === 'section')
                .map((row) => row.key)
                .slice(0, 2)
        ).toEqual(['section:sameInstance', 'section:favorites']);
    });

    it('keeps favorites first when no group is the current instance', () => {
        const rows = buildFriendsSidebarVirtualRows({
            activeRows: [],
            currentUser: null,
            currentUserId: 'usr_me',
            favoriteGroupSections: [],
            favoriteRows: [{ id: 'usr_favorite' }],
            loadStatus: 'ready',
            offlineRows: [],
            onlineRows: [],
            openGroups: {
                sameInstance: true,
                favorites: true
            },
            prefs: {
                isSameInstanceAboveFavorites: false
            },
            rowsLength: 2,
            sameInstanceGroups: [
                {
                    location: 'wrld_other:2',
                    rows: [{ id: 'usr_same' }],
                    isCurrentInstance: false
                }
            ],
            t
        });

        expect(
            rows
                .filter((row) => row.type === 'section')
                .map((row) => row.key)
                .slice(0, 2)
        ).toEqual(['section:favorites', 'section:sameInstance']);
    });

    it('always includes the current user in their same-instance group', () => {
        const rows = buildFriendsSidebarVirtualRows({
            activeRows: [],
            currentUser: {
                id: 'usr_me',
                displayName: 'Me',
                location: 'wrld_live:1'
            },
            currentUserId: 'usr_me',
            favoriteGroupSections: [],
            favoriteRows: [],
            loadStatus: 'ready',
            offlineRows: [],
            onlineRows: [],
            openGroups: {
                sameInstance: true
            },
            prefs: {},
            rowsLength: 1,
            sameInstanceGroups: [
                {
                    location: 'wrld_live:1',
                    rows: [{ id: 'usr_same' }, { id: 'usr_other' }],
                    isCurrentInstance: true
                }
            ],
            t
        });

        expect(
            rows
                .filter((row) => row.type === 'friend' && row.isCurrentUser)
                .map((row) => row.key)
        ).toEqual(['friend:sameInstance:wrld_live:1:0:currentUser:usr_me']);
        expect(rows.map((row) => row.key)).toContain(
            'friend:sameInstance:wrld_live:1:0:usr_same'
        );
        expect(
            rows.find((row) => row.type === 'instance-header')
        ).toMatchObject({ count: 3 });
    });

    it('hands the merged owners and section breakdowns to the rows', () => {
        const rows = buildFriendsSidebarVirtualRows({
            activeRows: [],
            currentUser: null,
            currentUserId: 'usr_me',
            favoriteGroupSections: [],
            favoriteRows: [],
            loadStatus: 'ready',
            offlineRows: [{ id: 'usr_only_other' }],
            onlineRows: [{ id: 'usr_shared' }],
            openGroups: { online: true, offline: true },
            ownersByFriendId: {
                usr_shared: ['usr_self', 'usr_other'],
                usr_only_other: ['usr_other']
            },
            prefs: {},
            rowsLength: 2,
            sameInstanceGroups: [],
            sectionTooltips: {
                online: 'bgsxbz 1 · 虚夢 1',
                offline: '虚夢 1'
            },
            t
        });

        expect(rows.find((row) => row.key === 'section:online')).toMatchObject({
            tooltip: 'bgsxbz 1 · 虚夢 1'
        });
        expect(rows.find((row) => row.key === 'section:offline')).toMatchObject(
            { tooltip: '虚夢 1' }
        );
        expect(
            rows.find((row) => row.key === 'friend:online:usr_shared')
        ).toMatchObject({ accountOwners: ['usr_self', 'usr_other'] });
        expect(
            rows.find((row) => row.key === 'friend:offline:usr_only_other')
        ).toMatchObject({ accountOwners: ['usr_other'] });
    });

    it('leaves the owners unset on the untouched single account path', () => {
        const rows = buildFriendsSidebarVirtualRows({
            activeRows: [],
            currentUser: null,
            currentUserId: 'usr_me',
            favoriteGroupSections: [],
            favoriteRows: [],
            loadStatus: 'ready',
            offlineRows: [],
            onlineRows: [{ id: 'usr_online' }],
            openGroups: { online: true },
            prefs: {},
            rowsLength: 1,
            sameInstanceGroups: [],
            t
        });

        expect(
            rows.find((row) => row.key === 'friend:online:usr_online')
        ).toMatchObject({ accountOwners: null });
        expect(rows.find((row) => row.key === 'section:online')).toMatchObject({
            count: 1
        });
        expect(
            rows.find((row) => row.key === 'section:online')?.tooltip
        ).toBeUndefined();
    });
});
