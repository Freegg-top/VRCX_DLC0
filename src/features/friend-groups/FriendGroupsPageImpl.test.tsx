// @vitest-environment jsdom

import {
    cleanup,
    render,
    screen,
    waitFor,
    within
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FriendRosterById } from '@/domain/friends/types';

const mocks = vi.hoisted(() => ({
    getSnapshots: vi.fn(),
    saveSnapshot: vi.fn(),
    getUserGroups: vi.fn(),
    getGroupProfile: vi.fn(),
    openUserDialog: vi.fn(),
    openGroupDialog: vi.fn(),
    confirm: vi.fn(),
    runtimeState: {
        auth: {
            currentUserId: 'usr_self' as string | null,
            currentUserDisplayName: 'Me',
            currentUserEndpoint: 'https://api.vrchat.cloud/api/1'
        }
    }
}));

vi.mock('@/repositories/friendGroupsRepository', () => ({
    default: {
        getSnapshots: mocks.getSnapshots,
        saveSnapshot: mocks.saveSnapshot
    }
}));

vi.mock('@/repositories/groupProfileRepository', () => ({
    default: {
        getUserGroups: mocks.getUserGroups,
        getGroupProfile: mocks.getGroupProfile
    }
}));

vi.mock('@/state/runtimeStore', () => {
    const useRuntimeStore = <T,>(
        selector: (state: typeof mocks.runtimeState) => T
    ) => selector(mocks.runtimeState);
    useRuntimeStore.getState = () => mocks.runtimeState;
    return { useRuntimeStore };
});

vi.mock('@/state/modalStore', () => ({
    useModalStore: <T,>(
        selector: (state: { confirm: typeof mocks.confirm }) => T
    ) => selector({ confirm: mocks.confirm })
}));

vi.mock('@/state/preferencesStore', () => ({
    usePreferencesStore: <T,>(
        selector: (state: { tablePageSizes: number[] }) => T
    ) => selector({ tablePageSizes: [10, 50, 100] })
}));

vi.mock('@/services/dialogService', () => ({
    openUserDialog: mocks.openUserDialog,
    openGroupDialog: mocks.openGroupDialog
}));

import { useFriendRosterStore } from '@/state/friendRosterStore';

import { resetFriendGroups } from './friendGroupsEngine';
import { FriendGroupsPage } from './FriendGroupsPageImpl';
import { friendGroupsPacing } from './friendGroupsRateLimit';

function setRoster(friendsById: FriendRosterById) {
    useFriendRosterStore.setState({
        friendsById,
        loadStatus: 'ready',
        currentUserId: 'usr_self'
    });
}

function renderPage() {
    return render(<FriendGroupsPage />);
}

describe('FriendGroupsPage', () => {
    const originalInterval = friendGroupsPacing.intervalMs;

    beforeEach(() => {
        vi.clearAllMocks();
        mocks.runtimeState.auth.currentUserId = 'usr_self';
        mocks.saveSnapshot.mockResolvedValue(undefined);
        mocks.getUserGroups.mockResolvedValue([]);
        mocks.getGroupProfile.mockImplementation(
            ({ groupId }: { groupId: string }) =>
                Promise.resolve({
                    memberCount: groupId === 'grp_small' ? 500 : 20
                })
        );
        mocks.confirm.mockResolvedValue({ ok: false, reason: 'cancel' });
        friendGroupsPacing.intervalMs = 0;
        resetFriendGroups();
        setRoster({
            usr_a: { id: 'usr_a', displayName: 'Friend A' },
            usr_b: { id: 'usr_b', displayName: 'Friend B' }
        } as unknown as FriendRosterById);
        mocks.getSnapshots.mockResolvedValue([
            {
                userId: 'usr_a',
                groups: [
                    { id: 'grp_big', name: 'Big Group' },
                    { id: 'grp_small', name: 'Small Group' }
                ],
                updatedAt: ''
            },
            {
                userId: 'usr_b',
                groups: [{ id: 'grp_big', name: 'Big Group' }],
                updatedAt: ''
            }
        ]);
    });

    afterEach(() => {
        cleanup();
        friendGroupsPacing.intervalMs = originalInterval;
        resetFriendGroups();
    });

    it('loads the saved snapshots and lists groups by friend count', async () => {
        renderPage();

        expect(screen.getByText('view.friend_groups.header')).not.toBeNull();
        expect(screen.getByText('Me')).not.toBeNull();

        const rows = await screen.findAllByRole('listitem');
        expect(rows).toHaveLength(2);
        expect(within(rows[0]).getByText('Big Group')).not.toBeNull();
        expect(rows[0].textContent).toContain(
            'view.friend_groups.friends_count'
        );
        expect(within(rows[1]).getByText('Small Group')).not.toBeNull();
        // 快照覆盖了全部好友：不会再去打群组接口。
        expect(mocks.getUserGroups).not.toHaveBeenCalled();
    });

    it('expands a group to show its friend members and opens their profile', async () => {
        const user = userEvent.setup();
        renderPage();

        const row = (await screen.findAllByRole('listitem'))[0];
        await user.click(
            within(row).getByRole('button', {
                name: 'view.friend_groups.toggle_members'
            })
        );

        const member = await screen.findByRole('button', { name: /Friend A/ });
        expect(member.textContent).toContain('view.friend_groups.friend_tag');

        await user.click(member);
        expect(mocks.openUserDialog).toHaveBeenCalledWith(
            expect.objectContaining({ userId: 'usr_a' })
        );
    });

    it('opens the group dialog from the group name without toggling the row', async () => {
        const user = userEvent.setup();
        renderPage();

        const row = (await screen.findAllByRole('listitem'))[0];
        await user.click(
            within(row).getByRole('button', { name: 'Big Group' })
        );

        expect(mocks.openGroupDialog).toHaveBeenCalledWith({
            groupId: 'grp_big'
        });
        expect(
            within(row).queryByRole('button', { name: /Friend A/ })
        ).toBeNull();
    });

    it('filters the list with the search box', async () => {
        const user = userEvent.setup();
        renderPage();
        await screen.findAllByRole('listitem');

        await user.type(
            screen.getByRole('textbox', {
                name: 'view.friend_groups.search'
            }),
            'small'
        );

        const rows = await screen.findAllByRole('listitem');
        expect(rows).toHaveLength(1);
        expect(within(rows[0]).getByText('Small Group')).not.toBeNull();
    });

    it('re-sorts by member count once the background counts arrive', async () => {
        const user = userEvent.setup();
        renderPage();
        const rows = await screen.findAllByRole('listitem');
        expect(within(rows[0]).getByText('Big Group')).not.toBeNull();

        await waitFor(() =>
            expect(mocks.getGroupProfile).toHaveBeenCalledTimes(2)
        );

        await user.click(
            screen.getByRole('button', {
                name: 'view.friend_groups.sort_members'
            })
        );

        const sorted = await screen.findAllByRole('listitem');
        expect(within(sorted[0]).getByText('Small Group')).not.toBeNull();
    });

    it('only re-fetches every friend after the refresh confirmation', async () => {
        const user = userEvent.setup();
        renderPage();
        await screen.findAllByRole('listitem');

        await user.click(
            screen.getByRole('button', { name: 'view.friend_groups.refresh' })
        );
        expect(mocks.confirm).toHaveBeenCalledTimes(1);
        expect(mocks.getUserGroups).not.toHaveBeenCalled();

        mocks.confirm.mockResolvedValue({ ok: true, reason: 'ok' });
        await user.click(
            screen.getByRole('button', { name: 'view.friend_groups.refresh' })
        );

        await waitFor(() =>
            expect(mocks.getUserGroups).toHaveBeenCalledTimes(2)
        );
        expect(mocks.getUserGroups).toHaveBeenCalledWith({
            userId: 'usr_a',
            force: true
        });
    });

    it('shows an empty state and a hint when the snapshots cannot be read', async () => {
        mocks.getSnapshots.mockRejectedValue(new Error('command not found'));
        renderPage();

        expect(
            await screen.findByText('view.friend_groups.empty')
        ).not.toBeNull();
        expect(
            screen.getByText('view.friend_groups.snapshot_error')
        ).not.toBeNull();
    });
});
