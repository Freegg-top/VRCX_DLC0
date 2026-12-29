import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppToastOptions } from '@/services/toastService';

const mocks = vi.hoisted(() => ({
    confirmInstall: vi.fn(),
    getDownloadStatus: vi.fn(),
    startDownload: vi.fn(),
    cancelDownload: vi.fn(),
    loadUpdateSource: vi.fn(),
    saveUpdateSourceSpeed: vi.fn(),
    restartApplication: vi.fn(),
    toastDismiss: vi.fn(),
    toastAdd: vi.fn<(options: AppToastOptions) => void>()
}));

vi.mock('@/services/updateService', () => ({
    confirmInstall: mocks.confirmInstall,
    getDownloadStatus: mocks.getDownloadStatus,
    startDownload: mocks.startDownload,
    formatReleaseDisplayVersion: (value: unknown) => String(value || '')
}));

// 取消命令 / 速度落库 / 下载源读取走各自的叶子模块。
vi.mock('@/services/update-service/downloadInstall', () => ({
    cancelDownload: mocks.cancelDownload
}));

vi.mock('@/services/update-service/sourceSpeed', () => ({
    saveUpdateSourceSpeed: mocks.saveUpdateSourceSpeed
}));

vi.mock('@/services/update-service/updateSource', () => ({
    loadUpdateSource: mocks.loadUpdateSource
}));

vi.mock('@/services/shellIntegrationService', () => ({
    restartApplication: mocks.restartApplication
}));

vi.mock('@/services/i18nService', () => ({
    default: {
        t: (key: string, values?: Record<string, unknown>) =>
            values ? `${key}:${JSON.stringify(values)}` : key
    }
}));

vi.mock('@/services/toastService', () => ({
    toast: {
        add: mocks.toastAdd,
        close: mocks.toastDismiss
    }
}));

import { useRuntimeStore } from '@/state/runtimeStore';

import {
    cancelUpdateDownload,
    getUpdateDownloadTotalBytes,
    handleAppUpdateDownloadProgressEvent,
    handleAppUpdateDownloadStatusSnapshot,
    handleAppUpdateInstalledEvent,
    installDownloadedUpdate,
    markUpdateDownloadFailed,
    openLatestAvailableUpdateDialog,
    resetUpdateDownloadState,
    shouldShowUpdateUi,
    startUpdateDownload
} from './updateInstallService';

function tauriRelease() {
    return {
        updaterType: 'tauri' as const,
        manifestUrl: 'https://example.test/latest.json',
        target: 'windows-x86_64-stable',
        channel: 'stable' as const,
        htmlUrl: 'https://example.test/releases/tag/v2.7.0',
        canonicalVersion: '2.7.0',
        displayVersion: '2.7.0',
        tagName: 'v2.7.0',
        displayName: 'VRCX_DLC0 2.7.0',
        title: 'VRCX_DLC0 2.7.0',
        currentVersion: '2.6.0',
        latestVersion: '2.7.0',
        publishedAt: '2026-06-22T00:00:00Z',
        body: '',
        source: 's3' as const,
        alternateManifestUrl: '',
        installerSizeBytes: null
    };
}

function updateLoop() {
    return useRuntimeStore.getState().updateLoop;
}

beforeEach(() => {
    vi.clearAllMocks();
    useRuntimeStore.getState().resetRuntimeState();
    mocks.loadUpdateSource.mockResolvedValue('s3');
    mocks.saveUpdateSourceSpeed.mockResolvedValue(undefined);
    mocks.cancelDownload.mockResolvedValue({
        version: '2.7.0',
        phase: 'idle',
        startedAt: null,
        downloadedBytes: 0,
        totalBytes: 0,
        percent: 0,
        error: null
    });
    mocks.startDownload.mockResolvedValue({
        version: '2.7.0',
        phase: 'downloading',
        startedAt: '2026-06-22T00:00:00.000Z',
        downloadedBytes: 0,
        totalBytes: 100,
        percent: 0,
        error: null
    });
});

describe('shouldShowUpdateUi', () => {
    it('shows the entry for any available update, including Tauri ones', () => {
        expect(
            shouldShowUpdateUi({
                hasAvailableUpdate: true,
                latestUpdaterRelease: tauriRelease()
            })
        ).toBe(true);
        expect(
            shouldShowUpdateUi({
                hasAvailableUpdate: true,
                latestUpdaterRelease: {
                    ...tauriRelease(),
                    updaterType: 'manual'
                }
            })
        ).toBe(true);
    });

    it('hides the entry without an available update', () => {
        expect(
            shouldShowUpdateUi({
                hasAvailableUpdate: false,
                latestUpdaterRelease: tauriRelease()
            })
        ).toBe(false);
        expect(
            shouldShowUpdateUi({
                hasAvailableUpdate: true,
                latestUpdaterRelease: null
            })
        ).toBe(false);
    });
});

describe('openLatestAvailableUpdateDialog', () => {
    it('opens the update dialog and never starts a download', () => {
        useRuntimeStore.getState().setUpdateLoopState({
            hasAvailableUpdate: true,
            latestUpdaterRelease: tauriRelease()
        });

        openLatestAvailableUpdateDialog();

        expect(useRuntimeStore.getState().systemHosts.updaterOpen).toBe(true);
        expect(mocks.toastDismiss).toHaveBeenCalledWith(
            'vrcx-update-available'
        );
        // 上游这一段测的是老流程的 `installUpdateRelease`（我们按老版重做后已经
        // 没有这个 API：现在只提示、点开对话框、确认后才下载 / 安装），整段去掉。
        expect(mocks.startDownload).not.toHaveBeenCalled();
        expect(mocks.confirmInstall).not.toHaveBeenCalled();
    });
});

describe('download state mirroring', () => {
    it('mirrors progress events into the runtimeStore updateLoop', () => {
        const startedAt = new Date().toISOString();

        handleAppUpdateDownloadProgressEvent({
            version: '2.7.0',
            phase: 'downloading',
            startedAt,
            downloadedBytes: 50,
            totalBytes: 100,
            percent: 50
        });

        expect(updateLoop().downloadState).toBe('downloading');
        expect(updateLoop().downloadedVersion).toBe('2.7.0');
        expect(updateLoop().downloadProgress).toBe(50);
        expect(updateLoop().downloadedBytes).toBe(50);
        expect(updateLoop().downloadStartedAt).toBe(startedAt);
        expect(updateLoop().downloadError).toBe(null);
        expect(getUpdateDownloadTotalBytes()).toBe(100);
    });

    it('keeps the backend error message on the error phase', () => {
        handleAppUpdateDownloadStatusSnapshot({
            version: '2.7.0',
            phase: 'error',
            startedAt: null,
            downloadedBytes: 50,
            totalBytes: 100,
            percent: 50,
            error: 'mirror unreachable'
        });

        expect(updateLoop().downloadState).toBe('error');
        expect(updateLoop().downloadError).toBe('mirror unreachable');
        expect(updateLoop().downloadStartedAt).toBe(null);
    });
});

describe('startUpdateDownload', () => {
    it('switches to the downloading state immediately and asks the backend to download only', async () => {
        await startUpdateDownload('2.7.0');

        expect(mocks.startDownload).toHaveBeenCalledExactlyOnceWith('2.7.0');
        expect(mocks.confirmInstall).not.toHaveBeenCalled();
        expect(updateLoop().downloadState).toBe('downloading');
        expect(updateLoop().downloadedVersion).toBe('2.7.0');
    });

    it('records a command failure as a download error for the requested version', () => {
        useRuntimeStore.getState().setUpdateLoopState({
            downloadState: 'downloading',
            downloadedVersion: '2.7.0'
        });

        markUpdateDownloadFailed('mirror unreachable');

        expect(updateLoop().downloadState).toBe('error');
        expect(updateLoop().downloadedVersion).toBe('2.7.0');
        expect(updateLoop().downloadError).toBe('mirror unreachable');
    });
});

describe('cancelUpdateDownload', () => {
    it('asks the backend to stop the download, then returns to the downloadable state', async () => {
        const startedAt = new Date().toISOString();
        handleAppUpdateDownloadProgressEvent({
            version: '2.7.0',
            phase: 'downloading',
            startedAt,
            downloadedBytes: 50,
            totalBytes: 100,
            percent: 50
        });

        await cancelUpdateDownload();

        expect(mocks.cancelDownload).toHaveBeenCalledOnce();
        expect(updateLoop().downloadState).toBe('idle');
        expect(updateLoop().downloadedVersion).toBe(null);
        expect(updateLoop().downloadProgress).toBe(0);
        expect(updateLoop().downloadError).toBe(null);
        expect(mocks.confirmInstall).not.toHaveBeenCalled();
        expect(mocks.toastAdd).not.toHaveBeenCalled();
    });

    it('ignores the events of the cancelled download', async () => {
        handleAppUpdateDownloadProgressEvent({
            version: '2.7.0',
            phase: 'downloading',
            startedAt: new Date().toISOString(),
            downloadedBytes: 50,
            totalBytes: 100,
            percent: 50
        });
        await cancelUpdateDownload();

        handleAppUpdateDownloadProgressEvent({
            version: '2.7.0',
            phase: 'downloading',
            startedAt: new Date().toISOString(),
            downloadedBytes: 80,
            totalBytes: 100,
            percent: 80
        });
        handleAppUpdateDownloadProgressEvent({
            version: '2.7.0',
            phase: 'downloaded',
            startedAt: null,
            downloadedBytes: 100,
            totalBytes: 100,
            percent: 100
        });
        handleAppUpdateDownloadStatusSnapshot({
            version: '2.7.0',
            phase: 'error',
            startedAt: null,
            downloadedBytes: 50,
            totalBytes: 100,
            percent: 50,
            error: 'download aborted'
        });

        expect(updateLoop().downloadState).toBe('idle');
        expect(updateLoop().downloadError).toBe(null);
    });

    it('applies events again once the user starts a new download', async () => {
        handleAppUpdateDownloadProgressEvent({
            version: '2.7.0',
            phase: 'downloading',
            startedAt: new Date().toISOString(),
            downloadedBytes: 50,
            totalBytes: 100,
            percent: 50
        });
        await cancelUpdateDownload();

        await startUpdateDownload('2.7.0');
        handleAppUpdateDownloadProgressEvent({
            version: '2.7.0',
            phase: 'downloaded',
            startedAt: null,
            downloadedBytes: 100,
            totalBytes: 100,
            percent: 100
        });

        expect(updateLoop().downloadState).toBe('downloaded');
        expect(updateLoop().downloadedVersion).toBe('2.7.0');
    });

    it('surfaces a failed cancel command and keeps receiving events', async () => {
        mocks.cancelDownload.mockRejectedValue(new Error('cancel rejected'));
        handleAppUpdateDownloadProgressEvent({
            version: '2.7.0',
            phase: 'downloading',
            startedAt: new Date().toISOString(),
            downloadedBytes: 50,
            totalBytes: 100,
            percent: 50
        });

        await expect(cancelUpdateDownload()).rejects.toThrow('cancel rejected');

        // 后端还在下载：不能假装已经取消，后续事件照常接收。
        handleAppUpdateDownloadProgressEvent({
            version: '2.7.0',
            phase: 'downloading',
            startedAt: new Date().toISOString(),
            downloadedBytes: 80,
            totalBytes: 100,
            percent: 80
        });

        expect(updateLoop().downloadState).toBe('downloading');
        expect(updateLoop().downloadedBytes).toBe(80);
        expect(updateLoop().downloadError).toBe(null);
    });
});

describe('measured download speed', () => {
    it('stores total bytes / elapsed for the source that served the download', async () => {
        const startedAt = new Date(Date.now() - 10_000).toISOString();
        mocks.loadUpdateSource.mockResolvedValue('github');
        await startUpdateDownload('2.7.0');

        handleAppUpdateDownloadProgressEvent({
            version: '2.7.0',
            phase: 'downloading',
            startedAt,
            downloadedBytes: 500,
            totalBytes: 1000,
            percent: 50
        });
        handleAppUpdateDownloadStatusSnapshot({
            version: '2.7.0',
            phase: 'downloaded',
            startedAt: null,
            downloadedBytes: 1000,
            totalBytes: 1000,
            percent: 100,
            error: null
        });

        expect(mocks.saveUpdateSourceSpeed).toHaveBeenCalledTimes(1);
        const [source, bytesPerSecond] =
            mocks.saveUpdateSourceSpeed.mock.calls[0];
        expect(source).toBe('github');
        // 1000 字节 ÷ 约 10 秒
        expect(bytesPerSecond).toBeGreaterThan(90);
        expect(bytesPerSecond).toBeLessThan(110);
    });

    it('stores nothing for a cancelled download', async () => {
        const startedAt = new Date(Date.now() - 10_000).toISOString();
        await startUpdateDownload('2.7.0');
        handleAppUpdateDownloadProgressEvent({
            version: '2.7.0',
            phase: 'downloading',
            startedAt,
            downloadedBytes: 500,
            totalBytes: 1000,
            percent: 50
        });
        await cancelUpdateDownload();

        handleAppUpdateDownloadStatusSnapshot({
            version: '2.7.0',
            phase: 'downloaded',
            startedAt: null,
            downloadedBytes: 1000,
            totalBytes: 1000,
            percent: 100,
            error: null
        });

        expect(mocks.saveUpdateSourceSpeed).not.toHaveBeenCalled();
    });
});

describe('installDownloadedUpdate', () => {
    it('installs the downloaded version and restarts', async () => {
        mocks.confirmInstall.mockResolvedValue({});
        mocks.restartApplication.mockResolvedValue(undefined);

        await installDownloadedUpdate('2.7.0');

        expect(mocks.confirmInstall).toHaveBeenCalledExactlyOnceWith('2.7.0');
        expect(mocks.restartApplication).toHaveBeenCalledOnce();
    });

    it('does not restart when the install fails', async () => {
        mocks.confirmInstall.mockRejectedValue(new Error('not downloaded'));

        await expect(installDownloadedUpdate('2.7.0')).rejects.toThrow(
            'not downloaded'
        );
        expect(mocks.restartApplication).not.toHaveBeenCalled();
    });
});

describe('handleAppUpdateInstalledEvent', () => {
    it('resets update loop state and shows the ready toast without restarting', () => {
        useRuntimeStore.getState().setUpdateLoopState({
            hasAvailableUpdate: true,
            latestUpdaterRelease: tauriRelease(),
            downloadState: 'downloaded',
            downloadedVersion: '2.7.0',
            downloadProgress: 100
        });

        handleAppUpdateInstalledEvent({
            version: '2.7.0',
            metadata: {
                currentVersion: '2.6.0',
                version: '2.7.0',
                date: null,
                body: null
            }
        });

        expect(updateLoop().hasAvailableUpdate).toBe(false);
        expect(updateLoop().latestUpdaterRelease).toBe(null);
        expect(updateLoop().downloadState).toBe('idle');
        expect(updateLoop().downloadedVersion).toBe(null);
        expect(mocks.toastAdd).toHaveBeenCalled();
        // 重启只由发起安装的一方负责（installDownloadedUpdate），这里不能再重启一次。
        expect(mocks.restartApplication).not.toHaveBeenCalled();
    });
});

describe('resetUpdateDownloadState', () => {
    it('clears the download state but keeps the available update', () => {
        useRuntimeStore.getState().setUpdateLoopState({
            hasAvailableUpdate: true,
            latestUpdaterRelease: tauriRelease(),
            downloadState: 'downloaded',
            downloadedVersion: '2.7.0',
            downloadProgress: 100
        });

        resetUpdateDownloadState();

        expect(updateLoop().downloadState).toBe('idle');
        expect(updateLoop().downloadedVersion).toBe(null);
        expect(updateLoop().hasAvailableUpdate).toBe(true);
        expect(updateLoop().latestUpdaterRelease).not.toBe(null);
    });
});
