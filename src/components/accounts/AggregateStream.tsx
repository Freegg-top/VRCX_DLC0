import { useEffect, useRef, useState } from 'react';

import { cn } from '@/lib/utils';
import { usePreferencesStore } from '@/state/preferencesStore';

import {
    AGGREGATE_STREAM_INTERVAL_MS,
    aggregateStreamCycleMs,
    aggregateStreamFrame,
    aggregateStreamGroups,
    aggregateStreamSweep
} from './aggregateStreamFrame';

/**
 * 轮询高光带位置的间隔（毫秒）。
 *
 * 换字时机由高光带的**动画时钟**决定（见下），这里只是「多久去看一眼」：
 * 50ms 远小于 120ms 的换字节拍，最坏情况下的滞后不到半个字符位，
 * 换字仍然落在高光带最亮的那一段里。
 */
const SWEEP_POLL_MS = 50;

/** 「减少动效」偏好或系统 prefers-reduced-motion 时，所有聚合动效静止。 */
export function useAggregateReducedMotion(): boolean {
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
    /** 高光带每前进一个字符位的时间（毫秒）；≤0 时只渲染首帧。 */
    intervalMs?: number;
    className?: string;
};

/**
 * 聚合身份的变动字符流：不展示真实 ID，用一串持续刷新的十六进制字符占位。
 *
 * - 一条高光带（`.aggregate-stream-shimmer`）从左到右**连续**扫过整串：
 *   用 `background-position` 做连续位移，循环首尾状态一致，没有跳帧；
 * - 字符只在带心压过自己的那一刻换字（`aggregateStreamFrame`），变化被高光
 *   盖住 —— 看不到「字突然变」，只看到一道光反复流过；
 * - 换字时机读的是高光带自己的动画时钟（Web Animations），
 *   所以字符与高光永远同相，不会随定时器漂移；
 * - `prefers-reduced-motion` 或「减少动效」偏好下不挂动画类，停在确定的首帧；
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
    const reducedMotion = useAggregateReducedMotion();
    const animated = !reducedMotion && intervalMs > 0;
    const nodeRef = useRef<HTMLSpanElement | null>(null);
    /** 无 Web Animations 时的替代时钟（毫秒）：只在没有动画时钟的环境里累加。 */
    const fallbackTimeRef = useRef(0);
    const [sweep, setSweep] = useState(0);

    useEffect(() => {
        if (!animated) {
            return undefined;
        }
        const node = nodeRef.current;
        const timer = window.setInterval(() => {
            if (
                typeof document !== 'undefined' &&
                document.visibilityState === 'hidden'
            ) {
                return;
            }
            // 读高光带自己的动画时钟：字符与高光因此永远同相。
            // 这个元素上只有高光带一条动画（没有 transition），[0] 就是它。
            const canReadAnimation = typeof node?.getAnimations === 'function';
            const animation = canReadAnimation ? node.getAnimations()[0] : null;
            if (canReadAnimation && !animation) {
                // 高光带没在跑（还没开始 / 元素不可见）：不换字，
                // 免得在没有高光遮着的时候露出硬切。
                return;
            }
            let next: number;
            if (animation && typeof animation.currentTime === 'number') {
                next = aggregateStreamSweep(animation.currentTime, intervalMs);
            } else {
                // 没有 Web Animations（jsdom / 老内核）：按同一个节拍推进。
                fallbackTimeRef.current += SWEEP_POLL_MS;
                next = aggregateStreamSweep(
                    fallbackTimeRef.current,
                    intervalMs
                );
            }
            // 只有真的换了字才动 state：高光带连续走，但字符帧是离散的。
            setSweep((current) => {
                const nextChars = aggregateStreamFrame(
                    seed,
                    next,
                    length
                ).chars.join('');
                const currentChars = aggregateStreamFrame(
                    seed,
                    current,
                    length
                ).chars.join('');
                return nextChars === currentChars ? current : next;
            });
        }, SWEEP_POLL_MS);
        return () => window.clearInterval(timer);
    }, [animated, intervalMs, length, seed]);

    const { chars } = aggregateStreamFrame(seed, sweep, length);
    const groups = aggregateStreamGroups(chars, groupSize || chars.length);

    return (
        <span
            ref={nodeRef}
            aria-hidden="true"
            data-aggregate-stream=""
            className={cn(
                // 颜色由组件自持（减少动效时是普通文字色，动效时是渐变高光），
                // 外层标题 span 因此可以与聚焦卡的标题 span 逐类名一致。
                'aggregate-stream text-content-primary inline-flex items-center align-baseline leading-none select-none',
                animated && 'aggregate-stream-shimmer',
                className
            )}
            style={
                animated
                    ? {
                          animationDuration: `${aggregateStreamCycleMs(length, intervalMs)}ms`
                      }
                    : undefined
            }
        >
            {groups.map((group, groupIndex) => (
                <span key={groupIndex} className="inline-flex items-center">
                    {group.map((char, charIndex) => (
                        <span
                            key={charIndex}
                            data-aggregate-stream-char=""
                            className="aggregate-stream-char inline-block w-[0.62em] text-center"
                        >
                            {char}
                        </span>
                    ))}
                    {groupIndex < groups.length - 1 ? (
                        <span className="mx-[0.12em]">-</span>
                    ) : null}
                </span>
            ))}
        </span>
    );
}
