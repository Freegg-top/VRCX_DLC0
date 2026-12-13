import { create } from 'zustand';

import type {
    MobileSearchResult,
    MobileSearchTab
} from '../components/search/searchResultModel';

/**
 * 搜索页的渲染镜像。
 *
 * 搜索是「按当前类型 + 关键词」的一次性查询：结果只属于当前类型，
 * 切类型会用同一个关键词重查（不做跨类型缓存，VRChat 的结果本来就会变）。
 */

/** 每页条数（VRChat 的 `n` / `offset` 分页）。 */
export const MOBILE_SEARCH_PAGE_SIZE = 20;
/** 至少输入多少个字符才发请求。 */
export const MOBILE_SEARCH_MIN_QUERY_LENGTH = 2;

export type MobileSearchStatus =
    | 'idle'
    | 'loading'
    | 'ready'
    | 'error'
    | 'host-unavailable';

type MobileSearchState = {
    tab: MobileSearchTab;
    /** 已提交的关键词（空串 = 还没搜过）。 */
    query: string;
    status: MobileSearchStatus;
    error: string | null;
    results: MobileSearchResult[];
    /** 下一次请求的 `offset`。 */
    offset: number;
    hasMore: boolean;
    loadingMore: boolean;
    setTab: (tab: MobileSearchTab) => void;
    setQuery: (query: string) => void;
    setStatus: (status: MobileSearchStatus, error?: string | null) => void;
    setResults: (
        results: MobileSearchResult[],
        offset: number,
        hasMore: boolean
    ) => void;
    setLoadingMore: (loadingMore: boolean) => void;
    reset: () => void;
};

const initialState = {
    tab: 'user' as MobileSearchTab,
    query: '',
    status: 'idle' as MobileSearchStatus,
    error: null as string | null,
    results: [] as MobileSearchResult[],
    offset: 0,
    hasMore: false,
    loadingMore: false
};

export const useMobileSearchStore = create<MobileSearchState>((set) => ({
    ...initialState,
    setTab(tab) {
        set({ tab });
    },
    setQuery(query) {
        set({ query });
    },
    setStatus(status, error = null) {
        set({ status, error });
    },
    setResults(results, offset, hasMore) {
        set({ results, offset, hasMore });
    },
    setLoadingMore(loadingMore) {
        set({ loadingMore });
    },
    reset() {
        set(initialState);
    }
}));
