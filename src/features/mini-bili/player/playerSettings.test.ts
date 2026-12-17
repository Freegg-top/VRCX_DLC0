// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    DEFAULT_DANMAKU_SETTINGS,
    DEFAULT_PLAYER_VOLUME,
    MAX_DANMAKU_KEYWORDS,
    PLAYER_STORAGE_KEYS,
    clampPlayerVolume,
    normalizeDanmakuKeywords,
    normalizeDanmakuSettings,
    readDanmakuSettings,
    readPlayerMuted,
    readPlayerVolume,
    writeDanmakuSettings,
    writePlayerMuted,
    writePlayerVolume
} from './playerSettings';

describe('playerSettings', () => {
    beforeEach(() => {
        localStorage.clear();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    describe('volume', () => {
        it('defaults to full volume, unmuted', () => {
            expect(readPlayerVolume()).toBe(DEFAULT_PLAYER_VOLUME);
            expect(readPlayerMuted()).toBe(false);
        });

        it('persists volume and mute state', () => {
            writePlayerVolume(35);
            writePlayerMuted(true);
            expect(readPlayerVolume()).toBe(35);
            expect(readPlayerMuted()).toBe(true);
            expect(localStorage.getItem(PLAYER_STORAGE_KEYS.volume)).toBe('35');
            expect(localStorage.getItem(PLAYER_STORAGE_KEYS.muted)).toBe(
                'true'
            );
            writePlayerMuted(false);
            expect(readPlayerMuted()).toBe(false);
        });

        it('clamps and rounds stored values', () => {
            expect(clampPlayerVolume('42.4')).toBe(42);
            expect(clampPlayerVolume(120)).toBe(100);
            expect(clampPlayerVolume(-3)).toBe(0);
            expect(clampPlayerVolume('abc')).toBe(DEFAULT_PLAYER_VOLUME);
            expect(clampPlayerVolume(null, 20)).toBe(20);
            localStorage.setItem(PLAYER_STORAGE_KEYS.volume, '999');
            expect(readPlayerVolume()).toBe(100);
            localStorage.setItem(PLAYER_STORAGE_KEYS.volume, 'not a number');
            expect(readPlayerVolume()).toBe(DEFAULT_PLAYER_VOLUME);
        });

        it('survives storage failures', () => {
            vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
                throw new Error('quota');
            });
            vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
                throw new Error('blocked');
            });
            expect(() => writePlayerVolume(10)).not.toThrow();
            expect(() => writePlayerMuted(true)).not.toThrow();
            expect(() =>
                writeDanmakuSettings(DEFAULT_DANMAKU_SETTINGS)
            ).not.toThrow();
            expect(readPlayerVolume()).toBe(DEFAULT_PLAYER_VOLUME);
            expect(readPlayerMuted()).toBe(false);
            expect(readDanmakuSettings()).toEqual(DEFAULT_DANMAKU_SETTINGS);
        });
    });

    describe('danmaku settings', () => {
        it('round-trips every field', () => {
            const settings = {
                enabled: false,
                opacity: 60,
                fontSize: 'large',
                speed: 'fast',
                area: 'quarter',
                density: 'less',
                blockScroll: true,
                blockTop: true,
                blockBottom: false,
                blockColor: true,
                keywords: ['前方高能', '剧透']
            } as const;
            writeDanmakuSettings({
                ...settings,
                keywords: [...settings.keywords]
            });
            expect(readDanmakuSettings()).toEqual(settings);
        });

        it('falls back to defaults for missing or broken storage', () => {
            expect(readDanmakuSettings()).toEqual(DEFAULT_DANMAKU_SETTINGS);
            localStorage.setItem(PLAYER_STORAGE_KEYS.danmaku, '{broken');
            expect(readDanmakuSettings()).toEqual(DEFAULT_DANMAKU_SETTINGS);
            localStorage.setItem(PLAYER_STORAGE_KEYS.danmaku, '"text"');
            expect(readDanmakuSettings()).toEqual(DEFAULT_DANMAKU_SETTINGS);
        });

        it('normalizes invalid field values one by one', () => {
            const normalized = normalizeDanmakuSettings({
                enabled: 'yes',
                opacity: 250,
                fontSize: 'giant',
                speed: 'warp',
                area: 'third',
                density: 3,
                blockScroll: 1,
                blockTop: true,
                blockBottom: null,
                blockColor: 'true',
                keywords: 'nope'
            });
            expect(normalized).toEqual({
                ...DEFAULT_DANMAKU_SETTINGS,
                opacity: 100,
                blockTop: true
            });
        });

        it('accepts numeric strings for opacity and keeps unknown fields out', () => {
            expect(
                normalizeDanmakuSettings({
                    opacity: '33.6',
                    extra: 'ignored'
                })
            ).toEqual({ ...DEFAULT_DANMAKU_SETTINGS, opacity: 34 });
        });

        it('cleans up keywords', () => {
            expect(
                normalizeDanmakuKeywords([
                    '  高能 ',
                    '高能',
                    'SPOILER',
                    'spoiler',
                    '',
                    '   ',
                    42,
                    null
                ])
            ).toEqual(['高能', 'SPOILER']);
            expect(normalizeDanmakuKeywords('x')).toEqual([]);
        });

        it('caps the keyword list', () => {
            const many = Array.from(
                { length: MAX_DANMAKU_KEYWORDS + 50 },
                (_, index) => `词${index}`
            );
            expect(normalizeDanmakuKeywords(many)).toHaveLength(
                MAX_DANMAKU_KEYWORDS
            );
        });

        it('does not share the default keyword array with callers', () => {
            const first = normalizeDanmakuSettings(null);
            first.keywords.push('x');
            expect(normalizeDanmakuSettings(null).keywords).toEqual([]);
            expect(DEFAULT_DANMAKU_SETTINGS.keywords).toEqual([]);
        });
    });
});
