import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    hostAvailable: true,
    runtimeAuth: { currentUserId: 'usr_a', currentUserSnapshot: null },
    invalidateMirrors: vi.fn(),
    commands: {
        appAccountOverviewList: vi.fn(),
        appAccountMultiAccountSettingsGet: vi.fn(),
        appVrchatAuthSavedSnapshotGet: vi.fn(),
        appAccountPresenceList: vi.fn(),
        appAccountFriendRosters: vi.fn(),
        appRuntimeSessionState: vi.fn(),
        appConfigListValues: vi.fn(),
        appMobileAccountSyncModeGet: vi.fn()
    }
}));

vi.mock('../bindings', () => ({ commands: mocks.commands }));

vi.mock('./mobileHost', () => ({
    isMobileHostAvailable: () => mocks.hostAvailable,
    describeMobileCommandError: (error: unknown) =>
        error instanceof Error ? error.message : String(error)
}));

vi.mock('./mobileAccountScopePreviewFlag', () => ({
    loadMobileAccountScopePreviewMock: async () => false
}));

vi.mock('./mobileRuntimeBridge', () => ({
    invalidateMobileAccountScopeMirrors: () => mocks.invalidateMirrors()
}));

vi.mock('@/state/runtimeStore', () => ({
    useRuntimeStore: { getState: () => ({ auth: mocks.runtimeAuth }) }
}));

type Controller = typeof import('./mobileAccountScopeController');
type ScopeStore = typeof import('../state/mobileAccountScopeStore');

async function loadAll(): Promise<{
    controller: Controller;
    store: ScopeStore['useMobileAccountScopeStore'];
}> {
    vi.resetModules();
    const controller = await import('./mobileAccountScopeController');
    const { useMobileAccountScopeStore } =
        await import('../state/mobileAccountScopeStore');
    return { controller, store: useMobileAccountScopeStore };
}

function overview(ownerUserId: string, syncStatus = 'realtime') {
    return {
        ownerUserId,
        friendCount: 10,
        feedCount: 5,
        unreadNotificationCount: 2,
        lastSyncedAt: null,
        syncStatus
    };
}

function seedCommands(): void {
    mocks.commands.appAccountOverviewList.mockResolvedValue([
        overview('usr_a'),
        overview('usr_b', 'logged_out')
    ]);
    mocks.commands.appAccountMultiAccountSettingsGet.mockResolvedValue({
        enabled: true
    });
    mocks.commands.appVrchatAuthSavedSnapshotGet.mockResolvedValue({
        lastUserLoggedIn: 'usr_a',
        savedCredentialsList: [
            { user: { id: 'usr_a', displayName: 'A', username: 'a' } },
            { user: { id: 'usr_b', displayName: 'B', username: 'b' } }
        ]
    });
    mocks.commands.appAccountPresenceList.mockResolvedValue([
        {
            ownerUserId: 'usr_a',
            state: 'online',
            statusDescription: '',
            location: ''
        },
        {
            ownerUserId: 'usr_b',
            state: 'offline',
            statusDescription: '',
            location: ''
        }
    ]);
    mocks.commands.appAccountFriendRosters.mockResolvedValue([
        {
            ownerUserId: 'usr_b',
            friendUserIds: ['usr_x'],
            friends: [{ userId: 'usr_x', displayName: 'X', avatarUrl: '' }]
        }
    ]);
    mocks.commands.appRuntimeSessionState.mockResolvedValue({
        activeAccountUserId: 'usr_a',
        onlineAccountIds: ['usr_a']
    });
    mocks.commands.appConfigListValues.mockResolvedValue([
        { key: 'accountOrder', value: '["usr_b","usr_a"]' },
        { key: 'accountIdentity', value: '{}' }
    ]);
    mocks.commands.appMobileAccountSyncModeGet.mockImplementation(
        async () => 'realtime'
    );
}

describe('hydrateMobileAccountScope', () => {
    beforeEach(() => {
        mocks.hostAvailable = true;
        mocks.invalidateMirrors.mockReset();
        for (const command of Object.values(mocks.commands)) {
            command.mockReset();
        }
        seedCommands();
    });

    it('lands on an empty single-account scope without a host', async () => {
        const { controller, store } = await loadAll();
        mocks.hostAvailable = false;
        await controller.hydrateMobileAccountScope();
        const state = store.getState();
        expect(state.hydrated).toBe(true);
        expect(state.accounts).toEqual([]);
        expect(mocks.commands.appAccountOverviewList).not.toHaveBeenCalled();
    });

    it('builds accounts, order, identities and rosters from the command surface', async () => {
        const { controller, store } = await loadAll();
        await controller.hydrateMobileAccountScope();
        const state = store.getState();
        expect(state.status).toBe('ready');
        // 账号顺序取桌面持久化的 accountOrder。
        expect(state.order).toEqual(['usr_b', 'usr_a']);
        expect(state.accounts.map((account) => account.userId)).toEqual([
            'usr_b',
            'usr_a'
        ]);
        const active = state.accounts.find(
            (account) => account.userId === 'usr_a'
        );
        expect(active?.isCurrent).toBe(true);
        expect(active?.presenceState).toBe('online');
        expect(active?.unreadNotificationCount).toBe(2);
        expect(state.identitiesById.usr_a?.slot).toBeGreaterThanOrEqual(1);
        expect(state.rostersByOwner.usr_b?.rowsById.usr_x?.displayName).toBe(
            'X'
        );
    });

    it('drops a focus on an account that is no longer saved', async () => {
        const { controller, store } = await loadAll();
        store.getState().setFocusedUserId('usr_removed');
        await controller.hydrateMobileAccountScope();
        expect(store.getState().focusedUserId).toBeNull();
    });

    it('records the error and still leaves the loading state', async () => {
        const { controller, store } = await loadAll();
        mocks.commands.appAccountOverviewList.mockRejectedValue(
            new Error('boom')
        );
        mocks.commands.appAccountMultiAccountSettingsGet.mockRejectedValue(
            new Error('boom')
        );
        mocks.commands.appVrchatAuthSavedSnapshotGet.mockRejectedValue(
            new Error('boom')
        );
        mocks.commands.appAccountPresenceList.mockRejectedValue(
            new Error('boom')
        );
        mocks.commands.appAccountFriendRosters.mockRejectedValue(
            new Error('boom')
        );
        mocks.commands.appRuntimeSessionState.mockRejectedValue(
            new Error('boom')
        );
        mocks.commands.appConfigListValues.mockRejectedValue(new Error('boom'));
        await controller.hydrateMobileAccountScope();
        expect(store.getState().hydrated).toBe(true);
    });
});

describe('focusMobileAccountScope', () => {
    beforeEach(() => {
        mocks.hostAvailable = true;
        mocks.invalidateMirrors.mockReset();
        for (const command of Object.values(mocks.commands)) {
            command.mockReset();
        }
        seedCommands();
    });

    it('switches the scope and invalidates the list mirrors once', async () => {
        const { controller, store } = await loadAll();
        await controller.hydrateMobileAccountScope();
        controller.focusMobileAccountScope('usr_b');
        expect(store.getState().focusedUserId).toBe('usr_b');
        expect(mocks.invalidateMirrors).toHaveBeenCalledTimes(1);

        controller.focusMobileAccountScope('usr_b');
        expect(mocks.invalidateMirrors).toHaveBeenCalledTimes(1);

        controller.restoreMobileMergedScope();
        expect(store.getState().focusedUserId).toBeNull();
        expect(mocks.invalidateMirrors).toHaveBeenCalledTimes(2);
    });

    it('ignores focus when multi-account UI is not visible', async () => {
        const { controller, store } = await loadAll();
        mocks.commands.appAccountMultiAccountSettingsGet.mockResolvedValue({
            enabled: false
        });
        await controller.hydrateMobileAccountScope();
        controller.focusMobileAccountScope('usr_b');
        expect(store.getState().focusedUserId).toBeNull();
        expect(mocks.invalidateMirrors).not.toHaveBeenCalled();
    });

    it('resets the whole scope on logout', async () => {
        const { controller, store } = await loadAll();
        await controller.hydrateMobileAccountScope();
        controller.focusMobileAccountScope('usr_b');
        controller.resetMobileAccountScope();
        const state = store.getState();
        expect(state.focusedUserId).toBeNull();
        expect(state.accounts).toEqual([]);
        expect(state.hydrated).toBe(false);
    });
});
