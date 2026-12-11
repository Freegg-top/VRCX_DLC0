import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const commandMocks = vi.hoisted(() => ({
    appVrchatEconomyStoreShelvesGet: vi.fn(),
    appVrchatEconomyPurchasesGet: vi.fn(),
    appVrchatEconomyBalanceGet: vi.fn(),
    appVrchatEconomyPurchaseListingPost: vi.fn(),
    appVrchatEconomyFreeStoreListingsCheck: vi.fn(),
    appVrchatEconomyFreeStoreListingFailuresAdd: vi.fn(),
    appVrchatUserProfileGet: vi.fn(),
    appVrchatUserProfileSelfGet: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: commandMocks
}));

import { getCachedQueryData, queryKeys } from '@/lib/entityQueryCache';
import { DEFAULT_VRCHAT_API_ENDPOINT } from '@/shared/vrchatEndpoint';
import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import {
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { VRCHAT_STORE_IDS } from './vrchatStoreConstants';
import {
    addFreeStoreListingFailures,
    checkFreeStoreListings,
    claimFreeStoreListings,
    fetchAllPurchases,
    fetchCreditBalance,
    fetchStoreShelves,
    fetchVrcPlusStatus,
    purchaseStoreListing,
    refreshPurchasesCache
} from './vrchatStoreService';

const LOCKED_MESSAGE = 'accounts.aggregate.actions_locked';

function okResponse(json: unknown) {
    return { status: 200, data: JSON.stringify(json) };
}

function errorResponse(message: string) {
    return { status: 400, data: JSON.stringify({ error: { message } }) };
}

function purchasePage(from: number, count: number) {
    return Array.from({ length: count }, (_, index) => ({
        purchaseId: `pur_${from + index}`,
        buyerId: 'usr_self',
        purchaseActive: true
    }));
}

describe('vrchat store service', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.restoreAllMocks();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
    });

    it('requests the three official stores and merges their shelves in order', async () => {
        commandMocks.appVrchatEconomyStoreShelvesGet.mockImplementation(
            async ({ storeId }: { storeId: string }) =>
                okResponse([
                    {
                        id: `shl_${storeId.slice(-1)}`,
                        shelfTitle: 'Shelf',
                        shelfClientBannerImageId: 'file_banner',
                        listings: [
                            {
                                id: `lst_${storeId.slice(-1)}`,
                                active: true,
                                displayName: 'Item',
                                priceTokens: 10
                            },
                            {
                                id: 'lst_hidden',
                                active: false,
                                displayName: 'Hidden',
                                priceTokens: 10
                            }
                        ]
                    }
                ])
        );

        const shelves = await fetchStoreShelves('usr_other');

        expect(
            commandMocks.appVrchatEconomyStoreShelvesGet
        ).toHaveBeenCalledTimes(3);
        expect(
            commandMocks.appVrchatEconomyStoreShelvesGet.mock.calls.map(
                ([input, actingUserId]) => [input, actingUserId]
            )
        ).toEqual(
            VRCHAT_STORE_IDS.map((storeId) => [{ storeId }, 'usr_other'])
        );
        expect(shelves.map((shelf) => shelf.id)).toEqual([
            'shl_0',
            'shl_1',
            'shl_2'
        ]);
        expect(shelves[0].listings.map((entry) => entry.id)).toEqual(['lst_0']);
    });

    it('pages purchases with n=50 until a short page and dedupes by purchaseId', async () => {
        commandMocks.appVrchatEconomyPurchasesGet.mockImplementation(
            async ({ offset }: { offset: number }) => {
                if (offset === 0) {
                    return okResponse(purchasePage(0, 50));
                }
                if (offset === 50) {
                    // 第二页夹带一条第一页的重复记录。
                    return okResponse([
                        ...purchasePage(50, 49),
                        { purchaseId: 'pur_0', buyerId: 'usr_self' }
                    ]);
                }
                return okResponse(purchasePage(99, 10));
            }
        );

        const rows = await fetchAllPurchases('usr_self', null);

        expect(
            commandMocks.appVrchatEconomyPurchasesGet.mock.calls.map(
                ([input, actingUserId]) => [input, actingUserId]
            )
        ).toEqual([
            [{ buyerId: 'usr_self', n: 50, offset: 0 }, null],
            [{ buyerId: 'usr_self', n: 50, offset: 50 }, null],
            [{ buyerId: 'usr_self', n: 50, offset: 100 }, null]
        ]);
        expect(rows).toHaveLength(109);
        expect(new Set(rows.map((row) => row.purchaseId)).size).toBe(109);
    });

    it('stops after a single short page', async () => {
        commandMocks.appVrchatEconomyPurchasesGet.mockResolvedValue(
            okResponse(purchasePage(0, 3))
        );

        const rows = await fetchAllPurchases('usr_self', 'usr_other');

        expect(commandMocks.appVrchatEconomyPurchasesGet).toHaveBeenCalledTimes(
            1
        );
        expect(commandMocks.appVrchatEconomyPurchasesGet).toHaveBeenCalledWith(
            { buyerId: 'usr_self', n: 50, offset: 0 },
            'usr_other'
        );
        expect(rows).toHaveLength(3);
    });

    it('reads the balance and tolerates a missing value', async () => {
        commandMocks.appVrchatEconomyBalanceGet.mockResolvedValueOnce(
            okResponse({ balance: 1234 })
        );
        commandMocks.appVrchatEconomyBalanceGet.mockResolvedValueOnce(
            okResponse({})
        );

        await expect(fetchCreditBalance('usr_self', null)).resolves.toBe(1234);
        await expect(fetchCreditBalance('usr_self', null)).resolves.toBeNull();
        expect(commandMocks.appVrchatEconomyBalanceGet).toHaveBeenCalledWith(
            { userId: 'usr_self' },
            null
        );
    });

    it('posts the purchase payload with the acting account', async () => {
        commandMocks.appVrchatEconomyPurchaseListingPost.mockResolvedValue(
            okResponse({})
        );

        await purchaseStoreListing(
            { listingId: 'lst_1', totalPrice: 80, quantity: 1 },
            'usr_other'
        );

        expect(
            commandMocks.appVrchatEconomyPurchaseListingPost
        ).toHaveBeenCalledWith(
            { listingId: 'lst_1', totalPrice: 80, quantity: 1 },
            'usr_other'
        );
    });

    it('surfaces the backend error text when a purchase fails', async () => {
        commandMocks.appVrchatEconomyPurchaseListingPost.mockResolvedValue(
            errorResponse('Not enough credits')
        );

        await expect(
            purchaseStoreListing(
                { listingId: 'lst_1', totalPrice: 80, quantity: 1 },
                null
            )
        ).rejects.toThrow('Not enough credits');
    });

    it('never purchases in the aggregate view', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        await expect(
            purchaseStoreListing(
                { listingId: 'lst_1', totalPrice: 80, quantity: 1 },
                null
            )
        ).rejects.toThrow(LOCKED_MESSAGE);
        expect(
            commandMocks.appVrchatEconomyPurchaseListingPost
        ).not.toHaveBeenCalled();
    });

    it('normalizes the free store check result', async () => {
        commandMocks.appVrchatEconomyFreeStoreListingsCheck.mockResolvedValue({
            ownerUserId: 'usr_other',
            vrcPlus: true,
            listings: [
                {
                    id: 'lst_free',
                    displayName: 'Free ＋ Hat',
                    subtitle: 'Limited',
                    imageId: 'file_hat'
                },
                { displayName: 'No id' }
            ]
        });

        const result = await checkFreeStoreListings('usr_other');

        expect(
            commandMocks.appVrchatEconomyFreeStoreListingsCheck
        ).toHaveBeenCalledWith('usr_other');
        expect(result).toEqual({
            ownerUserId: 'usr_other',
            vrcPlus: true,
            listings: [
                {
                    id: 'lst_free',
                    displayName: 'Free + Hat',
                    subtitle: 'Limited',
                    imageId: 'file_hat',
                    imageUrl: ''
                }
            ]
        });
    });

    it('claims every free listing for 0 credits and collects the failed ids', async () => {
        commandMocks.appVrchatEconomyPurchaseListingPost
            .mockResolvedValueOnce(okResponse({}))
            .mockResolvedValueOnce(errorResponse('Already owned'));

        const result = await claimFreeStoreListings(
            [
                {
                    id: 'lst_a',
                    displayName: 'A',
                    subtitle: '',
                    imageId: '',
                    imageUrl: ''
                },
                {
                    id: 'lst_b',
                    displayName: 'B',
                    subtitle: '',
                    imageId: '',
                    imageUrl: ''
                }
            ],
            'usr_other'
        );

        expect(result).toEqual({ claimed: 1, failedListingIds: ['lst_b'] });
        expect(
            commandMocks.appVrchatEconomyPurchaseListingPost.mock.calls
        ).toEqual([
            [{ listingId: 'lst_a', totalPrice: 0, quantity: 1 }, 'usr_other'],
            [{ listingId: 'lst_b', totalPrice: 0, quantity: 1 }, 'usr_other']
        ]);
    });

    it('never claims free listings in the aggregate view', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        await expect(
            claimFreeStoreListings(
                [
                    {
                        id: 'lst_a',
                        displayName: 'A',
                        subtitle: '',
                        imageId: '',
                        imageUrl: ''
                    }
                ],
                null
            )
        ).rejects.toThrow(LOCKED_MESSAGE);
        expect(
            commandMocks.appVrchatEconomyPurchaseListingPost
        ).not.toHaveBeenCalled();
    });

    it('writes the failed listing ids and skips an empty list', async () => {
        commandMocks.appVrchatEconomyFreeStoreListingFailuresAdd.mockResolvedValue(
            1
        );

        await expect(addFreeStoreListingFailures([], null)).resolves.toBe(0);
        expect(
            commandMocks.appVrchatEconomyFreeStoreListingFailuresAdd
        ).not.toHaveBeenCalled();

        await expect(
            addFreeStoreListingFailures(['lst_b'], 'usr_other')
        ).resolves.toBe(1);
        expect(
            commandMocks.appVrchatEconomyFreeStoreListingFailuresAdd
        ).toHaveBeenCalledWith({ listingIds: ['lst_b'] }, 'usr_other');
    });

    it('never writes the failed listing ids in the aggregate view', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        await expect(
            addFreeStoreListingFailures(['lst_b'], null)
        ).rejects.toThrow(LOCKED_MESSAGE);
        expect(
            commandMocks.appVrchatEconomyFreeStoreListingFailuresAdd
        ).not.toHaveBeenCalled();
    });

    it('reads the VRC+ status from the acting account profile', async () => {
        commandMocks.appVrchatUserProfileSelfGet.mockResolvedValueOnce(
            okResponse({ tags: ['system_supporter'] })
        );
        commandMocks.appVrchatUserProfileSelfGet.mockResolvedValueOnce(
            okResponse({ tags: [] })
        );

        await expect(fetchVrcPlusStatus('usr_other')).resolves.toBe(true);
        await expect(fetchVrcPlusStatus('usr_other')).resolves.toBe(false);
        expect(commandMocks.appVrchatUserProfileSelfGet).toHaveBeenCalledWith(
            'usr_other'
        );
    });

    it('refreshes the shared purchases cache with the full list', async () => {
        commandMocks.appVrchatEconomyPurchasesGet.mockResolvedValue(
            okResponse(purchasePage(0, 2))
        );

        const rows = await refreshPurchasesCache('usr_self', null);

        expect(rows).toHaveLength(2);
        expect(
            getCachedQueryData(
                queryKeys.economyPurchases(
                    'usr_self',
                    DEFAULT_VRCHAT_API_ENDPOINT
                )
            )
        ).toEqual(rows);
    });
});
