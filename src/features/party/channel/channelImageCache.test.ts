// @vitest-environment jsdom

// 图片压缩：最长边 1600、WebP/JPEG、质量 0.82，循环直到解码后 ≤ 300KB；
// 以及会话内 object URL 缓存复用。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    base64ToBytes,
    CHANNEL_IMAGE_CACHE_LIMIT,
    CHANNEL_IMAGE_MAX_BYTES,
    CHANNEL_IMAGE_MAX_EDGE_PX,
    clearChannelImageCache,
    compressChannelImage,
    loadCachedChannelImage
} from './channelImageCache';

type FakeCanvasCall = {
    width: number;
    height: number;
    type: string;
    quality: number;
};

let calls: FakeCanvasCall[] = [];
let returnPngForWebp = false;

function fakeBlob(type: string, size: number, payload: Uint8Array) {
    return {
        type,
        size,
        async arrayBuffer() {
            return payload.buffer.slice(
                payload.byteOffset,
                payload.byteOffset + payload.byteLength
            );
        }
    };
}

class FakeOffscreenCanvas {
    width: number;
    height: number;
    constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
    }
    getContext() {
        return { drawImage: () => undefined };
    }
    async convertToBlob(options: { type: string; quality: number }) {
        const call = {
            width: this.width,
            height: this.height,
            type: options.type,
            quality: options.quality
        };
        calls.push(call);
        const effectiveType =
            returnPngForWebp && options.type === 'image/webp'
                ? 'image/png'
                : options.type;
        // 尺寸越大、质量越高，编码结果越大
        const size = Math.round(
            this.width * this.height * options.quality * 0.4
        );
        const payload = new Uint8Array(size);
        payload.fill(1);
        return fakeBlob(effectiveType, size, payload);
    }
}

beforeEach(() => {
    calls = [];
    returnPngForWebp = false;
    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
    vi.stubGlobal(
        'createImageBitmap',
        vi.fn(async () => ({
            width: 4000,
            height: 3000,
            close: () => undefined
        }))
    );
    clearChannelImageCache();
});

afterEach(() => {
    vi.unstubAllGlobals();
    clearChannelImageCache();
});

describe('频道图片压缩', () => {
    it('最长边压到 1600 以内，并逐步降到 ≤ 300KB', async () => {
        const result = await compressChannelImage(
            new Blob(['x'], { type: 'image/png' })
        );
        expect(CHANNEL_IMAGE_MAX_EDGE_PX).toBe(1600);
        expect(Math.max(result.width, result.height)).toBeLessThanOrEqual(
            CHANNEL_IMAGE_MAX_EDGE_PX
        );
        expect(CHANNEL_IMAGE_MAX_BYTES).toBe(300 * 1024);
        expect(result.bytes).toBeLessThanOrEqual(CHANNEL_IMAGE_MAX_BYTES);
        expect(result.mime).toBe('image/webp');
        expect(base64ToBytes(result.dataBase64).length).toBe(result.bytes);
        // 上传请求体上限 600KB（解码后 ≤ 300KB 时 base64 + JSON 字段必须放得下）
        const uploadBody = JSON.stringify({
            dataBase64: result.dataBase64,
            mime: result.mime,
            width: result.width,
            height: result.height
        });
        expect(uploadBody.length).toBeLessThan(600 * 1024);
        expect(calls.length).toBeGreaterThan(1);
        // 第一次尝试按最长边 1600 缩放、质量 0.82
        expect(calls[0]).toMatchObject({
            width: 1600,
            height: 1200,
            type: 'image/webp',
            quality: 0.82
        });
    });

    it('WebP 不被支持时退回 JPEG', async () => {
        returnPngForWebp = true;
        const result = await compressChannelImage(
            new Blob(['x'], { type: 'image/png' })
        );
        expect(result.mime).toBe('image/jpeg');
        expect(result.bytes).toBeLessThanOrEqual(CHANNEL_IMAGE_MAX_BYTES);
    });
});

describe('频道图片 URL 缓存', () => {
    it('同一张图复用 URL，清空时释放', async () => {
        const created: string[] = [];
        const revoked: string[] = [];
        const originalCreate = URL.createObjectURL;
        const originalRevoke = URL.revokeObjectURL;
        URL.createObjectURL = vi.fn((blob: Blob) => {
            void blob;
            const url = `blob:test-${created.length + 1}`;
            created.push(url);
            return url;
        });
        URL.revokeObjectURL = vi.fn((url: string) => {
            revoked.push(url);
        });
        try {
            const loader = vi.fn(async () => ({
                dataBase64: 'QUJD',
                mime: 'image/png'
            }));
            const first = await loadCachedChannelImage('chan:img1', loader);
            const second = await loadCachedChannelImage('chan:img1', loader);
            expect(first).toBe('blob:test-1');
            expect(second).toBe(first);
            expect(loader).toHaveBeenCalledTimes(1);
            clearChannelImageCache();
            expect(revoked).toEqual(['blob:test-1']);
        } finally {
            URL.createObjectURL = originalCreate;
            URL.revokeObjectURL = originalRevoke;
        }
    });

    it('缓存达到上限按 LRU 淘汰最旧并 revoke；命中会刷新位置', async () => {
        const revoked: string[] = [];
        const originalCreate = URL.createObjectURL;
        const originalRevoke = URL.revokeObjectURL;
        let createdCount = 0;
        URL.createObjectURL = vi.fn((blob: Blob) => {
            void blob;
            createdCount += 1;
            return `blob:lru-${createdCount}`;
        });
        URL.revokeObjectURL = vi.fn((url: string) => {
            revoked.push(url);
        });
        try {
            const loader = async () => ({
                dataBase64: 'QUJD',
                mime: 'image/png'
            });
            await loadCachedChannelImage('k0', loader);
            for (let index = 1; index < CHANNEL_IMAGE_CACHE_LIMIT; index += 1) {
                await loadCachedChannelImage(`k${index}`, loader);
            }
            // 访问 k0 让它成为最新，k1 变成最旧的
            await loadCachedChannelImage('k0', loader);
            expect(revoked).toEqual([]);
            await loadCachedChannelImage('k-new', loader);
            expect(revoked).toEqual(['blob:lru-2']);
            clearChannelImageCache();
            expect(revoked.length).toBe(CHANNEL_IMAGE_CACHE_LIMIT + 1);
        } finally {
            URL.createObjectURL = originalCreate;
            URL.revokeObjectURL = originalRevoke;
        }
    });
});
