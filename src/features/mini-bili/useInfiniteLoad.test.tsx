// @vitest-environment jsdom

import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useInfiniteLoad, type InfiniteLoadOptions } from './useInfiniteLoad';

type ObserverCallback = (
    entries: IntersectionObserverEntry[],
    observer: IntersectionObserver
) => void;

class MockIntersectionObserver implements IntersectionObserver {
    static instances: MockIntersectionObserver[] = [];

    readonly root: Element | Document | null;
    readonly rootMargin: string;
    readonly thresholds: readonly number[] = [];
    readonly scrollMargin = '0px';
    disconnected = false;
    observed: Element[] = [];

    constructor(
        private readonly callback: ObserverCallback,
        options?: IntersectionObserverInit
    ) {
        this.root = options?.root ?? null;
        this.rootMargin = options?.rootMargin ?? '0px';
        MockIntersectionObserver.instances.push(this);
    }

    observe(node: Element) {
        this.observed.push(node);
    }

    unobserve(node: Element) {
        this.observed = this.observed.filter((item) => item !== node);
    }

    disconnect() {
        this.disconnected = true;
    }

    takeRecords(): IntersectionObserverEntry[] {
        return [];
    }

    /** 模拟「哨兵进入 / 离开可视范围」。 */
    trigger(isIntersecting: boolean) {
        this.callback(
            [{ isIntersecting } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver
        );
    }
}

function Probe(props: InfiniteLoadOptions) {
    const sentinelRef = useInfiniteLoad(props);
    return <div ref={sentinelRef} data-testid="sentinel" />;
}

function latestObserver(): MockIntersectionObserver {
    const observer = MockIntersectionObserver.instances.at(-1);
    if (!observer) {
        throw new Error('没有创建观察器');
    }
    return observer;
}

describe('useInfiniteLoad', () => {
    beforeEach(() => {
        MockIntersectionObserver.instances = [];
        vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    });

    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
    });

    it('以列表所在的滚动容器为观察根（否则哨兵在容器外时永远不会被判定为快到底）', () => {
        render(
            // jsdom 的 getComputedStyle 只认内联样式：把外层标成滚动容器
            <div style={{ overflowY: 'auto' }} data-testid="scroller">
                <Probe
                    hasMore
                    loading={false}
                    error={null}
                    itemCount={10}
                    onLoadMore={vi.fn()}
                />
            </div>
        );

        expect(latestObserver().root).toBe(screen.getByTestId('scroller'));
        expect(latestObserver().rootMargin).toBe('240px');
    });

    it('没有滚动祖先时以窗口为根', () => {
        render(
            <Probe
                hasMore
                loading={false}
                error={null}
                itemCount={10}
                onLoadMore={vi.fn()}
            />
        );

        expect(latestObserver().root).toBeNull();
    });

    it('滚到底部附近时拉一次下一页', () => {
        const onLoadMore = vi.fn();
        render(
            <Probe
                hasMore
                loading={false}
                error={null}
                itemCount={10}
                onLoadMore={onLoadMore}
            />
        );

        expect(latestObserver().observed).toHaveLength(1);

        act(() => {
            latestObserver().trigger(true);
        });

        expect(onLoadMore).toHaveBeenCalledTimes(1);
    });

    it('同一轮里不会连发两个请求', () => {
        const onLoadMore = vi.fn();
        const { rerender } = render(
            <Probe
                hasMore
                loading={false}
                error={null}
                itemCount={10}
                onLoadMore={onLoadMore}
            />
        );

        const observer = latestObserver();
        act(() => {
            observer.trigger(true);
            observer.trigger(true);
        });
        // 父组件重渲染但状态没变：还是只触发一次
        rerender(
            <Probe
                hasMore
                loading={false}
                error={null}
                itemCount={10}
                onLoadMore={onLoadMore}
            />
        );
        act(() => {
            latestObserver().trigger(true);
        });

        expect(onLoadMore).toHaveBeenCalledTimes(1);
    });

    it('首屏没铺满时接着拉下一页', () => {
        const onLoadMore = vi.fn();
        const { rerender } = render(
            <Probe
                hasMore
                loading={false}
                error={null}
                itemCount={10}
                onLoadMore={onLoadMore}
            />
        );

        act(() => {
            latestObserver().trigger(true);
        });
        expect(onLoadMore).toHaveBeenCalledTimes(1);

        // 请求在途
        rerender(
            <Probe
                hasMore
                loading
                error={null}
                itemCount={10}
                onLoadMore={onLoadMore}
            />
        );
        act(() => {
            latestObserver().trigger(true);
        });
        expect(onLoadMore).toHaveBeenCalledTimes(1);

        // 下一页回来了，哨兵还在可视范围内 → 再拉一页
        rerender(
            <Probe
                hasMore
                loading={false}
                error={null}
                itemCount={20}
                onLoadMore={onLoadMore}
            />
        );
        act(() => {
            latestObserver().trigger(true);
        });
        expect(onLoadMore).toHaveBeenCalledTimes(2);
    });

    it('出错后不自动重试，错误清掉才继续', () => {
        const onLoadMore = vi.fn();
        const { rerender } = render(
            <Probe
                hasMore
                loading={false}
                error="风控拦截"
                itemCount={10}
                onLoadMore={onLoadMore}
            />
        );

        act(() => {
            latestObserver().trigger(true);
        });
        expect(onLoadMore).not.toHaveBeenCalled();

        rerender(
            <Probe
                hasMore
                loading={false}
                error={null}
                itemCount={10}
                onLoadMore={onLoadMore}
            />
        );
        act(() => {
            latestObserver().trigger(true);
        });
        expect(onLoadMore).toHaveBeenCalledTimes(1);
    });

    it('没有下一页时不再触发', () => {
        const onLoadMore = vi.fn();
        render(
            <Probe
                hasMore={false}
                loading={false}
                error={null}
                itemCount={10}
                onLoadMore={onLoadMore}
            />
        );

        act(() => {
            latestObserver().trigger(true);
        });

        expect(onLoadMore).not.toHaveBeenCalled();
    });

    it('哨兵离开可视范围时不触发', () => {
        const onLoadMore = vi.fn();
        render(
            <Probe
                hasMore
                loading={false}
                error={null}
                itemCount={10}
                onLoadMore={onLoadMore}
            />
        );

        act(() => {
            latestObserver().trigger(false);
        });

        expect(onLoadMore).not.toHaveBeenCalled();
    });
});
