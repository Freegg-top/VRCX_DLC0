// @vitest-environment jsdom

// 「解析链接」弹窗写进来的待打开请求：小B站页面怎么消费它。
// 单独一个文件：请求是模块级的，页面必须逐个卸载（cleanup），不能像别的用例那样留着。

import { act, cleanup, renderHook } from '@testing-library/react';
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
    biliMessages: vi.fn()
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
    copyTextToClipboard: vi.fn()
}));

import {
    consumeMiniBiliOpenRequest,
    requestMiniBiliOpen
} from './pendingOpenRequest';
import { useMiniBili } from './useMiniBili';

const loggedOut = {
    loggedIn: false,
    uid: null,
    uname: null,
    face: null,
    vip: false,
    level: null
};

beforeEach(() => {
    vi.clearAllMocks();
    mocks.biliSessionGet.mockResolvedValue(loggedOut);
    mocks.biliLogout.mockResolvedValue(undefined);
    mocks.biliRecommend.mockResolvedValue([]);
    mocks.biliRanking.mockResolvedValue([]);
    mocks.biliLiveAreas.mockResolvedValue([]);
    mocks.biliLiveRooms.mockResolvedValue({ hasMore: false, rooms: [] });
    mocks.biliLiveSearch.mockResolvedValue({ hasMore: false, rooms: [] });
    mocks.biliDynamics.mockResolvedValue({
        hasMore: false,
        nextOffset: null,
        items: []
    });
    mocks.biliMessageSummary.mockResolvedValue({
        unread: { reply: 0, at: 0, like: 0, system: 0 },
        total: 0,
        notifications: []
    });
    mocks.biliMessages.mockResolvedValue({ items: [], total: 0, more: false });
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
    mocks.biliSearch.mockResolvedValue({
        result: [],
        numResults: 0,
        numPages: 0,
        page: 1
    });
    mocks.biliUploaderVideos.mockResolvedValue({
        mid: 2,
        total: 0,
        hasMore: false,
        videos: []
    });
});

afterEach(() => {
    cleanup();
    consumeMiniBiliOpenRequest();
});

describe('useMiniBili 待打开请求', () => {
    it('挂载时取走：打开视频播放页', () => {
        // 弹窗先写请求再跳过来，页面挂载时取走。
        requestMiniBiliOpen({ kind: 'video', bvid: 'BV1pending', cid: 7 });

        const { result } = renderHook(() => useMiniBili());

        expect(result.current.detailTarget).toEqual({
            bvid: 'BV1pending',
            cid: 7
        });
        expect(result.current.liveRoomTarget).toBeNull();
        // 只给一次。
        expect(consumeMiniBiliOpenRequest()).toBeNull();
    });

    it('页面已经挂着时写入立刻打开：直播间', () => {
        // 弹窗就是从页头打开的：这时页面不会重新挂载。
        const { result } = renderHook(() => useMiniBili());

        act(() => {
            requestMiniBiliOpen({
                kind: 'live',
                roomId: 101,
                title: '房间一',
                uname: '主播',
                liveStatus: 1
            });
        });

        expect(result.current.liveRoomTarget).toEqual({
            roomId: 101,
            title: '房间一',
            uname: '主播',
            cover: null,
            online: 0,
            areaName: '',
            liveStatus: 1
        });
        expect(result.current.detailTarget).toBeNull();
    });

    it('没有请求时什么都不打开', () => {
        const { result } = renderHook(() => useMiniBili());

        expect(result.current.detailTarget).toBeNull();
        expect(result.current.liveRoomTarget).toBeNull();
    });
});
