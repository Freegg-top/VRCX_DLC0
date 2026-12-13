import { subscribeRuntimeEvent } from '@/services/runtime-event-bridge/subscription';
import { normalizeThemeColor } from '@/shared/utils/themeColor';

import {
    commands,
    type CommunityThemeConfigureInput,
    type CommunityThemeManifest,
    type CommunityThemeProjection
} from '../bindings';
import {
    applyMobileThemeAppearance,
    resolveMobileThemeMode,
    subscribeMobileSystemColorScheme,
    type MobileThemeAppearanceInput
} from '../components/themes/themeApplier';
import {
    mobileThemeControlsAccent,
    mobileThemeControlsThemeMode
} from '../components/themes/themeModel';
import {
    MOBILE_THEMES_PAGE_STEP,
    useMobileThemesStore,
    type MobileThemeFilter,
    type MobileThemeMode
} from '../state/mobileThemesStore';
import {
    describeMobileCommandError,
    isMobileHostAvailable
} from './mobileHost';

/**
 * 主题页控制器：命令 + 配置读写 + 副作用，事实仍然在后端。
 *
 * 与桌面 `features/themes/useThemesController.ts` 的对应关系：
 *
 * - 主题偏好（明暗 / 强调色 / 覆盖主题强调色）走 configs 表，键名与桌面
 *   `APP_THEME_CONFIG_KEYS` 完全一致（`ThemeMode` / `VRCX_themeColor` /
 *   `VRCX_communityThemeAccentOverride`，另按桌面口径顺带写 `lastDarkTheme`）；
 *   落 DOM 由 `themeApplier` 完成（不碰窗口 / 缩放 / 托盘）。
 * - 社区主题（目录 / 统计 / 安装 / 更新 / 启用 / 禁用 / 删除 / 自定义 CSS）
 *   全部走 Rust 命令 `app__community_theme_*`（这些命令在移动端命令面里，
 *   目录与 CSS 都是后端拉取的，前端不做 `fetch`）；每次命令返回整份投影，
 *   照桌面 `applyCommunityThemeProjection` 的口径应用（按 revision 去重）。
 * - 桌面在应用启动时 `initializeCommunityThemes()`；手机端没有这个启动钩子，
 *   由本页首次进入时初始化（`initializeMobileThemes`）。要「冷启动即生效」
 *   需要主会话在启动流程里调一次同一个函数（见报告）。
 * - 桌面把结果放进 toast；手机端没有 toast 服务，改写进镜像的 `feedback`，
 *   由页面顶部显示一行（成功 / 失败 + 可展开详情）。
 *
 * 明确不做：背景图片（`app__background_image_*` 与文件夹选择器都不在移动端
 * 命令面里）、本地主题预览（`app__community_theme_debug_load_local_theme` +
 * 文件夹选择器，桌面专属）。
 */

/** configs 键名（桌面 `APP_THEME_CONFIG_KEYS` + `lastDarkTheme`）。 */
const CONFIG_KEYS = {
    themeMode: 'ThemeMode',
    lastDarkTheme: 'lastDarkTheme',
    themeColor: 'VRCX_themeColor',
    accentOverride: 'VRCX_communityThemeAccentOverride'
} as const;

/** `VRCX_xxx` / `xxx` → 后端 configs 表里的 `config:vrcx_xxx`（全小写）。 */
function toConfigDbKey(key: string): string {
    const trimmed = key.trim();
    if (trimmed.startsWith('config:')) {
        return `config:${trimmed.slice(7).toLowerCase()}`;
    }
    const stripped = trimmed.startsWith('VRCX_') ? trimmed.slice(5) : trimmed;
    return `config:vrcx_${stripped.toLowerCase()}`;
}

function readConfigString(
    values: Map<string, string>,
    key: string
): string | undefined {
    const value = values.get(toConfigDbKey(key));
    if (value === undefined || value === 'undefined') {
        return undefined;
    }
    return value;
}

function readConfigBool(
    values: Map<string, string>,
    key: string,
    fallback: boolean
): boolean {
    const value = readConfigString(values, key);
    if (value === undefined) {
        return fallback;
    }
    return value === 'true';
}

async function writeConfig(entries: Array<[string, string]>): Promise<void> {
    await commands.appConfigSetValues(
        entries.map(([key, value]) => ({ key: toConfigDbKey(key), value }))
    );
}

/** 进行中的请求序号：迟到的结果直接丢弃。 */
let requestSeq = 0;

/** 最近一次应用过的投影 revision（桌面 `lastAppliedProjectionRevision`）。 */
let lastAppliedRevision = -1;

/** 最近一次投影里的 CSS 快照（不进 store，避免把大段 CSS 塞进渲染镜像）。 */
let installedCssSnapshot = '';
let overrideCssSnapshot = '';
let overrideCssEnabled = false;

/** 当前 DOM 上已经落下去的外观（系统明暗变化时按它重刷）。 */
let currentAppearance: MobileThemeAppearanceInput | null = null;

let projectionSubscription: Promise<() => void> | null = null;
let systemSubscription: (() => void) | null = null;
let initPromise: Promise<void> | null = null;

function nextRequestSeq(): number {
    requestSeq += 1;
    return requestSeq;
}

function isCurrentRequest(seq: number): boolean {
    return seq === requestSeq;
}

/** 按「当前保存的偏好 + 最近一次投影」把外观整份刷到 DOM。 */
function refreshAppearance(): void {
    const store = useMobileThemesStore.getState();
    currentAppearance = {
        themeMode: store.themeMode,
        themeColor: store.themeColor,
        accentOverride: store.accentOverride,
        enabled: store.enabled,
        installedTheme: store.installedTheme,
        installedCss: installedCssSnapshot,
        overrideCss: overrideCssSnapshot,
        overrideCssEnabled
    };
    applyMobileThemeAppearance(currentAppearance);
}

/**
 * 应用一份社区主题投影（桌面 `applyCommunityThemeProjection` 同口径）。
 *
 * revision 不前进就整份跳过：后端事件与命令返回值可能是同一份。
 */
function applyProjection(projection: CommunityThemeProjection): void {
    if (projection.revision <= lastAppliedRevision) {
        return;
    }
    lastAppliedRevision = projection.revision;
    installedCssSnapshot = projection.enabled
        ? projection.installedCssSnapshot
        : '';
    overrideCssSnapshot = projection.overrideCss;
    overrideCssEnabled = projection.overrideCssEnabled;

    const store = useMobileThemesStore.getState();
    store.setInstalledState({
        catalogUrl: projection.catalogUrl,
        enabled: projection.enabled,
        installedTheme: projection.installedTheme,
        installedThemes: projection.installedThemes,
        updates: projection.updates
    });
    store.setOverrideCss(projection.overrideCss, projection.overrideCssEnabled);
    refreshAppearance();
}

/** 订阅后端投影事件 + 系统明暗变化（幂等）。 */
function ensureAppearanceSubscriptions(): void {
    systemSubscription ??= subscribeMobileSystemColorScheme(() => {
        if (currentAppearance) {
            applyMobileThemeAppearance(currentAppearance);
        }
    });

    projectionSubscription ??= subscribeRuntimeEvent(
        'communityThemeState',
        (payload) => {
            try {
                applyProjection(payload);
            } catch (error) {
                console.debug(
                    '[mobile-themes] apply projection event failed:',
                    error
                );
            }
        }
    ).catch((error: unknown) => {
        console.debug('[mobile-themes] projection subscription failed:', error);
        projectionSubscription = null;
        return () => undefined;
    });
}

async function loadPreferences(): Promise<void> {
    const rows = await commands.appConfigListValues();
    const values = new Map(
        (rows ?? []).map((row) => [String(row.key), String(row.value)])
    );
    useMobileThemesStore.getState().setPreferences({
        themeMode: resolveMobileThemeMode(
            readConfigString(values, CONFIG_KEYS.themeMode) ?? 'system'
        ),
        themeColor: normalizeThemeColor(
            readConfigString(values, CONFIG_KEYS.themeColor) ?? 'default'
        ),
        accentOverride: readConfigBool(
            values,
            CONFIG_KEYS.accentOverride,
            false
        )
    });
}

async function loadCatalog(): Promise<void> {
    const store = useMobileThemesStore.getState();
    store.setCatalogLoading(true);
    try {
        const catalog = await commands.appCommunityThemeCatalogGet();
        useMobileThemesStore
            .getState()
            .setCatalog(catalog.sourceUrl, catalog.themes);
        useMobileThemesStore.getState().setCatalogError(null);
    } finally {
        useMobileThemesStore.getState().setCatalogLoading(false);
    }
}

async function loadStats(): Promise<void> {
    try {
        const stats = await commands.appCommunityThemeStatsGet();
        useMobileThemesStore.getState().setStatsById(stats ?? {});
    } catch (error) {
        // 与桌面一致：统计失败不阻断页面，按「没有统计」处理。
        console.debug('[mobile-themes] load stats failed:', error);
        useMobileThemesStore.getState().setStatsById({});
    }
}

async function runInitialize(): Promise<void> {
    const store = useMobileThemesStore.getState();
    if (!isMobileHostAvailable()) {
        store.setStatus('host-unavailable');
        return;
    }

    const seq = nextRequestSeq();
    const hasContent =
        store.catalog.length > 0 || store.installedThemes.length > 0;
    store.setStatus(hasContent ? 'ready' : 'loading');

    try {
        ensureAppearanceSubscriptions();
        await loadPreferences();
        applyProjection(await commands.appCommunityThemeStateGet());
        if (!isCurrentRequest(seq)) {
            return;
        }
        // 目录与统计各自失败都不阻断（桌面 `loadCatalog().catch(debug)` 同口径）。
        // 目录要连上游仓库，拿不到很常见（离线 / 网络受限）：它只让「社区主题」那一块
        // 显示失败 + 重试，**不**把整页打成失败态——主题源 / 明暗 / 强调色 / 自定义 CSS
        // 读的是本机配置，必须照样可用。
        const [catalogResult] = await Promise.allSettled([
            loadCatalog(),
            loadStats()
        ]);
        if (!isCurrentRequest(seq)) {
            return;
        }
        const next = useMobileThemesStore.getState();
        next.setCatalogError(
            catalogResult.status === 'rejected'
                ? describeMobileCommandError(catalogResult.reason)
                : null
        );
        next.setStatus('ready');
    } catch (error) {
        if (!isCurrentRequest(seq)) {
            return;
        }
        const next = useMobileThemesStore.getState();
        const stillHasContent =
            next.catalog.length > 0 || next.installedThemes.length > 0;
        // 已有内容时保留（页面上方给一行失败提示），首次加载失败才整页失败态。
        next.setStatus(
            stillHasContent ? 'ready' : 'error',
            describeMobileCommandError(error)
        );
    }
}

/**
 * 进入页面时初始化：偏好 + 投影 + 目录 + 统计。
 *
 * 并发调用共用同一个 Promise（StrictMode 下 effect 会跑两次）；完成后不缓存，
 * 下次进页面重新拉一遍目录。
 */
export function initializeMobileThemes(): Promise<void> {
    initPromise ??= runInitialize().finally(() => {
        initPromise = null;
    });
    return initPromise;
}

/** 「检查更新」：重拉目录（后端会顺带刷新可更新列表并推投影事件）。 */
export async function refreshMobileThemeCatalog(): Promise<void> {
    const store = useMobileThemesStore.getState();
    if (!isMobileHostAvailable()) {
        store.setStatus('host-unavailable');
        return;
    }
    try {
        await loadCatalog();
        useMobileThemesStore.getState().setStatus('ready');
    } catch (error) {
        // 刷新失败保留已加载的主题，只给一行失败提示；目录错误单独记，不把整页打成失败态。
        useMobileThemesStore
            .getState()
            .setCatalogError(describeMobileCommandError(error));
        useMobileThemesStore.getState().setStatus('ready');
        useMobileThemesStore.getState().setFeedback({
            tone: 'error',
            messageKey: 'themes.feedback.check_failed',
            detail: describeMobileCommandError(error)
        });
    }
}

async function runConfigure(
    input: CommunityThemeConfigureInput,
    success: (projection: CommunityThemeProjection) => {
        messageKey: string;
        version?: string;
    },
    failureMessageKey: string
): Promise<boolean> {
    const store = useMobileThemesStore.getState();
    store.setLoading(true);
    try {
        const projection = await commands.appCommunityThemeConfigure(input);
        applyProjection(projection);
        const message = success(projection);
        useMobileThemesStore.getState().setFeedback({
            tone: 'success',
            messageKey: message.messageKey,
            version: message.version
        });
        return true;
    } catch (error) {
        useMobileThemesStore.getState().setFeedback({
            tone: 'error',
            messageKey: failureMessageKey,
            detail: describeMobileCommandError(error)
        });
        return false;
    } finally {
        useMobileThemesStore.getState().setLoading(false);
    }
}

/** 安装并启用（桌面 `installTheme`）：成功后上报一次安装量并本地 +1。 */
export async function installMobileTheme(
    theme: CommunityThemeManifest
): Promise<void> {
    const ok = await runConfigure(
        { kind: 'install', themeId: theme.id },
        () => ({ messageKey: 'themes.feedback.theme_enabled' }),
        'themes.feedback.theme_failed'
    );
    if (!ok) {
        return;
    }
    void commands
        .appCommunityThemeInstallReport(theme.id)
        .then((reported) => {
            if (reported) {
                useMobileThemesStore.getState().bumpDownloads(theme.id);
            }
        })
        .catch((error: unknown) => {
            console.debug('[mobile-themes] report install failed:', error);
        });
}

/** 更新已安装主题（桌面 `updateTheme` / `communityThemeUpdate`）。 */
export async function updateMobileTheme(themeId: string): Promise<void> {
    await runConfigure(
        { kind: 'update', themeId },
        (projection) => ({
            messageKey: 'themes.feedback.theme_updated',
            version:
                projection.installedThemes.find(
                    (theme) => theme.themeId === themeId
                )?.version ?? ''
        }),
        'themes.feedback.update_failed'
    );
}

/** 全部更新（桌面 `updateAllThemes`：逐个更新，成功后给一条汇总提示）。 */
export async function updateAllMobileThemes(): Promise<void> {
    const updates = useMobileThemesStore.getState().updates;
    if (!updates.length) {
        return;
    }
    const store = useMobileThemesStore.getState();
    store.setLoading(true);
    try {
        for (const update of updates) {
            const projection = await commands.appCommunityThemeConfigure({
                kind: 'update',
                themeId: update.themeId
            });
            applyProjection(projection);
        }
        useMobileThemesStore.getState().setFeedback({
            tone: 'success',
            messageKey: 'themes.feedback.all_updated'
        });
    } catch (error) {
        useMobileThemesStore.getState().setFeedback({
            tone: 'error',
            messageKey: 'themes.feedback.update_failed',
            detail: describeMobileCommandError(error)
        });
    } finally {
        useMobileThemesStore.getState().setLoading(false);
    }
}

/** 启用已安装主题（桌面 `enableTheme`；不传 id 时后端启用最近一次启用的主题）。 */
export async function enableMobileTheme(themeId?: string): Promise<void> {
    await runConfigure(
        { kind: 'enable', themeId: themeId ?? null },
        () => ({ messageKey: 'themes.feedback.theme_enabled' }),
        'themes.feedback.theme_failed'
    );
}

/** 禁用社区主题（桌面 `disableTheme`）。 */
export async function disableMobileTheme(): Promise<void> {
    await runConfigure(
        { kind: 'disable' },
        () => ({ messageKey: 'themes.feedback.theme_disabled' }),
        'themes.feedback.disable_failed'
    );
}

/** 删除已安装主题（桌面 `deleteTheme`；二次确认在页面层）。 */
export async function deleteMobileTheme(themeId?: string): Promise<void> {
    await runConfigure(
        { kind: 'delete', themeId: themeId ?? null },
        () => ({ messageKey: 'themes.feedback.theme_deleted' }),
        'themes.feedback.disable_failed'
    );
}

/** 应用自定义 CSS（桌面 `saveOverride`）。 */
export async function saveMobileThemeOverrideCss(
    cssText: string
): Promise<void> {
    await runConfigure(
        { kind: 'setOverride', cssText },
        () => ({ messageKey: 'themes.feedback.override_saved' }),
        'themes.feedback.theme_failed'
    );
}

/** 停用自定义 CSS（桌面 `disableOverride`：保留原文，只是不再注入）。 */
export async function disableMobileThemeOverrideCss(): Promise<void> {
    await runConfigure(
        { kind: 'disableOverride' },
        () => ({ messageKey: 'themes.feedback.override_disabled' }),
        'themes.feedback.disable_failed'
    );
}

/** 清空自定义 CSS（桌面 `clearOverride`：写空串；二次确认在页面层）。 */
export async function clearMobileThemeOverrideCss(): Promise<void> {
    await runConfigure(
        { kind: 'setOverride', cssText: '' },
        () => ({ messageKey: 'themes.feedback.override_cleared' }),
        'themes.feedback.disable_failed'
    );
}

/**
 * 切到「默认主题」（桌面 `selectBuiltInSource`）。
 *
 * 桌面还要关背景图片 / 停本地预览；这两条在手机上不成立，只禁用社区主题。
 */
export async function selectMobileBuiltInSource(): Promise<void> {
    useMobileThemesStore.getState().setSelectedSource('built-in');
    if (!useMobileThemesStore.getState().enabled) {
        return;
    }
    await disableMobileTheme();
}

/** 切到「社区主题」（桌面 `selectCommunitySource`：装了没启用就先启用）。 */
export async function selectMobileCommunitySource(): Promise<void> {
    useMobileThemesStore.getState().setSelectedSource('community');
    const store = useMobileThemesStore.getState();
    if (store.enabled || !store.installedTheme) {
        return;
    }
    await enableMobileTheme(store.installedTheme.themeId);
}

/**
 * 改明暗偏好（桌面 `setThemeModePreference`）。
 *
 * 主题锁死明暗时桌面直接返回，这里同样拒绝写入，避免把用户选择存成无效值。
 */
export async function setMobileThemeMode(
    themeMode: MobileThemeMode
): Promise<void> {
    const store = useMobileThemesStore.getState();
    if (mobileThemeControlsThemeMode(store.enabled, store.installedTheme)) {
        return;
    }
    const entries: Array<[string, string]> = [
        [CONFIG_KEYS.themeMode, themeMode]
    ];
    if (themeMode !== 'system' && themeMode !== 'light') {
        entries.push([CONFIG_KEYS.lastDarkTheme, themeMode]);
    }
    try {
        await writeConfig(entries);
        useMobileThemesStore.getState().setPreferences({ themeMode });
        refreshAppearance();
    } catch (error) {
        useMobileThemesStore.getState().setFeedback({
            tone: 'error',
            messageKey: 'themes.feedback.source_failed',
            detail: describeMobileCommandError(error)
        });
    }
}

/** 改强调色（桌面 `setThemeColorPreference`；主题接管强调色时拒绝）。 */
export async function setMobileThemeColor(themeColor: string): Promise<void> {
    const store = useMobileThemesStore.getState();
    if (
        mobileThemeControlsAccent(store.enabled, store.installedTheme) &&
        !store.accentOverride
    ) {
        return;
    }
    const normalized = normalizeThemeColor(themeColor);
    try {
        await writeConfig([[CONFIG_KEYS.themeColor, normalized]]);
        useMobileThemesStore.getState().setPreferences({
            themeColor: normalized
        });
        refreshAppearance();
    } catch (error) {
        useMobileThemesStore.getState().setFeedback({
            tone: 'error',
            messageKey: 'themes.feedback.source_failed',
            detail: describeMobileCommandError(error)
        });
    }
}

/** 「覆盖主题强调色」开关（桌面 `setCommunityThemeAccentOverride`）。 */
export async function setMobileThemeAccentOverride(
    accentOverride: boolean
): Promise<void> {
    try {
        await writeConfig([
            [CONFIG_KEYS.accentOverride, accentOverride ? 'true' : 'false']
        ]);
        useMobileThemesStore.getState().setPreferences({ accentOverride });
        refreshAppearance();
    } catch (error) {
        useMobileThemesStore.getState().setFeedback({
            tone: 'error',
            messageKey: 'themes.feedback.source_failed',
            detail: describeMobileCommandError(error)
        });
    }
}

export function setMobileThemeFilter(filter: MobileThemeFilter): void {
    useMobileThemesStore.getState().setFilter(filter);
}

export function setMobileThemeQuery(query: string): void {
    useMobileThemesStore.getState().setQuery(query);
}

/** 「加载更多」：多渲染一页。 */
export function showMoreMobileThemes(): void {
    const store = useMobileThemesStore.getState();
    store.setVisibleCount(store.visibleCount + MOBILE_THEMES_PAGE_STEP);
}

export function clearMobileThemesFeedback(): void {
    useMobileThemesStore.getState().setFeedback(null);
}

/**
 * 登出 / 换账号时清掉镜像。
 *
 * 主题是机器级设置（与账号无关），所以只清渲染镜像与请求序号，
 * **不**撤掉已经落到 DOM 上的外观。
 */
export function resetMobileThemes(): void {
    requestSeq += 1;
    useMobileThemesStore.getState().reset();
}

/** 测试用：清掉模块级缓存（订阅 / 投影 revision / CSS 快照）。 */
export function resetMobileThemesRuntimeForTests(): void {
    requestSeq += 1;
    lastAppliedRevision = -1;
    installedCssSnapshot = '';
    overrideCssSnapshot = '';
    overrideCssEnabled = false;
    currentAppearance = null;
    initPromise = null;
    systemSubscription?.();
    systemSubscription = null;
    void projectionSubscription
        ?.then((unsubscribe) => unsubscribe())
        .catch(() => undefined);
    projectionSubscription = null;
    useMobileThemesStore.getState().reset();
}
