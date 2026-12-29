// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    copyTextToClipboard: vi.fn(() => Promise.resolve(true)),
    getClipboardText: vi.fn(() => Promise.resolve('')),
    toastAdd: vi.fn()
}));

vi.mock('@/services/clipboardService', () => ({
    copyTextToClipboard: mocks.copyTextToClipboard
}));

vi.mock('@/services/shellIntegrationService', () => ({
    getClipboardText: mocks.getClipboardText
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: mocks.toastAdd }
}));

import {
    ContextMenu,
    ContextMenuContent,
    ContextMenuItem,
    ContextMenuTrigger
} from '@/ui/shadcn/context-menu';
import { Input } from '@/ui/shadcn/input';

import { TextContextMenu } from './TextContextMenu';

const COPY = 'common.actions.copy';
const CUT = 'common.actions.cut';
const PASTE = 'common.actions.paste';
const SELECT_ALL = 'common.actions.select_all';
const QUICK_SEARCH = 'context_menu.quick_search';

const onQuickSearch = vi.fn();

/** 手动派发 contextmenu：方便断言原始事件有没有被 preventDefault。 */
function rightClick(element: Element, init: MouseEventInit = {}) {
    const event = new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: 30,
        clientY: 40,
        ...init
    });
    act(() => {
        element.dispatchEvent(event);
    });
    return event;
}

function selectText(element: HTMLElement, start: number, end: number) {
    const node = element.firstChild;
    if (!node) {
        throw new Error('no text node to select');
    }
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, end);
    const selection = window.getSelection();
    if (!selection) {
        throw new Error('no selection support');
    }
    selection.removeAllRanges();
    selection.addRange(range);
}

function menuItem(name: string) {
    return screen.getByRole('menuitem', { name });
}

function isDisabled(element: HTMLElement) {
    return element.getAttribute('aria-disabled') === 'true';
}

beforeEach(() => {
    mocks.copyTextToClipboard.mockClear();
    mocks.getClipboardText.mockResolvedValue('');
    mocks.toastAdd.mockClear();
    onQuickSearch.mockClear();
});

afterEach(() => {
    cleanup();
    window.getSelection()?.removeAllRanges();
});

describe('TextContextMenu', () => {
    it('copies the selected text of an input and cancels the native menu', async () => {
        render(
            <>
                <input aria-label="field" defaultValue="hello world" />
                <TextContextMenu onQuickSearch={onQuickSearch} />
            </>
        );
        const input = screen.getByLabelText<HTMLInputElement>('field');
        input.focus();
        input.setSelectionRange(0, 5);

        const event = rightClick(input);

        expect(event.defaultPrevented).toBe(true);
        const copy = menuItem(COPY);
        expect(isDisabled(copy)).toBe(false);
        // 输入框里「粘贴」也该在。
        expect(menuItem(PASTE)).not.toBeNull();

        await act(async () => {
            fireEvent.click(copy);
        });

        expect(mocks.copyTextToClipboard).toHaveBeenCalledWith('hello');
        expect(screen.queryByRole('menu')).toBeNull();
    });

    it('offers copy and quick search without paste on plain selected text', () => {
        render(
            <>
                <p data-testid="text">hello ocean</p>
                <TextContextMenu onQuickSearch={onQuickSearch} />
            </>
        );
        const paragraph = screen.getByTestId('text');
        selectText(paragraph, 6, 11);

        const event = rightClick(paragraph);

        expect(event.defaultPrevented).toBe(true);
        expect(menuItem(COPY)).not.toBeNull();
        expect(menuItem(QUICK_SEARCH)).not.toBeNull();
        expect(screen.queryByRole('menuitem', { name: PASTE })).toBeNull();
    });

    it('leaves plain areas without a selection alone', () => {
        render(
            <>
                <p data-testid="text">hello ocean</p>
                <TextContextMenu onQuickSearch={onQuickSearch} />
            </>
        );

        const event = rightClick(screen.getByTestId('text'));

        expect(event.defaultPrevented).toBe(false);
        expect(screen.queryByRole('menu')).toBeNull();
    });

    it('pastes over the recorded selection and fires onChange', async () => {
        mocks.getClipboardText.mockResolvedValue('VRChat');
        const onChange = vi.fn();
        function Controlled() {
            const [value, setValue] = useState('hello world');
            return (
                <input
                    aria-label="field"
                    value={value}
                    onChange={(event) => {
                        onChange(event.target.value);
                        setValue(event.target.value);
                    }}
                />
            );
        }
        render(
            <>
                <Controlled />
                <TextContextMenu onQuickSearch={onQuickSearch} />
            </>
        );
        const input = screen.getByLabelText<HTMLInputElement>('field');
        input.focus();
        input.setSelectionRange(6, 11);

        rightClick(input);
        const paste = await screen.findByRole('menuitem', { name: PASTE });
        // 剪贴板是异步读的：菜单出现时「粘贴」可能还置灰，等它可用再点。
        await waitFor(() => expect(isDisabled(paste)).toBe(false));

        await act(async () => {
            fireEvent.click(paste);
        });

        expect(input.value).toBe('hello VRChat');
        expect(onChange).toHaveBeenCalledWith('hello VRChat');
    });

    it('restores the recorded selection and inserts through execCommand', async () => {
        mocks.getClipboardText.mockResolvedValue('VRChat');
        const execCommand = vi.fn(() => true);
        Object.defineProperty(document, 'execCommand', {
            configurable: true,
            value: execCommand
        });
        render(
            <>
                <input aria-label="field" defaultValue="hello world" />
                <TextContextMenu onQuickSearch={onQuickSearch} />
            </>
        );
        const input = screen.getByLabelText<HTMLInputElement>('field');
        input.focus();
        input.setSelectionRange(6, 11);

        rightClick(input);
        const paste = await screen.findByRole('menuitem', { name: PASTE });
        await act(async () => {
            fireEvent.click(paste);
        });

        expect(execCommand).toHaveBeenCalledWith('insertText', false, 'VRChat');
        // 右键时记下的选区，粘贴前要还原回去。
        expect(input.selectionStart).toBe(6);
        expect(input.selectionEnd).toBe(11);
        Reflect.deleteProperty(document, 'execCommand');
    });

    it('disables paste when the clipboard is empty', async () => {
        mocks.getClipboardText.mockResolvedValue('');
        render(
            <>
                <input aria-label="field" defaultValue="" />
                <TextContextMenu onQuickSearch={onQuickSearch} />
            </>
        );

        rightClick(screen.getByLabelText('field'));

        const paste = await screen.findByRole('menuitem', { name: PASTE });
        expect(isDisabled(paste)).toBe(true);
    });

    it('keeps out of the way when the page already handled the event', () => {
        render(
            <>
                <input
                    aria-label="field"
                    defaultValue="hello world"
                    onContextMenu={(event) => event.preventDefault()}
                />
                <TextContextMenu onQuickSearch={onQuickSearch} />
            </>
        );
        const input = screen.getByLabelText<HTMLInputElement>('field');
        input.setSelectionRange(0, 5);

        rightClick(input);

        expect(screen.queryByRole('menu')).toBeNull();
    });

    it('handles targets inside dialogs', () => {
        render(
            <>
                <div role="dialog" data-slot="dialog-content">
                    <p data-testid="text">hello ocean</p>
                </div>
                <TextContextMenu onQuickSearch={onQuickSearch} />
            </>
        );
        const paragraph = screen.getByTestId('text');
        selectText(paragraph, 6, 11);

        const event = rightClick(paragraph);

        expect(event.defaultPrevented).toBe(true);
        expect(menuItem(COPY)).not.toBeNull();
        expect(menuItem(QUICK_SEARCH)).not.toBeNull();
    });

    it('handles inputs inside dialogs', () => {
        render(
            <>
                <div role="dialog">
                    <input aria-label="field" defaultValue="hello world" />
                </div>
                <TextContextMenu onQuickSearch={onQuickSearch} />
            </>
        );

        rightClick(screen.getByLabelText('field'));

        expect(menuItem(PASTE)).not.toBeNull();
        expect(menuItem(CUT)).not.toBeNull();
    });

    it('ignores targets inside existing menu layers', () => {
        render(
            <>
                <div data-slot="dropdown-menu-content">
                    <p data-testid="text">hello ocean</p>
                </div>
                <TextContextMenu onQuickSearch={onQuickSearch} />
            </>
        );
        const paragraph = screen.getByTestId('text');
        selectText(paragraph, 6, 11);

        const event = rightClick(paragraph);

        expect(event.defaultPrevented).toBe(false);
        expect(screen.queryByRole('menu')).toBeNull();
    });

    it('keeps the focus where it was when the menu opens', () => {
        render(
            <>
                <input aria-label="field" defaultValue="hello world" />
                <TextContextMenu onQuickSearch={onQuickSearch} />
            </>
        );
        const input = screen.getByLabelText<HTMLInputElement>('field');
        input.focus();
        input.setSelectionRange(0, 5);

        rightClick(input);

        // 菜单不抢焦点：输入框不能失焦，否则会触发页面自己的 onBlur。
        expect(document.activeElement).toBe(input);
        expect(input.selectionStart).toBe(0);
        expect(input.selectionEnd).toBe(5);
    });

    it('shows cut and select all for text controls only', () => {
        const { unmount } = render(
            <>
                <input aria-label="field" defaultValue="hello world" />
                <TextContextMenu onQuickSearch={onQuickSearch} />
            </>
        );
        rightClick(screen.getByLabelText('field'));
        expect(menuItem(CUT)).not.toBeNull();
        expect(menuItem(SELECT_ALL)).not.toBeNull();
        unmount();

        render(
            <>
                <p data-testid="text">hello ocean</p>
                <TextContextMenu onQuickSearch={onQuickSearch} />
            </>
        );
        const paragraph = screen.getByTestId('text');
        selectText(paragraph, 6, 11);
        rightClick(paragraph);
        expect(screen.queryByRole('menuitem', { name: CUT })).toBeNull();
        expect(screen.queryByRole('menuitem', { name: SELECT_ALL })).toBeNull();
    });

    it('cuts the selection after copying it', async () => {
        const onChange = vi.fn();
        function Controlled() {
            const [value, setValue] = useState('hello world');
            return (
                <input
                    aria-label="field"
                    value={value}
                    onChange={(event) => {
                        onChange(event.target.value);
                        setValue(event.target.value);
                    }}
                />
            );
        }
        render(
            <>
                <Controlled />
                <TextContextMenu onQuickSearch={onQuickSearch} />
            </>
        );
        const input = screen.getByLabelText<HTMLInputElement>('field');
        input.focus();
        input.setSelectionRange(0, 5);

        rightClick(input);
        await act(async () => {
            fireEvent.click(menuItem(CUT));
        });

        expect(mocks.copyTextToClipboard).toHaveBeenCalledWith('hello');
        expect(input.value).toBe(' world');
        expect(onChange).toHaveBeenCalledWith(' world');
    });

    it('keeps the selection when cutting fails to reach the clipboard', async () => {
        mocks.copyTextToClipboard.mockResolvedValue(false);
        render(
            <>
                <input aria-label="field" defaultValue="hello world" />
                <TextContextMenu onQuickSearch={onQuickSearch} />
            </>
        );
        const input = screen.getByLabelText<HTMLInputElement>('field');
        input.focus();
        input.setSelectionRange(0, 5);

        rightClick(input);
        await act(async () => {
            fireEvent.click(menuItem(CUT));
        });

        expect(input.value).toBe('hello world');
        mocks.copyTextToClipboard.mockResolvedValue(true);
    });

    it('selects everything on select all', () => {
        render(
            <>
                <input aria-label="field" defaultValue="hello world" />
                <TextContextMenu onQuickSearch={onQuickSearch} />
            </>
        );
        const input = screen.getByLabelText<HTMLInputElement>('field');
        input.focus();
        input.setSelectionRange(0, 5);

        rightClick(input);
        fireEvent.click(menuItem(SELECT_ALL));

        expect(input.selectionStart).toBe(0);
        expect(input.selectionEnd).toBe('hello world'.length);
    });

    it('disables the editing items on read-only fields', () => {
        render(
            <>
                <input aria-label="field" defaultValue="hello world" readOnly />
                <TextContextMenu onQuickSearch={onQuickSearch} />
            </>
        );
        const input = screen.getByLabelText<HTMLInputElement>('field');
        input.setSelectionRange(0, 5);

        rightClick(input);

        // 与自带菜单一致：只读时剪切 / 粘贴置灰，复制 / 全选 / 快捷搜索照常。
        expect(isDisabled(menuItem(CUT))).toBe(true);
        expect(isDisabled(menuItem(PASTE))).toBe(true);
        expect(isDisabled(menuItem(COPY))).toBe(false);
        expect(isDisabled(menuItem(SELECT_ALL))).toBe(false);
        expect(isDisabled(menuItem(QUICK_SEARCH))).toBe(false);
    });

    it('runs quick search with the trimmed selection', () => {
        render(
            <>
                <p data-testid="text">hello ocean</p>
                <TextContextMenu onQuickSearch={onQuickSearch} />
            </>
        );
        const paragraph = screen.getByTestId('text');
        selectText(paragraph, 5, 11);

        rightClick(paragraph);
        fireEvent.click(menuItem(QUICK_SEARCH));

        expect(onQuickSearch).toHaveBeenCalledWith('ocean');
        expect(screen.queryByRole('menu')).toBeNull();
    });

    it('disables copy and quick search inside password fields', () => {
        render(
            <>
                <input
                    aria-label="field"
                    type="password"
                    defaultValue="secret"
                />
                <TextContextMenu onQuickSearch={onQuickSearch} />
            </>
        );
        const input = screen.getByLabelText<HTMLInputElement>('field');
        input.setSelectionRange(0, 6);

        rightClick(input);

        expect(isDisabled(menuItem(COPY))).toBe(true);
        expect(isDisabled(menuItem(QUICK_SEARCH))).toBe(true);
    });

    it('supports arrow keys, enter and escape without moving focus', () => {
        render(
            <>
                <input aria-label="field" defaultValue="hello ocean" />
                <TextContextMenu onQuickSearch={onQuickSearch} />
            </>
        );
        const input = screen.getByLabelText<HTMLInputElement>('field');
        input.focus();
        input.setSelectionRange(6, 11);

        rightClick(input);
        // 键盘事件派发到原来的焦点上：菜单靠 document 上的 keydown 监听。
        fireEvent.keyDown(input, { key: 'ArrowDown' });
        expect(menuItem(CUT).hasAttribute('data-highlighted')).toBe(true);
        fireEvent.keyDown(input, { key: 'ArrowDown' });
        expect(menuItem(COPY).hasAttribute('data-highlighted')).toBe(true);
        fireEvent.keyDown(input, { key: 'End' });
        expect(menuItem(QUICK_SEARCH).hasAttribute('data-highlighted')).toBe(
            true
        );
        fireEvent.keyDown(input, { key: 'Home' });
        expect(menuItem(CUT).hasAttribute('data-highlighted')).toBe(true);
        fireEvent.keyDown(input, { key: 'End' });
        fireEvent.keyDown(input, { key: 'Enter' });

        expect(onQuickSearch).toHaveBeenCalledWith('ocean');
        expect(screen.queryByRole('menu')).toBeNull();
        expect(document.activeElement).toBe(input);

        rightClick(input);
        fireEvent.keyDown(input, { key: 'Escape' });
        expect(screen.queryByRole('menu')).toBeNull();
    });

    it('closes when pressing outside', () => {
        render(
            <>
                <p data-testid="text">hello ocean</p>
                <TextContextMenu onQuickSearch={onQuickSearch} />
            </>
        );
        const paragraph = screen.getByTestId('text');
        selectText(paragraph, 6, 11);

        rightClick(paragraph);
        expect(screen.queryByRole('menu')).not.toBeNull();

        fireEvent.pointerDown(document.body, { button: 0 });
        expect(screen.queryByRole('menu')).toBeNull();
    });

    it('leaves the built-in input menu alone', () => {
        render(
            <>
                <Input aria-label="field" defaultValue="hello world" />
                <TextContextMenu onQuickSearch={onQuickSearch} />
            </>
        );
        const input = screen.getByLabelText<HTMLInputElement>('field');
        input.focus();
        input.setSelectionRange(0, 5);

        rightClick(input);

        // 输入框自带的菜单（剪切 / 复制 / 粘贴 / 全选）照常出现，我们的不叠加。
        expect(
            document.querySelector('[data-slot="text-input-context-menu"]')
        ).not.toBeNull();
        expect(document.querySelectorAll('[role="menu"]')).toHaveLength(1);
    });

    it('leaves base-ui context menus alone', () => {
        render(
            <>
                <ContextMenu>
                    <ContextMenuTrigger
                        render={<div data-testid="trigger">hello ocean</div>}
                    />
                    <ContextMenuContent>
                        <ContextMenuItem>existing</ContextMenuItem>
                    </ContextMenuContent>
                </ContextMenu>
                <TextContextMenu onQuickSearch={onQuickSearch} />
            </>
        );

        rightClick(screen.getByTestId('trigger'));

        expect(
            document.querySelector('[data-slot="context-menu-content"]')
        ).not.toBeNull();
        expect(document.querySelectorAll('[role="menu"]')).toHaveLength(1);
        expect(
            screen.queryByRole('menuitem', { name: QUICK_SEARCH })
        ).toBeNull();
    });
});
