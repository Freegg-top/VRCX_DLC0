// 分页列表：首批走「加载中 / 失败重试 / 空数据」，后续页追加；
// `key` 变了（分类、排序、关键词换了）就整份重来。

import { useCallback, useEffect, useRef, useState } from 'react';

import { isNotLoggedInError } from '../../client/neteaseClient';
import { errorMessage, type PageStatus } from '../shared';

type PagedState<T> = {
    key: string;
    items: T[];
    status: PageStatus;
    error: string;
    more: boolean;
    loadingMore: boolean;
    moreError: string;
};

export type PagedList<T> = {
    items: T[];
    status: PageStatus;
    error: string;
    /** 还有下一页 */
    more: boolean;
    loadingMore: boolean;
    /** 「加载更多」失败时的说明 */
    moreError: string;
    reload: () => void;
    loadMore: () => void;
};

export type PagedListOptions<T> = {
    /** 变化时整份重置并重新加载 */
    key: string;
    pageSize: number;
    load: (
        offset: number,
        limit: number
    ) => Promise<{ items: T[]; more: boolean }>;
};

export function usePagedList<T>({
    key,
    pageSize,
    load
}: PagedListOptions<T>): PagedList<T> {
    const [state, setState] = useState<PagedState<T>>({
        key: '',
        items: [],
        status: 'loading',
        error: '',
        more: false,
        loadingMore: false,
        moreError: ''
    });
    const loadRef = useRef(load);
    const tokenRef = useRef(0);
    const busyRef = useRef(false);
    const stateRef = useRef(state);

    useEffect(() => {
        loadRef.current = load;
    }, [load]);

    useEffect(() => {
        stateRef.current = state;
    }, [state]);

    const runFirst = useCallback(() => {
        const token = tokenRef.current + 1;
        tokenRef.current = token;
        busyRef.current = false;
        setState({
            key,
            items: [],
            status: 'loading',
            error: '',
            more: false,
            loadingMore: false,
            moreError: ''
        });
        void (async () => {
            try {
                const page = await loadRef.current(0, pageSize);
                if (tokenRef.current !== token) {
                    return;
                }
                const items = Array.isArray(page.items) ? page.items : [];
                setState({
                    key,
                    items,
                    status: 'ready',
                    error: '',
                    // 拿到空页就当没有下一页，免得停在底部一直请求
                    more: page.more && items.length > 0,
                    loadingMore: false,
                    moreError: ''
                });
            } catch (error) {
                if (tokenRef.current !== token) {
                    return;
                }
                setState({
                    key,
                    items: [],
                    status: isNotLoggedInError(error) ? 'login' : 'error',
                    error: errorMessage(error),
                    more: false,
                    loadingMore: false,
                    moreError: ''
                });
            }
        })();
    }, [key, pageSize]);

    useEffect(() => {
        runFirst();
    }, [runFirst]);

    const loadMore = useCallback(() => {
        const current = stateRef.current;
        if (
            busyRef.current ||
            current.key !== key ||
            current.status !== 'ready' ||
            !current.more ||
            current.loadingMore
        ) {
            return;
        }
        const token = tokenRef.current;
        busyRef.current = true;
        setState((prev) => ({ ...prev, loadingMore: true, moreError: '' }));
        void (async () => {
            try {
                const page = await loadRef.current(
                    current.items.length,
                    pageSize
                );
                if (tokenRef.current !== token) {
                    return;
                }
                const items = Array.isArray(page.items) ? page.items : [];
                setState((prev) => ({
                    ...prev,
                    items: [...prev.items, ...items],
                    more: page.more && items.length > 0,
                    loadingMore: false,
                    moreError: ''
                }));
            } catch (error) {
                if (tokenRef.current !== token) {
                    return;
                }
                setState((prev) => ({
                    ...prev,
                    loadingMore: false,
                    moreError: errorMessage(error)
                }));
            } finally {
                if (tokenRef.current === token) {
                    busyRef.current = false;
                }
            }
        })();
    }, [key, pageSize]);

    const stale = state.key !== key;
    return {
        items: stale ? [] : state.items,
        status: stale ? 'loading' : state.status,
        error: stale ? '' : state.error,
        more: stale ? false : state.more,
        loadingMore: stale ? false : state.loadingMore,
        moreError: stale ? '' : state.moreError,
        reload: runFirst,
        loadMore
    };
}
