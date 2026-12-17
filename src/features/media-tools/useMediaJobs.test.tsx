// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MediaJob } from './mediaToolsRepository';

const repoMocks = vi.hoisted(() => ({
    listJobs: vi.fn()
}));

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

vi.mock('./mediaToolsRepository', () => repoMocks);
vi.mock('@/platform/tauri/events', () => ({
    onTauriEvent: eventMocks.onTauriEvent
}));

import { MEDIA_JOB_PROGRESS_EVENT, useMediaJobs } from './useMediaJobs';

function job(overrides: Partial<MediaJob> = {}): MediaJob {
    return {
        id: 'job-1',
        kind: 'merge_dash',
        label: 'a.mp4',
        status: 'queued',
        stage: 'queued',
        progress: null,
        message: null,
        outputPath: null,
        outputUrl: null,
        createdAt: 1,
        ...overrides
    };
}

beforeEach(() => {
    repoMocks.listJobs.mockReset();
    repoMocks.listJobs.mockResolvedValue([]);
    eventMocks.handlers.clear();
    eventMocks.onTauriEvent.mockClear();
});

afterEach(() => {
    cleanup();
});

describe('useMediaJobs', () => {
    it('挂载时订阅进度事件并拉一次列表，卸载时退订', async () => {
        const { unmount } = renderHook(() => useMediaJobs());

        expect(eventMocks.onTauriEvent).toHaveBeenCalledTimes(1);
        expect(eventMocks.onTauriEvent.mock.calls[0][0]).toBe(
            MEDIA_JOB_PROGRESS_EVENT
        );
        await act(async () => {});
        expect(repoMocks.listJobs).toHaveBeenCalledTimes(1);

        unmount();
        expect(
            eventMocks.handlers.get(MEDIA_JOB_PROGRESS_EVENT)?.size ?? 0
        ).toBe(0);
    });

    it('事件里的任务快照按 id 进 Map，列表按创建时间倒序', async () => {
        const { result } = renderHook(() => useMediaJobs());
        await act(async () => {});

        act(() => {
            eventMocks.emit(
                MEDIA_JOB_PROGRESS_EVENT,
                job({ id: 'old', createdAt: 1 })
            );
            eventMocks.emit(
                MEDIA_JOB_PROGRESS_EVENT,
                job({
                    id: 'new',
                    createdAt: 2,
                    status: 'running',
                    stage: 'downloading',
                    progress: 0.25
                })
            );
        });

        expect(result.current.jobs.map((item) => item.id)).toEqual([
            'new',
            'old'
        ]);
        expect(result.current.byId.get('new')?.progress).toBe(0.25);
    });

    it('同一任务的后续事件覆盖旧快照', async () => {
        const { result } = renderHook(() => useMediaJobs());
        await act(async () => {});

        act(() => {
            eventMocks.emit(MEDIA_JOB_PROGRESS_EVENT, job());
        });
        act(() => {
            eventMocks.emit(
                MEDIA_JOB_PROGRESS_EVENT,
                job({
                    status: 'completed',
                    stage: 'completed',
                    progress: 1,
                    outputPath: 'C:/dl/a.mp4'
                })
            );
        });

        expect(result.current.jobs).toHaveLength(1);
        expect(result.current.byId.get('job-1')?.status).toBe('completed');
    });

    it('列表接口的结果补进 Map，但不会丢掉订阅期间收到的新任务', async () => {
        const { result } = renderHook(() => useMediaJobs());
        await act(async () => {});

        act(() => {
            eventMocks.emit(MEDIA_JOB_PROGRESS_EVENT, job({ id: 'live' }));
        });
        await act(async () => {
            repoMocks.listJobs.mockResolvedValue([job({ id: 'listed' })]);
            await result.current.refresh();
        });

        expect([...result.current.byId.keys()].sort()).toEqual([
            'listed',
            'live'
        ]);
    });

    it('列表接口报错时记下后端文案，不抛给调用方', async () => {
        repoMocks.listJobs.mockRejectedValue(new Error('读取任务列表失败'));
        const { result } = renderHook(() => useMediaJobs());
        await act(async () => {});

        expect(result.current.error).toBe('读取任务列表失败');
        expect(result.current.loading).toBe(false);
    });

    it('移除记录后从 Map 里删掉', async () => {
        const { result } = renderHook(() => useMediaJobs());
        await act(async () => {});

        act(() => {
            result.current.upsertJob(job());
        });
        act(() => {
            result.current.removeJob('job-1');
        });

        expect(result.current.jobs).toHaveLength(0);
    });

    it('形状不对的事件载荷直接忽略', async () => {
        const { result } = renderHook(() => useMediaJobs());
        await act(async () => {});

        act(() => {
            eventMocks.emit(MEDIA_JOB_PROGRESS_EVENT, null);
            eventMocks.emit(MEDIA_JOB_PROGRESS_EVENT, { id: 'x' });
            eventMocks.emit(MEDIA_JOB_PROGRESS_EVENT, {
                id: 'y',
                status: 'running'
            });
        });

        expect(result.current.jobs).toHaveLength(0);
    });
});
