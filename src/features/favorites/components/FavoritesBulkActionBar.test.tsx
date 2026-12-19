// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps, PropsWithChildren, ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/ui/shadcn/button', () => ({
    Button: ({
        children,
        size: _size,
        variant: _variant,
        ...props
    }: PropsWithChildren<
        ComponentProps<'button'> & { size?: string; variant?: string }
    >) => <button {...props}>{children}</button>
}));

vi.mock('@/ui/shadcn/dropdown-menu', () => {
    const Container = ({ children }: PropsWithChildren) => (
        <div>{children}</div>
    );

    return {
        DropdownMenu: Container,
        DropdownMenuContent: Container,
        DropdownMenuGroup: Container,
        DropdownMenuItem: ({
            children,
            ...props
        }: ComponentProps<'button'>) => (
            <button role="menuitem" {...props}>
                {children}
            </button>
        ),
        DropdownMenuLabel: ({ children }: PropsWithChildren) => (
            <span>{children}</span>
        ),
        DropdownMenuSeparator: () => <hr />,
        DropdownMenuTrigger: ({ render }: { render?: ReactNode }) => (
            <>{render}</>
        )
    };
});

import { useRuntimeStore } from '@/state/runtimeStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import type { FavoriteGroupView } from '../favoritesTypes';
import { FavoritesBulkActionBar } from './FavoritesBulkActionBar';

type BulkBarProps = ComponentProps<typeof FavoritesBulkActionBar>;

function createProps(overrides: Partial<BulkBarProps> = {}): BulkBarProps {
    return {
        selectedCount: 2,
        moveTargets: [],
        actionsDisabled: false,
        pending: false,
        onSelectAll: vi.fn(),
        onClearSelection: vi.fn(),
        onMoveSelection: vi.fn(),
        onDeleteSelection: vi.fn(),
        onExit: vi.fn(),
        ...overrides
    };
}

function buttonByName(name: string) {
    return screen.getByRole('button', { name }) as HTMLButtonElement;
}

describe('FavoritesBulkActionBar', () => {
    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
        useRuntimeStore.getState().resetRuntimeState();
    });

    it('shows the selected count and runs every action', () => {
        const target: FavoriteGroupView = {
            key: 'local:7',
            source: 'local',
            label: 'Local picks',
            count: 1,
            capacity: 10
        };
        const props = createProps({ moveTargets: [target] });
        render(<FavoritesBulkActionBar {...props} />);

        expect(
            screen.getByText('view.favorite.selection.count')
        ).not.toBeNull();

        fireEvent.click(buttonByName('view.favorite.select_all'));
        fireEvent.click(buttonByName('view.favorite.bulk.clear_selection'));
        fireEvent.click(buttonByName('common.actions.delete'));
        fireEvent.click(buttonByName('view.favorite.bulk.exit'));
        fireEvent.click(screen.getByRole('menuitem'));

        expect(props.onSelectAll).toHaveBeenCalledOnce();
        expect(props.onClearSelection).toHaveBeenCalledOnce();
        expect(props.onDeleteSelection).toHaveBeenCalledOnce();
        expect(props.onExit).toHaveBeenCalledOnce();
        expect(props.onMoveSelection).toHaveBeenCalledWith(target);
    });

    it('keeps selection controls usable but disables writes without a selection', () => {
        const props = createProps({ selectedCount: 0 });
        render(<FavoritesBulkActionBar {...props} />);

        expect(buttonByName('view.favorite.select_all').disabled).toBe(false);
        expect(buttonByName('view.favorite.bulk.exit').disabled).toBe(false);
        expect(
            buttonByName('view.favorite.bulk.clear_selection').disabled
        ).toBe(true);
        expect(buttonByName('view.favorite.bulk.move_to_group').disabled).toBe(
            true
        );
        expect(buttonByName('common.actions.delete').disabled).toBe(true);
    });

    it('disables over-capacity move targets', () => {
        const full: FavoriteGroupView = {
            key: 'remote:full',
            source: 'remote',
            label: 'Remote full',
            count: 99,
            capacity: 100
        };
        render(
            <FavoritesBulkActionBar
                {...createProps({ selectedCount: 2, moveTargets: [full] })}
            />
        );

        expect(
            (screen.getByRole('menuitem') as HTMLButtonElement).disabled
        ).toBe(true);
    });

    it('locks move and delete in the read-only aggregate view', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        const target: FavoriteGroupView = {
            key: 'local:7',
            source: 'local',
            label: 'Local picks'
        };
        const props = createProps({ moveTargets: [target] });
        render(<FavoritesBulkActionBar {...props} />);

        expect(
            document.querySelector('[data-account-bound-actions-hint]')
        ).not.toBeNull();
        expect(buttonByName('view.favorite.bulk.move_to_group').disabled).toBe(
            true
        );
        expect(buttonByName('common.actions.delete').disabled).toBe(true);
        // 选择 / 退出本身不是写操作。
        expect(buttonByName('view.favorite.select_all').disabled).toBe(false);
        expect(
            buttonByName('view.favorite.bulk.clear_selection').disabled
        ).toBe(false);
        expect(buttonByName('view.favorite.bulk.exit').disabled).toBe(false);

        fireEvent.click(buttonByName('view.favorite.select_all'));
        fireEvent.click(buttonByName('view.favorite.bulk.exit'));
        expect(props.onSelectAll).toHaveBeenCalledOnce();
        expect(props.onExit).toHaveBeenCalledOnce();
    });

    it('keeps the writes enabled while focused on another account', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: 'usr_self',
            currentUserEndpoint: 'https://api.vrchat.cloud/api/1'
        });
        focusOwnerScopeAccount('usr_other');
        const target: FavoriteGroupView = {
            key: 'local:7',
            source: 'local',
            label: 'Local picks'
        };

        render(
            <FavoritesBulkActionBar
                {...createProps({ moveTargets: [target] })}
            />
        );

        expect(
            document.querySelector('[data-account-bound-actions-hint]')
        ).toBeNull();
        expect(buttonByName('view.favorite.bulk.move_to_group').disabled).toBe(
            false
        );
        expect(buttonByName('common.actions.delete').disabled).toBe(false);
    });

    it('disables every action while an item-by-item run is pending', () => {
        render(<FavoritesBulkActionBar {...createProps({ pending: true })} />);

        for (const name of [
            'view.favorite.select_all',
            'view.favorite.bulk.clear_selection',
            'view.favorite.bulk.move_to_group',
            'common.actions.delete',
            'view.favorite.bulk.exit'
        ]) {
            expect(buttonByName(name).disabled).toBe(true);
        }
    });
});
