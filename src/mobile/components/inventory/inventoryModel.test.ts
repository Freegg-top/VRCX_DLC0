import { describe, expect, it } from 'vitest';

import {
    INITIAL_MOBILE_INVENTORY_SUB_TABS,
    MOBILE_INVENTORY_CATEGORY_DEFINITIONS,
    MOBILE_INVENTORY_CATEGORY_ORDER,
    buildMobileInventoryFileView,
    buildMobileInventoryItemView,
    buildMobileInventoryListParams,
    buildMobilePrintView,
    getLatestFileUrl,
    getUsefulDisplayName,
    matchesMobileInventorySearch,
    matchesMobilePrintSearch,
    mobileInventoryScopeKey,
    mobilePrintFilterOfTab,
    normalizeMobileFileRows,
    resolveMobileInventorySubTab,
    shortMobileAssetId,
    sortMobilePrintRows,
    visibleMobileInventoryTabsForCategory,
    type MobileInventoryRow,
    type MobilePrintRow
} from './inventoryModel';

/**
 * 物品栏纯模型：分类 / 子页签定义与桌面 `inventoryHelpers` 逐条对齐、行视图、
 * 文件行去重倒序、拍立得排序、本地筛选。
 */

function item(overrides: Record<string, unknown> = {}): MobileInventoryRow {
    return { id: 'inv_1', ...overrides } as MobileInventoryRow;
}

describe('inventoryModel', () => {
    it('分类顺序与桌面一致，拍立得排在最后', () => {
        expect([...MOBILE_INVENTORY_CATEGORY_ORDER]).toEqual([
            'emojis',
            'stickers',
            'items',
            'cosmetics',
            'prints'
        ]);
        expect(INITIAL_MOBILE_INVENTORY_SUB_TABS).toEqual({
            emojis: 'custom',
            stickers: 'custom',
            items: 'all',
            cosmetics: 'profile-decorations',
            prints: 'all'
        });
    });

    it('子页签定义照桌面：物品 / 装饰的 types、notFlags、archived', () => {
        const items = MOBILE_INVENTORY_CATEGORY_DEFINITIONS.items.tabs;
        expect(items[0]).toMatchObject({
            key: 'all',
            source: 'inventory',
            params: {
                types: ['bundle', 'prop'],
                notFlags: ['ugc'],
                archived: false
            }
        });
        expect(items[1]).toMatchObject({
            key: 'archived',
            params: { types: ['bundle', 'prop'], archived: true }
        });

        const cosmetics = MOBILE_INVENTORY_CATEGORY_DEFINITIONS.cosmetics.tabs;
        expect(cosmetics.map((tab) => tab.key)).toEqual([
            'profile-decorations',
            'drones',
            'portals',
            'warp-effects',
            'loading-screens',
            'archived'
        ]);
        expect(cosmetics[0].params.types).toEqual([
            'iconFrame',
            'profileEffect',
            'nameplateEffect'
        ]);
        expect(cosmetics[4].source).toBe('empty');
        expect(cosmetics[5].params.archived).toBe(true);
    });

    it('「显示 VRC 表情 / 贴纸」关闭时隐藏限定子页签', () => {
        const hidden = visibleMobileInventoryTabsForCategory('emojis', {
            showVrcEmojis: false,
            showVrcStickers: true
        });
        expect(hidden.map((tab) => tab.key)).toEqual(['custom', 'archived']);

        const shown = visibleMobileInventoryTabsForCategory('emojis', {
            showVrcEmojis: true,
            showVrcStickers: false
        });
        expect(shown.map((tab) => tab.key)).toEqual([
            'custom',
            'exclusive',
            'archived'
        ]);

        // 贴纸走自己的开关；其他分类不受影响。
        expect(
            visibleMobileInventoryTabsForCategory('stickers', {
                showVrcEmojis: true,
                showVrcStickers: false
            }).map((tab) => tab.key)
        ).toEqual(['custom', 'archived']);
        expect(
            visibleMobileInventoryTabsForCategory('items', {
                showVrcEmojis: false,
                showVrcStickers: false
            }).map((tab) => tab.key)
        ).toEqual(['all', 'archived']);
    });

    it('记住的子页签被隐藏时回落到第一个可见子页签', () => {
        expect(
            resolveMobileInventorySubTab('emojis', 'exclusive', {
                showVrcEmojis: false,
                showVrcStickers: false
            })
        ).toBe('custom');
        expect(
            resolveMobileInventorySubTab('emojis', 'exclusive', {
                showVrcEmojis: true,
                showVrcStickers: false
            })
        ).toBe('exclusive');
    });

    it('拍立得三个筛选共用一个作用域键', () => {
        expect(mobileInventoryScopeKey('prints', 'all')).toBe('prints');
        expect(mobileInventoryScopeKey('prints', 'favorites')).toBe('prints');
        expect(mobileInventoryScopeKey('items', 'all')).toBe('items:all');
        expect(mobilePrintFilterOfTab('others')).toBe('others');
        expect(mobilePrintFilterOfTab('whatever')).toBe('all');
    });

    it('查询条件 → 命令 params：逗号连接 + order=newest', () => {
        expect(
            buildMobileInventoryListParams(
                {
                    types: ['bundle', 'prop'],
                    notFlags: ['ugc'],
                    archived: false
                },
                { n: 100, offset: 0 }
            )
        ).toEqual({
            n: 100,
            offset: 0,
            order: 'newest',
            types: 'bundle,prop',
            notFlags: 'ugc',
            archived: false
        });
        expect(
            buildMobileInventoryListParams({}, { n: 100, offset: 100 })
        ).toEqual({ n: 100, offset: 100, order: 'newest' });
    });

    it('文件行：取最后一个版本地址；没有可用名字时返回空串', () => {
        expect(
            getLatestFileUrl({
                versions: [{ file: { url: 'a' } }, { file: { url: 'b' } }]
            } as never)
        ).toBe('b');
        expect(getUsefulDisplayName({ id: 'file_1' })).toBe('');
        expect(
            getUsefulDisplayName({ id: 'file_1', name: 'file_1_abc_blob' })
        ).toBe('');
        expect(
            getUsefulDisplayName({ id: 'file_1', displayName: 'Emoji' })
        ).toBe('Emoji');
        expect(shortMobileAssetId('file_0123456789abcdefghij')).toBe(
            'file_01234...efghij'
        );
    });

    it('文件行去重 + 倒序（桌面口径：新的在前）', () => {
        const rows = normalizeMobileFileRows([
            item({ id: 'file_a' }),
            item({ id: 'file_b' }),
            item({ id: 'file_a' }),
            item({ id: '' })
        ]);
        expect(rows.map((row) => row.id)).toEqual(['file_b', 'file_a']);
    });

    it('拍立得按拍摄时间倒序', () => {
        const rows = sortMobilePrintRows([
            { id: 'prt_old', timestamp: '2026-11-01T00:00:00.000Z' },
            { id: 'prt_new', timestamp: '2026-12-01T00:00:00.000Z' }
        ] as MobilePrintRow[]);
        expect(rows.map((row) => row.id)).toEqual(['prt_new', 'prt_old']);
    });

    it('物品行视图：礼包给「拆开」，可装备的装饰给「装备 / 卸下」', () => {
        expect(
            buildMobileInventoryItemView(
                item({ id: 'inv_bundle', itemType: 'bundle', name: 'Bundle' }),
                'usr_self'
            ).primaryAction
        ).toBe('consume-bundle');

        const decoration = item({
            id: 'inv_frame',
            itemType: 'iconFrame',
            equipSlots: ['iconFrame'],
            flags: ['equippable'],
            holderId: 'usr_self'
        });
        const view = buildMobileInventoryItemView(decoration, 'usr_self');
        expect(view.primaryAction).toBe('equip');
        expect(view.typeLabelKey).toBe('inventory.type_icon_frame');
        expect(view.equipped).toBe(false);

        const equipped = buildMobileInventoryItemView(
            { ...decoration, equipSlot: 'iconFrame' } as MobileInventoryRow,
            'usr_self'
        );
        expect(equipped.primaryAction).toBe('unequip');
        expect(equipped.equipped).toBe(true);

        // holder 是别的账号：不给装备入口。
        expect(
            buildMobileInventoryItemView(
                { ...decoration, holderId: 'usr_other' } as MobileInventoryRow,
                'usr_self'
            ).primaryAction
        ).toBeNull();

        // 已归档：不给装备入口。
        expect(
            buildMobileInventoryItemView(
                { ...decoration, isArchived: true } as MobileInventoryRow,
                'usr_self'
            ).primaryAction
        ).toBeNull();
    });

    it('物品行视图：资料装饰的大图优先用动画 / 底图资源', () => {
        const view = buildMobileInventoryItemView(
            item({
                id: 'inv_frame',
                itemType: 'iconFrame',
                imageUrl: 'https://img.test/thumb.png',
                metadata: {
                    assets: [
                        { type: 'base', url: 'https://img.test/base.png' },
                        {
                            type: 'mainAnimation',
                            url: 'https://img.test/main.png'
                        }
                    ]
                }
            }),
            'usr_self'
        );
        expect(view.imageUrl).toBe('https://img.test/thumb.png');
        expect(view.previewUrl).toBe('https://img.test/main.png');
    });

    it('文件行视图：只有表情带动画参数徽标，表情 / 贴纸不显示文件名', () => {
        const emoji = buildMobileInventoryFileView(
            item({
                id: 'file_a',
                displayName: 'Emoji A',
                loopStyle: 'pingpong',
                animationStyle: 'bounce',
                framesOverTime: 12,
                frames: 8,
                versions: [{ file: { url: 'https://img.test/a.png' } }]
            }),
            'emojis'
        );
        expect(emoji.hideTitle).toBe(true);
        expect(emoji.imageUrl).toBe('https://img.test/a.png');
        expect(emoji.badges.map((badge) => badge.key)).toEqual([
            'loopStyle',
            'animationStyle',
            'fps',
            'frames'
        ]);
        expect(emoji.badges[2]).toEqual({
            key: 'fps',
            label: '12',
            unitKey: 'inventory.unit_fps'
        });

        const sticker = buildMobileInventoryFileView(
            item({ id: 'file_b', frames: 8 }),
            'stickers'
        );
        expect(sticker.badges).toEqual([]);
        expect(sticker.hideTitle).toBe(true);
    });

    it('拍立得行视图：图片换算到 512 分辨率', () => {
        const view = buildMobilePrintView(
            {
                id: 'prt_1',
                note: 'Hello',
                files: { image: 'https://api.vrchat.cloud/file/file_a/1/file' }
            } as MobilePrintRow,
            'https://api.vrchat.cloud'
        );
        expect(view.imageUrl).toBe(
            'https://api.vrchat.cloud/image/file_a/1/512'
        );
        expect(view.title).toBe('Hello');
    });

    it('本地筛选：只按名字 / 描述 / 类型 / id 过滤已加载的行', () => {
        const row = item({
            id: 'inv_1',
            name: 'Golden Frame',
            description: 'A shiny frame',
            itemType: 'iconFrame'
        });
        expect(matchesMobileInventorySearch(row, 'golden')).toBe(true);
        expect(matchesMobileInventorySearch(row, 'shiny')).toBe(true);
        expect(matchesMobileInventorySearch(row, 'iconframe')).toBe(true);
        expect(matchesMobileInventorySearch(row, 'nope')).toBe(false);
        expect(matchesMobileInventorySearch(row, '   ')).toBe(true);

        const print = { id: 'prt_1', note: 'Sunset', worldName: 'Beach' };
        expect(matchesMobilePrintSearch(print as MobilePrintRow, 'beach')).toBe(
            true
        );
        expect(matchesMobilePrintSearch(print as MobilePrintRow, 'night')).toBe(
            false
        );
    });
});
