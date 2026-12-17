// 弹幕画布层的共用工具：量文字、预渲染单条弹幕的位图、量视频画面在容器里的位置。
//
// 点播的时间轴画布（`DanmakuOverlay`）和直播的实时画布（`LiveDanmakuOverlay`）都用这一套，
// 所以两边的字号、描边和像素对齐方式完全一致。

import { useEffect, useRef, useState, type RefObject } from 'react';

export const DANMAKU_FONT_FAMILY =
    '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", "Hiragino Sans GB", sans-serif';
/** 描边宽度（px，按字号等比） */
const OUTLINE_RATIO = 0.1;
const MIN_OUTLINE = 2;
/** 位图缓存上限；超过后淘汰最久没用过的那张。 */
export const MAX_SPRITES = 400;
export const MAX_DEVICE_PIXEL_RATIO = 3;

let measureContext: CanvasRenderingContext2D | null | undefined;

function getMeasureContext(): CanvasRenderingContext2D | null {
    if (measureContext === undefined) {
        measureContext = null;
        try {
            measureContext = document.createElement('canvas').getContext('2d');
        } catch {
            // 没有画布环境（例如测试里的 jsdom）：按字数估宽。
        }
    }
    return measureContext;
}

export function measureDanmakuText(text: string, fontPx: number): number {
    const context = getMeasureContext();
    if (context) {
        context.font = `${fontPx}px ${DANMAKU_FONT_FAMILY}`;
        const width = context.measureText(text).width;
        if (Number.isFinite(width) && width > 0) {
            return width;
        }
    }
    return text.length * fontPx;
}

export function cssColor(color: number): string {
    return `#${color.toString(16).padStart(6, '0')}`;
}

/** 描边相关的三个尺寸：描边宽、位图四周留白、留白的设备像素值（画的时候要减回去）。 */
export function danmakuSpriteMetrics(
    fontPx: number,
    scale: number
): { outline: number; padding: number; devicePadding: number } {
    const outline = Math.max(MIN_OUTLINE, fontPx * OUTLINE_RATIO);
    const padding = Math.ceil(outline);
    return { outline, padding, devicePadding: Math.round(padding * scale) };
}

/**
 * 把一条弹幕预渲染成一张带描边的小位图，之后每帧只做 drawImage。
 * 画不出画布（没有 2D 上下文）时返回 null，调用方跳过这一条。
 */
export function createDanmakuSprite({
    text,
    color,
    width,
    lineHeight,
    fontPx,
    scale
}: {
    text: string;
    /** RGB 颜色（0xRRGGBB） */
    color: number;
    /** 文字宽度（px） */
    width: number;
    /** 轨道高度（px） */
    lineHeight: number;
    fontPx: number;
    /** 设备像素比 */
    scale: number;
}): HTMLCanvasElement | null {
    const { outline, padding } = danmakuSpriteMetrics(fontPx, scale);
    let sprite: HTMLCanvasElement;
    try {
        sprite = document.createElement('canvas');
    } catch {
        return null;
    }
    sprite.width = Math.max(
        1,
        Math.round((Math.ceil(width) + padding * 2) * scale)
    );
    sprite.height = Math.max(1, Math.round(lineHeight * scale));
    const context = sprite.getContext('2d');
    if (!context) {
        return null;
    }
    context.scale(scale, scale);
    context.font = `${fontPx}px ${DANMAKU_FONT_FAMILY}`;
    context.textBaseline = 'middle';
    context.lineJoin = 'round';
    context.lineWidth = outline;
    context.strokeStyle = 'rgba(0, 0, 0, 0.7)';
    context.fillStyle = cssColor(color);
    const x = padding;
    const y = lineHeight / 2 + fontPx * 0.04;
    context.strokeText(text, x, y);
    context.fillText(text, x, y);
    return sprite;
}

/** 视频画面在播放器容器里的位置（contain 适配之后）。 */
export type DanmakuContentBox = {
    width: number;
    height: number;
    left: number;
    top: number;
};

const EMPTY_BOX: DanmakuContentBox = { width: 0, height: 0, left: 0, top: 0 };

/**
 * 量出视频画面在容器里的位置（contain 适配），并跟随容器尺寸、视频宽高比、缩放变化。
 * 画布只盖住画面本身，两侧 / 上下黑边不算。
 */
export function useDanmakuContentBox(
    videoRef: RefObject<HTMLVideoElement | null>,
    src: string
): {
    hostRef: RefObject<HTMLDivElement | null>;
    box: DanmakuContentBox;
    pixelRatio: number;
} {
    const hostRef = useRef<HTMLDivElement>(null);
    const [box, setBox] = useState<DanmakuContentBox>(EMPTY_BOX);
    const [pixelRatio, setPixelRatio] = useState(() =>
        Math.min(MAX_DEVICE_PIXEL_RATIO, window.devicePixelRatio || 1)
    );

    useEffect(() => {
        const host = hostRef.current;
        const video = videoRef.current;
        if (!host) {
            return;
        }
        const update = () => {
            const rect = host.getBoundingClientRect();
            const ratio =
                video && video.videoWidth > 0 && video.videoHeight > 0
                    ? video.videoWidth / video.videoHeight
                    : 16 / 9;
            let width = rect.width;
            let height = rect.width / ratio;
            if (height > rect.height) {
                height = rect.height;
                width = rect.height * ratio;
            }
            const next: DanmakuContentBox = {
                width,
                height,
                left: (rect.width - width) / 2,
                top: (rect.height - height) / 2
            };
            setBox((previous) =>
                previous.width === next.width &&
                previous.height === next.height &&
                previous.left === next.left &&
                previous.top === next.top
                    ? previous
                    : next
            );
            setPixelRatio(
                Math.min(MAX_DEVICE_PIXEL_RATIO, window.devicePixelRatio || 1)
            );
        };
        update();
        const observer =
            typeof ResizeObserver === 'function'
                ? new ResizeObserver(update)
                : null;
        observer?.observe(host);
        video?.addEventListener('loadedmetadata', update);
        video?.addEventListener('resize', update);
        window.addEventListener('resize', update);
        return () => {
            observer?.disconnect();
            video?.removeEventListener('loadedmetadata', update);
            video?.removeEventListener('resize', update);
            window.removeEventListener('resize', update);
        };
    }, [src, videoRef]);

    return { hostRef, box, pixelRatio };
}

/** 画布的像素尺寸跟着画面区域与设备像素比走（尺寸没变就不动，免得清空内容）。 */
export function syncDanmakuCanvasSize(
    canvas: HTMLCanvasElement,
    box: DanmakuContentBox,
    pixelRatio: number
): void {
    const width = Math.max(1, Math.round(box.width * pixelRatio));
    const height = Math.max(1, Math.round(box.height * pixelRatio));
    if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
    }
}
