import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    alert: vi.fn(),
    appDatabaseUpgradePreflight: vi.fn(),
    appDatabaseUpgradeProgress: vi.fn(),
    appDatabaseUpgradeRun: vi.fn(),
    appDatabaseUpgradeRetry: vi.fn(),
    appDatabaseUpgradeFailureLogPath: vi.fn(),
    appDatabaseUpgradeStartFresh: vi.fn(),
    appGetLegacyVrcxMigrationStatus: vi.fn(),
    appRequestLegacyMigration: vi.fn(),
    appAppUpdateReleaseGet: vi.fn(),
    appAppUpdateInstallConfirm: vi.fn(),
    getDownloadStatus: vi.fn(),
    installDownloadedUpdate: vi.fn(),
    openExternalLink: vi.fn(),
    restartApplication: vi.fn(),
    isUpdateCheckDisabledBuild: vi.fn(),
    configReload: vi.fn(),
    confirmLegacyVrcxProcessState: vi.fn(),
    confirm: vi.fn(),
    t: vi.fn(),
    showSQLiteErrorDialog: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appDatabaseUpgradePreflight: mocks.appDatabaseUpgradePreflight,
        appDatabaseUpgradeProgress: mocks.appDatabaseUpgradeProgress,
        appDatabaseUpgradeRun: mocks.appDatabaseUpgradeRun,
        appDatabaseUpgradeRetry: mocks.appDatabaseUpgradeRetry,
        appDatabaseUpgradeFailureLogPath:
            mocks.appDatabaseUpgradeFailureLogPath,
        appDatabaseUpgradeStartFresh: mocks.appDatabaseUpgradeStartFresh,
        appGetLegacyVrcxMigrationStatus: mocks.appGetLegacyVrcxMigrationStatus,
        appRequestLegacyMigration: mocks.appRequestLegacyMigration,
        appAppUpdateReleaseGet: mocks.appAppUpdateReleaseGet,
        appAppUpdateInstallConfirm: mocks.appAppUpdateInstallConfirm
    }
}));

vi.mock('@/services/shellIntegrationService', () => ({
    openExternalLink: mocks.openExternalLink,
    restartApplication: mocks.restartApplication
}));

vi.mock('@/services/updateService', () => ({
    getDownloadStatus: mocks.getDownloadStatus
}));

vi.mock('@/services/updateInstallService', () => ({
    installDownloadedUpdate: mocks.installDownloadedUpdate
}));

vi.mock('@/shared/buildLabel', () => ({
    isUpdateCheckDisabledBuild: mocks.isUpdateCheckDisabledBuild
}));

vi.mock('@/services/legacyVrcxMigrationService', () => ({
    confirmLegacyVrcxProcessState: mocks.confirmLegacyVrcxProcessState
}));

vi.mock('@/state/modalStore', () => ({
    useModalStore: {
        getState: () => ({
            alert: mocks.alert,
            confirm: mocks.confirm
        })
    }
}));

vi.mock('@/repositories/configRepository', () => ({
    default: {
        reload: mocks.configReload
    }
}));

vi.mock('@/services/i18nService', () => ({
    default: {
        t: mocks.t
    }
}));

vi.mock('./sqliteErrorDialogService', () => ({
    showSQLiteErrorDialog: mocks.showSQLiteErrorDialog
}));

import { useRuntimeStore } from '@/state/runtimeStore';
import { useSessionStore } from '@/state/sessionStore';

import {
    confirmLegacyDatabaseMigration,
    initializeDatabaseUpgradeFlow,
    installNewerDatabaseUpdate,
    openNewerDatabaseReleasePage,
    resolveNewerDatabaseUpdateVersion,
    retryDatabaseUpgrade,
    startFreshDatabaseAfterUpgradeFailure,
    skipLegacyDatabaseMigration
} from './databaseUpgradeService';

function unavailableLegacyStatus() {
    return {
        detected: false,
        available: false
    };
}

function preflight(
    status:
        | 'current'
        | 'upgradeRequired'
        | 'running'
        | 'finished'
        | 'blocked'
        | 'newerSchema',
    fromVersion = 18,
    toVersion = 18
) {
    return {
        status,
        fromVersion,
        toVersion,
        repairPending: false
    };
}

describe('databaseUpgradeService', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        useRuntimeStore.getState().resetRuntimeState();
        useSessionStore.getState().resetSessionState();
        mocks.appDatabaseUpgradePreflight.mockResolvedValue(
            preflight('current')
        );
        mocks.appDatabaseUpgradeProgress.mockResolvedValue({
            stage: 'preflight'
        });
        mocks.appDatabaseUpgradeRun.mockResolvedValue({
            status: 'current',
            fromVersion: 18,
            toVersion: 18
        });
        mocks.appDatabaseUpgradeRetry.mockResolvedValue({
            status: 'current',
            fromVersion: 18,
            toVersion: 18
        });
        mocks.appDatabaseUpgradeFailureLogPath.mockResolvedValue(
            'C:/VRCX-0/error-log.txt'
        );
        mocks.appDatabaseUpgradeStartFresh.mockResolvedValue(
            'C:/VRCX-0/database-upgrade-recovery/backup'
        );
        mocks.appGetLegacyVrcxMigrationStatus.mockResolvedValue(
            unavailableLegacyStatus()
        );
        mocks.appRequestLegacyMigration.mockResolvedValue(false);
        mocks.confirmLegacyVrcxProcessState.mockResolvedValue(false);
        mocks.configReload.mockResolvedValue(undefined);
        mocks.confirm.mockResolvedValue({ ok: true, reason: 'confirmed' });
        mocks.t.mockImplementation(
            (key: string, params?: Record<string, unknown>) =>
                params ? `${key}:${JSON.stringify(params)}` : key
        );
        mocks.showSQLiteErrorDialog.mockResolvedValue(false);
    });

    it('blocks startup on a preserved failed upgrade before checking legacy migration', async () => {
        mocks.appDatabaseUpgradePreflight.mockResolvedValueOnce({
            ...preflight('blocked', 16, 18),
            failedUpgrade: {
                workDbPath: 'C:/Temp/work.sqlite3',
                reason: 'disk full',
                fromVersion: 16,
                toVersion: 18
            }
        });

        await expect(initializeDatabaseUpgradeFlow()).resolves.toBe(false);

        expect(useRuntimeStore.getState().databaseUpgrade).toMatchObject({
            open: true,
            phase: 'error',
            fromVersion: 16,
            toVersion: 18,
            legacyMigrationAvailable: false,
            retryable: true,
            freshStartAvailable: true,
            failureLogPath: 'C:/VRCX-0/error-log.txt',
            failedWorkDbPath: 'C:/Temp/work.sqlite3'
        });
        expect(useSessionStore.getState().databaseReady).toBe(false);
        expect(mocks.appGetLegacyVrcxMigrationStatus).not.toHaveBeenCalled();
        expect(mocks.appDatabaseUpgradeRun).not.toHaveBeenCalled();
    });

    it('opens the legacy migration confirmation after backend preflight', async () => {
        mocks.appDatabaseUpgradePreflight.mockResolvedValueOnce(
            preflight('upgradeRequired', 0, 18)
        );
        mocks.appGetLegacyVrcxMigrationStatus.mockResolvedValueOnce({
            detected: true,
            available: true
        });

        await expect(initializeDatabaseUpgradeFlow()).resolves.toBe(false);

        expect(useRuntimeStore.getState().databaseUpgrade).toMatchObject({
            open: true,
            phase: 'confirm-legacy-migration',
            fromVersion: 0,
            toVersion: 18,
            legacyMigrationAvailable: true
        });
        expect(useSessionStore.getState().databaseReady).toBe(false);
        expect(mocks.appDatabaseUpgradeRun).not.toHaveBeenCalled();
    });

    it('explains in a dialog why a detected VRCX database cannot be migrated', async () => {
        mocks.appGetLegacyVrcxMigrationStatus.mockResolvedValueOnce({
            detected: true,
            available: false,
            reason: 'Legacy DB is too new.'
        });

        await expect(initializeDatabaseUpgradeFlow()).resolves.toBe(true);

        expect(mocks.alert).toHaveBeenCalledWith({
            title: 'message.database.migration_found_title',
            description: 'Legacy DB is too new.',
            confirmText: 'common.actions.close'
        });
        expect(mocks.appDatabaseUpgradeRun).toHaveBeenCalledTimes(1);
    });

    it('marks an already current database ready from the backend result', async () => {
        await expect(initializeDatabaseUpgradeFlow()).resolves.toBe(true);

        expect(mocks.appDatabaseUpgradeRun).toHaveBeenCalledTimes(1);
        expect(mocks.configReload).not.toHaveBeenCalled();
        expect(useRuntimeStore.getState().databaseUpgrade).toMatchObject({
            open: false,
            phase: 'completed',
            fromVersion: 18,
            toVersion: 18
        });
        expect(useSessionStore.getState().databaseReady).toBe(true);
    });

    it('shows progress when a current database still has a one-time repair to run', async () => {
        mocks.appDatabaseUpgradePreflight.mockResolvedValueOnce({
            ...preflight('current'),
            repairPending: true
        });
        let finishRepair: ((value: unknown) => void) | undefined;
        mocks.appDatabaseUpgradeRun.mockReturnValueOnce(
            new Promise((resolve) => {
                finishRepair = resolve;
            })
        );

        const upgrade = initializeDatabaseUpgradeFlow();
        await vi.waitFor(() => {
            expect(useRuntimeStore.getState().databaseUpgrade).toMatchObject({
                open: true,
                phase: 'running'
            });
        });
        finishRepair?.({
            status: 'current',
            fromVersion: 18,
            toVersion: 18
        });

        await expect(upgrade).resolves.toBe(true);
        expect(useSessionStore.getState().databaseReady).toBe(true);
    });

    it('shows progress while initializing a new empty database', async () => {
        mocks.appDatabaseUpgradePreflight.mockResolvedValueOnce(
            preflight('upgradeRequired', 0, 18)
        );
        let finishUpgrade: ((value: unknown) => void) | undefined;
        mocks.appDatabaseUpgradeRun.mockReturnValueOnce(
            new Promise((resolve) => {
                finishUpgrade = resolve;
            })
        );

        const upgrade = initializeDatabaseUpgradeFlow();
        await vi.waitFor(() => {
            expect(useRuntimeStore.getState().databaseUpgrade).toMatchObject({
                open: true,
                phase: 'running',
                fromVersion: 0,
                toVersion: 18
            });
        });
        finishUpgrade?.({
            status: 'upgraded',
            fromVersion: 0,
            toVersion: 18
        });

        await expect(upgrade).resolves.toBe(true);
    });

    it('joins an upgrade already running after the frontend is rebuilt', async () => {
        mocks.appDatabaseUpgradePreflight.mockResolvedValueOnce({
            ...preflight('running', 17, 18),
            stage: 'optimize'
        });
        mocks.appDatabaseUpgradeRun.mockResolvedValueOnce({
            status: 'upgraded',
            fromVersion: 17,
            toVersion: 18
        });

        await expect(initializeDatabaseUpgradeFlow()).resolves.toBe(true);

        expect(mocks.appGetLegacyVrcxMigrationStatus).not.toHaveBeenCalled();
        expect(mocks.appDatabaseUpgradeRun).toHaveBeenCalledTimes(1);
        expect(mocks.configReload).toHaveBeenCalledTimes(1);
    });

    it('hydrates a finished upgrade without starting or prompting again', async () => {
        mocks.appDatabaseUpgradePreflight.mockResolvedValueOnce({
            ...preflight('finished', 17, 18),
            result: {
                status: 'upgraded',
                fromVersion: 17,
                toVersion: 18
            }
        });

        await expect(initializeDatabaseUpgradeFlow()).resolves.toBe(true);

        expect(mocks.appGetLegacyVrcxMigrationStatus).not.toHaveBeenCalled();
        expect(mocks.appDatabaseUpgradeRun).not.toHaveBeenCalled();
        expect(mocks.configReload).toHaveBeenCalledTimes(1);
    });

    it('propagates preflight infrastructure failures to startup', async () => {
        const error = new Error('status journal is unreadable');
        mocks.appDatabaseUpgradePreflight.mockRejectedValueOnce(error);

        await expect(initializeDatabaseUpgradeFlow()).rejects.toBe(error);

        expect(mocks.showSQLiteErrorDialog).not.toHaveBeenCalled();
        expect(mocks.appGetLegacyVrcxMigrationStatus).not.toHaveBeenCalled();
        expect(mocks.appDatabaseUpgradeRun).not.toHaveBeenCalled();
    });

    it('delegates the entire old-schema upgrade to one backend command', async () => {
        mocks.appDatabaseUpgradePreflight.mockResolvedValueOnce(
            preflight('upgradeRequired', 15, 18)
        );
        mocks.appDatabaseUpgradeRun.mockResolvedValueOnce({
            status: 'upgraded',
            fromVersion: 15,
            toVersion: 18
        });

        await expect(initializeDatabaseUpgradeFlow()).resolves.toBe(true);

        expect(mocks.appDatabaseUpgradeRun).toHaveBeenCalledTimes(1);
        expect(mocks.configReload).toHaveBeenCalledTimes(1);
        expect(useRuntimeStore.getState().databaseUpgrade).toMatchObject({
            phase: 'completed',
            fromVersion: 15,
            toVersion: 18
        });
        expect(useSessionStore.getState().databaseReady).toBe(true);
    });

    it('publishes determinate work-copy progress while the backend command is running', async () => {
        mocks.appDatabaseUpgradePreflight.mockResolvedValueOnce(
            preflight('upgradeRequired', 16, 18)
        );
        mocks.appDatabaseUpgradeProgress.mockResolvedValue({
            stage: 'createWorkCopy',
            completedUnits: 25,
            totalUnits: 100
        });
        let finishUpgrade: ((value: unknown) => void) | undefined;
        mocks.appDatabaseUpgradeRun.mockReturnValueOnce(
            new Promise((resolve) => {
                finishUpgrade = resolve;
            })
        );

        const upgrade = initializeDatabaseUpgradeFlow();
        await vi.waitFor(() => {
            expect(useRuntimeStore.getState().databaseUpgrade).toMatchObject({
                phase: 'running',
                stage: 'createWorkCopy',
                progressCompleted: 25,
                progressTotal: 100
            });
        });
        finishUpgrade?.({
            status: 'upgraded',
            fromVersion: 16,
            toVersion: 18
        });

        await expect(upgrade).resolves.toBe(true);
    });

    it('never opens the dialog for an upgrade that finishes before the open delay', async () => {
        mocks.appDatabaseUpgradePreflight.mockResolvedValueOnce(
            preflight('upgradeRequired', 16, 18)
        );
        mocks.appDatabaseUpgradeRun.mockResolvedValueOnce({
            status: 'upgraded',
            fromVersion: 16,
            toVersion: 18
        });
        const openStates: boolean[] = [];
        const unsubscribe = useRuntimeStore.subscribe((state) => {
            openStates.push(state.databaseUpgrade.open);
        });

        await expect(initializeDatabaseUpgradeFlow()).resolves.toBe(true);
        unsubscribe();

        expect(openStates).not.toContain(true);
        expect(useRuntimeStore.getState().databaseUpgrade.open).toBe(false);
    });

    it('shows the preserved work-copy details returned by a failed backend run', async () => {
        mocks.appDatabaseUpgradePreflight.mockResolvedValueOnce(
            preflight('upgradeRequired', 17, 18)
        );
        mocks.appDatabaseUpgradeRun.mockResolvedValueOnce({
            status: 'failed',
            fromVersion: 17,
            toVersion: 18,
            failedStage: 'globalPerformanceIndexes',
            error: 'index failed',
            failedUpgrade: {
                workDbPath: 'C:/Temp/work.sqlite3',
                reason: 'index failed',
                fromVersion: 17,
                toVersion: 18
            }
        });

        await expect(initializeDatabaseUpgradeFlow()).resolves.toBe(false);

        expect(mocks.showSQLiteErrorDialog).toHaveBeenCalledWith(
            expect.objectContaining({
                message: 'index failed'
            })
        );
        expect(useRuntimeStore.getState().databaseUpgrade).toMatchObject({
            open: true,
            phase: 'error',
            fromVersion: 17,
            toVersion: 18,
            retryable: true,
            freshStartAvailable: true,
            failureLogPath: 'C:/VRCX-0/error-log.txt',
            failedWorkDbPath: 'C:/Temp/work.sqlite3'
        });
        expect(useSessionStore.getState().databaseReady).toBe(false);
    });

    it('retries a failed upgrade without rebuilding the frontend or process', async () => {
        useRuntimeStore.getState().setDatabaseUpgradeState({
            open: true,
            phase: 'error',
            fromVersion: 17,
            toVersion: 18,
            retryable: true
        });
        mocks.appDatabaseUpgradeRetry.mockResolvedValueOnce({
            status: 'upgraded',
            fromVersion: 17,
            toVersion: 18
        });

        await expect(retryDatabaseUpgrade()).resolves.toBe(true);

        expect(mocks.appDatabaseUpgradeRetry).toHaveBeenCalledTimes(1);
        expect(mocks.configReload).toHaveBeenCalledTimes(1);
        expect(useRuntimeStore.getState().databaseUpgrade).toMatchObject({
            open: false,
            phase: 'completed',
            retryable: false
        });
        expect(useSessionStore.getState().databaseReady).toBe(true);
    });

    it('blocks a database created by a newer application before mutation', async () => {
        mocks.appDatabaseUpgradePreflight.mockResolvedValueOnce(
            preflight('newerSchema', 19, 18)
        );

        await expect(initializeDatabaseUpgradeFlow()).resolves.toBe(false);

        expect(mocks.appDatabaseUpgradeRun).not.toHaveBeenCalled();
        expect(useRuntimeStore.getState().databaseUpgrade).toMatchObject({
            open: true,
            phase: 'newer-schema',
            fromVersion: 19,
            toVersion: 18,
            retryable: false,
            freshStartAvailable: true,
            detail: 'service.database_upgrade_service.error.newer_schema_requires_newer_app:{"value":19,"value2":18}'
        });
    });

    it('resolves the newest release across channels for a newer database without installing', async () => {
        vi.stubGlobal('VERSION', '2.33.0-beta.6');
        mocks.isUpdateCheckDisabledBuild.mockReturnValue(false);
        mocks.appAppUpdateReleaseGet.mockImplementation(
            async (channel: string) =>
                channel === 'stable'
                    ? { canonicalVersion: '2.35.0', updaterType: 'tauri' }
                    : {
                          canonicalVersion: '2.36.0-beta.5',
                          updaterType: 'tauri'
                      }
        );

        await expect(resolveNewerDatabaseUpdateVersion()).resolves.toBe(
            '2.36.0-beta.5'
        );

        // 只检查：既不下载也不安装，更不会自己重启或打开浏览器。
        expect(mocks.getDownloadStatus).not.toHaveBeenCalled();
        expect(mocks.installDownloadedUpdate).not.toHaveBeenCalled();
        expect(mocks.appAppUpdateInstallConfirm).not.toHaveBeenCalled();
        expect(mocks.restartApplication).not.toHaveBeenCalled();
        expect(mocks.openExternalLink).not.toHaveBeenCalled();
        vi.unstubAllGlobals();
    });

    it('resolves no version when no newer release can be installed in the app', async () => {
        vi.stubGlobal('VERSION', '2.36.0-beta.5');
        mocks.isUpdateCheckDisabledBuild.mockReturnValue(false);
        mocks.appAppUpdateReleaseGet.mockImplementation(
            async (channel: string) =>
                channel === 'stable'
                    ? { canonicalVersion: '2.35.0', updaterType: 'tauri' }
                    : {
                          canonicalVersion: '2.36.0-beta.6',
                          updaterType: 'manual'
                      }
        );

        await expect(resolveNewerDatabaseUpdateVersion()).resolves.toBeNull();

        expect(mocks.installDownloadedUpdate).not.toHaveBeenCalled();
        expect(mocks.appAppUpdateInstallConfirm).not.toHaveBeenCalled();
        // 找不到版本时不再静默打开浏览器：发布页由用户自己点。
        expect(mocks.openExternalLink).not.toHaveBeenCalled();
        vi.unstubAllGlobals();
    });

    it('resolves no version when this build has update checks disabled', async () => {
        vi.stubGlobal('VERSION', '2.33.0-beta.6');
        mocks.isUpdateCheckDisabledBuild.mockReturnValue(true);

        await expect(resolveNewerDatabaseUpdateVersion()).resolves.toBeNull();

        expect(mocks.appAppUpdateReleaseGet).not.toHaveBeenCalled();
        expect(mocks.installDownloadedUpdate).not.toHaveBeenCalled();
        expect(mocks.openExternalLink).not.toHaveBeenCalled();
        vi.unstubAllGlobals();
    });

    it('surfaces a failed release lookup instead of falling back to the download page', async () => {
        vi.stubGlobal('VERSION', '2.33.0-beta.6');
        mocks.isUpdateCheckDisabledBuild.mockReturnValue(false);
        mocks.appAppUpdateReleaseGet.mockRejectedValue(
            new Error('network down')
        );

        await expect(resolveNewerDatabaseUpdateVersion()).rejects.toThrow(
            'network down'
        );

        expect(mocks.installDownloadedUpdate).not.toHaveBeenCalled();
        expect(mocks.openExternalLink).not.toHaveBeenCalled();
        vi.unstubAllGlobals();
    });

    it.each([
        ['has never been downloaded', 'idle', '2.36.0-beta.5'],
        ['is still downloading', 'downloading', '2.36.0-beta.5'],
        ['was cancelled', 'idle', '2.36.0-beta.5'],
        ['failed to download', 'error', '2.36.0-beta.5'],
        ['finished downloading another version', 'downloaded', '2.35.0']
    ])(
        'never calls install when the update %s',
        async (_case, phase, downloadedVersion) => {
            mocks.getDownloadStatus.mockResolvedValue({
                version: downloadedVersion,
                phase,
                startedAt: null,
                downloadedBytes: 0,
                totalBytes: 0,
                percent: phase === 'downloaded' ? 100 : 0,
                error: null
            });

            await expect(
                installNewerDatabaseUpdate('2.36.0-beta.5')
            ).rejects.toThrow('message.database.update_not_downloaded');

            expect(mocks.installDownloadedUpdate).not.toHaveBeenCalled();
            expect(mocks.appAppUpdateInstallConfirm).not.toHaveBeenCalled();
            expect(mocks.restartApplication).not.toHaveBeenCalled();
        }
    );

    it('installs the update once it has been downloaded', async () => {
        mocks.getDownloadStatus.mockResolvedValue({
            version: '2.36.0-beta.5',
            phase: 'downloaded',
            startedAt: '2026-07-18T00:00:00.000Z',
            downloadedBytes: 100,
            totalBytes: 100,
            percent: 100,
            error: null
        });
        mocks.installDownloadedUpdate.mockResolvedValue(undefined);

        await expect(
            installNewerDatabaseUpdate('2.36.0-beta.5')
        ).resolves.toBeUndefined();

        expect(mocks.installDownloadedUpdate).toHaveBeenCalledExactlyOnceWith(
            '2.36.0-beta.5'
        );
        expect(mocks.appAppUpdateInstallConfirm).not.toHaveBeenCalled();
    });

    it('surfaces a failed install so the dialog can show it', async () => {
        mocks.getDownloadStatus.mockResolvedValue({
            version: '2.36.0-beta.5',
            phase: 'downloaded',
            startedAt: '2026-07-18T00:00:00.000Z',
            downloadedBytes: 100,
            totalBytes: 100,
            percent: 100,
            error: null
        });
        mocks.installDownloadedUpdate.mockRejectedValue(
            new Error('installer failed')
        );

        await expect(
            installNewerDatabaseUpdate('2.36.0-beta.5')
        ).rejects.toThrow('installer failed');

        // 失败不能被吞掉后回退到打开发布页。
        expect(mocks.openExternalLink).not.toHaveBeenCalled();
    });

    it('opens the release page only when the user asks for it', async () => {
        mocks.openExternalLink.mockResolvedValue(undefined);

        await expect(openNewerDatabaseReleasePage()).resolves.toBeUndefined();

        expect(mocks.openExternalLink).toHaveBeenCalledExactlyOnceWith(
            'https://github.com/Freegg-top/VRCX_DLC0/releases'
        );
    });

    it('archives a failed database and requests a fresh-start restart after confirmation', async () => {
        useRuntimeStore.getState().setDatabaseUpgradeState({
            open: true,
            phase: 'error',
            freshStartAvailable: true,
            retryable: true
        });

        await expect(startFreshDatabaseAfterUpgradeFailure()).resolves.toBe(
            true
        );

        expect(mocks.confirm).toHaveBeenCalledWith(
            expect.objectContaining({ destructive: true })
        );
        expect(mocks.appDatabaseUpgradeStartFresh).toHaveBeenCalledTimes(1);
        expect(useRuntimeStore.getState().databaseUpgrade).toMatchObject({
            open: true,
            phase: 'restarting',
            freshStartAvailable: false,
            retryable: false
        });
    });

    it('restores the confirm state when a legacy migration request does not restart', async () => {
        await confirmLegacyDatabaseMigration();

        expect(mocks.appRequestLegacyMigration).toHaveBeenCalledWith(false);
        expect(useRuntimeStore.getState().databaseUpgrade).toMatchObject({
            open: true,
            phase: 'confirm-legacy-migration',
            detail: 'service.database_upgrade_service.error.legacy_migration_restart_failed'
        });
    });

    it('passes the force choice to the guarded migration request', async () => {
        mocks.confirmLegacyVrcxProcessState.mockResolvedValueOnce(true);

        await confirmLegacyDatabaseMigration();

        expect(mocks.appRequestLegacyMigration).toHaveBeenCalledWith(true);
    });

    it('keeps migration recovery actions and exposes the failure log when snapshot preparation fails', async () => {
        mocks.appRequestLegacyMigration.mockRejectedValueOnce(
            new Error('snapshot copy failed')
        );

        await confirmLegacyDatabaseMigration();

        expect(useRuntimeStore.getState().databaseUpgrade).toMatchObject({
            open: true,
            phase: 'confirm-legacy-migration',
            failureLogPath: 'C:/VRCX-0/error-log.txt',
            detail: 'service.database_upgrade_service.error.legacy_migration_restart_failed snapshot copy failed'
        });
    });

    it('skips legacy migration and invokes only the backend orchestration', async () => {
        useRuntimeStore.getState().setDatabaseUpgradeState({
            open: true,
            phase: 'confirm-legacy-migration',
            fromVersion: 16,
            toVersion: 18
        });
        mocks.appDatabaseUpgradeRun.mockImplementationOnce(async () => {
            expect(useRuntimeStore.getState().databaseUpgrade).toMatchObject({
                open: true,
                phase: 'running',
                fromVersion: 16,
                toVersion: 18
            });
            return {
                status: 'upgraded',
                fromVersion: 16,
                toVersion: 18
            };
        });

        await expect(skipLegacyDatabaseMigration()).resolves.toBe(true);

        expect(mocks.appDatabaseUpgradeRun).toHaveBeenCalledTimes(1);
        expect(mocks.configReload).toHaveBeenCalledTimes(1);
        expect(useSessionStore.getState().databaseReady).toBe(true);
    });
});
