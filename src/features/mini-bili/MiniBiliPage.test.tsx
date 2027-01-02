// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor,
    within
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    resetMediaAutoPauseForTests,
    useMediaAutoPauseStore
} from '@/features/media-auto-pause/mediaAutoPauseStore';
import type { MediaJob } from '@/features/media-tools/mediaToolsRepository';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useShellStore } from '@/state/shellStore';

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
    biliLivePlayUrl: vi.fn(),
    biliLiveDanmakuStart: vi.fn(),
    biliLiveDanmakuStop: vi.fn(),
    biliLiveRoomInfo: vi.fn(),
    biliDynamics: vi.fn(),
    biliMessageSummary: vi.fn(),
    biliMessages: vi.fn(),
    copyTextToClipboard: vi.fn(),
    openExternalLink: vi.fn(),
    startDownload: vi.fn(),
    setRightSidebarOpenPreference: vi.fn(() => Promise.resolve())
}));

const mediaToolMocks = vi.hoisted(() => ({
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

const toastMocks = vi.hoisted(() => ({
    add: vi.fn(),
    close: vi.fn()
}));

const eventMocks = vi.hoisted(() => {
    const handlers = new Map<string, Set<(payload: unknown) => void>>();
    return {
        handlers,
        onTauriEvent: vi.fn(
            (name: string, handler: (payload: unknown) => void) => {
                const bucket = handlers.get(name) ?? new Set();
                bucket.add(handler);
                handlers.set(name, bucket);
                return Promise.resolve(() => {
                    bucket.delete(handler);
                });
            }
        ),
        emit(name: string, payload: unknown) {
            for (const handler of handlers.get(name) ?? []) {
                handler(payload);
            }
        }
    };
});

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

// 直播观看页直接用命令对象：其余命令保持原样，只换掉直播这三个。
vi.mock('@/platform/tauri/bindings', async (importOriginal) => {
    const actual =
        await importOriginal<typeof import('@/platform/tauri/bindings')>();
    return {
        ...actual,
        commands: {
            ...actual.commands,
            biliLivePlayUrl: mocks.biliLivePlayUrl,
            biliLiveDanmakuStart: mocks.biliLiveDanmakuStart,
            biliLiveDanmakuStop: mocks.biliLiveDanmakuStop,
            biliLiveRoomInfo: mocks.biliLiveRoomInfo
        }
    };
});

vi.mock('@/features/media-tools/mediaToolsRepository', () => mediaToolMocks);

vi.mock('@/features/media-library/mediaTransferRepository', () => ({
    startDownload: mocks.startDownload
}));

vi.mock('@/platform/tauri/events', () => ({
    onTauriEvent: eventMocks.onTauriEvent,
    // 其它服务（窗口模式等）只用到这个门面，这里给个空实现
    tauriEvents: {
        on: eventMocks.onTauriEvent,
        off: vi.fn(),
        emit: vi.fn(),
        clear: vi.fn(),
        subscribe: vi.fn()
    }
}));

vi.mock('@/services/toastService', () => ({
    toast: toastMocks
}));

vi.mock('@/services/clipboardService', () => ({
    copyTextToClipboard: mocks.copyTextToClipboard
}));

vi.mock('@/services/entityMediaService', () => ({
    openExternalLink: mocks.openExternalLink
}));

vi.mock('@/services/preferencesService', async (importOriginal) => {
    const actual =
        await importOriginal<typeof import('@/services/preferencesService')>();
    return {
        ...actual,
        setRightSidebarOpenPreference: mocks.setRightSidebarOpenPreference
    };
});

import MiniBiliPage, {
    MiniBiliPage as NamedMiniBiliPage
} from './MiniBiliPage';

const loggedOut = {
    loggedIn: false,
    uid: null,
    uname: null,
    face: null,
    vip: false,
    level: null
};

const loggedInSession = {
    loggedIn: true,
    uid: 100,
    uname: '小明',
    face: 'https://i0.hdslb.com/face.jpg',
    vip: true,
    level: 6
};

const recommendItem = {
    id: 1,
    bvid: 'BV1one',
    cid: 11,
    title: '推荐视频标题',
    pic: 'https://i0.hdslb.com/cover.jpg',
    duration: 120,
    ownerName: 'UP主甲',
    ownerMid: 2,
    view: 12_345,
    like: 678,
    danmaku: 3,
    reason: null
};

const videoDetail = {
    bvid: 'BV1one',
    aid: 1,
    title: '推荐视频标题',
    desc: '简介内容',
    pic: 'https://i0.hdslb.com/cover.jpg',
    ownerName: 'UP主甲',
    ownerMid: 2,
    duration: 120,
    pubdate: 1_700_000_000,
    cid: 11,
    pages: [{ page: 1, part: 'P1', cid: 11, duration: 120 }],
    stat: {
        view: 12_345,
        danmaku: 3,
        like: 678,
        coin: 12,
        favorite: 34,
        share: 5
    }
};

const liveRoom = {
    roomId: 7734200,
    title: '直播间标题',
    uname: '主播甲',
    cover: 'https://i0.hdslb.com/room.jpg',
    online: 12_345,
    areaName: '虚拟主播',
    liveStatus: 1
};

function mediaJob(overrides: Partial<MediaJob> = {}): MediaJob {
    return {
        id: 'job-1',
        kind: 'merge_dash',
        label: '推荐视频标题.mp4',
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

function playUrls(overrides: Record<string, unknown> = {}) {
    return {
        durl: [{ url: 'https://cdn/video.mp4', size: 1, length: 120 }],
        quality: 64,
        acceptQuality: [80, 64, 32],
        acceptDescription: ['1080P 高清', '720P 高清', '480P 清晰'],
        dashQualityIds: [64],
        ...overrides
    };
}

type ObserverCallback = (
    entries: IntersectionObserverEntry[],
    observer: IntersectionObserver
) => void;

class MockIntersectionObserver implements IntersectionObserver {
    static instances: MockIntersectionObserver[] = [];

    readonly root = null;
    readonly rootMargin: string;
    readonly thresholds: readonly number[] = [];
    readonly scrollMargin = '0px';
    observed: Element[] = [];

    constructor(
        private readonly callback: ObserverCallback,
        options?: IntersectionObserverInit
    ) {
        this.rootMargin = options?.rootMargin ?? '0px';
        MockIntersectionObserver.instances.push(this);
    }

    observe(node: Element) {
        this.observed.push(node);
    }

    unobserve() {}

    disconnect() {}

    takeRecords(): IntersectionObserverEntry[] {
        return [];
    }

    trigger(isIntersecting: boolean) {
        this.callback(
            [{ isIntersecting } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver
        );
    }
}

function latestObserver(): MockIntersectionObserver {
    const observer = MockIntersectionObserver.instances.at(-1);
    if (!observer) {
        throw new Error('没有创建观察器');
    }
    return observer;
}

function renderPage(path = '/mini-bili') {
    return render(
        <MemoryRouter initialEntries={[path]}>
            <MiniBiliPage />
        </MemoryRouter>
    );
}

function scroller(): HTMLElement {
    return document.querySelector('.vrcx-0-page-scaffold') as HTMLElement;
}

/** 把滚动容器摆到指定位置并派发一次 scroll（jsdom 里 scrollTop 不会自己动）。 */
function scrollListTo(top: number) {
    const node = scroller();
    Object.defineProperty(node, 'scrollTop', {
        configurable: true,
        value: top,
        writable: true
    });
    // jsdom 里所有布局矩形都是 0：把滚动容器的矩形跟着 scrollTop 挪动，
    // 这样「吸顶播放器在文档流里的原始位置」才能算出真实的 0。
    node.getBoundingClientRect = () =>
        ({
            top,
            bottom: top,
            left: 0,
            right: 0,
            width: 0,
            height: 0,
            x: 0,
            y: top,
            toJSON: () => ({})
        }) as DOMRect;
    act(() => {
        node.dispatchEvent(new Event('scroll'));
    });
}

async function selectRecommendTab() {
    await screen.findByTestId('mini-bili-tab-recommend');
    fireEvent.click(screen.getByTestId('mini-bili-tab-recommend'));
}

describe('MiniBiliPage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        MockIntersectionObserver.instances = [];
        vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
        useShellStore.setState({ rightSidebarOpen: true });
        resetMediaAutoPauseForTests();
        useMediaAutoPauseStore.setState({
            loaded: true,
            autoPauseEnabled: true,
            backgroundPlayback: false,
            sessionResumed: { bili: false, netease: false }
        });
        useRuntimeStore.getState().setGameState({ isGameRunning: false });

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
        mocks.biliRecommend.mockResolvedValue([recommendItem]);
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
        mocks.biliVideoDetail.mockResolvedValue(videoDetail);
        mocks.biliPlayUrls.mockImplementation(
            async (input: { dash?: boolean }) =>
                playUrls(input.dash ? { durl: [] } : {})
        );
        mocks.biliComments.mockResolvedValue({
            count: 1,
            hasMore: false,
            replies: [
                {
                    rpid: 1,
                    mid: 5,
                    author: '评论者',
                    avatar: null,
                    level: 4,
                    content: '评论正文',
                    ctime: 1_700_000_000,
                    likes: 3,
                    replyCount: 0,
                    replies: []
                }
            ]
        });
        mocks.biliUploaderVideos.mockResolvedValue({
            mid: 2,
            total: 1,
            hasMore: false,
            videos: [
                {
                    bvid: 'BV1up',
                    title: 'UP 主投稿',
                    cover: null,
                    duration: 60,
                    play: 10,
                    danmaku: 1,
                    pubdate: 1_700_000_000,
                    description: ''
                }
            ]
        });
        mocks.biliLiveAreas.mockResolvedValue([
            { id: 1, name: '虚拟主播', parentId: null },
            { id: 11, name: '虚拟Singer', parentId: 1 }
        ]);
        mocks.biliLivePlayUrl.mockResolvedValue({
            currentQn: 10000,
            qualities: [{ qn: 10000, desc: '原画' }],
            urls: ['https://cdn/live.m3u8', 'https://cdn/live-backup.m3u8']
        });
        mocks.biliLiveDanmakuStart.mockResolvedValue(null);
        mocks.biliLiveDanmakuStop.mockResolvedValue(null);
        mocks.biliLiveRoomInfo.mockResolvedValue({
            roomId: 7734200,
            uid: 10086,
            liveStatus: 1,
            uname: '主播甲',
            face: 'https://i0.hdslb.com/face.jpg',
            fans: 98_765,
            officialDesc: '虚拟主播区 UP 主',
            medalName: '粉丝牌'
        });
        mocks.biliLiveRooms.mockResolvedValue({
            hasMore: false,
            rooms: [liveRoom]
        });
        mocks.biliDynamics.mockResolvedValue({
            hasMore: false,
            nextOffset: null,
            items: [
                {
                    id: 'dyn-1',
                    type: 'video',
                    text: '动态正文',
                    timestamp: 1_700_000_000,
                    author: { mid: 2, name: 'UP主甲', avatar: null },
                    video: {
                        bvid: 'BV1dyn',
                        title: '动态里的视频',
                        cover: null,
                        duration: 60
                    },
                    images: [],
                    stats: { like: 12, comment: 3, forward: 1 }
                }
            ]
        });
        mocks.biliMessageSummary.mockResolvedValue({
            unread: { reply: 2, at: 1, like: 0, message: 3, system: 0 },
            total: 6,
            notifications: []
        });
        mocks.biliMessages.mockResolvedValue({
            hasMore: false,
            items: [
                {
                    id: 'msg-1',
                    type: 'reply',
                    text: '有人回复了你',
                    timestamp: 1_700_000_000,
                    actor: { mid: 5, name: '评论者', avatar: null },
                    target: { bvid: 'BV1one', title: '推荐视频标题' },
                    count: 2
                }
            ]
        });
        mocks.copyTextToClipboard.mockResolvedValue(true);
        mocks.openExternalLink.mockResolvedValue(undefined);
        mocks.startDownload.mockResolvedValue({
            id: 'dl-1',
            url: 'https://cdn/video.mp4',
            fileName: '推荐视频标题.mp4',
            status: 'queued',
            createdAt: 1
        });

        for (const mock of Object.values(mediaToolMocks)) {
            mock.mockReset();
        }
        mediaToolMocks.getToolStatus.mockResolvedValue({
            installed: true,
            installing: false,
            version: '7.1',
            path: 'C:/app/tools/ffmpeg.exe',
            progress: null,
            error: null
        });
        mediaToolMocks.listJobs.mockResolvedValue([]);
        mediaToolMocks.getBiliSession.mockResolvedValue(loggedInSession);
        mediaToolMocks.getBiliDash.mockResolvedValue({
            video: [
                {
                    id: 64,
                    baseUrl: 'https://cdn/h264-720.mp4',
                    base_url: null,
                    bandwidth: 1_000_000,
                    width: 1280,
                    height: 720,
                    codecid: 7
                }
            ],
            audio: [
                {
                    id: 30280,
                    baseUrl: 'https://cdn/audio.m4s',
                    base_url: null,
                    bandwidth: 192_000
                }
            ]
        });
        mediaToolMocks.startJob.mockImplementation(
            async (input: { kind?: string }) => mediaJob({ kind: input.kind })
        );
        toastMocks.add.mockReset();
        toastMocks.close.mockReset();
        eventMocks.handlers.clear();
        eventMocks.onTauriEvent.mockClear();
    });

    afterEach(() => {
        cleanup();
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it('具名导出与默认导出指向同一个页面', () => {
        expect(NamedMiniBiliPage).toBe(MiniBiliPage);
    });

    it('进入页面不改动右侧好友栏开关（强制收起已移到布局层）', async () => {
        renderPage();
        await screen.findByTestId('mini-bili-login-row');

        // 右栏是否显示由布局层按路由派生（sidePanelRoutes.ts）：页面本身不再写开关。
        expect(mocks.setRightSidebarOpenPreference).not.toHaveBeenCalled();
        expect(useShellStore.getState().rightSidebarOpen).toBe(true);
    });

    it('未登录时只显示一行提示，点「登录账号」才弹出扫码弹窗', async () => {
        const user = userEvent.setup();
        renderPage();

        const row = await screen.findByTestId('mini-bili-login-row');
        expect(row.textContent).toContain('view.mini_bili.login_row_hint');
        expect(screen.queryByTestId('mini-bili-login-dialog')).toBeNull();
        expect(mocks.biliQrNew).not.toHaveBeenCalled();

        await user.click(screen.getByTestId('mini-bili-show-login'));

        const dialog = await screen.findByTestId('mini-bili-login-dialog');
        expect(dialog.textContent).toContain('view.mini_bili.login_title');
        const image = await screen.findByTestId('mini-bili-qr-image');
        expect(image).toHaveProperty('src', 'data:image/png;base64,AAA');
        expect(screen.getByTestId('mini-bili-qr-status').textContent).toContain(
            'view.freegg_music.qr_waiting'
        );
    });

    it('弹窗按 Esc 或关闭按钮收起，回到登录行', async () => {
        const user = userEvent.setup();
        renderPage();
        await screen.findByTestId('mini-bili-login-row');

        await user.click(screen.getByTestId('mini-bili-show-login'));
        await screen.findByTestId('mini-bili-login-dialog');

        await user.keyboard('{Escape}');
        await waitFor(() => {
            expect(screen.queryByTestId('mini-bili-login-dialog')).toBeNull();
        });
        expect(screen.getByTestId('mini-bili-login-row')).toBeTruthy();

        await user.click(screen.getByTestId('mini-bili-show-login'));
        const dialog = await screen.findByTestId('mini-bili-login-dialog');
        await user.click(
            within(dialog).getByRole('button', { name: /close/i })
        );

        await waitFor(() => {
            expect(screen.queryByTestId('mini-bili-login-dialog')).toBeNull();
        });
    });

    it('扫码确认后弹窗自动关闭并显示头像昵称', async () => {
        const user = userEvent.setup();
        vi.useFakeTimers({ shouldAdvanceTime: true });
        mocks.biliQrPoll
            .mockResolvedValueOnce({
                status: 'scanned',
                code: 86090,
                session: null
            })
            .mockResolvedValueOnce({
                status: 'confirmed',
                code: 0,
                session: loggedInSession
            });

        renderPage();
        await screen.findByTestId('mini-bili-login-row');
        await user.click(screen.getByTestId('mini-bili-show-login'));
        await screen.findByTestId('mini-bili-login-dialog');

        await act(async () => {
            await vi.advanceTimersByTimeAsync(2000);
        });
        expect(screen.getByTestId('mini-bili-qr-status').textContent).toContain(
            'view.freegg_music.qr_scanned'
        );

        await act(async () => {
            await vi.advanceTimersByTimeAsync(2000);
        });

        await waitFor(() => {
            expect(screen.queryByTestId('mini-bili-login-dialog')).toBeNull();
        });
        const row = screen.getByTestId('mini-bili-login-row');
        expect(row.textContent).toContain('小明');
        expect(screen.getByTestId('mini-bili-logout')).toBeTruthy();
    });

    it('默认落在收藏页签（未登录显示登录提示，不请求推荐）', async () => {
        renderPage();

        await screen.findByTestId('mini-bili-login-action');
        expect(
            screen
                .getByTestId('mini-bili-tab-favorites')
                .getAttribute('aria-selected')
        ).toBe('true');
        expect(mocks.biliRecommend).not.toHaveBeenCalled();
    });

    it('推荐页签渲染视频卡片', async () => {
        renderPage();
        await selectRecommendTab();

        const grid = await screen.findByTestId('mini-bili-grid');
        expect(grid.textContent).toContain('推荐视频标题');
        expect(grid.textContent).toContain('UP主甲');
        expect(grid.textContent).toContain('2:00');
        expect(screen.getAllByTestId('mini-bili-card')).toHaveLength(1);
    });

    it('滚到底部附近自动拉下一页', async () => {
        renderPage();
        await selectRecommendTab();
        await screen.findByTestId('mini-bili-card');

        mocks.biliRecommend.mockResolvedValue([
            { ...recommendItem, bvid: 'BV1two', title: '第二条' }
        ]);
        act(() => {
            latestObserver().trigger(true);
        });

        await waitFor(() => {
            expect(mocks.biliRecommend).toHaveBeenLastCalledWith({ page: 2 });
        });
        expect(await screen.findByText('第二条')).toBeTruthy();
    });

    it('卡片上的「复制播放链接」解析后复制直链', async () => {
        const user = userEvent.setup();
        renderPage();
        await selectRecommendTab();
        await screen.findByTestId('mini-bili-card');

        await user.click(screen.getByTestId('mini-bili-card-copy'));

        await waitFor(() => {
            expect(mocks.copyTextToClipboard).toHaveBeenCalledWith(
                'https://cdn/video.mp4',
                {
                    successMessage: 'view.mini_bili.link_copied',
                    errorMessage: 'view.mini_bili.link_copy_failed'
                }
            );
        });
        expect(mocks.biliPlayUrls).toHaveBeenCalledWith({
            bvid: 'BV1one',
            cid: 11,
            dash: false
        });
        expect(mocks.biliVideoDetail).not.toHaveBeenCalled();
    });

    it('需要登录的页签在未登录时显示占位，按钮能打开登录弹窗', async () => {
        const user = userEvent.setup();
        renderPage();
        await screen.findByTestId('mini-bili-login-row');

        await user.click(screen.getByTestId('mini-bili-tab-history'));
        expect(
            screen.getByText('view.mini_bili.login_required_title')
        ).toBeTruthy();

        await user.click(screen.getByTestId('mini-bili-login-action'));
        expect(
            await screen.findByTestId('mini-bili-login-dialog')
        ).toBeTruthy();
    });

    it('搜索结果去掉高亮标签，只渲染纯文本', async () => {
        const user = userEvent.setup();
        mocks.biliSearch.mockResolvedValue({
            result: [
                {
                    id: 1,
                    aid: 2,
                    bvid: 'BV1search',
                    title: '<em class="keyword">原神</em>攻略 &amp; 技巧',
                    author: 'UP主乙',
                    mid: 3,
                    pic: '//i0.hdslb.com/search.jpg',
                    duration: '12:34',
                    pubdate: 1_700_000_000,
                    arcurl: null,
                    view: 100,
                    like: 10,
                    danmaku: 1
                }
            ],
            numResults: 1,
            numPages: 1,
            page: 1
        });

        renderPage();
        await selectRecommendTab();
        await screen.findByTestId('mini-bili-card');

        await user.click(screen.getByTestId('mini-bili-tab-search'));
        await user.type(
            screen.getByTestId('mini-bili-search-input'),
            '原神{Enter}'
        );

        const grid = await screen.findByTestId('mini-bili-grid');
        expect(grid.textContent).toContain('原神攻略 & 技巧');
        expect(grid.innerHTML).not.toContain('<em');
        expect(grid.textContent).toContain('12:34');
        expect(mocks.biliSearch).toHaveBeenCalledWith({
            keyword: '原神',
            page: 1,
            order: 'totalrank'
        });
    });

    it('点开卡片进入播放页：播放器、标题 / UP 主 / 数据、评论与操作按钮都在', async () => {
        const user = userEvent.setup();
        renderPage();
        await selectRecommendTab();
        await screen.findByTestId('mini-bili-card');

        await user.click(screen.getByTestId('mini-bili-card-open'));

        const video = await screen.findByTestId('bili-player-video');
        expect(video).toHaveProperty('src', 'https://cdn/video.mp4');
        expect(mocks.biliVideoDetail).toHaveBeenCalledWith({
            bvid: 'BV1one'
        });
        expect(mocks.biliPlayUrls).toHaveBeenCalledWith({
            bvid: 'BV1one',
            cid: 11,
            dash: false
        });

        const page = screen.getByTestId('mini-bili-video-page');
        expect(page.textContent).toContain('推荐视频标题');
        expect(page.textContent).toContain('UP主甲');
        expect(page.textContent).toContain('view.mini_bili.stat_view');
        expect(page.textContent).toContain('view.mini_bili.stat_coin');
        // 列表让位给播放页
        expect(screen.queryByTestId('mini-bili-grid')).toBeNull();

        // 评论区只读
        expect(
            await screen.findByTestId('mini-bili-comments-list')
        ).toBeTruthy();
        expect(screen.getByTestId('mini-bili-comments').textContent).toContain(
            '评论正文'
        );

        await user.click(screen.getByTestId('mini-bili-video-open'));
        expect(mocks.openExternalLink).toHaveBeenCalledWith(
            'https://www.bilibili.com/video/BV1one'
        );

        await user.click(screen.getByTestId('mini-bili-video-copy'));
        await waitFor(() => {
            expect(mocks.copyTextToClipboard).toHaveBeenCalledWith(
                'https://cdn/video.mp4',
                expect.anything()
            );
        });
    });

    it('滚过大播放器后收成吸顶小栏（收起前大播放器随页面滚动、不挡住下面的内容），滚回顶部再展开，播放器始终是同一个', async () => {
        const user = userEvent.setup();
        renderPage();
        await selectRecommendTab();
        await screen.findByTestId('mini-bili-card');
        await user.click(screen.getByTestId('mini-bili-card-open'));
        await screen.findByTestId('bili-player-video');

        const player = screen.getByTestId('mini-bili-video-player');
        expect(player.dataset.compact).toBe('false');
        expect(screen.queryByTestId('mini-bili-video-compact')).toBeNull();
        const videoNode = screen.getByTestId('bili-player-video');
        expect(
            screen.getByTestId('bili-player-controls').hasAttribute('inert')
        ).toBe(false);

        scrollListTo(600);

        await waitFor(() => {
            expect(
                screen.getByTestId('mini-bili-video-player').dataset.compact
            ).toBe('true');
        });
        const bar = screen.getByTestId('mini-bili-video-compact');
        expect(bar.textContent).toContain('推荐视频标题');
        expect(screen.getByTestId('mini-bili-video-compact-back')).toBeTruthy();
        // 同一个视频元素：播放不打断
        expect(screen.getByTestId('bili-player-video')).toBe(videoNode);
        // 小栏里控制条收起
        expect(
            screen.getByTestId('bili-player-controls').hasAttribute('inert')
        ).toBe(true);

        scrollListTo(0);

        await waitFor(() => {
            expect(
                screen.getByTestId('mini-bili-video-player').dataset.compact
            ).toBe('false');
        });
        expect(screen.queryByTestId('mini-bili-video-compact')).toBeNull();
        expect(screen.getByTestId('bili-player-video')).toBe(videoNode);
    });

    it('「返回」回到上一个列表，并还原之前滚到的位置', async () => {
        const user = userEvent.setup();
        renderPage();
        await selectRecommendTab();
        await screen.findByTestId('mini-bili-card');

        scrollListTo(400);
        await user.click(screen.getByTestId('mini-bili-card-open'));
        await screen.findByTestId('mini-bili-video-page');
        // 播放页从顶部开始
        expect(scroller().scrollTop).toBe(0);

        await user.click(screen.getByTestId('mini-bili-video-back'));

        expect(await screen.findByTestId('mini-bili-grid')).toBeTruthy();
        expect(screen.queryByTestId('mini-bili-video-page')).toBeNull();
        expect(scroller().scrollTop).toBe(400);
    });

    it('详情接口报错时在播放页里显示 B 站自己的说明', async () => {
        const user = userEvent.setup();
        mocks.biliVideoDetail.mockRejectedValue(
            new Error('bili:api_error: 视频不存在')
        );

        renderPage();
        await selectRecommendTab();
        await screen.findByTestId('mini-bili-card');
        await user.click(screen.getByTestId('mini-bili-card-open'));

        const error = await screen.findByTestId('mini-bili-video-error');
        expect(error.textContent).toContain('视频不存在');
    });

    it('「下载」菜单列出清晰度，未登录时 720P 以上置灰并写明原因', async () => {
        const user = userEvent.setup();
        renderPage();
        await selectRecommendTab();
        await screen.findByTestId('mini-bili-card');
        await user.click(screen.getByTestId('mini-bili-card-open'));
        await screen.findByTestId('bili-player-video');

        await user.click(screen.getByTestId('mini-bili-video-download'));

        const menu = await screen.findByTestId('mini-bili-download-menu');
        expect(mocks.biliPlayUrls).toHaveBeenCalledWith({
            bvid: 'BV1one',
            cid: 11,
            dash: true,
            quality: null
        });
        const hd = within(menu).getByTestId('mini-bili-download-quality-80');
        expect(hd).toHaveProperty('disabled', true);
        expect(hd.textContent).toContain(
            'view.mini_bili.quality_login_required'
        );
        const sd = within(menu).getByTestId('mini-bili-download-quality-64');
        expect(sd).toHaveProperty('disabled', false);
        // 既没有分流也不是直链档：置灰并写「暂无该清晰度」
        const low = within(menu).getByTestId('mini-bili-download-quality-32');
        expect(low).toHaveProperty('disabled', true);
        expect(low.textContent).toContain('view.mini_bili.quality_unavailable');
    });

    it('选有分流的清晰度起合并任务，并在完成后给出上传入口', async () => {
        const user = userEvent.setup();
        renderPage();
        await selectRecommendTab();
        await screen.findByTestId('mini-bili-card');
        await user.click(screen.getByTestId('mini-bili-card-open'));
        await screen.findByTestId('bili-player-video');

        await user.click(screen.getByTestId('mini-bili-video-download'));
        const menu = await screen.findByTestId('mini-bili-download-menu');
        await user.click(
            within(menu).getByTestId('mini-bili-download-quality-64')
        );

        await waitFor(() =>
            expect(mediaToolMocks.startJob).toHaveBeenCalledWith({
                kind: 'merge_dash',
                videoUrl: 'https://cdn/h264-720.mp4',
                audioUrl: 'https://cdn/audio.m4s',
                referer: 'https://www.bilibili.com/',
                fileName: '推荐视频标题.mp4'
            })
        );
        await waitFor(() =>
            expect(screen.getByTestId('media-job-indicator')).toBeTruthy()
        );
        expect(
            screen.queryByTestId('mini-bili-video-upload-public')
        ).toBeNull();

        act(() => {
            eventMocks.emit(
                'media-job-progress',
                mediaJob({
                    status: 'completed',
                    stage: 'completed',
                    progress: 1,
                    outputPath: 'C:/dl/推荐视频标题.mp4',
                    outputUrl: 'http://127.0.0.1:8787/推荐视频标题.mp4'
                })
            );
        });

        await waitFor(() =>
            expect(
                screen.getByTestId('mini-bili-video-upload-public')
            ).toBeTruthy()
        );
        expect(screen.getByTestId('media-job-copy-local-link')).toBeTruthy();

        await user.click(screen.getByTestId('mini-bili-video-upload-public'));

        await waitFor(() =>
            expect(mediaToolMocks.startJob).toHaveBeenLastCalledWith({
                kind: 'upload_public',
                path: 'C:/dl/推荐视频标题.mp4'
            })
        );
    });

    it('没有分流但等于直链档位时走下载管理', async () => {
        const user = userEvent.setup();
        mocks.biliPlayUrls.mockImplementation(
            async (input: { dash?: boolean }) =>
                input.dash
                    ? playUrls({
                          durl: [],
                          acceptQuality: [64],
                          acceptDescription: ['720P 高清'],
                          dashQualityIds: []
                      })
                    : playUrls()
        );

        renderPage();
        await selectRecommendTab();
        await screen.findByTestId('mini-bili-card');
        await user.click(screen.getByTestId('mini-bili-card-open'));
        await screen.findByTestId('bili-player-video');

        await user.click(screen.getByTestId('mini-bili-video-download'));
        const menu = await screen.findByTestId('mini-bili-download-menu');
        await user.click(
            within(menu).getByTestId('mini-bili-download-quality-64')
        );

        await waitFor(() =>
            expect(mocks.startDownload).toHaveBeenCalledWith({
                url: 'https://cdn/video.mp4',
                fileName: '推荐视频标题.mp4',
                referer: 'https://www.bilibili.com/'
            })
        );
        expect(mediaToolMocks.startJob).not.toHaveBeenCalled();
        await waitFor(() =>
            expect(toastMocks.add).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: 'info',
                    title: 'view.freegg_video.download_started'
                })
            )
        );
    });

    it('直播分区：分区筛选、房间卡片与三个动作', async () => {
        const user = userEvent.setup();
        renderPage();
        await selectRecommendTab();
        await screen.findByTestId('mini-bili-card');

        await user.click(screen.getByTestId('mini-bili-section-live'));

        const grid = await screen.findByTestId('mini-bili-live-grid');
        expect(grid.textContent).toContain('直播间标题');
        expect(grid.textContent).toContain('主播甲');
        expect(mocks.biliLiveRooms).toHaveBeenLastCalledWith({
            areaId: 0,
            page: 1,
            sort: 'online'
        });

        // 选中父分区后出现子分区一行，并按父分区 id 重新拉
        await user.click(screen.getByTestId('mini-bili-live-area-1'));
        expect(
            await screen.findByTestId('mini-bili-live-sub-area-11')
        ).toBeTruthy();
        await waitFor(() => {
            expect(mocks.biliLiveRooms).toHaveBeenLastCalledWith({
                areaId: 1,
                page: 1,
                sort: 'online'
            });
        });

        await user.click(screen.getByTestId('mini-bili-live-sort-live_time'));
        await waitFor(() => {
            expect(mocks.biliLiveRooms).toHaveBeenLastCalledWith({
                areaId: 1,
                page: 1,
                sort: 'live_time'
            });
        });

        // 复制稳定播放链接
        await user.click(screen.getByTestId('mini-bili-room-copy'));
        await waitFor(() => {
            expect(mocks.copyTextToClipboard).toHaveBeenCalledWith(
                'https://api.freegg.top/api/bili/live?room=7734200',
                expect.anything()
            );
        });

        // 在浏览器中打开
        await user.click(screen.getByTestId('mini-bili-room-open'));
        expect(mocks.openExternalLink).toHaveBeenCalledWith(
            'https://live.bilibili.com/7734200'
        );

        // 录制直播
        await user.click(screen.getByTestId('mini-bili-room-record'));
        await waitFor(() =>
            expect(mediaToolMocks.startJob).toHaveBeenCalledWith({
                kind: 'record_live',
                videoUrl: 'https://api.freegg.top/api/bili/live?room=7734200',
                referer: null,
                fileName: '直播间标题'
            })
        );
    });

    it('动态与消息未登录时只有登录行', async () => {
        const user = userEvent.setup();
        renderPage();
        await selectRecommendTab();
        await screen.findByTestId('mini-bili-card');

        await user.click(screen.getByTestId('mini-bili-section-dynamic'));
        expect(
            await screen.findByTestId('mini-bili-login-row-panel')
        ).toBeTruthy();
        expect(screen.queryByTestId('mini-bili-dynamics')).toBeNull();
        expect(mocks.biliDynamics).not.toHaveBeenCalled();

        await user.click(screen.getByTestId('mini-bili-section-message'));
        expect(
            await screen.findByTestId('mini-bili-login-row-panel')
        ).toBeTruthy();
        expect(mocks.biliMessageSummary).not.toHaveBeenCalled();
    });

    it('登录后动态与消息显示内容，动态里的视频进播放页，「返回」回到动态', async () => {
        const user = userEvent.setup();
        mocks.biliSessionGet.mockResolvedValue(loggedInSession);
        renderPage();
        await selectRecommendTab();
        await screen.findByTestId('mini-bili-card');

        await user.click(screen.getByTestId('mini-bili-section-dynamic'));
        const card = await screen.findByTestId('mini-bili-dynamic');
        expect(card.textContent).toContain('动态正文');
        expect(card.textContent).toContain('动态里的视频');
        // 互动数只展示，不提供入口
        const stats = within(card).getByTestId('mini-bili-dynamic-stats');
        expect(stats.textContent).toContain('12');
        expect(stats.querySelectorAll('button')).toHaveLength(0);

        await user.click(screen.getByTestId('mini-bili-dynamic-video'));
        expect(await screen.findByTestId('mini-bili-video-page')).toBeTruthy();
        expect(mocks.biliVideoDetail).toHaveBeenCalledWith({
            bvid: 'BV1dyn'
        });

        await user.click(screen.getByTestId('mini-bili-video-back'));
        expect(await screen.findByTestId('mini-bili-dynamic')).toBeTruthy();

        await user.click(screen.getByTestId('mini-bili-section-message'));
        const item = await screen.findByTestId('mini-bili-message-item');
        expect(item.textContent).toContain('有人回复了你');
        expect(item.textContent).toContain('评论者');
        expect(mocks.biliMessages).toHaveBeenLastCalledWith({
            category: 'reply',
            page: 1
        });
        // 未读角标与私信入口
        expect(
            screen.getByTestId('mini-bili-message-tab-reply').textContent
        ).toContain('2');
        expect(
            screen.getByTestId('mini-bili-message-whisper').textContent
        ).toContain('3');
    });

    it('点 UP 主名字进入 UP 主主页，返回后回到列表', async () => {
        const user = userEvent.setup();
        renderPage();
        await selectRecommendTab();
        await screen.findByTestId('mini-bili-card');

        await user.click(screen.getByTestId('mini-bili-card-author'));

        const panel = await screen.findByTestId('mini-bili-uploader');
        expect(panel.textContent).toContain('UP主甲');
        expect(mocks.biliUploaderVideos).toHaveBeenCalledWith({
            mid: 2,
            page: 1,
            pageSize: 30
        });
        expect(await screen.findByText('UP 主投稿')).toBeTruthy();
        expect(screen.queryByTestId('mini-bili-section-video')).toBeNull();

        await user.click(screen.getByTestId('mini-bili-uploader-open'));
        expect(mocks.openExternalLink).toHaveBeenCalledWith(
            'https://space.bilibili.com/2'
        );

        await user.click(screen.getByTestId('mini-bili-uploader-back'));
        expect(
            await screen.findByTestId('mini-bili-section-video')
        ).toBeTruthy();
    });

    it('UP 主接口被拦时显示错误文案并保留浏览器入口', async () => {
        const user = userEvent.setup();
        mocks.biliUploaderVideos.mockRejectedValue(
            new Error('bili:blocked: 访问被拦截')
        );
        renderPage();
        await selectRecommendTab();
        await screen.findByTestId('mini-bili-card');

        await user.click(screen.getByTestId('mini-bili-card-author'));

        const error = await screen.findByTestId('mini-bili-uploader-error');
        expect(error.textContent).toContain('访问被拦截');

        await user.click(screen.getByTestId('mini-bili-uploader-error-open'));
        expect(mocks.openExternalLink).toHaveBeenCalledWith(
            'https://space.bilibili.com/2'
        );
    });

    it('播放页里点 UP 主名字也能进 UP 主主页', async () => {
        const user = userEvent.setup();
        renderPage();
        await selectRecommendTab();
        await screen.findByTestId('mini-bili-card');
        await user.click(screen.getByTestId('mini-bili-card-open'));
        await screen.findByTestId('bili-player-video');

        await user.click(screen.getByTestId('mini-bili-video-owner'));

        expect(await screen.findByTestId('mini-bili-uploader')).toBeTruthy();
        expect(screen.queryByTestId('mini-bili-video-page')).toBeNull();
    });

    it('往下滚之后出现悬浮控件，刷新换一批并回到顶部', async () => {
        const user = userEvent.setup();
        renderPage();
        await selectRecommendTab();
        await screen.findByTestId('mini-bili-card');

        const scroller = document.querySelector(
            '.vrcx-0-page-scaffold'
        ) as HTMLElement;
        const scrollTo = vi.fn();
        Object.defineProperty(scroller, 'scrollTo', {
            configurable: true,
            value: scrollTo
        });
        Object.defineProperty(scroller, 'scrollTop', {
            configurable: true,
            value: 600,
            writable: true
        });
        act(() => {
            scroller.dispatchEvent(new Event('scroll'));
        });

        const controls = screen.getByTestId('mini-bili-scroll-controls');
        expect(controls).toHaveProperty('dataset.visible', 'true');

        await user.click(screen.getByTestId('mini-bili-refresh-feed'));

        await waitFor(() => {
            expect(mocks.biliRecommend).toHaveBeenLastCalledWith({ page: 2 });
        });
        expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });

        await user.click(screen.getByTestId('mini-bili-back-to-top'));
        expect(scrollTo).toHaveBeenCalledTimes(2);
    });

    it('一键生成 VRChat 播放链接：默认带弹幕，合并 → 烧录 → 上传走完给出公开链接', async () => {
        const user = userEvent.setup();
        let seq = 0;
        mediaToolMocks.startJob.mockImplementation(
            async (input: { kind?: string; fileName?: string }) => {
                seq += 1;
                return mediaJob({
                    id: `chain-${seq}`,
                    kind: input.kind,
                    label: input.fileName ?? ''
                });
            }
        );

        renderPage();
        await selectRecommendTab();
        await screen.findByTestId('mini-bili-card');
        await user.click(screen.getByTestId('mini-bili-card-open'));
        await screen.findByTestId('bili-player-video');

        // 「带弹幕」默认勾上。
        expect(
            screen
                .getByTestId('mini-bili-vrchat-link-danmaku')
                .getAttribute('aria-checked')
        ).toBe('true');

        await user.click(screen.getByTestId('mini-bili-vrchat-link-generate'));

        await waitFor(() =>
            expect(mediaToolMocks.startJob).toHaveBeenCalledWith({
                kind: 'merge_dash',
                videoUrl: 'https://cdn/h264-720.mp4',
                audioUrl: 'https://cdn/audio.m4s',
                referer: 'https://www.bilibili.com/',
                fileName: '推荐视频标题.mp4'
            })
        );
        // 步骤条：当前在第一步。
        expect(
            screen
                .getByTestId('mini-bili-vrchat-link-step-source')
                .getAttribute('data-active')
        ).toBe('true');

        act(() => {
            eventMocks.emit(
                'media-job-progress',
                mediaJob({
                    id: 'chain-1',
                    kind: 'merge_dash',
                    status: 'completed',
                    stage: 'completed',
                    progress: 1,
                    outputPath: 'C:/dl/推荐视频标题.mp4'
                })
            );
        });

        await waitFor(() =>
            expect(mediaToolMocks.startJob).toHaveBeenLastCalledWith({
                kind: 'danmaku_burn',
                inputPath: 'C:/dl/推荐视频标题.mp4',
                cid: 11,
                fileName: '推荐视频标题.弹幕.mp4'
            })
        );
        expect(
            screen
                .getByTestId('mini-bili-vrchat-link-step-danmaku')
                .getAttribute('data-active')
        ).toBe('true');

        act(() => {
            eventMocks.emit(
                'media-job-progress',
                mediaJob({
                    id: 'chain-2',
                    kind: 'danmaku_burn',
                    status: 'completed',
                    stage: 'completed',
                    progress: 1,
                    outputPath: 'C:/dl/推荐视频标题.弹幕.mp4'
                })
            );
        });

        await waitFor(() =>
            expect(mediaToolMocks.startJob).toHaveBeenLastCalledWith({
                kind: 'upload_public',
                path: 'C:/dl/推荐视频标题.弹幕.mp4'
            })
        );

        act(() => {
            eventMocks.emit(
                'media-job-progress',
                mediaJob({
                    id: 'chain-3',
                    kind: 'upload_public',
                    status: 'completed',
                    stage: 'completed',
                    progress: 1,
                    outputUrl: 'https://egg.freegg.top/p/abc.mp4',
                    message: '2026-12-17T12:00:00.000Z'
                })
            );
        });

        const url = await screen.findByTestId('mini-bili-vrchat-link-url');
        expect(url).toHaveProperty('value', 'https://egg.freegg.top/p/abc.mp4');
        expect(
            screen.getByTestId('mini-bili-vrchat-link-valid-until').textContent
        ).toContain('view.media_tools.valid_until');
        expect(
            screen.getByTestId('mini-bili-vrchat-link-hint').textContent
        ).toBe('view.media_tools.vrchat_link_hint');

        await user.click(screen.getByTestId('mini-bili-vrchat-link-copy'));
        expect(mocks.copyTextToClipboard).toHaveBeenCalledWith(
            'https://egg.freegg.top/p/abc.mp4',
            expect.anything()
        );
        expect(mediaToolMocks.startJob).toHaveBeenCalledTimes(3);
    });

    it('关掉「带弹幕」后合并完成直接上传', async () => {
        const user = userEvent.setup();
        let seq = 0;
        mediaToolMocks.startJob.mockImplementation(
            async (input: { kind?: string; fileName?: string }) => {
                seq += 1;
                return mediaJob({
                    id: `chain-${seq}`,
                    kind: input.kind,
                    label: input.fileName ?? ''
                });
            }
        );

        renderPage();
        await selectRecommendTab();
        await screen.findByTestId('mini-bili-card');
        await user.click(screen.getByTestId('mini-bili-card-open'));
        await screen.findByTestId('bili-player-video');

        await user.click(screen.getByTestId('mini-bili-vrchat-link-danmaku'));
        expect(
            screen
                .getByTestId('mini-bili-vrchat-link-danmaku')
                .getAttribute('aria-checked')
        ).toBe('false');
        await user.click(screen.getByTestId('mini-bili-vrchat-link-generate'));

        await waitFor(() =>
            expect(mediaToolMocks.startJob).toHaveBeenCalledTimes(1)
        );
        // 不带弹幕时步骤条只有两步。
        expect(
            screen.queryByTestId('mini-bili-vrchat-link-step-danmaku')
        ).toBeNull();

        act(() => {
            eventMocks.emit(
                'media-job-progress',
                mediaJob({
                    id: 'chain-1',
                    kind: 'merge_dash',
                    status: 'completed',
                    stage: 'completed',
                    progress: 1,
                    outputPath: 'C:/dl/推荐视频标题.mp4'
                })
            );
        });

        await waitFor(() =>
            expect(mediaToolMocks.startJob).toHaveBeenLastCalledWith({
                kind: 'upload_public',
                path: 'C:/dl/推荐视频标题.mp4'
            })
        );
    });

    it('一键生成失败时停在报错上，「重试」从失败的那一步继续', async () => {
        const user = userEvent.setup();
        let seq = 0;
        mediaToolMocks.startJob.mockImplementation(
            async (input: { kind?: string; fileName?: string }) => {
                seq += 1;
                return mediaJob({
                    id: `chain-${seq}`,
                    kind: input.kind,
                    label: input.fileName ?? ''
                });
            }
        );

        renderPage();
        await selectRecommendTab();
        await screen.findByTestId('mini-bili-card');
        await user.click(screen.getByTestId('mini-bili-card-open'));
        await screen.findByTestId('bili-player-video');
        await user.click(screen.getByTestId('mini-bili-vrchat-link-generate'));
        await waitFor(() =>
            expect(mediaToolMocks.startJob).toHaveBeenCalledTimes(1)
        );

        act(() => {
            eventMocks.emit(
                'media-job-progress',
                mediaJob({
                    id: 'chain-1',
                    kind: 'merge_dash',
                    status: 'failed',
                    stage: 'failed',
                    message: '合并失败'
                })
            );
        });

        const error = await screen.findByTestId('mini-bili-vrchat-link-error');
        expect(error.textContent).toContain('合并失败');
        expect(mediaToolMocks.startJob).toHaveBeenCalledTimes(1);

        await user.click(screen.getByTestId('mini-bili-vrchat-link-retry'));
        await waitFor(() =>
            expect(mediaToolMocks.startJob).toHaveBeenCalledTimes(2)
        );
        expect(mediaToolMocks.startJob).toHaveBeenLastCalledWith(
            expect.objectContaining({ kind: 'merge_dash' })
        );
    });

    it('直播：顶部提示复制链接，房间卡片的主操作是「复制播放链接」', async () => {
        const user = userEvent.setup();
        renderPage();
        await selectRecommendTab();
        await screen.findByTestId('mini-bili-card');
        await user.click(screen.getByTestId('mini-bili-section-live'));

        expect(
            (await screen.findByTestId('mini-bili-live-hint')).textContent
        ).toBe('view.mini_bili.live_vrchat_hint');
        const copy = screen.getByTestId('mini-bili-room-copy');
        expect(copy.textContent).toContain('view.mini_bili.copy_play_link');
        expect(
            screen.getByTestId('mini-bili-room-record').textContent
        ).toContain('view.media_tools.record_live');
        expect(screen.getByTestId('mini-bili-room-open').textContent).toContain(
            'view.mini_bili.open_in_browser'
        );
    });

    it('直播：点「观看直播」进观看页，「返回」回到列表并还原之前滚到的位置', async () => {
        const user = userEvent.setup();
        renderPage();
        await selectRecommendTab();
        await screen.findByTestId('mini-bili-card');
        await user.click(screen.getByTestId('mini-bili-section-live'));
        await screen.findByTestId('mini-bili-live-grid');

        scrollListTo(300);
        await user.click(screen.getByTestId('mini-bili-room-watch'));

        const page = await screen.findByTestId('mini-bili-live-room');
        expect(page.textContent).toContain('直播间标题');
        expect(page.textContent).toContain('主播甲');
        // 列表让位给观看页
        expect(screen.queryByTestId('mini-bili-live-grid')).toBeNull();
        expect(scroller().scrollTop).toBe(0);

        const video = await screen.findByTestId('mini-bili-live-player-video');
        expect(video).toHaveProperty('src', 'https://cdn/live.m3u8');
        expect(mocks.biliLivePlayUrl).toHaveBeenCalledWith(7734200, null);
        expect(mocks.biliLiveDanmakuStart).toHaveBeenCalledWith(7734200);

        await user.click(screen.getByTestId('mini-bili-live-room-back'));

        expect(await screen.findByTestId('mini-bili-live-grid')).toBeTruthy();
        expect(screen.queryByTestId('mini-bili-live-room')).toBeNull();
        expect(scroller().scrollTop).toBe(300);
        expect(mocks.biliLiveDanmakuStop).toHaveBeenCalledWith(7734200);
    });

    it('直播搜索：关键词搜出房间，空结果有提示，换分区退出搜索', async () => {
        const user = userEvent.setup();
        mocks.biliLiveSearch.mockResolvedValue({
            hasMore: false,
            rooms: [
                {
                    ...liveRoom,
                    roomId: 99,
                    title: '搜到的直播间',
                    uname: '主播乙'
                }
            ]
        });

        renderPage();
        await selectRecommendTab();
        await screen.findByTestId('mini-bili-card');
        await user.click(screen.getByTestId('mini-bili-section-live'));
        await screen.findByTestId('mini-bili-live-grid');

        await user.type(
            screen.getByTestId('mini-bili-live-search-input'),
            '虚拟主播'
        );
        await user.click(screen.getByTestId('mini-bili-live-search-submit'));

        const grid = await screen.findByTestId('mini-bili-live-search-grid');
        expect(grid.textContent).toContain('搜到的直播间');
        expect(mocks.biliLiveSearch).toHaveBeenLastCalledWith({
            keyword: '虚拟主播',
            page: 1
        });
        // 搜索时排序不适用：分区列表的网格让位给搜索结果。
        expect(screen.queryByTestId('mini-bili-live-grid')).toBeNull();

        // 换分区：退出搜索，回到分区列表。
        await user.click(screen.getByTestId('mini-bili-live-area-1'));
        await waitFor(() =>
            expect(screen.getByTestId('mini-bili-live-grid')).toBeTruthy()
        );
        expect(screen.queryByTestId('mini-bili-live-search-grid')).toBeNull();
        expect(
            (
                screen.getByTestId(
                    'mini-bili-live-search-input'
                ) as HTMLInputElement
            ).value
        ).toBe('');
    });

    it('直播搜索：回车提交，空结果显示提示，出错时给出「重试」', async () => {
        const user = userEvent.setup();
        mocks.biliLiveSearch.mockResolvedValue({ hasMore: false, rooms: [] });

        renderPage();
        await selectRecommendTab();
        await screen.findByTestId('mini-bili-card');
        await user.click(screen.getByTestId('mini-bili-section-live'));
        await screen.findByTestId('mini-bili-live-grid');

        await user.type(
            screen.getByTestId('mini-bili-live-search-input'),
            '没有结果{Enter}'
        );
        expect(
            await screen.findByTestId('mini-bili-live-search-empty')
        ).toBeTruthy();
        expect(mocks.biliLiveSearch).toHaveBeenLastCalledWith({
            keyword: '没有结果',
            page: 1
        });

        mocks.biliLiveSearch.mockRejectedValueOnce(new Error('搜索太频繁'));
        await user.clear(screen.getByTestId('mini-bili-live-search-input'));
        await user.type(
            screen.getByTestId('mini-bili-live-search-input'),
            '甲{Enter}'
        );

        const error = await screen.findByTestId('mini-bili-live-search-error');
        expect(error.textContent).toContain('搜索太频繁');

        mocks.biliLiveSearch.mockResolvedValue({
            hasMore: false,
            rooms: [liveRoom]
        });
        await user.click(screen.getByTestId('mini-bili-live-search-retry'));
        const grid = await screen.findByTestId('mini-bili-live-search-grid');
        expect(grid.textContent).toContain('直播间标题');
        expect(mocks.biliLiveSearch).toHaveBeenLastCalledWith({
            keyword: '甲',
            page: 1
        });
    });
    it('VRChat 运行时自动暂停：不挂载会话组件，立即恢复只对本次游戏会话生效', async () => {
        useRuntimeStore.getState().setGameState({ isGameRunning: true });
        renderPage();

        expect(screen.getByTestId('media-auto-paused-bili')).toBeTruthy();
        expect(screen.queryByTestId('mini-bili-login-row')).toBeNull();
        expect(mocks.biliSessionGet).not.toHaveBeenCalled();
        // 占位页内就有后台播放开关和「立即恢复」按钮。
        expect(
            screen.getByTestId('bili-placeholder-background-playback')
        ).toBeTruthy();

        await userEvent
            .setup()
            .click(screen.getByTestId('media-auto-pause-resume-bili'));
        await screen.findByTestId('mini-bili-login-row');
        expect(screen.queryByTestId('media-auto-paused-bili')).toBeNull();
        expect(useMediaAutoPauseStore.getState().sessionResumed.bili).toBe(
            true
        );
        expect(useMediaAutoPauseStore.getState().backgroundPlayback).toBe(
            false
        );
    });

    it('退出 VRChat 后回到原视频页并显示「已恢复」，点播放才重新拉播放地址', async () => {
        mocks.biliSessionGet.mockResolvedValue(loggedInSession);
        const playSpy = vi
            .spyOn(HTMLMediaElement.prototype, 'play')
            .mockResolvedValue(undefined);
        renderPage();
        await selectRecommendTab();
        await screen.findByTestId('mini-bili-card');
        await userEvent
            .setup()
            .click(screen.getByTestId('mini-bili-card-open'));
        await screen.findByTestId('mini-bili-video-page');
        await waitFor(() => expect(mocks.biliPlayUrls).toHaveBeenCalled());
        const detailCalls = mocks.biliVideoDetail.mock.calls.length;
        const playUrlCalls = mocks.biliPlayUrls.mock.calls.length;

        act(() => {
            useRuntimeStore.getState().setGameState({ isGameRunning: true });
        });
        expect(
            await screen.findByTestId('media-auto-paused-bili')
        ).toBeTruthy();
        expect(screen.queryByTestId('mini-bili-video-page')).toBeNull();

        act(() => {
            useRuntimeStore.getState().setGameState({ isGameRunning: false });
        });
        expect(
            await screen.findByTestId('mini-bili-restored-prompt')
        ).toBeTruthy();
        // 还未点「播放」：不重新请求详情与播放地址，也不挂播放器。
        expect(mocks.biliVideoDetail.mock.calls.length).toBe(detailCalls);
        expect(mocks.biliPlayUrls.mock.calls.length).toBe(playUrlCalls);
        expect(screen.queryByTestId('mini-bili-video-page')).toBeNull();

        await userEvent
            .setup()
            .click(screen.getByTestId('mini-bili-restored-play'));
        await screen.findByTestId('mini-bili-video-page');
        await waitFor(() =>
            expect(mocks.biliPlayUrls.mock.calls.length).toBeGreaterThan(
                playUrlCalls
            )
        );
        expect(mocks.biliVideoDetail.mock.calls.length).toBeGreaterThan(
            detailCalls
        );
        playSpy.mockRestore();
    });
});
