/**
 * 下载列表的显示侧派生数据：速度平滑与结束时刻。
 *
 * 两个 hook 都只读任务快照：采样与时间戳在 effect 里记录，渲染时纯派生
 * （不写 ref、不取当前时间），严格模式下重复渲染也不会把采样算两遍。
 *
 * 「这份快照带没带来新信息」按字段值判断（状态 / 已收字节 / 速度），
 * 不靠对象身份：调用方传进来的数组每帧都是新的也不会把采样重复算进去。
 */

import { useEffect, useMemo, useState } from 'react';

import type { MediaDownloadJob } from '@/platform/tauri/bindings';

import {
    appendSpeedSample,
    averageSpeed,
    isTerminalDownloadStatus
} from './mediaLibraryModel';

type SpeedEntry = {
    status: MediaDownloadJob['status'];
    receivedBytes: number;
    bytesPerSecond: number | null | undefined;
    samples: number[];
};

type EndEntry = {
    status: MediaDownloadJob['status'];
    receivedBytes: number;
    /** 是否见过这个任务还在进行：没看着它结束就不编造用时。 */
    watched: boolean;
    endedAtMs: number | null;
};

function isSameSnapshot(
    entry:
        | Pick<SpeedEntry, 'status' | 'receivedBytes' | 'bytesPerSecond'>
        | undefined,
    job: MediaDownloadJob
): boolean {
    return (
        entry !== undefined &&
        entry.status === job.status &&
        entry.receivedBytes === job.receivedBytes &&
        entry.bytesPerSecond === job.bytesPerSecond
    );
}

/** 已经不在列表里的任务，采样与时间戳一起丢掉，免得 Map 越攒越大。 */
function pruneEntries<T>(
    entries: Map<string, T>,
    jobs: readonly MediaDownloadJob[]
): boolean {
    const alive = new Set(jobs.map((job) => job.id));
    const stale: string[] = [];
    for (const id of entries.keys()) {
        if (!alive.has(id)) {
            stale.push(id);
        }
    }
    for (const id of stale) {
        entries.delete(id);
    }
    return stale.length > 0;
}

/**
 * 每个任务的平滑速度。
 *
 * 后端限频 5 次/秒且速度是瞬时值，直接显示会跳得厉害；
 * 这里取最近 `SPEED_SAMPLE_WINDOW` 个采样的平均值。
 * 非下载中的任务一律给 null，界面显示占位符。
 */
export function useSmoothedSpeeds(
    jobs: readonly MediaDownloadJob[]
): ReadonlyMap<string, number | null> {
    const [entries, setEntries] = useState(() => new Map<string, SpeedEntry>());

    useEffect(() => {
        setEntries((current) => {
            const next = new Map(current);
            let changed = false;
            for (const job of jobs) {
                const entry = next.get(job.id);
                if (isSameSnapshot(entry, job)) {
                    continue;
                }
                changed = true;
                next.set(job.id, {
                    status: job.status,
                    receivedBytes: job.receivedBytes,
                    bytesPerSecond: job.bytesPerSecond,
                    samples:
                        job.status === 'downloading'
                            ? appendSpeedSample(
                                  entry?.samples ?? [],
                                  job.bytesPerSecond
                              )
                            : []
                });
            }
            if (pruneEntries(next, jobs)) {
                changed = true;
            }
            return changed ? next : current;
        });
    }, [jobs]);

    return useMemo(() => {
        const speeds = new Map<string, number | null>();
        for (const job of jobs) {
            if (job.status !== 'downloading') {
                speeds.set(job.id, null);
                continue;
            }
            const entry = entries.get(job.id);
            // 最新的快照还没进 state 时先把它并进窗口算一次，免得首帧闪一下占位符。
            const samples =
                entry && isSameSnapshot(entry, job)
                    ? entry.samples
                    : appendSpeedSample(
                          entry?.samples ?? [],
                          job.bytesPerSecond
                      );
            speeds.set(job.id, averageSpeed(samples));
        }
        return speeds;
    }, [jobs, entries]);
}

/**
 * 看着结束的任务的结束时刻（毫秒）。
 *
 * 只有「先见过它还在进行、后来才看到它结束」的任务才有值：
 * 页面打开时就已经结束的任务不知道是什么时候结束的，不编造用时。
 */
export function useDownloadEndTimes(
    jobs: readonly MediaDownloadJob[]
): ReadonlyMap<string, number> {
    const [entries, setEntries] = useState(() => new Map<string, EndEntry>());

    useEffect(() => {
        const now = Date.now();
        setEntries((current) => {
            const next = new Map(current);
            let changed = false;
            for (const job of jobs) {
                const entry = next.get(job.id);
                if (
                    entry !== undefined &&
                    entry.status === job.status &&
                    entry.receivedBytes === job.receivedBytes
                ) {
                    continue;
                }
                changed = true;
                if (!isTerminalDownloadStatus(job.status)) {
                    next.set(job.id, {
                        status: job.status,
                        receivedBytes: job.receivedBytes,
                        watched: true,
                        endedAtMs: null
                    });
                    continue;
                }
                const watched = entry?.watched ?? false;
                next.set(job.id, {
                    status: job.status,
                    receivedBytes: job.receivedBytes,
                    watched,
                    endedAtMs: entry?.endedAtMs ?? (watched ? now : null)
                });
            }
            if (pruneEntries(next, jobs)) {
                changed = true;
            }
            return changed ? next : current;
        });
    }, [jobs]);

    return useMemo(() => {
        const ended = new Map<string, number>();
        for (const job of jobs) {
            if (!isTerminalDownloadStatus(job.status)) {
                continue;
            }
            const value = entries.get(job.id)?.endedAtMs;
            if (typeof value === 'number') {
                ended.set(job.id, value);
            }
        }
        return ended;
    }, [jobs, entries]);
}
