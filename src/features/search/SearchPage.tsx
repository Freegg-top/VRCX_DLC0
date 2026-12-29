import { useEffect, useRef } from 'react';

import { AccountBoundPageGate } from '@/components/accounts/AccountBoundPageGate';
import { PageScaffold } from '@/components/layout/PageScaffold';
import { AvatarProviderSettingsDialog } from '@/components/search/AvatarProviderSettingsDialog';
import { cn } from '@/lib/utils';
import { useOwnerDataScopeKey } from '@/state/ownerDataScope';
import { Tabs } from '@/ui/shadcn/tabs';

import { SearchControlBand } from './components/SearchControlBand';
import { SearchHotTabPanel } from './components/SearchHotTabPanel';
import { SearchEmptyState } from './components/SearchResultParts';
import {
    SearchAvatarTabPanel,
    SearchGroupTabPanel,
    SearchUserTabPanel,
    SearchWorldTabPanel
} from './components/SearchTabPanels';
import { clearQuickSearchRequest, useSearchPageStore } from './searchPageStore';
import { useSearchPageController } from './useSearchPageController';

/**
 * 搜索页（账号绑定页面）。
 *
 * 搜索走远程 VRChat API，必须以某个确定账号的身份发起 —— 聚合态没有「以谁的身份」
 * 这个答案，所以整页不可用（门挡住，页面主体的 hooks / 查询全部不跑）；
 * 聚焦某个账号后显示该账号可用的搜索。路由与导航项保持可见可点。
 */
export function SearchPage({ embedded = false }: { embedded?: boolean } = {}) {
    return (
        <AccountBoundPageGate>
            <SearchPageContent embedded={embedded} />
        </AccountBoundPageGate>
    );
}

function SearchPageContent({ embedded }: { embedded: boolean }) {
    const { config, filters, results } = useSearchPageController();
    const { handleSearch } = results;
    // 视角账号换了：热门页签的实例列表与好友数都按账号读，整块重挂载后重拉。
    const ownerScopeKey = useOwnerDataScopeKey();
    const quickSearchRequest = useSearchPageStore(
        (state) => state.quickSearchRequest
    );
    const handledQuickSearchTokenRef = useRef<number | null>(null);
    useEffect(() => {
        if (!quickSearchRequest) {
            return;
        }
        if (handledQuickSearchTokenRef.current === quickSearchRequest.token) {
            return;
        }
        // handleSearch 读的是闭包里的搜索词 / 页签：必须等这一轮渲染真的拿到
        // 请求里的值（URL 上的页签、store 里的文字）再调，否则搜的是旧内容。
        if (
            filters.searchText !== quickSearchRequest.text ||
            filters.activeTab !== quickSearchRequest.tab
        ) {
            return;
        }
        handledQuickSearchTokenRef.current = quickSearchRequest.token;
        handleSearch();
        clearQuickSearchRequest(quickSearchRequest.token);
    }, [
        filters.activeTab,
        filters.searchText,
        handleSearch,
        quickSearchRequest
    ]);
    const searchedByTab: Record<string, boolean> = {
        user: results.hasUserSearched,
        world: results.hasWorldSearched,
        avatar: results.hasAvatarSearched,
        group: results.hasGroupSearched
    };
    const isLanding =
        filters.activeTab !== 'hot' && !searchedByTab[filters.activeTab];
    const avatarProviderConfigured =
        config.avatarProviderEnabled && Boolean(config.selectedAvatarProvider);
    const needsAvatarProvider =
        filters.activeTab === 'avatar' && !avatarProviderConfigured;

    return (
        <PageScaffold embedded={embedded} className="flex-1">
            <Tabs
                value={filters.activeTab}
                onValueChange={filters.setActiveTab}
                className="flex min-h-0 flex-1 flex-col"
            >
                <div
                    className={cn(
                        'flex min-h-0 flex-1 flex-col',
                        isLanding && 'justify-center'
                    )}
                >
                    <SearchControlBand
                        activeTab={filters.activeTab}
                        searchText={filters.searchText}
                        onSearchTextChange={filters.setSearchText}
                        onSearch={results.handleSearch}
                        onClearSearch={results.handleClearSearch}
                        viewOptions={{
                            avatarProviderList: config.avatarProviderList,
                            includeCommunityLabs: filters.includeCommunityLabs,
                            onAvatarProviderChange:
                                config.handleAvatarProviderChange,
                            onIncludeCommunityLabsChange:
                                filters.setIncludeCommunityLabs,
                            onOpenAvatarProviderSettings: () =>
                                config.setIsAvatarProviderDialogOpen(true),
                            onSearchUserSortByLastLoggedInChange:
                                filters.setSearchUserSortByLastLoggedIn,
                            onWorldCategoryChange:
                                results.handleWorldCategoryChange,
                            searchUserSortByLastLoggedIn:
                                filters.searchUserSortByLastLoggedIn,
                            selectedAvatarProvider:
                                config.selectedAvatarProvider,
                            selectedWorldCategory:
                                filters.selectedWorldCategory,
                            worldCategories: config.worldCategories
                        }}
                    />
                    {isLanding && needsAvatarProvider ? (
                        <div className="animate-in fade-in duration-200">
                            <SearchEmptyState
                                kind="avatar"
                                searched={false}
                                avatarProviderConfigured={false}
                                onClear={results.handleClearSearch}
                                onConfigureAvatarProvider={() =>
                                    config.setIsAvatarProviderDialogOpen(true)
                                }
                            />
                        </div>
                    ) : null}
                    {isLanding ? null : (
                        <div className="animate-in fade-in flex min-h-0 flex-1 flex-col duration-200">
                            <SearchUserTabPanel
                                isLoading={results.isUserLoading}
                                results={results.userResults}
                                languageOptionsMap={config.languageOptionsMap}
                                pagination={results.pagination}
                                searched={results.hasUserSearched}
                                onClear={results.handleClearSearch}
                            />
                            <SearchWorldTabPanel
                                isLoading={results.isWorldLoading}
                                results={results.worldResults}
                                pagination={results.pagination}
                                searched={results.hasWorldSearched}
                                onClear={results.handleClearSearch}
                            />
                            <SearchAvatarTabPanel
                                isLoading={results.isAvatarLoading}
                                results={results.avatarPageResults}
                                pagination={results.pagination}
                                searched={results.hasAvatarSearched}
                                avatarProviderConfigured={
                                    avatarProviderConfigured
                                }
                                onClear={results.handleClearSearch}
                                onConfigureAvatarProvider={() =>
                                    config.setIsAvatarProviderDialogOpen(true)
                                }
                            />
                            <SearchGroupTabPanel
                                isLoading={results.isGroupLoading}
                                results={results.groupResults}
                                pagination={results.pagination}
                                searched={results.hasGroupSearched}
                                onClear={results.handleClearSearch}
                            />
                            <SearchHotTabPanel
                                key={ownerScopeKey}
                                active={filters.activeTab === 'hot'}
                            />
                        </div>
                    )}
                </div>
            </Tabs>
            <AvatarProviderSettingsDialog
                open={config.isAvatarProviderDialogOpen}
                onOpenChange={config.setIsAvatarProviderDialogOpen}
                providerList={config.avatarProviderList}
                onConfigSaved={config.applyAvatarProviderConfig}
            />
        </PageScaffold>
    );
}
