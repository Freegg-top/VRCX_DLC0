// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    fetchChangelogReleases: vi.fn(),
    startDownload: vi.fn(),
    confirmInstall: vi.fn(),
    getDownloadStatus: vi.fn(),
    cancelDownload: vi.fn(),
    restartApplication: vi.fn(),
    configGetString: vi.fn(),
    configSetString: vi.fn(),
    openExternalLink: vi.fn()
}));

vi.mock('react-i18next', () => {
    const t = (key: string, values?: Record<string, unknown>) =>
        values ? `${key}:${JSON.stringify(values)}` : key;
    return {
        useTranslation: () => ({
            t,
            i18n: { language: 'en', resolvedLanguage: 'en' }
        })
    };
});

vi.mock('@/services/changelogService', () => ({
    buildChangelogSections: (releases: unknown[]) =>
        (releases as Array<{ canonicalVersion: string }>).map((release) => ({
            id: release.canonicalVersion,
            release,
            note: '',
            entries: [{ lang: 'en', label: 'English', markdown: 'notes' }]
        })),
    fetchChangelogReleases: mocks.fetchChangelogReleases,
    findChangelogRelease: (
        releases: Array<{ canonicalVersion: string }>,
        version?: string
    ) =>
        releases.find((release) => release.canonicalVersion === version) ??
        null,
    getCurrentVersion: () => '2.6.0',
    resolvePreferredChangelogLanguage: () => 'en'
}));

vi.mock('@/services/entityMediaService', () => ({
    openExternalLink: mocks.openExternalLink
}));

vi.mock('@/services/update-service/downloadInstall', () => ({
    startDownload: mocks.startDownload,
    confirmInstall: mocks.confirmInstall,
    getDownloadStatus: mocks.getDownloadStatus,
    cancelDownload: mocks.cancelDownload
}));

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getString: mocks.configGetString,
        setString: mocks.configSetString
    }
}));

vi.mock('@/services/shellIntegrationService', () => ({
    restartApplication: mocks.restartApplication
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: vi.fn(), close: vi.fn() }
}));

vi.mock('@/services/i18nService', () => ({
    default: { t: (key: string) => key }
}));

vi.mock('@/ui/shadcn/button', async () => {
    const ReactRuntime = await import('react');

    return {
        Button: ({
            children,
            ...props
        }: React.ComponentProps<'button'> & { variant?: string }) =>
            ReactRuntime.createElement('button', props, children)
    };
});

vi.mock('@/ui/shadcn/badge', async () => {
    const ReactRuntime = await import('react');

    return {
        Badge: ({ children }: React.PropsWithChildren) =>
            ReactRuntime.createElement('span', null, children)
    };
});

vi.mock('@/ui/shadcn/dialog', async () => {
    const ReactRuntime = await import('react');

    return {
        Dialog: ({ children }: React.PropsWithChildren) =>
            ReactRuntime.createElement('div', null, children),
        DialogClose: ({ render }: { render?: React.ReactElement }) => render,
        DialogContent: ({ children }: React.PropsWithChildren) =>
            ReactRuntime.createElement('section', null, children),
        DialogFooter: ({ children }: React.PropsWithChildren) =>
            ReactRuntime.createElement('footer', null, children),
        DialogHeader: ({ children }: React.PropsWithChildren) =>
            ReactRuntime.createElement('header', null, children),
        DialogTitle: ({ children }: React.PropsWithChildren) =>
            ReactRuntime.createElement('h1', null, children)
    };
});

vi.mock('@/ui/shadcn/select', async () => {
    const ReactRuntime = await import('react');

    return {
        Select: ({ children }: React.PropsWithChildren) =>
            ReactRuntime.createElement('div', null, children),
        SelectContent: ({ children }: React.PropsWithChildren) =>
            ReactRuntime.createElement('div', null, children),
        SelectGroup: ({ children }: React.PropsWithChildren) =>
            ReactRuntime.createElement('div', null, children),
        SelectItem: ({ children }: React.PropsWithChildren) =>
            ReactRuntime.createElement('span', null, children),
        SelectTrigger: ({ children }: React.PropsWithChildren) =>
            ReactRuntime.createElement('span', null, children),
        SelectValue: () => null
    };
});

vi.mock('@/ui/shadcn/spinner', async () => {
    const ReactRuntime = await import('react');

    return { Spinner: () => ReactRuntime.createElement('span', null, '...') };
});

vi.mock('@/ui/shadcn/tabs', async () => {
    const ReactRuntime = await import('react');

    return {
        Tabs: ({ children }: React.PropsWithChildren) =>
            ReactRuntime.createElement('div', null, children),
        TabsList: ({ children }: React.PropsWithChildren) =>
            ReactRuntime.createElement('div', null, children),
        TabsTrigger: ({ children }: React.PropsWithChildren) =>
            ReactRuntime.createElement('span', null, children)
    };
});

import { useRuntimeStore } from '@/state/runtimeStore';

import { ChangelogDialog, ChangelogMarkdown } from './ChangelogDialog';

const RELEASE = {
    canonicalVersion: '2.6.0',
    displayVersion: '2.6.0',
    tagName: 'v2.6.0',
    displayName: 'VRCX_DLC0 2.6.0',
    publishedAt: '2026-06-22T00:00:00Z',
    body: 'notes',
    htmlUrl: 'https://example.test/releases/v2.6.0',
    channel: 'stable',
    updaterType: 'manual',
    manifestUrl: '',
    target: '',
    source: 's3',
    alternateManifestUrl: ''
};

function availableUpdate(overrides: Record<string, unknown> = {}) {
    useRuntimeStore.getState().setUpdateLoopState({
        hasAvailableUpdate: true,
        latestUpdaterRelease: {
            ...RELEASE,
            canonicalVersion: '2.7.0',
            displayVersion: '2.7.0',
            tagName: 'v2.7.0',
            displayName: 'VRCX_DLC0 2.7.0',
            updaterType: 'tauri',
            manifestUrl: 'https://example.test/latest.json',
            target: 'windows-x86_64-stable',
            currentVersion: '2.6.0',
            latestVersion: '2.7.0',
            title: 'VRCX_DLC0 2.7.0',
            ...overrides
        } as never
    });
}

describe('ChangelogMarkdown', () => {
    it('renders GitHub-style soft line breaks in release markdown', () => {
        const { container } = render(
            <ChangelogMarkdown>{'v2.24.3\n**新增内容：**'}</ChangelogMarkdown>
        );

        expect(container.innerHTML).toMatch(
            /v2\.24\.3<br\s*\/?>\s*<strong>新增内容：<\/strong>/
        );
    });
});

describe('ChangelogDialog download entry', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useRuntimeStore.getState().resetRuntimeState();
        mocks.fetchChangelogReleases.mockResolvedValue([RELEASE]);
        mocks.configGetString.mockResolvedValue('s3');
        mocks.configSetString.mockResolvedValue(null);
        mocks.startDownload.mockResolvedValue({
            version: '2.7.0',
            phase: 'downloading',
            startedAt: '2026-07-18T00:00:00.000Z',
            downloadedBytes: 0,
            totalBytes: 100,
            percent: 0,
            error: null
        });
    });

    afterEach(() => {
        cleanup();
    });

    it('offers the download entry when a new version is available', async () => {
        availableUpdate();

        render(<ChangelogDialog open onOpenChange={vi.fn()} />);

        expect(
            await screen.findByRole('button', {
                name: 'dialog.change_log.download_update'
            })
        ).toBeTruthy();
        expect(
            screen.getByRole('button', {
                name: 'dialog.change_log.star_on_github'
            })
        ).toBeTruthy();
        expect(
            screen.getByRole('button', { name: 'common.actions.close' })
        ).toBeTruthy();
        expect(mocks.startDownload).not.toHaveBeenCalled();
    });

    it('keeps the download action in the footer button row', async () => {
        availableUpdate();

        render(<ChangelogDialog open onOpenChange={vi.fn()} />);

        const downloadButton = await screen.findByRole('button', {
            name: 'dialog.change_log.download_update'
        });
        const starButton = screen.getByRole('button', {
            name: 'dialog.change_log.star_on_github'
        });
        const closeButton = screen.getByRole('button', {
            name: 'common.actions.close'
        });

        // 同一行：下载 / Star / 关闭在同一个按钮组里，不再是两排按钮。
        expect(downloadButton.parentElement).toBe(starButton.parentElement);
        expect(starButton.parentElement).toBe(closeButton.parentElement);
        // 顺序：下载 → Star → 关闭。
        expect(
            downloadButton.compareDocumentPosition(starButton) &
                Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
        expect(
            starButton.compareDocumentPosition(closeButton) &
                Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
        // 状态区在页脚之外（页脚上方），页脚里只有支持文案 + 按钮行。
        const footer = document.querySelector('footer');
        expect(footer?.contains(downloadButton)).toBe(true);
    });

    it('puts the progress row above the footer while downloading', async () => {
        availableUpdate();

        render(<ChangelogDialog open onOpenChange={vi.fn()} />);

        await screen.findByRole('button', {
            name: 'dialog.change_log.download_update'
        });
        act(() => {
            useRuntimeStore.getState().setUpdateLoopState({
                downloadState: 'downloading',
                downloadedVersion: '2.7.0',
                downloadProgress: 42,
                downloadedBytes: 42 * 1024 * 1024
            });
        });

        const percent = await screen.findByText('42%');
        const footer = document.querySelector('footer');
        // 进度在页脚之外（整行放在页脚上方），取消按钮并进页脚按钮组。
        expect(footer?.contains(percent)).toBe(false);
        const cancelButton = screen.getByRole('button', {
            name: 'common.actions.cancel'
        });
        expect(footer?.contains(cancelButton)).toBe(true);
        expect(cancelButton.parentElement).toBe(
            screen.getByRole('button', {
                name: 'dialog.change_log.star_on_github'
            }).parentElement
        );
    });

    it('shows no download entry without a new version', async () => {
        render(<ChangelogDialog open onOpenChange={vi.fn()} />);

        await waitFor(() =>
            expect(mocks.fetchChangelogReleases).toHaveBeenCalled()
        );
        expect(
            screen.queryByRole('button', {
                name: 'dialog.change_log.download_update'
            })
        ).toBeNull();
        expect(
            screen.getByRole('button', {
                name: 'dialog.change_log.star_on_github'
            })
        ).toBeTruthy();
    });

    it('shows no download entry for a manual release', async () => {
        availableUpdate({ updaterType: 'manual' });

        render(<ChangelogDialog open onOpenChange={vi.fn()} />);

        await waitFor(() =>
            expect(mocks.fetchChangelogReleases).toHaveBeenCalled()
        );
        expect(
            screen.queryByRole('button', {
                name: 'dialog.change_log.download_update'
            })
        ).toBeNull();
    });
});
