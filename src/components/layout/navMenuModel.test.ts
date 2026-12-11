import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
    createBaseDefaultNavLayout,
    getNavShortcutEntries,
    getPathForNavEntry,
    loadNavMenuModel,
    type NavMenuItem
} from './navMenuModel';

const mocks = vi.hoisted(() => ({
    getString: vi.fn(),
    setString: vi.fn()
}));

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getString: mocks.getString,
        setString: mocks.setString
    }
}));

// 模拟 i18next 的缺键行为：语言包里没有该键时原样返回键名。
function createTranslate(messages: Record<string, string> = {}) {
    return (key: string) => messages[key] ?? key;
}

async function loadStoredLayout(
    layout: unknown,
    messages: Record<string, string> = {}
) {
    mocks.getString.mockResolvedValue(JSON.stringify(layout));
    return loadNavMenuModel({
        dashboards: [],
        t: createTranslate(messages)
    });
}

function getFolderName(model: Awaited<ReturnType<typeof loadNavMenuModel>>) {
    const folder = model.layout.find((entry) => entry.type === 'folder');
    return folder?.type === 'folder' ? folder.name : '';
}

describe('navMenuModel defaults', () => {
    it('uses the people icon for the default social folder', () => {
        const layout = createBaseDefaultNavLayout((key: string) => key);
        const socialFolder = layout.find(
            (entry) =>
                entry.type === 'folder' && entry.id === 'default-folder-social'
        );

        expect(socialFolder).toMatchObject({ icon: 'lucide:UsersRound' });
    });

    it('overrides the gallery default icon in the model layer', async () => {
        mocks.getString.mockResolvedValue(
            JSON.stringify([{ type: 'item', key: 'tool-gallery' }])
        );
        const model = await loadNavMenuModel({
            dashboards: [],
            t: createTranslate()
        });

        expect(
            model.definitions.find(
                (definition) => definition.key === 'tool-gallery'
            )?.icon
        ).toBe('lucide:Image');
        expect(
            model.menuItems.find((item) => item.index === 'tool-gallery')?.icon
        ).toBe('lucide:Image');
    });

    it('places browse history directly after search', () => {
        const layout = createBaseDefaultNavLayout((key: string) => key);
        const searchIndex = layout.findIndex(
            (entry) => entry.type === 'item' && entry.key === 'search'
        );

        expect(layout[searchIndex + 1]).toEqual({
            type: 'item',
            key: 'browse-history'
        });
    });

    it('places the watch list directly after friend locations', () => {
        const layout = createBaseDefaultNavLayout((key: string) => key);
        const friendLocationsIndex = layout.findIndex(
            (entry) =>
                entry.type === 'item' && entry.key === 'friends-locations'
        );

        expect(layout[friendLocationsIndex + 1]).toEqual({
            type: 'item',
            key: 'watched-users'
        });
    });

    it('keeps mutual friends as a top-level default item', () => {
        const layout = createBaseDefaultNavLayout((key: string) => key);

        expect(layout).toContainEqual({ type: 'item', key: 'charts-mutual' });
    });

    it('keeps the friend activity chart as a top-level default item', () => {
        const layout = createBaseDefaultNavLayout((key: string) => key);

        expect(layout).toContainEqual({
            type: 'item',
            key: 'charts-friend-activity'
        });
        expect(
            getPathForNavEntry({
                key: 'charts-friend-activity',
                routeName: 'charts-friend-activity'
            })
        ).toBe('/charts/friend-activity');
    });

    it('keeps the hot worlds chart as a top-level default item', () => {
        const layout = createBaseDefaultNavLayout((key: string) => key);

        expect(layout).toContainEqual({
            type: 'item',
            key: 'charts-hot-worlds'
        });
        expect(
            getPathForNavEntry({
                key: 'charts-hot-worlds',
                routeName: 'charts-hot-worlds'
            })
        ).toBe('/charts/hot-worlds');
    });

    it('maps positions to leaf entries in customized order without exposing missing positions', () => {
        const menuItems: NavMenuItem[] = [
            { index: 'empty-folder', children: [] },
            {
                index: 'folder',
                children: [{ index: 'first' }, { index: 'second' }]
            },
            { index: 'third' },
            { index: 'fourth' },
            { index: 'fifth' },
            { index: 'sixth' },
            { index: 'seventh' },
            { index: 'eighth' },
            { index: 'ninth' },
            { index: 'tenth' }
        ];

        expect(
            getNavShortcutEntries(menuItems).map(({ entry, position }) => [
                position,
                entry.index
            ])
        ).toEqual([
            [1, 'first'],
            [2, 'second'],
            [3, 'third'],
            [4, 'fourth'],
            [5, 'fifth'],
            [6, 'sixth'],
            [7, 'seventh'],
            [8, 'eighth'],
            [9, 'ninth']
        ]);
        expect(getNavShortcutEntries(menuItems.slice(0, 2))).toHaveLength(2);
    });
});

describe('navMenuModel migrated layout', () => {
    beforeEach(() => {
        mocks.getString.mockReset();
    });

    it('falls back to the stored folder name when nameKey has no translation', async () => {
        const model = await loadStoredLayout([
            {
                type: 'folder',
                id: 'folder-dlc',
                name: 'DLC 扩展',
                nameKey: 'nav_tooltip.dlc',
                icon: 'lucide:Folder',
                items: ['feed']
            }
        ]);

        expect(getFolderName(model)).toBe('DLC 扩展');
        expect(
            model.menuItems.find((item) => item.index === 'folder-dlc')?.title
        ).toBe('DLC 扩展');
    });

    it('uses the translation when nameKey exists in the language pack', async () => {
        const model = await loadStoredLayout(
            [
                {
                    type: 'folder',
                    id: 'folder-favorites',
                    name: 'Favorites',
                    nameKey: 'nav_tooltip.favorites',
                    icon: 'lucide:Star',
                    items: ['favorite-friends']
                }
            ],
            { 'nav_tooltip.favorites': '收藏' }
        );

        expect(getFolderName(model)).toBe('收藏');
    });

    it('collects unsupported keys dropped from a migrated layout', async () => {
        const model = await loadStoredLayout([
            { type: 'item', key: 'feed' },
            { type: 'item', key: 'friend-network' },
            { type: 'item', key: 'charts-hot-worlds' },
            { type: 'item', key: 'cloud-lookup' },
            { type: 'item', key: 'explore-instances' },
            { type: 'item', key: 'legacy-unknown-key' },
            {
                type: 'folder',
                id: 'folder-old',
                name: '旧版分组',
                items: ['friend-groups', 'charts-friend-activity', 'game-log']
            }
        ]);

        // friend-network / friend-groups / charts-friend-activity /
        // charts-hot-worlds / cloud-lookup / explore-instances 已移植：不再算
        // 「待支持」，迁移过来的布局里直接可用（charts-instance / direct-access
        // 的解析见下面各自的用例）。真正没定义的 key 仍然进「待支持」。
        expect(model.unsupportedKeys).toEqual(['legacy-unknown-key']);
        // explore-instances 已移植：迁移过来的布局条目直接可用。
        expect(
            model.menuItems.some(
                (item) =>
                    item.index === 'explore-instances' ||
                    item.children?.some(
                        (child) => child.index === 'explore-instances'
                    )
            )
        ).toBe(true);
        expect(
            model.menuItems.some(
                (item) =>
                    item.index === 'friend-network' ||
                    item.children?.some(
                        (child) => child.index === 'friend-network'
                    )
            )
        ).toBe(true);
        // cloud-lookup 已移植：迁移过来的布局条目直接可用。
        expect(
            model.menuItems.some(
                (item) =>
                    item.index === 'cloud-lookup' ||
                    item.children?.some(
                        (child) => child.index === 'cloud-lookup'
                    )
            )
        ).toBe(true);
        expect(
            model.menuItems.some(
                (item) =>
                    item.index === 'charts-hot-worlds' ||
                    item.children?.some(
                        (child) => child.index === 'charts-hot-worlds'
                    )
            )
        ).toBe(true);
        // friend-groups 在迁移过来的文件夹里：作为子项保留下来。
        expect(
            model.menuItems.some((item) =>
                item.children?.some((child) => child.index === 'friend-groups')
            )
        ).toBe(true);
        // charts-friend-activity 同样已移植：迁移过来的文件夹里直接可用。
        expect(
            model.menuItems.some((item) =>
                item.children?.some(
                    (child) => child.index === 'charts-friend-activity'
                )
            )
        ).toBe(true);
        expect(
            model.menuItems.some(
                (item) => item.index === 'folder-old' && !item.children?.length
            )
        ).toBe(false);
    });

    it('reports no unsupported keys for a fully valid layout', async () => {
        const model = await loadStoredLayout([
            { type: 'item', key: 'feed' },
            {
                type: 'folder',
                id: 'folder-social',
                name: '社交',
                nameKey: 'nav_tooltip.social',
                items: ['friend-log']
            }
        ]);

        expect(model.unsupportedKeys).toEqual([]);
    });

    it('does not report leftover dashboard keys as unsupported', async () => {
        const model = await loadStoredLayout([
            { type: 'item', key: 'feed' },
            { type: 'item', key: 'dashboard-deleted' }
        ]);

        expect(model.unsupportedKeys).toEqual([]);
    });

    it('resolves the legacy charts-instance key to charts-friend-activity', async () => {
        const model = await loadStoredLayout([
            { type: 'item', key: 'charts-instance' }
        ]);

        // 旧版「实例活动」图表页，新版已移植（只是 key 换了）：直接可用。
        expect(model.unsupportedKeys).toEqual([]);
        expect(model.layout).toContainEqual({
            type: 'item',
            key: 'charts-friend-activity'
        });
        expect(
            model.menuItems.some(
                (item) => item.index === 'charts-friend-activity'
            )
        ).toBe(true);
    });

    it('keeps a single entry when both the legacy and the new key are present', async () => {
        const model = await loadStoredLayout([
            { type: 'item', key: 'charts-instance' },
            { type: 'item', key: 'charts-friend-activity' }
        ]);

        const entries = model.layout.filter(
            (entry) =>
                entry.type === 'item' && entry.key === 'charts-friend-activity'
        );
        expect(entries).toHaveLength(1);
    });

    it('hides the aliased key when the legacy key is hidden', async () => {
        mocks.getString.mockResolvedValue(
            JSON.stringify({
                layout: [{ type: 'item', key: 'charts-instance' }],
                hiddenKeys: ['charts-instance']
            })
        );

        const model = await loadNavMenuModel({
            dashboards: [],
            t: createTranslate()
        });

        expect(model.hiddenKeys).toEqual(['charts-friend-activity']);
        expect(
            model.layout.some(
                (entry) =>
                    entry.type === 'item' &&
                    entry.key === 'charts-friend-activity'
            )
        ).toBe(false);
        expect(model.unsupportedKeys).toEqual([]);
    });

    it('keeps a legacy direct-access entry as an action entry', async () => {
        const model = await loadStoredLayout([
            { type: 'item', key: 'direct-access' }
        ]);

        expect(model.unsupportedKeys).toEqual([]);
        const entry = model.menuItems.find(
            (item) => item.index === 'direct-access'
        );
        expect(entry?.action).toEqual({ type: 'direct-access' });
        expect(entry?.icon).toBe('lucide:Compass');
        expect(entry?.labelKey).toBe('prompt.direct_access_omni.header');
    });

    it('does not add direct-access to a layout that never had it', async () => {
        const model = await loadStoredLayout([{ type: 'item', key: 'feed' }]);

        // 动作型条目不会自动出现在每个人的导航里…
        expect(
            model.layout.some(
                (entry) =>
                    entry.type === 'item' && entry.key === 'direct-access'
            )
        ).toBe(false);
        // …但它是可解析的定义（自定义导航里可以手动加）。
        expect(
            model.definitions.some(
                (definition) => definition.key === 'direct-access'
            )
        ).toBe(true);
    });
});
