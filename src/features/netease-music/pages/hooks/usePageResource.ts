// 页面的首次加载：`key` 变了就重新加载；在途的结果如果在 `key` 换掉之后才回来，直接丢弃，
// 这样从歌单 A 切到歌单 B 时不会先闪一下 A 的内容。

import { useCallback, useEffect, useRef, useState } from 'react';

import { isNotLoggedInError } from '../../client/neteaseClient';
import { errorMessage, type PageStatus } from '../shared';

type ResourceState<T> = {
    key: string;
    status: PageStatus;
    data: T | null;
    error: string;
};

export type PageResource<T> = {
    status: PageStatus;
    data: T | null;
    /** 失败说明；空串表示没有 */
    error: string;
    reload: () => void;
};

/** 加载一份数据，并随 `key` 变化重新加载。 */
export function usePageResource<T>(
    key: string,
    load: () => Promise<T>
): PageResource<T> {
    const [state, setState] = useState<ResourceState<T>>({
        key: '',
        status: 'loading',
        data: null,
        error: ''
    });
    const loadRef = useRef(load);
    const tokenRef = useRef(0);

    useEffect(() => {
        loadRef.current = load;
    }, [load]);

    const run = useCallback(() => {
        const token = tokenRef.current + 1;
        tokenRef.current = token;
        setState({ key, status: 'loading', data: null, error: '' });
        void (async () => {
            try {
                const data = await loadRef.current();
                if (tokenRef.current !== token) {
                    return;
                }
                setState({ key, status: 'ready', data, error: '' });
            } catch (error) {
                if (tokenRef.current !== token) {
                    return;
                }
                setState({
                    key,
                    status: isNotLoggedInError(error) ? 'login' : 'error',
                    data: null,
                    error: errorMessage(error)
                });
            }
        })();
    }, [key]);

    useEffect(() => {
        run();
    }, [run]);

    // 状态还挂在旧 key 上：这一帧按「加载中」给，不把上一个页面的内容露出来。
    const stale = state.key !== key;
    return {
        status: stale ? 'loading' : state.status,
        data: stale ? null : state.data,
        error: stale ? '' : state.error,
        reload: run
    };
}
