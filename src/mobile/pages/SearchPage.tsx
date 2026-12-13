import { SearchIcon, ServerOffIcon, XIcon } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';

import { cn } from '@/lib/utils';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { Spinner } from '@/ui/shadcn/spinner';

import { useMobileAccountScope } from '../components/accounts/useMobileAccountScope';
import {
    MOBILE_SEARCH_TABS,
    type MobileSearchResult,
    type MobileSearchTab
} from '../components/search/searchResultModel';
import {
    getSearchRowHeight,
    SearchResultRow
} from '../components/search/SearchResultRow';
import { VirtualRowList } from '../components/VirtualRowList';
import {
    clearMobileSearch,
    loadMoreMobileSearchResults,
    runMobileSearch,
    setMobileSearchTab
} from '../runtime/searchController';
import { useMobileAccountScopeStore } from '../state/mobileAccountScopeStore';
import {
    MOBILE_SEARCH_MIN_QUERY_LENGTH,
    useMobileSearchStore
} from '../state/mobileSearchStore';

/** 输入停止多久后发请求（ms）。 */
const SEARCH_DEBOUNCE_MS = 350;
/** 「加载更多」尾行高度（px）。 */
const SEARCH_FOOTER_HEIGHT = 72;

type SearchListRow =
    | { kind: 'result'; key: string; result: MobileSearchResult }
    | { kind: 'footer'; key: 'footer' };

/**
 * 搜索页。
 *
 * 顶栏是大触控目标的输入框（48px 高、16px 字号，避免安卓聚焦时放大页面）
 * + 三段类型切换；结果走虚拟滚动，用户行整块可点进好友资料页，
 * 世界 / 群组这一波只给「结果卡片 + 关键信息」。
 *
 * 多账号：远端搜索（用户 / 世界 / 群组）对任何账号返回同样的公开结果，
 * 命令用当前会话的凭据发出即可 —— 聚合态与聚焦副号都能用，**不需要整页锁定**。
 * 唯一依赖账号的是用户结果上的「好友」标记（VRChat 载荷里的 `isFriend` 是
 * 当前会话账号的友谊），多账号范围下改按 owner 现算：
 * 聚合 = 任一账号名册里有他；聚焦副号 = 该账号自己的名册切片里有他。
 */
export function SearchPage() {
    const { t } = useTranslation('mobile');
    const { tab, status, error, results, hasMore, loadingMore } =
        useMobileSearchStore(
            useShallow((state) => ({
                tab: state.tab,
                status: state.status,
                error: state.error,
                results: state.results,
                hasMore: state.hasMore,
                loadingMore: state.loadingMore
            }))
        );
    const [draft, setDraft] = useState(
        () => useMobileSearchStore.getState().query
    );

    const {
        mode: scopeMode,
        focusedUserId,
        activeUserId,
        order
    } = useMobileAccountScope();
    const rostersByOwner = useMobileAccountScopeStore(
        (state) => state.rostersByOwner
    );
    const activeFriendsById = useFriendRosterStore(
        (state) => state.friendsById
    );

    // 多账号范围下「好友」标记按 owner 现算（VRChat 载荷里的 isFriend 是当前
    // 会话账号的友谊，合流 / 聚焦副号时不能照搬）。
    const scopedFriendIds = useMemo(() => {
        const focusedSecondary =
            scopeMode === 'focused' && focusedUserId !== activeUserId;
        if (scopeMode !== 'aggregate' && !focusedSecondary) {
            return null;
        }
        const ids = new Set<string>();
        const owners =
            scopeMode === 'aggregate' ? order : [focusedUserId ?? ''];
        if (scopeMode === 'aggregate') {
            for (const friendId of Object.keys(activeFriendsById)) {
                ids.add(friendId);
            }
        }
        for (const owner of owners) {
            const slice = owner ? rostersByOwner[owner] : undefined;
            if (slice) {
                for (const friendId of Object.keys(slice.rowsById)) {
                    ids.add(friendId);
                }
            }
        }
        return ids;
    }, [
        activeFriendsById,
        activeUserId,
        focusedUserId,
        order,
        rostersByOwner,
        scopeMode
    ]);

    const displayResults = useMemo(() => {
        if (!scopedFriendIds) {
            return results;
        }
        return results.map((result) =>
            result.kind === 'user'
                ? { ...result, isFriend: scopedFriendIds.has(result.id) }
                : result
        );
    }, [results, scopedFriendIds]);

    // 输入防抖：停手 350ms 才发请求；清空时直接回到未搜索态。
    useEffect(() => {
        const query = draft.trim();
        if (!query) {
            clearMobileSearch();
            return;
        }
        const timer = window.setTimeout(() => {
            void runMobileSearch(query);
        }, SEARCH_DEBOUNCE_MS);
        return () => window.clearTimeout(timer);
    }, [draft]);

    const listRows = useMemo<SearchListRow[]>(() => {
        const next: SearchListRow[] = displayResults.map((result) => ({
            kind: 'result',
            key: `${result.kind}:${result.id}`,
            result
        }));
        if (displayResults.length) {
            next.push({ kind: 'footer', key: 'footer' });
        }
        return next;
    }, [displayResults]);

    const trimmed = draft.trim();
    const tooShort =
        trimmed.length > 0 && trimmed.length < MOBILE_SEARCH_MIN_QUERY_LENGTH;

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="border-border flex shrink-0 flex-col gap-2 border-b px-3 py-2">
                <div className="relative flex items-center">
                    <SearchIcon className="text-muted-foreground pointer-events-none absolute left-3.5 size-5" />
                    <input
                        type="search"
                        value={draft}
                        onChange={(event) => setDraft(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                                void runMobileSearch(draft);
                            }
                        }}
                        placeholder={t('search.input_placeholder')}
                        aria-label={t('search.input_label')}
                        className="border-input bg-background placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/40 h-12 w-full rounded-full border pr-12 pl-10 text-base outline-none focus-visible:ring-3 [&::-webkit-search-cancel-button]:hidden"
                    />
                    {draft ? (
                        <button
                            type="button"
                            aria-label={t('search.clear')}
                            onClick={() => setDraft('')}
                            className="text-muted-foreground absolute right-1 flex size-11 items-center justify-center rounded-full"
                        >
                            <XIcon className="size-5" />
                        </button>
                    ) : null}
                </div>

                <div
                    role="tablist"
                    aria-label={t('search.tab_label')}
                    className="grid grid-cols-3 gap-1"
                >
                    {MOBILE_SEARCH_TABS.map((entry: MobileSearchTab) => (
                        <button
                            key={entry}
                            type="button"
                            role="tab"
                            aria-selected={tab === entry}
                            onClick={() => setMobileSearchTab(entry)}
                            className={cn(
                                'flex min-h-11 items-center justify-center rounded-full text-sm transition-colors',
                                tab === entry
                                    ? 'bg-primary text-primary-foreground font-medium'
                                    : 'border-border text-muted-foreground border active:bg-[var(--state-pressed-surface)]'
                            )}
                        >
                            {t(`search.tab.${entry}`)}
                        </button>
                    ))}
                </div>
            </div>

            {status === 'loading' ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-3">
                    <Spinner className="size-6" />
                    <p className="text-sm">{t('search.loading')}</p>
                </div>
            ) : status === 'host-unavailable' ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                    <ServerOffIcon className="size-7" />
                    <p className="text-foreground text-base font-medium">
                        {t('search.host_unavailable')}
                    </p>
                    <p className="max-w-sm text-sm leading-relaxed">
                        {t('search.host_unavailable_hint')}
                    </p>
                </div>
            ) : status === 'error' ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
                    <p className="text-sm">
                        {error
                            ? t('search.error_detail', { message: error })
                            : t('search.error')}
                    </p>
                    <button
                        type="button"
                        onClick={() => void runMobileSearch(draft)}
                        className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        {t('common.retry')}
                    </button>
                </div>
            ) : status === 'idle' ? (
                <div className="text-muted-foreground flex flex-1 items-center justify-center px-6 text-center">
                    <p className="text-sm">
                        {tooShort
                            ? t('search.hint_min_length', {
                                  count: MOBILE_SEARCH_MIN_QUERY_LENGTH
                              })
                            : t('search.hint')}
                    </p>
                </div>
            ) : (
                <VirtualRowList
                    rows={listRows}
                    getRowHeight={(row) =>
                        row.kind === 'result'
                            ? getSearchRowHeight(row.result)
                            : SEARCH_FOOTER_HEIGHT
                    }
                    getRowKey={(row) => row.key}
                    ariaLabel={t('search.title')}
                    renderRow={(row) =>
                        row.kind === 'result' ? (
                            <SearchResultRow result={row.result} />
                        ) : (
                            <div className="flex h-full items-center justify-center px-4">
                                {loadingMore ? (
                                    <span className="text-muted-foreground flex items-center gap-2 text-sm">
                                        <Spinner className="size-4" />
                                        {t('search.loading_more')}
                                    </span>
                                ) : hasMore ? (
                                    <button
                                        type="button"
                                        onClick={() =>
                                            void loadMoreMobileSearchResults()
                                        }
                                        className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                                    >
                                        {t('search.load_more')}
                                    </button>
                                ) : (
                                    <span className="text-muted-foreground text-xs">
                                        {t('search.all_loaded')}
                                    </span>
                                )}
                            </div>
                        )
                    }
                    emptyState={
                        <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-1 px-6 text-center">
                            <p className="text-sm">{t('search.empty')}</p>
                            <p className="text-xs">{t('search.empty_query')}</p>
                        </div>
                    }
                />
            )}
        </div>
    );
}
