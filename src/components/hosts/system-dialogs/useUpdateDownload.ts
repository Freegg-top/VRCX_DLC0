import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { userFacingErrorMessage } from '@/lib/errorDisplay';
import {
    cancelUpdateDownload,
    getUpdateDownloadTotalBytes,
    installDownloadedUpdate,
    markUpdateDownloadFailed,
    refreshUpdateDownloadStatus,
    startUpdateDownload
} from '@/services/updateInstallService';
import { saveUpdateSource, type UpdateSource } from '@/services/updateService';
import { useRuntimeStore } from '@/state/runtimeStore';

export type UpdateDownloadStage =
    | 'idle'
    | 'downloading'
    | 'downloaded'
    | 'installing'
    | 'error';

type FailedStage = 'download' | 'install';
type PendingStage = 'download' | 'install';

type UseUpdateDownloadOptions = {
    /**
     * 安装入口；默认走 `installDownloadedUpdate`。
     *
     * 数据库升级弹窗用它换成「必须已经下载好才安装」的入口。
     */
    installUpdate?: (version: string) => Promise<void>;
};

export type UpdateDownloadController = {
    stage: UpdateDownloadStage;
    percent: number;
    downloadedBytes: number;
    /** 按最近几秒实测速度算出的剩余秒数；算不出来为 `null`（界面不显示）。 */
    remainingSeconds: number | null;
    error: string;
    failedStage: FailedStage | null;
    /** 取消命令在途：按钮置灰，等后端真的停掉。 */
    isCancelling: boolean;
    startDownload: () => void;
    cancelDownload: () => void;
    install: () => void;
    retry: () => void;
    retryWithSource: (source: UpdateSource) => void;
};

/** 速度取最近这几秒的滑动平均。 */
const SPEED_WINDOW_MS = 5000;
/** 样本跨度太短时速度没有参考价值，先不显示剩余时间。 */
const MIN_SPEED_SPAN_MS = 2000;

type DownloadSample = { at: number; bytes: number };

function clampPercent(value: number) {
    if (!Number.isFinite(value)) {
        return 0;
    }
    return Math.max(0, Math.min(100, Math.round(value)));
}

/**
 * 更新对话框、更新日志对话框与数据库升级弹窗共用的下载 / 安装状态机。
 *
 * 状态来自 `useRuntimeStore.updateLoop`（后端进度事件写入），本 hook 只补
 * 「命令直接失败」与「取消」两种本地态：
 * - 取消：先让后端真的停掉，再清空下载状态并丢弃该版本后续事件，**不**报错；
 *   取消命令失败时把错误显示出来（后端还在下载，不能假装已经取消）；
 * - 失败：区分下载失败与安装失败，「重试」重跑失败的那一步。
 *
 * 剩余时间只用实测速度（最近几秒的滑动平均）算，算不出来就不显示。
 */
export function useUpdateDownload(
    version: string | null,
    options: UseUpdateDownloadOptions = {}
): UpdateDownloadController {
    const { t } = useTranslation();
    const { installUpdate = installDownloadedUpdate } = options;
    const downloadState = useRuntimeStore(
        (state) => state.updateLoop.downloadState
    );
    const downloadedVersion = useRuntimeStore(
        (state) => state.updateLoop.downloadedVersion
    );
    const downloadProgress = useRuntimeStore(
        (state) => state.updateLoop.downloadProgress
    );
    const downloadedBytes = useRuntimeStore(
        (state) => state.updateLoop.downloadedBytes
    );
    const downloadError = useRuntimeStore(
        (state) => state.updateLoop.downloadError
    );

    const [pending, setPending] = useState<PendingStage | null>(null);
    const [localError, setLocalError] = useState('');
    const [failedStage, setFailedStage] = useState<FailedStage | null>(null);
    const [isCancelling, setCancelling] = useState(false);
    const [remainingSeconds, setRemainingSeconds] = useState<number | null>(
        null
    );
    const runTokenRef = useRef(0);
    const samplesRef = useRef<DownloadSample[]>([]);

    const matches = Boolean(version) && downloadedVersion === version;
    const storeStage = matches ? downloadState : 'idle';
    const bytes = matches ? downloadedBytes : 0;

    let stage: UpdateDownloadStage = 'idle';
    if (pending === 'install' || storeStage === 'installing') {
        stage = 'installing';
    } else if (storeStage === 'downloading') {
        stage = 'downloading';
    } else if (storeStage === 'downloaded') {
        stage = 'downloaded';
    } else if (storeStage === 'error' || localError) {
        stage = 'error';
    }

    const error =
        localError ||
        (storeStage === 'error'
            ? downloadError || t('message.vrcx_updater.failed_download')
            : '');

    useEffect(() => {
        if (stage !== 'downloading') {
            samplesRef.current = [];
            setRemainingSeconds(null);
            return;
        }

        const now = Date.now();
        const samples = samplesRef.current;
        samples.push({ at: now, bytes });
        while (samples.length > 2 && now - samples[0].at > SPEED_WINDOW_MS) {
            samples.shift();
        }

        const first = samples[0];
        const last = samples[samples.length - 1];
        const spanMs = last.at - first.at;
        const totalBytes = getUpdateDownloadTotalBytes();
        if (
            spanMs < MIN_SPEED_SPAN_MS ||
            last.bytes <= first.bytes ||
            totalBytes <= last.bytes
        ) {
            setRemainingSeconds(null);
            return;
        }

        const bytesPerSecond = ((last.bytes - first.bytes) / spanMs) * 1000;
        setRemainingSeconds((totalBytes - last.bytes) / bytesPerSecond);
    }, [bytes, stage]);

    const startDownload = useCallback(() => {
        if (!version) {
            return;
        }
        const token = runTokenRef.current + 1;
        runTokenRef.current = token;
        setLocalError('');
        setFailedStage(null);
        setPending('download');
        void (async () => {
            try {
                await startUpdateDownload(version);
                if (runTokenRef.current !== token) {
                    return;
                }
                await refreshUpdateDownloadStatus();
            } catch (nextError) {
                if (runTokenRef.current !== token) {
                    return;
                }
                markUpdateDownloadFailed(
                    userFacingErrorMessage(
                        nextError,
                        t('message.vrcx_updater.failed_download')
                    )
                );
                setFailedStage('download');
            } finally {
                if (runTokenRef.current === token) {
                    setPending(null);
                }
            }
        })();
    }, [t, version]);

    const cancelDownload = useCallback(() => {
        if (!version) {
            return;
        }
        // 让还在途的命令回调失效：取消后不再同步状态，也不会冒出错误。
        const token = runTokenRef.current + 1;
        runTokenRef.current = token;
        setPending(null);
        setLocalError('');
        setFailedStage(null);
        setCancelling(true);
        void (async () => {
            try {
                await cancelUpdateDownload();
            } catch (nextError) {
                if (runTokenRef.current !== token) {
                    return;
                }
                // 取消失败必须看得见：后端还在下载，界面不能假装已经回到「可下载」。
                setLocalError(
                    userFacingErrorMessage(
                        nextError,
                        t('message.vrcx_updater.failed_cancel_download')
                    )
                );
            } finally {
                if (runTokenRef.current === token) {
                    setCancelling(false);
                }
            }
        })();
    }, [t, version]);

    const install = useCallback(() => {
        if (!version) {
            return;
        }
        const token = runTokenRef.current + 1;
        runTokenRef.current = token;
        setLocalError('');
        setFailedStage(null);
        setPending('install');
        void (async () => {
            try {
                await installUpdate(version);
            } catch (nextError) {
                if (runTokenRef.current !== token) {
                    return;
                }
                setLocalError(
                    userFacingErrorMessage(
                        nextError,
                        t('message.vrcx_updater.failed_install')
                    )
                );
                setFailedStage('install');
            } finally {
                if (runTokenRef.current === token) {
                    setPending(null);
                }
            }
        })();
    }, [installUpdate, t, version]);

    const retry = useCallback(() => {
        if (failedStage === 'install') {
            install();
            return;
        }
        startDownload();
    }, [failedStage, install, startDownload]);

    const retryWithSource = useCallback(
        (source: UpdateSource) => {
            if (!version) {
                return;
            }
            void (async () => {
                try {
                    await saveUpdateSource(source);
                } catch (nextError) {
                    console.debug(
                        '[update-source] save preference failed:',
                        nextError
                    );
                }
                startDownload();
            })();
        },
        [startDownload, version]
    );

    return {
        stage,
        percent: clampPercent(downloadProgress),
        downloadedBytes: bytes,
        remainingSeconds,
        error,
        failedStage,
        isCancelling,
        startDownload,
        cancelDownload,
        install,
        retry,
        retryWithSource
    };
}
