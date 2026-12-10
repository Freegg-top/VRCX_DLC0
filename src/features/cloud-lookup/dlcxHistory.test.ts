import { describe, expect, it } from 'vitest';

import { normalizeDlcxHistory } from './dlcxHistory';

describe('normalizeDlcxHistory', () => {
    it('returns an empty list for missing or invalid payloads', () => {
        expect(normalizeDlcxHistory(null)).toEqual([]);
        expect(normalizeDlcxHistory(undefined)).toEqual([]);
        expect(normalizeDlcxHistory({})).toEqual([]);
        expect(normalizeDlcxHistory({ history: 'nope' } as never)).toEqual([]);
    });

    it('drops entries with unparsable timestamps', () => {
        const segments = normalizeDlcxHistory({
            history: [
                { at: 'not-a-date', location: 'wrld_a:1' },
                { at: '2026-01-02T03:04:05Z', location: 'wrld_a:1' }
            ]
        });
        expect(segments).toHaveLength(1);
        expect(segments[0].observations).toHaveLength(1);
    });

    it('sorts rows newest first and merges adjacent same-world rows into one segment', () => {
        const segments = normalizeDlcxHistory({
            history: [
                {
                    at: '2026-01-01T10:00:00Z',
                    location: 'wrld_a:1',
                    world_id: 'wrld_a'
                },
                {
                    at: '2026-01-03T10:00:00Z',
                    location: 'wrld_b:2',
                    world_id: 'wrld_b',
                    world_name: 'World B'
                },
                {
                    at: '2026-01-02T10:00:00Z',
                    location: 'wrld_a:1',
                    world_id: 'wrld_a'
                },
                {
                    at: '2026-01-01T09:00:00Z',
                    location: 'wrld_a:1',
                    world_id: 'wrld_a'
                }
            ]
        });

        expect(segments.map((segment) => segment.worldId)).toEqual([
            'wrld_b',
            'wrld_a'
        ]);
        expect(segments[1].observations).toHaveLength(3);
        // 段的 at 为该段最新观测, startAt 随更旧的观测推进 (全段起点)，
        // endAt 借用上一段 (更新的世界) 的起点。
        expect(segments[1].at).toBe('2026-01-02T10:00:00Z');
        expect(segments[1].startAt).toBe('2026-01-01T09:00:00Z');
        expect(segments[1].endAt).toBe('2026-01-03T10:00:00Z');
        expect(segments[1].durationMs).toBeGreaterThan(0);
        expect(segments[0].worldName).toBe('World B');
    });

    it('falls back to the location world id and world object fields', () => {
        const segments = normalizeDlcxHistory({
            history: [
                {
                    at: '2026-01-01T10:00:00Z',
                    location: 'wrld_c:3',
                    world: { id: 'wrld_c', name: 'World C' }
                }
            ]
        });
        expect(segments[0].worldId).toBe('wrld_c');
        expect(segments[0].worldName).toBe('World C');
        expect(segments[0].worldKey).toBe('wrld_c');
    });
});
