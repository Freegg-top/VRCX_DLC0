const LUCIDE_ICON_PREFIX = 'lucide:';

export const DEFAULT_NAV_ICON_KEY = 'lucide:Circle';
export const DEFAULT_FOLDER_ICON = 'lucide:Folder';

type NavIconKey = `${typeof LUCIDE_ICON_PREFIX}${string}`;

/**
 * 旧版 VRCX（Remix Icon，`ri-*`）→ 新版（lucide）的导航图标映射。
 *
 * 旧版保存的导航布局里，文件夹图标与条目图标都是 `ri-*`；它们全都不在下面的
 * lucide 白名单里，过去会被 `normalizeNavIconKey` 回落成默认图标，**而且保存时
 * 把回落值写回库 —— 一次保存就永久丢掉原图标**。这里先映射再校验，旧图标按
 * 字形语义换成最接近的 lucide 图标。
 *
 * 覆盖范围：旧版默认布局的文件夹图标（`navLayoutDefaults.js`）、全部导航项
 * （`shared/constants/ui.js`）与全部工具项（`shared/constants/tools.js`）。
 * 每个目标值都必须在 `NAV_ICON_OPTIONS` 白名单里（有测试守着）。
 */
export const REMIX_NAV_ICON_MAP: Readonly<Record<string, string>> =
    Object.freeze({
        // —— 旧版默认布局的文件夹图标 ——
        'ri-sparkling-line': 'lucide:Sparkles', // DLC
        'ri-star-line': 'lucide:Star', // 收藏
        'ri-group-line': 'lucide:UsersRound', // 社交
        'ri-pie-chart-line': 'lucide:ChartBar', // 图表
        'ri-folder-line': 'lucide:Folder', // 自定义文件夹
        // —— 旧版 ui.js 的导航项 ——
        'ri-rss-line': 'lucide:Rss', // feed
        'ri-user-location-line': 'lucide:MapPin', // friends-locations
        'ri-history-line': 'lucide:History', // game-log
        'ri-group-3-line': 'lucide:Users', // player-list
        'ri-node-tree': 'lucide:Network', // friend-network
        'ri-team-line': 'lucide:Contact', // friend-groups
        'ri-shapes-line': 'lucide:Box', // friend-avatars
        'ri-global-line': 'lucide:Globe', // friend-worlds
        'ri-eye-line': 'lucide:ScanEye', // watched-users
        'ri-cloud-line': 'lucide:Cloud', // cloud-lookup
        'ri-search-line': 'lucide:Search', // search
        'ri-user-heart-line': 'lucide:UserStar', // favorite-friends
        'ri-earth-line': 'lucide:MapPinned', // favorite-worlds
        'ri-empathize-line': 'lucide:PersonStanding', // favorite-avatars
        'ri-contacts-line': 'lucide:Logs', // friend-log
        'ri-booklet-line': 'lucide:UserRoundCheck', // friend-list
        'ri-shield-user-line': 'lucide:ShieldUser', // moderation / group-moderation
        'ri-notification-2-line': 'lucide:Bell', // notification
        'ri-contacts-book-3-line': 'lucide:PersonStanding', // my-avatars
        'ri-bar-chart-horizontal-line': 'lucide:ChartBar', // charts-instance
        'ri-group-2-line': 'lucide:Waypoints', // charts-mutual
        'ri-fire-line': 'lucide:Flame', // charts-hot-worlds
        'ri-user-follow-line': 'lucide:UserRoundCheck', // charts-friend-activity
        'ri-tools-line': 'lucide:Wrench', // tools
        'ri-compass-3-line': 'lucide:Compass', // direct-access
        // —— 旧版 tools.js 的工具项 ——
        'ri-camera-line': 'lucide:Camera',
        'ri-image-line': 'lucide:Image',
        'ri-folder-image-line': 'lucide:Images',
        'ri-folder-settings-line': 'lucide:ServerCog',
        'ri-folder-warning-line': 'lucide:ShieldAlert',
        'ri-settings-3-line': 'lucide:SlidersHorizontal',
        'ri-terminal-box-line': 'lucide:SquareTerminal',
        'ri-archive-stack-line': 'lucide:Archive',
        'ri-user-settings-line': 'lucide:UserRound',
        'ri-calendar-event-line': 'lucide:CalendarDays',
        'ri-forbid-line': 'lucide:ShieldAlert',
        'ri-mail-line': 'lucide:MessageSquareText',
        'ri-discord-line': 'lucide:MessageSquareText',
        'ri-file-list-3-line': 'lucide:FileText',
        'ri-store-2-line': 'lucide:Boxes',
        'ri-shopping-bag-line': 'lucide:Package',
        'ri-quill-pen-line': 'lucide:FileText',
        'ri-flag-line': 'lucide:Flag',
        'ri-price-tag-3-line': 'lucide:Tags',
        'ri-megaphone-line': 'lucide:RadioTower'
    });

export interface NavIconOption {
    key: string;
    label: string;
}

const navIconEntries: Array<readonly [NavIconKey, string]> = [
    ['lucide:Circle', 'Circle'],
    ['lucide:Rss', 'RSS'],
    ['lucide:MapPin', 'Map Pin'],
    ['lucide:History', 'History'],
    ['lucide:Logs', 'Logs'],
    ['lucide:TextSearch', 'Text Search'],
    ['lucide:Footprints', 'Browse History'],
    ['lucide:Gamepad2', 'Gamepad'],
    ['lucide:UsersRound', 'Round Users'],
    ['lucide:Search', 'Search'],
    ['lucide:Heart', 'Heart'],
    ['lucide:UserStar', 'Favorite User'],
    ['lucide:ScanEye', 'Watch'],
    ['lucide:UserRoundCheck', 'Friend'],
    ['lucide:Globe', 'Globe'],
    ['lucide:Cloud', 'Cloud'],
    ['lucide:Clapperboard', 'Clapperboard'],
    ['lucide:ListMusic', 'ListMusic'],
    ['lucide:FolderDown', 'FolderDown'],
    ['lucide:MonitorPlay', 'MonitorPlay'],
    ['lucide:AudioLines', 'AudioLines'],
    ['lucide:MapPinned', 'Map'],
    ['lucide:Smile', 'Smile'],
    ['lucide:Box', 'Model'],
    ['lucide:Cuboid', '3D Model'],
    ['lucide:Boxes', 'Model Library'],
    ['lucide:Contact', 'Contact'],
    ['lucide:ContactRound', 'Round Contact'],
    ['lucide:PersonStanding', 'Person Standing'],
    ['lucide:BookOpen', 'Book'],
    ['lucide:ShieldAlert', 'Shield'],
    ['lucide:ShieldUser', 'Moderation'],
    ['lucide:Bell', 'Bell'],
    ['lucide:Image', 'Image'],
    ['lucide:ChartBar', 'Chart'],
    ['lucide:Flame', 'Flame'],
    ['lucide:Users', 'Users'],
    ['lucide:Waypoints', 'Connections'],
    ['lucide:Network', 'Network'],
    ['lucide:Wrench', 'Tools'],
    ['lucide:Star', 'Star'],
    ['lucide:Sparkles', 'Sparkles'],
    ['lucide:Folder', 'Folder'],
    ['lucide:LayoutDashboard', 'Dashboard'],
    ['lucide:Camera', 'Camera'],
    ['lucide:Images', 'Images'],
    ['lucide:Database', 'Database'],
    ['lucide:DatabaseBackup', 'Database Backup'],
    ['lucide:Server', 'Server'],
    ['lucide:ServerCog', 'Server Cog'],
    ['lucide:RadioTower', 'Radio Tower'],
    ['lucide:Receipt', 'Receipt'],
    ['lucide:Archive', 'Archive'],
    ['lucide:Package', 'Package'],
    ['lucide:SlidersHorizontal', 'Sliders'],
    ['lucide:SquareTerminal', 'Terminal'],
    ['lucide:Bot', 'Bot'],
    ['lucide:Plug', 'Plug'],
    ['lucide:CalendarDays', 'Calendar'],
    ['lucide:FileText', 'File Text'],
    ['lucide:Download', 'Download'],
    ['lucide:MessageSquareText', 'Message'],
    ['lucide:Flag', 'Flag'],
    ['lucide:Settings', 'Settings'],
    ['lucide:House', 'Home'],
    ['lucide:Compass', 'Compass'],
    ['lucide:Tags', 'Tags'],
    ['lucide:UserRound', 'User'],
    ['lucide:Activity', 'Activity'],
    ['lucide:Rocket', 'Rocket'],
    ['lucide:Gauge', 'Gauge'],
    ['lucide:List', 'List'],
    ['lucide:PanelLeft', 'Panel']
];

const navIconNames = new Set(
    navIconEntries.map(([key]) => key.slice(LUCIDE_ICON_PREFIX.length))
);

export const NAV_ICON_OPTIONS: NavIconOption[] = navIconEntries.map(
    ([key, label]) => ({
        key,
        label
    })
);

function extractLucideIconName(value: unknown): string {
    if (typeof value !== 'string') {
        return '';
    }
    const trimmed = value.trim();
    if (!trimmed) {
        return '';
    }
    const rawName = trimmed.startsWith(LUCIDE_ICON_PREFIX)
        ? trimmed.slice(LUCIDE_ICON_PREFIX.length)
        : trimmed;
    return rawName.endsWith('Icon') ? rawName.slice(0, -4) : rawName;
}

/** 旧版 `ri-*` 图标键先按映射表换成 lucide 键（非 ri 键原样返回）。 */
function resolveRemixIconKey(value: unknown): unknown {
    if (typeof value !== 'string') {
        return value;
    }
    return REMIX_NAV_ICON_MAP[value.trim()] ?? value;
}

export function normalizeNavIconKey(
    value: unknown,
    fallback: unknown = DEFAULT_NAV_ICON_KEY
): string {
    const name = extractLucideIconName(resolveRemixIconKey(value));
    if (name && navIconNames.has(name)) {
        return `${LUCIDE_ICON_PREFIX}${name}`;
    }

    const fallbackName = extractLucideIconName(resolveRemixIconKey(fallback));
    if (fallbackName && navIconNames.has(fallbackName)) {
        return `${LUCIDE_ICON_PREFIX}${fallbackName}`;
    }

    return '';
}

/**
 * 落库用的图标键归一：**保留无法识别的图标键原值**。
 *
 * `normalizeNavIconKey` 找不到合法图标时会回落（渲染层正需要这个兜底）；但落库
 * 路径用回落值写回配置，用户原来的图标（比如还没进映射表的旧版图标）就会被永久
 * 覆盖。这里在回落前先把原值交还给调用方，渲染层再按默认图标兜底即可。
 *
 * - `ri-*` → 映射成 lucide 键（映射表里有就一定合法）；
 * - 白名单里的 lucide 键 → 归一后返回；
 * - 其它非空字符串 → **原样返回**；
 * - 空值 / 非字符串 → 回落。
 */
export function sanitizeStoredNavIconKey(
    value: unknown,
    fallback: unknown = DEFAULT_NAV_ICON_KEY
): string {
    const normalized = normalizeNavIconKey(value, '');
    if (normalized) {
        return normalized;
    }
    if (typeof value === 'string' && value.trim()) {
        return value.trim();
    }
    return normalizeNavIconKey(fallback, DEFAULT_NAV_ICON_KEY);
}
