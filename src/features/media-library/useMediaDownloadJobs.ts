/**
 * 下载任务的共享订阅。
 *
 * 每个使用者各自订阅一次 `media-download-progress`（后端限频 5 次/秒，状态变化必发），
 * 事件里的任务快照按 id 覆盖本地 Map；页面再用 `mediaDownloadList()` 补齐订阅之前就存在的任务。
 */

import { useCallback, useEffect, useMemo, useState } from 'react';

import type { MediaDownloadJob } from '@/platform/tauri/bindings';
import { onTauriEvent } from '@/platform/tauri/events';
import { isRecord } from '@/shared/utils/record';

import { isDownloadStatus, sortJobsByCreatedAtDesc } from './mediaLibraryModel';

export const MEDIA_DOWNLOAD_PROGRESS_EVENT = 'media-download-progress';

export type MediaDownloadJobsController = {
    /** 按创建时间倒序的任务列表。 */
    jobs: MediaDownloadJob[];
    jobsById: Map<string, MediaDownloadJob>;
    /** 用列表接口的结果补齐本地快照（不丢掉订阅期间收到的新任务）。 */
    mergeJobs: (jobs: readonly MediaDownloadJob[]) => void;
    upsertJob: (job: MediaDownloadJob) => void;
    removeJob: (id: string) => void;
};

/** 事件载荷就是一条任务快照；形状不对时忽略，免得一条脏事件把整页搞崩。 */
function toDownloadJob(payload: unknown): MediaDownloadJob | null {
    if (!isRecord(payload)) {
        return null;
    }
    const job = payload as Partial<MediaDownloadJob>;
    if (typeof job.id !== 'string' || !job.id) {
        return null;
    }
    if (!isDownloadStatus(job.status)) {
        return null;
    }
    return job as MediaDownloadJob;
}

export function useMediaDownloadJobs(): MediaDownloadJobsController {
    const [jobsById, setJobsById] = useState(
        () => new Map<string, MediaDownloadJob>()
    );

    const upsertJob = useCallback((job: MediaDownloadJob) => {
        setJobsById((current) => {
            if (current.get(job.id) === job) {
                return current;
            }
            const next = new Map(current);
            next.set(job.id, job);
            return next;
        });
    }, []);

    const mergeJobs = useCallback((jobs: readonly MediaDownloadJob[]) => {
        setJobsById((current) => {
            const next = new Map(current);
            for (const job of jobs) {
                next.set(job.id, job);
            }
            return next;
        });
    }, []);

    const removeJob = useCallback((id: string) => {
        setJobsById((current) => {
            if (!current.has(id)) {
                return current;
            }
            const next = new Map(current);
            next.delete(id);
            return next;
        });
    }, []);

    useEffect(() => {
        let disposed = false;
        let unsubscribe: (() => void) | null = null;
        void onTauriEvent(MEDIA_DOWNLOAD_PROGRESS_EVENT, (payload) => {
            const job = toDownloadJob(payload);
            if (job) {
                upsertJob(job);
            }
        })
            .then((off) => {
                // 订阅是异步的：卸载发生在它完成之前时立刻退订，免得给已卸载的组件发事件。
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
    }, [upsertJob]);

    const jobs = useMemo(
        () => sortJobsByCreatedAtDesc([...jobsById.values()]),
        [jobsById]
    );

    return { jobs, jobsById, mergeJobs, upsertJob, removeJob };
}
