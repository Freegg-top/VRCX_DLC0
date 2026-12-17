import { describe, expect, it } from 'vitest';

import {
    formatExpiryTime,
    isActiveJobStatus,
    isMp4Path,
    isPublicLinkJobKind,
    jobKindLabelKey,
    jobProgressPercent,
    jobStageLabelKey,
    MEDIA_JOB_KINDS,
    MEDIA_JOB_STAGES,
    sanitizeFileName,
    transcodeFileName
} from './mediaJobModel';

describe('文案键', () => {
    it('全部任务类型与阶段都有文案键', () => {
        for (const kind of MEDIA_JOB_KINDS) {
            expect(jobKindLabelKey(kind)).toBe(`view.media_tools.kind_${kind}`);
        }
        for (const stage of MEDIA_JOB_STAGES) {
            expect(jobStageLabelKey(stage)).toBe(
                `view.media_tools.stage_${stage}`
            );
        }
    });

    it('歌单上传与直播录制有各自的类型与阶段文案键', () => {
        expect(jobKindLabelKey('upload_playlist')).toBe(
            'view.media_tools.kind_upload_playlist'
        );
        expect(jobKindLabelKey('record_live')).toBe(
            'view.media_tools.kind_record_live'
        );
        expect(jobStageLabelKey('recording')).toBe(
            'view.media_tools.stage_recording'
        );
    });

    it('后端加了新取值时返回 null，界面显示原值', () => {
        expect(jobKindLabelKey('unknown_kind')).toBeNull();
        expect(jobStageLabelKey('unknown_stage')).toBeNull();
    });
});

describe('产出类型', () => {
    it('两种上传任务的产出都是公开链接', () => {
        expect(isPublicLinkJobKind('upload_public')).toBe(true);
        expect(isPublicLinkJobKind('upload_playlist')).toBe(true);
        expect(isPublicLinkJobKind('music_hls')).toBe(false);
        expect(isPublicLinkJobKind('record_live')).toBe(false);
    });
});

describe('状态与进度', () => {
    it('只有排队与执行中算进行中', () => {
        expect(isActiveJobStatus('queued')).toBe(true);
        expect(isActiveJobStatus('running')).toBe(true);
        expect(isActiveJobStatus('completed')).toBe(false);
        expect(isActiveJobStatus('failed')).toBe(false);
        expect(isActiveJobStatus('cancelled')).toBe(false);
    });

    it('进度换算成百分比并夹在 0–100 之间', () => {
        expect(jobProgressPercent({ progress: 0.25 })).toBe(25);
        expect(jobProgressPercent({ progress: 0 })).toBe(0);
        expect(jobProgressPercent({ progress: 1 })).toBe(100);
        expect(jobProgressPercent({ progress: 1.5 })).toBe(100);
        expect(jobProgressPercent({ progress: -1 })).toBe(0);
        expect(jobProgressPercent({ progress: null })).toBeNull();
        expect(jobProgressPercent({ progress: Number.NaN })).toBeNull();
    });
});

describe('路径与时间', () => {
    it('只认 mp4 扩展名，不分大小写', () => {
        expect(isMp4Path('C:/dl/a.mp4')).toBe(true);
        expect(isMp4Path('C:/dl/a.MP4')).toBe(true);
        expect(isMp4Path('C:/dl/a.m3u8')).toBe(false);
        expect(isMp4Path(null)).toBe(false);
        expect(isMp4Path(undefined)).toBe(false);
    });

    it('过期时间解析不了就不显示', () => {
        expect(formatExpiryTime('2026-12-17T08:00:00.000Z', 'en')).toBe(
            new Date('2026-12-17T08:00:00.000Z').toLocaleString('en')
        );
        expect(formatExpiryTime('not-a-date')).toBeNull();
        expect(formatExpiryTime(null)).toBeNull();
    });

    it('转码输出名去掉原扩展名', () => {
        expect(transcodeFileName('a.mp4')).toBe('a.通用格式.mp4');
        expect(transcodeFileName('a')).toBe('a.通用格式.mp4');
        expect(transcodeFileName('a.tar.gz')).toBe('a.tar.通用格式.mp4');
        expect(transcodeFileName('.mp4')).toBe('.mp4.通用格式.mp4');
        expect(transcodeFileName('  ')).toBe('video.通用格式.mp4');
    });
});

describe('sanitizeFileName', () => {
    it('去掉 Windows 保留字符与控制字符', () => {
        expect(sanitizeFileName('a/b\\c:d*e?f"g<h>i|j')).toBe('abcdefghij');
        expect(sanitizeFileName('直播\u0000标题\u001f')).toBe('直播标题');
    });

    it('保留其余字符并去掉首尾空白', () => {
        expect(sanitizeFileName('  晴天 - 周杰伦  ')).toBe('晴天 - 周杰伦');
        expect(sanitizeFileName('【预告】今晚 8 点')).toBe('【预告】今晚 8 点');
        expect(sanitizeFileName('///')).toBe('');
    });
});
