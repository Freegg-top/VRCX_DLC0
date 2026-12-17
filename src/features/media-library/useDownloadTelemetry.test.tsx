// @vitest-environment jsdom

import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { MediaDownloadJob } from '@/platform/tauri/bindings';

import { useDownloadEndTimes, useSmoothedSpeeds } from './useDownloadTelemetry';

function job(overrides: Partial<MediaDownloadJob> = {}): MediaDownloadJob {
    return {
        id: 'dl-1',
        url: 'https://cdn/a.mp4',
        fileName: 'a.mp4',
        targetPath: 'C:/dl/a.mp4',
        totalBytes: 2097152,
        receivedBytes: 0,
        status: 'downloading',
        error: null,
        createdAt: 1,
        bytesPerSecond: null,
        ...overrides
    };
}

afterEach(() => {
    cleanup();
});

describe('useSmoothedSpeeds', () => {
    it('首帧就用上当前采样，不闪占位符', () => {
        const { result } = renderHook(() =>
            useSmoothedSpeeds([job({ bytesPerSecond: 100 })])
        );

        expect(result.current.get('dl-1')).toBe(100);
    });

    it('跨事件取窗口平均：单次抖动不会把显示速度顶上去', () => {
        const { result, rerender } = renderHook(
            ({ jobs }: { jobs: MediaDownloadJob[] }) => useSmoothedSpeeds(jobs),
            {
                initialProps: {
                    jobs: [job({ bytesPerSecond: 1_000_000, receivedBytes: 0 })]
                }
            }
        );

        rerender({
            jobs: [job({ bytesPerSecond: 1_000_000, receivedBytes: 1 })]
        });
        rerender({
            jobs: [job({ bytesPerSecond: 9_000_000, receivedBytes: 2 })]
        });

        expect(result.current.get('dl-1')).toBe(3_666_666.6666666665);
    });

    it('内容相同的快照不重复采样：重渲染不会把采样算两遍', () => {
        const { result, rerender } = renderHook(
            ({ jobs }: { jobs: MediaDownloadJob[] }) => useSmoothedSpeeds(jobs),
            {
                initialProps: {
                    jobs: [job({ bytesPerSecond: 100, receivedBytes: 1 })]
                }
            }
        );

        rerender({ jobs: [job({ bytesPerSecond: 200, receivedBytes: 2 })] });
        rerender({ jobs: [job({ bytesPerSecond: 200, receivedBytes: 2 })] });

        expect(result.current.get('dl-1')).toBe(150);
    });

    it('窗口只留最近 5 个采样', () => {
        const { result, rerender } = renderHook(
            ({ jobs }: { jobs: MediaDownloadJob[] }) => useSmoothedSpeeds(jobs),
            { initialProps: { jobs: [job({ bytesPerSecond: 1 })] } }
        );

        for (const speed of [2, 3, 4, 5, 6]) {
            rerender({ jobs: [job({ bytesPerSecond: speed })] });
        }

        // 窗口是 [2, 3, 4, 5, 6]，最旧的 1 已经被挤掉。
        expect(result.current.get('dl-1')).toBe(4);
    });

    it('速度不可用时给 null，窗口一起清空', () => {
        const { result, rerender } = renderHook(
            ({ jobs }: { jobs: MediaDownloadJob[] }) => useSmoothedSpeeds(jobs),
            { initialProps: { jobs: [job({ bytesPerSecond: 100 })] } }
        );

        rerender({ jobs: [job({ bytesPerSecond: null })] });
        expect(result.current.get('dl-1')).toBeNull();

        // 清空之后不会拿旧采样算平均。
        rerender({ jobs: [job({ bytesPerSecond: 200 })] });
        expect(result.current.get('dl-1')).toBe(200);
    });

    it('非下载中的任务一律给 null', () => {
        for (const status of [
            'queued',
            'paused',
            'completed',
            'failed',
            'cancelled'
        ] as const) {
            const { result } = renderHook(() =>
                useSmoothedSpeeds([job({ status, bytesPerSecond: 1_000_000 })])
            );
            expect(result.current.get('dl-1')).toBeNull();
        }
    });

    it('任务从列表里消失后采样一起丢掉', () => {
        const { result, rerender } = renderHook(
            ({ jobs }: { jobs: MediaDownloadJob[] }) => useSmoothedSpeeds(jobs),
            { initialProps: { jobs: [job({ bytesPerSecond: 100 })] } }
        );

        rerender({ jobs: [] });
        rerender({ jobs: [job({ bytesPerSecond: 200 })] });

        expect(result.current.get('dl-1')).toBe(200);
    });
});

describe('useDownloadEndTimes', () => {
    it('页面打开时就已经结束的任务不给结束时刻', () => {
        const { result } = renderHook(() =>
            useDownloadEndTimes([job({ status: 'completed' })])
        );

        expect(result.current.has('dl-1')).toBe(false);
    });

    it('看着结束的任务记录结束时刻，之后的快照不会覆盖它', () => {
        const { result, rerender } = renderHook(
            ({ jobs }: { jobs: MediaDownloadJob[] }) =>
                useDownloadEndTimes(jobs),
            { initialProps: { jobs: [job({ status: 'downloading' })] } }
        );

        expect(result.current.has('dl-1')).toBe(false);

        rerender({ jobs: [job({ status: 'completed' })] });
        const endedAtMs = result.current.get('dl-1');
        expect(typeof endedAtMs).toBe('number');

        rerender({
            jobs: [job({ status: 'completed', receivedBytes: 2097152 })]
        });
        expect(result.current.get('dl-1')).toBe(endedAtMs);
    });

    it('暂停之后才结束的任务同样算「看着结束」', () => {
        const { result, rerender } = renderHook(
            ({ jobs }: { jobs: MediaDownloadJob[] }) =>
                useDownloadEndTimes(jobs),
            { initialProps: { jobs: [job({ status: 'paused' })] } }
        );

        rerender({ jobs: [job({ status: 'failed' })] });

        expect(result.current.has('dl-1')).toBe(true);
    });

    it('进行中的任务不记录结束时刻', () => {
        const { result } = renderHook(() =>
            useDownloadEndTimes([job({ status: 'downloading' })])
        );

        expect(result.current.size).toBe(0);
    });
});
