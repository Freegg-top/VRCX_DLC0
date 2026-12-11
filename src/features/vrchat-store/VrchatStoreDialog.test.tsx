// @vitest-environment jsdom

import {
    act,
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

async function flush() {
    await act(async () => {
        for (let index = 0; index < 20; index += 1) {
            await Promise.resolve();
        }
    });
}

function buyButtons() {
    return screen.getAllByRole('button', {
        name: 'view.tools.marketplace.buy'
    }) as HTMLButtonElement[];
}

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

    it('never buys at the previous account price while the VRC+ status is unknown', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_self');
        // 会话账号是 VRC+（旧实现会把这份 true 带到副号上）。
        useRuntimeStore.setState((state) => ({
            auth: {
                ...state.auth,
                currentUserId: 'usr_self',
                currentUserSnapshot: {
                    id: 'usr_self',
                    tags: ['system_supporter']
                }
            }
        }));
        commandMocks.appVrchatEconomyPurchasesGet.mockImplementation(
            async ({ buyerId }: { buyerId: string }) =>
                okResponse(
                    buyerId === 'usr_other'
                        ? purchases.map((purchase) => ({
                              ...purchase,
                              buyerId: 'usr_other'
                          }))
                        : []
                )
        );
        // 副号自己的资料一直没回来（货架 + 余额先到）。
        let resolveProfile: (value: unknown) => void = () => {};
        commandMocks.appVrchatUserProfileSelfGet.mockReturnValue(
            new Promise((resolve) => {
                resolveProfile = resolve;
            })
        );

        render(<VrchatStoreDialog open onOpenChange={() => {}} />);
        await screen.findByText('Buyable Coat');
        // 会话账号：VRC+ 已知 → 折扣价可买。
        expect(buyButtons().every((button) => !button.disabled)).toBe(true);

        // 切到非 VRC+ 副号。
        await act(async () => {
            focusOwnerScopeAccount('usr_other');
        });
        await screen.findByText('Buyable Coat');
        await waitFor(() =>
            expect(
                commandMocks.appVrchatUserProfileSelfGet
            ).toHaveBeenCalledWith('usr_other')
        );
        // 余额已经到位（不是余额门槛），但 VRC+ 未知 → 购买入口一律禁用。
        expect(screen.getByText('view.tools.marketplace.credits')).toBeTruthy();
        expect(buyButtons()).toHaveLength(1);
        expect(buyButtons()[0].disabled).toBe(true);

        fireEvent.click(buyButtons()[0]);
        await flush();
        expect(mocks.confirm).not.toHaveBeenCalled();
        expect(
            commandMocks.appVrchatEconomyPurchaseListingPost
        ).not.toHaveBeenCalled();

        // 资料 settle（副号不是 VRC+）之后，才按它自己的原价放行。
        await act(async () => {
            resolveProfile(okResponse({ hasVrcPlus: false }));
        });
        await waitFor(() => expect(buyButtons()[0].disabled).toBe(false));

        fireEvent.click(buyButtons()[0]);
        await waitFor(() =>
            expect(
                commandMocks.appVrchatEconomyPurchaseListingPost
            ).toHaveBeenCalledWith(
                { listingId: 'lst_buy', totalPrice: 200, quantity: 1 },
                'usr_other'
            )
        );
    });

    it('abandons the purchase when the focus changed while the confirmation was open', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other', 'usr_third']);
        focusOwnerScopeAccount('usr_other');
        commandMocks.appVrchatEconomyPurchasesGet.mockImplementation(
            async ({ buyerId }: { buyerId: string }) =>
                okResponse(
                    purchases.map((purchase) => ({ ...purchase, buyerId }))
                )
        );
        commandMocks.appVrchatUserProfileSelfGet.mockResolvedValue(
            okResponse({ hasVrcPlus: false })
        );
        let resolveConfirm: (value: { ok: boolean }) => void = () => {};
        mocks.confirm.mockReturnValue(
            new Promise((resolve) => {
                resolveConfirm = resolve;
            })
        );

        render(<VrchatStoreDialog open onOpenChange={() => {}} />);
        await screen.findByText('Buyable Coat');
        fireEvent.click(buyButtons()[0]);
        await waitFor(() => expect(mocks.confirm).toHaveBeenCalled());

        // 确认框还开着的时候切到另一个账号。
        await act(async () => {
            focusOwnerScopeAccount('usr_third');
        });
        await act(async () => {
            resolveConfirm({ ok: true });
        });
        await flush();

        // 绝不能用旧闭包里的身份提交。
        expect(
            commandMocks.appVrchatEconomyPurchaseListingPost
        ).not.toHaveBeenCalled();
        expect(mocks.toastAdd).toHaveBeenCalledWith({
            type: 'error',
            title: 'view.tools.marketplace.purchase_failed'
        });
    });

    it('abandons the purchase when the session account changed while the confirmation was open', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        let resolveConfirm: (value: { ok: boolean }) => void = () => {};
        mocks.confirm.mockReturnValue(
            new Promise((resolve) => {
                resolveConfirm = resolve;
            })
        );

        render(<VrchatStoreDialog open onOpenChange={() => {}} />);
        await screen.findByText('Buyable Coat');
        fireEvent.click(buyButtons()[0]);
        await waitFor(() => expect(mocks.confirm).toHaveBeenCalled());

        // 确认框还开着的时候会话轮换到另一个账号（未聚焦，acting 身份不变）。
        await act(async () => {
            useRuntimeStore.setState((state) => ({
                auth: {
                    ...state.auth,
                    currentUserId: 'usr_other',
                    currentUserSnapshot: { id: 'usr_other', tags: [] }
                }
            }));
        });
        await act(async () => {
            resolveConfirm({ ok: true });
        });
        await flush();

        expect(
            commandMocks.appVrchatEconomyPurchaseListingPost
        ).not.toHaveBeenCalled();
        expect(mocks.toastAdd).toHaveBeenCalledWith({
            type: 'error',
            title: 'view.tools.marketplace.purchase_failed'
        });
    });
});
