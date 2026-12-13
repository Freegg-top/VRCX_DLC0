import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type ReactNode,
    type UIEvent
} from 'react';

import { cn } from '@/lib/utils';

type VirtualRowListProps<T> = {
    rows: readonly T[];
    /** 行高必须是固定值（与渲染一致），用于前缀和定位。 */
    getRowHeight: (row: T) => number;
    getRowKey: (row: T, index: number) => string;
    renderRow: (row: T, index: number) => ReactNode;
    overscan?: number;
    className?: string;
    ariaLabel?: string;
    emptyState?: ReactNode;
};

function findFirstVisibleIndex(
    offsets: ArrayLike<number>,
    count: number,
    scrollTop: number
): number {
    let low = 0;
    let high = count - 1;
    let result = count;
    while (low <= high) {
        const mid = (low + high) >> 1;
        if (offsets[mid + 1] > scrollTop) {
            result = mid;
            high = mid - 1;
        } else {
            low = mid + 1;
        }
    }
    return result;
}

/**
 * 固定行高的虚拟列表。
 *
 * 好友名册动辄上千行，移动端只渲染视口附近的行（DOM 数量与数据量无关）。
 * 行高固定 → 前缀和 + 二分定位，不需要测量，也不会出现滚动抖动。
 */
export function VirtualRowList<T>({
    rows,
    getRowHeight,
    getRowKey,
    renderRow,
    overscan = 6,
    className,
    ariaLabel,
    emptyState
}: VirtualRowListProps<T>) {
    const containerRef = useRef<HTMLDivElement>(null);
    const [scrollTop, setScrollTop] = useState(0);
    const [viewportHeight, setViewportHeight] = useState(0);

    const offsets = useMemo(() => {
        const next = Array.from({ length: rows.length + 1 }, () => 0);
        let y = 0;
        for (let index = 0; index < rows.length; index += 1) {
            next[index] = y;
            y += getRowHeight(rows[index]);
        }
        next[rows.length] = y;
        return next;
    }, [rows, getRowHeight]);

    const totalHeight = offsets[rows.length] ?? 0;

    useEffect(() => {
        const element = containerRef.current;
        if (!element) {
            return;
        }
        const update = () => setViewportHeight(element.clientHeight);
        update();
        if (typeof ResizeObserver === 'undefined') {
            return;
        }
        const observer = new ResizeObserver(update);
        observer.observe(element);
        return () => observer.disconnect();
    }, []);

    const handleScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
        setScrollTop(event.currentTarget.scrollTop);
    }, []);

    const { startIndex, endIndex } = useMemo(() => {
        const count = rows.length;
        if (!count) {
            return { startIndex: 0, endIndex: -1 };
        }
        const first = findFirstVisibleIndex(offsets, count, scrollTop);
        const bottom = scrollTop + Math.max(viewportHeight, 0);
        let last = first;
        while (last + 1 < count && offsets[last + 1] < bottom) {
            last += 1;
        }
        return {
            startIndex: Math.max(0, first - overscan),
            endIndex: Math.min(count - 1, last + overscan)
        };
    }, [rows.length, offsets, scrollTop, viewportHeight, overscan]);

    const visibleRows: ReactNode[] = [];
    for (let index = startIndex; index <= endIndex; index += 1) {
        const row = rows[index];
        visibleRows.push(
            <div
                key={getRowKey(row, index)}
                role="listitem"
                aria-setsize={rows.length}
                aria-posinset={index + 1}
                style={{
                    position: 'absolute',
                    top: offsets[index],
                    left: 0,
                    right: 0,
                    height: offsets[index + 1] - offsets[index]
                }}
            >
                {renderRow(row, index)}
            </div>
        );
    }

    return (
        <div
            ref={containerRef}
            role="list"
            aria-label={ariaLabel}
            onScroll={handleScroll}
            className={cn('mobile-scroll relative min-h-0 flex-1', className)}
        >
            {rows.length === 0 && emptyState ? (
                emptyState
            ) : (
                <div
                    style={{ height: totalHeight, position: 'relative' }}
                    className="w-full"
                >
                    {visibleRows}
                </div>
            )}
        </div>
    );
}
