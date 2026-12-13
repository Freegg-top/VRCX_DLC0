import { create } from 'zustand';

import type { WorldProfileRecord } from '@/domain/entities/world';

/**
 * 世界详情页的渲染镜像。
 *
 * 事实仍然在后端（`app__world_get` / `app__vrchat_instance_get` /
 * `app__vrchat_instances_active_get` / `app__memo_*_world`），这里只保存这一页的窗口：
 *
 * - `world`：归一化后的世界资料（`worldProfileRepository.normalize` 的输出）；
 * - `detail`：桌面世界弹窗的 `detail` —— 失败时的一行说明（世界不存在 / 原始错误）；
 * - 房间列表：来源（世界资料里的房间 / 该世界的活跃房间）、已补全的房间详情、客户端分页；
 * - `memo`：本地备注（按 worldId 存，不分账号）；
 * - `action`：动作反馈（进行中 / 成功 key / 失败 key + 原始详情）。
 */

/** 客户端分页：每次「加载更多」多渲染一页房间。 */
export const MOBILE_WORLD_INSTANCE_PAGE_STEP = 20;

export type MobileWorldDetailStatus =
    | 'idle'
    | 'loading'
    | 'ready'
    | 'error'
    | 'host-unavailable';

/** 房间列表来源：世界资料自带的房间 / 该世界的活跃房间。 */
export type MobileWorldInstanceSource = 'world' | 'active';

export type MobileWorldInstancesStatus =
    | 'idle'
    | 'loading'
    | 'ready'
    | 'error'
    | 'host-unavailable';

export type MobileWorldMemoStatus = 'idle' | 'loading' | 'ready' | 'error';

export type MobileWorldDetailAction = {
    running: string | null;
    successKey: string | null;
    /** 已经插值好的成功文案（复制成功这类带值提示）；有它时优先于 `successKey`。 */
    successText: string | null;
    errorKey: string | null;
    error: string | null;
};

type MobileWorldDetailState = {
    worldId: string;
    status: MobileWorldDetailStatus;
    /** 原始错误文案（只给「查看详情」用，界面不直接显示）。 */
    error: string | null;
    /** 失败说明（桌面 `detail`）：世界不存在 / 刷新失败等一行文案。 */
    detail: string;
    /** 后端回 `World <id> not found.`：页面给「找不到世界」而不是通用失败态。 */
    notFound: boolean;
    world: WorldProfileRecord | null;
    refreshing: boolean;

    instanceSource: MobileWorldInstanceSource;
    instancesStatus: MobileWorldInstancesStatus;
    instancesError: string | null;
    /** `app__vrchat_instances_active_get` 的原始行（页面按 worldId 过滤）。 */
    activeInstanceRows: unknown[];
    /** location → `app__vrchat_instance_get` 的原始 JSON。 */
    instanceDetailsByLocation: Record<string, unknown>;
    instancesVisibleCount: number;

    memo: string;
    memoStatus: MobileWorldMemoStatus;
    memoError: string | null;

    action: MobileWorldDetailAction;

    beginLoad: (worldId: string) => void;
    setStatus: (status: MobileWorldDetailStatus, error?: string | null) => void;
    setDetail: (detail: string) => void;
    setNotFound: (notFound: boolean) => void;
    setWorld: (world: WorldProfileRecord | null) => void;
    setRefreshing: (refreshing: boolean) => void;
    setInstanceSource: (source: MobileWorldInstanceSource) => void;
    setInstances: (patch: {
        status?: MobileWorldInstancesStatus;
        error?: string | null;
        activeRows?: unknown[];
    }) => void;
    mergeInstanceDetails: (details: Record<string, unknown>) => void;
    clearInstanceDetails: () => void;
    setInstancesVisibleCount: (count: number) => void;
    setMemo: (memo: string) => void;
    setMemoState: (patch: {
        status?: MobileWorldMemoStatus;
        error?: string | null;
        memo?: string;
    }) => void;
    setAction: (patch: Partial<MobileWorldDetailAction>) => void;
    reset: () => void;
};

const initialAction: MobileWorldDetailAction = {
    running: null,
    successKey: null,
    successText: null,
    errorKey: null,
    error: null
};

const initialState = {
    worldId: '',
    status: 'idle' as MobileWorldDetailStatus,
    error: null as string | null,
    detail: '',
    notFound: false,
    world: null as WorldProfileRecord | null,
    refreshing: false,
    instanceSource: 'world' as MobileWorldInstanceSource,
    instancesStatus: 'idle' as MobileWorldInstancesStatus,
    instancesError: null as string | null,
    activeInstanceRows: [] as unknown[],
    instanceDetailsByLocation: {} as Record<string, unknown>,
    instancesVisibleCount: MOBILE_WORLD_INSTANCE_PAGE_STEP,
    memo: '',
    memoStatus: 'idle' as MobileWorldMemoStatus,
    memoError: null as string | null,
    action: initialAction
};

export const useMobileWorldDetailStore = create<MobileWorldDetailState>(
    (set) => ({
        ...initialState,
        beginLoad(worldId) {
            // 换世界：整页重置（上一个世界的资料 / 房间 / 备注全部作废）。
            set({ ...initialState, worldId, action: { ...initialAction } });
        },
        setStatus(status, error = null) {
            set({ status, error });
        },
        setDetail(detail) {
            set({ detail });
        },
        setNotFound(notFound) {
            set({ notFound });
        },
        setWorld(world) {
            set({ world });
        },
        setRefreshing(refreshing) {
            set({ refreshing });
        },
        setInstanceSource(instanceSource) {
            set({ instanceSource });
        },
        setInstances(patch) {
            set((state) => ({
                instancesStatus: patch.status ?? state.instancesStatus,
                instancesError:
                    patch.error === undefined
                        ? state.instancesError
                        : patch.error,
                activeInstanceRows: patch.activeRows ?? state.activeInstanceRows
            }));
        },
        mergeInstanceDetails(details) {
            if (!Object.keys(details).length) {
                return;
            }
            set((state) => ({
                instanceDetailsByLocation: {
                    ...state.instanceDetailsByLocation,
                    ...details
                }
            }));
        },
        clearInstanceDetails() {
            set({ instanceDetailsByLocation: {} });
        },
        setInstancesVisibleCount(instancesVisibleCount) {
            set({ instancesVisibleCount });
        },
        setMemo(memo) {
            set({ memo });
        },
        setMemoState(patch) {
            set((state) => ({
                memoStatus: patch.status ?? state.memoStatus,
                memoError:
                    patch.error === undefined ? state.memoError : patch.error,
                memo: patch.memo ?? state.memo
            }));
        },
        setAction(patch) {
            set((state) => ({ action: { ...state.action, ...patch } }));
        },
        reset() {
            set({ ...initialState, action: { ...initialAction } });
        }
    })
);
