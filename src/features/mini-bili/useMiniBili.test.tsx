// @vitest-environment jsdom

import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    biliSessionGet: vi.fn(),
    biliLogout: vi.fn(),
    biliQrNew: vi.fn(),
    biliQrPoll: vi.fn(),
    biliNav: vi.fn(),
    biliVideoDetail: vi.fn(),
    biliPlayUrls: vi.fn(),
    biliHistory: vi.fn(),
    biliFavoriteFolders: vi.fn(),
    biliFavoriteResources: vi.fn(),
    biliSearch: vi.fn(),
    biliRecommend: vi.fn(),
    biliRanking: vi.fn(),
    biliComments: vi.fn(),
    biliUploaderVideos: vi.fn(),
    biliLiveAreas: vi.fn(),
    biliLiveRooms: vi.fn(),
    biliLiveSearch: vi.fn(),
    biliDynamics: vi.fn(),
    biliMessageSummary: vi.fn(),
    biliMessages: vi.fn(),
    copyTextToClipboard: vi.fn()
}));

vi.mock('./miniBiliRepository', () => ({
    biliSessionGet: mocks.biliSessionGet,
    biliLogout: mocks.biliLogout,
    biliQrNew: mocks.biliQrNew,
    biliQrPoll: mocks.biliQrPoll,
    biliNav: mocks.biliNav,
    biliVideoDetail: mocks.biliVideoDetail,
    biliPlayUrls: mocks.biliPlayUrls,
    biliHistory: mocks.biliHistory,
    biliFavoriteFolders: mocks.biliFavoriteFolders,
    biliFavoriteResources: mocks.biliFavoriteResources,
    biliSearch: mocks.biliSearch,
    biliRecommend: mocks.biliRecommend,
    biliRanking: mocks.biliRanking,
    biliComments: mocks.biliComments,
    biliUploaderVideos: mocks.biliUploaderVideos,
    biliLiveAreas: mocks.biliLiveAreas,
    biliLiveRooms: mocks.biliLiveRooms,
    biliLiveSearch: mocks.biliLiveSearch,
    biliDynamics: mocks.biliDynamics,
    biliMessageSummary: mocks.biliMessageSummary,
    biliMessages: mocks.biliMessages
}));

vi.mock('@/services/clipboardService', () => ({
    copyTextToClipboard: mocks.copyTextToClipboard
}));

import { useMiniBili } from './useMiniBili';

const loggedOut = {
    loggedIn: false,
    uid: null,
    uname: null,
    face: null,
    vip: false,
    level: null
};

const loggedIn = {
    loggedIn: true,
    uid: 100,
    uname: '小明',
    face: null,
    vip: false,
    level: null
};

function recommendItem(bvid: string, title: string) {
    return {
        id: 1,
        bvid,
        cid: 11,
        title,
        pic: `https://i0.hdslb.com/${bvid}.jpg`,
        duration: 120,
        ownerName: 'UP主',
        ownerMid: 2,
        view: 100,
        like: 10,
        danmaku: 1,
        reason: null
    };
}

function historyEntry(bvid: string, viewAt: number) {
    return {
        bvid,
        oid: 1,
        page: 1,
        business: 'archive',
        title: `历史 ${bvid}`,
        authorName: 'UP主',
        cover: null,
        viewAt,
        badgeText: null,
        duration: 100,
        progress: 50,
        kid: 1
    };
}

function room(roomId: number, title: string) {
    return {
        roomId,
        title,
        uname: '主播',
        cover: `https://i0.hdslb.com/${roomId}.jpg`,
        online: 1234,
        areaName: '虚拟主播',
        liveStatus: 1
    };
}

function authError() {
    return new Error('bili:not_logged_in: 登录态失效');
}

describe('useMiniBili', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.biliSessionGet.mockResolvedValue(loggedOut);
        mocks.biliLogout.mockResolvedValue(undefined);
        mocks.biliQrNew.mockResolvedValue({
            qrcodeKey: 'qr-key',
            qrImageDataUrl: 'data:image/png;base64,AAA',
            loginUrl: 'https://passport.bilibili.com/qr'
        });
        mocks.biliQrPoll.mockResolvedValue({
            status: 'waiting',
            code: 86101,
            session: null
        });
        mocks.biliNav.mockResolvedValue({
            uname: '小明',
            mid: 100,
            face: 'https://i0.hdslb.com/face.jpg',
            level: 6,
            vip: true,
            money: 10
        });
        mocks.biliRecommend.mockResolvedValue([
            recommendItem('BV1one', '第一条')
        ]);
        mocks.biliRanking.mockResolvedValue([]);
        mocks.biliSearch.mockResolvedValue({
            result: [],
            numResults: 0,
            numPages: 0,
            page: 1
        });
        mocks.biliHistory.mockResolvedValue({
            cursor: { viewAt: 0, business: 'archive', max: 0, ps: 20 },
            list: []
        });
        mocks.biliFavoriteFolders.mockResolvedValue({ list: [], count: 0 });
        mocks.biliFavoriteResources.mockResolvedValue({
            medias: [],
            mediaCount: 0,
            hasMore: false
        });
        mocks.biliVideoDetail.mockResolvedValue({ cid: 99 });
        mocks.biliPlayUrls.mockResolvedValue({
            durl: [{ url: 'https://cdn/video.mp4', size: 1, length: 100 }],
            quality: 64,
            acceptQuality: [],
            acceptDescription: [],
            dashQualityIds: []
        });
        mocks.biliComments.mockResolvedValue({
            count: 0,
            hasMore: false,
            replies: []
        });
        mocks.biliUploaderVideos.mockResolvedValue({
            mid: 2,
            total: 0,
            hasMore: false,
            videos: []
        });
        mocks.biliLiveAreas.mockResolvedValue([
            { id: 1, name: '虚拟主播', parentId: null },
            { id: 11, name: '虚拟Singer', parentId: 1 }
        ]);
        mocks.biliLiveRooms.mockResolvedValue({ hasMore: false, rooms: [] });
        mocks.biliLiveSearch.mockResolvedValue({ hasMore: false, rooms: [] });
        mocks.biliDynamics.mockResolvedValue({
            hasMore: false,
            nextOffset: null,
            items: []
        });
        mocks.biliMessageSummary.mockResolvedValue({
            unread: { reply: 0, at: 0, like: 0, message: 0, system: 0 },
            total: 0,
            notifications: []
        });
        mocks.biliMessages.mockResolvedValue({ hasMore: false, items: [] });
        mocks.copyTextToClipboard.mockResolvedValue(true);
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('未登录时不自动弹登录框，点「登录账号」后才拉二维码并轮询', async () => {
        vi.useFakeTimers();
        mocks.biliQrPoll
            .mockResolvedValueOnce({
                status: 'waiting',
                code: 86101,
                session: null
            })
            .mockResolvedValueOnce({
                status: 'scanned',
                code: 86090,
                session: null
            })
            .mockResolvedValueOnce({
                status: 'confirmed',
                code: 0,
                session: {
                    loggedIn: true,
                    uid: 100,
                    uname: '小明',
                    face: null,
                    vip: false,
                    level: null
                }
            });

        const { result } = renderHook(() => useMiniBili());
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        // 未登录：只有一行提示，不申请二维码
        expect(result.current.loginDialogOpen).toBe(false);
        expect(mocks.biliQrNew).not.toHaveBeenCalled();

        act(() => {
            result.current.showLogin();
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        expect(mocks.biliQrNew).toHaveBeenCalledTimes(1);
        expect(result.current.loginDialogOpen).toBe(true);
        expect(result.current.qr).toEqual({
            status: 'waiting',
            image: 'data:image/png;base64,AAA',
            error: null
        });

        await act(async () => {
            await vi.advanceTimersByTimeAsync(2000);
        });
        expect(mocks.biliQrPoll).toHaveBeenCalledWith({ qrcodeKey: 'qr-key' });
        expect(result.current.qr?.status).toBe('waiting');

        await act(async () => {
            await vi.advanceTimersByTimeAsync(2000);
        });
        expect(result.current.qr?.status).toBe('scanned');

        await act(async () => {
            await vi.advanceTimersByTimeAsync(2000);
        });
        expect(result.current.loggedIn).toBe(true);
        expect(result.current.session?.uname).toBe('小明');
        // 登录成功后弹窗自己关掉
        expect(result.current.loginDialogOpen).toBe(false);

        // 确认之后不再轮询
        const pollCalls = mocks.biliQrPoll.mock.calls.length;
        await act(async () => {
            await vi.advanceTimersByTimeAsync(6000);
        });
        expect(mocks.biliQrPoll).toHaveBeenCalledTimes(pollCalls);
    });

    it('二维码失效后停止轮询，点刷新才重新申请', async () => {
        vi.useFakeTimers();
        mocks.biliQrPoll.mockResolvedValue({
            status: 'expired',
            code: 86038,
            session: null
        });

        const { result } = renderHook(() => useMiniBili());
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });
        act(() => {
            result.current.showLogin();
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(2000);
        });

        expect(result.current.qr?.status).toBe('expired');
        await act(async () => {
            await vi.advanceTimersByTimeAsync(6000);
        });
        expect(mocks.biliQrPoll).toHaveBeenCalledTimes(1);
        expect(mocks.biliQrNew).toHaveBeenCalledTimes(1);

        act(() => {
            result.current.refreshQr();
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });
        expect(mocks.biliQrNew).toHaveBeenCalledTimes(2);
        expect(result.current.qr?.status).toBe('waiting');
    });

    it('已登录时用 nav 补全头像与等级', async () => {
        mocks.biliSessionGet.mockResolvedValue(loggedIn);

        const { result } = renderHook(() => useMiniBili());

        await waitFor(() => {
            expect(result.current.session?.face).toBe(
                'https://i0.hdslb.com/face.jpg'
            );
        });
        expect(result.current.session?.level).toBe(6);
        expect(result.current.session?.vip).toBe(true);
        expect(result.current.loginDialogOpen).toBe(false);
        expect(mocks.biliNav).toHaveBeenCalledTimes(1);
    });

    it('nav 报登录态失效时清掉本地会话，但不弹登录框', async () => {
        mocks.biliSessionGet.mockResolvedValue(loggedIn);
        mocks.biliNav.mockRejectedValue(authError());

        const { result } = renderHook(() => useMiniBili());

        // 会话一开始就是空的：等「清本地登录态」真的发生，再看其余状态。
        await waitFor(() => {
            expect(mocks.biliLogout).toHaveBeenCalled();
        });
        expect(result.current.loggedIn).toBe(false);
        expect(result.current.loginDialogOpen).toBe(false);
    });

    it('默认落在收藏页签而不是推荐', async () => {
        mocks.biliSessionGet.mockResolvedValue(loggedIn);
        const { result } = renderHook(() => useMiniBili());

        expect(result.current.tab).toBe('favorites');
        expect(result.current.section).toBe('video');
        await waitFor(() => {
            expect(result.current.favorites.foldersLoaded).toBe(true);
        });
        expect(mocks.biliFavoriteFolders).toHaveBeenCalledTimes(1);
        expect(mocks.biliRecommend).not.toHaveBeenCalled();
    });

    it('推荐页签首次进入自动加载，「加载更多」接在后面并去重', async () => {
        const { result } = renderHook(() => useMiniBili());
        act(() => {
            result.current.selectTab('recommend');
        });

        await waitFor(() => {
            expect(result.current.recommend.items).toHaveLength(1);
        });
        expect(mocks.biliRecommend).toHaveBeenCalledWith({ page: 1 });

        mocks.biliRecommend.mockResolvedValue([
            recommendItem('BV1one', '第一条'),
            recommendItem('BV1two', '第二条')
        ]);
        act(() => {
            result.current.loadMoreRecommend();
        });

        await waitFor(() => {
            expect(result.current.recommend.items).toHaveLength(2);
        });
        expect(mocks.biliRecommend).toHaveBeenLastCalledWith({ page: 2 });
        expect(result.current.recommend.items.map((card) => card.bvid)).toEqual(
            ['BV1one', 'BV1two']
        );
    });

    it('「刷新」推荐换下一个刷新批次', async () => {
        const { result } = renderHook(() => useMiniBili());
        act(() => {
            result.current.selectTab('recommend');
        });
        await waitFor(() => {
            expect(result.current.recommend.items).toHaveLength(1);
        });

        mocks.biliRecommend.mockResolvedValue([
            recommendItem('BV1fresh', '新的一批')
        ]);
        act(() => {
            result.current.refreshRecommend();
        });

        await waitFor(() => {
            expect(result.current.recommend.items[0].bvid).toBe('BV1fresh');
        });
        expect(mocks.biliRecommend).toHaveBeenLastCalledWith({ page: 2 });
    });

    it('历史记录按游标翻页，游标为 0 时没有下一页', async () => {
        mocks.biliSessionGet.mockResolvedValue(loggedIn);
        mocks.biliHistory.mockResolvedValue({
            cursor: { viewAt: 500, business: 'archive', max: 1, ps: 20 },
            list: [historyEntry('BV1h1', 500)]
        });

        const { result } = renderHook(() => useMiniBili());
        act(() => {
            result.current.selectTab('history');
        });

        await waitFor(() => {
            expect(result.current.history.items).toHaveLength(1);
        });
        expect(mocks.biliHistory).toHaveBeenCalledWith({
            viewAt: undefined,
            pageSize: 20
        });
        expect(result.current.history.hasMore).toBe(true);

        mocks.biliHistory.mockResolvedValue({
            cursor: { viewAt: 0, business: 'archive', max: 0, ps: 20 },
            list: [historyEntry('BV1h2', 400)]
        });
        act(() => {
            result.current.loadMoreHistory();
        });

        await waitFor(() => {
            expect(result.current.history.items).toHaveLength(2);
        });
        expect(mocks.biliHistory).toHaveBeenLastCalledWith({
            viewAt: 500,
            pageSize: 20
        });
        expect(result.current.history.hasMore).toBe(false);
    });

    it('搜索在切换排序后从第一页重新搜', async () => {
        mocks.biliSearch.mockResolvedValue({
            result: [
                {
                    id: 1,
                    aid: 2,
                    bvid: 'BV1search',
                    title: '<em class="keyword">原神</em>攻略',
                    author: 'UP主',
                    mid: 3,
                    pic: null,
                    duration: 60,
                    pubdate: 1,
                    arcurl: null,
                    view: 10,
                    like: 1,
                    danmaku: 0
                }
            ],
            numResults: 1,
            numPages: 1,
            page: 1
        });

        const { result } = renderHook(() => useMiniBili());
        act(() => {
            result.current.selectTab('search');
        });
        act(() => {
            result.current.setSearchDraft('原神');
        });
        act(() => {
            result.current.submitSearch();
        });

        await waitFor(() => {
            expect(result.current.search.items).toHaveLength(1);
        });
        expect(result.current.search.items[0].title).toBe('原神攻略');
        expect(mocks.biliSearch).toHaveBeenLastCalledWith({
            keyword: '原神',
            page: 1,
            order: 'totalrank'
        });

        act(() => {
            result.current.selectSearchOrder('pubdate');
        });

        await waitFor(() => {
            expect(mocks.biliSearch).toHaveBeenLastCalledWith({
                keyword: '原神',
                page: 1,
                order: 'pubdate'
            });
        });
    });

    it('收藏夹先列文件夹，点进去再按页加载视频', async () => {
        mocks.biliSessionGet.mockResolvedValue(loggedIn);
        mocks.biliFavoriteFolders.mockResolvedValue({
            list: [
                {
                    id: 7,
                    title: '我的收藏',
                    mediaCount: 2,
                    cover: null,
                    favState: 0
                }
            ],
            count: 1
        });
        mocks.biliFavoriteResources.mockResolvedValue({
            medias: [
                {
                    id: 1,
                    bvid: 'BV1fav',
                    title: '收藏视频',
                    cover: null,
                    duration: 30,
                    upperName: 'UP主',
                    upperMid: 5,
                    playCount: 10,
                    collectCount: 2,
                    favTime: 1,
                    attr: 0
                }
            ],
            mediaCount: 2,
            hasMore: true
        });

        const { result } = renderHook(() => useMiniBili());
        act(() => {
            result.current.selectTab('favorites');
        });

        await waitFor(() => {
            expect(result.current.favorites.folders).toHaveLength(1);
        });

        act(() => {
            result.current.openFolder(result.current.favorites.folders[0]);
        });

        await waitFor(() => {
            expect(result.current.favorites.list.items).toHaveLength(1);
        });
        expect(mocks.biliFavoriteResources).toHaveBeenLastCalledWith({
            folderId: 7,
            page: 1,
            pageSize: 20
        });
        expect(result.current.favorites.list.hasMore).toBe(true);

        act(() => {
            result.current.loadMoreFolder();
        });
        await waitFor(() => {
            expect(mocks.biliFavoriteResources).toHaveBeenLastCalledWith({
                folderId: 7,
                page: 2,
                pageSize: 20
            });
        });
    });

    it('直播分区首次进入拉分区与房间，换分区 / 排序重新拉，加载更多按页追加', async () => {
        mocks.biliLiveRooms
            .mockResolvedValueOnce({
                hasMore: true,
                rooms: [room(101, '房间一')]
            })
            .mockResolvedValueOnce({
                hasMore: true,
                rooms: [room(102, '房间二')]
            })
            .mockResolvedValueOnce({
                hasMore: false,
                rooms: [room(103, '房间三')]
            });

        const { result } = renderHook(() => useMiniBili());
        act(() => {
            result.current.selectSection('live');
        });

        await waitFor(() => {
            expect(result.current.rooms.items).toHaveLength(1);
        });
        expect(result.current.liveAreas).toHaveLength(2);
        expect(mocks.biliLiveRooms).toHaveBeenLastCalledWith({
            areaId: 0,
            page: 1,
            sort: 'online'
        });
        expect(result.current.rooms.hasMore).toBe(true);

        act(() => {
            result.current.loadMoreRooms();
        });
        await waitFor(() => {
            expect(result.current.rooms.items).toHaveLength(2);
        });
        expect(mocks.biliLiveRooms).toHaveBeenLastCalledWith({
            areaId: 0,
            page: 2,
            sort: 'online'
        });

        act(() => {
            result.current.selectLiveArea(1);
        });
        await waitFor(() => {
            expect(result.current.rooms.items).toHaveLength(1);
        });
        expect(result.current.rooms.items[0].roomId).toBe(103);
        expect(mocks.biliLiveRooms).toHaveBeenLastCalledWith({
            areaId: 1,
            page: 1,
            sort: 'online'
        });

        act(() => {
            result.current.selectLiveSort('live_time');
        });
        await waitFor(() => {
            expect(result.current.liveSort).toBe('live_time');
        });
        expect(mocks.biliLiveRooms).toHaveBeenLastCalledWith({
            areaId: 1,
            page: 1,
            sort: 'live_time'
        });
    });

    it('直播搜索：按关键词拉第一页，加载更多按页追加，换分区 / 排序会退出搜索', async () => {
        mocks.biliLiveSearch
            .mockResolvedValueOnce({
                hasMore: true,
                rooms: [room(201, '搜到的房间一')]
            })
            .mockResolvedValueOnce({
                hasMore: false,
                rooms: [room(202, '搜到的房间二')]
            });

        const { result } = renderHook(() => useMiniBili());
        act(() => {
            result.current.selectSection('live');
            result.current.setLiveSearchDraft('  虚拟主播  ');
        });
        await waitFor(() => {
            expect(result.current.rooms.items).toHaveLength(0);
        });

        act(() => {
            result.current.submitLiveSearch();
        });
        await waitFor(() => {
            expect(result.current.liveSearch.items).toHaveLength(1);
        });
        expect(mocks.biliLiveSearch).toHaveBeenLastCalledWith({
            keyword: '虚拟主播',
            page: 1
        });
        expect(result.current.liveSearch.keyword).toBe('虚拟主播');
        expect(result.current.liveSearch.hasMore).toBe(true);

        act(() => {
            result.current.loadMoreLiveSearch();
        });
        await waitFor(() => {
            expect(result.current.liveSearch.items).toHaveLength(2);
        });
        expect(mocks.biliLiveSearch).toHaveBeenLastCalledWith({
            keyword: '虚拟主播',
            page: 2
        });
        expect(result.current.liveSearch.items[1].roomId).toBe(202);

        // 换分区：退出搜索，回到分区列表。
        act(() => {
            result.current.selectLiveArea(1);
        });
        expect(result.current.liveSearch.keyword).toBe('');
        expect(result.current.liveSearch.items).toHaveLength(0);
        expect(result.current.liveSearchDraft).toBe('');
    });

    it('直播搜索：空关键词不请求；出错时记下文案，重试重新拉第一页', async () => {
        const { result } = renderHook(() => useMiniBili());
        act(() => {
            result.current.selectSection('live');
        });
        await waitFor(() => {
            expect(mocks.biliLiveRooms).toHaveBeenCalled();
        });

        act(() => {
            result.current.setLiveSearchDraft('   ');
        });
        act(() => {
            result.current.submitLiveSearch();
        });
        expect(mocks.biliLiveSearch).not.toHaveBeenCalled();
        expect(result.current.liveSearch.keyword).toBe('');

        mocks.biliLiveSearch.mockRejectedValueOnce(new Error('搜索太频繁'));
        act(() => {
            result.current.setLiveSearchDraft('甲');
        });
        act(() => {
            result.current.submitLiveSearch();
        });
        await waitFor(() => {
            expect(result.current.liveSearch.error).toBe('搜索太频繁');
        });
        expect(result.current.liveSearch.loading).toBe(false);

        mocks.biliLiveSearch.mockResolvedValueOnce({
            hasMore: false,
            rooms: [room(301, '重试后的房间')]
        });
        act(() => {
            result.current.reloadLiveSearch();
        });
        await waitFor(() => {
            expect(result.current.liveSearch.items).toHaveLength(1);
        });
        expect(result.current.liveSearch.error).toBeNull();
        expect(mocks.biliLiveSearch).toHaveBeenLastCalledWith({
            keyword: '甲',
            page: 1
        });
    });

    it('直播观看页：打开时记下房间，返回后清空', () => {
        const { result } = renderHook(() => useMiniBili());
        const target = room(101, '房间一');

        act(() => {
            result.current.openLiveRoom(target);
        });
        expect(result.current.liveRoomTarget).toEqual(target);

        act(() => {
            result.current.closeLiveRoom();
        });
        expect(result.current.liveRoomTarget).toBeNull();
    });

    it('动态与消息未登录不请求，登录后各自拉一次', async () => {
        const { result } = renderHook(() => useMiniBili());
        act(() => {
            result.current.selectSection('dynamic');
        });
        await act(async () => {
            await Promise.resolve();
        });
        expect(mocks.biliDynamics).not.toHaveBeenCalled();

        mocks.biliSessionGet.mockResolvedValue(loggedIn);
        const logged = renderHook(() => useMiniBili());
        await waitFor(() => {
            expect(logged.result.current.loggedIn).toBe(true);
        });

        mocks.biliDynamics.mockResolvedValue({
            hasMore: true,
            nextOffset: 'offset-1',
            items: [
                {
                    id: 'dyn-1',
                    type: 'text',
                    text: '动态正文',
                    timestamp: 1_700_000_000,
                    author: { mid: 2, name: 'UP主', avatar: null },
                    video: null,
                    images: [],
                    stats: { like: 1, comment: 2, forward: 3 }
                }
            ]
        });
        act(() => {
            logged.result.current.selectSection('dynamic');
        });

        await waitFor(() => {
            expect(logged.result.current.dynamics.items).toHaveLength(1);
        });
        expect(mocks.biliDynamics).toHaveBeenLastCalledWith({ page: 1 });
        expect(logged.result.current.dynamics.hasMore).toBe(true);
        expect(logged.result.current.dynamics.items[0].stats).toEqual({
            like: 1,
            comment: 2,
            forward: 3
        });

        act(() => {
            logged.result.current.loadMoreDynamics();
        });
        await waitFor(() => {
            expect(mocks.biliDynamics).toHaveBeenLastCalledWith({ page: 2 });
        });

        act(() => {
            logged.result.current.selectSection('message');
        });
        // 等状态落定再断言：请求发出之后还要等它回来，机器一忙就可能抢在前面。
        await waitFor(() => {
            expect(logged.result.current.messages.loaded).toBe(true);
        });
        expect(mocks.biliMessageSummary).toHaveBeenCalledTimes(1);
        // 当前分类（默认「回复我的」）也拉了第一页
        await waitFor(() => {
            expect(mocks.biliMessages).toHaveBeenCalledWith({
                category: 'reply',
                page: 1
            });
        });
        expect(mocks.biliMessages).toHaveBeenCalledTimes(1);
    });

    it('消息中心：切分类各拉各的列表，加载更多按页追加，刷新重拉汇总与当前分类', async () => {
        mocks.biliSessionGet.mockResolvedValue(loggedIn);
        const { result } = renderHook(() => useMiniBili());
        await waitFor(() => {
            expect(result.current.loggedIn).toBe(true);
        });

        mocks.biliMessages.mockImplementation(
            async (input: { category: string; page: number }) => ({
                hasMore: input.page === 1 && input.category === 'reply',
                items: [
                    {
                        id: `${input.category}-${input.page}`,
                        type: input.category,
                        text: `${input.category} 第 ${input.page} 页`,
                        timestamp: 1_700_000_000,
                        actor: { mid: 5, name: '评论者', avatar: null },
                        target: { bvid: 'BV1one', title: '被回复的视频' },
                        count: 2
                    }
                ]
            })
        );

        act(() => {
            result.current.selectSection('message');
        });
        await waitFor(() => {
            expect(result.current.messages.lists.reply.items).toHaveLength(1);
        });
        expect(result.current.messages.lists.reply.hasMore).toBe(true);

        // 翻页只追加当前分类
        act(() => {
            result.current.loadMoreMessages();
        });
        await waitFor(() => {
            expect(result.current.messages.lists.reply.items).toHaveLength(2);
        });
        expect(mocks.biliMessages).toHaveBeenLastCalledWith({
            category: 'reply',
            page: 2
        });

        // 切到别的分类：那个分类自己拉第一页，已有的列表不动
        act(() => {
            result.current.selectMessageCategory('like');
        });
        await waitFor(() => {
            expect(result.current.messages.lists.like.items).toHaveLength(1);
        });
        expect(mocks.biliMessages).toHaveBeenLastCalledWith({
            category: 'like',
            page: 1
        });
        expect(result.current.messages.lists.reply.items).toHaveLength(2);

        // 刷新：汇总与当前分类都从头再来
        const summaryCalls = mocks.biliMessageSummary.mock.calls.length;
        act(() => {
            result.current.reloadMessages();
        });
        await waitFor(() => {
            expect(mocks.biliMessageSummary).toHaveBeenCalledTimes(
                summaryCalls + 1
            );
        });
        expect(mocks.biliMessages).toHaveBeenLastCalledWith({
            category: 'like',
            page: 1
        });
    });

    it('UP 主主页：打开时拉第一页，加载更多按页追加，返回后清空', async () => {
        mocks.biliUploaderVideos
            .mockResolvedValueOnce({
                mid: 2,
                total: 2,
                hasMore: true,
                videos: [
                    {
                        bvid: 'BV1up',
                        title: '投稿一',
                        cover: null,
                        duration: 60,
                        play: 10,
                        danmaku: 1,
                        pubdate: 1_700_000_000,
                        description: ''
                    }
                ]
            })
            .mockResolvedValueOnce({
                mid: 2,
                total: 2,
                hasMore: false,
                videos: [
                    {
                        bvid: 'BV2up',
                        title: '投稿二',
                        cover: null,
                        duration: 30,
                        play: 5,
                        danmaku: 0,
                        pubdate: 1_700_000_100,
                        description: ''
                    }
                ]
            });

        const { result } = renderHook(() => useMiniBili());
        act(() => {
            result.current.openUploader({ mid: 2, name: 'UP主' });
        });

        await waitFor(() => {
            expect(result.current.uploader.items).toHaveLength(1);
        });
        expect(mocks.biliUploaderVideos).toHaveBeenLastCalledWith({
            mid: 2,
            page: 1,
            pageSize: 30
        });
        expect(result.current.uploader.items[0].title).toBe('投稿一');

        act(() => {
            result.current.loadMoreUploader();
        });
        await waitFor(() => {
            expect(result.current.uploader.items).toHaveLength(2);
        });
        expect(mocks.biliUploaderVideos).toHaveBeenLastCalledWith({
            mid: 2,
            page: 2,
            pageSize: 30
        });

        act(() => {
            result.current.closeUploader();
        });
        expect(result.current.uploaderTarget).toBeNull();
        expect(result.current.uploader.items).toHaveLength(0);
    });

    it('UP 主接口被拦时保留错误文案', async () => {
        mocks.biliUploaderVideos.mockRejectedValue(
            new Error('bili:blocked: 访问被拦截')
        );

        const { result } = renderHook(() => useMiniBili());
        act(() => {
            result.current.openUploader({ mid: 2, name: 'UP主' });
        });

        await waitFor(() => {
            expect(result.current.uploader.error).toBe('访问被拦截');
        });
    });

    it('复制播放链接：条目自带 cid 时直接取直链并复制', async () => {
        const { result } = renderHook(() => useMiniBili());

        await act(async () => {
            await result.current.copyPlayLink({ bvid: 'BV1one', cid: 11 });
        });

        expect(mocks.biliVideoDetail).not.toHaveBeenCalled();
        expect(mocks.biliPlayUrls).toHaveBeenCalledWith({
            bvid: 'BV1one',
            cid: 11,
            dash: false
        });
        expect(mocks.copyTextToClipboard).toHaveBeenCalledWith(
            'https://cdn/video.mp4',
            {
                successMessage: 'view.mini_bili.link_copied',
                errorMessage: 'view.mini_bili.link_copy_failed'
            }
        );
        expect(result.current.pendingLink).toBeNull();
        expect(result.current.actionError).toBeNull();
    });

    it('复制播放链接：没有 cid 时先去详情里取', async () => {
        const { result } = renderHook(() => useMiniBili());

        await act(async () => {
            await result.current.copyPlayLink({ bvid: 'BV1search', cid: null });
        });

        expect(mocks.biliVideoDetail).toHaveBeenCalledWith({
            bvid: 'BV1search'
        });
        expect(mocks.biliPlayUrls).toHaveBeenCalledWith({
            bvid: 'BV1search',
            cid: 99,
            dash: false
        });
    });

    it('列表接口报登录态失效时清会话且不留错误文案', async () => {
        mocks.biliRecommend.mockRejectedValue(authError());

        const { result } = renderHook(() => useMiniBili());
        act(() => {
            result.current.selectTab('recommend');
        });

        // 会话一开始就是空的：等「清本地登录态」真的发生，再看其余状态。
        await waitFor(() => {
            expect(mocks.biliLogout).toHaveBeenCalled();
        });
        expect(result.current.loggedIn).toBe(false);
        expect(result.current.recommend.error).toBeNull();
        expect(result.current.loginDialogOpen).toBe(false);
    });

    it('其它错误保留 B 站自己的说明', async () => {
        mocks.biliRecommend.mockRejectedValue(
            new Error('bili:risk_control: 风控拦截')
        );

        const { result } = renderHook(() => useMiniBili());
        act(() => {
            result.current.selectTab('recommend');
        });

        await waitFor(() => {
            expect(result.current.recommend.error).toBe('风控拦截');
        });
    });

    it('退出账号清掉本地会话并调用退出命令', async () => {
        mocks.biliSessionGet.mockResolvedValue(loggedIn);

        const { result } = renderHook(() => useMiniBili());
        await waitFor(() => {
            expect(result.current.loggedIn).toBe(true);
        });

        await act(async () => {
            await result.current.logout();
        });

        expect(mocks.biliLogout).toHaveBeenCalled();
        expect(result.current.loggedIn).toBe(false);
        expect(result.current.loginDialogOpen).toBe(false);
    });
});
