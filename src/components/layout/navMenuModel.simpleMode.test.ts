import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SIMPLE_MODE_HIDDEN_NAV_KEYS } from '@/shared/constants/ui';

import { loadNavMenuModel, saveNavMenuModel } from './navMenuModel';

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
const t = (key: string) => key;

type LoadedModel = Awaited<ReturnType<typeof loadNavMenuModel>>;

function collectMenuKeys(model: LoadedModel): string[] {
    const keys: string[] = [];
    for (const item of model.menuItems) {
        if (item.children?.length) {
            for (const child of item.children) {
                keys.push(child.index);
            }
            continue;
        }
        keys.push(item.index);
    }
    return keys;
}

describe('navMenuModel simple mode', () => {
    beforeEach(() => {
        mocks.getString.mockReset();
        mocks.setString.mockReset();
        mocks.setString.mockResolvedValue(undefined);
    });

    it('hides every low-frequency entry and keeps the core ones', async () => {
        mocks.getString.mockResolvedValue('');

        const model = await loadNavMenuModel({
            dashboards: [],
            simpleMode: true,
            t
        });
        const keys = collectMenuKeys(model);

        for (const key of SIMPLE_MODE_HIDDEN_NAV_KEYS) {
            expect(keys).not.toContain(key);
        }
        expect(keys).toEqual(
            expect.arrayContaining([
                'feed',
                'friends-locations',
                'player-list',
                'search',
                'friend-list',
                'friend-log',
                'notification',
                'tools'
            ])
        );
        // 收藏文件夹四项全被隐藏 → 空文件夹整只丢掉。
        expect(
            model.menuItems.some(
                (item) => item.index === 'default-folder-favorites'
            )
        ).toBe(false);
        // 社交文件夹只少 moderation，剩下两项原样保留。
        const socialFolder = model.menuItems.find(
            (item) => item.index === 'default-folder-social'
        );
        expect(socialFolder?.children?.map((child) => child.index)).toEqual([
            'friend-log',
            'friend-list'
        ]);
    });

    it('filters at render time only: hiddenKeys and the saved layout stay untouched', async () => {
        mocks.getString.mockResolvedValue('');

        const model = await loadNavMenuModel({
            dashboards: [],
            simpleMode: true,
            t
        });

        expect(model.hiddenKeys).toEqual([]);
        // layout 仍然是完整的默认布局（切回完整模式原样恢复）。
        expect(model.layout).toContainEqual({ type: 'item', key: 'game-log' });
        expect(
            model.layout.some(
                (entry) =>
                    entry.type === 'folder' &&
                    entry.id === 'default-folder-favorites'
            )
        ).toBe(true);
        expect(model.unsupportedKeys).toEqual([]);
    });

    it('matches today exactly when simple mode is off', async () => {
        mocks.getString.mockResolvedValue('');

        const full = await loadNavMenuModel({ dashboards: [], t });
        const explicitOff = await loadNavMenuModel({
            dashboards: [],
            simpleMode: false,
            t
        });

        expect(collectMenuKeys(explicitOff)).toEqual(collectMenuKeys(full));
        const keys = collectMenuKeys(full);
        for (const key of SIMPLE_MODE_HIDDEN_NAV_KEYS) {
            expect(keys).toContain(key);
        }
    });

    it('keeps manually hidden entries hidden in both modes', async () => {
        mocks.getString.mockResolvedValue(
            JSON.stringify({
                layout: [
                    { type: 'item', key: 'feed' },
                    { type: 'item', key: 'search' },
                    { type: 'item', key: 'game-log' }
                ],
                hiddenKeys: ['search']
            })
        );

        const simple = await loadNavMenuModel({
            dashboards: [],
            simpleMode: true,
            t
        });
        const full = await loadNavMenuModel({ dashboards: [], t });

        expect(simple.hiddenKeys).toEqual(['search']);
        expect(full.hiddenKeys).toEqual(['search']);
        // 手工隐藏的 search 在两种模式下都不出现…
        expect(collectMenuKeys(simple)).not.toContain('search');
        expect(collectMenuKeys(full)).not.toContain('search');
        // …简洁模式只是额外少掉 game-log，feed 照旧。
        expect(collectMenuKeys(simple)).toContain('feed');
        expect(collectMenuKeys(simple)).not.toContain('game-log');
        expect(collectMenuKeys(full)).toContain('feed');
        expect(collectMenuKeys(full)).toContain('game-log');
    });

    it('keeps user dashboards and pinned tools visible in simple mode', async () => {
        mocks.getString.mockResolvedValue(
            JSON.stringify([
                { type: 'item', key: 'feed' },
                { type: 'item', key: 'dashboard-abc' },
                { type: 'item', key: 'tool-gallery' },
                { type: 'item', key: 'direct-access' }
            ])
        );

        const model = await loadNavMenuModel({
            dashboards: [
                {
                    id: 'abc',
                    name: '我的仪表板'
                } as never
            ],
            simpleMode: true,
            t
        });
        const keys = collectMenuKeys(model);

        expect(keys).toEqual(
            expect.arrayContaining([
                'feed',
                'dashboard-abc',
                'tool-gallery',
                'direct-access'
            ])
        );
        for (const key of SIMPLE_MODE_HIDDEN_NAV_KEYS) {
            expect(keys).not.toContain(key);
        }
    });

    it('never persists the simple-mode filtering when saving a layout', async () => {
        const layout = [
            { type: 'item', key: 'feed' },
            { type: 'item', key: 'game-log' }
        ];

        const model = await saveNavMenuModel({
            layout,
            hiddenKeys: [],
            dashboards: [],
            simpleMode: true,
            t
        });

        expect(mocks.setString).toHaveBeenCalledTimes(1);
        const saved = JSON.parse(String(mocks.setString.mock.calls[0][1]));
        // 落库内容不受简洁模式影响：hiddenKeys 为空、被隐藏的条目仍在布局里。
        expect(saved.hiddenKeys).toEqual([]);
        expect(saved.layout).toContainEqual({ type: 'item', key: 'feed' });
        expect(saved.layout).toContainEqual({ type: 'item', key: 'game-log' });
        // 渲染结果照样过滤。
        expect(collectMenuKeys(model)).toContain('feed');
        expect(collectMenuKeys(model)).not.toContain('game-log');
    });
});
