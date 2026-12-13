// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AccountIdentity } from '@/shared/accounts/identity';

import type { FriendLogHistoryRowOutput } from '../bindings';
import { useMobileAccountScopeStore } from '../state/mobileAccountScopeStore';
import type { MobileScopeAccount } from '../state/mobileAccountScopeStore';
import { FriendLogPage } from './FriendLogPage';

const historyQuery = vi.fn();
const historyDelete = vi.fn();
const currentList = vi.fn();
const namesResolve = vi.fn();
const namesCancel = vi.fn();
let hostAvailable = true;

vi.mock('../bindings', () => ({
    commands: {
        appFriendLogHistoryQuery: (...args: unknown[]) => historyQuery(...args),
        appFriendLogHistoryDelete: (...args: unknown[]) =>
            historyDelete(...args),
        appFriendLogCurrentList: (...args: unknown[]) => currentList(...args),
        appFriendLogNamesResolve: (...args: unknown[]) => namesResolve(...args),
        appFriendLogNamesCancel: (...args: unknown[]) => namesCancel(...args)
    }
}));

vi.mock('../runtime/mobileHost', () => ({
    isMobileHostAvailable: () => hostAvailable,
    ensureMobileUserTables: () => Promise.resolve(),
    describeMobileCommandError: (error: unknown) =>
        error instanceof Error ? error.message : String(error ?? '').trim()
}));

vi.mock('@/state/runtimeStore', () => {
    const state = {
        auth: { currentUserId: 'usr_self', currentUserSnapshot: null }
    };
    const useRuntimeStore = (selector: (value: typeof state) => unknown) =>
        selector(state);
    useRuntimeStore.getState = () => state;
    return { useRuntimeStore };
});

function rawRow(
    overrides: Partial<FriendLogHistoryRowOutput> = {}
): FriendLogHistoryRowOutput {
    return {
        ownerUserId: 'usr_self',
        rowId: 10,
        sourceRowId: 10,
        createdAt: '2026-12-13T05:00:00.000Z',
        type: 'Friend',
        userId: 'usr_alice',
        displayName: 'Alice',
        previousDisplayName: '',
        trustLevel: '',
        previousTrustLevel: '',
        friendNumber: 1,
        ...overrides
    };
}

function scopeAccount(userId: string, isCurrent: boolean): MobileScopeAccount {
    return {
        userId,
        displayName: userId === 'usr_self' ? 'Self' : 'Other',
        username: userId,
        iconUrl: '',
        isCurrent,
        presenceState: 'offline',
        presenceStatusDescription: '',
        presenceLocation: '',
        friendCount: null,
        feedCount: null,
        unreadNotificationCount: null,
        syncStatus: null,
        syncMode: null
    };
}

function identity(userId: string, slot: 1 | 2): AccountIdentity {
    return {
        userId,
        slot,
        abbreviation: userId === 'usr_self' ? 'S' : 'O',
        abbreviationKind: 'latin'
    };
}

function hydrateScope(
    accounts: MobileScopeAccount[],
    focusedUserId: string | null = null,
    identitiesById: Record<string, AccountIdentity> = {}
): void {
    useMobileAccountScopeStore.getState().setSnapshot({
        multiAccountEnabled: true,
        accounts,
        order: accounts.map((account) => account.userId),
        identitiesById,
        rostersByOwner: {}
    });
    useMobileAccountScopeStore.getState().setFocusedUserId(focusedUserId);
}

function renderPage() {
    return render(
        <MemoryRouter initialEntries={['/friend-log']}>
            <FriendLogPage />
        </MemoryRouter>
    );
}

beforeEach(async () => {
    historyQuery.mockReset();
    historyDelete.mockReset();
    currentList.mockReset().mockResolvedValue([]);
    namesResolve.mockReset().mockResolvedValue([]);
    namesCancel.mockReset().mockResolvedValue(true);
    hostAvailable = true;
    const { resetMobileFriendLog } =
        await import('../runtime/mobileFriendLogController');
    resetMobileFriendLog();
    useMobileAccountScopeStore.getState().reset();
    hydrateScope([scopeAccount('usr_self', true)]);
});

afterEach(() => {
    cleanup();
});

describe('FriendLogPage', () => {
    it('renders the loaded rows with resolved names', async () => {
        historyQuery.mockResolvedValue([
            rawRow(),
            rawRow({
                userId: 'usr_bob',
                displayName: 'usr_bob',
                rowId: 11,
                sourceRowId: 11
            })
        ]);
        namesResolve.mockResolvedValue([
            { userId: 'usr_bob', displayName: 'Bob' }
        ]);

        renderPage();

        expect(await screen.findByText('Alice')).toBeTruthy();
        await waitFor(() => {
            expect(screen.getByText('Bob')).toBeTruthy();
        });
        expect(screen.getAllByText('friendlog.type.Friend')).toHaveLength(2);
    });

    it('shows the empty state when the account has no history', async () => {
        historyQuery.mockResolvedValue([]);

        renderPage();

        expect(await screen.findByText('friendlog.empty')).toBeTruthy();
    });

    it('shows a localized failure with the raw detail behind a toggle', async () => {
        historyQuery.mockRejectedValue(new Error('history table missing'));

        renderPage();

        expect(await screen.findByText('friendlog.error')).toBeTruthy();
        // 原始详情默认收起，点一下才展开。
        expect(screen.queryByText('history table missing')).toBeNull();
        await userEvent.click(screen.getByText('settings.error_detail_show'));
        expect(screen.getByText('history table missing')).toBeTruthy();
    });

    it('shows the host-unavailable state in a browser preview', async () => {
        hostAvailable = false;

        renderPage();

        expect(
            await screen.findByText('friendlog.host_unavailable')
        ).toBeTruthy();
        expect(historyQuery).not.toHaveBeenCalled();
    });

    it('merges every account and marks the row owner in aggregate mode', async () => {
        historyQuery.mockResolvedValue([
            rawRow({ ownerUserId: 'usr_other', sourceRowId: 7 })
        ]);
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            null,
            {
                usr_self: identity('usr_self', 1),
                usr_other: identity('usr_other', 2)
            }
        );

        renderPage();

        expect(await screen.findByText('Alice')).toBeTruthy();
        expect(historyQuery).toHaveBeenLastCalledWith(
            expect.objectContaining({ userId: 'usr_self' }),
            ['usr_self', 'usr_other']
        );
        const mark = screen.getByRole('img', { name: 'Other' });
        expect(mark.getAttribute('data-account-slot')).toBe('2');
    });

    it('reads only the focused account when another account is focused', async () => {
        historyQuery.mockResolvedValue([rawRow({ ownerUserId: 'usr_other' })]);
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other',
            {
                usr_self: identity('usr_self', 1),
                usr_other: identity('usr_other', 2)
            }
        );

        renderPage();

        expect(await screen.findByText('Alice')).toBeTruthy();
        expect(historyQuery).toHaveBeenLastCalledWith(
            expect.objectContaining({ userId: 'usr_other' }),
            ['usr_other']
        );
        // 聚焦态只有一种归属，不画账号标识。
        expect(screen.queryByRole('img', { name: 'Other' })).toBeNull();
    });

    it('deletes a row through the action sheet and its own owner', async () => {
        historyQuery.mockResolvedValue([
            rawRow({ ownerUserId: 'usr_other', sourceRowId: 7, rowId: 99 })
        ]);
        historyDelete.mockResolvedValue(1);
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            null,
            {
                usr_self: identity('usr_self', 1),
                usr_other: identity('usr_other', 2)
            }
        );

        renderPage();

        await userEvent.click(await screen.findByText('Alice'));
        await userEvent.click(screen.getByText('friendlog.row_actions.delete'));
        await userEvent.click(screen.getByText('friendlog.delete.confirm'));

        await waitFor(() => {
            expect(historyDelete).toHaveBeenCalledWith(
                'usr_other',
                expect.objectContaining({ rowId: 7, userId: 'usr_alice' })
            );
        });
        await waitFor(() => {
            expect(screen.queryByText('Alice')).toBeNull();
        });
    });

    it('explains a refused delete when the row owner is unknown', async () => {
        historyQuery.mockResolvedValue([
            rawRow({ ownerUserId: '', sourceRowId: 7 })
        ]);
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            null,
            {
                usr_self: identity('usr_self', 1),
                usr_other: identity('usr_other', 2)
            }
        );

        renderPage();

        await userEvent.click(await screen.findByText('Alice'));
        await userEvent.click(screen.getByText('friendlog.row_actions.delete'));
        await userEvent.click(screen.getByText('friendlog.delete.confirm'));

        expect(
            await screen.findByText('friendlog.delete.owner_missing')
        ).toBeTruthy();
        expect(historyDelete).not.toHaveBeenCalled();
    });

    it('applies the filters from the bottom sheet', async () => {
        historyQuery.mockResolvedValue([rawRow()]);

        renderPage();

        await screen.findByText('Alice');
        await userEvent.click(
            screen.getByRole('button', { name: 'friendlog.filter.button' })
        );
        await userEvent.click(
            screen.getByRole('button', { name: 'friendlog.type.Unfriend' })
        );
        await userEvent.click(screen.getByText('friendlog.filter.apply'));

        await waitFor(() => {
            expect(historyQuery).toHaveBeenLastCalledWith(
                expect.objectContaining({
                    types: ['Unfriend'],
                    cursor: null,
                    limit: 80
                }),
                null
            );
        });
    });
});
