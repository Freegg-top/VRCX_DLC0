// 滚动到底自动加载：页面自己不是滚动容器（滚动容器在外壳的内容区），
// 所以在列表末尾放一个哨兵，用 IntersectionObserver 判断它有没有进入视口。
// 每加载完一页会重新观察一次，哨兵还在视口里就接着取下一页，直到把可视区填满。

import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';

export type InfiniteScrollOptions = {
    /** 还有下一页 */
    enabled: boolean;
    /** 正在加载下一页 */
    loading: boolean;
    onLoadMore: () => void;
    /** 提前多少像素开始加载 */
    rootMargin?: string;
};

export function useInfiniteScroll({
    enabled,
    loading,
    onLoadMore,
    rootMargin = '0px 0px 320px 0px'
}: InfiniteScrollOptions): RefObject<HTMLDivElement | null> {
    const sentinelRef = useRef<HTMLDivElement | null>(null);
    const handlerRef = useRef(onLoadMore);

    useEffect(() => {
        handlerRef.current = onLoadMore;
    }, [onLoadMore]);

    useEffect(() => {
        const node = sentinelRef.current;
        if (
            !node ||
            !enabled ||
            loading ||
            typeof IntersectionObserver === 'undefined'
        ) {
            return;
        }
        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some((entry) => entry.isIntersecting)) {
                    handlerRef.current();
                }
            },
            { rootMargin }
        );
        observer.observe(node);
        return () => {
            observer.disconnect();
        };
    }, [enabled, loading, rootMargin]);

    return sentinelRef;
}
