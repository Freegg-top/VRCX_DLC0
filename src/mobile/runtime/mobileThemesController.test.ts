// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type {
    CommunityThemeCatalog,
    CommunityThemeConfigureInput,
    CommunityThemeInstallMetadata,
    CommunityThemeManifest,
    CommunityThemeProjection
} from '../bindings';
import { useMobileThemesStore } from '../state/mobileThemesStore';
import {
    clearMobileThemeOverrideCss,
    disableMobileTheme,
    disableMobileThemeOverrideCss,
    initializeMobileThemes,
    installMobileTheme,
    refreshMobileThemeCatalog,
    resetMobileThemesRuntimeForTests,
    saveMobileThemeOverrideCss,
    setMobileThemeAccentOverride,
    setMobileThemeColor,
    setMobileThemeMode
} from './mobileThemesController';

/**
 * 主题控制器：配置读写（键名与桌面一致）、社区主题命令、投影应用（revision 去重）、
 * DOM 落点（明暗 class / 强调色变量 / CSS 分层）、失败口径（保留已加载内容）与
 * 「主题接管明暗 / 强调色时拒绝写入」。
 */
const mocks = vi.hoisted(() => ({
    appConfigListValues: vi.fn(),
    appConfigSetValues: vi.fn(),
    appCommunityThemeStateGet: vi.fn(),
    appCommunityThemeCatalogGet: vi.fn(),
    appCommunityThemeStatsGet: vi.fn(),
    appCommunityThemeConfigure: vi.fn(),
    appCommunityThemeInstallReport: vi.fn(),
    subscribeRuntimeEvent: vi.fn()
}));

vi.mock('../bindings', () => ({
    commands: {
        appConfigListValues: () => mocks.appConfigListValues(),
        appConfigSetValues: (entries: unknown) =>
            mocks.appConfigSetValues(entries),
        appCommunityThemeStateGet: () => mocks.appCommunityThemeStateGet(),
        appCommunityThemeCatalogGet: () => mocks.appCommunityThemeCatalogGet(),
        appCommunityThemeStatsGet: () => mocks.appCommunityThemeStatsGet(),
        appCommunityThemeConfigure: (input: CommunityThemeConfigureInput) =>
            mocks.appCommunityThemeConfigure(input),
        appCommunityThemeInstallReport: (themeId: string) =>
            mocks.appCommunityThemeInstallReport(themeId)
    }
}));

vi.mock('@/services/runtime-event-bridge/subscription', () => ({
    subscribeRuntimeEvent: (
        name: string,
        handler: (payload: unknown) => void
    ) => mocks.subscribeRuntimeEvent(name, handler)
}));

type ProjectionEventHandler = (payload: CommunityThemeProjection) => void;

const projectionHandlers: Record<string, ProjectionEventHandler> = {};

function installed(
    overrides: Partial<CommunityThemeInstallMetadata> = {}
): CommunityThemeInstallMetadata {
    return {
        themeId: 'aurora',
        themeName: 'Aurora',
        version: '1.0.0',
        sourceUrl: 'https://example.test/aurora/theme.css',
        sha256: 'abc',
        installedAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
        darkMode: true,
        accentMode: true,
        modeSwitch: true,
        ...overrides
    };
}

function manifest(
    overrides: Partial<CommunityThemeManifest> = {}
): CommunityThemeManifest {
    return {
        id: 'aurora',
        name: 'Aurora',
        version: '1.0.0',
        author: { name: 'Someone', github: 'someone', url: null },
        description: 'A theme',
        tags: ['dark'],
        testedWith: '2.0.0',
        remoteAssets: false,
        darkMode: true,
        accentMode: true,
        modeSwitch: true,
        previewUrl: 'https://example.test/aurora/preview.webp',
        readmeUrl: 'https://example.test/aurora/README.md',
        ...overrides
    };
}

function projection(
    overrides: Partial<CommunityThemeProjection> = {}
): CommunityThemeProjection {
    return {
        revision: 1,
        catalogUrl: 'https://example.test/index.json',
        enabled: false,
        installedTheme: null,
        installedThemes: [],
        installedCssSnapshot: '',
        overrideCss: '',
        overrideCssEnabled: false,
        updates: [],
        ...overrides
    };
}

function catalog(themes: CommunityThemeManifest[] = [manifest()]) {
    return {
        sourceUrl: 'https://example.test/index.json',
        schemaVersion: 1,
        themes
    } satisfies CommunityThemeCatalog;
}

function configRows(rows: Array<[string, string]> = []) {
    return rows.map(([key, value]) => ({ key, value }));
}

function setSystemDark(isDark: boolean): void {
    window.matchMedia = ((query: string) => ({
        matches: isDark,
        media: query,
        onchange: null,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => false
    })) as unknown as typeof window.matchMedia;
}

function cssLayer(layer: string): HTMLStyleElement | null {
    return document.head.querySelector<HTMLStyleElement>(
        `style[data-vrcx-0-css-layer="${layer}"]`
    );
}

describe('mobileThemesController', () => {
    beforeEach(() => {
        mocks.appConfigListValues.mockReset().mockResolvedValue(configRows());
        mocks.appConfigSetValues.mockReset().mockResolvedValue(null);
        mocks.appCommunityThemeStateGet
            .mockReset()
            .mockResolvedValue(projection());
        mocks.appCommunityThemeCatalogGet
            .mockReset()
            .mockResolvedValue(catalog());
        mocks.appCommunityThemeStatsGet.mockReset().mockResolvedValue({});
        mocks.appCommunityThemeConfigure
            .mockReset()
            .mockResolvedValue(projection());
        mocks.appCommunityThemeInstallReport
            .mockReset()
            .mockResolvedValue(true);
        mocks.subscribeRuntimeEvent
            .mockReset()
            .mockImplementation(
                (name: string, handler: ProjectionEventHandler) => {
                    projectionHandlers[name] = handler;
                    return Promise.resolve(() => undefined);
                }
            );
        window.__TAURI_INTERNALS__ = {};
        setSystemDark(false);
        document.head
            .querySelectorAll('style[data-vrcx-0-css-layer]')
            .forEach((element) => element.remove());
        document.documentElement.removeAttribute('data-theme');
        document.documentElement.removeAttribute('data-theme-color');
        document.documentElement.removeAttribute(
            'data-vrcx-0-community-theme-appearance'
        );
        document.documentElement.removeAttribute(
            'data-vrcx-0-community-theme-accent'
        );
        document.documentElement.className = '';
        document.documentElement.removeAttribute('style');
        resetMobileThemesRuntimeForTests();
    });

    it('初始化：读配置 + 投影 + 目录 + 统计，并落到 DOM', async () => {
        mocks.appConfigListValues.mockResolvedValue(
            configRows([
                ['config:vrcx_thememode', 'dark'],
                ['config:vrcx_themecolor', 'blue'],
                ['config:vrcx_communitythemeaccentoverride', 'false']
            ])
        );
        mocks.appCommunityThemeStateGet.mockResolvedValue(
            projection({
                enabled: true,
                installedTheme: installed(),
                installedThemes: [installed()],
                installedCssSnapshot: ':root { --aurora: 1; }'
            })
        );
        mocks.appCommunityThemeStatsGet.mockResolvedValue({
            aurora: { downloads: 12 }
        });

        await initializeMobileThemes();

        const state = useMobileThemesStore.getState();
        expect(state.status).toBe('ready');
        expect(state.themeMode).toBe('dark');
        expect(state.themeColor).toBe('blue');
        expect(state.catalog).toHaveLength(1);
        expect(state.statsById.aurora.downloads).toBe(12);
        expect(state.enabled).toBe(true);

        const root = document.documentElement;
        expect(root.classList.contains('dark')).toBe(true);
        expect(root.getAttribute('data-theme')).toBe('dark');
        expect(root.getAttribute('data-theme-color')).toBe('blue');
        expect(root.style.getPropertyValue('--vrcx-theme-primary')).toBe(
            'var(--color-blue-600)'
        );
        expect(cssLayer('installed-theme')?.textContent).toContain('--aurora');
    });

    it('宿主不可用：不发命令，落到 host-unavailable', async () => {
        delete window.__TAURI_INTERNALS__;

        await initializeMobileThemes();

        expect(useMobileThemesStore.getState().status).toBe('host-unavailable');
        expect(mocks.appConfigListValues).not.toHaveBeenCalled();
        expect(mocks.appCommunityThemeStateGet).not.toHaveBeenCalled();
    });

    it('首次加载失败：整页失败态并保留原始错误', async () => {
        mocks.appCommunityThemeStateGet.mockRejectedValue(
            new Error('state boom')
        );

        await initializeMobileThemes();

        const state = useMobileThemesStore.getState();
        expect(state.status).toBe('error');
        expect(state.error).toBe('state boom');
        expect(state.catalog).toHaveLength(0);
    });

    it('目录首次加载失败：页面照常可用，只记目录错误', async () => {
        mocks.appCommunityThemeCatalogGet.mockRejectedValue(
            new Error('catalog boom')
        );

        await initializeMobileThemes();

        const state = useMobileThemesStore.getState();
        // 目录要连上游仓库：拿不到时主题源 / 明暗 / 强调色 / 自定义 CSS 必须照样可用，
        // 所以整页保持 ready，只把错误记在社区主题那一块。
        expect(state.status).toBe('ready');
        expect(state.catalogError).toBe('catalog boom');
    });

    it('目录刷新失败：保留已加载的主题，只给失败提示', async () => {
        await initializeMobileThemes();
        expect(useMobileThemesStore.getState().catalog).toHaveLength(1);

        mocks.appCommunityThemeCatalogGet.mockRejectedValue(
            new Error('offline')
        );
        await refreshMobileThemeCatalog();

        const state = useMobileThemesStore.getState();
        expect(state.status).toBe('ready');
        expect(state.catalogError).toBe('offline');
        expect(state.catalog).toHaveLength(1);
        expect(state.feedback).toEqual({
            tone: 'error',
            messageKey: 'themes.feedback.check_failed',
            detail: 'offline'
        });
    });

    it('安装：命令 + 上报 + 下载量 +1 + 成功提示', async () => {
        await initializeMobileThemes();
        mocks.appCommunityThemeConfigure.mockResolvedValue(
            projection({
                revision: 2,
                enabled: true,
                installedTheme: installed(),
                installedThemes: [installed()],
                installedCssSnapshot: ':root { --aurora: 1; }'
            })
        );

        await installMobileTheme(manifest());
        await vi.waitFor(() => {
            expect(mocks.appCommunityThemeInstallReport).toHaveBeenCalledWith(
                'aurora'
            );
        });

        expect(mocks.appCommunityThemeConfigure).toHaveBeenCalledWith({
            kind: 'install',
            themeId: 'aurora'
        });
        const state = useMobileThemesStore.getState();
        expect(state.enabled).toBe(true);
        expect(state.statsById.aurora.downloads).toBe(1);
        expect(state.feedback?.tone).toBe('success');
        expect(state.feedback?.messageKey).toBe(
            'themes.feedback.theme_enabled'
        );
        expect(cssLayer('installed-theme')).not.toBeNull();
    });

    it('禁用：投影应用后 CSS 层被移除', async () => {
        mocks.appCommunityThemeStateGet.mockResolvedValue(
            projection({
                enabled: true,
                installedTheme: installed(),
                installedThemes: [installed()],
                installedCssSnapshot: ':root { --aurora: 1; }'
            })
        );
        await initializeMobileThemes();
        expect(cssLayer('installed-theme')).not.toBeNull();

        mocks.appCommunityThemeConfigure.mockResolvedValue(
            projection({
                revision: 2,
                enabled: false,
                installedTheme: installed(),
                installedThemes: [installed()]
            })
        );
        await disableMobileTheme();

        expect(mocks.appCommunityThemeConfigure).toHaveBeenCalledWith({
            kind: 'disable'
        });
        expect(useMobileThemesStore.getState().enabled).toBe(false);
        expect(cssLayer('installed-theme')).toBeNull();
        expect(useMobileThemesStore.getState().feedback?.messageKey).toBe(
            'themes.feedback.theme_disabled'
        );
    });

    it('自定义 CSS：应用后注入 user-override 层，禁用后移除但保留原文，清空后为空', async () => {
        await initializeMobileThemes();
        const cssText = ':root { --vrcx-0-main-content-surface: transparent; }';

        mocks.appCommunityThemeConfigure.mockResolvedValue(
            projection({
                revision: 2,
                overrideCss: cssText,
                overrideCssEnabled: true
            })
        );
        await saveMobileThemeOverrideCss(cssText);

        expect(mocks.appCommunityThemeConfigure).toHaveBeenLastCalledWith({
            kind: 'setOverride',
            cssText
        });
        expect(cssLayer('user-override')?.textContent).toBe(cssText);
        expect(useMobileThemesStore.getState().overrideCssLength).toBe(
            cssText.length
        );

        mocks.appCommunityThemeConfigure.mockResolvedValue(
            projection({
                revision: 3,
                overrideCss: cssText,
                overrideCssEnabled: false
            })
        );
        await disableMobileThemeOverrideCss();

        expect(cssLayer('user-override')).toBeNull();
        const disabledState = useMobileThemesStore.getState();
        expect(disabledState.overrideCss).toBe(cssText);
        expect(disabledState.overrideCssLength).toBe(0);

        mocks.appCommunityThemeConfigure.mockResolvedValue(
            projection({
                revision: 4,
                overrideCss: '',
                overrideCssEnabled: false
            })
        );
        await clearMobileThemeOverrideCss();

        expect(mocks.appCommunityThemeConfigure).toHaveBeenLastCalledWith({
            kind: 'setOverride',
            cssText: ''
        });
        expect(cssLayer('user-override')).toBeNull();
        expect(useMobileThemesStore.getState().overrideCss).toBe('');
        expect(useMobileThemesStore.getState().feedback?.messageKey).toBe(
            'themes.feedback.override_cleared'
        );
    });

    it('明暗：写 configs（深色顺带写 lastDarkTheme）并落 DOM', async () => {
        await initializeMobileThemes();

        await setMobileThemeMode('dark');

        expect(mocks.appConfigSetValues).toHaveBeenCalledWith([
            { key: 'config:vrcx_thememode', value: 'dark' },
            { key: 'config:vrcx_lastdarktheme', value: 'dark' }
        ]);
        expect(useMobileThemesStore.getState().themeMode).toBe('dark');
        expect(document.documentElement.classList.contains('dark')).toBe(true);
    });

    it('明暗：跟随系统时按系统偏好落 class', async () => {
        await initializeMobileThemes();
        setSystemDark(true);

        await setMobileThemeMode('system');

        expect(mocks.appConfigSetValues).toHaveBeenCalledWith([
            { key: 'config:vrcx_thememode', value: 'system' }
        ]);
        expect(document.documentElement.classList.contains('dark')).toBe(true);
    });

    it('明暗：社区主题锁死明暗时拒绝写入', async () => {
        mocks.appCommunityThemeStateGet.mockResolvedValue(
            projection({
                enabled: true,
                installedTheme: installed({
                    modeSwitch: false,
                    darkMode: true
                }),
                installedThemes: [installed({ modeSwitch: false })]
            })
        );
        await initializeMobileThemes();
        mocks.appConfigSetValues.mockClear();

        await setMobileThemeMode('light');

        expect(mocks.appConfigSetValues).not.toHaveBeenCalled();
        expect(document.documentElement.classList.contains('dark')).toBe(true);
        expect(
            document.documentElement.getAttribute(
                'data-vrcx-0-community-theme-appearance'
            )
        ).toBe('dark');
    });

    it('强调色：主题接管时拒绝写入；打开覆盖开关后放行', async () => {
        mocks.appCommunityThemeStateGet.mockResolvedValue(
            projection({
                enabled: true,
                installedTheme: installed({ accentMode: false }),
                installedThemes: [installed({ accentMode: false })]
            })
        );
        await initializeMobileThemes();
        expect(
            document.documentElement.getAttribute(
                'data-vrcx-0-community-theme-accent'
            )
        ).toBe('theme');
        mocks.appConfigSetValues.mockClear();

        await setMobileThemeColor('red');
        expect(mocks.appConfigSetValues).not.toHaveBeenCalled();

        await setMobileThemeAccentOverride(true);
        expect(mocks.appConfigSetValues).toHaveBeenCalledWith([
            {
                key: 'config:vrcx_communitythemeaccentoverride',
                value: 'true'
            }
        ]);
        expect(
            document.documentElement.getAttribute(
                'data-vrcx-0-community-theme-accent'
            )
        ).toBe('override');

        mocks.appConfigSetValues.mockClear();
        await setMobileThemeColor('red');
        expect(mocks.appConfigSetValues).toHaveBeenCalledWith([
            { key: 'config:vrcx_themecolor', value: 'red' }
        ]);
        expect(document.documentElement.getAttribute('data-theme-color')).toBe(
            'red'
        );
    });

    it('投影事件：revision 不前进的旧投影整份跳过', async () => {
        await initializeMobileThemes();
        const handler = projectionHandlers.communityThemeState;
        expect(handler).toBeTypeOf('function');

        handler(
            projection({
                revision: 5,
                enabled: true,
                installedTheme: installed(),
                installedThemes: [installed()],
                installedCssSnapshot: ':root { --aurora: 1; }'
            })
        );
        expect(useMobileThemesStore.getState().enabled).toBe(true);

        handler(
            projection({
                revision: 3,
                enabled: false,
                installedTheme: null,
                installedThemes: []
            })
        );

        expect(useMobileThemesStore.getState().enabled).toBe(true);
        expect(cssLayer('installed-theme')).not.toBeNull();
    });
});
