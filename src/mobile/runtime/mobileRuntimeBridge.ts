import { tauriClient } from '@/platform/tauri/client';
import {
    applyAuthenticatedRuntimePhaseSnapshot,
    currentRealtimeTransportGeneration,
    handleAuthenticatedRuntimeRealtimeStatus,
    matchesAuthenticatedRuntimeAuthFailure,
    resetAuthenticatedRuntimeMirror
} from '@/services/authenticatedRuntimeService';
import { handleRuntimeAuthFailure } from '@/services/authSessionRecoveryService';
import { hydrateFriendLocationTimes } from '@/services/realtimeRosterUpdateQueue';
import {
    flushPendingBackendRealtimeProjectionEvents,
    handleBackendRealtimeProjectionEvent,
    prunePendingBackendRealtimeProjectionEvents,
    resetBackendRealtimeProjectionState
} from '@/services/runtime-event-bridge/backendRealtimeProjection';
import {
    handleAuthenticatedSessionProjection,
    handleBackendRuntimeSyncSnapshot,
    hydrateBackendRuntimeSnapshot
} from '@/services/runtime-event-bridge/backendRuntimeHydration';
import type {
    RuntimeEvent,
    RuntimeEventName
} from '@/services/runtime-event-bridge/types';
import { applyVrcStatusSnapshot } from '@/services/vrcStatusService';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSessionStore } from '@/state/sessionStore';

import { commands } from '../bindings';
import { useMobileAccountScopeStore } from '../state/mobileAccountScopeStore';
import { ingestMobileFeedProjection, resetMobileFeed } from './feedController';
import {
    bindMobileNotificationActivation,
    flushPendingMobileActivation,
    takeMobileNotificationActivation
} from './mobileActivationController';
import { resetMobileUserTablesCache } from './mobileHost';
import { bindMobileSyncStatusRefresh } from './mobileSyncStatusController';
import {
    ingestMobileNotificationProjection,
    resetMobileNotifications
} from './notificationsController';
import { clearMobileSearch } from './searchController';

/**
 * 移动端运行时桥。
 *
 * 桌面 `runtimeEventBridgeService.bindRuntimeEvents()` 订阅 60+ 个事件并水合一大票
 * 桌面专属状态（窗口外观、托盘、深链、桌面通知激活、截图库、打印清理……）。
 * 手机端只订阅「登录 + 好友名册 + 三个列表页」这条链路上真正需要的事件，其余一律不接：
 *
 * - 会话 / 运行时阶段：`authenticatedSessionProjection`、`authenticatedRuntimePhase`；
 * - 实时名册：`realtimeFriendProjection`、`realtimeUserProjection`、
 *   `realtimeCurrentUserProjection`、`realtimeInstanceClosedProjection`；
 * - 列表页实时增量：`realtimeFeedProjection`（动态）、`realtimeNotificationProjection`
 *   （通知）—— 走移动端自己的控制器，不进桌面那套 store / 托盘红点；
 * - 连接与同步：`realtimeWsStatus`、`realtimeProjectionSync`；
 * - 登录页服务状态：`vrcStatus`；
 * - 会话失效：`runtimeVrchatAuthFailure`（回到登录页）；
 * - 系统通知点击：`mobileNotificationActivation`（payload 为空对象，收到后 take 一次
 *   `app__mobile_notification_activation_take`；冷启动 / 回前台由控制器自己补 take）。
 *
 * 事件订阅走共享的 `tauriClient.events`，命令一律走 `@/mobile/bindings`。
 */

const MOBILE_RUNTIME_EVENTS = [
    'authenticatedSessionProjection',
    'authenticatedRuntimePhase',
    'realtimeWsStatus',
    'realtimeProjectionSync',
    'realtimeFriendProjection',
    'realtimeUserProjection',
    'realtimeCurrentUserProjection',
    'realtimeInstanceClosedProjection',
    'realtimeFeedProjection',
    'realtimeNotificationProjection',
    'vrcStatus',
    'runtimeVrchatAuthFailure'
] as const satisfies readonly RuntimeEventName[];

/**
 * 移动专属事件（不在生成的 `BackendRuntimeEventPayloadMap` 里，按名字订阅）。
 *
 * `mobileNotificationActivation`：用户点了系统通知；payload 为空对象，
 * 真正的目标要再调一次 take 命令（一次消费语义）。
 */
const MOBILE_NOTIFICATION_ACTIVATION_EVENT = 'mobileNotificationActivation';

function reconcilePendingProjectionEvents(): void {
    prunePendingBackendRealtimeProjectionEvents();
    flushPendingBackendRealtimeProjectionEvents();
}

/**
 * 列表页投影的门卫（与共享 `backendRealtimeProjection` 的主通道判定同口径）。
 *
 * 动态 / 通知不进桌面 store，所以不能借共享门卫投递；这里只做同样的三件事：
 * 会话就绪、投影 generation 与当前通道一致、账号没换。
 */
function isMobileRealtimeProjectionOwner(): boolean {
    const runtimeState = useRuntimeStore.getState();
    const snapshot = runtimeState.backendRuntime;
    const session = runtimeState.authenticatedSession.session;
    return Boolean(
        snapshot?.phase === 'running' &&
        snapshot.wsStatus !== 'authFailure' &&
        snapshot.mode !== 'headless' &&
        session &&
        runtimeState.auth.currentUserId === session.userId &&
        useSessionStore.getState().sessionPhase === 'ready'
    );
}

function shouldDeliverMobileProjection(payload: {
    generation?: number;
}): boolean {
    if (!isMobileRealtimeProjectionOwner()) {
        return false;
    }
    const generation = Number(payload?.generation);
    const authoritative = currentRealtimeTransportGeneration();
    if (
        Number.isFinite(generation) &&
        generation > 0 &&
        authoritative !== null &&
        generation !== authoritative
    ) {
        return false;
    }
    return true;
}

/** 账号换了 / 登出时清掉三个列表页的镜像（首登不触发）。 */
let lastScopeUserId = '';

/**
 * 作废账号范围的列表页镜像（动态 / 通知 / 搜索）。
 *
 * 聚焦是会话内的临时筛选：从聚合切到聚焦、或换聚焦账号时，旧视角的行必须整个
 * 作废，否则会出现「聚焦 A 却显示 B 的数据」。桌面换视角时由各查询的 owner 范围
 * 重查兜底；手机端三个列表页的镜像没有 owner 维度，只能整体清掉再重查。
 *
 * 账号绑定页面（动态 / 通知 / 搜索 / 好友资料）在聚合态与「聚焦非活跃账号」时
 * 整页不可用（外壳 `MobileShell` 的门），页面卸载后重新挂载会自己重查。
 */
export function invalidateMobileAccountScopeMirrors(): void {
    resetMobileFeed();
    resetMobileNotifications();
    clearMobileSearch();
}

function syncMobileListScope(): void {
    const userId = String(
        useRuntimeStore.getState().auth.currentUserId ?? ''
    ).trim();
    if (userId === lastScopeUserId) {
        return;
    }
    const hadScope = Boolean(lastScopeUserId);
    lastScopeUserId = userId;
    if (!hadScope) {
        return;
    }
    invalidateMobileAccountScopeMirrors();
    // 聚焦是会话内的临时筛选：换会话账号 / 登出后不得把上一个会话的视角带过来。
    useMobileAccountScopeStore.getState().reset();
    resetMobileUserTablesCache();
}

function handleRuntimeEvent(event: RuntimeEvent): void {
    switch (event.name) {
        case 'authenticatedSessionProjection':
            handleAuthenticatedSessionProjection(
                event.payload,
                reconcilePendingProjectionEvents
            );
            syncMobileListScope();
            // 冷启动时 take 到的通知目标可能早于会话就绪：会话好了再试着跳。
            flushPendingMobileActivation();
            return;
        case 'authenticatedRuntimePhase':
            applyAuthenticatedRuntimePhaseSnapshot(event.payload);
            return;
        case 'realtimeWsStatus':
            handleAuthenticatedRuntimeRealtimeStatus(event.payload);
            return;
        case 'realtimeProjectionSync':
            handleBackendRuntimeSyncSnapshot(
                event.payload.snapshot,
                reconcilePendingProjectionEvents
            );
            syncMobileListScope();
            return;
        case 'realtimeFeedProjection':
            if (shouldDeliverMobileProjection(event.payload)) {
                ingestMobileFeedProjection(event.payload);
            }
            return;
        case 'realtimeNotificationProjection':
            if (shouldDeliverMobileProjection(event.payload)) {
                ingestMobileNotificationProjection(event.payload);
            }
            return;
        case 'vrcStatus':
            applyVrcStatusSnapshot(event.payload);
            return;
        case 'runtimeVrchatAuthFailure':
            if (matchesAuthenticatedRuntimeAuthFailure(event.payload)) {
                void handleRuntimeAuthFailure(event.payload);
            }
            return;
        default:
            handleBackendRealtimeProjectionEvent(event);
    }
}

let bridgePromise: Promise<() => void> | null = null;

/**
 * 订阅移动端需要的后端事件。
 * 幂等：重复调用返回同一个清理函数。
 */
export function startMobileRuntimeBridge(): Promise<() => void> {
    bridgePromise ??= (async () => {
        resetBackendRealtimeProjectionState();
        resetAuthenticatedRuntimeMirror();
        useSessionStore.getState().setTransportStatus('runtime-subscribing');

        const unsubscribers: Array<() => void> = [];
        const results = await Promise.allSettled(
            MOBILE_RUNTIME_EVENTS.map((name) =>
                tauriClient.events.subscribe(name, (payload) => {
                    handleRuntimeEvent({ name, payload } as RuntimeEvent);
                })
            )
        );
        for (const result of results) {
            if (result.status === 'fulfilled') {
                unsubscribers.push(result.value);
            } else {
                console.warn(
                    '[mobile-runtime] event subscription failed:',
                    result.reason
                );
            }
        }

        // 系统通知点击：payload 为空对象，收到后 take 一次目标。
        try {
            unsubscribers.push(
                await tauriClient.events.subscribe(
                    MOBILE_NOTIFICATION_ACTIVATION_EVENT,
                    () => {
                        void takeMobileNotificationActivation();
                    }
                )
            );
        } catch (error) {
            console.warn(
                '[mobile-runtime] notification activation subscription failed:',
                error
            );
        }

        // 冷启动 + 回前台：补 take 一次通知目标，并刷新「上次同步」。
        const unbindActivation = bindMobileNotificationActivation();
        const unbindSyncStatus = bindMobileSyncStatusRefresh();

        useSessionStore.getState().setTransportStatus('runtime-subscribed');

        return () => {
            resetBackendRealtimeProjectionState();
            resetAuthenticatedRuntimeMirror();
            unbindActivation();
            unbindSyncStatus();
            for (const unsubscribe of unsubscribers) {
                try {
                    unsubscribe();
                } catch (error) {
                    console.debug(
                        '[mobile-runtime] unsubscribe failed:',
                        error
                    );
                }
            }
        };
    })();

    return bridgePromise;
}

/**
 * 从后端取一次「运行时组合快照」并水合到渲染镜像：
 * 后端会话投影 → 会话恢复（`sessionPhase: ready`），随后应用好友名册基线。
 *
 * 冷启动（后端已有会话）与登录成功后都走这里；命令缺失或失败由调用方兜底。
 */
export async function hydrateMobileRuntime(): Promise<void> {
    const combined = await commands.appBackendRuntimeCombinedSnapshotGet();
    await hydrateBackendRuntimeSnapshot(
        combined.backendRuntime,
        combined.authenticatedSession,
        reconcilePendingProjectionEvents
    );
    applyAuthenticatedRuntimePhaseSnapshot(combined.authenticatedRuntimePhase);
    hydrateFriendLocationTimes(combined.friendLocationTimes);
    syncMobileListScope();
    flushPendingMobileActivation();
}

/** 登录页顶部的 VRChat 服务状态条：失败静默（命令可能不在移动子集里）。 */
export async function refreshMobileVrcStatus(): Promise<void> {
    try {
        applyVrcStatusSnapshot(await commands.appVrcStatusRefresh());
    } catch (error) {
        console.debug('[mobile-runtime] vrc status refresh failed:', error);
    }
}
