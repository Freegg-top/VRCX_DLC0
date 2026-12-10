import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { commands, type FriendAvatarUsageRow } from '@/platform/tauri/bindings';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useUserFactsStore } from '@/state/userFactsStore';

import {
    buildFriendAvatarRows,
    extractFriendAvatarFileId,
    filterFriendAvatarRows,
    searchFriendAvatarRows,
    type FriendAvatarDisplayRow,
    type FriendAvatarVisibilityFilter
} from './friendAvatarsModel';

/** 已删除探测：与原版一致，限流 2 条/秒，只对可见行懒探测。 */
const PROBE_INTERVAL_MS = 1000;
const PROBES_PER_INTERVAL = 2;

/**
 * 好友的模型页控制器：
 * - 选中好友后拉取聚合行（app__friend_avatar_usage）
 * - 好友当前模型封面 → 置顶键
 * - 已删除探测：先读缓存（app__friend_avatar_deleted），
 *   再对缺失键懒探测（app__friend_avatar_probe_deletion，限流 2/s）
 */
export function useFriendAvatars(selectedFriendId: string) {
    const [rows, setRows] = useState<FriendAvatarUsageRow[]>([]);
    const [loading, setLoading] = useState(false);
    const [loaded, setLoaded] = useState(false);
    const [deletedProbeKeys, setDeletedProbeKeys] = useState<Set<string>>(
        new Set()
    );
    const [filter, setFilter] = useState<FriendAvatarVisibilityFilter>('all');
    const [search, setSearch] = useState('');
    const [visibleCount, setVisibleCount] = useState(60);

    // 好友当前模型封面 URL：优先 friend roster，兜底 userFacts。
    const rosterFriend = useFriendRosterStore((state) =>
        selectedFriendId ? state.friendsById[selectedFriendId] : undefined
    );
    const userFact = useUserFactsStore((state) =>
        selectedFriendId ? state.usersByKey[selectedFriendId] : undefined
    );
    const currentAvatarFileId = useMemo(() => {
        if (!selectedFriendId) {
            return '';
        }
        const url =
            (rosterFriend as { currentAvatarImageUrl?: string } | undefined)
                ?.currentAvatarImageUrl ||
            (
                rosterFriend as
                    | { currentAvatarThumbnailImageUrl?: string }
                    | undefined
            )?.currentAvatarThumbnailImageUrl ||
            userFact?.currentAvatarImageUrl ||
            userFact?.currentAvatarThumbnailImageUrl ||
            '';
        return extractFriendAvatarFileId(url);
    }, [selectedFriendId, rosterFriend, userFact]);

    // 聚合行加载：好友切换或手动刷新时拉取。
    const load = useCallback(async () => {
        if (!selectedFriendId) {
            setRows([]);
            return;
        }
        setLoading(true);
        try {
            const fetched =
                await commands.appFriendAvatarUsage(selectedFriendId);
            setRows(fetched);
            setLoaded(true);
        } finally {
            setLoading(false);
        }
    }, [selectedFriendId]);

    useEffect(() => {
        setVisibleCount(60);
        setRows([]);
        if (!selectedFriendId) {
            setLoaded(false);
            return;
        }
        void load();
    }, [selectedFriendId, load]);

    const displayRows = useMemo(
        () =>
            buildFriendAvatarRows(rows, currentAvatarFileId, deletedProbeKeys),
        [rows, currentAvatarFileId, deletedProbeKeys]
    );

    const filteredRows = useMemo(
        () =>
            searchFriendAvatarRows(
                filterFriendAvatarRows(displayRows, filter),
                search
            ),
        [displayRows, filter, search]
    );

    const visibleRows = useMemo(
        () => filteredRows.slice(0, visibleCount),
        [filteredRows, visibleCount]
    );

    // 已删除探测：会话内已发起的键不重复；限流 PROBES_PER_INTERVAL/秒。
    const probedRef = useRef<Set<string>>(new Set());
    useEffect(() => {
        if (!selectedFriendId || !visibleRows.length) {
            return;
        }
        let cancelled = false;
        const probeTargets = visibleRows
            .filter((row) => row.fileId && !row.isDeleted)
            .map((row) => row.fileId)
            .filter((fileId) => !probedRef.current.has(fileId))
            .slice(0, PROBES_PER_INTERVAL);
        if (!probeTargets.length) {
            return;
        }
        for (const fileId of probeTargets) {
            probedRef.current.add(fileId);
        }
        const timer = window.setTimeout(() => {
            if (cancelled) {
                return;
            }
            void (async () => {
                try {
                    const statuses =
                        await commands.appFriendAvatarDeleted(probeTargets);
                    const cached = new Set<string>();
                    for (const status of statuses) {
                        if (status.deleted) {
                            cached.add(status.probeKey);
                        }
                    }
                    const pending = probeTargets.filter(
                        (fileId) => !cached.has(fileId)
                    );
                    setDeletedProbeKeys((previous) => {
                        if (!cached.size) {
                            return previous;
                        }
                        const next = new Set(previous);
                        for (const key of cached) {
                            next.add(key);
                        }
                        return next;
                    });
                    // 未命中缓存的键逐条懒探测（限流由外部控制器保证）。
                    for (const fileId of pending) {
                        const status =
                            await commands.appFriendAvatarProbeDeletion(
                                fileId,
                                'file'
                            );
                        if (cancelled || !status.deleted) {
                            continue;
                        }
                        setDeletedProbeKeys((previous) => {
                            const next = new Set(previous);
                            next.add(status.probeKey);
                            return next;
                        });
                    }
                } catch {
                    // 网络错误等：保持未判定，不写缓存，下次可重试。
                }
            })();
        }, PROBE_INTERVAL_MS);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [selectedFriendId, visibleRows]);

    const showMore = useCallback(() => {
        setVisibleCount((count) => count + 60);
    }, []);

    return {
        rows: displayRows,
        filteredRows,
        visibleRows,
        loading: loading && !loaded,
        filter,
        setFilter,
        search,
        setSearch,
        showMore,
        hasMore: filteredRows.length > visibleRows.length,
        refresh: load,
        currentAvatarFileId
    };
}

export type { FriendAvatarDisplayRow, FriendAvatarVisibilityFilter };
