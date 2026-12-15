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
    confirmLegacyDatabaseMigration: vi.fn(),
    createDatabaseUpgradeGitHubIssue: vi.fn(),
    installNewerDatabaseUpdate: vi.fn(),
    openDatabaseUpgradeFailureLogFolder: vi.fn(),
    openNewerDatabaseReleasePage: vi.fn(),
    resolveNewerDatabaseUpdateVersion: vi.fn(),
    retryDatabaseUpgrade: vi.fn(),
    startFreshDatabaseAfterUpgradeFailure: vi.fn(),
    skipLegacyDatabaseMigration: vi.fn(),
    restartApplication: vi.fn(),
    startDownload: vi.fn(),
    getDownloadStatus: vi.fn(),
    confirmInstall: vi.fn(),
    cancelDownload: vi.fn(),
    configGetString: vi.fn(),
    configSetString: vi.fn(),
    toastAdd: vi.fn(),
    toastClose: vi.fn()
}));

vi.mock('@/services/databaseUpgradeService', () => mocks);

// 只替换叶子命令层：下载 / 安装状态机走真实实现。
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

vi.mock('@/services/toastService', () => ({
    toast: { add: mocks.toastAdd, close: mocks.toastClose }
}));

vi.mock('@/services/i18nService', () => ({
    default: { t: (key: string) => key }
}));

vi.mock('@/ui/shadcn/button', () => ({
    Button: ({ children, ...props }: React.ComponentProps<'button'>) => (
        <button {...props}>{children}</button>
    )
}));

vi.mock('@/ui/shadcn/dialog', () => ({
    Dialog: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
    DialogContent: ({ children }: React.PropsWithChildren) => (
        <section>{children}</section>
    ),
    DialogDescription: ({ children }: React.PropsWithChildren) => (
        <p>{children}</p>
    ),
    DialogFooter: ({ children }: React.PropsWithChildren) => (
        <footer>{children}</footer>
    ),
    DialogHeader: ({ children }: React.PropsWithChildren) => (
        <header>{children}</header>
    ),
    DialogTitle: ({ children }: React.PropsWithChildren) => <h1>{children}</h1>
}));

vi.mock('@/services/shellIntegrationService', () => ({
    restartApplication: mocks.restartApplication
}));

import { handleAppUpdateDownloadStatusSnapshot } from '@/services/updateInstallService';
import { useRuntimeStore } from '@/state/runtimeStore';

import { DatabaseUpgradeDialog } from './DatabaseUpgradeDialog';

const VERSION = '2.36.0-beta.5';

function downloadingSnapshot() {
    return {
        version: VERSION,
        phase: 'downloading' as const,
        startedAt: '2026-07-18T00:00:00.000Z',
        downloadedBytes: 0,
        totalBytes: 100,
        percent: 0,
        error: null
    };
}

function downloadedSnapshot() {
    return {
        version: VERSION,
        phase: 'downloaded' as const,
        startedAt: '2026-07-18T00:00:00.000Z',
        downloadedBytes: 100,
        totalBytes: 100,
        percent: 100,
        error: null
    };
}

function button(name: string) {
    return screen.getByRole<HTMLButtonElement>('button', { name });
}

function findButton(name: string) {
    return screen.findByRole<HTMLButtonElement>('button', { name });
}

function renderNewerSchema() {
    useRuntimeStore.getState().setDatabaseUpgradeState({
        open: true,
        phase: 'newer-schema',
        fromVersion: 19,
        toVersion: 18,
        detail: 'newer schema',
        freshStartAvailable: true,
        retryable: false
    });
    return render(<DatabaseUpgradeDialog open />);
}

async function clickUpdateToLatest() {
    await act(async () => {
        fireEvent.click(button('message.database.update_to_latest'));
    });
}

async function clickDownload() {
    await act(async () => {
        fireEvent.click(button('dialog.vrcx_updater.download'));
    });
}

describe('DatabaseUpgradeDialog', () => {
    afterEach(() => {
        cleanup();
    });

    beforeEach(() => {
        vi.clearAllMocks();
        useRuntimeStore.getState().resetRuntimeState();
        mocks.resolveNewerDatabaseUpdateVersion.mockResolvedValue(VERSION);
        mocks.installNewerDatabaseUpdate.mockResolvedValue(undefined);
        mocks.openNewerDatabaseReleasePage.mockResolvedValue(undefined);
        mocks.startDownload.mockResolvedValue(downloadingSnapshot());
        mocks.getDownloadStatus.mockResolvedValue(downloadingSnapshot());
        mocks.configGetString.mockResolvedValue('s3');
        mocks.configSetString.mockResolvedValue(null);
        mocks.restartApplication.mockResolvedValue(undefined);
    });

    it('runs an indeterminate bar that never claims a completion amount', () => {
        useRuntimeStore.getState().setDatabaseUpgradeState({
            open: true,
            phase: 'running',
            stage: 'createWorkCopy',
            progressCompleted: 50,
            progressTotal: 100
        });

        render(<DatabaseUpgradeDialog open />);

        expect(
            screen.getByRole('progressbar').getAttribute('aria-valuenow')
        ).toBeNull();
    });

    it('holds back the stage detail until the upgrade has run long enough', () => {
        vi.useFakeTimers();
        useRuntimeStore.getState().setDatabaseUpgradeState({
            open: true,
            phase: 'running',
            stage: 'notificationPerformanceIndexes'
        });

        const { container } = render(<DatabaseUpgradeDialog open />);
        const detail = container.querySelector('[aria-hidden="true"]');

        expect(detail).not.toBeNull();

        act(() => {
            vi.advanceTimersByTime(8000);
        });

        expect(container.querySelector('[aria-hidden="true"]')).toBeNull();
        expect(
            screen.getByText(
                'message.database.upgrade_stage.notification_performance_indexes'
            )
        ).not.toBeNull();
        vi.useRealTimers();
    });

    it('offers a restart when the failure is neither retryable nor recoverable', () => {
        useRuntimeStore.getState().setDatabaseUpgradeState({
            open: true,
            phase: 'error',
            retryable: false,
            freshStartAvailable: false
        });

        render(<DatabaseUpgradeDialog open />);
        fireEvent.click(screen.getByText('message.database.restart_app'));

        expect(mocks.restartApplication).toHaveBeenCalledTimes(1);
    });

    it('shows the failure record without hiding migration retry and skip actions', () => {
        useRuntimeStore.getState().setDatabaseUpgradeState({
            open: true,
            phase: 'confirm-legacy-migration',
            failureLogPath: 'C:/VRCX-0/error-log.txt'
        });

        render(<DatabaseUpgradeDialog open />);

        expect(screen.getByText('C:/VRCX-0/error-log.txt')).not.toBeNull();
        expect(
            screen.getByText('message.database.migration_skip')
        ).not.toBeNull();
        expect(
            screen.getByText('dialog.system.action.migrate_and_restart')
        ).not.toBeNull();
    });

    it('leads a newer-database block with updating and keeps a fresh start secondary', () => {
        renderNewerSchema();

        expect(
            screen.getByText('message.database.newer_schema_title')
        ).not.toBeNull();
        expect(
            screen.queryByText('message.database.create_github_issue')
        ).toBeNull();
        expect(
            screen.getByText('message.database.update_to_latest')
        ).not.toBeNull();

        // 只是显示这个阻塞弹窗：既不下载也不安装。
        expect(mocks.resolveNewerDatabaseUpdateVersion).not.toHaveBeenCalled();
        expect(mocks.startDownload).not.toHaveBeenCalled();
        expect(mocks.installNewerDatabaseUpdate).not.toHaveBeenCalled();
        expect(mocks.confirmInstall).not.toHaveBeenCalled();

        fireEvent.click(screen.getByText('message.database.use_new_database'));
        expect(
            mocks.startFreshDatabaseAfterUpgradeFailure
        ).toHaveBeenCalledTimes(1);
    });

    it('only resolves the version and waits for the user to start the download', async () => {
        renderNewerSchema();

        await clickUpdateToLatest();

        expect(
            mocks.resolveNewerDatabaseUpdateVersion
        ).toHaveBeenCalledExactlyOnceWith();
        expect(await findButton('dialog.vrcx_updater.download')).toBeTruthy();
        expect(
            screen.getByText('message.database.update_target_version')
        ).toBeTruthy();
        expect(mocks.startDownload).not.toHaveBeenCalled();
        expect(mocks.installNewerDatabaseUpdate).not.toHaveBeenCalled();

        await clickDownload();

        expect(mocks.startDownload).toHaveBeenCalledExactlyOnceWith(VERSION);
        expect(mocks.confirmInstall).not.toHaveBeenCalled();
        expect(mocks.installNewerDatabaseUpdate).not.toHaveBeenCalled();
        // 下载中只有「取消」，没有安装入口。
        expect(
            screen.queryByRole('button', {
                name: 'dialog.system.action.install_and_restart'
            })
        ).toBeNull();
    });

    it('offers install only after the download has finished', async () => {
        renderNewerSchema();
        await clickUpdateToLatest();
        await clickDownload();

        act(() => {
            handleAppUpdateDownloadStatusSnapshot(downloadedSnapshot());
        });

        await act(async () => {
            fireEvent.click(button('dialog.system.action.install_and_restart'));
        });

        expect(
            mocks.installNewerDatabaseUpdate
        ).toHaveBeenCalledExactlyOnceWith(VERSION);
        // 安装只走「必须已下载」的服务入口；弹窗自己既不碰安装命令也不重启。
        expect(mocks.confirmInstall).not.toHaveBeenCalled();
        expect(mocks.restartApplication).not.toHaveBeenCalled();
    });

    it('shows a visible error when the install fails', async () => {
        mocks.installNewerDatabaseUpdate.mockRejectedValue(
            new Error('installer failed')
        );
        renderNewerSchema();
        await clickUpdateToLatest();
        await clickDownload();
        act(() => {
            handleAppUpdateDownloadStatusSnapshot(downloadedSnapshot());
        });

        await act(async () => {
            fireEvent.click(button('dialog.system.action.install_and_restart'));
        });

        expect(await screen.findByText('installer failed')).toBeTruthy();
        // 安装入口还在：用户可以再点一次重试；失败不会回退到打开发布页。
        expect(button('dialog.system.action.install_and_restart')).toBeTruthy();
        expect(mocks.openNewerDatabaseReleasePage).not.toHaveBeenCalled();
    });

    it('returns to the first step when the user backs out before downloading', async () => {
        renderNewerSchema();
        await clickUpdateToLatest();

        await act(async () => {
            fireEvent.click(button('common.actions.cancel'));
        });

        expect(button('message.database.update_to_latest')).toBeTruthy();
        expect(
            screen.queryByRole('button', {
                name: 'dialog.vrcx_updater.download'
            })
        ).toBeNull();
        expect(mocks.startDownload).not.toHaveBeenCalled();
    });

    it('shows a visible notice and a release page button when nothing can be installed in the app', async () => {
        mocks.resolveNewerDatabaseUpdateVersion.mockResolvedValue(null);
        renderNewerSchema();

        await clickUpdateToLatest();

        expect(
            screen.getByText('message.database.update_no_in_app_release')
        ).toBeTruthy();
        const releasePageButton = button(
            'dialog.vrcx_updater.open_release_page'
        );
        // 不再静默回退到打开发布页：要用户自己点。
        expect(mocks.openNewerDatabaseReleasePage).not.toHaveBeenCalled();
        expect(mocks.installNewerDatabaseUpdate).not.toHaveBeenCalled();

        await act(async () => {
            fireEvent.click(releasePageButton);
        });

        expect(
            mocks.openNewerDatabaseReleasePage
        ).toHaveBeenCalledExactlyOnceWith();
    });

    it('shows a visible error when the release lookup fails', async () => {
        mocks.resolveNewerDatabaseUpdateVersion.mockRejectedValue(
            new Error('network down')
        );
        renderNewerSchema();

        await clickUpdateToLatest();

        expect((await screen.findByRole('alert')).textContent).toContain(
            'message.database.update_check_failed'
        );
        expect(button('dialog.vrcx_updater.open_release_page')).toBeTruthy();
        expect(mocks.installNewerDatabaseUpdate).not.toHaveBeenCalled();
        expect(mocks.openNewerDatabaseReleasePage).not.toHaveBeenCalled();
    });

    it('does not resolve twice while a lookup is in flight', async () => {
        let finishLookup: (version: string | null) => void = () => undefined;
        mocks.resolveNewerDatabaseUpdateVersion.mockImplementation(
            () =>
                new Promise<string | null>((resolve) => {
                    finishLookup = resolve;
                })
        );
        renderNewerSchema();

        await act(async () => {
            fireEvent.click(button('message.database.update_to_latest'));
        });
        expect(
            button('message.vrcx_updater.checking_update_state').disabled
        ).toBe(true);

        await act(async () => {
            finishLookup(VERSION);
        });

        await waitFor(() =>
            expect(
                mocks.resolveNewerDatabaseUpdateVersion
            ).toHaveBeenCalledOnce()
        );
        expect(await findButton('dialog.vrcx_updater.download')).toBeTruthy();
    });

    it('opens the log folder and GitHub new-issue actions from a failure', () => {
        useRuntimeStore.getState().setDatabaseUpgradeState({
            open: true,
            phase: 'error',
            failureLogPath: 'C:/VRCX-0/error-log.txt'
        });

        render(<DatabaseUpgradeDialog open />);
        fireEvent.click(
            screen.getByText('message.database.open_failure_log_folder')
        );
        fireEvent.click(
            screen.getByText('message.database.create_github_issue')
        );

        expect(mocks.openDatabaseUpgradeFailureLogFolder).toHaveBeenCalledTimes(
            1
        );
        expect(mocks.createDatabaseUpgradeGitHubIssue).toHaveBeenCalledTimes(1);
    });
});
