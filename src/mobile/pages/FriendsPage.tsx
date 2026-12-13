import { SearchIcon, UserRoundSearchIcon, XIcon } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';

import type { FriendRecord } from '@/domain/friends/types';
import { cn } from '@/lib/utils';
import type { AccountIdentity } from '@/shared/accounts/identity';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSecondaryFriendRosterStore } from '@/state/secondaryFriendRosterStore';
import { useSessionStore } from '@/state/sessionStore';
import { Spinner } from '@/ui/shadcn/spinner';

import {
    buildMobileMergedRoster,
    resolveOwnerIdentities
} from '../components/accounts/mobileAccountScopeModel';
import { MobileScopedFriendRow } from '../components/accounts/MobileScopedFriendRow';
import { useMobileAccountScope } from '../components/accounts/useMobileAccountScope';
import {
    FRIEND_ROW_HEIGHT,
    FRIEND_SECTION_HEADER_HEIGHT,
    FriendRow
} from '../components/FriendRow';
import { FriendProfileLoadBar } from '../components/friends/FriendProfileLoadBar';
import { VirtualRowList } from '../components/VirtualRowList';
import {
    startMobileFriendProfileLoad,
    syncMobileFriendProfileLoad
} from '../runtime/mobileFriendProfileController';
import { syncMobileFriendRosterIfStale } from '../runtime/mobileFriendRosterController';
import { useMobileAccountScopeStore } from '../state/mobileAccountScopeStore';

type FriendSectionId = 'online' | 'active' | 'offline';

type FriendsListRow =
    | { kind: 'header'; key: string; section: FriendSectionId; count: number }
    | {
          kind: 'friend';
          key: string;
          friend: FriendRecord;
          ownerIdentities: readonly AccountIdentity[];
      };

const SECTION_LABEL_KEYS: Record<FriendSectionId, string> = {
    online: 'friends.online',
    active: 'friends.active',
    offline: 'friends.offline'
};

/** 多账号 UI 不可见时用的空账号顺序（引用稳定，避免 memo 失效）。 */
const EMPTY_ACCOUNT_ORDER: readonly string[] = [];

function getRowHeight(row: FriendsListRow): number {
    return row.kind === 'header'
        ? FRIEND_SECTION_HEADER_HEIGHT
        : FRIEND_ROW_HEIGHT;
}

function getRowKey(row: FriendsListRow): string {
    return row.key;
}

function matchesQuery(friend: FriendRecord, query: string): boolean {
    if (!query) {
        return true;
    }
    return (
        String(friend.displayName ?? '')
            .toLowerCase()
            .includes(query) ||
        String(friend.username ?? '')
            .toLowerCase()
            .includes(query)
    );
}

function SectionHeader({
    section,
    count
}: {
    section: FriendSectionId;
    count: number;
}) {
    const { t } = useTranslation('mobile');
    return (
        <div className="bg-muted/40 text-muted-foreground flex h-full items-center justify-between px-4 text-xs font-medium">
            <span>{t(SECTION_LABEL_KEYS[section])}</span>
            <span>{t('friends.count', { count })}</span>
        </div>
    );
}

/**
 * 好友页。
 *
 * 单账号 / 聚焦活跃账号：原样渲染内存名册（与今天逐字节一致）。
 * 聚合态：跨账号合流（`buildMobileMergedRoster`，与桌面同口径：同名好友按 presence
 * 档位决胜只出一行），每行带账号标识；聚焦副号：只看该账号自己的落库名册切片，
 * 切片缺失时是空名册（绝不回退合流）。
 */
export function FriendsPage() {
    const { t } = useTranslation('mobile');
    const [search, setSearch] = useState('');
    const {
        onlineIds,
        activeIds,
        offlineIds,
        friendsById,
        loadStatus,
        rosterUserId
    } = useFriendRosterStore(
        useShallow((state) => ({
            onlineIds: state.onlineIds,
            activeIds: state.activeIds,
            offlineIds: state.offlineIds,
            friendsById: state.friendsById,
            loadStatus: state.loadStatus,
            rosterUserId: state.currentUserId
        }))
    );
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const isLoggedIn = useSessionStore((state) => state.isLoggedIn);
    const sessionPhase = useSessionStore((state) => state.sessionPhase);
    const profileLoadStatus = useRuntimeStore(
        (state) => state.friendProfileLoad.status
    );
    const scope = useMobileAccountScope();
    const rostersByOwner = useMobileAccountScopeStore(
        (state) => state.rostersByOwner
    );
    // 第二通道的实时好友补丁（带 ownerUserId 的 realtimeFriendProjection）落在这里：
    // 有实时行时压过落库行的「最后已知状态」。
    const liveRowsByOwner = useSecondaryFriendRosterStore(
        (state) => state.rostersByOwner
    );
    const scopeHydrated = useMobileAccountScopeStore((state) => state.hydrated);

    // 名册就绪后按「本地是否缺资料」决定要不要自动补全一次
    // （缺资料的好友占比超过阈值才触发；已补过一轮的会话内不重复触发）。
    useEffect(() => {
        syncMobileFriendProfileLoad();
    }, [currentUserId, isLoggedIn, sessionPhase, loadStatus]);

    // 进入好友页时对一次名册：本地好友日志里有、内存名册里没有的人
    // （典型：刚接受的好友请求走了后端兜底落库路径）→ 取一次基线补齐。
    // 探测是本地读；没有落后就什么都不做，不做轮询。
    useEffect(() => {
        if (loadStatus === 'ready') {
            void syncMobileFriendRosterIfStale();
        }
    }, [currentUserId, isLoggedIn, sessionPhase, loadStatus]);

    const accountOrder = scope.multiAccountUi
        ? scope.order
        : EMPTY_ACCOUNT_ORDER;
    const activeUserId = rosterUserId || scope.activeUserId;

    const merged = useMemo(
        () =>
            buildMobileMergedRoster({
                activeUserId,
                friendsById,
                onlineIds,
                activeIds,
                offlineIds,
                orderedFriendIds: [...onlineIds, ...activeIds, ...offlineIds],
                accountOrder,
                rostersByOwner,
                liveRowsByOwner,
                isOwnerOnline: scope.isOwnerOnline,
                isOwnerExplicitlyOffline: scope.isOwnerExplicitlyOffline,
                focusedUserId: scope.focusedUserId
            }),
        [
            accountOrder,
            activeIds,
            activeUserId,
            friendsById,
            liveRowsByOwner,
            offlineIds,
            onlineIds,
            rostersByOwner,
            scope.focusedUserId,
            scope.isOwnerExplicitlyOffline,
            scope.isOwnerOnline
        ]
    );

    const accountNamesById = useMemo(() => {
        const names: Record<string, string> = {};
        for (const account of scope.accounts) {
            names[account.userId] = account.displayName;
        }
        return names;
    }, [scope.accounts]);

    const query = search.trim().toLowerCase();

    const rows = useMemo(() => {
        const sections: Array<[FriendSectionId, string[]]> = [
            ['online', merged.onlineIds],
            ['active', merged.activeIds],
            ['offline', merged.offlineIds]
        ];
        const next: FriendsListRow[] = [];
        for (const [section, ids] of sections) {
            const friends = ids
                .map((id) => merged.friendsById[id])
                .filter(
                    (friend): friend is FriendRecord =>
                        Boolean(friend) && matchesQuery(friend, query)
                );
            if (!friends.length) {
                continue;
            }
            next.push({
                kind: 'header',
                key: `header:${section}`,
                section,
                count: friends.length
            });
            for (const friend of friends) {
                next.push({
                    kind: 'friend',
                    key: `friend:${section}:${friend.id}`,
                    friend,
                    ownerIdentities: resolveOwnerIdentities({
                        owners: merged.ownersByFriendId?.[friend.id],
                        order: scope.order,
                        identitiesById: scope.identitiesById
                    })
                });
            }
        }
        return next;
    }, [merged, query, scope.identitiesById, scope.order]);

    // 账号范围还没水合完（多账号？聚合？）时先不渲染列表：
    // 否则会先闪一下单账号名册，再切成合流。
    const isLoading =
        rows.length === 0 && (loadStatus === 'running' || !scopeHydrated);
    const isError = loadStatus === 'error' && rows.length === 0;
    const profileLoadRunning =
        profileLoadStatus === 'running' || profileLoadStatus === 'cancelling';

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="border-border shrink-0 border-b px-4 py-2">
                <div className="flex items-center gap-2">
                    <div className="relative flex min-w-0 flex-1 items-center">
                        <SearchIcon className="text-muted-foreground pointer-events-none absolute left-3 size-4" />
                        <input
                            type="search"
                            value={search}
                            onChange={(event) => setSearch(event.target.value)}
                            placeholder={t('friends.search_placeholder')}
                            aria-label={t('friends.search_placeholder')}
                            className="border-input bg-background placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/40 h-11 w-full rounded-full border pr-12 pl-9 text-base outline-none focus-visible:ring-3 [&::-webkit-search-cancel-button]:hidden"
                        />
                        {search ? (
                            <button
                                type="button"
                                aria-label={t('common.close')}
                                onClick={() => setSearch('')}
                                className="text-muted-foreground absolute right-0 flex size-11 items-center justify-center rounded-full"
                            >
                                <XIcon className="size-4" />
                            </button>
                        ) : null}
                    </div>
                    <button
                        type="button"
                        disabled={profileLoadRunning}
                        onClick={() => startMobileFriendProfileLoad()}
                        className="text-muted-foreground hover:text-foreground flex h-11 shrink-0 items-center gap-1 rounded-full px-2 text-xs disabled:opacity-50"
                    >
                        <UserRoundSearchIcon className="size-4" />
                        <span>{t('profile_load.manual')}</span>
                    </button>
                </div>
            </div>

            <FriendProfileLoadBar />

            {isLoading ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-3">
                    <Spinner className="size-6" />
                    <p className="text-sm">{t('friends.loading')}</p>
                </div>
            ) : isError ? (
                <div className="text-muted-foreground flex flex-1 items-center justify-center px-6">
                    <p className="text-sm">{t('friends.error')}</p>
                </div>
            ) : (
                <VirtualRowList
                    rows={rows}
                    getRowHeight={getRowHeight}
                    getRowKey={getRowKey}
                    ariaLabel={t('friends.title')}
                    renderRow={(row) =>
                        row.kind === 'header' ? (
                            <SectionHeader
                                section={row.section}
                                count={row.count}
                            />
                        ) : row.ownerIdentities.length ? (
                            <MobileScopedFriendRow
                                friend={row.friend}
                                ownerIdentities={row.ownerIdentities}
                                ownerLabel={(identity) =>
                                    accountNamesById[identity.userId] ??
                                    identity.abbreviation
                                }
                            />
                        ) : (
                            <FriendRow friend={row.friend} />
                        )
                    }
                    emptyState={
                        <div className="text-muted-foreground flex flex-1 items-center justify-center px-6">
                            <p className="text-sm">
                                {query
                                    ? t('friends.empty_filtered')
                                    : t('friends.empty')}
                            </p>
                        </div>
                    }
                    className={cn('px-0')}
                />
            )}
        </div>
    );
}
