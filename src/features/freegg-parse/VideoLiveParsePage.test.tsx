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

const apiMocks = vi.hoisted(() => ({
    freeggGet: vi.fn(),
    freeggPost: vi.fn()
}));

const serviceMocks = vi.hoisted(() => ({
    copyTextToClipboard: vi.fn(),
    openExternalLink: vi.fn()
}));

vi.mock('@/features/freegg-parse/freeggApiRepository', () => ({
    freeggGet: apiMocks.freeggGet,
    freeggPost: apiMocks.freeggPost,
    freeggUrl: (path: string) => `https://egg.freegg.top${path}`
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
});

afterEach(() => {
    cleanup();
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
            'https://egg.freegg.top/api/bili/live?room=7734200'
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
            'https://egg.freegg.top/api/live/douyu/stable?input=9999'
        );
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
            'https://egg.freegg.top/api/live/douyin/vstream?input=https%3A%2F%2Fv.douyin.com%2FiYabc%2F';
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
