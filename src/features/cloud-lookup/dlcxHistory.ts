// 移植自旧版 dlcxHistory.js:
// 归一化 lookup worker 与 history API 返回的观测行——无效时间戳剔除、
// 按时间倒序排列、相邻同世界观测合并为同一时间线分段。

import type {
    DLCXHistoryEntry,
    DLCXHistoryPayload
} from '@/services/dlcxApiService';

export type DLCXHistorySegment = {
    key: string;
    at: string;
    startAt: string;
    endAt: string;
    location: string;
    worldId: string;
    worldName: string;
    worldKey: string;
    durationMs: number;
    observations: DLCXHistoryEntry[];
};

type NormalizedEntry = {
    key: string;
    at: string;
    location: string;
    worldId: string;
    worldName: string;
    rawEntry: DLCXHistoryEntry;
};

type BuildingSegment = NormalizedEntry & {
    worldKey: string;
    startAt: string;
    endAt: string;
    durationMs: number;
    observations: DLCXHistoryEntry[];
};

export function normalizeDlcxHistory(
    payload: DLCXHistoryPayload | DLCXHistoryEntry[] | null | undefined
): DLCXHistorySegment[] {
    const rows = Array.isArray(payload) ? payload : payload?.history;
    if (!Array.isArray(rows)) {
        return [];
    }

    const entries = rows
        .map((entry, index): NormalizedEntry | null => {
            const at = String(entry?.at || entry?.detected_at || '');
            if (!Number.isFinite(Date.parse(at))) {
                return null;
            }
            const location = String(entry?.location || '');
            const world = entry?.world;
            const worldId = String(
                entry?.world_id ||
                    entry?.worldId ||
                    (typeof world === 'object' ? world?.id : world) ||
                    location.split(':')[0] ||
                    ''
            );
            const worldName = String(
                entry?.world_name ||
                    entry?.worldName ||
                    (typeof world === 'object' ? world?.name : '') ||
                    ''
            );
            return {
                key: `${at}-${location || worldId}-${index}`,
                at,
                location,
                worldId,
                worldName,
                rawEntry: entry
            };
        })
        .filter((entry): entry is NormalizedEntry => entry !== null)
        .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

    const segments: BuildingSegment[] = [];
    for (const entry of entries) {
        const worldKey = entry.worldId || entry.location;
        const previous = segments[segments.length - 1];
        if (previous && worldKey && previous.worldKey === worldKey) {
            previous.startAt = entry.at;
            previous.worldName = previous.worldName || entry.worldName;
            previous.observations.push(entry.rawEntry);
            continue;
        }
        segments.push({
            ...entry,
            worldKey,
            startAt: entry.at,
            endAt: entry.at,
            durationMs: 0,
            observations: [entry.rawEntry]
        });
    }

    for (let index = 0; index < segments.length; index += 1) {
        const segment = segments[index];
        const newer = segments[index - 1];
        segment.endAt = newer ? newer.startAt : segment.at;
        const durationMs =
            Date.parse(segment.endAt) - Date.parse(segment.startAt);
        segment.durationMs = Number.isFinite(durationMs)
            ? Math.max(0, durationMs)
            : 0;
    }
    return segments;
}
