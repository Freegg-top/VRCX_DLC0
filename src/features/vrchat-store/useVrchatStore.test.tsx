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

import { getCachedQueryData, queryKeys } from '@/lib/entityQueryCache';
import { queryClient } from '@/lib/queryClient';
import { DEFAULT_VRCHAT_API_ENDPOINT } from '@/shared/vrchatEndpoint';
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
            <span data-testid="balance">{String(store.balance)}</span>
            <span data-testid="owned">
                {[...store.owned.listingIds].join(',')}
            </span>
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

function balanceText() {
    return screen.getByTestId('balance').textContent;
}

function ownedText() {
    return screen.getByTestId('owned').textContent;
}

function buyButton() {
    return screen.getByRole('button', { name: 'buy' });
}

/** 以指定动作身份发起的命令次数（命令级尾参 = 第二个位置参数）。 */
function callsAsActing(
    mock: { mock: { calls: unknown[][] } },
    acting: string | null
) {
    return mock.mock.calls.filter((call) => call[1] === acting).length;
}

/** 面向指定账号发起的命令次数（第一个位置参数里的 id 字段）。 */
function callsForAccount(
    mock: { mock: { calls: unknown[][] } },
    field: 'userId' | 'buyerId',
    userId: string
) {
    return mock.mock.calls.filter((call) => {
        const args = call[0] as Record<string, unknown> | undefined;
        return args?.[field] === userId;
    }).length;
}

function purchasesOf(buyerId: string, listingId: string) {
    return okResponse([
        {
            purchaseId: `pur_${buyerId}`,
            buyerId,
            purchaseActive: true,
            listingId,
            products: []
        }
    ]);
}

function resetFixtures() {
    vi.clearAllMocks();
    // 共享实体缓存是模块级单例：用例之间清空，「不写共享缓存」的断言才成立。
    queryClient.clear();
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
    commandMocks.appVrchatEconomyPurchasesGet.mockResolvedValue(okResponse([]));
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
}

describe('useVrchatStore VRC+ status', () => {
    beforeEach(() => {
        resetFixtures();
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
        fireEvent.click(buyButton());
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

        fireEvent.click(buyButton());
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

        fireEvent.click(buyButton());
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

describe('useVrchatStore session snapshot consistency', () => {
    beforeEach(() => {
        resetFixtures();
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
    });

    it('treats a snapshot that belongs to another account as unknown and refuses to buy', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        // 会话轮换瞬间：账号 id 已经是新会话账号，快照还是旧账号（VRC+）那一份。
        useRuntimeStore.setState((state) => ({
            auth: {
                ...state.auth,
                currentUserId: 'usr_self',
                currentUserSnapshot: {
                    id: 'usr_previous',
                    tags: ['system_supporter']
                }
            }
        }));

        render(<Probe />);
        await flush();

        // 快照不可信 → 未知：既不按旧账号的折扣价展示，也不允许购买。
        expect(vrcPlusText()).toBe('null');
        fireEvent.click(buyButton());
        await flush();
        expect(mocks.confirm).not.toHaveBeenCalled();
        expect(
            commandMocks.appVrchatEconomyPurchaseListingPost
        ).not.toHaveBeenCalled();

        // 快照与会话账号对齐之后，才按该账号自己的 VRC+（非 VRC+ → 原价）放行。
        await act(async () => {
            useRuntimeStore.setState((state) => ({
                auth: {
                    ...state.auth,
                    currentUserSnapshot: { id: 'usr_self', tags: [] }
                }
            }));
        });
        await flush();
        expect(vrcPlusText()).toBe('false');

        fireEvent.click(buyButton());
        await flush();
        expect(
            commandMocks.appVrchatEconomyPurchaseListingPost
        ).toHaveBeenCalledWith(
            { listingId: 'lst_buy', totalPrice: 200, quantity: 1 },
            null
        );
    });

    it('treats a snapshot without an id as unknown', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        useRuntimeStore.setState((state) => ({
            auth: {
                ...state.auth,
                currentUserId: 'usr_self',
                currentUserSnapshot: { tags: ['system_supporter'] }
            }
        }));

        render(<Probe />);
        await flush();

        expect(vrcPlusText()).toBe('null');
        fireEvent.click(buyButton());
        await flush();
        expect(mocks.confirm).not.toHaveBeenCalled();
        expect(
            commandMocks.appVrchatEconomyPurchaseListingPost
        ).not.toHaveBeenCalled();
    });
});

describe('useVrchatStore post-purchase refresh identity', () => {
    beforeEach(() => {
        resetFixtures();
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
    });

    it('skips the refresh when the acting account changed while the purchase was in flight', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        commandMocks.appVrchatEconomyBalanceGet.mockImplementation(
            async ({ userId }: { userId: string }) =>
                okResponse({ balance: userId === 'usr_other' ? 111 : 999 })
        );
        commandMocks.appVrchatEconomyPurchasesGet.mockImplementation(
            async ({ buyerId }: { buyerId: string }) =>
                buyerId === 'usr_other'
                    ? purchasesOf('usr_other', 'lst_other')
                    : okResponse([])
        );

        render(<Probe />);
        await flush();
        expect(balanceText()).toBe('111');
        expect(ownedText()).toBe('lst_other');

        // 购买命令在途（确认框已经点过 OK）。
        let resolvePurchase: (value: unknown) => void = () => {};
        commandMocks.appVrchatEconomyPurchaseListingPost.mockReturnValue(
            new Promise((resolve) => {
                resolvePurchase = resolve;
            })
        );
        fireEvent.click(buyButton());
        await flush();
        expect(
            commandMocks.appVrchatEconomyPurchaseListingPost
        ).toHaveBeenCalledWith(
            { listingId: 'lst_buy', totalPrice: 200, quantity: 1 },
            'usr_other'
        );

        // 在途期间切到会话账号：视图重置并按新账号重新加载。
        await act(async () => {
            focusOwnerScopeAccount('usr_self');
        });
        await flush();
        expect(balanceText()).toBe('999');
        expect(ownedText()).toBe('');
        const oldBalanceCalls = callsAsActing(
            commandMocks.appVrchatEconomyBalanceGet,
            'usr_other'
        );
        const oldPurchaseCalls = callsAsActing(
            commandMocks.appVrchatEconomyPurchasesGet,
            'usr_other'
        );

        // 购买完成：刷新用的仍是发起时的闭包身份（usr_other）——必须整次跳过。
        await act(async () => {
            resolvePurchase(okResponse({}));
        });
        await flush();

        expect(
            callsAsActing(commandMocks.appVrchatEconomyBalanceGet, 'usr_other')
        ).toBe(oldBalanceCalls);
        expect(
            callsAsActing(
                commandMocks.appVrchatEconomyPurchasesGet,
                'usr_other'
            )
        ).toBe(oldPurchaseCalls);
        // 不写视图、不写共享缓存。
        expect(mocks.setBalance).not.toHaveBeenCalled();
        expect(
            getCachedQueryData(
                queryKeys.economyPurchases(
                    'usr_other',
                    DEFAULT_VRCHAT_API_ENDPOINT
                )
            )
        ).toBeUndefined();
        expect(balanceText()).toBe('999');
        expect(ownedText()).toBe('');
    });

    it('skips the refresh after a session rotation', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        commandMocks.appVrchatEconomyBalanceGet.mockImplementation(
            async ({ userId }: { userId: string }) =>
                okResponse({ balance: userId === 'usr_self' ? 111 : 777 })
        );
        commandMocks.appVrchatEconomyPurchasesGet.mockImplementation(
            async ({ buyerId }: { buyerId: string }) =>
                buyerId === 'usr_self'
                    ? purchasesOf('usr_self', 'lst_self')
                    : okResponse([])
        );

        render(<Probe />);
        await flush();
        expect(balanceText()).toBe('111');
        expect(vrcPlusText()).toBe('true');

        let resolvePurchase: (value: unknown) => void = () => {};
        commandMocks.appVrchatEconomyPurchaseListingPost.mockReturnValue(
            new Promise((resolve) => {
                resolvePurchase = resolve;
            })
        );
        fireEvent.click(buyButton());
        await flush();
        expect(
            commandMocks.appVrchatEconomyPurchaseListingPost
        ).toHaveBeenCalledWith(
            { listingId: 'lst_buy', totalPrice: 150, quantity: 1 },
            null
        );

        // 会话轮换：账号 id 与快照一起换成新会话账号（动作身份仍是主会话 null，
        // 只有视角账号变了 —— 刷新同样必须跳过）。
        await act(async () => {
            useRuntimeStore.setState((state) => ({
                auth: {
                    ...state.auth,
                    currentUserId: 'usr_next',
                    currentUserSnapshot: { id: 'usr_next', tags: [] }
                }
            }));
        });
        await flush();
        expect(balanceText()).toBe('777');
        expect(ownedText()).toBe('');
        const oldBalanceCalls = callsForAccount(
            commandMocks.appVrchatEconomyBalanceGet,
            'userId',
            'usr_self'
        );
        const oldPurchaseCalls = callsForAccount(
            commandMocks.appVrchatEconomyPurchasesGet,
            'buyerId',
            'usr_self'
        );

        await act(async () => {
            resolvePurchase(okResponse({}));
        });
        await flush();

        expect(
            callsForAccount(
                commandMocks.appVrchatEconomyBalanceGet,
                'userId',
                'usr_self'
            )
        ).toBe(oldBalanceCalls);
        expect(
            callsForAccount(
                commandMocks.appVrchatEconomyPurchasesGet,
                'buyerId',
                'usr_self'
            )
        ).toBe(oldPurchaseCalls);
        expect(mocks.setBalance).not.toHaveBeenCalled();
        expect(
            getCachedQueryData(
                queryKeys.economyPurchases(
                    'usr_self',
                    DEFAULT_VRCHAT_API_ENDPOINT
                )
            )
        ).toBeUndefined();
        expect(balanceText()).toBe('777');
        expect(ownedText()).toBe('');
    });

    it('drops a refresh result that lands after the identity changed', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        // 副号第一次查余额（初始加载）立刻返回；购买后的那次刷新一直挂在途。
        let otherBalanceCalls = 0;
        let resolveRefreshBalance: (value: unknown) => void = () => {};
        commandMocks.appVrchatEconomyBalanceGet.mockImplementation(
            async ({ userId }: { userId: string }) => {
                if (userId !== 'usr_other') {
                    return okResponse({ balance: 999 });
                }
                otherBalanceCalls += 1;
                if (otherBalanceCalls === 1) {
                    return okResponse({ balance: 111 });
                }
                return new Promise((resolve) => {
                    resolveRefreshBalance = resolve;
                });
            }
        );

        render(<Probe />);
        await flush();
        expect(balanceText()).toBe('111');

        // 购买立刻成功 → 余额刷新发出但仍在途。
        fireEvent.click(buyButton());
        await flush();
        expect(
            commandMocks.appVrchatEconomyPurchaseListingPost
        ).toHaveBeenCalledWith(
            { listingId: 'lst_buy', totalPrice: 200, quantity: 1 },
            'usr_other'
        );
        expect(otherBalanceCalls).toBe(2);

        // 刷新在途时切到会话账号：视图重置并按新账号重新加载。
        await act(async () => {
            focusOwnerScopeAccount('usr_self');
        });
        await flush();
        expect(balanceText()).toBe('999');
        const oldPurchaseCalls = callsAsActing(
            commandMocks.appVrchatEconomyPurchasesGet,
            'usr_other'
        );

        // 旧账号的余额这时才回来：结果必须丢弃（不写视图、不写共享缓存），
        // 随后的购买记录刷新也因为身份已变而整次跳过。
        await act(async () => {
            resolveRefreshBalance(okResponse({ balance: 42 }));
        });
        await flush();

        expect(balanceText()).toBe('999');
        expect(mocks.setBalance).not.toHaveBeenCalled();
        expect(
            callsAsActing(
                commandMocks.appVrchatEconomyPurchasesGet,
                'usr_other'
            )
        ).toBe(oldPurchaseCalls);
        expect(
            getCachedQueryData(
                queryKeys.economyPurchases(
                    'usr_other',
                    DEFAULT_VRCHAT_API_ENDPOINT
                )
            )
        ).toBeUndefined();
    });

    it('still refreshes balance and purchases when the identity did not change', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        commandMocks.appVrchatEconomyPurchasesGet.mockImplementation(
            async ({ buyerId }: { buyerId: string }) =>
                purchasesOf(buyerId, 'lst_owned')
        );

        render(<Probe />);
        await flush();
        const balanceCalls =
            commandMocks.appVrchatEconomyBalanceGet.mock.calls.length;
        const purchaseCalls =
            commandMocks.appVrchatEconomyPurchasesGet.mock.calls.length;

        fireEvent.click(buyButton());
        await flush();

        expect(
            commandMocks.appVrchatEconomyPurchaseListingPost
        ).toHaveBeenCalledWith(
            { listingId: 'lst_buy', totalPrice: 200, quantity: 1 },
            'usr_other'
        );
        expect(commandMocks.appVrchatEconomyBalanceGet.mock.calls.length).toBe(
            balanceCalls + 1
        );
        expect(
            commandMocks.appVrchatEconomyPurchasesGet.mock.calls.length
        ).toBe(purchaseCalls + 1);
        expect(mocks.setBalance).toHaveBeenCalledWith('usr_other', 500);
        expect(ownedText()).toBe('lst_owned');
    });
});
