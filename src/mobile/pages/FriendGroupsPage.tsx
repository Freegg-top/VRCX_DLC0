import { RefreshCwIcon, SearchIcon, ServerOffIcon, XIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';

import { cn } from '@/lib/utils';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useSecondaryFriendRosterStore } from '@/state/secondaryFriendRosterStore';
import { Spinner } from '@/ui/shadcn/spinner';

import { buildMobileMergedRoster } from '../components/accounts/mobileAccountScopeModel';
import { useMobileAccountScope } from '../components/accounts/useMobileAccountScope';
import {
    FRIEND_GROUP_MEMBER_ROW_HEIGHT,
    FriendGroupMemberPager,
    FriendGroupMemberRow,
    FriendGroupRow,
    getFriendGroupsRowHeight,
    type FriendGroupsListRow
} from '../components/friendgroups/FriendGroupRow';
import {
    clampPage,
    filterFriendGroups,
    memberPageSlice,
    memberTotalPages,
    sortFriendGroups,
    type FriendGroupsSort
} from '../components/friendgroups/friendGroupsModel';
import { FriendGroupsRefreshSheet } from '../components/friendgroups/FriendGroupsRefreshSheet';
import { SettingsFailure } from '../components/settings/SettingsPrimitives';
import { VirtualRowList } from '../components/VirtualRowList';
import {
    ensureMobileFriendGroupMemberCounts,
    getMobileFriendGroupMemberCounts,
    getMobileFriendGroups,
    loadMobileFriendGroups,
    refreshMobileFriendGroups
} from '../runtime/mobileFriendGroupsController';
import { useMobileAccountScopeStore } from '../state/mobileAccountScopeStore';
import { useMobileFriendGroupsStore } from '../state/mobileFriendGroupsStore';

/** 多账号 UI 不可见时用的空账号顺序（引用稳定，避免 memo 失效）。 */
const EMPTY_ACCOUNT_ORDER: readonly string[] = [];

/**
 * 好友分组页（推入页）。
 *
 * 页面是**账号绑定页面**：外壳在聚合态整页锁定，这里按**聚焦账号**读快照
 * （`ownerUserIds` 照桌面口径）并保存（`ownerUserId` = 聚焦账号）；聚焦的账号
 * 可能不是当前会话账号。
 *
 * 群组列表由「好友名册 ∩ 已保存的群组快照」重建；快照里没有的好友由控制器在
 * 后台 1 人/秒补拉并写回，可见群组的总成员数同样后台 1 群/秒补拉。
 */
export function FriendGroupsPage() {
    const { t } = useTranslation('mobile');
    const {
        status,
        error,
        snapshotError,
        version,
        memberCountsVersion,
        loading,
        fetchRunning,
        fetchDone,
        fetchTotal,
        rateLimited
    } = useMobileFriendGroupsStore(
        useShallow((state) => ({
            status: state.status,
            error: state.error,
            snapshotError: state.snapshotError,
            version: state.version,
            memberCountsVersion: state.memberCountsVersion,
            loading: state.loading,
            fetchRunning: state.fetchRunning,
            fetchDone: state.fetchDone,
            fetchTotal: state.fetchTotal,
            rateLimited: state.rateLimited
        }))
    );
    const scope = useMobileAccountScope();
    const [search, setSearch] = useState('');
    const [sort, setSort] = useState<FriendGroupsSort>('friends');
    const [expandedIds, setExpandedIds] = useState<Set<string>>(
        () => new Set()
    );
    const [memberPages, setMemberPages] = useState<Map<string, number>>(
        () => new Map()
    );
    const [refreshOpen, setRefreshOpen] = useState(false);

    // 当前视角账号的名册（聚合态外壳已锁，这里只会是单账号 / 聚焦）。
    const {
        friendsById,
        onlineIds,
        activeIds,
        offlineIds,
        rosterUserId,
        rosterStatus
    } = useFriendRosterStore(
        useShallow((state) => ({
            friendsById: state.friendsById,
            onlineIds: state.onlineIds,
            activeIds: state.activeIds,
            offlineIds: state.offlineIds,
            rosterUserId: state.currentUserId,
            rosterStatus: state.loadStatus
        }))
    );
    const rostersByOwner = useMobileAccountScopeStore(
        (state) => state.rostersByOwner
    );
    const liveRowsByOwner = useSecondaryFriendRosterStore(
        (state) => state.rostersByOwner
    );

    const merged = useMemo(
        () =>
            buildMobileMergedRoster({
                activeUserId: rosterUserId || scope.activeUserId,
                friendsById,
                onlineIds,
                activeIds,
                offlineIds,
                orderedFriendIds: [...onlineIds, ...activeIds, ...offlineIds],
                accountOrder: scope.multiAccountUi
                    ? scope.order
                    : EMPTY_ACCOUNT_ORDER,
                rostersByOwner,
                liveRowsByOwner,
                isOwnerOnline: scope.isOwnerOnline,
                isOwnerExplicitlyOffline: scope.isOwnerExplicitlyOffline,
                focusedUserId: scope.focusedUserId
            }),
        [
            activeIds,
            friendsById,
            liveRowsByOwner,
            offlineIds,
            onlineIds,
            rostersByOwner,
            rosterUserId,
            scope.activeUserId,
            scope.focusedUserId,
            scope.isOwnerExplicitlyOffline,
            scope.isOwnerOnline,
            scope.multiAccountUi,
            scope.order
        ]
    );

    const rosterNames = useMemo(() => {
        const names = new Map<string, string>();
        for (const friend of Object.values(merged.friendsById)) {
            const id = String(friend?.id ?? '').trim();
            if (id) {
                names.set(id, String(friend.displayName ?? '').trim() || id);
            }
        }
        return names;
    }, [merged.friendsById]);
    const rosterNamesRef = useRef(rosterNames);
    useEffect(() => {
        rosterNamesRef.current = rosterNames;
    }, [rosterNames]);

    // 聚焦 / 会话账号变化：清掉展开态，按新范围重读快照。
    const scopeKey = `${scope.mode}\u0000${scope.focusedUserId ?? ''}\u0000${scope.activeUserId}`;
    useEffect(() => {
        setSearch('');
        setSort('friends');
        setExpandedIds(new Set());
        setMemberPages(new Map());
    }, [scopeKey]);

    // 首次进入 / 范围变化读快照；名册首次就绪时再读一次（刚启动就打开本页时
    // 成员才能对上名字）。同一个「范围 + 名册状态」只读一次。
    const rosterReady = rosterStatus === 'ready';
    const loadedKeyRef = useRef('');
    useEffect(() => {
        const key = `${scopeKey}\u0000${rosterReady ? 'ready' : 'pending'}`;
        if (loadedKeyRef.current === key) {
            return;
        }
        loadedKeyRef.current = key;
        void loadMobileFriendGroups(rosterNamesRef.current);
    }, [rosterReady, scopeKey]);

    // 群组列表与成员数是控制器里的模块级可变 Map：包一层快照，靠版本号重算。
    const groupsSnapshot = useMemo(
        () => ({
            version,
            entries: [...getMobileFriendGroups().values()]
        }),
        [version]
    );
    const memberCountsSnapshot = useMemo(
        () => ({
            version: memberCountsVersion,
            counts: new Map(getMobileFriendGroupMemberCounts())
        }),
        [memberCountsVersion]
    );
    const entries = groupsSnapshot.entries;
    const memberCounts = memberCountsSnapshot.counts;

    const sortedGroups = useMemo(
        () => sortFriendGroups(entries, sort, memberCounts),
        [entries, memberCounts, sort]
    );
    const filteredGroups = useMemo(
        () => filterFriendGroups(sortedGroups, search),
        [search, sortedGroups]
    );

    // 可见群组的总人数后台补拉（控制器里是单例队列，已取过的群组不重复请求）。
    useEffect(() => {
        ensureMobileFriendGroupMemberCounts(filteredGroups);
    }, [filteredGroups]);

    const listRows = useMemo<FriendGroupsListRow[]>(() => {
        const next: FriendGroupsListRow[] = [];
        for (const entry of filteredGroups) {
            const expanded = expandedIds.has(entry.id);
            next.push({
                kind: 'group',
                key: `group:${entry.id}`,
                entry,
                expanded,
                memberCount: memberCounts.get(entry.id) ?? 0
            });
            if (!expanded) {
                continue;
            }
            const pages = memberTotalPages(entry);
            const page = clampPage(memberPages.get(entry.id) ?? 1, pages);
            const members = memberPageSlice(entry, page);
            if (!members.length) {
                next.push({
                    kind: 'empty',
                    key: `empty:${entry.id}`,
                    groupId: entry.id
                });
                continue;
            }
            for (const member of members) {
                next.push({
                    kind: 'member',
                    key: `member:${entry.id}:${member.userId}`,
                    groupId: entry.id,
                    member
                });
            }
            if (pages > 1) {
                next.push({
                    kind: 'pager',
                    key: `pager:${entry.id}`,
                    groupId: entry.id,
                    page,
                    total: pages
                });
            }
        }
        return next;
    }, [expandedIds, filteredGroups, memberCounts, memberPages]);

    const toggleExpand = useCallback((groupId: string) => {
        setExpandedIds((previous) => {
            const next = new Set(previous);
            if (next.has(groupId)) {
                next.delete(groupId);
            } else {
                next.add(groupId);
            }
            return next;
        });
    }, []);

    const setMemberPage = useCallback((groupId: string, page: number) => {
        setMemberPages((previous) => {
            const next = new Map(previous);
            next.set(groupId, page);
            return next;
        });
    }, []);

    const handleConfirmRefresh = useCallback(() => {
        setRefreshOpen(false);
        setExpandedIds(new Set());
        setMemberPages(new Map());
        refreshMobileFriendGroups(rosterNamesRef.current);
    }, []);

    const accountLabel = scope.focusedAccount?.displayName || '';
    const hasOwner = Boolean(scope.activeUserId);
    const isLoading =
        status === 'loading' ||
        (loading && !entries.length) ||
        // 控制器在首帧之后才会落到具体状态：有账号时这一帧按加载态处理。
        (status === 'idle' && hasOwner);

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="border-border flex shrink-0 flex-col gap-2 border-b px-3 py-2">
                <p className="text-muted-foreground text-xs leading-relaxed">
                    {t('friendgroups.description')}
                </p>
                {accountLabel ? (
                    <p className="text-muted-foreground text-xs">
                        {t('friendgroups.account_label', {
                            name: accountLabel
                        })}
                    </p>
                ) : null}
                <div className="flex items-center gap-2">
                    <div className="relative flex min-w-0 flex-1 items-center">
                        <SearchIcon className="text-muted-foreground pointer-events-none absolute left-3 size-4" />
                        <input
                            type="search"
                            value={search}
                            onChange={(event) => setSearch(event.target.value)}
                            placeholder={t('friendgroups.search_placeholder')}
                            aria-label={t('friendgroups.search_placeholder')}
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
                        aria-label={t('friendgroups.refresh')}
                        disabled={fetchRunning || loading}
                        onClick={() => setRefreshOpen(true)}
                        className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)] disabled:opacity-60"
                    >
                        {fetchRunning ? (
                            <Spinner className="size-5" />
                        ) : (
                            <RefreshCwIcon className="size-5" />
                        )}
                    </button>
                </div>
                <div
                    role="group"
                    aria-label={t('friendgroups.sort_label')}
                    className="flex items-center gap-2"
                >
                    {(['friends', 'members'] as const).map((option) => (
                        <button
                            key={option}
                            type="button"
                            aria-pressed={sort === option}
                            onClick={() => setSort(option)}
                            className={cn(
                                'min-h-11 rounded-full border px-4 text-sm',
                                sort === option
                                    ? 'border-primary bg-primary text-primary-foreground'
                                    : 'border-border text-muted-foreground active:bg-[var(--state-pressed-surface)]'
                            )}
                        >
                            {t(`friendgroups.sort_${option}`)}
                        </button>
                    ))}
                    <span className="text-muted-foreground ml-auto min-w-0 truncate text-xs">
                        {filteredGroups.length
                            ? t('friendgroups.count', {
                                  count: filteredGroups.length
                              })
                            : ''}
                    </span>
                </div>
            </div>

            {fetchRunning ? (
                <p className="text-muted-foreground border-border shrink-0 border-b px-3 py-1.5 text-xs">
                    {t('friendgroups.fetch_progress', {
                        done: fetchDone,
                        total: fetchTotal
                    })}
                </p>
            ) : null}
            {rateLimited ? (
                <p
                    role="status"
                    className="text-muted-foreground border-border shrink-0 border-b px-3 py-1.5 text-xs"
                >
                    {t('friendgroups.rate_limited')}
                </p>
            ) : null}
            {snapshotError && status !== 'error' ? (
                <div className="border-border shrink-0 border-b px-3 py-1.5">
                    <SettingsFailure
                        message={t('friendgroups.snapshot_error')}
                        detail={snapshotError}
                        tone="muted"
                    />
                </div>
            ) : null}

            {status === 'host-unavailable' ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                    <ServerOffIcon className="size-7" />
                    <p className="text-foreground text-base font-medium">
                        {t('friendgroups.host_unavailable')}
                    </p>
                    <p className="max-w-sm text-sm leading-relaxed">
                        {t('friendgroups.host_unavailable_hint')}
                    </p>
                </div>
            ) : !hasOwner ? (
                <div className="text-muted-foreground flex flex-1 items-center justify-center px-6 text-center">
                    <p className="text-sm">{t('friendgroups.not_signed_in')}</p>
                </div>
            ) : status === 'error' && !entries.length ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
                    <SettingsFailure
                        message={t('friendgroups.error')}
                        detail={error}
                    />
                    <button
                        type="button"
                        onClick={() =>
                            void loadMobileFriendGroups(rosterNamesRef.current)
                        }
                        className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        {t('friendgroups.retry')}
                    </button>
                </div>
            ) : isLoading && !entries.length ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-3">
                    <Spinner className="size-6" />
                    <p className="text-sm">{t('friendgroups.loading')}</p>
                </div>
            ) : (
                <VirtualRowList
                    rows={listRows}
                    getRowHeight={getFriendGroupsRowHeight}
                    getRowKey={(row) => row.key}
                    ariaLabel={t('friendgroups.title')}
                    renderRow={(row) => {
                        if (row.kind === 'group') {
                            return (
                                <FriendGroupRow
                                    entry={row.entry}
                                    expanded={row.expanded}
                                    memberCount={row.memberCount}
                                    onToggle={toggleExpand}
                                />
                            );
                        }
                        if (row.kind === 'member') {
                            return <FriendGroupMemberRow member={row.member} />;
                        }
                        if (row.kind === 'pager') {
                            return (
                                <FriendGroupMemberPager
                                    page={row.page}
                                    total={row.total}
                                    onChange={(page) =>
                                        setMemberPage(row.groupId, page)
                                    }
                                />
                            );
                        }
                        return (
                            <div
                                style={{
                                    height: FRIEND_GROUP_MEMBER_ROW_HEIGHT
                                }}
                                className="text-muted-foreground flex h-full w-full items-center pr-3 pl-16 text-xs"
                            >
                                {t('friendgroups.no_members')}
                            </div>
                        );
                    }}
                    emptyState={
                        <div className="text-muted-foreground flex flex-1 items-center justify-center px-6 text-center">
                            <p className="text-sm leading-relaxed">
                                {t('friendgroups.empty')}
                            </p>
                        </div>
                    }
                />
            )}

            <FriendGroupsRefreshSheet
                open={refreshOpen}
                friendCount={rosterNames.size}
                pending={fetchRunning}
                onCancel={() => setRefreshOpen(false)}
                onConfirm={handleConfirmRefresh}
            />
        </div>
    );
}
