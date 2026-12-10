// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

import { SavedGroupFavoriteButton } from '@/components/dialogs/group-dialog/SavedGroupFavoriteButton';
import {
    addSavedGroupFavorite,
    createSavedGroupCollection,
    deleteSavedGroupCollection,
    removeSavedGroupFavorite
} from '@/services/savedGroupFavoritesService';
import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { SavedGroupFavoritesPage } from './SavedGroupFavoritesPage';

const LOCKED_MESSAGE = 'accounts.aggregate.actions_locked';

describe('saved group favorites aggregate lock', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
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
    });

    it('blocks all four write commands in the aggregate view', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        await expect(createSavedGroupCollection('Favorites')).rejects.toThrow(
            LOCKED_MESSAGE
        );
        await expect(deleteSavedGroupCollection('col_1')).rejects.toThrow(
            LOCKED_MESSAGE
        );
        await expect(
            addSavedGroupFavorite({ collectionId: 'col_1', groupId: 'grp_a' })
        ).rejects.toThrow(LOCKED_MESSAGE);
        await expect(removeSavedGroupFavorite('grp_a')).rejects.toThrow(
            LOCKED_MESSAGE
        );

        expect(
            commandMocks.appSavedGroupCollectionCreate
        ).not.toHaveBeenCalled();
        expect(
            commandMocks.appSavedGroupCollectionDelete
        ).not.toHaveBeenCalled();
        expect(commandMocks.appSavedGroupFavoriteAdd).not.toHaveBeenCalled();
        expect(commandMocks.appSavedGroupFavoriteRemove).not.toHaveBeenCalled();
    });

    it('runs the write commands as the focused account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeSessionStateStore.getState().setRuntimeSessionState({
            activeAccountUserId: 'usr_self',
            onlineAccountIds: ['usr_self', 'usr_other'],
            source: 'command'
        });
        focusOwnerScopeAccount('usr_other');

        await createSavedGroupCollection('Favorites');
        await deleteSavedGroupCollection('col_1');
        await addSavedGroupFavorite({
            collectionId: 'col_1',
            groupId: 'grp_a'
        });
        await removeSavedGroupFavorite('grp_a');

        expect(commandMocks.appSavedGroupCollectionCreate).toHaveBeenCalledWith(
            {
                name: 'Favorites',
                actingUserId: 'usr_other'
            }
        );
        expect(commandMocks.appSavedGroupCollectionDelete).toHaveBeenCalledWith(
            {
                collectionId: 'col_1',
                actingUserId: 'usr_other'
            }
        );
        expect(commandMocks.appSavedGroupFavoriteAdd).toHaveBeenCalledWith({
            collectionId: 'col_1',
            groupId: 'grp_a',
            actingUserId: 'usr_other'
        });
        expect(commandMocks.appSavedGroupFavoriteRemove).toHaveBeenCalledWith({
            groupId: 'grp_a',
            actingUserId: 'usr_other'
        });
    });

    it('leaves single-account writes unchanged', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        await createSavedGroupCollection('Favorites');
        await removeSavedGroupFavorite('grp_a');

        expect(commandMocks.appSavedGroupCollectionCreate).toHaveBeenCalledWith(
            {
                name: 'Favorites'
            }
        );
        expect(commandMocks.appSavedGroupFavoriteRemove).toHaveBeenCalledWith({
            groupId: 'grp_a'
        });
    });

    it('disables the group dialog favorite button in the aggregate view', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        render(<SavedGroupFavoriteButton groupId="grp_a" />);

        expect(
            screen.getByRole('button', { name: 'saved_group_favorites.toggle' })
        ).toHaveProperty('disabled', true);
    });

    it('re-enables the group dialog favorite button while focused', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        render(<SavedGroupFavoriteButton groupId="grp_a" />);

        expect(
            screen.getByRole('button', { name: 'saved_group_favorites.toggle' })
        ).toHaveProperty('disabled', false);
    });

    it('gates the whole page in the aggregate view', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        render(<SavedGroupFavoritesPage />);

        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).not.toBeNull();
        expect(screen.queryByTestId('saved-group-rail')).toBeNull();
        expect(commandMocks.appSavedGroupFavoritesGet).not.toHaveBeenCalled();
    });

    it('renders the page body for focused and single-account users', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        const focused = render(<SavedGroupFavoritesPage />);
        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).toBeNull();
        expect(screen.getByTestId('saved-group-rail')).toBeTruthy();
        focused.unmount();

        focusOwnerScopeAccount(null);
        seedOwnerScopeAccounts(['usr_self']);
        render(<SavedGroupFavoritesPage />);
        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).toBeNull();
        expect(screen.getByTestId('saved-group-rail')).toBeTruthy();
    });
});
