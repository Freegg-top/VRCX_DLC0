import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
    CHARTS_NAV_FOLDER_ID,
    CHARTS_NAV_KEYS,
    createBaseDefaultNavLayout,
    DLC_NAV_FOLDER_ID,
    DLC_NAV_KEYS,
    FAVORITES_NAV_FOLDER_ID,
    MEDIA_NAV_FOLDER_ID,
    MEDIA_NAV_KEYS,
    loadNavMenuModel,
    saveNavMenuModel,
    type NavLayoutEntry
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

type LoadedModel = Awaited<ReturnType<typeof loadNavMenuModel>>;

function loadStored(stored: unknown, messages: Record<string, string> = {}) {
    mocks.getString.mockResolvedValue(JSON.stringify(stored));
    return loadNavMenuModel({
        dashboards: [],
        t: createTranslate(messages)
    });
}

function findFolder(layout: NavLayoutEntry[], id: string) {
    const folder = layout.find(
        (entry) => entry.type === 'folder' && entry.id === id
    );
    return folder?.type === 'folder' ? folder : null;
}

function folderItemKeys(folder: ReturnType<typeof findFolder>) {
    return (folder?.items ?? []).map((item) =>
        typeof item === 'string' ? item : item.key
    );
}

function collectLayoutKeys(layout: NavLayoutEntry[]) {
    return layout.flatMap((entry) =>
        entry.type === 'item'
            ? [entry.key]
            : entry.items.map((item) =>
                  typeof item === 'string' ? item : item.key
              )
    );
}

function collectMenuKeys(model: LoadedModel) {
    return model.menuItems.flatMap((item) =>
        item.children?.length
            ? item.children.map((child) => child.index)
            : [item.index]
    );
}

beforeEach(() => {
    mocks.getString.mockReset();
    mocks.setString.mockReset();
    mocks.setString.mockResolvedValue(undefined);
});

describe('notification entry', () => {
    it('keeps the notification entry in the notification-center layout', async () => {
        mocks.getString.mockResolvedValue('');

        const model = await loadNavMenuModel({
            dashboards: [],
            notificationLayout: 'notification-center',
            t: createTranslate()
        });

        expect(collectMenuKeys(model)).toContain('notification');
    });

    it('keeps the notification entry in the table layout and in simple mode', async () => {
        mocks.getString.mockResolvedValue('');

        const table = await loadNavMenuModel({
            dashboards: [],
            notificationLayout: 'table',
            t: createTranslate()
        });
        const simple = await loadNavMenuModel({
            dashboards: [],
            notificationLayout: 'notification-center',
            simpleMode: true,
            t: createTranslate()
        });

        expect(collectMenuKeys(table)).toContain('notification');
        expect(collectMenuKeys(simple)).toContain('notification');
    });

    it('labels the entry with the navigation definition notification key', async () => {
        mocks.getString.mockResolvedValue('');

        const model = await loadNavMenuModel({
            dashboards: [],
            t: createTranslate({
                'nav_tooltip.notification': '通知'
            })
        });
        const entry = model.menuItems.find(
            (item) => item.index === 'notification'
        );

        // 左侧入口叫「通知」（不再用「通知中心」那个 key）。
        expect(entry?.title).toBe('nav_tooltip.notification');
        expect(entry?.labelKey).toBe('nav_tooltip.notification');
        // 自定义导航对话框的条目名也走同一份 definitions。
        expect(
            model.definitions.find(
                (definition) => definition.key === 'notification'
            )?.labelKey
        ).toBe('nav_tooltip.notification');
    });

    it('keeps the entry after saving in the notification-center layout', async () => {
        const model = await saveNavMenuModel({
            layout: [
                { type: 'item', key: 'feed' },
                { type: 'item', key: 'notification' }
            ],
            hiddenKeys: [],
            dashboards: [],
            notificationLayout: 'notification-center',
            t: createTranslate()
        });

        expect(collectMenuKeys(model)).toContain('notification');
        expect(model.layout).toContainEqual({
            type: 'item',
            key: 'notification'
        });
    });
});

describe('charts folder', () => {
    it('stays a folder after load (legacy charts-instance key included)', async () => {
        const model = await loadStored({
            layout: [
                { type: 'item', key: 'feed' },
                {
                    type: 'folder',
                    id: CHARTS_NAV_FOLDER_ID,
                    name: '图表',
                    nameKey: 'nav_tooltip.charts',
                    icon: 'lucide:ChartBar',
                    items: [
                        'charts-instance',
                        'charts-mutual',
                        'charts-hot-worlds'
                    ]
                }
            ],
            hiddenKeys: []
        });

        const folder = findFolder(model.layout, CHARTS_NAV_FOLDER_ID);
        expect(folder).not.toBeNull();
        // charts-instance → charts-friend-activity 别名解析后仍是文件夹子项。
        expect(folderItemKeys(folder)).toEqual([
            'charts-friend-activity',
            'charts-mutual',
            'charts-hot-worlds'
        ]);
        expect(folder?.icon).toBe('lucide:ChartBar');
        expect(
            model.layout.some(
                (entry) =>
                    entry.type === 'item' &&
                    entry.key === 'charts-friend-activity'
            )
        ).toBe(false);
        const menuFolder = model.menuItems.find(
            (item) => item.index === CHARTS_NAV_FOLDER_ID
        );
        expect(menuFolder?.children?.map((child) => child.index)).toEqual([
            'charts-friend-activity',
            'charts-mutual',
            'charts-hot-worlds'
        ]);
    });

    it('stays a folder after save', async () => {
        const model = await saveNavMenuModel({
            layout: [
                {
                    type: 'folder',
                    id: CHARTS_NAV_FOLDER_ID,
                    name: '图表',
                    nameKey: 'nav_tooltip.charts',
                    icon: 'lucide:ChartBar',
                    items: ['charts-mutual', 'charts-hot-worlds']
                }
            ],
            hiddenKeys: [],
            dashboards: [],
            t: createTranslate()
        });

        const folder = findFolder(model.layout, CHARTS_NAV_FOLDER_ID);
        expect(folderItemKeys(folder)).toEqual([
            'charts-mutual',
            'charts-hot-worlds'
        ]);
        const saved = JSON.parse(String(mocks.setString.mock.calls[0][1]));
        expect(
            saved.layout.some(
                (entry: NavLayoutEntry) =>
                    entry.type === 'folder' && entry.id === CHARTS_NAV_FOLDER_ID
            )
        ).toBe(true);
    });
});

describe('default layout folders', () => {
    it('ships both the charts and the DLC folder', () => {
        const layout = createBaseDefaultNavLayout((key: string) => key);

        expect(findFolder(layout, CHARTS_NAV_FOLDER_ID)?.items).toEqual([
            'charts-friend-activity',
            'charts-mutual',
            'charts-hot-worlds'
        ]);
        expect(findFolder(layout, DLC_NAV_FOLDER_ID)?.items).toEqual([
            'friend-network',
            'friend-avatars',
            'friend-worlds',
            'friend-groups',
            'watched-users',
            'cloud-lookup',
            'media-library'
        ]);
        // 小B站 / 网易云收在「我的收藏」文件夹，紧跟 DLC 文件夹。
        const dlcIndex = layout.findIndex(
            (entry) => entry.type === 'folder' && entry.id === DLC_NAV_FOLDER_ID
        );
        expect(layout[dlcIndex + 1]).toMatchObject({
            type: 'folder',
            id: MEDIA_NAV_FOLDER_ID,
            items: [...MEDIA_NAV_KEYS]
        });
        const topLevelKeys = layout
            .filter((entry) => entry.type === 'item')
            .map((entry) => (entry.type === 'item' ? entry.key : ''));
        expect(topLevelKeys).not.toContain('mini-bili');
        expect(topLevelKeys).not.toContain('netease-music');
        // 每个 key 在默认布局里只出现一次（净化按出现顺序去重）。
        const keys = collectLayoutKeys(layout);
        expect(new Set(keys).size).toBe(keys.length);
    });

    it('keeps the DLC folder right after the player list', () => {
        const layout = createBaseDefaultNavLayout((key: string) => key);
        const playerListIndex = layout.findIndex(
            (entry) => entry.type === 'item' && entry.key === 'player-list'
        );

        expect(layout[playerListIndex + 1]).toMatchObject({
            type: 'folder',
            id: DLC_NAV_FOLDER_ID
        });
    });
});

describe('folder migration for stored layouts', () => {
    it('creates both folders and gathers flat entries into them', async () => {
        const model = await loadStored([
            { type: 'item', key: 'feed' },
            { type: 'item', key: 'friend-avatars' },
            { type: 'item', key: 'charts-mutual' },
            { type: 'item', key: 'search' }
        ]);

        const dlcFolder = findFolder(model.layout, DLC_NAV_FOLDER_ID);
        const chartsFolder = findFolder(model.layout, CHARTS_NAV_FOLDER_ID);
        expect(folderItemKeys(dlcFolder)).toEqual([
            'friend-network',
            'friend-avatars',
            'friend-worlds',
            'friend-groups',
            'watched-users',
            'cloud-lookup',
            'media-library'
        ]);
        expect(folderItemKeys(chartsFolder)).toEqual([
            'charts-friend-activity',
            'charts-mutual',
            'charts-hot-worlds'
        ]);
        // 补建的文件夹插在第一条被收拢的条目原位置，其余条目相对顺序不变。
        expect(
            model.layout
                .map((entry) => (entry.type === 'item' ? entry.key : entry.id))
                .slice(0, 5)
        ).toEqual([
            'feed',
            DLC_NAV_FOLDER_ID,
            MEDIA_NAV_FOLDER_ID,
            CHARTS_NAV_FOLDER_ID,
            'search'
        ]);
        expect(
            model.layout.some(
                (entry) =>
                    entry.type === 'item' && entry.key === 'friend-avatars'
            )
        ).toBe(false);
        // key 在整个布局里只出现一次。
        const keys = collectLayoutKeys(model.layout);
        expect(new Set(keys).size).toBe(keys.length);
    });

    it('keeps an existing DLC folder and backfills its missing keys at the end', async () => {
        const model = await loadStored([
            { type: 'item', key: 'feed' },
            {
                type: 'folder',
                id: DLC_NAV_FOLDER_ID,
                name: '我的 DLC',
                nameKey: null,
                icon: 'lucide:Boxes',
                items: ['friend-avatars', 'friend-worlds']
            }
        ]);

        const folder = findFolder(model.layout, DLC_NAV_FOLDER_ID);
        // 文件夹本身原样保留（名字 / 图标 / nameKey 都不动）。
        expect(folder).toMatchObject({
            name: '我的 DLC',
            nameKey: null,
            icon: 'lucide:Boxes'
        });
        // 已有子项的相对顺序不动，缺的 key 按默认顺序接在末尾。
        expect(folderItemKeys(folder)).toEqual([
            'friend-avatars',
            'friend-worlds',
            'friend-network',
            'friend-groups',
            'watched-users',
            'cloud-lookup',
            'media-library'
        ]);
        // 不会另建一个。
        expect(
            model.layout.filter(
                (entry) =>
                    entry.type === 'folder' && entry.id === DLC_NAV_FOLDER_ID
            )
        ).toHaveLength(1);
        // 缺的 key 不再被追加到侧栏最底部。
        for (const key of DLC_NAV_KEYS) {
            expect(
                model.layout.some(
                    (entry) => entry.type === 'item' && entry.key === key
                )
            ).toBe(false);
        }
    });

    it('keeps an existing charts folder even when it uses another id', async () => {
        const model = await loadStored([
            {
                type: 'folder',
                id: 'my-charts',
                name: '图表',
                nameKey: 'nav_tooltip.charts',
                icon: 'lucide:Flame',
                items: ['charts-mutual']
            }
        ]);

        expect(findFolder(model.layout, 'my-charts')?.icon).toBe(
            'lucide:Flame'
        );
        expect(findFolder(model.layout, CHARTS_NAV_FOLDER_ID)).toBeNull();
        expect(folderItemKeys(findFolder(model.layout, 'my-charts'))).toEqual([
            'charts-mutual'
        ]);
    });

    it('does not build folders out of hidden keys only', async () => {
        const model = await loadStored({
            layout: [{ type: 'item', key: 'feed' }],
            hiddenKeys: [
                'friend-network',
                'friend-avatars',
                'friend-worlds',
                'friend-groups',
                'watched-users',
                'cloud-lookup',
                'media-library',
                'mini-bili',
                'netease-music',
                'charts-friend-activity',
                'charts-mutual',
                'charts-hot-worlds'
            ]
        });

        expect(findFolder(model.layout, DLC_NAV_FOLDER_ID)).toBeNull();
        expect(findFolder(model.layout, CHARTS_NAV_FOLDER_ID)).toBeNull();
        const keys = collectLayoutKeys(model.layout);
        for (const key of [
            ...DLC_NAV_KEYS,
            ...CHARTS_NAV_KEYS,
            'mini-bili',
            'netease-music'
        ]) {
            expect(keys).not.toContain(key);
        }
    });

    it('preserves explicit icons of gathered entries', async () => {
        const model = await loadStored([
            { type: 'item', key: 'friend-avatars', icon: 'lucide:Smile' }
        ]);

        const dlcFolder = findFolder(model.layout, DLC_NAV_FOLDER_ID);
        expect(dlcFolder?.items).toContainEqual({
            key: 'friend-avatars',
            icon: 'lucide:Smile'
        });
    });
});

describe('DLC folder sync for stored layouts', () => {
    it('moves top-level DLC entries into the DLC folder', async () => {
        // 用户的布局：三条 DLC 条目在旧布局里被追加到了 DLC 文件夹后面的顶层。
        const model = await loadStored({
            layout: [
                { type: 'item', key: 'feed' },
                { type: 'item', key: 'game-log' },
                { type: 'item', key: 'explore-instances' },
                {
                    type: 'folder',
                    id: DLC_NAV_FOLDER_ID,
                    name: 'DLC',
                    nameKey: null,
                    icon: 'lucide:Sparkles',
                    items: [
                        'friend-network',
                        'friend-avatars',
                        'friend-worlds',
                        'friend-groups'
                    ]
                },
                { type: 'item', key: 'watched-users' },
                { type: 'item', key: 'cloud-lookup', icon: 'lucide:Smile' },
                { type: 'item', key: 'media-library' },
                { type: 'item', key: 'mini-bili' },
                { type: 'item', key: 'netease-music' },
                { type: 'item', key: 'tools' }
            ],
            hiddenKeys: []
        });

        const folder = findFolder(model.layout, DLC_NAV_FOLDER_ID);
        // 接到文件夹末尾（friend-groups 之后），按 DLC_NAV_KEYS 顺序。
        expect(folderItemKeys(folder)).toEqual([
            'friend-network',
            'friend-avatars',
            'friend-worlds',
            'friend-groups',
            'watched-users',
            'cloud-lookup',
            'media-library'
        ]);
        // 显式图标跟着条目一起搬进文件夹。
        expect(folder?.items).toContainEqual({
            key: 'cloud-lookup',
            icon: 'lucide:Smile'
        });
        // 顶层不再有这三条。
        for (const key of ['watched-users', 'cloud-lookup', 'media-library']) {
            expect(
                model.layout.some(
                    (entry) => entry.type === 'item' && entry.key === key
                )
            ).toBe(false);
        }
        // 小B站 / 网易云收进紧跟 DLC 的「我的收藏」文件夹，不再留在顶层。
        const dlcIndex = model.layout.findIndex(
            (entry) => entry.type === 'folder' && entry.id === DLC_NAV_FOLDER_ID
        );
        expect(model.layout[dlcIndex + 1]).toMatchObject({
            type: 'folder',
            id: MEDIA_NAV_FOLDER_ID
        });
        expect(
            folderItemKeys(findFolder(model.layout, MEDIA_NAV_FOLDER_ID))
        ).toEqual(['mini-bili', 'netease-music']);
        // 布局里没有重复 key。
        const keys = collectLayoutKeys(model.layout);
        expect(new Set(keys).size).toBe(keys.length);
    });

    it('creates the DLC folder with all seven keys and keeps the rest at the top level', async () => {
        const model = await loadStored([
            { type: 'item', key: 'feed' },
            { type: 'item', key: 'friend-network' },
            { type: 'item', key: 'watched-users' },
            { type: 'item', key: 'mini-bili' },
            { type: 'item', key: 'netease-music' },
            { type: 'item', key: 'search' }
        ]);

        const folder = findFolder(model.layout, DLC_NAV_FOLDER_ID);
        expect(folderItemKeys(folder)).toEqual([
            'friend-network',
            'friend-avatars',
            'friend-worlds',
            'friend-groups',
            'watched-users',
            'cloud-lookup',
            'media-library'
        ]);
        const dlcIndex = model.layout.findIndex(
            (entry) => entry.type === 'folder' && entry.id === DLC_NAV_FOLDER_ID
        );
        // 「我的收藏」补建在 DLC 文件夹后面，收拢小B站 / 网易云；search 仍在顶层。
        expect(model.layout[dlcIndex + 1]).toMatchObject({
            type: 'folder',
            id: MEDIA_NAV_FOLDER_ID
        });
        expect(
            folderItemKeys(findFolder(model.layout, MEDIA_NAV_FOLDER_ID))
        ).toEqual(['mini-bili', 'netease-music']);
        expect(
            model.layout.some(
                (entry) =>
                    entry.type === 'item' &&
                    (entry.key === 'mini-bili' || entry.key === 'netease-music')
            )
        ).toBe(false);
        // 这七条不会再被追加到侧栏最底部。
        for (const key of DLC_NAV_KEYS) {
            expect(
                model.layout.some(
                    (entry) => entry.type === 'item' && entry.key === key
                )
            ).toBe(false);
        }
        const keys = collectLayoutKeys(model.layout);
        expect(new Set(keys).size).toBe(keys.length);
    });

    it('keeps a custom in-folder order and appends the missing keys at the end', async () => {
        const model = await loadStored([
            { type: 'item', key: 'feed' },
            {
                type: 'folder',
                id: DLC_NAV_FOLDER_ID,
                name: 'DLC',
                nameKey: null,
                icon: 'lucide:Sparkles',
                items: [
                    'media-library',
                    'cloud-lookup',
                    'friend-worlds',
                    'friend-network'
                ]
            }
        ]);

        // 用户自己排的顺序原样保留，缺的按默认顺序接在末尾。
        expect(
            folderItemKeys(findFolder(model.layout, DLC_NAV_FOLDER_ID))
        ).toEqual([
            'media-library',
            'cloud-lookup',
            'friend-worlds',
            'friend-network',
            'friend-avatars',
            'friend-groups',
            'watched-users'
        ]);
    });

    it('leaves hidden DLC keys out of the folder', async () => {
        const model = await loadStored({
            layout: [
                { type: 'item', key: 'feed' },
                {
                    type: 'folder',
                    id: DLC_NAV_FOLDER_ID,
                    name: 'DLC',
                    nameKey: null,
                    icon: 'lucide:Sparkles',
                    items: ['cloud-lookup']
                },
                { type: 'item', key: 'watched-users' }
            ],
            hiddenKeys: ['media-library', 'friend-groups']
        });

        expect(
            folderItemKeys(findFolder(model.layout, DLC_NAV_FOLDER_ID))
        ).toEqual([
            'cloud-lookup',
            'friend-network',
            'friend-avatars',
            'friend-worlds',
            'watched-users'
        ]);
        const keys = collectLayoutKeys(model.layout);
        expect(keys).not.toContain('media-library');
        expect(keys).not.toContain('friend-groups');
    });

    it('leaves a DLC key that lives in another folder where it is', async () => {
        const model = await loadStored([
            { type: 'item', key: 'feed' },
            {
                type: 'folder',
                id: 'my-folder',
                name: '我的分组',
                icon: 'lucide:Folder',
                items: ['media-library']
            },
            {
                type: 'folder',
                id: DLC_NAV_FOLDER_ID,
                name: 'DLC',
                nameKey: null,
                icon: 'lucide:Sparkles',
                items: ['cloud-lookup']
            }
        ]);

        // 顶层收纳只管顶层条目：别的文件夹里的 key 不动，也不重复一份。
        expect(folderItemKeys(findFolder(model.layout, 'my-folder'))).toEqual([
            'media-library'
        ]);
        expect(
            folderItemKeys(findFolder(model.layout, DLC_NAV_FOLDER_ID))
        ).toEqual([
            'cloud-lookup',
            'friend-network',
            'friend-avatars',
            'friend-worlds',
            'friend-groups',
            'watched-users'
        ]);
        const keys = collectLayoutKeys(model.layout);
        expect(new Set(keys).size).toBe(keys.length);
    });

    it('ships the default layout with DLC and My Collections folders and no top-level media items', () => {
        const layout = createBaseDefaultNavLayout((key: string) => key);

        expect(folderItemKeys(findFolder(layout, DLC_NAV_FOLDER_ID))).toEqual([
            'friend-network',
            'friend-avatars',
            'friend-worlds',
            'friend-groups',
            'watched-users',
            'cloud-lookup',
            'media-library'
        ]);
        const topLevelKeys = layout
            .filter((entry) => entry.type === 'item')
            .map((entry) => (entry.type === 'item' ? entry.key : ''));
        expect(topLevelKeys).not.toContain('mini-bili');
        expect(topLevelKeys).not.toContain('netease-music');
        expect(folderItemKeys(findFolder(layout, MEDIA_NAV_FOLDER_ID))).toEqual(
            ['mini-bili', 'netease-music']
        );
        expect(DLC_NAV_KEYS).toHaveLength(7);
        expect(DLC_NAV_KEYS).not.toContain('mini-bili');
        expect(DLC_NAV_KEYS).not.toContain('netease-music');
    });

    it('moves top-level media entries out of a custom position into My Collections after DLC and honors hidden keys', async () => {
        const model = await loadStored({
            layout: [
                { type: 'item', key: 'mini-bili', icon: 'lucide:Smile' },
                { type: 'item', key: 'search' },
                { type: 'item', key: 'netease-music' },
                {
                    type: 'folder',
                    id: DLC_NAV_FOLDER_ID,
                    name: 'DLC',
                    nameKey: null,
                    icon: 'lucide:Sparkles',
                    items: []
                }
            ],
            hiddenKeys: []
        });

        expect(
            folderItemKeys(findFolder(model.layout, MEDIA_NAV_FOLDER_ID))
        ).toEqual(['mini-bili', 'netease-music']);
        expect(
            findFolder(model.layout, MEDIA_NAV_FOLDER_ID)?.items
        ).toContainEqual({
            key: 'mini-bili',
            icon: 'lucide:Smile'
        });

        const hiddenModel = await loadStored({
            layout: [
                { type: 'item', key: 'feed' },
                { type: 'item', key: 'mini-bili' }
            ],
            hiddenKeys: ['mini-bili', 'netease-music']
        });
        expect(findFolder(hiddenModel.layout, MEDIA_NAV_FOLDER_ID)).toBeNull();
    });
});

describe('favorites folder backfill', () => {
    it('puts a missing favorite-groups into the favorites folder', async () => {
        const model = await loadStored({
            layout: [
                { type: 'item', key: 'feed' },
                {
                    type: 'folder',
                    id: FAVORITES_NAV_FOLDER_ID,
                    name: '收藏&分组',
                    nameKey: 'nav_tooltip.favorites',
                    icon: 'lucide:Star',
                    items: [
                        'favorite-friends',
                        'favorite-worlds',
                        'favorite-avatars'
                    ]
                }
            ],
            hiddenKeys: []
        });

        const folder = findFolder(model.layout, FAVORITES_NAV_FOLDER_ID);
        // 补进默认顺序里的位置（friends 之后），不是文件夹末尾、也不是侧栏末尾。
        expect(folderItemKeys(folder)).toEqual([
            'favorite-friends',
            'favorite-groups',
            'favorite-worlds',
            'favorite-avatars'
        ]);
        expect(model.layout.at(-1)).not.toMatchObject({
            key: 'favorite-groups'
        });
    });

    it('leaves a hidden favorite key out', async () => {
        const model = await loadStored({
            layout: [
                {
                    type: 'folder',
                    id: FAVORITES_NAV_FOLDER_ID,
                    name: '收藏',
                    nameKey: 'nav_tooltip.favorites',
                    icon: 'lucide:Star',
                    items: ['favorite-friends']
                }
            ],
            hiddenKeys: ['favorite-groups']
        });

        expect(
            folderItemKeys(findFolder(model.layout, FAVORITES_NAV_FOLDER_ID))
        ).toEqual(['favorite-friends', 'favorite-worlds', 'favorite-avatars']);
        expect(collectLayoutKeys(model.layout)).not.toContain(
            'favorite-groups'
        );
    });

    it('does not duplicate a key that already lives somewhere else', async () => {
        const model = await loadStored([
            { type: 'item', key: 'favorite-groups' },
            {
                type: 'folder',
                id: FAVORITES_NAV_FOLDER_ID,
                name: '收藏',
                nameKey: 'nav_tooltip.favorites',
                icon: 'lucide:Star',
                items: ['favorite-friends']
            }
        ]);

        const keys = collectLayoutKeys(model.layout);
        expect(keys.filter((key) => key === 'favorite-groups')).toHaveLength(1);
        expect(
            folderItemKeys(findFolder(model.layout, FAVORITES_NAV_FOLDER_ID))
        ).toEqual(['favorite-friends', 'favorite-worlds', 'favorite-avatars']);
    });
});

describe('this machine stored layout', () => {
    it('keeps both folders, backfills favorite-groups and keeps notification', async () => {
        mocks.getString.mockResolvedValue(
            JSON.stringify({
                layout: [
                    { type: 'item', key: 'feed' },
                    { type: 'item', key: 'game-log' },
                    { type: 'item', key: 'player-list' },
                    { type: 'item', key: 'search' },
                    {
                        type: 'folder',
                        id: 'default-folder-favorites',
                        name: '收藏&分组',
                        nameKey: 'nav_tooltip.favorites',
                        icon: 'lucide:Star',
                        items: [
                            'favorite-friends',
                            'favorite-worlds',
                            'favorite-avatars'
                        ]
                    },
                    {
                        type: 'folder',
                        id: 'default-folder-social',
                        name: '社交',
                        nameKey: 'nav_tooltip.social',
                        icon: 'lucide:UsersRound',
                        items: ['friend-log', 'friend-list', 'moderation']
                    },
                    { type: 'item', key: 'notification' },
                    { type: 'item', key: 'my-avatars' },
                    {
                        type: 'folder',
                        id: 'default-folder-charts',
                        name: '图表',
                        nameKey: 'nav_tooltip.charts',
                        icon: 'lucide:ChartBar',
                        items: [
                            'charts-instance',
                            'charts-mutual',
                            'charts-hot-worlds'
                        ]
                    },
                    { type: 'item', key: 'tool-gallery' },
                    { type: 'item', key: 'tools' },
                    { type: 'item', key: 'explore-instances' },
                    {
                        type: 'folder',
                        id: 'default-folder-dlc',
                        name: 'DLC',
                        nameKey: null,
                        icon: 'lucide:Sparkles',
                        items: [
                            'friend-network',
                            'friend-avatars',
                            'friend-worlds',
                            'charts-friend-activity',
                            'friend-groups',
                            'watched-users',
                            'cloud-lookup',
                            'video-live-parse',
                            'music-parse',
                            'media-library',
                            'mini-bili',
                            'netease-music'
                        ]
                    },
                    { type: 'item', key: 'direct-access' }
                ],
                hiddenKeys: ['friends-locations']
            })
        );

        const model = await loadNavMenuModel({
            dashboards: [],
            notificationLayout: 'notification-center',
            t: createTranslate({
                'nav_tooltip.favorites': '收藏',
                'nav_tooltip.charts': '图表'
            })
        });

        // 图表文件夹不再被展平，charts-instance 按别名落到 charts-friend-activity。
        expect(
            folderItemKeys(findFolder(model.layout, CHARTS_NAV_FOLDER_ID))
        ).toEqual([
            'charts-friend-activity',
            'charts-mutual',
            'charts-hot-worlds'
        ]);
        // DLC 文件夹不装媒体入口；mini-bili / netease-music 收进「我的收藏」。
        // 旧布局里的两个解析页面入口（video-live-parse / music-parse）已删除，静默丢弃。
        expect(
            folderItemKeys(findFolder(model.layout, DLC_NAV_FOLDER_ID))
        ).toEqual([
            'friend-network',
            'friend-avatars',
            'friend-worlds',
            'friend-groups',
            'watched-users',
            'cloud-lookup',
            'media-library'
        ]);
        expect(
            folderItemKeys(findFolder(model.layout, MEDIA_NAV_FOLDER_ID))
        ).toEqual(['mini-bili', 'netease-music']);
        // 主动删除的入口不进「待支持」提示。
        expect(model.unsupportedKeys).toEqual([]);
        // 缺的群组收藏补进收藏文件夹（friends 之后），不再被追加到侧栏最底部。
        expect(
            folderItemKeys(findFolder(model.layout, FAVORITES_NAV_FOLDER_ID))
        ).toEqual([
            'favorite-friends',
            'favorite-groups',
            'favorite-worlds',
            'favorite-avatars'
        ]);
        // 群组收藏没有被追加到侧栏末尾（末尾照旧是 appendDefinitions 补的条目）。
        expect(collectLayoutKeys(model.layout).at(-1)).not.toBe(
            'favorite-groups'
        );
        // 通知入口保留；隐藏的 friends-locations 不出现。
        const menuKeys = collectMenuKeys(model);
        expect(menuKeys).toContain('notification');
        expect(menuKeys).not.toContain('friends-locations');
        // 已下线的探索实例条目被静默丢弃。
        expect(collectLayoutKeys(model.layout)).not.toContain(
            'explore-instances'
        );
        // 布局里没有重复 key。
        const keys = collectLayoutKeys(model.layout);
        expect(new Set(keys).size).toBe(keys.length);
    });
});

describe('stored icons', () => {
    it('maps legacy remix icons to lucide icons', async () => {
        const model = await loadStored([
            // 显式图标与该条目的默认图标不同才会落进布局，映射结果照样保留。
            { type: 'item', key: 'feed', icon: 'ri-notification-2-line' },
            {
                type: 'folder',
                id: 'legacy-folder',
                name: '旧版分组',
                icon: 'ri-star-line',
                items: [{ key: 'search', icon: 'ri-notification-2-line' }]
            }
        ]);

        expect(model.layout).toContainEqual({
            type: 'item',
            key: 'feed',
            icon: 'lucide:Bell'
        });
        expect(findFolder(model.layout, 'legacy-folder')?.icon).toBe(
            'lucide:Star'
        );
        expect(findFolder(model.layout, 'legacy-folder')?.items).toContainEqual(
            { key: 'search', icon: 'lucide:Bell' }
        );
    });

    it('keeps unknown icon keys instead of writing the fallback back', async () => {
        const model = await saveNavMenuModel({
            layout: [
                { type: 'item', key: 'feed', icon: 'ri-not-mapped-yet' },
                {
                    type: 'folder',
                    id: 'custom-folder',
                    name: '自定义',
                    icon: 'my-own-icon',
                    items: [{ key: 'search', icon: 'another-unknown-icon' }]
                }
            ],
            hiddenKeys: [],
            dashboards: [],
            t: createTranslate()
        });

        const saved = JSON.parse(String(mocks.setString.mock.calls[0][1]));
        expect(saved.layout).toContainEqual({
            type: 'item',
            key: 'feed',
            icon: 'ri-not-mapped-yet'
        });
        const folder = saved.layout.find(
            (entry: NavLayoutEntry) =>
                entry.type === 'folder' && entry.id === 'custom-folder'
        );
        expect(folder.icon).toBe('my-own-icon');
        expect(folder.items).toContainEqual({
            key: 'search',
            icon: 'another-unknown-icon'
        });
        // 渲染层仍然兜底成默认图标。
        expect(
            model.menuItems.find((item) => item.index === 'feed')?.icon
        ).toBe('lucide:Rss');
    });
});
