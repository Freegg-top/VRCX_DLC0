// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 批量写命令的「聚焦账号」安全锁（临时，后端 acting 到位后解除）。
 *
 * 后端 `remove_favorites_selection` / transfer 还没接 actingUserId：聚焦非活跃账号时
 * 它们会静默写到会话账号。这里断言服务层在发命令前就拦下（UI 禁用只是可见性）。
 */

const mocks = vi.hoisted(() => ({
    appFavoritesRemoveSelection: vi.fn(),
    appFavoritesTransferSelection: vi.fn(),
    confirm: vi.fn(),
    toastAdd: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appFavoritesRemoveSelection: mocks.appFavoritesRemoveSelection,
        appFavoritesTransferSelection: mocks.appFavoritesTransferSelection
    }
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: mocks.toastAdd }
}));

vi.mock('@/state/modalStore', () => {
    const state = { confirm: mocks.confirm };
    const useModalStore = (selector?: (value: typeof state) => unknown) =>
        selector ? selector(state) : state;
    return { useModalStore };
});

import { useRuntimeStore } from '@/state/runtimeStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import type { FavoriteGroupView, FavoriteItem } from './favoritesTypes';
import { useFavoritesBulkActions } from './useFavoritesBulkActions';

const ENDPOINT = 'https://api.vrchat.cloud/api/1';
const LOCK_HINT = 'accounts.focused.acting_write_locked';

const selectedItem: FavoriteItem = {
    key: 'remote:group:usr_friend',
    id: 'usr_friend',
    kind: 'friend',
    source: 'remote',
    groupKey: 'remote:group',
    title: 'Friend'
};

const targetGroup: FavoriteGroupView = {
    key: 'remote:group_2',
    source: 'remote',
    label: 'Group 2',
    name: 'group_2',
    type: 'friend'
};

function renderBulkActions() {
    return renderHook(() =>
        useFavoritesBulkActions({
            currentEndpoint: ENDPOINT,
            kind: 'friend',
            localGroups: [],
            remoteFavoritesByObjectId: {},
            remoteGroups: [],
            selectedContentItems: [selectedItem],
            selectedGroupKey: 'remote:group',
            selectedSource: 'remote',
            setSelectedKeys: vi.fn()
        })
    );
}

beforeEach(() => {
    vi.clearAllMocks();
    mocks.confirm.mockResolvedValue({ ok: true });
    mocks.appFavoritesRemoveSelection.mockResolvedValue({
        failed: 0,
        items: [],
        ownerUserId: 'usr_self',
        succeeded: 1
    });
    mocks.appFavoritesTransferSelection.mockResolvedValue({
        batches: 0,
        failed: 0,
        items: [],
        lastError: null,
        localChanged: false,
        remoteChanged: false,
        succeeded: 1,
        total: 1
    });
    resetOwnerScopeStores();
    useRuntimeStore.getState().resetRuntimeState();
    useRuntimeStore.getState().setAuthBootstrap({
        currentUserId: 'usr_self',
        currentUserEndpoint: ENDPOINT
    });
});

afterEach(() => {
    resetOwnerScopeStores();
    useRuntimeStore.getState().resetRuntimeState();
});

describe('bulk favorites acting lock', () => {
    it('blocks bulk remove and transfer while focused on another account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        const { result } = renderBulkActions();

        await act(async () => {
            await result.current.bulkRemoveSelection();
        });
        await act(async () => {
            await result.current.bulkMoveSelection(targetGroup);
        });
        await act(async () => {
            await result.current.bulkCopySelection(targetGroup);
        });

        expect(mocks.appFavoritesRemoveSelection).not.toHaveBeenCalled();
        expect(mocks.appFavoritesTransferSelection).not.toHaveBeenCalled();
        expect(mocks.toastAdd).toHaveBeenCalledWith({
            title: LOCK_HINT,
            type: 'error'
        });
    });

    it('runs the commands for single-account users', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        const { result } = renderBulkActions();

        await act(async () => {
            await result.current.bulkRemoveSelection();
        });
        await act(async () => {
            await result.current.bulkMoveSelection(targetGroup);
        });

        expect(mocks.appFavoritesRemoveSelection).toHaveBeenCalledTimes(1);
        expect(mocks.appFavoritesTransferSelection).toHaveBeenCalledTimes(1);
    });

    it('runs the commands while focusing the session account itself', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_self');
        const { result } = renderBulkActions();

        await act(async () => {
            await result.current.bulkRemoveSelection();
        });

        expect(mocks.appFavoritesRemoveSelection).toHaveBeenCalledTimes(1);
    });
});
