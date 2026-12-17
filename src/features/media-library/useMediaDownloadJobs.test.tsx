// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { MediaDownloadJob } from '@/platform/tauri/bindings';

const eventMocks = vi.hoisted(() => {
    const handlers = new Map<string, Set<(payload: unknown) => void>>();
    return {
        handlers,
        onTauriEvent: vi.fn(
            (name: string, handler: (payload: unknown) => void) => {
                const bucket = handlers.get(name) ?? new Set();
                bucket.add(handler);
                handlers.set(name, bucket);
                return Promise.resolve(() => {
                    bucket.delete(handler);
                });
            }
        ),
        emit(name: string, payload: unknown) {
            for (const handler of handlers.get(name) ?? []) {
                handler(payload);
            }
        }
    };
});

vi.mock('@/platform/tauri/events', () => ({
    onTauriEvent: eventMocks.onTauriEvent
}));

import { useMediaDownloadJobs } from './useMediaDownloadJobs';

function job(overrides: Partial<MediaDownloadJob> = {}): MediaDownloadJob {
    return {
        id: 'dl-1',
        url: 'https://cdn/a.mp4',
        fileName: 'a.mp4',
        targetPath: 'C:/dl/a.mp4',
        totalBytes: 2097152,
        receivedBytes: 0,
        status: 'queued',
        error: null,
        createdAt: 1,
        bytesPerSecond: null,
        ...overrides
    };
}

afterEach(() => {
    cleanup();
    eventMocks.handlers.clear();
    eventMocks.onTauriEvent.mockClear();
});

describe('useMediaDownloadJobs', () => {
    it('挂载时订阅进度事件，卸载时退订', async () => {
        const { unmount } = renderHook(() => useMediaDownloadJobs());

        expect(eventMocks.onTauriEvent).toHaveBeenCalledTimes(1);
        expect(eventMocks.onTauriEvent.mock.calls[0][0]).toBe(
            'media-download-progress'
        );
        await act(async () => {});

        unmount();
        expect(
            eventMocks.handlers.get('media-download-progress')?.size ?? 0
        ).toBe(0);
    });

    it('事件里的任务快照按 id 进 Map，列表按创建时间倒序', async () => {
        const { result } = renderHook(() => useMediaDownloadJobs());
        await act(async () => {});

        act(() => {
            eventMocks.emit(
                'media-download-progress',
                job({ id: 'old', createdAt: 1 })
            );
            eventMocks.emit(
                'media-download-progress',
                job({
                    id: 'new',
                    createdAt: 2,
                    status: 'downloading',
                    receivedBytes: 1024
                })
            );
        });

        expect(result.current.jobs.map((item) => item.id)).toEqual([
            'new',
            'old'
        ]);
        expect(result.current.jobsById.get('new')?.receivedBytes).toBe(1024);
    });

    it('同一任务的后续事件覆盖旧快照', async () => {
        const { result } = renderHook(() => useMediaDownloadJobs());
        await act(async () => {});

        act(() => {
            eventMocks.emit('media-download-progress', job());
        });
        act(() => {
            eventMocks.emit(
                'media-download-progress',
                job({ status: 'completed', receivedBytes: 2097152 })
            );
        });

        expect(result.current.jobs).toHaveLength(1);
        expect(result.current.jobsById.get('dl-1')?.status).toBe('completed');
    });

    it('列表接口的结果补进 Map，但不会丢掉订阅期间收到的新任务', async () => {
        const { result } = renderHook(() => useMediaDownloadJobs());
        await act(async () => {});

        act(() => {
            eventMocks.emit('media-download-progress', job({ id: 'live' }));
        });
        act(() => {
            result.current.mergeJobs([job({ id: 'listed' })]);
        });

        expect([...result.current.jobsById.keys()].sort()).toEqual([
            'listed',
            'live'
        ]);
    });

    it('移除记录后从 Map 里删掉', async () => {
        const { result } = renderHook(() => useMediaDownloadJobs());
        await act(async () => {});

        act(() => {
            result.current.upsertJob(job());
        });
        act(() => {
            result.current.removeJob('dl-1');
        });

        expect(result.current.jobs).toHaveLength(0);
    });

    it('形状不对的事件载荷直接忽略', async () => {
        const { result } = renderHook(() => useMediaDownloadJobs());
        await act(async () => {});

        act(() => {
            eventMocks.emit('media-download-progress', null);
            eventMocks.emit('media-download-progress', { id: 'x' });
            eventMocks.emit('media-download-progress', {
                id: 'y',
                status: 'running'
            });
        });

        expect(result.current.jobs).toHaveLength(0);
    });

    it('订阅在卸载之后才完成时立刻退订', async () => {
        let resolveSubscription: (off: () => void) => void = () => {};
        const off = vi.fn();
        eventMocks.onTauriEvent.mockImplementationOnce(
            () =>
                new Promise<() => void>((resolve) => {
                    resolveSubscription = resolve;
                })
        );

        const { unmount } = renderHook(() => useMediaDownloadJobs());
        unmount();

        await act(async () => {
            resolveSubscription(off);
        });
        expect(off).toHaveBeenCalledTimes(1);
    });
});
