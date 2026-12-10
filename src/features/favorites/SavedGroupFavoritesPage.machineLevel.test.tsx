// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 收藏群组（机器级功能）的行为测试。
 *
 * 用户定案（2026-12-11）：收藏群组是 VRCX 自己的功能，不是 VRChat 账号的功能 ——
 * 不区分单账号还是多账号，聚合态与聚焦态展示、写入完全一致。
 *
 * 覆盖三条语义：
 * - 聚合态（多账号 UI 可见且未聚焦）：四个写命令照常发出，且**不带 actingUserId**；
 * - 聚焦态：同样不带 actingUserId（后端输入结构没有该字段，传了会被静默丢弃）；
 * - 单账号：零变化。
 *
 * 页面在三种状态下都必须渲染同一个主体（没有账号绑定门）。
 */

const commandMocks = vi.hoisted(() => ({
    appSavedGroupCollectionCreate: vi.fn(),
    appSavedGroupCollectionDelete: vi.fn(),
    appSavedGroupFavoriteAdd: vi.fn(),
    appSavedGroupFavoriteRemove: vi.fn(),
    appSavedGroupFavoritesGet: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: commandMocks
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: vi.fn() }
}));

vi.mock('@/components/groups/GroupCard', () => ({
    GroupCard: () => null
}));

vi.mock('@/ui/shadcn/resizable', () => ({
    ResizablePanelGroup: ({ children }: { children?: ReactNode }) => (
        <div>{children}</div>
    ),
    ResizablePanel: ({ children }: { children?: ReactNode }) => (
        <div>{children}</div>
    ),
    ResizableHandle: () => <hr />
}));

vi.mock('./components/FavoritesGroupRail', () => ({
    GroupRailSection: () => <div data-testid="saved-group-rail" />
}));

import {
    addSavedGroupFavorite,
    createSavedGroupCollection,
    deleteSavedGroupCollection,
    removeSavedGroupFavorite
} from '@/services/savedGroupFavoritesService';
import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { SavedGroupFavoritesPage } from './SavedGroupFavoritesPage';

const ENDPOINT = 'https://api.vrchat.cloud/api/1';

async function runAllWrites() {
    await createSavedGroupCollection('Favorites');
    await deleteSavedGroupCollection('col_1');
    await addSavedGroupFavorite({ collectionId: 'col_1', groupId: 'grp_a' });
    await removeSavedGroupFavorite('grp_a');
}

function expectPlainWrites() {
    expect(commandMocks.appSavedGroupCollectionCreate).toHaveBeenCalledWith({
        name: 'Favorites'
    });
    expect(commandMocks.appSavedGroupCollectionDelete).toHaveBeenCalledWith({
        collectionId: 'col_1'
    });
    expect(commandMocks.appSavedGroupFavoriteAdd).toHaveBeenCalledWith({
        collectionId: 'col_1',
        groupId: 'grp_a'
    });
    expect(commandMocks.appSavedGroupFavoriteRemove).toHaveBeenCalledWith({
        groupId: 'grp_a'
    });
}

describe('saved group favorites (machine level)', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        useRuntimeStore.getState().resetRuntimeState();
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: 'usr_self',
            currentUserEndpoint: ENDPOINT
        });
        vi.resetAllMocks();
        commandMocks.appSavedGroupCollectionCreate.mockResolvedValue(1);
        commandMocks.appSavedGroupCollectionDelete.mockResolvedValue(1);
        commandMocks.appSavedGroupFavoriteAdd.mockResolvedValue(1);
        commandMocks.appSavedGroupFavoriteRemove.mockResolvedValue(1);
        commandMocks.appSavedGroupFavoritesGet.mockResolvedValue({
            collections: []
        });
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        useRuntimeStore.getState().resetRuntimeState();
    });

    it('writes without an acting account in the aggregate view', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        await runAllWrites();

        expectPlainWrites();
    });

    it('writes without an acting account while focused on another account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeSessionStateStore.getState().setRuntimeSessionState({
            activeAccountUserId: 'usr_self',
            onlineAccountIds: ['usr_self', 'usr_other'],
            source: 'command'
        });
        focusOwnerScopeAccount('usr_other');

        await runAllWrites();

        expectPlainWrites();
    });

    it('leaves single-account writes unchanged', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        await runAllWrites();

        expectPlainWrites();
    });

    it('renders the page body and reads machine-level data in the aggregate view', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        render(<SavedGroupFavoritesPage />);

        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).toBeNull();
        expect(screen.getByTestId('saved-group-rail')).toBeTruthy();
        await waitFor(() =>
            expect(
                commandMocks.appSavedGroupFavoritesGet
            ).toHaveBeenCalledTimes(1)
        );
    });

    it('renders the same page body for focused and single-account users', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        const focused = render(<SavedGroupFavoritesPage />);
        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).toBeNull();
        expect(screen.getByTestId('saved-group-rail')).toBeTruthy();
        await waitFor(() =>
            expect(commandMocks.appSavedGroupFavoritesGet).toHaveBeenCalled()
        );
        focused.unmount();

        commandMocks.appSavedGroupFavoritesGet.mockClear();
        focusOwnerScopeAccount(null);
        seedOwnerScopeAccounts(['usr_self']);
        render(<SavedGroupFavoritesPage />);
        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).toBeNull();
        expect(screen.getByTestId('saved-group-rail')).toBeTruthy();
        await waitFor(() =>
            expect(commandMocks.appSavedGroupFavoritesGet).toHaveBeenCalled()
        );
    });
});
