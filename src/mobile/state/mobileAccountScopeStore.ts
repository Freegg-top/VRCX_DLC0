import { create } from 'zustand';

import type { AccountIdentity } from '@/shared/accounts/identity';

import type {
    AccountFriendEntry,
    AccountPresenceState,
    AccountSyncStatus
} from '../bindings';
import type { MobileAccountRosterSlice } from '../components/accounts/mobileAccountScopeModel';
import type { MobileAccountSyncMode } from './mobileAccountSyncMode';

/**
 * 移动端账号范围（聚合 / 聚焦）的渲染镜像。
 *
 * 与桌面 `state/accountScopeStore` 同口径：
 * - `focusedUserId === null`：合流，列表页显示全部账号数据；
 * - 非空：只看该账号的视角；
 * - **刻意不持久化**：视角是会话内的临时筛选，冷启动回到默认（活跃账号）。
 *
 * 账号列表 / 身份 / 名册切片由 `runtime/mobileAccountScopeController` 写入
 * （命令面：`app__account_overview_list` / `app__account_presence_list` /
 * `app__account_friend_rosters` / `app__account_multi_account_settings_get`），
 * 这里只保留渲染需要的最小字段。设置页「多账号」区块有它自己的镜像
 * （`mobileAccountsStore`），两边互不写入。
 */
export type MobileScopeAccount = {
    userId: string;
    displayName: string;
    username: string;
    iconUrl: string;
    /** 是否正在提供内部会话（`app__runtime_session_state` / 当前登录账号）。 */
    isCurrent: boolean;
    /** 实时在场（`app__account_presence_list`）。 */
    presenceState: AccountPresenceState;
    presenceStatusDescription: string;
    presenceLocation: string;
    friendCount: number | null;
    feedCount: number | null;
    unreadNotificationCount: number | null;
    syncStatus: AccountSyncStatus | null;
    /**
     * 该账号的同步档位；`null` = 没读到（按「未知」处理，不算显式停用）。
     * 只有 `off` 才会让它的行一律降级为离线；`polling`（安卓省电默认）与
     * `realtime` 都算「数据在同步」，快照里的在场按权威值显示。
     */
    syncMode: MobileAccountSyncMode | null;
};

export type MobileAccountScopeSnapshot = {
    multiAccountEnabled: boolean;
    accounts: MobileScopeAccount[];
    order: string[];
    identitiesById: Record<string, AccountIdentity>;
    rostersByOwner: Record<string, MobileAccountRosterSlice>;
};

type MobileAccountScopeState = {
    status: 'idle' | 'loading' | 'ready' | 'error';
    error: string | null;
    /** 是否已经写过一份快照（首帧水合完成）。 */
    hydrated: boolean;
    multiAccountEnabled: boolean;
    accounts: MobileScopeAccount[];
    /** 账号显示顺序（决定账号标识与合并遍历顺序）。 */
    order: string[];
    identitiesById: Record<string, AccountIdentity>;
    /** 各账号的落库名册切片（活跃账号的内存名册不在其中）。 */
    rostersByOwner: Record<string, MobileAccountRosterSlice>;
    /** 聚焦账号；null = 合流。会话内临时筛选，不持久化。 */
    focusedUserId: string | null;
    setLoading: () => void;
    setError: (error: string) => void;
    setSnapshot: (snapshot: MobileAccountScopeSnapshot) => void;
    setPresence: (
        presenceByUserId: Record<
            string,
            Pick<
                MobileScopeAccount,
                | 'presenceState'
                | 'presenceStatusDescription'
                | 'presenceLocation'
            >
        >
    ) => void;
    setFocusedUserId: (userId: string | null) => void;
    reset: () => void;
};

const EMPTY_SNAPSHOT = {
    status: 'idle' as const,
    error: null,
    hydrated: false,
    multiAccountEnabled: true,
    accounts: [] as MobileScopeAccount[],
    order: [] as string[],
    identitiesById: {} as Record<string, AccountIdentity>,
    rostersByOwner: {} as Record<string, MobileAccountRosterSlice>,
    focusedUserId: null
};

function normalizeUserId(value: string | null | undefined): string | null {
    const trimmed = typeof value === 'string' ? value.trim() : '';
    return trimmed || null;
}

export const useMobileAccountScopeStore = create<MobileAccountScopeState>(
    (set) => ({
        ...EMPTY_SNAPSHOT,
        setLoading() {
            set({ status: 'loading', error: null });
        },
        setError(error) {
            // 判不出来也算出过一份（空账号 = 单账号形态）：界面不能卡在加载态。
            set({ status: 'error', error, hydrated: true });
        },
        setSnapshot({
            multiAccountEnabled,
            accounts,
            order,
            identitiesById,
            rostersByOwner
        }) {
            set({
                status: 'ready',
                error: null,
                hydrated: true,
                multiAccountEnabled,
                accounts,
                order,
                identitiesById,
                rostersByOwner
            });
        },
        setPresence(presenceByUserId) {
            set((state) => {
                let changed = false;
                const accounts = state.accounts.map((account) => {
                    const presence = presenceByUserId[account.userId];
                    if (
                        !presence ||
                        (presence.presenceState === account.presenceState &&
                            presence.presenceStatusDescription ===
                                account.presenceStatusDescription &&
                            presence.presenceLocation ===
                                account.presenceLocation)
                    ) {
                        return account;
                    }
                    changed = true;
                    return { ...account, ...presence };
                });
                return changed ? { accounts } : {};
            });
        },
        setFocusedUserId(userId) {
            set({ focusedUserId: normalizeUserId(userId) });
        },
        reset() {
            set({ ...EMPTY_SNAPSHOT });
        }
    })
);

/** 账号 id → 账号行（切换器 / 账号标识按 id 查）。 */
export function indexMobileScopeAccounts(
    accounts: readonly MobileScopeAccount[]
): Record<string, MobileScopeAccount> {
    const index: Record<string, MobileScopeAccount> = {};
    for (const account of accounts) {
        index[account.userId] = account;
    }
    return index;
}

/** 落库名册行 → 切片（`friends` 缺失时按 id 兜底出行）。 */
export function buildMobileRosterSlice(
    friendUserIds: readonly string[],
    friends: readonly AccountFriendEntry[]
): MobileAccountRosterSlice {
    const rowsById: Record<string, AccountFriendEntry> = {};
    for (const entry of friends) {
        const userId = String(entry?.userId ?? '').trim();
        if (userId) {
            rowsById[userId] = entry;
        }
    }
    for (const rawId of friendUserIds) {
        const userId = String(rawId ?? '').trim();
        if (userId && !rowsById[userId]) {
            rowsById[userId] = {
                userId,
                displayName: userId,
                avatarUrl: '',
                friendNumber: 0
            };
        }
    }
    return { rowsById };
}
