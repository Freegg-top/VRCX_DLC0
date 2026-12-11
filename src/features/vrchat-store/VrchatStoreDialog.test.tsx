// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const commandMocks = vi.hoisted(() => ({
    appVrchatEconomyStoreShelvesGet: vi.fn(),
    appVrchatEconomyPurchasesGet: vi.fn(),
    appVrchatEconomyBalanceGet: vi.fn(),
    appVrchatEconomyPurchaseListingPost: vi.fn(),
    appVrchatUserProfileGet: vi.fn(),
    appVrchatUserProfileSelfGet: vi.fn()
}));

const mocks = vi.hoisted(() => ({
    confirm: vi.fn(),
    toastAdd: vi.fn(),
    openImagePreview: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: commandMocks
}));
vi.mock('@/services/toastService', () => ({
    toast: { add: mocks.toastAdd }
}));
vi.mock('@/state/modalStore', () => ({
    useModalStore: (
        selector: (state: {
            confirm: unknown;
            openImagePreview: unknown;
        }) => unknown
    ) =>
        selector({
            confirm: mocks.confirm,
            openImagePreview: mocks.openImagePreview
        })
}));

import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { VrchatStoreDialog } from './VrchatStoreDialog';

function okResponse(json: unknown) {
    return { status: 200, data: JSON.stringify(json) };
}

const shelves = [
    {
        id: 'shl_featured',
        shelfTitle: 'Featured',
        shelfDescription: 'Featured items',
        shelfClientBannerImageId: 'file_banner',
        listings: [
            {
                id: 'lst_owned',
                active: true,
                displayName: 'Owned Hat',
                subtitle: 'Hat',
                imageId: 'file_owned',
                priceTokens: 100
            },
            {
                id: 'lst_buy',
                active: true,
                displayName: 'Buyable Coat',
                subtitle: 'Coat',
                imageId: 'file_buy',
                priceTokens: 200,
                vrcPlusDiscountPrice: 150,
                productIds: ['prd_coat']
            },
            {
                id: 'lst_hidden',
                active: false,
                displayName: 'Hidden',
                priceTokens: 10
            }
        ]
    }
];

const purchases = [
    {
        purchaseId: 'pur_1',
        buyerId: 'usr_self',
        purchaseActive: true,
        listingId: 'lst_owned',
        products: []
    }
];

describe('VrchatStoreDialog', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        useRuntimeStore.setState((state) => ({
            auth: {
                ...state.auth,
                currentUserId: 'usr_self',
                currentUserSnapshot: { id: 'usr_self', tags: [] }
            }
        }));
        commandMocks.appVrchatEconomyStoreShelvesGet.mockImplementation(
            async ({ storeId }: { storeId: string }) =>
                // 三家店各自返回自己的货架；夹具只放在第一家。
                okResponse(storeId.endsWith('000') ? shelves : [])
        );
        commandMocks.appVrchatEconomyPurchasesGet.mockResolvedValue(
            okResponse(purchases)
        );
        commandMocks.appVrchatEconomyBalanceGet.mockResolvedValue(
            okResponse({ balance: 500 })
        );
        commandMocks.appVrchatEconomyPurchaseListingPost.mockResolvedValue(
            okResponse({})
        );
        commandMocks.appVrchatUserProfileSelfGet.mockResolvedValue(
            okResponse({ tags: ['system_supporter'] })
        );
        mocks.confirm.mockResolvedValue({ ok: true });
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
    });

    it('gates the whole dialog in the aggregate view without touching the API', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        render(<VrchatStoreDialog open onOpenChange={() => {}} />);

        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).not.toBeNull();
        expect(
            commandMocks.appVrchatEconomyStoreShelvesGet
        ).not.toHaveBeenCalled();
        expect(
            commandMocks.appVrchatEconomyPurchasesGet
        ).not.toHaveBeenCalled();
        expect(commandMocks.appVrchatEconomyBalanceGet).not.toHaveBeenCalled();
    });

    it('lists active listings, marks owned ones and buys as the focused account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        commandMocks.appVrchatEconomyPurchasesGet.mockResolvedValue(
            okResponse(
                purchases.map((purchase) => ({
                    ...purchase,
                    buyerId: 'usr_other'
                }))
            )
        );

        render(<VrchatStoreDialog open onOpenChange={() => {}} />);
        await screen.findByText('Buyable Coat');

        expect(screen.queryByText('Hidden')).toBeNull();
        expect(
            commandMocks.appVrchatEconomyStoreShelvesGet
        ).toHaveBeenCalledWith(
            { storeId: 'esto_00000000-0000-0000-0000-000000000000' },
            'usr_other'
        );
        expect(commandMocks.appVrchatEconomyPurchasesGet).toHaveBeenCalledWith(
            { buyerId: 'usr_other', n: 50, offset: 0 },
            'usr_other'
        );
        expect(commandMocks.appVrchatEconomyBalanceGet).toHaveBeenCalledWith(
            { userId: 'usr_other' },
            'usr_other'
        );
        // 聚焦非会话账号：VRC+ 读该账号自己的资料。
        expect(commandMocks.appVrchatUserProfileSelfGet).toHaveBeenCalledWith(
            'usr_other'
        );

        const ownedButton = screen.getByRole('button', {
            name: 'economy.owned'
        });
        expect((ownedButton as HTMLButtonElement).disabled).toBe(true);

        fireEvent.click(
            screen.getByRole('button', {
                name: 'view.tools.marketplace.buy'
            })
        );

        await waitFor(() =>
            expect(
                commandMocks.appVrchatEconomyPurchaseListingPost
            ).toHaveBeenCalledWith(
                { listingId: 'lst_buy', totalPrice: 150, quantity: 1 },
                'usr_other'
            )
        );
        expect(mocks.confirm).toHaveBeenCalledWith({
            title: 'common.actions.confirm',
            description: 'view.tools.marketplace.purchase_confirm'
        });
        expect(mocks.toastAdd).toHaveBeenCalledWith({
            type: 'success',
            title: 'view.tools.marketplace.purchase_success'
        });
        // 购买后刷新余额 + 购买记录。
        await waitFor(() =>
            expect(
                commandMocks.appVrchatEconomyBalanceGet
            ).toHaveBeenCalledTimes(2)
        );
        await waitFor(() =>
            expect(
                commandMocks.appVrchatEconomyPurchasesGet
            ).toHaveBeenCalledTimes(2)
        );
    });

    it('buys at the regular price for the session account without VRC+', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        render(<VrchatStoreDialog open onOpenChange={() => {}} />);
        await screen.findByText('Buyable Coat');

        expect(commandMocks.appVrchatUserProfileSelfGet).not.toHaveBeenCalled();

        fireEvent.click(
            screen.getByRole('button', {
                name: 'view.tools.marketplace.buy'
            })
        );

        await waitFor(() =>
            expect(
                commandMocks.appVrchatEconomyPurchaseListingPost
            ).toHaveBeenCalledWith(
                { listingId: 'lst_buy', totalPrice: 200, quantity: 1 },
                null
            )
        );
    });

    it('does not buy when the confirmation is dismissed', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        mocks.confirm.mockResolvedValue({ ok: false });

        render(<VrchatStoreDialog open onOpenChange={() => {}} />);
        await screen.findByText('Buyable Coat');
        fireEvent.click(
            screen.getByRole('button', {
                name: 'view.tools.marketplace.buy'
            })
        );

        await waitFor(() => expect(mocks.confirm).toHaveBeenCalled());
        expect(
            commandMocks.appVrchatEconomyPurchaseListingPost
        ).not.toHaveBeenCalled();
    });

    it('disables buying when the balance cannot cover the price', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        commandMocks.appVrchatEconomyBalanceGet.mockResolvedValue(
            okResponse({ balance: 10 })
        );

        render(<VrchatStoreDialog open onOpenChange={() => {}} />);
        await screen.findByText('Buyable Coat');

        expect(
            (
                screen.getByRole('button', {
                    name: 'view.tools.marketplace.buy'
                }) as HTMLButtonElement
            ).disabled
        ).toBe(true);
    });

    it('shows the failure state when the shelves cannot be loaded', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        commandMocks.appVrchatEconomyStoreShelvesGet.mockRejectedValue(
            new Error('store offline')
        );

        render(<VrchatStoreDialog open onOpenChange={() => {}} />);

        expect(
            await screen.findByText('view.tools.marketplace.failed_to_load')
        ).toBeTruthy();
        expect(screen.getByText('store offline')).toBeTruthy();
    });

    it('shows the empty state when no shelf has listings', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        commandMocks.appVrchatEconomyStoreShelvesGet.mockResolvedValue(
            okResponse([])
        );

        render(<VrchatStoreDialog open onOpenChange={() => {}} />);

        expect(
            await screen.findByText('view.tools.marketplace.empty')
        ).toBeTruthy();
    });

    it('filters the shelves with the search box', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        render(<VrchatStoreDialog open onOpenChange={() => {}} />);
        await screen.findByText('Buyable Coat');

        fireEvent.change(
            screen.getByRole('textbox', {
                name: 'view.tools.marketplace.search_placeholder'
            }),
            { target: { value: 'coat' } }
        );

        expect(screen.getByText('Buyable Coat')).toBeTruthy();
        expect(screen.queryByText('Owned Hat')).toBeNull();
    });
});
