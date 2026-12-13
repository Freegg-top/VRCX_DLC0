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

import { resetMobileInventory } from '../runtime/mobileInventoryController';
import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { InventoryPage } from './InventoryPage';

/**
 * 物品栏页：分类 / 子页签切换、行渲染、归档、空态、失败态（首次失败整页 / 刷新失败保留行）、
 * 宿主不可用、聚合态锁定、本地筛选、拍立得收藏筛选与批量删除。
 */
const mocks = vi.hoisted(() => ({
    appVrchatMediaFilesGet: vi.fn(),
    appVrchatMediaFileDelete: vi.fn(),
    appVrchatMediaInventoryItemsGet: vi.fn(),
    appVrchatMediaInventoryItemUpdate: vi.fn(),
    appVrchatMediaInventoryBundleConsume: vi.fn(),
    appVrchatMediaProfileDecorationEquip: vi.fn(),
    appVrchatMediaProfileDecorationUnequip: vi.fn(),
    appVrchatMediaInventoryTemplateGet: vi.fn(),
    appVrchatMediaUserInventoryItemGet: vi.fn(),
    appVrchatMediaPrintsGet: vi.fn(),
    appVrchatMediaPrintGet: vi.fn(),
    appVrchatMediaPrintDelete: vi.fn(),
    appVrchatPrintsFavoritesList: vi.fn(),
    appVrchatPrintsFavoriteSet: vi.fn(),
    appVrchatPrintsFavoritesSet: vi.fn(),
    appConfigListValues: vi.fn(),
    appCurrentUserRefresh: vi.fn()
}));

vi.mock('../bindings', () => ({
    commands: {
        appVrchatMediaFilesGet: (...args: unknown[]) =>
            mocks.appVrchatMediaFilesGet(...args),
        appVrchatMediaFileDelete: (...args: unknown[]) =>
            mocks.appVrchatMediaFileDelete(...args),
        appVrchatMediaInventoryItemsGet: (...args: unknown[]) =>
            mocks.appVrchatMediaInventoryItemsGet(...args),
        appVrchatMediaInventoryItemUpdate: (...args: unknown[]) =>
            mocks.appVrchatMediaInventoryItemUpdate(...args),
        appVrchatMediaInventoryBundleConsume: (...args: unknown[]) =>
            mocks.appVrchatMediaInventoryBundleConsume(...args),
        appVrchatMediaProfileDecorationEquip: (...args: unknown[]) =>
            mocks.appVrchatMediaProfileDecorationEquip(...args),
        appVrchatMediaProfileDecorationUnequip: (...args: unknown[]) =>
            mocks.appVrchatMediaProfileDecorationUnequip(...args),
        appVrchatMediaInventoryTemplateGet: (...args: unknown[]) =>
            mocks.appVrchatMediaInventoryTemplateGet(...args),
        appVrchatMediaUserInventoryItemGet: (...args: unknown[]) =>
            mocks.appVrchatMediaUserInventoryItemGet(...args),
        appVrchatMediaPrintsGet: (...args: unknown[]) =>
            mocks.appVrchatMediaPrintsGet(...args),
        appVrchatMediaPrintGet: (...args: unknown[]) =>
            mocks.appVrchatMediaPrintGet(...args),
        appVrchatMediaPrintDelete: (...args: unknown[]) =>
            mocks.appVrchatMediaPrintDelete(...args),
        appVrchatPrintsFavoritesList: (...args: unknown[]) =>
            mocks.appVrchatPrintsFavoritesList(...args),
        appVrchatPrintsFavoriteSet: (...args: unknown[]) =>
            mocks.appVrchatPrintsFavoriteSet(...args),
        appVrchatPrintsFavoritesSet: (...args: unknown[]) =>
            mocks.appVrchatPrintsFavoritesSet(...args),
        appConfigListValues: (...args: unknown[]) =>
            mocks.appConfigListValues(...args),
        appCurrentUserRefresh: (...args: unknown[]) =>
            mocks.appCurrentUserRefresh(...args)
    }
}));

vi.mock('@/services/runtime-event-bridge/subscription', () => ({
    subscribeRuntimeEvent: vi.fn(() => Promise.resolve(() => undefined))
}));

vi.mock('../components/accounts/MobileAccountBoundLockedState', () => ({
    MobileAccountBoundLockedState: ({ reason }: { reason: string }) => (
        <div>locked:{reason}</div>
    )
}));

function ok(data: unknown) {
    return { status: 200, data: JSON.stringify(data) };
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

function inventoryItem(overrides: Record<string, unknown> = {}) {
    return {
        id: 'inv_1',
        name: 'Item One',
        itemType: 'prop',
        ...overrides
    };
}

function printRow(overrides: Record<string, unknown> = {}) {
    return {
        id: 'prt_1',
        note: 'Sunset',
        timestamp: '2026-12-01T00:00:00.000Z',
        files: { image: 'https://api.test/file/file_a/1/file' },
        ...overrides
    };
}

describe('InventoryPage', () => {
    beforeEach(() => {
        for (const mock of Object.values(mocks)) {
            mock.mockReset();
        }
        mocks.appConfigListValues.mockResolvedValue([]);
        mocks.appVrchatMediaFilesGet.mockResolvedValue(ok([]));
        mocks.appVrchatMediaInventoryItemsGet.mockResolvedValue(
            ok({ data: [], totalCount: 0 })
        );
        mocks.appVrchatMediaPrintsGet.mockResolvedValue(ok([]));
        mocks.appVrchatPrintsFavoritesList.mockResolvedValue({
            favoriteIds: [],
            maxFavorites: 55,
            warning: null
        });
        mocks.appVrchatPrintsFavoriteSet.mockResolvedValue({
            favoriteIds: [],
            maxFavorites: 55,
            warning: null
        });
        mocks.appVrchatMediaInventoryItemUpdate.mockResolvedValue(ok({}));
        mocks.appVrchatMediaPrintDelete.mockResolvedValue(ok({}));
        window.__TAURI_INTERNALS__ = {};
        resetMobileInventory();
        useRuntimeStore.setState((state) => ({
            auth: {
                ...state.auth,
                currentUserId: 'usr_self',
                currentUserEndpoint: 'https://api.test'
            }
        }));
        hydrateScope([scopeAccount('usr_self', true)]);
    });

    afterEach(() => {
        cleanup();
    });

    it('默认落在「表情 → 自定义」，拉的是文件列表', async () => {
        render(<InventoryPage />);

        await waitFor(() =>
            expect(mocks.appVrchatMediaFilesGet).toHaveBeenCalledWith({
                params: { n: 100, tag: 'emoji' }
            })
        );
        expect(await screen.findByText('inventory.empty_title')).toBeTruthy();
    });

    it('切到「物品」渲染物品行，并能从行操作面板归档', async () => {
        mocks.appVrchatMediaInventoryItemsGet.mockResolvedValue(
            ok({ data: [inventoryItem()], totalCount: 1 })
        );

        render(<InventoryPage />);
        fireEvent.click(
            screen.getByRole('tab', { name: 'inventory.category_items' })
        );

        expect(await screen.findByText('Item One')).toBeTruthy();

        fireEvent.click(
            screen.getByRole('button', { name: 'inventory.action_more' })
        );
        fireEvent.click(
            screen.getByRole('button', { name: 'inventory.action_archive' })
        );

        await waitFor(() =>
            expect(
                mocks.appVrchatMediaInventoryItemUpdate
            ).toHaveBeenCalledWith({
                inventoryId: 'inv_1',
                params: { isArchived: true }
            })
        );
    });

    it('「显示 VRC 表情」关闭时不画限定子页签', async () => {
        render(<InventoryPage />);

        await screen.findByText('inventory.empty_title');
        expect(
            screen.queryByRole('tab', { name: 'inventory.tab_exclusive' })
        ).toBeNull();
        expect(
            screen.getByRole('tab', { name: 'inventory.tab_custom' })
        ).toBeTruthy();
    });

    it('首次加载失败：整页失败态 + 重试', async () => {
        mocks.appVrchatMediaFilesGet.mockRejectedValue(new Error('boom'));

        render(<InventoryPage />);

        expect(await screen.findByText('inventory.error')).toBeTruthy();
        // 原始错误串默认不直接显示。
        expect(screen.queryByText('boom')).toBeNull();

        mocks.appVrchatMediaFilesGet.mockResolvedValue(
            ok([{ id: 'file_a', displayName: 'Emoji A' }])
        );
        fireEvent.click(screen.getByRole('button', { name: 'common.retry' }));
        expect(await screen.findByText('file_a')).toBeTruthy();
    });

    it('刷新失败：保留已加载的行，只在顶部给一行失败提示', async () => {
        mocks.appVrchatMediaInventoryItemsGet.mockResolvedValue(
            ok({ data: [inventoryItem()], totalCount: 1 })
        );

        render(<InventoryPage />);
        fireEvent.click(
            screen.getByRole('tab', { name: 'inventory.category_items' })
        );
        expect(await screen.findByText('Item One')).toBeTruthy();

        mocks.appVrchatMediaInventoryItemsGet.mockRejectedValue(
            new Error('boom')
        );
        fireEvent.click(
            screen.getByRole('button', { name: 'inventory.refresh' })
        );

        expect(await screen.findByText('inventory.error')).toBeTruthy();
        expect(screen.getByText('Item One')).toBeTruthy();
    });

    it('宿主不可用：显示未连接宿主，不发命令', async () => {
        delete window.__TAURI_INTERNALS__;

        render(<InventoryPage />);

        expect(
            await screen.findByText('inventory.host_unavailable')
        ).toBeTruthy();
        expect(mocks.appVrchatMediaFilesGet).not.toHaveBeenCalled();
    });

    it('聚合态：整页锁定，不发命令', async () => {
        hydrateScope([
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);

        render(<InventoryPage />);

        expect(screen.getByText('locked:aggregate')).toBeTruthy();
        expect(mocks.appVrchatMediaFilesGet).not.toHaveBeenCalled();
    });

    it('本地筛选：只过滤已加载的行', async () => {
        mocks.appVrchatMediaInventoryItemsGet.mockResolvedValue(
            ok({
                data: [
                    inventoryItem({ id: 'inv_1', name: 'Golden Frame' }),
                    inventoryItem({ id: 'inv_2', name: 'Silver Prop' })
                ],
                totalCount: 2
            })
        );

        render(<InventoryPage />);
        fireEvent.click(
            screen.getByRole('tab', { name: 'inventory.category_items' })
        );
        expect(await screen.findByText('Golden Frame')).toBeTruthy();

        fireEvent.change(
            screen.getByLabelText('inventory.search_placeholder'),
            { target: { value: 'silver' } }
        );

        await waitFor(() =>
            expect(screen.queryByText('Golden Frame')).toBeNull()
        );
        expect(screen.getByText('Silver Prop')).toBeTruthy();
    });

    it('拍立得：收藏筛选只留已收藏的，批量删除跳过已收藏', async () => {
        mocks.appVrchatMediaPrintsGet.mockResolvedValue(
            ok([printRow(), printRow({ id: 'prt_2', note: 'Night' })])
        );
        mocks.appVrchatPrintsFavoritesList.mockResolvedValue({
            favoriteIds: ['prt_1'],
            maxFavorites: 55,
            warning: null
        });

        render(<InventoryPage />);
        fireEvent.click(
            screen.getByRole('tab', { name: 'inventory.category_prints' })
        );

        expect(await screen.findByText('Sunset')).toBeTruthy();
        expect(
            await screen.findByText('inventory.badge_favorite')
        ).toBeTruthy();

        // 收藏筛选：只剩已收藏的那一张。
        fireEvent.click(
            screen.getByRole('tab', { name: 'inventory.tab_prints_favorites' })
        );
        await waitFor(() => expect(screen.queryByText('Night')).toBeNull());
        expect(screen.getByText('Sunset')).toBeTruthy();

        // 回到「全部」→ 选择模式 → 批量删除（已收藏的那张被跳过）。
        fireEvent.click(
            screen.getByRole('tab', { name: 'inventory.tab_prints_all' })
        );
        fireEvent.click(
            screen.getByRole('button', { name: 'inventory.select' })
        );
        fireEvent.click(screen.getByText('Sunset'));
        fireEvent.click(screen.getByText('Night'));
        fireEvent.click(
            screen.getByRole('button', { name: 'inventory.selection_delete' })
        );
        expect(
            screen.getByText('inventory.confirm_delete_bulk_locked')
        ).toBeTruthy();
        fireEvent.click(
            screen.getByRole('button', { name: 'inventory.confirm_delete' })
        );

        await waitFor(() =>
            expect(mocks.appVrchatMediaPrintDelete).toHaveBeenCalledTimes(1)
        );
        expect(mocks.appVrchatMediaPrintDelete).toHaveBeenCalledWith({
            printId: 'prt_2'
        });
    });
});
