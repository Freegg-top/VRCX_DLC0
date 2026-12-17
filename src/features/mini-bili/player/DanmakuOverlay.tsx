// 弹幕画布层：把引擎算出的结果画到 <canvas> 上。
//
// - 画布只盖住视频画面本身（两侧 / 上下黑边不算），位置由容器尺寸和视频宽高比算出；
// - 每条弹幕第一次出现时预渲染成一张带描边的小位图，之后每帧只做 drawImage；
// - 播放时才跑 requestAnimationFrame；暂停、拖动、改设置时各重画一帧；页面隐藏时停掉；
// - 每帧不分配内存：可见下标写进一块复用的 Int32Array，位图按弹幕下标缓存。
//
// 直播用的实时画布是 `LiveDanmakuOverlay`：时间来自直播时钟，弹幕来一条排一条。

import {
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    type RefObject
} from 'react';

import {
    MAX_SPRITES,
    createDanmakuSprite,
    danmakuSpriteMetrics,
    measureDanmakuText,
    syncDanmakuCanvasSize,
    useDanmakuContentBox
} from './danmakuCanvas';
import {
    DANMAKU_MAX_VISIBLE,
    buildDanmakuPlan,
    collectVisibleDanmaku,
    danmakuOpacity,
    danmakuX,
    danmakuY,
    type DanmakuItem,
    type DanmakuPlan,
    type DanmakuSettings
} from './danmakuEngine';
import { DEFAULT_DANMAKU_SETTINGS } from './playerSettings';

type SpriteCache = {
    plan: DanmakuPlan;
    sprites: (HTMLCanvasElement | null)[];
    lastUsed: Int32Array;
    cached: number;
    tick: number;
};

function createSpriteCache(plan: DanmakuPlan): SpriteCache {
    return {
        plan,
        sprites: Array.from(
            { length: plan.count },
            (): HTMLCanvasElement | null => null
        ),
        lastUsed: new Int32Array(plan.count),
        cached: 0,
        tick: 0
    };
}

export type DanmakuOverlayProps = {
    videoRef: RefObject<HTMLVideoElement | null>;
    /** 视频地址：变化时视频元素会重建，尺寸要重新量 */
    src: string;
    items: readonly DanmakuItem[];
    settings: DanmakuSettings;
};

export function DanmakuOverlay({
    videoRef,
    src,
    items,
    settings
}: DanmakuOverlayProps) {
    const { hostRef, box, pixelRatio } = useDanmakuContentBox(videoRef, src);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const frameRef = useRef(new Int32Array(DANMAKU_MAX_VISIBLE));
    const spriteRef = useRef<SpriteCache | null>(null);

    const {
        enabled,
        opacity,
        fontSize,
        speed,
        area,
        density,
        blockScroll,
        blockTop,
        blockBottom,
        blockColor,
        keywords
    } = settings;

    // 只有影响排版的设置才参与重建计划；改透明度不该重排。
    const layout = useMemo(
        () => ({
            fontSize,
            speed,
            area,
            density,
            blockScroll,
            blockTop,
            blockBottom,
            blockColor,
            keywords
        }),
        [
            fontSize,
            speed,
            area,
            density,
            blockScroll,
            blockTop,
            blockBottom,
            blockColor,
            keywords
        ]
    );

    const plan = useMemo(() => {
        if (
            !enabled ||
            box.width <= 0 ||
            box.height <= 0 ||
            items.length === 0
        ) {
            return null;
        }
        return buildDanmakuPlan({
            items,
            settings: { ...DEFAULT_DANMAKU_SETTINGS, ...layout },
            viewportWidth: box.width,
            viewportHeight: box.height,
            measureText: measureDanmakuText
        });
    }, [enabled, items, layout, box.width, box.height]);

    useLayoutEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) {
            return;
        }
        syncDanmakuCanvasSize(canvas, box, pixelRatio);
    }, [box, pixelRatio]);

    useEffect(() => {
        const canvas = canvasRef.current;
        const video = videoRef.current;
        const context = canvas?.getContext('2d') ?? null;
        if (!canvas || !context) {
            return;
        }
        if (!plan || !enabled || !video) {
            context.clearRect(0, 0, canvas.width, canvas.height);
            spriteRef.current = null;
            return;
        }

        const frame = frameRef.current;
        const scale = pixelRatio;
        const alpha = danmakuOpacity(opacity);
        const { devicePadding } = danmakuSpriteMetrics(plan.fontPx, scale);
        let cache = spriteRef.current;
        if (!cache || cache.plan !== plan) {
            cache = createSpriteCache(plan);
            spriteRef.current = cache;
        }
        const spriteCache = cache;

        const evictLeastRecentlyUsed = () => {
            let victim = -1;
            let oldest = Number.POSITIVE_INFINITY;
            for (let index = 0; index < spriteCache.sprites.length; index++) {
                if (
                    spriteCache.sprites[index] !== null &&
                    spriteCache.lastUsed[index] < oldest
                ) {
                    oldest = spriteCache.lastUsed[index];
                    victim = index;
                }
            }
            if (victim >= 0) {
                spriteCache.sprites[victim] = null;
                spriteCache.cached--;
            }
        };

        const getSprite = (index: number): HTMLCanvasElement | null => {
            spriteCache.lastUsed[index] = spriteCache.tick;
            const cached = spriteCache.sprites[index];
            if (cached) {
                return cached;
            }
            const sprite = createDanmakuSprite({
                text: plan.texts[index],
                color: plan.colors[index],
                width: plan.widths[index],
                lineHeight: plan.lineHeight,
                fontPx: plan.fontPx,
                scale
            });
            if (!sprite) {
                return null;
            }
            if (spriteCache.cached >= MAX_SPRITES) {
                evictLeastRecentlyUsed();
            }
            spriteCache.sprites[index] = sprite;
            spriteCache.cached++;
            return sprite;
        };

        const paint = () => {
            spriteCache.tick++;
            context.clearRect(0, 0, canvas.width, canvas.height);
            const time = video.currentTime;
            const count = collectVisibleDanmaku(plan, time, frame);
            if (count === 0) {
                return;
            }
            context.globalAlpha = alpha;
            for (let position = 0; position < count; position++) {
                const index = frame[position];
                const sprite = getSprite(index);
                if (sprite) {
                    // 对齐到设备像素，文字边缘才不会糊。
                    context.drawImage(
                        sprite,
                        Math.round(danmakuX(plan, index, time) * scale) -
                            devicePadding,
                        Math.round(danmakuY(plan, index) * scale)
                    );
                }
            }
            context.globalAlpha = 1;
        };

        let request = 0;
        const stop = () => {
            if (request !== 0) {
                cancelAnimationFrame(request);
                request = 0;
            }
        };
        const loop = () => {
            request = 0;
            paint();
            if (!video.paused && !video.ended && !document.hidden) {
                request = requestAnimationFrame(loop);
            }
        };
        const start = () => {
            if (
                request === 0 &&
                !video.paused &&
                !video.ended &&
                !document.hidden
            ) {
                request = requestAnimationFrame(loop);
            }
        };
        const paintOnce = () => {
            stop();
            paint();
        };
        const onVisibilityChange = () => {
            if (document.hidden) {
                stop();
            } else {
                start();
            }
        };

        video.addEventListener('play', start);
        video.addEventListener('playing', start);
        video.addEventListener('pause', paintOnce);
        video.addEventListener('seeked', paintOnce);
        document.addEventListener('visibilitychange', onVisibilityChange);
        paint();
        start();

        return () => {
            stop();
            video.removeEventListener('play', start);
            video.removeEventListener('playing', start);
            video.removeEventListener('pause', paintOnce);
            video.removeEventListener('seeked', paintOnce);
            document.removeEventListener(
                'visibilitychange',
                onVisibilityChange
            );
            context.clearRect(0, 0, canvas.width, canvas.height);
        };
    }, [enabled, opacity, pixelRatio, plan, src, videoRef]);

    return (
        <div
            ref={hostRef}
            className="pointer-events-none absolute inset-0 z-10 overflow-hidden"
            aria-hidden="true"
            data-testid="bili-danmaku-overlay"
        >
            <canvas
                ref={canvasRef}
                className="absolute"
                style={{
                    left: box.left,
                    top: box.top,
                    width: box.width,
                    height: box.height
                }}
            />
        </div>
    );
}
