import { create } from 'zustand';

import { FEED_ROW_WINDOW } from '@/shared/constants/pagination';
import { isRecord } from '@/shared/utils/record';
import { normalizeString } from '@/shared/utils/string';
import type {
    FeedEntryPatch,
    FeedEntryPatchInput,
    FeedLiveEntry,
    FeedLivePatch,
    FeedLiveEntryPayload
} from '@/state/feedLiveTypes';
import { usePreferencesStore } from '@/state/preferencesStore';

type FeedLivePushOptions = {
    ownerUserId?: string;
};

interface FeedLiveStoreState {
    /**
     * live 水位（跨通道取最大值）。
     *
     * 多账号并行在线后每条通道有自己独立的 sequence 空间（Rust 侧
     * `feed_sequences` 按 owner 记），version 只在数值上单调，
     * 不再等价于「某条通道已见到哪」—— 去重改看 versionByOwner。
     */
    version: number;
    /** 任何一批增量落地都会 +1：归并订阅用它当触发器（单看 version 会漏掉低水位通道）。 */
    revision: number;
    /** owner → 该账号通道见过的最大 sequence（各通道 sequence 空间独立）。 */
    versionByOwner: Record<string, number>;
    entries: FeedLiveEntry[];
    patches: FeedLivePatch[];
    pushEntries: (
        entries:
            | readonly (FeedLiveEntry | null | undefined)[]
            | null
            | undefined,
        options?: FeedLivePushOptions
    ) => void;
    pushPatches: (
        patches:
            | readonly (FeedLivePatch | null | undefined)[]
            | null
            | undefined
    ) => void;
    resetFeedLive: () => void;
}

const initialState: Pick<
    FeedLiveStoreState,
    'version' | 'revision' | 'versionByOwner' | 'entries' | 'patches'
> = {
    version: 0,
    revision: 0,
    versionByOwner: {},
    entries: [],
    patches: []
};

const PERSISTED_FEED_LIVE_MAX_ENTRIES = 100;

function feedLiveMaxEntries() {
    return usePreferencesStore.getState().feedPersistenceDisabled
        ? FEED_ROW_WINDOW
        : PERSISTED_FEED_LIVE_MAX_ENTRIES;
}

export function feedEntryCorrectionId(entry: FeedLiveEntryPayload): string {
    if (entry.type === 'instance.closed') {
        return `id:${entry.id}`;
    }
    const location = feedEntryLocation(entry);
    return `${entry.type}:${entry.created_at}:${entry.userId}:${location}:`;
}

function feedEntryLocation(entry: FeedLiveEntryPayload): string {
    switch (entry.type) {
        case 'Online':
        case 'Offline':
        case 'GPS':
        case 'OnPlayerJoining':
        case 'instance.closed':
            return entry.location;
        default:
            return '';
    }
}

function applyFeedEntryPatch(
    entry: FeedLiveEntryPayload,
    patch: FeedEntryPatch
): FeedLiveEntryPayload {
    let next = entry;
    if (patch.displayName !== undefined && next.type !== 'instance.closed') {
        next = { ...next, displayName: patch.displayName };
    }
    if (patch.worldName !== undefined) {
        switch (next.type) {
            case 'Online':
            case 'Offline':
            case 'GPS':
            case 'OnPlayerJoining':
            case 'instance.closed':
                next = { ...next, worldName: patch.worldName };
                break;
            default:
                break;
        }
    }
    if (patch.displayLocation !== undefined) {
        switch (next.type) {
            case 'Online':
            case 'Offline':
            case 'GPS':
            case 'OnPlayerJoining':
            case 'instance.closed':
                next = { ...next, displayLocation: patch.displayLocation };
                break;
            default:
                break;
        }
    }
    return next;
}

function nonEmptyFeedPatch(fields: FeedEntryPatchInput): FeedEntryPatch {
    const patch: FeedEntryPatch = {};
    const displayName = normalizeString(fields.displayName);
    if (displayName) {
        patch.displayName = displayName;
    }
    const worldName = normalizeString(fields.worldName);
    if (worldName) {
        patch.worldName = worldName;
    }
    const displayLocation = normalizeString(fields.displayLocation);
    if (displayLocation) {
        patch.displayLocation = displayLocation;
    }
    return patch;
}

export const useFeedLiveStore = create<FeedLiveStoreState>((set) => ({
    ...initialState,
    pushEntries(entries, { ownerUserId = '' }: FeedLivePushOptions = {}) {
        const validEntries = (Array.isArray(entries) ? entries : []).filter(
            (entry): entry is FeedLiveEntry =>
                isRecord(entry) &&
                typeof entry.sequence === 'number' &&
                Number.isFinite(entry.sequence) &&
                entry.sequence > 0 &&
                isRecord(entry.entry)
        );
        if (!validEntries.length) {
            return;
        }
        const maxEntries = feedLiveMaxEntries();
        set((state) => {
            // 各通道 sequence 空间独立：只和「同一 owner 已见过的水位」比，
            // 否则副账号通道（低水位）的新增量会被主通道的水位整批吞掉。
            const ownerVersion = state.versionByOwner[ownerUserId] ?? 0;
            const appended = validEntries
                .filter((entry) => entry.sequence > ownerVersion)
                .map((entry) => ({
                    sequence: entry.sequence,
                    ownerUserId,
                    entry: entry.entry
                }));
            if (!appended.length) {
                return state;
            }
            return {
                version: Math.max(
                    state.version,
                    ...appended.map((entry) => entry.sequence)
                ),
                revision: state.revision + 1,
                versionByOwner: {
                    ...state.versionByOwner,
                    [ownerUserId]: Math.max(
                        ownerVersion,
                        ...appended.map((entry) => entry.sequence)
                    )
                },
                entries: [...state.entries, ...appended].slice(-maxEntries)
            };
        });
    },
    pushPatches(patches) {
        const validPatches = (Array.isArray(patches) ? patches : []).filter(
            (patch): patch is FeedLivePatch =>
                isRecord(patch) &&
                typeof patch.sequence === 'number' &&
                Number.isFinite(patch.sequence) &&
                patch.sequence > 0 &&
                Boolean(normalizeString(patch.id)) &&
                isRecord(patch.fields)
        );
        if (!validPatches.length) {
            return;
        }
        set((state) => {
            const nextPatches = validPatches.filter(
                (patch) => patch.sequence > state.version
            );
            if (!nextPatches.length) {
                return state;
            }
            let entries = state.entries;
            for (const patchEntry of nextPatches) {
                const normalizedId = normalizeString(patchEntry.id);
                const patch = nonEmptyFeedPatch(patchEntry.fields);
                entries = entries.map((entry) => {
                    if (feedEntryCorrectionId(entry.entry) !== normalizedId) {
                        return entry;
                    }
                    return {
                        ...entry,
                        entry: applyFeedEntryPatch(entry.entry, patch)
                    };
                });
            }
            const maxEntries = feedLiveMaxEntries();
            return {
                version: Math.max(
                    state.version,
                    ...nextPatches.map((patch) => patch.sequence)
                ),
                revision: state.revision + 1,
                entries,
                patches: [...state.patches, ...nextPatches].slice(-maxEntries)
            };
        });
    },
    resetFeedLive() {
        set(initialState);
    }
}));
export type { FeedLiveEntry, FeedLivePatch, FeedLiveStoreState };
