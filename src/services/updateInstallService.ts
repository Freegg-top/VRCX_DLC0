import i18n from '@/services/i18nService';
import { restartApplication } from '@/services/shellIntegrationService';
import { toast } from '@/services/toastService';
import { cancelDownload } from '@/services/update-service/downloadInstall';
import { saveUpdateSourceSpeed } from '@/services/update-service/sourceSpeed';
import {
    loadUpdateSource,
    type UpdateSource
} from '@/services/update-service/updateSource';
import {
    confirmInstall,
    formatReleaseDisplayVersion,
    getDownloadStatus,
    startDownload,
    type AppUpdateDownloadProgressPayload,
    type AppUpdateDownloadStatusSnapshot,
    type AppUpdateInstalledPayload
} from '@/services/updateService';
import { useRuntimeStore } from '@/state/runtimeStore';

import { UPDATE_READY_TOAST_DURATION_MS } from './backgroundMaintenanceTiming';

export const UPDATE_AVAILABLE_TOAST_ID = 'vrcx-update-available';

type RuntimeUpdateLoopState = ReturnType<
    typeof useRuntimeStore.getState
>['updateLoop'];

type UpdateUiState = {
    hasAvailableUpdate: boolean;
    latestUpdaterRelease: RuntimeUpdateLoopState['latestUpdaterRelease'];
};

/**
 * 新版本只提示、用户确认后才下载：只要后台检查到新版本就给出入口
 * （toast / 标题栏按钮），点击一律打开更新对话框。
 */
export function shouldShowUpdateUi({
    hasAvailableUpdate,
    latestUpdaterRelease
}: UpdateUiState): boolean {
    return Boolean(hasAvailableUpdate && latestUpdaterRelease);
}

/** 打开更新对话框（只检查，不下载）。 */
export function openLatestAvailableUpdateDialog(): void {
    toast.close(UPDATE_AVAILABLE_TOAST_ID);
    useRuntimeStore.getState().setSystemHostOpen('updaterOpen', true);
}

const IDLE_DOWNLOAD_STATE: Pick<
    RuntimeUpdateLoopState,
    | 'downloadState'
    | 'downloadedVersion'
    | 'downloadProgress'
    | 'downloadedBytes'
    | 'downloadStartedAt'
    | 'downloadError'
> = {
    downloadState: 'idle',
    downloadedVersion: null,
    downloadProgress: 0,
    downloadedBytes: 0,
    downloadStartedAt: null,
    downloadError: null
};

/**
 * 用户取消掉的那个版本记在 `updateLoop.cancelledDownloadVersion`。
 *
 * 后端取消命令停掉下载时还可能吐出最后一帧进度 / 完成事件，这些一律忽略，避免
 * 「取消后又冒出安装并重启」。用户重新点「下载」时清空标记。
 * 取消**不是**失败：这里只丢事件，不写任何错误状态。
 */

/**
 * 这次下载用的源（发起下载那一刻读配置）与总字节数。
 *
 * 两者都不进 runtimeStore：源只用于下载完成后记录实测速度，总字节数只给下载面板
 * 算剩余时间。状态快照 / 进度事件都会刷新总字节数。
 */
let activeDownloadSource: UpdateSource | null = null;
let activeDownloadTotalBytes = 0;

/** 少于这个耗时的下载不记速度：样本太小，数字没有参考价值。 */
const MIN_MEASURED_SECONDS = 1;

/** 当前这次下载的总字节数（后端进度 / 状态快照给出）；未知为 0。 */
export function getUpdateDownloadTotalBytes(): number {
    return activeDownloadTotalBytes;
}

/** 清空下载状态（不影响「是否有新版本」）。 */
export function resetUpdateDownloadState(): void {
    activeDownloadSource = null;
    activeDownloadTotalBytes = 0;
    useRuntimeStore.getState().setUpdateLoopState({
        ...IDLE_DOWNLOAD_STATE,
        cancelledDownloadVersion: null
    });
}

/**
 * 取消当前下载：先让后端真的停掉，再回到「可下载」状态，不算失败。
 *
 * 命令失败时抛出错误（界面必须看得见），并且恢复接收该版本的事件——后端还在下载，
 * 继续丢事件只会让界面撒谎。
 */
export async function cancelUpdateDownload(): Promise<void> {
    const { downloadedVersion } = useRuntimeStore.getState().updateLoop;
    // 先记下被取消的版本：命令在途时后端吐出的事件就已经要被丢掉了。
    useRuntimeStore.getState().setUpdateLoopState({
        cancelledDownloadVersion: downloadedVersion
    });

    try {
        await cancelDownload();
    } catch (error) {
        useRuntimeStore.getState().setUpdateLoopState({
            cancelledDownloadVersion: null
        });
        throw error;
    }

    activeDownloadSource = null;
    activeDownloadTotalBytes = 0;
    useRuntimeStore.getState().setUpdateLoopState({
        ...IDLE_DOWNLOAD_STATE,
        cancelledDownloadVersion: downloadedVersion
    });
}

/** 命令直接失败（还没收到任何进度事件）时，把失败写进共享状态。 */
export function markUpdateDownloadFailed(message: string): void {
    useRuntimeStore.getState().setUpdateLoopState({
        downloadState: 'error',
        downloadProgress: 0,
        downloadedBytes: 0,
        downloadStartedAt: null,
        downloadError: message
    });
}

/**
 * 发起下载（只下载、不安装）。
 *
 * 立即把共享状态置为 downloading，让按钮马上进入进度态；真实进度由
 * `appUpdateDownloadProgress` 事件覆盖。
 */
export async function startUpdateDownload(version: string): Promise<void> {
    // 下载走的是配置里的源：记下来，下载完成时才能把实测速度记到正确的源头上。
    activeDownloadSource = await loadUpdateSource();
    activeDownloadTotalBytes = 0;
    useRuntimeStore.getState().setUpdateLoopState({
        downloadState: 'downloading',
        downloadedVersion: version,
        downloadProgress: 0,
        downloadedBytes: 0,
        downloadStartedAt: new Date().toISOString(),
        downloadError: null,
        cancelledDownloadVersion: null
    });
    // 命令本身返回下载状态快照；已取消的版本会被 applyAppUpdateDownloadState 丢掉。
    handleAppUpdateDownloadStatusSnapshot(await startDownload(version));
}

/** 命令返回后主动同步一次，避免漏掉「下载已完成」的事件。 */
export async function refreshUpdateDownloadStatus(): Promise<void> {
    handleAppUpdateDownloadStatusSnapshot(await getDownloadStatus());
}

/** 安装已下载好的更新并重启（后端会要求「必须已经下载好」）。 */
export async function installDownloadedUpdate(version: string): Promise<void> {
    await confirmInstall(version);
    await restartApplication();
}

export function handleAppUpdateDownloadProgressEvent(
    payload: AppUpdateDownloadProgressPayload
) {
    applyAppUpdateDownloadState(payload);
}

export function handleAppUpdateDownloadStatusSnapshot(
    snapshot: AppUpdateDownloadStatusSnapshot | null | undefined
): void {
    if (!snapshot) {
        return;
    }
    applyAppUpdateDownloadState(snapshot);
}

function applyAppUpdateDownloadState(
    payload: Pick<
        AppUpdateDownloadStatusSnapshot,
        | 'phase'
        | 'version'
        | 'startedAt'
        | 'downloadedBytes'
        | 'totalBytes'
        | 'percent'
    > &
        Partial<Pick<AppUpdateDownloadStatusSnapshot, 'error'>>
): void {
    const updateLoop = useRuntimeStore.getState().updateLoop;
    if (
        updateLoop.cancelledDownloadVersion !== null &&
        payload.version === updateLoop.cancelledDownloadVersion
    ) {
        return;
    }

    const startsNewDownload =
        payload.phase === 'downloading' &&
        (updateLoop.downloadState !== 'downloading' ||
            updateLoop.downloadedVersion !== payload.version ||
            updateLoop.downloadStartedAt !== payload.startedAt);
    const downloadStartedAt =
        payload.phase === 'downloading'
            ? startsNewDownload
                ? payload.startedAt || new Date().toISOString()
                : updateLoop.downloadStartedAt
            : null;

    activeDownloadTotalBytes =
        payload.totalBytes > 0 ? payload.totalBytes : activeDownloadTotalBytes;
    if (payload.phase === 'downloaded') {
        recordCompletedDownloadSpeed(updateLoop.downloadStartedAt, payload);
    }

    useRuntimeStore.getState().setUpdateLoopState({
        downloadState: payload.phase,
        downloadedVersion: payload.version,
        downloadProgress: payload.percent,
        downloadedBytes: payload.downloadedBytes,
        downloadStartedAt,
        downloadError:
            payload.phase === 'error' ? (payload.error ?? null) : null
    });
}

/**
 * 下载完成时把「总字节 ÷ 耗时」记成该源的实测速度（bytes/s）。
 *
 * 只在有源、有起点、有字节、且耗时够长时记录；写库失败只打日志，不影响下载结果。
 */
function recordCompletedDownloadSpeed(
    startedAt: string | null,
    payload: Pick<
        AppUpdateDownloadStatusSnapshot,
        'downloadedBytes' | 'totalBytes'
    >
): void {
    const source = activeDownloadSource;
    const totalBytes =
        payload.totalBytes > 0 ? payload.totalBytes : payload.downloadedBytes;
    const startedAtMs = startedAt ? Date.parse(startedAt) : Number.NaN;
    const elapsedSeconds = (Date.now() - startedAtMs) / 1000;
    if (
        source === null ||
        !(totalBytes > 0) ||
        !Number.isFinite(elapsedSeconds) ||
        elapsedSeconds < MIN_MEASURED_SECONDS
    ) {
        return;
    }
    // 一次下载只记一次：完成事件和随后的状态快照都会走到这里。
    activeDownloadSource = null;
    void saveUpdateSourceSpeed(source, totalBytes / elapsedSeconds).catch(
        (error: unknown) => {
            console.debug(
                '[update-source-speed] save preference failed:',
                error
            );
        }
    );
}

export function handleAppUpdateInstalledEvent(
    payload: AppUpdateInstalledPayload
) {
    resetUpdateDownloadState();
    useRuntimeStore.getState().setUpdateLoopState({
        hasAvailableUpdate: false,
        latestUpdaterRelease: null
    });
    const displayVersion =
        formatReleaseDisplayVersion(payload.version) || payload.version;
    toast.add({
        type: 'success',
        title: i18n.t('dialog.vrcx_updater.ready_for_update', {
            value: displayVersion
        }),
        id: UPDATE_AVAILABLE_TOAST_ID,
        description: undefined,
        timeout: UPDATE_READY_TOAST_DURATION_MS,
        position: 'bottom-right'
    });
    // 重启只由发起安装的那一方负责（`installDownloadedUpdate` 等安装命令返回后重启一次）。
    // 后端安装完会先吐这个事件、命令才返回，两边都重启就会重启两次。
}
