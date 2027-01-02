import configRepository from '@/repositories/configRepository';
import type { Dashboard } from '@/repositories/dashboardRepository';
import {
    DASHBOARD_NAV_KEY_PREFIX,
    DEFAULT_DASHBOARD_ICON
} from '@/shared/constants/dashboard';
import {
    DEFAULT_FOLDER_ICON,
    DEFAULT_NAV_ICON_KEY,
    normalizeNavIconKey,
    sanitizeStoredNavIconKey
} from '@/shared/constants/navIcons';
import { isToolNavKey } from '@/shared/constants/tools';
import {
    navDefinitions,
    SIMPLE_MODE_HIDDEN_NAV_KEYS
} from '@/shared/constants/ui';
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

/**
 * 有意移除的导航入口。
 *
 * - `instance-history`（房间历史）已并入 `charts-friend-activity`（好友的活动记录，
 *   同一个页面组件）（2026-12-14 用户定案）；
 * - `explore-instances`（探索实例）：功能已下线，搜索页的「探索」页签
 *   （热门 / 发现）覆盖同一需求（2026-12-14 用户定案）；
 * - `video-live-parse`（视频/直播解析）与 `music-parse`（歌单/单曲解析）：两个页面
 *   已删除，改由小B站 / 网易云页头的「解析链接」弹窗承担（2026-12-18 用户定案）。
 *
 * 旧布局里残留的这些 key 静默丢弃，**不进「待支持」提示**——提示文案对主动删除的
 * 入口有误导性。
 */
export const REMOVED_NAV_KEYS: ReadonlySet<string> = new Set([
    'instance-history',
    'explore-instances',
    'video-live-parse',
    'music-parse'
]);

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

/**
 * 默认导航模型里的文案覆盖（按导航 key，值是语言包 key）。
 *
 * 与图标覆盖同理：只改模型层给的默认文案，用户在自定义导航里存的名字不受影响。
 */
export const DEFAULT_NAV_LABEL_KEY_OVERRIDES: Readonly<Record<string, string>> =
    Object.freeze({
        // 通知入口沿用导航定义自带的 `nav_tooltip.notification`（「通知」）。
        // 2026-12-14 用户定案：左侧入口叫「通知」，不叫「通知中心」。
    });

export const FAVORITES_NAV_FOLDER_ID = 'default-folder-favorites';
export const CHARTS_NAV_FOLDER_ID = 'default-folder-charts';
export const DLC_NAV_FOLDER_ID = 'default-folder-dlc';
export const MEDIA_NAV_FOLDER_ID = 'default-folder-my-collections';

const FAVORITES_FOLDER_NAME_KEY = 'nav_tooltip.favorites';
const CHARTS_FOLDER_NAME_KEY = 'nav_tooltip.charts';
const MEDIA_FOLDER_NAME_KEY = 'nav_tooltip.my_collections';

/**
 * DLC 文件夹名：旧版语言包里 `nav_tooltip.dlc` 的值就是字面量「DLC」，新版没有
 * 这个键，所以不挂 nameKey（挂上会在缺键时把文件夹名显示成裸键名）。
 */
const DLC_FOLDER_NAME = 'DLC';

/** 收藏文件夹的完整子项（按默认布局的顺序），缺的会被补进已有收藏文件夹。 */
export const FAVORITE_NAV_KEYS: readonly string[] = Object.freeze([
    'favorite-friends',
    'favorite-groups',
    'favorite-worlds',
    'favorite-avatars'
]);

/** 图表文件夹子项（旧版 `default-folder-charts` 的三条）。 */
export const CHARTS_NAV_KEYS: readonly string[] = Object.freeze([
    'charts-friend-activity',
    'charts-mutual',
    'charts-hot-worlds'
]);

/**
 * DLC 文件夹子项：旧版 `DLC_NAV_KEYS` 的口径，去掉 `charts-friend-activity`
 * —— 新版它归【图表】文件夹（旧版靠 `charts-instance` 这个不同 key 并存，
 * 新版两者是别名，只能留一份），布局净化会按出现顺序去重。
 *
 * `mini-bili` 与 `netease-music` **不在**这里：它们收在紧跟 DLC 后面的
 * 「我的收藏」文件夹（`MEDIA_NAV_KEYS`）里，不再作为侧栏顶层独立入口。
 *
 * 旧版的 `video-live-parse` / `music-parse` 已随两个解析页面一起删除（解析改用
 * 页头的「解析链接」弹窗），不在这里，也不再回填进旧布局。
 */
export const DLC_NAV_KEYS: readonly string[] = Object.freeze([
    'friend-network',
    'friend-avatars',
    'friend-worlds',
    'friend-groups',
    'watched-users',
    'cloud-lookup',
    'media-library'
]);

/** 「我的收藏」文件夹子项：登录自己的 B 站 / 网易云账号后查看自己的收藏。 */
export const MEDIA_NAV_KEYS: readonly string[] = Object.freeze([
    'mini-bili',
    'netease-music'
]);

function withDefaultIconOverrides(
    definitions: readonly NavDefinition[]
): NavDefinition[] {
    return definitions.map((definition) => {
        const icon = DEFAULT_NAV_ICON_OVERRIDES[definition.key];
        const labelKey = DEFAULT_NAV_LABEL_KEY_OVERRIDES[definition.key];
        if (!icon && !labelKey) {
            return definition;
        }
        return {
            ...definition,
            ...(icon ? { icon } : {}),
            // tooltip / labelKey 一起换：侧栏标题、文件夹子项文案、自定义导航
            // 对话框的条目名都走这两个字段。
            ...(labelKey ? { tooltip: labelKey, labelKey } : {})
        };
    });
}

export const routePathByName = Object.freeze({
    feed: '/feed',
    'friends-locations': '/friends-locations',
    'watched-users': '/watched-users',
    'cloud-lookup': '/cloud-lookup',
    'media-library': '/media-library',
    'mini-bili': '/mini-bili',
    'netease-music': '/netease-music',
    channel: '/channel',
    'game-log': '/game-log',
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
        { type: 'item', key: 'game-log' },
        { type: 'item', key: 'player-list' },
        {
            type: 'folder',
            id: DLC_NAV_FOLDER_ID,
            nameKey: null,
            name: DLC_FOLDER_NAME,
            icon: 'lucide:Sparkles',
            items: [...DLC_NAV_KEYS]
        },
        // 「我的收藏」：B 站收藏 / 网易云歌单，紧跟 DLC 文件夹，作为靠下的次级分组。
        {
            type: 'folder',
            id: MEDIA_NAV_FOLDER_ID,
            nameKey: MEDIA_FOLDER_NAME_KEY,
            name: t(MEDIA_FOLDER_NAME_KEY),
            icon: 'lucide:Heart',
            items: [...MEDIA_NAV_KEYS]
        },
        { type: 'item', key: 'channel' },
        { type: 'item', key: 'search' },
        { type: 'item', key: 'browse-history' },
        {
            type: 'folder',
            id: FAVORITES_NAV_FOLDER_ID,
            nameKey: FAVORITES_FOLDER_NAME_KEY,
            name: t(FAVORITES_FOLDER_NAME_KEY),
            icon: 'lucide:Star',
            items: [...FAVORITE_NAV_KEYS]
        },
        {
            type: 'folder',
            id: 'default-folder-social',
            nameKey: 'nav_tooltip.social',
            name: t('nav_tooltip.social'),
            // 社交 = 人：users-round 比 contact-round（联系人卡片）语义更准，
            // 16px 下的墨迹占比也从 42% 降到 29%，和相邻条目更一致。
            // 用 round 版本而不是 users：默认布局里 friend-avatars（users）收在
            // DLC 文件夹里、折叠时看不到；favorite-groups（users-round）收在收藏
            // 文件夹里，折叠时同样看不到。
            icon: 'lucide:UsersRound',
            items: ['friend-log', 'friend-list', 'moderation']
        },
        { type: 'item', key: 'notification' },
        { type: 'item', key: 'my-avatars' },
        { type: 'item', key: 'activity' },
        {
            type: 'folder',
            id: CHARTS_NAV_FOLDER_ID,
            nameKey: CHARTS_FOLDER_NAME_KEY,
            name: t(CHARTS_FOLDER_NAME_KEY),
            icon: 'lucide:ChartBar',
            items: [...CHARTS_NAV_KEYS]
        },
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

function isFavoritesFolder(entry: NavLayoutEntry) {
    return (
        entry.type === 'folder' &&
        (entry.id === FAVORITES_NAV_FOLDER_ID ||
            entry.nameKey === FAVORITES_FOLDER_NAME_KEY)
    );
}

type NavFolderSpec = {
    id: string;
    nameKey: string | null;
    name: string;
    icon: string;
    keys: readonly string[];
    /** 补建文件夹时优先紧跟在这个文件夹后面（找不到时才回落到第一条被收拢条目的位置）。 */
    anchorAfterFolderId?: string;
};

/**
 * 「布局里已经有这个文件夹」的统一识别口径（id 优先，其次 nameKey）。
 *
 * `ensureNavFolder`（补建）与 `withDlcFolderSync`（收纳 / 回填）共用它，
 * 两处认文件夹的方式必须完全一致，否则会出现「补建一个、收纳又找另一个」。
 */
function isNavFolderSpec(entry: NavLayoutEntry, spec: NavFolderSpec) {
    return (
        entry.type === 'folder' &&
        (entry.id === spec.id ||
            (spec.nameKey !== null && entry.nameKey === spec.nameKey))
    );
}

type SanitizeContext = {
    hiddenSet: ReadonlySet<string>;
    definitionMap: Map<string, NavDefinition>;
    /** 布局里已经占用的 key（文件夹补建 / 回填后要同步更新，避免被追加到末尾）。 */
    usedKeys: Set<string>;
};

/**
 * 收藏文件夹回填：布局里已经有收藏文件夹时，把缺失（且没被隐藏）的 `favorite-*`
 * 补进这个文件夹，而不是让 `buildAppendDefinitions` 把它们追加到侧栏最底部。
 *
 * 现有子项的相对顺序不动；补进来的 key 按默认布局的顺序插到合适位置
 * （例如 friends / worlds / avatars 会补成 friends / groups / worlds / avatars）。
 */
function withFavoritesBackfill(
    folder: NavLayoutFolder,
    { hiddenSet, definitionMap, usedKeys }: SanitizeContext
): NavLayoutFolder {
    const missing = FAVORITE_NAV_KEYS.filter(
        (key) =>
            !usedKeys.has(key) && !hiddenSet.has(key) && definitionMap.has(key)
    );
    if (!missing.length) {
        return folder;
    }
    const items = [...folder.items];
    for (const key of missing) {
        const canonicalIndex = FAVORITE_NAV_KEYS.indexOf(key);
        const insertAt = items.findIndex((item) => {
            const index = FAVORITE_NAV_KEYS.indexOf(getFolderItemKey(item));
            return index > canonicalIndex;
        });
        if (insertAt === -1) {
            items.push(key);
        } else {
            items.splice(insertAt, 0, key);
        }
        usedKeys.add(key);
    }
    return { ...folder, items };
}

/**
 * 已有布局的文件夹补建（对应旧版 `ensureDlcNavGroup`）：布局里**没有**该文件夹
 * 时补一个进去，并把这组 key 从原位置收拢过来（保持它们原有的显式图标）。
 *
 * 布局里已经有同名文件夹（按 id 或 nameKey 认）就**原样保留** —— 不覆盖、
 * 不改图标、不改子项。全部 key 都被隐藏时不建空文件夹。
 */
function ensureNavFolder(
    entries: NavLayoutEntry[],
    spec: NavFolderSpec,
    { hiddenSet, definitionMap, usedKeys }: SanitizeContext
): NavLayoutEntry[] {
    const exists = entries.some((entry) => isNavFolderSpec(entry, spec));
    if (exists) {
        return entries;
    }

    const keySet = new Set(spec.keys);
    const iconsByKey = new Map<string, string>();
    const next: NavLayoutEntry[] = [];
    let insertAt = -1;

    for (const entry of entries) {
        if (entry.type === 'item') {
            if (!keySet.has(entry.key)) {
                next.push(entry);
                continue;
            }
            if (entry.icon) {
                iconsByKey.set(entry.key, entry.icon);
            }
            if (insertAt === -1) {
                insertAt = next.length;
            }
            continue;
        }

        const remaining: NavFolderItem[] = [];
        let moved = false;
        for (const item of entry.items) {
            const key = getFolderItemKey(item);
            if (!keySet.has(key)) {
                remaining.push(item);
                continue;
            }
            const icon = getFolderItemIcon(item);
            if (typeof icon === 'string') {
                iconsByKey.set(key, icon);
            }
            if (insertAt === -1) {
                insertAt = next.length;
            }
            moved = true;
        }
        if (!moved) {
            next.push(entry);
        } else if (remaining.length) {
            next.push({ ...entry, items: remaining });
        }
        // 被搬空的文件夹直接丢掉（净化本来就不留空文件夹）。
    }

    const items: NavFolderItem[] = spec.keys
        .filter((key) => !hiddenSet.has(key) && definitionMap.has(key))
        .map((key) => {
            const icon = iconsByKey.get(key);
            return icon ? { key, icon } : key;
        });
    if (!items.length) {
        return next;
    }

    // 补进文件夹的 key 同步登记，避免后面 buildAppendDefinitions 再追加一份。
    for (const key of spec.keys) {
        usedKeys.add(key);
    }

    const folder: NavLayoutFolder = {
        type: 'folder',
        id: spec.id,
        name: spec.name,
        nameKey: spec.nameKey,
        icon: spec.icon,
        items
    };
    const anchorIndex = spec.anchorAfterFolderId
        ? next.findIndex(
              (entry) =>
                  entry.type === 'folder' &&
                  entry.id === spec.anchorAfterFolderId
          )
        : -1;
    const targetIndex =
        anchorIndex !== -1
            ? anchorIndex + 1
            : insertAt === -1
              ? next.length
              : insertAt;
    next.splice(targetIndex, 0, folder);
    return next;
}

/**
 * 文件夹同步（收纳 + 回填）：这组 key 收在指定文件夹里。
 *
 * - **收纳**：保存的布局里它们出现在**顶层**时，从顶层摘掉并挪进目标文件夹末尾。
 * - **回填**：布局里**完全没有**的 key（且没被隐藏）补进目标文件夹末尾，
 *   而不是让 `buildAppendDefinitions` 把它们追加到侧栏最底部。
 *
 * 文件夹里已有子项的相对顺序一律不动（用户自己排的顺序原样保留），补进来的
 * key 统一接在末尾。文件夹的识别口径与 `ensureNavFolder` 完全一致
 * （`isNavFolderSpec`）；布局里没有目标文件夹时这里什么都不做，交给
 * `ensureNavFolder` 去补建（它本来就会把这组 key 收拢过去）。
 */
function withFolderSync(
    entries: NavLayoutEntry[],
    spec: NavFolderSpec,
    { hiddenSet, definitionMap, usedKeys }: SanitizeContext
): NavLayoutEntry[] {
    const folderEntry = entries.find((entry) => isNavFolderSpec(entry, spec));
    if (!folderEntry || folderEntry.type !== 'folder') {
        return entries;
    }

    const keySet = new Set(spec.keys);
    const folderKeys = new Set(
        folderEntry.items
            .map((item) => getFolderItemKey(item))
            .filter((key) => key)
    );
    const placeable = (key: string) =>
        !hiddenSet.has(key) && definitionMap.has(key);

    // 1) 收纳：顶层里属于这组 key 的条目先摘下来（显式图标跟着走）。
    const iconsByKey = new Map<string, string>();
    const movedKeys = new Set<string>();
    const next: NavLayoutEntry[] = [];
    for (const entry of entries) {
        if (
            entry.type === 'item' &&
            keySet.has(entry.key) &&
            !folderKeys.has(entry.key) &&
            placeable(entry.key)
        ) {
            if (entry.icon) {
                iconsByKey.set(entry.key, entry.icon);
            }
            movedKeys.add(entry.key);
            continue;
        }
        next.push(entry);
    }
    // 摘下来的 key 先从占用表里放掉，下面的回填才会把它们当成「缺项」收进文件夹。
    for (const key of movedKeys) {
        usedKeys.delete(key);
    }

    // 2) 回填：文件夹里没有、布局里也没占用的 key，按默认顺序接到文件夹末尾。
    const missing = spec.keys.filter(
        (key) => !folderKeys.has(key) && !usedKeys.has(key) && placeable(key)
    );
    if (!movedKeys.size && !missing.length) {
        return entries;
    }

    const items = [...folderEntry.items];
    for (const key of missing) {
        const icon = iconsByKey.get(key);
        items.push(icon ? { key, icon } : key);
        usedKeys.add(key);
    }

    const folderIndex = next.indexOf(folderEntry);
    if (folderIndex !== -1) {
        next[folderIndex] = { ...folderEntry, items };
    }
    return next;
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
    // 有意移除的入口（REMOVED_NAV_KEYS）同理：静默丢弃，不弹「待支持」。
    const isUnsupportedKey = (key: string) =>
        !definitionMap.has(key) &&
        !REMOVED_NAV_KEYS.has(key) &&
        !key.startsWith(DASHBOARD_NAV_KEY_PREFIX);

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
        // 落库路径保留无法识别的图标键原值（渲染层再兜底），不把回落值写回库。
        const icon = sanitizeStoredNavIconKey(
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
                    const icon = sanitizeStoredNavIconKey(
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
                        icon: sanitizeStoredNavIconKey(
                            entry.icon,
                            DEFAULT_FOLDER_ICON
                        ),
                        items: folderItems
                    });
                }
            }
        }
    }

    const context: SanitizeContext = { hiddenSet, definitionMap, usedKeys };

    // 1) 收藏文件夹回填：缺的 favorite-* 进收藏文件夹，而不是被追加到侧栏最底部。
    for (let index = 0; index < normalized.length; index += 1) {
        const entry = normalized[index];
        if (entry.type === 'folder' && isFavoritesFolder(entry)) {
            normalized[index] = withFavoritesBackfill(entry, context);
        }
    }

    // 2) 已有布局的文件夹补建：没有 DLC / 「我的收藏」/ 图表文件夹时补进去（已有的原样保留）。
    let migrated: NavLayoutEntry[] = normalized;
    const dlcFolderSpec: NavFolderSpec = {
        id: DLC_NAV_FOLDER_ID,
        nameKey: null,
        name: DLC_FOLDER_NAME,
        icon: 'lucide:Sparkles',
        keys: DLC_NAV_KEYS
    };
    migrated = ensureNavFolder(migrated, dlcFolderSpec, context);

    // 3) DLC 收纳 + 回填：这组 key 一律住在 DLC 文件夹里。
    migrated = withFolderSync(migrated, dlcFolderSpec, context);

    // 「我的收藏」（B 站收藏 / 网易云歌单）：收纳顶层旧入口并补建，紧跟在 DLC 文件夹后。
    const mediaFolderSpec: NavFolderSpec = {
        id: MEDIA_NAV_FOLDER_ID,
        nameKey: MEDIA_FOLDER_NAME_KEY,
        name: t(MEDIA_FOLDER_NAME_KEY),
        icon: 'lucide:Heart',
        keys: MEDIA_NAV_KEYS,
        anchorAfterFolderId: DLC_NAV_FOLDER_ID
    };
    migrated = ensureNavFolder(migrated, mediaFolderSpec, context);
    migrated = withFolderSync(migrated, mediaFolderSpec, context);

    migrated = ensureNavFolder(
        migrated,
        {
            id: CHARTS_NAV_FOLDER_ID,
            nameKey: CHARTS_FOLDER_NAME_KEY,
            name: t(CHARTS_FOLDER_NAME_KEY),
            icon: 'lucide:ChartBar',
            keys: CHARTS_NAV_KEYS
        },
        context
    );

    for (const definition of appendDefinitions) {
        appendItemEntry(definition.key, migrated);
    }

    return { layout: migrated, unsupportedKeys };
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

const SIMPLE_MODE_HIDDEN_NAV_KEY_SET: ReadonlySet<string> = new Set(
    SIMPLE_MODE_HIDDEN_NAV_KEYS
);

/**
 * 渲染层过滤：按 key 集合剔除条目（含文件夹子项），清空后的文件夹整只丢掉。
 * 纯函数，不触碰 layout / hiddenKeys。
 */
function filterMenuItemsByKeys(
    menuItems: MenuItem[],
    hiddenKeys: ReadonlySet<string>
): MenuItem[] {
    if (!hiddenKeys.size) {
        return menuItems;
    }
    return menuItems
        .map((item) =>
            item.children
                ? {
                      ...item,
                      children: item.children.filter(
                          (child) => !hiddenKeys.has(child.index)
                      )
                  }
                : item
        )
        .filter(
            (item) =>
                !hiddenKeys.has(item.index) &&
                (!item.children || item.children.length)
        );
}

/**
 * 简洁模式的导航过滤：只在渲染层叠加，绝不写进 `hiddenKeys`、不改用户保存的
 * 布局 —— 切回完整模式后原样恢复，用户手工隐藏的条目在两种模式下都保持隐藏。
 */
export function applySimpleModeNavFilter(menuItems: MenuItem[]): MenuItem[] {
    return filterMenuItemsByKeys(menuItems, SIMPLE_MODE_HIDDEN_NAV_KEY_SET);
}

/**
 * 渲染层的全部叠加过滤：目前只有简洁模式。
 *
 * 通知入口不再按 `notificationLayout` 剔除 —— 两种布局下侧栏都有「通知中心」，
 * 点它是开浮层还是跳表格路由由 `AppNavMenu` 的点击处理决定（与右上角铃铛一致）。
 */
function applyMenuItemRenderFilters(
    menuItems: MenuItem[],
    { simpleMode }: { simpleMode?: boolean }
): MenuItem[] {
    return simpleMode ? applySimpleModeNavFilter(menuItems) : menuItems;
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
    simpleMode,
    t
}: {
    dashboards?: Dashboard[];
    /**
     * 保留给既有调用方（不再影响模型）：通知入口在两种布局下都保留，
     * 点击行为由 `AppNavMenu` 决定。
     */
    notificationLayout?: string;
    simpleMode?: boolean;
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

    // 渲染层过滤（不写 hiddenKeys、不改保存的布局）：简洁模式。
    const menuItems = applyMenuItemRenderFilters(
        buildMenuItems(sanitizedLayout, definitionMap, t),
        { simpleMode }
    );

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
    simpleMode,
    t
}: {
    layout: unknown;
    hiddenKeys?: unknown;
    dashboards?: Dashboard[];
    /** 保留给既有调用方（不再影响模型）：通知入口在两种布局下都保留。 */
    notificationLayout?: string;
    simpleMode?: boolean;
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

    // 落库的 layout / hiddenKeys 不受简洁模式影响：隐藏只发生在渲染层。
    const menuItems = applyMenuItemRenderFilters(
        buildMenuItems(sanitizedLayout, definitionMap, t),
        { simpleMode }
    );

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
