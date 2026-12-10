import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const commandMocks = vi.hoisted(() => ({
    appVrchatEconomyLicensedAvatarsGet: vi.fn(),
    appVrchatEconomyPurchasesGet: vi.fn(),
    appVrchatEconomyTransactionsGet: vi.fn(),
    appVrchatEconomyBalanceGet: vi.fn(),
    appVrchatEconomyStoreGet: vi.fn()
}));

const cacheMocks = vi.hoisted(() => ({
    fetchCachedData: vi.fn(async (options: { queryFn: () => unknown }) =>
        options.queryFn()
    )
}));

vi.mock('@/platform/tauri/bindings', () => ({ commands: commandMocks }));
vi.mock('@/lib/entityQueryCache', async (importOriginal) => {
    const actual =
        await importOriginal<typeof import('@/lib/entityQueryCache')>();
    return {
        ...actual,
        fetchCachedData: cacheMocks.fetchCachedData
    };
});
vi.mock('@/repositories/avatarProfileRepository', () => ({
    default: { normalize: (row: unknown) => row }
}));

import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import vrchatEconomyRepository, {
    ownedFromPurchases
} from './vrchatEconomyRepository';

function success(json: unknown) {
    return { status: 200, data: JSON.stringify(json) };
}

describe('ownedFromPurchases', () => {
    it('counts only active purchases made by the current user', () => {
        const owned = ownedFromPurchases(
            [
                {
                    buyerId: 'usr_self',
                    purchaseActive: true,
                    listingId: 'prod_active',
                    products: [{ id: 'prod_avatar' }]
                },
                {
                    buyerId: 'usr_self',
                    purchaseActive: false,
                    listingId: 'prod_expired',
                    products: [{ id: 'prod_expired_avatar' }]
                },
                {
                    buyerId: 'usr_gifter',
                    purchaseActive: true,
                    listingId: 'prod_gifted_to_other'
                }
            ],
            'usr_self'
        );

        expect([...owned.listingIds]).toEqual(['prod_active']);
        expect([...owned.productIds]).toEqual(['prod_avatar']);
    });
});

describe('getLicensedAvatars', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        cacheMocks.fetchCachedData.mockImplementation(async (options) =>
            options.queryFn()
        );
        commandMocks.appVrchatEconomyLicensedAvatarsGet.mockResolvedValue(
            success([{ id: 'avtr_1' }])
        );
    });

    afterEach(() => {
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
    });

    it('reads through the main session with a null acting account', async () => {
        await vrchatEconomyRepository.getLicensedAvatars({
            userId: 'usr_self'
        });

        expect(
            commandMocks.appVrchatEconomyLicensedAvatarsGet
        ).toHaveBeenCalledWith(
            {
                n: 100,
                offset: 0
            },
            // acting 是命令级尾参（不是 input 字段）；null = 主会话。
            null
        );
    });

    it('reads licensed avatars as the focused account on every page', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeSessionStateStore.getState().setRuntimeSessionState({
            activeAccountUserId: 'usr_self',
            onlineAccountIds: ['usr_self', 'usr_other'],
            source: 'command'
        });
        focusOwnerScopeAccount('usr_other');
        commandMocks.appVrchatEconomyLicensedAvatarsGet
            .mockResolvedValueOnce(
                success(
                    Array.from({ length: 100 }, (_, index) => ({
                        id: `avtr_${index}`
                    }))
                )
            )
            .mockResolvedValueOnce(success([{ id: 'avtr_last' }]));

        await vrchatEconomyRepository.getLicensedAvatars({
            userId: 'usr_other'
        });

        expect(
            commandMocks.appVrchatEconomyLicensedAvatarsGet
        ).toHaveBeenNthCalledWith(
            1,
            {
                n: 100,
                offset: 0
            },
            'usr_other'
        );
        expect(
            commandMocks.appVrchatEconomyLicensedAvatarsGet
        ).toHaveBeenNthCalledWith(
            2,
            {
                n: 100,
                offset: 100
            },
            'usr_other'
        );
    });
});
