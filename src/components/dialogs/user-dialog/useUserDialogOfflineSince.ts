import { useEffect, useMemo, useState } from 'react';

import feedRepository from '@/repositories/feedRepository';
import { useFeedLiveStore } from '@/state/feedLiveStore';
import { useOwnerDataScope } from '@/state/ownerDataScope';

import { normalizeUserId } from './userProfileFields';

export type UserDialogPresenceTransition = {
    type: 'Online' | 'Offline';
    createdAt: string;
    timestampMs: number;
};

type PresenceTransitionRow = {
    type?: string | null;
    userId?: string | null;
    created_at?: string | null;
};

/** 最新一条在场变化；只有最新事件是 Offline 时它才是本次离线起点。 */
export function latestUserDialogPresenceTransition(
    rows: readonly PresenceTransitionRow[],
    targetUserId: string
): UserDialogPresenceTransition | null {
    const normalizedTarget = normalizeUserId(targetUserId);
    if (!normalizedTarget) {
        return null;
    }

    let latest: UserDialogPresenceTransition | null = null;
    for (const row of rows) {
        if (
            (row?.type !== 'Online' && row?.type !== 'Offline') ||
            normalizeUserId(row?.userId) !== normalizedTarget
        ) {
            continue;
        }
        const createdAt = normalizeUserId(row?.created_at);
        const timestampMs = Date.parse(createdAt);
        if (
            !createdAt ||
            !Number.isFinite(timestampMs) ||
            (latest && timestampMs < latest.timestampMs)
        ) {
            continue;
        }
        latest = { type: row.type, createdAt, timestampMs };
    }
    return latest;
}

function ownerIsInScope(
    ownerUserId: string | undefined,
    currentUserId: string,
    ownerUserIds: readonly string[] | null
) {
    const normalizedOwner = normalizeUserId(ownerUserId);
    if (ownerUserIds) {
        return ownerUserIds.includes(normalizedOwner);
    }
    // 单账号沿用活跃通道；没有 owner 的旧实时载荷也保留兼容。
    return (
        !normalizedOwner || normalizedOwner === normalizeUserId(currentUserId)
    );
}

/**
 * 「离线时长」使用在场 Offline 事件，而不是 gamelog 的「最后见面时间」。
 * 持久化查询负责重启后的历史，live store 负责资料卡打开期间的新变化；
 * 两边按事件时间取最新，避免较晚返回的旧查询覆盖刚收到的实时事件。
 */
export function useUserDialogOfflineSince({
    currentUserId,
    enabled,
    endpoint = '',
    userId
}: {
    currentUserId: string | null;
    enabled: boolean;
    endpoint?: string;
    userId: string;
}) {
    const ownerUserIds = useOwnerDataScope();
    const requestKey = [
        endpoint,
        currentUserId || '',
        userId,
        ownerUserIds?.join(',') || ''
    ].join(':');
    const [persisted, setPersisted] = useState<{
        key: string;
        transition: UserDialogPresenceTransition | null;
    }>({ key: '', transition: null });

    const liveEntries = useFeedLiveStore((state) => state.entries);
    const liveTransition = useMemo(() => {
        if (!enabled) {
            return null;
        }
        const rows = liveEntries
            .filter((entry) =>
                ownerIsInScope(
                    entry.ownerUserId,
                    currentUserId || '',
                    ownerUserIds
                )
            )
            .map((entry) => entry.entry);
        return latestUserDialogPresenceTransition(rows, userId);
    }, [currentUserId, enabled, liveEntries, ownerUserIds, userId]);

    useEffect(() => {
        let active = true;
        if (!enabled || !currentUserId || !userId) {
            return () => {
                active = false;
            };
        }

        feedRepository
            .queryFeedLatest({
                userId: currentUserId,
                filters: ['Online', 'Offline'],
                scopedUserIds: [userId],
                maxRows: 1,
                ownerUserIds: ownerUserIds ?? []
            })
            .then((result) => {
                if (!active) {
                    return;
                }
                setPersisted({
                    key: requestKey,
                    transition: latestUserDialogPresenceTransition(
                        result.rows,
                        userId
                    )
                });
            })
            .catch(() => {
                if (active) {
                    setPersisted({ key: requestKey, transition: null });
                }
            });

        return () => {
            active = false;
        };
    }, [currentUserId, enabled, ownerUserIds, requestKey, userId]);

    const persistedTransition =
        persisted.key === requestKey ? persisted.transition : null;
    const useLive =
        liveTransition &&
        (!persistedTransition ||
            liveTransition.timestampMs >= persistedTransition.timestampMs);
    const transition = useLive ? liveTransition : persistedTransition;
    return transition?.type === 'Offline' ? transition.createdAt : '';
}
