import configRepository from '@/repositories/configRepository';
import type { Dashboard } from '@/repositories/dashboardRepository';
import {
    DASHBOARD_NAV_KEY_PREFIX,
    DEFAULT_DASHBOARD_ICON
} from '@/shared/constants/dashboard';
import {
    DEFAULT_FOLDER_ICON,
    DEFAULT_NAV_ICON_KEY,
    normalizeNavIconKey
} from '@/shared/constants/navIcons';
import { isToolNavKey } from '@/shared/constants/tools';
import { navDefinitions } from '@/shared/constants/ui';
import {
    NAV_CUSTOMIZE_REQUESTED_EVENT,
    NAV_LAYOUT_UPDATED_EVENT,
    NAV_SHORTCUT_POSITION_LIMIT,
    NAV_SHORTCUT_REQUESTED_EVENT,
    publishNavLayoutUpdated
} from '@/shared/events/navLayoutEvents';
import { isRecord } from '@/shared/utils/record';

type TranslateKey = (key: string) => string;

/** 导航项的点击动作（路由型条目没有 action）。 */
export type NavAction =
    | { type: 'tool'; toolKey: string }
    | { type: 'direct-access' };

export type NavDefinition = {
    key: string;
    icon?: string;
    tooltip?: string;
    labelKey?: string;
    titleIsCustom?: boolean;
    isDashboard?: boolean;
    routeName?: string | null;
    routeParams?: Record<string, string>;
    path?: string;
    action?: NavAction | null;
};

type NavLayoutItem = {
    type: 'item';
    key: string;
    icon?: string;
};

export type NavFolderItem = string | { key: string; icon?: string };

type NavLayoutFolder = {
    type: 'folder';
    id: string;
    name: string;
    nameKey?: string | null;
    icon: string;
    items: NavFolderItem[];
};

export type NavLayoutEntry = NavLayoutItem | NavLayoutFolder;

export type NavMenuItem = Partial<NavDefinition> & {
    index: string;
    title?: string;
    titleIsCustom?: boolean;
    label?: string;
    children?: NavMenuItem[];
};

type MenuItem = NavMenuItem;

export type NavMenuModel = {
    definitions: NavDefinition[];
    definitionMap: Map<string, NavDefinition>;
    hiddenKeys: string[];
    layout: NavLayoutEntry[];
    defaultLayout: NavLayoutEntry[];
    menuItems: NavMenuItem[];
    // 旧版布局里存在、但当前版本没有对应功能的条目 key（迁移时被丢弃）。
    unsupportedKeys: string[];
};

export type NavShortcutEntry = {
    entry: NavMenuItem;
    position: number;
};

const NAV_CONFIG_KEY = 'VRCX_customNavMenuLayoutList';
export {
    NAV_CUSTOMIZE_REQUESTED_EVENT,
    NAV_LAYOUT_UPDATED_EVENT,
    NAV_SHORTCUT_REQUESTED_EVENT
};

/**
 * 旧版导航 key → 新版导航 key 的别名映射（迁移用）。
 *
 * `charts-instance`：旧版它就是「实例活动」图表页（VRCX-src
 * `src/shared/constants/ui.js:145` + `src/plugins/router.js:145` →
 * `views/Charts/components/InstanceActivity.vue`），新版这个页面已经移植，
 * 只是导航 key 换成了 `charts-friend-activity`（`/charts/friend-activity`）。
 * 旧布局里的这个条目按别名解析成新 key 直接可用，不算「待支持」。
 */
export const NAV_KEY_ALIASES: Readonly<Record<string, string>> = Object.freeze({
    'charts-instance': 'charts-friend-activity'
});

function resolveNavKey(key: string): string {
    return NAV_KEY_ALIASES[key] ?? key;
}

/**
 * 动作型导航项（旧版 `src/shared/constants/ui.js:180-185` 的 direct-access：
 * 图标 + tooltip / labelKey + action）。
 *
 * 新版 `shared/constants/ui.ts` 里没有它（只有快捷键注册
 * `shared/keyboard/shortcutRegistry.ts:60` 与标题栏动作），所以在模型层补齐：
 * 旧布局里的 direct-access 条目继续可用，不再算「待支持」。
 *
 * 刻意不进 `buildAppendDefinitions` —— 不会自动出现在每个人的导航里，
 * 只有布局里本来就有（或用户在自定义导航里手动加）时才出现。
 */
export const ACTION_NAV_DEFINITIONS: readonly NavDefinition[] = Object.freeze([
    {
        key: 'direct-access',
        icon: 'lucide:Compass',
        tooltip: 'prompt.direct_access_omni.header',
        labelKey: 'prompt.direct_access_omni.header',
        action: { type: 'direct-access' }
    }
]);

/**
 * 默认导航模型里的图标覆盖（按导航 key）。
 *
 * 工具条目的图标定义在 `shared/constants/tools.ts`（不在本文件的地盘），
 * 需要换默认图标时在模型层声明，load / save 两条路径都会应用；
 * 用户布局里显式存了图标的条目不受影响（显式值优先）。
 */
export const DEFAULT_NAV_ICON_OVERRIDES: Readonly<Record<string, string>> =
    Object.freeze({
        // 相册：images（两张叠放的相框）在 16px 下笔画糊成一团，
        // 换成单框的 image —— 语义仍是「照片 / 相册」，线条更干净。
        'tool-gallery': 'lucide:Image'
    });

function withDefaultIconOverrides(
    definitions: readonly NavDefinition[]
): NavDefinition[] {
    return definitions.map((definition) => {
        const icon = DEFAULT_NAV_ICON_OVERRIDES[definition.key];
        return icon ? { ...definition, icon } : definition;
    });
}

export const routePathByName = Object.freeze({
    feed: '/feed',
    'friends-locations': '/friends-locations',
    'watched-users': '/watched-users',
    'cloud-lookup': '/cloud-lookup',
    'game-log': '/game-log',
    'explore-instances': '/explore-instances',
    'instance-history': '/instance-history',
    'player-list': '/player-list',
    search: '/search',
    'browse-history': '/browse-history',
    'favorite-friends': '/favorites/friends',
    'favorite-groups': '/favorites/groups',
    'favorite-worlds': '/favorites/worlds',
    'favorite-avatars': '/favorites/avatars',
    'friend-log': '/social/friend-log',
    'friend-list': '/social/friend-list',
    'friend-avatars': '/friend-avatars',
    'friend-worlds': '/social/friend-worlds',
    'friend-groups': '/social/friend-groups',
    moderation: '/social/moderation',
    notification: '/notification',
    'my-avatars': '/my-avatars',
    activity: '/activity',
    'charts-mutual': '/charts/mutual',
    'friend-network': '/charts/friend-network',
    'charts-friend-activity': '/charts/friend-activity',
    'charts-hot-worlds': '/charts/hot-worlds',
    tools: '/tools',
    gallery: '/tools/gallery',
    inventory: '/tools/inventory',
    'screenshot-metadata': '/tools/screenshot-metadata',
    'vrchat-log': '/tools/vrchat-log',
    chatbox: '/tools/chatbox',
    'group-moderation': '/tools/group-moderation',
    'my-groups': '/tools/my-groups',
    'info-push': '/tools/info-push',
    'community-themes': '/themes',
    themes: '/themes',
    settings: '/settings'
});

function buildDashboardNavDefinitions(
    dashboards: Dashboard[] = []
): NavDefinition[] {
    return dashboards
        .filter((dashboard) => dashboard?.id)
        .map((dashboard) => ({
            key: `${DASHBOARD_NAV_KEY_PREFIX}${dashboard.id}`,
            icon: normalizeNavIconKey(dashboard.icon, DEFAULT_DASHBOARD_ICON),
            tooltip: dashboard.name || 'Dashboard',
            labelKey: dashboard.name || 'Dashboard',
            titleIsCustom: true,
            isDashboard: true,
            routeName: 'dashboard',
            routeParams: { id: dashboard.id }
        }));
}

export function createBaseDefaultNavLayout(t: TranslateKey): NavLayoutEntry[] {
    return [
        { type: 'item', key: 'feed' },
        { type: 'item', key: 'friends-locations' },
        { type: 'item', key: 'watched-users' },
        { type: 'item', key: 'cloud-lookup' },
        { type: 'item', key: 'game-log' },
        { type: 'item', key: 'instance-history' },
        { type: 'item', key: 'player-list' },
        { type: 'item', key: 'explore-instances' },
        { type: 'item', key: 'search' },
        { type: 'item', key: 'browse-history' },
        {
            type: 'folder',
            id: 'default-folder-favorites',
            nameKey: 'nav_tooltip.favorites',
            name: t('nav_tooltip.favorites'),
            icon: 'lucide:Star',
            items: [
                'favorite-friends',
                'favorite-groups',
                'favorite-worlds',
                'favorite-avatars'
            ]
        },
        {
            type: 'folder',
            id: 'default-folder-social',
            nameKey: 'nav_tooltip.social',
            name: t('nav_tooltip.social'),
            // 社交 = 人：users-round 比 contact-round（联系人卡片）语义更准，
            // 16px 下的墨迹占比也从 42% 降到 29%，和相邻条目更一致。
            // 用 round 版本而不是 users：默认布局里 friend-avatars（users）是
            // 顶层条目，撞图标更显眼；favorite-groups（users-round）收在收藏
            // 文件夹里，折叠时看不到。
            icon: 'lucide:UsersRound',
            items: ['friend-log', 'friend-list', 'moderation']
        },
        { type: 'item', key: 'notification' },
        { type: 'item', key: 'my-avatars' },
        { type: 'item', key: 'friend-avatars' },
        { type: 'item', key: 'friend-worlds' },
        { type: 'item', key: 'activity' },
        { type: 'item', key: 'charts-mutual' },
        { type: 'item', key: 'friend-network' },
        { type: 'item', key: 'charts-friend-activity' },
        { type: 'item', key: 'charts-hot-worlds' },
        { type: 'item', key: 'friend-groups' },
        { type: 'item', key: 'tools' }
    ];
}

function insertDashboardEntries(
    layout: unknown,
    dashboardDefinitions: NavDefinition[] = [],
    hiddenKeys: string[] = []
) {
    const nextLayout = Array.isArray(layout) ? [...layout] : [];
    const existingKeys = collectLayoutKeys(nextLayout);
    const hiddenSet = new Set(Array.isArray(hiddenKeys) ? hiddenKeys : []);
    const dashboardEntries = dashboardDefinitions
        .filter(
            (definition) =>
                definition?.key &&
                !existingKeys.has(definition.key) &&
                !hiddenSet.has(definition.key)
        )
        .map((definition): NavLayoutItem => ({
            type: 'item',
            key: definition.key
        }));

    if (!dashboardEntries.length) {
        return nextLayout;
    }

    return [...nextLayout, ...dashboardEntries];
}

function createNavDefinitionMap(
    definitions: NavDefinition[] = []
): Map<string, NavDefinition> {
    return new Map(
        definitions
            .filter((definition) => definition?.key)
            .map((definition) => [definition.key, definition])
    );
}

function collectLayoutKeys(layout: unknown) {
    const keys = new Set<string>();
    if (!Array.isArray(layout)) {
        return keys;
    }
    for (const entry of layout) {
        if (!isRecord(entry)) {
            continue;
        }
        if (entry.type === 'item' && typeof entry.key === 'string') {
            keys.add(entry.key);
        } else if (entry.type === 'folder' && Array.isArray(entry.items)) {
            for (const item of entry.items) {
                const key = getFolderItemKey(item);
                if (key) {
                    keys.add(key);
                }
            }
        }
    }
    return keys;
}

function getFolderItemKey(item: unknown): string {
    return typeof item === 'string'
        ? item
        : isRecord(item) && typeof item.key === 'string'
          ? item.key
          : '';
}

function getFolderItemIcon(item: unknown) {
    return isRecord(item) ? item.icon : undefined;
}

function isDefaultChartsFolder(entry: unknown) {
    if (!isRecord(entry)) {
        return false;
    }
    return (
        entry.id === 'default-folder-charts' ||
        entry.nameKey === 'nav_tooltip.charts'
    );
}

function normalizeHiddenKeys(
    hiddenKeys: unknown,
    definitionMap: Map<string, NavDefinition>
) {
    const seen = new Set<string>();
    const normalized: string[] = [];
    if (!Array.isArray(hiddenKeys)) {
        return normalized;
    }
    for (const key of hiddenKeys) {
        if (typeof key !== 'string' || !key) {
            continue;
        }
        // 旧 key 按别名解析（charts-instance → charts-friend-activity）。
        const resolvedKey = resolveNavKey(key);
        if (seen.has(resolvedKey) || !definitionMap.has(resolvedKey)) {
            continue;
        }
        seen.add(resolvedKey);
        normalized.push(resolvedKey);
    }
    return normalized;
}

function buildAppendDefinitions(
    baseDefinitions: NavDefinition[],
    dashboardDefinitions: NavDefinition[],
    layout: unknown,
    hiddenKeys: unknown
) {
    const keysInLayout = collectLayoutKeys(layout);
    const hiddenSet = new Set(Array.isArray(hiddenKeys) ? hiddenKeys : []);
    const visibleBaseDefinitions = baseDefinitions.filter(
        (definition) =>
            !isToolNavKey(definition.key) || keysInLayout.has(definition.key)
    );
    const visibleDashboardDefinitions = dashboardDefinitions.filter(
        (definition) =>
            keysInLayout.has(definition.key) || hiddenSet.has(definition.key)
    );
    return [...visibleBaseDefinitions, ...visibleDashboardDefinitions];
}

type SanitizedNavLayout = {
    layout: NavLayoutEntry[];
    unsupportedKeys: string[];
};

function sanitizeNavLayout({
    layout,
    hiddenKeys,
    definitions,
    appendDefinitions,
    t
}: {
    layout: unknown;
    hiddenKeys?: unknown;
    definitions: NavDefinition[];
    appendDefinitions: NavDefinition[];
    t: TranslateKey;
}): SanitizedNavLayout {
    const definitionMap = createNavDefinitionMap(definitions);
    const hiddenSet = new Set(normalizeHiddenKeys(hiddenKeys, definitionMap));
    const usedKeys = new Set<string>();
    const normalized: NavLayoutEntry[] = [];
    // 从旧版迁移过来的布局可能带有当前版本没有的条目 key，这些条目会被直接丢弃。
    // 这里把它们收集起来，交给侧栏渲染「待支持」提示，避免静默消失。
    const unsupportedKeys: string[] = [];
    const unsupportedSet = new Set<string>();
    const recordUnsupportedKey = (key: string) => {
        if (unsupportedSet.has(key)) {
            return;
        }
        unsupportedSet.add(key);
        unsupportedKeys.push(key);
    };
    // 仪表板是动态内容：已删除仪表板残留的 key 不属于「未支持功能」，不计入提示。
    const isUnsupportedKey = (key: string) =>
        !definitionMap.has(key) && !key.startsWith(DASHBOARD_NAV_KEY_PREFIX);

    const appendItemEntry = (
        key: unknown,
        target: NavLayoutEntry[] = normalized,
        sourceEntry: unknown = null
    ) => {
        const rawKey = typeof key === 'string' ? key : '';
        // 旧版 key 先按别名解析（charts-instance → charts-friend-activity）。
        const resolvedKey = resolveNavKey(rawKey);
        if (
            !resolvedKey ||
            usedKeys.has(resolvedKey) ||
            hiddenSet.has(resolvedKey) ||
            !definitionMap.has(resolvedKey)
        ) {
            // 「待支持」提示里显示用户布局里的原 key（可读名映射吃原 key）。
            if (rawKey && isUnsupportedKey(resolvedKey)) {
                recordUnsupportedKey(rawKey);
            }
            return;
        }
        const definition = definitionMap.get(resolvedKey);
        const defaultIcon = normalizeNavIconKey(
            definition?.icon,
            DEFAULT_NAV_ICON_KEY
        );
        const icon = normalizeNavIconKey(
            isRecord(sourceEntry) ? sourceEntry.icon : undefined,
            defaultIcon
        );
        const entry: NavLayoutItem = { type: 'item', key: resolvedKey };
        if (icon && icon !== defaultIcon) {
            entry.icon = icon;
        }
        target.push(entry);
        usedKeys.add(resolvedKey);
    };

    if (Array.isArray(layout)) {
        for (const entry of layout) {
            if (!isRecord(entry)) {
                continue;
            }
            if (entry.type === 'item') {
                appendItemEntry(entry.key, normalized, entry);
                continue;
            }

            if (entry.type === 'folder') {
                if (isDefaultChartsFolder(entry)) {
                    const items = Array.isArray(entry.items) ? entry.items : [];
                    for (const item of items) {
                        appendItemEntry(getFolderItemKey(item));
                    }
                    continue;
                }

                const folderItems: NavFolderItem[] = [];
                const items = Array.isArray(entry.items) ? entry.items : [];
                for (const item of items) {
                    const rawKey = getFolderItemKey(item);
                    // 旧版 key 先按别名解析（charts-instance → charts-friend-activity）。
                    const key = resolveNavKey(rawKey);
                    if (
                        !key ||
                        usedKeys.has(key) ||
                        hiddenSet.has(key) ||
                        !definitionMap.has(key)
                    ) {
                        if (rawKey && isUnsupportedKey(key)) {
                            recordUnsupportedKey(rawKey);
                        }
                        continue;
                    }
                    const definition = definitionMap.get(key);
                    const defaultIcon = normalizeNavIconKey(
                        definition?.icon,
                        DEFAULT_NAV_ICON_KEY
                    );
                    const icon = normalizeNavIconKey(
                        getFolderItemIcon(item),
                        defaultIcon
                    );
                    folderItems.push(
                        icon && icon !== defaultIcon ? { key, icon } : key
                    );
                    usedKeys.add(key);
                }
                if (folderItems.length) {
                    const nameKey =
                        typeof entry.nameKey === 'string'
                            ? entry.nameKey
                            : null;
                    const fallbackName =
                        typeof entry.name === 'string' ? entry.name : '';
                    // 旧版布局的 nameKey 在当前语言包里可能不存在，i18next 缺键时会原样返回键名。
                    // 这种情况下回落到保存的原始名称，避免文件夹名显示成裸键名（如 nav_tooltip.dlc）。
                    const translatedName = nameKey ? t(nameKey) : '';
                    normalized.push({
                        type: 'folder',
                        id:
                            (typeof entry.id === 'string' && entry.id) ||
                            `nav-folder-${Math.random().toString(36).slice(2, 8)}`,
                        name:
                            translatedName && translatedName !== nameKey
                                ? translatedName
                                : fallbackName,
                        nameKey,
                        icon: normalizeNavIconKey(
                            entry.icon,
                            DEFAULT_FOLDER_ICON
                        ),
                        items: folderItems
                    });
                }
            }
        }
    }

    for (const definition of appendDefinitions) {
        appendItemEntry(definition.key);
    }

    return { layout: normalized, unsupportedKeys };
}

function buildMenuItems(
    layout: NavLayoutEntry[],
    definitionMap: Map<string, NavDefinition>,
    t: TranslateKey
): MenuItem[] {
    const items: MenuItem[] = [];
    for (const entry of layout || []) {
        if (entry.type === 'item') {
            const definition = definitionMap.get(entry.key);
            if (definition) {
                items.push({
                    ...definition,
                    icon: normalizeNavIconKey(
                        entry.icon,
                        definition.icon || DEFAULT_NAV_ICON_KEY
                    ),
                    index: definition.key,
                    title: definition.tooltip || definition.labelKey,
                    titleIsCustom: Boolean(
                        definition.titleIsCustom || definition.isDashboard
                    )
                });
            }
            continue;
        }

        if (entry.type === 'folder') {
            const children = (entry.items || [])
                .map((item): NavMenuItem | null => {
                    const key = getFolderItemKey(item);
                    const definition = definitionMap.get(key);
                    if (!definition) {
                        return null;
                    }
                    return {
                        ...definition,
                        icon: normalizeNavIconKey(
                            getFolderItemIcon(item),
                            definition.icon || DEFAULT_NAV_ICON_KEY
                        ),
                        label: definition.labelKey,
                        index: definition.key,
                        titleIsCustom: Boolean(
                            definition.titleIsCustom || definition.isDashboard
                        )
                    };
                })
                .filter((child): child is NavMenuItem => child !== null);
            if (children.length) {
                items.push({
                    index: entry.id,
                    icon: normalizeNavIconKey(entry.icon, DEFAULT_FOLDER_ICON),
                    title:
                        entry.name?.trim() ||
                        t('nav_menu.custom_nav.folder_name_placeholder'),
                    titleIsCustom: true,
                    children
                });
            }
        }
    }
    return items;
}

export function getNavShortcutEntries(
    menuItems: readonly NavMenuItem[]
): NavShortcutEntry[] {
    const shortcutEntries: NavShortcutEntry[] = [];
    for (const item of menuItems) {
        for (const entry of item.children ?? [item]) {
            shortcutEntries.push({
                entry,
                position: shortcutEntries.length + 1
            });
            if (shortcutEntries.length === NAV_SHORTCUT_POSITION_LIMIT) {
                return shortcutEntries;
            }
        }
    }
    return shortcutEntries;
}

export async function loadNavMenuModel({
    dashboards,
    notificationLayout,
    t
}: {
    dashboards?: Dashboard[];
    notificationLayout?: string;
    t: TranslateKey;
}) {
    const dashboardDefinitions = buildDashboardNavDefinitions(dashboards);
    const definitions = withDefaultIconOverrides([
        ...navDefinitions,
        // 动作型导航项（direct-access）：进 definitions（可解析 / 可隐藏 / 可在
        // 自定义导航里手动添加），但刻意不进 appendDefinitions（不会自动出现）。
        ...ACTION_NAV_DEFINITIONS,
        ...dashboardDefinitions
    ]);
    const definitionMap = createNavDefinitionMap(definitions);
    const defaultLayout = insertDashboardEntries(
        createBaseDefaultNavLayout(t),
        dashboardDefinitions
    );

    let layout: unknown = defaultLayout;
    let hiddenKeys: string[] = [];
    const storedValue = await configRepository.getString(NAV_CONFIG_KEY, '');

    if (storedValue) {
        try {
            const parsed: unknown = JSON.parse(storedValue);
            if (Array.isArray(parsed)) {
                layout = insertDashboardEntries(parsed, dashboardDefinitions);
            } else if (isRecord(parsed) && Array.isArray(parsed.layout)) {
                hiddenKeys = Array.isArray(parsed.hiddenKeys)
                    ? parsed.hiddenKeys.filter(
                          (key): key is string =>
                              typeof key === 'string' && !isToolNavKey(key)
                      )
                    : [];
                layout = insertDashboardEntries(
                    parsed.layout,
                    dashboardDefinitions,
                    hiddenKeys
                );
            }
        } catch {
            layout = defaultLayout;
            hiddenKeys = [];
        }
    }

    // 旧版布局里的隐藏 key 先归一化（别名解析 + 丢掉已不存在的定义），
    // 与 saveNavMenuModel 返回的形状保持一致 —— 自定义导航对话框拿到的
    // hiddenKeys 必须都能在 definitions 里找到。
    const normalizedHiddenKeys = normalizeHiddenKeys(hiddenKeys, definitionMap);
    const { layout: sanitizedLayout, unsupportedKeys } = sanitizeNavLayout({
        layout,
        hiddenKeys: normalizedHiddenKeys,
        definitions,
        appendDefinitions: buildAppendDefinitions(
            navDefinitions,
            dashboardDefinitions,
            layout,
            normalizedHiddenKeys
        ),
        t
    });

    let menuItems = buildMenuItems(sanitizedLayout, definitionMap, t);
    if (notificationLayout === 'notification-center') {
        menuItems = menuItems
            .map((item) =>
                item.children
                    ? {
                          ...item,
                          children: item.children.filter(
                              (child) => child.index !== 'notification'
                          )
                      }
                    : item
            )
            .filter(
                (item) =>
                    item.index !== 'notification' &&
                    (!item.children || item.children.length)
            );
    }

    return {
        definitions,
        definitionMap,
        hiddenKeys: normalizedHiddenKeys,
        layout: sanitizedLayout,
        defaultLayout,
        menuItems,
        unsupportedKeys
    };
}

export async function saveNavMenuModel({
    layout,
    hiddenKeys = [],
    dashboards,
    notificationLayout,
    t
}: {
    layout: unknown;
    hiddenKeys?: unknown;
    dashboards?: Dashboard[];
    notificationLayout?: string;
    t: TranslateKey;
}) {
    const dashboardDefinitions = buildDashboardNavDefinitions(dashboards);
    const definitions = withDefaultIconOverrides([
        ...navDefinitions,
        // 动作型导航项（direct-access）：进 definitions（可解析 / 可隐藏 / 可在
        // 自定义导航里手动添加），但刻意不进 appendDefinitions（不会自动出现）。
        ...ACTION_NAV_DEFINITIONS,
        ...dashboardDefinitions
    ]);
    const definitionMap = createNavDefinitionMap(definitions);
    const normalizedHiddenKeys = normalizeHiddenKeys(
        (Array.isArray(hiddenKeys) ? hiddenKeys : []).filter(
            (key): key is string =>
                typeof key === 'string' && !isToolNavKey(key)
        ),
        definitionMap
    );
    const { layout: sanitizedLayout, unsupportedKeys } = sanitizeNavLayout({
        layout,
        hiddenKeys: normalizedHiddenKeys,
        definitions,
        appendDefinitions: buildAppendDefinitions(
            navDefinitions,
            dashboardDefinitions,
            layout,
            normalizedHiddenKeys
        ),
        t
    });

    await configRepository.setString(
        NAV_CONFIG_KEY,
        JSON.stringify({
            layout: sanitizedLayout,
            hiddenKeys: normalizedHiddenKeys
        })
    );
    publishNavLayoutUpdated();

    let menuItems = buildMenuItems(sanitizedLayout, definitionMap, t);
    if (notificationLayout === 'notification-center') {
        menuItems = menuItems
            .map((item) =>
                item.children
                    ? {
                          ...item,
                          children: item.children.filter(
                              (child) => child.index !== 'notification'
                          )
                      }
                    : item
            )
            .filter(
                (item) =>
                    item.index !== 'notification' &&
                    (!item.children || item.children.length)
            );
    }

    return {
        definitions,
        definitionMap,
        hiddenKeys: normalizedHiddenKeys,
        layout: sanitizedLayout,
        defaultLayout: insertDashboardEntries(
            createBaseDefaultNavLayout(t),
            dashboardDefinitions,
            normalizedHiddenKeys
        ),
        menuItems,
        unsupportedKeys
    };
}

export function getPathForNavEntry(entry: NavDefinition | MenuItem | null) {
    if (!entry) {
        return '';
    }
    if (entry.routeName === 'dashboard' && entry.routeParams?.id) {
        return `/dashboard/${entry.routeParams.id}`;
    }
    if (entry.routeName) {
        const routePaths: Record<string, string> = routePathByName;
        const routePath = routePaths[entry.routeName];
        if (routePath) {
            return routePath;
        }
    }
    return entry.path || '';
}
