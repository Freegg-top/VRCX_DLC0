// @vitest-environment jsdom

import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GameLogRow } from '@/components/game-log/gameLogTypes';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';

const mocks = vi.hoisted(() => ({
    deleteGameLogEntry: vi.fn(),
    confirm: vi.fn(),
    toastAdd: vi.fn()
}));

vi.mock('@/repositories/gameLogRepository', () => ({
    default: {
        deleteGameLogEntry: mocks.deleteGameLogEntry,
        deleteGameLogInstance: vi.fn(),
        deleteGameLogInstanceByInstanceId: vi.fn()
    }
}));

vi.mock('@/state/modalStore', () => ({
    useModalStore: <T,>(selector: (state: { confirm: unknown }) => T): T =>
        selector({ confirm: mocks.confirm })
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: mocks.toastAdd }
}));

import { useGameLogRowActions } from './useGameLogRowActions';

const row = {
    type: 'VideoPlay',
    rowId: 12,
    created_at: '2026-01-02T03:04:05.000Z',
    displayName: 'Video',
    userId: 'usr_friend'
} as GameLogRow;

function seedAccounts(focusedUserId: string | null) {
    useMultiAccountStore.setState({ enabled: true });
    useAccountRegistryStore.setState({
        accounts: [{ userId: 'usr_self' }, { userId: 'usr_other' }] as never,
        order: ['usr_self', 'usr_other']
    });
    useAccountScopeStore.setState({ focusedUserId });
}

describe('useGameLogRowActions', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.deleteGameLogEntry.mockResolvedValue(undefined);
        useMultiAccountStore.setState({ enabled: true });
        useAccountRegistryStore.setState({ accounts: [], order: [] });
        useAccountScopeStore.setState({ focusedUserId: null });
    });

    afterEach(cleanup);

    it('deletes a row for single-account users', async () => {
        const { result } = renderHook(() =>
            useGameLogRowActions({ removeRowByKey: vi.fn() })
        );

        await result.current.deleteGameLogRow(row, { skipConfirm: true });

        expect(mocks.deleteGameLogEntry).toHaveBeenCalledWith(row);
    });

    it('deletes a row when an account is focused', async () => {
        seedAccounts('usr_other');
        const { result } = renderHook(() =>
            useGameLogRowActions({ removeRowByKey: vi.fn() })
        );

        await result.current.deleteGameLogRow(row, { skipConfirm: true });

        expect(mocks.deleteGameLogEntry).toHaveBeenCalledWith(row);
    });

    it('refuses to delete a row in aggregate mode', async () => {
        seedAccounts(null);
        const { result } = renderHook(() =>
            useGameLogRowActions({ removeRowByKey: vi.fn() })
        );

        await result.current.deleteGameLogRow(row, { skipConfirm: true });

        expect(mocks.deleteGameLogEntry).not.toHaveBeenCalled();
        expect(mocks.confirm).not.toHaveBeenCalled();
    });
});
