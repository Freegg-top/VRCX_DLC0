// 频道的路由与导航注册（纯数据，不需要 DOM）。
//
// 放在 `shell/` 下：它检查的是频道外壳依赖的几处注册（路由表、导航定义、默认布局、
// 简洁模式、右栏白名单），这些文件本身在 `app/`、`components/layout/`、`shared/` 里，
// 这里只读不写。

import { beforeEach, describe, expect, it, vi } from 'vitest';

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

import { protectedRoutes } from '@/app/routes';
import {
    createBaseDefaultNavLayout,
    getPathForNavEntry,
    loadNavMenuModel,
    routePathByName
} from '@/components/layout/navMenuModel';
import { isSidePanelForcedHiddenPath } from '@/components/layout/sidePanelRoutes';
import {
    navDefinitions,
    SIMPLE_MODE_HIDDEN_NAV_KEYS
} from '@/shared/constants/ui';

const t = (key: string) => key;

type RouteLike = {
    path?: string;
    titleKey?: string;
    element?: { props?: { to?: string } };
};

function collectMenuKeys(
    model: Awaited<ReturnType<typeof loadNavMenuModel>>
): string[] {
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

beforeEach(() => {
    mocks.getString.mockReset();
    mocks.setString.mockReset();
    mocks.getString.mockResolvedValue('');
});

describe('频道路由', () => {
    it('注册了频道页与放映厅页', () => {
        const channelRoute = protectedRoutes.find(
            (route: RouteLike) => route.path === '/channel'
        );
        const cinemaRoute = protectedRoutes.find(
            (route: RouteLike) => route.path === '/channel/cinema'
        );

        expect(channelRoute?.titleKey).toBe('view.channel.common.channel');
        expect(cinemaRoute?.titleKey).toBe('view.channel.common.cinema');
        // 都是真正的页面，不是跳转。
        expect(channelRoute?.element?.props?.to).toBeUndefined();
        expect(cinemaRoute?.element?.props?.to).toBeUndefined();
    });
});

describe('频道导航入口', () => {
    it('只有一个入口：定义排在网易云之后', () => {
        const keys = navDefinitions.map((definition) => definition.key);
        const index = keys.indexOf('channel');

        expect(index).toBeGreaterThan(-1);
        expect(keys[index - 1]).toBe('netease-music');
        expect(keys.filter((key) => key === 'channel')).toHaveLength(1);
        expect(navDefinitions[index]).toMatchObject({
            icon: 'lucide:Hash',
            tooltip: 'nav_tooltip.channel',
            labelKey: 'nav_tooltip.channel',
            routeName: 'channel'
        });
    });

    it('路由名映射到 /channel', () => {
        expect(routePathByName.channel).toBe('/channel');
        expect(
            getPathForNavEntry({ key: 'channel', routeName: 'channel' })
        ).toBe('/channel');
    });

    it('默认布局：顶层条目，紧跟「我的收藏」文件夹，不进任何文件夹', () => {
        const layout = createBaseDefaultNavLayout(t);
        // B 站收藏和网易云歌单收在「我的收藏」文件夹里，频道是它后面的第一个顶层条目
        const folderIndex = layout.findIndex(
            (entry) =>
                entry.type === 'folder' &&
                entry.items.some((item) =>
                    typeof item === 'string'
                        ? item === 'netease-music'
                        : item.key === 'netease-music'
                )
        );

        expect(folderIndex).toBeGreaterThan(-1);
        expect(layout[folderIndex + 1]).toEqual({
            type: 'item',
            key: 'channel'
        });
        for (const entry of layout) {
            if (entry.type === 'folder') {
                const folderKeys = entry.items.map((item) =>
                    typeof item === 'string' ? item : item.key
                );
                expect(folderKeys).not.toContain('channel');
            }
        }
    });

    it('完整模式下出现在导航里，简洁模式下隐藏', async () => {
        const full = await loadNavMenuModel({ dashboards: [], t });
        expect(collectMenuKeys(full)).toContain('channel');

        expect(SIMPLE_MODE_HIDDEN_NAV_KEYS).toContain('channel');
        const simple = await loadNavMenuModel({
            dashboards: [],
            simpleMode: true,
            t
        });
        expect(collectMenuKeys(simple)).not.toContain('channel');
    });

    it('已经存过自定义布局的用户也会补上这个入口', async () => {
        mocks.getString.mockResolvedValue(
            JSON.stringify([{ type: 'item', key: 'feed' }])
        );
        const model = await loadNavMenuModel({ dashboards: [], t });

        expect(collectMenuKeys(model)).toContain('channel');
        expect(model.unsupportedKeys).toEqual([]);
    });
});

describe('右栏（好友侧栏）白名单', () => {
    it('放映厅与频道页都强制收起，其它页面跟随用户的全局开关', () => {
        expect(isSidePanelForcedHiddenPath('/channel/cinema')).toBe(true);
        expect(isSidePanelForcedHiddenPath('/channel/cinema/anything')).toBe(
            true
        );
        // 使用频道功能时同样收起好友侧栏。
        expect(isSidePanelForcedHiddenPath('/channel')).toBe(true);
        // 只是前缀相同、不是子路径：不能被误伤。
        expect(isSidePanelForcedHiddenPath('/channel-other')).toBe(false);
        expect(isSidePanelForcedHiddenPath('/feed')).toBe(false);
    });
});
