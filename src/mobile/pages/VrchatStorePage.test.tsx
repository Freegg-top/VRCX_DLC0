// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';

import { resetMobileStore } from '../runtime/mobileStoreController';
import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { useMobileStoreStore } from '../state/mobileStoreStore';
import { VrchatStorePage } from './VrchatStorePage';

/**
 * 商城页：货架 + 余额 + 商品详情抽屉、购买（确认 → 提交 → 成功提示）、已拥有禁用、
 * 搜索、空态 / 失败态 / 未连接宿主、记录页签的懒加载、聚合态不发命令。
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

/** 三家店各一个货架，listing id 按店铺序号区分。 */
function mockShelves(count = 1) {
    mocks.appVrchatEconomyStoreShelvesGet.mockImplementation(
        (input: { storeId: string }) => {
            const suffix = input.storeId.slice(-1);
            return Promise.resolve(
                ok([
                    {
                        id: `shelf_${suffix}`,
                        shelfTitle: `Shelf ${suffix}`,
                        listings: Array.from({ length: count }, (_, index) => ({
                            id: `lst_${suffix}_${index}`,
                            active: true,
                            displayName: `Item ${suffix}-${index}`,
                            subtitle: 'Sub',
                            priceTokens: 100,
                            vrcPlusDiscountPrice: 60,
                            productIds: []
                        }))
                    }
                ])
            );
        }
    );
}

describe('VrchatStorePage', () => {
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
        mockShelves();
        mocks.appVrchatEconomyPurchasesGet.mockResolvedValue(ok([]));
        mocks.appVrchatEconomyBalanceGet.mockResolvedValue(
            ok({ balance: 500 })
        );
        mocks.appVrchatEconomyPurchaseListingPost.mockResolvedValue(ok({}));
        mocks.appVrchatEconomyTransactionsGet.mockResolvedValue(
            ok({ transactions: [] })
        );
        mocks.appVrchatEconomyLicensedAvatarsGet.mockResolvedValue(ok([]));
        mocks.appVrchatUserProfileSelfGet.mockResolvedValue(
            ok({ hasVrcPlus: true })
        );
    });

    afterEach(() => {
        cleanup();
    });

    it('渲染三家店货架、余额与可购买的商品卡', async () => {
        render(<VrchatStorePage />);

        expect(await screen.findByText('Shelf 0')).toBeTruthy();
        expect(screen.getByText('Shelf 1')).toBeTruthy();
        expect(screen.getByText('Shelf 2')).toBeTruthy();
        expect(screen.getByText('store.credits')).toBeTruthy();
        expect(
            screen.getAllByRole('button', { name: 'store.buy' })
        ).toHaveLength(3);
    });

    it('点商品卡打开详情抽屉（描述全文 + 购买入口）', async () => {
        render(<VrchatStorePage />);
        const card = await screen.findByRole('button', { name: /Item 0-0/ });

        fireEvent.click(card);

        expect(await screen.findByText('store.detail_title')).toBeTruthy();
        expect(
            screen.getAllByRole('button', { name: 'store.buy' }).length
        ).toBeGreaterThan(3);
    });

    it('购买：确认抽屉 → 提交（展示价 = VRC+ 折扣价）→ 成功提示', async () => {
        render(<VrchatStorePage />);
        const buyButtons = await screen.findAllByRole('button', {
            name: 'store.buy'
        });

        fireEvent.click(buyButtons[0]);
        expect(
            await screen.findByText('store.purchase_confirm_title')
        ).toBeTruthy();

        fireEvent.click(
            screen.getByRole('button', { name: 'store.purchase_confirm_ok' })
        );

        await waitFor(() =>
            expect(
                mocks.appVrchatEconomyPurchaseListingPost
            ).toHaveBeenCalledWith(
                { listingId: 'lst_0_0', totalPrice: 60, quantity: 1 },
                null
            )
        );
        expect(await screen.findByText('store.purchase_success')).toBeTruthy();
    });

    it('取消确认：不发命令', async () => {
        render(<VrchatStorePage />);
        const buyButtons = await screen.findAllByRole('button', {
            name: 'store.buy'
        });

        fireEvent.click(buyButtons[0]);
        fireEvent.click(
            await screen.findByRole('button', { name: 'common.cancel' })
        );

        await waitFor(() =>
            expect(
                screen.queryByText('store.purchase_confirm_title')
            ).toBeNull()
        );
        expect(
            mocks.appVrchatEconomyPurchaseListingPost
        ).not.toHaveBeenCalled();
    });

    it('已拥有：按钮禁用并显示「已拥有」', async () => {
        mocks.appVrchatEconomyPurchasesGet.mockResolvedValue(
            ok([
                {
                    purchaseId: 'p1',
                    buyerId: 'usr_self',
                    purchaseActive: true,
                    listingId: 'lst_0_0'
                }
            ])
        );

        render(<VrchatStorePage />);

        const ownedButton = (
            await screen.findAllByRole('button', { name: 'store.owned' })
        )[0] as HTMLButtonElement;
        expect(ownedButton.disabled).toBe(true);
        expect(
            screen.getAllByRole('button', { name: 'store.buy' })
        ).toHaveLength(2);
    });

    it('余额不足：购买按钮禁用', async () => {
        mocks.appVrchatEconomyBalanceGet.mockResolvedValue(ok({ balance: 10 }));

        render(<VrchatStorePage />);

        const buttons = (await screen.findAllByRole('button', {
            name: 'store.buy'
        })) as HTMLButtonElement[];
        expect(buttons[0].disabled).toBe(true);
    });

    it('搜索：只留命中的货架', async () => {
        render(<VrchatStorePage />);
        await screen.findByText('Shelf 0');

        fireEvent.change(screen.getByLabelText('store.search_label'), {
            target: { value: 'Item 1' }
        });

        await waitFor(() => expect(screen.queryByText('Shelf 0')).toBeNull());
        expect(screen.getByText('Shelf 1')).toBeTruthy();

        fireEvent.click(screen.getByLabelText('store.search_clear'));
        expect(await screen.findByText('Shelf 0')).toBeTruthy();
    });

    it('客户端分页：超出可见条数时给「加载更多」', async () => {
        mockShelves(12);

        render(<VrchatStorePage />);
        await screen.findByText('Shelf 0');

        // 默认一页 24 条，三家店共 36 条。
        expect(
            screen.getAllByRole('button', { name: 'store.buy' })
        ).toHaveLength(24);
        fireEvent.click(
            screen.getByRole('button', { name: 'store.show_more' })
        );
        expect(
            screen.getAllByRole('button', { name: 'store.buy' })
        ).toHaveLength(36);
        expect(screen.getByText('store.all_loaded')).toBeTruthy();
    });

    it('空货架：落到空态', async () => {
        mocks.appVrchatEconomyStoreShelvesGet.mockResolvedValue(ok([]));

        render(<VrchatStorePage />);

        expect(await screen.findByText('store.empty')).toBeTruthy();
    });

    it('首次加载失败：整页失败态 + 重试', async () => {
        mocks.appVrchatEconomyStoreShelvesGet.mockRejectedValue(
            new Error('boom')
        );

        render(<VrchatStorePage />);

        expect(await screen.findByText('store.failed_to_load')).toBeTruthy();
        // 原始错误串默认不直接显示。
        expect(screen.queryByText('boom')).toBeNull();

        mockShelves();
        fireEvent.click(screen.getByRole('button', { name: 'common.retry' }));
        expect(await screen.findByText('Shelf 0')).toBeTruthy();
    });

    it('宿主不可用：显示未连接宿主，不发命令', async () => {
        delete window.__TAURI_INTERNALS__;

        render(<VrchatStorePage />);

        expect(await screen.findByText('store.host_unavailable')).toBeTruthy();
        expect(mocks.appVrchatEconomyStoreShelvesGet).not.toHaveBeenCalled();
    });

    it('聚合态：不发任何命令', async () => {
        hydrateScope([
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);

        render(<VrchatStorePage />);

        await waitFor(() =>
            expect(useMobileStoreStore.getState().status).toBe('idle')
        );
        expect(mocks.appVrchatEconomyStoreShelvesGet).not.toHaveBeenCalled();
        expect(mocks.appVrchatEconomyBalanceGet).not.toHaveBeenCalled();
    });

    it('记录页签：进入才取数（交易 / 已授权模型懒加载）', async () => {
        render(<VrchatStorePage />);
        await screen.findByText('Shelf 0');
        expect(mocks.appVrchatEconomyTransactionsGet).not.toHaveBeenCalled();
        expect(mocks.appVrchatEconomyLicensedAvatarsGet).not.toHaveBeenCalled();

        fireEvent.click(
            screen.getByRole('tab', { name: 'store.tab_transactions' })
        );
        await waitFor(() =>
            expect(mocks.appVrchatEconomyTransactionsGet).toHaveBeenCalledWith({
                userId: 'usr_self',
                n: 100
            })
        );

        fireEvent.click(
            screen.getByRole('tab', { name: 'store.tab_licensed' })
        );
        await waitFor(() =>
            expect(
                mocks.appVrchatEconomyLicensedAvatarsGet
            ).toHaveBeenCalledWith({ n: 100, offset: 0 }, null)
        );
    });

    it('购买记录页签：展示本人记录（倒序）并可按类型筛选', async () => {
        mocks.appVrchatEconomyPurchasesGet.mockResolvedValue(
            ok([
                {
                    purchaseId: 'p1',
                    buyerId: 'usr_self',
                    purchaseActive: true,
                    listingDisplayName: 'Old item',
                    listingType: 'permanent',
                    purchasePrice: 100,
                    purchaseDate: '2026-01-01T00:00:00.000Z'
                },
                {
                    purchaseId: 'p2',
                    buyerId: 'usr_self',
                    purchaseActive: false,
                    listingDisplayName: 'New item',
                    listingType: 'subscription',
                    purchasePrice: 0,
                    purchaseDate: '2026-06-01T00:00:00.000Z'
                },
                {
                    purchaseId: 'p3',
                    buyerId: 'usr_other',
                    purchaseActive: true,
                    listingDisplayName: 'Someone else',
                    purchaseDate: '2026-07-01T00:00:00.000Z'
                }
            ])
        );

        render(<VrchatStorePage />);
        await screen.findByText('Shelf 0');
        fireEvent.click(
            screen.getByRole('tab', { name: 'store.tab_purchases' })
        );

        const rows = await screen.findAllByRole('listitem');
        expect(rows).toHaveLength(2);
        expect(rows[0].textContent).toContain('New item');
        expect(rows[1].textContent).toContain('Old item');
        expect(screen.queryByText('Someone else')).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'permanent' }));
        await waitFor(() =>
            expect(screen.getAllByRole('listitem')).toHaveLength(1)
        );
    });

    it('聚焦副号：按聚焦账号身份取数', async () => {
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other'
        );

        render(<VrchatStorePage />);

        await waitFor(() =>
            expect(mocks.appVrchatEconomyBalanceGet).toHaveBeenCalledWith(
                { userId: 'usr_other' },
                'usr_other'
            )
        );
        expect(mocks.appVrchatUserProfileSelfGet).toHaveBeenCalledWith(
            'usr_other'
        );
    });
});
