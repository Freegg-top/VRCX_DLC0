// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    previewStableReleaseCheck: vi.fn(),
    appAppUpdateCheckRun: vi.fn(),
    startDownload: vi.fn(),
    getDownloadStatus: vi.fn(),
    confirmInstall: vi.fn(),
    cancelDownload: vi.fn(),
    restartApplication: vi.fn(),
    openExternalLink: vi.fn(),
    configGetString: vi.fn(),
    configSetString: vi.fn(),
    toastAdd: vi.fn(),
    toastClose: vi.fn(),
    updateCheckDisabled: false,
    previewBuild: false
}));

vi.mock('react-i18next', () => {
    const t = (key: string, values?: Record<string, unknown>) =>
        values ? `${key}:${JSON.stringify(values)}` : key;
    return { useTranslation: () => ({ t }) };
});

// 只替换叶子命令层：状态机、下载源配置读写走真实实现。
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

vi.mock('@/shared/buildLabel', () => ({
    isUpdateCheckDisabledBuild: () => mocks.updateCheckDisabled,
    isPreviewBuildLabel: () => mocks.previewBuild
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appAppUpdateCheckRun: mocks.appAppUpdateCheckRun
    }
}));

vi.mock('@/services/entityMediaService', () => ({
    openExternalLink: mocks.openExternalLink
}));

vi.mock('@/services/shellIntegrationService', () => ({
    restartApplication: mocks.restartApplication
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: mocks.toastAdd, close: mocks.toastClose }
}));

vi.mock('@/services/i18nService', () => ({
    default: { t: (key: string) => key }
}));

vi.mock('@/ui/shadcn/button', async () => {
    const React = await import('react');

    return {
        Button: ({ children, ...props }: React.ComponentProps<'button'>) =>
            React.createElement('button', props, children)
    };
});

vi.mock('@/ui/shadcn/badge', async () => {
    const React = await import('react');

    return {
        Badge: ({ children }: React.PropsWithChildren) =>
            React.createElement('span', null, children)
    };
});

vi.mock('@/ui/shadcn/dialog', async () => {
    const React = await import('react');

    return {
        Dialog: ({ children }: React.PropsWithChildren) =>
            React.createElement('div', null, children),
        DialogContent: ({ children }: React.PropsWithChildren) =>
            React.createElement('section', null, children),
        DialogDescription: ({ children }: React.PropsWithChildren) =>
            React.createElement('p', null, children),
        DialogFooter: ({ children }: React.PropsWithChildren) =>
            React.createElement('footer', null, children),
        DialogHeader: ({ children }: React.PropsWithChildren) =>
            React.createElement('header', null, children),
        DialogTitle: ({ children }: React.PropsWithChildren) =>
            React.createElement('h1', null, children)
    };
});

vi.mock('@/ui/shadcn/field', async () => {
    const React = await import('react');

    return {
        Field: ({ children }: React.PropsWithChildren) =>
            React.createElement('div', null, children),
        FieldDescription: ({ children }: React.PropsWithChildren) =>
            React.createElement('p', null, children),
        FieldGroup: ({ children }: React.PropsWithChildren) =>
            React.createElement('div', null, children),
        FieldLabel: ({ children }: React.PropsWithChildren) =>
            React.createElement('label', null, children)
    };
});

vi.mock('@/ui/shadcn/select', async () => {
    const React = await import('react');

    return {
        Select: ({
            children,
            value,
            onValueChange
        }: React.PropsWithChildren<{
            value?: string;
            onValueChange?: (value: string | null) => void;
        }>) =>
            React.createElement(
                'select',
                {
                    'data-slot': 'select',
                    value,
                    onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                        onValueChange?.(event.currentTarget.value)
                },
                children
            ),
        SelectContent: ({ children }: React.PropsWithChildren) =>
            React.createElement(React.Fragment, null, children),
        SelectGroup: ({ children }: React.PropsWithChildren) =>
            React.createElement(React.Fragment, null, children),
        SelectItem: ({
            children,
            value
        }: React.PropsWithChildren<{ value: string }>) =>
            React.createElement('option', { value }, children),
        SelectTrigger: ({ children }: React.PropsWithChildren) =>
            React.createElement('span', null, children),
        SelectValue: () => null
    };
});

import {
    handleAppUpdateDownloadProgressEvent,
    handleAppUpdateDownloadStatusSnapshot
} from '@/services/updateInstallService';
import { useRuntimeStore } from '@/state/runtimeStore';

import { UpdaterDialog } from './UpdaterDialog';

const TauriRelease = {
    displayName: 'VRCX_DLC0 2.7.0',
    tagName: 'v2.7.0',
    htmlUrl: 'https://example.test/releases/v2.7.0',
    publishedAt: '2026-07-18T00:00:00Z',
    body: '',
    channel: 'stable' as const,
    canonicalVersion: '2.7.0',
    displayVersion: '2.7.0',
    manifestUrl: 'https://example.test/latest.json',
    target: 'windows-x86_64-stable',
    updaterType: 'tauri' as const
};

function availableUpdateSnapshot(release: unknown = TauriRelease) {
    return {
        hasAvailableUpdate: true,
        checkedAt: '2026-07-18T00:00:00.000Z',
        detail: 'Update available.',
        error: null,
        release,
        shouldNotify: false
    };
}

function button(name: string) {
    return screen.getByRole<HTMLButtonElement>('button', { name });
}

function findButton(name: string) {
    return screen.findByRole<HTMLButtonElement>('button', { name });
}

describe('UpdaterDialog', () => {
    afterEach(() => {
        cleanup();
    });

    beforeEach(() => {
        vi.clearAllMocks();
        mocks.updateCheckDisabled = false;
        mocks.previewBuild = false;
        mocks.confirmInstall.mockResolvedValue({});
        mocks.startDownload.mockResolvedValue({
            version: '2.7.0',
            phase: 'downloading',
            startedAt: '2026-07-18T00:00:00.000Z',
            downloadedBytes: 0,
            totalBytes: 100,
            percent: 0,
            error: null
        });
        mocks.restartApplication.mockResolvedValue(undefined);
        mocks.cancelDownload.mockResolvedValue({
            version: '2.7.0',
            phase: 'idle',
            startedAt: null,
            downloadedBytes: 0,
            totalBytes: 0,
            percent: 0,
            error: null
        });
        mocks.configGetString.mockResolvedValue('s3');
        mocks.configSetString.mockResolvedValue(null);
        mocks.getDownloadStatus.mockResolvedValue({
            version: '2.7.0',
            phase: 'downloading',
            startedAt: '2026-07-18T00:00:00.000Z',
            downloadedBytes: 0,
            totalBytes: 100,
            percent: 0,
            error: null
        });
        vi.stubGlobal('VERSION', '2.6.0');
        useRuntimeStore.getState().resetRuntimeState();
        mocks.appAppUpdateCheckRun.mockResolvedValue({
            hasAvailableUpdate: false,
            checkedAt: '',
            detail: '',
            error: null,
            release: null,
            shouldNotify: false
        });
    });

    it('only checks when opened and never starts a download', async () => {
        mocks.appAppUpdateCheckRun.mockResolvedValue(availableUpdateSnapshot());

        render(<UpdaterDialog open onOpenChange={vi.fn()} />);

        await waitFor(() =>
            expect(mocks.appAppUpdateCheckRun).toHaveBeenCalledOnce()
        );
        expect(mocks.startDownload).not.toHaveBeenCalled();
        expect(mocks.confirmInstall).not.toHaveBeenCalled();
        expect(
            await screen.findByRole('button', {
                name: 'dialog.vrcx_updater.download'
            })
        ).toBeTruthy();
    });

    it('shows the current and latest version for a new release', async () => {
        mocks.appAppUpdateCheckRun.mockResolvedValue(availableUpdateSnapshot());

        render(<UpdaterDialog open onOpenChange={vi.fn()} />);

        expect(await screen.findByText('2.6.0 -> 2.7.0')).toBeTruthy();
    });

    it('offers the download source selector and writes the choice to the config', async () => {
        mocks.appAppUpdateCheckRun.mockResolvedValue(availableUpdateSnapshot());

        render(<UpdaterDialog open onOpenChange={vi.fn()} />);

        const sourceSelect = (await screen.findByText(
            'dialog.vrcx_updater.source.label'
        )) as HTMLElement;
        expect(sourceSelect).toBeTruthy();
        const select = document.querySelector<HTMLSelectElement>(
            '[data-slot="select"]'
        );
        expect(select?.value).toBe('s3');
        expect(
            screen.getByRole('option', {
                name: 'dialog.vrcx_updater.source.s3_no_eta'
            })
        ).toBeTruthy();
        expect(
            screen.getByRole('option', {
                name: 'dialog.vrcx_updater.source.github_no_eta'
            })
        ).toBeTruthy();

        await act(async () => {
            if (!select) {
                throw new Error('source select is missing');
            }
            fireEvent.change(select, { target: { value: 'github' } });
        });

        expect(mocks.configSetString).toHaveBeenCalledWith(
            'updateSource',
            'github'
        );
    });

    it('shows no time on the source labels without a measured speed', async () => {
        mocks.configGetString.mockImplementation(async (key: string) =>
            key === 'updateSource' ? 's3' : ''
        );
        mocks.appAppUpdateCheckRun.mockResolvedValue(
            availableUpdateSnapshot({
                ...TauriRelease,
                installerSizeBytes: 300 * 1024 * 1024
            })
        );

        render(<UpdaterDialog open onOpenChange={vi.fn()} />);

        // 知道安装包大小，但没有实测速度：不编造时间。
        expect(
            await screen.findByRole('option', {
                name: 'dialog.vrcx_updater.source.s3_no_eta'
            })
        ).toBeTruthy();
        expect(
            screen.getByRole('option', {
                name: 'dialog.vrcx_updater.source.github_no_eta'
            })
        ).toBeTruthy();
    });

    it('shows the estimated time for the source with a measured speed', async () => {
        mocks.configGetString.mockImplementation(async (key: string) => {
            if (key === 'updateSource') {
                return 's3';
            }
            // 1 MB/s
            return key === 'updateSourceSpeed_s3' ? '1048576' : '';
        });
        mocks.appAppUpdateCheckRun.mockResolvedValue(
            availableUpdateSnapshot({
                ...TauriRelease,
                installerSizeBytes: 300 * 1024 * 1024
            })
        );

        render(<UpdaterDialog open onOpenChange={vi.fn()} />);

        const s3Option = await screen.findByRole('option', {
            name: /source\.s3_eta/
        });
        const expectedEta = `dialog.vrcx_updater.eta.minutes:${JSON.stringify({ count: 5 })}`;
        expect(s3Option.textContent).toBe(
            `dialog.vrcx_updater.source.s3_eta:${JSON.stringify({ eta: expectedEta })}`
        );
        // 另一条源没有实测速度：不显示时间。
        expect(
            screen.getByRole('option', {
                name: 'dialog.vrcx_updater.source.github_no_eta'
            })
        ).toBeTruthy();
    });

    it('shows a visible error when the cancel command fails', async () => {
        mocks.appAppUpdateCheckRun.mockResolvedValue(availableUpdateSnapshot());
        mocks.cancelDownload.mockRejectedValue(new Error('cancel rejected'));

        render(<UpdaterDialog open onOpenChange={vi.fn()} />);

        await findButton('dialog.vrcx_updater.download');
        await act(async () => {
            button('dialog.vrcx_updater.download').click();
        });
        act(() => {
            handleAppUpdateDownloadProgressEvent({
                version: '2.7.0',
                phase: 'downloading',
                startedAt: '2026-07-18T00:00:00.000Z',
                downloadedBytes: 42,
                totalBytes: 100,
                percent: 42
            });
        });

        await act(async () => {
            button('common.actions.cancel').click();
        });

        expect(await screen.findByText('cancel rejected')).toBeTruthy();
        // 后端还在下载：不能假装已经回到「可下载」。
        expect(
            screen.queryByRole('button', {
                name: 'dialog.vrcx_updater.download'
            })
        ).toBeNull();
    });

    it('runs download, cancel, and install without treating a cancel as a failure', async () => {
        mocks.appAppUpdateCheckRun.mockResolvedValue(availableUpdateSnapshot());

        render(<UpdaterDialog open onOpenChange={vi.fn()} />);

        await findButton('dialog.vrcx_updater.download');
        await act(async () => {
            button('dialog.vrcx_updater.download').click();
        });
        expect(mocks.startDownload).toHaveBeenCalledExactlyOnceWith('2.7.0');
        expect(mocks.confirmInstall).not.toHaveBeenCalled();
        await waitFor(() => expect(screen.getByText('0%')).toBeTruthy());

        act(() => {
            handleAppUpdateDownloadProgressEvent({
                version: '2.7.0',
                phase: 'downloading',
                startedAt: '2026-07-18T00:00:00.000Z',
                downloadedBytes: 42,
                totalBytes: 100,
                percent: 42
            });
        });
        expect(screen.getByText('42%')).toBeTruthy();
        expect(
            screen.queryByRole('button', {
                name: 'dialog.vrcx_updater.download'
            })
        ).toBeNull();

        await act(async () => {
            button('common.actions.cancel').click();
        });
        // 真·取消：后端命令被调用，界面回到「可下载」。
        expect(mocks.cancelDownload).toHaveBeenCalledOnce();
        expect(
            screen.getByRole('button', {
                name: 'dialog.vrcx_updater.download'
            })
        ).toBeTruthy();
        expect(
            screen.queryByText('message.vrcx_updater.failed_install')
        ).toBeNull();
        expect(mocks.confirmInstall).not.toHaveBeenCalled();
        expect(mocks.toastAdd).not.toHaveBeenCalled();

        // 取消后同版本的后端事件一律忽略，不会冒出「安装并重启」。
        act(() => {
            handleAppUpdateDownloadProgressEvent({
                version: '2.7.0',
                phase: 'downloaded',
                startedAt: null,
                downloadedBytes: 100,
                totalBytes: 100,
                percent: 100
            });
        });
        expect(
            screen.queryByRole('button', {
                name: 'dialog.system.action.install_and_restart'
            })
        ).toBeNull();

        await findButton('dialog.vrcx_updater.download');
        await act(async () => {
            button('dialog.vrcx_updater.download').click();
        });
        act(() => {
            handleAppUpdateDownloadProgressEvent({
                version: '2.7.0',
                phase: 'downloaded',
                startedAt: null,
                downloadedBytes: 100,
                totalBytes: 100,
                percent: 100
            });
        });

        await act(async () => {
            button('dialog.system.action.install_and_restart').click();
        });
        expect(mocks.confirmInstall).toHaveBeenCalledExactlyOnceWith('2.7.0');
        expect(mocks.restartApplication).toHaveBeenCalledOnce();
    });

    it('shows the error with retry and a GitHub retry on the default source', async () => {
        mocks.appAppUpdateCheckRun.mockResolvedValue(availableUpdateSnapshot());

        render(<UpdaterDialog open onOpenChange={vi.fn()} />);

        await findButton('dialog.vrcx_updater.download');
        await act(async () => {
            button('dialog.vrcx_updater.download').click();
        });
        act(() => {
            handleAppUpdateDownloadStatusSnapshot({
                version: '2.7.0',
                phase: 'error',
                startedAt: null,
                downloadedBytes: 0,
                totalBytes: 100,
                percent: 0,
                error: 'mirror unreachable'
            });
        });

        expect(screen.getByText('mirror unreachable')).toBeTruthy();
        expect(
            screen.getByRole('button', { name: 'dialog.vrcx_updater.retry' })
        ).toBeTruthy();
        expect(
            screen.getByRole('button', {
                name: 'dialog.vrcx_updater.retry_with_github_source'
            })
        ).toBeTruthy();

        await act(async () => {
            button('dialog.vrcx_updater.retry_with_github_source').click();
        });
        expect(mocks.configSetString).toHaveBeenCalledWith(
            'updateSource',
            'github'
        );
        expect(mocks.startDownload).toHaveBeenCalledTimes(2);
    });

    it('offers the site source retry when the GitHub source fails', async () => {
        mocks.configGetString.mockImplementation(async (key: string) =>
            key === 'updateSource' ? 'github' : ''
        );
        mocks.appAppUpdateCheckRun.mockResolvedValue(availableUpdateSnapshot());

        render(<UpdaterDialog open onOpenChange={vi.fn()} />);

        await findButton('dialog.vrcx_updater.download');
        await act(async () => {
            button('dialog.vrcx_updater.download').click();
        });
        act(() => {
            handleAppUpdateDownloadStatusSnapshot({
                version: '2.7.0',
                phase: 'error',
                startedAt: null,
                downloadedBytes: 0,
                totalBytes: 100,
                percent: 0,
                error: 'github unreachable'
            });
        });

        expect(screen.getByText('github unreachable')).toBeTruthy();
        expect(
            screen.getByRole('button', {
                name: 'dialog.vrcx_updater.retry_with_s3_source'
            })
        ).toBeTruthy();

        await act(async () => {
            button('dialog.vrcx_updater.retry_with_s3_source').click();
        });
        expect(mocks.configSetString).toHaveBeenCalledWith(
            'updateSource',
            's3'
        );
        expect(mocks.startDownload).toHaveBeenCalledTimes(2);
    });

    it('shows the download command failure as an error instead of failing silently', async () => {
        mocks.appAppUpdateCheckRun.mockResolvedValue(availableUpdateSnapshot());
        mocks.startDownload.mockRejectedValue(new Error('mirror unreachable'));

        render(<UpdaterDialog open onOpenChange={vi.fn()} />);

        await findButton('dialog.vrcx_updater.download');
        await act(async () => {
            button('dialog.vrcx_updater.download').click();
        });

        expect(await screen.findByText('mirror unreachable')).toBeTruthy();
        expect(
            screen.getByRole('button', { name: 'dialog.vrcx_updater.retry' })
        ).toBeTruthy();
    });

    it('offers no download action when the app is up to date', async () => {
        mocks.appAppUpdateCheckRun.mockResolvedValue({
            hasAvailableUpdate: false,
            checkedAt: '',
            detail: '',
            error: null,
            release: {
                ...TauriRelease,
                canonicalVersion: '2.6.0',
                displayVersion: '2.6.0'
            },
            source: 's3',
            shouldNotify: false
        });

        render(<UpdaterDialog open onOpenChange={vi.fn()} />);

        expect(
            await screen.findByText('dialog.vrcx_updater.up_to_date')
        ).toBeTruthy();
        expect(
            screen.queryByRole('button', {
                name: 'dialog.vrcx_updater.download'
            })
        ).toBeNull();
        expect(
            screen.queryByRole('button', {
                name: 'dialog.system.action.install_and_restart'
            })
        ).toBeNull();
        expect(mocks.startDownload).not.toHaveBeenCalled();
    });

    it('shows a visible message when the update check itself fails', async () => {
        mocks.appAppUpdateCheckRun.mockResolvedValue({
            hasAvailableUpdate: false,
            checkedAt: '',
            detail: '',
            error: 'network timeout',
            release: null,
            shouldNotify: false
        });

        render(<UpdaterDialog open onOpenChange={vi.fn()} />);

        expect(await screen.findByText('network timeout')).toBeTruthy();
        expect(mocks.startDownload).not.toHaveBeenCalled();
    });

    it('uses the release page action for preview checks even when a Tauri update is installable', async () => {
        mocks.previewBuild = true;
        mocks.appAppUpdateCheckRun.mockResolvedValue(availableUpdateSnapshot());

        render(<UpdaterDialog open onOpenChange={vi.fn()} />);

        const updateButton = await screen.findByRole<HTMLButtonElement>(
            'button',
            { name: 'dialog.vrcx_updater.open_release_page' }
        );
        await waitFor(() => {
            expect(updateButton.disabled).toBe(false);
        });
        expect(screen.queryByText('dialog.vrcx_updater.download')).toBeNull();
    });

    it('uses the release page action for a manual update', async () => {
        mocks.appAppUpdateCheckRun.mockResolvedValue(
            availableUpdateSnapshot({ ...TauriRelease, updaterType: 'manual' })
        );

        render(<UpdaterDialog open onOpenChange={vi.fn()} />);

        const updateButton = await screen.findByRole<HTMLButtonElement>(
            'button',
            { name: 'dialog.vrcx_updater.open_release_page' }
        );
        await waitFor(() => {
            expect(updateButton.disabled).toBe(false);
        });
        expect(screen.queryByText('dialog.vrcx_updater.download')).toBeNull();
    });

    it('shows the disabled build state without running an update check', async () => {
        mocks.updateCheckDisabled = true;

        render(<UpdaterDialog open onOpenChange={vi.fn()} />);

        expect(
            screen.getByText(
                'view.settings.general.application.update_check_disabled_build_description'
            )
        ).toBeTruthy();
        expect(
            screen.getByText(
                'view.settings.general.application.check_for_updates_and_update'
            )
        ).toBeTruthy();
        expect(
            screen.getByText(
                'view.settings.general.application.update_check_disabled'
            )
        ).toBeTruthy();
        expect(screen.queryByRole('button')).toBeNull();
        expect(mocks.appAppUpdateCheckRun).not.toHaveBeenCalled();
    });

    it('never offers a release channel selector', async () => {
        mocks.appAppUpdateCheckRun.mockResolvedValue(availableUpdateSnapshot());

        render(<UpdaterDialog open onOpenChange={vi.fn()} />);

        expect(
            await screen.findByRole('button', {
                name: 'dialog.vrcx_updater.download'
            })
        ).toBeTruthy();
        expect(
            screen.queryByText('dialog.vrcx_updater.channel.label')
        ).toBeNull();
        expect(
            screen.queryByText('dialog.vrcx_updater.channel.description')
        ).toBeNull();
        expect(
            screen.queryByText('dialog.vrcx_updater.channel.stable')
        ).toBeNull();
        expect(
            screen.queryByText('dialog.vrcx_updater.channel.beta')
        ).toBeNull();
    });
});
