/**
 * 底栏 WebSocket 段的消息速率采样与 sparkline 绘制（照旧版 StatusBar.vue）。
 *
 * 采样口径：每秒读一次「实时事件累计计数」算增量，推入 60 点滑窗；
 * sparkline 只画折线（无背景 / 网格 / 填充），「每分钟平均」是这 60 点之和。
 */

export const WS_GRAPH_POINTS = 60;
export const WS_CANVAS_WIDTH = 48;
export const WS_CANVAS_HEIGHT = 12;
export const WS_MESSAGE_SAMPLE_INTERVAL_MS = 1000;

/** 折线上下各留 2px，避免峰值贴边被裁。 */
const SPARKLINE_VERTICAL_PADDING = 2;

export function createMessageSamples(): number[] {
    return Array.from({ length: WS_GRAPH_POINTS }, () => 0);
}

/**
 * 推入一秒的增量：丢掉最旧采样，返回新数组（不可变，便于 React 判等）。
 * 计数只增不减，负增量只可能是计数器被外部重置，按 0 处理。
 */
export function pushMessageSample(
    history: readonly number[],
    delta: number
): number[] {
    const next = history.slice(1);
    next.push(Number.isFinite(delta) && delta > 0 ? delta : 0);
    return next;
}

/** 最近 60 秒的消息数，即旧版的「平均每分钟」。 */
export function messagesPerMinute(samples: readonly number[]): number {
    return Math.round(samples.reduce((total, sample) => total + sample, 0));
}

export function resolveCssColor(
    variableName: string,
    fallback: string
): string {
    const value = getComputedStyle(document.documentElement)
        .getPropertyValue(variableName)
        .trim();
    if (!value) {
        return fallback;
    }
    if (
        value.startsWith('#') ||
        value.startsWith('rgb') ||
        value.startsWith('hsl') ||
        value.startsWith('oklch')
    ) {
        return value;
    }
    return `hsl(${value})`;
}

export function drawWebSocketSparkline(
    canvas: HTMLCanvasElement,
    samples: readonly number[]
): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) {
        return;
    }

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(WS_CANVAS_WIDTH * dpr);
    canvas.height = Math.floor(WS_CANVAS_HEIGHT * dpr);
    canvas.style.width = `${WS_CANVAS_WIDTH}px`;
    canvas.style.height = `${WS_CANVAS_HEIGHT}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const w = WS_CANVAS_WIDTH;
    const h = WS_CANVAS_HEIGHT;
    const data = samples;

    const fg = resolveCssColor('--foreground', '#cfd3dc');
    ctx.clearRect(0, 0, w, h);

    const max = Math.max(...data, 1);
    const step = w / (data.length - 1);

    // 只画折线：不画背景、网格或填充区域。
    ctx.globalAlpha = 0.75;
    ctx.strokeStyle = fg;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < data.length; i++) {
        const x = i * step;
        const y = h - (data[i] / max) * (h - SPARKLINE_VERTICAL_PADDING);
        if (i === 0) {
            ctx.moveTo(x, y);
        } else {
            ctx.lineTo(x, y);
        }
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
}
