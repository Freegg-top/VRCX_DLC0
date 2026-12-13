// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';

import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { useMobileFreeStoreStore } from '../state/mobileFreeStoreStore';
import {
    claimMobileFreeStoreListings,
    closeMobileFreeStoreNotice,
    loadMobileFreeStoreNoticeEnabled,
    resetMobileFreeStoreNotice,
    runMobileFreeStoreCheck,
    setMobileFreeStoreDontShowAgain,
    setMobileFreeStoreNoticeEnabled,
    startMobileFreeStoreNotice
} from './mobileFreeStoreController';

/**
 * 免费物品提示控制器：触发节奏（60 秒首次 / 3 小时一次）、开关读写与翻转、
 * 检查结果的合并口径、领取（逐条 + 失败列表 + 身份复核）、会话账号变化时清空。
 */
const mocks = vi.hoisted(() => ({
    appVrchatEconomyFreeStoreListingsCheck: vi.fn(),
    appVrchatEconomyPurchaseListingPost: vi.fn(),
    appVrchatEconomyFreeStoreListingFailuresAdd: vi.fn(),
    appVrchatEconomyPurchasesGet: vi.fn(),
    appConfigListValues: vi.fn(),
    appConfigSetValues: vi.fn()
}));

vi.mock('../bindings', () => ({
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

const CONFIG_DB_KEY = 'config:vrcx_freestoreitemnotifications';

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

describe('mobileFreeStoreController', () => {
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
        vi.useRealTimers();
    });

    it('读取开关：按桌面键名归一，缺省 true', async () => {
        mocks.appConfigListValues.mockResolvedValue([
            { key: CONFIG_DB_KEY, value: 'false' }
        ]);

        await loadMobileFreeStoreNoticeEnabled();

        expect(useMobileFreeStoreStore.getState().enabled).toBe(false);
        expect(useMobileFreeStoreStore.getState().hydrated).toBe(true);

        resetMobileFreeStoreNotice();
        mocks.appConfigListValues.mockResolvedValue([]);
        await loadMobileFreeStoreNoticeEnabled();
        expect(useMobileFreeStoreStore.getState().enabled).toBe(true);
    });

    it('写开关：落 config:vrcx_freestoreitemnotifications', async () => {
        await loadMobileFreeStoreNoticeEnabled();

        await setMobileFreeStoreNoticeEnabled(false);

        expect(mocks.appConfigSetValues).toHaveBeenCalledWith([
            { key: CONFIG_DB_KEY, value: 'false' }
        ]);
        expect(useMobileFreeStoreStore.getState().enabled).toBe(false);
    });

    it('开关关 / 未登录 / 聚合态：一律不调用检查命令', async () => {
        await loadMobileFreeStoreNoticeEnabled();
        await setMobileFreeStoreNoticeEnabled(false);
        await runMobileFreeStoreCheck();
        expect(
            mocks.appVrchatEconomyFreeStoreListingsCheck
        ).not.toHaveBeenCalled();

        // 开回来会立即检查一次（翻转口径），这次调用之后才开始验证「不发命令」。
        await setMobileFreeStoreNoticeEnabled(true);
        await vi.waitFor(() =>
            expect(
                mocks.appVrchatEconomyFreeStoreListingsCheck
            ).toHaveBeenCalledTimes(1)
        );
        mocks.appVrchatEconomyFreeStoreListingsCheck.mockClear();

        useRuntimeStore.setState((state) => ({
            auth: {
                ...state.auth,
                currentUserId: null,
                currentUserSnapshot: null
            }
        }));
        await runMobileFreeStoreCheck();
        expect(
            mocks.appVrchatEconomyFreeStoreListingsCheck
        ).not.toHaveBeenCalled();

        useRuntimeStore.setState((state) => ({
            auth: {
                ...state.auth,
                currentUserId: 'usr_self',
                currentUserSnapshot: { id: 'usr_self' }
            }
        }));
        hydrateScope([
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);
        await runMobileFreeStoreCheck();
        expect(
            mocks.appVrchatEconomyFreeStoreListingsCheck
        ).not.toHaveBeenCalled();
    });

    it('登录后 60 秒首次检查，之后每 3 小时一次', async () => {
        vi.useFakeTimers();
        const stop = startMobileFreeStoreNotice();

        await vi.advanceTimersByTimeAsync(59_999);
        expect(
            mocks.appVrchatEconomyFreeStoreListingsCheck
        ).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(1);
        expect(
            mocks.appVrchatEconomyFreeStoreListingsCheck
        ).toHaveBeenCalledTimes(1);
        expect(
            mocks.appVrchatEconomyFreeStoreListingsCheck
        ).toHaveBeenCalledWith(null);

        await vi.advanceTimersByTimeAsync(3 * 60 * 60 * 1000);
        expect(
            mocks.appVrchatEconomyFreeStoreListingsCheck
        ).toHaveBeenCalledTimes(2);

        stop();
        await vi.advanceTimersByTimeAsync(3 * 60 * 60 * 1000);
        expect(
            mocks.appVrchatEconomyFreeStoreListingsCheck
        ).toHaveBeenCalledTimes(2);
    });

    it('视角切到没查过的账号：立刻补查；聚合态与查过的账号不重复查', async () => {
        vi.useFakeTimers();
        const stop = startMobileFreeStoreNotice();
        await vi.advanceTimersByTimeAsync(60_000);
        expect(
            mocks.appVrchatEconomyFreeStoreListingsCheck
        ).toHaveBeenCalledTimes(1);
        mocks.appVrchatEconomyFreeStoreListingsCheck.mockClear();

        // 聚合态：不查。
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            ''
        );
        await vi.advanceTimersByTimeAsync(0);
        expect(
            mocks.appVrchatEconomyFreeStoreListingsCheck
        ).not.toHaveBeenCalled();

        // 聚焦另一个账号：立刻补查一次（否则要等 3 小时）。
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other'
        );
        await vi.advanceTimersByTimeAsync(0);
        expect(
            mocks.appVrchatEconomyFreeStoreListingsCheck
        ).toHaveBeenCalledTimes(1);
        expect(
            mocks.appVrchatEconomyFreeStoreListingsCheck
        ).toHaveBeenCalledWith('usr_other');

        // 回到聚合态再聚焦同一个账号：已经查过，不重复查。
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            ''
        );
        await vi.advanceTimersByTimeAsync(0);
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other'
        );
        await vi.advanceTimersByTimeAsync(0);
        expect(
            mocks.appVrchatEconomyFreeStoreListingsCheck
        ).toHaveBeenCalledTimes(1);

        stop();
    });

    it('开关由 false 变 true：立即检查一次', async () => {
        mocks.appConfigListValues.mockResolvedValue([
            { key: CONFIG_DB_KEY, value: 'false' }
        ]);
        await loadMobileFreeStoreNoticeEnabled();
        expect(
            mocks.appVrchatEconomyFreeStoreListingsCheck
        ).not.toHaveBeenCalled();

        await setMobileFreeStoreNoticeEnabled(true);

        expect(
            mocks.appVrchatEconomyFreeStoreListingsCheck
        ).toHaveBeenCalledTimes(1);
    });

    it('检查到物品：打开对话框；同账号再次检查 → append；换账号 → 替换', async () => {
        mocks.appVrchatEconomyFreeStoreListingsCheck.mockResolvedValue(
            checkResult(['lst_a'])
        );
        await runMobileFreeStoreCheck();

        let dialog = useMobileFreeStoreStore.getState().dialog;
        expect(dialog.visible).toBe(true);
        expect(dialog.ownerUserId).toBe('usr_self');
        expect(dialog.actingUserId).toBeNull();
        expect(dialog.listings.map((item) => item.id)).toEqual(['lst_a']);

        mocks.appVrchatEconomyFreeStoreListingsCheck.mockResolvedValue(
            checkResult(['lst_a', 'lst_b'])
        );
        await runMobileFreeStoreCheck();
        dialog = useMobileFreeStoreStore.getState().dialog;
        expect(dialog.listings.map((item) => item.id)).toEqual([
            'lst_a',
            'lst_b'
        ]);

        mocks.appVrchatEconomyFreeStoreListingsCheck.mockResolvedValue(
            checkResult(['lst_c'], 'usr_other')
        );
        await runMobileFreeStoreCheck();
        dialog = useMobileFreeStoreStore.getState().dialog;
        expect(dialog.ownerUserId).toBe('usr_other');
        expect(dialog.listings.map((item) => item.id)).toEqual(['lst_c']);
    });

    it('没有新物品 / 检查命令 reject：静默（对话框不动）', async () => {
        await runMobileFreeStoreCheck();
        expect(useMobileFreeStoreStore.getState().dialog.visible).toBe(false);

        mocks.appVrchatEconomyFreeStoreListingsCheck.mockRejectedValue(
            new Error('boom')
        );
        await runMobileFreeStoreCheck();

        expect(useMobileFreeStoreStore.getState().dialog.visible).toBe(false);
    });

    it('聚焦副号：按聚焦账号身份检查', async () => {
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other'
        );
        mocks.appVrchatEconomyFreeStoreListingsCheck.mockResolvedValue(
            checkResult(['lst_a'], 'usr_other')
        );

        await runMobileFreeStoreCheck();

        expect(
            mocks.appVrchatEconomyFreeStoreListingsCheck
        ).toHaveBeenCalledWith('usr_other');
        expect(useMobileFreeStoreStore.getState().dialog.actingUserId).toBe(
            'usr_other'
        );
    });

    it('领取：逐条 totalPrice 0 / quantity 1，失败 id 写失败列表，成功提示带条数，结束后关闭', async () => {
        mocks.appVrchatEconomyFreeStoreListingsCheck.mockResolvedValue(
            checkResult(['lst_a', 'lst_b'])
        );
        await runMobileFreeStoreCheck();
        mocks.appVrchatEconomyPurchaseListingPost
            .mockResolvedValueOnce(ok({}))
            .mockRejectedValueOnce(new Error('nope'));

        await claimMobileFreeStoreListings();

        expect(
            mocks.appVrchatEconomyPurchaseListingPost.mock.calls.map(
                (call) => call[0]
            )
        ).toEqual([
            { listingId: 'lst_a', totalPrice: 0, quantity: 1 },
            { listingId: 'lst_b', totalPrice: 0, quantity: 1 }
        ]);
        expect(
            mocks.appVrchatEconomyFreeStoreListingFailuresAdd
        ).toHaveBeenCalledWith({ listingIds: ['lst_b'] }, null);

        const state = useMobileFreeStoreStore.getState();
        expect(state.dialog.visible).toBe(false);
        expect(state.isClaiming).toBe(false);
        expect(state.feedback).toMatchObject({
            tone: 'success',
            messageKey: 'freestore.claim_success',
            count: 1
        });
    });

    it('领取全部成功：失败列表命令不发（空数组不写配置）', async () => {
        mocks.appVrchatEconomyFreeStoreListingsCheck.mockResolvedValue(
            checkResult(['lst_a'])
        );
        await runMobileFreeStoreCheck();

        await claimMobileFreeStoreListings();

        expect(
            mocks.appVrchatEconomyFreeStoreListingFailuresAdd
        ).not.toHaveBeenCalled();
    });

    it('领取前身份复核：聚焦变了 → 关掉对话框，一条命令都不发', async () => {
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other'
        );
        mocks.appVrchatEconomyFreeStoreListingsCheck.mockResolvedValue(
            checkResult(['lst_a'], 'usr_other')
        );
        await runMobileFreeStoreCheck();

        // 检查之后聚焦切回活跃账号：固化下来的 acting 不能再拿去发命令。
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_self'
        );
        await claimMobileFreeStoreListings();

        expect(
            mocks.appVrchatEconomyPurchaseListingPost
        ).not.toHaveBeenCalled();
        expect(useMobileFreeStoreStore.getState().dialog.visible).toBe(false);
    });

    it('关闭 + 「不再显示」= 关闭整个功能', async () => {
        mocks.appVrchatEconomyFreeStoreListingsCheck.mockResolvedValue(
            checkResult(['lst_a'])
        );
        await runMobileFreeStoreCheck();
        setMobileFreeStoreDontShowAgain(true);

        closeMobileFreeStoreNotice();

        expect(useMobileFreeStoreStore.getState().dialog.visible).toBe(false);
        expect(useMobileFreeStoreStore.getState().enabled).toBe(false);
        expect(mocks.appConfigSetValues).toHaveBeenCalledWith([
            { key: CONFIG_DB_KEY, value: 'false' }
        ]);
        expect(useMobileFreeStoreStore.getState().dontShowAgain).toBe(false);
    });

    it('开关关：隐藏已打开的对话框', async () => {
        mocks.appVrchatEconomyFreeStoreListingsCheck.mockResolvedValue(
            checkResult(['lst_a'])
        );
        await runMobileFreeStoreCheck();
        expect(useMobileFreeStoreStore.getState().dialog.visible).toBe(true);

        await setMobileFreeStoreNoticeEnabled(false);

        expect(useMobileFreeStoreStore.getState().dialog.visible).toBe(false);
    });

    it('会话账号变了：清空对话框并重置计时', async () => {
        vi.useFakeTimers();
        const stop = startMobileFreeStoreNotice();
        await vi.advanceTimersByTimeAsync(60_000);
        expect(
            mocks.appVrchatEconomyFreeStoreListingsCheck
        ).toHaveBeenCalledTimes(1);

        mocks.appVrchatEconomyFreeStoreListingsCheck.mockResolvedValue(
            checkResult(['lst_a'])
        );
        await runMobileFreeStoreCheck();
        expect(useMobileFreeStoreStore.getState().dialog.visible).toBe(true);

        useRuntimeStore.setState((state) => ({
            auth: {
                ...state.auth,
                currentUserId: 'usr_next',
                currentUserSnapshot: { id: 'usr_next' }
            }
        }));

        expect(useMobileFreeStoreStore.getState().dialog.visible).toBe(false);
        // 计时重新从 60 秒开始。
        mocks.appVrchatEconomyFreeStoreListingsCheck.mockClear();
        await vi.advanceTimersByTimeAsync(59_999);
        expect(
            mocks.appVrchatEconomyFreeStoreListingsCheck
        ).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        expect(
            mocks.appVrchatEconomyFreeStoreListingsCheck
        ).toHaveBeenCalledTimes(1);
        stop();
    });
});
