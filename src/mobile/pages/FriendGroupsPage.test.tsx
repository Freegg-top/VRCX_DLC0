// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useSecondaryFriendRosterStore } from '@/state/secondaryFriendRosterStore';

import type { AccountFriendEntry } from '../bindings';
import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { FriendGroupsPage } from './FriendGroupsPage';

const snapshotGet = vi.fn();
const snapshotSave = vi.fn();
const userGroupsGet = vi.fn();
const groupGet = vi.fn();
let hostAvailable = true;

vi.mock('../bindings', () => ({
    commands: {
        appFriendGroupsSnapshotGet: (...args: unknown[]) =>
            snapshotGet(...args),
        appFriendGroupsSnapshotSave: (...args: unknown[]) =>
            snapshotSave(...args),
        appVrchatGroupUserGroupsGet: (...args: unknown[]) =>
            userGroupsGet(...args),
        appVrchatGroupGet: (...args: unknown[]) => groupGet(...args)
    }
}));

vi.mock('../runtime/mobileHost', () => ({
    isMobileHostAvailable: () => hostAvailable,
    describeMobileCommandError: (error: unknown) =>
        error instanceof Error ? error.message : String(error ?? '').trim()
}));

vi.mock('@/state/runtimeStore', () => {
    const state = {
        auth: { currentUserId: 'usr_self', currentUserSnapshot: null }
    };
    const useRuntimeStore = (selector: (value: typeof state) => unknown) =>
        selector(state);
    useRuntimeStore.getState = () => state;
    return { useRuntimeStore };
});

function scopeAccount(userId: string, isCurrent: boolean): MobileScopeAccount {
    return {
        userId,
        displayName: userId === 'usr_self' ? 'Self' : 'Other',
        username: userId,
        iconUrl: '',
        isCurrent,
        presenceState: 'offline',
        presenceStatusDescription: '',
        presenceLocation: '',
        friendCount: null,
        feedCount: null,
        unreadNotificationCount: null,
        syncStatus: null,
        syncMode: null
    };
}

function accountFriend(
    userId: string,
    displayName: string
): AccountFriendEntry {
    return {
        userId,
        displayName,
        avatarUrl: '',
        friendNumber: 0
    };
}

function httpResponse(json: unknown, status = 200) {
    return { status, data: JSON.stringify(json) };
}

function renderPage() {
    return render(
        <MemoryRouter initialEntries={['/friend-groups']}>
            <FriendGroupsPage />
        </MemoryRouter>
    );
}

beforeEach(async () => {
    snapshotGet.mockReset().mockResolvedValue([]);
    snapshotSave.mockReset().mockResolvedValue(null);
    userGroupsGet.mockReset().mockResolvedValue(httpResponse([]));
    groupGet.mockReset().mockResolvedValue(httpResponse({ memberCount: 0 }));
    hostAvailable = true;

    const pacing =
        await import('../components/friendgroups/friendGroupsPacing');
    pacing.mobileFriendGroupsPacing.intervalMs = 0;
    pacing.mobileFriendGroupsPacing.cooldownPollMs = 0;
    pacing.mobileFriendGroupsPacing.waitDeadlineMs = 0;
    pacing.resetFriendGroupsPacing();

    const { resetMobileFriendGroups } =
        await import('../runtime/mobileFriendGroupsController');
    resetMobileFriendGroups();

    useFriendRosterStore.getState().resetRoster();
    useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
    useMobileAccountScopeStore.getState().reset();
    useMobileAccountScopeStore.getState().setSnapshot({
        multiAccountEnabled: true,
        accounts: [scopeAccount('usr_self', true)],
        order: ['usr_self'],
        identitiesById: {},
        rostersByOwner: {}
    });
});

afterEach(() => {
    cleanup();
});

describe('FriendGroupsPage', () => {
    it('renders the groups rebuilt from the saved snapshots', async () => {
        useFriendRosterStore.getState().setRosterSnapshot({
            currentUserId: 'usr_self',
            friendsById: {
                usr_alice: {
                    id: 'usr_alice',
                    displayName: 'Alice',
                    username: 'alice',
                    status: 'active',
                    statusDescription: '',
                    iconUrl: '',
                    tags: []
                }
            },
            presenceById: {},
            generation: 1
        });
        snapshotGet.mockResolvedValue([
            {
                userId: 'usr_alice',
                groups: [{ id: 'grp_a', name: 'Alpha' }],
                updatedAt: '2026-12-13T05:00:00.000Z'
            }
        ]);

        renderPage();

        expect(await screen.findByText('Alpha')).toBeTruthy();
        expect(screen.getByText('friendgroups.friends_count')).toBeTruthy();
        // 成员数还没补拉回来时如实显示「未知」，不编数字。
        expect(screen.getByText('friendgroups.members_unknown')).toBeTruthy();
        expect(snapshotGet).toHaveBeenCalledWith(null);
    });

    it('shows the empty state when nothing has been fetched yet', async () => {
        useFriendRosterStore.getState().setRosterSnapshot({
            currentUserId: 'usr_self',
            friendsById: {},
            presenceById: {},
            generation: 1
        });

        renderPage();

        expect(await screen.findByText('friendgroups.empty')).toBeTruthy();
        expect(userGroupsGet).not.toHaveBeenCalled();
    });

    it('shows a localized failure with the raw detail behind a toggle', async () => {
        useFriendRosterStore.getState().setRosterSnapshot({
            currentUserId: 'usr_self',
            friendsById: {},
            presenceById: {},
            generation: 1
        });
        snapshotGet.mockRejectedValue(new Error('snapshot table missing'));

        renderPage();

        expect(await screen.findByText('friendgroups.error')).toBeTruthy();
        expect(screen.queryByText('snapshot table missing')).toBeNull();
        await userEvent.click(screen.getByText('settings.error_detail_show'));
        expect(screen.getByText('snapshot table missing')).toBeTruthy();
    });

    it('shows the host-unavailable state in a browser preview', async () => {
        useFriendRosterStore.getState().setRosterSnapshot({
            currentUserId: 'usr_self',
            friendsById: {},
            presenceById: {},
            generation: 1
        });
        hostAvailable = false;

        renderPage();

        expect(
            await screen.findByText('friendgroups.host_unavailable')
        ).toBeTruthy();
        expect(snapshotGet).not.toHaveBeenCalled();
    });

    it('reads the snapshots of the focused account and labels it', async () => {
        useFriendRosterStore.getState().setRosterSnapshot({
            currentUserId: 'usr_self',
            friendsById: {},
            presenceById: {},
            generation: 1
        });
        useMobileAccountScopeStore.getState().setSnapshot({
            multiAccountEnabled: true,
            accounts: [
                scopeAccount('usr_self', true),
                scopeAccount('usr_other', false)
            ],
            order: ['usr_self', 'usr_other'],
            identitiesById: {},
            rostersByOwner: {
                usr_other: {
                    rowsById: {
                        usr_alice: accountFriend('usr_alice', 'Alice')
                    }
                }
            }
        });
        useMobileAccountScopeStore.getState().setFocusedUserId('usr_other');
        snapshotGet.mockResolvedValue([
            {
                userId: 'usr_alice',
                groups: [{ id: 'grp_a', name: 'Alpha' }],
                updatedAt: ''
            }
        ]);

        renderPage();

        expect(await screen.findByText('Alpha')).toBeTruthy();
        expect(screen.getByText('friendgroups.account_label')).toBeTruthy();
        expect(snapshotGet).toHaveBeenCalledWith(['usr_other']);
        // 聚焦账号的好友名册来自它自己的切片（不是当前会话账号的名册）：
        // 快照里这位好友的名字就是从那份切片里取出来的。
        await userEvent.click(
            screen.getByRole('button', {
                name: 'friendgroups.toggle_members'
            })
        );
        expect(screen.getByText('Alice')).toBeTruthy();
    });

    it('expands the members of a group and filters by name', async () => {
        useFriendRosterStore.getState().setRosterSnapshot({
            currentUserId: 'usr_self',
            friendsById: {
                usr_alice: {
                    id: 'usr_alice',
                    displayName: 'Alice',
                    username: 'alice',
                    status: 'active',
                    statusDescription: '',
                    iconUrl: '',
                    tags: []
                }
            },
            presenceById: {},
            generation: 1
        });
        snapshotGet.mockResolvedValue([
            {
                userId: 'usr_alice',
                groups: [
                    { id: 'grp_a', name: 'Alpha' },
                    { id: 'grp_b', name: 'Beta' }
                ],
                updatedAt: ''
            }
        ]);

        renderPage();

        expect(await screen.findByText('Alpha')).toBeTruthy();
        await userEvent.click(
            screen.getAllByRole('button', {
                name: 'friendgroups.toggle_members'
            })[0]
        );
        expect(screen.getByText('Alice')).toBeTruthy();

        const search = screen.getByLabelText('friendgroups.search_placeholder');
        await userEvent.type(search, 'bet');
        await waitFor(() => {
            expect(screen.queryByText('Alpha')).toBeNull();
        });
        expect(screen.getByText('Beta')).toBeTruthy();
    });

    it('confirms before re-fetching every friend in the background', async () => {
        useFriendRosterStore.getState().setRosterSnapshot({
            currentUserId: 'usr_self',
            friendsById: {
                usr_alice: {
                    id: 'usr_alice',
                    displayName: 'Alice',
                    username: 'alice',
                    status: 'active',
                    statusDescription: '',
                    iconUrl: '',
                    tags: []
                }
            },
            presenceById: {},
            generation: 1
        });
        snapshotGet.mockResolvedValue([
            {
                userId: 'usr_alice',
                groups: [{ id: 'grp_a', name: 'Alpha' }],
                updatedAt: ''
            }
        ]);

        renderPage();

        await screen.findByText('Alpha');
        await userEvent.click(
            screen.getByRole('button', { name: 'friendgroups.refresh' })
        );
        expect(screen.getByText('friendgroups.refresh_confirm')).toBeTruthy();
        await userEvent.click(
            screen.getByText('friendgroups.refresh_confirm_ok')
        );

        await waitFor(() => {
            expect(userGroupsGet).toHaveBeenCalledWith({
                userId: 'usr_alice'
            });
        });
    });
});
