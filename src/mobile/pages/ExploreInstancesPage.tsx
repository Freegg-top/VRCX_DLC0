import { RefreshCwIcon, ServerOffIcon, TelescopeIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useShallow } from 'zustand/react/shallow';

import { presenceLiveInstanceTag, presenceOf } from '@/domain/friends/presence';
import { isRecord } from '@/shared/utils/record';
import { Spinner } from '@/ui/shadcn/spinner';

import { MobileAccountBoundLockedState } from '../components/accounts/MobileAccountBoundLockedState';
import { ExploreEvents } from '../components/explore/ExploreEvents';
import { ExploreInstanceCard } from '../components/explore/ExploreInstanceCard';
import {
    buildFriendNamesByLocation,
    isEventShelf,
    isInstanceShelf,
    type MobileExploreEventRecord,
    type MobileExploreInstanceRecord
} from '../components/explore/exploreInstancesModel';
import { ExploreShelfTabs } from '../components/explore/ExploreShelfTabs';
import { useMobileAccountBoundRoster } from '../components/friendworlds/useMobileAccountBoundRoster';
import { SettingsFailure } from '../components/settings/SettingsPrimitives';
import {
    loadMobileExploreShelf,
    refreshMobileExploreShelf,
    resetMobileExploreInstances,
    selectMobileExploreShelf,
    showMoreMobileExploreShelf,
    startMobileExplore,
    toggleMobileExploreEventFollow
} from '../runtime/mobileExploreInstancesController';
import { useMobileExploreInstancesStore } from '../state/mobileExploreInstancesStore';

/**
 * 「探索实例」（移动端，推入页）。
 *
 * 桌面是「货架页签条 + 刷新 + 副标题 + 实例卡片网格 / 活动时间线 + 加载更多」；
 * 手机上按同一套机制改成单列卡片：
 * - 货架 / 标签切换：四个静态货架（探索 / 活跃实例 / 正在进行的活动 / 即将开始的活动），
 *   切页签懒加载，已加载过不重复请求；
 * - 实例卡片：缩略图 + 世界名点进世界页，其余信息点进实例页（卡片上**没有进房动作**）；
 * - 活动区块：按开始时间归组 + 关注 / 取消关注；
 * - 分页：实例货架客户端分页，活动货架按 `calendar/discover` 的游标追加；
 * - 失败口径：刷新失败保留已加载的行 + 顶部一行失败提示；首次加载就失败才整页失败态。
 *
 * 账号绑定页面：聚合态整页锁定（外壳 + 这里兜底），聚焦后只看聚焦账号看到的内容。
 */
function friendLocation(friend: unknown): string {
    const presence = presenceOf(friend);
    return presence
        ? presenceLiveInstanceTag(presence, { preferTraveling: false })
        : '';
}

function friendName(friend: unknown): string {
    if (!isRecord(friend)) {
        return '';
    }
    return (
        (typeof friend.displayName === 'string' && friend.displayName.trim()) ||
        (typeof friend.username === 'string' && friend.username.trim()) ||
        (typeof friend.id === 'string' ? friend.id : '')
    );
}

export function ExploreInstancesPage() {
    const { t } = useTranslation('mobile');
    const navigate = useNavigate();
    const { owner, friendsById } = useMobileAccountBoundRoster();
    const {
        status,
        error,
        entries,
        activeShelfId,
        categories,
        vibes,
        refreshing,
        followBusyEventIds,
        followError
    } = useMobileExploreInstancesStore(
        useShallow((state) => ({
            status: state.status,
            error: state.error,
            entries: state.entries,
            activeShelfId: state.activeShelfId,
            categories: state.categories,
            vibes: state.vibes,
            refreshing: state.refreshing,
            followBusyEventIds: state.followBusyEventIds,
            followError: state.followError
        }))
    );

    // 进页面：补一次分类 / 氛围 + 懒加载当前货架（已加载过不重复请求）。
    useEffect(() => {
        void startMobileExplore();
    }, []);

    // 取数账号变了（聚焦切换 / 换会话账号）：上一个视角的货架内容全部作废。
    const ownerRef = useRef(owner.ownerUserId);
    useEffect(() => {
        if (ownerRef.current === owner.ownerUserId) {
            return;
        }
        ownerRef.current = owner.ownerUserId;
        resetMobileExploreInstances();
        void startMobileExplore();
    }, [owner.ownerUserId]);

    const instanceShelves = useMemo(
        () => entries.filter((entry) => isInstanceShelf(entry.shelf)),
        [entries]
    );
    const eventShelves = useMemo(
        () => entries.filter((entry) => isEventShelf(entry.shelf)),
        [entries]
    );
    const activeEntry = useMemo(
        () =>
            entries.find((entry) => entry.shelf.id === activeShelfId) ??
            entries[0] ??
            null,
        [activeShelfId, entries]
    );
    const friendNamesByLocation = useMemo(
        () =>
            buildFriendNamesByLocation(
                Object.values(friendsById),
                friendLocation,
                friendName
            ),
        [friendsById]
    );

    const visibleItems = useMemo(
        () =>
            activeEntry
                ? activeEntry.items.slice(0, activeEntry.visibleCount)
                : [],
        [activeEntry]
    );
    const hasMore = Boolean(
        activeEntry &&
        (activeEntry.items.length > activeEntry.visibleCount ||
            activeEntry.nextCursor)
    );

    const openInstance = useCallback(
        (location: string) => {
            navigate(`/instance?location=${encodeURIComponent(location)}`);
        },
        [navigate]
    );
    const openWorld = useCallback(
        (worldId: string) => {
            navigate(`/worlds/${encodeURIComponent(worldId)}`);
        },
        [navigate]
    );
    const openGroup = useCallback(
        (groupId: string) => {
            navigate(`/groups/${encodeURIComponent(groupId)}`);
        },
        [navigate]
    );
    const openUser = useCallback(
        (userId: string) => {
            navigate(`/friend/${encodeURIComponent(userId)}`);
        },
        [navigate]
    );

    if (owner.locked) {
        // 外壳已经整页锁定；这里只是兜底（页面被直接渲染时也不发命令、不显示别的账号的数据）。
        return <MobileAccountBoundLockedState reason="aggregate" />;
    }

    const busy = refreshing || Boolean(activeEntry?.isLoading);
    const hasItems = Boolean(activeEntry?.items.length);

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="border-border flex shrink-0 items-center gap-1 border-b px-3 py-2">
                <ExploreShelfTabs
                    instanceShelves={instanceShelves}
                    eventShelves={eventShelves}
                    activeShelfId={activeEntry?.shelf.id ?? activeShelfId}
                    onSelect={selectMobileExploreShelf}
                />
                <button
                    type="button"
                    aria-label={t('explore.refresh')}
                    disabled={busy}
                    onClick={() => void refreshMobileExploreShelf()}
                    className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                >
                    {busy ? (
                        <Spinner className="size-5" />
                    ) : (
                        <RefreshCwIcon className="size-5" />
                    )}
                </button>
            </div>

            {activeEntry ? (
                <p className="text-muted-foreground border-border shrink-0 border-b px-4 py-1.5 text-xs leading-relaxed">
                    {t(activeEntry.shelf.subtitleKey)}
                </p>
            ) : null}

            {status === 'error' && hasItems ? (
                <div className="border-border shrink-0 border-b px-3 py-1">
                    <SettingsFailure
                        message={t('explore.load_failed')}
                        detail={error}
                    />
                </div>
            ) : null}

            {followError ? (
                <div className="border-border shrink-0 border-b px-3 py-1">
                    <SettingsFailure
                        message={t('explore.event.follow_failed')}
                        detail={followError}
                    />
                </div>
            ) : null}

            <div className="mobile-scroll min-h-0 flex-1 px-3 py-3">
                {status === 'host-unavailable' ? (
                    <div className="text-muted-foreground flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
                        <ServerOffIcon className="size-7" />
                        <p className="text-foreground text-base font-medium">
                            {t('explore.host_unavailable')}
                        </p>
                        <p className="max-w-sm text-sm leading-relaxed">
                            {t('explore.host_unavailable_hint')}
                        </p>
                    </div>
                ) : !owner.ownerUserId ? (
                    <div className="text-muted-foreground flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
                        <TelescopeIcon className="size-7" />
                        <p className="text-sm">{t('explore.no_account')}</p>
                    </div>
                ) : !activeEntry ? (
                    <div className="text-muted-foreground flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
                        <TelescopeIcon className="size-7" />
                        <p className="text-sm">{t('explore.no_results')}</p>
                    </div>
                ) : (status === 'loading' || status === 'idle') && !hasItems ? (
                    <div className="text-muted-foreground flex flex-col items-center justify-center gap-3 py-12">
                        <Spinner className="size-6" />
                        <p className="text-sm">{t('explore.loading')}</p>
                    </div>
                ) : status === 'error' && !hasItems ? (
                    <div className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
                        <SettingsFailure
                            message={t('explore.load_failed')}
                            detail={error}
                        />
                        <button
                            type="button"
                            onClick={() =>
                                void loadMobileExploreShelf(
                                    activeEntry.shelf.id
                                )
                            }
                            className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                        >
                            {t('common.retry')}
                        </button>
                    </div>
                ) : !hasItems ? (
                    <div className="text-muted-foreground flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
                        <TelescopeIcon className="size-7" />
                        <p className="text-sm">{t('explore.no_results')}</p>
                    </div>
                ) : (
                    <div className="flex flex-col gap-3">
                        {isEventShelf(activeEntry.shelf) ? (
                            <ExploreEvents
                                events={
                                    visibleItems as MobileExploreEventRecord[]
                                }
                                busyEventIds={followBusyEventIds}
                                onToggleFollow={(event) => {
                                    void toggleMobileExploreEventFollow(event);
                                }}
                                onOpenGroup={openGroup}
                            />
                        ) : (
                            (visibleItems as MobileExploreInstanceRecord[]).map(
                                (instance) => (
                                    <ExploreInstanceCard
                                        key={instance.id}
                                        instance={instance}
                                        friendNames={
                                            friendNamesByLocation.get(
                                                instance.location
                                            ) ?? []
                                        }
                                        categories={categories}
                                        vibes={vibes}
                                        onOpenInstance={openInstance}
                                        onOpenWorld={openWorld}
                                        onOpenGroup={openGroup}
                                        onOpenUser={openUser}
                                    />
                                )
                            )
                        )}

                        <div className="flex justify-center pt-1">
                            {hasMore ? (
                                <button
                                    type="button"
                                    disabled={Boolean(activeEntry.isLoading)}
                                    onClick={() =>
                                        showMoreMobileExploreShelf(
                                            activeEntry.shelf.id
                                        )
                                    }
                                    className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                                >
                                    {activeEntry.isLoading
                                        ? t('explore.loading_more')
                                        : t('explore.show_more')}
                                </button>
                            ) : (
                                <span className="text-muted-foreground text-xs">
                                    {t('explore.all_loaded')}
                                </span>
                            )}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}

export default ExploreInstancesPage;
