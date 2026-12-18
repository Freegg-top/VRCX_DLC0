// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    appRoomMutualCountsGet: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', async (importOriginal) => {
    const actual =
        await importOriginal<typeof import('@/platform/tauri/bindings')>();
    return {
        ...actual,
        commands: {
            ...actual.commands,
            appRoomMutualCountsGet: mocks.appRoomMutualCountsGet
        }
    };
});

// 只关心 rowsWithBadges：列、工具栏与行渲染换成最小实现
vi.mock('./PlayerListColumns', () => ({ usePlayerListColumns: () => [] }));
vi.mock('./PlayerListToolbar', () => ({ PlayerListToolbar: () => null }));
vi.mock('./PlayerListViewParts', () => ({
    PlayerListEmptyState: () => null,
    PlayerListRows: ({ table }: { table: AppTable<PlayerListRow> }) => (
        <tbody>
            {table.getRowModel().rows.map((row) => (
                <tr
                    key={row.id}
                    data-testid={row.original.userId}
                    data-mutual-friends={String(
                        row.original.mutualBadges?.friends ?? ''
                    )}
                />
            ))}
        </tbody>
    ),
    PlayerListTableShell: ({ children }: { children: ReactNode }) => (
        <table>{children}</table>
    )
}));

import type { AppTable } from '@/components/data-table/appTable';
import { usePreferencesStore } from '@/state/preferencesStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import type { PlayerListRow } from '../playerListTypes';
import { PlayerListTableSection } from './PlayerListTableSection';

function row(
    userId: string,
    extra: Partial<PlayerListRow> = {}
): PlayerListRow {
    return {
        userId,
        displayName: userId,
        isFriend: false,
        isCurrentUser: false,
        ...extra
    } as PlayerListRow;
}

const ROWS = [
    row('usr_self', { isCurrentUser: true }),
    row('usr_friend', { isFriend: true }),
    row('usr_stranger')
];

beforeEach(() => {
    localStorage.clear();
    usePreferencesStore.getState().hydratePreferences({});
    useRuntimeStore.setState((state) => ({
        auth: { ...state.auth, currentUserId: 'usr_self' }
    }));
    mocks.appRoomMutualCountsGet.mockReset();
    mocks.appRoomMutualCountsGet.mockImplementation(
        ({ userIds }: { userIds: string[] }) =>
            Promise.resolve([
                {
                    userId: userIds[0],
                    friends: 4,
                    groups: 2,
                    optedOut: false
                }
            ])
    );
});

afterEach(() => {
    cleanup();
});

describe('PlayerListTableSection mutual badges', () => {
    it('hands friend rows the badges from the hook result and nothing to the current user', async () => {
        render(
            <PlayerListTableSection
                detail=""
                filterContextKey="wrld_room:1"
                filteredRows={ROWS}
                isGameRunning
                isPlayerListSourceUnavailable={false}
                loadStatus="idle"
                onOpenPlayer={() => {}}
                parsedLocation={{}}
                playerSourceRows={[]}
            />
        );

        // 好友与非好友都拿到角标（防止以后又被改回排除好友）
        await waitFor(() =>
            expect(
                screen
                    .getByTestId('usr_friend')
                    .getAttribute('data-mutual-friends')
            ).toBe('4')
        );
        expect(
            screen
                .getByTestId('usr_stranger')
                .getAttribute('data-mutual-friends')
        ).toBe('4');
        expect(mocks.appRoomMutualCountsGet).toHaveBeenCalledWith({
            userIds: ['usr_friend']
        });

        // 自己不查询、不显示
        expect(mocks.appRoomMutualCountsGet).not.toHaveBeenCalledWith({
            userIds: ['usr_self']
        });
        expect(
            screen.getByTestId('usr_self').getAttribute('data-mutual-friends')
        ).toBe('');
    });
});
