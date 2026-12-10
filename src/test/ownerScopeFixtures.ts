import type { AccountRecord } from '@/shared/accounts/identity';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';

/**
 * 多账号「数据范围」测试夹具。
 *
 * 仓储层在调用命令前现算范围（多账号总开关 + 账号注册表 + 聚焦账号），
 * 所以断言「命令有没有收到 ownerUserIds」必须先把三个 store 摆到位。
 */

export function ownerScopeAccount(userId: string): AccountRecord {
    return {
        userId,
        displayName: userId,
        username: userId,
        avatarUrl: null,
        session: 'offline',
        friendCount: 0,
        feedCount: 0,
        unreadNotificationCount: 0
    };
}

/** 写入账号注册表（顺序即聚合范围顺序）。 */
export function seedOwnerScopeAccounts(userIds: string[]): void {
    useAccountRegistryStore.getState().setAccountRegistry({
        accounts: userIds.map(ownerScopeAccount),
        identities: [],
        order: userIds
    });
}

/** 聚焦到指定账号（传 null = 合流）。 */
export function focusOwnerScopeAccount(userId: string | null): void {
    useAccountScopeStore.getState().setFocusedUserId(userId);
}

/** 复位三个 store，避免用例之间互相污染范围。 */
export function resetOwnerScopeStores(): void {
    useAccountRegistryStore.getState().resetAccountRegistry();
    useAccountScopeStore.getState().restoreMergedView();
    useMultiAccountStore.getState().resetMultiAccountSettings();
}
