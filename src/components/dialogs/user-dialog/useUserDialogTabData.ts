import {
    useEffect,
    useEffectEvent,
    useLayoutEffect,
    useMemo,
    useRef,
    useState
} from 'react';
import { useTranslation } from 'react-i18next';

import type { EntityRecord } from '@/domain/entities/shared';
import type { FriendRosterById } from '@/domain/friends/types';
import { AVATAR_SEARCH_PROVIDER_PREFERENCE_KEYS } from '@/repositories/avatarSearchProviderRepository';
import avatarSearchProviderRepository from '@/repositories/avatarSearchProviderRepository';
import configRepository from '@/repositories/configRepository';
import groupProfileRepository from '@/repositories/groupProfileRepository';
import myAvatarRepository from '@/repositories/myAvatarRepository';
import userProfileRepository from '@/repositories/userProfileRepository';
import vrchatEconomyRepository from '@/repositories/vrchatEconomyRepository';
import vrchatFavoriteRepository from '@/repositories/vrchatFavoriteRepository';
import worldProfileRepository from '@/repositories/worldProfileRepository';
import {
    isOfficialMutualsUnavailable,
    loadCloudMutualFallback,
    selectCloudMutualFallbackEnabled,
    shouldLoadCloudMutualFallback,
    type CloudMutualFallbackRow,
    type CloudMutualFallbackState
} from '@/services/dlcxMutualFallback';
import {
    recordDialogTabLanding,
    recordDialogTabSwitch
} from '@/services/telemetry/telemetryDialogTabs';
import { onPreferenceChanged } from '@/shared/events/preferenceEvents';
import { useDLCXSettingsStore } from '@/state/dlcxSettingsStore';
import { useMutualGraphRevisionStore } from '@/state/mutualGraphRevisionStore';
import { useVrchatConfigStore } from '@/state/vrchatConfigStore';

import {
    isUserDialogAvatarSort,
    type UserDialogAvatarReleaseStatus,
    type UserDialogAvatarSort,
    type UserDialogGroupSort,
    type UserDialogMutualFriendSort,
    type UserDialogWorldOrder,
    type UserDialogWorldSort
} from './userDialogListOptions';
import { filterRows, firstArray, resolveTabValue } from './userDialogRows';
import {
    isUserDialogDataTab,
    loadUserDialogTabData,
    loadUserDialogTabCounts,
    userDialogDataKeyForTab,
    type UserDialogDataTab,
    type UserDialogRemoteStatus,
    type UserDialogTabCounts
} from './userDialogTabService';
import { buildUserDialogListViewData } from './userDialogViewData';
import { useUserDialogActingIdentity } from './useUserDialogActingIdentity';
import type { UserDialogProfileRecord } from './useUserDialogProfileResource';

const userDialogTabServiceRepositories = Object.freeze({
    avatarSearchProviderRepository,
    groupProfileRepository,
    myAvatarRepository,
    userProfileRepository,
    vrchatEconomyRepository,
    vrchatFavoriteRepository,
    worldProfileRepository
});

let lastUserDialogTab = 'info';

const emptyUserDialogRemoteData = Object.freeze({
    groups: Object.freeze([]),
    mutual: Object.freeze([]),
    worlds: Object.freeze([]),
    favoriteWorldGroups: Object.freeze([]),
    favoriteWorlds: Object.freeze([]),
    avatars: Object.freeze([])
});

const emptyUserDialogStatus = Object.freeze({});

const emptyUserDialogSearch = Object.freeze({
    mutual: '',
    groups: '',
    worlds: '',
    favoriteWorlds: '',
    avatars: ''
});

const USER_DIALOG_AVATAR_SORT_CONFIG_KEY = 'UserDialogAvatarSort';

type UserDialogRemoteData = {
    groups: readonly EntityRecord[];
    mutual: readonly EntityRecord[];
    worlds: readonly EntityRecord[];
    favoriteWorldGroups: readonly EntityRecord[];
    favoriteWorlds: readonly EntityRecord[];
    avatars: readonly EntityRecord[];
};

type UserDialogLoadContext = {
    endpoint: string;
    userId: string;
    /** 动作身份；'' = 主会话路径（聚合 / 聚焦会话账号 / 单账号）。 */
    actingUserId: string;
    reloadToken: number;
    tab?: UserDialogDataTab;
    worldSort?: UserDialogWorldSort;
    worldOrder?: UserDialogWorldOrder;
    avatarSort?: UserDialogAvatarSort;
    avatarReleaseStatus?: UserDialogAvatarReleaseStatus;
    currentAvatarId?: string;
    previousAvatarSwapTime?: number;
};

type UserDialogCountContext = UserDialogLoadContext & {
    currentUserId: string;
    avatarReleaseStatus: UserDialogAvatarReleaseStatus;
    includeMutualFriends: boolean;
};

interface UseUserDialogTabDataInput {
    profile: UserDialogProfileRecord;
    reloadToken: number;
    isCurrentUser: boolean;
    currentEndpoint: string;
    currentUserId: string | null;
    currentAvatarId?: string;
    previousAvatarSwapTime?: number;
    currentUserHasSharedConnectionsOptOut: boolean;
    friendsById: FriendRosterById;
    inGameGroupOrder: readonly string[];
}

function normalizeUserDialogAvatarSort(value: string): UserDialogAvatarSort {
    const normalizedValue = value.trim();
    return isUserDialogAvatarSort(normalizedValue) ? normalizedValue : 'name';
}

function visibleTabs<T extends { hidden?: boolean }>(tabs: T[]) {
    return tabs.filter((tab) => !tab.hidden);
}

export function useUserDialogTabData({
    profile,
    reloadToken,
    isCurrentUser,
    currentEndpoint,
    currentUserId,
    currentAvatarId = '',
    previousAvatarSwapTime = 0,
    currentUserHasSharedConnectionsOptOut,
    friendsById,
    inGameGroupOrder
}: UseUserDialogTabDataInput) {
    const { t } = useTranslation();
    // 动作身份：聚焦非活跃账号时是那个账号，否则 ''（主会话路径）。
    const actingUserId = useUserDialogActingIdentity();
    // 「已关闭共同好友显示」是会话账号快照里的开关：只有主会话路径
    // （聚合态 / 聚焦会话账号 / 单账号）才适用；聚焦非活跃账号时不能拿
    // 另一个账号的开关把页签藏掉（与好友列表顶栏同一口径）。
    const sessionSharedConnectionsOptOut =
        !actingUserId && currentUserHasSharedConnectionsOptOut;
    const [activeTab, setActiveTab] = useState('info');
    const [remoteData, setRemoteData] = useState<UserDialogRemoteData>(
        emptyUserDialogRemoteData
    );
    const [remoteStatus, setRemoteStatus] = useState<UserDialogRemoteStatus>(
        emptyUserDialogStatus
    );
    const [remoteErrors, setRemoteErrors] = useState<
        Partial<Record<UserDialogDataTab, string>>
    >(emptyUserDialogStatus);
    const [remoteTabCounts, setRemoteTabCounts] = useState<UserDialogTabCounts>(
        emptyUserDialogStatus
    );
    const [loadedTabs, setLoadedTabs] = useState<
        Partial<Record<UserDialogDataTab, boolean>>
    >(emptyUserDialogStatus);
    const [search, setSearch] = useState(emptyUserDialogSearch);
    const [worldSort, setWorldSort] = useState<UserDialogWorldSort>('updated');
    const [worldOrder, setWorldOrder] =
        useState<UserDialogWorldOrder>('descending');
    const [avatarSort, setAvatarSort] = useState<UserDialogAvatarSort>('name');
    const [avatarReleaseStatus, setAvatarReleaseStatus] =
        useState<UserDialogAvatarReleaseStatus>('all');
    const [mutualSort, setMutualSort] =
        useState<UserDialogMutualFriendSort>('alphabetical');
    // 官方共同好友接口不可用（403/404：对方未公开 / 接口不存在）时的云端回退。
    // `mutualOfficialUnavailable` 让界面改用「对方未公开」提示，而不是可重试错误。
    const [mutualOfficialUnavailable, setMutualOfficialUnavailable] =
        useState(false);
    const [cloudMutualStatus, setCloudMutualStatus] = useState<
        CloudMutualFallbackState | 'idle' | 'running'
    >('idle');
    const [cloudMutualRows, setCloudMutualRows] = useState<
        CloudMutualFallbackRow[]
    >([]);
    // 云端开关（enableTrace + license）：未配卡密时完全不请求云端。
    // 逐字段订阅：对象字面量选择器每次都是新引用，会让 zustand 快照永不收敛。
    const cloudTraceEnabled = useDLCXSettingsStore(
        (state) => state.enableTrace
    );
    const cloudLicenseKey = useDLCXSettingsStore((state) => state.licenseKey);
    const cloudLicenseStatus = useDLCXSettingsStore(
        (state) => state.licenseStatus
    );
    const cloudFallbackEnabled = selectCloudMutualFallbackEnabled({
        enableTrace: cloudTraceEnabled,
        licenseKey: cloudLicenseKey,
        licenseStatus: cloudLicenseStatus
    });
    const [groupSort, setGroupSort] = useState<UserDialogGroupSort>(
        isCurrentUser ? 'inGame' : 'alphabetical'
    );
    const vrchatConfigConstants = useVrchatConfigStore(
        (state) => state.snapshot?.constants ?? null
    );
    const profileUserId = typeof profile.id === 'string' ? profile.id : '';
    const telemetryDialog = isCurrentUser ? 'user_self' : 'user';
    const effectiveAvatarReleaseStatus =
        profileUserId === currentUserId ? avatarReleaseStatus : 'all';
    const countAvatarReleaseStatus =
        effectiveAvatarReleaseStatus === 'licensed'
            ? 'all'
            : effectiveAvatarReleaseStatus;
    const loadContextRef = useRef<UserDialogLoadContext>({
        endpoint: currentEndpoint,
        userId: profileUserId,
        actingUserId,
        reloadToken
    });
    // 后端 counts 已支持按动作账号取数（缓存键含动作账号）：聚焦非活跃账号时
    // 照常请求 mutual 计数，不再用「acting 路径关掉计数」兜底。
    const includeMutualFriendsCount =
        !isCurrentUser && !currentUserHasSharedConnectionsOptOut;
    const countContext: UserDialogCountContext = {
        endpoint: currentEndpoint,
        userId: profileUserId,
        actingUserId,
        currentUserId: currentUserId || '',
        avatarReleaseStatus: effectiveAvatarReleaseStatus,
        includeMutualFriends: includeMutualFriendsCount,
        reloadToken
    };
    const countContextRef = useRef(countContext);
    const avatarSortLoadVersionRef = useRef(0);
    const loadRequestIdRef = useRef(0);
    const tabRequestIdsRef = useRef<Partial<Record<UserDialogDataTab, number>>>(
        {}
    );
    const handledReloadTokenRef = useRef(reloadToken);
    const handledActingUserIdRef = useRef(actingUserId);
    const resetTargetKeyRef = useRef('');
    const handledCountReloadTokenRef = useRef(reloadToken);
    useLayoutEffect(() => {
        countContextRef.current = countContext;
        // 身份翻转要在提交期就生效：等被动 effect 里的 resetForTarget 之前，
        // 上一身份的飞行响应不得再落进 state。
        if (loadContextRef.current.actingUserId !== actingUserId) {
            loadContextRef.current = {
                ...loadContextRef.current,
                actingUserId
            };
        }
    });

    const viewData = useMemo(
        () =>
            buildUserDialogListViewData({
                profile,
                remoteData,
                remoteStatus,
                loadedTabs,
                friendsById,
                search,
                mutualSort,
                groupSort,
                isCurrentUser,
                inGameGroupOrder,
                effectiveAvatarReleaseStatus,
                avatarSort,
                currentUserHasSharedConnectionsOptOut:
                    sessionSharedConnectionsOptOut,
                t
            }),
        [
            avatarSort,
            effectiveAvatarReleaseStatus,
            friendsById,
            groupSort,
            inGameGroupOrder,
            isCurrentUser,
            loadedTabs,
            mutualSort,
            profile,
            remoteData,
            remoteStatus,
            search,
            sessionSharedConnectionsOptOut,
            t
        ]
    );

    const resetForTarget = useEffectEvent(() => {
        tabRequestIdsRef.current = {};
        loadContextRef.current = {
            endpoint: currentEndpoint,
            userId: profileUserId,
            actingUserId,
            reloadToken,
            worldSort,
            worldOrder,
            avatarSort,
            avatarReleaseStatus: effectiveAvatarReleaseStatus
        };
        const targetKey = [
            currentEndpoint,
            profileUserId,
            isCurrentUser,
            currentUserHasSharedConnectionsOptOut,
            actingUserId
        ].join('|');
        const targetChanged = resetTargetKeyRef.current !== targetKey;
        resetTargetKeyRef.current = targetKey;
        setRemoteStatus(emptyUserDialogStatus);
        setRemoteErrors(emptyUserDialogStatus);
        // 云端回退行跟着目标走：换了用户 / 身份后绝不能留下上一个目标的云端行。
        setMutualOfficialUnavailable(false);
        setCloudMutualStatus('idle');
        setCloudMutualRows([]);
        if (!targetChanged) {
            return;
        }
        setRemoteData(emptyUserDialogRemoteData);
        setLoadedTabs(emptyUserDialogStatus);
        setRemoteTabCounts(emptyUserDialogStatus);
        setSearch(emptyUserDialogSearch);
        const nextTab = resolveTabValue(
            visibleTabs(viewData.tabs),
            lastUserDialogTab
        );
        lastUserDialogTab = nextTab;
        setActiveTab(nextTab);
        if (profileUserId) {
            recordDialogTabLanding(telemetryDialog, nextTab);
        }
    });

    useEffect(() => {
        resetForTarget();
    }, [
        actingUserId,
        currentEndpoint,
        currentUserHasSharedConnectionsOptOut,
        isCurrentUser,
        profileUserId,
        reloadToken
    ]);

    useLayoutEffect(() => {
        const loadVersion = avatarSortLoadVersionRef.current + 1;
        avatarSortLoadVersionRef.current = loadVersion;
        setAvatarReleaseStatus('all');
        loadContextRef.current = {
            ...loadContextRef.current,
            avatarReleaseStatus: 'all'
        };

        if (profileUserId !== currentUserId) {
            loadContextRef.current = {
                ...loadContextRef.current,
                avatarSort: 'name'
            };
            setAvatarSort('name');
            return;
        }

        setAvatarSort((current) => normalizeUserDialogAvatarSort(current));
        configRepository
            .getString(USER_DIALOG_AVATAR_SORT_CONFIG_KEY, 'name')
            .then((value) => {
                if (avatarSortLoadVersionRef.current !== loadVersion) {
                    return;
                }
                const nextSort = normalizeUserDialogAvatarSort(value);
                loadContextRef.current = {
                    ...loadContextRef.current,
                    avatarSort: nextSort
                };
                setAvatarSort(nextSort);
            })
            .catch(() => {
                if (avatarSortLoadVersionRef.current !== loadVersion) {
                    return;
                }
                loadContextRef.current = {
                    ...loadContextRef.current,
                    avatarSort: 'name'
                };
                setAvatarSort('name');
            });
    }, [currentUserId, profileUserId]);

    function isCurrentLoadContext(context: UserDialogLoadContext) {
        return (
            loadContextRef.current.endpoint === context.endpoint &&
            loadContextRef.current.userId === context.userId &&
            loadContextRef.current.actingUserId === context.actingUserId &&
            loadContextRef.current.reloadToken === context.reloadToken &&
            (context.tab !== 'worlds' ||
                (context.worldSort === worldSort &&
                    context.worldOrder === worldOrder)) &&
            (context.tab !== 'avatars' ||
                (context.avatarSort === avatarSort &&
                    context.currentAvatarId === currentAvatarId &&
                    context.previousAvatarSwapTime === previousAvatarSwapTime &&
                    context.avatarReleaseStatus ===
                        effectiveAvatarReleaseStatus))
        );
    }

    function isCurrentCountContext(context: UserDialogCountContext) {
        return (
            countContextRef.current.endpoint === context.endpoint &&
            countContextRef.current.userId === context.userId &&
            countContextRef.current.actingUserId === context.actingUserId &&
            countContextRef.current.currentUserId === context.currentUserId &&
            countContextRef.current.avatarReleaseStatus ===
                context.avatarReleaseStatus &&
            countContextRef.current.includeMutualFriends ===
                context.includeMutualFriends &&
            countContextRef.current.reloadToken === context.reloadToken
        );
    }

    async function loadTabCounts({ force = false }: { force?: boolean } = {}) {
        if (!profileUserId) {
            return;
        }

        const countContext: UserDialogCountContext = {
            endpoint: currentEndpoint,
            userId: profileUserId,
            actingUserId,
            currentUserId: currentUserId || '',
            avatarReleaseStatus: effectiveAvatarReleaseStatus,
            includeMutualFriends: includeMutualFriendsCount,
            reloadToken
        };
        try {
            const counts = await loadUserDialogTabCounts({
                userId: profileUserId,
                endpoint: currentEndpoint,
                currentUserId: currentUserId || '',
                effectiveAvatarReleaseStatus: countAvatarReleaseStatus,
                includeMutualFriends: countContext.includeMutualFriends,
                // 计数与详情同一动作身份：聚焦非活跃账号时带 actingUserId，
                // 主会话路径传 null（后端按活跃会话处理）。
                actingUserId: actingUserId || null,
                force
            });
            if (!isCurrentCountContext(countContext)) {
                return;
            }
            setRemoteTabCounts(counts);
        } catch {
            if (isCurrentCountContext(countContext)) {
                setRemoteTabCounts(emptyUserDialogStatus);
            }
        }
    }

    /**
     * 官方共同好友接口不可用（403/404：对方未公开 / 接口不存在）。
     *
     * 这不是可重试的网络错误，所以不进 `remoteErrors`：列表继续显示已有的官方行
     * （上一次成功抓取的行 / 档案内嵌的共同好友），界面按 `mutualOfficialUnavailable`
     * 渲染「对方未公开」提示；只有这些历史行也为空时，才请求云端作为最后一级回退。
     */
    async function applyOfficialMutualUnavailable(
        context: UserDialogLoadContext,
        requestId: number
    ) {
        setRemoteErrors((current) => ({ ...current, mutual: '' }));
        // '' = 未加载态：刷新按钮可用，列表回落档案内嵌行（loadedTabs 仍保留旧官方行）。
        setRemoteStatus((current) => ({ ...current, mutual: '' }));
        setMutualOfficialUnavailable(true);
        const historicalCount = historicalMutualRowCount();
        if (
            !cloudFallbackEnabled ||
            !shouldLoadCloudMutualFallback({
                officialSucceeded: false,
                historicalCount,
                enableTrace: cloudTraceEnabled,
                licenseKey: cloudLicenseKey,
                licenseStatus: cloudLicenseStatus
            })
        ) {
            setCloudMutualStatus('idle');
            setCloudMutualRows([]);
            return;
        }
        setCloudMutualStatus('running');
        setCloudMutualRows([]);
        const result = await loadCloudMutualFallback(context.userId);
        if (
            tabRequestIdsRef.current.mutual !== requestId ||
            !isCurrentLoadContext(context)
        ) {
            return;
        }
        setCloudMutualStatus(result.state);
        setCloudMutualRows(result.rows);
    }

    /** 当前页签能拿出的官方/历史共同好友行数（云端回退的触发条件）。 */
    function historicalMutualRowCount() {
        if (loadedTabs.mutual) {
            return remoteData.mutual.length;
        }
        if (actingUserId) {
            // acting 路径的档案行属于会话账号，不能当成这个身份的历史行。
            return 0;
        }
        return firstArray(profile.mutualFriends, profile.$mutualFriends).length;
    }

    async function loadTab(
        tab: string,
        {
            force = false,
            refetch = false
        }: { force?: boolean; refetch?: boolean } = {}
    ) {
        if (!isUserDialogDataTab(tab)) {
            return;
        }
        if (
            !profileUserId ||
            (!force &&
                (remoteStatus[tab] === 'running' ||
                    remoteStatus[tab] === 'ready'))
        ) {
            return;
        }
        const loadContext: UserDialogLoadContext = {
            endpoint: currentEndpoint,
            userId: profileUserId,
            actingUserId,
            reloadToken,
            tab,
            worldSort,
            worldOrder,
            avatarSort,
            currentAvatarId,
            previousAvatarSwapTime,
            avatarReleaseStatus: effectiveAvatarReleaseStatus
        };
        const requestId = ++loadRequestIdRef.current;
        tabRequestIdsRef.current[tab] = requestId;
        setRemoteStatus((current) => ({ ...current, [tab]: 'running' }));
        setRemoteErrors((current) => ({ ...current, [tab]: '' }));
        try {
            const { rows, favoriteWorldGroups, mutualGraphUpdated } =
                await loadUserDialogTabData({
                    tab,
                    userId: profileUserId,
                    endpoint: currentEndpoint,
                    currentUserId: currentUserId || '',
                    // 共同好友详情按当前动作身份取：聚焦非活跃账号时带 actingUserId，
                    // 主会话路径不带（字段整个缺席）。
                    actingUserId: actingUserId || undefined,
                    currentAvatarId,
                    previousAvatarSwapTime,
                    worldSort,
                    worldOrder,
                    licensedAvatars:
                        effectiveAvatarReleaseStatus === 'licensed',
                    refetch,
                    repositories: userDialogTabServiceRepositories
                });

            if (mutualGraphUpdated) {
                // 落库的是「当前动作身份」的共同好友图：只给那个账号的修订号 +1，
                // 不能拿会话账号的修订号去触发它的反查重读。
                useMutualGraphRevisionStore
                    .getState()
                    .bumpRevision(actingUserId || currentUserId || '');
            }

            if (
                tabRequestIdsRef.current[tab] !== requestId ||
                !isCurrentLoadContext(loadContext)
            ) {
                return;
            }
            const dataKey = userDialogDataKeyForTab(tab);
            setRemoteData((current) => ({
                ...current,
                [dataKey]: rows,
                ...(tab === 'favorite-worlds'
                    ? {
                          favoriteWorldGroups: favoriteWorldGroups
                      }
                    : {})
            }));
            setRemoteStatus((current) => ({ ...current, [tab]: 'ready' }));
            setLoadedTabs((current) => ({ ...current, [tab]: true }));
            setRemoteErrors((current) => ({ ...current, [tab]: '' }));
            if (tab === 'mutual') {
                // 官方成功 = 终态：云端永远不参与，来源标注也不会出现。
                setMutualOfficialUnavailable(false);
                setCloudMutualStatus('idle');
                setCloudMutualRows([]);
            }
        } catch (error) {
            if (
                tabRequestIdsRef.current[tab] !== requestId ||
                !isCurrentLoadContext(loadContext)
            ) {
                return;
            }
            if (tab === 'mutual' && isOfficialMutualsUnavailable(error)) {
                await applyOfficialMutualUnavailable(loadContext, requestId);
                return;
            }
            // 普通网络/服务端错误：保留可重试错误，绝不吞成「无共同好友」。
            setRemoteStatus((current) => ({ ...current, [tab]: 'error' }));
            setRemoteErrors((current) => ({
                ...current,
                [tab]:
                    error instanceof Error
                        ? error.message
                        : 'Failed to load tab data.'
            }));
        }
    }

    function changeTab(tab: string, { allowHidden = false } = {}) {
        const nextTab = allowHidden
            ? tab
            : resolveTabValue(visibleTabs(viewData.tabs), tab);
        lastUserDialogTab = allowHidden
            ? 'info'
            : resolveTabValue(visibleTabs(viewData.tabs), tab);
        setActiveTab(nextTab);
        recordDialogTabSwitch(telemetryDialog, nextTab);
    }

    function changeWorldSort(value: UserDialogWorldSort) {
        loadContextRef.current = {
            ...loadContextRef.current,
            worldSort: value
        };
        setWorldSort(value);
        setRemoteStatus((current) => ({ ...current, worlds: '' }));
    }

    function changeWorldOrder(value: UserDialogWorldOrder) {
        loadContextRef.current = {
            ...loadContextRef.current,
            worldOrder: value
        };
        setWorldOrder(value);
        setRemoteStatus((current) => ({ ...current, worlds: '' }));
    }

    function changeAvatarSort(value: UserDialogAvatarSort) {
        avatarSortLoadVersionRef.current += 1;
        loadContextRef.current = {
            ...loadContextRef.current,
            avatarSort: value
        };
        setAvatarSort(value);
        if (profileUserId === currentUserId) {
            configRepository.setString(
                USER_DIALOG_AVATAR_SORT_CONFIG_KEY,
                value
            );
            setRemoteStatus((current) => ({ ...current, avatars: '' }));
        }
    }

    function changeAvatarReleaseStatus(value: UserDialogAvatarReleaseStatus) {
        loadContextRef.current = {
            ...loadContextRef.current,
            avatarReleaseStatus: value
        };
        setAvatarReleaseStatus(value);
        if (profileUserId === currentUserId) {
            setRemoteStatus((current) => ({ ...current, avatars: '' }));
        }
    }

    async function refreshTab(tab: UserDialogDataTab) {
        await loadTab(tab, { force: true, refetch: true });
    }

    const loadActiveTab = useEffectEvent(() => {
        const shouldForceReload =
            reloadToken > 0 && handledReloadTokenRef.current !== reloadToken;
        if (shouldForceReload) {
            handledReloadTokenRef.current = reloadToken;
        }
        // 动作身份翻转：同一提交里 resetForTarget 刚把状态清空，但本次渲染闭包里的
        // remoteStatus 还是上一个身份的 'ready'，不强制就会跳过新身份的加载。
        const identityChanged = handledActingUserIdRef.current !== actingUserId;
        if (identityChanged) {
            handledActingUserIdRef.current = actingUserId;
        }
        loadTab(activeTab, {
            force: shouldForceReload || identityChanged,
            refetch: shouldForceReload
        });
    });

    useEffect(() => {
        loadActiveTab();
    }, [
        activeTab,
        actingUserId,
        currentAvatarId,
        currentEndpoint,
        currentUserId,
        previousAvatarSwapTime,
        profileUserId,
        reloadToken
    ]);

    const loadCountsForTarget = useEffectEvent(() => {
        const shouldForceReload =
            reloadToken > 0 &&
            handledCountReloadTokenRef.current !== reloadToken;
        if (shouldForceReload) {
            handledCountReloadTokenRef.current = reloadToken;
        }
        loadTabCounts({ force: shouldForceReload });
    });

    useEffect(() => {
        loadCountsForTarget();
    }, [
        actingUserId,
        currentEndpoint,
        currentUserId,
        currentUserHasSharedConnectionsOptOut,
        effectiveAvatarReleaseStatus,
        isCurrentUser,
        profileUserId,
        reloadToken
    ]);

    const reloadWorldsForSort = useEffectEvent(() => {
        if (activeTab === 'worlds') {
            loadTab('worlds', { force: true });
        }
    });

    useEffect(() => {
        reloadWorldsForSort();
    }, [worldOrder, worldSort]);

    const reloadAvatarsForFilter = useEffectEvent(() => {
        if (activeTab === 'avatars' && profileUserId === currentUserId) {
            loadTab('avatars', { force: true });
        }
    });

    useEffect(() => {
        reloadAvatarsForFilter();
    }, [
        avatarReleaseStatus,
        avatarSort,
        currentAvatarId,
        previousAvatarSwapTime
    ]);

    const handleAvatarProviderPreferenceChanged = useEffectEvent(() => {
        if (profileUserId === currentUserId) {
            return;
        }
        setRemoteData((current) => ({ ...current, avatars: [] }));
        setLoadedTabs((current) => ({ ...current, avatars: false }));
        setRemoteStatus((current) => ({
            ...current,
            avatars: ''
        }));
        setRemoteErrors((current) => ({
            ...current,
            avatars: ''
        }));
        setRemoteTabCounts((current) => ({
            ...current,
            avatars: undefined
        }));
        loadTabCounts({ force: true });
        if (activeTab === 'avatars') {
            loadTab('avatars', { force: true });
        }
    });

    useEffect(
        () =>
            onPreferenceChanged(AVATAR_SEARCH_PROVIDER_PREFERENCE_KEYS, () =>
                handleAvatarProviderPreferenceChanged()
            ),
        []
    );

    useEffect(() => {
        setMutualSort('alphabetical');
        setGroupSort(isCurrentUser ? 'inGame' : 'alphabetical');
    }, [currentUserId, isCurrentUser, profileUserId]);

    return {
        ...viewData,
        activeTab,
        /** 当前动作身份；'' = 主会话路径。页签计数回落必须跟着它门控。 */
        actingUserId,
        avatarReleaseStatus,
        avatarSort,
        changeAvatarReleaseStatus,
        changeAvatarSort,
        changeTab,
        changeWorldOrder,
        changeWorldSort,
        /** 云端回退行（已过隔离名单）；官方成功时永远为空。 */
        cloudMutualFriends: cloudMutualRows,
        /** 云端回退状态：`idle` = 未触发 / 开关关闭，`running` = 请求中。 */
        cloudMutualStatus,
        /** 搜索框过滤后的云端回退行。 */
        filteredCloudMutualFriends: filterRows(cloudMutualRows, search.mutual),
        /** 官方接口不可用（403/404）：界面渲染「对方未公开」而不是可重试错误。 */
        mutualOfficialUnavailable,
        effectiveAvatarReleaseStatus,
        groupSort,
        loadTab,
        mutualSort,
        refreshGroups: () => refreshTab('groups'),
        remoteData,
        remoteErrors,
        remoteStatus,
        remoteTabCounts,
        search,
        setGroupSort,
        setMutualSort,
        setSearch,
        tabs: viewData.tabs,
        vrchatConfigConstants,
        worldOrder,
        worldSort
    };
}
