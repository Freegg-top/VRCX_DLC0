import { useCallback, useEffect, useMemo, useState } from 'react';

import { useActivityWorldNames } from '@/features/activity/useActivityWorldNames';
import type {
    FriendWorldsOutput,
    FriendWorldsSort
} from '@/platform/tauri/bindings';
import { commands } from '@/platform/tauri/bindings';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import {
    buildFriendOptions,
    buildFriendWorldsRows,
    friendCurrentWorldId
} from './friendWorldsModel';

/** 分页步进：与原版 FriendWorlds 的 show_more 相同。 */
const VISIBLE_STEP = 60;

export type FriendWorldsPageController = {
    friendOptions: ReturnType<typeof buildFriendOptions>;
    selectedFriendId: string;
    selectedFriendName: string;
    currentWorldId: string;
    sort: FriendWorldsSort;
    output: FriendWorldsOutput | null;
    rows: ReturnType<typeof buildFriendWorldsRows>;
    summaries: Map<string, { name: string; thumbnailUrl: string }>;
    loading: boolean;
    error: string | null;
    visibleCount: number;
    hasMore: boolean;
    selectFriend: (userId: string) => void;
    setSort: (sort: FriendWorldsSort) => void;
    showMore: () => void;
    refresh: () => void;
};

export function useFriendWorldsPageController(): FriendWorldsPageController {
    const friendsById = useFriendRosterStore((state) => state.friendsById);
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);

    const [selectedFriendId, setSelectedFriendId] = useState('');
    const [sort, setSortState] = useState<FriendWorldsSort>('time');
    const [output, setOutput] = useState<FriendWorldsOutput | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [visibleCount, setVisibleCount] = useState(VISIBLE_STEP);
    const [reloadToken, setReloadToken] = useState(0);

    // 选择好友后重置分页。
    const selectFriend = useCallback((userId: string) => {
        setSelectedFriendId(userId);
        setVisibleCount(VISIBLE_STEP);
    }, []);

    const setSort = useCallback((next: FriendWorldsSort) => {
        setSortState(next);
        setVisibleCount(VISIBLE_STEP);
    }, []);

    const refresh = useCallback(() => {
        setReloadToken((token) => token + 1);
    }, []);

    const showMore = useCallback(() => {
        setVisibleCount((count) => count + VISIBLE_STEP);
    }, []);

    // 拉取该好友的世界统计；切换账号后清空选中。
    useEffect(() => {
        if (!selectedFriendId || !currentUserId) {
            setOutput(null);
            return;
        }
        let active = true;
        setLoading(true);
        setError(null);
        commands
            .appFriendWorlds(selectedFriendId, sort)
            .then((result) => {
                if (active) {
                    setOutput(result);
                }
            })
            .catch((reason: unknown) => {
                if (active) {
                    setError(String(reason));
                    setOutput(null);
                }
            })
            .finally(() => {
                if (active) {
                    setLoading(false);
                }
            });
        return () => {
            active = false;
        };
    }, [currentUserId, selectedFriendId, sort, reloadToken]);

    // 账号切换：清空选中好友。
    useEffect(() => {
        setSelectedFriendId('');
        setOutput(null);
    }, [currentUserId]);

    const friendOptions = useMemo(
        () => buildFriendOptions(friendsById),
        [friendsById]
    );

    const selectedFriend =
        selectedFriendId && friendsById[selectedFriendId]
            ? friendsById[selectedFriendId]
            : null;
    const selectedFriendName = selectedFriend?.displayName || '';
    const currentWorldId = useMemo(
        () => friendCurrentWorldId(selectedFriend),
        [selectedFriend]
    );

    const rows = useMemo(
        () =>
            output
                ? buildFriendWorldsRows(output.rows, currentWorldId, sort)
                : [],
        [output, currentWorldId, sort]
    );

    // 世界名与缩略图补全：本地缓存优先，缺失的后台补拉。
    const summaries = useActivityWorldNames(
        rows.slice(0, visibleCount).map((row) => row.worldId)
    );

    const hasMore = rows.length > visibleCount;

    return {
        friendOptions,
        selectedFriendId,
        selectedFriendName,
        currentWorldId,
        sort,
        output,
        rows,
        summaries,
        loading,
        error,
        visibleCount,
        hasMore,
        selectFriend,
        setSort,
        showMore,
        refresh
    };
}
