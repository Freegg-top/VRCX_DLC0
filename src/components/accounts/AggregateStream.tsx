import { useEffect, useState } from 'react';

import { cn } from '@/lib/utils';
import { usePreferencesStore } from '@/state/preferencesStore';

import {
    AGGREGATE_STREAM_INTERVAL_MS,
    AGGREGATE_STREAM_PERIOD,
    aggregateStreamFrame,
    aggregateStreamGroups
} from './aggregateStreamFrame';

/** 「减少动效」偏好或系统 prefers-reduced-motion 时字符流静止。 */
export function useAggregateStreamReducedMotion(): boolean {
    const appReduced = usePreferencesStore(
        (state) => state.reducedMotionAndBlur
    );
    const [systemReduced, setSystemReduced] = useState(
        () =>
            typeof window !== 'undefined' &&
            window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ===
                true
    );

    useEffect(() => {
        const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
        if (!media) {
            return undefined;
        }
        const onChange = () => setSystemReduced(media.matches);
        media.addEventListener('change', onChange);
        return () => media.removeEventListener('change', onChange);
    }, []);

    return appReduced || systemReduced;
}

export type AggregateStreamProps = {
    /** 种子：同一 seed 的流在任意时刻都相同（不同账号 / 不同面板互不串味）。 */
    seed: string;
    /** 字符总数。 */
    length?: number;
    /** 分组长度；0 表示不分组。 */
    groupSize?: number;
    /** 换字间隔（毫秒）；≤0 时只渲染首帧。 */
    intervalMs?: number;
    className?: string;
};

/**
 * 聚合身份的变动字符流：不展示真实 ID，用一串持续刷新的十六进制字符占位。
 *
 * - 每 `intervalMs`（缺省 120ms）只换 1/4 的字符，且相邻位置错开 —— 一道
 *   斜向推进的扫描波，而不是整串重排；
 * - 被刷新的字符短暂提亮再回落（`.aggregate-stream-char`）；
 * - `prefers-reduced-motion` 或「减少动效」偏好下停表，停在确定的首帧；
 * - 页面不可见时不换字（省掉后台重绘）。
 *
 * 纯装饰：`aria-hidden`，可读信息由外层按钮的 aria-label 提供。
 */
export function AggregateStream({
    seed,
    length = 12,
    groupSize = 4,
    intervalMs = AGGREGATE_STREAM_INTERVAL_MS,
    className
}: AggregateStreamProps) {
    const reducedMotion = useAggregateStreamReducedMotion();
    const [tick, setTick] = useState(0);

    useEffect(() => {
        if (reducedMotion || intervalMs <= 0) {
            return undefined;
        }
        const timer = window.setInterval(() => {
            if (
                typeof document !== 'undefined' &&
                document.visibilityState === 'hidden'
            ) {
                return;
            }
            setTick((current) => current + 1);
        }, intervalMs);
        return () => window.clearInterval(timer);
    }, [intervalMs, reducedMotion]);

    const { chars, fresh } = aggregateStreamFrame(
        seed,
        tick,
        length,
        AGGREGATE_STREAM_PERIOD
    );
    const groups = aggregateStreamGroups(chars, groupSize || chars.length);

    return (
        <span
            aria-hidden="true"
            data-aggregate-stream=""
            data-aggregate-stream-tick={tick}
            className={cn(
                'inline-flex items-center align-baseline leading-none select-none',
                className
            )}
        >
            {groups.map((group, groupIndex) => (
                <span key={groupIndex} className="inline-flex items-center">
                    {group.map((char, charIndex) => {
                        const index = groupIndex * (groupSize || 1) + charIndex;
                        const highlighted = !reducedMotion && fresh[index];
                        return (
                            <span
                                key={charIndex}
                                data-aggregate-stream-char=""
                                className={cn(
                                    'aggregate-stream-char inline-block w-[0.62em] text-center',
                                    highlighted ? 'opacity-100' : 'opacity-55'
                                )}
                            >
                                {char}
                            </span>
                        );
                    })}
                    {groupIndex < groups.length - 1 ? (
                        <span className="mx-[0.12em] opacity-30">-</span>
                    ) : null}
                </span>
            ))}
        </span>
    );
}
