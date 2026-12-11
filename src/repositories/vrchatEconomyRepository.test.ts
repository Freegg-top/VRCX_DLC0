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

import { queryKeys } from '@/lib/entityQueryCache';
import { queryClient } from '@/lib/queryClient';
import { DEFAULT_VRCHAT_API_ENDPOINT } from '@/shared/vrchatEndpoint';
import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import vrchatEconomyRepository, {
    economyBalanceQueryOptions,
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

/** 三个账号在线 + 聚焦 usr_a：resolveActingUserId() 此时返回 usr_a。 */
function seedFocusedAccounts() {
    seedOwnerScopeAccounts(['usr_self', 'usr_a', 'usr_b']);
    useRuntimeSessionStateStore.getState().setRuntimeSessionState({
        activeAccountUserId: 'usr_self',
        onlineAccountIds: ['usr_self', 'usr_a', 'usr_b'],
        source: 'command'
    });
    focusOwnerScopeAccount('usr_a');
}

/**
 * 模拟「翻页中途切聚焦」：第一页命令已经发出（身份此时已解析），
 * 请求返回前用户把聚焦切到 usr_b；后端把 buyerId 锁成 acting，
 * 所以返回的记录属于 acting 账号。
 */
function mockPurchasesWithFocusSwitchOnFirstPage() {
    commandMocks.appVrchatEconomyPurchasesGet.mockImplementation(
        async (
            input: { buyerId: string; n: number; offset: number },
            actingUserId: string | null
        ) => {
            const buyerId = actingUserId ?? 'usr_self';
            if (input.offset === 0) {
                focusOwnerScopeAccount('usr_b');
            }
            const size = input.offset === 0 ? 50 : 1;
            return success(
                Array.from({ length: size }, (_, index) => ({
                    purchaseId: `${buyerId}_${input.offset + index}`,
                    buyerId
                }))
            );
        }
    );
}

describe('getPurchases', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        queryClient.clear();
        cacheMocks.fetchCachedData.mockImplementation(async (options) =>
            options.queryFn()
        );
        commandMocks.appVrchatEconomyPurchasesGet.mockResolvedValue(
            success([{ purchaseId: 'purchase_1' }])
        );
    });

    afterEach(() => {
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        queryClient.clear();
    });

    it('reads through the main session with a null acting account', async () => {
        await vrchatEconomyRepository.getPurchases({ userId: 'usr_self' });

        expect(commandMocks.appVrchatEconomyPurchasesGet).toHaveBeenCalledWith(
            {
                buyerId: 'usr_self',
                n: 50,
                offset: 0
            },
            // acting 是命令级尾参（不是 input 字段）；null = 主会话。
            null
        );
    });

    it('keeps one acting identity for every page when focus changes mid-pagination', async () => {
        seedFocusedAccounts();
        mockPurchasesWithFocusSwitchOnFirstPage();

        const rows = await vrchatEconomyRepository.getPurchases({
            userId: 'usr_a',
            force: true
        });

        expect(commandMocks.appVrchatEconomyPurchasesGet).toHaveBeenCalledTimes(
            2
        );
        expect(
            commandMocks.appVrchatEconomyPurchasesGet.mock.calls.map(
                ([, actingUserId]) => actingUserId
            )
        ).toEqual(['usr_a', 'usr_a']);
        expect(rows).toHaveLength(51);
        expect(rows.every((row) => row.buyerId === 'usr_a')).toBe(true);
    });

    it('does not cache another account purchases under the first account key', async () => {
        const actualCache = await vi.importActual<
            typeof import('@/lib/entityQueryCache')
        >('@/lib/entityQueryCache');
        // 走真实 fetchCachedData：断言落在真实 queryClient 的缓存内容上。
        cacheMocks.fetchCachedData.mockImplementation((options) =>
            actualCache.fetchCachedData(
                options as Parameters<typeof actualCache.fetchCachedData>[0]
            )
        );
        seedFocusedAccounts();
        mockPurchasesWithFocusSwitchOnFirstPage();

        await vrchatEconomyRepository.getPurchases({
            userId: 'usr_a',
            force: true
        });

        const cached = queryClient.getQueryData<{ buyerId?: string }[]>(
            queryKeys.economyPurchases('usr_a', DEFAULT_VRCHAT_API_ENDPOINT)
        );
        expect(cached).toHaveLength(51);
        expect(cached?.every((row) => row.buyerId === 'usr_a')).toBe(true);
        expect(
            queryClient.getQueryData(
                queryKeys.economyPurchases('usr_b', DEFAULT_VRCHAT_API_ENDPOINT)
            )
        ).toBeUndefined();
    });
});

describe('economyBalanceQueryOptions', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        queryClient.clear();
        commandMocks.appVrchatEconomyBalanceGet.mockResolvedValue(
            success({ balance: 100 })
        );
    });

    afterEach(() => {
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        queryClient.clear();
    });

    it('sends the acting identity locked when the query function started', async () => {
        seedFocusedAccounts();
        commandMocks.appVrchatEconomyBalanceGet.mockImplementation(
            async (_input: { userId: string }, actingUserId: string | null) => {
                // 请求在途时切聚焦：本次查询仍须用进入时锁定的身份。
                focusOwnerScopeAccount('usr_b');
                return success({ balance: actingUserId === 'usr_a' ? 10 : 20 });
            }
        );

        const balance = await queryClient.fetchQuery(
            economyBalanceQueryOptions('usr_a')
        );

        expect(commandMocks.appVrchatEconomyBalanceGet).toHaveBeenCalledWith(
            { userId: 'usr_a' },
            'usr_a'
        );
        expect(balance).toBe(10);
    });
});
