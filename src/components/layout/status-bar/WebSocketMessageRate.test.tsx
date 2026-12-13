// @vitest-environment jsdom

import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';

import { WebSocketMessageRate } from './WebSocketMessageRate';
import {
    WS_CANVAS_HEIGHT,
    WS_CANVAS_WIDTH,
    WS_GRAPH_POINTS
} from './wsMessageRate';

vi.mock('react-i18next', async (importOriginal) => {
    const actual = await importOriginal<typeof import('react-i18next')>();
    return {
        ...actual,
        useTranslation: () => ({
            t: (key: string, options?: { count?: number }) =>
                options?.count === undefined ? key : `${key} ${options.count}`,
            i18n: { language: 'en' },
            ready: true
        })
    };
});

type CanvasCall = [string, ...unknown[]];

function createContextStub(calls: CanvasCall[]) {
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
            calls.push(['stroke']);
        }
    };
    return ctx as unknown as CanvasRenderingContext2D;
}

function pathPoints(calls: CanvasCall[]) {
    return calls
        .filter(([name]) => name === 'moveTo' || name === 'lineTo')
        .map(([, x, y]) => [x, y] as const);
}

const resizeObservers: Array<{ callback: () => void }> = [];

class ResizeObserverMock {
    callback: () => void;

    constructor(callback: () => void) {
        this.callback = callback;
        resizeObservers.push(this);
    }

    observe() {}

    unobserve() {}

    disconnect() {}
}

beforeEach(() => {
    vi.useFakeTimers();
    resizeObservers.length = 0;
});

afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('WebSocketMessageRate', () => {
    it('samples the realtime message counter once per second', () => {
        const calls: CanvasCall[] = [];
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
            createContextStub(calls)
        );
        render(<WebSocketMessageRate />);

        // 挂载即画一条贴底平线，文案初始为 0。
        expect(pathPoints(calls)).toHaveLength(WS_GRAPH_POINTS);
        expect(pathPoints(calls)[0][1]).toBe(WS_CANVAS_HEIGHT);
        expect(
            screen.getByText('status_bar.ws_avg_per_minute 0')
        ).not.toBeNull();

        // 第一秒只是定基线：计数没动，增量为 0。
        calls.length = 0;
        act(() => {
            vi.advanceTimersByTime(1000);
        });
        expect(pathPoints(calls)).toHaveLength(WS_GRAPH_POINTS);

        act(() => {
            useRuntimeStore.getState().recordRealtimeMessage();
            useRuntimeStore.getState().recordRealtimeMessage();
            useRuntimeStore.getState().recordRealtimeMessage();
        });

        // 第二秒采到 3 条：最后一格是窗口最大值，峰值落在上留白 2px 处。
        calls.length = 0;
        act(() => {
            vi.advanceTimersByTime(1000);
        });
        const points = pathPoints(calls);
        expect(points[WS_GRAPH_POINTS - 1]).toEqual([WS_CANVAS_WIDTH, 2]);
        expect(points[WS_GRAPH_POINTS - 2][1]).toBe(WS_CANVAS_HEIGHT);
        expect(
            screen.getByText('status_bar.ws_avg_per_minute 3')
        ).not.toBeNull();

        // 之后没有新消息：窗口滑空，回到 0 与平线。
        act(() => {
            vi.advanceTimersByTime(WS_GRAPH_POINTS * 1000);
        });
        expect(
            screen.getByText('status_bar.ws_avg_per_minute 0')
        ).not.toBeNull();
    });

    it('stops sampling after unmount', () => {
        const calls: CanvasCall[] = [];
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
            createContextStub(calls)
        );
        const { unmount } = render(<WebSocketMessageRate />);

        calls.length = 0;
        unmount();
        act(() => {
            vi.advanceTimersByTime(5000);
        });

        expect(calls).toHaveLength(0);
    });

    it('hides the sparkline and average when the row cannot fit them', () => {
        vi.stubGlobal('ResizeObserver', ResizeObserverMock);
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
            createContextStub([])
        );
        render(
            <div data-testid="row">
                <div data-testid="segment">
                    <WebSocketMessageRate />
                </div>
                <div data-testid="sibling" />
            </div>
        );
        const row = screen.getByTestId('row');
        const segment = screen.getByTestId('segment');
        const extras = segment.firstElementChild as HTMLElement;

        // 段宽 = 核心（圆点 + WebSocket）+ 附加内容；隐藏后只剩核心。
        const CORE = 88;
        const EXTRAS = 130;
        // 同排可收缩的段（像「正在播放」）：空间不够时缩到 SIBLING_MIN。
        const SIBLING_NATURAL = 150;
        const SIBLING_MIN = 50;
        const hidden = () => extras.classList.contains('hidden');
        // 隐藏时判定会临时用内联 display 试放一次。
        const shown = () =>
            extras.style.display === 'inline-flex' ||
            (extras.style.display === '' && !hidden());
        let rowWidth = 0;
        const segmentWidth = () => CORE + (shown() ? EXTRAS : 0);
        const siblingWidth = () =>
            Math.min(
                SIBLING_NATURAL,
                Math.max(SIBLING_MIN, rowWidth - segmentWidth())
            );

        // 行宽固定；内容放不下时 scrollWidth 反映实际内容宽度。
        Object.defineProperty(row, 'clientWidth', {
            configurable: true,
            get: () => rowWidth
        });
        Object.defineProperty(row, 'scrollWidth', {
            configurable: true,
            get: () =>
                Math.round(Math.max(rowWidth, segmentWidth() + siblingWidth()))
        });
        extras.getClientRects = () =>
            ({ length: shown() ? 1 : 0 }) as unknown as DOMRectList;

        const resize = (width: number) => {
            rowWidth = width;
            act(() => {
                for (const observer of resizeObservers) {
                    observer.callback();
                }
            });
        };

        // 行放不下：隐藏，段缩回核心宽度；试放的内联样式要还原。
        resize(100);
        expect(hidden()).toBe(true);
        expect(segmentWidth()).toBe(CORE);
        expect(extras.style.display).toBe('');

        // 行变宽：重新显示。
        resize(400);
        expect(hidden()).toBe(false);

        // 同排可收缩的段会吸收差额：隐藏时它占自然宽度（88 + 150 = 238），
        // 试放后它缩到 52（218 + 52 = 270），放得下就显示。
        resize(270);
        expect(hidden()).toBe(false);

        // 可收缩的段缩到底也放不下（218 + 50 = 268 > 260）：保持隐藏。
        resize(260);
        expect(hidden()).toBe(true);

        // 临界：268 放得下，267 放不下。
        resize(268);
        expect(hidden()).toBe(false);
        resize(267);
        expect(hidden()).toBe(true);
        expect(extras.style.display).toBe('');
    });
});
