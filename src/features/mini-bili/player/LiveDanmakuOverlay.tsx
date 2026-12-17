// 直播弹幕的实时画布层。
//
// 和点播画布层（`DanmakuOverlay`）共用同一套量尺寸、画位图的工具，区别在时间来源与排布方式：
// - 时间来自直播时钟（不是 video.currentTime）：视频暂停、缓冲时弹幕照样滚动；
// - 弹幕到达时只往缓冲区里追加（`createLiveDanmakuBuffer`）：已经在画面上的弹幕不重排，
//   位图按弹幕 id 缓存，新弹幕只栅格化它自己那一张；
// - 只要页面可见就持续跑动画，与视频是否在播无关；
// - 每帧不分配内存：窗口里的弹幕倒着扫一遍（先画最新到达的），同屏最多画 `DANMAKU_MAX_VISIBLE` 条。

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
    danmakuOpacity,
    type DanmakuSettings
} from './danmakuEngine';
import {
    createLiveDanmakuBuffer,
    liveDanmakuX,
    liveDanmakuY,
    type LiveClock,
    type LiveDanmakuBuffer,
    type LiveDanmakuEntry,
    type LiveDanmakuItem
} from './liveDanmaku';
import { DEFAULT_DANMAKU_SETTINGS } from './playerSettings';

/** 多久清一次已经走出画面的弹幕（秒，直播时钟）。 */
const PRUNE_INTERVAL = 0.5;

type SpriteRecord = { canvas: HTMLCanvasElement; lastUsed: number };

type BufferState = {
    /** 排版参数 + 画面尺寸 + 像素比拼出来的指纹：变了才重排。 */
    signature: string;
    buffer: LiveDanmakuBuffer;
    /** 位图四周留白的设备像素值：画的时候要减回去。 */
    devicePadding: number;
};

export type LiveDanmakuOverlayProps = {
    videoRef: RefObject<HTMLVideoElement | null>;
    /** 视频地址：变化时视频元素会重建，尺寸要重新量 */
    src: string;
    items: readonly LiveDanmakuItem[];
    settings: DanmakuSettings;
    /** 直播时钟：读数与弹幕条目的 `time` 是同一套。 */
    clock: LiveClock;
    /**
     * 新弹幕显示前先等待的秒数：直播画面天然比实时慢几秒，按画面当前的
     * 落后量推迟弹幕，弹幕才和画面对得上。不给或返回 0 就到达即显示。
     */
    delay?: () => number;
};

export function LiveDanmakuOverlay({
    videoRef,
    src,
    items,
    settings,
    clock,
    delay
}: LiveDanmakuOverlayProps) {
    const { hostRef, box, pixelRatio } = useDanmakuContentBox(videoRef, src);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const bufferRef = useRef<BufferState | null>(null);
    const spritesRef = useRef(new Map<number, SpriteRecord>());
    const paintRef = useRef<(() => void) | null>(null);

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

    // 只有影响排版的设置才参与重排；改透明度不该重排。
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

    const signature = useMemo(
        () =>
            [
                box.width,
                box.height,
                pixelRatio,
                fontSize,
                speed,
                area,
                density,
                blockScroll,
                blockTop,
                blockBottom,
                blockColor,
                keywords.join('\n')
            ].join('|'),
        [
            box.width,
            box.height,
            pixelRatio,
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

    useLayoutEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) {
            return;
        }
        syncDanmakuCanvasSize(canvas, box, pixelRatio);
    }, [box, pixelRatio]);

    // 弹幕到达：只往缓冲区里追加。排版参数或画面尺寸变了才按新参数重排窗口里的弹幕。
    useEffect(() => {
        if (box.width <= 0 || box.height <= 0) {
            bufferRef.current = null;
            return;
        }
        const current = bufferRef.current;
        let state = current;
        if (!state || state.signature !== signature) {
            const buffer = createLiveDanmakuBuffer({
                settings: { ...DEFAULT_DANMAKU_SETTINGS, ...layout },
                viewportWidth: box.width,
                viewportHeight: box.height,
                measureText: measureDanmakuText,
                initial: current?.buffer.entries
            });
            state = {
                signature,
                buffer,
                devicePadding: danmakuSpriteMetrics(
                    buffer.metrics.fontPx,
                    pixelRatio
                ).devicePadding
            };
            bufferRef.current = state;
            // 字号 / 宽度可能变了：旧位图作废。
            spritesRef.current.clear();
        }
        // 按画面当前的落后量推迟新到的弹幕；已经在窗口里的保持原来的时间，
        // 所以落后量突然变化（例如点了「回到直播」）时不会一下子涌出一批。
        const hold = delay ? delay() : 0;
        state.buffer.append(
            hold > 0
                ? items.map((item) => ({ ...item, time: item.time + hold }))
                : items
        );
        for (const entry of state.buffer.prune(clock.now())) {
            spritesRef.current.delete(entry.id);
        }
        // 立刻画一帧：新弹幕到达就出现在画面上。
        paintRef.current?.();
    }, [
        box.height,
        box.width,
        clock,
        delay,
        items,
        layout,
        pixelRatio,
        signature
    ]);

    useEffect(() => {
        const canvas = canvasRef.current;
        const context = canvas?.getContext('2d') ?? null;
        if (!canvas || !context) {
            return;
        }

        const sprites = spritesRef.current;
        const scale = pixelRatio;
        const alpha = danmakuOpacity(opacity);
        let tick = 0;
        let lastPrune = Number.NEGATIVE_INFINITY;

        const getSprite = (
            entry: LiveDanmakuEntry,
            fontPx: number,
            lineHeight: number
        ): HTMLCanvasElement | null => {
            const cached = sprites.get(entry.id);
            if (cached) {
                cached.lastUsed = ++tick;
                return cached.canvas;
            }
            const sprite = createDanmakuSprite({
                text: entry.item.text,
                color: entry.item.color & 0xffffff,
                width: entry.width,
                lineHeight,
                fontPx,
                scale
            });
            if (!sprite) {
                return null;
            }
            if (sprites.size >= MAX_SPRITES) {
                let victim = -1;
                let oldest = Number.POSITIVE_INFINITY;
                for (const [id, record] of sprites) {
                    if (record.lastUsed < oldest) {
                        oldest = record.lastUsed;
                        victim = id;
                    }
                }
                if (victim >= 0) {
                    sprites.delete(victim);
                }
            }
            sprites.set(entry.id, { canvas: sprite, lastUsed: ++tick });
            return sprite;
        };

        const paint = () => {
            context.clearRect(0, 0, canvas.width, canvas.height);
            const state = bufferRef.current;
            if (!state || !enabled) {
                return;
            }
            const { buffer, devicePadding } = state;
            const now = clock.now();
            if (now - lastPrune >= PRUNE_INTERVAL) {
                lastPrune = now;
                for (const entry of buffer.prune(now)) {
                    sprites.delete(entry.id);
                }
            }
            const { entries, metrics, viewportWidth, viewportHeight } = buffer;
            context.globalAlpha = alpha;
            let drawn = 0;
            // 倒着扫：同屏超过上限时画最新到达的那批，最旧的那批本来也快走出画面了。
            for (
                let index = entries.length - 1;
                index >= 0 && drawn < DANMAKU_MAX_VISIBLE;
                index--
            ) {
                const entry = entries[index];
                const age = now - entry.item.time;
                if (age < 0 || age >= entry.duration) {
                    continue;
                }
                const sprite = getSprite(
                    entry,
                    metrics.fontPx,
                    metrics.lineHeight
                );
                if (!sprite) {
                    continue;
                }
                // 对齐到设备像素，文字边缘才不会糊。
                context.drawImage(
                    sprite,
                    Math.round(
                        liveDanmakuX(
                            entry,
                            viewportWidth,
                            metrics.velocity,
                            now
                        ) * scale
                    ) - devicePadding,
                    Math.round(
                        liveDanmakuY(
                            entry,
                            viewportHeight,
                            metrics.lineHeight
                        ) * scale
                    )
                );
                drawn++;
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
        // 实时模式：只要页面可见就一直跑，视频暂停、缓冲时弹幕照样滚动。
        const loop = () => {
            request = 0;
            paint();
            if (!document.hidden) {
                request = requestAnimationFrame(loop);
            }
        };
        const start = () => {
            if (request === 0 && !document.hidden) {
                request = requestAnimationFrame(loop);
            }
        };
        const onVisibilityChange = () => {
            if (document.hidden) {
                stop();
            } else {
                start();
            }
        };

        paintRef.current = paint;
        document.addEventListener('visibilitychange', onVisibilityChange);
        paint();
        if (enabled) {
            start();
        }

        return () => {
            stop();
            paintRef.current = null;
            document.removeEventListener(
                'visibilitychange',
                onVisibilityChange
            );
            context.clearRect(0, 0, canvas.width, canvas.height);
        };
    }, [clock, enabled, opacity, pixelRatio]);

    return (
        <div
            ref={hostRef}
            className="pointer-events-none absolute inset-0 z-10 overflow-hidden"
            aria-hidden="true"
            data-testid="bili-live-danmaku-overlay"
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
