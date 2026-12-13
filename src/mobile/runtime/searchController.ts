import { replaceBioSymbols } from '@/shared/utils/string';
import { useRuntimeStore } from '@/state/runtimeStore';

import { commands } from '../bindings';
import {
    normalizeSearchResult,
    parseSearchResponse,
    type MobileSearchResult,
    type MobileSearchTab
} from '../components/search/searchResultModel';
import {
    MOBILE_SEARCH_MIN_QUERY_LENGTH,
    MOBILE_SEARCH_PAGE_SIZE,
    useMobileSearchStore
} from '../state/mobileSearchStore';
import {
    describeMobileCommandError,
    isMobileHostAvailable
} from './mobileHost';
import {
    isMobileListPreviewMockActive,
    loadMobileSearchPreviewMock
} from './mobilePreviewFlag';

/**
 * 搜索页控制器：命令 + 副作用。
 *
 * - 用户：`app__vrchat_search_users_get`（`customFields: displayName`，相关度排序）；
 * - 世界：`app__vrchat_search_worlds_get`（相关度排序，默认不含 Community Labs，
 *   与桌面 `includeCommunityLabs: false` 的口径一致）；
 * - 群组：`app__vrchat_search_groups_get`；
 * - 翻页：VRChat 的 `n` / `offset`，「加载更多」再取一页。
 *
 * 关键词按桌面口径过一遍 `replaceBioSymbols` 再发。
 */

let requestSeq = 0;

function nextRequestSeq(): number {
    requestSeq += 1;
    return requestSeq;
}

function isCurrentRequest(seq: number): boolean {
    return seq === requestSeq;
}

function currentEndpoint(): string | null {
    return useRuntimeStore.getState().auth.currentUserEndpoint || null;
}

async function fetchSearchPage(
    tab: MobileSearchTab,
    query: string,
    offset: number
): Promise<unknown[]> {
    const search = replaceBioSymbols(query);
    switch (tab) {
        case 'user': {
            const response = await commands.appVrchatSearchUsersGet({
                params: {
                    search,
                    n: MOBILE_SEARCH_PAGE_SIZE,
                    offset,
                    customFields: 'displayName',
                    sort: 'relevance'
                }
            });
            return parseSearchResponse(response);
        }
        case 'world': {
            const response = await commands.appVrchatSearchWorldsGet({
                params: {
                    search,
                    n: MOBILE_SEARCH_PAGE_SIZE,
                    offset,
                    sort: 'relevance',
                    order: 'descending',
                    tag: 'system_approved'
                },
                option: null
            });
            return parseSearchResponse(response);
        }
        case 'group': {
            const response = await commands.appVrchatSearchGroupsGet({
                params: {
                    query: search,
                    n: MOBILE_SEARCH_PAGE_SIZE,
                    offset
                }
            });
            return parseSearchResponse(response);
        }
        default:
            return [];
    }
}

function normalizeRows(
    tab: MobileSearchTab,
    json: unknown[]
): MobileSearchResult[] {
    const endpoint = currentEndpoint();
    const results: MobileSearchResult[] = [];
    for (const entry of json) {
        const result = normalizeSearchResult(tab, entry, endpoint);
        if (result) {
            results.push(result);
        }
    }
    return results;
}

/** 跑一次搜索（从第一页开始）。关键词太短 / 为空时回到未搜索态。 */
export async function runMobileSearch(
    query: string,
    tab?: MobileSearchTab
): Promise<void> {
    const store = useMobileSearchStore.getState();
    const nextTab = tab ?? store.tab;
    if (await loadMobileSearchPreviewMock(nextTab)) {
        return;
    }
    const normalized = query.trim();
    if (tab && tab !== store.tab) {
        store.setTab(tab);
    }
    store.setQuery(normalized);

    if (normalized.length < MOBILE_SEARCH_MIN_QUERY_LENGTH) {
        requestSeq += 1;
        store.setResults([], 0, false);
        store.setStatus('idle');
        return;
    }
    if (!isMobileHostAvailable()) {
        store.setResults([], 0, false);
        store.setStatus('host-unavailable');
        return;
    }

    const seq = nextRequestSeq();
    store.setStatus('loading');
    try {
        const json = await fetchSearchPage(nextTab, normalized, 0);
        if (!isCurrentRequest(seq)) {
            return;
        }
        const results = normalizeRows(nextTab, json);
        useMobileSearchStore
            .getState()
            .setResults(
                results,
                results.length,
                json.length >= MOBILE_SEARCH_PAGE_SIZE
            );
        useMobileSearchStore.getState().setStatus('ready');
    } catch (error) {
        if (!isCurrentRequest(seq)) {
            return;
        }
        const next = useMobileSearchStore.getState();
        next.setResults([], 0, false);
        next.setStatus('error', describeMobileCommandError(error));
    }
}

/** 加载更多（`offset` 翻页）。 */
export async function loadMoreMobileSearchResults(): Promise<void> {
    if (isMobileListPreviewMockActive()) {
        return;
    }
    const store = useMobileSearchStore.getState();
    if (store.loadingMore || store.status !== 'ready' || !store.hasMore) {
        return;
    }
    if (!isMobileHostAvailable()) {
        store.setStatus('host-unavailable');
        return;
    }

    const seq = requestSeq;
    const { tab, query, offset, results } = store;
    store.setLoadingMore(true);
    try {
        const json = await fetchSearchPage(tab, query, offset);
        if (!isCurrentRequest(seq)) {
            return;
        }
        const nextResults = normalizeRows(tab, json);
        const known = new Set(
            results.map((result) => `${result.kind}:${result.id}`)
        );
        const appended = nextResults.filter(
            (result) => !known.has(`${result.kind}:${result.id}`)
        );
        const merged = [...results, ...appended];
        useMobileSearchStore
            .getState()
            .setResults(
                merged,
                offset + nextResults.length,
                json.length >= MOBILE_SEARCH_PAGE_SIZE
            );
    } catch (error) {
        console.debug('[mobile-search] load more failed:', error);
    } finally {
        useMobileSearchStore.getState().setLoadingMore(false);
    }
}

/** 切换搜索类型：有已提交关键词时用同一个关键词重查。 */
export function setMobileSearchTab(tab: MobileSearchTab): void {
    if (isMobileListPreviewMockActive()) {
        void loadMobileSearchPreviewMock(tab);
        return;
    }
    const store = useMobileSearchStore.getState();
    if (store.tab === tab) {
        return;
    }
    store.setTab(tab);
    if (store.query) {
        void runMobileSearch(store.query, tab);
    } else {
        store.setResults([], 0, false);
        store.setStatus('idle');
    }
}

/** 清空搜索（输入框清空 / 离开页面）。 */
export function clearMobileSearch(): void {
    requestSeq += 1;
    const store = useMobileSearchStore.getState();
    store.setQuery('');
    store.setResults([], 0, false);
    store.setStatus('idle');
}
