// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    cleanup,
    render,
    screen,
    waitFor,
    within
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { WatchedUser } from '@/platform/tauri/bindings';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useWatchedUsersStore } from '@/state/watchedUsersStore';

const mocks = vi.hoisted(() => ({
    appWatchedUsersList: vi.fn(),
    appWatchedUsersRemove: vi.fn(),
    getUserProfile: vi.fn(),
    openUserDialog: vi.fn(),
    toastAdd: vi.fn(),
    runtimeState: {
        auth: {
            currentUserId: 'usr_self',
            currentUserEndpoint: 'https://api.vrchat.cloud/api/1'
        }
    }
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appWatchedUsersList: mocks.appWatchedUsersList,
        appWatchedUsersRemove: mocks.appWatchedUsersRemove
    }
}));

vi.mock('@/state/runtimeStore', () => ({
    useRuntimeStore: <T,>(selector: (state: typeof mocks.runtimeState) => T) =>
        selector(mocks.runtimeState)
}));

vi.mock('@/lib/useKnownUser', () => ({
    useKnownUserFact: () => null
}));

vi.mock('@/repositories/userProfileRepository', () => ({
    default: {
        getUserProfile: mocks.getUserProfile
    }
}));

vi.mock('@/services/entityMediaService', () => ({
    userImage: (user: { iconUrl?: string } | null | undefined) =>
        user?.iconUrl || ''
}));

vi.mock('@/services/dialogService', () => ({
    openUserDialog: mocks.openUserDialog
}));

vi.mock('@/services/toastService', () => ({
    toast: {
        add: mocks.toastAdd
    }
}));

vi.mock('@/ui/hint-tooltip', () => ({
    HintTooltip: ({ children }: { children: ReactElement }) => children
}));

vi.mock('@/components/UserStatusAvatar', () => ({
    UserStatusAvatar: ({ imageUrl = '' }: { imageUrl?: string }) => (
        <span data-testid="user-avatar" data-image-url={imageUrl} />
    )
}));

vi.mock('@/lib/dateTime', () => ({
    formatCompactDateTime: () => 'exact date',
    formatRelativeTime: () => 'relative date'
}));

import { WatchedUsersPage } from './WatchedUsersPage';

function watchedUser(overrides: Partial<WatchedUser> = {}): WatchedUser {
    return {
        userId: 'usr_alice',
        displayName: 'Alice',
        addedAt: '2026-01-02T03:04:05.000Z',
        ...overrides
    };
}

const queryClients: QueryClient[] = [];

function renderPage() {
    const queryClient = new QueryClient({
        defaultOptions: {
            queries: {
                retry: false
            }
        }
    });
    queryClients.push(queryClient);
    return render(
        <QueryClientProvider client={queryClient}>
            <WatchedUsersPage />
        </QueryClientProvider>
    );
}

function rowFor(displayName: string) {
    const row = screen.getByText(displayName).closest('[role="listitem"]');
    if (!(row instanceof HTMLElement)) {
        throw new Error(`Missing watched-user row for ${displayName}`);
    }
    return row;
}

describe('WatchedUsersPage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.appWatchedUsersList.mockResolvedValue([]);
        mocks.appWatchedUsersRemove.mockResolvedValue(true);
        mocks.getUserProfile.mockImplementation(
            ({ userId }: { userId: string }) =>
                Promise.resolve({
                    id: userId,
                    displayName: userId === 'usr_alice' ? 'Alice' : 'Bob',
                    iconUrl: `https://example.test/${userId}.png`
                })
        );
        useWatchedUsersStore.getState().resetWatchedUsers();
        useWatchedUsersStore.setState({
            ownerId: 'usr_self',
            status: 'ready',
            userIds: {
                usr_alice: 'Alice',
                usr_bob: 'Bob'
            }
        });
    });

    afterEach(() => {
        cleanup();
        for (const queryClient of queryClients) {
            queryClient.clear();
        }
        queryClients.length = 0;
    });

    it('renders the empty state when no players are watched', async () => {
        renderPage();

        expect(
            await screen.findByText('watchedUsers.empty_title')
        ).not.toBeNull();
        expect(
            screen.getByText('watchedUsers.empty_description')
        ).not.toBeNull();
        expect(mocks.appWatchedUsersList).toHaveBeenCalledTimes(1);
        expect(
            screen.queryByRole('button', {
                name: 'watchedUsers.actions.unwatch'
            })
        ).toBeNull();
    });

    it('renders rows with avatars, ids and dates, then filters by display name', async () => {
        const user = userEvent.setup();
        mocks.appWatchedUsersList.mockResolvedValue([
            watchedUser(),
            watchedUser({
                userId: 'usr_bob',
                displayName: 'Bob',
                addedAt: '2026-02-03T04:05:06.000Z'
            })
        ]);

        renderPage();

        expect(await screen.findByText('Alice')).not.toBeNull();
        expect(screen.getByText('Bob')).not.toBeNull();
        expect(screen.getByText('usr_alice')).not.toBeNull();
        expect(screen.getAllByText('relative date')).toHaveLength(2);
        await waitFor(() => {
            // 列表按关注时间倒序，最新的 Bob 排在第一行。
            expect(
                screen
                    .getAllByTestId('user-avatar')[0]
                    ?.getAttribute('data-image-url')
            ).toBe('https://example.test/usr_bob.png');
        });

        await user.type(
            screen.getByPlaceholderText('watchedUsers.search_placeholder'),
            'bob'
        );
        await waitFor(() => expect(screen.queryByText('Alice')).toBeNull());
        expect(screen.getByText('Bob')).not.toBeNull();

        await user.clear(
            screen.getByPlaceholderText('watchedUsers.search_placeholder')
        );
        await user.type(
            screen.getByPlaceholderText('watchedUsers.search_placeholder'),
            'nobody'
        );
        expect(
            await screen.findByText('watchedUsers.no_results_title')
        ).not.toBeNull();
    });

    it('filters by user id as well as display name', async () => {
        const user = userEvent.setup();
        mocks.appWatchedUsersList.mockResolvedValue([
            watchedUser(),
            watchedUser({ userId: 'usr_bob', displayName: 'Bob' })
        ]);

        renderPage();
        expect(await screen.findByText('Alice')).not.toBeNull();

        await user.type(
            screen.getByPlaceholderText('watchedUsers.search_placeholder'),
            'usr_bob'
        );
        await waitFor(() => expect(screen.queryByText('Alice')).toBeNull());
        expect(screen.getByText('Bob')).not.toBeNull();
    });

    it('sorts watched players with the most recently added first', async () => {
        mocks.appWatchedUsersList.mockResolvedValue([
            watchedUser(),
            watchedUser({
                userId: 'usr_bob',
                displayName: 'Bob',
                addedAt: '2026-02-03T04:05:06.000Z'
            })
        ]);

        renderPage();
        expect(await screen.findByText('Alice')).not.toBeNull();

        const rows = screen.getAllByRole('listitem');
        expect(rows.map((row) => row.textContent)).toEqual([
            expect.stringContaining('Bob'),
            expect.stringContaining('Alice')
        ]);
    });

    it('prefers the live profile display name over the watched snapshot', async () => {
        mocks.appWatchedUsersList.mockResolvedValue([
            watchedUser({ displayName: 'Old Name' })
        ]);
        mocks.getUserProfile.mockResolvedValue({
            id: 'usr_alice',
            displayName: 'New Name',
            iconUrl: 'https://example.test/usr_alice.png'
        });

        renderPage();

        expect(await screen.findByText('New Name')).not.toBeNull();
        expect(screen.queryByText('Old Name')).toBeNull();
    });

    it('opens the selected user profile with the existing dialog service', async () => {
        const user = userEvent.setup();
        mocks.appWatchedUsersList.mockResolvedValue([watchedUser()]);

        renderPage();
        expect(await screen.findByText('Alice')).not.toBeNull();
        await user.click(
            screen.getByRole('button', {
                name: 'watchedUsers.actions.open_profile'
            })
        );

        expect(mocks.openUserDialog).toHaveBeenCalledWith({
            userId: 'usr_alice',
            title: 'Alice',
            seedData: expect.objectContaining({
                id: 'usr_alice',
                displayName: 'Alice'
            })
        });
    });

    it('removes a row only after a successful unwatch and synchronizes the store', async () => {
        const user = userEvent.setup();
        mocks.appWatchedUsersList.mockResolvedValue([
            watchedUser(),
            watchedUser({ userId: 'usr_bob', displayName: 'Bob' })
        ]);

        renderPage();
        expect(await screen.findByText('Alice')).not.toBeNull();
        await user.click(
            within(rowFor('Alice')).getByRole('button', {
                name: 'watchedUsers.actions.unwatch'
            })
        );

        await waitFor(() =>
            expect(mocks.appWatchedUsersRemove).toHaveBeenCalledWith(
                'usr_alice',
                null
            )
        );
        await waitFor(() => expect(screen.queryByText('Alice')).toBeNull());
        expect(screen.getByText('Bob')).not.toBeNull();
        expect(useWatchedUsersStore.getState().userIds).toEqual({
            usr_bob: 'Bob'
        });
        expect(mocks.toastAdd).not.toHaveBeenCalled();
    });

    it('keeps the row and store entry when unwatching fails', async () => {
        const user = userEvent.setup();
        mocks.appWatchedUsersList.mockResolvedValue([watchedUser()]);
        mocks.appWatchedUsersRemove.mockRejectedValue(
            new Error('remove failed')
        );

        renderPage();
        expect(await screen.findByText('Alice')).not.toBeNull();
        await user.click(
            within(rowFor('Alice')).getByRole('button', {
                name: 'watchedUsers.actions.unwatch'
            })
        );

        await waitFor(() =>
            expect(mocks.toastAdd).toHaveBeenCalledWith({
                type: 'error',
                title: 'watchedUsers.remove_failed'
            })
        );
        expect(screen.getByText('Alice')).not.toBeNull();
        expect(useWatchedUsersStore.getState().userIds).toHaveProperty(
            'usr_alice',
            'Alice'
        );
    });

    it('shows the error state and retries loading', async () => {
        const user = userEvent.setup();
        mocks.appWatchedUsersList
            .mockRejectedValueOnce(new Error('load failed'))
            .mockResolvedValueOnce([watchedUser()]);

        renderPage();
        expect(
            await screen.findByText('watchedUsers.load_error')
        ).not.toBeNull();
        await user.click(
            screen.getByRole('button', { name: 'common.action.retry' })
        );

        expect(await screen.findByText('Alice')).not.toBeNull();
        expect(mocks.appWatchedUsersList).toHaveBeenCalledTimes(2);
    });
});

describe('WatchedUsersPage account scope', () => {
    function seedAccounts(focusedUserId: string | null) {
        useMultiAccountStore.setState({ enabled: true });
        useAccountRegistryStore.setState({
            accounts: [
                { userId: 'usr_self' },
                { userId: 'usr_other' }
            ] as never,
            order: ['usr_self', 'usr_other']
        });
        useAccountScopeStore.setState({ focusedUserId });
    }

    beforeEach(() => {
        useMultiAccountStore.setState({ enabled: true });
        useAccountRegistryStore.setState({ accounts: [], order: [] });
        useAccountScopeStore.setState({ focusedUserId: null });
    });

    afterEach(() => {
        cleanup();
    });

    it('removes the watch entry from the focused account', async () => {
        const user = userEvent.setup();
        seedAccounts('usr_other');
        mocks.appWatchedUsersList.mockResolvedValue([watchedUser()]);

        renderPage();
        expect(await screen.findByText('Alice')).not.toBeNull();
        await user.click(
            within(rowFor('Alice')).getByRole('button', {
                name: 'watchedUsers.actions.unwatch'
            })
        );

        await waitFor(() =>
            expect(mocks.appWatchedUsersRemove).toHaveBeenCalledWith(
                'usr_alice',
                'usr_other'
            )
        );
    });

    it('locks unwatching in aggregate mode', async () => {
        seedAccounts(null);
        mocks.appWatchedUsersList.mockResolvedValue([watchedUser()]);

        renderPage();
        expect(await screen.findByText('Alice')).not.toBeNull();
        const button = within(rowFor('Alice')).getByRole('button', {
            name: 'watchedUsers.actions.unwatch'
        });
        expect((button as HTMLButtonElement).disabled).toBe(true);
        await userEvent.setup().click(button);

        expect(mocks.appWatchedUsersRemove).not.toHaveBeenCalled();
    });
});
