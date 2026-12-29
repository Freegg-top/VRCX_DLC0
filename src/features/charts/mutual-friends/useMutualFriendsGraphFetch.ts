import { useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import type { MutualFriendsFetchProgress } from '@/lib/mutual-friends/mutualFriendsTypes';
import { blockAccountBoundAction } from '@/services/accountBoundActionGuard';
import { bootstrapFriendRoster } from '@/services/friendBootstrapService';
import {
    cancelMutualGraphFetch,
    startMutualGraphFetch
} from '@/services/mutualGraphFetchService';
import { toast } from '@/services/toastService';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRoomMutualScanStore } from '@/state/roomMutualScanStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSecondaryFriendRosterStore } from '@/state/secondaryFriendRosterStore';

interface GraphFetchOptions {
    currentUserId: string;
    reloadSnapshot: (detail: string, ownerUserId: string) => Promise<void>;
    setDetail: (detail: string) => void;
}

function readMutualGraphFriendIds(ownerUserId: string): string[] {
    const roster = useFriendRosterStore.getState();
    if (roster.currentUserId !== ownerUserId) {
        // 聚焦非活跃账号：它的名册在副账号切片里（只读）—— 不能重新 bootstrap，
        // 那会把活跃账号的内存名册顶掉。
        const secondary =
            useSecondaryFriendRosterStore.getState().rostersByOwner[
                ownerUserId
            ];
        return Object.keys(secondary?.rowsById ?? {}).filter(Boolean);
    }

    return roster.orderedFriendIds
        .map((friendId) => roster.friendsById[friendId]?.id)
        .filter((friendId): friendId is string => Boolean(friendId));
}

export function useMutualFriendsGraphFetch({
    currentUserId,
    reloadSnapshot,
    setDetail
}: GraphFetchOptions) {
    const { t } = useTranslation();
    const lastHandledRunRef = useRef(0);
    const startRequestScopeRef = useRef('');
    const statusRunId = useRuntimeStore((state) => state.mutualGraph.runId);
    const statusName = useRuntimeStore((state) => state.mutualGraph.status);
    const statusOwnerUserId = useRuntimeStore(
        (state) => state.mutualGraph.ownerUserId
    );
    const processedFriends = useRuntimeStore(
        (state) => state.mutualGraph.processedFriends
    );
    const totalFriends = useRuntimeStore(
        (state) => state.mutualGraph.totalFriends
    );
    const cancelRequested = useRuntimeStore(
        (state) => state.mutualGraph.cancelRequested
    );
    const lastError = useRuntimeStore((state) => state.mutualGraph.lastError);

    const isCurrentUserFetch =
        !statusOwnerUserId || statusOwnerUserId === currentUserId;
    const isFetching =
        isCurrentUserFetch &&
        (statusName === 'running' || statusName === 'cancelling');
    const fetchProgress = useMemo<MutualFriendsFetchProgress>(
        () => ({
            isFetching,
            processedFriends: isCurrentUserFetch ? processedFriends : 0,
            totalFriends: isCurrentUserFetch ? totalFriends : 0,
            cancelRequested: cancelRequested || statusName === 'cancelling'
        }),
        [
            cancelRequested,
            isCurrentUserFetch,
            isFetching,
            processedFriends,
            statusName,
            totalFriends
        ]
    );

    useEffect(() => {
        if (
            !isCurrentUserFetch ||
            !statusRunId ||
            statusRunId === lastHandledRunRef.current
        ) {
            return;
        }

        if (statusName === 'completed') {
            lastHandledRunRef.current = statusRunId;
            reloadSnapshot('', statusOwnerUserId).catch((error: unknown) => {
                toast.add({
                    type: 'error',
                    title:
                        error instanceof Error
                            ? error.message
                            : t(
                                  'view.charts.toast.failed_to_fetch_mutual_friends_graph'
                              )
                });
            });
            return;
        }

        if (statusName === 'cancelled') {
            lastHandledRunRef.current = statusRunId;
            return;
        }

        if (statusName === 'error') {
            lastHandledRunRef.current = statusRunId;
            setDetail(
                lastError ||
                    t('view.charts.toast.failed_to_fetch_mutual_friends_graph')
            );
        }
    }, [
        isCurrentUserFetch,
        lastError,
        reloadSnapshot,
        setDetail,
        statusName,
        statusOwnerUserId,
        statusRunId,
        t
    ]);

    async function handleFetchGraph() {
        // 聚合态只读：抓取要以某个账号的身份跑（UI 已禁用按钮）。
        if (blockAccountBoundAction()) {
            return;
        }
        const runtimeState = useRuntimeStore.getState();
        if (
            !currentUserId ||
            runtimeState.mutualGraph.status === 'running' ||
            runtimeState.mutualGraph.status === 'cancelling' ||
            runtimeState.auth.currentUserSnapshot
                ?.hasSharedConnectionsOptOut === true
        ) {
            return;
        }
        if (useRoomMutualScanStore.getState().running) {
            toast.add({
                type: 'info',
                title: t('mutual_graph_hint.room_scan_running')
            });
            return;
        }
        const ownerUserId = currentUserId;
        const initialAuth = runtimeState.auth;
        const activeUserId = String(initialAuth.currentUserId || '').trim();
        // 聚焦态：owner 显式指向聚焦账号，活跃会话是谁不影响抓取目标；
        // 非聚焦态（单账号 / 旧路径）：仍要求活跃会话没换人（零回归）。
        const ownerIsActive = activeUserId === ownerUserId;
        if (!activeUserId || (!ownerIsActive && !ownerUserId)) {
            return;
        }
        const ownerEndpoint = ownerIsActive
            ? initialAuth.currentUserEndpoint
            : '';
        const ownerWebsocket = ownerIsActive
            ? initialAuth.currentUserWebsocket
            : '';
        const requestScope = `${ownerUserId}\u0000${ownerEndpoint}\u0000${ownerWebsocket}`;
        if (startRequestScopeRef.current === requestScope) {
            return;
        }
        startRequestScopeRef.current = requestScope;

        try {
            let friendIds = readMutualGraphFriendIds(ownerUserId);
            if (!friendIds.length && ownerIsActive) {
                await bootstrapFriendRoster({
                    userId: ownerUserId,
                    endpoint: ownerEndpoint,
                    websocket: ownerWebsocket,
                    currentUserSnapshot: initialAuth.currentUserSnapshot
                });

                const latestAuth = useRuntimeStore.getState().auth;
                if (
                    latestAuth.currentUserId !== ownerUserId ||
                    latestAuth.currentUserEndpoint !== ownerEndpoint ||
                    latestAuth.currentUserWebsocket !== ownerWebsocket
                ) {
                    return;
                }
                friendIds = readMutualGraphFriendIds(ownerUserId);
            }
            if (!friendIds.length) {
                toast.add({
                    type: 'info',
                    title: t(
                        'view.charts.empty.no_friends_are_available_for_mutual_graph_fetching'
                    )
                });
                return;
            }

            setDetail('');

            await startMutualGraphFetch({
                ownerUserId,
                endpoint: ownerEndpoint,
                friendIds
            });
            toast.add({
                type: 'info',
                title: t('view.charts.mutual_friend.prompt.message')
            });
        } catch (error) {
            const latestAuth = useRuntimeStore.getState().auth;
            if (
                ownerIsActive &&
                (latestAuth.currentUserId !== ownerUserId ||
                    latestAuth.currentUserEndpoint !== ownerEndpoint ||
                    latestAuth.currentUserWebsocket !== ownerWebsocket)
            ) {
                return;
            }
            const message =
                error instanceof Error
                    ? error.message
                    : t(
                          'view.charts.toast.failed_to_fetch_mutual_friends_graph'
                      );
            setDetail(message);
            toast.add({ type: 'error', title: message });
        } finally {
            if (startRequestScopeRef.current === requestScope) {
                startRequestScopeRef.current = '';
            }
        }
    }

    function handleCancelFetch() {
        if (!currentUserId) {
            return;
        }
        cancelMutualGraphFetch(currentUserId).catch((error: unknown) => {
            toast.add({
                type: 'error',
                title:
                    error instanceof Error
                        ? error.message
                        : t(
                              'view.charts.toast.failed_to_fetch_mutual_friends_graph'
                          )
            });
        });
    }

    return {
        fetchProgress,
        handleCancelFetch,
        handleFetchGraph
    };
}
