import { GlobeIcon, RefreshCwIcon, ShuffleIcon } from 'lucide-react';
import { useEffect, useEffectEvent, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useMergedFriendRoster } from '@/components/accounts/useMergedFriendRoster';
import { EmptyState } from '@/components/layout/PageScaffold';
import type { FriendRecord } from '@/domain/friends/types';
import { userFacingErrorMessage } from '@/lib/errorDisplay';
import { toast } from '@/services/toastService';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { Button } from '@/ui/shadcn/button';
import { TabsContent } from '@/ui/shadcn/tabs';
import { ToggleGroup, ToggleGroupItem } from '@/ui/shadcn/toggle-group';

import {
    aggregateHotWorlds,
    groupFriendsByWorld,
    hotWorldIdOfFriend,
    loadHotInstances,
    loadRecentFriendCounts,
    type SearchHotMode,
    type SearchHotWorld
} from '../searchHotWorlds';
import {
    HotWorldCard,
    HotWorldHero,
    SearchLoadingState
} from './SearchResultParts';

const NO_FRIENDS: FriendRecord[] = [];

export function SearchHotTabPanel({ active }: { active: boolean }) {
    const { t } = useTranslation();
    const [mode, setMode] = useState<SearchHotMode>('active');
    const [results, setResults] = useState<
        Partial<Record<SearchHotMode, SearchHotWorld[]>>
    >({});
    const [loadingModes, setLoadingModes] = useState<
        Partial<Record<SearchHotMode, boolean>>
    >({});
    const [recentFriendCounts, setRecentFriendCounts] = useState<
        Partial<Record<SearchHotMode, Record<string, number>>>
    >({});
    // 搜索是账号绑定页面（聚合态整页被门挡住）：活跃账号的内存名册交给合并名册
    // 选择器，聚焦非活跃账号时它返回该账号自己的名册行 —— 否则热门世界卡片上的
    // 「好友在这里」永远画的是活跃账号的好友。
    const activeUserId = useFriendRosterStore((state) => state.currentUserId);
    const friendsById = useFriendRosterStore((state) => state.friendsById);
    const onlineIds = useFriendRosterStore((state) => state.onlineIds);
    const activeIds = useFriendRosterStore((state) => state.activeIds);
    const offlineIds = useFriendRosterStore((state) => state.offlineIds);
    const orderedFriendIds = useFriendRosterStore(
        (state) => state.orderedFriendIds
    );
    const roster = useMergedFriendRoster({
        activeUserId,
        friendsById,
        onlineIds,
        activeIds,
        offlineIds,
        orderedFriendIds
    });
    const friendsInWorlds = useMemo<FriendRecord[]>(() => {
        if (!active) {
            return NO_FRIENDS;
        }
        const friends: FriendRecord[] = [];
        for (const friendId of roster.onlineIds) {
            const friend = roster.friendsById[friendId];
            if (friend && hotWorldIdOfFriend(friend)) {
                friends.push(friend);
            }
        }
        return friends;
    }, [active, roster]);
    const friendsByWorld = useMemo(
        () => groupFriendsByWorld(friendsInWorlds),
        [friendsInWorlds]
    );
    const worlds = results[mode] ?? [];
    const recentCounts = recentFriendCounts[mode] ?? {};
    const [heroWorld, ...gridWorlds] = worlds;
    const loading = loadingModes[mode] === true;

    async function loadWorlds(nextMode: SearchHotMode) {
        setLoadingModes((current) => ({ ...current, [nextMode]: true }));
        try {
            const instances = await loadHotInstances(nextMode);
            const aggregated = aggregateHotWorlds(instances);
            setResults((current) => ({
                ...current,
                [nextMode]: aggregated
            }));
            loadRecentFriendCounts(aggregated)
                .then((counts) => {
                    setRecentFriendCounts((current) => ({
                        ...current,
                        [nextMode]: counts
                    }));
                })
                .catch(() => undefined);
        } catch (error) {
            toast.add({
                type: 'error',
                title: userFacingErrorMessage(
                    error,
                    t('view.search.toast.failed_to_load_hot_worlds')
                )
            });
        } finally {
            setLoadingModes((current) => ({ ...current, [nextMode]: false }));
        }
    }

    const loadVisibleWorlds = useEffectEvent(() => {
        if (!results[mode] && !loadingModes[mode]) {
            loadWorlds(mode);
        }
    });

    useEffect(() => {
        if (active) {
            loadVisibleWorlds();
        }
    }, [active, mode]);

    return (
        <TabsContent
            value="hot"
            keepMounted
            className="relative m-0 flex min-h-0 flex-1 flex-col data-hidden:hidden"
        >
            <div className="flex flex-wrap items-center gap-3 px-1 pb-3">
                <ToggleGroup
                    variant="default"
                    size="sm"
                    value={[mode]}
                    onValueChange={(nextValue) => {
                        if (
                            nextValue[0] === 'active' ||
                            nextValue[0] === 'discover'
                        ) {
                            setMode(nextValue[0]);
                        }
                    }}
                >
                    <ToggleGroupItem value="active">
                        {t('view.search.hot.active')}
                    </ToggleGroupItem>
                    <ToggleGroupItem value="discover">
                        {t('view.search.hot.discover')}
                    </ToggleGroupItem>
                </ToggleGroup>
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="ms-auto"
                    disabled={loading}
                    onClick={() => {
                        loadWorlds(mode);
                    }}
                >
                    {mode === 'discover' ? (
                        <ShuffleIcon data-icon="inline-start" />
                    ) : (
                        <RefreshCwIcon data-icon="inline-start" />
                    )}
                    {mode === 'discover'
                        ? t('view.search.hot.shuffle')
                        : t('common.actions.refresh')}
                </Button>
            </div>
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-1">
                {loading ? (
                    <SearchLoadingState />
                ) : heroWorld ? (
                    <div className="flex flex-col gap-4">
                        <HotWorldHero
                            entry={heroWorld}
                            friends={
                                friendsByWorld.get(heroWorld.world.id) ?? []
                            }
                            recentFriendCount={
                                recentCounts[heroWorld.world.id] ?? 0
                            }
                        />
                        {gridWorlds.length > 0 ? (
                            <div className="grid [grid-template-columns:repeat(auto-fill,minmax(220px,1fr))] gap-4">
                                {gridWorlds.map((entry) => (
                                    <HotWorldCard
                                        key={entry.world.id}
                                        entry={entry}
                                        friends={
                                            friendsByWorld.get(
                                                entry.world.id
                                            ) ?? []
                                        }
                                        recentFriendCount={
                                            recentCounts[entry.world.id] ?? 0
                                        }
                                    />
                                ))}
                            </div>
                        ) : null}
                    </div>
                ) : (
                    <EmptyState
                        variant="panel"
                        icon={GlobeIcon}
                        title={t('view.search.hot.empty')}
                    />
                )}
            </div>
        </TabsContent>
    );
}
