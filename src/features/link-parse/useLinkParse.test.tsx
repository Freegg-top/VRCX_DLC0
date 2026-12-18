// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const apiMocks = vi.hoisted(() => ({
    freeggGet: vi.fn(),
    freeggPost: vi.fn()
}));

vi.mock('@/features/freegg-parse/freeggApiRepository', () => apiMocks);

const historyMocks = vi.hoisted(() => ({ upsertHistory: vi.fn() }));

vi.mock('@/features/media-library/mediaTransferRepository', () => ({
    upsertHistory: historyMocks.upsertHistory
}));

const neteaseMocks = vi.hoisted(() => ({
    fetchTracks: vi.fn(),
    fetchPlaylistInfo: vi.fn()
}));

vi.mock('@/features/netease-music/client/neteaseClient', () => neteaseMocks);

vi.mock('@/services/toastService', () => ({
    toast: { add: vi.fn() }
}));

import { useLinkParse } from './useLinkParse';

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

function biliVideoResponse(title: string) {
    return {
        success: true,
        data: {
            bvid: 'BV1GJ411x7h7',
            title,
            cover: 'https://cdn/cover.jpg',
            owner: 'UP主',
            duration: 212,
            pages: [{ page: 1, part: 'P1', cid: 11 }],
            currentCid: 11,
            play: { url: 'https://cdn/video.mp4', size: 1 }
        }
    };
}

function apiError(status: number, message: string) {
    const error = new Error(message);
    error.name = 'FreeggApiError';
    (error as { status?: number }).status = status;
    return error;
}

beforeEach(() => {
    apiMocks.freeggGet.mockReset();
    apiMocks.freeggPost.mockReset();
    neteaseMocks.fetchTracks.mockReset();
    neteaseMocks.fetchPlaylistInfo.mockReset();
    historyMocks.upsertHistory.mockReset();
    historyMocks.upsertHistory.mockResolvedValue({ id: 1 });
});

afterEach(cleanup);

describe('useLinkParse 关闭与在途解析', () => {
    it('关闭后成功返回：结果不再写进状态，也不写历史', async () => {
        const pending = deferred<unknown>();
        apiMocks.freeggPost.mockReturnValueOnce(pending.promise);
        const { result } = renderHook(() => useLinkParse());

        act(() => {
            result.current.parse('BV1GJ411x7h7');
        });
        expect(result.current.loading).toBe(true);

        act(() => {
            result.current.reset();
        });
        expect(result.current.loading).toBe(false);

        await act(async () => {
            pending.resolve(biliVideoResponse('迟到的结果'));
        });

        expect(result.current.outcome).toBeNull();
        expect(result.current.loading).toBe(false);
        expect(historyMocks.upsertHistory).not.toHaveBeenCalled();
    });

    it('关闭后失败返回：错误不再写进状态', async () => {
        const pending = deferred<unknown>();
        apiMocks.freeggPost.mockReturnValueOnce(pending.promise);
        const { result } = renderHook(() => useLinkParse());

        act(() => {
            result.current.parse('BV1GJ411x7h7');
        });
        act(() => {
            result.current.reset();
        });

        await act(async () => {
            pending.reject(apiError(502, '解析失败'));
        });

        expect(result.current.outcome).toBeNull();
        expect(result.current.loading).toBe(false);
    });

    it('关闭后立刻重新解析：旧结果不会盖掉新请求', async () => {
        const first = deferred<unknown>();
        const second = deferred<unknown>();
        apiMocks.freeggPost
            .mockReturnValueOnce(first.promise)
            .mockReturnValueOnce(second.promise);
        const { result } = renderHook(() => useLinkParse());

        act(() => {
            result.current.parse('BV1aaaaaaaaa');
        });
        act(() => {
            result.current.reset();
        });
        act(() => {
            result.current.parse('BV1bbbbbbbbb');
        });
        expect(result.current.loading).toBe(true);

        await act(async () => {
            first.resolve(biliVideoResponse('旧结果'));
        });
        expect(result.current.outcome).toBeNull();
        expect(result.current.loading).toBe(true);
        expect(historyMocks.upsertHistory).not.toHaveBeenCalled();

        await act(async () => {
            second.resolve(biliVideoResponse('新结果'));
        });
        expect(result.current.outcome).toMatchObject({
            type: 'result',
            result: { kind: 'bili-video', title: '新结果' }
        });
        expect(result.current.loading).toBe(false);
        expect(historyMocks.upsertHistory).toHaveBeenCalledTimes(1);
    });
});
