import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { getFeedRowId } from '@/components/feed/feedRows';
import type { FeedRow } from '@/components/feed/feedTypes';

const OVERSCAN = 8;
/**
 * 视口高度还没量到（首帧 rAF / ResizeObserver 之前，或容器高度塌陷）时的兜底高度。
 * 没有它时 `height === 0` 会让切片只剩 OVERSCAN 行、翻页 effect 直接 return。
 */
const FALLBACK_VIEWPORT_HEIGHT = 960;

type ColumnViewportOptions = {
    itemStep: number;
    loadOlder(): void;
    /** 列的查询 identity 变了（重查）就复位视口。 */
    resetKey: string;
    /** 与 rows 一一对应的唯一行键（见 feedColumnRowKeys）。 */
    rowKeys: readonly string[];
    rows: readonly FeedRow[];
};

export function useColumnViewport({
    itemStep,
    loadOlder,
    resetKey,
    rowKeys,
    rows
}: ColumnViewportOptions) {
    const viewportRef = useRef<HTMLDivElement | null>(null);
    const previousRowsRef = useRef<readonly FeedRow[]>(rows);
    const previousKeysRef = useRef<readonly string[]>(rowKeys);
    const previousItemStepRef = useRef(itemStep);
    const previousResetKeyRef = useRef(resetKey);
    const [viewport, setViewport] = useState({ height: 0, scrollTop: 0 });
    const [newCount, setNewCount] = useState(0);
    const totalHeight = rows.length * itemStep;
    const effectiveHeight =
        viewport.height > 0 ? viewport.height : FALLBACK_VIEWPORT_HEIGHT;

    useLayoutEffect(() => {
        const element = viewportRef.current;
        const previousKeys = previousKeysRef.current;
        const previousItemStep = previousItemStepRef.current;
        const stepChanged = previousItemStep !== itemStep;
        const wasReset =
            previousResetKeyRef.current !== resetKey ||
            (previousRowsRef.current.length > 0 && rows.length === 0);

        previousRowsRef.current = rows;
        previousKeysRef.current = rowKeys;
        previousItemStepRef.current = itemStep;
        previousResetKeyRef.current = resetKey;

        if (!element) {
            return;
        }

        if (wasReset) {
            // 列表被清空 / 重查：旧 scrollTop 不再对应任何一行，回到顶部并清掉新动态
            // 计数，否则新结果比旧偏移短时切片为空，整栏只剩一条空白占位。
            setNewCount((current) => (current === 0 ? current : 0));
            if (element.scrollTop !== 0) {
                element.scrollTop = 0;
            }
            const height = element.clientHeight;
            setViewport((current) =>
                current.height === height && current.scrollTop === 0
                    ? current
                    : { height, scrollTop: 0 }
            );
            return;
        }

        // scrollTop 是「上一帧 itemStep」的像素空间：密度切换时必须按旧步长换算下标，
        // 否则拿新步长去切旧偏移，锚点会直接跳走。
        const scrollTop = element.scrollTop;
        const previousIndex = Math.floor(scrollTop / previousItemStep);
        const previousKey = previousKeys[previousIndex] ?? '';
        let nextScrollTop = scrollTop;

        if (scrollTop > previousItemStep && previousKey) {
            const nextIndex = rowKeys.indexOf(previousKey);
            if (nextIndex >= 0) {
                if (nextIndex > previousIndex) {
                    setNewCount(
                        (current) => current + nextIndex - previousIndex
                    );
                }
                if (nextIndex !== previousIndex || stepChanged) {
                    const offset = scrollTop - previousIndex * previousItemStep;
                    nextScrollTop = nextIndex * itemStep + offset;
                }
            }
            // nextIndex < 0：锚点行在新列表里不存在（被过滤 / 被整批替换）。
            // 明确不做跳变，只走下面的夹取。
        }

        // 新数据可能比旧偏移短：把 scrollTop 夹回新的内容高度内。
        const maxScrollTop = Math.max(0, totalHeight - element.clientHeight);
        nextScrollTop = Math.min(Math.max(0, nextScrollTop), maxScrollTop);
        if (nextScrollTop !== scrollTop) {
            element.scrollTop = nextScrollTop;
        }
        const height = element.clientHeight;
        setViewport((current) =>
            current.height === height && current.scrollTop === nextScrollTop
                ? current
                : { height, scrollTop: nextScrollTop }
        );
    }, [itemStep, resetKey, rowKeys, rows, totalHeight]);

    useEffect(() => {
        const element = viewportRef.current;
        if (!element) {
            return undefined;
        }
        let frameId = 0;
        const updateViewport = () => {
            if (frameId) {
                cancelAnimationFrame(frameId);
            }
            frameId = requestAnimationFrame(() => {
                frameId = 0;
                if (element.scrollTop <= itemStep) {
                    setNewCount((current) => (current === 0 ? current : 0));
                }
                const height = element.clientHeight;
                const scrollTop = element.scrollTop;
                setViewport((current) =>
                    current.height === height && current.scrollTop === scrollTop
                        ? current
                        : { height, scrollTop }
                );
            });
        };

        updateViewport();
        element.addEventListener('scroll', updateViewport, { passive: true });
        const observer =
            typeof ResizeObserver !== 'undefined'
                ? new ResizeObserver(updateViewport)
                : null;
        observer?.observe(element);
        return () => {
            if (frameId) {
                cancelAnimationFrame(frameId);
            }
            observer?.disconnect();
            element.removeEventListener('scroll', updateViewport);
        };
    }, [itemStep]);

    useEffect(() => {
        if (!rows.length) {
            return;
        }
        if (
            viewport.scrollTop + effectiveHeight >=
            totalHeight - itemStep * 8
        ) {
            loadOlder();
        }
    }, [
        effectiveHeight,
        itemStep,
        loadOlder,
        rows.length,
        totalHeight,
        viewport.scrollTop
    ]);

    const virtualItems = useMemo(() => {
        const firstIndex = Math.min(
            Math.max(0, Math.floor(viewport.scrollTop / itemStep) - OVERSCAN),
            rows.length
        );
        const lastIndex = Math.min(
            rows.length,
            Math.ceil((viewport.scrollTop + effectiveHeight) / itemStep) +
                OVERSCAN
        );
        return rows.slice(firstIndex, lastIndex).map((row, offset) => {
            const index = firstIndex + offset;
            const baseKey = getFeedRowId(row);
            return {
                baseKey,
                index,
                key: rowKeys[index] ?? baseKey,
                row,
                top: index * itemStep
            };
        });
    }, [effectiveHeight, itemStep, rowKeys, rows, viewport.scrollTop]);

    const scrollToLatest = () => {
        const element = viewportRef.current;
        if (!element) {
            return;
        }
        element.scrollTop = 0;
        setNewCount((current) => (current === 0 ? current : 0));
        setViewport((current) =>
            current.scrollTop === 0 ? current : { ...current, scrollTop: 0 }
        );
    };

    return {
        newCount,
        scrollToLatest,
        showLatestButton: viewport.scrollTop > itemStep,
        totalHeight,
        viewportRef,
        virtualItems
    };
}
