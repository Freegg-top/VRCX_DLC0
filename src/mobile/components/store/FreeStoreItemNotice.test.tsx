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

import {
    resetMobileFreeStoreNotice,
    runMobileFreeStoreCheck
} from '../../runtime/mobileFreeStoreController';
import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../../state/mobileAccountScopeStore';
import { useMobileFreeStoreStore } from '../../state/mobileFreeStoreStore';
import { FreeStoreItemNotice } from './FreeStoreItemNotice';

/**
 * 免费物品提示宿主：挂载即开始计时、对话框可见性（聚合态 / 视角账号）、
 * 领取、关闭 + 「不再显示」。
 */
const mocks = vi.hoisted(() => ({
    appVrchatEconomyFreeStoreListingsCheck: vi.fn(),
    appVrchatEconomyPurchaseListingPost: vi.fn(),
    appVrchatEconomyFreeStoreListingFailuresAdd: vi.fn(),
    appVrchatEconomyPurchasesGet: vi.fn(),
    appConfigListValues: vi.fn(),
    appConfigSetValues: vi.fn()
}));

vi.mock('../../bindings', () => ({
    commands: {
        appVrchatEconomyFreeStoreListingsCheck: (...args: unknown[]) =>
            mocks.appVrchatEconomyFreeStoreListingsCheck(...args),
        appVrchatEconomyPurchaseListingPost: (...args: unknown[]) =>
            mocks.appVrchatEconomyPurchaseListingPost(...args),
        appVrchatEconomyFreeStoreListingFailuresAdd: (...args: unknown[]) =>
            mocks.appVrchatEconomyFreeStoreListingFailuresAdd(...args),
        appVrchatEconomyPurchasesGet: (...args: unknown[]) =>
            mocks.appVrchatEconomyPurchasesGet(...args),
        appConfigListValues: (...args: unknown[]) =>
            mocks.appConfigListValues(...args),
        appConfigSetValues: (...args: unknown[]) =>
            mocks.appConfigSetValues(...args)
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

function checkResult(ids: string[], ownerUserId = 'usr_self') {
    return {
        ownerUserId,
        vrcPlus: true,
        listings: ids.map((id) => ({ id, displayName: `Free ${id}` }))
    };
}

describe('FreeStoreItemNotice', () => {
    beforeEach(() => {
        for (const mock of Object.values(mocks)) {
            mock.mockReset();
        }
        window.__TAURI_INTERNALS__ = {};
        resetMobileFreeStoreNotice();
        useRuntimeStore.setState((state) => ({
            auth: {
                ...state.auth,
                currentUserId: 'usr_self',
                currentUserSnapshot: { id: 'usr_self' }
            }
        }));
        hydrateScope([scopeAccount('usr_self', true)]);
        mocks.appConfigListValues.mockResolvedValue([]);
        mocks.appConfigSetValues.mockResolvedValue(null);
        mocks.appVrchatEconomyFreeStoreListingsCheck.mockResolvedValue(
            checkResult([])
        );
        mocks.appVrchatEconomyPurchaseListingPost.mockResolvedValue(ok({}));
        mocks.appVrchatEconomyFreeStoreListingFailuresAdd.mockResolvedValue(1);
    });

    afterEach(() => {
        cleanup();
    });

    it('挂载即启动提示（读开关）；没有物品时不渲染任何东西', async () => {
        const { container } = render(<FreeStoreItemNotice />);

        await waitFor(() =>
            expect(mocks.appConfigListValues).toHaveBeenCalledTimes(1)
        );
        expect(container.textContent).toBe('');
    });

    it('检查到物品：展示列表 + 关闭 / 全部领取', async () => {
        mocks.appVrchatEconomyFreeStoreListingsCheck.mockResolvedValue(
            checkResult(['lst_a', 'lst_b'])
        );
        render(<FreeStoreItemNotice />);
        await runMobileFreeStoreCheck();

        expect(await screen.findByText('freestore.header')).toBeTruthy();
        expect(screen.getByText('Free lst_a')).toBeTruthy();
        expect(screen.getByText('Free lst_b')).toBeTruthy();
        expect(
            screen.getByRole('button', { name: 'freestore.claim' })
        ).toBeTruthy();
        expect(
            screen.getByRole('button', { name: 'freestore.close' })
        ).toBeTruthy();
    });

    it('聚合态：整窗不显示（原始状态保留）', async () => {
        mocks.appVrchatEconomyFreeStoreListingsCheck.mockResolvedValue(
            checkResult(['lst_a'])
        );
        render(<FreeStoreItemNotice />);
        await runMobileFreeStoreCheck();
        expect(await screen.findByText('freestore.header')).toBeTruthy();

        hydrateScope([
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);

        await waitFor(() =>
            expect(screen.queryByText('freestore.header')).toBeNull()
        );
        // 状态保留：回到单账号视角后重新可见。
        hydrateScope([scopeAccount('usr_self', true)]);
        expect(await screen.findByText('freestore.header')).toBeTruthy();
    });

    it('视角账号不是检查时的账号：不显示', async () => {
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other'
        );
        mocks.appVrchatEconomyFreeStoreListingsCheck.mockResolvedValue(
            checkResult(['lst_a'], 'usr_self')
        );
        render(<FreeStoreItemNotice />);
        await runMobileFreeStoreCheck();

        await waitFor(() =>
            expect(useMobileFreeStoreStore.getState().dialog.visible).toBe(true)
        );
        expect(screen.queryByText('freestore.header')).toBeNull();
    });

    it('全部领取：逐条提交 → 关闭对话框 → 结果提示', async () => {
        mocks.appVrchatEconomyFreeStoreListingsCheck.mockResolvedValue(
            checkResult(['lst_a'])
        );
        render(<FreeStoreItemNotice />);
        await runMobileFreeStoreCheck();

        fireEvent.click(
            await screen.findByRole('button', { name: 'freestore.claim' })
        );

        await waitFor(() =>
            expect(
                mocks.appVrchatEconomyPurchaseListingPost
            ).toHaveBeenCalledWith(
                { listingId: 'lst_a', totalPrice: 0, quantity: 1 },
                null
            )
        );
        await waitFor(() =>
            expect(screen.queryByText('freestore.header')).toBeNull()
        );
        expect(await screen.findByText('freestore.claim_success')).toBeTruthy();
    });

    it('关闭 + 「不再显示」：写配置关掉整个功能', async () => {
        mocks.appVrchatEconomyFreeStoreListingsCheck.mockResolvedValue(
            checkResult(['lst_a'])
        );
        render(<FreeStoreItemNotice />);
        await runMobileFreeStoreCheck();

        fireEvent.click(
            await screen.findByRole('checkbox', {
                name: 'freestore.dont_show_again'
            })
        );
        fireEvent.click(
            screen.getByRole('button', { name: 'freestore.close' })
        );

        await waitFor(() =>
            expect(mocks.appConfigSetValues).toHaveBeenCalledWith([
                {
                    key: 'config:vrcx_freestoreitemnotifications',
                    value: 'false'
                }
            ])
        );
        await waitFor(() =>
            expect(screen.queryByText('freestore.header')).toBeNull()
        );
    });
});
