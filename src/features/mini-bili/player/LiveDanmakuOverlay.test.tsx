// @vitest-environment jsdom

import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DANMAKU_MAX_VISIBLE, type DanmakuSettings } from './danmakuEngine';
import type { LiveDanmakuItem } from './liveDanmaku';
import { LiveDanmakuOverlay } from './LiveDanmakuOverlay';
import { DEFAULT_DANMAKU_SETTINGS } from './playerSettings';

const canvasMocks = {
    clearRect: vi.fn(),
    drawImage: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn((text: string) => ({ width: text.length * 10 })),
    scale: vi.fn(),
    strokeText: vi.fn()
};

/** 每张位图画的是哪句话（按画布元素记）。 */
const textOf = new WeakMap<HTMLCanvasElement, string>();

function createFakeContext(
    canvas: HTMLCanvasElement
): CanvasRenderingContext2D {
    return {
        clearRect: canvasMocks.clearRect,
        drawImage: canvasMocks.drawImage,
        measureText: canvasMocks.measureText,
        scale: canvasMocks.scale,
        strokeText: canvasMocks.strokeText,
        fillText: (text: string) => {
            textOf.set(canvas, text);
            canvasMocks.fillText(text);
        },
        fillStyle: '',
        font: '',
        globalAlpha: 1,
        lineJoin: 'round',
        lineWidth: 1,
        strokeStyle: '',
        textBaseline: 'middle'
    } as unknown as CanvasRenderingContext2D;
}

/** 直播时钟：测试里手动拨。 */
let now = 0;
const clock = { now: () => now };

const videoRef = { current: null as HTMLVideoElement | null };

/** 播放器容器的尺寸（jsdom 量不出布局，测试里给一个）。 */
let viewport = { width: 640, height: 360 };

/** 手动驱动的 requestAnimationFrame。 */
let pending = new Map<number, FrameRequestCallback>();
let nextFrameId = 1;

function stepFrame() {
    const callbacks = [...pending.values()];
    pending = new Map();
    for (const callback of callbacks) {
        callback(0);
    }
}

function liveItem(id: number, time: number, text: string): LiveDanmakuItem {
    return { id, time, mode: 1, size: 25, color: 0xffffff, text };
}

function overlay(
    items: readonly LiveDanmakuItem[],
    overrides: Partial<DanmakuSettings> = {},
    delay?: () => number
): React.ReactElement {
    return (
        <LiveDanmakuOverlay
            videoRef={videoRef}
            src="https://example.test/live.m3u8"
            items={items}
            settings={{ ...DEFAULT_DANMAKU_SETTINGS, ...overrides }}
            clock={clock}
            delay={delay}
        />
    );
}

type Drawn = { text: string; x: number; y: number };

/** 到目前为止画了哪些弹幕、画在哪（按调用顺序）。 */
function drawn(): Drawn[] {
    return canvasMocks.drawImage.mock.calls.map(([sprite, x, y]) => ({
        text: textOf.get(sprite as HTMLCanvasElement) ?? '',
        x: x as number,
        y: y as number
    }));
}

function spriteOf(text: string): HTMLCanvasElement | undefined {
    return canvasMocks.drawImage.mock.calls
        .map(([sprite]) => sprite as HTMLCanvasElement)
        .find((sprite) => textOf.get(sprite) === text);
}

beforeEach(() => {
    now = 0;
    pending = new Map();
    nextFrameId = 1;
    // 视频元素始终是暂停的：实时弹幕不靠它驱动。
    videoRef.current = document.createElement('video');
    for (const mock of Object.values(canvasMocks)) {
        mock.mockClear();
    }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
        function getContext(this: HTMLCanvasElement) {
            return createFakeContext(this);
        }
    );
    viewport = { width: 640, height: 360 };
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
        () =>
            ({
                width: viewport.width,
                height: viewport.height,
                left: 0,
                top: 0,
                right: viewport.width,
                bottom: viewport.height
            }) as DOMRect
    );
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
        const id = nextFrameId++;
        pending.set(id, callback);
        return id;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
        pending.delete(id);
    });
});

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

describe('LiveDanmakuOverlay', () => {
    it('rasterizes only the arriving comment and leaves the ones on screen where they are', () => {
        now = 1;
        const first = liveItem(1, 0, '第一条');
        const view = render(overlay([first]));

        const firstFrame = drawn();
        expect(firstFrame.map((entry) => entry.text)).toEqual(['第一条']);
        const sprite = spriteOf('第一条');
        expect(canvasMocks.fillText).toHaveBeenCalledTimes(1);

        // 第二条到达：第一条不重排、位图不重画，只多栅格化新来的那一张。
        canvasMocks.drawImage.mockClear();
        const second = liveItem(2, 1, '第二条');
        view.rerender(overlay([first, second]));

        expect(canvasMocks.fillText).toHaveBeenCalledTimes(2);
        const afterArrival = drawn();
        expect(afterArrival.map((entry) => entry.text).sort()).toEqual([
            '第一条',
            '第二条'
        ]);
        expect(afterArrival.find((entry) => entry.text === '第一条')).toEqual(
            firstFrame[0]
        );
        expect(spriteOf('第一条')).toBe(sprite);

        // 之后的每一帧同样只是 drawImage，第一条的位置不动。
        canvasMocks.drawImage.mockClear();
        stepFrame();
        stepFrame();
        expect(canvasMocks.fillText).toHaveBeenCalledTimes(2);
        const frames = drawn();
        expect(frames).toHaveLength(4);
        for (const entry of frames.filter((item) => item.text === '第一条')) {
            expect(entry).toEqual(firstFrame[0]);
        }
        expect(spriteOf('第一条')).toBe(sprite);
    });

    it('keeps scrolling while the video is paused or buffering', () => {
        now = 0;
        render(overlay([liveItem(1, 0, '滚动')]));
        const start = drawn()[0].x;

        now = 2;
        canvasMocks.drawImage.mockClear();
        stepFrame();
        expect(drawn().at(-1)?.x).toBeLessThan(start);
        // 视频没有播放过，动画照常在跑。
        expect(videoRef.current?.paused).toBe(true);
        expect(pending.size).toBe(1);
    });

    it('stops drawing when danmaku are switched off and catches up when switched back on', () => {
        now = 1;
        const first = liveItem(1, 0, '第一条');
        const view = render(overlay([first], { enabled: false }));
        expect(canvasMocks.drawImage).not.toHaveBeenCalled();
        expect(canvasMocks.clearRect).toHaveBeenCalled();

        // 关着的时候新弹幕照样进缓冲区，只是不画。
        const second = liveItem(2, 1, '第二条');
        view.rerender(overlay([first, second], { enabled: false }));
        expect(canvasMocks.drawImage).not.toHaveBeenCalled();
        expect(pending.size).toBe(0);

        view.rerender(overlay([first, second]));
        expect(
            drawn()
                .map((entry) => entry.text)
                .sort()
        ).toEqual(['第一条', '第二条']);
    });

    it('stops drawing a comment once it has left the screen', () => {
        now = 0;
        render(overlay([liveItem(1, 0, '走完了')]));
        expect(drawn()).toHaveLength(1);

        now = 100;
        canvasMocks.drawImage.mockClear();
        stepFrame();
        expect(drawn()).toEqual([]);
        stepFrame();
        expect(drawn()).toEqual([]);
    });

    it('never draws more than the per-frame limit, newest first', () => {
        // 1280×720、全屏显示、每秒 30 条：同屏能有两百多条。
        viewport = { width: 1280, height: 720 };
        const items = Array.from({ length: 300 }, (_, index) =>
            liveItem(index + 1, index / 30, `弹幕${index}`)
        );
        now = 10;
        render(overlay(items, { area: 'full' }));

        // 同屏超过上限：画最新到达的那批，最旧的那批不画。
        const texts = drawn().map((entry) => entry.text);
        expect(texts).toHaveLength(DANMAKU_MAX_VISIBLE);
        expect(texts[0]).toBe('弹幕299');
        const oldest = Number(texts.at(-1)?.slice(2));
        expect(oldest).toBeLessThan(299);
        expect(oldest).toBeGreaterThan(0);
    });

    it('holds new comments by the picture delay without moving ones already queued', () => {
        // 画面比实时慢 5 秒：到达的弹幕要等 5 秒才出现。
        const hold = { value: 5 };
        const delay = () => hold.value;
        const first = liveItem(1, 0, '第一条');
        const view = render(overlay([first], {}, delay));
        expect(drawn()).toEqual([]);

        now = 4.9;
        stepFrame();
        expect(drawn()).toEqual([]);

        now = 5.1;
        stepFrame();
        expect(drawn().map((entry) => entry.text)).toEqual(['第一条']);

        // 落后量变了（例如点了「回到直播」）：已经在窗口里的第一条不动，新到的按新的落后量。
        hold.value = 0;
        const second = liveItem(2, 5.2, '第二条');
        view.rerender(overlay([first, second], {}, delay));
        expect(drawn().map((entry) => entry.text)).not.toContain('第二条');

        now = 5.3;
        stepFrame();
        expect(drawn().map((entry) => entry.text)).toContain('第二条');
    });
});
