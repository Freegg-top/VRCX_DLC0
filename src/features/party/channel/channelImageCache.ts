// 频道聊天图片：上传前的压缩，以及会话内的图片 object URL 缓存。
//
// 压缩规则（与服务端上限配套）：最长边不超过 1600px，先按 WebP（不支持就 JPEG）、
// 质量 0.82 编码；仍然超过 300KB 就逐步压低质量 / 尺寸，直到解码后 ≤ 300KB 为止。
// 服务端收 base64 JSON，这里给出 base64 与真实尺寸 / mime。

export const CHANNEL_IMAGE_MAX_EDGE_PX = 1600;
export const CHANNEL_IMAGE_QUALITY = 0.82;
export const CHANNEL_IMAGE_MAX_BYTES = 300 * 1024;

export type ChannelImageMime = 'image/webp' | 'image/jpeg';

export type CompressedChannelImage = {
    dataBase64: string;
    mime: ChannelImageMime;
    width: number;
    height: number;
    bytes: number;
};

export class ChannelImageCompressError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'ChannelImageCompressError';
    }
}

type DecodedImage = {
    width: number;
    height: number;
    source: CanvasImageSource;
    release: () => void;
};

function loadImageElement(url: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('image decode failed'));
        image.src = url;
    });
}

async function decodeImage(blob: Blob): Promise<DecodedImage> {
    if (typeof createImageBitmap === 'function') {
        const bitmap = await createImageBitmap(blob);
        if (bitmap.width > 0 && bitmap.height > 0) {
            return {
                width: bitmap.width,
                height: bitmap.height,
                source: bitmap,
                release: () => {
                    try {
                        bitmap.close();
                    } catch {
                        // 忽略
                    }
                }
            };
        }
        try {
            bitmap.close();
        } catch {
            // 忽略
        }
    }
    if (
        typeof Image === 'undefined' ||
        typeof URL === 'undefined' ||
        typeof URL.createObjectURL !== 'function'
    ) {
        throw new ChannelImageCompressError('image decoding is not available');
    }
    const url = URL.createObjectURL(blob);
    try {
        const image = await loadImageElement(url);
        const width = image.naturalWidth || image.width;
        const height = image.naturalHeight || image.height;
        if (width <= 0 || height <= 0) {
            throw new ChannelImageCompressError('image has no pixels');
        }
        return {
            width,
            height,
            source: image,
            release: () => URL.revokeObjectURL(url)
        };
    } catch (error) {
        URL.revokeObjectURL(url);
        throw error;
    }
}

function canvasToBlob(
    canvas: HTMLCanvasElement,
    type: ChannelImageMime,
    quality: number
): Promise<Blob> {
    return new Promise((resolve, reject) => {
        try {
            canvas.toBlob(
                (blob) => {
                    if (blob) {
                        resolve(blob);
                    } else {
                        reject(
                            new ChannelImageCompressError(
                                'canvas encoding failed'
                            )
                        );
                    }
                },
                type,
                quality
            );
        } catch (error) {
            reject(error);
        }
    });
}

/** 用离屏画布编码；WebView 支持 `OffscreenCanvas` 时优先用它。 */
async function encodeCanvas(
    image: DecodedImage,
    width: number,
    height: number,
    type: ChannelImageMime,
    quality: number
): Promise<Blob> {
    if (typeof OffscreenCanvas !== 'undefined') {
        const canvas = new OffscreenCanvas(width, height);
        const context = canvas.getContext('2d');
        if (!context) {
            throw new ChannelImageCompressError('canvas 2d is not available');
        }
        context.drawImage(image.source, 0, 0, width, height);
        return canvas.convertToBlob({ type, quality });
    }
    if (typeof document === 'undefined') {
        throw new ChannelImageCompressError('canvas is not available');
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) {
        throw new ChannelImageCompressError('canvas 2d is not available');
    }
    context.drawImage(image.source, 0, 0, width, height);
    return canvasToBlob(canvas, type, quality);
}

async function encodeWithFallback(
    image: DecodedImage,
    width: number,
    height: number,
    quality: number
): Promise<{ blob: Blob; mime: ChannelImageMime }> {
    const first = await encodeCanvas(
        image,
        width,
        height,
        'image/webp',
        quality
    );
    if (first.type === 'image/webp' && first.size > 0) {
        return { blob: first, mime: 'image/webp' };
    }
    const second = await encodeCanvas(
        image,
        width,
        height,
        'image/jpeg',
        quality
    );
    if (second.type === 'image/jpeg' && second.size > 0) {
        return { blob: second, mime: 'image/jpeg' };
    }
    throw new ChannelImageCompressError('unsupported image format');
}

function scaledDimensions(
    width: number,
    height: number,
    scale: number
): { width: number; height: number } {
    return {
        width: Math.max(1, Math.round(width * scale)),
        height: Math.max(1, Math.round(height * scale))
    };
}

/**
 * 把图片压缩到最长边 ≤ 1600 且 ≤ `maxBytes`（默认 300KB）；返回 base64 与最终尺寸。
 *
 * `maxBytes` 是给别的模块用的：群组频道的图片上限是 256KB，它传自己的预算，
 * 不影响频道自己的默认值。
 */
export async function compressChannelImage(
    file: Blob,
    options: { maxBytes?: number } = {}
): Promise<CompressedChannelImage> {
    if (!file || file.size <= 0) {
        throw new ChannelImageCompressError('empty image');
    }
    const maxBytes =
        Number.isFinite(options.maxBytes) && Number(options.maxBytes) > 0
            ? Math.floor(Number(options.maxBytes))
            : CHANNEL_IMAGE_MAX_BYTES;
    const image = await decodeImage(file);
    try {
        const maxEdge = Math.max(image.width, image.height);
        let scale =
            maxEdge > CHANNEL_IMAGE_MAX_EDGE_PX
                ? CHANNEL_IMAGE_MAX_EDGE_PX / maxEdge
                : 1;
        for (let attempt = 0; attempt < 18; attempt += 1) {
            const size = scaledDimensions(image.width, image.height, scale);
            const { blob, mime } = await encodeWithFallback(
                image,
                size.width,
                size.height,
                CHANNEL_IMAGE_QUALITY
            );
            if (blob.size <= maxBytes) {
                const buffer = await blob.arrayBuffer();
                return {
                    dataBase64: arrayBufferToBase64(buffer),
                    mime,
                    width: size.width,
                    height: size.height,
                    bytes: blob.size
                };
            }
            scale *= 0.8;
        }
        throw new ChannelImageCompressError('image is still too large');
    } finally {
        image.release();
    }
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
    const bytes = new Uint8Array(buffer);
    const chunkSize = 0x8000;
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        const chunk = bytes.subarray(offset, offset + chunkSize);
        binary += String.fromCharCode(...chunk);
    }
    return btoa(binary);
}

export function base64ToBytes(dataBase64: string): Uint8Array {
    const clean = String(dataBase64 ?? '').replace(/^data:[^;]+;base64,/, '');
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
}

export function channelImageDataUrl(mime: string, dataBase64: string): string {
    return `data:${mime || 'application/octet-stream'};base64,${dataBase64}`;
}

// ---------------------------------------------------------------------------
// 会话内的图片 URL 缓存
// ---------------------------------------------------------------------------

/** 会话内最多缓存的图片 URL 数；超出按 LRU 淘汰并立即 revoke。 */
export const CHANNEL_IMAGE_CACHE_LIMIT = 60;

type CacheEntry = {
    promise: Promise<string | null>;
    url: string | null;
    generation: number;
};

const urlCache = new Map<string, CacheEntry>();
const createdUrls = new Set<string>();
let cacheGeneration = 0;

export type ChannelImageLoader = () => Promise<{
    dataBase64: string;
    mime: string;
} | null>;

function revokeObjectUrl(url: string): void {
    createdUrls.delete(url);
    if (
        typeof URL !== 'undefined' &&
        typeof URL.revokeObjectURL === 'function'
    ) {
        try {
            URL.revokeObjectURL(url);
        } catch {
            // 忽略
        }
    }
}

function objectUrlFromImage(mime: string, dataBase64: string): string {
    if (
        typeof URL !== 'undefined' &&
        typeof URL.createObjectURL === 'function' &&
        typeof Blob !== 'undefined'
    ) {
        const bytes = base64ToBytes(dataBase64);
        const blob = new Blob([bytes as unknown as BlobPart], {
            type: mime || 'application/octet-stream'
        });
        const url = URL.createObjectURL(blob);
        createdUrls.add(url);
        return url;
    }
    return channelImageDataUrl(mime, dataBase64);
}

function evictEntry(key: string, entry: CacheEntry): void {
    urlCache.delete(key);
    if (entry.url) {
        const url = entry.url;
        entry.url = null;
        revokeObjectUrl(url);
    }
}

function enforceCacheLimit(): void {
    while (urlCache.size > CHANNEL_IMAGE_CACHE_LIMIT) {
        const oldest = urlCache.entries().next().value;
        if (!oldest) {
            break;
        }
        evictEntry(oldest[0], oldest[1]);
    }
}

/**
 * 取一张聊天图片的 object URL；同一个 `key` 在会话内复用同一个结果（含并发去重）。
 * 失败时返回 null，并且不缓存失败结果，下次可以重试。
 */
export function loadCachedChannelImage(
    key: string,
    loader: ChannelImageLoader
): Promise<string | null> {
    const cached = urlCache.get(key);
    if (cached) {
        // LRU：命中后挪到最新位置
        urlCache.delete(key);
        urlCache.set(key, cached);
        return cached.promise;
    }
    const generation = cacheGeneration;
    let entry: CacheEntry;
    const request = loader()
        .then((result) => {
            if (generation !== cacheGeneration) {
                return null;
            }
            if (!result || !result.dataBase64) {
                if (urlCache.get(key) === entry) {
                    urlCache.delete(key);
                }
                return null;
            }
            const url = objectUrlFromImage(result.mime, result.dataBase64);
            if (generation !== cacheGeneration) {
                revokeObjectUrl(url);
                return null;
            }
            if (urlCache.get(key) !== entry) {
                revokeObjectUrl(url);
                return null;
            }
            entry.url = url;
            return url;
        })
        .catch(() => {
            if (urlCache.get(key) === entry && generation === cacheGeneration) {
                urlCache.delete(key);
            }
            return null;
        });
    entry = { promise: request, url: null, generation };
    urlCache.set(key, entry);
    enforceCacheLimit();
    return request;
}

/** 清空并释放会话内缓存的所有图片 URL；在途旧请求的结果会被丢弃。 */
export function clearChannelImageCache(): void {
    cacheGeneration += 1;
    for (const entry of urlCache.values()) {
        if (entry.url) {
            const url = entry.url;
            entry.url = null;
            revokeObjectUrl(url);
        }
    }
    urlCache.clear();
    for (const url of Array.from(createdUrls)) {
        revokeObjectUrl(url);
    }
    createdUrls.clear();
}

/**
 * 只清掉键以 `prefix` 开头的那些条目（立刻 revoke 它们的 object URL）。
 *
 * 给共用这套缓存的别的模块用：群组频道的键带 `group:` 前缀，离开频道 / 切换账号时
 * 只清自己的，不会把临时频道正在显示的图片一起 revoke 掉。
 */
export function clearCachedChannelImagesByPrefix(prefix: string): void {
    if (!prefix) {
        return;
    }
    for (const [key, entry] of Array.from(urlCache.entries())) {
        if (key.startsWith(prefix)) {
            evictEntry(key, entry);
        }
    }
}
