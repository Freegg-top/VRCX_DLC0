import { create } from 'zustand';

import { isAccountOnline } from '@/shared/accounts/multiAccountMode';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useRuntimeStore } from '@/state/runtimeStore';

/**
 * 后端运行时会话态的同步渲染镜像（多账号最终形态）。
 *
 * 契约（后端命令 `appRuntimeSessionState`）：
 * `{ activeAccountUserId: string | null, onlineAccountIds: string[] }`
 * —— 「正在提供会话的账号」与「当前在线的账号集合」。
 *
 * 命令未生成（bindings 里还没有该命令）时，`source` 恒为 'store'，
 * 所有读取方自动回落到 store 现有数据（runtimeStore.auth.currentUserId +
 * accountRegistryStore 的在线账号），因此本文件不依赖 bindings，
 * 命令式读取方（actingIdentityService）可以安全地同步调用。
 */

/** 会话态数据来源：后端命令 / store 兜底。 */
export type RuntimeSessionStateSource = 'command' | 'store';

export type RuntimeSessionState = {
    /** 正在提供会话的账号；无会话时为 null。 */
    activeAccountUserId: string | null;
    /** 当前在线的账号 id 列表（顺序不保证稳定）。 */
    onlineAccountIds: string[];
};

type RuntimeSessionStateStore = RuntimeSessionState & {
    /** 是否已经写入过一次（命令或兜底）。 */
    hydrated: boolean;
    source: RuntimeSessionStateSource;
    setRuntimeSessionState(
        payload: RuntimeSessionState & { source: RuntimeSessionStateSource }
    ): void;
    resetRuntimeSessionState(): void;
};

const EMPTY_RUNTIME_SESSION_STATE = {
    activeAccountUserId: null,
    onlineAccountIds: [] as string[],
    hydrated: false,
    source: 'store' as RuntimeSessionStateSource
};

export const useRuntimeSessionStateStore = create<RuntimeSessionStateStore>(
    (set) => ({
        ...EMPTY_RUNTIME_SESSION_STATE,
        setRuntimeSessionState({
            activeAccountUserId,
            onlineAccountIds,
            source
        }) {
            set({
                activeAccountUserId,
                onlineAccountIds,
                hydrated: true,
                source
            });
        },
        resetRuntimeSessionState() {
            set(EMPTY_RUNTIME_SESSION_STATE);
        }
    })
);

function normalizeUserId(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

/**
 * store 兜底会话态。
 *
 * 活跃会话账号取 `runtimeStore.auth.currentUserId`；在线集合取注册表里
 * 判定为在线的账号（active / warm / realtime 通道）。活跃会话账号始终算在线
 * —— 注册表可能还没刷新出它的状态。
 */
export function readStoreRuntimeSessionState(): RuntimeSessionState {
    const activeAccountUserId =
        normalizeUserId(useRuntimeStore.getState().auth.currentUserId) || null;
    const onlineAccountIds: string[] = [];
    for (const account of useAccountRegistryStore.getState().accounts) {
        if (
            isAccountOnline(account) &&
            !onlineAccountIds.includes(account.userId)
        ) {
            onlineAccountIds.push(account.userId);
        }
    }
    if (
        activeAccountUserId &&
        !onlineAccountIds.includes(activeAccountUserId)
    ) {
        onlineAccountIds.unshift(activeAccountUserId);
    }
    return { activeAccountUserId, onlineAccountIds };
}

/**
 * 同步读取当前会话态。
 *
 * 后端命令可用且已水合 → 用命令镜像（会话轮换由后端决定）；
 * 否则一律回落到 store 数据，行为与命令到位之前完全一致。
 */
export function getRuntimeSessionStateSnapshot(): RuntimeSessionState {
    const state = useRuntimeSessionStateStore.getState();
    if (state.hydrated && state.source === 'command') {
        return {
            activeAccountUserId: state.activeAccountUserId,
            onlineAccountIds: state.onlineAccountIds
        };
    }
    return readStoreRuntimeSessionState();
}

/** 同步读取「正在提供会话的账号」；无会话时为 null。 */
export function resolveActiveAccountUserId(): string | null {
    return getRuntimeSessionStateSnapshot().activeAccountUserId;
}

/** 同步读取在线账号 id 列表。 */
export function resolveOnlineAccountIds(): string[] {
    return getRuntimeSessionStateSnapshot().onlineAccountIds;
}
