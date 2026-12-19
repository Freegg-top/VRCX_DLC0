// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { FavoritesToolbar } from './FavoritesToolbar';

type ToolbarProps = ComponentProps<typeof FavoritesToolbar>;

function createProps(overrides: Partial<ToolbarProps> = {}): ToolbarProps {
    return {
        kind: 'world',
        sortValue: 'name',
        searchQuery: '',
        searchPlaceholder: 'search worlds',
        searchMode: 'name',
        density: 'standard',
        refreshing: false,
        canEditOrder: false,
        orderEditing: false,
        bulkModeActive: false,
        onToggleOrderEditing: vi.fn(),
        onToggleBulkMode: vi.fn(),
        onSortValueChange: vi.fn(),
        onSearchChange: vi.fn(),
        onSearchModeChange: vi.fn(),
        onDensityChange: vi.fn(),
        onRefresh: vi.fn(),
        onImport: vi.fn(),
        onExport: vi.fn(),
        ...overrides
    };
}

function bulkButton() {
    return screen.getByTestId('favorites-bulk-toggle') as HTMLButtonElement;
}

describe('FavoritesToolbar bulk mode toggle', () => {
    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
        useRuntimeStore.getState().resetRuntimeState();
    });

    it('enters and leaves bulk mode from the toolbar button', () => {
        const props = createProps();
        const { rerender } = render(<FavoritesToolbar {...props} />);

        expect(bulkButton().getAttribute('aria-pressed')).toBe('false');
        fireEvent.click(bulkButton());
        expect(props.onToggleBulkMode).toHaveBeenCalledTimes(1);

        rerender(<FavoritesToolbar {...props} bulkModeActive />);
        expect(bulkButton().getAttribute('aria-pressed')).toBe('true');
    });

    it('disables the bulk button with the shared hint in the read-only aggregate view', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        render(<FavoritesToolbar {...createProps()} />);

        expect(bulkButton().disabled).toBe(true);
        expect(bulkButton().title).toBe('accounts.aggregate.actions_locked');
    });

    it('keeps the bulk button enabled while focused on another account', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: 'usr_self',
            currentUserEndpoint: 'https://api.vrchat.cloud/api/1'
        });
        focusOwnerScopeAccount('usr_other');
        render(<FavoritesToolbar {...createProps()} />);

        expect(bulkButton().disabled).toBe(false);
        expect(bulkButton().title).toBe('');
    });
});
