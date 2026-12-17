import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { BiliDash, MediaJob } from './mediaToolsRepository';

const repoMocks = vi.hoisted(() => ({
    getBiliSession: vi.fn(),
    getBiliDash: vi.fn(),
    startJob: vi.fn()
}));

vi.mock('./mediaToolsRepository', () => repoMocks);

import {
    BILI_REFERER,
    isBiliLoginRequired,
    isBiliNoStreamError,
    isToolInstallCancelled,
    isToolMissingError,
    isWebsiteLoginRequired,
    mediaErrorText,
    pickDashStreams,
    startBiliMerge,
    startDanmakuBurn,
    startMusicHls,
    startRecordLive,
    startTranscode,
    startUpload,
    startUploadPlaylist,
    toolInstallCancelledError
} from './mediaJobActions';

function videoTrack(
    overrides: Partial<BiliDash['video'][number]> = {}
): BiliDash['video'][number] {
    return {
        id: 80,
        baseUrl: 'https://cdn/video.mp4',
        base_url: null,
        bandwidth: 1_000_000,
        width: 1920,
        height: 1080,
        codecid: 7,
        ...overrides
    };
}

function audioTrack(
    overrides: Partial<BiliDash['audio'][number]> = {}
): BiliDash['audio'][number] {
    return {
        id: 30280,
        baseUrl: 'https://cdn/audio.m4s',
        base_url: null,
        bandwidth: 192_000,
        ...overrides
    };
}

const dash: BiliDash = {
    video: [
        videoTrack({
            baseUrl: 'https://cdn/h264-1080.mp4',
            height: 1080,
            bandwidth: 2_000_000
        }),
        videoTrack({
            baseUrl: 'https://cdn/h264-720.mp4',
            height: 720,
            width: 1280,
            bandwidth: 1_000_000
        }),
        videoTrack({
            baseUrl: 'https://cdn/hevc-1080.mp4',
            height: 1080,
            bandwidth: 3_000_000,
            codecid: 12
        }),
        videoTrack({
            baseUrl: 'https://cdn/h264-2160.mp4',
            height: 2160,
            width: 3840,
            bandwidth: 8_000_000
        })
    ],
    audio: [
        audioTrack({
            baseUrl: 'https://cdn/audio-192.m4s',
            bandwidth: 192_000
        }),
        audioTrack({
            baseUrl: 'https://cdn/audio-64.m4s',
            bandwidth: 64_000
        })
    ]
};

function job(overrides: Partial<MediaJob> = {}): MediaJob {
    return {
        id: 'job-1',
        kind: 'merge_dash',
        label: '标题.mp4',
        status: 'queued',
        stage: 'queued',
        progress: null,
        message: null,
        outputPath: null,
        outputUrl: null,
        createdAt: 1,
        ...overrides
    };
}

const loggedIn = {
    loggedIn: true,
    uid: 1,
    uname: '小明',
    face: null,
    vip: false,
    level: 6
};

beforeEach(() => {
    for (const mock of Object.values(repoMocks)) {
        mock.mockReset();
    }
    repoMocks.getBiliSession.mockResolvedValue(loggedIn);
    repoMocks.getBiliDash.mockResolvedValue(dash);
    repoMocks.startJob.mockImplementation(async (input: { kind?: string }) =>
        job({ kind: input.kind })
    );
});

describe('pickDashStreams', () => {
    it('优先 H.264，且不超过高度上限', () => {
        expect(pickDashStreams(dash)).toEqual({
            videoUrl: 'https://cdn/h264-1080.mp4',
            audioUrl: 'https://cdn/audio-192.m4s',
            height: 1080
        });
        expect(pickDashStreams(dash, 720)).toEqual({
            videoUrl: 'https://cdn/h264-720.mp4',
            audioUrl: 'https://cdn/audio-192.m4s',
            height: 720
        });
    });

    it('上限之内没有 H.264 时退回其它编码', () => {
        const picked = pickDashStreams({
            video: [
                videoTrack({
                    baseUrl: 'https://cdn/h264-2160.mp4',
                    height: 2160
                }),
                videoTrack({
                    baseUrl: 'https://cdn/hevc-1080.mp4',
                    height: 1080,
                    codecid: 12
                })
            ],
            audio: [audioTrack()]
        });

        expect(picked?.videoUrl).toBe('https://cdn/hevc-1080.mp4');
        expect(picked?.height).toBe(1080);
    });

    it('全部超过上限时取最矮的一条', () => {
        const picked = pickDashStreams({
            video: [
                videoTrack({
                    baseUrl: 'https://cdn/h264-2160.mp4',
                    height: 2160
                }),
                videoTrack({
                    baseUrl: 'https://cdn/h264-1440.mp4',
                    height: 1440
                })
            ],
            audio: [audioTrack()]
        });

        expect(picked?.videoUrl).toBe('https://cdn/h264-1440.mp4');
        expect(picked?.height).toBe(1440);
    });

    it('高度相同取码率更高的那条', () => {
        const picked = pickDashStreams({
            video: [
                videoTrack({
                    baseUrl: 'https://cdn/low.mp4',
                    bandwidth: 1_000_000
                }),
                videoTrack({
                    baseUrl: 'https://cdn/high.mp4',
                    bandwidth: 4_000_000
                })
            ],
            audio: [audioTrack()]
        });

        expect(picked?.videoUrl).toBe('https://cdn/high.mp4');
    });

    it('只有下划线风格的地址也能用', () => {
        const picked = pickDashStreams({
            video: [
                videoTrack({
                    baseUrl: null,
                    base_url: 'https://cdn/legacy-video.mp4'
                })
            ],
            audio: [
                audioTrack({
                    baseUrl: null,
                    base_url: 'https://cdn/legacy-audio.m4s'
                })
            ]
        });

        expect(picked).toEqual({
            videoUrl: 'https://cdn/legacy-video.mp4',
            audioUrl: 'https://cdn/legacy-audio.m4s',
            height: 1080
        });
    });

    it('缺视频轨或音频轨时返回 null', () => {
        expect(
            pickDashStreams({ video: [videoTrack()], audio: [] })
        ).toBeNull();
        expect(
            pickDashStreams({ video: [], audio: [audioTrack()] })
        ).toBeNull();
        expect(
            pickDashStreams({
                video: [videoTrack({ baseUrl: null, base_url: null })],
                audio: [audioTrack()]
            })
        ).toBeNull();
    });
});

describe('startBiliMerge', () => {
    it('未登录时抛 bili_login_required，且不去取分流', async () => {
        repoMocks.getBiliSession.mockResolvedValue({
            ...loggedIn,
            loggedIn: false
        });

        await expect(
            startBiliMerge({ bvid: 'BV1', cid: 11, title: '标题' })
        ).rejects.toSatisfy(isBiliLoginRequired);
        expect(repoMocks.getBiliDash).not.toHaveBeenCalled();
        expect(repoMocks.startJob).not.toHaveBeenCalled();
    });

    it('取分流时才发现自己没登录，同样按登录处理', async () => {
        repoMocks.getBiliDash.mockRejectedValue(
            new Error(
                'Tauri command failed: bili__play_urls: bili:not_logged_in: 请先登录'
            )
        );

        await expect(
            startBiliMerge({ bvid: 'BV1', cid: 11, title: '标题' })
        ).rejects.toSatisfy(isBiliLoginRequired);
        expect(repoMocks.startJob).not.toHaveBeenCalled();
    });

    it('带上 B 站 Referer 起合并任务', async () => {
        const started = await startBiliMerge({
            bvid: 'BV1',
            cid: 11,
            title: '标题'
        });

        expect(repoMocks.getBiliDash).toHaveBeenCalledWith('BV1', 11);
        expect(repoMocks.startJob).toHaveBeenCalledWith({
            kind: 'merge_dash',
            videoUrl: 'https://cdn/h264-1080.mp4',
            audioUrl: 'https://cdn/audio-192.m4s',
            referer: BILI_REFERER,
            fileName: '标题.mp4'
        });
        expect(started.kind).toBe('merge_dash');
    });

    it('没有可用分流时抛 bili_no_stream', async () => {
        repoMocks.getBiliDash.mockResolvedValue({ video: [], audio: [] });

        await expect(
            startBiliMerge({ bvid: 'BV1', cid: 11, title: '标题' })
        ).rejects.toSatisfy(isBiliNoStreamError);
        expect(repoMocks.startJob).not.toHaveBeenCalled();
    });

    it('指定清晰度时只合并那一档', async () => {
        repoMocks.getBiliDash.mockResolvedValue({
            video: [
                videoTrack({
                    id: 80,
                    baseUrl: 'https://cdn/h264-1080.mp4',
                    height: 1080
                }),
                videoTrack({
                    id: 64,
                    baseUrl: 'https://cdn/h264-720.mp4',
                    height: 720,
                    width: 1280
                })
            ],
            audio: dash.audio
        });

        await startBiliMerge({
            bvid: 'BV1',
            cid: 11,
            title: '标题',
            quality: 64
        });

        expect(repoMocks.startJob).toHaveBeenCalledWith({
            kind: 'merge_dash',
            videoUrl: 'https://cdn/h264-720.mp4',
            audioUrl: 'https://cdn/audio-192.m4s',
            referer: BILI_REFERER,
            fileName: '标题.mp4'
        });
    });

    it('指定清晰度没有分流时抛 bili_no_stream，不悄悄换成别的档位', async () => {
        repoMocks.getBiliDash.mockResolvedValue(dash);

        await expect(
            startBiliMerge({
                bvid: 'BV1',
                cid: 11,
                title: '标题',
                quality: 120
            })
        ).rejects.toSatisfy(isBiliNoStreamError);
        expect(repoMocks.startJob).not.toHaveBeenCalled();
    });
});

describe('其它任务入参', () => {
    it('按各自的 kind 拼入参', async () => {
        await startDanmakuBurn({
            inputPath: 'C:/dl/a.mp4',
            cid: 11,
            title: '标题'
        });
        expect(repoMocks.startJob).toHaveBeenLastCalledWith({
            kind: 'danmaku_burn',
            inputPath: 'C:/dl/a.mp4',
            cid: 11,
            fileName: '标题.弹幕.mp4'
        });

        await startTranscode({
            inputPath: 'C:/dl/a.mp4',
            fileName: 'a.通用格式.mp4'
        });
        expect(repoMocks.startJob).toHaveBeenLastCalledWith({
            kind: 'transcode',
            inputPath: 'C:/dl/a.mp4',
            fileName: 'a.通用格式.mp4'
        });

        await startUpload({ path: 'C:/dl/a.mp4' });
        expect(repoMocks.startJob).toHaveBeenLastCalledWith({
            kind: 'upload_public',
            path: 'C:/dl/a.mp4'
        });

        await startMusicHls({
            outputName: '我的歌单',
            mode: 'lyric',
            quality: 'exhigh',
            songs: [{ audioUrl: 'https://audio/1.mp3', title: '晴天' }]
        });
        expect(repoMocks.startJob).toHaveBeenLastCalledWith({
            kind: 'music_hls',
            outputName: '我的歌单',
            mode: 'lyric',
            quality: 'exhigh',
            songs: [{ audioUrl: 'https://audio/1.mp3', title: '晴天' }]
        });
    });

    it('歌单上传用烧录任务的产出目录与任务名', async () => {
        await startUploadPlaylist({
            inputPath: 'C:/dl/music/我的歌单',
            outputName: '我的歌单'
        });

        expect(repoMocks.startJob).toHaveBeenLastCalledWith({
            kind: 'upload_playlist',
            inputPath: 'C:/dl/music/我的歌单',
            outputName: '我的歌单'
        });
    });

    it('直播录制带上地址与文件名，没有 Referer 时给 null', async () => {
        await startRecordLive({
            videoUrl: 'https://api.freegg.top/api/bili/live?room=7734200',
            fileName: '【预告】今晚 8 点'
        });
        expect(repoMocks.startJob).toHaveBeenLastCalledWith({
            kind: 'record_live',
            videoUrl: 'https://api.freegg.top/api/bili/live?room=7734200',
            referer: null,
            fileName: '【预告】今晚 8 点'
        });

        await startRecordLive({
            videoUrl: 'https://cdn/live.m3u8',
            referer: BILI_REFERER,
            fileName: '直播间'
        });
        expect(repoMocks.startJob).toHaveBeenLastCalledWith({
            kind: 'record_live',
            videoUrl: 'https://cdn/live.m3u8',
            referer: BILI_REFERER,
            fileName: '直播间'
        });
    });
});

describe('错误识别', () => {
    it('组件没装：原始文案与命令桥包过的文案都认', () => {
        expect(
            isToolMissingError(new Error('media:tool_missing: 未找到 ffmpeg'))
        ).toBe(true);
        expect(isToolMissingError('media:tool_missing: 未找到 ffmpeg')).toBe(
            true
        );
        expect(
            isToolMissingError(
                new Error(
                    'Tauri command failed: media__job_start: media:tool_missing: 未找到 ffmpeg'
                )
            )
        ).toBe(true);
        expect(isToolMissingError(new Error('输入文件不存在'))).toBe(false);
    });

    it('后端文案取自结构化 payload，不带命令桥前缀', () => {
        const error = Object.assign(
            new Error(
                'Tauri command failed: media__job_start: 请先登录 freegg 网站账号'
            ),
            { cause: { code: 'custom', message: '请先登录 freegg 网站账号' } }
        );

        expect(mediaErrorText(error)).toBe('请先登录 freegg 网站账号');
        expect(isWebsiteLoginRequired(error)).toBe(true);
        expect(
            isWebsiteLoginRequired(new Error('单个文件不能超过 500MB'))
        ).toBe(false);
    });

    it('取消安装组件是一个可识别的错误', () => {
        expect(isToolInstallCancelled(toolInstallCancelledError())).toBe(true);
        expect(isToolInstallCancelled(new Error('boom'))).toBe(false);
    });
});
