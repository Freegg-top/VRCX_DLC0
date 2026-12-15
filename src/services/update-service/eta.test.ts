import { describe, expect, it } from 'vitest';

import {
    ETA_KEYS,
    estimateDownloadSeconds,
    resolveDownloadEta,
    toEtaLabel
} from './eta';

describe('estimateDownloadSeconds', () => {
    it('divides bytes by the measured speed', () => {
        expect(estimateDownloadSeconds(1000, 250)).toBe(4);
    });

    it('has no estimate without a measured speed', () => {
        expect(estimateDownloadSeconds(1000, null)).toBeNull();
        expect(estimateDownloadSeconds(1000, undefined)).toBeNull();
        expect(estimateDownloadSeconds(1000, 0)).toBeNull();
        expect(estimateDownloadSeconds(1000, -1)).toBeNull();
        expect(estimateDownloadSeconds(1000, Number.NaN)).toBeNull();
    });

    it('has no estimate without a size', () => {
        expect(estimateDownloadSeconds(null, 250)).toBeNull();
        expect(estimateDownloadSeconds(undefined, 250)).toBeNull();
        expect(estimateDownloadSeconds(0, 250)).toBeNull();
        expect(estimateDownloadSeconds(Number.NaN, 250)).toBeNull();
    });
});

describe('toEtaLabel', () => {
    it('shows under a minute below 60 seconds', () => {
        expect(toEtaLabel(0)).toEqual({ key: ETA_KEYS.underMinute });
        expect(toEtaLabel(1)).toEqual({ key: ETA_KEYS.underMinute });
        expect(toEtaLabel(59.9)).toEqual({ key: ETA_KEYS.underMinute });
    });

    it('rounds up to whole minutes', () => {
        expect(toEtaLabel(60)).toEqual({ key: ETA_KEYS.minutes, count: 1 });
        expect(toEtaLabel(61)).toEqual({ key: ETA_KEYS.minutes, count: 2 });
        expect(toEtaLabel(300)).toEqual({ key: ETA_KEYS.minutes, count: 5 });
        expect(toEtaLabel(3540)).toEqual({
            key: ETA_KEYS.minutes,
            count: 59
        });
    });

    it('shows hours from 60 minutes on', () => {
        expect(toEtaLabel(3600)).toEqual({ key: ETA_KEYS.hours, count: 1 });
        expect(toEtaLabel(3600 * 2)).toEqual({
            key: ETA_KEYS.hours,
            count: 2
        });
        expect(toEtaLabel(3600 * 5 + 60)).toEqual({
            key: ETA_KEYS.hours,
            count: 5
        });
    });

    it('has no label for unusable input', () => {
        expect(toEtaLabel(null)).toBeNull();
        expect(toEtaLabel(undefined)).toBeNull();
        expect(toEtaLabel(Number.NaN)).toBeNull();
        expect(toEtaLabel(-1)).toBeNull();
    });
});

describe('resolveDownloadEta', () => {
    it('shows no time without a measured speed', () => {
        expect(resolveDownloadEta(17_215_066, null)).toBeNull();
        expect(resolveDownloadEta(17_215_066, 0)).toBeNull();
    });

    it('shows no time without an installer size', () => {
        expect(resolveDownloadEta(null, 1_000_000)).toBeNull();
    });

    it('labels the estimate from the measured speed', () => {
        // 17 MB ÷ 1 MB/s ≈ 16.4 s
        expect(resolveDownloadEta(17_215_066, 1024 * 1024)).toEqual({
            key: ETA_KEYS.underMinute
        });
        // 300 MB ÷ 1 MB/s = 5 分钟
        expect(resolveDownloadEta(300 * 1024 * 1024, 1024 * 1024)).toEqual({
            key: ETA_KEYS.minutes,
            count: 5
        });
        // 2 GB ÷ 1 MB/s ≈ 34 分钟
        expect(resolveDownloadEta(2 * 1024 * 1024 * 1024, 1024 * 1024)).toEqual(
            { key: ETA_KEYS.minutes, count: 35 }
        );
        // 4 GB ÷ 1 MB/s ≈ 68 分钟 → 约 1 小时
        expect(resolveDownloadEta(4 * 1024 * 1024 * 1024, 1024 * 1024)).toEqual(
            { key: ETA_KEYS.hours, count: 1 }
        );
    });
});
