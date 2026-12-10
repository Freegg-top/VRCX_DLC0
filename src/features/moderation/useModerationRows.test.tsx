// @vitest-environment jsdom

import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

const mocks = vi.hoisted(() => ({
    refreshModerationSync: vi.fn(),
    getAllLocalModerations: vi.fn()
}));

vi.mock('@/services/moderationSyncService', () => ({
    refreshModerationSync: mocks.refreshModerationSync,
    updateModerationSync: vi.fn()
}));

vi.mock('@/repositories/vrchatModerationRepository', () => ({
    default: { getAllLocalModerations: mocks.getAllLocalModerations }
}));

import { useModerationRows } from './useModerationRows';

const ENDPOINT = 'https://api.example.test/api/1';

function remoteRow(overrides: Record<string, unknown> = {}) {
    return {
        id: 'pmod_1',
        type: 'interactOff',
        sourceUserId: 'usr_self',
        sourceDisplayName: 'Self',
        targetUserId: 'usr_target',
        targetDisplayName: 'Target User',
        created: '2026-07-08T02:07:00.000Z',
        ...overrides
    };
}

function localRow(overrides: Record<string, unknown> = {}) {
    return {
        userId: 'usr_target',
        updatedAt: '2026-07-08T02:07:00.000Z',
        displayName: 'Target User',
        block: true,
        mute: false,
        ...overrides
    };
}

describe('useModerationRows scope', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.refreshModerationSync.mockResolvedValue({ rows: [] });
        mocks.getAllLocalModerations.mockResolvedValue([]);
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        useRuntimeStore.setState((state) => ({
            auth: {
                ...state.auth,
                currentUserId: 'usr_self',
                currentUserDisplayName: 'Self',
                currentUserEndpoint: ENDPOINT
            }
        }));
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
    });

    it('lists the remote rows of the session account', async () => {
        mocks.refreshModerationSync.mockResolvedValue({
            rows: [remoteRow(), remoteRow({ id: 'pmod_2', type: 'unblock' })]
        });

        const { result } = renderHook(() => useModerationRows());

        await waitFor(() => expect(result.current.rows).toHaveLength(2));
        expect(mocks.refreshModerationSync).toHaveBeenCalledWith(
            { userId: 'usr_self', endpoint: ENDPOINT },
            null
        );
        // 主数据源是远端：本地分表不参与。
        expect(mocks.getAllLocalModerations).not.toHaveBeenCalled();
        expect(result.current.rows.map((row) => row.type)).toEqual([
            'interactOff',
            'unblock'
        ]);
    });

    it('refreshes the focused account instead of the active one', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        mocks.refreshModerationSync.mockResolvedValue({
            rows: [remoteRow({ sourceUserId: 'usr_other' })]
        });

        const { result } = renderHook(() => useModerationRows());

        await waitFor(() => expect(result.current.rows).toHaveLength(1));
        expect(mocks.refreshModerationSync).toHaveBeenCalledWith(
            { userId: 'usr_other', endpoint: ENDPOINT },
            'usr_other'
        );
        expect(mocks.getAllLocalModerations).not.toHaveBeenCalled();
        expect(result.current.currentUserId).toBe('usr_other');
    });

    it('re-queries when the account scope changes', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        renderHook(() => useModerationRows());
        await waitFor(() =>
            expect(mocks.refreshModerationSync).toHaveBeenCalledTimes(1)
        );

        focusOwnerScopeAccount('usr_other');
        await waitFor(() =>
            expect(mocks.refreshModerationSync).toHaveBeenCalledTimes(2)
        );
        expect(mocks.refreshModerationSync).toHaveBeenLastCalledWith(
            { userId: 'usr_other', endpoint: ENDPOINT },
            'usr_other'
        );
    });

    it('does not re-query for single-account users', async () => {
        renderHook(() => useModerationRows());
        await waitFor(() =>
            expect(mocks.refreshModerationSync).toHaveBeenCalledTimes(1)
        );

        focusOwnerScopeAccount('usr_other');
        await new Promise((resolve) => setTimeout(resolve, 20));

        expect(mocks.refreshModerationSync).toHaveBeenCalledTimes(1);
    });

    it('falls back to the local snapshot when the remote refresh fails', async () => {
        mocks.refreshModerationSync.mockRejectedValue(
            new Error('该账号凭据已过期，请重新登录')
        );
        mocks.getAllLocalModerations.mockResolvedValue([
            localRow({ block: true, mute: true })
        ]);

        const { result } = renderHook(() => useModerationRows());

        await waitFor(() => expect(result.current.rows).toHaveLength(2));
        expect(mocks.getAllLocalModerations).toHaveBeenCalledWith('usr_self');
        expect(result.current.rows.map((row) => row.type)).toEqual([
            'block',
            'mute'
        ]);
        expect(result.current.loadStatus).toBe('ready');
        expect(result.current.detail).toBe('该账号凭据已过期，请重新登录');
    });

    it('fails the page when the refresh fails and there is no local snapshot', async () => {
        mocks.refreshModerationSync.mockRejectedValue(new Error('boom'));
        mocks.getAllLocalModerations.mockResolvedValue([]);

        const { result } = renderHook(() => useModerationRows());

        await waitFor(() => expect(result.current.loadStatus).toBe('error'));
        expect(result.current.rows).toEqual([]);
        expect(result.current.detail).toBe('boom');
    });

    it('fails the page when the local fallback cannot be read', async () => {
        mocks.refreshModerationSync.mockRejectedValue(new Error('boom'));
        mocks.getAllLocalModerations.mockRejectedValue(new Error('local boom'));

        const { result } = renderHook(() => useModerationRows());

        await waitFor(() => expect(result.current.loadStatus).toBe('error'));
        expect(result.current.rows).toEqual([]);
        expect(result.current.detail).toBe('local boom');
    });
});
