// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const apiMocks = vi.hoisted(() => ({
    freeggGet: vi.fn(),
    freeggPost: vi.fn()
}));

vi.mock('@/features/freegg-parse/freeggApiRepository', () => ({
    freeggGet: apiMocks.freeggGet,
    freeggPost: apiMocks.freeggPost,
    freeggUrl: (path: string) => `https://egg.freegg.top${path}`
}));

import { useVideoLiveParse } from './useVideoLiveParse';

type HookResult = ReturnType<
    typeof renderHook<ReturnType<typeof useVideoLiveParse>, unknown>
>['result'];

function ok(data: unknown) {
    return { success: true, data };
}

async function submit(result: HookResult) {
    await act(async () => {
        result.current.submit();
    });
}

beforeEach(() => {
    apiMocks.freeggGet.mockReset();
    apiMocks.freeggPost.mockReset();
    apiMocks.freeggGet.mockResolvedValue(ok({ title: 'x' }));
    apiMocks.freeggPost.mockResolvedValue(ok({ title: 'x' }));
});

afterEach(() => {
    cleanup();
});

describe('useVideoLiveParse 请求分发', () => {
    it('B 站点播：POST /api/bili/parse，不带登录态', async () => {
        const { result } = renderHook(() => useVideoLiveParse());
        act(() => {
            result.current.setInputText('BV1GJ411x7h7');
        });
        await submit(result);

        expect(apiMocks.freeggPost).toHaveBeenCalledTimes(1);
        expect(apiMocks.freeggPost).toHaveBeenCalledWith(
            '/api/bili/parse',
            { input: 'BV1GJ411x7h7', cid: null },
            false
        );
        expect(apiMocks.freeggGet).not.toHaveBeenCalled();
        expect(result.current.result).toMatchObject({ kind: 'bili-video' });
        expect(result.current.loading).toBe(false);
    });

    it('B 站直播：GET /api/bili/live/info?room=', async () => {
        const { result } = renderHook(() => useVideoLiveParse());
        act(() => {
            result.current.setInputText('https://live.bilibili.com/7734200');
        });
        await submit(result);

        expect(apiMocks.freeggGet).toHaveBeenCalledWith(
            '/api/bili/live/info?room=https%3A%2F%2Flive.bilibili.com%2F7734200',
            false
        );
        expect(result.current.result).toMatchObject({ kind: 'bili-live' });
    });

    it('抖音点播：GET /api/live/douyin/video?input=', async () => {
        const { result } = renderHook(() => useVideoLiveParse());
        act(() => {
            result.current.setInputText('https://v.douyin.com/iYabc/');
        });
        await submit(result);

        expect(apiMocks.freeggGet).toHaveBeenCalledWith(
            '/api/live/douyin/video?input=https%3A%2F%2Fv.douyin.com%2FiYabc%2F',
            false
        );
        expect(result.current.result).toMatchObject({ kind: 'douyin-video' });
    });

    it('斗鱼直播：GET /api/live/douyu/room?input=，去掉首尾空白', async () => {
        const { result } = renderHook(() => useVideoLiveParse());
        act(() => {
            result.current.setInputText('  https://www.douyu.com/9999\n');
        });
        await submit(result);

        expect(apiMocks.freeggGet).toHaveBeenCalledWith(
            '/api/live/douyu/room?input=https%3A%2F%2Fwww.douyu.com%2F9999',
            false
        );
        expect(result.current.result).toMatchObject({
            kind: 'live-room',
            platform: 'douyu'
        });
    });

    it('空输入不请求', async () => {
        const { result } = renderHook(() => useVideoLiveParse());
        act(() => {
            result.current.setInputText('   ');
        });
        await submit(result);

        expect(apiMocks.freeggGet).not.toHaveBeenCalled();
        expect(apiMocks.freeggPost).not.toHaveBeenCalled();
    });
});

describe('useVideoLiveParse 平台与模式', () => {
    it('输入能唯一确定目标时预选平台与模式', () => {
        const { result } = renderHook(() => useVideoLiveParse());
        expect(result.current.platform).toBe('bili');
        expect(result.current.mode).toBe('video');

        act(() => {
            result.current.setInputText('https://www.huya.com/kaerlol');
        });
        expect(result.current.platform).toBe('huya');
        expect(result.current.mode).toBe('live');
    });

    it('含糊输入保持当前选择，手动选择不会被提交改写', async () => {
        const { result } = renderHook(() => useVideoLiveParse());
        act(() => {
            result.current.setInputText('7734200');
            result.current.selectMode('live');
            result.current.selectPlatform('douyu');
        });
        expect(result.current.platform).toBe('douyu');

        await submit(result);
        expect(apiMocks.freeggGet).toHaveBeenCalledWith(
            '/api/live/douyu/room?input=7734200',
            false
        );
    });

    it('切到不支持该平台的模式时回落到 B 站', () => {
        const { result } = renderHook(() => useVideoLiveParse());
        act(() => {
            result.current.selectMode('live');
            result.current.selectPlatform('huya');
        });
        expect(result.current.platform).toBe('huya');

        act(() => {
            result.current.selectMode('video');
        });
        expect(result.current.mode).toBe('video');
        expect(result.current.platform).toBe('bili');
    });

    it('改输入会清掉上一个结果与错误', async () => {
        apiMocks.freeggGet.mockRejectedValueOnce(new Error('解析太频繁'));
        const { result } = renderHook(() => useVideoLiveParse());
        act(() => {
            result.current.setInputText('https://www.douyu.com/9999');
        });
        await submit(result);
        expect(result.current.error).toBe('解析太频繁');

        act(() => {
            result.current.setInputText('https://www.douyu.com/8888');
        });
        expect(result.current.error).toBeNull();
        expect(result.current.result).toBeNull();
    });
});

describe('useVideoLiveParse 结果与错误', () => {
    it('接口报错时显示服务端文案', async () => {
        apiMocks.freeggGet.mockRejectedValueOnce(
            new Error('无法识别的链接，请检查后重试')
        );
        const { result } = renderHook(() => useVideoLiveParse());
        act(() => {
            result.current.setInputText('https://www.douyu.com/9999');
        });
        await submit(result);

        expect(result.current.error).toBe('无法识别的链接，请检查后重试');
        expect(result.current.result).toBeNull();
        expect(result.current.loading).toBe(false);
    });

    it('响应体没有 data 时落到兜底文案', async () => {
        apiMocks.freeggGet.mockResolvedValueOnce({ success: true });
        const { result } = renderHook(() => useVideoLiveParse());
        act(() => {
            result.current.setInputText('https://www.douyu.com/9999');
        });
        await submit(result);

        expect(result.current.error).toBe('view.freegg_video.unknown_error');
        expect(result.current.result).toBeNull();
    });

    it('改输入后作废在途的解析，慢响应不会盖掉新结果', async () => {
        let resolveFirst: (value: unknown) => void = () => {};
        apiMocks.freeggGet
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveFirst = resolve;
                    })
            )
            .mockResolvedValueOnce(ok({ title: '第二次' }));

        const { result } = renderHook(() => useVideoLiveParse());
        act(() => {
            result.current.setInputText('https://www.douyu.com/1111');
        });
        await act(async () => {
            result.current.submit();
        });
        expect(result.current.loading).toBe(true);

        act(() => {
            result.current.setInputText('https://www.douyu.com/2222');
        });
        expect(result.current.loading).toBe(false);

        await submit(result);
        expect(result.current.result).toMatchObject({
            data: { title: '第二次' }
        });

        await act(async () => {
            resolveFirst(ok({ title: '第一次' }));
        });
        expect(result.current.result).toMatchObject({
            data: { title: '第二次' }
        });
        expect(result.current.loading).toBe(false);
    });
});

describe('useVideoLiveParse 分P与粘贴', () => {
    it('切换分P用产出结果的那次输入重新解析', async () => {
        apiMocks.freeggPost.mockResolvedValueOnce(
            ok({
                currentCid: 1,
                pages: [
                    { page: 1, part: '一', cid: 1 },
                    { page: 2, part: '二', cid: 2 }
                ],
                play: { url: 'https://cdn/1.mp4', size: 100 }
            })
        );
        const { result } = renderHook(() => useVideoLiveParse());
        act(() => {
            result.current.setInputText('BV1GJ411x7h7');
        });
        await submit(result);
        // 解析完再改输入框：分P 重解析应当仍用旧输入。
        act(() => {
            result.current.setInputText('BV1GJ411x7h7 别的内容');
        });
        await submit(result);
        apiMocks.freeggPost.mockClear();
        apiMocks.freeggPost.mockResolvedValueOnce(ok({ currentCid: 2 }));

        await act(async () => {
            result.current.selectPage(2);
        });
        expect(apiMocks.freeggPost).toHaveBeenCalledWith(
            '/api/bili/parse',
            { input: 'BV1GJ411x7h7 别的内容', cid: 2 },
            false
        );
    });

    it('粘贴读剪贴板并预选平台', async () => {
        const readText = vi
            .fn()
            .mockResolvedValue('https://www.douyu.com/9999');
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { readText }
        });

        const { result } = renderHook(() => useVideoLiveParse());
        await act(async () => {
            await result.current.paste();
        });

        expect(readText).toHaveBeenCalledTimes(1);
        expect(result.current.input).toBe('https://www.douyu.com/9999');
        expect(result.current.platform).toBe('douyu');
        expect(result.current.mode).toBe('live');
    });

    it('读不到剪贴板时静默失败', async () => {
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: {
                readText: vi.fn().mockRejectedValue(new Error('denied'))
            }
        });

        const { result } = renderHook(() => useVideoLiveParse());
        await act(async () => {
            await result.current.paste();
        });

        expect(result.current.input).toBe('');
        expect(result.current.error).toBeNull();
    });

    it('加载中不允许重复提交', async () => {
        let resolvePending: (value: unknown) => void = () => {};
        apiMocks.freeggGet.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    resolvePending = resolve;
                })
        );
        const { result } = renderHook(() => useVideoLiveParse());
        act(() => {
            result.current.setInputText('https://www.douyu.com/9999');
        });
        await act(async () => {
            result.current.submit();
        });
        expect(result.current.loading).toBe(true);

        await act(async () => {
            result.current.submit();
        });
        expect(apiMocks.freeggGet).toHaveBeenCalledTimes(1);

        await act(async () => {
            resolvePending(ok({ title: 'x' }));
        });
        await waitFor(() => expect(result.current.loading).toBe(false));
    });
});
