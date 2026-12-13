import type {
    CommunityThemeInstallMetadata,
    CommunityThemeManifest,
    CommunityThemeUpdate
} from '../../bindings';
import type {
    MobileThemeFilter,
    MobileThemeSource,
    MobileThemeStatsById
} from '../../state/mobileThemesStore';

/**
 * 主题页的纯逻辑（不含 React、不碰 DOM）。
 *
 * 与桌面 `features/themes/themeHelpers.ts` + `state/communityThemeStore.ts` 同口径。
 * 后者不能直接复用：它 `import type … from '@/platform/tauri/bindings'`（桌面命令面），
 * 会被 `importBoundary.test.ts` 拦下，所以这三个纯函数在这里按原样移植。
 */

/** 社区主题仓库（桌面 `COMMUNITY_THEMES_REPOSITORY_URL` 同值）。 */
export const COMMUNITY_THEMES_REPOSITORY_URL =
    'https://github.com/Map1en/VRCX-0-Community-Themes';

export const MOBILE_THEME_MODE_OPTIONS = ['system', 'light', 'dark'] as const;

/**
 * 当前生效的主题来源。
 *
 * 桌面还看「背景图片是否启用 / 是否有本地预览」；手机端这两条都不成立
 * （命令不在移动端命令面里），只看社区主题是否启用。
 */
export function resolveActiveMobileThemeSource(
    communityThemeEnabled: boolean
): MobileThemeSource {
    return communityThemeEnabled ? 'community' : 'built-in';
}

/** 社区主题是否接管强调色（`accentMode === false` 时由主题提供强调色）。 */
export function mobileThemeControlsAccent(
    enabled: boolean,
    installedTheme: CommunityThemeInstallMetadata | null
): boolean {
    return enabled && installedTheme !== null && !installedTheme.accentMode;
}

/** 社区主题是否接管明暗（`modeSwitch === false` 时主题锁定明暗）。 */
export function mobileThemeControlsThemeMode(
    enabled: boolean,
    installedTheme: CommunityThemeInstallMetadata | null
): boolean {
    return enabled && installedTheme !== null && !installedTheme.modeSwitch;
}

/** 主题锁定明暗时用哪个明暗（桌面 `resolveCommunityThemeBaseMode`）。 */
export function resolveMobileThemeBaseMode(
    enabled: boolean,
    installedTheme: CommunityThemeInstallMetadata | null
): 'dark' | 'light' {
    if (enabled && installedTheme) {
        return installedTheme.darkMode ? 'dark' : 'light';
    }
    return 'dark';
}

/** 作者主页：清单里给了就用自己的，否则回 GitHub 主页。 */
export function resolveThemeAuthorUrl(theme: CommunityThemeManifest): string {
    const authorUrl = theme.author.url?.trim();
    if (authorUrl && isSafeExternalUrl(authorUrl)) {
        return authorUrl;
    }
    return `https://github.com/${encodeURIComponent(theme.author.github)}`;
}

/**
 * 外链只放行 http / https。
 *
 * 目录与作者信息都是后端从社区仓库拉回来的不可信输入，不做协议校验就可能
 * 出现 `javascript:` 之类的链接。
 */
export function isSafeExternalUrl(value: string): boolean {
    try {
        const url = new URL(value);
        return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
        return false;
    }
}

export function themeRepositoryPageUrl(themeId: string): string {
    return `${COMMUNITY_THEMES_REPOSITORY_URL}/tree/master/themes/${encodeURIComponent(themeId)}`;
}

/** 列表行（桌面 `CommunityThemeListEntry` 同结构）。 */
export type MobileThemeListEntry = {
    id: string;
    name: string;
    version: string;
    latestVersion: string | null;
    downloads: number | null;
    manifest: CommunityThemeManifest | null;
    modeSwitch: boolean;
    installed: boolean;
    active: boolean;
};

export function themeVersionText(entry: MobileThemeListEntry): string {
    return entry.latestVersion
        ? `v${entry.version} → ${entry.latestVersion}`
        : `v${entry.version}`;
}

/**
 * 目录 + 已安装 → 列表行。
 *
 * 与桌面 `CommunityThemesSection` 的 `entries` 完全同口径：
 * 目录里的主题按清单出（版本用已安装版本、有更新时带 `latestVersion`），
 * 目录里没有但本机装过的排在后面（没有清单，下载量未知）。
 */
export function buildMobileThemeEntries(options: {
    catalog: readonly CommunityThemeManifest[];
    installedThemes: readonly CommunityThemeInstallMetadata[];
    installedTheme: CommunityThemeInstallMetadata | null;
    enabled: boolean;
    updates: readonly CommunityThemeUpdate[];
    statsById: MobileThemeStatsById;
}): MobileThemeListEntry[] {
    const { catalog, installedThemes, installedTheme, enabled, updates } =
        options;
    const installedById = new Map(
        installedThemes.map((theme) => [theme.themeId, theme])
    );
    const updateByThemeId = new Map(
        updates.map((update) => [update.themeId, update])
    );
    const catalogIds = new Set(catalog.map((theme) => theme.id));

    return [
        ...catalog.map((manifest) => {
            const installedEntry = installedById.get(manifest.id);
            return {
                id: manifest.id,
                name: manifest.name,
                version: installedEntry?.version ?? manifest.version,
                latestVersion:
                    updateByThemeId.get(manifest.id)?.latestVersion ?? null,
                downloads: options.statsById[manifest.id]?.downloads ?? 0,
                manifest,
                modeSwitch: manifest.modeSwitch,
                installed: Boolean(installedEntry),
                active: enabled && installedTheme?.themeId === manifest.id
            };
        }),
        ...installedThemes
            .filter((theme) => !catalogIds.has(theme.themeId))
            .map((theme) => ({
                id: theme.themeId,
                name: theme.themeName,
                version: theme.version,
                latestVersion: null,
                downloads: null,
                manifest: null,
                modeSwitch: theme.modeSwitch,
                installed: true,
                active: enabled && installedTheme?.themeId === theme.themeId
            }))
    ];
}

/** 按筛选 + 搜索词过滤（桌面 `visibleEntries` 同口径：名称 / 作者 / 标签）。 */
export function filterMobileThemeEntries(
    entries: readonly MobileThemeListEntry[],
    filter: MobileThemeFilter,
    query: string
): MobileThemeListEntry[] {
    const normalizedQuery = query.trim().toLowerCase();
    return entries.filter((entry) => {
        if (filter === 'installed' && !entry.installed) {
            return false;
        }
        if (filter === 'updates' && !entry.latestVersion) {
            return false;
        }
        if (!normalizedQuery) {
            return true;
        }
        return [
            entry.name,
            entry.manifest?.author.name ?? '',
            ...(entry.manifest?.tags ?? [])
        ].some((text) => text.toLowerCase().includes(normalizedQuery));
    });
}

/** 行上的主动作（桌面 `runPrimaryAction`）：有更新先更新，装了启用，没装安装。 */
export function mobileThemePrimaryAction(
    entry: MobileThemeListEntry
): 'update' | 'enable' | 'install' | 'none' {
    if (entry.latestVersion) {
        return 'update';
    }
    if (entry.installed) {
        return entry.active ? 'none' : 'enable';
    }
    return entry.manifest ? 'install' : 'none';
}
