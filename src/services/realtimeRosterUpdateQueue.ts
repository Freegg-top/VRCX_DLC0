import type { FriendPatchEntry } from '@/domain/friends/types';
import type { FriendLocationTime } from '@/platform/tauri/bindings';
import { signalFriendLogChanged } from '@/services/friendLogMutationService';
import type { RealtimeUserRecord } from '@/services/runtime-event-bridge/realtimeProjectionTypes';
import { useFriendLocationTimeStore } from '@/state/friendLocationTimeStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import {
    useSecondaryFriendRosterStore,
    type SecondaryFriendPatch
} from '@/state/secondaryFriendRosterStore';
import { useUserFactsStore } from '@/state/userFactsStore';

const COALESCE_WINDOW_MS = 500;

let pendingPatches: FriendPatchEntry[] = [];
let pendingUsers: RealtimeUserRecord[] = [];
let pendingFriendLogChanged = false;
let pendingLocationTimeSnapshot: FriendLocationTime[] | undefined;
let pendingOwnerUserId: string | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let lastFlushAt = 0;

function rosterOwnerUserId(): string | null {
    return useFriendRosterStore.getState().currentUserId;
}

function hasPendingRosterUpdates(): boolean {
    return (
        pendingPatches.length > 0 ||
        pendingUsers.length > 0 ||
        pendingFriendLogChanged ||
        pendingLocationTimeSnapshot !== undefined
    );
}

function clearFlushTimer(): void {
    if (flushTimer === null) {
        return;
    }
    clearTimeout(flushTimer);
    flushTimer = null;
}

function clearPendingRosterUpdates(): void {
    pendingPatches = [];
    pendingUsers = [];
    pendingFriendLogChanged = false;
    pendingLocationTimeSnapshot = undefined;
    pendingOwnerUserId = null;
}

function applyRosterUpdates(
    patches: FriendPatchEntry[],
    users: RealtimeUserRecord[],
    friendLogChanged: boolean,
    locationTimeSnapshot?: FriendLocationTime[]
): void {
    lastFlushAt = Date.now();
    if (users.length) {
        useUserFactsStore.getState().replaceUserFacts(users);
    }
    if (patches.length) {
        useFriendRosterStore.getState().applyFriendPatches(patches);
    }
    if (locationTimeSnapshot !== undefined) {
        useFriendLocationTimeStore
            .getState()
            .replaceSnapshot(locationTimeSnapshot);
    }
    if (friendLogChanged) {
        // 归属账号 = 这条通道名册的主人（活跃账号）；红点按账号记待读。
        signalFriendLogChanged(rosterOwnerUserId());
    }
}

function scheduleFlush(): void {
    if (flushTimer !== null) {
        return;
    }
    const elapsed = Date.now() - lastFlushAt;
    const delay = Math.max(0, COALESCE_WINDOW_MS - elapsed);
    flushTimer = setTimeout(() => {
        flushTimer = null;
        flushRealtimeRosterUpdates();
    }, delay);
}

function enqueueRosterUpdate(
    patches: FriendPatchEntry[],
    users: RealtimeUserRecord[],
    friendLogChanged: boolean,
    locationTimeSnapshot?: FriendLocationTime[]
): void {
    if (
        !patches.length &&
        !users.length &&
        !friendLogChanged &&
        locationTimeSnapshot === undefined
    ) {
        return;
    }
    const ownerUserId = rosterOwnerUserId();
    if (
        !hasPendingRosterUpdates() &&
        Date.now() - lastFlushAt >= COALESCE_WINDOW_MS
    ) {
        applyRosterUpdates(
            patches,
            users,
            friendLogChanged,
            locationTimeSnapshot
        );
        return;
    }
    if (hasPendingRosterUpdates() && pendingOwnerUserId !== ownerUserId) {
        flushRealtimeRosterUpdates();
    }
    pendingOwnerUserId = ownerUserId;
    pendingPatches.push(...patches);
    pendingUsers.push(...users);
    pendingFriendLogChanged = pendingFriendLogChanged || friendLogChanged;
    if (locationTimeSnapshot !== undefined) {
        pendingLocationTimeSnapshot = locationTimeSnapshot;
    }
    scheduleFlush();
}

export function queueRealtimeFriendRosterUpdate(
    patches: FriendPatchEntry[],
    friendLogChanged: boolean,
    locationTimeSnapshot?: FriendLocationTime[]
): void {
    enqueueRosterUpdate(patches, [], friendLogChanged, locationTimeSnapshot);
}

export function queueRealtimeUserFactsUpdate(
    users: RealtimeUserRecord[]
): void {
    enqueueRosterUpdate([], users, false);
}

export function flushRealtimeRosterUpdates(): void {
    clearFlushTimer();
    if (!hasPendingRosterUpdates()) {
        return;
    }
    const patches = pendingPatches;
    const users = pendingUsers;
    const friendLogChanged = pendingFriendLogChanged;
    const locationTimeSnapshot = pendingLocationTimeSnapshot;
    const ownerUserId = pendingOwnerUserId;
    clearPendingRosterUpdates();
    if (ownerUserId !== rosterOwnerUserId()) {
        return;
    }
    applyRosterUpdates(patches, users, friendLogChanged, locationTimeSnapshot);
}

export function hydrateFriendLocationTimes(
    snapshot: FriendLocationTime[]
): void {
    const store = useFriendLocationTimeStore.getState();
    if (!Object.keys(store.byUserId).length) {
        store.replaceSnapshot(snapshot);
    }
}

/**
 * 副账号名册的合并队列（按 owner 分桶的第二实例）。
 *
 * 与活跃账号的队列同款 500ms 合并语义，但每个账号各算各的窗口：
 * 多账号并行在线时一条通道的突发事件不会拖慢另一条通道的落地。
 * 活跃账号的队列（上面的 pending*）完全不受影响。
 */
type SecondaryPending = {
    patches: SecondaryFriendPatch[];
    generation: number;
    timer: ReturnType<typeof setTimeout> | null;
    lastFlushAt: number;
};

const secondaryPendingByOwner = new Map<string, SecondaryPending>();

function secondaryPendingOf(ownerUserId: string): SecondaryPending {
    let pending = secondaryPendingByOwner.get(ownerUserId);
    if (!pending) {
        pending = {
            patches: [],
            generation: 0,
            timer: null,
            lastFlushAt: 0
        };
        secondaryPendingByOwner.set(ownerUserId, pending);
    }
    return pending;
}

function applySecondaryRosterUpdates(
    ownerUserId: string,
    patches: SecondaryFriendPatch[],
    generation: number
): void {
    useSecondaryFriendRosterStore
        .getState()
        .applyPatches(ownerUserId, patches, generation);
}

export function flushSecondaryRosterUpdates(ownerUserId?: string): void {
    const owners = ownerUserId
        ? [ownerUserId]
        : Array.from(secondaryPendingByOwner.keys());
    for (const owner of owners) {
        const pending = secondaryPendingByOwner.get(owner);
        if (!pending) {
            continue;
        }
        if (pending.timer !== null) {
            clearTimeout(pending.timer);
            pending.timer = null;
        }
        if (!pending.patches.length) {
            continue;
        }
        const patches = pending.patches;
        const generation = pending.generation;
        pending.patches = [];
        pending.generation = 0;
        pending.lastFlushAt = Date.now();
        applySecondaryRosterUpdates(owner, patches, generation);
    }
}

/** 入队某个副账号通道的实时补丁；generation 回退（比缓冲里的更小）时整批丢弃。 */
export function queueSecondaryFriendRosterUpdate(
    ownerUserId: string,
    patches: readonly SecondaryFriendPatch[],
    generation: number
): void {
    const normalizedOwner = ownerUserId.trim();
    if (!normalizedOwner || !patches.length) {
        return;
    }
    const pending = secondaryPendingOf(normalizedOwner);
    if (
        Number.isFinite(generation) &&
        generation > 0 &&
        pending.generation > 0 &&
        generation < pending.generation
    ) {
        return;
    }
    const flushNow =
        !pending.patches.length &&
        Date.now() - pending.lastFlushAt >= COALESCE_WINDOW_MS;
    if (flushNow) {
        pending.lastFlushAt = Date.now();
        applySecondaryRosterUpdates(normalizedOwner, [...patches], generation);
        return;
    }
    pending.patches.push(...patches);
    if (Number.isFinite(generation) && generation > pending.generation) {
        pending.generation = generation;
    }
    if (pending.timer === null) {
        const elapsed = Date.now() - pending.lastFlushAt;
        const delay = Math.max(0, COALESCE_WINDOW_MS - elapsed);
        pending.timer = setTimeout(() => {
            pending.timer = null;
            flushSecondaryRosterUpdates(normalizedOwner);
        }, delay);
    }
}

export function resetSecondaryRosterUpdates(): void {
    for (const pending of secondaryPendingByOwner.values()) {
        if (pending.timer !== null) {
            clearTimeout(pending.timer);
        }
    }
    secondaryPendingByOwner.clear();
}

export function resetRealtimeRosterUpdates(): void {
    clearFlushTimer();
    clearPendingRosterUpdates();
    lastFlushAt = 0;
    resetSecondaryRosterUpdates();
}
