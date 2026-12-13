import { create } from 'zustand';

import type { MobileFriendNetworkCloudRow } from '../components/friendnetwork/friendNetworkModel';

/**
 * 好友网络页的渲染镜像。
 *
 * 事实仍然在后端（`{prefix}_friend_network_*` 反查结果表 + VRChat 官方共同好友接口），
 * 这里只保存渲染需要的东西：
 *
 * - `loaded`：是否已经跑过一次「开始查询」（桌面 `metLoaded` 的等价物 —— 桌面要先
 *   加载「遇到过的玩家」，手机端候选池从名册现算，所以这一步只负责读已保存结果 + 起反查）；
 * - `analysis`：后台反查进度（桌面 `useFriendNetworkAnalysisStore` 的同一组字段，
 *   `version` 每次结果变化自增，界面据此重算结果行）；
 * - `cloud`：选中好友的云端同处关系（`idle` / `running` / `ready` / `unavailable`）；
 * - `profilesById`：结果行的实时档案（头像 / 展示名），失败静默。
 */
export type MobileFriendNetworkStatus =
    | 'idle'
    | 'loading'
    | 'ready'
    | 'error'
    | 'host-unavailable';

/** 云端预测的三态（桌面 `CloudPredictionState` 同口径）。 */
export type MobileFriendNetworkCloudStatus =
    | 'idle'
    | 'running'
    | 'ready'
    | 'unavailable';

export type MobileFriendNetworkCloudState = {
    friendId: string;
    status: MobileFriendNetworkCloudStatus;
    rows: MobileFriendNetworkCloudRow[];
    /** 隔离名单；`null` = 不可知（fail-closed，不展示任何云端行）。 */
    isolatedIds: Set<string> | null;
};

/** 结果行的实时档案。 */
export type MobileFriendNetworkProfile = {
    displayName: string;
    iconUrl: string;
    fetchedAt: number;
};

/** 动作失败的种类，界面据此选本地化文案。 */
export type MobileFriendNetworkActionErrorKind = 'query' | 'refresh';

export type MobileFriendNetworkAnalysisProgress = {
    running: boolean;
    done: number;
    total: number;
    /** 结果 Map 每次变化都自增，供界面订阅。 */
    version: number;
};

/** 客户端分页：每次「加载更多」多渲染一页。 */
export const MOBILE_FRIEND_NETWORK_PAGE_STEP = 60;

export const emptyMobileFriendNetworkCloud: MobileFriendNetworkCloudState = {
    friendId: '',
    status: 'idle',
    rows: [],
    isolatedIds: null
};

type MobileFriendNetworkState = {
    status: MobileFriendNetworkStatus;
    /** 原始错误文案（只给「查看详情」用，界面不直接显示）。 */
    error: string | null;
    /** 当前数据所属的取数账号（换账号后旧数据作废）。 */
    ownerUserId: string;
    /** 已经跑过一次「开始查询」（桌面 `metLoaded`）。 */
    loaded: boolean;
    /** 正在读取已保存的反查结果。 */
    loading: boolean;
    /** 读取已保存结果失败的原始文案（界面给一行失败提示，本次会话从零开始反查）。 */
    loadError: string | null;
    /** 落库失败：降级为「仅本次会话」（桌面 `persistenceUnavailable`）。 */
    persistenceUnavailable: boolean;
    analysis: MobileFriendNetworkAnalysisProgress;
    selectedFriendId: string;
    visibleCount: number;
    cloud: MobileFriendNetworkCloudState;
    /** 云端总开关（`enableTrace` + 卡密）当前是否放行。 */
    cloudEnabled: boolean;
    profilesById: Record<string, MobileFriendNetworkProfile>;
    actionErrorKind: MobileFriendNetworkActionErrorKind | null;
    actionError: string | null;
    setStatus: (
        status: MobileFriendNetworkStatus,
        error?: string | null
    ) => void;
    setOwnerUserId: (ownerUserId: string) => void;
    setLoaded: (loaded: boolean) => void;
    setLoading: (loading: boolean) => void;
    setLoadError: (loadError: string | null) => void;
    setPersistenceUnavailable: (unavailable: boolean) => void;
    setAnalysis: (patch: Partial<MobileFriendNetworkAnalysisProgress>) => void;
    bumpAnalysisVersion: () => void;
    setSelectedFriendId: (selectedFriendId: string) => void;
    setVisibleCount: (visibleCount: number) => void;
    setCloud: (cloud: MobileFriendNetworkCloudState) => void;
    setCloudEnabled: (cloudEnabled: boolean) => void;
    setProfile: (userId: string, profile: MobileFriendNetworkProfile) => void;
    setActionError: (
        kind: MobileFriendNetworkActionErrorKind | null,
        detail?: string | null
    ) => void;
    reset: () => void;
};

const initialState = {
    status: 'idle' as MobileFriendNetworkStatus,
    error: null as string | null,
    ownerUserId: '',
    loaded: false,
    loading: false,
    loadError: null as string | null,
    persistenceUnavailable: false,
    analysis: {
        running: false,
        done: 0,
        total: 0,
        version: 0
    } as MobileFriendNetworkAnalysisProgress,
    selectedFriendId: '',
    visibleCount: MOBILE_FRIEND_NETWORK_PAGE_STEP,
    cloud: { ...emptyMobileFriendNetworkCloud },
    cloudEnabled: false,
    profilesById: {} as Record<string, MobileFriendNetworkProfile>,
    actionErrorKind: null as MobileFriendNetworkActionErrorKind | null,
    actionError: null as string | null
};

export const useMobileFriendNetworkStore = create<MobileFriendNetworkState>(
    (set) => ({
        ...initialState,
        setStatus(status, error = null) {
            set({ status, error });
        },
        setOwnerUserId(ownerUserId) {
            set({ ownerUserId });
        },
        setLoaded(loaded) {
            set({ loaded });
        },
        setLoading(loading) {
            set({ loading });
        },
        setLoadError(loadError) {
            set({ loadError });
        },
        setPersistenceUnavailable(persistenceUnavailable) {
            set({ persistenceUnavailable });
        },
        setAnalysis(patch) {
            set((state) => ({ analysis: { ...state.analysis, ...patch } }));
        },
        bumpAnalysisVersion() {
            set((state) => ({
                analysis: {
                    ...state.analysis,
                    version: state.analysis.version + 1
                }
            }));
        },
        setSelectedFriendId(selectedFriendId) {
            set({ selectedFriendId });
        },
        setVisibleCount(visibleCount) {
            set({ visibleCount });
        },
        setCloud(cloud) {
            set({ cloud });
        },
        setCloudEnabled(cloudEnabled) {
            set({ cloudEnabled });
        },
        setProfile(userId, profile) {
            set((state) => ({
                profilesById: { ...state.profilesById, [userId]: profile }
            }));
        },
        setActionError(kind, detail = null) {
            set({ actionErrorKind: kind, actionError: detail });
        },
        reset() {
            set(initialState);
        }
    })
);
