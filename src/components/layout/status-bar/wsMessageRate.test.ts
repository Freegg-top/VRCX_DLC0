// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    createMessageSamples,
    drawWebSocketSparkline,
    messagesPerMinute,
    pushMessageSample,
    resolveCssColor,
    WS_CANVAS_HEIGHT,
    WS_CANVAS_WIDTH,
    WS_GRAPH_POINTS
} from './wsMessageRate';

type CanvasCall = [string, ...unknown[]];

function createCanvasStub() {
    const calls: CanvasCall[] = [];
    const ctx = {
        globalAlpha: 1,
        strokeStyle: '',
        lineWidth: 1,
        setTransform(...args: unknown[]) {
            calls.push(['setTransform', ...args]);
        },
        clearRect(...args: unknown[]) {
            calls.push(['clearRect', ...args]);
        },
        beginPath() {
            calls.push(['beginPath']);
        },
        moveTo(x: number, y: number) {
            calls.push(['moveTo', x, y]);
        },
        lineTo(x: number, y: number) {
            calls.push(['lineTo', x, y]);
        },
        stroke() {
            calls.push([
                'stroke',
                ctx.globalAlpha,
                ctx.strokeStyle,
                ctx.lineWidth
            ]);
        }
    };
    const canvas = document.createElement('canvas');
    vi.spyOn(canvas, 'getContext').mockReturnValue(
        ctx as unknown as CanvasRenderingContext2D
    );
    return { canvas, ctx, calls };
}

function pathPoints(calls: CanvasCall[]) {
    return calls
        .filter(([name]) => name === 'moveTo' || name === 'lineTo')
        .map(([, x, y]) => [x, y] as const);
}

const originalDevicePixelRatio = window.devicePixelRatio;

afterEach(() => {
    Object.defineProperty(window, 'devicePixelRatio', {
        configurable: true,
        value: originalDevicePixelRatio
    });
    vi.restoreAllMocks();
});

describe('message sampling', () => {
    it('starts with a flat 60-point window', () => {
        const samples = createMessageSamples();
        expect(samples).toHaveLength(WS_GRAPH_POINTS);
        expect(samples.every((sample) => sample === 0)).toBe(true);
    });

    it('drops the oldest sample and appends the delta without mutating', () => {
        const history = createMessageSamples();
        history[0] = 7;
        const next = pushMessageSample(history, 3);

        expect(next).toHaveLength(WS_GRAPH_POINTS);
        expect(next[0]).toBe(0);
        expect(next[WS_GRAPH_POINTS - 1]).toBe(3);
        expect(history[0]).toBe(7);
    });

    it('clamps negative deltas to zero', () => {
        expect(
            pushMessageSample(createMessageSamples(), -5)[WS_GRAPH_POINTS - 1]
        ).toBe(0);
        expect(
            pushMessageSample(createMessageSamples(), Number.NaN)[
                WS_GRAPH_POINTS - 1
            ]
        ).toBe(0);
    });

    it('sums the window as the per-minute average', () => {
        const samples = createMessageSamples();
        samples[WS_GRAPH_POINTS - 1] = 4;
        samples[WS_GRAPH_POINTS - 2] = 3;
        expect(messagesPerMinute(samples)).toBe(7);
        expect(messagesPerMinute(createMessageSamples())).toBe(0);
    });
});

describe('resolveCssColor', () => {
    it('falls back when the variable is not defined', () => {
        expect(resolveCssColor('--foreground', '#cfd3dc')).toBe('#cfd3dc');
    });
});

describe('drawWebSocketSparkline', () => {
    it('scales the backing store by the device pixel ratio', () => {
        Object.defineProperty(window, 'devicePixelRatio', {
            configurable: true,
            value: 2
        });
        const { canvas, calls } = createCanvasStub();

        drawWebSocketSparkline(canvas, createMessageSamples());

        expect(canvas.width).toBe(WS_CANVAS_WIDTH * 2);
        expect(canvas.height).toBe(WS_CANVAS_HEIGHT * 2);
        expect(canvas.style.width).toBe(`${WS_CANVAS_WIDTH}px`);
        expect(canvas.style.height).toBe(`${WS_CANVAS_HEIGHT}px`);
        expect(calls[0]).toEqual(['setTransform', 2, 0, 0, 2, 0, 0]);
    });

    it('draws a stroke-only polyline normalized to the window maximum', () => {
        const { canvas, calls } = createCanvasStub();
        const samples = createMessageSamples();
        samples[WS_GRAPH_POINTS - 2] = 5;
        samples[WS_GRAPH_POINTS - 1] = 5;

        drawWebSocketSparkline(canvas, samples);

        // 只画折线：没有 fill / 背景 / 网格。
        const callNames = calls.map(([name]) => name);
        expect(
            callNames.filter((name) => name === 'setTransform')
        ).toHaveLength(1);
        expect(callNames.filter((name) => name === 'clearRect')).toHaveLength(
            1
        );
        expect(callNames.filter((name) => name === 'beginPath')).toHaveLength(
            1
        );
        expect(callNames.filter((name) => name === 'stroke')).toHaveLength(1);
        expect(callNames.filter((name) => name === 'moveTo')).toHaveLength(1);
        expect(callNames.filter((name) => name === 'lineTo')).toHaveLength(
            WS_GRAPH_POINTS - 1
        );
        expect(calls[calls.length - 1]).toEqual(['stroke', 0.75, '#cfd3dc', 1]);

        const points = pathPoints(calls);
        const step = WS_CANVAS_WIDTH / (WS_GRAPH_POINTS - 1);
        expect(points).toHaveLength(WS_GRAPH_POINTS);
        expect(points[0]).toEqual([0, WS_CANVAS_HEIGHT]);
        expect(points[1][0]).toBeCloseTo(step, 6);
        // max = 5，峰值落在上留白 2px 处；零值贴底边。
        expect(points[WS_GRAPH_POINTS - 2][1]).toBe(2);
        expect(points[WS_GRAPH_POINTS - 1]).toEqual([WS_CANVAS_WIDTH, 2]);
        expect(points[WS_GRAPH_POINTS - 3][1]).toBe(WS_CANVAS_HEIGHT);
    });

    it('keeps a flat line at the bottom when every sample is zero', () => {
        const { canvas, calls } = createCanvasStub();

        drawWebSocketSparkline(canvas, createMessageSamples());

        const points = pathPoints(calls);
        expect(points.every(([, y]) => y === WS_CANVAS_HEIGHT)).toBe(true);
    });
});
