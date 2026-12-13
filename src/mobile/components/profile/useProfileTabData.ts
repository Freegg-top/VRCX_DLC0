import { useCallback, useEffect, useRef, useState } from 'react';

import { commands, type OwnerId } from '../../bindings';
import {
    describeProfileTabError,
    isProfileTabHostUnavailableError
} from './profileTabLoaders';
import {
    normalizeProfileTabCounts,
    type ProfileTabCounts,
    type ProfileTabCountsState
} from './profileTabs';

/**
 * 资料页页签的按需加载。
 *
 * 规则：
 * - 页签内容**只在第一次被点开时**加载（`active` 变 true 才发命令），切回来直接用缓存；
 * - 同一用户 + 同一页签的缓存保留 5 分钟，过期后再次点开才重拉；
 * - 加载失败只落到这个页签自己的错误态（内联「重试」），不影响资料页其他部分；
 * - 宿主不可用（浏览器预览）时落在「未连接宿主」空态，不发命令、不白屏。
 */

/** 页签数据缓存有效期。 */
const TAB_CACHE_TTL_MS = 5 * 60 * 1000;

export type ProfileTabStatus = 'idle' | 'loading' | 'ready' | 'error';

export type ProfileTabErrorKind = 'failed' | 'host-unavailable';

export type ProfileTabState<T> = {
    status: ProfileTabStatus;
    data: T | null;
    /** 原始错误文案（只给「查看详情」用，界面不直接显示）。 */
    error: string | null;
    errorKind: ProfileTabErrorKind;
};

type CacheEntry = { data: unknown; loadedAt: number };

const tabCache = new Map<string, CacheEntry>();

/** 测试 / 登出时清空缓存。 */
export function resetProfileTabCache(): void {
    tabCache.clear();
}

function readCache<T>(cacheKey: string): ProfileTabState<T> | null {
    const entry = tabCache.get(cacheKey);
    if (!entry) {
        return null;
    }
    if (Date.now() - entry.loadedAt > TAB_CACHE_TTL_MS) {
        tabCache.delete(cacheKey);
        return null;
    }
    return {
        status: 'ready',
        data: entry.data as T,
        error: null,
        errorKind: 'failed'
    };
}

function idleState<T>(): ProfileTabState<T> {
    return { status: 'idle', data: null, error: null, errorKind: 'failed' };
}

export function useProfileTabData<T>({
    cacheKey,
    active,
    enabled = true,
    load
}: {
    /** `${userId}::${tab}`；换用户时缓存键跟着变。 */
    cacheKey: string;
    /** 页签当前是否处于激活态（只有激活才加载）。 */
    active: boolean;
    /** false = 这个页签当前不该加载（例如已经确认没有数据）。 */
    enabled?: boolean;
    load: () => Promise<T>;
}): { state: ProfileTabState<T>; reload: () => void } {
    const loadRef = useRef(load);
    useEffect(() => {
        loadRef.current = load;
    }, [load]);

    const [reloadToken, setReloadToken] = useState(0);
    const [state, setState] = useState<ProfileTabState<T>>(
        () => readCache<T>(cacheKey) ?? idleState<T>()
    );

    // 换了用户：先把界面切到新用户的缓存（或空态），不残留上一个人的数据。
    useEffect(() => {
        setState(readCache<T>(cacheKey) ?? idleState<T>());
    }, [cacheKey]);

    useEffect(() => {
        if (!active || !enabled) {
            return;
        }
        if (reloadToken === 0) {
            const cached = readCache<T>(cacheKey);
            if (cached) {
                setState(cached);
                return;
            }
        }
        let cancelled = false;
        setState((current) => ({
            ...current,
            status: 'loading',
            error: null
        }));
        void (async () => {
            try {
                const data = await loadRef.current();
                if (cancelled) {
                    return;
                }
                tabCache.set(cacheKey, { data, loadedAt: Date.now() });
                setState({
                    status: 'ready',
                    data,
                    error: null,
                    errorKind: 'failed'
                });
            } catch (error) {
                if (cancelled) {
                    return;
                }
                const hostUnavailable = isProfileTabHostUnavailableError(error);
                setState({
                    status: 'error',
                    data: null,
                    error: hostUnavailable
                        ? null
                        : describeProfileTabError(error),
                    errorKind: hostUnavailable ? 'host-unavailable' : 'failed'
                });
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [active, enabled, cacheKey, reloadToken]);

    const reload = useCallback(() => {
        setReloadToken((value) => value + 1);
    }, []);

    return { state, reload };
}

const countsCache = new Map<string, ProfileTabCounts>();

/** 测试 / 登出时清空计数缓存。 */
export function resetProfileTabCountsCache(): void {
    countsCache.clear();
}

type CountsState = {
    state: ProfileTabCountsState;
    counts: ProfileTabCounts | null;
};

/**
 * 页签计数（`app__user_dialog_tab_counts_get`）。
 *
 * 只用于「非好友只显示有数据的页签」和页签条上的计数徽标；读不到就退回
 * `unavailable`，界面据此不画数据页签，绝不把资料页打成错误页。
 */
export function useProfileTabCounts({
    userId,
    actingUserId
}: {
    userId: string;
    actingUserId: OwnerId | null;
}): CountsState {
    const cacheKey = `${userId}::${actingUserId ?? ''}`;
    const [value, setValue] = useState<CountsState>(() => {
        const cached = countsCache.get(cacheKey);
        return cached
            ? { state: 'ready', counts: cached }
            : { state: 'idle', counts: null };
    });

    useEffect(() => {
        const cached = countsCache.get(cacheKey);
        if (cached) {
            setValue({ state: 'ready', counts: cached });
            return;
        }
        if (!userId) {
            setValue({ state: 'unavailable', counts: null });
            return;
        }
        let cancelled = false;
        setValue({ state: 'loading', counts: null });
        void (async () => {
            try {
                const output = await commands.appUserDialogTabCountsGet(
                    { userId, includeMutualFriends: true },
                    actingUserId
                );
                const counts = normalizeProfileTabCounts(output);
                if (cancelled) {
                    return;
                }
                countsCache.set(cacheKey, counts);
                setValue({ state: 'ready', counts });
            } catch (error) {
                if (cancelled) {
                    return;
                }
                // 宿主不可用（预览）与命令失败同一口径：没有计数就不画数据页签。
                console.debug('[mobile-profile] tab counts failed:', error);
                setValue({ state: 'unavailable', counts: null });
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [userId, actingUserId, cacheKey]);

    return value;
}
