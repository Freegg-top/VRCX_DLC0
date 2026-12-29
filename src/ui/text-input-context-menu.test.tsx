// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    appGetClipboard: vi.fn(),
    writeText: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: { appGetClipboard: mocks.appGetClipboard }
}));

import { Dialog, DialogContent, DialogTitle } from '@/ui/shadcn/dialog';
import { Input } from '@/ui/shadcn/input';

import { setTextInputContextMenuQuickSearchHandler } from './text-input-context-menu';

describe('text input context menu', () => {
    const execCommand = vi.fn();

    beforeEach(() => {
        mocks.appGetClipboard.mockResolvedValue('pasted');
        mocks.writeText.mockResolvedValue(undefined);
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText: mocks.writeText }
        });
        Object.defineProperty(document, 'execCommand', {
            configurable: true,
            value: execCommand
        });
    });

    afterEach(() => {
        cleanup();
        vi.clearAllMocks();
        setTextInputContextMenuQuickSearchHandler(null);
    });

    it('pastes inside a dialog without dismissing it', async () => {
        const onOpenChange = vi.fn();
        render(
            <Dialog open onOpenChange={onOpenChange}>
                <DialogContent>
                    <DialogTitle>Title</DialogTitle>
                    <Input aria-label="field" defaultValue="" />
                </DialogContent>
            </Dialog>
        );
        const input = screen.getByLabelText('field');

        fireEvent.contextMenu(input, { clientX: 10, clientY: 10 });
        const paste = screen.getByRole('menuitem', {
            name: 'common.actions.paste'
        });
        fireEvent.pointerDown(paste, { button: 0 });
        fireEvent.mouseDown(paste, { button: 0 });
        fireEvent.pointerUp(paste, { button: 0 });
        fireEvent.mouseUp(paste, { button: 0 });
        fireEvent.click(paste);

        await waitFor(() =>
            expect(execCommand).toHaveBeenCalledWith(
                'insertText',
                false,
                'pasted'
            )
        );
        expect(onOpenChange).not.toHaveBeenCalled();
        expect(screen.queryByRole('menu')).toBeNull();

        fireEvent.pointerDown(document.body, { button: 0 });
        fireEvent.mouseDown(document.body, { button: 0 });
        fireEvent.pointerUp(document.body, { button: 0 });
        fireEvent.mouseUp(document.body, { button: 0 });
        fireEvent.click(document.body);

        expect(onOpenChange).toHaveBeenCalledWith(false, expect.anything());
    });

    it('copies only the selected text and disables editing for read-only fields', async () => {
        render(
            <Input aria-label="field" defaultValue="hello world" readOnly />
        );
        const input = screen.getByLabelText<HTMLInputElement>('field');
        input.setSelectionRange(0, 5);

        fireEvent.contextMenu(input);

        expect(
            screen.getByRole('menuitem', { name: 'common.actions.cut' })
        ).toHaveProperty('disabled', true);
        expect(
            screen.getByRole('menuitem', { name: 'common.actions.paste' })
        ).toHaveProperty('disabled', true);

        await act(async () => {
            fireEvent.click(
                screen.getByRole('menuitem', { name: 'common.actions.copy' })
            );
        });

        expect(mocks.writeText).toHaveBeenCalledWith('hello');
    });

    it('keeps the selection when cutting fails to reach the clipboard', async () => {
        mocks.writeText.mockRejectedValue(new Error('denied'));
        render(<Input aria-label="field" defaultValue="hello world" />);
        const input = screen.getByLabelText<HTMLInputElement>('field');
        input.setSelectionRange(0, 5);

        fireEvent.contextMenu(input);
        await act(async () => {
            fireEvent.click(
                screen.getByRole('menuitem', { name: 'common.actions.cut' })
            );
        });

        expect(mocks.writeText).toHaveBeenCalledWith('hello');
        expect(execCommand).not.toHaveBeenCalled();
    });

    it('closes on Escape without reaching the surrounding dialog', () => {
        const onOpenChange = vi.fn();
        render(
            <Dialog open onOpenChange={onOpenChange}>
                <DialogContent>
                    <DialogTitle>Title</DialogTitle>
                    <Input aria-label="field" />
                </DialogContent>
            </Dialog>
        );
        const input = screen.getByLabelText('field');

        fireEvent.contextMenu(input);
        fireEvent.keyDown(input, { key: 'Escape' });

        expect(screen.queryByRole('menu')).toBeNull();
        expect(onOpenChange).not.toHaveBeenCalled();
    });

    it('leaves a caller-handled context menu alone', () => {
        render(
            <Input
                aria-label="field"
                onContextMenu={(event) => event.preventDefault()}
            />
        );

        fireEvent.contextMenu(screen.getByLabelText('field'));

        expect(screen.queryByRole('menu')).toBeNull();
    });

    it('runs quick search through the registered handler', () => {
        const handler = vi.fn();
        setTextInputContextMenuQuickSearchHandler(handler);
        render(<Input aria-label="field" defaultValue="hello world" />);
        const input = screen.getByLabelText<HTMLInputElement>('field');
        input.setSelectionRange(0, 5);

        fireEvent.contextMenu(input);
        const quickSearch = screen.getByRole('menuitem', {
            name: 'context_menu.quick_search'
        });
        expect(quickSearch).toHaveProperty('disabled', false);
        fireEvent.click(quickSearch);

        expect(handler).toHaveBeenCalledWith('hello');
        expect(screen.queryByRole('menu')).toBeNull();
    });

    it('disables quick search without a handler, a selection or on passwords', () => {
        render(<Input aria-label="field" defaultValue="hello world" />);
        fireEvent.contextMenu(screen.getByLabelText('field'));
        expect(
            screen.getByRole('menuitem', { name: 'context_menu.quick_search' })
        ).toHaveProperty('disabled', true);
        cleanup();

        const handler = vi.fn();
        setTextInputContextMenuQuickSearchHandler(handler);
        render(<Input aria-label="field" defaultValue="hello world" />);
        fireEvent.contextMenu(screen.getByLabelText('field'));
        expect(
            screen.getByRole('menuitem', { name: 'context_menu.quick_search' })
        ).toHaveProperty('disabled', true);
        cleanup();

        render(<Input aria-label="secret" type="password" defaultValue="pw" />);
        const secret = screen.getByLabelText<HTMLInputElement>('secret');
        secret.setSelectionRange(0, 2);
        fireEvent.contextMenu(secret);
        expect(
            screen.getByRole('menuitem', { name: 'context_menu.quick_search' })
        ).toHaveProperty('disabled', true);
        expect(handler).not.toHaveBeenCalled();
    });
});
