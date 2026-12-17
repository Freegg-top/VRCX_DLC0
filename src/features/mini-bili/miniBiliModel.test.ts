import { describe, expect, it } from 'vitest';

import {
    BILI_WHISPER_URL,
    buildBiliLiveRoomUrl,
    buildBiliLiveStablePath,
    buildBiliSpaceUrl,
    buildDownloadQualities,
    childLiveAreas,
    dynamicKind,
    filterDynamics,
    formatCount,
    formatDateTime,
    formatDuration,
    formatPubDate,
    isBiliMessageCategory,
    isMiniBiliDynamicFilter,
    isMiniBiliLiveSort,
    isMiniBiliSearchOrder,
    isMiniBiliSection,
    isMiniBiliTab,
    mergeCards,
    mergeSessionProfile,
    nextHistoryViewAt,
    nextSearchPage,
    normalizeImageUrl,
    parentLiveAreas,
    parseDurationSeconds,
    progressRatio,
    qualityNeedsLogin,
    readBiliError,
    sectionNeedsLogin,
    splitTitleHighlight,
    stripTitleTags,
    tabNeedsLogin,
    toFavoriteCards,
    toHistoryCards,
    toRankingCards,
    toRecommendCards,
    toSearchCards,
    toUploaderCards
} from './miniBiliModel';
import type {
    BiliDynamicItem,
    BiliFavoriteMedia,
    BiliHistoryEntry,
    BiliLiveArea,
    BiliRankingItem,
    BiliRecommendItem,
    BiliSearchItem,
    BiliUploaderVideo
} from './miniBiliRepository';

const recommendItem: BiliRecommendItem = {
    id: 1,
    bvid: 'BV1xx411c7mD',
    cid: 1234,
    title: '推荐视频',
    pic: '//i0.hdslb.com/bfs/archive/cover.jpg',
    duration: 125,
    ownerName: 'UP主甲',
    ownerMid: 100,
    view: 12345,
    like: 678,
    danmaku: 12,
    reason: '已关注'
};

const searchItem: BiliSearchItem = {
    id: 2,
    aid: 3,
    bvid: 'BV1search',
    title: '<em class="keyword">原神</em>攻略 &amp; 技巧',
    author: 'UP主乙',
    mid: 200,
    pic: 'http://i1.hdslb.com/bfs/archive/search.jpg',
    duration: 754,
    pubdate: 1_700_000_000,
    arcurl: 'https://www.bilibili.com/video/BV1search',
    view: 20000,
    like: 100,
    danmaku: 5
};

const historyEntry: BiliHistoryEntry = {
    bvid: 'BV1history',
    oid: 9,
    page: 1,
    business: 'archive',
    title: '历史视频',
    authorName: 'UP主丙',
    cover: 'https://i0.hdslb.com/bfs/archive/history.jpg',
    viewAt: 1_700_000_100,
    badgeText: '已看完',
    duration: 200,
    progress: 100,
    kid: 5
};

const favoriteMedia: BiliFavoriteMedia = {
    id: 11,
    bvid: 'BV1fav',
    title: '收藏视频',
    cover: '//i0.hdslb.com/bfs/archive/fav.jpg',
    duration: 65,
    upperName: 'UP主丁',
    upperMid: 300,
    playCount: 999,
    collectCount: 88,
    favTime: 1_700_000_200,
    attr: 0
};

const rankingItem: BiliRankingItem = {
    aid: 21,
    bvid: 'BV1rank',
    cid: 4321,
    title: '排行视频',
    pic: 'https://i0.hdslb.com/bfs/archive/rank.jpg',
    duration: 3725,
    ownerName: 'UP主戊',
    ownerMid: 400,
    view: 1_000_000,
    like: 50_000,
    reason: null
};

describe('标题清洗', () => {
    it('去掉高亮标签并解码实体', () => {
        expect(
            stripTitleTags('<em class="keyword">原神</em>攻略 &amp; 技巧')
        ).toBe('原神攻略 & 技巧');
        expect(stripTitleTags('普通标题')).toBe('普通标题');
        expect(stripTitleTags(null)).toBe('');
    });

    it('按高亮标签切成普通 / 命中片段', () => {
        expect(
            splitTitleHighlight('前<em class="keyword">命中</em>后')
        ).toEqual([
            { text: '前', highlight: false },
            { text: '命中', highlight: true },
            { text: '后', highlight: false }
        ]);
        expect(splitTitleHighlight('没有高亮')).toEqual([
            { text: '没有高亮', highlight: false }
        ]);
        expect(splitTitleHighlight('')).toEqual([]);
    });
});

describe('时长与数字', () => {
    it('解析秒数与 mm:ss 文本', () => {
        expect(parseDurationSeconds(90)).toBe(90);
        expect(parseDurationSeconds('12:34')).toBe(754);
        expect(parseDurationSeconds('1:02:03')).toBe(3723);
        expect(parseDurationSeconds('abc')).toBeNull();
        expect(parseDurationSeconds(null)).toBeNull();
        expect(parseDurationSeconds(-1)).toBeNull();
    });

    it('格式化时长', () => {
        expect(formatDuration(0)).toBe('0:00');
        expect(formatDuration(65)).toBe('1:05');
        expect(formatDuration(3725)).toBe('1:02:05');
        expect(formatDuration(null)).toBe('');
    });

    it('中文按万 / 亿缩写，其它语言按 K / M', () => {
        expect(formatCount(999, 'zh-CN')).toBe('999');
        expect(formatCount(12_345, 'zh-CN')).toBe('1.2万');
        expect(formatCount(10_000, 'zh-CN')).toBe('1万');
        expect(formatCount(123_456_789, 'zh-CN')).toBe('1.2亿');
        expect(formatCount(1500, 'en')).toBe('1.5K');
        expect(formatCount(1_234_567, 'en')).toBe('1.2M');
        expect(formatCount(null, 'zh-CN')).toBe('');
    });

    it('格式化发布日期', () => {
        expect(formatPubDate(0)).toBe('');
        expect(formatPubDate(null)).toBe('');
        expect(formatPubDate(1_700_000_000, 'zh-CN')).toContain('2023');
    });

    it('把封面地址补成 https', () => {
        expect(normalizeImageUrl('//i0.hdslb.com/a.jpg')).toBe(
            'https://i0.hdslb.com/a.jpg'
        );
        expect(normalizeImageUrl('http://i0.hdslb.com/a.jpg')).toBe(
            'https://i0.hdslb.com/a.jpg'
        );
        expect(normalizeImageUrl('https://i0.hdslb.com/a.jpg')).toBe(
            'https://i0.hdslb.com/a.jpg'
        );
        expect(normalizeImageUrl('  ')).toBeNull();
    });

    it('计算观看进度', () => {
        expect(progressRatio(50, 200)).toBe(0.25);
        expect(progressRatio(400, 200)).toBe(1);
        expect(progressRatio(0, 200)).toBeNull();
        expect(progressRatio(50, null)).toBeNull();
    });
});

describe('错误', () => {
    it('拆出错误类型与 B 站自己的说明', () => {
        expect(
            readBiliError(new Error('bili:not_logged_in: 登录态失效'))
        ).toEqual({ kind: 'not_logged_in', message: '登录态失效' });
        expect(readBiliError(new Error('bili:risk_control: 风控拦截'))).toEqual(
            {
                kind: 'risk_control',
                message: '风控拦截'
            }
        );
        expect(readBiliError('bili:blocked')).toEqual({
            kind: 'blocked',
            message: null
        });
        expect(readBiliError(new Error('普通错误'))).toEqual({
            kind: 'unknown',
            message: '普通错误'
        });
        expect(readBiliError(null)).toEqual({ kind: 'unknown', message: null });
    });
});

describe('页签与排序', () => {
    it('识别页签与排序值', () => {
        expect(isMiniBiliTab('history')).toBe(true);
        expect(isMiniBiliTab('unknown')).toBe(false);
        expect(isMiniBiliSearchOrder('stow')).toBe(true);
        expect(isMiniBiliSearchOrder('scores')).toBe(false);
        expect(isMiniBiliLiveSort('live_time')).toBe(true);
        expect(isMiniBiliLiveSort('hot')).toBe(false);
    });

    it('历史记录与收藏夹需要登录', () => {
        expect(tabNeedsLogin('history')).toBe(true);
        expect(tabNeedsLogin('favorites')).toBe(true);
        expect(tabNeedsLogin('recommend')).toBe(false);
        expect(tabNeedsLogin('ranking')).toBe(false);
        expect(tabNeedsLogin('search')).toBe(false);
    });

    it('分区里只有动态与消息需要登录', () => {
        expect(isMiniBiliSection('live')).toBe(true);
        expect(isMiniBiliSection('unknown')).toBe(false);
        expect(sectionNeedsLogin('dynamic')).toBe(true);
        expect(sectionNeedsLogin('message')).toBe(true);
        expect(sectionNeedsLogin('video')).toBe(false);
        expect(sectionNeedsLogin('live')).toBe(false);
    });
});

describe('直播分区与地址', () => {
    const areas: BiliLiveArea[] = [
        { id: 1, name: '虚拟主播', parentId: null },
        { id: 11, name: '虚拟Singer', parentId: 1 },
        { id: 12, name: '虚拟Gamer', parentId: 1 },
        { id: 2, name: '网游', parentId: null }
    ];

    it('父分区与子分区分开取', () => {
        expect(parentLiveAreas(areas).map((area) => area.id)).toEqual([1, 2]);
        expect(childLiveAreas(areas, 1).map((area) => area.id)).toEqual([
            11, 12
        ]);
        expect(childLiveAreas(areas, 2)).toEqual([]);
    });

    it('稳定地址与网页地址按房间号拼', () => {
        expect(buildBiliLiveStablePath(7734200)).toBe(
            '/api/bili/live?room=7734200'
        );
        expect(buildBiliLiveRoomUrl(7734200)).toBe(
            'https://live.bilibili.com/7734200'
        );
        expect(buildBiliSpaceUrl(2)).toBe('https://space.bilibili.com/2');
    });
});

describe('下载清晰度', () => {
    const base = {
        acceptQuality: [120, 80, 64, 32],
        acceptDescription: ['4K 超清', '1080P 高清', '720P 高清', '480P 清晰'],
        dashQualityIds: [80, 64],
        progressiveQuality: 64
    };

    it('未登录时 720P 以上置灰并写明原因', () => {
        const items = buildDownloadQualities({ ...base, loggedIn: false });
        expect(items.map((item) => item.id)).toEqual([120, 80, 64, 32]);
        expect(items[0]).toMatchObject({
            disabled: true,
            reasonKey: 'view.mini_bili.quality_login_required'
        });
        expect(items[1]).toMatchObject({
            hasDash: true,
            disabled: true,
            reasonKey: 'view.mini_bili.quality_login_required'
        });
        // 720P 有分流：未登录也能下
        expect(items[2]).toMatchObject({
            label: '720P 高清',
            hasDash: true,
            disabled: false,
            reasonKey: null
        });
        // 既没分流也不是直链档
        expect(items[3]).toMatchObject({
            disabled: true,
            reasonKey: 'view.mini_bili.quality_unavailable'
        });
    });

    it('已登录时 720P 以上可选', () => {
        const items = buildDownloadQualities({ ...base, loggedIn: true });
        expect(items[1]).toMatchObject({ disabled: false, hasDash: true });
        expect(items[0]).toMatchObject({
            disabled: true,
            reasonKey: 'view.mini_bili.quality_unavailable'
        });
    });

    it('没有分流但等于直链档位时标记为进度式下载', () => {
        const items = buildDownloadQualities({
            acceptQuality: [64],
            acceptDescription: ['720P 高清'],
            dashQualityIds: [],
            progressiveQuality: 64,
            loggedIn: false
        });
        expect(items[0]).toMatchObject({
            hasDash: false,
            progressive: true,
            disabled: false
        });
    });

    it('720P60 算 720P 一档，不要求登录', () => {
        expect(qualityNeedsLogin(64)).toBe(false);
        expect(qualityNeedsLogin(74)).toBe(false);
        expect(qualityNeedsLogin(80)).toBe(true);
        expect(qualityNeedsLogin(120)).toBe(true);
    });

    it('名称缺失时退回档位号，重复的档位只留一条', () => {
        const items = buildDownloadQualities({
            acceptQuality: [64, 64],
            acceptDescription: ['', ''],
            dashQualityIds: [64],
            progressiveQuality: null,
            loggedIn: false
        });
        expect(items).toHaveLength(1);
        expect(items[0].label).toBe('64');
    });
});

describe('UP 主投稿归一化', () => {
    const video: BiliUploaderVideo = {
        bvid: 'BV1up',
        title: '投稿标题',
        cover: '//i0.hdslb.com/up.jpg',
        duration: 60,
        play: 1234,
        danmaku: 12,
        pubdate: 1_700_000_000,
        description: '简介'
    };

    it('没有 cid，封面补成 https', () => {
        const [card] = toUploaderCards([video]);
        expect(card).toMatchObject({
            bvid: 'BV1up',
            cid: null,
            title: '投稿标题',
            cover: 'https://i0.hdslb.com/up.jpg',
            duration: 60,
            views: 1234,
            likes: null
        });
    });

    it('丢掉没有 bvid 的条目', () => {
        expect(toUploaderCards([{ ...video, bvid: '' }])).toEqual([]);
    });
});

describe('卡片归一化', () => {
    it('推荐条目带 cid、推荐理由与 https 封面', () => {
        const [card] = toRecommendCards([recommendItem]);
        expect(card).toMatchObject({
            bvid: 'BV1xx411c7mD',
            cid: 1234,
            title: '推荐视频',
            cover: 'https://i0.hdslb.com/bfs/archive/cover.jpg',
            duration: 125,
            author: 'UP主甲',
            views: 12_345,
            likes: 678,
            reason: '已关注',
            progress: null
        });
    });

    it('搜索条目去掉标签、保留高亮片段、没有 cid', () => {
        const [card] = toSearchCards([searchItem]);
        expect(card.title).toBe('原神攻略 & 技巧');
        expect(card.titleSegments).toEqual([
            { text: '原神', highlight: true },
            { text: '攻略 & 技巧', highlight: false }
        ]);
        expect(card.cid).toBeNull();
        expect(card.cover).toBe('https://i1.hdslb.com/bfs/archive/search.jpg');
        expect(card.duration).toBe(754);
    });

    it('历史条目带徽标与观看进度', () => {
        const [card] = toHistoryCards([historyEntry]);
        expect(card).toMatchObject({
            bvid: 'BV1history',
            cid: null,
            author: 'UP主丙',
            badge: '已看完',
            progress: 100,
            duration: 200
        });
    });

    it('收藏条目取 UP 主与播放 / 收藏数', () => {
        const [card] = toFavoriteCards([favoriteMedia]);
        expect(card).toMatchObject({
            bvid: 'BV1fav',
            author: 'UP主丁',
            views: 999,
            likes: 88,
            cover: 'https://i0.hdslb.com/bfs/archive/fav.jpg'
        });
    });

    it('排行条目带 cid 与时长', () => {
        const [card] = toRankingCards([rankingItem]);
        expect(card).toMatchObject({
            bvid: 'BV1rank',
            cid: 4321,
            duration: 3725,
            author: 'UP主戊'
        });
    });

    it('丢掉没有 bvid 的条目', () => {
        expect(toRecommendCards([{ ...recommendItem, bvid: '' }])).toEqual([]);
    });

    it('加载更多时按 bvid 去重', () => {
        const first = toRecommendCards([recommendItem]);
        const second = toRecommendCards([
            recommendItem,
            { ...recommendItem, id: 2, bvid: 'BV1second', title: '第二条' }
        ]);
        expect(mergeCards(first, second).map((card) => card.bvid)).toEqual([
            'BV1xx411c7mD',
            'BV1second'
        ]);
    });
});

describe('分页', () => {
    it('历史记录按游标翻页，游标为 0 或列表为空时停下', () => {
        const page = {
            cursor: { viewAt: 100, business: 'archive', max: 1, ps: 20 },
            list: [historyEntry]
        };
        expect(nextHistoryViewAt(page)).toBe(100);
        expect(
            nextHistoryViewAt({
                ...page,
                cursor: { ...page.cursor, viewAt: 0 }
            })
        ).toBeNull();
        expect(
            nextHistoryViewAt({ ...page, cursor: { ...page.cursor, max: 0 } })
        ).toBeNull();
        expect(nextHistoryViewAt({ ...page, list: [] })).toBeNull();
    });

    it('搜索按页码翻页', () => {
        const page = {
            result: [searchItem],
            numResults: 30,
            numPages: 3,
            page: 1
        };
        expect(nextSearchPage(page)).toBe(2);
        expect(nextSearchPage({ ...page, page: 3 })).toBeNull();
        expect(nextSearchPage({ ...page, numPages: 0 })).toBeNull();
    });
});

describe('会话', () => {
    it('用 nav 的资料补全本地会话', () => {
        const merged = mergeSessionProfile(
            {
                loggedIn: true,
                uid: 1,
                uname: '旧昵称',
                face: null,
                vip: false,
                level: null
            },
            {
                uname: '新昵称',
                mid: 2,
                face: 'https://i0.hdslb.com/bfs/face/a.jpg',
                level: 6,
                vip: true,
                money: 100
            }
        );
        expect(merged).toEqual({
            loggedIn: true,
            uid: 2,
            uname: '新昵称',
            face: 'https://i0.hdslb.com/bfs/face/a.jpg',
            vip: true,
            level: 6
        });
    });
});

describe('时间格式化', () => {
    it('评论时间带时分，缺时间戳时给空串', () => {
        const text = formatDateTime(1_700_000_000, 'zh-CN');
        expect(text).toMatch(/\d{4}/);
        expect(text).toMatch(/\d{2}:\d{2}/);
        expect(formatDateTime(null)).toBe('');
        expect(formatDateTime(0)).toBe('');
    });
});

describe('动态筛选', () => {
    const video: BiliDynamicItem = {
        id: 'dyn-video',
        type: 'video',
        text: '视频',
        timestamp: 1,
        author: { mid: 1, name: 'UP', avatar: null },
        video: { bvid: 'BV1', title: '标题', cover: null, duration: 1 },
        images: [],
        stats: null
    };
    const image: BiliDynamicItem = {
        id: 'dyn-image',
        type: 'image',
        text: '图文',
        timestamp: 2,
        author: { mid: 1, name: 'UP', avatar: null },
        video: null,
        images: ['https://i0.hdslb.com/a.jpg'],
        stats: { like: 1, comment: 0, forward: 0 }
    };
    const text: BiliDynamicItem = {
        id: 'dyn-text',
        type: 'text',
        text: '纯文本',
        timestamp: 3,
        author: { mid: 1, name: 'UP', avatar: null },
        video: null,
        images: [],
        stats: null
    };
    const items = [video, image, text];

    it('按内容归类：有视频 / 有图 / 剩下的是纯文本', () => {
        expect(dynamicKind(video)).toBe('video');
        expect(dynamicKind(image)).toBe('image');
        expect(dynamicKind(text)).toBe('text');
        // 接口给的 type 与内容对不上时以内容为准
        expect(dynamicKind({ type: 'other', video: null, images: ['x'] })).toBe(
            'image'
        );
        expect(
            dynamicKind({
                type: 'video',
                video: { bvid: '', title: '', cover: null, duration: null },
                images: []
            })
        ).toBe('video');
    });

    it('筛选：全部原样返回，其余按归类挑', () => {
        expect(filterDynamics(items, 'all')).toEqual(items);
        expect(filterDynamics(items, 'video')).toEqual([video]);
        expect(filterDynamics(items, 'image')).toEqual([image]);
        expect(filterDynamics(items, 'text')).toEqual([text]);
        // 不改动传入的数组
        expect(filterDynamics(items, 'all')).not.toBe(items);
    });

    it('筛选键的守卫', () => {
        expect(isMiniBiliDynamicFilter('all')).toBe(true);
        expect(isMiniBiliDynamicFilter('image')).toBe(true);
        expect(isMiniBiliDynamicFilter('audio')).toBe(false);
        expect(isMiniBiliDynamicFilter(null)).toBe(false);
    });
});

describe('消息中心', () => {
    it('分类守卫与私信地址', () => {
        expect(isBiliMessageCategory('reply')).toBe(true);
        expect(isBiliMessageCategory('system')).toBe(true);
        expect(isBiliMessageCategory('message')).toBe(false);
        expect(isBiliMessageCategory(undefined)).toBe(false);
        expect(BILI_WHISPER_URL).toBe('https://message.bilibili.com/#/whisper');
    });
});
