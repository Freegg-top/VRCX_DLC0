// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
    CommunityThemeConfigureInput,
    CommunityThemeInstallMetadata,
    CommunityThemeManifest,
    CommunityThemeProjection
} from '../bindings';
import { resetMobileThemesRuntimeForTests } from '../runtime/mobileThemesController';
import { ThemesPage } from './ThemesPage';

/**
 * 主题页：来源页签（默认 / 社区）、社区主题列表与详情面板、删除二次确认、
 * 强调色、自定义 CSS 编辑器，以及宿主不可用 / 首次加载失败两种空态。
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

describe('ThemesPage', () => {
    beforeEach(() => {
        mocks.appConfigListValues.mockReset().mockResolvedValue([]);
        mocks.appConfigSetValues.mockReset().mockResolvedValue(null);
        mocks.appCommunityThemeStateGet
            .mockReset()
            .mockResolvedValue(projection());
        mocks.appCommunityThemeCatalogGet.mockReset().mockResolvedValue({
            sourceUrl: 'https://example.test/index.json',
            schemaVersion: 1,
            themes: [manifest()]
        });
        mocks.appCommunityThemeStatsGet
            .mockReset()
            .mockResolvedValue({ aurora: { downloads: 3 } });
        mocks.appCommunityThemeConfigure
            .mockReset()
            .mockResolvedValue(projection());
        mocks.appCommunityThemeInstallReport
            .mockReset()
            .mockResolvedValue(true);
        mocks.subscribeRuntimeEvent
            .mockReset()
            .mockResolvedValue(() => undefined);
        window.__TAURI_INTERNALS__ = {};
        document.head
            .querySelectorAll('style[data-vrcx-0-css-layer]')
            .forEach((element) => element.remove());
        document.documentElement.className = '';
        document.documentElement.removeAttribute('style');
        resetMobileThemesRuntimeForTests();
    });

    afterEach(() => {
        cleanup();
    });

    it('默认主题页签：来源 / 强调色 / 自定义 CSS 三块都在', async () => {
        render(<ThemesPage />);

        await screen.findByRole('button', { name: 'themes.source.built_in' });
        expect(
            screen.getByRole('button', { name: 'themes.source.community' })
        ).toBeTruthy();
        expect(screen.getByText('themes.accent.header')).toBeTruthy();
        expect(screen.getByText('themes.custom_css.header')).toBeTruthy();
        // 社区主题区在默认主题页签下不渲染（与桌面一致）。
        expect(screen.queryByText('themes.community.tabs.all')).toBeNull();
    });

    it('切到社区主题：出筛选 / 搜索 / 列表，点行开详情并安装', async () => {
        render(<ThemesPage />);
        fireEvent.click(
            await screen.findByRole('button', {
                name: 'themes.source.community'
            })
        );

        const row = await screen.findByRole('button', {
            name: 'themes.community.action.open_detail: Aurora'
        });
        fireEvent.click(row);

        const installButton = await screen.findByRole('button', {
            name: 'themes.community.action.install'
        });
        fireEvent.click(installButton);

        await waitFor(() => {
            expect(mocks.appCommunityThemeConfigure).toHaveBeenCalledWith({
                kind: 'install',
                themeId: 'aurora'
            });
        });
    });

    it('当前主题：更多操作 → 删除主题 → 二次确认后才发命令', async () => {
        mocks.appCommunityThemeStateGet.mockResolvedValue(
            projection({
                enabled: true,
                installedTheme: installed(),
                installedThemes: [installed()],
                installedCssSnapshot: ':root { --aurora: 1; }'
            })
        );
        render(<ThemesPage />);

        const moreButton = await screen.findByRole('button', {
            name: 'themes.community.action.more'
        });
        fireEvent.click(moreButton);

        fireEvent.click(
            await screen.findByRole('button', {
                name: 'themes.community.action.delete_theme'
            })
        );

        // 二次确认面板先出现，此时还没有任何命令。
        expect(
            await screen.findByText('themes.confirm.delete_theme_description')
        ).toBeTruthy();
        expect(mocks.appCommunityThemeConfigure).not.toHaveBeenCalled();

        fireEvent.click(
            screen.getByRole('button', {
                name: 'themes.confirm.delete_theme_confirm'
            })
        );

        await waitFor(() => {
            expect(mocks.appCommunityThemeConfigure).toHaveBeenCalledWith({
                kind: 'delete',
                themeId: 'aurora'
            });
        });
    });

    it('强调色：点预设写配置并落 data-theme-color', async () => {
        render(<ThemesPage />);

        fireEvent.click(
            await screen.findByRole('button', { name: 'themes.color.blue' })
        );

        await waitFor(() => {
            expect(mocks.appConfigSetValues).toHaveBeenCalledWith([
                { key: 'config:vrcx_themecolor', value: 'blue' }
            ]);
        });
        expect(document.documentElement.getAttribute('data-theme-color')).toBe(
            'blue'
        );
    });

    it('自定义 CSS：展开编辑器 → 输入 → 应用；清空要二次确认', async () => {
        render(<ThemesPage />);

        fireEvent.click(
            await screen.findByRole('button', {
                name: 'themes.custom_css.edit'
            })
        );
        const textarea = screen.getByPlaceholderText(
            'themes.custom_css.placeholder'
        );
        fireEvent.change(textarea, { target: { value: ':root { --x: 1; }' } });
        fireEvent.click(
            screen.getByRole('button', { name: 'themes.custom_css.apply' })
        );

        await waitFor(() => {
            expect(mocks.appCommunityThemeConfigure).toHaveBeenCalledWith({
                kind: 'setOverride',
                cssText: ':root { --x: 1; }'
            });
        });

        mocks.appCommunityThemeConfigure.mockClear();
        fireEvent.click(
            screen.getByRole('button', { name: 'themes.custom_css.clear' })
        );
        expect(
            await screen.findByText('themes.confirm.clear_override_description')
        ).toBeTruthy();
        expect(mocks.appCommunityThemeConfigure).not.toHaveBeenCalled();

        fireEvent.click(
            screen.getByRole('button', {
                name: 'themes.confirm.clear_override_confirm'
            })
        );
        await waitFor(() => {
            expect(mocks.appCommunityThemeConfigure).toHaveBeenCalledWith({
                kind: 'setOverride',
                cssText: ''
            });
        });
    });

    it('宿主不可用：落到 host-unavailable 空态且不发命令', async () => {
        delete window.__TAURI_INTERNALS__;
        render(<ThemesPage />);

        expect(await screen.findByText('themes.host_unavailable')).toBeTruthy();
        expect(mocks.appCommunityThemeStateGet).not.toHaveBeenCalled();
    });

    it('社区目录加载失败：本地区块照常可用，只给目录失败提示 + 重试', async () => {
        mocks.appCommunityThemeCatalogGet.mockRejectedValueOnce(
            new Error('catalog boom')
        );
        render(<ThemesPage />);

        // 本机配置驱动的区块必须照常出现（否则网络受限的用户连明暗都改不了）。
        expect(
            await screen.findByRole('button', {
                name: 'themes.source.built_in'
            })
        ).toBeTruthy();
        expect(screen.getByText('themes.catalog_failed')).toBeTruthy();

        mocks.appCommunityThemeCatalogGet.mockResolvedValue({
            sourceUrl: 'https://example.test/index.json',
            themes: [manifest()]
        });
        fireEvent.click(screen.getByRole('button', { name: 'common.retry' }));

        await waitFor(() => {
            expect(screen.queryByText('themes.catalog_failed')).toBeNull();
        });
    });

    it('首次加载失败：失败态 + 重试', async () => {
        mocks.appCommunityThemeStateGet.mockRejectedValueOnce(
            new Error('state boom')
        );
        render(<ThemesPage />);

        expect(await screen.findByText('themes.load_failed')).toBeTruthy();
        const retry = screen.getByRole('button', { name: 'common.retry' });

        mocks.appCommunityThemeStateGet.mockResolvedValue(projection());
        fireEvent.click(retry);

        await waitFor(() => {
            expect(
                screen.getByRole('button', { name: 'themes.source.built_in' })
            ).toBeTruthy();
        });
    });
});
