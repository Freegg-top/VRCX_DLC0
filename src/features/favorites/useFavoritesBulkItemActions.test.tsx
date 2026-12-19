// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi,
    type Mock
} from 'vitest';

/**
 * 多选模式批量操作（移动 / 删除）的**逐条**执行器。
 *
 * 覆盖：逐条调用单条操作的同一底层命令、一条失败不影响其它条、结束后只弹一条
 * 「成功 N 个，失败 M 个」汇总、删除必须先过确认对话框。
 */

const mocks = vi.hoisted(() => ({
    appFavoritesTransferSelection: vi.fn(),
    confirm: vi.fn(),
    toastAdd: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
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
import { resetOwnerScopeStores } from '@/test/ownerScopeFixtures';

import type { FavoriteGroupView, FavoriteItem } from './favoritesTypes';
import { useFavoritesBulkItemActions } from './useFavoritesBulkItemActions';

const ENDPOINT = 'https://api.vrchat.cloud/api/1';

const sourceGroup: FavoriteGroupView = {
    key: 'remote:worlds',
    source: 'remote',
    label: 'Worlds',
    name: 'worlds',
    type: 'world'
};

const targetGroup: FavoriteGroupView = {
    key: 'local:7',
    source: 'local',
    label: 'Local picks'
};

function worldItem(id: string, overrides: Partial<FavoriteItem> = {}) {
    return {
        key: `remote:worlds:${id}`,
        id,
        kind: 'world',
        source: 'remote',
        groupKey: 'remote:worlds',
        groupLabel: 'Worlds',
        title: `World ${id}`,
        ...overrides
    } satisfies FavoriteItem;
}

const items = [worldItem('wrld_a'), worldItem('wrld_b'), worldItem('wrld_c')];

function transferResult(
    key: string,
    status: 'moved' | 'restoredToSource' = 'moved'
) {
    return {
        total: 1,
        succeeded: status === 'moved' ? 1 : 0,
        failed: status === 'moved' ? 0 : 1,
        localChanged: true,
        remoteChanged: true,
        items: [
            {
                key,
                entityId: key.split(':').pop() || '',
                status,
                stage: 'moveLocal',
                message: status === 'moved' ? '' : 'rolled back',
                remoteFavorite: null,
                localAffected: 1
            }
        ],
        lastError: null
    };
}

type SetSelectedKeys = (
    value: string[] | ((current: string[]) => string[])
) => void;
type ItemRemover = (
    item: FavoriteItem,
    options?: { silent?: boolean }
) => Promise<boolean>;

function renderBulkItemActions(
    overrides: {
        selectedContentItems?: FavoriteItem[];
        setSelectedKeys?: Mock<SetSelectedKeys>;
        removeLocalFavorite?: Mock<ItemRemover>;
        removeRemoteFavorite?: Mock<ItemRemover>;
    } = {}
) {
    const setSelectedKeys =
        overrides.setSelectedKeys ?? vi.fn<SetSelectedKeys>();
    const removeLocalFavorite =
        overrides.removeLocalFavorite ?? vi.fn<ItemRemover>();
    const removeRemoteFavorite =
        overrides.removeRemoteFavorite ?? vi.fn<ItemRemover>();
    const result = renderHook(() =>
        useFavoritesBulkItemActions({
            kind: 'world',
            localGroups: [targetGroup],
            remoteGroups: [sourceGroup],
            removeLocalFavorite,
            removeRemoteFavorite,
            selectedContentItems: overrides.selectedContentItems ?? items,
            setSelectedKeys
        })
    );
    return {
        ...result,
        removeLocalFavorite,
        removeRemoteFavorite,
        setSelectedKeys
    };
}

function deselectedKeys(setSelectedKeys: Mock<SetSelectedKeys>) {
    const updater = setSelectedKeys.mock.calls.at(-1)?.[0];
    expect(typeof updater).toBe('function');
    if (typeof updater !== 'function') {
        return items.map((item) => item.key);
    }
    return updater(items.map((item) => item.key));
}

beforeEach(() => {
    vi.clearAllMocks();
    mocks.confirm.mockResolvedValue({ ok: true });
    mocks.appFavoritesTransferSelection.mockImplementation(
        async (input: { batches: { items: { key: string }[] }[] }) =>
            transferResult(input.batches[0].items[0].key)
    );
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

describe('bulk move item by item', () => {
    it('moves every selected world with its own command call and summarizes', async () => {
        const { result, setSelectedKeys } = renderBulkItemActions();

        await act(async () => {
            await result.current.bulkMoveSelectionItemByItem(targetGroup);
        });

        expect(mocks.appFavoritesTransferSelection).toHaveBeenCalledTimes(3);
        for (const [index, item] of items.entries()) {
            const [input, actingUserId] =
                mocks.appFavoritesTransferSelection.mock.calls[index];
            expect(actingUserId).toBeNull();
            expect(input.batches).toHaveLength(1);
            expect(input.batches[0].mode).toBe('move');
            expect(input.batches[0].kind).toBe('world');
            expect(input.batches[0].source).toEqual({
                location: 'remote',
                group: 'worlds'
            });
            expect(input.batches[0].target).toEqual({
                location: 'local',
                group: 'local:7',
                favoriteType: null
            });
            expect(
                input.batches[0].items.map(
                    (entry: { key: string }) => entry.key
                )
            ).toEqual([item.key]);
        }
        expect(mocks.toastAdd).toHaveBeenCalledTimes(1);
        expect(mocks.toastAdd).toHaveBeenCalledWith({
            type: 'success',
            title: 'view.favorite.bulk.result_summary'
        });
        // 成功的条目从选择里摘掉。
        expect(deselectedKeys(setSelectedKeys)).toEqual([]);
    });

    it('keeps moving the remaining worlds when one fails and reports both counts', async () => {
        mocks.appFavoritesTransferSelection.mockImplementation(
            async (input: { batches: { items: { key: string }[] }[] }) => {
                const key = input.batches[0].items[0].key;
                if (key.endsWith('wrld_b')) {
                    throw new Error('network down');
                }
                return transferResult(key);
            }
        );
        const { result, setSelectedKeys } = renderBulkItemActions();

        await act(async () => {
            await result.current.bulkMoveSelectionItemByItem(targetGroup);
        });

        expect(mocks.appFavoritesTransferSelection).toHaveBeenCalledTimes(3);
        expect(mocks.toastAdd).toHaveBeenCalledTimes(1);
        expect(mocks.toastAdd).toHaveBeenCalledWith({
            type: 'error',
            title: 'view.favorite.bulk.result_summary',
            description: 'World wrld_b: network down'
        });
        // 只有失败的那条留在选择里。
        expect(deselectedKeys(setSelectedKeys)).toEqual([
            'remote:worlds:wrld_b'
        ]);
    });

    it('counts a rolled-back move as a failure', async () => {
        mocks.appFavoritesTransferSelection.mockImplementation(
            async (input: { batches: { items: { key: string }[] }[] }) =>
                transferResult(
                    input.batches[0].items[0].key,
                    input.batches[0].items[0].key.endsWith('wrld_c')
                        ? 'restoredToSource'
                        : 'moved'
                )
        );
        const { result, setSelectedKeys } = renderBulkItemActions();

        await act(async () => {
            await result.current.bulkMoveSelectionItemByItem(targetGroup);
        });

        expect(mocks.toastAdd).toHaveBeenCalledWith({
            type: 'error',
            title: 'view.favorite.bulk.result_summary',
            description: 'World wrld_c: rolled back'
        });
        expect(deselectedKeys(setSelectedKeys)).toEqual([
            'remote:worlds:wrld_c'
        ]);
    });
});

describe('bulk delete item by item', () => {
    it('asks for confirmation and deletes each world through the single-item path', async () => {
        const { result, removeRemoteFavorite, setSelectedKeys } =
            renderBulkItemActions();
        removeRemoteFavorite.mockResolvedValue(true);

        await act(async () => {
            await result.current.bulkDeleteSelectionItemByItem();
        });

        expect(mocks.confirm).toHaveBeenCalledTimes(1);
        expect(mocks.confirm).toHaveBeenCalledWith(
            expect.objectContaining({
                title: 'view.favorite.bulk.delete_confirm_title_world',
                destructive: true,
                confirmText: 'common.actions.delete',
                cancelText: 'common.actions.cancel'
            })
        );
        expect(removeRemoteFavorite).toHaveBeenCalledTimes(3);
        expect(
            removeRemoteFavorite.mock.calls.map(([item]) => item.key)
        ).toEqual(items.map((item) => item.key));
        // 逐条走单条删除的静默入口（不弹单条确认 / 单条 toast）。
        expect(removeRemoteFavorite.mock.calls[0][1]).toEqual({ silent: true });
        expect(mocks.toastAdd).toHaveBeenCalledTimes(1);
        expect(mocks.toastAdd).toHaveBeenCalledWith({
            type: 'success',
            title: 'view.favorite.bulk.result_summary'
        });
        expect(deselectedKeys(setSelectedKeys)).toEqual([]);
    });

    it('deletes nothing when the confirmation is cancelled', async () => {
        mocks.confirm.mockResolvedValue({ ok: false });
        const { result, removeRemoteFavorite } = renderBulkItemActions();
        removeRemoteFavorite.mockResolvedValue(true);

        await act(async () => {
            await result.current.bulkDeleteSelectionItemByItem();
        });

        expect(mocks.confirm).toHaveBeenCalledTimes(1);
        expect(removeRemoteFavorite).not.toHaveBeenCalled();
        expect(mocks.toastAdd).not.toHaveBeenCalled();
    });

    it('routes local worlds to the local remover and keeps going when one fails', async () => {
        const localItem = worldItem('wrld_local', {
            key: 'local:7:wrld_local',
            source: 'local',
            groupKey: 'local:7',
            groupLabel: 'Local picks'
        });
        const { result, removeLocalFavorite, removeRemoteFavorite } =
            renderBulkItemActions({
                selectedContentItems: [items[0], localItem, items[2]]
            });
        removeRemoteFavorite.mockResolvedValue(true);
        removeLocalFavorite.mockRejectedValue(new Error('db locked'));

        await act(async () => {
            await result.current.bulkDeleteSelectionItemByItem();
        });

        expect(removeRemoteFavorite).toHaveBeenCalledTimes(2);
        expect(removeLocalFavorite).toHaveBeenCalledTimes(1);
        expect(removeLocalFavorite.mock.calls[0][0].key).toBe(
            'local:7:wrld_local'
        );
        expect(mocks.toastAdd).toHaveBeenCalledTimes(1);
        expect(mocks.toastAdd).toHaveBeenCalledWith({
            type: 'error',
            title: 'view.favorite.bulk.result_summary',
            description: 'World wrld_local: db locked'
        });
    });
});
