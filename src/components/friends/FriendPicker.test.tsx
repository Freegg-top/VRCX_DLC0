// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { FriendPicker, filterFriendPickerOptions } from './FriendPicker';

const OPTIONS = [
    { userId: 'usr_alice', label: 'Alice', avatarUrl: null },
    { userId: 'usr_bob', label: 'Bob', avatarUrl: null },
    { userId: 'usr_carol', label: 'Carol', avatarUrl: null }
];

function openPicker() {
    fireEvent.click(screen.getByRole('button', { name: 'Select a friend…' }));
}

describe('filterFriendPickerOptions', () => {
    it('matches display names and user ids case-insensitively', () => {
        expect(filterFriendPickerOptions(OPTIONS, 'bob')[0]?.userId).toBe(
            'usr_bob'
        );
        expect(filterFriendPickerOptions(OPTIONS, 'USR_BOB')[0]?.userId).toBe(
            'usr_bob'
        );
        expect(filterFriendPickerOptions(OPTIONS, '')).toHaveLength(3);
        expect(filterFriendPickerOptions(OPTIONS, '   ')).toHaveLength(3);
        expect(filterFriendPickerOptions(OPTIONS, 'zzz')).toHaveLength(0);
    });
});

describe('FriendPicker', () => {
    afterEach(() => {
        cleanup();
        vi.clearAllMocks();
    });

    it('shows the placeholder until a friend is selected', () => {
        render(
            <FriendPicker
                options={OPTIONS}
                value=""
                onValueChange={vi.fn()}
                placeholder="Select a friend…"
                emptyText="No matching friends"
            />
        );

        expect(
            screen.getByRole('button', { name: 'Select a friend…' })
        ).toBeTruthy();
    });

    it('filters the list by the search query and reports the selection', () => {
        const onValueChange = vi.fn();
        render(
            <FriendPicker
                options={OPTIONS}
                value=""
                onValueChange={onValueChange}
                placeholder="Select a friend…"
                emptyText="No matching friends"
            />
        );

        openPicker();
        fireEvent.change(screen.getByRole('textbox'), {
            target: { value: 'car' }
        });

        expect(screen.queryByText('Alice')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Carol' }));

        expect(onValueChange).toHaveBeenCalledWith('usr_carol');
    });

    it('shows the empty text when nothing matches', () => {
        render(
            <FriendPicker
                options={OPTIONS}
                value=""
                onValueChange={vi.fn()}
                placeholder="Select a friend…"
                emptyText="No matching friends"
            />
        );

        openPicker();
        fireEvent.change(screen.getByRole('textbox'), {
            target: { value: 'zzz' }
        });

        expect(screen.getByText('No matching friends')).toBeTruthy();
    });

    it('shows the selected friend name on the trigger', () => {
        render(
            <FriendPicker
                options={OPTIONS}
                value="usr_bob"
                onValueChange={vi.fn()}
                placeholder="Select a friend…"
                emptyText="No matching friends"
            />
        );

        expect(screen.getByRole('button', { name: 'Bob' })).toBeTruthy();
    });
});
