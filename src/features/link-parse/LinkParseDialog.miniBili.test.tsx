// @vitest-environment jsdom

// 集成测试：从「解析链接」弹窗点「在小B站打开」，一路渲染到小B站的播放页，
// 断言实际选中的分P。弹窗、待打开请求、`useMiniBili` 与 `VideoPage` 都是真代码，
// 只把两个数据源（freegg 接口、B 站命令）换成假数据。

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import type { ComponentProps, PropsWithChildren } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const biliMocks = vi.hoisted(() => ({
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

vi.mock('@/features/mini-bili/miniBiliRepository', () => biliMocks);

// 播放器本身与分P选择无关：换成占位，免得把弹幕与媒体元素带进测试。
vi.mock('@/features/mini-bili/player/BiliPlayer', () => ({
    BiliPlayer: () => <div data-testid="mini-bili-player-stub" />
}));

const apiMocks = vi.hoisted(() => ({
    freeggGet: vi.fn(),
    freeggPost: vi.fn(),
    freeggUrl: vi.fn((path: string) => `https://api.freegg.top${path}`)
}));

vi.mock('@/features/freegg-parse/freeggApiRepository', () => apiMocks);

const neteaseMocks = vi.hoisted(() => ({
    fetchTracks: vi.fn(),
    fetchPlaylistInfo: vi.fn(),
    coverUrl: vi.fn((cover: string) => cover)
}));

vi.mock('@/features/netease-music/client/neteaseClient', () => neteaseMocks);

// 弹窗只用到播放器的「播这一首」动作；播放核心本身（读本地存档等）与本测试无关。
const playerMocks = vi.hoisted(() => ({ playTracks: vi.fn() }));

vi.mock('@/features/netease-music/player', () => ({
    useNeteasePlayer: { getState: () => playerMocks }
}));

const mediaMocks = vi.hoisted(() => ({
    startDownload: vi.fn(),
    upsertHistory: vi.fn(),
    getToolStatus: vi.fn(),
    installTool: vi.fn(),
    setToolPath: vi.fn(),
    startJob: vi.fn(),
    listJobs: vi.fn(),
    cancelJob: vi.fn(),
    removeJob: vi.fn(),
    getBiliSession: vi.fn(),
    getBiliDash: vi.fn()
}));

vi.mock('@/features/media-library/mediaTransferRepository', () => ({
    startDownload: mediaMocks.startDownload,
    upsertHistory: mediaMocks.upsertHistory
}));

vi.mock('@/features/media-tools/mediaToolsRepository', () => ({
    getToolStatus: mediaMocks.getToolStatus,
    installTool: mediaMocks.installTool,
    setToolPath: mediaMocks.setToolPath,
    startJob: mediaMocks.startJob,
    listJobs: mediaMocks.listJobs,
    cancelJob: mediaMocks.cancelJob,
    removeJob: mediaMocks.removeJob,
    getBiliSession: mediaMocks.getBiliSession,
    getBiliDash: mediaMocks.getBiliDash
}));

const eventMocks = vi.hoisted(() => ({
    onTauriEvent: vi.fn(() => Promise.resolve(() => undefined))
}));

vi.mock('@/platform/tauri/events', () => ({
    onTauriEvent: eventMocks.onTauriEvent,
    tauriEvents: {
        on: eventMocks.onTauriEvent,
        off: vi.fn(),
        emit: vi.fn(),
        clear: vi.fn(),
        subscribe: vi.fn()
    }
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: vi.fn(), close: vi.fn() }
}));

vi.mock('@/services/clipboardService', () => ({
    copyTextToClipboard: vi.fn()
}));

vi.mock('@/services/entityMediaService', () => ({
    openExternalLink: vi.fn()
}));

// 对话框原语按仓库惯例换成普通容器：弹窗内容直接画在页面里。
vi.mock('@/ui/shadcn/dialog', () => ({
    Dialog: ({ children, open }: PropsWithChildren<{ open: boolean }>) =>
        open ? <div>{children}</div> : null,
    DialogContent: ({
        children,
        showCloseButton: _showCloseButton,
        ...props
    }: PropsWithChildren<
        ComponentProps<'section'> & { showCloseButton?: boolean }
    >) => <section {...props}>{children}</section>,
    DialogDescription: ({ children }: PropsWithChildren) => <p>{children}</p>,
    DialogFooter: ({ children }: PropsWithChildren) => <div>{children}</div>,
    DialogHeader: ({ children }: PropsWithChildren) => <div>{children}</div>,
    DialogTitle: ({ children }: PropsWithChildren) => <h2>{children}</h2>
}));

import { MiniBiliPage } from '@/features/mini-bili/MiniBiliPage';

import { LinkParseDialogHost } from './LinkParseDialogHost';
import { useLinkParseStore } from './linkParseStore';

const BVID = 'BV1GJ411x7h7';
const PAGES = [
    { page: 1, part: '第一P', cid: 11, duration: 60 },
    { page: 2, part: '第二P', cid: 22, duration: 90 }
];

const loggedOut = {
    loggedIn: false,
    uid: null,
    uname: null,
    face: null,
    vip: false,
    level: null
};

const videoDetail = {
    bvid: BVID,
    aid: 1,
    title: '视频标题',
    desc: '简介',
    pic: 'https://i0.hdslb.com/cover.jpg',
    ownerName: 'UP主',
    ownerMid: 2,
    ownerFace: null,
    duration: 150,
    pubdate: 1_700_000_000,
    // 接口默认给第一P
    cid: 11,
    pages: PAGES,
    stat: {
        view: 1,
        danmaku: 0,
        like: 0,
        coin: 0,
        favorite: 0,
        share: 0
    }
};

/** 按请求里的 cid 返回对应分P的直链。 */
function freeggVideoResponse(cid: number | null) {
    return {
        success: true,
        data: {
            bvid: BVID,
            title: '视频标题',
            cover: 'https://i0.hdslb.com/cover.jpg',
            owner: 'UP主',
            duration: 150,
            pages: PAGES,
            currentCid: cid ?? 11,
            play: { url: `https://cdn/p${cid ?? 11}.mp4`, size: 1 }
        }
    };
}

function renderApp() {
    return render(
        <MemoryRouter initialEntries={['/']}>
            <Routes>
                <Route path="/mini-bili" element={<MiniBiliPage />} />
                {/* 起始页没有内容：给个空路由，免得报「没有匹配的路由」。 */}
                <Route path="*" element={null} />
            </Routes>
            <LinkParseDialogHost />
        </MemoryRouter>
    );
}

/** 打开弹窗、等解析结果出来。 */
async function openDialog(input: string) {
    act(() => {
        useLinkParseStore.getState().openDialog(input);
    });
    await screen.findByTestId('link-parse-result');
}

class StubObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
        return [];
    }
}

beforeEach(() => {
    vi.stubGlobal('IntersectionObserver', StubObserver);
    vi.stubGlobal('ResizeObserver', StubObserver);
    vi.stubGlobal(
        'matchMedia',
        vi.fn(() => ({
            matches: false,
            media: '',
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
            addListener: vi.fn(),
            removeListener: vi.fn(),
            dispatchEvent: vi.fn()
        }))
    );

    for (const mock of Object.values(biliMocks)) {
        mock.mockReset();
    }
    for (const mock of Object.values(apiMocks)) {
        mock.mockReset();
    }
    for (const mock of Object.values(mediaMocks)) {
        mock.mockReset();
    }
    mediaMocks.upsertHistory.mockResolvedValue({ id: 1 });
    mediaMocks.getToolStatus.mockResolvedValue({
        installed: true,
        installing: false,
        version: '7.1',
        path: 'C:/app/tools/ffmpeg.exe',
        progress: null,
        error: null
    });
    mediaMocks.listJobs.mockResolvedValue([]);

    biliMocks.biliSessionGet.mockResolvedValue(loggedOut);
    biliMocks.biliLogout.mockResolvedValue(undefined);
    biliMocks.biliRecommend.mockResolvedValue([]);
    biliMocks.biliRanking.mockResolvedValue([]);
    biliMocks.biliSearch.mockResolvedValue({
        result: [],
        numResults: 0,
        numPages: 0,
        page: 1
    });
    biliMocks.biliHistory.mockResolvedValue({
        cursor: { viewAt: 0, business: 'archive', max: 0, ps: 20 },
        list: []
    });
    biliMocks.biliFavoriteFolders.mockResolvedValue({ list: [], count: 0 });
    biliMocks.biliFavoriteResources.mockResolvedValue({
        medias: [],
        mediaCount: 0,
        hasMore: false
    });
    biliMocks.biliUploaderVideos.mockResolvedValue({
        mid: 2,
        total: 0,
        hasMore: false,
        videos: []
    });
    biliMocks.biliLiveAreas.mockResolvedValue([]);
    biliMocks.biliLiveRooms.mockResolvedValue({ hasMore: false, rooms: [] });
    biliMocks.biliLiveSearch.mockResolvedValue({ hasMore: false, rooms: [] });
    biliMocks.biliDynamics.mockResolvedValue({
        hasMore: false,
        nextOffset: null,
        items: []
    });
    biliMocks.biliMessageSummary.mockResolvedValue({
        unread: { reply: 0, at: 0, like: 0, system: 0 },
        total: 0,
        notifications: []
    });
    biliMocks.biliMessages.mockResolvedValue({
        items: [],
        total: 0,
        more: false
    });
    biliMocks.biliComments.mockResolvedValue({
        count: 0,
        hasMore: false,
        replies: []
    });
    biliMocks.biliVideoDetail.mockResolvedValue(videoDetail);
    biliMocks.biliPlayUrls.mockImplementation(
        async (input: { cid: number; dash?: boolean }) => ({
            durl: input.dash
                ? []
                : [
                      {
                          url: `https://cdn/play-${input.cid}.mp4`,
                          size: 1,
                          length: 60
                      }
                  ],
            quality: 64,
            acceptQuality: [],
            acceptDescription: [],
            dashQualityIds: []
        })
    );

    apiMocks.freeggPost.mockImplementation(
        async (_path: string, body: { cid: number | null }) =>
            freeggVideoResponse(body.cid)
    );
});

afterEach(() => {
    cleanup();
    useLinkParseStore.getState().closeDialog();
});

describe('解析链接 → 在小B站打开', () => {
    it('链接指定的分P会一路带到播放页', async () => {
        renderApp();

        await openDialog(`https://www.bilibili.com/video/${BVID}?p=2`);
        // 弹窗按第 2 P 重新解析了一次。
        expect(apiMocks.freeggPost).toHaveBeenLastCalledWith(
            '/api/bili/parse',
            { input: `https://www.bilibili.com/video/${BVID}?p=2`, cid: 22 },
            false
        );

        fireEvent.click(screen.getByTestId('link-parse-open-mini-bili'));

        // 小B站页面挂载后消费待打开请求，进播放页并按第 2 P 的 cid 取直链。
        await waitFor(() =>
            expect(biliMocks.biliVideoDetail).toHaveBeenCalledWith({
                bvid: BVID
            })
        );
        await waitFor(() =>
            expect(biliMocks.biliPlayUrls).toHaveBeenCalledWith({
                bvid: BVID,
                cid: 22,
                dash: false
            })
        );
        expect(biliMocks.biliPlayUrls).not.toHaveBeenCalledWith(
            expect.objectContaining({ cid: 11 })
        );
        await waitFor(() =>
            expect(
                screen.getByTestId('mini-bili-video-pages').textContent
            ).toContain('P2')
        );
    });

    it('已打开同一视频时再打开另一P：不用重拉详情，直接换P', async () => {
        renderApp();

        await openDialog(`https://www.bilibili.com/video/${BVID}?p=2`);
        fireEvent.click(screen.getByTestId('link-parse-open-mini-bili'));
        await waitFor(() =>
            expect(biliMocks.biliPlayUrls).toHaveBeenCalledWith({
                bvid: BVID,
                cid: 22,
                dash: false
            })
        );

        // 页面已经开着：再从弹窗打开同一视频的第 1 P。
        await openDialog(`https://www.bilibili.com/video/${BVID}?p=1`);
        fireEvent.click(screen.getByTestId('link-parse-open-mini-bili'));

        await waitFor(() =>
            expect(biliMocks.biliPlayUrls).toHaveBeenLastCalledWith({
                bvid: BVID,
                cid: 11,
                dash: false
            })
        );
        // 详情只拉过一次：换 P 不该重新拉。
        expect(biliMocks.biliVideoDetail).toHaveBeenCalledTimes(1);
        await waitFor(() =>
            expect(
                screen.getByTestId('mini-bili-video-pages').textContent
            ).toContain('P1')
        );
    });
});
