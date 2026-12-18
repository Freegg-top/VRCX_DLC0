// @vitest-environment jsdom

import { flexRender, type SortingState } from '@tanstack/react-table';
import { cleanup, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { useAppTable, type AppRow } from '@/components/data-table/appTable';

import type { PlayerListRow } from '../playerListTypes';
import {
    playerListIconWeight,
    usePlayerListColumns
} from './PlayerListColumns';

function renderRankCell(row: Partial<PlayerListRow>) {
    const { result } = renderHook(() => usePlayerListColumns());
    const rank = result.current.find((column) => column.id === 'rank');
    if (typeof rank?.cell !== 'function') {
        throw new Error('missing rank cell');
    }
    const cell = rank.cell as (context: {
        row: AppRow<PlayerListRow>;
    }) => ReactNode;
    render(<>{cell({ row: { original: row } as AppRow<PlayerListRow> })}</>);
}

function renderIconCell(row: Partial<PlayerListRow>) {
    const { result } = renderHook(() => usePlayerListColumns());
    const icon = result.current.find((column) => column.id === 'icon');
    if (typeof icon?.cell !== 'function') {
        throw new Error('missing icon cell');
    }
    const cell = icon.cell as (context: {
        row: AppRow<PlayerListRow>;
    }) => ReactNode;
    render(<>{cell({ row: { original: row } as AppRow<PlayerListRow> })}</>);
}

afterEach(() => {
    cleanup();
});

describe('usePlayerListColumns rank', () => {
    it('shows the localized trust rank instead of the raw API label', () => {
        renderRankCell({
            trustClass: 'x-tag-veteran',
            trustLevel: 'Trusted User'
        });

        expect(
            screen.getByText(
                'view.settings.appearance.user_colors.trust_levels.trusted_user'
            )
        ).toBeTruthy();
    });

    it('falls back to the raw label for an unknown trust class', () => {
        renderRankCell({ trustClass: 'x-tag-other', trustLevel: 'Legend' });

        expect(screen.getByText('Legend')).toBeTruthy();
    });
});

describe('mutual badges in the icon column', () => {
    it('renders the mutual friends and mutual groups badges for non-friends with counts', () => {
        renderIconCell({
            mutualBadges: { friends: 7, groups: 3, optedOut: false }
        });

        // 角标 tooltip 通过 aria-label 暴露（测试环境 t 返回键名），数字直接渲染
        expect(
            screen.getByLabelText('table.playerList.mutual_friends')
        ).toBeTruthy();
        expect(screen.getByText('7')).toBeTruthy();
        expect(
            screen.getByLabelText(
                'view.player_list.mutual_badges.mutual_groups'
            )
        ).toBeTruthy();
        expect(screen.getByText('3')).toBeTruthy();
    });

    it('hides each badge on its own when only the other one has a count', () => {
        renderIconCell({
            mutualBadges: { friends: 0, groups: 3, optedOut: false }
        });
        expect(
            screen.queryByLabelText('table.playerList.mutual_friends')
        ).toBeNull();
        expect(screen.getByText('3')).toBeTruthy();
        cleanup();

        renderIconCell({
            mutualBadges: { friends: 7, groups: 0, optedOut: false }
        });
        expect(screen.getByText('7')).toBeTruthy();
        expect(
            screen.queryByLabelText(
                'view.player_list.mutual_badges.mutual_groups'
            )
        ).toBeNull();
    });

    it('hides the zero-count badges and shows nothing without badge data', () => {
        renderIconCell({
            mutualBadges: { friends: 0, groups: 0, optedOut: false }
        });
        expect(
            screen.queryByLabelText('table.playerList.mutual_friends')
        ).toBeNull();
        expect(
            screen.queryByLabelText(
                'view.player_list.mutual_badges.mutual_groups'
            )
        ).toBeNull();
        cleanup();

        renderIconCell({});
        expect(
            screen.queryByLabelText('table.playerList.mutual_friends')
        ).toBeNull();
        expect(
            screen.queryByLabelText(
                'view.player_list.mutual_badges.mutual_groups'
            )
        ).toBeNull();
    });

    it('shows mutual badges for friends too (老版角标不区分好友)', () => {
        renderIconCell({
            isFriend: true,
            mutualBadges: { friends: 7, groups: 3, optedOut: false }
        });
        expect(
            screen.getByLabelText('table.playerList.mutual_friends')
        ).toBeTruthy();
        expect(screen.getByText('7')).toBeTruthy();
        expect(
            screen.getByLabelText(
                'view.player_list.mutual_badges.mutual_groups'
            )
        ).toBeTruthy();
        expect(screen.getByText('3')).toBeTruthy();
    });

    it('shows no mutual badges for the current user (自己不查询)', () => {
        renderIconCell({
            isCurrentUser: true,
            mutualBadges: { friends: 7, groups: 3, optedOut: false }
        });
        expect(
            screen.queryByLabelText('table.playerList.mutual_friends')
        ).toBeNull();
        expect(
            screen.queryByLabelText(
                'view.player_list.mutual_badges.mutual_groups'
            )
        ).toBeNull();
    });
});

describe('playerListIconWeight', () => {
    const base = {
        userId: 'usr_x',
        displayName: 'X'
    } as PlayerListRow;

    it('matches the legacy getInstanceIconWeight tiers exactly', () => {
        // 老版 getInstanceIconWeight：房主 1000 / 管理员 500 / 好友 200 /
        // 共同好友 50+min(n,40) / 共同群组 25+min(n,20) /
        // 屏蔽 -100 / 禁言 -50 / 动作交互 -20 / 聊天框 -10 / 年龄验证 +5
        expect(playerListIconWeight({ ...base, isMaster: true })).toBe(1000);
        expect(playerListIconWeight({ ...base, isModerator: true })).toBe(500);
        expect(playerListIconWeight({ ...base, isFriend: true })).toBe(200);
        expect(
            playerListIconWeight({
                ...base,
                mutualBadges: { friends: 12, groups: 0, optedOut: false }
            })
        ).toBe(62);
        expect(
            playerListIconWeight({
                ...base,
                mutualBadges: { friends: 0, groups: 20, optedOut: false }
            })
        ).toBe(45);
        expect(
            playerListIconWeight({
                ...base,
                mutualBadges: { friends: 400, groups: 400, optedOut: false }
            })
        ).toBe(135);
        expect(playerListIconWeight({ ...base, isBlocked: true })).toBe(-100);
        expect(playerListIconWeight({ ...base, isMuted: true })).toBe(-50);
        expect(
            playerListIconWeight({
                ...base,
                isAvatarInteractionDisabled: true
            })
        ).toBe(-20);
        expect(playerListIconWeight({ ...base, isChatBoxMuted: true })).toBe(
            -10
        );
        expect(playerListIconWeight({ ...base, ageVerified: true })).toBe(5);
        // 好友行先 +200 再叠加共同好友/共同群组权重
        expect(
            playerListIconWeight({
                ...base,
                isFriend: true,
                mutualBadges: { friends: 12, groups: 0, optedOut: false }
            })
        ).toBe(262);
        expect(
            playerListIconWeight({
                ...base,
                isMaster: true,
                isModerator: true,
                isFriend: true,
                isBlocked: true,
                isMuted: true,
                isAvatarInteractionDisabled: true,
                isChatBoxMuted: true,
                ageVerified: true
            })
        ).toBe(1525);
    });

    it('ranks mutual friend counts above mutual group counts', () => {
        // 好友档 (51-90) 全部高于群组档 (26-45)
        const withFriends = playerListIconWeight({
            ...base,
            mutualBadges: { friends: 1, groups: 0, optedOut: false }
        });
        const withGroups = playerListIconWeight({
            ...base,
            mutualBadges: { friends: 0, groups: 20, optedOut: false }
        });
        expect(withFriends).toBeGreaterThan(withGroups);
    });

    it('keeps friends above strangers regardless of mutual counts', () => {
        const friend = playerListIconWeight({
            ...base,
            isFriend: true
        });
        const stranger = playerListIconWeight({
            ...base,
            mutualBadges: { friends: 40, groups: 20, optedOut: false }
        });
        expect(friend).toBeGreaterThan(stranger);
    });

    it('sorts by mutual friend count descending within friends', () => {
        const friendLow = playerListIconWeight({
            ...base,
            isFriend: true,
            mutualBadges: { friends: 2, groups: 0, optedOut: false }
        });
        const friendHigh = playerListIconWeight({
            ...base,
            isFriend: true,
            mutualBadges: { friends: 12, groups: 0, optedOut: false }
        });
        const friendPlain = playerListIconWeight({
            ...base,
            isFriend: true
        });
        expect(friendHigh).toBeGreaterThan(friendLow);
        expect(friendLow).toBeGreaterThan(friendPlain);
    });

    it('sorts by mutual friend count descending within strangers', () => {
        const low = playerListIconWeight({
            ...base,
            mutualBadges: { friends: 2, groups: 0, optedOut: false }
        });
        const high = playerListIconWeight({
            ...base,
            mutualBadges: { friends: 12, groups: 1, optedOut: false }
        });
        expect(high).toBeGreaterThan(low);
    });

    it('penalizes blocked and muted players', () => {
        const plain = playerListIconWeight(base);
        const blocked = playerListIconWeight({ ...base, isBlocked: true });
        const muted = playerListIconWeight({ ...base, isMuted: true });
        expect(blocked).toBeLessThan(plain);
        expect(muted).toBeLessThan(plain);
    });

    it('adds mutual badge weight on top of the friend bonus (老版好友行 = 200 + 共同好友/共同群组权重)', () => {
        const friendWithBadge = playerListIconWeight({
            ...base,
            isFriend: true,
            mutualBadges: { friends: 30, groups: 10, optedOut: false }
        });
        const friendPlain = playerListIconWeight({
            ...base,
            isFriend: true
        });
        expect(friendWithBadge).toBe(friendPlain + 115);
    });
});

function sortRow(
    userId: string,
    extra: Partial<PlayerListRow> = {}
): PlayerListRow {
    return { userId, displayName: userId, ...extra } as PlayerListRow;
}

// 故意打乱输入顺序，证明排序来自图标列权重而不是数据顺序
const SORT_ROWS: PlayerListRow[] = [
    sortRow('usr_mutual_2', {
        mutualBadges: { friends: 2, groups: 0, optedOut: false }
    }),
    sortRow('usr_friend_2', {
        isFriend: true,
        mutualBadges: { friends: 2, groups: 0, optedOut: false }
    }),
    sortRow('usr_pending'),
    sortRow('usr_master', { isMaster: true }),
    sortRow('usr_groups_20', {
        mutualBadges: { friends: 0, groups: 20, optedOut: false }
    }),
    sortRow('usr_friend', { isFriend: true }),
    sortRow('usr_mutual_12', {
        mutualBadges: { friends: 12, groups: 0, optedOut: false }
    }),
    sortRow('usr_friend_12', {
        isFriend: true,
        mutualBadges: { friends: 12, groups: 0, optedOut: false }
    }),
    sortRow('usr_mod', { isModerator: true }),
    sortRow('usr_mutual_7', {
        mutualBadges: { friends: 7, groups: 0, optedOut: false }
    })
];

// 房主 > 管理员 > 好友（按共同好友数多→少）> 非好友（按共同好友数多→少）>
// 共同群组数 > 角标未就绪
const ICON_DESC_ORDER = [
    'usr_master',
    'usr_mod',
    'usr_friend_12',
    'usr_friend_2',
    'usr_friend',
    'usr_mutual_12',
    'usr_mutual_7',
    'usr_mutual_2',
    'usr_groups_20',
    'usr_pending'
];

function IconSortHarness({
    initialSorting,
    rows
}: {
    initialSorting: SortingState;
    rows: PlayerListRow[];
}) {
    const columns = usePlayerListColumns();
    const [sorting, setSorting] = useState(initialSorting);
    const table = useAppTable<PlayerListRow>({
        data: rows,
        columns,
        state: { sorting },
        onSortingChange: setSorting,
        getRowId: (row) => row.userId
    });

    return (
        <table>
            <thead>
                {table.getHeaderGroups().map((headerGroup) => (
                    <tr key={headerGroup.id}>
                        {headerGroup.headers.map((header) => (
                            <th key={header.id}>
                                {flexRender(
                                    header.column.columnDef.header,
                                    header.getContext()
                                )}
                            </th>
                        ))}
                    </tr>
                ))}
            </thead>
            <tbody>
                {table.getRowModel().rows.map((row) => (
                    <tr key={row.id} data-testid={row.original.userId}>
                        <td>{row.original.displayName}</td>
                    </tr>
                ))}
            </tbody>
        </table>
    );
}

function renderedRowOrder() {
    return screen
        .getAllByRole('row')
        .slice(1)
        .map((row) => row.getAttribute('data-testid') ?? '');
}

describe('icon column sorting', () => {
    it('sorts by the icon weight: master, moderator, friends, then mutual friend counts', () => {
        render(
            <IconSortHarness
                initialSorting={[{ id: 'icon', desc: true }]}
                rows={SORT_ROWS}
            />
        );

        expect(renderedRowOrder()).toEqual(ICON_DESC_ORDER);
    });

    it('orders friends by mutual friend count and keeps every friend above strangers', () => {
        render(
            <IconSortHarness
                initialSorting={[{ id: 'icon', desc: true }]}
                rows={SORT_ROWS}
            />
        );

        const order = renderedRowOrder();
        const isFriend = (userId: string) => userId.startsWith('usr_friend');
        const isStranger = (userId: string) =>
            userId.startsWith('usr_mutual') ||
            userId.startsWith('usr_groups') ||
            userId === 'usr_pending';
        const friendIndexes = order
            .map((userId, index) => (isFriend(userId) ? index : -1))
            .filter((index) => index >= 0);
        const strangerIndexes = order
            .map((userId, index) => (isStranger(userId) ? index : -1))
            .filter((index) => index >= 0);

        // 好友之间按共同好友数多→少（无角标的好友排最后）
        expect(order.filter(isFriend)).toEqual([
            'usr_friend_12',
            'usr_friend_2',
            'usr_friend'
        ]);
        // 好友全部在非好友之上
        expect(Math.max(...friendIndexes)).toBeLessThan(
            Math.min(...strangerIndexes)
        );
    });

    it('toggles the icon header between descending and ascending without clearing the sort', async () => {
        const user = userEvent.setup();
        render(
            <IconSortHarness
                initialSorting={[{ id: 'icon', desc: true }]}
                rows={SORT_ROWS}
            />
        );
        const headerButton = screen.getByRole('button', {
            name: 'table.playerList.icon'
        });
        const sortIconClass = () =>
            headerButton.querySelector('svg')?.getAttribute('class') ?? '';

        // 降序：向下箭头（未排序才是上下双向箭头）
        expect(sortIconClass()).toMatch(/arrow-down/);
        expect(sortIconClass()).not.toMatch(/arrow-up/);

        await user.click(headerButton);
        expect(renderedRowOrder()).toEqual([...ICON_DESC_ORDER].reverse());
        // 升序：向上箭头
        expect(sortIconClass()).toMatch(/arrow-up/);
        expect(sortIconClass()).not.toMatch(/arrow-down/);

        await user.click(headerButton);
        expect(renderedRowOrder()).toEqual(ICON_DESC_ORDER);
        expect(sortIconClass()).toMatch(/arrow-down/);
        expect(sortIconClass()).not.toMatch(/arrow-up/);
    });
});
