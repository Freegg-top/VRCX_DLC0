import { create } from 'zustand';

import {
    isSameFriendEntriesByOwner,
    isSameFriendOwnersRecord,
    type FriendEntriesByOwner,
    type FriendOwnersByUserId
} from '@/shared/accounts/friendRosterIndex';
import {
    indexAccountIdentities,
    resolveWarmSessionState,
    type AccountIdentity,
    type AccountRecord,
    type AccountSyncStatus
} from '@/shared/accounts/identity';

/** 温备同步状态的增量补丁（来自 `app__account_overview_list`）。 */
export type AccountSyncStatePatch = {
    lastSyncedAt: string | null;
    syncStatus: AccountSyncStatus | undefined;
};

/**
 * 数据量摘要的增量补丁（同样来自 `app__account_overview_list`）。
 *
 * 与同步状态分开：计数**每个账号都要更新**（当前会话账号的未读恰恰变化最频繁），
 * 而同步状态 / 会话态仍然跳过当前会话账号（它不走温备通道）。
 */
export type AccountCountPatch = {
    friendCount: number | null;
    feedCount: number | null;
    unreadNotificationCount: number | null;
};

/**
 * 账号注册表的同步渲染镜像。
 *
 * 数据来源（配置 + 已保存凭据 + 当前会话）由 services/accountRegistryService 写入，
 * 这里只保留渲染需要的最小字段。
 */
type AccountRegistryState = {
    accounts: AccountRecord[];
    accountsById: Record<string, AccountRecord>;
    identities: AccountIdentity[];
    identitiesById: Record<string, AccountIdentity>;
    order: string[];
    /**
     * 好友归属索引镜像：friendUserId → 拥有该好友的账号 userId 列表。
     * 由 services/accountRegistryService 的 loadFriendRosterIndex 写入，
     * 读取失败时为空对象（不显示纹章）。
     */
    friendOwnersByUserId: FriendOwnersByUserId;
    /**
     * 各账号的名册行镜像：ownerUserId → { userId, displayName }[]。
     * 合流视图用它渲染非活跃账号独有的好友（活跃账号以内存名册为准，不在此列）。
     * 与归属索引同一刷新时机；读取失败时为空对象（只显示活跃账号好友）。
     */
    friendEntriesByOwner: FriendEntriesByOwner;
    /** 当前活跃会话账号 id（登录期间不变；空 = 未登录）。 */
    activeSessionUserId: string;
    /**
     * 温备数据版本号：任一非会话账号的 `lastSyncedAt` 前进（一轮温备同步
     * 刚写入了该账号的名册 / 通知 / feed 数据）时 +1。
     * 合流视图（feed 等）订阅它作为查询键，让新落库的数据自动出现，
     * 而不是等用户手动刷新。
     */
    warmSyncRevision: number;
    hydrated: boolean;
    setAccountRegistry(payload: {
        accounts: AccountRecord[];
        identities: AccountIdentity[];
        order: string[];
        activeSessionUserId?: string;
    }): void;
    /**
     * 合并温备同步状态。
     *
     * `activeSessionUserId` 由调用方按**最新会话**传入：store 里那份只在
     * `setAccountRegistry` 时刷新，会话轮换后不更新 —— 继续用它跳过会让
     * 「已经不是当前会话」的账号永远停在旧状态。
     */
    patchAccountSyncStates(
        states: Record<string, AccountSyncStatePatch>,
        activeSessionUserId?: string
    ): void;
    /** 合并数据量摘要（好友 / feed / 未读通知），对**所有**账号生效。 */
    patchAccountCounts(counts: Record<string, AccountCountPatch>): void;
    setFriendOwnersByUserId(owners: FriendOwnersByUserId): void;
    setFriendEntriesByOwner(entries: FriendEntriesByOwner): void;
    /** 温备数据版本号自增（由 refreshAccountSyncStates 在检测到新同步时调用）。 */
    bumpWarmSyncRevision(): void;
    resetAccountRegistry(): void;
};

const EMPTY_REGISTRY = {
    accounts: [] as AccountRecord[],
    accountsById: {} as Record<string, AccountRecord>,
    identities: [] as AccountIdentity[],
    identitiesById: {} as Record<string, AccountIdentity>,
    order: [] as string[],
    friendOwnersByUserId: {} as FriendOwnersByUserId,
    friendEntriesByOwner: {} as FriendEntriesByOwner,
    activeSessionUserId: '',
    warmSyncRevision: 0,
    hydrated: false
};

export const useAccountRegistryStore = create<AccountRegistryState>(
    (set, get) => ({
        ...EMPTY_REGISTRY,
        setAccountRegistry({
            accounts,
            identities,
            order,
            activeSessionUserId
        }) {
            const accountsById: Record<string, AccountRecord> = {};
            for (const account of accounts) {
                accountsById[account.userId] = account;
            }
            set({
                accounts,
                accountsById,
                identities,
                identitiesById: indexAccountIdentities(identities),
                order,
                activeSessionUserId: activeSessionUserId ?? '',
                hydrated: true
            });
        },
        /**
         * 合并温备同步状态：只替换真正变化的记录，
         * 无变化时保持引用不变，避免轮询引发无谓重渲染。
         * 当前活跃会话账号不参与温备，状态保持 'active'。
         */
        patchAccountSyncStates(states, activeSessionUserId) {
            const { accounts } = get();
            const sessionUserId =
                activeSessionUserId ?? get().activeSessionUserId;
            const sessionChanged = sessionUserId !== get().activeSessionUserId;
            let accountsChanged = false;
            const next = accounts.map((account) => {
                const patch = states[account.userId];
                // 只跳过当前活跃会话账号（它不走任何同步通道）；
                // realtime 账号 session 也是 active，但它的通道状态必须随轮询更新，
                // 否则通道掉线后 UI 永远停在「实时」。
                if (!patch || account.userId === sessionUserId) {
                    return account;
                }
                const session = resolveWarmSessionState(patch.syncStatus);
                if (
                    account.lastSyncedAt === patch.lastSyncedAt &&
                    account.syncStatus === patch.syncStatus &&
                    account.session === session
                ) {
                    return account;
                }
                accountsChanged = true;
                return {
                    ...account,
                    lastSyncedAt: patch.lastSyncedAt,
                    syncStatus: patch.syncStatus,
                    session
                };
            });
            if (!accountsChanged && !sessionChanged) {
                return;
            }
            const accountsById: Record<string, AccountRecord> = {};
            for (const account of next) {
                accountsById[account.userId] = account;
            }
            set({
                // 只有会话 id 变化时保持账号数组引用，避免整表重渲染。
                accounts: accountsChanged ? next : accounts,
                accountsById: accountsChanged
                    ? accountsById
                    : get().accountsById,
                activeSessionUserId: sessionUserId
            });
        },
        /**
         * 合并数据量摘要（好友 / feed / 未读通知）。
         *
         * 计数与同步通道无关：**当前会话账号也要更新**（它的未读变化最频繁），
         * 账号集合变化仍由 `setAccountRegistry` 负责（这里只 patch 已有记录）。
         */
        patchAccountCounts(counts) {
            const { accounts } = get();
            let changed = false;
            const next = accounts.map((account) => {
                const patch = counts[account.userId];
                if (
                    !patch ||
                    (account.friendCount === patch.friendCount &&
                        account.feedCount === patch.feedCount &&
                        account.unreadNotificationCount ===
                            patch.unreadNotificationCount)
                ) {
                    return account;
                }
                changed = true;
                return {
                    ...account,
                    friendCount: patch.friendCount,
                    feedCount: patch.feedCount,
                    unreadNotificationCount: patch.unreadNotificationCount
                };
            });
            if (!changed) {
                return;
            }
            const accountsById: Record<string, AccountRecord> = {};
            for (const account of next) {
                accountsById[account.userId] = account;
            }
            set({ accounts: next, accountsById });
        },
        /**
         * 写入好友归属索引镜像；内容未变时保持原引用，
         * 避免名册轮询让好友行整列重渲染。
         */
        setFriendOwnersByUserId(owners) {
            if (isSameFriendOwnersRecord(get().friendOwnersByUserId, owners)) {
                return;
            }
            set({ friendOwnersByUserId: owners });
        },
        /**
         * 写入「账号 → 名册行」镜像；内容未变时保持原引用，
         * 避免温备轮询让合流好友列表整列重渲染。
         */
        setFriendEntriesByOwner(entries) {
            if (
                isSameFriendEntriesByOwner(get().friendEntriesByOwner, entries)
            ) {
                return;
            }
            set({ friendEntriesByOwner: entries });
        },
        /** 温备数据版本号自增：合流视图据此重新查询新落库的数据。 */
        bumpWarmSyncRevision() {
            set({ warmSyncRevision: get().warmSyncRevision + 1 });
        },
        resetAccountRegistry() {
            set(EMPTY_REGISTRY);
        }
    })
);

/** 按显示顺序排列的账号记录。 */
export function selectOrderedAccounts(state: AccountRegistryState) {
    const byId = state.accountsById;
    const ordered = state.order
        .map((userId) => byId[userId])
        .filter((account): account is AccountRecord => Boolean(account));
    return ordered.length === state.accounts.length ? ordered : state.accounts;
}
