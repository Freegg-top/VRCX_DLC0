// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { MobileScopeAccount } from '../state/mobileAccountScopeStore';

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

vi.mock('./mobileHost', () => ({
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

function httpResponse(json: unknown, status = 200) {
    return { status, data: JSON.stringify(json) };
}

type Controller = typeof import('./mobileFriendGroupsController');
type GroupsStore = typeof import('../state/mobileFriendGroupsStore');
type ScopeStore = typeof import('../state/mobileAccountScopeStore');

/** 控制器有模块级状态（群组 Map / 令牌），每个用例重新加载一份干净的。 */
async function loadController(): Promise<{
    controller: Controller;
    store: GroupsStore['useMobileFriendGroupsStore'];
    scopeStore: ScopeStore['useMobileAccountScopeStore'];
}> {
    vi.resetModules();
    const pacing =
        await import('../components/friendgroups/friendGroupsPacing');
    // 把 1 次/秒的槽位与冷却等待压到 0，测试不等秒。
    pacing.mobileFriendGroupsPacing.intervalMs = 0;
    pacing.mobileFriendGroupsPacing.cooldownPollMs = 0;
    pacing.mobileFriendGroupsPacing.waitDeadlineMs = 0;
    pacing.resetFriendGroupsPacing();
    const controller = await import('./mobileFriendGroupsController');
    const { useMobileFriendGroupsStore } =
        await import('../state/mobileFriendGroupsStore');
    const { useMobileAccountScopeStore } =
        await import('../state/mobileAccountScopeStore');
    return {
        controller,
        store: useMobileFriendGroupsStore,
        scopeStore: useMobileAccountScopeStore
    };
}

function hydrateScope(
    scopeStore: ScopeStore['useMobileAccountScopeStore'],
    accounts: MobileScopeAccount[],
    focusedUserId: string | null = null
): void {
    scopeStore.getState().setSnapshot({
        multiAccountEnabled: true,
        accounts,
        order: accounts.map((account) => account.userId),
        identitiesById: {},
        rostersByOwner: {}
    });
    scopeStore.getState().setFocusedUserId(focusedUserId);
}

const NAMES = new Map([
    ['usr_alice', 'Alice'],
    ['usr_bob', 'Bob']
]);

beforeEach(() => {
    snapshotGet.mockReset().mockResolvedValue([]);
    snapshotSave.mockReset().mockResolvedValue(null);
    userGroupsGet.mockReset().mockResolvedValue(httpResponse([]));
    groupGet.mockReset().mockResolvedValue(httpResponse({ memberCount: 0 }));
    hostAvailable = true;
});

describe('mobileFriendGroupsController', () => {
    it('reads the saved snapshots and backfills the missing friends in the background', async () => {
        snapshotGet.mockResolvedValue([
            {
                userId: 'usr_alice',
                groups: [{ id: 'grp_a', name: 'A' }],
                updatedAt: '2026-12-13T05:00:00.000Z'
            }
        ]);
        userGroupsGet.mockResolvedValue(
            httpResponse([{ id: 'grp_b', name: 'B', memberCount: 42 }])
        );

        const { controller, store, scopeStore } = await loadController();
        hydrateScope(scopeStore, [scopeAccount('usr_self', true)]);

        await controller.loadMobileFriendGroups(NAMES);

        expect(snapshotGet).toHaveBeenCalledWith(null);
        expect(store.getState().status).toBe('ready');
        expect(
            controller.getMobileFriendGroups().get('grp_a')?.friends
        ).toEqual([{ userId: 'usr_alice', displayName: 'Alice' }]);

        // 快照里没有的好友（usr_bob）后台补拉，并写回聚焦账号的快照。
        await vi.waitFor(() => {
            expect(snapshotSave).toHaveBeenCalledWith(
                { userId: 'usr_bob', groups: [{ id: 'grp_b', name: 'B' }] },
                'usr_self'
            );
        });
        expect(userGroupsGet).toHaveBeenCalledWith({ userId: 'usr_bob' });
        expect(
            controller.getMobileFriendGroups().get('grp_b')?.friends
        ).toEqual([{ userId: 'usr_bob', displayName: 'Bob' }]);
        // `users/{id}/groups` 顺手带回成员数。
        expect(controller.getMobileFriendGroupMemberCounts().get('grp_b')).toBe(
            42
        );
        expect(store.getState().version).toBeGreaterThan(0);
    });

    it('reads and saves for the focused account, not the session account', async () => {
        snapshotGet.mockResolvedValue([]);
        userGroupsGet.mockResolvedValue(
            httpResponse([{ id: 'grp_b', name: 'B', memberCount: 0 }])
        );

        const { controller, scopeStore } = await loadController();
        hydrateScope(
            scopeStore,
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other'
        );

        await controller.loadMobileFriendGroups(NAMES);

        expect(snapshotGet).toHaveBeenCalledWith(['usr_other']);
        await vi.waitFor(() => {
            expect(snapshotSave).toHaveBeenCalled();
        });
        expect(userGroupsGet).toHaveBeenCalledWith({
            userId: 'usr_alice',
            actingUserId: 'usr_other'
        });
        // 每一份快照都写回**聚焦账号**的分表，而不是当前会话账号。
        for (const call of snapshotSave.mock.calls) {
            expect(call[1]).toBe('usr_other');
        }
    });

    it('shows nothing to fetch when the roster is empty', async () => {
        const { controller, store, scopeStore } = await loadController();
        hydrateScope(scopeStore, [scopeAccount('usr_self', true)]);

        await controller.loadMobileFriendGroups(new Map());

        expect(store.getState().status).toBe('ready');
        expect(controller.getMobileFriendGroups().size).toBe(0);
        expect(userGroupsGet).not.toHaveBeenCalled();
    });

    it('keeps the page usable when the snapshot read fails', async () => {
        snapshotGet.mockRejectedValue(new Error('snapshot table missing'));
        const { controller, store, scopeStore } = await loadController();
        hydrateScope(scopeStore, [scopeAccount('usr_self', true)]);

        await controller.loadMobileFriendGroups(NAMES);

        expect(store.getState().status).toBe('error');
        expect(store.getState().snapshotError).toBe('snapshot table missing');
        expect(store.getState().error).toBe('snapshot table missing');
    });

    it('falls back to the host-unavailable state without calling the backend', async () => {
        hostAvailable = false;
        const { controller, store, scopeStore } = await loadController();
        hydrateScope(scopeStore, [scopeAccount('usr_self', true)]);

        await controller.loadMobileFriendGroups(NAMES);

        expect(store.getState().status).toBe('host-unavailable');
        expect(snapshotGet).not.toHaveBeenCalled();
    });

    it('stops the background fetch and flags the cooldown on a 429', async () => {
        snapshotGet.mockResolvedValue([]);
        userGroupsGet.mockRejectedValue(
            Object.assign(new Error('Too Many Requests'), { status: 429 })
        );

        const { controller, store, scopeStore } = await loadController();
        hydrateScope(scopeStore, [scopeAccount('usr_self', true)]);

        await controller.loadMobileFriendGroups(NAMES);

        await vi.waitFor(() => {
            expect(store.getState().rateLimited).toBe(true);
        });
        expect(snapshotSave).not.toHaveBeenCalled();
        expect(store.getState().fetchRunning).toBe(false);
    });

    it('drops the previous account groups when the focus changes', async () => {
        snapshotGet.mockResolvedValue([
            {
                userId: 'usr_alice',
                groups: [{ id: 'grp_a', name: 'A' }],
                updatedAt: ''
            }
        ]);
        userGroupsGet.mockResolvedValue(httpResponse([]));

        const { controller, scopeStore } = await loadController();
        hydrateScope(scopeStore, [
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);
        await controller.loadMobileFriendGroups(NAMES);
        expect(controller.getMobileFriendGroups().size).toBe(1);

        scopeStore.getState().setFocusedUserId('usr_other');
        snapshotGet.mockResolvedValue([]);
        await controller.loadMobileFriendGroups(new Map());

        expect(controller.getMobileFriendGroups().size).toBe(0);
        expect(snapshotGet).toHaveBeenLastCalledWith(['usr_other']);
    });

    it('backfills the total member count of visible groups', async () => {
        groupGet.mockResolvedValue(httpResponse({ memberCount: 128 }));
        const { controller, scopeStore } = await loadController();
        hydrateScope(scopeStore, [scopeAccount('usr_self', true)]);
        await controller.loadMobileFriendGroups(new Map());

        controller.ensureMobileFriendGroupMemberCounts([{ id: 'grp_a' }]);

        await vi.waitFor(() => {
            expect(
                controller.getMobileFriendGroupMemberCounts().get('grp_a')
            ).toBe(128);
        });
        expect(groupGet).toHaveBeenCalledWith({
            groupId: 'grp_a',
            includeRoles: false
        });
    });

    it('re-fetches every friend on an explicit refresh', async () => {
        snapshotGet.mockResolvedValue([
            {
                userId: 'usr_alice',
                groups: [{ id: 'grp_a', name: 'A' }],
                updatedAt: ''
            }
        ]);
        userGroupsGet.mockResolvedValue(
            httpResponse([{ id: 'grp_z', name: 'Z', memberCount: 0 }])
        );

        const { controller, scopeStore } = await loadController();
        hydrateScope(scopeStore, [scopeAccount('usr_self', true)]);
        await controller.loadMobileFriendGroups(NAMES);

        controller.refreshMobileFriendGroups(NAMES);

        await vi.waitFor(() => {
            expect(userGroupsGet).toHaveBeenCalledTimes(2);
        });
        // 强制刷新：已经有过快照的好友也要重拉。
        expect(
            userGroupsGet.mock.calls.map((call) => call[0].userId).sort()
        ).toEqual(['usr_alice', 'usr_bob']);
    });
});
