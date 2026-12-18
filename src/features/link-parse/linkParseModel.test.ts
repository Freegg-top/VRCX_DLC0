import { describe, expect, it } from 'vitest';

import {
    buildBiliLiveInfoPath,
    buildBiliLiveStablePath,
    buildDouyinLiveStablePath,
    buildDouyinRoomPath,
    buildParseHistoryRow,
    detectLink,
    formatDuration,
    toBiliLiveResult,
    toBiliVideoResult,
    toDouyinLiveResult,
    type BiliLiveResult,
    type BiliVideoResult,
    type DouyinLiveResult
} from './linkParseModel';

describe('detectLink B站', () => {
    it('按主机名认视频页：BV 号、av 号与分P', () => {
        expect(
            detectLink(
                'https://www.bilibili.com/video/BV1GJ411x7h7/?spm_id_from=333.1007'
            )
        ).toEqual({
            kind: 'bili-video',
            input: 'https://www.bilibili.com/video/BV1GJ411x7h7/?spm_id_from=333.1007',
            requestInput:
                'https://www.bilibili.com/video/BV1GJ411x7h7/?spm_id_from=333.1007',
            bvid: 'BV1GJ411x7h7',
            page: null,
            shortLink: false
        });
        expect(
            detectLink('https://www.bilibili.com/video/av170001')
        ).toMatchObject({
            kind: 'bili-video',
            bvid: null,
            page: null,
            requestInput: 'https://www.bilibili.com/video/av170001'
        });
        expect(
            detectLink('https://www.bilibili.com/video/BV1GJ411x7h7?p=3&t=1')
        ).toMatchObject({ kind: 'bili-video', page: 3 });
        // 分P 不是正整数就不按分P解析
        expect(
            detectLink('https://www.bilibili.com/video/BV1GJ411x7h7?p=0')
        ).toMatchObject({ page: null });
    });

    it('B 站上别的页面认不出', () => {
        expect(detectLink('https://space.bilibili.com/123')).toMatchObject({
            kind: 'unsupported',
            reason: 'unknown'
        });
        expect(detectLink('https://www.bilibili.com/read/cv123')).toMatchObject(
            {
                kind: 'unsupported',
                reason: 'unknown'
            }
        );
    });

    it('b23.tv 短链按点播解析（认不出时由取数层回退到直播间）', () => {
        expect(detectLink('https://b23.tv/abcdefg')).toMatchObject({
            kind: 'bili-video',
            bvid: null,
            shortLink: true,
            requestInput: 'https://b23.tv/abcdefg'
        });
        // 短链里直接带 BV 号：照样当短链，服务器会先从文本里取 BV
        expect(detectLink('https://b23.tv/BV1GJ411x7h7')).toMatchObject({
            kind: 'bili-video',
            bvid: 'BV1GJ411x7h7',
            shortLink: true
        });
        // 分享文案里的短链：只把地址本身发给服务器
        expect(detectLink('【标题】 https://b23.tv/abcdefg，')).toMatchObject({
            kind: 'bili-video',
            shortLink: true,
            requestInput: 'https://b23.tv/abcdefg'
        });
    });

    it('认直播间链接、room_id 与纯房间号', () => {
        expect(detectLink('https://live.bilibili.com/123?spm=1')).toEqual({
            kind: 'bili-live',
            input: 'https://live.bilibili.com/123?spm=1',
            requestInput: '123',
            roomId: '123'
        });
        expect(detectLink('https://live.bilibili.com/h5/456')).toMatchObject({
            kind: 'bili-live',
            roomId: '456'
        });
        expect(
            detectLink('https://api.live.bilibili.com/x?room_id=789')
        ).toMatchObject({ kind: 'bili-live', roomId: '789' });
        expect(detectLink(' 12345 ')).toEqual({
            kind: 'bili-live',
            input: '12345',
            requestInput: '12345',
            roomId: '12345'
        });
        // 直播间主页没有房间号
        expect(detectLink('https://live.bilibili.com/')).toMatchObject({
            kind: 'unsupported',
            reason: 'unknown'
        });
    });

    it('没有地址时按整段文本认裸 BV / av 号', () => {
        expect(detectLink('BV1GJ411x7h7')).toEqual({
            kind: 'bili-video',
            input: 'BV1GJ411x7h7',
            requestInput: 'BV1GJ411x7h7',
            bvid: 'BV1GJ411x7h7',
            page: null,
            shortLink: false
        });
        expect(detectLink('av170001')).toMatchObject({
            kind: 'bili-video',
            bvid: null
        });
        // 普通单词里的 av 不当成视频号
        expect(detectLink('have5 apples')).toMatchObject({
            kind: 'unsupported',
            reason: 'unknown'
        });
    });
});

describe('detectLink 抖音 / 斗鱼 / 虎牙', () => {
    it('认抖音直播间', () => {
        expect(detectLink('https://live.douyin.com/123456789')).toEqual({
            kind: 'douyin-live',
            input: 'https://live.douyin.com/123456789',
            requestInput: 'https://live.douyin.com/123456789'
        });
    });

    it('抖音视频已下线', () => {
        for (const input of [
            'https://v.douyin.com/iYabc/',
            'https://www.douyin.com/video/7123456789',
            'https://www.douyin.com/note/7123456789',
            'https://www.iesdouyin.com/share/video/7123456789/'
        ]) {
            expect(detectLink(input)).toMatchObject({
                kind: 'unsupported',
                reason: 'douyin-video'
            });
        }
        // 抖音上别的页面（用户主页）只是认不出
        expect(detectLink('https://www.douyin.com/user/abc')).toMatchObject({
            kind: 'unsupported',
            reason: 'unknown'
        });
    });

    it('斗鱼 / 虎牙的直播解析已停止支持', () => {
        expect(detectLink('https://www.douyu.com/123456')).toMatchObject({
            kind: 'unsupported',
            reason: 'live-platform'
        });
        expect(detectLink('https://m.huya.com/abcdef')).toMatchObject({
            kind: 'unsupported',
            reason: 'live-platform'
        });
        // 伪主机名不算斗鱼
        expect(detectLink('https://douyu.com.evil.example/123')).toMatchObject({
            kind: 'unsupported',
            reason: 'unknown'
        });
    });
});

describe('detectLink 网易云', () => {
    it('认歌曲', () => {
        expect(detectLink('https://music.163.com/song?id=123456')).toEqual({
            kind: 'netease-song',
            input: 'https://music.163.com/song?id=123456',
            id: 123456
        });
        expect(
            detectLink('https://music.163.com/#/song?id=123456')
        ).toMatchObject({ kind: 'netease-song', id: 123456 });
        expect(
            detectLink(
                'https://y.music.163.com/m/song?id=123456&userid=1&app_version=8.9.70'
            )
        ).toMatchObject({ kind: 'netease-song', id: 123456 });
    });

    it('认歌单', () => {
        expect(
            detectLink('https://music.163.com/playlist?id=987654321')
        ).toEqual({
            kind: 'netease-playlist',
            input: 'https://music.163.com/playlist?id=987654321',
            id: 987654321
        });
        expect(
            detectLink(
                'https://y.music.163.com/m/playlist?id=987654321&userid=1'
            )
        ).toMatchObject({ kind: 'netease-playlist', id: 987654321 });
    });

    it('带分享口令的整段文字只认网易云地址上的 id', () => {
        expect(
            detectLink(
                '分享小明的单曲《歌名》https://y.music.163.com/m/song?id=123456&userid=1，https://example.com/?id=999'
            )
        ).toMatchObject({ kind: 'netease-song', id: 123456 });
    });

    it('短链单独一类：软件里拿不到跳转目标', () => {
        expect(detectLink('163cn.tv/Ab3dEf')).toEqual({
            kind: 'netease-shortlink',
            input: '163cn.tv/Ab3dEf',
            url: 'https://163cn.tv/Ab3dEf'
        });
        expect(detectLink('https://163cn.tv/Ab3dEf，')).toMatchObject({
            kind: 'netease-shortlink',
            url: 'https://163cn.tv/Ab3dEf'
        });
    });

    it('id 必须是十进制正整数且在安全整数范围内', () => {
        expect(
            detectLink('https://music.163.com/song?id=9007199254740991')
        ).toMatchObject({ kind: 'netease-song', id: 9007199254740991 });
        for (const query of [
            'id=123abc',
            'id=9007199254740993',
            'id=0',
            'id=-1',
            'id=1.5',
            'id=',
            'userid=1'
        ]) {
            expect(
                detectLink(`https://music.163.com/song?${query}`)
            ).toMatchObject({ kind: 'unsupported', reason: 'unknown' });
        }
    });

    it('网易云上别的页面（专辑等）按认不出处理', () => {
        expect(detectLink('https://music.163.com/album?id=123')).toMatchObject({
            kind: 'unsupported',
            reason: 'unknown'
        });
    });
});

describe('detectLink 候选地址的判定', () => {
    it('伪主机名不算网易云', () => {
        for (const input of [
            'https://music.163.com.evil.example/song?id=123',
            'https://evil.example/music.163.com/song?id=123',
            'https://music.163.com@evil.example/song?id=123',
            'https://notmusic.163.com/song?id=123'
        ]) {
            expect(detectLink(input)).toMatchObject({
                kind: 'unsupported',
                reason: 'unknown'
            });
        }
    });

    it('多个候选地址按出现顺序取第一个', () => {
        expect(
            detectLink(
                'https://live.bilibili.com/123 https://www.bilibili.com/video/BV1GJ411x7h7'
            )
        ).toMatchObject({ kind: 'bili-live', roomId: '123' });
        expect(
            detectLink(
                'https://www.bilibili.com/video/BV1GJ411x7h7 https://live.bilibili.com/123'
            )
        ).toMatchObject({ kind: 'bili-video', bvid: 'BV1GJ411x7h7' });
        // 前面是认不出的地址时看后面那个
        expect(
            detectLink(
                'https://example.com/track https://music.163.com/song?id=123456'
            )
        ).toMatchObject({ kind: 'netease-song', id: 123456 });
    });

    it('带分享口令的整段文字', () => {
        expect(
            detectLink(
                '【标题】 https://www.bilibili.com/video/BV1GJ411x7h7/?share_source=copy_web'
            )
        ).toMatchObject({ kind: 'bili-video', bvid: 'BV1GJ411x7h7' });
        expect(
            detectLink('【标题】https://www.bilibili.com/video/BV1GJ411x7h7')
        ).toMatchObject({ kind: 'bili-video', bvid: 'BV1GJ411x7h7' });
    });

    it('主机名大小写不敏感', () => {
        expect(detectLink('HTTPS://MUSIC.163.COM/song?id=123')).toMatchObject({
            kind: 'netease-song',
            id: 123
        });
        expect(detectLink('https://LIVE.Bilibili.com/123')).toMatchObject({
            kind: 'bili-live',
            roomId: '123'
        });
        expect(detectLink('https://B23.TV/abcdefg')).toMatchObject({
            kind: 'bili-video',
            shortLink: true
        });
    });

    it('协议只放行 http / https', () => {
        expect(detectLink('ftp://music.163.com/song?id=1')).toMatchObject({
            kind: 'unsupported',
            reason: 'unknown'
        });
        expect(detectLink('javascript:alert(1)')).toMatchObject({
            kind: 'unsupported',
            reason: 'unknown'
        });
    });

    it('空输入与无关文本', () => {
        expect(detectLink('')).toMatchObject({
            kind: 'unsupported',
            reason: 'unknown'
        });
        expect(detectLink('随便一段话')).toMatchObject({
            kind: 'unsupported',
            reason: 'unknown'
        });
    });
});

describe('请求路径', () => {
    it('按网站口径拼路径并转义输入', () => {
        expect(buildBiliLiveInfoPath('123')).toBe(
            '/api/bili/live/info?room=123'
        );
        expect(buildDouyinRoomPath('https://live.douyin.com/1?a=b')).toBe(
            '/api/live/douyin/room?input=https%3A%2F%2Flive.douyin.com%2F1%3Fa%3Db'
        );
        expect(buildBiliLiveStablePath('123')).toBe('/api/bili/live?room=123');
        expect(buildDouyinLiveStablePath('https://live.douyin.com/1')).toBe(
            '/api/live/douyin/stable?input=https%3A%2F%2Flive.douyin.com%2F1'
        );
    });
});

describe('结果归一化', () => {
    it('B 站点播：取标题、UP 主、时长、分P与直链', () => {
        expect(
            toBiliVideoResult({
                success: true,
                data: {
                    bvid: 'BV1GJ411x7h7',
                    title: '标题',
                    cover: 'http://i0.hdslb.com/cover.jpg',
                    owner: 'UP主',
                    duration: 212,
                    pages: [
                        { page: 1, part: 'P1', cid: 11 },
                        { page: 2, part: 'P2', cid: 22 },
                        { page: 3, cid: 0 }
                    ],
                    currentCid: 22,
                    play: { url: 'https://cdn/video.mp4', size: 1 }
                }
            })
        ).toEqual({
            kind: 'bili-video',
            bvid: 'BV1GJ411x7h7',
            cid: 22,
            title: '标题',
            cover: 'http://i0.hdslb.com/cover.jpg',
            owner: 'UP主',
            duration: 212,
            pages: [
                { page: 1, part: 'P1', cid: 11 },
                { page: 2, part: 'P2', cid: 22 }
            ],
            playUrl: 'https://cdn/video.mp4'
        });
    });

    it('B 站点播：缺 bvid 或直链时整条丢掉', () => {
        expect(toBiliVideoResult({ success: true, data: {} })).toBeNull();
        expect(
            toBiliVideoResult({
                success: true,
                data: { bvid: 'BV1', play: { url: '' } }
            })
        ).toBeNull();
        expect(toBiliVideoResult({ success: false, message: 'x' })).toBeNull();
        expect(toBiliVideoResult(null)).toBeNull();
    });

    it('B 站直播：开播状态与取流失败原因都带着', () => {
        expect(
            toBiliLiveResult({
                success: true,
                data: {
                    roomId: 123,
                    title: '直播间',
                    owner: '主播',
                    areaName: '虚拟主播',
                    liveStatus: 1,
                    live: true,
                    streamError: null,
                    stableUrl: '/api/bili/live?room=123'
                }
            })
        ).toEqual({
            kind: 'bili-live',
            roomId: '123',
            title: '直播间',
            owner: '主播',
            areaName: '虚拟主播',
            liveStatus: 1,
            live: true,
            streamError: null,
            stablePath: '/api/bili/live?room=123'
        });
        expect(
            toBiliLiveResult({
                success: true,
                data: {
                    roomId: '456',
                    title: '',
                    owner: '',
                    liveStatus: 0,
                    live: false,
                    streamError: '付费房'
                }
            })
        ).toMatchObject({
            roomId: '456',
            liveStatus: 0,
            live: false,
            areaName: null,
            streamError: '付费房'
        });
        expect(
            toBiliLiveResult({ success: true, data: { title: 'x' } })
        ).toBeNull();
    });

    it('抖音直播：稳定链接按发给接口的输入拼', () => {
        expect(
            toDouyinLiveResult(
                {
                    success: true,
                    data: {
                        platform: 'douyin',
                        roomId: '123456',
                        title: '标题',
                        owner: '主播',
                        cover: 'https://cdn/cover.jpg',
                        live: true,
                        status: '直播中',
                        streamUrl: 'https://cdn/x.m3u8'
                    }
                },
                'https://live.douyin.com/123456'
            )
        ).toEqual({
            kind: 'douyin-live',
            roomId: '123456',
            title: '标题',
            owner: '主播',
            cover: 'https://cdn/cover.jpg',
            live: true,
            stablePath:
                '/api/live/douyin/stable?input=https%3A%2F%2Flive.douyin.com%2F123456'
        });
        expect(toDouyinLiveResult({ success: true, data: {} }, 'x')).toBeNull();
    });
});

describe('解析历史行', () => {
    const video: BiliVideoResult = {
        kind: 'bili-video',
        bvid: 'BV1GJ411x7h7',
        cid: 22,
        title: '标题',
        cover: 'https://cdn/cover.jpg',
        owner: 'UP主',
        duration: 212,
        pages: [
            { page: 1, part: 'P1', cid: 11 },
            { page: 2, part: 'P2', cid: 22 }
        ],
        playUrl: 'https://cdn/video.mp4'
    };
    const biliLive: BiliLiveResult = {
        kind: 'bili-live',
        roomId: '123',
        title: '直播间',
        owner: '主播',
        areaName: null,
        liveStatus: 1,
        live: true,
        streamError: null,
        stablePath: '/api/bili/live?room=123'
    };
    const douyinLive: DouyinLiveResult = {
        kind: 'douyin-live',
        roomId: '123456',
        title: '抖音直播间',
        owner: '抖音主播',
        cover: 'https://cdn/cover.jpg',
        live: true,
        stablePath:
            '/api/live/douyin/stable?input=https%3A%2F%2Flive.douyin.com%2F123456'
    };

    it('B 站视频：带直链与当前分P', () => {
        expect(buildParseHistoryRow(video, 'BV1GJ411x7h7')).toEqual({
            kind: 'video',
            platform: 'bili',
            itemKey: 'BV1GJ411x7h7',
            input: 'BV1GJ411x7h7',
            title: '标题',
            owner: 'UP主',
            coverUrl: 'https://cdn/cover.jpg',
            extra: JSON.stringify({
                playUrl: 'https://cdn/video.mp4',
                page: 2
            })
        });
    });

    it('B 站直播与抖音直播：带稳定链接', () => {
        expect(
            buildParseHistoryRow(biliLive, 'https://live.bilibili.com/123')
        ).toEqual({
            kind: 'live',
            platform: 'bili',
            itemKey: '123',
            input: 'https://live.bilibili.com/123',
            title: '直播间',
            owner: '主播',
            coverUrl: '',
            extra: JSON.stringify({ stableUrl: '/api/bili/live?room=123' })
        });
        expect(
            buildParseHistoryRow(douyinLive, 'https://live.douyin.com/123456')
        ).toEqual({
            kind: 'live',
            platform: 'douyin',
            itemKey: '123456',
            input: 'https://live.douyin.com/123456',
            title: '抖音直播间',
            owner: '抖音主播',
            coverUrl: 'https://cdn/cover.jpg',
            extra: JSON.stringify({
                stableUrl:
                    '/api/live/douyin/stable?input=https%3A%2F%2Flive.douyin.com%2F123456'
            })
        });
    });

    it('网易云不写解析历史', () => {
        expect(
            buildParseHistoryRow(
                {
                    kind: 'netease-song',
                    id: 1,
                    track: {
                        id: 1,
                        name: '歌',
                        alias: [],
                        artists: [],
                        album: { id: 0, name: '' },
                        cover: '',
                        durationMs: 0,
                        fee: 0,
                        mvId: 0,
                        pop: 0
                    }
                },
                'https://music.163.com/song?id=1'
            )
        ).toBeNull();
    });
});

describe('formatDuration', () => {
    it('秒 → m:ss / h:mm:ss', () => {
        expect(formatDuration(0)).toBe('0:00');
        expect(formatDuration(65)).toBe('1:05');
        expect(formatDuration(3661)).toBe('1:01:01');
        expect(formatDuration(null)).toBe('—');
        expect(formatDuration(-1)).toBe('—');
    });
});
