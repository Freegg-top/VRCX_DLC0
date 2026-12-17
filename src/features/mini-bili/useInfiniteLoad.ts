// 列表的自动翻页：滚到底部附近就拉下一页，首屏没铺满时自己补齐。
//
// 触发方式是在列表末尾放一个哨兵元素，用 IntersectionObserver 盯着它；
// 哨兵离列表的可视区域底部足够近（且还有下一页）就拉下一页，拉完再重新观察一次，
// 所以「首屏没铺满」会自动补页，「已经到底」时什么都不做。
//
// 观察的根必须是列表所在的滚动容器，而不是整个窗口：哨兵在滚动容器里被裁掉的部分
// 对窗口来说永远是不可见的，只给窗口加 rootMargin 并不会让它变成「快到了」。
// 出错时不自动重试，只留界面上的「重试」按钮。

import { useCallback, useEffect, useRef, type RefObject } from 'react';

/** 离底部还有这么远就开始拉下一页。 */
export const INFINITE_LOAD_ROOT_MARGIN = '240px';

export type InfiniteLoadOptions = {
    /** 还有下一页可拉。 */
    hasMore: boolean;
    /** 首次加载或加载更多在途。 */
    loading: boolean;
    /** 分页失败；有错误时不再自动拉，只留「重试」。 */
    error?: string | null;
    /** 当前列表条数：内容变了之后重新检查要不要补页。 */
    itemCount: number;
    /** 拉下一页；调用方负责真正的请求与去重。 */
    onLoadMore: () => void;
};

/** 离哨兵最近的滚动祖先（页面滚动容器）；找不到时返回 null，表示以窗口为根。 */
function findScrollRoot(node: HTMLElement): Element | null {
    let current = node.parentElement;
    while (current) {
        const { overflowY } = getComputedStyle(current);
        if (overflowY === 'auto' || overflowY === 'scroll') {
            return current;
        }
        current = current.parentElement;
    }
    return null;
}

/**
 * 返回要挂在列表末尾的哨兵 ref。
 *
 * `busyRef` 保证同一轮只触发一次：触发之后要等「加载状态变了 / 列表变了 /
 * 出了错」才允许下一次触发，避免同一次可见性回调里连发两个请求。
 */
export function useInfiniteLoad({
    hasMore,
    loading,
    error = null,
    itemCount,
    onLoadMore
}: InfiniteLoadOptions): RefObject<HTMLDivElement | null> {
    const sentinelRef = useRef<HTMLDivElement | null>(null);
    const busyRef = useRef(false);
    const onLoadMoreRef = useRef(onLoadMore);
    const stateRef = useRef({ loading, itemCount, error });

    useEffect(() => {
        onLoadMoreRef.current = onLoadMore;
    }, [onLoadMore]);

    // 加载结束、列表变了或出错之后才放开下一次触发
    useEffect(() => {
        const previous = stateRef.current;
        stateRef.current = { loading, itemCount, error };
        if (
            previous.loading !== loading ||
            previous.itemCount !== itemCount ||
            previous.error !== error
        ) {
            busyRef.current = false;
        }
    });

    const trigger = useCallback(() => {
        if (busyRef.current || loading || !hasMore || error !== null) {
            return;
        }
        busyRef.current = true;
        onLoadMoreRef.current();
    }, [error, hasMore, loading]);

    useEffect(() => {
        const node = sentinelRef.current;
        // 老环境 / 单测里没有 IntersectionObserver：退化成「不自动翻页」
        if (!node || typeof IntersectionObserver === 'undefined') {
            return;
        }
        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some((entry) => entry.isIntersecting)) {
                    trigger();
                }
            },
            {
                root: findScrollRoot(node),
                rootMargin: INFINITE_LOAD_ROOT_MARGIN
            }
        );
        // 每次状态变化都重新观察：重新观察会立刻回调一次，
        // 首屏没铺满时就是靠这一次回调接着拉下一页。
        observer.observe(node);
        return () => {
            observer.disconnect();
        };
    }, [trigger, itemCount, hasMore, error]);

    return sentinelRef;
}
