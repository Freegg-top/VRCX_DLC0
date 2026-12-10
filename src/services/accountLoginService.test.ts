import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    getSavedAuthSnapshot: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({ commands: {} }));

vi.mock('@/repositories/authRepository', () => ({
    default: { getSavedAuthSnapshot: mocks.getSavedAuthSnapshot }
}));

import * as accountLoginService from '@/services/accountLoginService';
import { loginAccount } from '@/services/accountLoginService';
import { useAccountAddDialogStore } from '@/state/accountAddDialogStore';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';

function seedRegistryAccount(
    userId: string,
    overrides: Partial<{
        displayName: string;
        username: string;
    }> = {}
) {
    useAccountRegistryStore.getState().setAccountRegistry({
        accounts: [
            {
                userId,
                displayName: overrides.displayName ?? userId.toUpperCase(),
                username: overrides.username ?? userId,
                avatarUrl: null,
                session: 'offline',
                friendCount: null,
                feedCount: null,
                unreadNotificationCount: null,
                lastSyncedAt: null,
                syncStatus: undefined
            }
        ],
        identities: [],
        order: [userId]
    });
}

describe('accountLoginService exports', () => {
    it('no longer ships the removed logout entry point', () => {
        // 「登出（保留凭据）」已按定案删除：与「设为离线」功能重复，
        // 上下线的唯一入口是右键菜单的在线开关。
        expect('logoutAccountKeepingCredentials' in accountLoginService).toBe(
            false
        );
    });
});

describe('loginAccount', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useAccountAddDialogStore.getState().setOpen(false);
        useAccountRegistryStore.getState().resetAccountRegistry();
    });

    it('opens the add-account dialog prefilled with the registry account', async () => {
        seedRegistryAccount('usr_other', {
            displayName: 'Other',
            username: 'other'
        });

        await loginAccount('usr_other');

        const state = useAccountAddDialogStore.getState();
        expect(state.open).toBe(true);
        // 用户名锁定预填；展示名驱动顶部「正在刷新 {name} 的凭据」文案。
        expect(state.prefill).toEqual({
            userId: 'usr_other',
            displayName: 'Other',
            username: 'other'
        });
        // 注册表里有资料：不需要回落 saved credentials 快照。
        expect(mocks.getSavedAuthSnapshot).not.toHaveBeenCalled();
    });

    it('falls back to the saved credentials snapshot for the prefill', async () => {
        mocks.getSavedAuthSnapshot.mockResolvedValue({
            lastUserLoggedIn: 'usr_self',
            autoLoginStatus: 'available',
            autoLoginReason: '',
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
                        id: 'usr_stale',
                        displayName: 'Stale',
                        username: 'stale',
                        iconUrl: null
                    },
                    loginParams: { username: 'stale' },
                    hasLoginCredentials: false,
                    hasCookies: true
                }
            ]
        });

        await loginAccount('usr_stale');

        const state = useAccountAddDialogStore.getState();
        expect(state.open).toBe(true);
        expect(state.prefill).toEqual({
            userId: 'usr_stale',
            displayName: 'Stale',
            username: 'stale'
        });
    });

    it('opens the plain dialog without a prefill when no username is available', async () => {
        // 注册表为空且 saved credentials 里也找不到该账号：
        // 无法锁定用户名，退回常规「添加账号」入口。
        mocks.getSavedAuthSnapshot.mockResolvedValue({
            lastUserLoggedIn: null,
            autoLoginStatus: 'available',
            autoLoginReason: '',
            autoLoginDelayEnabled: false,
            autoLoginDelaySeconds: 0,
            savedCredentialsList: []
        });

        await loginAccount('usr_ghost');

        const state = useAccountAddDialogStore.getState();
        expect(state.open).toBe(true);
        expect(state.prefill).toBeNull();
    });

    it('survives snapshot read failures by opening the plain dialog', async () => {
        mocks.getSavedAuthSnapshot.mockRejectedValue(
            new Error('backend offline')
        );

        await expect(loginAccount('usr_ghost')).resolves.toBeUndefined();

        const state = useAccountAddDialogStore.getState();
        expect(state.open).toBe(true);
        expect(state.prefill).toBeNull();
    });

    it('ignores blank user ids', async () => {
        await loginAccount('   ');

        expect(useAccountAddDialogStore.getState().open).toBe(false);
        expect(mocks.getSavedAuthSnapshot).not.toHaveBeenCalled();
    });
});
