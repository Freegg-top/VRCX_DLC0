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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FriendRosterById } from '@/domain/friends/types';
import type { FriendNetworkMetUserRow } from '@/repositories/friendNetworkRepository';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import {
    focusOwnerScopeAccount,
    ownerScopeAccount,
    resetOwnerScopeStores
} from '@/test/ownerScopeFixtures';

const mocks = vi.hoisted(() => ({
    getMetUsers: vi.fn(),
    getAnalysis: vi.fn(),
    saveAnalysis: vi.fn(),
    getAllMutualFriends: vi.fn(),
    getUserProfile: vi.fn(),
    openUserDialog: vi.fn(),
    confirm: vi.fn(),
    runtimeState: {
        auth: {
            currentUserId: 'usr_self' as string | null,
            currentUserDisplayName: 'Me',
            currentUserEndpoint: 'https://api.vrchat.cloud/api/1'
        }
    }
}));

vi.mock('@/repositories/friendNetworkRepository', () => ({
    default: {
        getMetUsers: mocks.getMetUsers,
        getAnalysis: mocks.getAnalysis,
        saveAnalysis: mocks.saveAnalysis
    }
}));

vi.mock('@/repositories/userProfileRepository', () => ({
    default: {
        getAllMutualFriends: mocks.getAllMutualFriends,
        getUserProfile: mocks.getUserProfile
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

vi.mock('@/lib/useKnownUser', () => ({
    useKnownUserFact: () => null
}));

vi.mock('@/services/entityMediaService', () => ({
    userImage: (user: { iconUrl?: string } | null | undefined) =>
        user?.iconUrl || ''
}));

vi.mock('@/services/dialogService', () => ({
    openUserDialog: mocks.openUserDialog
}));

vi.mock('@/components/UserStatusAvatar', () => ({
    UserStatusAvatar: ({ imageUrl = '' }: { imageUrl?: string }) => (
        <span data-testid="user-avatar" data-image-url={imageUrl} />
    )
}));

vi.mock('@/lib/dateTime', () => ({
    formatDateTime: () => 'exact date'
}));

import { resetFriendNetworkAnalysis } from './friend-network/friendNetworkAnalysisEngine';
import { useFriendNetworkAnalysisStore } from './friend-network/friendNetworkAnalysisEngine';
import { resetFriendNetworkPageSessionForTests } from './friend-network/useFriendNetworkPageState';
import { FriendNetworkPage } from './FriendNetworkPageImpl';

function metRow(
    overrides: Partial<FriendNetworkMetUserRow> = {}
): FriendNetworkMetUserRow {
    return {
        userId: 'usr_met',
        displayName: 'Met Player',
        joinCount: 3,
        lastSeen: '2026-01-02T03:04:05.000Z',
        ...overrides
    };
}

const queryClients: QueryClient[] = [];

function renderPage() {
    const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } }
    });
    queryClients.push(queryClient);
    return render(
        <QueryClientProvider client={queryClient}>
            <FriendNetworkPage />
        </QueryClientProvider>
    );
}

function setRoster(friendsById: FriendRosterById) {
    // 直接 setState 绕过了 store 的归一化（它总会补 `$presence`）——
    // 合并名册按 presence 分桶，这里补上真实名册行一定有的字段。
    const normalized = Object.fromEntries(
        Object.entries(friendsById).map(([userId, friend]) => [
            userId,
            {
                ...friend,
                $presence: (friend as { $presence?: unknown }).$presence ?? {
                    kind: 'offline'
                }
            }
        ])
    ) as FriendRosterById;
    useFriendRosterStore.setState({
        friendsById: normalized,
        loadStatus: 'ready',
        currentUserId: 'usr_self'
    });
}

async function loadPool(user: ReturnType<typeof userEvent.setup>) {
    await user.click(
        screen.getByRole('button', { name: 'friend_network.met_load' })
    );
}

async function selectFriend(
    user: ReturnType<typeof userEvent.setup>,
    label: string
) {
    await user.click(
        screen.getByRole('button', { name: 'friend_network.search_friend' })
    );
    await user.click(await screen.findByRole('button', { name: label }));
}

describe('FriendNetworkPage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.runtimeState.auth.currentUserId = 'usr_self';
        mocks.getMetUsers.mockResolvedValue([metRow()]);
        mocks.getAnalysis.mockResolvedValue([]);
        mocks.saveAnalysis.mockResolvedValue(undefined);
        mocks.getAllMutualFriends.mockResolvedValue({
            rows: [{ id: 'usr_friend_a' }],
            persisted: false
        });
        mocks.getUserProfile.mockImplementation(
            ({ userId }: { userId: string }) =>
                Promise.resolve({
                    id: userId,
                    displayName: 'Met Player',
                    iconUrl: `https://example.test/${userId}.png`
                })
        );
        mocks.confirm.mockResolvedValue({ ok: false, reason: 'cancel' });
        resetFriendNetworkPageSessionForTests();
        resetFriendNetworkAnalysis();
        setRoster({
            usr_friend_a: {
                id: 'usr_friend_a',
                displayName: 'Friend A'
            }
        } as unknown as FriendRosterById);
    });

    afterEach(() => {
        cleanup();
        resetFriendNetworkPageSessionForTests();
        resetFriendNetworkAnalysis();
        resetOwnerScopeStores();
        for (const queryClient of queryClients) {
            queryClient.clear();
        }
        queryClients.length = 0;
    });

    it('asks for the met pool before showing any friend results', () => {
        renderPage();

        expect(screen.getByText('friend_network.met_need_pool')).not.toBeNull();
        expect(screen.getByText('friend_network.header')).not.toBeNull();
        expect(screen.getByText('Me')).not.toBeNull();
        expect(mocks.getMetUsers).not.toHaveBeenCalled();
    });

    it('loads the met pool and lists the friends-of-friend rows', async () => {
        const user = userEvent.setup();
        renderPage();

        await loadPool(user);

        expect(
            await screen.findByText('friend_network.met_pool_count')
        ).not.toBeNull();
        expect(screen.getByText('friend_network.select_hint')).not.toBeNull();
        await waitFor(() =>
            expect(mocks.getAllMutualFriends).toHaveBeenCalledWith({
                userId: 'usr_met'
            })
        );

        await selectFriend(user, 'Friend A');

        const row = await screen.findByRole('listitem');
        expect(within(row).getByText('Met Player')).not.toBeNull();
        expect(row.textContent).toContain('friend_network.last_met');
        expect(row.textContent).toContain('friend_network.met_instances');
        expect(
            screen.getByText('friend_network.metfof_summary_local')
        ).not.toBeNull();
        expect(screen.getByText('friend_network.page_info')).not.toBeNull();
    });

    it('reports an empty pool when the log has no met players', async () => {
        const user = userEvent.setup();
        mocks.getMetUsers.mockResolvedValue([]);
        renderPage();

        await loadPool(user);

        expect(
            await screen.findByText('friend_network.met_empty')
        ).not.toBeNull();
        expect(mocks.getAllMutualFriends).not.toHaveBeenCalled();
    });

    it('shows an empty result hint when the selected friend has no met friends', async () => {
        const user = userEvent.setup();
        mocks.getAllMutualFriends.mockResolvedValue({
            rows: [],
            persisted: false
        });
        renderPage();

        await loadPool(user);
        await waitFor(() =>
            expect(mocks.getAllMutualFriends).toHaveBeenCalled()
        );
        await selectFriend(user, 'Friend A');

        expect(
            await screen.findByText('friend_network.metfof_empty')
        ).not.toBeNull();
        expect(screen.queryByRole('listitem')).toBeNull();
    });

    it('opens the player profile from a result row', async () => {
        const user = userEvent.setup();
        renderPage();

        await loadPool(user);
        await waitFor(() =>
            expect(mocks.getAllMutualFriends).toHaveBeenCalled()
        );
        await selectFriend(user, 'Friend A');

        const row = await screen.findByRole('listitem');
        await user.click(within(row).getByRole('button'));

        expect(mocks.openUserDialog).toHaveBeenCalledWith(
            expect.objectContaining({ userId: 'usr_met' })
        );
    });

    it('marks instance hosts and keeps the load error visible', async () => {
        const user = userEvent.setup();
        setRoster({
            usr_friend_a: {
                id: 'usr_friend_a',
                displayName: 'Friend A',
                location: 'wrld_1:12345~friends(usr_met)'
            }
        } as unknown as FriendRosterById);
        renderPage();

        await loadPool(user);
        await waitFor(() =>
            expect(mocks.getAllMutualFriends).toHaveBeenCalled()
        );
        await selectFriend(user, 'Friend A');

        expect(
            await within(await screen.findByRole('listitem')).findByText(
                'friend_network.owner_signal'
            )
        ).not.toBeNull();

        mocks.getMetUsers.mockRejectedValue(new Error('command not found'));
        await loadPool(user);

        expect(
            await screen.findByText('friend_network.met_load_failed')
        ).not.toBeNull();
    });

    it('re-analyzes only after the refresh confirmation', async () => {
        const user = userEvent.setup();
        renderPage();

        await loadPool(user);
        await waitFor(() =>
            expect(mocks.getAllMutualFriends).toHaveBeenCalledTimes(1)
        );
        // 刷新按钮在后台反查进行中不可用，等本轮（1 人/秒）跑完。
        await waitFor(
            () =>
                expect(useFriendNetworkAnalysisStore.getState().running).toBe(
                    false
                ),
            { timeout: 5000 }
        );

        mocks.confirm.mockResolvedValue({ ok: false, reason: 'cancel' });
        await user.click(
            screen.getByRole('button', { name: 'friend_network.refresh' })
        );
        expect(mocks.getMetUsers).toHaveBeenCalledTimes(1);

        mocks.confirm.mockResolvedValue({ ok: true, reason: 'ok' });
        await user.click(
            screen.getByRole('button', { name: 'friend_network.refresh' })
        );
        await waitFor(() => expect(mocks.getMetUsers).toHaveBeenCalledTimes(2));
        await waitFor(() =>
            expect(mocks.getAllMutualFriends).toHaveBeenCalledTimes(2)
        );
    });

    it('labels the focused view with the focused account', () => {
        useAccountRegistryStore.getState().setAccountRegistry({
            accounts: [
                ownerScopeAccount('usr_self'),
                { ...ownerScopeAccount('usr_other'), displayName: 'Other' }
            ],
            identities: [],
            order: ['usr_self', 'usr_other']
        });
        focusOwnerScopeAccount('usr_other');
        renderPage();

        expect(screen.getByText('Other')).not.toBeNull();
        expect(screen.queryByText('Me')).toBeNull();
    });
});
