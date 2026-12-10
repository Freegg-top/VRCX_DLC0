// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import type { MyAvatarsSource } from './myAvatarsTypes';
import { useMyAvatarsRows } from './useMyAvatarsRows';

const mocks = vi.hoisted(() => ({
    getMyAvatars: vi.fn(),
    getLicensedAvatars: vi.fn()
}));

vi.mock('@/repositories/myAvatarRepository', () => ({
    default: { getMyAvatars: mocks.getMyAvatars }
}));
vi.mock('@/repositories/vrchatEconomyRepository', () => ({
    default: { getLicensedAvatars: mocks.getLicensedAvatars }
}));

function changeAvatar(currentAvatar: string, previousAvatarSwapTime: number) {
    useRuntimeStore.setState((state) => ({
        auth: {
            ...state.auth,
            currentUserSnapshot: {
                ...state.auth.currentUserSnapshot,
                currentAvatar,
                $previousAvatarSwapTime: previousAvatarSwapTime
            }
        }
    }));
}

beforeEach(() => {
    resetOwnerScopeStores();
    useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
    mocks.getMyAvatars.mockReset().mockResolvedValue([]);
    mocks.getLicensedAvatars.mockReset().mockResolvedValue([]);
    useRuntimeStore.setState((state) => ({
        auth: { ...state.auth, currentUserId: 'usr_self' }
    }));
    changeAvatar('avtr_first', 10);
});

afterEach(() => {
    cleanup();
    resetOwnerScopeStores();
    useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
});

describe('useMyAvatarsRows', () => {
    it('does not reload licensed avatars on an avatar change after manual refresh', async () => {
        const { result, rerender } = renderHook(
            ({ source }: { source: MyAvatarsSource }) =>
                useMyAvatarsRows(source),
            { initialProps: { source: 'licensed' } }
        );
        await act(async () => {});
        await act(async () => result.current.refresh());
        expect(mocks.getLicensedAvatars).toHaveBeenCalledTimes(2);
        expect(mocks.getLicensedAvatars).toHaveBeenLastCalledWith({
            userId: 'usr_self',
            force: true
        });

        await act(async () => changeAvatar('avtr_second', 20));
        expect(mocks.getLicensedAvatars).toHaveBeenCalledTimes(2);
        expect(mocks.getMyAvatars).not.toHaveBeenCalled();

        await act(async () => rerender({ source: 'own' }));
        expect(mocks.getMyAvatars).toHaveBeenCalledExactlyOnceWith({
            currentAvatarId: 'avtr_second',
            previousAvatarSwapTime: 20
        });
    });

    it('continues refreshing owned avatar usage after an avatar change', async () => {
        renderHook(() => useMyAvatarsRows('own'));
        await act(async () => {});
        await act(async () => changeAvatar('avtr_second', 20));

        expect(mocks.getMyAvatars).toHaveBeenCalledTimes(2);
        expect(mocks.getMyAvatars).toHaveBeenLastCalledWith({
            currentAvatarId: 'avtr_second',
            previousAvatarSwapTime: 20
        });
        expect(mocks.getLicensedAvatars).not.toHaveBeenCalled();
    });

    it('reads licensed avatars for the focused account instead of the session one', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        renderHook(() => useMyAvatarsRows('licensed'));
        await act(async () => {});

        expect(mocks.getLicensedAvatars).toHaveBeenCalledWith({
            userId: 'usr_other',
            force: false
        });
    });

    it('drops the session account live swap inputs while acting as another account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        renderHook(() => useMyAvatarsRows('own'));
        await act(async () => {});

        expect(mocks.getMyAvatars).toHaveBeenCalledExactlyOnceWith({
            currentAvatarId: '',
            previousAvatarSwapTime: 0
        });
    });

    it('reloads when the focused account changes while the page stays open', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        const { rerender } = renderHook(() => useMyAvatarsRows('licensed'));
        await act(async () => {});
        expect(mocks.getLicensedAvatars).toHaveBeenCalledTimes(1);

        await act(async () => {
            focusOwnerScopeAccount('usr_self');
        });
        rerender();
        await act(async () => {});

        expect(mocks.getLicensedAvatars).toHaveBeenCalledTimes(2);
        expect(mocks.getLicensedAvatars).toHaveBeenLastCalledWith({
            userId: 'usr_self',
            force: false
        });
    });
});
