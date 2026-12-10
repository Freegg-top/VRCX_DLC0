import { AccountBoundPageGate } from '@/components/accounts/AccountBoundPageGate';
import { PageScaffold } from '@/components/layout/PageScaffold';
import { Tabs, TabsContent } from '@/ui/shadcn/tabs';

import { FriendsLocationsToolbar } from './components/FriendsLocationsToolbar';
import { FriendsLocationsVirtualList } from './components/FriendsLocationsVirtualList';
import { isFriendsLocationsSegment } from './friendsLocationsConfig';
import { useFriendsLocationsPageController } from './useFriendsLocationsPageController';

/**
 * 好友位置页（账号绑定页面）。
 *
 * 聚合模式整页不可用（门挡住，页面主体的 hooks 全部不跑）；聚焦某个账号后
 * 显示**该账号**的好友位置。路由与导航项保持可见可点。
 */
export function FriendsLocationsPage({
    embedded = false
}: {
    embedded?: boolean;
} = {}) {
    return (
        <AccountBoundPageGate>
            <FriendsLocationsPageContent embedded={embedded} />
        </AccountBoundPageGate>
    );
}

function FriendsLocationsPageContent({ embedded }: { embedded: boolean }) {
    const { actions, derived, filters, load, preferences, runtime, scroll } =
        useFriendsLocationsPageController();

    return (
        <PageScaffold
            embedded={embedded}
            flushBottom={!embedded}
            className="friend-view flex-1"
        >
            <Tabs
                value={filters.activeSegment}
                onValueChange={(value) => {
                    if (isFriendsLocationsSegment(value)) {
                        filters.setActiveSegment(value);
                    }
                }}
                className="flex min-h-0 flex-1 flex-col gap-0"
            >
                <FriendsLocationsToolbar
                    segmentOptions={derived.segmentOptions}
                    searchQuery={filters.searchQuery}
                    showSameInstanceInOnline={
                        preferences.showSameInstanceInOnline
                    }
                    showFavoritesInOnline={preferences.showFavoritesInOnline}
                    density={preferences.density}
                    viewMode={preferences.viewMode}
                    onSearchQueryChange={filters.setSearchQuery}
                    onShowSameInstanceInOnlineChange={
                        preferences.changeShowSameInstanceInOnline
                    }
                    onShowFavoritesInOnlineChange={
                        preferences.changeShowFavoritesInOnline
                    }
                    onDensityChange={preferences.changeDensityPreference}
                    onViewModeChange={preferences.changeViewMode}
                />
                <TabsContent
                    value={filters.activeSegment}
                    className="flex min-h-0 flex-1 flex-col"
                >
                    {preferences.preferencesReady ? (
                        <FriendsLocationsVirtualList
                            derived={derived}
                            filters={filters}
                            load={load}
                            locationCommands={actions}
                            runtime={runtime}
                            scroll={scroll}
                        />
                    ) : null}
                </TabsContent>
            </Tabs>
        </PageScaffold>
    );
}
