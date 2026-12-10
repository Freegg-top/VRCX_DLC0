import { create } from 'zustand';

import { presenceSection, type PresenceEntry } from '@/domain/friends/presence';
import { isRecord } from '@/shared/utils/record';

/**
 * 副账号（非活跃会话账号）的实时好友名册。
 *
 * 活跃账号的名册仍在 friendRosterStore（富字段 + presence 修订号），这里只存
 * 「副账号 → 好友行」的最小切片：多账号并行在线后，每个在线账号各有一条 WS 通道，
 * 它们的 friend 投影都要落地到 UI，而不能像以前那样被门卫丢弃。
 *
 * 与主名册的三点刻意差异：
 * 1. presence 只有三档（online / active / offline）+ 位置，够合流视图分桶与显示即可；
 * 2. generation 按 owner 分桶 —— 副通道的 generation 与主通道不同源，
 *    不能拿主通道的 transport generation 校验，只能各自记「见过的最大值」；
 * 3. 水合行（来自落库名册快照）可能完全没有在场数据 → presence 为 null，
 *    合流时按离线归桶，但仍显示「上一次的记录」（名字 / 头像），不合成恒离线行。
 */

export type SecondaryPresenceKind = 'online' | 'active' | 'offline';

/** 副账号好友的在场信息（null = 还没有任何在场数据）。 */
export type SecondaryFriendPresence = {
    kind: SecondaryPresenceKind;
    location?: string | null;
    updatedAt?: string | null;
};

export type SecondaryFriendRow = {
    userId: string;
    displayName: string;
    avatarUrl?: string | null;
    presence: SecondaryFriendPresence | null;
};

export type SecondaryRosterSlice = {
    rowsById: Record<string, SecondaryFriendRow>;
    /** 该账号通道自身见过的最大 generation（回退的旧批次整批丢弃）。 */
    lastGeneration: number;
    /** 行内容版本号：只有行真的变了才 +1。 */
    revision: number;
};

/** 实时补丁（与 Rust `FriendProjectionPatch` 兼容，字段全部按「可能缺失」读取）。 */
export type SecondaryFriendPatch = {
    userId?: string | null;
    record?: unknown;
    presence?: PresenceEntry | null;
};

/**
 * 水合行（`app__account_friend_rosters` 的 friends）。
 *
 * `state` / `location` / `lastSeenAt` 是后端并行改造后才会带出的在场字段，
 * bindings 重生成前类型里还没有 —— 这里声明成可选，读取时安全访问。
 */
export type SecondaryRosterHydrationEntry = {
    userId?: string | null;
    displayName?: string | null;
    avatarUrl?: string | null;
    state?: string | null;
    location?: string | null;
    lastSeenAt?: string | null;
};

export type SecondaryRosterHydrationOwner = {
    ownerUserId?: string | null;
    friends?: readonly SecondaryRosterHydrationEntry[] | null;
};

type SecondaryFriendRosterState = {
    rostersByOwner: Record<string, SecondaryRosterSlice>;
    /** 从落库名册快照灌入（排除活跃账号：它的实时名册在 friendRosterStore）。 */
    hydrateRosters(
        rosters: readonly SecondaryRosterHydrationOwner[] | null | undefined,
        options?: { excludeOwnerUserId?: string | null }
    ): void;
    /** 应用某个副账号通道的实时补丁；generation 回退（更小）时整批丢弃。 */
    applyPatches(
        ownerUserId: string,
        patches: readonly SecondaryFriendPatch[] | null | undefined,
        generation: number
    ): void;
    removeFriends(
        ownerUserId: string,
        userIds: readonly string[] | null | undefined
    ): void;
    /** 账号被移除 / 凭据删除后清掉对应切片。 */
    clearOwner(ownerUserId: string): void;
    /** 只保留给定账号的切片（注册表重载时用，顺带清掉已移除账号）。 */
    pruneOwners(keepOwnerUserIds: Iterable<string>): void;
    resetSecondaryRosters(): void;
};

const EMPTY_ROSTERS: Record<string, SecondaryRosterSlice> = {};

function normalizeId(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

function normalizeOptionalString(value: unknown): string | null {
    const normalized = normalizeId(value);
    return normalized || null;
}

function normalizePresenceKind(value: unknown): SecondaryPresenceKind | null {
    if (typeof value !== 'string') {
        return null;
    }
    switch (value.trim().toLowerCase()) {
        case 'online':
            return 'online';
        case 'active':
            return 'active';
        case 'offline':
            return 'offline';
        default:
            return null;
    }
}

/** 实时 presence → 精简在场：桶取 presenceSection，位置取实例 tag。 */
function presenceFromEntry(entry: PresenceEntry): SecondaryFriendPresence {
    const view = entry.view;
    const kind = presenceSection(view);
    // 只有 online / pendingOffline 带 place；其余档位没有位置可言。
    const location =
        view.kind === 'online' || view.kind === 'pendingOffline'
            ? normalizeOptionalString(view.place?.location?.tag)
            : null;
    return { kind, location, updatedAt: new Date().toISOString() };
}

/** 落库行 → 在场：只有带 state 字段时才算有在场数据。 */
function presenceFromHydration(
    entry: SecondaryRosterHydrationEntry
): SecondaryFriendPresence | null {
    const kind = normalizePresenceKind(entry.state);
    if (!kind) {
        return null;
    }
    return {
        kind,
        location: normalizeOptionalString(entry.location),
        updatedAt: normalizeOptionalString(entry.lastSeenAt)
    };
}

function isSamePresence(
    left: SecondaryFriendPresence | null,
    right: SecondaryFriendPresence | null
): boolean {
    if (left === right) {
        return true;
    }
    if (!left || !right) {
        return false;
    }
    return (
        left.kind === right.kind &&
        (left.location ?? null) === (right.location ?? null) &&
        (left.updatedAt ?? null) === (right.updatedAt ?? null)
    );
}

function isSameRow(
    left: SecondaryFriendRow | undefined,
    right: SecondaryFriendRow
): boolean {
    return Boolean(
        left &&
        left.displayName === right.displayName &&
        (left.avatarUrl ?? null) === (right.avatarUrl ?? null) &&
        isSamePresence(left.presence, right.presence)
    );
}

function createSlice(
    rowsById: Record<string, SecondaryFriendRow>,
    lastGeneration: number,
    revision: number
): SecondaryRosterSlice {
    return { rowsById, lastGeneration, revision };
}

export const useSecondaryFriendRosterStore = create<SecondaryFriendRosterState>(
    (set, get) => ({
        rostersByOwner: EMPTY_ROSTERS,
        hydrateRosters(rosters, { excludeOwnerUserId = null } = {}) {
            if (!Array.isArray(rosters)) {
                return;
            }
            const excluded = normalizeId(excludeOwnerUserId);
            const current = get().rostersByOwner;
            let nextRosters: Record<string, SecondaryRosterSlice> | null = null;

            for (const roster of rosters) {
                const ownerUserId = normalizeId(roster?.ownerUserId);
                if (!ownerUserId || ownerUserId === excluded) {
                    continue;
                }
                const entries = Array.isArray(roster?.friends)
                    ? roster.friends
                    : [];
                const slice = current[ownerUserId];
                // 水合只补基础字段：已经在内存里的实时 presence 更准，不能被
                // 落库快照（可能没有在场字段）覆盖掉。
                const rowsById: Record<string, SecondaryFriendRow> = {
                    ...slice?.rowsById
                };
                let changed = !slice;
                for (const entry of entries) {
                    const userId = normalizeId(entry?.userId);
                    if (!userId) {
                        continue;
                    }
                    const existing = rowsById[userId];
                    const nextRow: SecondaryFriendRow = {
                        userId,
                        displayName:
                            normalizeId(entry?.displayName) ||
                            existing?.displayName ||
                            userId,
                        avatarUrl:
                            normalizeOptionalString(entry?.avatarUrl) ??
                            existing?.avatarUrl ??
                            null,
                        presence:
                            existing?.presence ??
                            presenceFromHydration(entry ?? {})
                    };
                    if (isSameRow(existing, nextRow)) {
                        continue;
                    }
                    rowsById[userId] = nextRow;
                    changed = true;
                }
                if (!changed) {
                    continue;
                }
                nextRosters ??= { ...current };
                nextRosters[ownerUserId] = createSlice(
                    rowsById,
                    slice?.lastGeneration ?? 0,
                    (slice?.revision ?? 0) + 1
                );
            }

            if (nextRosters) {
                set({ rostersByOwner: nextRosters });
            }
        },
        applyPatches(ownerUserId, patches, generation) {
            const normalizedOwner = normalizeId(ownerUserId);
            if (!normalizedOwner || !Array.isArray(patches)) {
                return;
            }
            set((state) => {
                const slice = state.rostersByOwner[normalizedOwner];
                const seenGeneration = slice?.lastGeneration ?? 0;
                const nextGeneration =
                    Number.isFinite(generation) && generation > 0
                        ? Math.max(seenGeneration, generation)
                        : seenGeneration;
                // 副通道 generation 只能和自己比：比已见过的更小 = 旧批次回退，丢弃。
                if (
                    Number.isFinite(generation) &&
                    generation > 0 &&
                    generation < seenGeneration
                ) {
                    return state;
                }

                let rowsById = slice?.rowsById ?? {};
                let changed = false;
                for (const patch of patches) {
                    const userId = normalizeId(patch?.userId);
                    if (!userId) {
                        continue;
                    }
                    const record = isRecord(patch?.record) ? patch.record : {};
                    const existing = rowsById[userId];
                    // 补丁里没有基础字段的未知好友：先建最小行（名字回落 id），等水合补齐。
                    const nextRow: SecondaryFriendRow = {
                        userId,
                        displayName:
                            normalizeId(record.displayName) ||
                            existing?.displayName ||
                            userId,
                        avatarUrl:
                            normalizeOptionalString(
                                record.iconUrl ??
                                    record.avatarUrl ??
                                    record.userIcon
                            ) ??
                            existing?.avatarUrl ??
                            null,
                        presence: patch?.presence
                            ? presenceFromEntry(patch.presence)
                            : (existing?.presence ?? null)
                    };
                    if (isSameRow(existing, nextRow)) {
                        continue;
                    }
                    if (!changed) {
                        rowsById = { ...rowsById };
                        changed = true;
                    }
                    rowsById[userId] = nextRow;
                }

                if (!changed && nextGeneration === seenGeneration) {
                    return state;
                }
                return {
                    rostersByOwner: {
                        ...state.rostersByOwner,
                        [normalizedOwner]: createSlice(
                            rowsById,
                            nextGeneration,
                            (slice?.revision ?? 0) + (changed ? 1 : 0)
                        )
                    }
                };
            });
        },
        removeFriends(ownerUserId, userIds) {
            const normalizedOwner = normalizeId(ownerUserId);
            if (!normalizedOwner || !Array.isArray(userIds)) {
                return;
            }
            set((state) => {
                const slice = state.rostersByOwner[normalizedOwner];
                if (!slice) {
                    return state;
                }
                let rowsById = slice.rowsById;
                let changed = false;
                for (const rawUserId of userIds) {
                    const userId = normalizeId(rawUserId);
                    if (!userId || !rowsById[userId]) {
                        continue;
                    }
                    if (!changed) {
                        rowsById = { ...rowsById };
                        changed = true;
                    }
                    delete rowsById[userId];
                }
                if (!changed) {
                    return state;
                }
                return {
                    rostersByOwner: {
                        ...state.rostersByOwner,
                        [normalizedOwner]: createSlice(
                            rowsById,
                            slice.lastGeneration,
                            slice.revision + 1
                        )
                    }
                };
            });
        },
        clearOwner(ownerUserId) {
            const normalizedOwner = normalizeId(ownerUserId);
            if (!normalizedOwner) {
                return;
            }
            set((state) => {
                if (!state.rostersByOwner[normalizedOwner]) {
                    return state;
                }
                const nextRosters = { ...state.rostersByOwner };
                delete nextRosters[normalizedOwner];
                return { rostersByOwner: nextRosters };
            });
        },
        pruneOwners(keepOwnerUserIds) {
            const keep = new Set<string>();
            for (const ownerUserId of keepOwnerUserIds) {
                const normalized = normalizeId(ownerUserId);
                if (normalized) {
                    keep.add(normalized);
                }
            }
            set((state) => {
                const owners = Object.keys(state.rostersByOwner);
                if (owners.every((ownerUserId) => keep.has(ownerUserId))) {
                    return state;
                }
                const nextRosters: Record<string, SecondaryRosterSlice> = {};
                for (const ownerUserId of owners) {
                    if (keep.has(ownerUserId)) {
                        nextRosters[ownerUserId] =
                            state.rostersByOwner[ownerUserId];
                    }
                }
                return { rostersByOwner: nextRosters };
            });
        },
        resetSecondaryRosters() {
            set({ rostersByOwner: EMPTY_ROSTERS });
        }
    })
);
