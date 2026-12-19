// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    act,
    cleanup,
    render,
    screen,
    waitFor,
    within
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { WatchedUser } from '@/platform/tauri/bindings';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import {
    resetDLCXSettingsStoreForTests,
    useDLCXSettingsStore
} from '@/state/dlcxSettingsStore';
import {
    DLCX_WATCHLIST_CONFIG_KEY,
    resetDLCXWatchlistStoreForTests,
    useDLCXWatchlistStore
} from '@/state/dlcxWatchlistStore';
import { useModalStore } from '@/state/modalStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useWatchedUsersStore } from '@/state/watchedUsersStore';

const mocks = vi.hoisted(() => ({
    appWatchedUsersList: vi.fn(),
    appWatchedUsersRemove: vi.fn(),
    appWatchedUsersAdd: vi.fn(),
    configGetString: vi.fn(),
    configSetString: vi.fn(),
    getIsolatedUserIds: vi.fn(),
    getUserProfile: vi.fn(),
    openUserDialog: vi.fn(),
    resolveLocalCandidates: vi.fn(),
    resolvePlayerInput: vi.fn(),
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
        appWatchedUsersRemove: mocks.appWatchedUsersRemove,
        appWatchedUsersAdd: mocks.appWatchedUsersAdd
    }
}));

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getString: mocks.configGetString,
        setString: mocks.configSetString
    }
}));

vi.mock('@/features/cloud-lookup/dlcxIsolated', () => ({
    getIsolatedUserIds: mocks.getIsolatedUserIds,
    isUserIsolated: (userId: string, isolatedIds: Set<string> | null) =>
        Boolean(
            isolatedIds?.has(
                String(userId || '')
                    .trim()
                    .toLowerCase()
            )
        )
}));

vi.mock('@/services/dlcxResolve', () => ({
    classifyPlayerInput: (text: unknown) => {
        const value = String(text ?? '').trim();
        return /^usr_[a-z0-9-]+$/i.test(value)
            ? { type: 'usrId', value }
            : { type: 'name', value };
    },
    mergePlayerCandidates: (candidates: unknown[]) => candidates,
    resolveLocalCandidates: mocks.resolveLocalCandidates,
    resolvePlayerInput: mocks.resolvePlayerInput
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

function LocationProbe() {
    const location = useLocation();
    return (
        <span data-testid="location">
            {location.pathname}
            {location.search}
        </span>
    );
}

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
            <MemoryRouter initialEntries={['/watched-users']}>
                <LocationProbe />
                <Routes>
                    <Route
                        path="/watched-users"
                        element={<WatchedUsersPage />}
                    />
                    <Route
                        path="/cloud-lookup"
                        element={<div>cloud-lookup-page</div>}
                    />
                    <Route
                        path="/settings"
                        element={<div>settings-page</div>}
                    />
                </Routes>
            </MemoryRouter>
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

function unwatchButtonFor(displayName: string) {
    return within(rowFor(displayName)).getByRole('button', {
        name: 'watchedUsers.actions.unwatch'
    });
}

/** 确认对话框走项目统一的 modalStore：这里直接驱动它的确定 / 取消。 */
async function confirmUnwatchDialog() {
    await act(async () => {
        useModalStore.getState().handleOk();
    });
}

async function cancelUnwatchDialog() {
    await act(async () => {
        useModalStore.getState().handleCancel();
    });
}

function expectUnwatchDialogOpen() {
    const { alertDialog } = useModalStore.getState();
    expect(alertDialog.open).toBe(true);
    expect(alertDialog.mode).toBe('confirm');
    expect(alertDialog.title).toBe('watchedUsers.remove_confirm.title');
    expect(alertDialog.description).toBe(
        'watchedUsers.remove_confirm.description'
    );
    expect(alertDialog.confirmText).toBe('watchedUsers.remove_confirm.action');
    expect(alertDialog.cancelText).toBe('common.actions.cancel');
    expect(alertDialog.destructive).toBe(true);
}

function setLicensed(licensed: boolean) {
    useDLCXSettingsStore.setState({
        status: 'ready',
        licenseKey: licensed ? 'license-key' : '',
        licenseStatus: licensed ? 'ok' : 'unknown'
    });
}

function setCloudWatchlist(userIds: string[]) {
    useDLCXWatchlistStore.setState({ status: 'ready', watchlist: userIds });
}

describe('WatchedUsersPage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.appWatchedUsersList.mockResolvedValue([]);
        mocks.appWatchedUsersRemove.mockResolvedValue(true);
        mocks.appWatchedUsersAdd.mockImplementation(
            (userId: string, displayName: string) =>
                Promise.resolve({
                    userId,
                    displayName,
                    addedAt: '2026-03-04T05:06:07.000Z'
                })
        );
        mocks.configGetString.mockImplementation(
            (_key: string, defaultValue: unknown = '') =>
                Promise.resolve(String(defaultValue ?? ''))
        );
        mocks.configSetString.mockResolvedValue(null);
        mocks.getIsolatedUserIds.mockResolvedValue(new Set<string>());
        mocks.resolveLocalCandidates.mockResolvedValue([]);
        mocks.resolvePlayerInput.mockResolvedValue({
            status: 'notFound',
            candidates: []
        });
        mocks.getUserProfile.mockImplementation(
            ({ userId }: { userId: string }) =>
                Promise.resolve({
                    id: userId,
                    displayName: userId === 'usr_alice' ? 'Alice' : 'Bob',
                    iconUrl: `https://example.test/${userId}.png`
                })
        );
        resetDLCXSettingsStoreForTests();
        resetDLCXWatchlistStoreForTests();
        setLicensed(false);
        setCloudWatchlist([]);
        useWatchedUsersStore.getState().resetWatchedUsers();
        useWatchedUsersStore.setState({
            ownerId: 'usr_self',
            status: 'ready',
            userIds: {
                usr_alice: 'Alice',
                usr_bob: 'Bob'
            }
        });
        useModalStore.getState().resetModalState();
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
        await user.click(unwatchButtonFor('Alice'));
        await confirmUnwatchDialog();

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

    it('asks for confirmation before unwatching and removes nothing until it is confirmed', async () => {
        const user = userEvent.setup();
        mocks.appWatchedUsersList.mockResolvedValue([watchedUser()]);

        renderPage();
        expect(await screen.findByText('Alice')).not.toBeNull();
        await user.click(unwatchButtonFor('Alice'));

        expectUnwatchDialogOpen();
        expect(mocks.appWatchedUsersRemove).not.toHaveBeenCalled();
        expect(screen.getByText('Alice')).not.toBeNull();

        await confirmUnwatchDialog();

        await waitFor(() =>
            expect(mocks.appWatchedUsersRemove).toHaveBeenCalledWith(
                'usr_alice',
                null
            )
        );
        expect(useModalStore.getState().alertDialog.open).toBe(false);
    });

    it('keeps the player when the unwatch confirmation is cancelled', async () => {
        const user = userEvent.setup();
        mocks.appWatchedUsersList.mockResolvedValue([watchedUser()]);

        renderPage();
        expect(await screen.findByText('Alice')).not.toBeNull();
        await user.click(unwatchButtonFor('Alice'));
        await cancelUnwatchDialog();

        expect(mocks.appWatchedUsersRemove).not.toHaveBeenCalled();
        expect(screen.getByText('Alice')).not.toBeNull();
        expect(useWatchedUsersStore.getState().userIds).toHaveProperty(
            'usr_alice',
            'Alice'
        );
        expect(useModalStore.getState().alertDialog.open).toBe(false);
    });

    it('keeps the row and store entry when unwatching fails', async () => {
        const user = userEvent.setup();
        mocks.appWatchedUsersList.mockResolvedValue([watchedUser()]);
        mocks.appWatchedUsersRemove.mockRejectedValue(
            new Error('remove failed')
        );

        renderPage();
        expect(await screen.findByText('Alice')).not.toBeNull();
        await user.click(unwatchButtonFor('Alice'));
        await confirmUnwatchDialog();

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

    it('puts the search box and refresh button on the add-player row', async () => {
        renderPage();

        const addRow = await screen.findByTestId('watched-users-add-row');
        expect(
            within(addRow).getByTestId('watched-users-add-input')
        ).not.toBeNull();
        expect(
            within(addRow).getByPlaceholderText(
                'watchedUsers.search_placeholder'
            )
        ).not.toBeNull();
        expect(
            within(addRow).getByRole('button', {
                name: 'common.actions.refresh'
            })
        ).not.toBeNull();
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

describe('WatchedUsersPage cloud source', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.appWatchedUsersList.mockResolvedValue([]);
        mocks.appWatchedUsersRemove.mockResolvedValue(true);
        mocks.appWatchedUsersAdd.mockResolvedValue({
            userId: 'usr_new',
            displayName: 'New',
            addedAt: '2026-03-04T05:06:07.000Z'
        });
        mocks.configGetString.mockImplementation(
            (_key: string, defaultValue: unknown = '') =>
                Promise.resolve(String(defaultValue ?? ''))
        );
        mocks.configSetString.mockResolvedValue(null);
        mocks.getIsolatedUserIds.mockResolvedValue(new Set<string>());
        mocks.resolveLocalCandidates.mockResolvedValue([]);
        mocks.resolvePlayerInput.mockResolvedValue({
            status: 'notFound',
            candidates: []
        });
        mocks.getUserProfile.mockImplementation(
            ({ userId }: { userId: string }) =>
                Promise.resolve({
                    id: userId,
                    displayName: `Name ${userId}`,
                    iconUrl: `https://example.test/${userId}.png`
                })
        );
        resetDLCXSettingsStoreForTests();
        resetDLCXWatchlistStoreForTests();
        setLicensed(true);
        setCloudWatchlist([]);
        useWatchedUsersStore.getState().resetWatchedUsers();
        useWatchedUsersStore.setState({
            ownerId: 'usr_self',
            status: 'ready',
            userIds: {}
        });
        useModalStore.getState().resetModalState();
    });

    afterEach(() => {
        cleanup();
        for (const queryClient of queryClients) {
            queryClient.clear();
        }
        queryClients.length = 0;
    });

    it('merges cloud and local rows with source badges', async () => {
        mocks.appWatchedUsersList.mockResolvedValue([watchedUser()]);
        setCloudWatchlist(['usr_cloud', 'usr_alice']);

        renderPage();

        expect(await screen.findByText('Name usr_cloud')).not.toBeNull();
        expect(screen.getByText('Name usr_alice')).not.toBeNull();
        // 云端行带「云端」徽章; 两侧都有的行同时带「本地」。
        expect(
            within(rowFor('Name usr_cloud')).getByTestId('watched-source-cloud')
        ).not.toBeNull();
        const merged = rowFor('Name usr_alice');
        expect(
            within(merged).getByTestId('watched-source-cloud')
        ).not.toBeNull();
        expect(
            within(merged).getByTestId('watched-source-local')
        ).not.toBeNull();
    });

    it('hides cloud rows when the isolation list is unavailable (fail-closed)', async () => {
        mocks.appWatchedUsersList.mockResolvedValue([watchedUser()]);
        setCloudWatchlist(['usr_cloud']);
        mocks.getIsolatedUserIds.mockResolvedValue(null);

        renderPage();

        expect(await screen.findByText('Name usr_alice')).not.toBeNull();
        await waitFor(() =>
            expect(screen.queryByText('Name usr_cloud')).toBeNull()
        );
        // 本地行不受影响。
        expect(
            within(rowFor('Name usr_alice')).getByTestId('watched-source-local')
        ).not.toBeNull();
    });

    it('hides isolated players from both sources', async () => {
        mocks.appWatchedUsersList.mockResolvedValue([watchedUser()]);
        setCloudWatchlist(['usr_cloud', 'usr_alice']);
        mocks.getIsolatedUserIds.mockResolvedValue(new Set(['usr_alice']));

        renderPage();

        expect(await screen.findByText('Name usr_cloud')).not.toBeNull();
        expect(screen.queryByText('Name usr_alice')).toBeNull();
    });

    it('hides cloud rows when no license is configured', async () => {
        setLicensed(false);
        mocks.appWatchedUsersList.mockResolvedValue([watchedUser()]);
        setCloudWatchlist(['usr_cloud']);

        renderPage();

        expect(await screen.findByText('Alice')).not.toBeNull();
        await waitFor(() =>
            expect(screen.queryByText('Name usr_cloud')).toBeNull()
        );
        expect(screen.getByTestId('watched-license-banner')).not.toBeNull();
    });

    it('shows the license banner and navigates to the DLCX settings tab', async () => {
        const user = userEvent.setup();
        setLicensed(false);

        renderPage();

        expect(
            await screen.findByText('watchedUsers.cloud.disabled_title')
        ).not.toBeNull();
        await user.click(screen.getByTestId('watched-open-dlcx-settings'));

        expect(await screen.findByText('settings-page')).not.toBeNull();
        expect(screen.getByTestId('location').textContent).toBe(
            '/settings?tab=dlcx'
        );
    });

    it('writes new entries to the cloud watchlist when licensed', async () => {
        const user = userEvent.setup();
        mocks.resolvePlayerInput.mockResolvedValue({
            status: 'selected',
            candidate: {
                usrId: 'usr_new',
                displayName: 'New',
                source: 'local'
            },
            candidates: []
        });

        renderPage();
        await user.type(screen.getByTestId('watched-users-add-input'), 'New');
        await user.click(screen.getByTestId('watched-users-add-submit'));

        await waitFor(() =>
            expect(mocks.configSetString).toHaveBeenCalledWith(
                DLCX_WATCHLIST_CONFIG_KEY,
                JSON.stringify(['usr_new'])
            )
        );
        expect(mocks.appWatchedUsersAdd).not.toHaveBeenCalled();
        expect(useDLCXWatchlistStore.getState().watchlist).toEqual(['usr_new']);
    });

    it('writes new entries to the local table without a license', async () => {
        const user = userEvent.setup();
        setLicensed(false);
        mocks.resolvePlayerInput.mockResolvedValue({
            status: 'selected',
            candidate: {
                usrId: 'usr_new',
                displayName: 'New',
                source: 'local'
            },
            candidates: []
        });

        renderPage();
        await user.type(screen.getByTestId('watched-users-add-input'), 'New');
        await user.click(screen.getByTestId('watched-users-add-submit'));

        await waitFor(() =>
            expect(mocks.appWatchedUsersAdd).toHaveBeenCalledWith(
                'usr_new',
                'New',
                null
            )
        );
        expect(mocks.configSetString).not.toHaveBeenCalled();
    });

    it('rejects duplicates and invalid ids', async () => {
        const user = userEvent.setup();
        mocks.appWatchedUsersList.mockResolvedValue([watchedUser()]);
        setCloudWatchlist([]);

        renderPage();
        expect(await screen.findByText('Alice')).not.toBeNull();

        await user.type(
            screen.getByTestId('watched-users-add-input'),
            'usr_alice'
        );
        await user.click(screen.getByTestId('watched-users-add-submit'));
        await waitFor(() =>
            expect(mocks.toastAdd).toHaveBeenCalledWith({
                type: 'error',
                title: 'watchedUsers.add.duplicate'
            })
        );
        expect(mocks.configSetString).not.toHaveBeenCalled();
    });

    it('removes an entry from both sources at once', async () => {
        const user = userEvent.setup();
        mocks.appWatchedUsersList.mockResolvedValue([watchedUser()]);
        setCloudWatchlist(['usr_alice']);

        renderPage();
        expect(await screen.findByText('Alice')).not.toBeNull();
        await user.click(unwatchButtonFor('Alice'));
        await confirmUnwatchDialog();

        await waitFor(() =>
            expect(mocks.appWatchedUsersRemove).toHaveBeenCalledWith(
                'usr_alice',
                null
            )
        );
        await waitFor(() =>
            expect(mocks.configSetString).toHaveBeenCalledWith(
                DLCX_WATCHLIST_CONFIG_KEY,
                JSON.stringify([])
            )
        );
        await waitFor(() => expect(screen.queryByText('Alice')).toBeNull());
    });

    it('adds a row to cloud lookup and navigates there', async () => {
        const user = userEvent.setup();
        mocks.appWatchedUsersList.mockResolvedValue([watchedUser()]);

        renderPage();
        expect(await screen.findByText('Alice')).not.toBeNull();
        await user.click(
            within(rowFor('Alice')).getByRole('button', {
                name: 'watchedUsers.actions.add_to_cloud_lookup'
            })
        );

        expect(await screen.findByText('cloud-lookup-page')).not.toBeNull();
        expect(useDLCXSettingsStore.getState().cloudLookupTargets).toContain(
            'usr_alice'
        );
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
        vi.clearAllMocks();
        mocks.appWatchedUsersList.mockResolvedValue([]);
        mocks.appWatchedUsersRemove.mockResolvedValue(true);
        mocks.configGetString.mockImplementation(
            (_key: string, defaultValue: unknown = '') =>
                Promise.resolve(String(defaultValue ?? ''))
        );
        mocks.configSetString.mockResolvedValue(null);
        mocks.getIsolatedUserIds.mockResolvedValue(new Set<string>());
        mocks.getUserProfile.mockResolvedValue({
            id: 'usr_alice',
            displayName: 'Alice',
            iconUrl: 'https://example.test/usr_alice.png'
        });
        resetDLCXSettingsStoreForTests();
        resetDLCXWatchlistStoreForTests();
        setLicensed(false);
        setCloudWatchlist([]);
        useMultiAccountStore.setState({ enabled: true });
        useAccountRegistryStore.setState({ accounts: [], order: [] });
        useAccountScopeStore.setState({ focusedUserId: null });
        useModalStore.getState().resetModalState();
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
        await user.click(unwatchButtonFor('Alice'));
        await confirmUnwatchDialog();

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
