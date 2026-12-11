// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { FreeStoreItemDialog } from './FreeStoreItemDialog';
import type { FreeStoreNoticeDialog } from './useFreeStoreNotice';

const listing = {
    id: 'lst_a',
    displayName: 'Free A',
    subtitle: 'Limited',
    imageId: 'file_a',
    imageUrl: ''
};

function dialogState(overrides: Partial<FreeStoreNoticeDialog> = {}) {
    return {
        visible: true,
        listings: [listing],
        ownerUserId: 'usr_self',
        actingUserId: null,
        ...overrides
    };
}

function renderDialog(overrides: Partial<FreeStoreNoticeDialog> = {}) {
    const handlers = {
        onClose: vi.fn(),
        onClaim: vi.fn(),
        onDontShowAgainChange: vi.fn()
    };
    render(
        <FreeStoreItemDialog
            dialog={dialogState(overrides)}
            isClaiming={false}
            dontShowAgain={false}
            onDontShowAgainChange={handlers.onDontShowAgainChange}
            onClose={handlers.onClose}
            onClaim={handlers.onClaim}
        />
    );
    return handlers;
}

describe('FreeStoreItemDialog', () => {
    afterEach(() => {
        cleanup();
    });

    it('lists the free items and wires the footer actions', () => {
        const handlers = renderDialog();

        expect(
            screen.getByText('dialog.free_store_item_dialog.header')
        ).toBeTruthy();
        expect(
            screen.getByText('dialog.free_store_item_dialog.description')
        ).toBeTruthy();
        expect(screen.getByText('Free A')).toBeTruthy();
        expect(screen.getByText('Limited')).toBeTruthy();

        fireEvent.click(
            screen.getByRole('button', {
                name: 'dialog.free_store_item_dialog.claim'
            })
        );
        expect(handlers.onClaim).toHaveBeenCalledTimes(1);

        fireEvent.click(
            screen.getByRole('button', {
                name: 'dialog.free_store_item_dialog.close'
            })
        );
        expect(handlers.onClose).toHaveBeenCalledTimes(1);

        fireEvent.click(screen.getByRole('checkbox'));
        expect(handlers.onDontShowAgainChange).toHaveBeenCalledWith(true);
    });

    it('renders nothing while the dialog is closed', () => {
        renderDialog({ visible: false });

        expect(
            screen.queryByText('dialog.free_store_item_dialog.header')
        ).toBeNull();
    });

    it('disables the claim button while claiming', () => {
        const handlers = {
            onClose: vi.fn(),
            onClaim: vi.fn(),
            onDontShowAgainChange: vi.fn()
        };
        render(
            <FreeStoreItemDialog
                dialog={dialogState()}
                isClaiming
                dontShowAgain={false}
                onDontShowAgainChange={handlers.onDontShowAgainChange}
                onClose={handlers.onClose}
                onClaim={handlers.onClaim}
            />
        );

        const claimButton = screen.getByRole('button', {
            name: 'dialog.free_store_item_dialog.claim'
        });
        expect((claimButton as HTMLButtonElement).disabled).toBe(true);
    });
});
