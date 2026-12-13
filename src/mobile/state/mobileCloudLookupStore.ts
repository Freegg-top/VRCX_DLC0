import { create } from 'zustand';

import type {
    MobileCloudConnectionEntry,
    MobileCloudHistoryCursor,
    MobileCloudHistoryEntry,
    MobileCloudPreviousName,
    MobileCloudRosterEntry
} from '../components/cloudlookup/cloudLookupModel';

/**
 * 云端 DLCX 查询页的渲染镜像。
 *
 * 事实仍然在后端 / 云端：这里只保存「目标列表 + 每个目标当前这一份云端数据」：
 *
 * - `targets`：查询目标（落库在 configs 表 `VRCX_oversee_cloudLookupTargets`，
 *   与桌面同一个键，桌面加的目标在手机端直接可见）；
 * - `targetsById`：每个目标的轻量搜索（回溯）/ 全量回溯 / 历史 / 同行状态；
 * - `roster`：实例名册（按 location 查，与目标无关，整页只有一份）。
 *
 * 卡密 / 接口地址 / 授权状态**不在这里**：直接复用第 1 波的 `mobileDlcxStore`
 * （设置页「云端 DLCX」区块写的那一份），查询页只读。
 */

/** 单页历史条数（桌面 `PAGE_SIZE` 同值）。 */
export const MOBILE_CLOUD_HISTORY_PAGE_SIZE = 200;
/** 同行列表上限（桌面 `getUserConnections(userId, 200)` 同值）。 */
export const MOBILE_CLOUD_COMPANIONS_LIMIT = 200;
/** 实例名册上限（桌面 `ROSTER_LIMIT` 同值）。 */
export const MOBILE_CLOUD_ROSTER_LIMIT = 200;

export type MobileCloudLookupStatus =
    | 'idle'
    | 'loading'
    | 'ready'
    | 'error'
    | 'host-unavailable';

/** 轻量搜索（云端历史回溯）状态机（桌面 `CloudLookupSearchState` 同值）。 */
export type MobileCloudSearchState =
    | 'idle'
    | 'pending'
    | 'partial'
    | 'done'
    | 'error'
    | 'cancelled';

/** 全量回溯工单状态（桌面 `LookupState` 同值）。 */
export type MobileCloudLookupJobState =
    | 'idle'
    | 'running'
    | 'done'
    | 'error'
    | 'cancelled';

export type MobileCloudHistoryState = {
    entries: MobileCloudHistoryEntry[];
    user: Record<string, unknown> | null;
    previousNames: MobileCloudPreviousName[];
    archive: string;
    hasMore: boolean;
    nextCursor: MobileCloudHistoryCursor | null;
    pageCount: number;
    initialized: boolean;
    loading: boolean;
    loadingMore: boolean;
    /** 云端错误种类（只用于挑文案，界面不直接显示原始串）。 */
    errorKind: string;
    /** 失败的是首屏还是「加载更多」（决定重试打哪一个）。 */
    failedOperation: '' | 'initial' | 'more';
};

export type MobileCloudCompanionsState = {
    entries: MobileCloudConnectionEntry[];
    initialized: boolean;
    loading: boolean;
    errorKind: string;
    /** 隔离名单不可知：fail-closed，同行数据整体不展示。 */
    isolationBlocked: boolean;
};

export type MobileCloudRosterState = {
    /** 当前结果对应的 location（换 location 重新查）。 */
    location: string;
    entries: MobileCloudRosterEntry[];
    initialized: boolean;
    loading: boolean;
    errorKind: string;
    isolationBlocked: boolean;
};

export type MobileCloudLookupProgress = {
    scanned: number;
    total: number;
};

export type MobileCloudTargetState = {
    // 轻量搜索（云端历史回溯）
    searchState: MobileCloudSearchState;
    searchErrorKind: string;
    searchId: string;
    /** 已有 search_id 且失败于轮询 / 创建：允许「继续查询」。 */
    canResume: boolean;
    quotaLoading: boolean;
    // 全量回溯工单
    lookupState: MobileCloudLookupJobState;
    lookupErrorKind: string;
    lookupSubmitting: boolean;
    /** 回溯进度（`scanned / total`），界面按它拼文案；没有进度时为 null。 */
    lookupProgress: MobileCloudLookupProgress | null;
    // 数据区块
    history: MobileCloudHistoryState;
    companions: MobileCloudCompanionsState;
    /** 搜索 / 回溯进入终态时递增，历史区块据此重取权威历史。 */
    refreshToken: number;
};

function createInitialHistoryState(): MobileCloudHistoryState {
    return {
        entries: [],
        user: null,
        previousNames: [],
        archive: '',
        hasMore: false,
        nextCursor: null,
        pageCount: 0,
        initialized: false,
        loading: false,
        loadingMore: false,
        errorKind: '',
        failedOperation: ''
    };
}

function createInitialCompanionsState(): MobileCloudCompanionsState {
    return {
        entries: [],
        initialized: false,
        loading: false,
        errorKind: '',
        isolationBlocked: false
    };
}

export function createInitialCloudTargetState(): MobileCloudTargetState {
    return {
        searchState: 'idle',
        searchErrorKind: '',
        searchId: '',
        canResume: false,
        quotaLoading: false,
        lookupState: 'idle',
        lookupErrorKind: '',
        lookupSubmitting: false,
        lookupProgress: null,
        history: createInitialHistoryState(),
        companions: createInitialCompanionsState(),
        refreshToken: 0
    };
}

function createInitialRosterState(): MobileCloudRosterState {
    return {
        location: '',
        entries: [],
        initialized: false,
        loading: false,
        errorKind: '',
        isolationBlocked: false
    };
}

type MobileCloudLookupState = {
    status: MobileCloudLookupStatus;
    /** 原始错误文案（只给「查看详情」用，界面不直接显示）。 */
    error: string | null;
    /** 当前输出所属的取数账号（换账号后旧输出作废）。 */
    ownerUserId: string;
    targets: string[];
    targetsById: Record<string, MobileCloudTargetState>;
    roster: MobileCloudRosterState;
    setStatus: (status: MobileCloudLookupStatus, error?: string | null) => void;
    setOwnerUserId: (ownerUserId: string) => void;
    setTargets: (targets: readonly string[]) => void;
    updateTarget: (
        userId: string,
        patch: Partial<MobileCloudTargetState>
    ) => void;
    patchHistory: (
        userId: string,
        patch: Partial<MobileCloudHistoryState>
    ) => void;
    patchCompanions: (
        userId: string,
        patch: Partial<MobileCloudCompanionsState>
    ) => void;
    patchRoster: (patch: Partial<MobileCloudRosterState>) => void;
    bumpRefreshToken: (userId: string) => void;
    reset: () => void;
};

const initialState = {
    status: 'idle' as MobileCloudLookupStatus,
    error: null as string | null,
    ownerUserId: '',
    targets: [] as string[],
    targetsById: {} as Record<string, MobileCloudTargetState>,
    roster: createInitialRosterState()
};

export const useMobileCloudLookupStore = create<MobileCloudLookupState>(
    (set) => ({
        ...initialState,
        setStatus(status, error = null) {
            set({ status, error });
        },
        setOwnerUserId(ownerUserId) {
            set({ ownerUserId });
        },
        setTargets(targets) {
            set((state) => {
                const next: Record<string, MobileCloudTargetState> = {};
                for (const userId of targets) {
                    // 已经在的目标保留现有状态（重新进页面不丢已加载的数据）。
                    next[userId] =
                        state.targetsById[userId] ??
                        createInitialCloudTargetState();
                }
                return { targets: [...targets], targetsById: next };
            });
        },
        updateTarget(userId, patch) {
            set((state) => {
                const current =
                    state.targetsById[userId] ??
                    createInitialCloudTargetState();
                return {
                    targetsById: {
                        ...state.targetsById,
                        [userId]: { ...current, ...patch }
                    }
                };
            });
        },
        patchHistory(userId, patch) {
            set((state) => {
                const current =
                    state.targetsById[userId] ??
                    createInitialCloudTargetState();
                return {
                    targetsById: {
                        ...state.targetsById,
                        [userId]: {
                            ...current,
                            history: { ...current.history, ...patch }
                        }
                    }
                };
            });
        },
        patchCompanions(userId, patch) {
            set((state) => {
                const current =
                    state.targetsById[userId] ??
                    createInitialCloudTargetState();
                return {
                    targetsById: {
                        ...state.targetsById,
                        [userId]: {
                            ...current,
                            companions: { ...current.companions, ...patch }
                        }
                    }
                };
            });
        },
        patchRoster(patch) {
            set((state) => ({ roster: { ...state.roster, ...patch } }));
        },
        bumpRefreshToken(userId) {
            set((state) => {
                const current =
                    state.targetsById[userId] ??
                    createInitialCloudTargetState();
                return {
                    targetsById: {
                        ...state.targetsById,
                        [userId]: {
                            ...current,
                            refreshToken: current.refreshToken + 1
                        }
                    }
                };
            });
        },
        reset() {
            set({
                ...initialState,
                roster: createInitialRosterState()
            });
        }
    })
);
