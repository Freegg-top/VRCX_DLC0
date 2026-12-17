import { describe, expect, it } from 'vitest';

import type { MediaDownloadJob } from '@/platform/tauri/bindings';

import {
    appendSpeedSample,
    averageDownloadSpeed,
    averageSpeed,
    downloadActionFlags,
    DOWNLOAD_FILTERS,
    durationLabel,
    durationText,
    DURATION_KEYS,
    EMPTY_VALUE,
    ETA_KEYS,
    etaFromSeconds,
    etaText,
    findJobByUrl,
    formatBytes,
    formatDuration,
    formatEta,
    formatProgressText,
    formatSpeed,
    hasKnownTotal,
    isActiveDownloadStatus,
    isDownloadFilter,
    isDownloadStatus,
    isMediaLibraryTab,
    isTerminalDownloadStatus,
    kindLabelKey,
    matchesDownloadFilter,
    platformLabelKey,
    progressPercent,
    progressPercentText,
    remainingBytes,
    remainingSeconds,
    secondsBetween,
    sortDownloadsForDisplay,
    sortJobsByCreatedAtDesc,
    SPEED_SAMPLE_WINDOW,
    STATUS_LABEL_KEYS,
    summarizeActiveDownloads,
    TAB_LABEL_KEYS,
    toRelativeTime,
    type DownloadProgressInput,
    type TranslateFn
} from './mediaLibraryModel';

function job(overrides: Partial<MediaDownloadJob> = {}): MediaDownloadJob {
    return {
        id: 'dl-1',
        url: 'https://cdn/a.mp4',
        fileName: 'a.mp4',
        targetPath: 'C:/dl/a.mp4',
        totalBytes: null,
        receivedBytes: 0,
        status: 'queued',
        error: null,
        createdAt: 0,
        bytesPerSecond: null,
        ...overrides
    };
}

function progress(
    overrides: Partial<DownloadProgressInput> = {}
): DownloadProgressInput {
    return {
        receivedBytes: 0,
        totalBytes: null,
        bytesPerSecond: null,
        ...overrides
    };
}

const ZH_MESSAGES: Record<string, string> = {
    [`${DURATION_KEYS.seconds}_one`]: '{count} 秒',
    [`${DURATION_KEYS.seconds}_other`]: '{count} 秒',
    [`${DURATION_KEYS.minutes}_one`]: '{count} 分',
    [`${DURATION_KEYS.minutes}_other`]: '{count} 分',
    [`${DURATION_KEYS.hours}_one`]: '{count} 小时',
    [`${DURATION_KEYS.hours}_other`]: '{count} 小时',
    [ETA_KEYS.unknown]: '剩余 —',
    [ETA_KEYS.lessThanSecond]: '不足 1 秒',
    [ETA_KEYS.remaining]: '剩余 {time}'
};

const EN_MESSAGES: Record<string, string> = {
    [`${DURATION_KEYS.seconds}_one`]: '{count} second',
    [`${DURATION_KEYS.seconds}_other`]: '{count} seconds',
    [`${DURATION_KEYS.minutes}_one`]: '{count} minute',
    [`${DURATION_KEYS.minutes}_other`]: '{count} minutes',
    [`${DURATION_KEYS.hours}_one`]: '{count} hour',
    [`${DURATION_KEYS.hours}_other`]: '{count} hours',
    [ETA_KEYS.unknown]: 'Remaining —',
    [ETA_KEYS.lessThanSecond]: 'Under 1 s',
    [ETA_KEYS.remaining]: '{time} left'
};

/** 模拟 i18next：按 `count` 选 `_one` / `_other`，再把 `{name}` 换成插值。 */
function makeT(messages: Record<string, string>): TranslateFn {
    return (key, options) => {
        const count = options?.count;
        const suffix =
            typeof count === 'number' && count === 1 ? '_one' : '_other';
        const template = messages[key] ?? messages[`${key}${suffix}`] ?? key;
        return template.replace(/\{(\w+)\}/g, (_match, name: string) =>
            String(options?.[name] ?? '')
        );
    };
}

const zhT = makeT(ZH_MESSAGES);
const enT = makeT(EN_MESSAGES);

describe('formatBytes', () => {
    it('按 B / KB / MB / GB / TB 换算', () => {
        expect(formatBytes(0)).toBe('0 B');
        expect(formatBytes(512)).toBe('512 B');
        expect(formatBytes(1024)).toBe('1.0 KB');
        expect(formatBytes(1536)).toBe('1.5 KB');
        expect(formatBytes(51973319)).toBe('49.6 MB');
        expect(formatBytes(1024 ** 3)).toBe('1.0 GB');
        expect(formatBytes(1024 ** 4)).toBe('1.0 TB');
    });

    it('三位数以上舍掉小数，免得撑宽表格列', () => {
        expect(formatBytes(150 * 1024)).toBe('150 KB');
    });

    it('拿不到数值时给占位', () => {
        expect(formatBytes(null)).toBe('—');
        expect(formatBytes(undefined)).toBe('—');
        expect(formatBytes(-1)).toBe('—');
        expect(formatBytes(Number.NaN)).toBe('—');
    });
});

describe('formatSpeed', () => {
    it('没有速度时给占位，有速度时带 /s', () => {
        expect(formatSpeed(null)).toBe('—');
        expect(formatSpeed(undefined)).toBe('—');
        expect(formatSpeed(0)).toBe('0 B/s');
        expect(formatSpeed(1048576)).toBe('1.0 MB/s');
        expect(formatSpeed(524288)).toBe('512 KB/s');
    });

    it('负数与非法数值同样给占位', () => {
        expect(formatSpeed(-1)).toBe(EMPTY_VALUE);
        expect(formatSpeed(Number.NaN)).toBe(EMPTY_VALUE);
        expect(formatSpeed(Number.POSITIVE_INFINITY)).toBe(EMPTY_VALUE);
    });
});

describe('进度', () => {
    it('总大小未知时不给百分比', () => {
        expect(progressPercent(job({ totalBytes: null }))).toBeNull();
        expect(progressPercent(job({ totalBytes: 0 }))).toBeNull();
        expect(progressPercent(job({ totalBytes: -1 }))).toBeNull();
        expect(progressPercent(job({ totalBytes: Number.NaN }))).toBeNull();
    });

    it('百分比夹在 0–100', () => {
        expect(
            progressPercent(job({ receivedBytes: 0, totalBytes: 100 }))
        ).toBe(0);
        expect(
            progressPercent(job({ receivedBytes: 50, totalBytes: 200 }))
        ).toBe(25);
        expect(
            progressPercent(job({ receivedBytes: 300, totalBytes: 200 }))
        ).toBe(100);
    });

    it('文案：总大小未知时只给已收', () => {
        expect(formatProgressText(job({ receivedBytes: 1048576 }))).toBe(
            '1.0 MB'
        );
        expect(
            formatProgressText(
                job({ receivedBytes: 1048576, totalBytes: 2097152 })
            )
        ).toBe('1.0 MB / 2.0 MB');
    });

    it('文案：分片流的总大小是 0 时同样只给已收', () => {
        expect(
            formatProgressText(job({ receivedBytes: 1048576, totalBytes: 0 }))
        ).toBe('1.0 MB');
    });

    it('百分比文案：总大小未知时不给，绝不显示误导性的 0%', () => {
        expect(progressPercentText(job({ totalBytes: null }))).toBeNull();
        expect(progressPercentText(job({ totalBytes: 0 }))).toBeNull();
        expect(
            progressPercentText(job({ receivedBytes: 1048576, totalBytes: 0 }))
        ).toBeNull();
    });

    it('百分比文案：收尾阶段不提前显示 100%', () => {
        expect(
            progressPercentText(job({ receivedBytes: 0, totalBytes: 200 }))
        ).toBe('0%');
        expect(
            progressPercentText(job({ receivedBytes: 50, totalBytes: 200 }))
        ).toBe('25%');
        expect(
            progressPercentText(job({ receivedBytes: 199, totalBytes: 200 }))
        ).toBe('99%');
        expect(
            progressPercentText(job({ receivedBytes: 200, totalBytes: 200 }))
        ).toBe('100%');
        expect(
            progressPercentText(job({ receivedBytes: 300, totalBytes: 200 }))
        ).toBe('100%');
    });

    it('hasKnownTotal：null / 0 / 负数 / NaN 都算未知', () => {
        expect(hasKnownTotal({ totalBytes: 1 })).toBe(true);
        expect(hasKnownTotal({ totalBytes: null })).toBe(false);
        expect(hasKnownTotal({ totalBytes: undefined })).toBe(false);
        expect(hasKnownTotal({ totalBytes: 0 })).toBe(false);
        expect(hasKnownTotal({ totalBytes: -5 })).toBe(false);
        expect(hasKnownTotal({ totalBytes: Number.NaN })).toBe(false);
    });
});

describe('速度平滑', () => {
    it('新采样接在窗口尾部，超出窗口就丢最旧的', () => {
        expect(appendSpeedSample([], 100)).toEqual([100]);
        expect(appendSpeedSample([1, 2], 3)).toEqual([1, 2, 3]);
        expect(appendSpeedSample([1, 2, 3, 4, 5], 6)).toEqual([2, 3, 4, 5, 6]);
        expect(SPEED_SAMPLE_WINDOW).toBe(5);
    });

    it('窗口大小可调，非法值回落到默认窗口', () => {
        expect(appendSpeedSample([1, 2, 3], 4, 2)).toEqual([3, 4]);
        expect(appendSpeedSample([1, 2, 3], 4, 0)).toEqual([1, 2, 3, 4]);
        expect(appendSpeedSample([1, 2, 3], 4, -2)).toEqual([1, 2, 3, 4]);
        expect(appendSpeedSample([1, 2, 3], 4, Number.NaN)).toEqual([
            1, 2, 3, 4
        ]);
    });

    it('采样不可用时清空窗口：宁可给占位也不拿旧速度冒充', () => {
        expect(appendSpeedSample([1, 2, 3], null)).toEqual([]);
        expect(appendSpeedSample([1, 2, 3], undefined)).toEqual([]);
        expect(appendSpeedSample([1, 2, 3], Number.NaN)).toEqual([]);
        expect(appendSpeedSample([1, 2, 3], -1)).toEqual([]);
    });

    it('0 是有效采样：卡住的下载显示 0 而不是占位', () => {
        expect(appendSpeedSample([100], 0)).toEqual([100, 0]);
    });

    it('平均值：空窗口给 null，非法采样被跳过', () => {
        expect(averageSpeed([])).toBeNull();
        expect(averageSpeed([Number.NaN, -1])).toBeNull();
        expect(averageSpeed([100])).toBe(100);
        expect(averageSpeed([100, 200, 300])).toBe(200);
        expect(averageSpeed([100, 200, Number.NaN])).toBe(150);
    });

    it('抖动被压平：单个尖峰不会把显示速度顶上去', () => {
        const samples = [
            1_000_000, 1_000_000, 1_000_000, 1_000_000, 9_000_000
        ].reduce<number[]>(
            (window, speed) => appendSpeedSample(window, speed),
            []
        );
        expect(averageSpeed(samples)).toBe(2_600_000);
    });
});

describe('时长', () => {
    it('拿不到有效秒数时返回 null', () => {
        expect(formatDuration(null)).toBeNull();
        expect(formatDuration(undefined)).toBeNull();
        expect(formatDuration(Number.NaN)).toBeNull();
        expect(formatDuration(-1)).toBeNull();
        expect(formatDuration(Number.POSITIVE_INFINITY)).toBeNull();
    });

    it('不足 1 分钟只给秒，向下取整', () => {
        expect(formatDuration(0)).toEqual([
            { key: DURATION_KEYS.seconds, count: 0 }
        ]);
        expect(formatDuration(0.9)).toEqual([
            { key: DURATION_KEYS.seconds, count: 0 }
        ]);
        expect(formatDuration(59.9)).toEqual([
            { key: DURATION_KEYS.seconds, count: 59 }
        ]);
    });

    it('不足 1 小时给「分 + 秒」，尾段为 0 时省掉', () => {
        expect(formatDuration(60)).toEqual([
            { key: DURATION_KEYS.minutes, count: 1 }
        ]);
        expect(formatDuration(80)).toEqual([
            { key: DURATION_KEYS.minutes, count: 1 },
            { key: DURATION_KEYS.seconds, count: 20 }
        ]);
        expect(formatDuration(3599)).toEqual([
            { key: DURATION_KEYS.minutes, count: 59 },
            { key: DURATION_KEYS.seconds, count: 59 }
        ]);
    });

    it('1 小时以上给「时 + 分」，不再带秒', () => {
        expect(formatDuration(3600)).toEqual([
            { key: DURATION_KEYS.hours, count: 1 }
        ]);
        expect(formatDuration(7380)).toEqual([
            { key: DURATION_KEYS.hours, count: 2 },
            { key: DURATION_KEYS.minutes, count: 3 }
        ]);
        expect(formatDuration(86400)).toEqual([
            { key: DURATION_KEYS.hours, count: 24 }
        ]);
    });

    it('文案：中文拼成「1 分 20 秒」「2 小时 3 分」', () => {
        expect(durationText(formatDuration(80) ?? [], zhT)).toBe('1 分 20 秒');
        expect(durationText(formatDuration(7380) ?? [], zhT)).toBe(
            '2 小时 3 分'
        );
        expect(durationText(formatDuration(0) ?? [], zhT)).toBe('0 秒');
    });

    it('文案：单复数交给 t 的 count，英文按 one / other 取键', () => {
        expect(durationText(formatDuration(61) ?? [], enT)).toBe(
            '1 minute 1 second'
        );
        expect(durationText(formatDuration(125) ?? [], enT)).toBe(
            '2 minutes 5 seconds'
        );
    });

    it('契约：t 收到的是不带后缀的基础键 + count', () => {
        const calls: Array<[string, Record<string, unknown> | undefined]> = [];
        const spyT: TranslateFn = (key, options) => {
            calls.push([key, options]);
            return key;
        };
        durationText(formatDuration(80) ?? [], spyT);
        expect(calls).toEqual([
            [DURATION_KEYS.minutes, { count: 1 }],
            [DURATION_KEYS.seconds, { count: 20 }]
        ]);
    });
});

describe('剩余时间', () => {
    it('总大小未知时没有剩余字节，也没有剩余时间', () => {
        expect(remainingBytes(progress({ totalBytes: null }))).toBeNull();
        expect(remainingBytes(progress({ totalBytes: 0 }))).toBeNull();
        expect(
            remainingSeconds(
                progress({
                    receivedBytes: 1024,
                    totalBytes: null,
                    bytesPerSecond: 1024
                })
            )
        ).toBeNull();
        expect(formatEta(progress({ totalBytes: 0 }))).toEqual({
            key: ETA_KEYS.unknown
        });
    });

    it('速度未知或为 0 时不给剩余时间，绝不给 ∞', () => {
        const base = { receivedBytes: 0, totalBytes: 1024 };
        expect(remainingSeconds(progress(base))).toBeNull();
        expect(
            remainingSeconds(progress({ ...base, bytesPerSecond: 0 }))
        ).toBeNull();
        expect(
            remainingSeconds(progress({ ...base, bytesPerSecond: -1 }))
        ).toBeNull();
        expect(
            remainingSeconds(progress({ ...base, bytesPerSecond: Number.NaN }))
        ).toBeNull();
        expect(formatEta(progress({ ...base, bytesPerSecond: 0 }))).toEqual({
            key: ETA_KEYS.unknown
        });
    });

    it('剩余字节夹到 0：收完或收超了都算「不足 1 秒」', () => {
        expect(
            remainingBytes(progress({ receivedBytes: 2048, totalBytes: 1024 }))
        ).toBe(0);
        expect(
            remainingSeconds(
                progress({
                    receivedBytes: 2048,
                    totalBytes: 1024,
                    bytesPerSecond: 1024
                })
            )
        ).toBe(0);
        expect(
            formatEta(
                progress({
                    receivedBytes: 1024,
                    totalBytes: 1024,
                    bytesPerSecond: 1024
                })
            )
        ).toEqual({ key: ETA_KEYS.lessThanSecond });
        expect(
            formatEta(
                progress({
                    receivedBytes: 1024,
                    totalBytes: 1024,
                    bytesPerSecond: 1024
                })
            )
        ).toEqual({ key: ETA_KEYS.lessThanSecond });
    });

    it('已收字节是脏数据时按 0 处理', () => {
        expect(
            remainingBytes(
                progress({ receivedBytes: Number.NaN, totalBytes: 1024 })
            )
        ).toBe(1024);
        expect(
            remainingBytes(progress({ receivedBytes: -10, totalBytes: 1024 }))
        ).toBe(1024);
    });

    it('不足 1 秒给「不足 1 秒」，其余向上取整到秒', () => {
        expect(etaFromSeconds(0)).toEqual({ key: ETA_KEYS.lessThanSecond });
        expect(etaFromSeconds(0.4)).toEqual({
            key: ETA_KEYS.lessThanSecond
        });
        expect(etaFromSeconds(1.2)).toEqual({
            key: ETA_KEYS.remaining,
            parts: [{ key: DURATION_KEYS.seconds, count: 2 }]
        });
        expect(etaFromSeconds(null)).toEqual({ key: ETA_KEYS.unknown });
        expect(etaFromSeconds(Number.NaN)).toEqual({ key: ETA_KEYS.unknown });
    });

    it('formatEta：剩余字节 ÷ 速度', () => {
        expect(
            formatEta(
                progress({
                    receivedBytes: 1024 * 1024,
                    totalBytes: 2 * 1024 * 1024,
                    bytesPerSecond: 524288
                })
            )
        ).toEqual({
            key: ETA_KEYS.remaining,
            parts: [{ key: DURATION_KEYS.seconds, count: 2 }]
        });
    });

    it('文案：剩余 1 分 20 秒 / 剩余 2 小时 3 分 / 不足 1 秒 / 剩余 —', () => {
        const oneMinuteTwenty = formatEta({
            receivedBytes: 0,
            totalBytes: 80 * 1024,
            bytesPerSecond: 1024
        });
        expect(etaText(oneMinuteTwenty, zhT)).toBe('剩余 1 分 20 秒');

        const twoHoursThree = formatEta({
            receivedBytes: 0,
            totalBytes: 7380 * 1024,
            bytesPerSecond: 1024
        });
        expect(etaText(twoHoursThree, zhT)).toBe('剩余 2 小时 3 分');

        expect(
            etaText(
                formatEta({
                    receivedBytes: 0,
                    totalBytes: 512,
                    bytesPerSecond: 1024
                }),
                zhT
            )
        ).toBe('不足 1 秒');

        expect(etaText(formatEta(progress({ totalBytes: null })), zhT)).toBe(
            '剩余 —'
        );
        expect(
            etaText(
                formatEta({
                    receivedBytes: 0,
                    totalBytes: 1024,
                    bytesPerSecond: 0
                }),
                zhT
            )
        ).toBe('剩余 —');
    });

    it('文案：英文走同一套键', () => {
        expect(
            etaText(
                formatEta({
                    receivedBytes: 0,
                    totalBytes: 80 * 1024,
                    bytesPerSecond: 1024
                }),
                enT
            )
        ).toBe('1 minute 20 seconds left');
        expect(etaText(formatEta(progress({})), enT)).toBe('Remaining —');
    });

    it('durationLabel：给汇总行这类自带前缀的地方用', () => {
        expect(durationLabel(null, zhT)).toBe(EMPTY_VALUE);
        expect(durationLabel(Number.NaN, zhT)).toBe(EMPTY_VALUE);
        expect(durationLabel(0.4, zhT)).toBe('不足 1 秒');
        expect(durationLabel(80, zhT)).toBe('1 分 20 秒');
    });
});

describe('用时与平均速度', () => {
    it('secondsBetween：无效时间戳给 null，结束早于开始夹到 0', () => {
        expect(secondsBetween(0, 1000)).toBe(1);
        expect(secondsBetween(1000, 1000)).toBe(0);
        expect(secondsBetween(1000, 500)).toBe(0);
        expect(secondsBetween(Number.NaN, 1000)).toBeNull();
        expect(secondsBetween(0, Number.POSITIVE_INFINITY)).toBeNull();
    });

    it('averageDownloadSpeed：已收字节 ÷ 用时', () => {
        expect(averageDownloadSpeed(1024, 2)).toBe(512);
        expect(averageDownloadSpeed(1024, null)).toBeNull();
        expect(averageDownloadSpeed(1024, undefined)).toBeNull();
        expect(averageDownloadSpeed(1024, 0)).toBeNull();
        expect(averageDownloadSpeed(1024, -1)).toBeNull();
        expect(averageDownloadSpeed(0, 2)).toBeNull();
        expect(averageDownloadSpeed(Number.NaN, 2)).toBeNull();
    });
});

describe('汇总', () => {
    it('没有进行中的任务时什么都不给', () => {
        expect(summarizeActiveDownloads([])).toEqual({
            activeCount: 0,
            totalSpeed: null,
            totalsKnown: false,
            longestRemainingSeconds: null
        });
    });

    it('速度求和，剩余时间取最长的那个', () => {
        expect(
            summarizeActiveDownloads([
                {
                    receivedBytes: 0,
                    totalBytes: 80 * 1024,
                    bytesPerSecond: 1024
                },
                {
                    receivedBytes: 0,
                    totalBytes: 10 * 1024,
                    bytesPerSecond: 1024
                }
            ])
        ).toEqual({
            activeCount: 2,
            totalSpeed: 2048,
            totalsKnown: true,
            longestRemainingSeconds: 80
        });
    });

    it('只要有一个任务总大小未知，就不给「最长剩余」', () => {
        const summary = summarizeActiveDownloads([
            {
                receivedBytes: 0,
                totalBytes: 80 * 1024,
                bytesPerSecond: 1024
            },
            { receivedBytes: 0, totalBytes: null, bytesPerSecond: 1024 }
        ]);
        expect(summary.totalsKnown).toBe(false);
        expect(summary.longestRemainingSeconds).toBeNull();
        expect(summary.totalSpeed).toBe(2048);
    });

    it('总大小都已知但有任务没速度时，剩余时间给 null 而不是瞎猜', () => {
        const summary = summarizeActiveDownloads([
            {
                receivedBytes: 0,
                totalBytes: 80 * 1024,
                bytesPerSecond: 1024
            },
            { receivedBytes: 0, totalBytes: 10 * 1024, bytesPerSecond: 0 }
        ]);
        expect(summary.totalsKnown).toBe(true);
        expect(summary.longestRemainingSeconds).toBeNull();
        // 0 是有效采样，照样计入总速度。
        expect(summary.totalSpeed).toBe(1024);
    });

    it('一个已知速度都没有时总速度给 null', () => {
        expect(
            summarizeActiveDownloads([
                { receivedBytes: 0, totalBytes: 1024, bytesPerSecond: null }
            ]).totalSpeed
        ).toBeNull();
    });
});

describe('筛选与排序', () => {
    it('识别合法筛选项', () => {
        expect(DOWNLOAD_FILTERS).toEqual(['all', 'active', 'completed']);
        expect(isDownloadFilter('active')).toBe(true);
        expect(isDownloadFilter('paused')).toBe(false);
        expect(isDownloadFilter(null)).toBe(false);
    });

    it('「进行中」与模型的定义一致：排队 + 下载中', () => {
        expect(matchesDownloadFilter(job({ status: 'queued' }), 'all')).toBe(
            true
        );
        expect(matchesDownloadFilter(job({ status: 'queued' }), 'active')).toBe(
            true
        );
        expect(
            matchesDownloadFilter(job({ status: 'downloading' }), 'active')
        ).toBe(true);
        expect(matchesDownloadFilter(job({ status: 'paused' }), 'active')).toBe(
            false
        );
        expect(
            matchesDownloadFilter(job({ status: 'completed' }), 'active')
        ).toBe(false);
        expect(
            matchesDownloadFilter(job({ status: 'completed' }), 'completed')
        ).toBe(true);
        expect(
            matchesDownloadFilter(job({ status: 'failed' }), 'completed')
        ).toBe(false);
        expect(matchesDownloadFilter(job({ status: 'failed' }), 'all')).toBe(
            true
        );
    });

    it('结束状态：完成 / 失败 / 取消', () => {
        expect(isTerminalDownloadStatus('completed')).toBe(true);
        expect(isTerminalDownloadStatus('failed')).toBe(true);
        expect(isTerminalDownloadStatus('cancelled')).toBe(true);
        expect(isTerminalDownloadStatus('paused')).toBe(false);
        expect(isTerminalDownloadStatus('downloading')).toBe(false);
    });

    it('展示顺序：下载中 → 排队 / 暂停 → 已完成 → 失败 / 取消', () => {
        const downloading = job({
            id: 'downloading',
            status: 'downloading',
            createdAt: 1
        });
        const queued = job({ id: 'queued', status: 'queued', createdAt: 2 });
        const paused = job({ id: 'paused', status: 'paused', createdAt: 3 });
        const completed = job({
            id: 'completed',
            status: 'completed',
            createdAt: 4
        });
        const failed = job({ id: 'failed', status: 'failed', createdAt: 5 });
        const cancelled = job({
            id: 'cancelled',
            status: 'cancelled',
            createdAt: 6
        });

        expect(
            sortDownloadsForDisplay([
                cancelled,
                failed,
                completed,
                paused,
                queued,
                downloading
            ]).map((item) => item.id)
        ).toEqual([
            'downloading',
            'paused',
            'queued',
            'completed',
            'cancelled',
            'failed'
        ]);
    });

    it('同档按创建时间倒序，不改动入参', () => {
        const older = job({ id: 'old', status: 'downloading', createdAt: 1 });
        const newer = job({ id: 'new', status: 'downloading', createdAt: 2 });
        const input = [older, newer];
        expect(sortDownloadsForDisplay(input).map((item) => item.id)).toEqual([
            'new',
            'old'
        ]);
        expect(input.map((item) => item.id)).toEqual(['old', 'new']);
    });
});

describe('状态与操作', () => {
    it('只有排队与下载中算进行中', () => {
        expect(isActiveDownloadStatus('queued')).toBe(true);
        expect(isActiveDownloadStatus('downloading')).toBe(true);
        expect(isActiveDownloadStatus('paused')).toBe(false);
        expect(isActiveDownloadStatus('completed')).toBe(false);
    });

    it('进行中只能暂停 / 取消，结束后才能打开位置与删除', () => {
        expect(downloadActionFlags('downloading')).toEqual({
            pause: true,
            resume: false,
            cancel: true,
            reveal: false,
            deleteFile: false,
            removeRecord: false
        });
        expect(downloadActionFlags('paused')).toEqual({
            pause: false,
            resume: true,
            cancel: true,
            reveal: true,
            deleteFile: true,
            removeRecord: true
        });
        expect(downloadActionFlags('completed')).toEqual({
            pause: false,
            resume: false,
            cancel: false,
            reveal: true,
            deleteFile: true,
            removeRecord: true
        });
    });

    it('每个状态都有文案键', () => {
        for (const status of [
            'queued',
            'downloading',
            'paused',
            'failed',
            'completed',
            'cancelled'
        ] as const) {
            expect(STATUS_LABEL_KEYS[status]).toMatch(
                /^view\.media_library\.status_/
            );
        }
    });

    it('识别合法状态', () => {
        expect(isDownloadStatus('downloading')).toBe(true);
        expect(isDownloadStatus('running')).toBe(false);
        expect(isDownloadStatus(null)).toBe(false);
    });
});

describe('页签与徽标', () => {
    it('识别合法页签', () => {
        expect(isMediaLibraryTab('history')).toBe(true);
        expect(isMediaLibraryTab('downloads')).toBe(true);
        expect(isMediaLibraryTab('settings')).toBe(true);
        expect(isMediaLibraryTab('other')).toBe(false);
        expect(TAB_LABEL_KEYS.history).toBe('view.media_library.tab_history');
    });

    it('平台复用解析页的文案键，陌生平台返回 null', () => {
        expect(platformLabelKey('bili')).toBe(
            'view.freegg_video.platform_bili'
        );
        expect(platformLabelKey('twitch')).toBeNull();
        expect(kindLabelKey('live')).toBe('view.media_library.kind_live');
        expect(kindLabelKey('audio')).toBeNull();
    });
});

describe('toRelativeTime', () => {
    const now = Date.parse('2026-12-17T12:00:00.000Z');

    it('一分钟内算「刚刚」，时钟比本机快时同样处理', () => {
        expect(toRelativeTime('2026-12-17T11:59:30.000Z', now)).toEqual({
            key: 'view.media_library.time_just_now'
        });
        expect(toRelativeTime('2026-12-17T12:05:00.000Z', now)).toEqual({
            key: 'view.media_library.time_just_now'
        });
    });

    it('按分钟 / 小时 / 天取整', () => {
        expect(toRelativeTime('2026-12-17T11:55:00.000Z', now)).toEqual({
            key: 'view.media_library.time_minutes_ago',
            value: 5
        });
        expect(toRelativeTime('2026-12-17T09:30:00.000Z', now)).toEqual({
            key: 'view.media_library.time_hours_ago',
            value: 2
        });
        expect(toRelativeTime('2026-12-15T12:00:00.000Z', now)).toEqual({
            key: 'view.media_library.time_days_ago',
            value: 2
        });
    });

    it('时间戳无法解析时给占位文案键', () => {
        expect(toRelativeTime('not-a-date', now)).toEqual({
            key: 'view.media_library.time_unknown'
        });
    });
});

describe('任务列表', () => {
    it('按创建时间倒序', () => {
        const older = job({ id: 'old', createdAt: 1 });
        const newer = job({ id: 'new', createdAt: 2 });
        expect(
            sortJobsByCreatedAtDesc([older, newer]).map((item) => item.id)
        ).toEqual(['new', 'old']);
    });

    it('按地址找任务：进行中的优先，其次是已完成的', () => {
        const completed = job({ id: 'done', status: 'completed' });
        const active = job({ id: 'run', status: 'downloading' });
        const other = job({ id: 'other', url: 'https://cdn/b.mp4' });

        expect(
            findJobByUrl([completed, active, other], 'https://cdn/a.mp4')
        ).toBe(active);
        expect(findJobByUrl([completed, other], 'https://cdn/a.mp4')).toBe(
            completed
        );
        expect(findJobByUrl([other], 'https://cdn/a.mp4')).toBeNull();
        expect(findJobByUrl([active], '')).toBeNull();
    });
});
