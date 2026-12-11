// @vitest-environment jsdom

import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { usePreferencesStore } from '@/state/preferencesStore';

import { AggregateStream } from './AggregateStream';
import {
    AGGREGATE_STREAM_INTERVAL_MS,
    aggregateStreamFrame,
    aggregateStreamSeedFromIds
} from './aggregateStreamFrame';

const SEED = 'agg-test';
const LENGTH = 12;

/** 读出当前渲染的字符（按位置）。 */
function readChars(container: HTMLElement): string[] {
    return Array.from(
        container.querySelectorAll('[data-aggregate-stream-char]')
    ).map((node) => node.textContent ?? '');
}

/** 装一个假的动画时钟：模拟高光带（CSS 动画）的 currentTime。 */
function installAnimationClock() {
    const clock = { currentTime: 0 };
    const original = Object.getOwnPropertyDescriptor(
        Element.prototype,
        'getAnimations'
    );
    Object.defineProperty(Element.prototype, 'getAnimations', {
        configurable: true,
        writable: true,
        value: () => [{ currentTime: clock.currentTime }]
    });
    return {
        clock,
        restore() {
            if (original) {
                Object.defineProperty(
                    Element.prototype,
                    'getAnimations',
                    original
                );
            } else {
                delete (Element.prototype as { getAnimations?: unknown })
                    .getAnimations;
            }
        }
    };
}

describe('AggregateStream', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        usePreferencesStore.setState({ reducedMotionAndBlur: false });
    });

    afterEach(() => {
        cleanup();
        vi.useRealTimers();
        usePreferencesStore.setState({ reducedMotionAndBlur: false });
    });

    it('renders a decorative stream of masked characters', () => {
        const { container } = render(<AggregateStream seed={SEED} />);
        const stream = container.querySelector('[data-aggregate-stream]');

        expect(stream).not.toBeNull();
        // 纯装饰：可读信息由外层按钮的 aria-label 提供。
        expect(stream?.getAttribute('aria-hidden')).toBe('true');
        expect(stream?.textContent).toMatch(
            /^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/
        );
        expect(
            container.querySelectorAll('[data-aggregate-stream-char]')
        ).toHaveLength(LENGTH);
        // 动效开启时挂高光带类，并写上与字符数匹配的循环时长。
        expect(stream?.className).toContain('aggregate-stream-shimmer');
        expect(stream?.getAttribute('style')).toContain('animation-duration');
    });

    it('advances one character per step instead of reshuffling everything', () => {
        const { container } = render(
            <AggregateStream seed={SEED} intervalMs={120} />
        );
        const first = readChars(container);
        act(() => {
            vi.advanceTimersByTime(AGGREGATE_STREAM_INTERVAL_MS);
        });
        const second = readChars(container);

        const changed = second
            .map((char, index) => (char === first[index] ? -1 : index))
            .filter((index) => index >= 0);
        // 每 120ms 最多换一个字符：换字被高光带盖住，而不是整串重排。
        expect(changed.length).toBeLessThanOrEqual(1);
    });

    it('walks the swap from left to right along with the band', () => {
        const { container } = render(
            <AggregateStream seed={SEED} intervalMs={120} />
        );
        let previous = readChars(container);
        const changedAt: number[] = [];
        for (let step = 0; step < LENGTH; step += 1) {
            act(() => {
                vi.advanceTimersByTime(AGGREGATE_STREAM_INTERVAL_MS);
            });
            const current = readChars(container);
            current.forEach((char, index) => {
                if (char !== previous[index]) {
                    changedAt.push(index);
                }
            });
            previous = current;
        }

        // 换字位置随高光带从左往右推进（撞车没换字的位置直接跳过）。
        expect(changedAt.length).toBeGreaterThan(0);
        for (let index = 1; index < changedAt.length; index += 1) {
            expect(changedAt[index]).toBeGreaterThan(changedAt[index - 1]);
        }
    });

    it('derives the characters from the band animation clock', () => {
        const animation = installAnimationClock();
        try {
            const { container } = render(
                <AggregateStream seed={SEED} intervalMs={120} />
            );
            // 高光带走到 3.5 个字符位：第 0..3 个字符已经换代。
            animation.clock.currentTime = 120 * 3.5;
            act(() => {
                vi.advanceTimersByTime(60);
            });

            expect(readChars(container).join('')).toBe(
                aggregateStreamFrame(SEED, 3.5, LENGTH).chars.join('')
            );
        } finally {
            animation.restore();
        }
    });

    it('holds the frame while the band animation is not running', () => {
        const original = Object.getOwnPropertyDescriptor(
            Element.prototype,
            'getAnimations'
        );
        Object.defineProperty(Element.prototype, 'getAnimations', {
            configurable: true,
            writable: true,
            value: () => []
        });
        try {
            const { container } = render(
                <AggregateStream seed={SEED} intervalMs={120} />
            );
            const before = container.textContent;
            act(() => {
                vi.advanceTimersByTime(2000);
            });

            // 没有高光遮着的时候不换字：不会露出「字突然变」。
            expect(container.textContent).toBe(before);
        } finally {
            if (original) {
                Object.defineProperty(
                    Element.prototype,
                    'getAnimations',
                    original
                );
            } else {
                delete (Element.prototype as { getAnimations?: unknown })
                    .getAnimations;
            }
        }
    });

    it('keeps the first frame stable for the same seed', () => {
        const first = render(<AggregateStream seed="agg-same" />);
        const firstText = first.container.textContent;
        cleanup();
        const second = render(<AggregateStream seed="agg-same" />);

        expect(second.container.textContent).toBe(firstText);
    });

    it('freezes under the reduced-motion preference', () => {
        usePreferencesStore.setState({ reducedMotionAndBlur: true });
        const { container } = render(
            <AggregateStream seed={SEED} intervalMs={120} />
        );
        const before = container.textContent;

        vi.advanceTimersByTime(1000);

        expect(container.textContent).toBe(before);
        // 减少动效：不挂高光带类，文字回到普通颜色。
        expect(container.innerHTML).not.toContain('aggregate-stream-shimmer');
        expect(
            container.querySelectorAll('[data-aggregate-stream-char]')
        ).toHaveLength(LENGTH);
    });

    it('does not run a timer when the interval is disabled', () => {
        const { container } = render(
            <AggregateStream seed={SEED} intervalMs={0} />
        );
        const before = container.textContent;

        vi.advanceTimersByTime(1000);

        expect(container.textContent).toBe(before);
        expect(container.innerHTML).not.toContain('aggregate-stream-shimmer');
    });

    it('supports custom lengths and grouping', () => {
        const { container } = render(
            <AggregateStream seed={SEED} length={8} groupSize={4} />
        );

        expect(
            container.querySelectorAll('[data-aggregate-stream-char]')
        ).toHaveLength(8);
        expect(container.textContent).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}$/);
        expect(screen.queryByRole('img')).toBeNull();
    });

    it('never puts a real account id in the DOM', () => {
        const seed = aggregateStreamSeedFromIds([
            'usr_secret_a',
            'usr_secret_b'
        ]);
        const { container } = render(<AggregateStream seed={seed} />);

        expect(container.innerHTML).not.toContain('usr_secret_a');
        expect(container.innerHTML).not.toContain('usr_secret_b');
        expect(container.textContent).toMatch(/^[0-9A-F-]+$/);
    });
});
