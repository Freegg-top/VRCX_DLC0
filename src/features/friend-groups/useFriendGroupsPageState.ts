import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { openGroupDialog, openUserDialog } from '@/services/dialogService';
import { DEFAULT_TABLE_PAGE_SIZES } from '@/shared/constants/settings';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useModalStore } from '@/state/modalStore';
import {
    useFocusedAccountDisplayName,
    useOwnerDataScopeKey,
    useOwnerScopeKind
} from '@/state/ownerDataScope';
import { usePreferencesStore } from '@/state/preferencesStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import {
    ensureMemberCounts,
    getFriendGroupMemberCounts,
    getFriendGroups,
    loadFriendGroups,
    refreshFriendGroups,
    resetFriendGroups,
    useFriendGroupsStore
} from './friendGroupsEngine';
import {
    clampPage,
    filterFriendGroups,
    pageSlice,
    sortFriendGroups,
    totalPages,
    type FriendGroupsSort
} from './friendGroupsModel';

/** 群组列表默认每页 100（与旧版「显示更多」的初始容量一致）。 */
const DEFAULT_PAGE_SIZE = 100;

type ExpandState = {
    expanded: Set<string>;
    memberPages: Map<string, number>;
};

function resolveInitialPageSize(pageSizes: readonly number[]): number {
    if (pageSizes.includes(DEFAULT_PAGE_SIZE)) {
        return DEFAULT_PAGE_SIZE;
    }
    return pageSizes[pageSizes.length - 1] ?? DEFAULT_PAGE_SIZE;
}

function createExpandState(): ExpandState {
    return { expanded: new Set(), memberPages: new Map() };
}

export function useFriendGroupsPageState() {
    const { t } = useTranslation();
    const confirm = useModalStore((state) => state.confirm);
    const currentUserId =
        useRuntimeStore((state) => state.auth.currentUserId)?.trim() || '';
    const currentUserDisplayName =
        useRuntimeStore((state) => state.auth.currentUserDisplayName) || '';
    const friendsById = useFriendRosterStore((state) => state.friendsById);
    const isFriendsLoaded = useFriendRosterStore(
        (state) => state.loadStatus === 'ready'
    );
    const tablePageSizes = usePreferencesStore((state) => state.tablePageSizes);
    const pageSizes = useMemo(
        () =>
            tablePageSizes?.length
                ? [...tablePageSizes]
                : [...DEFAULT_TABLE_PAGE_SIZES],
        [tablePageSizes]
    );
    const store = useFriendGroupsStore();
    // 数据范围由仓储层决定（聚焦 = 该账号 / 聚合 = 全部账号）；
    // 页面在范围变化时重置单例并按新范围重读快照。
    const ownerScopeKey = useOwnerDataScopeKey();
    const ownerScopeKind = useOwnerScopeKind();
    const focusedAccountDisplayName = useFocusedAccountDisplayName();

    const [search, setSearchState] = useState('');
    const [sort, setSortState] = useState<FriendGroupsSort>('friends');
    const [pageNum, setPageNum] = useState(1);
    const [pageSize, setPageSize] = useState(() =>
        resolveInitialPageSize(pageSizes)
    );
    const [expandState, setExpandState] = useState(createExpandState);

    const friendCount = useMemo(
        () =>
            Object.values(friendsById).filter((friend) =>
                Boolean(friend?.id?.trim())
            ).length,
        [friendsById]
    );

    const load = useCallback(async () => {
        await loadFriendGroups();
    }, []);

    const openGroup = useCallback((groupId: string) => {
        openGroupDialog({ groupId });
    }, []);

    const openUser = useCallback((userId: string, displayName = '') => {
        openUserDialog({ userId, title: displayName });
    }, []);

    // 登出 / 切换账号 / 聚焦与聚合范围切换：清空内存状态，防止旧范围的数据污染新范围。
    // 首次挂载不重置 —— 模块级单例要跨页面导航保留数据。
    const previousScopeRef = useRef(`${currentUserId}\u0000${ownerScopeKey}`);
    useEffect(() => {
        const nextScope = `${currentUserId}\u0000${ownerScopeKey}`;
        if (previousScopeRef.current === nextScope) {
            return;
        }
        previousScopeRef.current = nextScope;
        resetFriendGroups();
        setSearchState('');
        setSortState('friends');
        setPageNum(1);
        setExpandState(createExpandState());
    }, [currentUserId, ownerScopeKey]);

    // 首次进入页面才读快照；页面往返不重读（数据在模块级单例里跨页面保留）。
    useEffect(() => {
        if (!currentUserId) {
            return;
        }
        const state = useFriendGroupsStore.getState();
        if (state.loading || state.fetchRunning) {
            return;
        }
        if (state.loaded && getFriendGroups().size > 0) {
            return;
        }
        void load();
    }, [currentUserId, load, ownerScopeKey]);

    // 好友名册同步完成后重载（刚启动就打开本页时快照成员才能对上名字）。
    const loadedRef = useRef(false);
    useEffect(() => {
        loadedRef.current = store.loaded;
    }, [store.loaded]);
    const wasFriendsLoadedRef = useRef(false);
    useEffect(() => {
        if (
            isFriendsLoaded &&
            !wasFriendsLoadedRef.current &&
            loadedRef.current
        ) {
            void load();
        }
        wasFriendsLoadedRef.current = isFriendsLoaded;
    }, [isFriendsLoaded, load]);

    // 群组列表与成员数是模块级可变 Map：包一层快照，靠 store 的版本号触发重算。
    const groupsSnapshot = useMemo(
        () => ({
            version: store.version,
            entries: [...getFriendGroups().values()]
        }),
        [store.version]
    );
    const memberCountsSnapshot = useMemo(
        () => ({
            version: store.memberCountsVersion,
            counts: new Map(getFriendGroupMemberCounts())
        }),
        [store.memberCountsVersion]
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
    const pages = totalPages(filteredGroups.length, pageSize);
    const safePageNum = clampPage(pageNum, pages);
    const visibleGroups = useMemo(
        () => pageSlice(filteredGroups, safePageNum, pageSize),
        [filteredGroups, pageSize, safePageNum]
    );

    // 群组总人数后台补拉（单例队列，已取过的群组不重复请求）。
    useEffect(() => {
        ensureMemberCounts(visibleGroups);
    }, [visibleGroups]);

    const setSearch = useCallback((value: string) => {
        setSearchState(value);
        setPageNum(1);
        setExpandState((previous) => ({ ...previous, memberPages: new Map() }));
    }, []);

    const setSort = useCallback((value: FriendGroupsSort) => {
        setSortState(value);
        setPageNum(1);
    }, []);

    const changePageSize = useCallback((nextPageSize: number) => {
        setPageSize(nextPageSize);
        setPageNum(1);
    }, []);

    const toggleExpand = useCallback((groupId: string) => {
        setExpandState((previous) => {
            const expanded = new Set(previous.expanded);
            const memberPages = new Map(previous.memberPages);
            if (expanded.has(groupId)) {
                expanded.delete(groupId);
                memberPages.delete(groupId);
            } else {
                expanded.add(groupId);
            }
            return { expanded, memberPages };
        });
    }, []);

    const setMemberPage = useCallback((groupId: string, page: number) => {
        setExpandState((previous) => ({
            ...previous,
            memberPages: new Map(previous.memberPages).set(groupId, page)
        }));
    }, []);

    const refresh = useCallback(async () => {
        if (store.fetchRunning || store.loading) {
            return;
        }
        const minutes = Math.max(1, Math.ceil(friendCount / 60));
        const result = await confirm({
            title: t('confirm.title'),
            description: t('view.friend_groups.refresh_confirm', {
                count: friendCount,
                minutes
            }),
            confirmText: t('common.actions.confirm'),
            cancelText: t('common.actions.cancel')
        });
        if (!result.ok) {
            return;
        }
        setPageNum(1);
        setExpandState(createExpandState());
        refreshFriendGroups();
    }, [confirm, friendCount, store.fetchRunning, store.loading, t]);

    return {
        actions: {
            changePageSize,
            load,
            openGroup,
            openUser,
            refresh,
            setMemberPage,
            setPageNum,
            setSearch,
            setSort,
            toggleExpand
        },
        currentUserDisplayName,
        currentUserId,
        expandedIds: expandState.expanded,
        fetch: {
            done: store.fetchDone,
            running: store.fetchRunning,
            total: store.fetchTotal
        },
        focusedAccountDisplayName,
        friendCount,
        isFriendsLoaded,
        loaded: store.loaded,
        loading: store.loading,
        memberCounts,
        memberPages: expandState.memberPages,
        ownerScopeKind,
        page: {
            num: safePageNum,
            size: pageSize,
            sizes: pageSizes,
            total: pages
        },
        search,
        snapshotError: store.snapshotError,
        sort,
        totalCount: filteredGroups.length,
        visibleGroups
    };
}
