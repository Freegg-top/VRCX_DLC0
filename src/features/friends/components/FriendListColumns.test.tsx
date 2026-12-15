// @vitest-environment jsdom

import { flexRender } from '@tanstack/react-table';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useAppTable } from '@/components/data-table/appTable';
import { getNameColour } from '@/services/entityMediaService';
import { TRUST_COLOR_DEFAULTS } from '@/shared/constants/trustColors';
import { usePreferencesStore } from '@/state/preferencesStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import type { FriendListRow } from '../friendListRows';
import { FriendListSelectedIdsContext } from '../friendListSelectionContext';
import { useFriendListColumns } from './FriendListColumns';

const onConfirmDeleteFriend = vi.fn();
const onToggleSelectedFriend = vi.fn();

const rosterRows: FriendListRow[] = [
    { id: 'usr_new', displayName: 'Newest', friendNumber: 1 },
    { id: 'usr_middle', displayName: 'Middle', friendNumber: 4 },
    { id: 'usr_old', displayName: 'Oldest', friendNumber: 9 }
];

function Harness({
    rows,
    remappedFriendNumbers,
    sortByNumber = false
}: {
    rows: FriendListRow[];
    remappedFriendNumbers: ReadonlyMap<string, number> | null;
    sortByNumber?: boolean;
}) {
    const [selectedFriendIds] = useState<Set<string>>(() => new Set());
    const [deletingFriendIds] = useState<Set<string>>(() => new Set());
    const columns = useFriendListColumns({
        bulkUnfriendMode: false,
        currentUserId: 'usr_owner',
        deletingFriendIds,
        onConfirmDeleteFriend,
        onToggleSelectedFriend,
        randomUserColours: false,
        randomUserColourStyle: 'classic',
        remappedFriendNumbers
    });
    const table = useAppTable({
        data: rows,
        columns,
        getRowId: (row) => String(row.id),
        ...(sortByNumber
            ? { state: { sorting: [{ id: 'friendNumber', desc: false }] } }
            : {})
    });

    return (
        <FriendListSelectedIdsContext value={selectedFriendIds}>
            <table>
                <tbody>
                    {table.getRowModel().rows.map((row) =>
                        row
                            .getVisibleCells()
                            .filter((cell) => cell.column.id === 'friendNumber')
                            .map((cell) => (
                                <tr key={row.id} data-testid={row.id}>
                                    {/* 渲染真实单元格（用户看到的就是它），不是 accessor 取值。 */}
                                    <td>
                                        {flexRender(
                                            cell.column.columnDef.cell,
                                            cell.getContext()
                                        )}
                                    </td>
                                </tr>
                            ))
                    )}
                </tbody>
            </table>
        </FriendListSelectedIdsContext>
    );
}

afterEach(cleanup);

describe('FriendListColumns friendNumber（好友序号「重编序号」）', () => {
    it('开关关闭时显示官方好友号', () => {
        render(<Harness rows={rosterRows} remappedFriendNumbers={null} />);

        expect(screen.getByTestId('usr_new').textContent).toBe('1');
        expect(screen.getByTestId('usr_middle').textContent).toBe('4');
        expect(screen.getByTestId('usr_old').textContent).toBe('9');
    });

    it('开关开启时按官方顺序重编为 1..N 连续序号（纯显示层）', () => {
        const remapped = new Map<string, number>([
            ['usr_new', 1],
            ['usr_middle', 2],
            ['usr_old', 3]
        ]);
        render(<Harness rows={rosterRows} remappedFriendNumbers={remapped} />);

        expect(screen.getByTestId('usr_new').textContent).toBe('1');
        expect(screen.getByTestId('usr_middle').textContent).toBe('2');
        expect(screen.getByTestId('usr_old').textContent).toBe('3');
        // 输入行未被修改（不写回好友数据）。
        expect(rosterRows).toEqual([
            { id: 'usr_new', displayName: 'Newest', friendNumber: 1 },
            { id: 'usr_middle', displayName: 'Middle', friendNumber: 4 },
            { id: 'usr_old', displayName: 'Oldest', friendNumber: 9 }
        ]);
    });

    it('同一批行只切换开关就立刻换显示（不依赖行重建）', () => {
        // TanStack v9 按行缓存 accessor 结果：行引用不变时只换列定义，
        // #N 必须仍然跟着开关走，否则切换后列表会停在旧号上。
        const remapped = new Map<string, number>([
            ['usr_new', 1],
            ['usr_middle', 2],
            ['usr_old', 3]
        ]);
        const view = render(
            <Harness rows={rosterRows} remappedFriendNumbers={null} />
        );
        expect(screen.getByTestId('usr_middle').textContent).toBe('4');

        view.rerender(
            <Harness rows={rosterRows} remappedFriendNumbers={remapped} />
        );
        expect(screen.getByTestId('usr_middle').textContent).toBe('2');

        view.rerender(
            <Harness rows={rosterRows} remappedFriendNumbers={null} />
        );
        expect(screen.getByTestId('usr_middle').textContent).toBe('4');
    });

    it('开启时按序号排序仍还原官方顺序（重编不改顺序）', () => {
        const remapped = new Map<string, number>([
            ['usr_new', 1],
            ['usr_middle', 2],
            ['usr_old', 3]
        ]);
        // 传入乱序行，靠列排序还原官方顺序：new(1) → middle(4) → old(9)。
        const shuffled = [rosterRows[2], rosterRows[0], rosterRows[1]];
        render(
            <Harness
                rows={shuffled}
                remappedFriendNumbers={remapped}
                sortByNumber
            />
        );

        expect(
            screen
                .getAllByRole('row')
                .map((row) => row.getAttribute('data-testid'))
        ).toEqual(['usr_new', 'usr_middle', 'usr_old']);
        expect(screen.getByTestId('usr_new').textContent).toBe('1');
        expect(screen.getByTestId('usr_middle').textContent).toBe('2');
        expect(screen.getByTestId('usr_old').textContent).toBe('3');
    });
});

function UnfriendHarness() {
    const columns = useFriendListColumns({
        bulkUnfriendMode: false,
        currentUserId: 'usr_owner',
        deletingFriendIds: new Set<string>(),
        onConfirmDeleteFriend,
        onToggleSelectedFriend,
        randomUserColours: false,
        randomUserColourStyle: 'classic',
        remappedFriendNumbers: null
    });
    const table = useAppTable({
        data: rosterRows,
        columns,
        getRowId: (row) => String(row.id)
    });

    return (
        <FriendListSelectedIdsContext value={new Set<string>()}>
            <table>
                <tbody>
                    {table.getRowModel().rows.map((row) =>
                        row
                            .getVisibleCells()
                            .filter((cell) => cell.column.id === 'unfriend')
                            .map((cell) => (
                                <tr key={row.id}>
                                    <td>
                                        {flexRender(
                                            cell.column.columnDef.cell,
                                            cell.getContext()
                                        )}
                                    </td>
                                </tr>
                            ))
                    )}
                </tbody>
            </table>
        </FriendListSelectedIdsContext>
    );
}

describe('FriendListColumns 删好友入口', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        onConfirmDeleteFriend.mockClear();
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
    });

    it('disables the unfriend button in the aggregate view', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        render(<UnfriendHarness />);

        const buttons = screen.getAllByRole('button');
        expect(buttons).toHaveLength(rosterRows.length);
        for (const button of buttons) {
            expect(button.hasAttribute('disabled')).toBe(true);
        }
        fireEvent.click(buttons[0]);
        expect(onConfirmDeleteFriend).not.toHaveBeenCalled();
    });

    it('enables the unfriend button while an account is focused', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        render(<UnfriendHarness />);

        const buttons = screen.getAllByRole('button');
        expect(buttons[0].hasAttribute('disabled')).toBe(false);
        fireEvent.click(buttons[0]);
        expect(onConfirmDeleteFriend).toHaveBeenCalledWith(rosterRows[0]);
    });
});

/** jsdom 会把行内 hex 颜色规范化成 rgb()：统一换算成 hex 再断言。 */
function toHexColor(value: string): string {
    const normalized = value.trim().toLowerCase();
    if (normalized.startsWith('#')) {
        return normalized.toUpperCase();
    }
    const match = normalized.match(/^rgba?\(([^)]+)\)$/);
    if (!match) {
        return normalized.toUpperCase();
    }
    return `#${match[1]
        .split(',')
        .slice(0, 3)
        .map((part) =>
            Math.round(Number.parseFloat(part.trim()))
                .toString(16)
                .padStart(2, '0')
        )
        .join('')}`.toUpperCase();
}

function NameHarness({
    rows,
    randomUserColours = false
}: {
    rows: FriendListRow[];
    randomUserColours?: boolean;
}) {
    const columns = useFriendListColumns({
        bulkUnfriendMode: false,
        currentUserId: 'usr_owner',
        deletingFriendIds: new Set<string>(),
        onConfirmDeleteFriend,
        onToggleSelectedFriend,
        randomUserColours,
        randomUserColourStyle: 'classic',
        remappedFriendNumbers: null
    });
    const table = useAppTable({
        data: rows,
        columns,
        getRowId: (row) => String(row.id)
    });

    return (
        <FriendListSelectedIdsContext value={new Set<string>()}>
            <table>
                <tbody>
                    {table.getRowModel().rows.map((row) =>
                        row
                            .getVisibleCells()
                            .filter((cell) => cell.column.id === 'displayName')
                            .map((cell) => (
                                <tr key={row.id}>
                                    <td>
                                        {flexRender(
                                            cell.column.columnDef.cell,
                                            cell.getContext()
                                        )}
                                    </td>
                                </tr>
                            ))
                    )}
                </tbody>
            </table>
        </FriendListSelectedIdsContext>
    );
}

function nameColourOf(displayName: string): string {
    return toHexColor(screen.getByText(displayName).style.color);
}

describe('FriendListColumns 名字列信任等级着色', () => {
    afterEach(cleanup);

    it('colors the name by the trust class when random colours are off', () => {
        render(
            <NameHarness
                rows={[
                    {
                        id: 'usr_class',
                        displayName: 'Class',
                        $trustClass: 'x-tag-veteran',
                        $trustLevel: 'Trusted User'
                    },
                    { id: 'usr_unknown', displayName: 'Unknown' }
                ]}
            />
        );

        expect(nameColourOf('Class')).toBe(TRUST_COLOR_DEFAULTS.veteran);
        // 没有等级信息：回落 untrusted 灰。
        expect(nameColourOf('Unknown')).toBe(TRUST_COLOR_DEFAULTS.untrusted);
    });

    it('colors a synthesized secondary row by its trust level string', () => {
        render(
            <NameHarness
                rows={[
                    {
                        id: 'usr_secondary',
                        displayName: 'Secondary',
                        // 合成简行：$trustClass / $trustLevel 被写死为空，只有名册带来的等级字符串。
                        $trustClass: '',
                        $trustLevel: '',
                        trustLevel: 'Known User',
                        tags: []
                    },
                    {
                        id: 'usr_secondary_unknown',
                        displayName: 'SecondaryUnknown',
                        $trustClass: '',
                        $trustLevel: '',
                        tags: []
                    },
                    {
                        id: 'usr_secondary_derived',
                        displayName: 'SecondaryDerived',
                        // 第二通道基线把等级放在派生键 `$trustLevel`。
                        $trustClass: '',
                        $trustLevel: 'New User'
                    }
                ]}
            />
        );

        // 空 tags 不能把等级压回 Visitor。
        expect(nameColourOf('Secondary')).toBe(TRUST_COLOR_DEFAULTS.trusted);
        expect(nameColourOf('SecondaryUnknown')).toBe(
            TRUST_COLOR_DEFAULTS.untrusted
        );
        expect(nameColourOf('SecondaryDerived')).toBe(
            TRUST_COLOR_DEFAULTS.basic
        );
    });

    it('keeps the trust class ahead of the level string', () => {
        render(
            <NameHarness
                rows={[
                    {
                        id: 'usr_both',
                        displayName: 'Both',
                        $trustClass: 'x-tag-basic',
                        $trustLevel: 'Trusted User'
                    }
                ]}
            />
        );

        expect(nameColourOf('Both')).toBe(TRUST_COLOR_DEFAULTS.basic);
    });

    it('computes the level from tags when the row carries neither class nor level', () => {
        render(
            <NameHarness
                rows={[
                    {
                        id: 'usr_tags',
                        displayName: 'Tags',
                        tags: ['system_trust_basic']
                    },
                    {
                        id: 'usr_mod',
                        displayName: 'Moderator',
                        tags: ['system_trust_basic'],
                        developerType: 'moderator'
                    },
                    {
                        id: 'usr_troll',
                        displayName: 'Troll',
                        tags: ['system_troll']
                    }
                ]}
            />
        );

        expect(nameColourOf('Tags')).toBe(TRUST_COLOR_DEFAULTS.basic);
        expect(nameColourOf('Moderator')).toBe(TRUST_COLOR_DEFAULTS.vip);
        expect(nameColourOf('Troll')).toBe(TRUST_COLOR_DEFAULTS.troll);
    });

    it('prefers an explicit user colour and honours random colours', () => {
        render(
            <NameHarness
                rows={[
                    {
                        id: 'usr_colour',
                        displayName: 'Custom',
                        $userColour: '#123456',
                        $trustClass: 'x-tag-veteran'
                    }
                ]}
            />
        );
        expect(nameColourOf('Custom')).toBe('#123456');

        cleanup();

        render(
            <NameHarness
                randomUserColours
                rows={[
                    {
                        id: 'usr_random',
                        displayName: 'Random',
                        $trustClass: 'x-tag-veteran'
                    }
                ]}
            />
        );
        expect(nameColourOf('Random')).toBe(
            toHexColor(getNameColour('usr_random', false, 'classic'))
        );
    });

    it('uses the trust colours configured in the preferences', () => {
        const previous = usePreferencesStore.getState().trustColor;
        usePreferencesStore.setState({
            trustColor: { ...TRUST_COLOR_DEFAULTS, veteran: '#abcdef' }
        });

        try {
            render(
                <NameHarness
                    rows={[
                        {
                            id: 'usr_cfg',
                            displayName: 'Configured',
                            trustLevel: 'Trusted User'
                        }
                    ]}
                />
            );

            expect(nameColourOf('Configured')).toBe('#ABCDEF');
        } finally {
            usePreferencesStore.setState({ trustColor: previous });
        }
    });
});
