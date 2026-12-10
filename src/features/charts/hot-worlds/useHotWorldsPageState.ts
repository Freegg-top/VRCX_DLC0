import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import hotWorldsRepository, {
    type HotWorldFriendDetailRow,
    type HotWorldRow
} from '@/repositories/hotWorldsRepository';
import { openUserDialog, openWorldDialog } from '@/services/dialogService';
import { useOwnerDataScopeKey } from '@/state/ownerDataScope';
import { useRuntimeStore } from '@/state/runtimeStore';

/** 可选周期（天），与旧版一致。 */
export const HOT_WORLD_DAY_OPTIONS = [7, 30, 90] as const;

export type HotWorldDayOption = (typeof HOT_WORLD_DAY_OPTIONS)[number];

const DEFAULT_DAYS: HotWorldDayOption = 30;

function isDayOption(value: number): value is HotWorldDayOption {
    return (HOT_WORLD_DAY_OPTIONS as readonly number[]).includes(value);
}

/**
 * 「热门世界」页面状态。
 *
 * days 切换会重新拉榜单并关闭好友详情 Sheet；Sheet 打开时按世界拉好友
 * 名单。登出 / 切换账号时清空数据，防止旧账号数据污染新账号。
 *
 * 多账号（第二波）：数据范围（聚焦 / 聚合）由仓储层决定，范围切换时
 * 与切换账号一样重拉榜单。
 */
export function useHotWorldsPageState() {
    const currentUserId =
        useRuntimeStore((state) => state.auth.currentUserId)?.trim() || '';
    const ownerScopeKey = useOwnerDataScopeKey();
    const [days, setDays] = useState<HotWorldDayOption>(DEFAULT_DAYS);
    const [worlds, setWorlds] = useState<HotWorldRow[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [selectedWorld, setSelectedWorld] = useState<HotWorldRow | null>(
        null
    );
    const [friendDetail, setFriendDetail] = useState<HotWorldFriendDetailRow[]>(
        []
    );
    const [isLoadingDetail, setIsLoadingDetail] = useState(false);
    const currentUserIdRef = useRef(currentUserId);
    const ownerScopeKeyRef = useRef(ownerScopeKey);
    const loadSeqRef = useRef(0);

    useEffect(() => {
        currentUserIdRef.current = currentUserId;
    }, [currentUserId]);

    useEffect(() => {
        ownerScopeKeyRef.current = ownerScopeKey;
    }, [ownerScopeKey]);

    const loadWorlds = useCallback(async (nextDays: number) => {
        const expectedUserId = currentUserIdRef.current;
        const expectedScopeKey = ownerScopeKeyRef.current;
        const seq = ++loadSeqRef.current;
        setIsLoading(true);
        setLoadError('');
        try {
            const rows = await hotWorldsRepository.getHotWorlds(nextDays);
            // 等待期间登出/切换账号、换了范围或再次切换周期：丢弃过期结果。
            if (
                currentUserIdRef.current !== expectedUserId ||
                ownerScopeKeyRef.current !== expectedScopeKey ||
                seq !== loadSeqRef.current
            ) {
                return;
            }
            setWorlds(rows);
        } catch (error) {
            if (seq !== loadSeqRef.current) {
                return;
            }
            console.error('[hot-worlds] failed to load hot worlds:', error);
            setWorlds([]);
            setLoadError(
                error instanceof Error ? error.message : String(error ?? '')
            );
        } finally {
            if (seq === loadSeqRef.current) {
                setIsLoading(false);
            }
        }
    }, []);

    // 初次进入、登出/切换账号与聚焦/聚合范围切换时重新加载。
    useEffect(() => {
        setWorlds([]);
        setSelectedWorld(null);
        setFriendDetail([]);
        if (!currentUserId) {
            setIsLoading(false);
            return;
        }
        void loadWorlds(days);
    }, [currentUserId, days, loadWorlds, ownerScopeKey]);

    const changeDays = useCallback((nextDays: number) => {
        if (isDayOption(nextDays)) {
            setDays(nextDays);
        }
    }, []);

    /** 出错后手动重试（周期不变，直接重拉榜单）。 */
    const reload = useCallback(() => {
        void loadWorlds(days);
    }, [days, loadWorlds]);

    const openDetail = useCallback(
        async (world: HotWorldRow) => {
            setSelectedWorld(world);
            setFriendDetail([]);
            setIsLoadingDetail(true);
            const expectedUserId = currentUserIdRef.current;
            const expectedScopeKey = ownerScopeKeyRef.current;
            try {
                const rows = await hotWorldsRepository.getHotWorldFriendDetail(
                    world.worldId,
                    days
                );
                if (
                    currentUserIdRef.current !== expectedUserId ||
                    ownerScopeKeyRef.current !== expectedScopeKey
                ) {
                    return;
                }
                setFriendDetail(rows);
            } catch (error) {
                console.error(
                    '[hot-worlds] failed to load friend detail:',
                    error
                );
                setFriendDetail([]);
            } finally {
                setIsLoadingDetail(false);
            }
        },
        [days]
    );

    const closeDetail = useCallback(() => {
        setSelectedWorld(null);
        setFriendDetail([]);
    }, []);

    const openWorld = useCallback((worldId: string) => {
        openWorldDialog({ worldId });
    }, []);

    const openUser = useCallback((userId: string) => {
        openUserDialog({ userId });
    }, []);

    // Top 20 双列布局：前一半进左列，后一半进右列（旧版 columns 逻辑）。
    const columns = useMemo(() => {
        const items = worlds.map((world, index) => ({
            world,
            rank: index + 1
        }));
        const mid = Math.ceil(items.length / 2);
        return [items.slice(0, mid), items.slice(mid)];
    }, [worlds]);

    const stats = useMemo(() => {
        let totalVisits = 0;
        let risingCount = 0;
        let coolingCount = 0;
        for (const world of worlds) {
            totalVisits += world.visitCount;
            if (world.trend === 'rising') {
                risingCount += 1;
            } else if (world.trend === 'cooling') {
                coolingCount += 1;
            }
        }
        return { totalVisits, risingCount, coolingCount };
    }, [worlds]);

    const maxFriends = useMemo(() => {
        if (worlds.length === 0) {
            return 1;
        }
        return Math.max(1, worlds[0].uniqueFriends);
    }, [worlds]);

    return {
        actions: {
            changeDays,
            closeDetail,
            openDetail,
            openUser,
            openWorld,
            reload
        },
        columns,
        currentUserId,
        days,
        friendDetail,
        isLoading,
        isLoadingDetail,
        loadError,
        maxFriends,
        selectedWorld,
        stats,
        worlds
    };
}
