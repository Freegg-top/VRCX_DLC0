// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PropsWithChildren, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MediaJob } from '@/features/media-tools/mediaToolsRepository';
import type { MediaDownloadJob } from '@/platform/tauri/bindings';

const apiMocks = vi.hoisted(() => ({
    freeggGet: vi.fn(),
    freeggPost: vi.fn()
}));

const serviceMocks = vi.hoisted(() => ({
    copyTextToClipboard: vi.fn(),
    openExternalLink: vi.fn()
}));

const repoMocks = vi.hoisted(() => ({
    startDownload: vi.fn(),
    cancelDownload: vi.fn(),
    resumeDownload: vi.fn(),
    revealDownload: vi.fn(),
    getServerUrlFor: vi.fn(),
    upsertHistory: vi.fn()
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

vi.mock('@/features/freegg-parse/freeggApiRepository', () => ({
    freeggGet: apiMocks.freeggGet,
    freeggPost: apiMocks.freeggPost,
    freeggUrl: (path: string) => `https://api.freegg.top${path}`
}));

vi.mock('@/features/media-library/mediaTransferRepository', () => repoMocks);

vi.mock('@/features/media-tools/mediaToolsRepository', () => mediaToolMocks);

vi.mock('@/platform/tauri/events', () => ({
    onTauriEvent: eventMocks.onTauriEvent
}));

vi.mock('@/services/toastService', () => ({
    toast: toastMocks
}));

vi.mock('@/services/clipboardService', () => ({
    copyTextToClipboard: serviceMocks.copyTextToClipboard
}));

vi.mock('@/services/entityMediaService', () => ({
    openExternalLink: serviceMocks.openExternalLink
}));

// base-ui 的下拉在 jsdom 里点不开，这里换成原生 <select>，只测「换分P会重新解析」。
vi.mock('@/ui/shadcn/select', () => ({
    Select: ({
        value,
        disabled,
        onValueChange,
        children
    }: PropsWithChildren<{
        value?: string;
        disabled?: boolean;
        onValueChange?: (value: string) => void;
    }>) => (
        <select
            data-testid="video-live-parse-page-select"
            value={value}
            disabled={disabled}
            onChange={(event) => onValueChange?.(event.target.value)}
        >
            {children}
        </select>
    ),
    SelectTrigger: () => null,
    SelectValue: () => null,
    SelectContent: ({ children }: PropsWithChildren) => <>{children}</>,
    SelectGroup: ({ children }: PropsWithChildren) => <>{children}</>,
    SelectItem: ({
        value,
        children
    }: PropsWithChildren<{ value: string }>): ReactNode => (
        <option value={value}>{children}</option>
    )
}));

import VideoLiveParsePage from './VideoLiveParsePage';

function ok(data: unknown) {
    return { success: true, data };
}

function typeInput(value: string) {
    fireEvent.change(screen.getByTestId('video-live-parse-input'), {
        target: { value }
    });
}

function clickSubmit() {
    fireEvent.click(screen.getByTestId('video-live-parse-submit'));
}

function videoSrc() {
    return document.querySelector('video')?.getAttribute('src');
}

function mediaJob(overrides: Partial<MediaJob> = {}): MediaJob {
    return {
        id: 'job-1',
        kind: 'merge_dash',
        label: 'Never Gonna Give You Up.mp4',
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

const biliVideoData = {
    bvid: 'BV1GJ411x7h7',
    title: 'Never Gonna Give You Up',
    cover: 'https://i1.hdslb.com/cover.jpg',
    owner: '索尼音乐中国',
    duration: 213,
    pages: [
        { page: 1, part: '正片', cid: 137649199, duration: 213 },
        { page: 2, part: '花絮', cid: 137649200, duration: 30 }
    ],
    currentCid: 137649199,
    quality: 64,
    qualityLabel: '720P',
    play: {
        url: 'https://cn.bilivideo.com/part1.mp4?sign=abc',
        size: 51973319,
        remoteProxy: 'https://proxy/part1'
    }
};

beforeEach(() => {
    apiMocks.freeggGet.mockReset();
    apiMocks.freeggPost.mockReset();
    serviceMocks.copyTextToClipboard.mockReset();
    serviceMocks.openExternalLink.mockReset();
    for (const mock of Object.values(repoMocks)) {
        mock.mockReset();
    }
    repoMocks.upsertHistory.mockResolvedValue({ id: 1 });
    toastMocks.add.mockReset();
    toastMocks.close.mockReset();
    eventMocks.handlers.clear();
    eventMocks.onTauriEvent.mockClear();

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
    mediaToolMocks.getBiliSession.mockResolvedValue({
        loggedIn: true,
        uid: 1,
        uname: '小明',
        face: null,
        vip: false,
        level: 6
    });
    mediaToolMocks.getBiliDash.mockResolvedValue({
        video: [
            {
                id: 80,
                baseUrl: 'https://cdn/h264-1080.mp4',
                base_url: null,
                bandwidth: 2_000_000,
                width: 1920,
                height: 1080,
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
    window.location.hash = '';
});

afterEach(() => {
    cleanup();
    window.location.hash = '';
});

describe('VideoLiveParsePage 骨架', () => {
    it('渲染标题、说明与空态', () => {
        render(<VideoLiveParsePage />);

        expect(screen.getByText('view.freegg_parse.video_title')).toBeTruthy();
        expect(
            screen.getByText('view.freegg_parse.video_description')
        ).toBeTruthy();
        expect(screen.getByText('view.freegg_video.empty_title')).toBeTruthy();
        expect(apiMocks.freeggGet).not.toHaveBeenCalled();
    });

    it('「在网站中打开」交给系统浏览器', () => {
        render(<VideoLiveParsePage />);
        fireEvent.click(screen.getByTestId('video-live-parse-open-website'));

        expect(serviceMocks.openExternalLink).toHaveBeenCalledWith(
            'https://egg.freegg.top/#/bili'
        );
    });
});

describe('VideoLiveParsePage B 站点播', () => {
    it('渲染结果卡片并可按分P重新解析', async () => {
        apiMocks.freeggPost
            .mockResolvedValueOnce(ok(biliVideoData))
            .mockResolvedValueOnce(
                ok({
                    ...biliVideoData,
                    currentCid: 137649200,
                    play: {
                        url: 'https://cn.bilivideo.com/part2.mp4?sign=def',
                        size: null,
                        remoteProxy: null
                    }
                })
            );

        render(<VideoLiveParsePage />);
        typeInput('BV1GJ411x7h7');
        clickSubmit();

        await waitFor(() =>
            expect(apiMocks.freeggPost).toHaveBeenCalledWith(
                '/api/bili/parse',
                { input: 'BV1GJ411x7h7', cid: null },
                false
            )
        );
        expect(screen.getByText('Never Gonna Give You Up')).toBeTruthy();
        expect(screen.getByText('索尼音乐中国')).toBeTruthy();
        expect(screen.getByText('3:33')).toBeTruthy();
        expect(screen.getByText('49.6 MB')).toBeTruthy();
        expect(screen.getByText('720P')).toBeTruthy();
        expect(videoSrc()).toBe('https://cn.bilivideo.com/part1.mp4?sign=abc');
        expect(
            screen.getByText('view.freegg_video.direct_link_temporary')
        ).toBeTruthy();

        const select = screen.getByTestId(
            'video-live-parse-page-select'
        ) as HTMLSelectElement;
        expect([...select.options].map((option) => option.textContent)).toEqual(
            ['P1 正片', 'P2 花絮']
        );

        fireEvent.change(select, { target: { value: '137649200' } });

        await waitFor(() =>
            expect(apiMocks.freeggPost).toHaveBeenLastCalledWith(
                '/api/bili/parse',
                { input: 'BV1GJ411x7h7', cid: 137649200 },
                false
            )
        );
        await waitFor(() =>
            expect(videoSrc()).toBe(
                'https://cn.bilivideo.com/part2.mp4?sign=def'
            )
        );
        expect(screen.getByText('—')).toBeTruthy();
    });

    it('只有一P时不显示分P选择器', async () => {
        apiMocks.freeggPost.mockResolvedValueOnce(
            ok({
                ...biliVideoData,
                pages: [biliVideoData.pages[0]]
            })
        );
        render(<VideoLiveParsePage />);
        typeInput('BV1GJ411x7h7');
        clickSubmit();

        await waitFor(() =>
            expect(screen.getByText('Never Gonna Give You Up')).toBeTruthy()
        );
        expect(screen.queryByTestId('video-live-parse-page-select')).toBeNull();
    });

    it('「复制直链」复制的是播放地址', async () => {
        apiMocks.freeggPost.mockResolvedValueOnce(ok(biliVideoData));
        render(<VideoLiveParsePage />);
        typeInput('BV1GJ411x7h7');
        clickSubmit();
        await waitFor(() =>
            expect(screen.getByTestId('video-live-parse-copy')).toBeTruthy()
        );

        fireEvent.click(screen.getByTestId('video-live-parse-copy'));
        expect(serviceMocks.copyTextToClipboard).toHaveBeenCalledWith(
            'https://cn.bilivideo.com/part1.mp4?sign=abc',
            {
                successMessage: 'view.freegg_parse.copied',
                errorMessage: 'view.freegg_parse.copy_failed'
            }
        );
    });
});

describe('VideoLiveParsePage 直播', () => {
    it('B 站未开播：显示未开播徽标，不给复制按钮', async () => {
        apiMocks.freeggGet.mockResolvedValueOnce(
            ok({
                roomId: '7734200',
                title: '【预告】今晚 8 点',
                owner: '哔哩哔哩英雄联盟赛事',
                areaName: '游戏赛事',
                liveStatus: 0,
                live: false,
                qn: null,
                qnLabel: null,
                streamError: null,
                stableUrl: '/api/bili/live?room=7734200'
            })
        );

        render(<VideoLiveParsePage />);
        typeInput('https://live.bilibili.com/7734200');
        clickSubmit();

        await waitFor(() =>
            expect(apiMocks.freeggGet).toHaveBeenCalledWith(
                '/api/bili/live/info?room=https%3A%2F%2Flive.bilibili.com%2F7734200',
                false
            )
        );
        expect(screen.getByText('【预告】今晚 8 点')).toBeTruthy();
        expect(screen.getByText('游戏赛事')).toBeTruthy();
        expect(screen.getByText('view.freegg_video.not_live')).toBeTruthy();
        expect(screen.queryByTestId('video-live-parse-copy')).toBeNull();
    });

    it('B 站轮播：额外标出轮播', async () => {
        apiMocks.freeggGet.mockResolvedValueOnce(
            ok({
                roomId: '7734200',
                title: '轮播间',
                owner: 'UP',
                areaName: '虚拟主播',
                liveStatus: 2,
                live: false,
                streamError: '直播流获取失败',
                stableUrl: '/api/bili/live?room=7734200'
            })
        );

        render(<VideoLiveParsePage />);
        typeInput('7734200');
        fireEvent.click(screen.getByTestId('video-live-parse-mode-live'));
        clickSubmit();

        await waitFor(() =>
            expect(screen.getByText('view.freegg_video.carousel')).toBeTruthy()
        );
        expect(screen.getByText('直播流获取失败')).toBeTruthy();
    });

    it('B 站直播中：显示清晰度与可复制的稳定地址', async () => {
        apiMocks.freeggGet.mockResolvedValueOnce(
            ok({
                roomId: '7734200',
                title: '【预告】19号16点GBS vs PIG',
                owner: '哔哩哔哩英雄联盟赛事',
                areaName: '游戏赛事',
                liveStatus: 1,
                live: true,
                qn: 250,
                qnLabel: '超清',
                streamError: null,
                stableUrl: '/api/bili/live?room=7734200'
            })
        );

        render(<VideoLiveParsePage />);
        typeInput('https://live.bilibili.com/7734200');
        clickSubmit();

        await waitFor(() => expect(screen.getByText('超清')).toBeTruthy());
        expect(screen.getByTestId('video-live-parse-link').textContent).toBe(
            'https://api.freegg.top/api/bili/live?room=7734200'
        );
        expect(screen.getByText('view.freegg_video.hint_vrchat')).toBeTruthy();
    });

    it('斗鱼：稳定地址按服务端返回的平台与输入拼装', async () => {
        apiMocks.freeggGet.mockResolvedValueOnce(
            ok({
                platform: 'douyu',
                roomId: '9999',
                title: '斗鱼直播 #9999',
                owner: '',
                cover: '',
                live: true,
                status: '直播中',
                streamUrl: 'https://cdn.ttvb.eu.org/douyu/9999',
                note: '',
                input: '9999'
            })
        );

        render(<VideoLiveParsePage />);
        typeInput('https://www.douyu.com/9999');
        clickSubmit();

        await waitFor(() =>
            expect(apiMocks.freeggGet).toHaveBeenCalledWith(
                '/api/live/douyu/room?input=https%3A%2F%2Fwww.douyu.com%2F9999',
                false
            )
        );
        expect(screen.getByText('斗鱼直播 #9999')).toBeTruthy();
        expect(screen.getByText('直播中')).toBeTruthy();
        expect(screen.getByTestId('video-live-parse-link').textContent).toBe(
            'https://api.freegg.top/api/live/douyu/stable?input=9999'
        );
    });

    it('B 站直播中：点「录制直播」用稳定地址起任务并跳到任务页签', async () => {
        apiMocks.freeggGet.mockResolvedValueOnce(
            ok({
                roomId: '7734200',
                title: '【预告】19号16点GBS vs PIG',
                owner: '哔哩哔哩英雄联盟赛事',
                areaName: '游戏赛事',
                liveStatus: 1,
                live: true,
                qn: 250,
                qnLabel: '超清',
                streamError: null,
                stableUrl: '/api/bili/live?room=7734200'
            })
        );

        render(<VideoLiveParsePage />);
        typeInput('https://live.bilibili.com/7734200');
        clickSubmit();

        fireEvent.click(
            await screen.findByTestId('video-live-parse-record-live')
        );

        await waitFor(() =>
            expect(mediaToolMocks.startJob).toHaveBeenCalledWith({
                kind: 'record_live',
                videoUrl: 'https://api.freegg.top/api/bili/live?room=7734200',
                referer: null,
                fileName: '【预告】19号16点GBS vs PIG'
            })
        );
        expect(toastMocks.add).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'info',
                title: 'view.media_tools.job_started',
                actionProps: expect.objectContaining({
                    children: 'view.media_tools.view_jobs'
                })
            })
        );
        expect(window.location.hash).toBe('#/media-library?tab=jobs');
    });

    it('斗鱼直播中：录制用页面上的稳定地址，文件名去掉不能用的字符', async () => {
        apiMocks.freeggGet.mockResolvedValueOnce(
            ok({
                platform: 'douyu',
                roomId: '9999',
                title: '斗鱼/直播: #9999',
                owner: '',
                cover: '',
                live: true,
                status: '直播中',
                streamUrl: 'https://cdn.ttvb.eu.org/douyu/9999',
                note: '',
                input: '9999'
            })
        );

        render(<VideoLiveParsePage />);
        typeInput('https://www.douyu.com/9999');
        clickSubmit();

        fireEvent.click(
            await screen.findByTestId('video-live-parse-record-live')
        );

        await waitFor(() =>
            expect(mediaToolMocks.startJob).toHaveBeenCalledWith({
                kind: 'record_live',
                videoUrl:
                    'https://api.freegg.top/api/live/douyu/stable?input=9999',
                referer: null,
                fileName: '斗鱼直播 #9999'
            })
        );
    });

    it('起录制任务失败时提示错误，不跳走', async () => {
        apiMocks.freeggGet.mockResolvedValueOnce(
            ok({
                platform: 'huya',
                roomId: 'kaerlol',
                title: '虎牙直播间',
                owner: '',
                cover: '',
                live: true,
                status: '直播中',
                streamUrl: null,
                note: '',
                input: 'kaerlol'
            })
        );
        mediaToolMocks.startJob.mockRejectedValue(new Error('直播流已结束'));

        render(<VideoLiveParsePage />);
        typeInput('https://www.huya.com/kaerlol');
        clickSubmit();

        fireEvent.click(
            await screen.findByTestId('video-live-parse-record-live')
        );

        await waitFor(() =>
            expect(toastMocks.add).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: 'error',
                    title: '直播流已结束'
                })
            )
        );
        expect(window.location.hash).toBe('');
    });

    it('未开播与点播结果不给「录制直播」', async () => {
        apiMocks.freeggGet.mockResolvedValueOnce(
            ok({
                roomId: '7734200',
                title: '【预告】今晚 8 点',
                owner: '哔哩哔哩英雄联盟赛事',
                areaName: '游戏赛事',
                liveStatus: 0,
                live: false,
                qn: null,
                qnLabel: null,
                streamError: null,
                stableUrl: '/api/bili/live?room=7734200'
            })
        );
        apiMocks.freeggPost.mockResolvedValueOnce(ok(biliVideoData));

        render(<VideoLiveParsePage />);
        typeInput('https://live.bilibili.com/7734200');
        clickSubmit();
        await waitFor(() =>
            expect(screen.getByText('view.freegg_video.not_live')).toBeTruthy()
        );
        expect(screen.queryByTestId('video-live-parse-record-live')).toBeNull();

        typeInput('BV1GJ411x7h7');
        clickSubmit();
        await waitFor(() =>
            expect(screen.getByText('Never Gonna Give You Up')).toBeTruthy()
        );
        expect(screen.queryByTestId('video-live-parse-record-live')).toBeNull();
    });
});

describe('VideoLiveParsePage 抖音点播', () => {
    it('播放与复制都走网站中转地址，不用直链', async () => {
        apiMocks.freeggGet.mockResolvedValueOnce(
            ok({
                videoId: '7345492945006595379',
                title: '抖音视频标题',
                owner: '抖音作者',
                cover: 'https://p3.douyinpic.com/cover.jpeg',
                duration: 65,
                playUrl: 'https://aweme.snssdk.com/direct.mp4',
                input: 'https://v.douyin.com/iYabc/'
            })
        );

        render(<VideoLiveParsePage />);
        typeInput('https://v.douyin.com/iYabc/');
        clickSubmit();

        await waitFor(() =>
            expect(apiMocks.freeggGet).toHaveBeenCalledWith(
                '/api/live/douyin/video?input=https%3A%2F%2Fv.douyin.com%2FiYabc%2F',
                false
            )
        );
        const relayUrl =
            'https://api.freegg.top/api/live/douyin/vstream?input=https%3A%2F%2Fv.douyin.com%2FiYabc%2F';
        expect(screen.getByText('抖音视频标题')).toBeTruthy();
        expect(screen.getByText('1:05')).toBeTruthy();
        expect(videoSrc()).toBe(relayUrl);
        expect(screen.getByTestId('video-live-parse-link').textContent).toBe(
            relayUrl
        );

        fireEvent.click(screen.getByTestId('video-live-parse-copy'));
        expect(serviceMocks.copyTextToClipboard).toHaveBeenCalledWith(
            relayUrl,
            expect.objectContaining({
                successMessage: 'view.freegg_parse.copied'
            })
        );
    });
});

describe('VideoLiveParsePage 交互', () => {
    it('报错时显示服务端文案', async () => {
        apiMocks.freeggGet.mockRejectedValueOnce(
            new Error('解析太频繁，请一分钟后再试')
        );

        render(<VideoLiveParsePage />);
        typeInput('https://www.douyu.com/9999');
        clickSubmit();

        await waitFor(() =>
            expect(
                screen.getByTestId('video-live-parse-error').textContent
            ).toBe('解析太频繁，请一分钟后再试')
        );
    });

    it('回车提交', async () => {
        apiMocks.freeggGet.mockResolvedValue(ok({ title: 'x' }));
        const user = userEvent.setup();
        render(<VideoLiveParsePage />);

        await user.type(
            screen.getByTestId('video-live-parse-input'),
            'https://www.huya.com/kaerlol{Enter}'
        );

        await waitFor(() =>
            expect(apiMocks.freeggGet).toHaveBeenCalledWith(
                '/api/live/huya/room?input=https%3A%2F%2Fwww.huya.com%2Fkaerlol',
                false
            )
        );
    });

    it('粘贴链接后预选平台，纯房间号保持当前选择', async () => {
        const readText = vi
            .fn()
            .mockResolvedValue('https://www.huya.com/kaerlol');
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { readText }
        });

        render(<VideoLiveParsePage />);
        expect(
            screen
                .getByTestId('video-live-parse-platform-bili')
                .getAttribute('aria-pressed')
        ).toBe('true');

        fireEvent.click(screen.getByTestId('video-live-parse-paste'));
        await waitFor(() =>
            expect(
                screen
                    .getByTestId('video-live-parse-platform-huya')
                    .getAttribute('aria-pressed')
            ).toBe('true')
        );
        expect(
            screen
                .getByTestId('video-live-parse-mode-live')
                .getAttribute('aria-pressed')
        ).toBe('true');

        typeInput('7734200');
        expect(
            screen
                .getByTestId('video-live-parse-platform-huya')
                .getAttribute('aria-pressed')
        ).toBe('true');
    });

    it('加载中禁用解析按钮并显示转圈', async () => {
        let resolvePending: (value: unknown) => void = () => {};
        apiMocks.freeggGet.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    resolvePending = resolve;
                })
        );

        render(<VideoLiveParsePage />);
        typeInput('https://www.douyu.com/9999');
        clickSubmit();

        const submit = screen.getByTestId('video-live-parse-submit');
        await waitFor(() =>
            expect(submit.querySelector('[data-slot="spinner"]')).toBeTruthy()
        );
        expect(
            (submit as HTMLButtonElement).disabled ||
                submit.getAttribute('disabled') !== null
        ).toBe(true);
        expect(screen.getByText('view.freegg_video.parsing')).toBeTruthy();

        await act(async () => {
            resolvePending(ok({ platform: 'douyu', title: '斗鱼间' }));
        });

        await waitFor(() => expect(screen.getByText('斗鱼间')).toBeTruthy());
        expect(screen.queryByText('view.freegg_video.parsing')).toBeNull();
        expect(submit.querySelector('[data-slot="spinner"]')).toBeNull();
    });
});

describe('VideoLiveParsePage 解析历史', () => {
    it('解析成功后写一条历史', async () => {
        apiMocks.freeggPost.mockResolvedValueOnce(ok(biliVideoData));
        render(<VideoLiveParsePage />);
        typeInput('BV1GJ411x7h7');
        clickSubmit();

        await waitFor(() =>
            expect(repoMocks.upsertHistory).toHaveBeenCalledWith(
                expect.objectContaining({
                    kind: 'video',
                    platform: 'bili',
                    itemKey: 'BV1GJ411x7h7',
                    input: 'BV1GJ411x7h7',
                    title: 'Never Gonna Give You Up'
                })
            )
        );
    });
});

describe('VideoLiveParsePage 下载', () => {
    function downloadJob(
        overrides: Partial<MediaDownloadJob> = {}
    ): MediaDownloadJob {
        return {
            id: 'dl-1',
            url: 'https://cn.bilivideo.com/part1.mp4?sign=abc',
            fileName: 'Never Gonna Give You Up.mp4',
            targetPath: 'C:/dl/Never Gonna Give You Up.mp4',
            totalBytes: 2097152,
            receivedBytes: 0,
            status: 'queued',
            error: null,
            createdAt: 1,
            bytesPerSecond: null,
            ...overrides
        };
    }

    async function parseBiliVideo() {
        apiMocks.freeggPost.mockResolvedValueOnce(ok(biliVideoData));
        render(<VideoLiveParsePage />);
        typeInput('BV1GJ411x7h7');
        clickSubmit();
        await waitFor(() =>
            expect(screen.getByTestId('video-live-parse-download')).toBeTruthy()
        );
    }

    async function startDownload() {
        repoMocks.startDownload.mockResolvedValue(downloadJob());
        fireEvent.click(screen.getByTestId('video-live-parse-download'));
        await waitFor(() =>
            expect(
                screen.getByTestId('video-live-parse-download-progress')
            ).toBeTruthy()
        );
    }

    it('B 站点播：点「下载」用直链起任务，带 B 站 Referer', async () => {
        await parseBiliVideo();
        repoMocks.startDownload.mockResolvedValue(downloadJob());

        fireEvent.click(screen.getByTestId('video-live-parse-download'));

        await waitFor(() =>
            expect(repoMocks.startDownload).toHaveBeenCalledWith({
                url: 'https://cn.bilivideo.com/part1.mp4?sign=abc',
                fileName: 'Never Gonna Give You Up.mp4',
                referer: 'https://www.bilibili.com/'
            })
        );
        await waitFor(() =>
            expect(toastMocks.add).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: 'info',
                    title: 'view.freegg_video.download_started'
                })
            )
        );
    });

    it('下载中显示进度与「取消」', async () => {
        await parseBiliVideo();
        await startDownload();

        act(() => {
            eventMocks.emit(
                'media-download-progress',
                downloadJob({
                    status: 'downloading',
                    receivedBytes: 1048576,
                    bytesPerSecond: 524288
                })
            );
        });

        await waitFor(() =>
            expect(screen.getByText('1.0 MB / 2.0 MB')).toBeTruthy()
        );
        expect(screen.getByText('512 KB/s')).toBeTruthy();
        expect(screen.getByText('view.freegg_video.downloading')).toBeTruthy();
        expect(screen.queryByTestId('video-live-parse-download')).toBeNull();

        repoMocks.cancelDownload.mockResolvedValue(
            downloadJob({ status: 'cancelled' })
        );
        fireEvent.click(screen.getByTestId('video-live-parse-download-cancel'));

        await waitFor(() =>
            expect(repoMocks.cancelDownload).toHaveBeenCalledWith('dl-1')
        );
        // 取消后回到「下载」按钮。
        await waitFor(() =>
            expect(screen.getByTestId('video-live-parse-download')).toBeTruthy()
        );
    });

    it('完成后提示成功，并给出「打开文件夹」与「复制本机链接」', async () => {
        await parseBiliVideo();
        await startDownload();

        act(() => {
            eventMocks.emit(
                'media-download-progress',
                downloadJob({
                    status: 'completed',
                    receivedBytes: 2097152,
                    bytesPerSecond: null
                })
            );
        });

        await waitFor(() =>
            expect(toastMocks.add).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: 'success',
                    title: 'view.freegg_video.download_done'
                })
            )
        );
        const options = toastMocks.add.mock.calls.at(-1)?.[0];
        expect(options.actionProps.children).toBe(
            'view.media_library.open_folder'
        );
        options.actionProps.onClick();
        expect(repoMocks.revealDownload).toHaveBeenCalledWith('dl-1');

        repoMocks.getServerUrlFor.mockResolvedValue(
            'http://127.0.0.1:8787/m/token/Never Gonna Give You Up.mp4'
        );
        fireEvent.click(screen.getByTestId('video-live-parse-copy-local-link'));

        await waitFor(() =>
            expect(repoMocks.getServerUrlFor).toHaveBeenCalledWith(
                'Never Gonna Give You Up.mp4'
            )
        );
        await waitFor(() =>
            expect(serviceMocks.copyTextToClipboard).toHaveBeenCalledWith(
                'http://127.0.0.1:8787/m/token/Never Gonna Give You Up.mp4',
                {
                    successMessage: 'view.freegg_parse.copied',
                    errorMessage: 'view.freegg_parse.copy_failed'
                }
            )
        );
    });

    it('失败时弹出带原因的错误提示', async () => {
        await parseBiliVideo();
        await startDownload();

        act(() => {
            eventMocks.emit(
                'media-download-progress',
                downloadJob({ status: 'failed', error: '连接被重置' })
            );
        });

        await waitFor(() =>
            expect(toastMocks.add).toHaveBeenCalledWith({
                type: 'error',
                title: 'view.freegg_video.download_failed',
                description: '连接被重置'
            })
        );
    });

    it('起任务失败时弹出错误提示', async () => {
        await parseBiliVideo();
        repoMocks.startDownload.mockRejectedValue(new Error('磁盘已满'));

        fireEvent.click(screen.getByTestId('video-live-parse-download'));

        await waitFor(() =>
            expect(toastMocks.add).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: 'error',
                    title: 'view.freegg_video.download_failed',
                    description: '磁盘已满'
                })
            )
        );
        expect(screen.getByTestId('video-live-parse-download')).toBeTruthy();
    });

    it('抖音点播：下载走网站中转地址', async () => {
        apiMocks.freeggGet.mockResolvedValueOnce(
            ok({
                videoId: '7345492945006595379',
                title: '抖音视频标题',
                owner: '抖音作者',
                cover: 'https://p3.douyinpic.com/cover.jpeg',
                duration: 65,
                playUrl: 'https://aweme.snssdk.com/direct.mp4',
                input: 'https://v.douyin.com/iYabc/'
            })
        );
        repoMocks.startDownload.mockResolvedValue(
            downloadJob({
                url: 'https://api.freegg.top/api/live/douyin/vstream?input=https%3A%2F%2Fv.douyin.com%2FiYabc%2F',
                fileName: '抖音视频标题.mp4'
            })
        );
        render(<VideoLiveParsePage />);
        typeInput('https://v.douyin.com/iYabc/');
        clickSubmit();
        await waitFor(() =>
            expect(screen.getByTestId('video-live-parse-download')).toBeTruthy()
        );

        fireEvent.click(screen.getByTestId('video-live-parse-download'));

        await waitFor(() =>
            expect(repoMocks.startDownload).toHaveBeenCalledWith({
                url: 'https://api.freegg.top/api/live/douyin/vstream?input=https%3A%2F%2Fv.douyin.com%2FiYabc%2F',
                fileName: '抖音视频标题.mp4',
                referer: null
            })
        );
    });

    it('直播结果没有下载按钮', async () => {
        apiMocks.freeggGet.mockResolvedValueOnce(
            ok({
                platform: 'douyu',
                roomId: '9999',
                title: '斗鱼直播 #9999',
                owner: '',
                cover: '',
                live: true,
                status: '直播中',
                streamUrl: 'https://cdn.ttvb.eu.org/douyu/9999',
                note: '',
                input: '9999'
            })
        );
        render(<VideoLiveParsePage />);
        typeInput('https://www.douyu.com/9999');
        clickSubmit();

        await waitFor(() =>
            expect(screen.getByText('斗鱼直播 #9999')).toBeTruthy()
        );
        expect(screen.queryByTestId('video-live-parse-download')).toBeNull();
    });
});

describe('VideoLiveParsePage 本机处理', () => {
    const TITLE = 'Never Gonna Give You Up';

    function downloadJob(
        overrides: Partial<MediaDownloadJob> = {}
    ): MediaDownloadJob {
        return {
            id: 'dl-1',
            url: 'https://cn.bilivideo.com/part1.mp4?sign=abc',
            fileName: `${TITLE}.mp4`,
            targetPath: `C:/dl/${TITLE}.mp4`,
            totalBytes: 2097152,
            receivedBytes: 2097152,
            status: 'completed',
            error: null,
            createdAt: 1,
            bytesPerSecond: null,
            ...overrides
        };
    }

    async function parseBiliVideo() {
        apiMocks.freeggPost.mockResolvedValueOnce(ok(biliVideoData));
        render(<VideoLiveParsePage />);
        typeInput('BV1GJ411x7h7');
        clickSubmit();
        await waitFor(() =>
            expect(
                screen.getByTestId('video-live-parse-merge-1080p')
            ).toBeTruthy()
        );
    }

    it('「升 1080P」用 bvid、cid 与标题起合并任务', async () => {
        await parseBiliVideo();

        fireEvent.click(screen.getByTestId('video-live-parse-merge-1080p'));

        await waitFor(() =>
            expect(mediaToolMocks.startJob).toHaveBeenCalledWith({
                kind: 'merge_dash',
                videoUrl: 'https://cdn/h264-1080.mp4',
                audioUrl: 'https://cdn/audio.m4s',
                referer: 'https://www.bilibili.com/',
                fileName: `${TITLE}.mp4`
            })
        );
        expect(toastMocks.add).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'info',
                title: 'view.media_tools.job_started'
            })
        );
    });

    it('没有 bvid 时不给本机处理入口', async () => {
        apiMocks.freeggPost.mockResolvedValueOnce(
            ok({ ...biliVideoData, bvid: null })
        );
        render(<VideoLiveParsePage />);
        typeInput('BV1GJ411x7h7');
        clickSubmit();

        await waitFor(() => expect(screen.getByText(TITLE)).toBeTruthy());
        expect(screen.queryByTestId('video-live-parse-media-tools')).toBeNull();
    });

    it('起好的任务显示行内进度，完成后给出产出操作与后续入口', async () => {
        await parseBiliVideo();
        fireEvent.click(screen.getByTestId('video-live-parse-merge-1080p'));

        await waitFor(() =>
            expect(screen.getByTestId('media-job-indicator')).toBeTruthy()
        );
        expect(screen.getByTestId('media-job-stage').textContent).toBe(
            'view.media_tools.stage_queued'
        );
        // 还没有本机文件：不给弹幕烧录与上传。
        expect(
            screen.queryByTestId('video-live-parse-burn-danmaku')
        ).toBeNull();
        expect(
            screen.queryByTestId('video-live-parse-upload-public')
        ).toBeNull();

        act(() => {
            eventMocks.emit(
                'media-job-progress',
                mediaJob({
                    status: 'completed',
                    stage: 'completed',
                    progress: 1,
                    outputPath: `C:/dl/${TITLE}.mp4`,
                    outputUrl: `http://127.0.0.1:8787/${TITLE}.mp4`
                })
            );
        });

        await waitFor(() =>
            expect(screen.getByTestId('media-job-copy-local-link')).toBeTruthy()
        );
        expect(screen.getByTestId('media-job-copy-path')).toBeTruthy();
        expect(
            screen.getByTestId('video-live-parse-burn-danmaku')
        ).toBeTruthy();
        expect(
            screen.getByTestId('video-live-parse-upload-public')
        ).toBeTruthy();
    });

    it('下载完成的文件可以直接弹幕烧录与上传', async () => {
        await parseBiliVideo();

        act(() => {
            eventMocks.emit('media-download-progress', downloadJob());
        });

        await waitFor(() =>
            expect(
                screen.getByTestId('video-live-parse-burn-danmaku')
            ).toBeTruthy()
        );
        fireEvent.click(screen.getByTestId('video-live-parse-burn-danmaku'));

        await waitFor(() =>
            expect(mediaToolMocks.startJob).toHaveBeenCalledWith({
                kind: 'danmaku_burn',
                inputPath: `C:/dl/${TITLE}.mp4`,
                cid: 137649199,
                fileName: `${TITLE}.弹幕.mp4`
            })
        );
    });

    it('B 站没登录时提示去登录', async () => {
        mediaToolMocks.getBiliSession.mockResolvedValue({
            loggedIn: false,
            uid: null,
            uname: null,
            face: null,
            vip: false,
            level: null
        });
        await parseBiliVideo();

        fireEvent.click(screen.getByTestId('video-live-parse-merge-1080p'));

        await waitFor(() =>
            expect(toastMocks.add).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: 'error',
                    title: 'view.media_tools.error_bili_login_required',
                    actionProps: expect.objectContaining({
                        children: 'view.media_tools.error_bili_open_login'
                    })
                })
            )
        );
        expect(mediaToolMocks.startJob).not.toHaveBeenCalled();

        const toastCall = toastMocks.add.mock.calls.at(-1);
        toastCall?.[0].actionProps.onClick();
        expect(window.location.hash).toBe('#/mini-bili');
    });

    it('缺媒体处理组件时先弹安装对话框，装完自动重试', async () => {
        mediaToolMocks.startJob
            .mockRejectedValueOnce(
                new Error(
                    'Tauri command failed: media__job_start: media:tool_missing: 未找到 ffmpeg'
                )
            )
            .mockResolvedValueOnce(mediaJob());
        mediaToolMocks.installTool.mockResolvedValue({
            installed: true,
            installing: false,
            version: '7.1',
            path: 'C:/app/tools/ffmpeg.exe',
            progress: null,
            error: null
        });
        await parseBiliVideo();

        fireEvent.click(screen.getByTestId('video-live-parse-merge-1080p'));
        await screen.findByTestId('media-tool-install-dialog');
        fireEvent.click(screen.getByTestId('media-tool-install-confirm'));

        await waitFor(() =>
            expect(mediaToolMocks.installTool).toHaveBeenCalledTimes(1)
        );
        await waitFor(() =>
            expect(mediaToolMocks.startJob).toHaveBeenCalledTimes(2)
        );
    });
});

describe('VideoLiveParsePage 一键 VRChat 播放链接', () => {
    const TITLE = 'Never Gonna Give You Up';

    function downloadJob(
        overrides: Partial<MediaDownloadJob> = {}
    ): MediaDownloadJob {
        return {
            id: 'dl-1',
            url: 'https://cn.bilivideo.com/part1.mp4?sign=abc',
            fileName: `${TITLE}.mp4`,
            targetPath: `C:/dl/${TITLE}.mp4`,
            totalBytes: 2097152,
            receivedBytes: 2097152,
            status: 'completed',
            error: null,
            createdAt: 1,
            bytesPerSecond: null,
            ...overrides
        };
    }

    /** 任务链的三步各要一条独立的任务，id 按调用顺序递增。 */
    function sequenceJobs() {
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
    }

    async function parseBiliVideo() {
        apiMocks.freeggPost.mockResolvedValueOnce(ok(biliVideoData));
        render(<VideoLiveParsePage />);
        typeInput('BV1GJ411x7h7');
        clickSubmit();
        await screen.findByTestId('video-live-parse-vrchat-link-generate');
    }

    it('默认带弹幕：合并 → 烧录 → 上传走完给出公开链接、有效期与提示', async () => {
        sequenceJobs();
        await parseBiliVideo();

        expect(
            screen
                .getByTestId('video-live-parse-vrchat-link-danmaku')
                .getAttribute('aria-checked')
        ).toBe('true');

        fireEvent.click(
            screen.getByTestId('video-live-parse-vrchat-link-generate')
        );

        await waitFor(() =>
            expect(mediaToolMocks.startJob).toHaveBeenCalledWith({
                kind: 'merge_dash',
                videoUrl: 'https://cdn/h264-1080.mp4',
                audioUrl: 'https://cdn/audio.m4s',
                referer: 'https://www.bilibili.com/',
                fileName: `${TITLE}.mp4`
            })
        );
        expect(
            screen
                .getByTestId('video-live-parse-vrchat-link-step-source')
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
                    outputPath: `C:/dl/${TITLE}.mp4`
                })
            );
        });

        await waitFor(() =>
            expect(mediaToolMocks.startJob).toHaveBeenLastCalledWith({
                kind: 'danmaku_burn',
                inputPath: `C:/dl/${TITLE}.mp4`,
                cid: 137649199,
                fileName: `${TITLE}.弹幕.mp4`
            })
        );

        act(() => {
            eventMocks.emit(
                'media-job-progress',
                mediaJob({
                    id: 'chain-2',
                    kind: 'danmaku_burn',
                    status: 'completed',
                    stage: 'completed',
                    progress: 1,
                    outputPath: `C:/dl/${TITLE}.弹幕.mp4`
                })
            );
        });

        await waitFor(() =>
            expect(mediaToolMocks.startJob).toHaveBeenLastCalledWith({
                kind: 'upload_public',
                path: `C:/dl/${TITLE}.弹幕.mp4`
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

        const url = await screen.findByTestId(
            'video-live-parse-vrchat-link-url'
        );
        expect(url).toHaveProperty('value', 'https://egg.freegg.top/p/abc.mp4');
        expect(
            screen.getByTestId('video-live-parse-vrchat-link-valid-until')
                .textContent
        ).toContain('view.media_tools.valid_until');
        expect(
            screen.getByTestId('video-live-parse-vrchat-link-hint').textContent
        ).toBe('view.media_tools.vrchat_link_hint');

        fireEvent.click(
            screen.getByTestId('video-live-parse-vrchat-link-copy')
        );
        expect(serviceMocks.copyTextToClipboard).toHaveBeenCalledWith(
            'https://egg.freegg.top/p/abc.mp4',
            expect.anything()
        );
        expect(mediaToolMocks.startJob).toHaveBeenCalledTimes(3);
    });

    it('关掉「带弹幕」后合并完成直接上传', async () => {
        sequenceJobs();
        await parseBiliVideo();

        fireEvent.click(
            screen.getByTestId('video-live-parse-vrchat-link-danmaku')
        );
        expect(
            screen
                .getByTestId('video-live-parse-vrchat-link-danmaku')
                .getAttribute('aria-checked')
        ).toBe('false');
        fireEvent.click(
            screen.getByTestId('video-live-parse-vrchat-link-generate')
        );
        await waitFor(() =>
            expect(mediaToolMocks.startJob).toHaveBeenCalledTimes(1)
        );
        expect(
            screen.queryByTestId('video-live-parse-vrchat-link-step-danmaku')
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
                    outputPath: `C:/dl/${TITLE}.mp4`
                })
            );
        });

        await waitFor(() =>
            expect(mediaToolMocks.startJob).toHaveBeenLastCalledWith({
                kind: 'upload_public',
                path: `C:/dl/${TITLE}.mp4`
            })
        );
    });

    it('没有分流时退回直链下载，下载完成后接着烧录', async () => {
        mediaToolMocks.getBiliDash.mockResolvedValue({ video: [], audio: [] });
        repoMocks.startDownload.mockResolvedValue(
            downloadJob({ status: 'queued', receivedBytes: 0 })
        );
        await parseBiliVideo();

        fireEvent.click(
            screen.getByTestId('video-live-parse-vrchat-link-generate')
        );

        await waitFor(() =>
            expect(repoMocks.startDownload).toHaveBeenCalledWith({
                url: 'https://cn.bilivideo.com/part1.mp4?sign=abc',
                fileName: `${TITLE}.mp4`,
                referer: 'https://www.bilibili.com/'
            })
        );
        expect(mediaToolMocks.startJob).not.toHaveBeenCalled();

        act(() => {
            eventMocks.emit('media-download-progress', downloadJob());
        });

        await waitFor(() =>
            expect(mediaToolMocks.startJob).toHaveBeenLastCalledWith({
                kind: 'danmaku_burn',
                inputPath: `C:/dl/${TITLE}.mp4`,
                cid: 137649199,
                fileName: `${TITLE}.弹幕.mp4`
            })
        );
    });

    it('烧录失败时停在报错上，「重试」只重跑烧录', async () => {
        sequenceJobs();
        await parseBiliVideo();

        fireEvent.click(
            screen.getByTestId('video-live-parse-vrchat-link-generate')
        );
        await waitFor(() =>
            expect(mediaToolMocks.startJob).toHaveBeenCalledTimes(1)
        );

        act(() => {
            eventMocks.emit(
                'media-job-progress',
                mediaJob({
                    id: 'chain-1',
                    kind: 'merge_dash',
                    status: 'completed',
                    stage: 'completed',
                    progress: 1,
                    outputPath: `C:/dl/${TITLE}.mp4`
                })
            );
        });
        await waitFor(() =>
            expect(mediaToolMocks.startJob).toHaveBeenCalledTimes(2)
        );

        act(() => {
            eventMocks.emit(
                'media-job-progress',
                mediaJob({
                    id: 'chain-2',
                    kind: 'danmaku_burn',
                    status: 'failed',
                    stage: 'failed',
                    message: '弹幕烧录失败'
                })
            );
        });

        const error = await screen.findByTestId(
            'video-live-parse-vrchat-link-error'
        );
        expect(error.textContent).toContain('弹幕烧录失败');
        expect(mediaToolMocks.startJob).toHaveBeenCalledTimes(2);

        fireEvent.click(
            screen.getByTestId('video-live-parse-vrchat-link-retry')
        );

        await waitFor(() =>
            expect(mediaToolMocks.startJob).toHaveBeenCalledTimes(3)
        );
        expect(mediaToolMocks.startJob).toHaveBeenLastCalledWith({
            kind: 'danmaku_burn',
            inputPath: `C:/dl/${TITLE}.mp4`,
            cid: 137649199,
            fileName: `${TITLE}.弹幕.mp4`
        });
    });

    it('没有 bvid 时不给一键入口', async () => {
        apiMocks.freeggPost.mockResolvedValueOnce(
            ok({ ...biliVideoData, bvid: null })
        );
        render(<VideoLiveParsePage />);
        typeInput('BV1GJ411x7h7');
        clickSubmit();

        await waitFor(() => expect(screen.getByText(TITLE)).toBeTruthy());
        expect(
            screen.queryByTestId('video-live-parse-vrchat-link-generate')
        ).toBeNull();
    });
});
