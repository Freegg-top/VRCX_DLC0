import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useMergedFriendRoster } from '@/components/accounts/useMergedFriendRoster';
import { useMultiAccountUi } from '@/components/accounts/useMultiAccountMode';
import type { FriendPickerOption } from '@/components/friends/FriendPicker';
import friendNetworkRepository from '@/repositories/friendNetworkRepository';
import { openUserDialog } from '@/services/dialogService';
import {
    CLOUD_MUTUAL_PREDICTION_LIMIT,
    clearCloudMutualFallbackCache,
    loadCloudMutualFallback,
    selectCloudMutualFallbackEnabled,
    type CloudMutualFallbackRow
} from '@/services/dlcxMutualFallback';
import { getIsolatedUserIds } from '@/services/dlcxUserCardData';
import { userImage } from '@/services/entityMediaService';
import { DEFAULT_TABLE_PAGE_SIZES } from '@/shared/constants/settings';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useDLCXSettingsStore } from '@/state/dlcxSettingsStore';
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
    ensurePersistedLoaded,
    forceRefreshFriendNetworkAnalysis,
    getFriendNetworkAnalysisResults,
    resetFriendNetworkAnalysis,
    seedPersistedResults,
    startFriendNetworkAnalysis,
    useFriendNetworkAnalysisStore
} from './friendNetworkAnalysisEngine';
import {
    buildCloudPredictionRows,
    markOfficialRows,
    type FriendNetworkResultUser
} from './friendNetworkCloud';
import {
    deriveOwnerCandidates,
    mergeMetPool,
    type FriendNetworkPoolUser
} from './friendNetworkPool';

const DEFAULT_PAGE_SIZE = 50;

type CloudPredictionState = {
    friendId: string;
    status: 'idle' | 'running' | 'ready' | 'unavailable';
    rows: CloudMutualFallbackRow[];
    isolatedIds: Set<string> | null;
};

const emptyCloudPrediction: CloudPredictionState = {
    friendId: '',
    status: 'idle',
    rows: [],
    isolatedIds: null
};

function normalizeId(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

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
    // 名册数据源：活跃账号的内存名册交给合并名册选择器 —— 聚焦非活跃账号时
    // 它返回该账号自己的名册行（筛选框 / 房主信号 / 「已是好友」判定都必须是
    // 当前视角账号的，不能再拿活跃账号的名册顶替）。
    const activeRosterUserId = normalizeId(
        useFriendRosterStore((state) => state.currentUserId)
    );
    const activeFriendsById = useFriendRosterStore(
        (state) => state.friendsById
    );
    const activeOnlineIds = useFriendRosterStore((state) => state.onlineIds);
    const activeActiveIds = useFriendRosterStore((state) => state.activeIds);
    const activeOfflineIds = useFriendRosterStore((state) => state.offlineIds);
    const activeOrderedFriendIds = useFriendRosterStore(
        (state) => state.orderedFriendIds
    );
    const activeRosterReady = useFriendRosterStore(
        (state) => state.loadStatus === 'ready'
    );
    const roster = useMergedFriendRoster({
        activeUserId: activeRosterUserId,
        friendsById: activeFriendsById,
        onlineIds: activeOnlineIds,
        activeIds: activeActiveIds,
        offlineIds: activeOfflineIds,
        orderedFriendIds: activeOrderedFriendIds
    });
    const friendsById = roster.friendsById;
    // 当前视角账号：聚焦账号优先（多账号 UI 不可见时聚焦态忽略），否则活跃会话账号。
    const multiAccountUi = useMultiAccountUi();
    const focusedUserId = normalizeId(
        useAccountScopeStore((state) => state.focusedUserId)
    );
    const scopedUserId = multiAccountUi ? focusedUserId : '';
    const rosterOwnerUserId =
        scopedUserId || activeRosterUserId || currentUserId;
    // 副账号名册来自实时切片 / 落库快照，没有 loadStatus：视角不是活跃名册时
    // 一律视为已就绪（空名册就是空名册，不卡住「加载」按钮）。
    const isFriendsLoaded =
        !scopedUserId || scopedUserId === activeRosterUserId
            ? activeRosterReady
            : true;
    const tablePageSizes = usePreferencesStore((state) => state.tablePageSizes);
    const pageSizes = useMemo(
        () =>
            tablePageSizes?.length
                ? [...tablePageSizes]
                : [...DEFAULT_TABLE_PAGE_SIZES],
        [tablePageSizes]
    );
    const analysis = useFriendNetworkAnalysisStore();
    // 数据范围由仓储层决定（聚焦 = 该账号 / 聚合 = 全部账号）；
    // 页面只负责在范围变化时丢掉旧数据，并让标题显示范围对应的账号。
    const ownerScopeKey = useOwnerDataScopeKey();
    const ownerScopeKind = useOwnerScopeKind();
    const focusedAccountDisplayName = useFocusedAccountDisplayName();

    const [pool, setPool] = useState<FriendNetworkPoolUser[]>([]);
    const [metLoaded, setMetLoaded] = useState(false);
    const [metLoading, setMetLoading] = useState(false);
    const [loadError, setLoadError] = useState('');
    const [selectedFriendId, setSelectedFriendId] = useState('');
    const [pageNum, setPageNum] = useState(1);
    const [pageSize, setPageSize] = useState(() =>
        resolveInitialPageSize(pageSizes)
    );
    // 云端预测：选中好友的云端同处关系。未配卡密 / 开关关闭时完全不请求。
    const [cloudPrediction, setCloudPrediction] =
        useState<CloudPredictionState>(emptyCloudPrediction);
    const [cloudRefreshToken, setCloudRefreshToken] = useState(0);
    const cloudTraceEnabled = useDLCXSettingsStore(
        (state) => state.enableTrace
    );
    const cloudLicenseKey = useDLCXSettingsStore((state) => state.licenseKey);
    const cloudLicenseStatus = useDLCXSettingsStore(
        (state) => state.licenseStatus
    );
    const cloudPredictionsEnabled = selectCloudMutualFallbackEnabled({
        enableTrace: cloudTraceEnabled,
        licenseKey: cloudLicenseKey,
        licenseStatus: cloudLicenseStatus
    });
    const rosterOwnerUserIdRef = useRef(rosterOwnerUserId);
    const ownerScopeKeyRef = useRef(ownerScopeKey);
    const metLoadingRef = useRef(false);

    useEffect(() => {
        rosterOwnerUserIdRef.current = rosterOwnerUserId;
    }, [rosterOwnerUserId]);

    useEffect(() => {
        ownerScopeKeyRef.current = ownerScopeKey;
    }, [ownerScopeKey]);

    // 登出 / 切换账号 / 聚焦与聚合范围切换：清空内存状态，防止旧范围的数据污染新范围。
    // 范围切换不自动重载：加载「遇到过的玩家」会触发后台 1 人/秒的反查，
    // 留给用户显式点击「加载」，与今天的账号切换行为一致。
    useEffect(() => {
        resetFriendNetworkAnalysis();
        setPool([]);
        setMetLoaded(false);
        setLoadError('');
        setSelectedFriendId('');
        setPageNum(1);
        setCloudPrediction(emptyCloudPrediction);
    }, [currentUserId, ownerScopeKey]);

    const loadMetUsers = useCallback(async () => {
        // 归属账号按「当前视角账号」算（聚焦 = 聚焦账号），反查与落库都以它为准。
        const expectedUserId = rosterOwnerUserIdRef.current;
        const expectedScopeKey = ownerScopeKeyRef.current;
        if (metLoadingRef.current || !expectedUserId) {
            return null;
        }
        metLoadingRef.current = true;
        setMetLoading(true);
        setLoadError('');
        try {
            const logRows = await friendNetworkRepository.getMetUsers();
            // 等待期间登出/切换账号或换了范围：丢弃旧范围的数据。
            if (
                rosterOwnerUserIdRef.current !== expectedUserId ||
                ownerScopeKeyRef.current !== expectedScopeKey
            ) {
                return null;
            }
            const nextPool = mergeMetPool({
                logRows,
                ownerRows: deriveOwnerCandidates(friendsById, expectedUserId),
                knownFriendIds: new Set(Object.keys(friendsById))
            });
            setPool(nextPool);
            await ensurePersistedLoaded();
            if (
                rosterOwnerUserIdRef.current !== expectedUserId ||
                ownerScopeKeyRef.current !== expectedScopeKey
            ) {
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
        // 强制刷新同时作废云端预测缓存（旧版 invalidateCloudPredictions）。
        clearCloudMutualFallbackCache();
        setCloudRefreshToken((token) => token + 1);
    }, [analysis.running, confirm, loadMetUsers, metLoading, pool, t]);

    // 筛选框里的好友必须来自当前视角账号的名册（聚焦副号 = 该副号自己的好友），
    // 不能拿活跃账号的名册顶替 —— 这正是「聚焦后筛选框是另一个账号的好友」的成因。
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

    // 选中好友后拉取 TA 的云端同处关系（预测「谁可能是 TA 的好友」）。
    // 开关/卡密不可用时一个请求都不发；隔离名单不可知 → fail-closed，不展示云端行。
    useEffect(() => {
        const friendId = selectedFriendId;
        if (!metLoaded || !friendId || !cloudPredictionsEnabled) {
            setCloudPrediction(emptyCloudPrediction);
            return;
        }
        let cancelled = false;
        setCloudPrediction({
            friendId,
            status: 'running',
            rows: [],
            isolatedIds: null
        });
        void (async () => {
            const [result, isolatedIds] = await Promise.all([
                loadCloudMutualFallback(friendId, {
                    limit: CLOUD_MUTUAL_PREDICTION_LIMIT
                }),
                getIsolatedUserIds()
            ]);
            if (cancelled) {
                return;
            }
            setCloudPrediction({
                friendId,
                status:
                    result.state === 'ready' && isolatedIds
                        ? 'ready'
                        : 'unavailable',
                rows: result.state === 'ready' ? result.rows : [],
                isolatedIds
            });
        })();
        return () => {
            cancelled = true;
        };
    }, [
        cloudPredictionsEnabled,
        cloudRefreshToken,
        metLoaded,
        selectedFriendId
    ]);

    // results 是模块级可变 Map：包一层快照，靠 store.version 触发重算。
    const resultsSnapshot = useMemo(
        () => ({
            version: analysis.version,
            results: getFriendNetworkAnalysisResults()
        }),
        [analysis.version]
    );

    // 官方反查结果：官方 403/404 的目标（state === 'unavailable'）没有 friendIds，
    // 所以它们只会出现在下面的云端预测行里 —— 不再被永久判成「查不出东西」。
    const officialRows = useMemo(() => {
        if (!metLoaded || !selectedFriendId) {
            return [];
        }
        return pool.filter((user) =>
            resultsSnapshot.results
                .get(user.userId)
                ?.friendIds.has(selectedFriendId)
        );
    }, [metLoaded, pool, resultsSnapshot, selectedFriendId]);

    const knownFriendIds = useMemo(
        () => new Set(Object.keys(friendsById)),
        [friendsById]
    );

    const cloudRows = useMemo(() => {
        if (
            !selectedFriendId ||
            cloudPrediction.friendId !== selectedFriendId ||
            cloudPrediction.status !== 'ready'
        ) {
            return [];
        }
        return buildCloudPredictionRows(cloudPrediction.rows, {
            isolatedIds: cloudPrediction.isolatedIds,
            knownFriendIds,
            officialRows,
            selectedFriendId
        });
    }, [cloudPrediction, knownFriendIds, officialRows, selectedFriendId]);

    // 官方行在前、云端预测行在后：两者来源不同，界面上各自标注，绝不混成一锅。
    const queryResult = useMemo<FriendNetworkResultUser[]>(
        () => [...markOfficialRows(officialRows), ...cloudRows],
        [cloudRows, officialRows]
    );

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
        cloud: {
            enabled: cloudPredictionsEnabled,
            loading: cloudPrediction.status === 'running',
            officialCount: officialRows.length,
            predictionCount: cloudRows.length,
            unavailable: cloudPrediction.status === 'unavailable'
        },
        currentUserDisplayName,
        currentUserId,
        focusedAccountDisplayName,
        friendOptions,
        isFriendsLoaded,
        loadError,
        metLoaded,
        metLoading,
        ownerScopeKind,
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
