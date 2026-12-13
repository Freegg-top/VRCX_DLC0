// @vitest-environment jsdom

import { act, cleanup, render, screen } from '@testing-library/react';
import { useMemo } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { FeedRow } from '@/components/feed/feedTypes';

import { resolveFeedColumnRowKeys } from './feedColumnRowKeys';
import { useColumnViewport } from './useColumnViewport';

function createRows(count: number, prefix = 'row'): FeedRow[] {
    return Array.from({ length: count }, (_, index) => ({
        created_at: `2026-08-11T00:00:${String(index % 60).padStart(2, '0')}Z`,
        rowId: index + 1,
        sourceRank: 0,
        type: 'Online',
        userId: `${prefix}_${index}`
    }));
}

type HarnessProps = {
    itemStep: number;
    loadOlder(): void;
    resetKey: string;
    rows: FeedRow[];
};

function ViewportHarness({
    itemStep,
    loadOlder,
    resetKey,
    rows
}: HarnessProps) {
    const rowKeys = useMemo(() => resolveFeedColumnRowKeys(rows), [rows]);
    const viewport = useColumnViewport({
        itemStep,
        loadOlder,
        resetKey,
        rowKeys,
        rows
    });
    return (
        <div data-testid="viewport" ref={viewport.viewportRef}>
            {viewport.virtualItems.map((item) => (
                <div
                    key={item.key}
                    data-testid="virtual-row"
                    data-top={item.top}
                />
            ))}
        </div>
    );
}

/** jsdom 没有布局：给视口元素装上可控的 clientHeight / scrollTop。 */
function stubViewport(
    element: HTMLElement,
    { height, scrollTop }: { height: number; scrollTop: number }
) {
    let currentScrollTop = scrollTop;
    Object.defineProperty(element, 'clientHeight', {
        configurable: true,
        get: () => height
    });
    Object.defineProperty(element, 'scrollTop', {
        configurable: true,
        get: () => currentScrollTop,
        set: (value: number) => {
            currentScrollTop = value;
        }
    });
}

async function flushFrames() {
    await act(async () => {
        await new Promise((resolve) => {
            setTimeout(resolve, 40);
        });
    });
}

function scrollTo(element: HTMLElement, scrollTop: number) {
    act(() => {
        element.scrollTop = scrollTop;
        element.dispatchEvent(new Event('scroll'));
    });
}

describe('useColumnViewport', () => {
    afterEach(() => {
        cleanup();
    });

    it('resets the scroll offset when the rows are cleared and refilled', async () => {
        const loadOlder = vi.fn();
        const { rerender } = render(
            <ViewportHarness
                itemStep={60}
                loadOlder={loadOlder}
                resetKey="col-a"
                rows={createRows(100)}
            />
        );
        const element = screen.getByTestId('viewport');
        stubViewport(element, { height: 300, scrollTop: 0 });
        await flushFrames();

        scrollTo(element, 1200);
        await flushFrames();
        expect(screen.getAllByTestId('virtual-row').length).toBeGreaterThan(0);

        // 重查：行被清空 → 旧偏移不再对应任何一行，必须回到顶部。
        rerender(
            <ViewportHarness
                itemStep={60}
                loadOlder={loadOlder}
                resetKey="col-a"
                rows={[]}
            />
        );
        expect(element.scrollTop).toBe(0);

        // 新结果比旧偏移短：不能被切片成空（整栏只剩一条空白占位）。
        rerender(
            <ViewportHarness
                itemStep={60}
                loadOlder={loadOlder}
                resetKey="col-a"
                rows={createRows(3)}
            />
        );
        await flushFrames();
        expect(element.scrollTop).toBe(0);
        expect(screen.getAllByTestId('virtual-row')).toHaveLength(3);
    });

    it('resets the scroll offset when the column identity changes', async () => {
        const loadOlder = vi.fn();
        const { rerender } = render(
            <ViewportHarness
                itemStep={60}
                loadOlder={loadOlder}
                resetKey="col-a"
                rows={createRows(100)}
            />
        );
        const element = screen.getByTestId('viewport');
        stubViewport(element, { height: 300, scrollTop: 0 });
        await flushFrames();

        scrollTo(element, 900);
        await flushFrames();

        rerender(
            <ViewportHarness
                itemStep={60}
                loadOlder={loadOlder}
                resetKey="col-b"
                rows={createRows(100, 'other')}
            />
        );

        expect(element.scrollTop).toBe(0);
    });

    it('clamps the scroll offset into the new content height', async () => {
        const loadOlder = vi.fn();
        const { rerender } = render(
            <ViewportHarness
                itemStep={60}
                loadOlder={loadOlder}
                resetKey="col-a"
                rows={createRows(100)}
            />
        );
        const element = screen.getByTestId('viewport');
        stubViewport(element, { height: 300, scrollTop: 0 });
        await flushFrames();

        scrollTo(element, 1200);
        await flushFrames();

        // 整批被替换（锚点行在新列表里不存在）：不跳变，但偏移要夹回内容高度内。
        rerender(
            <ViewportHarness
                itemStep={60}
                loadOlder={loadOlder}
                resetKey="col-a"
                rows={createRows(5, 'other')}
            />
        );

        expect(element.scrollTop).toBe(0);
        expect(screen.getAllByTestId('virtual-row')).toHaveLength(5);
    });

    it('keeps the anchored row when live rows are prepended', async () => {
        const loadOlder = vi.fn();
        const rows = createRows(100);
        const { rerender } = render(
            <ViewportHarness
                itemStep={60}
                loadOlder={loadOlder}
                resetKey="col-a"
                rows={rows}
            />
        );
        const element = screen.getByTestId('viewport');
        stubViewport(element, { height: 300, scrollTop: 0 });
        await flushFrames();

        scrollTo(element, 600);
        await flushFrames();

        rerender(
            <ViewportHarness
                itemStep={60}
                loadOlder={loadOlder}
                resetKey="col-a"
                rows={[
                    {
                        created_at: '2026-08-11T01:00:00Z',
                        type: 'Online',
                        userId: 'usr_live_1'
                    },
                    {
                        created_at: '2026-08-11T01:00:01Z',
                        type: 'Online',
                        userId: 'usr_live_2'
                    },
                    ...rows
                ]}
            />
        );

        // 原来停在第 10 行：两条新行插到顶部后，锚点行下移两行。
        expect(element.scrollTop).toBe(720);
    });

    it('re-anchors by the previous step when the density changes', async () => {
        const loadOlder = vi.fn();
        const rows = createRows(100);
        const { rerender } = render(
            <ViewportHarness
                itemStep={60}
                loadOlder={loadOlder}
                resetKey="col-a"
                rows={rows}
            />
        );
        const element = screen.getByTestId('viewport');
        stubViewport(element, { height: 300, scrollTop: 0 });
        await flushFrames();

        scrollTo(element, 600);
        await flushFrames();

        // 60 → 48：旧偏移属于旧像素空间，按旧步长换算出第 10 行再落回新步长。
        rerender(
            <ViewportHarness
                itemStep={48}
                loadOlder={loadOlder}
                resetKey="col-a"
                rows={rows}
            />
        );

        expect(element.scrollTop).toBe(480);
    });

    it('renders more than the overscan window and keeps paging without a measured height', async () => {
        const loadOlder = vi.fn();
        render(
            <ViewportHarness
                itemStep={60}
                loadOlder={loadOlder}
                resetKey="col-a"
                rows={createRows(100)}
            />
        );
        const element = screen.getByTestId('viewport');
        stubViewport(element, { height: 0, scrollTop: 0 });
        await flushFrames();

        // 高度塌陷 / 还没量到：不能只画 OVERSCAN(8) 行。
        expect(screen.getAllByTestId('virtual-row').length).toBeGreaterThan(8);
    });

    it('still requests older rows when the height is not measured', async () => {
        const loadOlder = vi.fn();
        render(
            <ViewportHarness
                itemStep={60}
                loadOlder={loadOlder}
                resetKey="col-a"
                rows={createRows(20)}
            />
        );
        const element = screen.getByTestId('viewport');
        stubViewport(element, { height: 0, scrollTop: 0 });
        await flushFrames();

        expect(loadOlder).toHaveBeenCalled();
    });
});
