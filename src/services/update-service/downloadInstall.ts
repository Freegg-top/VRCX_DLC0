import { commands } from '@/platform/tauri/bindings';
import type {
    AppUpdateDownloadProgressPayload,
    AppUpdateDownloadStatusSnapshot,
    AppUpdateInstalledPayload,
    UpdaterMetadata
} from '@/platform/tauri/bindings';
import { invoke } from '@/platform/tauri/generatedInvoke';

export type {
    AppUpdateDownloadProgressPayload,
    AppUpdateDownloadStatusSnapshot,
    AppUpdateInstalledPayload,
    UpdaterMetadata
};

export async function getDownloadStatus(): Promise<AppUpdateDownloadStatusSnapshot> {
    return commands.appAppUpdateDownloadStatusGet();
}

/**
 * 开始下载指定版本（只下载、不安装），返回下载状态快照。
 *
 * 安装由 `confirmInstall` 单独触发，后端会要求「必须已经下载好」。
 */
export async function startDownload(
    version: string
): Promise<AppUpdateDownloadStatusSnapshot> {
    return commands.appAppUpdateDownloadStart(version);
}

/**
 * 真·取消：后端会停掉正在进行的下载，状态复位成 idle（不是错误）。
 * 没有在下载时是幂等的空操作。
 *
 * 走带类型的局部 `invoke` 而不是 `commands.appAppUpdateDownloadCancel()`：
 * 旧版本 / 测试替身里这个命令可能不存在，直接读 `commands` 上的属性会抛
 * 「不是函数」，这里至少能给出明确的命令错误。
 */
export async function cancelDownload(): Promise<AppUpdateDownloadStatusSnapshot> {
    return invoke<AppUpdateDownloadStatusSnapshot>(
        'app__app_update_download_cancel'
    );
}

export async function confirmInstall(
    version: string
): Promise<UpdaterMetadata> {
    return commands.appAppUpdateInstallConfirm(version);
}
