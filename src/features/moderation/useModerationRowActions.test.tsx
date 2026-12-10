// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

const { mocks, runtimeState } = vi.hoisted(() => ({
    mocks: {
        confirm: vi.fn(),
        refreshModerationSync: vi.fn(),
        updateModerationSync: vi.fn()
    },
    runtimeState: {
        auth: {
            currentUserId: 'usr_self',
            currentUserEndpoint: 'https://api.example.test/api/1'
        }
    }
}));

vi.mock('@/services/dialogService', () => ({
    openUserDialog: vi.fn()
}));

vi.mock('@/services/moderationSyncService', () => ({
    refreshModerationSync: mocks.refreshModerationSync,
    updateModerationSync: mocks.updateModerationSync
}));

vi.mock('@/state/modalStore', () => ({
    useModalStore: <T,>(
        selector: (state: { confirm: typeof mocks.confirm }) => T
    ): T => selector({ confirm: mocks.confirm })
}));

vi.mock('@/state/runtimeStore', () => ({
    useRuntimeStore: Object.assign(
        <T,>(selector: (state: typeof runtimeState) => T): T =>
            selector(runtimeState),
        { getState: () => runtimeState }
    )
}));

import type { ModerationRow } from './moderationPageTypes';
import { useModerationRowActions } from './useModerationRowActions';

function row(overrides: Partial<ModerationRow> = {}): ModerationRow {
    return {
        id: 'usr_self:usr_target',
        sourceUserId: 'usr_self',
        sourceDisplayName: 'Current User',
        targetUserId: 'usr_target',
        targetDisplayName: 'Target User',
        type: 'block',
        created: '2026-07-08T02:07:00.000Z',
        ...overrides
    };
}

function renderActions() {
    const setRows = vi.fn();
    const reloadRows = vi.fn().mockResolvedValue([]);
    const hook = renderHook(() =>
        useModerationRowActions({
            setDetail: vi.fn(),
            setRows,
            reloadRows
        })
    );
    return { ...hook, reloadRows, setRows };
}

describe('useModerationRowActions', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        runtimeState.auth.currentUserId = 'usr_self';
        runtimeState.auth.currentUserEndpoint =
            'https://api.example.test/api/1';
        mocks.confirm.mockResolvedValue({ ok: true });
        mocks.updateModerationSync.mockResolvedValue({
            ownerUserId: 'usr_self'
        });
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
    });

    it('does not apply an old row after the endpoint changes during confirmation', async () => {
        let resolveConfirmation!: (result: { ok: boolean }) => void;
        mocks.confirm.mockReturnValueOnce(
            new Promise<{ ok: boolean }>((resolve) => {
                resolveConfirmation = resolve;
            })
        );
        const { result } = renderActions();

        await act(async () => {
            const action = result.current.handleDeleteModeration(row());
            runtimeState.auth.currentUserEndpoint =
                'https://api.other.test/api/1';
            resolveConfirmation({ ok: true });
            await action;
        });

        expect(mocks.updateModerationSync).not.toHaveBeenCalled();
        expect(mocks.refreshModerationSync).not.toHaveBeenCalled();
    });

    it('deletes as the focused account and reloads the scoped list', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        const reloaded = [row({ sourceUserId: 'usr_other', type: 'mute' })];
        const { result, reloadRows, setRows } = renderActions();
        reloadRows.mockResolvedValue(reloaded);

        await act(async () => {
            await result.current.handleDeleteModeration(
                row({ sourceUserId: 'usr_other' })
            );
        });

        expect(mocks.updateModerationSync).toHaveBeenCalledWith({
            targetUserId: 'usr_target',
            targetDisplayName: 'Target User',
            type: 'block',
            enabled: false,
            actingUserId: 'usr_other'
        });
        expect(reloadRows).toHaveBeenCalledTimes(1);
        expect(setRows).toHaveBeenCalledWith(reloaded);
    });

    it('omits actingUserId when the focused account is the session account', async () => {
        const { result } = renderActions();

        await act(async () => {
            await result.current.handleDeleteModeration(row());
        });

        expect(mocks.updateModerationSync).toHaveBeenCalledWith({
            targetUserId: 'usr_target',
            targetDisplayName: 'Target User',
            type: 'block',
            enabled: false
        });
    });

    it('refuses to delete a row without an owner', async () => {
        const { result } = renderActions();

        await act(async () => {
            await result.current.handleDeleteModeration(
                row({ sourceUserId: '' })
            );
        });

        expect(mocks.updateModerationSync).not.toHaveBeenCalled();
    });

    it('blocks deletion in the aggregate view as a service-level fallback', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        const { result } = renderActions();

        await act(async () => {
            await result.current.handleDeleteModeration(row());
        });

        expect(mocks.updateModerationSync).not.toHaveBeenCalled();
    });

    it('refuses to delete a row that no longer belongs to the view account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        const { result } = renderActions();

        await act(async () => {
            await result.current.handleDeleteModeration(row());
        });

        expect(mocks.updateModerationSync).not.toHaveBeenCalled();
    });
});
