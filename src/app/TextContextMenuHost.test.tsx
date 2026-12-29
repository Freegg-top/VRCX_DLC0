// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen
} from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/shellIntegrationService', () => ({
    getClipboardText: vi.fn(() => Promise.resolve(''))
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: vi.fn() }
}));

import {
    requestQuickSearch,
    resetSearchPageState,
    useSearchPageStore
} from '@/features/search/searchPageStore';
import { Input } from '@/ui/shadcn/input';

import { TextContextMenuHost } from './TextContextMenuHost';

function LocationProbe() {
    const location = useLocation();
    return (
        <div data-testid="location">{location.pathname + location.search}</div>
    );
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

function rightClick(element: Element) {
    const event = new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: 20,
        clientY: 20
    });
    act(() => {
        element.dispatchEvent(event);
    });
    return event;
}

beforeEach(() => {
    resetSearchPageState();
});

afterEach(() => {
    cleanup();
    window.getSelection()?.removeAllRanges();
});

describe('TextContextMenuHost', () => {
    it('fills the search page store and navigates to the player tab', () => {
        render(
            <MemoryRouter initialEntries={['/feed']}>
                <p data-testid="text">hello ocean</p>
                <TextContextMenuHost />
                <LocationProbe />
            </MemoryRouter>
        );
        const paragraph = screen.getByTestId('text');
        selectText(paragraph, 6, 11);

        rightClick(paragraph);
        fireEvent.click(
            screen.getByRole('menuitem', {
                name: 'context_menu.quick_search'
            })
        );

        const state = useSearchPageStore.getState();
        expect(state.searchText).toBe('ocean');
        expect(state.activeTab).toBe('user');
        expect(state.quickSearchRequest).toEqual({
            text: 'ocean',
            tab: 'user',
            token: expect.any(Number)
        });
        expect(screen.getByTestId('location').textContent).toBe(
            '/search?tab=user'
        );
    });

    it('only updates the query when already on the search page', () => {
        render(
            <MemoryRouter initialEntries={['/search?tab=world']}>
                <p data-testid="text">hello ocean</p>
                <TextContextMenuHost />
                <LocationProbe />
            </MemoryRouter>
        );
        const paragraph = screen.getByTestId('text');
        selectText(paragraph, 6, 11);

        rightClick(paragraph);
        fireEvent.click(
            screen.getByRole('menuitem', {
                name: 'context_menu.quick_search'
            })
        );

        expect(screen.getByTestId('location').textContent).toBe(
            '/search?tab=user'
        );
    });

    it('keeps a pending request until the search page consumes it', () => {
        requestQuickSearch('ocean');

        expect(useSearchPageStore.getState().quickSearchRequest).not.toBeNull();
    });

    it('routes the built-in input menu quick search through the host', () => {
        render(
            <MemoryRouter initialEntries={['/feed']}>
                <Input aria-label="field" defaultValue="hello world" />
                <TextContextMenuHost />
                <LocationProbe />
            </MemoryRouter>
        );
        const input = screen.getByLabelText<HTMLInputElement>('field');
        input.setSelectionRange(0, 5);

        fireEvent.contextMenu(input);
        fireEvent.click(
            screen.getByRole('menuitem', {
                name: 'context_menu.quick_search'
            })
        );

        expect(useSearchPageStore.getState().searchText).toBe('hello');
        expect(useSearchPageStore.getState().activeTab).toBe('user');
        expect(screen.getByTestId('location').textContent).toBe(
            '/search?tab=user'
        );
    });
});
