import { type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { toEtaLabel } from '@/services/update-service/eta';
import { useUpdateSource } from '@/services/updateService';
import { Button } from '@/ui/shadcn/button';

import {
    useUpdateDownload,
    type UpdateDownloadController
} from './useUpdateDownload';

type UpdateDownloadPanelProps = {
    /** 要下载 / 安装的版本号；没有新版本时传 null（不渲染）。 */
    version: string | null;
    /** 「下载」按钮文案，默认「下载」。 */
    downloadLabel?: ReactNode;
    /**
     * 传入后渲染「取消」按钮：下载中 = 取消下载，其余状态 = 关闭对话框。
     * 不传则只在下载中渲染「取消」。
     */
    onCancel?: () => void;
};

type UpdateDownloadActionsProps = {
    download: UpdateDownloadController;
    /** 「下载」按钮文案，默认「下载」。 */
    downloadLabel?: ReactNode;
    /** 见 `UpdateDownloadPanelProps.onCancel`。 */
    onCancel?: () => void;
};

function formatMegabytes(bytes: number) {
    if (!Number.isFinite(bytes) || bytes <= 0) {
        return '0 MB';
    }
    return `${Math.round(bytes / (1024 * 1024))} MB`;
}

/**
 * 下载状态区：进度条 + 百分比 / 已下载 / 剩余时间、校验提示、错误提示。
 *
 * 单独拆出来是为了让更新日志把状态放在页脚上方、操作按钮并进页脚那一行。
 * 没有可显示的内容时返回 null（不占位）。
 */
export function UpdateDownloadStatus({
    download
}: {
    download: UpdateDownloadController;
}) {
    const { t } = useTranslation();
    const { stage, percent, downloadedBytes, remainingSeconds, error } =
        download;
    const isDownloading = stage === 'downloading';
    const isInstalling = stage === 'installing';
    const eta = toEtaLabel(remainingSeconds);
    const etaText = eta
        ? eta.count === undefined
            ? t(eta.key)
            : t(eta.key, { count: eta.count })
        : '';

    if (!isDownloading && !isInstalling && !error) {
        return null;
    }

    return (
        <div className="flex w-full flex-col gap-2">
            {isDownloading ? (
                <>
                    <div className="bg-muted h-2 overflow-hidden rounded-full">
                        <div
                            className="bg-primary h-full transition-[width]"
                            style={{ width: `${percent}%` }}
                        />
                    </div>
                    <div className="text-muted-foreground flex items-center justify-between gap-2 text-xs tabular-nums">
                        <span>{percent}%</span>
                        <span className="truncate">
                            {formatMegabytes(downloadedBytes)}
                            {etaText ? ` · ${etaText}` : ''}
                        </span>
                    </div>
                </>
            ) : null}
            {isInstalling ? (
                <div className="text-muted-foreground text-sm">
                    {t('dialog.vrcx_updater.verifying_files')}
                </div>
            ) : null}
            {error ? (
                <div className="text-destructive text-sm break-words">
                    {error}
                </div>
            ) : null}
        </div>
    );
}

/**
 * 下载相关的操作按钮（不带容器，方便并进别处的按钮组）。
 *
 * 状态机：有新版本 → 下载；下载中 → 取消；已下载 → 安装并重启；
 * 失败 → 重试（当前是本站源时再给「改用 GitHub 源重试」）。
 */
export function UpdateDownloadActions({
    download,
    downloadLabel,
    onCancel
}: UpdateDownloadActionsProps) {
    const { t } = useTranslation();
    const [updateSource] = useUpdateSource();
    const { stage, isCancelling } = download;
    const isDownloading = stage === 'downloading';
    const isInstalling = stage === 'installing';

    return (
        <>
            {isDownloading || onCancel ? (
                <Button
                    type="button"
                    variant="outline"
                    disabled={isInstalling || isCancelling}
                    onClick={() => {
                        if (isDownloading) {
                            download.cancelDownload();
                            return;
                        }
                        onCancel?.();
                    }}
                >
                    {t('common.actions.cancel')}
                </Button>
            ) : null}
            {stage === 'idle' ? (
                <Button type="button" onClick={download.startDownload}>
                    {downloadLabel ?? t('dialog.vrcx_updater.download')}
                </Button>
            ) : null}
            {stage === 'downloaded' || isInstalling ? (
                <Button
                    type="button"
                    disabled={isInstalling}
                    onClick={download.install}
                >
                    {t('dialog.system.action.install_and_restart')}
                </Button>
            ) : null}
            {stage === 'error' ? (
                <>
                    <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                            download.retryWithSource(
                                updateSource === 's3' ? 'github' : 's3'
                            );
                        }}
                    >
                        {t(
                            updateSource === 's3'
                                ? 'dialog.vrcx_updater.retry_with_github_source'
                                : 'dialog.vrcx_updater.retry_with_s3_source'
                        )}
                    </Button>
                    <Button type="button" onClick={download.retry}>
                        {t('dialog.vrcx_updater.retry')}
                    </Button>
                </>
            ) : null}
        </>
    );
}

/**
 * 更新对话框与更新日志对话框共用的下载入口（状态区 + 操作按钮）。
 *
 * 需要把状态和按钮拆开放置时（更新日志页脚），用 `useUpdateDownload` 自己拿
 * 控制器，再分别渲染 `UpdateDownloadStatus` / `UpdateDownloadActions`。
 */
export function UpdateDownloadPanel({
    version,
    downloadLabel,
    onCancel
}: UpdateDownloadPanelProps) {
    const download = useUpdateDownload(version);

    if (!version) {
        return null;
    }

    return (
        <div className="flex w-full flex-col gap-3">
            <UpdateDownloadStatus download={download} />
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-end">
                <UpdateDownloadActions
                    download={download}
                    downloadLabel={downloadLabel}
                    onCancel={onCancel}
                />
            </div>
        </div>
    );
}
