import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    appAccountOverviewList: vi.fn(),
    appAccountFriendRosters: vi.fn(),
    getSavedAuthSnapshot: vi.fn(),
    getString: vi.fn(),
    setMany: vi.fn(),
    setString: vi.fn(),
    writeAccountRealtimeEnabled: vi.fn(),
    deleteSavedAuthSnapshot: vi.fn(),
    refreshAccountPresences: vi.fn(),
    confirm: vi.fn(),
    toastAdd: vi.fn(() => 'toast-id')
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appAccountOverviewList: mocks.appAccountOverviewList,
        appAccountFriendRosters: mocks.appAccountFriendRosters
    }
}));

vi.mock('@/repositories/authRepository', () => ({
    default: { getSavedAuthSnapshot: mocks.getSavedAuthSnapshot }
}));

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getString: mocks.getString,
        setMany: mocks.setMany,
        setString: mocks.setString
    }
}));

// 移除链的外部依赖：下线开关 / 删凭据 / presence 刷新 / 确认框 / toast。
vi.mock('@/services/accountRealtimeService', () => ({
    writeAccountRealtimeEnabled: mocks.writeAccountRealtimeEnabled
}));

vi.mock('@/services/authSnapshotService', () => ({
    deleteSavedAuthSnapshot: mocks.deleteSavedAuthSnapshot
}));

vi.mock('@/services/accountPresenceService', () => ({
    refreshAccountPresences: mocks.refreshAccountPresences
}));

vi.mock('@/state/modalStore', () => ({
    useModalStore: { getState: () => ({ confirm: mocks.confirm }) }
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: mocks.toastAdd, close: vi.fn() }
}));

// i18n 未初始化：t 直接回键名（带参数时拼上参数，便于断言）。
vi.mock('@/services/i18nService', () => ({
    default: {
        t: (key: string, options?: Record<string, unknown>) =>
            options ? `${key}:${JSON.stringify(options)}` : key
    }
}));

import { restoreRemovedAccount } from '@/services/removedAccountsService';
import { useAccountRealtimeStore } from '@/state/accountRealtimeStore';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSecondaryFriendRosterStore } from '@/state/secondaryFriendRosterStore';
import { useVrcNotificationStore } from '@/state/vrcNotificationStore';

import * as accountRegistryService from './accountRegistryService';
import {
    loadAccountRegistry,
    loadFriendRosterIndex,
    refreshAccountCounts,
    refreshAccountSyncStates,
    reloadAccountRegistry,
    removeAccountFromList,
    startAccountSyncStatusWatch
} from './accountRegistryService';

function setCurrentUser(userId: string | null) {
    useRuntimeStore.setState((state) => ({
        auth: { ...state.auth, currentUserId: userId }
    }));
}

/** 配置仓库的内存镜像：写入后立刻可读（removedAccounts 名单靠它跨调用生效）。 */
const configValues = new Map<string, string>();

function seedRemovedAccounts(userIds: string[]) {
    configValues.set('removedAccounts', JSON.stringify(userIds));
}

describe('loadAccountRegistry', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        configValues.clear();
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useFriendRosterStore.getState().resetRoster();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        useAccountRealtimeStore.getState().resetAccountRealtime();
        setCurrentUser('usr_self');
        mocks.getString.mockImplementation(
            async (key: string, fallback: string | null = null) =>
                configValues.has(key) ? configValues.get(key)! : fallback
        );
        mocks.setMany.mockResolvedValue(undefined);
        mocks.setString.mockImplementation(
            async (key: string, value: string) => {
                configValues.set(key, value);
                return null;
            }
        );
        mocks.appAccountFriendRosters.mockResolvedValue([]);
        mocks.getSavedAuthSnapshot.mockResolvedValue({
            lastUserLoggedIn: 'usr_self',
            autoLoginStatus: 'available',
            autoLoginReason: 'ready',
            autoLoginDelayEnabled: false,
            autoLoginDelaySeconds: 0,
            savedCredentialsList: [
                {
                    user: {
                        id: 'usr_self',
                        displayName: 'Self',
                        username: 'self',
                        iconUrl: 'https://example.test/self.png'
                    },
                    loginParams: { username: 'self' },
                    hasLoginCredentials: true,
                    hasCookies: true
                },
                {
                    user: {
                        id: 'usr_other',
                        displayName: 'Other',
                        username: 'other',
                        iconUrl: null
                    },
                    loginParams: { username: 'other' },
                    hasLoginCredentials: true,
                    hasCookies: false
                }
            ]
        });
        mocks.appAccountOverviewList.mockResolvedValue([
            {
                ownerUserId: 'usr_self',
                friendCount: 12,
                feedCount: 340,
                unreadNotificationCount: 3,
                lastSyncedAt: '2026-12-09T01:00:00Z',
                syncStatus: 'idle'
            },
            {
                ownerUserId: 'usr_other',
                friendCount: 5,
                feedCount: 0,
                unreadNotificationCount: 0,
                lastSyncedAt: null,
                syncStatus: 'idle'
            }
        ]);
    });

    it('maps the Rust account overview list onto account records', async () => {
        await loadAccountRegistry();

        const { accounts } = useAccountRegistryStore.getState();
        expect(accounts.map((account) => account.userId)).toEqual([
            'usr_self',
            'usr_other'
        ]);
        expect(accounts[0]).toMatchObject({
            displayName: 'Self',
            username: 'self',
            avatarUrl: 'https://example.test/self.png',
            session: 'active',
            friendCount: 12,
            feedCount: 340,
            unreadNotificationCount: 3,
            lastSyncedAt: '2026-12-09T01:00:00Z',
            syncStatus: 'idle'
        });
        // 凭据可用的非活跃账号走温备态（idle → warm）。
        expect(accounts[1]).toMatchObject({
            displayName: 'Other',
            session: 'active',
            friendCount: 5,
            feedCount: 0,
            unreadNotificationCount: 0,
            lastSyncedAt: null,
            syncStatus: 'idle'
        });
    });

    it('maps the warm sync states onto sessions', async () => {
        mocks.appAccountOverviewList.mockResolvedValue([
            {
                ownerUserId: 'usr_self',
                friendCount: 1,
                feedCount: 1,
                unreadNotificationCount: 0,
                lastSyncedAt: '2026-12-09T01:00:00Z',
                syncStatus: 'idle'
            },
            {
                ownerUserId: 'usr_syncing',
                friendCount: 2,
                feedCount: 2,
                unreadNotificationCount: 0,
                lastSyncedAt: '2026-12-09T02:00:00Z',
                syncStatus: 'syncing'
            },
            {
                ownerUserId: 'usr_stale',
                friendCount: 3,
                feedCount: 3,
                unreadNotificationCount: 0,
                lastSyncedAt: '2026-12-08T02:00:00Z',
                syncStatus: 'stale_credentials'
            }
        ]);

        await loadAccountRegistry();

        const byId = useAccountRegistryStore.getState().accountsById;
        expect(byId.usr_syncing).toMatchObject({
            session: 'active',
            syncStatus: 'syncing',
            lastSyncedAt: '2026-12-09T02:00:00Z'
        });
        // 凭据过期只剩历史数据 → 离线态。
        expect(byId.usr_stale).toMatchObject({
            session: 'offline',
            syncStatus: 'stale_credentials'
        });
    });

    it('treats an unknown sync status as history only', async () => {
        mocks.appAccountOverviewList.mockResolvedValue([
            {
                ownerUserId: 'usr_other',
                friendCount: 5,
                feedCount: 20,
                unreadNotificationCount: 0,
                lastSyncedAt: null,
                syncStatus: 'not_a_status'
            }
        ]);

        await loadAccountRegistry();

        expect(
            useAccountRegistryStore.getState().accountsById.usr_other
        ).toMatchObject({
            session: 'offline',
            syncStatus: undefined,
            lastSyncedAt: null
        });
    });

    it('refreshes only the warm sync states', async () => {
        await loadAccountRegistry();
        const before = useAccountRegistryStore.getState();
        mocks.appAccountOverviewList.mockResolvedValue([
            {
                ownerUserId: 'usr_self',
                friendCount: 12,
                feedCount: 340,
                unreadNotificationCount: 3,
                lastSyncedAt: '2026-12-09T01:00:00Z',
                syncStatus: 'idle'
            },
            {
                ownerUserId: 'usr_other',
                friendCount: 5,
                feedCount: 0,
                unreadNotificationCount: 0,
                lastSyncedAt: '2026-12-09T03:00:00Z',
                syncStatus: 'syncing'
            }
        ]);

        await refreshAccountSyncStates();

        const after = useAccountRegistryStore.getState();
        expect(after.accountsById.usr_other).toMatchObject({
            session: 'active',
            syncStatus: 'syncing',
            lastSyncedAt: '2026-12-09T03:00:00Z'
        });
        // 非会话账号的同步时间前进（温备刚写入新数据）：数据版本 +1，
        // 合流 feed 等订阅 warmSyncRevision 的视图据此重新查询。
        expect(after.warmSyncRevision).toBe(before.warmSyncRevision + 1);
        // 身份 / 顺序 / 活跃账号不受影响。
        expect(after.identities).toBe(before.identities);
        expect(after.order).toBe(before.order);
        expect(after.accountsById.usr_self).toBe(before.accountsById.usr_self);
    });

    it('keeps the current sync states when the refresh fails', async () => {
        await loadAccountRegistry();
        const before = useAccountRegistryStore.getState().accounts;
        mocks.appAccountOverviewList.mockRejectedValue(new Error('boom'));

        await refreshAccountSyncStates();

        expect(useAccountRegistryStore.getState().accounts).toBe(before);
    });

    it('polls the overview list every five minutes while subscribed', async () => {
        vi.useFakeTimers();
        try {
            await loadAccountRegistry();
            mocks.appAccountOverviewList.mockClear();
            const stop = startAccountSyncStatusWatch();
            const stopSecond = startAccountSyncStatusWatch();

            await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
            // 两个订阅者共用一个定时器。
            expect(mocks.appAccountOverviewList).toHaveBeenCalledTimes(1);

            stop();
            stopSecond();
            mocks.appAccountOverviewList.mockClear();
            await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
            expect(mocks.appAccountOverviewList).not.toHaveBeenCalled();
        } finally {
            vi.useRealTimers();
        }
    });

    it('polls every 15 seconds while an account is syncing', async () => {
        vi.useFakeTimers();
        try {
            mocks.appAccountOverviewList.mockResolvedValue([
                {
                    ownerUserId: 'usr_self',
                    friendCount: 12,
                    feedCount: 340,
                    unreadNotificationCount: 3,
                    lastSyncedAt: '2026-12-09T01:00:00Z',
                    syncStatus: 'idle'
                },
                {
                    ownerUserId: 'usr_other',
                    friendCount: 5,
                    feedCount: 0,
                    unreadNotificationCount: 0,
                    lastSyncedAt: null,
                    syncStatus: 'syncing'
                }
            ]);
            await loadAccountRegistry();
            mocks.appAccountOverviewList.mockClear();
            const stop = startAccountSyncStatusWatch();

            // 有账号 syncing：15 秒一轮（而不是 5 分钟）。
            await vi.advanceTimersByTimeAsync(15 * 1000);
            expect(mocks.appAccountOverviewList).toHaveBeenCalledTimes(1);

            await vi.advanceTimersByTimeAsync(15 * 1000);
            expect(mocks.appAccountOverviewList).toHaveBeenCalledTimes(2);

            stop();
        } finally {
            vi.useRealTimers();
        }
    });

    it('falls back to the five minute interval once no account is syncing', async () => {
        vi.useFakeTimers();
        try {
            mocks.appAccountOverviewList.mockResolvedValue([
                {
                    ownerUserId: 'usr_self',
                    friendCount: 12,
                    feedCount: 340,
                    unreadNotificationCount: 3,
                    lastSyncedAt: '2026-12-09T01:00:00Z',
                    syncStatus: 'idle'
                },
                {
                    ownerUserId: 'usr_other',
                    friendCount: 5,
                    feedCount: 0,
                    unreadNotificationCount: 0,
                    lastSyncedAt: null,
                    syncStatus: 'syncing'
                }
            ]);
            await loadAccountRegistry();
            // loadAccountRegistry 自身也会读一次 overview，先清掉计数。
            mocks.appAccountOverviewList.mockClear();
            const stop = startAccountSyncStatusWatch();

            // 第一轮 15 秒刷新后同步完成（overview 改回 idle）。
            mocks.appAccountOverviewList.mockResolvedValue([
                {
                    ownerUserId: 'usr_self',
                    friendCount: 12,
                    feedCount: 340,
                    unreadNotificationCount: 3,
                    lastSyncedAt: '2026-12-09T01:00:00Z',
                    syncStatus: 'idle'
                },
                {
                    ownerUserId: 'usr_other',
                    friendCount: 5,
                    feedCount: 0,
                    unreadNotificationCount: 0,
                    lastSyncedAt: '2026-12-09T03:00:00Z',
                    syncStatus: 'idle'
                }
            ]);
            await vi.advanceTimersByTimeAsync(15 * 1000);
            expect(mocks.appAccountOverviewList).toHaveBeenCalledTimes(1);

            mocks.appAccountOverviewList.mockClear();
            // 无 syncing：下一轮回到 5 分钟。
            await vi.advanceTimersByTimeAsync(4 * 60 * 1000);
            expect(mocks.appAccountOverviewList).not.toHaveBeenCalled();
            await vi.advanceTimersByTimeAsync(60 * 1000);
            expect(mocks.appAccountOverviewList).toHaveBeenCalledTimes(1);

            stop();
        } finally {
            vi.useRealTimers();
        }
    });

    it('coalesces concurrent reloads and still lands on the newest state', async () => {
        // shell 水合点、侧栏账号区与聚合侧栏头同时挂载 useAccounts：并发重载不并行打两遍 IPC，
        // 但进行期间又有人请求重载时会补一轮，最终落在最新状态。
        const first = reloadAccountRegistry();
        const second = reloadAccountRegistry();
        expect(second).toBe(first);

        await Promise.all([first, second]);
        expect(mocks.appAccountOverviewList).toHaveBeenCalledTimes(2);

        // 全部结束后再调用则重新发起一次。
        await reloadAccountRegistry();
        expect(mocks.appAccountOverviewList).toHaveBeenCalledTimes(3);
    });

    it('degrades to the current account when the overview list fails', async () => {
        mocks.appAccountOverviewList.mockRejectedValue(new Error('boom'));

        await loadAccountRegistry();

        const { accounts } = useAccountRegistryStore.getState();
        expect(accounts.map((account) => account.userId)).toEqual(['usr_self']);
        expect(accounts[0]).toMatchObject({
            session: 'active',
            friendCount: null,
            feedCount: null,
            unreadNotificationCount: null
        });
    });

    it('keeps the current account when the overview list omits it', async () => {
        mocks.appAccountOverviewList.mockResolvedValue([
            {
                ownerUserId: 'usr_other',
                friendCount: 5,
                feedCount: 20,
                unreadNotificationCount: 0
            }
        ]);

        await loadAccountRegistry();

        expect(
            useAccountRegistryStore
                .getState()
                .accounts.map((account) => account.userId)
        ).toEqual(['usr_other', 'usr_self']);
    });

    it('restores the merged view when the focused account disappears', async () => {
        useAccountScopeStore.getState().setFocusedUserId('usr_gone');

        await loadAccountRegistry();

        expect(useAccountScopeStore.getState().focusedUserId).toBeNull();
    });

    it('loads the friend roster index with the account registry', async () => {
        mocks.appAccountFriendRosters.mockResolvedValue([
            { ownerUserId: 'usr_self', friendUserIds: ['usr_a'] },
            { ownerUserId: 'usr_other', friendUserIds: ['usr_a', 'usr_b'] }
        ]);

        await loadAccountRegistry();

        expect(mocks.appAccountFriendRosters).toHaveBeenCalledTimes(1);
        expect(useAccountRegistryStore.getState().friendOwnersByUserId).toEqual(
            {
                usr_a: ['usr_self', 'usr_other'],
                usr_b: ['usr_other']
            }
        );
    });

    it('stores the roster rows of the warm accounts for the merged view', async () => {
        mocks.appAccountFriendRosters.mockResolvedValue([
            {
                ownerUserId: 'usr_self',
                friendUserIds: ['usr_a'],
                friends: [{ userId: 'usr_a', displayName: 'A' }]
            },
            {
                ownerUserId: 'usr_other',
                friendUserIds: ['usr_a', 'usr_b'],
                friends: [
                    { userId: 'usr_a', displayName: 'A' },
                    { userId: 'usr_b', displayName: 'B' }
                ]
            }
        ]);
        useFriendRosterStore.getState().setRosterSnapshot({
            currentUserId: 'usr_self',
            friendsById: { usr_a: { id: 'usr_a' } }
        });

        await loadFriendRosterIndex();

        // 活跃账号（内存名册为准）不进名册行镜像，避免快照滞后多出幽灵好友。
        expect(useAccountRegistryStore.getState().friendEntriesByOwner).toEqual(
            {
                usr_other: [
                    { userId: 'usr_a', displayName: 'A', avatarUrl: null },
                    { userId: 'usr_b', displayName: 'B', avatarUrl: null }
                ]
            }
        );
    });

    it('keeps the roster row mirror stable across reloads', async () => {
        mocks.appAccountFriendRosters.mockResolvedValue([
            {
                ownerUserId: 'usr_other',
                friendUserIds: ['usr_b'],
                friends: [{ userId: 'usr_b', displayName: 'B' }]
            }
        ]);

        await loadFriendRosterIndex();
        const before = useAccountRegistryStore.getState().friendEntriesByOwner;
        await loadFriendRosterIndex();

        expect(useAccountRegistryStore.getState().friendEntriesByOwner).toBe(
            before
        );
    });

    it('hydrates the secondary roster store and prunes removed accounts', async () => {
        mocks.appAccountFriendRosters.mockResolvedValue([
            {
                ownerUserId: 'usr_self',
                friendUserIds: ['usr_a'],
                friends: [{ userId: 'usr_a', displayName: 'A' }]
            },
            {
                ownerUserId: 'usr_other',
                friendUserIds: ['usr_b'],
                friends: [{ userId: 'usr_b', displayName: 'B' }]
            },
            {
                ownerUserId: 'usr_removed',
                friendUserIds: ['usr_c'],
                friends: [{ userId: 'usr_c', displayName: 'C' }]
            }
        ]);
        useFriendRosterStore.getState().setRosterSnapshot({
            currentUserId: 'usr_self',
            friendsById: { usr_a: { id: 'usr_a' } }
        });
        seedRemovedAccounts(['usr_removed']);

        await loadFriendRosterIndex();

        const rosters = useSecondaryFriendRosterStore.getState().rostersByOwner;
        // 活跃账号不进副名册（它走 friendRosterStore）；已移除账号的切片被清掉。
        expect(Object.keys(rosters)).toEqual(['usr_other']);
        expect(rosters.usr_other.rowsById.usr_b).toMatchObject({
            userId: 'usr_b',
            displayName: 'B',
            presence: null
        });
    });

    it('merges the in-memory roster of the active account', async () => {
        mocks.appAccountFriendRosters.mockResolvedValue([
            { ownerUserId: 'usr_other', friendUserIds: ['usr_a'] }
        ]);
        useFriendRosterStore.getState().setRosterSnapshot({
            currentUserId: 'usr_self',
            friendsById: { usr_a: { id: 'usr_a' }, usr_c: { id: 'usr_c' } }
        });

        const index = await loadFriendRosterIndex();

        expect(index.get('usr_a')).toEqual(['usr_other', 'usr_self']);
        expect(index.get('usr_c')).toEqual(['usr_self']);
        expect(useAccountRegistryStore.getState().friendOwnersByUserId).toEqual(
            {
                usr_a: ['usr_other', 'usr_self'],
                usr_c: ['usr_self']
            }
        );
    });

    it('shares a single roster request between concurrent callers', async () => {
        mocks.appAccountFriendRosters.mockResolvedValue([]);

        await Promise.all([loadFriendRosterIndex(), loadFriendRosterIndex()]);

        expect(mocks.appAccountFriendRosters).toHaveBeenCalledTimes(1);
    });

    it('degrades to an empty index when the roster command fails', async () => {
        useAccountRegistryStore
            .getState()
            .setFriendOwnersByUserId({ usr_a: ['usr_self'] });
        useAccountRegistryStore.getState().setFriendEntriesByOwner({
            usr_other: [{ userId: 'usr_b', displayName: 'B' }]
        });
        mocks.appAccountFriendRosters.mockRejectedValue(new Error('boom'));

        const index = await loadFriendRosterIndex();

        // 静默降级：空索引 = 不显示纹章，而不是保留/展示错误归属。
        expect(index.size).toBe(0);
        expect(useAccountRegistryStore.getState().friendOwnersByUserId).toEqual(
            {}
        );
        // 名册行同样清空：合流列表退回「只看活跃账号」。
        expect(useAccountRegistryStore.getState().friendEntriesByOwner).toEqual(
            {}
        );
    });

    it('reloads the roster index after a warm account finishes syncing', async () => {
        await loadAccountRegistry();
        mocks.appAccountFriendRosters.mockClear();
        mocks.appAccountOverviewList.mockResolvedValue([
            {
                ownerUserId: 'usr_self',
                friendCount: 12,
                feedCount: 340,
                unreadNotificationCount: 3,
                lastSyncedAt: '2026-12-09T01:00:00Z',
                syncStatus: 'idle'
            },
            {
                ownerUserId: 'usr_other',
                friendCount: 5,
                feedCount: 0,
                unreadNotificationCount: 0,
                lastSyncedAt: '2026-12-09T04:00:00Z',
                syncStatus: 'idle'
            }
        ]);

        await refreshAccountSyncStates();

        expect(mocks.appAccountFriendRosters).toHaveBeenCalledTimes(1);
    });

    it('keeps the roster index when no sync timestamp changed', async () => {
        await loadAccountRegistry();
        mocks.appAccountFriendRosters.mockClear();

        await refreshAccountSyncStates();

        expect(mocks.appAccountFriendRosters).not.toHaveBeenCalled();
    });
});

// —— 定案语义：移除账号 = 隐藏 + 删凭据（历史数据保留）——
describe('removed accounts', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        configValues.clear();
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useFriendRosterStore.getState().resetRoster();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        useAccountRealtimeStore.getState().resetAccountRealtime();
        setCurrentUser('usr_self');
        mocks.getString.mockImplementation(
            async (key: string, fallback: string | null = null) =>
                configValues.has(key) ? configValues.get(key)! : fallback
        );
        mocks.setMany.mockResolvedValue(undefined);
        mocks.setString.mockImplementation(
            async (key: string, value: string) => {
                configValues.set(key, value);
                return null;
            }
        );
        mocks.appAccountFriendRosters.mockResolvedValue([]);
        mocks.getSavedAuthSnapshot.mockResolvedValue({
            lastUserLoggedIn: 'usr_self',
            autoLoginStatus: 'available',
            autoLoginReason: 'ready',
            autoLoginDelayEnabled: false,
            autoLoginDelaySeconds: 0,
            savedCredentialsList: [
                {
                    user: {
                        id: 'usr_self',
                        displayName: 'Self',
                        username: 'self',
                        iconUrl: null
                    },
                    loginParams: { username: 'self' },
                    hasLoginCredentials: true,
                    hasCookies: true
                },
                {
                    user: {
                        id: 'usr_other',
                        displayName: 'Other',
                        username: 'other',
                        iconUrl: null
                    },
                    loginParams: { username: 'other' },
                    hasLoginCredentials: true,
                    hasCookies: true
                }
            ]
        });
        mocks.appAccountOverviewList.mockResolvedValue([
            {
                ownerUserId: 'usr_self',
                friendCount: 12,
                feedCount: 340,
                unreadNotificationCount: 3,
                lastSyncedAt: '2026-12-09T01:00:00Z',
                syncStatus: 'idle'
            },
            {
                ownerUserId: 'usr_other',
                friendCount: 5,
                feedCount: 20,
                unreadNotificationCount: 0,
                lastSyncedAt: '2026-12-09T01:00:00Z',
                syncStatus: 'idle'
            }
        ]);
        mocks.confirm.mockResolvedValue({ ok: true, reason: 'ok' });
        mocks.writeAccountRealtimeEnabled.mockResolvedValue(false);
        mocks.deleteSavedAuthSnapshot.mockResolvedValue({
            savedCredentialsList: []
        });
        mocks.refreshAccountPresences.mockResolvedValue(undefined);
    });

    it('hides a removed account from the registry', async () => {
        seedRemovedAccounts(['usr_other']);

        await loadAccountRegistry();

        const state = useAccountRegistryStore.getState();
        expect(state.accounts.map((account) => account.userId)).toEqual([
            'usr_self'
        ]);
        expect(state.accountsById.usr_other).toBeUndefined();
        expect(state.order).toEqual(['usr_self']);
        expect(state.identities.map((identity) => identity.userId)).toEqual([
            'usr_self'
        ]);
    });

    it('drops the roster index and roster rows of a removed account', async () => {
        seedRemovedAccounts(['usr_other']);
        mocks.appAccountFriendRosters.mockResolvedValue([
            {
                ownerUserId: 'usr_self',
                friendUserIds: ['usr_a'],
                friends: [{ userId: 'usr_a', displayName: 'A' }]
            },
            {
                ownerUserId: 'usr_other',
                friendUserIds: ['usr_a', 'usr_b'],
                friends: [
                    { userId: 'usr_a', displayName: 'A' },
                    { userId: 'usr_b', displayName: 'B' }
                ]
            }
        ]);
        useFriendRosterStore.getState().setRosterSnapshot({
            currentUserId: 'usr_self',
            friendsById: { usr_a: { id: 'usr_a' } }
        });

        await loadFriendRosterIndex();

        // 合流好友不再出现被移除账号独有的好友，纹章也不再归属它。
        expect(useAccountRegistryStore.getState().friendOwnersByUserId).toEqual(
            {
                usr_a: ['usr_self']
            }
        );
        expect(useAccountRegistryStore.getState().friendEntriesByOwner).toEqual(
            {}
        );
    });

    it('shows the account again once it is restored', async () => {
        seedRemovedAccounts(['usr_other']);
        await loadAccountRegistry();
        expect(
            useAccountRegistryStore
                .getState()
                .accounts.map((account) => account.userId)
        ).toEqual(['usr_self']);

        // 恢复路径：重新添加成功时把 id 从移除名单摘掉（凭据已由登录重建）。
        await restoreRemovedAccount('usr_other');
        await loadAccountRegistry();

        expect(
            useAccountRegistryStore
                .getState()
                .accounts.map((account) => account.userId)
        ).toEqual(['usr_self', 'usr_other']);
    });

    it('confirms, takes the account offline, deletes the credential, then hides it', async () => {
        const order: string[] = [];
        mocks.writeAccountRealtimeEnabled.mockImplementation(async () => {
            order.push('offline');
            return false;
        });
        mocks.deleteSavedAuthSnapshot.mockImplementation(async () => {
            order.push('delete-credential');
            return { savedCredentialsList: [] };
        });
        mocks.setString.mockImplementation(
            async (key: string, value: string) => {
                if (key === 'removedAccounts') {
                    order.push('hide');
                }
                configValues.set(key, value);
                return null;
            }
        );
        await loadAccountRegistry();

        const removed = await removeAccountFromList('usr_other', 'Other');

        expect(removed).toBe(true);
        // 顺序红线：先下线 → 再删凭据 → 最后隐藏。
        expect(order).toEqual(['offline', 'delete-credential', 'hide']);
        expect(mocks.writeAccountRealtimeEnabled).toHaveBeenCalledWith(
            'usr_other',
            false
        );
        expect(mocks.deleteSavedAuthSnapshot).toHaveBeenCalledWith('usr_other');
        // 确认框文案：移除 {名字}？+ 说明历史数据保留。
        expect(mocks.confirm).toHaveBeenCalledWith(
            expect.objectContaining({
                title: 'accounts.remove_confirm.title:{"name":"Other"}',
                description: 'accounts.remove_confirm.description',
                confirmText: 'accounts.remove_confirm.confirm',
                destructive: true
            })
        );
        // 隐藏立即生效：注册表不再有它，在线开关镜像也被置为关。
        expect(
            useAccountRegistryStore.getState().accountsById.usr_other
        ).toBeUndefined();
        expect(
            useAccountRealtimeStore.getState().enabledByUserId.usr_other
        ).toBe(false);
        expect(mocks.refreshAccountPresences).toHaveBeenCalled();
    });

    it('does nothing when the confirmation is dismissed', async () => {
        mocks.confirm.mockResolvedValue({ ok: false, reason: 'cancel' });

        const removed = await removeAccountFromList('usr_other', 'Other');

        expect(removed).toBe(false);
        expect(mocks.writeAccountRealtimeEnabled).not.toHaveBeenCalled();
        expect(mocks.deleteSavedAuthSnapshot).not.toHaveBeenCalled();
        expect(configValues.has('removedAccounts')).toBe(false);
    });

    it('keeps the account visible when the credential delete fails', async () => {
        await loadAccountRegistry();
        mocks.deleteSavedAuthSnapshot.mockRejectedValue(new Error('boom'));

        const removed = await removeAccountFromList('usr_other', 'Other');

        expect(removed).toBe(false);
        // 凭据还在 → 不写移除名单，账号仍然可见。
        expect(configValues.has('removedAccounts')).toBe(false);
        expect(
            useAccountRegistryStore.getState().accountsById.usr_other
        ).toBeDefined();
        expect(mocks.toastAdd).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'error',
                title: 'accounts.remove_failed'
            })
        );
    });

    it('falls back to the merged view when the focused account is removed', async () => {
        await loadAccountRegistry();
        useAccountScopeStore.getState().setFocusedUserId('usr_other');

        const removed = await removeAccountFromList('usr_other', 'Other');

        expect(removed).toBe(true);
        expect(useAccountScopeStore.getState().focusedUserId).toBeNull();
    });

    it('ignores blank user ids', async () => {
        const removed = await removeAccountFromList('   ');

        expect(removed).toBe(false);
        expect(mocks.confirm).not.toHaveBeenCalled();
        expect(mocks.deleteSavedAuthSnapshot).not.toHaveBeenCalled();
    });

    it('no longer exports the removed logout placeholder', () => {
        expect(
            'logoutAccountKeepingCredentials' in accountRegistryService
        ).toBe(false);
    });
});

describe('数据量摘要刷新（未读 / feed / 好友）', () => {
    beforeEach(async () => {
        vi.clearAllMocks();
        configValues.clear();
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useFriendRosterStore.getState().resetRoster();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        useAccountRealtimeStore.getState().resetAccountRealtime();
        useVrcNotificationStore.getState().reset();
        setCurrentUser('usr_self');
        mocks.getString.mockImplementation(
            async (key: string, fallback: string | null = null) =>
                configValues.has(key) ? configValues.get(key)! : fallback
        );
        mocks.setMany.mockResolvedValue(undefined);
        mocks.setString.mockResolvedValue(null);
        mocks.appAccountFriendRosters.mockResolvedValue([]);
        mocks.getSavedAuthSnapshot.mockResolvedValue({
            lastUserLoggedIn: 'usr_self',
            autoLoginStatus: 'available',
            autoLoginReason: 'ready',
            autoLoginDelayEnabled: false,
            autoLoginDelaySeconds: 0,
            savedCredentialsList: [
                {
                    user: {
                        id: 'usr_self',
                        displayName: 'Self',
                        username: 'self',
                        iconUrl: null
                    },
                    loginParams: { username: 'self' },
                    hasLoginCredentials: true,
                    hasCookies: true
                },
                {
                    user: {
                        id: 'usr_other',
                        displayName: 'Other',
                        username: 'other',
                        iconUrl: null
                    },
                    loginParams: { username: 'other' },
                    hasLoginCredentials: true,
                    hasCookies: false
                }
            ]
        });
        mocks.appAccountOverviewList.mockResolvedValue([
            {
                ownerUserId: 'usr_self',
                friendCount: 12,
                feedCount: 340,
                unreadNotificationCount: 3,
                lastSyncedAt: '2026-12-09T01:00:00Z',
                syncStatus: 'idle'
            },
            {
                ownerUserId: 'usr_other',
                friendCount: 5,
                feedCount: 0,
                unreadNotificationCount: 4,
                lastSyncedAt: null,
                syncStatus: 'idle'
            }
        ]);
        await loadAccountRegistry();
    });

    it('patches the counts of every account (session account included) on poll', async () => {
        mocks.appAccountOverviewList.mockResolvedValue([
            {
                ownerUserId: 'usr_self',
                friendCount: 13,
                feedCount: 341,
                unreadNotificationCount: 0,
                lastSyncedAt: '2026-12-09T01:00:00Z',
                syncStatus: 'idle'
            },
            {
                ownerUserId: 'usr_other',
                friendCount: 6,
                feedCount: 2,
                unreadNotificationCount: 1,
                lastSyncedAt: null,
                syncStatus: 'idle'
            }
        ]);

        await refreshAccountSyncStates();

        const { accountsById } = useAccountRegistryStore.getState();
        expect(accountsById.usr_self).toMatchObject({
            friendCount: 13,
            feedCount: 341,
            unreadNotificationCount: 0,
            // 当前会话账号不参与温备：会话态保持 active。
            session: 'active'
        });
        expect(accountsById.usr_other).toMatchObject({
            friendCount: 6,
            feedCount: 2,
            unreadNotificationCount: 1
        });
        // 后端未读镜像同步给通知 store（「全部已读」按钮可用性与卡片数字同源）。
        expect(useVrcNotificationStore.getState()).toMatchObject({
            backendUnreadByOwner: { usr_self: 0, usr_other: 1 },
            backendUnreadTotal: 1
        });
    });

    it('refreshes only the counts through the lightweight interface', async () => {
        mocks.appAccountFriendRosters.mockClear();
        mocks.setMany.mockClear();
        mocks.appAccountOverviewList.mockResolvedValue([
            {
                ownerUserId: 'usr_self',
                friendCount: 12,
                feedCount: 340,
                unreadNotificationCount: 0,
                lastSyncedAt: '2026-12-09T01:00:00Z',
                syncStatus: 'idle'
            },
            {
                ownerUserId: 'usr_other',
                friendCount: 5,
                feedCount: 0,
                unreadNotificationCount: 4,
                lastSyncedAt: '2026-12-09T05:00:00Z',
                syncStatus: 'syncing'
            }
        ]);
        const before = useAccountRegistryStore.getState();

        await refreshAccountCounts();

        const after = useAccountRegistryStore.getState();
        expect(after.accountsById.usr_self.unreadNotificationCount).toBe(0);
        // 同步态 / 身份 / 顺序 / 名册索引都不动（已读后只对齐计数，不整表重载）。
        expect(after.accountsById.usr_other.syncStatus).toBe('idle');
        expect(after.accountsById.usr_other.lastSyncedAt).toBe(null);
        expect(after.identities).toBe(before.identities);
        expect(after.order).toBe(before.order);
        expect(after.warmSyncRevision).toBe(before.warmSyncRevision);
        expect(mocks.appAccountFriendRosters).not.toHaveBeenCalled();
        expect(mocks.setMany).not.toHaveBeenCalled();
        expect(useVrcNotificationStore.getState().backendUnreadTotal).toBe(4);
    });

    it('keeps the counts when the overview read fails', async () => {
        const before = useAccountRegistryStore.getState().accounts;
        mocks.appAccountOverviewList.mockRejectedValue(new Error('boom'));

        await refreshAccountCounts();

        expect(useAccountRegistryStore.getState().accounts).toBe(before);
    });

    it('stops skipping an account that is no longer the session account', async () => {
        // 会话轮换：注册表里的 activeSessionUserId 还停在旧账号上，
        // 轮询必须按最新会话判定，否则旧账号的同步态永远不更新。
        setCurrentUser('usr_other');
        mocks.appAccountOverviewList.mockResolvedValue([
            {
                ownerUserId: 'usr_self',
                friendCount: 12,
                feedCount: 340,
                unreadNotificationCount: 3,
                lastSyncedAt: '2026-12-09T02:00:00Z',
                syncStatus: 'stale_credentials'
            },
            {
                ownerUserId: 'usr_other',
                friendCount: 5,
                feedCount: 0,
                unreadNotificationCount: 4,
                lastSyncedAt: null,
                syncStatus: 'idle'
            }
        ]);

        await refreshAccountSyncStates();

        const state = useAccountRegistryStore.getState();
        expect(state.activeSessionUserId).toBe('usr_other');
        expect(state.accountsById.usr_self).toMatchObject({
            syncStatus: 'stale_credentials',
            lastSyncedAt: '2026-12-09T02:00:00Z',
            session: 'offline'
        });
        // 新会话账号照旧不参与温备。
        expect(state.accountsById.usr_other.session).toBe('active');
    });
});
