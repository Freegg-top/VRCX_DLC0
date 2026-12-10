import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { FriendPickerOption } from '@/components/friends/FriendPicker';
import friendNetworkRepository from '@/repositories/friendNetworkRepository';
import { openUserDialog } from '@/services/dialogService';
import { userImage } from '@/services/entityMediaService';
import { DEFAULT_TABLE_PAGE_SIZES } from '@/shared/constants/settings';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useModalStore } from '@/state/modalStore';
import { usePreferencesStore } from '@/state/preferencesStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import {
    ensurePersistedLoaded,
    forceRefreshFriendNetworkAnalysis,
    getFriendNetworkAnalysisResults,
    resetFriendNetworkAnalysis,
    seedPersistedResults,
    startFriendNetworkAnalysis,
    useFriendNetworkAnalysisStore
} from './friendNetworkAnalysisEngine';
import {
    deriveOwnerCandidates,
    mergeMetPool,
    type FriendNetworkPoolUser
} from './friendNetworkPool';

const DEFAULT_PAGE_SIZE = 50;

function resolveInitialPageSize(pageSizes: readonly number[]): number {
    if (pageSizes.includes(DEFAULT_PAGE_SIZE)) {
        return DEFAULT_PAGE_SIZE;
    }
    return pageSizes[pageSizes.length - 1] ?? DEFAULT_PAGE_SIZE;
}

export function useFriendNetworkPageState() {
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
    const analysis = useFriendNetworkAnalysisStore();

    const [pool, setPool] = useState<FriendNetworkPoolUser[]>([]);
    const [metLoaded, setMetLoaded] = useState(false);
    const [metLoading, setMetLoading] = useState(false);
    const [loadError, setLoadError] = useState('');
    const [selectedFriendId, setSelectedFriendId] = useState('');
    const [pageNum, setPageNum] = useState(1);
    const [pageSize, setPageSize] = useState(() =>
        resolveInitialPageSize(pageSizes)
    );
    const currentUserIdRef = useRef(currentUserId);
    const metLoadingRef = useRef(false);

    useEffect(() => {
        currentUserIdRef.current = currentUserId;
    }, [currentUserId]);

    // 登出 / 切换账号：清空内存状态，防止旧账号数据污染新账号。
    useEffect(() => {
        resetFriendNetworkAnalysis();
        setPool([]);
        setMetLoaded(false);
        setLoadError('');
        setSelectedFriendId('');
        setPageNum(1);
    }, [currentUserId]);

    const loadMetUsers = useCallback(async () => {
        const expectedUserId = currentUserIdRef.current;
        if (metLoadingRef.current || !expectedUserId) {
            return null;
        }
        metLoadingRef.current = true;
        setMetLoading(true);
        setLoadError('');
        try {
            const logRows = await friendNetworkRepository.getMetUsers();
            // 等待期间登出/切换账号：丢弃旧账号的数据。
            if (currentUserIdRef.current !== expectedUserId) {
                return null;
            }
            const nextPool = mergeMetPool({
                logRows,
                ownerRows: deriveOwnerCandidates(friendsById, expectedUserId),
                knownFriendIds: new Set(Object.keys(friendsById))
            });
            setPool(nextPool);
            await ensurePersistedLoaded();
            if (currentUserIdRef.current !== expectedUserId) {
                return null;
            }
            seedPersistedResults(nextPool.map((user) => user.userId));
            setMetLoaded(true);
            void startFriendNetworkAnalysis(
                nextPool.map((user) => user.userId)
            );
            return nextPool;
        } catch (error) {
            console.error('[friend-network] failed to load met users:', error);
            setLoadError(
                error instanceof Error ? error.message : String(error ?? '')
            );
            return null;
        } finally {
            metLoadingRef.current = false;
            setMetLoading(false);
        }
    }, [friendsById]);

    // 好友名册同步完成后重建池子（修复好友未载入时被误判为陌生人）。
    const metLoadedRef = useRef(false);
    useEffect(() => {
        metLoadedRef.current = metLoaded;
    }, [metLoaded]);
    const wasFriendsLoadedRef = useRef(false);
    useEffect(() => {
        if (
            isFriendsLoaded &&
            !wasFriendsLoadedRef.current &&
            metLoadedRef.current
        ) {
            void loadMetUsers();
        }
        wasFriendsLoadedRef.current = isFriendsLoaded;
    }, [isFriendsLoaded, loadMetUsers]);

    const refreshMetUsers = useCallback(async () => {
        if (metLoading || analysis.running) {
            return;
        }
        const count = pool.length;
        const minutes = Math.max(1, Math.ceil(count / 60));
        const result = await confirm({
            title: t('confirm.title'),
            description: t('friend_network.refresh_confirm', {
                count,
                minutes
            }),
            confirmText: t('common.actions.confirm'),
            cancelText: t('common.actions.cancel')
        });
        if (!result.ok) {
            return;
        }
        const nextPool = (await loadMetUsers()) ?? pool;
        await forceRefreshFriendNetworkAnalysis(
            nextPool.map((user) => user.userId)
        );
    }, [analysis.running, confirm, loadMetUsers, metLoading, pool, t]);

    const friendOptions = useMemo<FriendPickerOption[]>(() => {
        return Object.values(friendsById)
            .filter((friend) => friend?.id && friend.displayName)
            .map((friend) => ({
                userId: friend.id,
                label: friend.displayName,
                avatarUrl: userImage(friend, 64) || null
            }))
            .sort((left, right) => left.label.localeCompare(right.label));
    }, [friendsById]);

    const selectedFriendName = useMemo(
        () =>
            friendOptions.find((option) => option.userId === selectedFriendId)
                ?.label ?? '',
        [friendOptions, selectedFriendId]
    );

    // results 是模块级可变 Map：包一层快照，靠 store.version 触发重算。
    const resultsSnapshot = useMemo(
        () => ({
            version: analysis.version,
            results: getFriendNetworkAnalysisResults()
        }),
        [analysis.version]
    );

    const queryResult = useMemo(() => {
        if (!metLoaded || !selectedFriendId) {
            return [];
        }
        return pool.filter((user) =>
            resultsSnapshot.results
                .get(user.userId)
                ?.friendIds.has(selectedFriendId)
        );
    }, [metLoaded, pool, resultsSnapshot, selectedFriendId]);

    const totalPages = Math.max(1, Math.ceil(queryResult.length / pageSize));
    const safePageNum = Math.min(pageNum, totalPages);
    const pagedResult = useMemo(() => {
        const start = (safePageNum - 1) * pageSize;
        return queryResult.slice(start, start + pageSize);
    }, [pageSize, queryResult, safePageNum]);

    const selectFriend = useCallback((friendId: string) => {
        setSelectedFriendId(friendId);
        setPageNum(1);
    }, []);

    const changePageSize = useCallback((nextPageSize: number) => {
        setPageSize(nextPageSize);
        setPageNum(1);
    }, []);

    const openProfile = useCallback((userId: string) => {
        openUserDialog({ userId });
    }, []);

    return {
        actions: {
            changePageSize,
            loadMetUsers,
            openProfile,
            refreshMetUsers,
            selectFriend,
            setPageNum
        },
        analysis: {
            done: analysis.done,
            running: analysis.running,
            total: analysis.total
        },
        currentUserDisplayName,
        currentUserId,
        friendOptions,
        isFriendsLoaded,
        loadError,
        metLoaded,
        metLoading,
        page: {
            num: safePageNum,
            size: pageSize,
            sizes: pageSizes,
            total: totalPages
        },
        pagedResult,
        pool,
        queryResultCount: queryResult.length,
        selectedFriendId,
        selectedFriendName
    };
}
