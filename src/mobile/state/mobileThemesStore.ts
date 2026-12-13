import { create } from 'zustand';

import type {
    CommunityThemeInstallMetadata,
    CommunityThemeManifest,
    CommunityThemeUpdate
} from '../bindings';

/**
 * 主题页的渲染镜像。
 *
 * 事实仍然在后端（`app__community_theme_*` 投影 + configs 表里的主题偏好），
 * 这里只保存「页面上要看的那一份」：
 *
 * - 主题偏好：`themeMode` / `themeColor` / `accentOverride`（configs 里的机器级设置，
 *   键名与桌面一致，见 `mobileThemesController`）；
 * - 社区主题投影：`enabled` / `installedTheme` / `installedThemes` / `updates`
 *   （`CommunityThemeProjection` 的界面部分；CSS 快照不进 store，留在控制器里）；
 * - 目录与统计：`catalog`（`app__community_theme_catalog_get`）与 `statsById`
 *   （`app__community_theme_stats_get`）；
 * - 界面状态：来源页签、筛选、搜索词、客户端分页、动作结果提示。
 *
 * 手机端没有 toast 服务：桌面每个动作的 toast 在这里收敛成一行 `feedback`
 * （成功 / 失败 + 可展开的原始详情），由页面顶部显示。
 */

/** 客户端分页：每次「加载更多」多渲染一页。 */
export const MOBILE_THEMES_PAGE_STEP = 20;

export type MobileThemeMode = 'system' | 'light' | 'dark';

/**
 * 主题来源页签。
 *
 * 桌面有三个来源（默认 / 背景图片 / 社区主题）；背景图片整条命令链
 * （`app__background_image_*` + 文件夹选择器）不在移动端命令面里，手机上不成立，
 * 所以这里只有两个来源。
 */
export type MobileThemeSource = 'built-in' | 'community';

export type MobileThemeFilter = 'all' | 'installed' | 'updates';

export type MobileThemesStatus =
    | 'idle'
    | 'loading'
    | 'ready'
    | 'error'
    | 'host-unavailable';

export type MobileThemeStatsById = Record<string, { downloads: number }>;

/** 动作结果提示（替代桌面 toast）。`messageKey` 是 `mobile` 命名空间的键。 */
export type MobileThemesFeedback = {
    tone: 'success' | 'error';
    messageKey: string;
    /** `theme_updated` 这类文案要带版本号。 */
    version?: string;
    /** 后端原始错误串（只在「查看详情」里显示）。 */
    detail?: string | null;
};

type MobileThemesState = {
    status: MobileThemesStatus;
    /** 原始错误文案（只给「查看详情」用，界面不直接显示）。 */
    error: string | null;
    themeMode: MobileThemeMode;
    themeColor: string;
    accentOverride: boolean;
    catalogUrl: string;
    catalog: CommunityThemeManifest[];
    enabled: boolean;
    installedTheme: CommunityThemeInstallMetadata | null;
    installedThemes: CommunityThemeInstallMetadata[];
    updates: CommunityThemeUpdate[];
    /** 已保存的自定义 CSS（编辑器的初值；未启用时仍保留原文）。 */
    overrideCss: string;
    overrideCssLength: number;
    overrideCssEnabled: boolean;
    statsById: MobileThemeStatsById;
    /** 配置命令进行中（安装 / 更新 / 启用 / 删除 / 自定义 CSS）。 */
    loading: boolean;
    /** 目录请求进行中（检查更新 / 刷新）。 */
    catalogLoading: boolean;
    /**
     * 社区主题目录的加载错误（原始文案，只给「查看详情」用）。
     *
     * 目录要连上游仓库，拿不到很常见（离线 / 网络受限）。它**不**影响本页其它
     * 区块（主题源 / 明暗 / 强调色 / 自定义 CSS 都读本机配置），所以单独记一份，
     * 不把整页打成失败态。
     */
    catalogError: string | null;
    selectedSource: MobileThemeSource;
    filter: MobileThemeFilter;
    query: string;
    visibleCount: number;
    feedback: MobileThemesFeedback | null;
    setStatus: (status: MobileThemesStatus, error?: string | null) => void;
    setPreferences: (preferences: {
        themeMode?: MobileThemeMode;
        themeColor?: string;
        accentOverride?: boolean;
    }) => void;
    setInstalledState: (projection: {
        catalogUrl?: string;
        enabled: boolean;
        installedTheme: CommunityThemeInstallMetadata | null;
        installedThemes: CommunityThemeInstallMetadata[];
        updates: CommunityThemeUpdate[];
    }) => void;
    setCatalog: (catalogUrl: string, catalog: CommunityThemeManifest[]) => void;
    setStatsById: (statsById: MobileThemeStatsById) => void;
    bumpDownloads: (themeId: string) => void;
    setOverrideCss: (overrideCss: string, overrideCssEnabled: boolean) => void;
    setLoading: (loading: boolean) => void;
    setCatalogLoading: (catalogLoading: boolean) => void;
    setCatalogError: (catalogError: string | null) => void;
    setSelectedSource: (selectedSource: MobileThemeSource) => void;
    setFilter: (filter: MobileThemeFilter) => void;
    setQuery: (query: string) => void;
    setVisibleCount: (visibleCount: number) => void;
    setFeedback: (feedback: MobileThemesFeedback | null) => void;
    reset: () => void;
};

const initialState = {
    status: 'idle' as MobileThemesStatus,
    error: null as string | null,
    themeMode: 'system' as MobileThemeMode,
    themeColor: 'default',
    accentOverride: false,
    catalogUrl: '',
    catalog: [] as CommunityThemeManifest[],
    enabled: false,
    installedTheme: null as CommunityThemeInstallMetadata | null,
    installedThemes: [] as CommunityThemeInstallMetadata[],
    updates: [] as CommunityThemeUpdate[],
    overrideCss: '',
    overrideCssLength: 0,
    overrideCssEnabled: false,
    statsById: {} as MobileThemeStatsById,
    loading: false,
    catalogLoading: false,
    catalogError: null as string | null,
    selectedSource: 'built-in' as MobileThemeSource,
    filter: 'all' as MobileThemeFilter,
    query: '',
    visibleCount: MOBILE_THEMES_PAGE_STEP,
    feedback: null as MobileThemesFeedback | null
};

export const useMobileThemesStore = create<MobileThemesState>((set) => ({
    ...initialState,
    setStatus(status, error = null) {
        set({ status, error });
    },
    setPreferences(preferences) {
        set((state) => ({
            themeMode: preferences.themeMode ?? state.themeMode,
            themeColor: preferences.themeColor ?? state.themeColor,
            accentOverride: preferences.accentOverride ?? state.accentOverride
        }));
    },
    setInstalledState(projection) {
        set((state) => ({
            catalogUrl: projection.catalogUrl ?? state.catalogUrl,
            // 与桌面 store 同口径：没有已安装主题时「已启用」不成立。
            enabled: projection.enabled && projection.installedTheme !== null,
            installedTheme: projection.installedTheme,
            installedThemes: projection.installedThemes,
            updates: projection.updates
        }));
    },
    setCatalog(catalogUrl, catalog) {
        set({ catalogUrl, catalog });
    },
    setStatsById(statsById) {
        set({ statsById });
    },
    bumpDownloads(themeId) {
        set((state) => ({
            statsById: {
                ...state.statsById,
                [themeId]: {
                    downloads: (state.statsById[themeId]?.downloads ?? 0) + 1
                }
            }
        }));
    },
    setOverrideCss(overrideCss, overrideCssEnabled) {
        set({
            overrideCss,
            overrideCssEnabled,
            // 与桌面 `setOverrideCssLength` 同口径：长度只在启用时才有意义。
            overrideCssLength: overrideCssEnabled ? overrideCss.length : 0
        });
    },
    setLoading(loading) {
        set({ loading });
    },
    setCatalogLoading(catalogLoading) {
        set({ catalogLoading });
    },
    setCatalogError(catalogError) {
        set({ catalogError });
    },
    setSelectedSource(selectedSource) {
        set({ selectedSource });
    },
    setFilter(filter) {
        set({ filter, visibleCount: MOBILE_THEMES_PAGE_STEP });
    },
    setQuery(query) {
        set({ query, visibleCount: MOBILE_THEMES_PAGE_STEP });
    },
    setVisibleCount(visibleCount) {
        set({ visibleCount });
    },
    setFeedback(feedback) {
        set({ feedback });
    },
    reset() {
        set(initialState);
    }
}));
