import { describe, expect, it } from 'vitest';

import {
    buildDouyinStreamPath,
    buildParseHistoryRow,
    buildParseRequest,
    buildStablePath,
    detectTarget,
    formatDuration,
    formatSize,
    LIVE_PLATFORMS,
    platformsForMode,
    resolvePlatform,
    toParseResult,
    unwrapData,
    VIDEO_PLATFORMS,
    type ParseResult,
    type ParseTarget
} from './VideoLiveParseModel';

const FALLBACK: ParseTarget = { platform: 'douyu', mode: 'live' };

describe('detectTarget', () => {
    it.each([
        ['https://b23.tv/abc123', 'bili', 'video'],
        ['https://www.bilibili.com/video/BV1GJ411x7h7', 'bili', 'video'],
        ['https://www.bilibili.com/video/av170001', 'bili', 'video'],
        ['https://live.bilibili.com/7734200', 'bili', 'live'],
        ['https://live.bilibili.com/blanc/1?room_id=7734200', 'bili', 'live'],
        ['https://v.douyin.com/iYabc123/', 'douyin', 'video'],
        ['https://www.douyin.com/video/7345492945006595379', 'douyin', 'video'],
        ['https://www.douyin.com/note/7345492945006595379', 'douyin', 'video'],
        ['https://live.douyin.com/123456', 'douyin', 'live'],
        ['https://www.douyu.com/9999', 'douyu', 'live'],
        ['https://www.huya.com/kaerlol', 'huya', 'live']
    ])('识别 %s → %s/%s', (input, platform, mode) => {
        expect(detectTarget(input, FALLBACK)).toEqual({ platform, mode });
    });

    it('从分享文案里也能认出链接', () => {
        expect(
            detectTarget(
                '7.43 复制打开抖音，看看【作品】https://v.douyin.com/iYabc123/',
                { platform: 'bili', mode: 'video' }
            )
        ).toEqual({ platform: 'douyin', mode: 'video' });
    });

    it('纯房间号等含糊输入保持用户当前的选择', () => {
        expect(detectTarget('7734200', FALLBACK)).toBe(FALLBACK);
        expect(detectTarget('  ', FALLBACK)).toBe(FALLBACK);
        expect(detectTarget('', { platform: 'bili', mode: 'video' })).toEqual({
            platform: 'bili',
            mode: 'video'
        });
    });
});

describe('platform lists', () => {
    it('点播只有 B 站与抖音，直播多斗鱼与虎牙', () => {
        expect(VIDEO_PLATFORMS).toEqual(['bili', 'douyin']);
        expect(LIVE_PLATFORMS).toEqual(['bili', 'douyin', 'douyu', 'huya']);
        expect(platformsForMode('video')).toBe(VIDEO_PLATFORMS);
        expect(platformsForMode('live')).toBe(LIVE_PLATFORMS);
    });

    it('切到不支持该平台的模式时回落到 B 站', () => {
        expect(resolvePlatform('douyu', 'video')).toBe('bili');
        expect(resolvePlatform('huya', 'video')).toBe('bili');
        expect(resolvePlatform('douyu', 'live')).toBe('douyu');
        expect(resolvePlatform('bili', 'video')).toBe('bili');
    });
});

describe('buildParseRequest', () => {
    it('抖音点播走 /api/live/douyin/video', () => {
        expect(
            buildParseRequest(
                { platform: 'douyin', mode: 'video' },
                'https://v.douyin.com/iYabc/'
            )
        ).toEqual({
            method: 'GET',
            path: '/api/live/douyin/video?input=https%3A%2F%2Fv.douyin.com%2FiYabc%2F'
        });
    });

    it.each(['douyin', 'douyu', 'huya'] as const)(
        '%s 直播走 /api/live/<platform>/room',
        (platform) => {
            expect(
                buildParseRequest({ platform, mode: 'live' }, '123 456')
            ).toEqual({
                method: 'GET',
                path: `/api/live/${platform}/room?input=123%20456`
            });
        }
    );

    it('B 站直播走 /api/bili/live/info，参数名是 room', () => {
        expect(
            buildParseRequest({ platform: 'bili', mode: 'live' }, '7734200')
        ).toEqual({
            method: 'GET',
            path: '/api/bili/live/info?room=7734200'
        });
    });

    it('B 站点播是 POST，cid 缺省为 null', () => {
        expect(
            buildParseRequest(
                { platform: 'bili', mode: 'video' },
                'BV1GJ411x7h7'
            )
        ).toEqual({
            method: 'POST',
            path: '/api/bili/parse',
            body: { input: 'BV1GJ411x7h7', cid: null }
        });
        expect(
            buildParseRequest(
                { platform: 'bili', mode: 'video' },
                'BV1GJ411x7h7',
                137649199
            )
        ).toEqual({
            method: 'POST',
            path: '/api/bili/parse',
            body: { input: 'BV1GJ411x7h7', cid: 137649199 }
        });
    });
});

describe('playback urls', () => {
    it('抖音视频走中转地址并编码参数', () => {
        expect(buildDouyinStreamPath('https://v.douyin.com/iYabc/')).toBe(
            '/api/live/douyin/vstream?input=https%3A%2F%2Fv.douyin.com%2FiYabc%2F'
        );
    });

    it('直播稳定地址按平台拼装', () => {
        expect(buildStablePath('douyu', '9999')).toBe(
            '/api/live/douyu/stable?input=9999'
        );
        expect(buildStablePath('huya', 'kaer lol')).toBe(
            '/api/live/huya/stable?input=kaer%20lol'
        );
    });
});

describe('formatters', () => {
    it('时长按 m:ss / h:mm:ss 显示', () => {
        expect(formatDuration(0)).toBe('0:00');
        expect(formatDuration(65)).toBe('1:05');
        expect(formatDuration(213)).toBe('3:33');
        expect(formatDuration(3725)).toBe('1:02:05');
        expect(formatDuration(213.9)).toBe('3:33');
    });

    it('拿不到时长或体积时给占位', () => {
        expect(formatDuration(null)).toBe('—');
        expect(formatDuration(undefined)).toBe('—');
        expect(formatDuration(Number.NaN)).toBe('—');
        expect(formatDuration(-1)).toBe('—');
        expect(formatSize(null)).toBe('—');
        expect(formatSize(undefined)).toBe('—');
        expect(formatSize(0)).toBe('—');
    });

    it('体积换算成 MB', () => {
        expect(formatSize(51973319)).toBe('49.6 MB');
        expect(formatSize(1048576)).toBe('1.0 MB');
    });
});

describe('response mapping', () => {
    it('只取外壳里的 data，形状不对时返回 null', () => {
        expect(unwrapData({ success: true, data: { title: 'x' } })).toEqual({
            title: 'x'
        });
        expect(unwrapData({ success: true })).toBeNull();
        expect(unwrapData({ success: true, data: null })).toBeNull();
        expect(unwrapData(null)).toBeNull();
        expect(unwrapData('data')).toBeNull();
    });

    it('按请求目标归到对应的结果分支', () => {
        const data = { title: 'x' };
        expect(
            toParseResult({ platform: 'douyin', mode: 'video' }, data, 'in')
        ).toMatchObject({ kind: 'douyin-video', input: 'in' });
        expect(
            toParseResult({ platform: 'douyu', mode: 'live' }, data, 'in')
        ).toMatchObject({ kind: 'live-room', platform: 'douyu' });
        expect(
            toParseResult({ platform: 'bili', mode: 'live' }, data, 'in')
        ).toMatchObject({ kind: 'bili-live' });
        expect(
            toParseResult({ platform: 'bili', mode: 'video' }, data, 'in')
        ).toMatchObject({ kind: 'bili-video' });
        expect(
            toParseResult({ platform: 'bili', mode: 'video' }, null, 'in')
        ).toBeNull();
    });
});

describe('buildParseHistoryRow', () => {
    const biliVideo: ParseResult = {
        kind: 'bili-video',
        input: 'BV1GJ411x7h7',
        platform: 'bili',
        mode: 'video',
        data: {
            bvid: 'BV1GJ411x7h7',
            title: 'Never Gonna Give You Up',
            cover: 'https://i1.hdslb.com/cover.jpg',
            owner: '索尼音乐中国',
            pages: [
                { page: 1, part: '正片', cid: 1 },
                { page: 2, part: '花絮', cid: 2 }
            ],
            currentCid: 2,
            play: { url: 'https://cn.bilivideo.com/part2.mp4', size: 100 }
        }
    };

    it('B 站点播：按 bvid 记一条 video，extra 带播放地址与分P', () => {
        expect(buildParseHistoryRow(biliVideo)).toEqual({
            kind: 'video',
            platform: 'bili',
            itemKey: 'BV1GJ411x7h7',
            input: 'BV1GJ411x7h7',
            title: 'Never Gonna Give You Up',
            owner: '索尼音乐中国',
            coverUrl: 'https://i1.hdslb.com/cover.jpg',
            extra: JSON.stringify({
                playUrl: 'https://cn.bilivideo.com/part2.mp4',
                page: 2
            })
        });
    });

    it('抖音点播：按视频 id 记一条 video', () => {
        expect(
            buildParseHistoryRow({
                kind: 'douyin-video',
                input: 'https://v.douyin.com/iYabc/',
                platform: 'douyin',
                mode: 'video',
                data: {
                    videoId: '7345492945006595379',
                    title: '抖音视频标题',
                    owner: '抖音作者',
                    cover: 'https://p3.douyinpic.com/cover.jpeg',
                    playUrl: 'https://aweme.snssdk.com/direct.mp4'
                }
            })
        ).toEqual({
            kind: 'video',
            platform: 'douyin',
            itemKey: '7345492945006595379',
            input: 'https://v.douyin.com/iYabc/',
            title: '抖音视频标题',
            owner: '抖音作者',
            coverUrl: 'https://p3.douyinpic.com/cover.jpeg',
            extra: JSON.stringify({
                playUrl: 'https://aweme.snssdk.com/direct.mp4'
            })
        });
    });

    it('B 站直播：按房间号记一条 live，extra 带稳定地址', () => {
        expect(
            buildParseHistoryRow({
                kind: 'bili-live',
                input: 'https://live.bilibili.com/7734200',
                platform: 'bili',
                mode: 'live',
                data: {
                    roomId: '7734200',
                    title: '【预告】今晚 8 点',
                    owner: '哔哩哔哩英雄联盟赛事',
                    liveStatus: 0,
                    live: false,
                    stableUrl: '/api/bili/live?room=7734200'
                }
            })
        ).toEqual({
            kind: 'live',
            platform: 'bili',
            itemKey: '7734200',
            input: 'https://live.bilibili.com/7734200',
            title: '【预告】今晚 8 点',
            owner: '哔哩哔哩英雄联盟赛事',
            coverUrl: '',
            extra: JSON.stringify({
                stableUrl: '/api/bili/live?room=7734200'
            })
        });
    });

    it('斗鱼直播：稳定地址与界面上复制的那条一致', () => {
        expect(
            buildParseHistoryRow({
                kind: 'live-room',
                input: 'https://www.douyu.com/9999',
                platform: 'douyu',
                mode: 'live',
                data: {
                    platform: 'douyu',
                    roomId: '9999',
                    title: '斗鱼直播 #9999',
                    owner: '',
                    cover: '',
                    live: true,
                    status: '直播中',
                    input: '9999'
                }
            })
        ).toEqual({
            kind: 'live',
            platform: 'douyu',
            itemKey: '9999',
            input: 'https://www.douyu.com/9999',
            title: '斗鱼直播 #9999',
            owner: '',
            coverUrl: '',
            extra: JSON.stringify({
                stableUrl: '/api/live/douyu/stable?input=9999'
            })
        });
    });

    it('缺稳定键（bvid / 房间号 / 视频 id）时不记录', () => {
        expect(
            buildParseHistoryRow({
                ...biliVideo,
                data: { ...biliVideo.data, bvid: null }
            })
        ).toBeNull();
        expect(
            buildParseHistoryRow({
                kind: 'live-room',
                input: '9999',
                platform: 'huya',
                mode: 'live',
                data: { title: '虎牙间' }
            })
        ).toBeNull();
    });
});
