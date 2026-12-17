import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { commands } from '@/platform/tauri/bindings';

import { freeggGet, freeggLogin, freeggPost } from './freeggApiRepository';

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appFreeggApiRequest: vi.fn(),
        appFreeggLogin: vi.fn()
    }
}));

const apiRequest = vi.mocked(commands.appFreeggApiRequest);
const login = vi.mocked(commands.appFreeggLogin);

beforeEach(() => {
    vi.useFakeTimers();
    apiRequest.mockReset();
    login.mockReset();
});

afterEach(() => {
    vi.useRealTimers();
});

describe('freeggGet / freeggPost 的网关超时重试', () => {
    it('第一次 522、重试成功时返回数据', async () => {
        apiRequest
            .mockResolvedValueOnce({
                status: 522,
                data: 'connection timed out'
            })
            .mockResolvedValueOnce({
                status: 200,
                data: JSON.stringify({ success: true, data: { ok: 1 } })
            });

        const pending = freeggGet<{ data: { ok: number } }>('/api/bili/x');
        await vi.advanceTimersByTimeAsync(1000);

        await expect(pending).resolves.toEqual({
            success: true,
            data: { ok: 1 }
        });
        expect(apiRequest).toHaveBeenCalledTimes(2);
    });

    it('前两次 522、第三次成功时仍返回数据', async () => {
        apiRequest
            .mockResolvedValueOnce({ status: 522, data: '' })
            .mockResolvedValueOnce({ status: 524, data: '' })
            .mockResolvedValueOnce({
                status: 200,
                data: JSON.stringify({ success: true })
            });

        const pending = freeggGet('/api/bili/x');
        await vi.advanceTimersByTimeAsync(3000);

        await expect(pending).resolves.toEqual({ success: true });
        expect(apiRequest).toHaveBeenCalledTimes(3);
    });

    it('连续三次 522 才报错，错误带状态码', async () => {
        apiRequest.mockResolvedValue({ status: 522, data: '' });

        const pending = freeggGet('/api/bili/x');
        const assertion = expect(pending).rejects.toMatchObject({
            name: 'FreeggApiError',
            status: 522,
            message: 'HTTP 522'
        });
        await vi.advanceTimersByTimeAsync(3000);
        await assertion;
        expect(apiRequest).toHaveBeenCalledTimes(3);
    });

    it('业务错误（success:false）与其它状态码不重试', async () => {
        apiRequest.mockResolvedValue({
            status: 400,
            data: JSON.stringify({ success: false, message: '无法识别的链接' })
        });

        await expect(freeggPost('/api/bili/parse', {})).rejects.toMatchObject({
            status: 400,
            message: '无法识别的链接'
        });
        expect(apiRequest).toHaveBeenCalledTimes(1);
    });
});

describe('freeggLogin 的网关超时重试', () => {
    it('程序侧报 HTTP 522 时自动重试一次', async () => {
        login
            .mockRejectedValueOnce(new Error('Freegg API returned HTTP 522.'))
            .mockResolvedValueOnce({
                loggedIn: true,
                username: 'someone',
                message: null
            });

        const pending = freeggLogin({
            username: 'a',
            password: 'b',
            remember: true
        });
        await vi.advanceTimersByTimeAsync(1000);

        await expect(pending).resolves.toMatchObject({ loggedIn: true });
        expect(login).toHaveBeenCalledTimes(2);
    });

    it('其它失败原样抛出，不重试', async () => {
        login.mockRejectedValue(new Error('boom'));

        await expect(
            freeggLogin({ username: 'a', password: 'b', remember: false })
        ).rejects.toThrow('boom');
        expect(login).toHaveBeenCalledTimes(1);
    });
});
