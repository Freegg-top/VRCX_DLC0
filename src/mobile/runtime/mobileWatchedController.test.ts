// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { MobileScopeAccount } from '../state/mobileAccountScopeStore';

const mocks = vi.hoisted(() => ({
    appWatchedUsersList: vi.fn(),
    appWatchedUsersAdd: vi.fn(),
    appWatchedUsersRemove: vi.fn(),
    appWatchedUsersToggle: vi.fn(),
    appWatchedUserMutualFriendsGet: vi.fn(),
    appVrchatUserGet: vi.fn(),
    appUserTablesEnsure: vi.fn(),
    runtimeAuth: {
        currentUserId: 'usr_self',
        currentUserEndpoint: 'https://api.vrchat.cloud/api/1',
        currentUserSnapshot: null as unknown
    }
}));

vi.mock('../bindings', () => ({
    commands: {
        appWatchedUsersList: (...args: unknown[]) =>
            mocks.appWatchedUsersList(...args),
        appWatchedUsersAdd: (...args: unknown[]) =>
            mocks.appWatchedUsersAdd(...args),
        appWatchedUsersRemove: (...args: unknown[]) =>
            mocks.appWatchedUsersRemove(...args),
        appWatchedUsersToggle: (...args: unknown[]) =>
            mocks.appWatchedUsersToggle(...args),
        appWatchedUserMutualFriendsGet: (...args: unknown[]) =>
            mocks.appWatchedUserMutualFriendsGet(...args),
        appVrchatUserGet: (...args: unknown[]) =>
            mocks.appVrchatUserGet(...args),
        appUserTablesEnsure: (...args: unknown[]) =>
            mocks.appUserTablesEnsure(...args)
    }
}));

vi.mock('@/state/runtimeStore', () => {
    const useRuntimeStore = (selector: (state: unknown) => unknown) =>
        selector({ auth: mocks.runtimeAuth });
    return {
        useRuntimeStore: Object.assign(useRuntimeStore, {
            getState: () => ({ auth: mocks.runtimeAuth })
        })
    };
});

type Controller = typeof import('./mobileWatchedController');
type WatchedStore = typeof import('../state/mobileWatchedStore');
type ScopeStore = typeof import('../state/mobileAccountScopeStore');

/**
 * 控制器有模块级去重状态（请求序号 / 行档案并发表），每个用例重新加载一份干净的；
 * 账号范围镜像也要用**同一份新模块**（`vi.resetModules` 之后旧引用指向的是废弃实例）。
 */
let scopeStore: ScopeStore['useMobileAccountScopeStore'];

async function loadController(): Promise<{
    controller: Controller;
    store: WatchedStore['useMobileWatchedStore'];
}> {
    vi.resetModules();
    const [scopeModule, { useMobileWatchedStore }, controller] =
        await Promise.all([
            import('../state/mobileAccountScopeStore'),
            import('../state/mobileWatchedStore'),
            import('./mobileWatchedController')
        ]);
    scopeStore = scopeModule.useMobileAccountScopeStore;
    return { controller, store: useMobileWatchedStore };
}

function scopeAccount(userId: string, isCurrent: boolean): MobileScopeAccount {
    return {
        userId,
        displayName: userId,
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

function setScope(
    accounts: MobileScopeAccount[],
    focusedUserId: string | null = null
) {
    scopeStore.getState().setSnapshot({
        multiAccountEnabled: true,
        accounts,
        order: accounts.map((account) => account.userId),
        identitiesById: {},
        rostersByOwner: {}
    });
    scopeStore.getState().setFocusedUserId(focusedUserId);
}

const SELF_ONLY = [scopeAccount('usr_self', true)];
const TWO_ACCOUNTS = [
    scopeAccount('usr_self', true),
    scopeAccount('usr_other', false)
];

/** 默认单账号（只有当前会话账号）。 */
async function setupSingle() {
    const loaded = await loadController();
    setScope(SELF_ONLY);
    return loaded;
}

function setHost(available: boolean) {
    if (available) {
        (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
        return;
    }
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
}

describe('mobileWatchedController', () => {
    beforeEach(() => {
        mocks.appWatchedUsersList.mockReset().mockResolvedValue([]);
        mocks.appWatchedUsersAdd.mockReset();
        mocks.appWatchedUsersRemove.mockReset().mockResolvedValue(true);
        mocks.appWatchedUsersToggle.mockReset().mockResolvedValue(true);
        mocks.appWatchedUserMutualFriendsGet.mockReset();
        mocks.appVrchatUserGet.mockReset();
        mocks.appUserTablesEnsure.mockReset().mockResolvedValue(undefined);
        mocks.runtimeAuth.currentUserId = 'usr_self';
        setHost(true);
    });

    it('loads the list through the session path and sorts newest first', async () => {
        const { controller, store } = await setupSingle();
        mocks.appWatchedUsersList.mockResolvedValue([
            {
                userId: 'usr_old',
                displayName: 'Old',
                addedAt: '2026-01-01T00:00:00Z'
            },
            {
                userId: 'usr_new',
                displayName: 'New',
                addedAt: '2026-05-01T00:00:00Z'
            }
        ]);

        await controller.loadMobileWatchedUsers();

        expect(mocks.appWatchedUsersList).toHaveBeenCalledTimes(1);
        expect(mocks.appWatchedUsersList).toHaveBeenCalledWith(null);
        expect(store.getState().status).toBe('ready');
        expect(store.getState().rows.map((row) => row.userId)).toEqual([
            'usr_new',
            'usr_old'
        ]);
        // 单账号路径的行不带 owner。
        expect(store.getState().rows[0]?.ownerUserIds).toEqual([]);
    });

    it('lands on an empty list without inventing rows', async () => {
        const { controller, store } = await setupSingle();
        mocks.appWatchedUsersList.mockResolvedValue([]);

        await controller.loadMobileWatchedUsers();

        expect(store.getState().status).toBe('ready');
        expect(store.getState().rows).toEqual([]);
        expect(store.getState().error).toBeNull();
    });

    it('records the raw command error as the failure detail', async () => {
        const { controller, store } = await setupSingle();
        mocks.appWatchedUsersList.mockRejectedValue(
            new Error('Tauri command failed: db locked')
        );

        await controller.loadMobileWatchedUsers();

        expect(store.getState().status).toBe('error');
        expect(store.getState().error).toBe('Tauri command failed: db locked');
    });

    it('falls back to the host-unavailable state without calling commands', async () => {
        const { controller, store } = await setupSingle();
        setHost(false);

        await controller.loadMobileWatchedUsers();

        expect(store.getState().status).toBe('host-unavailable');
        expect(mocks.appWatchedUsersList).not.toHaveBeenCalled();
    });

    it('reads every account separately in the merged view and keeps row owners', async () => {
        const { controller, store } = await loadController();
        setScope(TWO_ACCOUNTS);
        mocks.appWatchedUsersList.mockImplementation(
            async (ownerUserIds: string[] | null) => {
                if (ownerUserIds?.[0] === 'usr_other') {
                    return [
                        {
                            userId: 'usr_shared',
                            displayName: 'Shared (other)',
                            addedAt: '2026-01-01T00:00:00Z'
                        },
                        {
                            userId: 'usr_other_only',
                            displayName: 'Other only',
                            addedAt: '2026-02-01T00:00:00Z'
                        }
                    ];
                }
                return [
                    {
                        userId: 'usr_shared',
                        displayName: 'Shared (self)',
                        addedAt: '2026-03-01T00:00:00Z'
                    }
                ];
            }
        );

        await controller.loadMobileWatchedUsers();

        expect(mocks.appWatchedUsersList).toHaveBeenCalledTimes(2);
        expect(mocks.appWatchedUsersList).toHaveBeenCalledWith(['usr_self']);
        expect(mocks.appWatchedUsersList).toHaveBeenCalledWith(['usr_other']);
        const byId = new Map(
            store.getState().rows.map((row) => [row.userId, row])
        );
        expect(byId.get('usr_shared')?.ownerUserIds).toEqual([
            'usr_self',
            'usr_other'
        ]);
        // 最早加入的那条胜出（与后端合并口径一致）。
        expect(byId.get('usr_shared')?.displayName).toBe('Shared (other)');
        expect(byId.get('usr_other_only')?.ownerUserIds).toEqual(['usr_other']);
    });

    it('reads only the focused account when another account is focused', async () => {
        const { controller, store } = await loadController();
        setScope(TWO_ACCOUNTS, 'usr_other');
        mocks.appWatchedUsersList.mockResolvedValue([
            {
                userId: 'usr_a',
                displayName: 'A',
                addedAt: '2026-01-01T00:00:00Z'
            }
        ]);

        await controller.loadMobileWatchedUsers();

        expect(mocks.appWatchedUsersList).toHaveBeenCalledTimes(1);
        expect(mocks.appWatchedUsersList).toHaveBeenCalledWith(['usr_other']);
        expect(store.getState().rows[0]?.ownerUserIds).toEqual([]);
    });

    it('adds through the session account and reloads the list', async () => {
        const { controller, store } = await setupSingle();
        mocks.appWatchedUsersAdd.mockResolvedValue({
            userId: 'usr_new',
            displayName: 'New',
            addedAt: '2026-05-01T00:00:00Z'
        });

        const result = await controller.addMobileWatchedUser({
            userId: 'usr_new',
            displayName: ' New '
        });

        expect(mocks.appWatchedUsersAdd).toHaveBeenCalledWith(
            'usr_new',
            'New',
            null
        );
        expect(result).toEqual({
            ok: true,
            data: { userId: 'usr_new', displayName: 'New', refreshed: false }
        });
        // 写成功后整表重取一次。
        expect(mocks.appWatchedUsersList).toHaveBeenCalledTimes(1);
        expect(store.getState().pendingUserIds).toEqual([]);
    });

    it('reports a duplicate add as a display name refresh', async () => {
        const { controller } = await setupSingle();
        mocks.appWatchedUsersList.mockResolvedValue([
            {
                userId: 'usr_a',
                displayName: 'Old name',
                addedAt: '2026-01-01T00:00:00Z'
            }
        ]);
        await controller.loadMobileWatchedUsers();
        mocks.appWatchedUsersAdd.mockResolvedValue({
            userId: 'usr_a',
            displayName: 'New name',
            addedAt: '2026-01-01T00:00:00Z'
        });

        const result = await controller.addMobileWatchedUser({
            userId: 'usr_a',
            displayName: 'New name'
        });

        expect(result.ok).toBe(true);
        expect(result.ok && result.data.refreshed).toBe(true);
    });

    it('rejects an invalid id before touching the backend', async () => {
        const { controller } = await setupSingle();

        const result = await controller.addMobileWatchedUser({
            userId: 'Alice',
            displayName: 'Alice'
        });

        expect(result).toEqual({ ok: false, reason: 'invalid-id', detail: '' });
        expect(mocks.appWatchedUsersAdd).not.toHaveBeenCalled();
    });

    it('refuses to add in the merged view instead of using the session account', async () => {
        const { controller } = await loadController();
        setScope(TWO_ACCOUNTS);

        const result = await controller.addMobileWatchedUser({
            userId: 'usr_new',
            displayName: 'New'
        });

        expect(result.ok).toBe(false);
        expect(!result.ok && result.reason).toBe('missing-owner');
        expect(mocks.appWatchedUsersAdd).not.toHaveBeenCalled();
    });

    it('unwatches a merged row with that row owner', async () => {
        const { controller } = await loadController();
        setScope(TWO_ACCOUNTS);

        const result = await controller.removeMobileWatchedUser({
            userId: 'usr_a',
            ownerUserIds: ['usr_other']
        });

        expect(result.ok).toBe(true);
        expect(mocks.appWatchedUsersRemove).toHaveBeenCalledWith(
            'usr_a',
            'usr_other'
        );
    });

    it('refuses a merged row watched by several accounts', async () => {
        const { controller } = await loadController();
        setScope(TWO_ACCOUNTS);

        const result = await controller.removeMobileWatchedUser({
            userId: 'usr_a',
            ownerUserIds: ['usr_self', 'usr_other']
        });

        expect(!result.ok && result.reason).toBe('ambiguous-owner');
        expect(mocks.appWatchedUsersRemove).not.toHaveBeenCalled();
    });

    it('unwatches with the focused account when another account is focused', async () => {
        const { controller } = await loadController();
        setScope(TWO_ACCOUNTS, 'usr_other');

        const result = await controller.removeMobileWatchedUser({
            userId: 'usr_a'
        });

        expect(result.ok).toBe(true);
        expect(mocks.appWatchedUsersRemove).toHaveBeenCalledWith(
            'usr_a',
            'usr_other'
        );
    });

    it('keeps the row when unwatching fails', async () => {
        const { controller, store } = await setupSingle();
        mocks.appWatchedUsersList.mockResolvedValue([
            {
                userId: 'usr_a',
                displayName: 'A',
                addedAt: '2026-01-01T00:00:00Z'
            }
        ]);
        await controller.loadMobileWatchedUsers();
        mocks.appWatchedUsersRemove.mockRejectedValue(new Error('nope'));

        const result = await controller.removeMobileWatchedUser({
            userId: 'usr_a'
        });

        expect(!result.ok && result.reason).toBe('failed');
        expect(!result.ok && result.detail).toBe('nope');
        expect(store.getState().rows.map((row) => row.userId)).toEqual([
            'usr_a'
        ]);
        expect(store.getState().pendingUserIds).toEqual([]);
    });

    it('toggles the watched state with the resolved owner', async () => {
        const { controller } = await setupSingle();
        mocks.appWatchedUsersToggle.mockResolvedValue(false);

        const result = await controller.toggleMobileWatchedUser({
            userId: 'usr_a',
            displayName: 'A'
        });

        expect(mocks.appWatchedUsersToggle).toHaveBeenCalledWith(
            'usr_a',
            'A',
            null
        );
        expect(result).toEqual({ ok: true, data: { watched: false } });
    });

    it('normalizes the mutual friends snapshot', async () => {
        const { controller } = await setupSingle();
        mocks.appWatchedUserMutualFriendsGet.mockResolvedValue({
            userId: 'usr_target',
            mutualFriendIds: ['usr_f1', 'usr_f1'],
            watchedMutualUserIds: [],
            lastRefreshedAt: '2026-05-01T00:00:00Z'
        });

        const result =
            await controller.loadMobileWatchedMutualFriends('usr_target');

        expect(mocks.appWatchedUserMutualFriendsGet).toHaveBeenCalledWith(
            'usr_target'
        );
        expect(result).toEqual({
            ok: true,
            data: {
                userId: 'usr_target',
                mutualFriendIds: ['usr_f1'],
                watchedMutualUserIds: [],
                lastRefreshedAt: '2026-05-01T00:00:00Z'
            }
        });
    });

    it('reports a failed mutual friends read with the raw detail', async () => {
        const { controller } = await setupSingle();
        mocks.appWatchedUserMutualFriendsGet.mockRejectedValue('offline');

        const result =
            await controller.loadMobileWatchedMutualFriends('usr_target');

        expect(result).toEqual({
            ok: false,
            reason: 'failed',
            detail: 'offline'
        });
    });

    it('loads the row profile with the row acting identity and dedupes concurrent reads', async () => {
        const { controller, store } = await setupSingle();
        mocks.appVrchatUserGet.mockResolvedValue({
            status: 200,
            data: JSON.stringify({
                id: 'usr_a',
                displayName: 'Live name',
                iconUrl: 'https://api.vrchat.cloud/api/1/file/file_abc/1/file'
            })
        });

        await Promise.all([
            controller.loadMobileWatchedProfile('usr_a', 'usr_other'),
            controller.loadMobileWatchedProfile('usr_a', 'usr_other')
        ]);

        expect(mocks.appVrchatUserGet).toHaveBeenCalledTimes(1);
        expect(mocks.appVrchatUserGet).toHaveBeenCalledWith({
            userId: 'usr_a',
            force: false,
            dialog: true,
            isFriend: false,
            actingUserId: 'usr_other'
        });
        expect(store.getState().profilesById.usr_a?.displayName).toBe(
            'Live name'
        );
        expect(store.getState().profilesById.usr_a?.iconUrl).toContain(
            '/image/file_abc/1/96'
        );
    });

    it('keeps the row usable when the profile cannot be read', async () => {
        const { controller, store } = await setupSingle();
        mocks.appVrchatUserGet.mockRejectedValue(new Error('404'));

        await controller.loadMobileWatchedProfile('usr_a', null);

        expect(store.getState().profilesById.usr_a).toBeUndefined();
    });
});
