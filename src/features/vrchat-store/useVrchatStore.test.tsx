// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const commandMocks = vi.hoisted(() => ({
    appVrchatEconomyStoreShelvesGet: vi.fn(),
    appVrchatEconomyPurchasesGet: vi.fn(),
    appVrchatEconomyBalanceGet: vi.fn(),
    appVrchatEconomyPurchaseListingPost: vi.fn(),
    appVrchatUserProfileSelfGet: vi.fn()
}));

const mocks = vi.hoisted(() => ({
    confirm: vi.fn(),
    toastAdd: vi.fn(),
    setBalance: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: commandMocks
}));
vi.mock('@/services/toastService', () => ({
    toast: { add: mocks.toastAdd }
}));
vi.mock('@/state/modalStore', () => ({
    useModalStore: (selector: (state: { confirm: unknown }) => unknown) =>
        selector({ confirm: mocks.confirm })
}));
vi.mock('@/repositories/vrchatEconomyRepository', () => ({
    default: { setBalance: mocks.setBalance }
}));

import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { useVrchatStore } from './useVrchatStore';
import { useVrchatStoreAccount } from './useVrchatStoreAccount';
import type { StoreListing } from './vrchatStoreModel';

const listing: StoreListing = {
    id: 'lst_buy',
    displayName: 'Buyable Coat',
    description: '',
    subtitle: 'Coat',
    imageId: 'file_buy',
    imageUrl: '',
    priceTokens: 200,
    vrcPlusDiscountPrice: 150,
    productIds: ['prd_coat'],
    listingType: '',
    whenToExpire: ''
};

function okResponse(json: unknown) {
    return { status: 200, data: JSON.stringify(json) };
}

function Probe() {
    const account = useVrchatStoreAccount();
    const store = useVrchatStore(account);
    return (
        <div>
            <span data-testid="vrc-plus">{String(store.vrcPlus)}</span>
            <button
                type="button"
                onClick={() => {
                    void store.purchase(listing);
                }}
            >
                buy
            </button>
        </div>
    );
}

async function flush() {
    await act(async () => {
        for (let index = 0; index < 20; index += 1) {
            await Promise.resolve();
        }
    });
}

function vrcPlusText() {
    return screen.getByTestId('vrc-plus').textContent;
}

describe('useVrchatStore VRC+ status', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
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
        commandMocks.appVrchatEconomyStoreShelvesGet.mockResolvedValue(
            okResponse([])
        );
        commandMocks.appVrchatEconomyPurchasesGet.mockResolvedValue(
            okResponse([])
        );
        commandMocks.appVrchatEconomyBalanceGet.mockResolvedValue(
            okResponse({ balance: 500 })
        );
        commandMocks.appVrchatEconomyPurchaseListingPost.mockResolvedValue(
            okResponse({})
        );
        commandMocks.appVrchatUserProfileSelfGet.mockResolvedValue(
            okResponse({ hasVrcPlus: false })
        );
        mocks.confirm.mockResolvedValue({ ok: true });
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
    });

    it('reads the session snapshot synchronously for the session account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_self');

        render(<Probe />);
        await flush();

        expect(vrcPlusText()).toBe('true');
        expect(commandMocks.appVrchatUserProfileSelfGet).not.toHaveBeenCalled();
    });

    it('resets to unknown on an account switch and never buys at the old price', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_self');
        // 副号自己的资料一直没回来。
        commandMocks.appVrchatUserProfileSelfGet.mockReturnValue(
            new Promise(() => {})
        );

        render(<Probe />);
        await flush();
        expect(vrcPlusText()).toBe('true');

        // 切到非 VRC+ 副号：VRC+ 必须回到「未知」，而不是沿用会话账号的 true。
        await act(async () => {
            focusOwnerScopeAccount('usr_other');
        });
        await flush();
        expect(vrcPlusText()).toBe('null');

        // 未知时连确认框都不开，更不会提交任何价格。
        fireEvent.click(screen.getByRole('button', { name: 'buy' }));
        await flush();
        expect(mocks.confirm).not.toHaveBeenCalled();
        expect(
            commandMocks.appVrchatEconomyPurchaseListingPost
        ).not.toHaveBeenCalled();
    });

    it('buys at the account own price once its profile settled', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        render(<Probe />);
        await flush();
        expect(vrcPlusText()).toBe('false');

        fireEvent.click(screen.getByRole('button', { name: 'buy' }));
        await flush();

        expect(
            commandMocks.appVrchatEconomyPurchaseListingPost
        ).toHaveBeenCalledWith(
            { listingId: 'lst_buy', totalPrice: 200, quantity: 1 },
            'usr_other'
        );
    });

    it('treats a failed profile request as settled without VRC+', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        commandMocks.appVrchatUserProfileSelfGet.mockRejectedValue(
            new Error('profile offline')
        );
        vi.spyOn(console, 'error').mockImplementation(() => {});

        render(<Probe />);
        await flush();
        expect(vrcPlusText()).toBe('false');

        fireEvent.click(screen.getByRole('button', { name: 'buy' }));
        await flush();

        expect(
            commandMocks.appVrchatEconomyPurchaseListingPost
        ).toHaveBeenCalledWith(
            { listingId: 'lst_buy', totalPrice: 200, quantity: 1 },
            'usr_other'
        );
        vi.restoreAllMocks();
    });
});
