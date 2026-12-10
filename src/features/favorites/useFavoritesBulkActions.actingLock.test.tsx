// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 批量写命令的「聚焦账号」身份（acting）。
 *
 * 后端 `remove_favorites_selection` / transfer 的动作身份是**命令级尾参**
 * （第 2 位，`OwnerId | null`）：聚焦非活跃账号时必须带上该账号 id，
 * `null` = 主会话。这里断言命令确实发出、且结果照常落到 UI（清选中项 / 弹 toast）
 * —— 聚焦副号时不再提前 return。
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

function renderBulkActions(setSelectedKeys = vi.fn()) {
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
            setSelectedKeys
        })
    );
}

beforeEach(() => {
    vi.clearAllMocks();
    mocks.confirm.mockResolvedValue({ ok: true });
    mocks.appFavoritesRemoveSelection.mockResolvedValue({
        failed: 0,
        items: [{ key: selectedItem.key, state: 'removed' }],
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

describe('bulk favorites acting identity', () => {
    it('runs bulk remove and transfer as the focused account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        // acting 时后端返回的 owner 是**聚焦账号**，不是会话账号。
        mocks.appFavoritesRemoveSelection.mockResolvedValue({
            failed: 0,
            items: [{ key: selectedItem.key, state: 'removed' }],
            ownerUserId: 'usr_other',
            succeeded: 1
        });
        const setSelectedKeys = vi.fn();
        const { result } = renderBulkActions(setSelectedKeys);

        await act(async () => {
            await result.current.bulkRemoveSelection();
        });
        await act(async () => {
            await result.current.bulkMoveSelection(targetGroup);
        });
        await act(async () => {
            await result.current.bulkCopySelection(targetGroup);
        });

        expect(mocks.appFavoritesRemoveSelection).toHaveBeenCalledTimes(1);
        expect(mocks.appFavoritesRemoveSelection).toHaveBeenCalledWith(
            {
                kind: 'friend',
                items: [
                    {
                        key: selectedItem.key,
                        source: 'remote',
                        entityId: 'usr_friend',
                        groupId: null
                    }
                ]
            },
            'usr_other'
        );
        expect(mocks.appFavoritesTransferSelection).toHaveBeenCalledTimes(2);
        expect(mocks.appFavoritesTransferSelection).toHaveBeenLastCalledWith(
            { batches: expect.any(Array) },
            'usr_other'
        );
        // acting 时不能拿会话账号比对 owner —— 选中项要清、toast 要弹。
        const deselect = setSelectedKeys.mock.calls[0]?.[0];
        expect(typeof deselect).toBe('function');
        expect(deselect([selectedItem.key, 'remote:group:usr_kept'])).toEqual([
            'remote:group:usr_kept'
        ]);
        expect(mocks.toastAdd).toHaveBeenCalledWith({
            title: 'view.favorite.success.selected_favorites_removed',
            type: 'success'
        });
        expect(mocks.toastAdd).not.toHaveBeenCalledWith(
            expect.objectContaining({ type: 'error' })
        );
    });

    it('surfaces backend errors while focused on another account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        mocks.appFavoritesRemoveSelection.mockRejectedValue(
            new Error('该账号凭据已过期，请重新登录')
        );
        const { result } = renderBulkActions();

        await act(async () => {
            await result.current.bulkRemoveSelection();
        });

        expect(mocks.toastAdd).toHaveBeenCalledWith({
            title: '该账号凭据已过期，请重新登录',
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
        expect(mocks.appFavoritesRemoveSelection).toHaveBeenLastCalledWith(
            expect.any(Object),
            null
        );
        expect(mocks.appFavoritesTransferSelection).toHaveBeenCalledTimes(1);
        expect(mocks.appFavoritesTransferSelection).toHaveBeenLastCalledWith(
            { batches: expect.any(Array) },
            null
        );
    });

    it('runs the commands while focusing the session account itself', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_self');
        const { result } = renderBulkActions();

        await act(async () => {
            await result.current.bulkRemoveSelection();
        });

        expect(mocks.appFavoritesRemoveSelection).toHaveBeenCalledTimes(1);
        expect(mocks.appFavoritesRemoveSelection).toHaveBeenLastCalledWith(
            expect.any(Object),
            null
        );
    });

    it('keeps the session-scope guard when not acting', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        // 聚焦会话账号自己：acting 为 null，走主会话路径。
        focusOwnerScopeAccount('usr_self');
        // 后端返回了别的账号的 owner：主会话路径必须继续静默丢弃（零回归）。
        mocks.appFavoritesRemoveSelection.mockResolvedValue({
            failed: 0,
            items: [{ key: selectedItem.key, state: 'removed' }],
            ownerUserId: 'usr_other',
            succeeded: 1
        });
        const setSelectedKeys = vi.fn();
        const { result } = renderBulkActions(setSelectedKeys);

        await act(async () => {
            await result.current.bulkRemoveSelection();
        });

        expect(setSelectedKeys).not.toHaveBeenCalled();
        expect(mocks.toastAdd).not.toHaveBeenCalled();
    });
});
