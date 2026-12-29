import { describe, expect, it } from 'vitest';

import { resolveSidebarStatusDotClassName } from '@/components/friends/friendStatusModel';
import {
    activePresence,
    onlinePresence,
    pendingPresence
} from '@/test/presenceFixtures';

import {
    buildSameInstanceGroups,
    friendMatchesSidebarFilterQuery,
    normalizeSidebarFilterQuery,
    sortActiveRows,
    sortRows
} from './friendsSidebarModel';

describe('friendsSidebarModel time in instance sorting', () => {
    it('orders online friends by their stay clock and keeps possibly offline friends last', () => {
        const friend = (id: string, pending = false) => ({
            id,
            displayName: id,
            $presence: pending
                ? pendingPresence('wrld_a:1')
                : onlinePresence('wrld_a:1')
        });
        const staySince: Record<string, number> = {
            usr_long: 1_000,
            usr_short: 5_000,
            usr_pending: 9_000
        };

        expect(
            sortRows(
                [
                    friend('usr_long'),
                    friend('usr_pending', true),
                    friend('usr_short')
                ],
                { sidebarSortMethod1: 'Sort by Time in Instance' },
                { staySinceMs: (friendId) => staySince[friendId] }
            ).map((row) => row.id)
        ).toEqual(['usr_short', 'usr_long', 'usr_pending']);
    });
});

describe('friendsSidebarModel sort method switching', () => {
    const friend = (
        id: string,
        displayName: string,
        overrides: Record<string, unknown> = {}
    ) => ({
        id,
        displayName,
        status: 'active',
        $presence: onlinePresence('wrld_same:1'),
        ...overrides
    });

    it('re-orders the same rows when the sort method changes', () => {
        const rows = [
            friend('usr_zulu', 'Zulu', { status: 'join me' }),
            friend('usr_alpha', 'Alpha', { status: 'busy' }),
            friend('usr_mike', 'Mike', { status: 'active' })
        ];

        expect(
            sortRows(rows, { sidebarSortMethod1: 'Sort Alphabetically' }).map(
                (row) => row.id
            )
        ).toEqual(['usr_alpha', 'usr_mike', 'usr_zulu']);
        expect(
            sortRows(rows, { sidebarSortMethod1: 'Sort by Status' }).map(
                (row) => row.id
            )
        ).toEqual(['usr_zulu', 'usr_mike', 'usr_alpha']);
    });

    it('orders by location when the location method is selected', () => {
        const rows = [
            friend('usr_alpha', 'Alpha', {
                $presence: onlinePresence('wrld_zzz:1')
            }),
            friend('usr_bravo', 'Bravo', {
                $presence: onlinePresence('wrld_mmm:1')
            }),
            friend('usr_charlie', 'Charlie', {
                $presence: onlinePresence('wrld_aaa:1')
            })
        ];

        expect(
            sortRows(rows, { sidebarSortMethod1: 'Sort by Location' }).map(
                (row) => row.id
            )
        ).toEqual(['usr_charlie', 'usr_bravo', 'usr_alpha']);
    });
});

describe('friendsSidebarModel secondary and tertiary sort methods', () => {
    const friend = (
        id: string,
        displayName: string,
        overrides: Record<string, unknown> = {}
    ) => ({
        id,
        displayName,
        status: 'active',
        $presence: onlinePresence('wrld_same:1'),
        ...overrides
    });

    it('falls through to the secondary method when the primary method ties', () => {
        const rows = [
            friend('usr_zulu', 'Zulu', {
                $presence: onlinePresence('wrld_aaa:1')
            }),
            friend('usr_alpha', 'Alpha', {
                $presence: onlinePresence('wrld_zzz:1')
            }),
            friend('usr_mike', 'Mike', {
                $presence: onlinePresence('wrld_mmm:1')
            })
        ];

        // 主排序全员同状态（打平）→ 次要排序按位置；没有次要排序时走旧版的按名兜底。
        expect(
            sortRows(rows, {
                sidebarSortMethod1: 'Sort by Status',
                sidebarSortMethod2: 'Sort by Location'
            }).map((row) => row.id)
        ).toEqual(['usr_zulu', 'usr_mike', 'usr_alpha']);
        expect(
            sortRows(rows, { sidebarSortMethod1: 'Sort by Status' }).map(
                (row) => row.id
            )
        ).toEqual(['usr_alpha', 'usr_mike', 'usr_zulu']);
    });

    it('falls through to the tertiary method when the first two tie', () => {
        const rows = [
            friend('usr_alpha', 'Alpha', {
                $presence: onlinePresence(
                    'wrld_same:1',
                    'standalonewindows',
                    1_000
                )
            }),
            friend('usr_bravo', 'Bravo', {
                $presence: onlinePresence(
                    'wrld_same:1',
                    'standalonewindows',
                    5_000
                )
            }),
            friend('usr_charlie', 'Charlie', {
                $presence: onlinePresence(
                    'wrld_same:1',
                    'standalonewindows',
                    3_000
                )
            })
        ];

        expect(
            sortRows(rows, {
                sidebarSortMethod1: 'Sort by Status',
                sidebarSortMethod2: 'Sort by Location',
                sidebarSortMethod3: 'Sort by Last Active'
            }).map((row) => row.id)
        ).toEqual(['usr_bravo', 'usr_charlie', 'usr_alpha']);
    });

    it('keeps the old display-name tiebreaker when nothing can order a pair', () => {
        const rows = [
            friend('usr_zulu', 'Zulu'),
            friend('usr_alpha', 'Alpha'),
            friend('usr_mike', 'Mike')
        ];

        // 旧版 getFriendsSortFunction 永远在链尾追加 compareByName：没有任何排序
        // 方式时也按显示名定序，而不是保留名册原始顺序。
        expect(sortRows(rows, {}).map((row) => row.id)).toEqual([
            'usr_alpha',
            'usr_mike',
            'usr_zulu'
        ]);
    });
});

describe('friendsSidebarModel last active sorting', () => {
    it('orders online rows by last login when the presence has no online-since', () => {
        const friend = (
            id: string,
            displayName: string,
            lastLogin: string
        ) => ({
            id,
            displayName,
            last_login: lastLogin,
            $presence: onlinePresence('wrld_same:1')
        });
        const rows = [
            friend('usr_alpha', 'Alpha', '2026-01-01T00:00:00.000Z'),
            friend('usr_bravo', 'Bravo', '2026-03-01T00:00:00.000Z'),
            friend('usr_charlie', 'Charlie', '2026-02-01T00:00:00.000Z')
        ];

        // 基线名册刷新的在场视图 onlineSinceMs 是 null：旧版这种「全员同一个
        // $online_for」的情形会落到 last_login，共享实现恒返回 0（等于没排序）。
        expect(
            sortRows(rows, { sidebarSortMethod1: 'Sort by Last Active' }).map(
                (row) => row.id
            )
        ).toEqual(['usr_bravo', 'usr_charlie', 'usr_alpha']);
    });

    it('still prefers a known online-since over an unknown one', () => {
        const rows = [
            {
                id: 'usr_unknown',
                displayName: 'Unknown',
                last_login: '2026-03-01T00:00:00.000Z',
                $presence: onlinePresence('wrld_same:1')
            },
            {
                id: 'usr_known',
                displayName: 'Known',
                last_login: '2026-01-01T00:00:00.000Z',
                $presence: onlinePresence(
                    'wrld_same:1',
                    'standalonewindows',
                    1_000
                )
            }
        ];

        expect(
            sortRows(rows, { sidebarSortMethod1: 'Sort by Last Active' }).map(
                (row) => row.id
            )
        ).toEqual(['usr_known', 'usr_unknown']);
    });
});

describe('friendsSidebarModel aggregate rows', () => {
    // 合流态合成行（副账号名册）只有 id / displayName / status / $presence，
    // 没有 last_activity / last_login，在线起点恒为 null。
    const mergedRow = (id: string, displayName: string, status: string) => ({
        id,
        displayName,
        status,
        $presence: onlinePresence('wrld_same:1')
    });

    it('keeps merged rows deterministic and still honours methods that can order them', () => {
        const rows = [
            mergedRow('usr_zulu', 'Zulu', 'active'),
            mergedRow('usr_alpha', 'Alpha', 'active'),
            mergedRow('usr_mike', 'Mike', 'active')
        ];

        // 合成行没有任何活跃时间字段 → 旧版按名兜底，顺序稳定。
        expect(
            sortRows(rows, { sidebarSortMethod1: 'Sort by Last Active' }).map(
                (row) => row.id
            )
        ).toEqual(['usr_alpha', 'usr_mike', 'usr_zulu']);
        // 合成行带 status：状态排序照常生效。
        expect(
            sortRows(
                [
                    mergedRow('usr_zulu', 'Zulu', 'busy'),
                    mergedRow('usr_alpha', 'Alpha', 'join me')
                ],
                { sidebarSortMethod1: 'Sort by Status' }
            ).map((row) => row.id)
        ).toEqual(['usr_alpha', 'usr_zulu']);
    });
});

describe('friendsSidebarModel active rows', () => {
    it('lets the selected sort method win over the active status rank', () => {
        const rows = [
            {
                id: 'usr_alpha',
                displayName: 'Alpha',
                status: 'busy',
                $presence: activePresence()
            },
            {
                id: 'usr_bravo',
                displayName: 'Bravo',
                status: 'join me',
                $presence: activePresence()
            }
        ];

        // 状态档位压过用户选择时，活跃区换排序方式看不出任何变化。
        expect(
            sortActiveRows(rows, {
                sidebarSortMethod1: 'Sort Alphabetically'
            }).map((row) => row.id)
        ).toEqual(['usr_alpha', 'usr_bravo']);
        // 用户没选排序方式时，状态档位仍然兜底（join me 在前）。
        expect(sortActiveRows(rows, {}).map((row) => row.id)).toEqual([
            'usr_bravo',
            'usr_alpha'
        ]);
    });
});

describe('friendsSidebarModel filter query', () => {
    it('matches a fancy-font display name with a plain query', () => {
        const friend = { id: 'usr_a', displayName: 'Ｍ𝖆𝖕𝖑𝖊' };

        expect(
            friendMatchesSidebarFilterQuery(
                friend,
                normalizeSidebarFilterQuery(' map ')
            )
        ).toBe(true);
        expect(
            friendMatchesSidebarFilterQuery(
                friend,
                normalizeSidebarFilterQuery('other')
            )
        ).toBe(false);
    });
});

describe('friendsSidebarModel same-instance groups', () => {
    it('groups one friend with the current user but not a solo friend elsewhere', () => {
        const currentLocation = 'wrld_aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa:123';
        const otherLocation = 'wrld_bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb:456';
        const friendWithCurrentUser = {
            id: 'usr_1',
            displayName: 'With current user',
            $presence: onlinePresence(currentLocation),
            $location_at: 1
        };
        const soloElsewhere = {
            id: 'usr_2',
            displayName: 'Solo elsewhere',
            $presence: onlinePresence(otherLocation),
            $location_at: 1
        };

        expect(
            buildSameInstanceGroups(
                [friendWithCurrentUser, soloElsewhere],
                {},
                { location: currentLocation }
            )
        ).toEqual([
            {
                location: currentLocation,
                rows: [friendWithCurrentUser],
                isCurrentInstance: true
            }
        ]);
    });
    it('puts the current instance group first even when another group is larger', () => {
        const currentLocation = 'wrld_aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa:123';
        const otherLocation = 'wrld_bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb:456';
        const friendWithCurrentUser = {
            id: 'usr_1',
            displayName: 'With current user',
            $presence: onlinePresence(currentLocation),
            $location_at: 1
        };
        const elsewhere = ['usr_2', 'usr_3', 'usr_4'].map((id, index) => ({
            id,
            displayName: `Elsewhere ${index}`,
            $presence: onlinePresence(otherLocation),
            $location_at: 1
        }));

        // 领域函数按人数降序（3 人的组在前），这里要求「我所在的房间」稳定置顶，
        // 其余组仍然保持人数降序。
        expect(
            buildSameInstanceGroups(
                [friendWithCurrentUser, ...elsewhere],
                {},
                { location: currentLocation }
            ).map((group) => ({
                location: group.location,
                isCurrentInstance: group.isCurrentInstance,
                ids: group.rows.map((row) => row.id)
            }))
        ).toEqual([
            {
                location: currentLocation,
                isCurrentInstance: true,
                ids: ['usr_1']
            },
            {
                location: otherLocation,
                isCurrentInstance: false,
                ids: ['usr_2', 'usr_3', 'usr_4']
            }
        ]);
    });
});

describe('friendsSidebarModel status dot', () => {
    it('uses the solid status while online', () => {
        const friend = {
            id: 'usr_friend',
            status: 'busy',
            $presence: onlinePresence('wrld_local:1')
        };

        expect(resolveSidebarStatusDotClassName(friend)).toBe(
            'user-status-indicator busy bg-[var(--status-busy)]'
        );
    });

    it('uses the hollow status while only active', () => {
        const friend = {
            id: 'usr_friend',
            status: 'busy',
            $presence: activePresence()
        };

        expect(resolveSidebarStatusDotClassName(friend)).toBe(
            'user-status-indicator busy border-[var(--status-busy)] bg-background'
        );
    });

    it('shows a pending friend as offline', () => {
        const friend = {
            id: 'usr_friend',
            status: 'join me',
            $presence: pendingPresence()
        };

        expect(resolveSidebarStatusDotClassName(friend)).toBe(
            'user-status-indicator offline bg-[var(--status-offline)]'
        );
    });
});
