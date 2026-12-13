// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';

import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { useMobileStoreStore } from '../state/mobileStoreStore';
import {
    cancelMobileStorePurchase,
    confirmMobileStorePurchase,
    loadMobileStore,
    loadMobileStoreLicensedAvatars,
    loadMobileStorePurchases,
    loadMobileStoreTransactions,
    requestMobileStorePurchase,
    resetMobileStore
} from './mobileStoreController';

/**
 * 商城控制器：命令口径（单账号 null / 聚焦副号 acting）、VRC+ 三态、
 * 购买确认前后的身份复核、失败反馈、迟到结果丢弃、记录页签的懒加载。
 */
const mocks = vi.hoisted(() => ({
    appVrchatEconomyStoreShelvesGet: vi.fn(),
    appVrchatEconomyPurchasesGet: vi.fn(),
    appVrchatEconomyBalanceGet: vi.fn(),
    appVrchatEconomyPurchaseListingPost: vi.fn(),
    appVrchatEconomyTransactionsGet: vi.fn(),
    appVrchatEconomyLicensedAvatarsGet: vi.fn(),
    appVrchatUserProfileSelfGet: vi.fn()
}));

vi.mock('../bindings', () => ({
    commands: {
        appVrchatEconomyStoreShelvesGet: (...args: unknown[]) =>
            mocks.appVrchatEconomyStoreShelvesGet(...args),
        appVrchatEconomyPurchasesGet: (...args: unknown[]) =>
            mocks.appVrchatEconomyPurchasesGet(...args),
        appVrchatEconomyBalanceGet: (...args: unknown[]) =>
            mocks.appVrchatEconomyBalanceGet(...args),
        appVrchatEconomyPurchaseListingPost: (...args: unknown[]) =>
            mocks.appVrchatEconomyPurchaseListingPost(...args),
        appVrchatEconomyTransactionsGet: (...args: unknown[]) =>
            mocks.appVrchatEconomyTransactionsGet(...args),
        appVrchatEconomyLicensedAvatarsGet: (...args: unknown[]) =>
            mocks.appVrchatEconomyLicensedAvatarsGet(...args),
        appVrchatUserProfileSelfGet: (...args: unknown[]) =>
            mocks.appVrchatUserProfileSelfGet(...args)
    }
}));

function ok(json: unknown) {
    return { status: 200, data: JSON.stringify(json) };
}

function scopeAccount(userId: string, isCurrent: boolean): MobileScopeAccount {
    return {
        userId,
        displayName: userId,
        username: userId,
        iconUrl: '',
        isCurrent,
        presenceState: 'offline',
        presenceStatusDescription: '',
        presenceLocation: '',
        friendCount: null,
        feedCount: null,
        unreadNotificationCount: null,
        syncStatus: null,
        syncMode: null
    };
}

function hydrateScope(accounts: MobileScopeAccount[], focusedUserId = '') {
    useMobileAccountScopeStore.getState().setSnapshot({
        multiAccountEnabled: true,
        accounts,
        order: accounts.map((account) => account.userId),
        identitiesById: {},
        rostersByOwner: {}
    });
    useMobileAccountScopeStore.getState().setFocusedUserId(focusedUserId);
}

function rawShelf(id: string, listingId: string, priceTokens = 100) {
    return {
        id,
        shelfTitle: `Shelf ${id}`,
        listings: [
            {
                id: listingId,
                active: true,
                displayName: `Item ${listingId}`,
                subtitle: 'Sub',
                priceTokens,
                vrcPlusDiscountPrice: 60,
                productIds: ['prod_1']
            }
        ]
    };
}

function mockStoreOk() {
    mocks.appVrchatEconomyStoreShelvesGet.mockResolvedValue(
        ok([rawShelf('shelf_1', 'lst_1')])
    );
    mocks.appVrchatEconomyPurchasesGet.mockResolvedValue(ok([]));
    mocks.appVrchatEconomyBalanceGet.mockResolvedValue(ok({ balance: 500 }));
}

describe('mobileStoreController', () => {
    beforeEach(() => {
        for (const mock of Object.values(mocks)) {
            mock.mockReset();
        }
        window.__TAURI_INTERNALS__ = {};
        resetMobileStore();
        useRuntimeStore.setState((state) => ({
            auth: {
                ...state.auth,
                currentUserId: 'usr_self',
                currentUserSnapshot: { id: 'usr_self', $isVRCPlus: true }
            }
        }));
        hydrateScope([scopeAccount('usr_self', true)]);
        mockStoreOk();
        mocks.appVrchatEconomyPurchaseListingPost.mockResolvedValue(ok({}));
        mocks.appVrchatEconomyTransactionsGet.mockResolvedValue(
            ok({ transactions: [] })
        );
        mocks.appVrchatEconomyLicensedAvatarsGet.mockResolvedValue(ok([]));
        mocks.appVrchatUserProfileSelfGet.mockResolvedValue(
            ok({ hasVrcPlus: true })
        );
    });

    it('单账号：三家店货架 + 全量购买记录 + 余额一起拉，acting 传 null', async () => {
        await loadMobileStore();

        expect(
            mocks.appVrchatEconomyStoreShelvesGet.mock.calls.map(
                (call) => call[0]
            )
        ).toEqual([
            { storeId: 'esto_00000000-0000-0000-0000-000000000000' },
            { storeId: 'esto_00000000-0000-0000-0000-000000000001' },
            { storeId: 'esto_00000000-0000-0000-0000-000000000002' }
        ]);
        expect(mocks.appVrchatEconomyStoreShelvesGet).toHaveBeenCalledWith(
            { storeId: 'esto_00000000-0000-0000-0000-000000000000' },
            null
        );
        expect(mocks.appVrchatEconomyPurchasesGet).toHaveBeenCalledWith(
            { buyerId: 'usr_self', n: 50, offset: 0 },
            null
        );
        expect(mocks.appVrchatEconomyBalanceGet).toHaveBeenCalledWith(
            { userId: 'usr_self' },
            null
        );

        const state = useMobileStoreStore.getState();
        expect(state.status).toBe('ready');
        // 三家店各返回一个货架（同一份 mock），按请求顺序合并。
        expect(state.shelves).toHaveLength(3);
        expect(state.balance).toBe(500);
        // 会话账号：VRC+ 直接读快照（同步已知），不发资料请求。
        expect(state.vrcPlus).toBe(true);
        expect(mocks.appVrchatUserProfileSelfGet).not.toHaveBeenCalled();
    });

    it('购买记录翻页：满页继续翻，不足一页即停，并按 purchaseId 去重', async () => {
        mocks.appVrchatEconomyPurchasesGet
            .mockResolvedValueOnce(
                ok(
                    Array.from({ length: 50 }, (_, index) => ({
                        purchaseId: `p${index}`,
                        buyerId: 'usr_self',
                        purchaseActive: true,
                        listingId: `lst_${index}`
                    }))
                )
            )
            .mockResolvedValueOnce(
                ok([
                    { purchaseId: 'p0', buyerId: 'usr_self', listingId: 'dup' },
                    { purchaseId: 'p50', buyerId: 'usr_self' }
                ])
            );

        await loadMobileStore();

        expect(mocks.appVrchatEconomyPurchasesGet).toHaveBeenCalledTimes(2);
        expect(mocks.appVrchatEconomyPurchasesGet).toHaveBeenLastCalledWith(
            { buyerId: 'usr_self', n: 50, offset: 50 },
            null
        );
        const rows = useMobileStoreStore.getState().purchases.rows;
        expect(rows).toHaveLength(51);
        expect(rows.find((row) => row.purchaseId === 'p0')?.listingId).toBe(
            'dup'
        );
    });

    it('聚焦副号：命令按聚焦账号 acting；VRC+ 走它自己的资料请求', async () => {
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other'
        );

        await loadMobileStore();

        expect(mocks.appVrchatEconomyStoreShelvesGet).toHaveBeenCalledWith(
            { storeId: 'esto_00000000-0000-0000-0000-000000000000' },
            'usr_other'
        );
        expect(mocks.appVrchatEconomyPurchasesGet).toHaveBeenCalledWith(
            { buyerId: 'usr_other', n: 50, offset: 0 },
            'usr_other'
        );
        expect(mocks.appVrchatEconomyBalanceGet).toHaveBeenCalledWith(
            { userId: 'usr_other' },
            'usr_other'
        );
        expect(mocks.appVrchatUserProfileSelfGet).toHaveBeenCalledWith(
            'usr_other'
        );
        await vi.waitFor(() =>
            expect(useMobileStoreStore.getState().vrcPlus).toBe(true)
        );
        expect(useMobileStoreStore.getState().ownerUserId).toBe('usr_other');
    });

    it('聚焦副号的 VRC+ 资料请求失败也算 settle：按非 VRC+ 处理', async () => {
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other'
        );
        mocks.appVrchatUserProfileSelfGet.mockRejectedValue(new Error('boom'));

        await loadMobileStore();

        await vi.waitFor(() =>
            expect(useMobileStoreStore.getState().vrcPlus).toBe(false)
        );
    });

    it('会话快照与会话账号对不上：VRC+ 保持未知（禁止购买）', async () => {
        useRuntimeStore.setState((state) => ({
            auth: {
                ...state.auth,
                currentUserId: 'usr_self',
                currentUserSnapshot: { id: 'usr_stale', $isVRCPlus: true }
            }
        }));

        await loadMobileStore();

        expect(useMobileStoreStore.getState().vrcPlus).toBeNull();
    });

    it('聚合态：不发任何命令', async () => {
        hydrateScope([
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);

        await loadMobileStore();

        expect(mocks.appVrchatEconomyStoreShelvesGet).not.toHaveBeenCalled();
        expect(mocks.appVrchatEconomyPurchasesGet).not.toHaveBeenCalled();
        expect(mocks.appVrchatEconomyBalanceGet).not.toHaveBeenCalled();
        expect(useMobileStoreStore.getState().status).toBe('idle');
    });

    it('宿主不可用：落到 host-unavailable，不发命令', async () => {
        delete window.__TAURI_INTERNALS__;

        await loadMobileStore();

        expect(mocks.appVrchatEconomyStoreShelvesGet).not.toHaveBeenCalled();
        expect(useMobileStoreStore.getState().status).toBe('host-unavailable');
    });

    it('刷新失败：保留已加载的行，只标记错误态', async () => {
        await loadMobileStore();
        mocks.appVrchatEconomyStoreShelvesGet.mockRejectedValue(
            new Error('boom')
        );

        await loadMobileStore();

        const state = useMobileStoreStore.getState();
        expect(state.status).toBe('error');
        expect(state.error).toBe('boom');
        expect(state.shelves).toHaveLength(3);
    });

    it('迟到的旧结果被丢弃', async () => {
        let resolveFirst: (value: unknown) => void = () => undefined;
        mocks.appVrchatEconomyStoreShelvesGet
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveFirst = resolve;
                    })
            )
            .mockResolvedValue(ok([rawShelf('shelf_2', 'lst_2')]));

        const first = loadMobileStore();
        const second = loadMobileStore();
        await second;
        resolveFirst(ok([rawShelf('shelf_1', 'lst_1')]));
        await first;

        const state = useMobileStoreStore.getState();
        expect(state.status).toBe('ready');
        expect(state.shelves[0].id).toBe('shelf_2');
    });

    it('换账号：上一个视角的数据全部作废', async () => {
        await loadMobileStore();
        expect(useMobileStoreStore.getState().shelves).toHaveLength(3);

        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other'
        );
        await loadMobileStore();

        expect(useMobileStoreStore.getState().ownerUserId).toBe('usr_other');
        expect(mocks.appVrchatEconomyBalanceGet).toHaveBeenLastCalledWith(
            { userId: 'usr_other' },
            'usr_other'
        );
    });

    it('购买：确认 → 提交（展示价 / quantity 1 / acting）→ 成功提示 → 刷新余额 + 购买记录', async () => {
        await loadMobileStore();
        const listing = useMobileStoreStore.getState().shelves[0].listings[0];
        // 会话账号是 VRC+：成交价取折扣价。
        expect(useMobileStoreStore.getState().vrcPlus).toBe(true);

        requestMobileStorePurchase(listing);
        expect(useMobileStoreStore.getState().pendingPurchase).toEqual({
            listingId: 'lst_1',
            price: 60,
            ownerUserId: 'usr_self',
            actingUserId: null
        });

        await confirmMobileStorePurchase();

        expect(mocks.appVrchatEconomyPurchaseListingPost).toHaveBeenCalledWith(
            { listingId: 'lst_1', totalPrice: 60, quantity: 1 },
            null
        );
        const state = useMobileStoreStore.getState();
        expect(state.feedback?.tone).toBe('success');
        expect(state.feedback?.messageKey).toBe('store.purchase_success');
        expect(state.purchasingListingId).toBe('');
        expect(state.pendingPurchase).toBeNull();
        // 余额刷新 + 购买记录刷新（无论成败都刷）。
        await vi.waitFor(() =>
            expect(
                mocks.appVrchatEconomyBalanceGet.mock.calls.length
            ).toBeGreaterThan(1)
        );
        await vi.waitFor(() =>
            expect(
                mocks.appVrchatEconomyPurchasesGet.mock.calls.length
            ).toBeGreaterThan(1)
        );
    });

    it('购买：确认期间切了聚焦 → 一条命令都不发，只给失败提示', async () => {
        await loadMobileStore();
        const listing = useMobileStoreStore.getState().shelves[0].listings[0];
        requestMobileStorePurchase(listing);

        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other'
        );
        await confirmMobileStorePurchase();

        expect(
            mocks.appVrchatEconomyPurchaseListingPost
        ).not.toHaveBeenCalled();
        expect(useMobileStoreStore.getState().feedback).toMatchObject({
            tone: 'error',
            messageKey: 'store.purchase_failed'
        });
    });

    it('购买：确认期间 VRC+ 变未知（价格不可信）→ 放弃提交', async () => {
        await loadMobileStore();
        const listing = useMobileStoreStore.getState().shelves[0].listings[0];
        requestMobileStorePurchase(listing);
        useMobileStoreStore.getState().setVrcPlus(null);

        await confirmMobileStorePurchase();

        expect(
            mocks.appVrchatEconomyPurchaseListingPost
        ).not.toHaveBeenCalled();
        expect(useMobileStoreStore.getState().feedback?.tone).toBe('error');
    });

    it('购买：VRC+ 未知时连确认框都不开', async () => {
        await loadMobileStore();
        useMobileStoreStore.getState().setVrcPlus(null);
        const listing = useMobileStoreStore.getState().shelves[0].listings[0];

        requestMobileStorePurchase(listing);

        expect(useMobileStoreStore.getState().pendingPurchase).toBeNull();
    });

    it('取消确认：不发命令', async () => {
        await loadMobileStore();
        const listing = useMobileStoreStore.getState().shelves[0].listings[0];
        requestMobileStorePurchase(listing);

        cancelMobileStorePurchase();
        await confirmMobileStorePurchase();

        expect(useMobileStoreStore.getState().pendingPurchase).toBeNull();
        expect(
            mocks.appVrchatEconomyPurchaseListingPost
        ).not.toHaveBeenCalled();
    });

    it('购买失败：失败提示带原始详情，且仍然刷新购买记录', async () => {
        await loadMobileStore();
        const listing = useMobileStoreStore.getState().shelves[0].listings[0];
        requestMobileStorePurchase(listing);
        mocks.appVrchatEconomyPurchaseListingPost.mockRejectedValue(
            new Error('insufficient credits')
        );
        const purchaseCallsBefore =
            mocks.appVrchatEconomyPurchasesGet.mock.calls.length;

        await confirmMobileStorePurchase();

        const state = useMobileStoreStore.getState();
        expect(state.feedback).toMatchObject({
            tone: 'error',
            messageKey: 'store.purchase_failed',
            detail: 'insufficient credits'
        });
        expect(state.purchasingListingId).toBe('');
        await vi.waitFor(() =>
            expect(
                mocks.appVrchatEconomyPurchasesGet.mock.calls.length
            ).toBeGreaterThan(purchaseCallsBefore)
        );
    });

    it('交易记录 / 已授权模型：按账号取数，命令参数照桌面', async () => {
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other'
        );
        mocks.appVrchatEconomyTransactionsGet.mockResolvedValue(
            ok({
                transactions: [
                    { transactionLineId: 't1', amount: 10, balance: 20 }
                ]
            })
        );
        mocks.appVrchatEconomyLicensedAvatarsGet.mockResolvedValue(
            ok([{ id: 'avtr_1', name: 'Avatar' }])
        );

        await loadMobileStoreTransactions();
        await loadMobileStoreLicensedAvatars();

        // 交易命令没有 acting 形参（桌面同口径）。
        expect(mocks.appVrchatEconomyTransactionsGet).toHaveBeenCalledWith({
            userId: 'usr_other',
            n: 100
        });
        expect(mocks.appVrchatEconomyLicensedAvatarsGet).toHaveBeenCalledWith(
            { n: 100, offset: 0 },
            'usr_other'
        );
        expect(useMobileStoreStore.getState().transactions.rows).toHaveLength(
            1
        );
        expect(useMobileStoreStore.getState().licensed.rows).toHaveLength(1);
    });

    it('购买记录单独刷新：更新已拥有集合', async () => {
        await loadMobileStore();
        mocks.appVrchatEconomyPurchasesGet.mockResolvedValue(
            ok([
                {
                    purchaseId: 'p1',
                    buyerId: 'usr_self',
                    purchaseActive: true,
                    listingId: 'lst_1',
                    products: [{ id: 'prod_1' }]
                }
            ])
        );

        await loadMobileStorePurchases();

        const state = useMobileStoreStore.getState();
        expect(state.purchases.status).toBe('ready');
        expect([...state.owned.listingIds]).toEqual(['lst_1']);
        expect([...state.owned.productIds]).toEqual(['prod_1']);
    });
});
