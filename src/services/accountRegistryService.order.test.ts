import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    appConfigListValues: vi.fn(),
    appConfigSetValues: vi.fn(),
    appConfigRemoveValue: vi.fn(),
    appAccountOverviewList: vi.fn(),
    appAccountFriendRosters: vi.fn(),
    getSavedAuthSnapshot: vi.fn(),
    writeAccountRealtimeEnabled: vi.fn(),
    deleteSavedAuthSnapshot: vi.fn(),
    refreshAccountPresences: vi.fn(),
    confirm: vi.fn(),
    toastAdd: vi.fn(() => 'toast-id')
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appConfigListValues: mocks.appConfigListValues,
        appConfigSetValues: mocks.appConfigSetValues,
        appConfigRemoveValue: mocks.appConfigRemoveValue,
        appAccountOverviewList: mocks.appAccountOverviewList,
        appAccountFriendRosters: mocks.appAccountFriendRosters
    }
}));

vi.mock('@/repositories/authRepository', () => ({
    default: { getSavedAuthSnapshot: mocks.getSavedAuthSnapshot }
}));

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

vi.mock('@/services/i18nService', () => ({
    default: {
        t: (key: string, options?: Record<string, unknown>) =>
            options ? `${key}:${JSON.stringify(options)}` : key
    }
}));

import configRepository from '@/repositories/configRepository';
import { useAccountRealtimeStore } from '@/state/accountRealtimeStore';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSecondaryFriendRosterStore } from '@/state/secondaryFriendRosterStore';

import {
    loadAccountRegistry,
    persistAccountOrder
} from './accountRegistryService';

const ACCOUNT_ORDER_DB_KEY = 'config:vrcx_accountorder';

function setCurrentUser(userId: string | null) {
    useRuntimeStore.setState((state) => ({
        auth: { ...state.auth, currentUserId: userId }
    }));
}

describe('persistAccountOrder', () => {
    beforeEach(async () => {
        vi.clearAllMocks();
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useFriendRosterStore.getState().resetRoster();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        useAccountRealtimeStore.getState().resetAccountRealtime();
        setCurrentUser('usr_self');

        mocks.appConfigListValues.mockResolvedValue([]);
        mocks.appConfigSetValues.mockResolvedValue(null);
        mocks.appConfigRemoveValue.mockResolvedValue(0);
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
                lastSyncedAt: null,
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

        // 真实 configRepository（只桩 Rust 命令），保证断言落在命令入参上。
        await configRepository.reload();
        await loadAccountRegistry();
        mocks.appConfigSetValues.mockClear();
    });

    it('writes the new order to the accountOrder config command', async () => {
        const saved = await persistAccountOrder(['usr_other', 'usr_self']);

        expect(saved).toEqual(['usr_other', 'usr_self']);
        expect(mocks.appConfigSetValues).toHaveBeenCalledWith([
            {
                key: ACCOUNT_ORDER_DB_KEY,
                value: '["usr_other","usr_self"]'
            }
        ]);
        expect(useAccountRegistryStore.getState().order).toEqual([
            'usr_other',
            'usr_self'
        ]);
    });

    it('updates the registry order before the write resolves', async () => {
        let release: (value: null) => void = () => {};
        const gate = new Promise<null>((resolve) => {
            release = resolve;
        });
        mocks.appConfigSetValues.mockImplementationOnce(() => gate);

        const pending = persistAccountOrder(['usr_other', 'usr_self']);
        // 写回还在路上：注册表镜像（消费方）已经跟着新顺序走。
        expect(useAccountRegistryStore.getState().order).toEqual([
            'usr_other',
            'usr_self'
        ]);

        release(null);
        await pending;
    });

    it('keeps the order after a registry reload', async () => {
        await persistAccountOrder(['usr_other', 'usr_self']);

        await loadAccountRegistry();

        expect(useAccountRegistryStore.getState().order).toEqual([
            'usr_other',
            'usr_self'
        ]);
        expect(
            useAccountRegistryStore
                .getState()
                .accounts.map((account) => account.userId)
        ).toEqual(['usr_self', 'usr_other']);
    });

    it('drops unknown ids and keeps accounts missing from the input', async () => {
        const saved = await persistAccountOrder([
            'usr_other',
            'usr_unknown',
            'usr_other'
        ]);

        expect(saved).toEqual(['usr_other', 'usr_self']);
        expect(mocks.appConfigSetValues).toHaveBeenCalledWith([
            {
                key: ACCOUNT_ORDER_DB_KEY,
                value: '["usr_other","usr_self"]'
            }
        ]);
    });

    it('does not write anything when the order is unchanged', async () => {
        const saved = await persistAccountOrder(['usr_self', 'usr_other']);

        expect(saved).toEqual(['usr_self', 'usr_other']);
        expect(mocks.appConfigSetValues).not.toHaveBeenCalled();
    });

    it('rolls the registry back to the previous order when the write fails', async () => {
        const slotsBefore = Object.fromEntries(
            useAccountRegistryStore
                .getState()
                .identities.map((identity) => [identity.userId, identity.slot])
        );
        mocks.appConfigSetValues.mockRejectedValue(new Error('boom'));

        await expect(
            persistAccountOrder(['usr_other', 'usr_self'])
        ).rejects.toThrow('boom');

        expect(useAccountRegistryStore.getState().order).toEqual([
            'usr_self',
            'usr_other'
        ]);
        // 身份（槽位 / 缩写）不随排序变化，回滚后仍在原位。
        expect(
            Object.fromEntries(
                useAccountRegistryStore
                    .getState()
                    .identities.map((identity) => [
                        identity.userId,
                        identity.slot
                    ])
            )
        ).toEqual(slotsBefore);
    });
});
