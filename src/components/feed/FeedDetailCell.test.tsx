// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { FeedRow } from '@/components/feed/feedTypes';

const mocks = vi.hoisted(() => ({
    openGroupDialog: vi.fn()
}));

vi.mock('@/services/dialogService', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/services/dialogService')>()),
    openGroupDialog: mocks.openGroupDialog
}));

import { FeedDetailCell } from './FeedDetailCell';
import { FeedTypeIndicator } from './FeedTypeIndicator';

function groupChangeRow(overrides: Partial<FeedRow> = {}): FeedRow {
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

describe('GroupChange feed rendering', () => {
    afterEach(() => {
        cleanup();
        vi.clearAllMocks();
    });

    it('renders the joined badge and opens the clicked group', () => {
        render(<FeedDetailCell row={groupChangeRow()} />);

        expect(
            screen.getByText('view.feed.group_change.joined')
        ).not.toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Test Group' }));

        expect(mocks.openGroupDialog).toHaveBeenCalledWith({
            groupId: 'grp_test',
            title: 'Test Group'
        });
    });

    it('renders the left badge', () => {
        render(<FeedDetailCell row={groupChangeRow({ changeType: 'left' })} />);

        expect(screen.getByText('view.feed.group_change.left')).not.toBeNull();
    });

    it('renders the group change type icon', () => {
        const view = render(
            <FeedTypeIndicator
                label="view.feed.filters.GroupChange"
                type="GroupChange"
            />
        );

        expect(view.container.querySelector('svg')).not.toBeNull();
        expect(
            screen.getByText('view.feed.filters.GroupChange')
        ).not.toBeNull();
    });
});
