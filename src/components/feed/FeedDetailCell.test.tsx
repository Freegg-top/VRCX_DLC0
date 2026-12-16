// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { FeedRow } from '@/components/feed/feedTypes';

const mocks = vi.hoisted(() => ({
    openGroupDialog: vi.fn(),
    openUserDialog: vi.fn()
}));

vi.mock('@/services/dialogService', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/services/dialogService')>()),
    openGroupDialog: mocks.openGroupDialog,
    openUserDialog: mocks.openUserDialog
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

    it('renders the joined sentence and opens the clicked group', () => {
        const view = render(<FeedDetailCell row={groupChangeRow()} />);

        // 老项目是一句话：谓语 + 空格 + 群组名，没有状态点徽标。
        expect(view.container.textContent).toBe(
            'view.feed.group_change_joined Test Group'
        );
        expect(view.container.querySelectorAll('button')).toHaveLength(1);
        fireEvent.click(screen.getByRole('button', { name: 'Test Group' }));

        expect(mocks.openGroupDialog).toHaveBeenCalledWith({
            groupId: 'grp_test',
            title: 'Test Group'
        });
    });

    it('renders the left sentence', () => {
        const view = render(
            <FeedDetailCell row={groupChangeRow({ changeType: 'left' })} />
        );

        expect(view.container.textContent).toBe(
            'view.feed.group_change_left Test Group'
        );
    });

    it('falls back to joined for an unknown change type', () => {
        const view = render(
            <FeedDetailCell row={groupChangeRow({ changeType: 'whatever' })} />
        );

        expect(view.container.textContent).toBe(
            'view.feed.group_change_joined Test Group'
        );
    });

    it('keeps the group name as plain text when the id is not a group id', () => {
        const view = render(
            <FeedDetailCell
                row={groupChangeRow({
                    location: '',
                    groupName: 'Legacy Group'
                })}
            />
        );

        expect(view.container.textContent).toBe(
            'view.feed.group_change_joined Legacy Group'
        );
        expect(view.container.querySelector('button')).toBeNull();
        expect(mocks.openGroupDialog).not.toHaveBeenCalled();
    });

    it('falls back to the group id when the row has no group name', () => {
        const view = render(
            <FeedDetailCell row={groupChangeRow({ groupName: null })} />
        );

        expect(view.container.textContent).toBe(
            'view.feed.group_change_joined grp_test'
        );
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

function mutualRow(overrides: Partial<FeedRow> = {}): FeedRow {
    return {
        created_at: '2026-08-11T00:00:00Z',
        type: 'MutualFriendshipStart',
        userId: 'usr_a',
        displayName: 'Alice',
        friendId: 'usr_b',
        friendDisplayName: 'Bob',
        ownerUserId: 'usr_me',
        ...overrides
    };
}

describe('mutual friend feed rendering', () => {
    afterEach(() => {
        cleanup();
        vi.clearAllMocks();
    });

    it('renders A and B becoming friends and opens each user dialog', () => {
        render(<FeedDetailCell row={mutualRow()} />);

        expect(screen.getByText('view.feed.mutual_and')).not.toBeNull();
        expect(
            screen.getByText('view.feed.mutual_friendship_start_predicate')
        ).not.toBeNull();
        expect(screen.queryByText('Alice')).not.toBeNull();
        expect(screen.queryByText('Bob')).not.toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Alice' }));
        expect(mocks.openUserDialog).toHaveBeenLastCalledWith(
            expect.objectContaining({ userId: 'usr_a', title: 'Alice' })
        );

        fireEvent.click(screen.getByRole('button', { name: 'Bob' }));
        expect(mocks.openUserDialog).toHaveBeenLastCalledWith(
            expect.objectContaining({ userId: 'usr_b', title: 'Bob' })
        );
    });

    it('renders the watched mutual friend type with the start predicate', () => {
        render(<FeedDetailCell row={mutualRow({ type: 'MutualFriend' })} />);

        expect(
            screen.getByText('view.feed.mutual_friendship_start_predicate')
        ).not.toBeNull();
        expect(screen.getByRole('button', { name: 'Bob' })).not.toBeNull();
    });

    it('renders the friendship end predicate', () => {
        render(
            <FeedDetailCell row={mutualRow({ type: 'MutualFriendshipEnd' })} />
        );

        expect(
            screen.getByText('view.feed.mutual_friendship_end_predicate')
        ).not.toBeNull();
        expect(
            screen.queryByText('view.feed.mutual_friendship_start_predicate')
        ).toBeNull();
    });

    it('renders the opt-out suffix without B', () => {
        render(
            <FeedDetailCell
                row={mutualRow({
                    type: 'MutualOptOut',
                    friendId: null,
                    friendDisplayName: null
                })}
            />
        );

        expect(
            screen.getByText('view.feed.mutual_opt_out_suffix')
        ).not.toBeNull();
        expect(screen.queryByText('view.feed.mutual_and')).toBeNull();
        expect(screen.getByRole('button', { name: 'Alice' })).not.toBeNull();
        expect(screen.queryByText('Bob')).toBeNull();
    });

    it('keeps the names as plain text when the row has no user ids', () => {
        render(
            <FeedDetailCell
                row={mutualRow({
                    userId: '',
                    displayName: 'Alice',
                    friendId: '',
                    friendDisplayName: 'Bob'
                })}
            />
        );

        expect(screen.queryByRole('button')).toBeNull();
        expect(screen.getByText('Alice')).not.toBeNull();
        expect(screen.getByText('Bob')).not.toBeNull();
    });

    it('renders nothing for an unknown type without throwing', () => {
        const view = render(
            <FeedDetailCell row={mutualRow({ type: 'SomethingNew' })} />
        );

        expect(view.container.textContent).toBe('');
    });

    it('renders an icon for each mutual type', () => {
        for (const type of [
            'MutualFriend',
            'MutualFriendshipStart',
            'MutualFriendshipEnd',
            'MutualOptOut'
        ]) {
            const view = render(
                <FeedTypeIndicator
                    label={`view.feed.filters.${type}`}
                    type={type}
                />
            );

            expect(view.container.querySelector('svg')).not.toBeNull();
            expect(
                screen.getByText(`view.feed.filters.${type}`)
            ).not.toBeNull();
            cleanup();
        }
    });
});
