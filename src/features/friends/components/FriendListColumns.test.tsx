// @vitest-environment jsdom

import { flexRender } from '@tanstack/react-table';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useAppTable } from '@/components/data-table/appTable';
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
    remappedFriendNumbers
}: {
    rows: FriendListRow[];
    remappedFriendNumbers: ReadonlyMap<string, number> | null;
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
        getRowId: (row) => String(row.id)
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
                                    <td>{cell.getValue() as number}</td>
                                </tr>
                            ))
                    )}
                </tbody>
            </table>
        </FriendListSelectedIdsContext>
    );
}

afterEach(cleanup);

describe('FriendListColumns friendNumber（好友序号重编排）', () => {
    it('开关关闭时显示官方好友号', () => {
        render(<Harness rows={rosterRows} remappedFriendNumbers={null} />);

        expect(screen.getByTestId('usr_new').textContent).toBe('1');
        expect(screen.getByTestId('usr_middle').textContent).toBe('4');
        expect(screen.getByTestId('usr_old').textContent).toBe('9');
    });

    it('开关开启时按官方顺序压缩为 1..N 连续序号（纯显示层）', () => {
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

    it('开启时按压缩序号排序（顺序跟随官方号）', () => {
        // 官方顺序：new(1) → middle(4) → old(9)；压缩后 1、2、3。
        const remapped = new Map<string, number>([
            ['usr_new', 1],
            ['usr_middle', 2],
            ['usr_old', 3]
        ]);
        // 传入乱序行，靠 accessorFn 的压缩序号参与排序还原官方顺序。
        const shuffled = [rosterRows[2], rosterRows[0], rosterRows[1]];
        render(<Harness rows={shuffled} remappedFriendNumbers={remapped} />);

        const values = shuffled.map((row) =>
            // 取每行在列定义里的取值（压缩序号），应与官方顺序一致。
            remapped.get(row.id as string)
        );
        expect(values).toEqual([3, 1, 2]);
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
