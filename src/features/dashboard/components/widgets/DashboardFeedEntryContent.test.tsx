// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    openGroupDialog: vi.fn(),
    openUserDialog: vi.fn()
}));

vi.mock('@/services/dialogService', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/services/dialogService')>()),
    openGroupDialog: mocks.openGroupDialog,
    openUserDialog: mocks.openUserDialog
}));

import { FeedEntryContent } from './DashboardFeedEntryContent';

function groupChangeRow(overrides: Record<string, unknown> = {}) {
    return {
        created_at: '2026-08-11T00:00:00Z',
        type: 'GroupChange',
        userId: 'usr_friend',
        displayName: 'Friend',
        location: 'grp_test',
        groupName: 'Test Group',
        changeType: 'joined',
        ...overrides
    };
}

describe('dashboard feed GroupChange rows', () => {
    afterEach(() => {
        cleanup();
        vi.clearAllMocks();
    });

    it('renders the group name with the joined badge and opens the group', () => {
        render(<FeedEntryContent row={groupChangeRow()} />);

        expect(
            screen.getByText('view.feed.group_change.joined')
        ).not.toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Test Group' }));

        expect(mocks.openGroupDialog).toHaveBeenCalledWith({
            groupId: 'grp_test',
            title: 'Test Group'
        });
    });

    it('renders the left badge and falls back to the group id', () => {
        render(
            <FeedEntryContent
                row={groupChangeRow({
                    changeType: 'left',
                    groupName: '',
                    location: 'grp_fallback'
                })}
            />
        );

        expect(screen.getByText('view.feed.group_change.left')).not.toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'grp_fallback' }));

        expect(mocks.openGroupDialog).toHaveBeenCalledWith({
            groupId: 'grp_fallback',
            title: 'grp_fallback'
        });
    });

    it('keeps the player name clickable next to the group', () => {
        render(<FeedEntryContent row={groupChangeRow()} />);

        fireEvent.click(screen.getByRole('button', { name: 'Friend' }));

        expect(mocks.openUserDialog).toHaveBeenCalledWith(
            expect.objectContaining({ userId: 'usr_friend' })
        );
    });
});
