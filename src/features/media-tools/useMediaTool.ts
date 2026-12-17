/**
 * 媒体处理组件（ffmpeg）的状态与安装。
 *
 * 组件只装在本机：下载约 40MB 的压缩包，解压到程序目录。
 * 下载进度走 `media-tool-progress` 事件，只在安装期间订阅。
 */

import { useCallback, useEffect, useState } from 'react';

import { onTauriEvent } from '@/platform/tauri/events';
import { isRecord } from '@/shared/utils/record';

import { mediaErrorText } from './mediaJobActions';
import type {
    MediaToolProgress,
    MediaToolStatus
} from './mediaToolsRepository';
import {
    getToolStatus,
    installTool,
    setToolPath
} from './mediaToolsRepository';

export const MEDIA_TOOL_PROGRESS_EVENT = 'media-tool-progress';

export type MediaToolController = {
    status: MediaToolStatus | null;
    /** 读状态失败时的后端文案；正常时为 null。 */
    error: string | null;
    isInstalling: boolean;
    progress: MediaToolProgress | null;
    /** 幂等；后端已经在下载时不会重复拉。失败时抛错，由调用方提示。 */
    install: () => Promise<MediaToolStatus>;
    /** 传 null 恢复程序目录下的那份。 */
    setPath: (path: string | null) => Promise<MediaToolStatus>;
    refresh: () => Promise<void>;
};

function toProgress(payload: unknown): MediaToolProgress | null {
    if (!isRecord(payload)) {
        return null;
    }
    const receivedBytes = Number(payload.receivedBytes);
    const totalBytes = Number(payload.totalBytes);
    if (!Number.isFinite(receivedBytes) || !Number.isFinite(totalBytes)) {
        return null;
    }
    return { receivedBytes, totalBytes };
}

export function useMediaTool(): MediaToolController {
    const [status, setStatus] = useState<MediaToolStatus | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [localInstalling, setLocalInstalling] = useState(false);
    const [liveProgress, setLiveProgress] = useState<MediaToolProgress | null>(
        null
    );

    const refresh = useCallback(async () => {
        try {
            setStatus(await getToolStatus());
            setError(null);
        } catch (loadError) {
            setError(mediaErrorText(loadError));
        }
    }, []);

    useEffect(() => {
        void refresh();
    }, [refresh]);

    const install = useCallback(async () => {
        setLocalInstalling(true);
        setLiveProgress(null);
        try {
            const next = await installTool();
            setStatus(next);
            setError(null);
            return next;
        } catch (installError) {
            // 后端把失败原因记在状态里，重读一次让界面能显示它。
            void refresh();
            throw installError;
        } finally {
            setLocalInstalling(false);
        }
    }, [refresh]);

    const setPath = useCallback(async (path: string | null) => {
        const next = await setToolPath(path);
        setStatus(next);
        setError(null);
        return next;
    }, []);

    const isInstalling = localInstalling || status?.installing === true;

    useEffect(() => {
        if (!isInstalling) {
            return;
        }
        let disposed = false;
        let unsubscribe: (() => void) | null = null;
        void onTauriEvent(MEDIA_TOOL_PROGRESS_EVENT, (payload) => {
            const progress = toProgress(payload);
            if (progress) {
                setLiveProgress(progress);
            }
        })
            .then((off) => {
                if (disposed) {
                    off();
                    return;
                }
                unsubscribe = off;
            })
            .catch(() => {
                // 不在程序壳里（单测 / 浏览器预览）时没有事件通道，忽略即可。
            });
        return () => {
            disposed = true;
            unsubscribe?.();
        };
    }, [isInstalling]);

    return {
        status,
        error,
        isInstalling,
        progress: liveProgress ?? status?.progress ?? null,
        install,
        setPath,
        refresh
    };
}
