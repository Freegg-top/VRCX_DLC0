import configRepository from '@/repositories/configRepository';
import type {
    RealtimeCurrentUserProjectionPayload,
    RealtimeEntryCorrectionPayload,
    RealtimeFeedProjectionPayload,
    RealtimeFriendProjectionPayload,
    RealtimeInstanceClosedProjectionPayload,
    RealtimeNotificationProjectionPayload,
    RealtimeUserProjectionPayload
} from '@/services/runtime-event-bridge/realtimeProjectionTypes';
import { isRecord } from '@/shared/utils/record';
import { useFeedLiveStore } from '@/state/feedLiveStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSecondaryFriendRosterStore } from '@/state/secondaryFriendRosterStore';
import { useVrcNotificationStore } from '@/state/vrcNotificationStore';

import { recordCurrentUserSnapshot } from './domainIngestionService';
import { signalFriendLogChanged } from './friendLogMutationService';
import { handleQueuedInstancePatch } from './realtimeInstanceQueueService';
import {
    flushRealtimeRosterUpdates,
    flushSecondaryRosterUpdates,
    queueRealtimeFriendRosterUpdate,
    queueRealtimeUserFactsUpdate,
    queueSecondaryFriendRosterUpdate
} from './realtimeRosterUpdateQueue';
import {
    notifyShellMenu,
    removeShellMenuNotify
} from './shellNotificationDotService';
import {
    expireVrcNotifications,
    markVrcNotificationsSeen,
    patchVrcNotification,
    upsertVrcNotification
} from './vrcNotificationService';

type ProjectionRecord = Record<string, unknown>;
type RuntimeState = ReturnType<typeof useRuntimeStore.getState>;
const CURRENT_USER_FRIEND_ARRAY_FIELDS = [
    'friends',
    'onlineFriends',
    'activeFriends',
    'offlineFriends'
];

function hasOwn(record: ProjectionRecord, key: string): boolean {
    return Object.prototype.hasOwnProperty.call(record, key);
}

function normalizeUserId(value: unknown): string {
    return typeof value === 'string'
        ? value.trim()
        : String(value ?? '').trim();
}

function trimCorrectionId(value: unknown): string {
    return typeof value === 'string'
        ? value.trim()
        : String(value ?? '').trim();
}

function getCurrentUserSnapshot(
    runtimeState: RuntimeState = useRuntimeStore.getState()
) {
    return isRecord(runtimeState.auth.currentUserSnapshot)
        ? runtimeState.auth.currentUserSnapshot
        : null;
}

function currentUserDisplayName(snapshot: ProjectionRecord, fallback = '') {
    return (
        normalizeUserId(snapshot.displayName) ||
        normalizeUserId(snapshot.username) ||
        normalizeUserId(snapshot.id) ||
        normalizeUserId(fallback)
    );
}

function hasCompleteCurrentUserFriendBucketSnapshot(source: ProjectionRecord) {
    return CURRENT_USER_FRIEND_ARRAY_FIELDS.every((field) =>
        Array.isArray(source[field])
    );
}

function getCurrentUserProjectionFriendBucketSource(
    payload: RealtimeCurrentUserProjectionPayload
) {
    const patch = payload.patch;
    return hasCompleteCurrentUserFriendBucketSnapshot(patch) ? patch : null;
}

function mergeCurrentUserProjectionSnapshot(
    runtimeState: RuntimeState,
    payload: RealtimeCurrentUserProjectionPayload
) {
    const currentSnapshot = getCurrentUserSnapshot(runtimeState);
    const completeFriendBucketSource =
        getCurrentUserProjectionFriendBucketSource(payload);
    const nextSnapshot: ProjectionRecord = {
        ...currentSnapshot,
        ...payload.patch
    };

    if (completeFriendBucketSource) {
        for (const field of CURRENT_USER_FRIEND_ARRAY_FIELDS) {
            nextSnapshot[field] = completeFriendBucketSource[field];
        }
    }

    if (currentSnapshot) {
        for (const field of CURRENT_USER_FRIEND_ARRAY_FIELDS) {
            if (
                !completeFriendBucketSource &&
                Array.isArray(currentSnapshot[field])
            ) {
                nextSnapshot[field] = currentSnapshot[field];
            }
        }
    }

    return nextSnapshot;
}

function handleRealtimeFeedProjection(payload: RealtimeFeedProjectionPayload) {
    // 并行在线：每个在线账号各有一条 WS 通道，副账号的实时 feed 也要进 live store
    // （合流 / 聚焦查询按 owner 归并）。旧实现按「ownerUserId !== 当前账号」整批丢弃，
    // 合流视图因此永远看不到副账号的实时动态；活跃账号路径逐字节不变。
    const currentUserId = useRuntimeStore.getState().auth.currentUserId ?? '';
    const ownerUserId = normalizeUserId(payload.ownerUserId) || currentUserId;
    const upserts = payload.upserts.filter(
        (upsert) => Object.keys(upsert.entry).length > 0
    );
    useFeedLiveStore.getState().pushEntries(upserts, {
        ownerUserId
    });
    useFeedLiveStore.getState().pushPatches(payload.patches);
}

function clearNotificationMenuIfNoUnseen() {
    if (useVrcNotificationStore.getState().unseenCount === 0) {
        removeShellMenuNotify('notification');
    }
}

function notifyNotificationMenu(notification: ProjectionRecord) {
    if (notification.version === 2 && notification.seen !== false) {
        return;
    }
    notifyShellMenu('notification');
}

function parseStringArray(value: unknown): string[] {
    if (Array.isArray(value)) {
        return value.map((entry) => normalizeUserId(entry)).filter(Boolean);
    }
    if (typeof value !== 'string') {
        return [];
    }
    try {
        const parsed = JSON.parse(value);
        return Array.isArray(parsed)
            ? parsed.map((entry) => normalizeUserId(entry)).filter(Boolean)
            : [];
    } catch {
        return [];
    }
}

async function shouldNotifyInstanceClosed(): Promise<boolean> {
    try {
        const filters = parseStringArray(
            await configRepository.getString(
                'VRCX_notificationTableFilters',
                '[]'
            )
        );
        return !filters.length || filters.includes('instance.closed');
    } catch {
        return true;
    }
}

/**
 * 副账号通道的好友投影：只落到 secondaryFriendRosterStore。
 *
 * 刻意不碰主名册 / 位置时间 —— 它们都是活跃账号的视图，副账号的增量混进去会把
 * 「当前账号的好友」显示成别的账号的数据。
 * generation 交给队列 + store 按 owner 分桶校验（副通道与主通道不同源）。
 *
 * 好友日志信号是**例外**：副账号的好友日志变化必须照发（带 ownerUserId），
 * 否则聚合页 / 聚焦该账号时既不亮红点、也不自动刷新。
 */
function handleSecondaryFriendProjection(
    ownerUserId: string,
    payload: RealtimeFriendProjectionPayload
) {
    const removalIds = payload.removals
        .map((userId) => normalizeUserId(userId))
        .filter(Boolean);
    if (removalIds.length) {
        // 先把该账号缓冲里的补丁落地，避免合并窗口里的旧补丁把已删除的好友复活。
        flushSecondaryRosterUpdates(ownerUserId);
        useSecondaryFriendRosterStore
            .getState()
            .removeFriends(ownerUserId, removalIds);
    }

    const patches = payload.patches.map((patchEntry) => {
        const record = patchEntry.record;
        return {
            userId: normalizeUserId(
                patchEntry.userId || record.id || record.userId
            ),
            record,
            presence: patchEntry.presence
        };
    });
    queueSecondaryFriendRosterUpdate(ownerUserId, patches, payload.generation);

    if (payload.friendLogChanged) {
        signalFriendLogChanged(ownerUserId);
    }
}

function handleRealtimeFriendProjection(
    payload: RealtimeFriendProjectionPayload
) {
    const ownerUserId = normalizeUserId(payload.ownerUserId);
    const activeUserId = normalizeUserId(
        useRuntimeStore.getState().auth.currentUserId
    );
    // 带归属且不是活跃账号 → 副账号通道；缺省或等于活跃账号 → 现有链路完全不动。
    if (ownerUserId && ownerUserId !== activeUserId) {
        handleSecondaryFriendProjection(ownerUserId, payload);
        return;
    }

    const removalIds = payload.removals
        .map((userId) => normalizeUserId(userId))
        .filter(Boolean);
    if (removalIds.length) {
        flushRealtimeRosterUpdates();
        for (const userId of removalIds) {
            useFriendRosterStore.getState().removeFriend(userId);
        }
    }

    const patchEntries = payload.patches.map((patchEntry) => {
        const record = patchEntry.record;
        return {
            userId: normalizeUserId(
                patchEntry.userId || record.id || record.userId
            ),
            patch: record,
            presence: patchEntry.presence,
            generation: payload.generation
        };
    });
    queueRealtimeFriendRosterUpdate(
        patchEntries,
        payload.friendLogChanged,
        payload.locationTimeSnapshot ?? undefined
    );
}

export function handleRealtimeUserCacheProjection(
    payload: RealtimeUserProjectionPayload
) {
    queueRealtimeUserFactsUpdate(payload.users);
}

async function handleRealtimeNotificationProjection(
    payload: RealtimeNotificationProjectionPayload
) {
    // 归属账号：缺省 = 活跃会话账号（主通道）；带 ownerUserId = 该账号自己的通道。
    const ownerUserId =
        normalizeUserId(payload.ownerUserId) ||
        normalizeUserId(useRuntimeStore.getState().auth.currentUserId);

    if (payload.expiredIds.length) {
        expireVrcNotifications(payload.expiredIds, ownerUserId);
    }
    if (payload.seenIds.length) {
        markVrcNotificationsSeen(payload.seenIds, ownerUserId);
    }

    for (const upsert of payload.upserts) {
        let notification = upsert.notification;
        if (!notification.id) {
            continue;
        }
        const existingNotification = useVrcNotificationStore
            .getState()
            .rowsByOwner[ownerUserId]?.find(
                (row) => row.id === notification.id
            );
        const insertDefaults = upsert.insertDefaults;
        if (
            !existingNotification &&
            insertDefaults &&
            Object.keys(insertDefaults).length
        ) {
            notification = {
                ...insertDefaults,
                ...notification
            };
        }
        upsertVrcNotification(notification, ownerUserId);
        const mergedNotification =
            useVrcNotificationStore
                .getState()
                .rowsByOwner[ownerUserId]?.find(
                    (row) => row.id === notification.id
                ) || notification;
        if (upsert.notifyMenu) {
            notifyNotificationMenu(mergedNotification);
        }
    }

    if (payload.clearMenuIfNoUnseen) {
        clearNotificationMenuIfNoUnseen();
    }
}

function handleRealtimeEntryCorrection(
    payload: RealtimeEntryCorrectionPayload
) {
    const id = trimCorrectionId(payload.id);
    if (!id || !Object.keys(payload.fields).length) {
        return;
    }
    if (payload.stream === 'notification') {
        patchVrcNotification(id, payload.fields);
    }
}

function handleRealtimeCurrentUserProjection(
    payload: RealtimeCurrentUserProjectionPayload
) {
    const runtimeStore = useRuntimeStore.getState();
    const snapshot = mergeCurrentUserProjectionSnapshot(runtimeStore, payload);
    runtimeStore.setAuthBootstrap({
        currentUserSnapshot: snapshot,
        currentUserDisplayName: currentUserDisplayName(
            snapshot,
            runtimeStore.auth.currentUserDisplayName
        )
    });
    const patch = payload.patch;
    if (hasOwn(patch, 'queuedInstance')) {
        const queuedInstance = normalizeUserId(patch.queuedInstance);
        if (queuedInstance) {
            handleQueuedInstancePatch(queuedInstance);
        } else if (useRuntimeStore.getState().instanceQueue.active) {
            useRuntimeStore.getState().clearInstanceQueueState();
        }
    }
    if (payload.gameStatePatch) {
        runtimeStore.setGameState(payload.gameStatePatch);
    }
    recordCurrentUserSnapshot(snapshot, {
        endpoint: runtimeStore.auth.currentUserEndpoint,
        source: 'currentUser'
    });
}

async function handleRealtimeInstanceClosedProjection(
    payload: RealtimeInstanceClosedProjectionPayload
) {
    const notification = payload.notification;
    if (!notification.id) {
        return;
    }
    upsertVrcNotification(notification);
    if (await shouldNotifyInstanceClosed()) {
        notifyShellMenu('notification');
    }
}

export {
    handleRealtimeCurrentUserProjection,
    handleRealtimeEntryCorrection,
    handleRealtimeFeedProjection,
    handleRealtimeFriendProjection,
    handleRealtimeInstanceClosedProjection,
    handleRealtimeNotificationProjection
};
