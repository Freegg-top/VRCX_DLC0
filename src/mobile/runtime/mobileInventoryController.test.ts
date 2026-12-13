// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';

import type { MobileInventoryCategory } from '../components/inventory/inventoryModel';
import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { useMobileInventoryStore } from '../state/mobileInventoryStore';
import {
    archiveMobileInventoryItem,
    consumeMobileInventoryBundle,
    deleteMobileInventoryFile,
    deleteMobilePrint,
    deleteMobilePrintsBulk,
    loadMobileInventoryActive,
    loadMobileInventoryScope,
    loadMobileInventoryVisibility,
    loadMobilePrintFavorites,
    openMobileInventoryDetail,
    resetMobileInventory,
    setMobileInventoryCategory,
    setMobileInventorySubTab,
    setMobilePrintFavorite,
    setMobilePrintFavoritesBulk,
    setMobileProfileDecorationEquipped,
    showMoreMobileInventory
} from './mobileInventoryController';

/**
 * 物品栏控制器：取数口径（分类 / 子页签参数、聚焦账号、聚合态锁定、宿主不可用）、
 * 失败保留已加载行、迟到结果丢弃、服务端翻页、归档 / 拆礼包 / 装备 / 删除 / 收藏。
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

/** 把页面的当前分类 / 子页签摆到指定位置（动作成功后会重取「当前作用域」）。 */
function activate(category: MobileInventoryCategory, tab: string) {
    const store = useMobileInventoryStore.getState();
    store.setActiveCategory(category);
    store.setActiveSubTab(category, tab);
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
        note: 'Hello',
        timestamp: '2026-12-01T00:00:00.000Z',
        files: { image: 'https://api.test/file/file_a/1/file' },
        ...overrides
    };
}

describe('mobileInventoryController', () => {
    beforeEach(() => {
        for (const mock of Object.values(mocks)) {
            mock.mockReset();
        }
        mocks.appConfigListValues.mockResolvedValue([]);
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
        mocks.appCurrentUserRefresh.mockResolvedValue({ applied: true });
        window.__TAURI_INTERNALS__ = {};
        resetMobileInventory();
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_self' }
        }));
        hydrateScope([scopeAccount('usr_self', true)]);
    });

    it('库存页签：按桌面口径拼 types / notFlags / archived，并落地行', async () => {
        mocks.appVrchatMediaInventoryItemsGet.mockResolvedValue(
            ok({ data: [inventoryItem()], totalCount: 1 })
        );

        await loadMobileInventoryScope('items', 'all');

        expect(mocks.appVrchatMediaInventoryItemsGet).toHaveBeenCalledWith({
            params: {
                n: 100,
                offset: 0,
                order: 'newest',
                types: 'bundle,prop',
                notFlags: 'ugc',
                archived: false
            }
        });
        const scope = useMobileInventoryStore.getState().scopes['items:all'];
        expect(scope.rows).toHaveLength(1);
        expect(scope.loaded).toBe(true);
        expect(scope.hasMoreServer).toBe(false);
    });

    it('单账号：不带 actingUserId 字段（主会话原路径）', async () => {
        mocks.appVrchatMediaInventoryItemsGet.mockResolvedValue(
            ok({ data: [], totalCount: 0 })
        );

        await loadMobileInventoryScope('items', 'all');

        const input = mocks.appVrchatMediaInventoryItemsGet.mock.calls[0][0];
        expect('actingUserId' in input).toBe(false);
        expect(useMobileInventoryStore.getState().ownerUserId).toBe('usr_self');
    });

    it('聚焦副号：命令带 actingUserId，拍立得路径上的 userId 也是聚焦账号', async () => {
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other'
        );
        mocks.appVrchatMediaInventoryItemsGet.mockResolvedValue(
            ok({ data: [], totalCount: 0 })
        );
        mocks.appVrchatMediaPrintsGet.mockResolvedValue(ok([]));

        await loadMobileInventoryScope('items', 'all');
        await loadMobileInventoryScope('prints', 'all');

        expect(mocks.appVrchatMediaInventoryItemsGet).toHaveBeenCalledWith(
            expect.objectContaining({ actingUserId: 'usr_other' })
        );
        expect(mocks.appVrchatMediaPrintsGet).toHaveBeenCalledWith(
            expect.objectContaining({ userId: 'usr_other' })
        );
    });

    it('聚合态：不发任何命令', async () => {
        hydrateScope([
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);

        await loadMobileInventoryScope('items', 'all');
        await loadMobilePrintFavorites();

        expect(mocks.appVrchatMediaInventoryItemsGet).not.toHaveBeenCalled();
        expect(mocks.appVrchatPrintsFavoritesList).not.toHaveBeenCalled();
        expect(useMobileInventoryStore.getState().ownerUserId).toBe('');
    });

    it('宿主不可用：落到 host-unavailable，不发命令', async () => {
        delete window.__TAURI_INTERNALS__;

        await loadMobileInventoryScope('items', 'all');

        expect(mocks.appVrchatMediaInventoryItemsGet).not.toHaveBeenCalled();
        expect(useMobileInventoryStore.getState().hostUnavailable).toBe(true);
    });

    it('失败：保留已加载的行，只标记错误', async () => {
        mocks.appVrchatMediaInventoryItemsGet.mockResolvedValue(
            ok({ data: [inventoryItem()], totalCount: 1 })
        );
        await loadMobileInventoryScope('items', 'all');

        mocks.appVrchatMediaInventoryItemsGet.mockRejectedValue(
            new Error('boom')
        );
        await loadMobileInventoryScope('items', 'all');

        const scope = useMobileInventoryStore.getState().scopes['items:all'];
        expect(scope.rows).toHaveLength(1);
        expect(scope.error).toBe('boom');
    });

    it('迟到的旧结果被丢弃', async () => {
        let resolveFirst: (value: unknown) => void = () => undefined;
        mocks.appVrchatMediaInventoryItemsGet
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveFirst = resolve;
                    })
            )
            .mockResolvedValueOnce(ok({ data: [], totalCount: 0 }));

        const first = loadMobileInventoryScope('items', 'all');
        const second = loadMobileInventoryScope('items', 'all');
        await second;
        resolveFirst(ok({ data: [inventoryItem()], totalCount: 1 }));
        await first;

        expect(
            useMobileInventoryStore.getState().scopes['items:all'].rows
        ).toHaveLength(0);
    });

    it('加载更多：先多渲染一页，渲染完了再翻服务端下一页', async () => {
        activate('items', 'all');
        const firstPage = Array.from({ length: 100 }, (_, index) =>
            inventoryItem({ id: `inv_${index}` })
        );
        mocks.appVrchatMediaInventoryItemsGet.mockResolvedValueOnce(
            ok({ data: firstPage, totalCount: 150 })
        );

        await loadMobileInventoryScope('items', 'all');
        expect(
            useMobileInventoryStore.getState().scopes['items:all'].hasMoreServer
        ).toBe(true);

        // 客户端分页：还没渲染完就不发命令（30 → 60 → 90 → 120）。
        showMoreMobileInventory();
        showMoreMobileInventory();
        showMoreMobileInventory();
        expect(mocks.appVrchatMediaInventoryItemsGet).toHaveBeenCalledTimes(1);

        // 渲染到头之后翻下一页（offset = 100，追加）。
        mocks.appVrchatMediaInventoryItemsGet.mockResolvedValueOnce(
            ok({ data: [inventoryItem({ id: 'inv_last' })], totalCount: 150 })
        );
        showMoreMobileInventory();

        await vi.waitFor(() =>
            expect(mocks.appVrchatMediaInventoryItemsGet).toHaveBeenCalledTimes(
                2
            )
        );
        expect(
            mocks.appVrchatMediaInventoryItemsGet.mock.calls[1][0].params.offset
        ).toBe(100);
        await vi.waitFor(() =>
            expect(
                useMobileInventoryStore.getState().scopes['items:all'].rows
                    .length
            ).toBe(101)
        );
    });

    it('自定义表情页签：两个 tag 合并去重并倒序', async () => {
        mocks.appVrchatMediaFilesGet
            .mockResolvedValueOnce(ok([{ id: 'file_a', displayName: 'A' }]))
            .mockResolvedValueOnce(
                ok([
                    { id: 'file_a', displayName: 'A' },
                    { id: 'file_b', displayName: 'B' }
                ])
            );

        await loadMobileInventoryScope('emojis', 'custom');

        expect(mocks.appVrchatMediaFilesGet).toHaveBeenCalledTimes(2);
        const rows =
            useMobileInventoryStore.getState().scopes['emojis:custom'].rows;
        expect(rows.map((row) => row.id)).toEqual(['file_b', 'file_a']);
    });

    it('删除自定义表情：从当前作用域移除该行', async () => {
        activate('emojis', 'custom');
        mocks.appVrchatMediaFilesGet.mockResolvedValue(
            ok([{ id: 'file_a', displayName: 'A' }])
        );
        await loadMobileInventoryScope('emojis', 'custom');

        mocks.appVrchatMediaFileDelete.mockResolvedValue(ok({}));
        await deleteMobileInventoryFile('file_a');

        expect(mocks.appVrchatMediaFileDelete).toHaveBeenCalledWith({
            fileId: 'file_a'
        });
        expect(
            useMobileInventoryStore.getState().scopes['emojis:custom'].rows
        ).toHaveLength(0);
        expect(useMobileInventoryStore.getState().feedback).toEqual({
            tone: 'success',
            key: 'inventory.notice_file_deleted'
        });
    });

    it('归档：更新物品 + 成功提示 + 重取当前作用域', async () => {
        activate('items', 'all');
        mocks.appVrchatMediaInventoryItemsGet.mockResolvedValue(
            ok({ data: [inventoryItem()], totalCount: 1 })
        );
        await loadMobileInventoryScope('items', 'all');
        mocks.appVrchatMediaInventoryItemUpdate.mockResolvedValue(ok({}));

        await archiveMobileInventoryItem('inv_1', true);

        expect(mocks.appVrchatMediaInventoryItemUpdate).toHaveBeenCalledWith({
            inventoryId: 'inv_1',
            params: { isArchived: true }
        });
        expect(useMobileInventoryStore.getState().feedback).toEqual({
            tone: 'success',
            key: 'inventory.notice_archived'
        });
        expect(mocks.appVrchatMediaInventoryItemsGet).toHaveBeenCalledTimes(2);
    });

    it('拆礼包：消耗命令 + 成功提示', async () => {
        activate('items', 'all');
        mocks.appVrchatMediaInventoryItemsGet.mockResolvedValue(
            ok({ data: [inventoryItem({ itemType: 'bundle' })], totalCount: 1 })
        );
        await loadMobileInventoryScope('items', 'all');
        mocks.appVrchatMediaInventoryBundleConsume.mockResolvedValue(ok({}));

        await consumeMobileInventoryBundle('inv_1');

        expect(mocks.appVrchatMediaInventoryBundleConsume).toHaveBeenCalledWith(
            { inventoryId: 'inv_1' }
        );
        expect(useMobileInventoryStore.getState().feedback?.key).toBe(
            'inventory.notice_bundle_consumed'
        );
    });

    it('装备资料装饰：holder 匹配才发命令，成功后重取个人资料装饰作用域', async () => {
        const decoration = inventoryItem({
            id: 'inv_frame',
            itemType: 'iconFrame',
            equipSlots: ['iconFrame'],
            flags: ['equippable'],
            holderId: 'usr_self'
        });
        mocks.appVrchatMediaInventoryItemsGet.mockResolvedValue(
            ok({ data: [decoration], totalCount: 1 })
        );
        await loadMobileInventoryScope('cosmetics', 'profile-decorations');
        mocks.appVrchatMediaProfileDecorationEquip.mockResolvedValue(ok({}));

        await setMobileProfileDecorationEquipped(decoration as never);

        expect(mocks.appVrchatMediaProfileDecorationEquip).toHaveBeenCalledWith(
            { inventoryId: 'inv_frame', equipSlot: 'iconFrame' }
        );
        expect(useMobileInventoryStore.getState().feedback?.key).toBe(
            'inventory.notice_equipped'
        );
        expect(mocks.appVrchatMediaInventoryItemsGet).toHaveBeenCalledTimes(2);
    });

    it('装备资料装饰：holder 是别的账号时直接放弃，不发命令', async () => {
        const decoration = inventoryItem({
            id: 'inv_frame',
            itemType: 'iconFrame',
            equipSlots: ['iconFrame'],
            flags: ['equippable'],
            holderId: 'usr_someone_else'
        });

        await setMobileProfileDecorationEquipped(decoration as never);

        expect(
            mocks.appVrchatMediaProfileDecorationEquip
        ).not.toHaveBeenCalled();
    });

    it('装备失败：失败提示带后端原始文案', async () => {
        const decoration = inventoryItem({
            id: 'inv_frame',
            itemType: 'iconFrame',
            equipSlots: ['iconFrame'],
            flags: ['equippable'],
            holderId: 'usr_self'
        });
        mocks.appVrchatMediaProfileDecorationEquip.mockRejectedValue(
            new Error('nope')
        );

        await setMobileProfileDecorationEquipped(decoration as never);

        expect(useMobileInventoryStore.getState().feedback).toEqual({
            tone: 'error',
            key: 'inventory.error_profile_decoration',
            detail: 'nope'
        });
    });

    it('拍立得：按拍摄时间倒序落地', async () => {
        mocks.appVrchatMediaPrintsGet.mockResolvedValue(
            ok([
                printRow({
                    id: 'prt_old',
                    timestamp: '2026-11-01T00:00:00.000Z'
                }),
                printRow({
                    id: 'prt_new',
                    timestamp: '2026-12-01T00:00:00.000Z'
                })
            ])
        );

        await loadMobileInventoryScope('prints', 'all');

        expect(mocks.appVrchatMediaPrintsGet).toHaveBeenCalledWith({
            userId: 'usr_self',
            n: 100
        });
        expect(
            useMobileInventoryStore.getState().prints.rows.map((row) => row.id)
        ).toEqual(['prt_new', 'prt_old']);
    });

    it('拍立得三个筛选子页签共用一份数据，不重复发命令', async () => {
        mocks.appVrchatMediaPrintsGet.mockResolvedValue(ok([printRow()]));
        await loadMobileInventoryScope('prints', 'all');
        setMobileInventoryCategory('prints');
        setMobileInventorySubTab('prints', 'favorites');

        await vi.waitFor(() =>
            expect(mocks.appVrchatMediaPrintsGet).toHaveBeenCalledTimes(1)
        );
        expect(useMobileInventoryStore.getState().activeSubTabs.prints).toBe(
            'favorites'
        );
    });

    it('拍立得收藏：列表按动作身份读，单张收藏写回整份状态', async () => {
        await loadMobilePrintFavorites();
        expect(mocks.appVrchatPrintsFavoritesList).toHaveBeenCalledWith(null);

        mocks.appVrchatPrintsFavoriteSet.mockResolvedValue({
            favoriteIds: ['prt_1'],
            maxFavorites: 55,
            warning: null
        });
        await setMobilePrintFavorite('prt_1', true);

        expect(mocks.appVrchatPrintsFavoriteSet).toHaveBeenCalledWith({
            printId: 'prt_1',
            favorite: true
        });
        expect(useMobileInventoryStore.getState().favoriteIds).toEqual([
            'prt_1'
        ]);
        expect(useMobileInventoryStore.getState().feedback?.key).toBe(
            'inventory.notice_favorited'
        );
    });

    it('拍立得收藏超限：后端没写进去时给上限提示', async () => {
        mocks.appVrchatPrintsFavoriteSet.mockResolvedValue({
            favoriteIds: [],
            maxFavorites: 55,
            warning: {
                kind: 'too_many_favorites',
                favorites: 56,
                max: 55,
                over: 1
            }
        });

        await setMobilePrintFavorite('prt_1', true);

        expect(useMobileInventoryStore.getState().feedback).toEqual({
            tone: 'error',
            key: 'inventory.error_favorite_limit',
            values: { max: 55 }
        });
    });

    it('批量收藏：skipped > 0 时给警告而不是成功提示', async () => {
        mocks.appVrchatPrintsFavoritesSet.mockResolvedValue({
            state: { favoriteIds: ['prt_1'], maxFavorites: 55, warning: null },
            applied: 1,
            skipped: 2
        });

        await setMobilePrintFavoritesBulk(['prt_1', 'prt_2', 'prt_3'], true);

        expect(useMobileInventoryStore.getState().feedback).toEqual({
            tone: 'warning',
            key: 'inventory.notice_favorite_skipped',
            values: { count: 2, max: 55 }
        });
    });

    it('删除拍立得：删完顺手清收藏，并从列表移除', async () => {
        mocks.appVrchatMediaPrintsGet.mockResolvedValue(ok([printRow()]));
        await loadMobileInventoryScope('prints', 'all');
        mocks.appVrchatMediaPrintDelete.mockResolvedValue(ok({}));
        mocks.appVrchatPrintsFavoriteSet.mockResolvedValue({
            favoriteIds: [],
            maxFavorites: 55,
            warning: null
        });

        await deleteMobilePrint('prt_1');

        expect(mocks.appVrchatMediaPrintDelete).toHaveBeenCalledWith({
            printId: 'prt_1'
        });
        expect(mocks.appVrchatPrintsFavoriteSet).toHaveBeenCalledWith({
            printId: 'prt_1',
            favorite: false
        });
        expect(useMobileInventoryStore.getState().prints.rows).toHaveLength(0);
        expect(useMobileInventoryStore.getState().feedback?.key).toBe(
            'inventory.notice_print_deleted'
        );
    });

    it('批量删除：逐张删、失败计数、结束后清空选择', async () => {
        mocks.appVrchatMediaPrintsGet.mockResolvedValue(
            ok([printRow({ id: 'prt_1' }), printRow({ id: 'prt_2' })])
        );
        await loadMobileInventoryScope('prints', 'all');
        useMobileInventoryStore
            .getState()
            .setSelectedPrintIds(['prt_1', 'prt_2']);
        mocks.appVrchatMediaPrintDelete
            .mockResolvedValueOnce(ok({}))
            .mockRejectedValueOnce(new Error('nope'));

        await deleteMobilePrintsBulk(['prt_1', 'prt_2']);

        expect(mocks.appVrchatMediaPrintDelete).toHaveBeenCalledTimes(2);
        expect(useMobileInventoryStore.getState().prints.rows).toHaveLength(1);
        expect(useMobileInventoryStore.getState().feedback).toEqual({
            tone: 'error',
            key: 'inventory.notice_bulk_delete_partial',
            values: { succeeded: 1, failed: 1 },
            detail: 'nope'
        });
        expect(useMobileInventoryStore.getState().selectedPrintIds).toEqual([]);
        expect(useMobileInventoryStore.getState().bulkRunning).toBe(false);
    });

    it('详情：物品补拉用户库存物品 + 模板', async () => {
        mocks.appVrchatMediaUserInventoryItemGet.mockResolvedValue(
            ok({ id: 'inv_1', description: 'Remote description' })
        );
        mocks.appVrchatMediaInventoryTemplateGet.mockResolvedValue(
            ok({ id: 'invt_1', name: 'Template name' })
        );

        openMobileInventoryDetail('item', {
            id: 'inv_1',
            templateId: 'invt_1',
            holderId: 'usr_self'
        } as never);

        await vi.waitFor(() =>
            expect(useMobileInventoryStore.getState().detail?.loading).toBe(
                false
            )
        );
        expect(mocks.appVrchatMediaUserInventoryItemGet).toHaveBeenCalledWith({
            userId: 'usr_self',
            inventoryId: 'inv_1'
        });
        expect(mocks.appVrchatMediaInventoryTemplateGet).toHaveBeenCalledWith({
            inventoryTemplateId: 'invt_1'
        });
        const detail = useMobileInventoryStore.getState().detail;
        expect(detail?.remote).toEqual({
            id: 'inv_1',
            description: 'Remote description'
        });
        expect(detail?.template).toEqual({
            id: 'invt_1',
            name: 'Template name'
        });
    });

    it('详情：拍立得补拉单张记录', async () => {
        mocks.appVrchatMediaPrintGet.mockResolvedValue(
            ok(printRow({ note: 'Remote note' }))
        );

        openMobileInventoryDetail('print', printRow() as never);

        await vi.waitFor(() =>
            expect(useMobileInventoryStore.getState().detail?.loading).toBe(
                false
            )
        );
        expect(mocks.appVrchatMediaPrintGet).toHaveBeenCalledWith({
            printId: 'prt_1'
        });
        expect(
            (
                useMobileInventoryStore.getState().detail?.remote as {
                    note?: string;
                }
            )?.note
        ).toBe('Remote note');
    });

    it('「显示 VRC 表情 / 贴纸」偏好：按桌面键归一读取', async () => {
        mocks.appConfigListValues.mockResolvedValue([
            { key: 'config:vrcx_showvrcemojis', value: 'true' },
            { key: 'config:vrcx_showvrcstickers', value: 'false' }
        ]);

        await loadMobileInventoryVisibility();

        expect(useMobileInventoryStore.getState().visibility).toEqual({
            showVrcEmojis: true,
            showVrcStickers: false
        });
    });

    it('切分类：拉新作用域；已加载的作用域不重复发命令', async () => {
        mocks.appVrchatMediaInventoryItemsGet.mockResolvedValue(
            ok({ data: [], totalCount: 0 })
        );

        setMobileInventoryCategory('items');
        await vi.waitFor(() =>
            expect(
                useMobileInventoryStore.getState().scopes['items:all']?.loaded
            ).toBe(true)
        );
        expect(mocks.appVrchatMediaInventoryItemsGet).toHaveBeenCalledTimes(1);
        await loadMobileInventoryActive();
        expect(mocks.appVrchatMediaInventoryItemsGet).toHaveBeenCalledTimes(1);
    });
});
