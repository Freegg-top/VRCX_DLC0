// @vitest-environment jsdom

import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { usePreferencesStore } from '@/state/preferencesStore';

import { AggregateStream } from './AggregateStream';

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
        const { container } = render(<AggregateStream seed="agg-test" />);
        const stream = container.querySelector('[data-aggregate-stream]');

        expect(stream).not.toBeNull();
        // 纯装饰：可读信息由外层按钮的 aria-label 提供。
        expect(stream?.getAttribute('aria-hidden')).toBe('true');
        expect(stream?.textContent).toMatch(
            /^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/
        );
        expect(
            container.querySelectorAll('[data-aggregate-stream-char]')
        ).toHaveLength(12);
    });

    it('advances one wave per interval instead of reshuffling everything', () => {
        const { container } = render(
            <AggregateStream seed="agg-test" intervalMs={120} />
        );
        const read = () =>
            Array.from(
                container.querySelectorAll('[data-aggregate-stream-char]')
            ).map((node) => node.textContent);

        const first = read();
        act(() => {
            vi.advanceTimersByTime(120);
        });
        const second = read();

        const changed = second.filter((char, index) => char !== first[index]);
        expect(changed.length).toBeGreaterThan(0);
        // 每次只换 1/4：可读性不崩。
        expect(changed.length).toBeLessThanOrEqual(3);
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
            <AggregateStream seed="agg-test" intervalMs={120} />
        );
        const before = container.textContent;

        vi.advanceTimersByTime(1000);

        expect(container.textContent).toBe(before);
        // 冻结时没有「刚刷新」的提亮字符。
        expect(
            container.querySelectorAll('[data-aggregate-stream-char]')
        ).toHaveLength(12);
        expect(container.innerHTML).not.toContain('opacity-100');
    });

    it('does not run a timer when the interval is disabled', () => {
        const { container } = render(
            <AggregateStream seed="agg-test" intervalMs={0} />
        );
        const before = container.textContent;

        vi.advanceTimersByTime(1000);

        expect(container.textContent).toBe(before);
    });

    it('supports custom lengths and grouping', () => {
        const { container } = render(
            <AggregateStream seed="agg-test" length={8} groupSize={4} />
        );

        expect(
            container.querySelectorAll('[data-aggregate-stream-char]')
        ).toHaveLength(8);
        expect(container.textContent).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}$/);
        expect(screen.queryByRole('img')).toBeNull();
    });
});
