/**
 * 处理任务的共享订阅。
 *
 * 每个使用者各自订阅一次 `media-job-progress`（后端限频 5 次/秒，阶段变化必发），
 * 事件里的任务快照按 id 覆盖本地 Map；页面再用 `listJobs()` 补齐订阅之前就存在的任务。
 */

import { useCallback, useEffect, useMemo, useState } from 'react';

import { onTauriEvent } from '@/platform/tauri/events';
import { isRecord } from '@/shared/utils/record';

import { mediaErrorText } from './mediaJobActions';
import type { MediaJob } from './mediaToolsRepository';
import { listJobs } from './mediaToolsRepository';

export const MEDIA_JOB_PROGRESS_EVENT = 'media-job-progress';

export type MediaJobsController = {
    /** 按创建时间倒序的任务列表。 */
    jobs: MediaJob[];
    byId: Map<string, MediaJob>;
    loading: boolean;
    /** 列表接口的报错文案（后端原文）；没出错时为 null。 */
    error: string | null;
    /** 用列表接口的结果补齐本地快照（不丢掉订阅期间收到的新任务）。 */
    refresh: () => Promise<void>;
    upsertJob: (job: MediaJob) => void;
    removeJob: (id: string) => void;
};

/** 事件载荷就是一条任务快照；形状不对时忽略，免得一条脏事件把整页搞崩。 */
function toMediaJob(payload: unknown): MediaJob | null {
    if (!isRecord(payload)) {
        return null;
    }
    const job = payload as Partial<MediaJob>;
    if (typeof job.id !== 'string' || !job.id) {
        return null;
    }
    if (typeof job.status !== 'string' || typeof job.stage !== 'string') {
        return null;
    }
    return job as MediaJob;
}

/** 按创建时间倒序（新的在前）。 */
function sortJobsByCreatedAtDesc(jobs: readonly MediaJob[]): MediaJob[] {
    return [...jobs].sort((left, right) => right.createdAt - left.createdAt);
}

export function useMediaJobs(): MediaJobsController {
    const [jobsById, setJobsById] = useState(() => new Map<string, MediaJob>());
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const upsertJob = useCallback((job: MediaJob) => {
        setJobsById((current) => {
            if (current.get(job.id) === job) {
                return current;
            }
            const next = new Map(current);
            next.set(job.id, job);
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

    const refresh = useCallback(async () => {
        setLoading(true);
        try {
            const listed = await listJobs();
            setJobsById((current) => {
                const next = new Map(current);
                for (const job of listed) {
                    next.set(job.id, job);
                }
                return next;
            });
            setError(null);
        } catch (loadError) {
            setError(mediaErrorText(loadError));
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        let disposed = false;
        let unsubscribe: (() => void) | null = null;
        void onTauriEvent(MEDIA_JOB_PROGRESS_EVENT, (payload) => {
            const job = toMediaJob(payload);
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
        void refresh();
        return () => {
            disposed = true;
            unsubscribe?.();
        };
    }, [refresh, upsertJob]);

    const jobs = useMemo(
        () => sortJobsByCreatedAtDesc([...jobsById.values()]),
        [jobsById]
    );

    return {
        jobs,
        byId: jobsById,
        loading,
        error,
        refresh,
        upsertJob,
        removeJob
    };
}
