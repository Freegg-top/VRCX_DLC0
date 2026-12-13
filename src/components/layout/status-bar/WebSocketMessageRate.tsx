import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { useRuntimeStore } from '@/state/runtimeStore';

import { useRowFits } from './statusBarRowFit';
import {
    createMessageSamples,
    drawWebSocketSparkline,
    messagesPerMinute,
    pushMessageSample,
    WS_CANVAS_HEIGHT,
    WS_CANVAS_WIDTH,
    WS_MESSAGE_SAMPLE_INTERVAL_MS
} from './wsMessageRate';

/**
 * 底栏 WebSocket 段的 sparkline + 每分钟平均消息数（照旧版呈现）。
 *
 * 自带每秒采样定时器：只有自己每秒重渲染，不带动整条状态栏段。
 *
 * 宽度兜底：所在的行放不下时整组隐藏，只留「圆点 + WebSocket」字面文本，
 * 不把右边的段挤掉（见 `statusBarRowFit.ts`）。
 */
export function WebSocketMessageRate() {
    const { t } = useTranslation();
    const extrasRef = useRef<HTMLSpanElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const fits = useRowFits(extrasRef);
    const [samples, setSamples] = useState(createMessageSamples);

    useEffect(() => {
        let lastCount = useRuntimeStore.getState().realtimeMessageCount;
        const timer = window.setInterval(() => {
            const count = useRuntimeStore.getState().realtimeMessageCount;
            const delta = count - lastCount;
            lastCount = count;
            setSamples((history) => pushMessageSample(history, delta));
        }, WS_MESSAGE_SAMPLE_INTERVAL_MS);

        return () => {
            window.clearInterval(timer);
        };
    }, []);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (canvas) {
            drawWebSocketSparkline(canvas, samples);
        }
    }, [samples]);

    return (
        <span
            ref={extrasRef}
            className={cn(
                'inline-flex shrink-0 items-center gap-1.5',
                !fits && 'hidden'
            )}
        >
            <canvas
                ref={canvasRef}
                aria-hidden="true"
                className="shrink-0 rounded-sm"
                style={{ width: WS_CANVAS_WIDTH, height: WS_CANVAS_HEIGHT }}
            />
            <span className="text-foreground text-[10px]">
                {t('status_bar.ws_avg_per_minute', {
                    count: messagesPerMinute(samples)
                })}
            </span>
        </span>
    );
}
