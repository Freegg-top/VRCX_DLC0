// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen
} from '@testing-library/react';
import type { ComponentProps, PropsWithChildren } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

const playerMocks = vi.hoisted(() => ({ playTracks: vi.fn() }));

vi.mock('@/features/netease-music/player', () => ({
    useNeteasePlayer: { getState: () => playerMocks }
}));

const neteaseNavMocks = vi.hoisted(() => ({ navigate: vi.fn() }));

vi.mock('@/features/netease-music/shell/neteaseNav', () => ({
    useNeteaseNavStore: { getState: () => neteaseNavMocks }
}));

const miniBiliMocks = vi.hoisted(() => ({ requestMiniBiliOpen: vi.fn() }));

vi.mock('@/features/mini-bili/pendingOpenRequest', () => miniBiliMocks);

const historyMocks = vi.hoisted(() => ({ upsertHistory: vi.fn() }));

vi.mock('@/features/media-library/mediaTransferRepository', () => ({
    upsertHistory: historyMocks.upsertHistory
}));

const serviceMocks = vi.hoisted(() => ({
    copyTextToClipboard: vi.fn(),
    openExternalLink: vi.fn(),
    addToast: vi.fn()
}));

vi.mock('@/services/clipboardService', () => ({
    copyTextToClipboard: serviceMocks.copyTextToClipboard
}));
vi.mock('@/services/entityMediaService', () => ({
    openExternalLink: serviceMocks.openExternalLink
}));
vi.mock('@/services/toastService', () => ({
    toast: { add: serviceMocks.addToast }
}));

const navigateMock = vi.hoisted(() => vi.fn());

vi.mock('react-router', () => ({
    useNavigate: () => navigateMock
}));

// 对话框原语按仓库惯例换成普通容器：只测弹窗自己的逻辑。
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
    DialogHeader: ({ children }: PropsWithChildren) => <div>{children}</div>,
    DialogTitle: ({ children }: PropsWithChildren) => <h2>{children}</h2>
}));

import { LinkParseDialog } from './LinkParseDialog';

const clipboardMocks = vi.hoisted(() => ({ readText: vi.fn() }));

function apiError(status: number, message: string) {
    const error = new Error(message);
    error.name = 'FreeggApiError';
    (error as { status?: number }).status = status;
    return error;
}

function biliVideoResponse(overrides: Record<string, unknown> = {}) {
    return {
        success: true,
        data: {
            bvid: 'BV1GJ411x7h7',
            title: 'Never Gonna Give You Up',
            cover: 'http://i0.hdslb.com/cover.jpg',
            owner: '索尼音乐中国',
            duration: 212,
            pages: [{ page: 1, part: 'P1', cid: 11 }],
            currentCid: 11,
            play: { url: 'https://cdn/video.mp4', size: 1 },
            ...overrides
        }
    };
}

function biliLiveResponse(overrides: Record<string, unknown> = {}) {
    return {
        success: true,
        data: {
            roomId: 123,
            title: '直播间',
            owner: '主播',
            areaName: '虚拟主播',
            liveStatus: 1,
            live: true,
            streamError: null,
            stableUrl: '/api/bili/live?room=123',
            ...overrides
        }
    };
}

function douyinLiveResponse(overrides: Record<string, unknown> = {}) {
    return {
        success: true,
        data: {
            platform: 'douyin',
            roomId: '123456',
            title: '抖音直播间',
            owner: '抖音主播',
            cover: 'https://cdn/cover.jpg',
            live: true,
            status: '直播中',
            streamUrl: 'https://cdn/x.m3u8',
            ...overrides
        }
    };
}

const track = {
    id: 123456,
    name: '一首歌',
    alias: [],
    artists: [{ id: 1, name: '歌手' }],
    album: { id: 2, name: '专辑' },
    cover: 'https://cdn/cover.jpg',
    durationMs: 185000,
    fee: 0,
    mvId: 0,
    pop: 50
};

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

function renderDialog(prefill: string | null = null) {
    const onOpenChange = vi.fn();
    const view = render(
        <LinkParseDialog open prefill={prefill} onOpenChange={onOpenChange} />
    );
    return { onOpenChange, ...view };
}

beforeEach(() => {
    for (const mock of Object.values(apiMocks)) {
        mock.mockClear();
    }
    for (const mock of Object.values(neteaseMocks)) {
        mock.mockClear();
    }
    for (const mock of Object.values(serviceMocks)) {
        mock.mockReset();
    }
    playerMocks.playTracks.mockReset();
    neteaseNavMocks.navigate.mockReset();
    miniBiliMocks.requestMiniBiliOpen.mockReset();
    navigateMock.mockReset();
    clipboardMocks.readText.mockReset();
    historyMocks.upsertHistory.mockReset();
    historyMocks.upsertHistory.mockResolvedValue({ id: 1 });
    Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { readText: clipboardMocks.readText }
    });
});

afterEach(cleanup);

describe('LinkParseDialog B站视频', () => {
    it('带预填值打开就解析，给出复制与在小B站打开', async () => {
        apiMocks.freeggPost.mockResolvedValue(biliVideoResponse());

        const { onOpenChange } = renderDialog('BV1GJ411x7h7');

        await screen.findByTestId('link-parse-result');
        // 解析接口是匿名的：不带网站账号登录态。
        expect(apiMocks.freeggPost).toHaveBeenCalledWith(
            '/api/bili/parse',
            { input: 'BV1GJ411x7h7', cid: null },
            false
        );
        expect(screen.getByTestId('link-parse-kind').textContent).toBe(
            'view.link_parse.kind_bili_video'
        );
        expect(screen.getByTestId('link-parse-title').textContent).toBe(
            'Never Gonna Give You Up'
        );
        expect(screen.getByTestId('link-parse-limit').textContent).toBe(
            'view.link_parse.limit_bili'
        );

        fireEvent.click(screen.getByTestId('link-parse-copy-play'));
        expect(serviceMocks.copyTextToClipboard).toHaveBeenCalledWith(
            'https://cdn/video.mp4',
            {
                successMessage: 'view.link_parse.copy_play_link_done',
                errorMessage: 'view.freegg_parse.copy_failed'
            }
        );

        fireEvent.click(screen.getByTestId('link-parse-open-mini-bili'));
        expect(miniBiliMocks.requestMiniBiliOpen).toHaveBeenCalledWith({
            kind: 'video',
            bvid: 'BV1GJ411x7h7',
            cid: 11
        });
        expect(navigateMock).toHaveBeenCalledWith('/mini-bili');
        expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('链接指定分P时按那一P再解析一次', async () => {
        apiMocks.freeggPost
            .mockResolvedValueOnce(
                biliVideoResponse({
                    pages: [
                        { page: 1, part: '第一P', cid: 11 },
                        { page: 2, part: '第二P', cid: 22 }
                    ]
                })
            )
            .mockResolvedValueOnce(
                biliVideoResponse({
                    pages: [
                        { page: 1, part: '第一P', cid: 11 },
                        { page: 2, part: '第二P', cid: 22 }
                    ],
                    currentCid: 22,
                    play: { url: 'https://cdn/p2.mp4', size: 1 }
                })
            );

        renderDialog('https://www.bilibili.com/video/BV1GJ411x7h7?p=2');

        await screen.findByTestId('link-parse-result');
        expect(apiMocks.freeggPost).toHaveBeenNthCalledWith(
            2,
            '/api/bili/parse',
            {
                input: 'https://www.bilibili.com/video/BV1GJ411x7h7?p=2',
                cid: 22
            },
            false
        );

        fireEvent.click(screen.getByTestId('link-parse-copy-play'));
        expect(serviceMocks.copyTextToClipboard).toHaveBeenCalledWith(
            'https://cdn/p2.mp4',
            expect.objectContaining({
                successMessage: 'view.link_parse.copy_play_link_done'
            })
        );
    });

    it('b23.tv 短链点播认不出时回退到直播间', async () => {
        apiMocks.freeggPost.mockRejectedValueOnce(
            apiError(
                400,
                '无法识别的链接，请粘贴 B 站视频链接、BV 号或 b23.tv 短链'
            )
        );
        apiMocks.freeggGet.mockResolvedValueOnce(
            biliLiveResponse({ roomId: 456, title: '短链直播间' })
        );

        renderDialog('https://b23.tv/abcdefg');

        await screen.findByTestId('link-parse-result');
        expect(screen.getByTestId('link-parse-kind').textContent).toBe(
            'view.link_parse.kind_bili_live'
        );
        expect(apiMocks.freeggGet).toHaveBeenCalledWith(
            '/api/bili/live/info?room=https%3A%2F%2Fb23.tv%2Fabcdefg',
            false
        );
    });

    it('解析失败时显示网站给的说明', async () => {
        apiMocks.freeggPost.mockRejectedValueOnce(
            apiError(503, 'B 站接口暂时限流，请一两分钟后再试')
        );

        renderDialog('BV1GJ411x7h7');

        expect(
            (await screen.findByTestId('link-parse-error')).textContent
        ).toBe('B 站接口暂时限流，请一两分钟后再试');
        expect(screen.queryByTestId('link-parse-result')).toBeNull();
    });
});

describe('LinkParseDialog B站直播', () => {
    it('复制稳定播放链接、打开直播间', async () => {
        apiMocks.freeggGet.mockResolvedValue(biliLiveResponse());

        const { onOpenChange } = renderDialog('https://live.bilibili.com/123');

        await screen.findByTestId('link-parse-result');
        expect(apiMocks.freeggGet).toHaveBeenCalledWith(
            '/api/bili/live/info?room=123',
            false
        );
        expect(screen.getByTestId('link-parse-kind').textContent).toBe(
            'view.link_parse.kind_bili_live'
        );
        expect(screen.getByTestId('link-parse-live-status').textContent).toBe(
            'view.link_parse.status_live'
        );

        fireEvent.click(screen.getByTestId('link-parse-copy-stable'));
        expect(serviceMocks.copyTextToClipboard).toHaveBeenCalledWith(
            'https://api.freegg.top/api/bili/live?room=123',
            {
                successMessage: 'view.freegg_parse.copied',
                errorMessage: 'view.freegg_parse.copy_failed'
            }
        );

        fireEvent.click(screen.getByTestId('link-parse-open-live-room'));
        expect(miniBiliMocks.requestMiniBiliOpen).toHaveBeenCalledWith({
            kind: 'live',
            roomId: 123,
            title: '直播间',
            uname: '主播',
            liveStatus: 1
        });
        expect(navigateMock).toHaveBeenCalledWith('/mini-bili');
        expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('未开播与取流失败都如实显示', async () => {
        apiMocks.freeggGet.mockResolvedValue(
            biliLiveResponse({
                liveStatus: 0,
                live: false,
                streamError: '付费房'
            })
        );

        renderDialog('123');

        await screen.findByTestId('link-parse-result');
        expect(screen.getByTestId('link-parse-live-status').textContent).toBe(
            'view.link_parse.status_offline'
        );
        expect(
            screen.getByTestId('link-parse-stream-error').textContent
        ).toContain('付费房');
    });
});

describe('LinkParseDialog 抖音直播', () => {
    it('标注为实验性，只给复制稳定播放链接', async () => {
        apiMocks.freeggGet.mockResolvedValue(douyinLiveResponse());

        renderDialog('https://live.douyin.com/123456');

        await screen.findByTestId('link-parse-result');
        expect(screen.getByTestId('link-parse-experimental').textContent).toBe(
            'view.link_parse.douyin_experimental'
        );
        expect(screen.queryByTestId('link-parse-limit')).toBeNull();

        fireEvent.click(screen.getByTestId('link-parse-copy-stable'));
        expect(serviceMocks.copyTextToClipboard).toHaveBeenCalledWith(
            'https://api.freegg.top/api/live/douyin/stable?input=https%3A%2F%2Flive.douyin.com%2F123456',
            expect.objectContaining({
                successMessage: 'view.freegg_parse.copied'
            })
        );
    });

    it('解析失败时如实提示', async () => {
        apiMocks.freeggGet.mockRejectedValueOnce(
            apiError(404, '抖音直播间不存在或数据获取失败')
        );

        renderDialog('https://live.douyin.com/123456');

        expect(
            (await screen.findByTestId('link-parse-error')).textContent
        ).toBe('抖音直播间不存在或数据获取失败');
    });
});

describe('LinkParseDialog 网易云', () => {
    it('歌曲：在网易云中打开会直接播放', async () => {
        neteaseMocks.fetchTracks.mockResolvedValue([track]);

        const { onOpenChange } = renderDialog(
            'https://music.163.com/song?id=123456'
        );

        await screen.findByTestId('link-parse-result');
        expect(neteaseMocks.fetchTracks).toHaveBeenCalledWith([123456]);
        expect(screen.getByTestId('link-parse-kind').textContent).toBe(
            'view.link_parse.kind_netease_song'
        );
        expect(screen.getByTestId('link-parse-title').textContent).toBe(
            '一首歌'
        );
        expect(screen.getByTestId('link-parse-limit').textContent).toBe(
            'view.link_parse.limit_netease'
        );

        fireEvent.click(screen.getByTestId('link-parse-open-netease'));
        expect(navigateMock).toHaveBeenCalledWith('/netease-music');
        expect(playerMocks.playTracks).toHaveBeenCalledWith([track], 0);
        expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('歌单：在网易云中打开会跳到歌单页', async () => {
        neteaseMocks.fetchPlaylistInfo.mockResolvedValue({
            id: 987654321,
            name: '我的歌单',
            cover: 'https://cdn/playlist.jpg',
            description: '',
            creator: { id: 1, nickname: '创建者' },
            tags: [],
            trackCount: 12,
            playCount: 0,
            subscribedCount: 0,
            shareCount: 0,
            trackIds: [],
            tracks: []
        });

        const { onOpenChange } = renderDialog(
            'https://music.163.com/playlist?id=987654321'
        );

        await screen.findByTestId('link-parse-result');
        expect(screen.getByTestId('link-parse-title').textContent).toBe(
            '我的歌单'
        );

        fireEvent.click(screen.getByTestId('link-parse-open-netease'));
        expect(navigateMock).toHaveBeenCalledWith('/netease-music');
        expect(neteaseNavMocks.navigate).toHaveBeenCalledWith({
            kind: 'playlist',
            id: 987654321
        });
        expect(playerMocks.playTracks).not.toHaveBeenCalled();
        expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('找不到歌曲时给出说明', async () => {
        neteaseMocks.fetchTracks.mockResolvedValue([]);

        renderDialog('https://music.163.com/song?id=123456');

        expect(
            (await screen.findByTestId('link-parse-error')).textContent
        ).toBe('view.link_parse.netease_song_missing');
    });

    it('短链：软件里展不开，给出在浏览器里打开的入口', async () => {
        renderDialog('https://163cn.tv/Ab3dEf');

        await screen.findByTestId('link-parse-shortlink');
        expect(apiMocks.freeggGet).not.toHaveBeenCalled();
        expect(apiMocks.freeggPost).not.toHaveBeenCalled();
        expect(neteaseMocks.fetchTracks).not.toHaveBeenCalled();

        fireEvent.click(screen.getByTestId('link-parse-open-shortlink'));
        expect(serviceMocks.openExternalLink).toHaveBeenCalledWith(
            'https://163cn.tv/Ab3dEf'
        );
    });
});

describe('LinkParseDialog 不支持的链接', () => {
    it('抖音视频已下线，不发请求', async () => {
        renderDialog('https://v.douyin.com/iYabc/');

        await screen.findByTestId('link-parse-unsupported');
        expect(screen.getByTestId('link-parse-unsupported').textContent).toBe(
            'view.link_parse.unsupported_douyin_video'
        );
        expect(apiMocks.freeggGet).not.toHaveBeenCalled();
        expect(apiMocks.freeggPost).not.toHaveBeenCalled();
    });

    it('斗鱼 / 虎牙的直播解析已停止支持', async () => {
        renderDialog('https://www.huya.com/abcdef');

        await screen.findByTestId('link-parse-unsupported');
        expect(screen.getByTestId('link-parse-unsupported').textContent).toBe(
            'view.link_parse.unsupported_live'
        );
    });

    it('认不出的链接给出支持范围', async () => {
        renderDialog('https://example.com/whatever');

        await screen.findByTestId('link-parse-unsupported');
        expect(screen.getByTestId('link-parse-unsupported').textContent).toBe(
            'view.link_parse.unsupported_unknown'
        );
    });
});

describe('LinkParseDialog 输入', () => {
    it('空输入点解析给出提示，不发请求', async () => {
        renderDialog();

        fireEvent.click(screen.getByTestId('link-parse-submit'));

        expect(
            (await screen.findByTestId('link-parse-error')).textContent
        ).toBe('view.link_parse.empty_input');
        expect(apiMocks.freeggPost).not.toHaveBeenCalled();
    });

    it('手动输入后点解析；换输入会清掉上一次的结果', async () => {
        apiMocks.freeggPost.mockResolvedValue(biliVideoResponse());
        renderDialog();

        const input = screen.getByTestId('link-parse-input');
        fireEvent.change(input, { target: { value: '  BV1GJ411x7h7  ' } });
        fireEvent.click(screen.getByTestId('link-parse-submit'));

        await screen.findByTestId('link-parse-result');
        expect(apiMocks.freeggPost).toHaveBeenCalledWith(
            '/api/bili/parse',
            { input: 'BV1GJ411x7h7', cid: null },
            false
        );

        fireEvent.change(input, {
            target: { value: 'https://live.bilibili.com/1' }
        });
        expect(screen.queryByTestId('link-parse-result')).toBeNull();
    });

    it('粘贴：读剪贴板填进输入框', async () => {
        clipboardMocks.readText.mockResolvedValue('BV1GJ411x7h7');
        renderDialog();

        fireEvent.click(screen.getByTestId('link-parse-paste'));

        await vi.waitFor(() => {
            expect(
                (screen.getByTestId('link-parse-input') as HTMLInputElement)
                    .value
            ).toBe('BV1GJ411x7h7');
        });
    });

    it('剪贴板读不到时提示手动粘贴', async () => {
        clipboardMocks.readText.mockRejectedValue(new Error('denied'));
        renderDialog();

        fireEvent.click(screen.getByTestId('link-parse-paste'));

        await vi.waitFor(() => {
            expect(serviceMocks.addToast).toHaveBeenCalledWith({
                type: 'error',
                title: 'view.link_parse.paste_failed'
            });
        });
    });
});

describe('LinkParseDialog 解析历史', () => {
    it('B 站视频解析成功后写一条历史', async () => {
        apiMocks.freeggPost.mockResolvedValue(biliVideoResponse());

        renderDialog('BV1GJ411x7h7');
        await screen.findByTestId('link-parse-result');

        expect(historyMocks.upsertHistory).toHaveBeenCalledTimes(1);
        expect(historyMocks.upsertHistory).toHaveBeenCalledWith({
            kind: 'video',
            platform: 'bili',
            itemKey: 'BV1GJ411x7h7',
            input: 'BV1GJ411x7h7',
            title: 'Never Gonna Give You Up',
            owner: '索尼音乐中国',
            coverUrl: 'http://i0.hdslb.com/cover.jpg',
            extra: JSON.stringify({
                playUrl: 'https://cdn/video.mp4',
                page: 1
            })
        });
    });

    it('B 站直播与抖音直播也写历史（带稳定链接）', async () => {
        apiMocks.freeggGet.mockResolvedValueOnce(biliLiveResponse());
        const first = renderDialog('https://live.bilibili.com/123');
        await screen.findByTestId('link-parse-result');
        expect(historyMocks.upsertHistory).toHaveBeenLastCalledWith({
            kind: 'live',
            platform: 'bili',
            itemKey: '123',
            input: 'https://live.bilibili.com/123',
            title: '直播间',
            owner: '主播',
            coverUrl: '',
            extra: JSON.stringify({ stableUrl: '/api/bili/live?room=123' })
        });
        first.unmount();

        apiMocks.freeggGet.mockResolvedValueOnce(douyinLiveResponse());
        renderDialog('https://live.douyin.com/123456');
        await screen.findByTestId('link-parse-result');
        expect(historyMocks.upsertHistory).toHaveBeenLastCalledWith({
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

    it('同一条再解析一次是更新那一条（按 kind / platform / itemKey 去重）', async () => {
        // 用一个内存表模拟后端的去重更新。
        const rows = new Map<string, { id: number; title?: string }>();
        let nextId = 1;
        historyMocks.upsertHistory.mockImplementation(
            async (row: {
                kind: string;
                platform: string;
                itemKey: string;
                title?: string;
            }) => {
                const key = `${row.kind}:${row.platform}:${row.itemKey}`;
                const saved = {
                    id: rows.get(key)?.id ?? nextId++,
                    title: row.title
                };
                rows.set(key, saved);
                return saved;
            }
        );
        apiMocks.freeggPost.mockResolvedValueOnce(
            biliVideoResponse({ title: '旧标题' })
        );

        const first = renderDialog('BV1GJ411x7h7');
        await screen.findByTestId('link-parse-result');
        first.unmount();

        apiMocks.freeggPost.mockResolvedValueOnce(
            biliVideoResponse({ title: '新标题' })
        );
        renderDialog('BV1GJ411x7h7');
        await screen.findByTestId('link-parse-result');

        expect(historyMocks.upsertHistory).toHaveBeenCalledTimes(2);
        expect(rows.size).toBe(1);
        expect([...rows.values()]).toEqual([{ id: 1, title: '新标题' }]);
    });

    it('写历史失败不影响解析结果', async () => {
        apiMocks.freeggPost.mockResolvedValue(biliVideoResponse());
        historyMocks.upsertHistory.mockRejectedValue(new Error('数据库忙'));

        renderDialog('BV1GJ411x7h7');

        expect(
            (await screen.findByTestId('link-parse-title')).textContent
        ).toBe('Never Gonna Give You Up');
        expect(screen.queryByTestId('link-parse-error')).toBeNull();
        expect(historyMocks.upsertHistory).toHaveBeenCalledTimes(1);
    });

    it('解析失败与网易云不写历史', async () => {
        apiMocks.freeggPost.mockRejectedValueOnce(apiError(503, 'B 站限流'));
        const first = renderDialog('BV1GJ411x7h7');
        await screen.findByTestId('link-parse-error');
        expect(historyMocks.upsertHistory).not.toHaveBeenCalled();
        first.unmount();

        neteaseMocks.fetchTracks.mockResolvedValue([track]);
        renderDialog('https://music.163.com/song?id=123456');
        await screen.findByTestId('link-parse-result');
        expect(historyMocks.upsertHistory).not.toHaveBeenCalled();
    });
});

describe('LinkParseDialog 关闭与在途解析', () => {
    it('关闭后立刻重新打开：第一次的迟到结果不会盖掉第二次', async () => {
        const first = deferred<unknown>();
        const second = deferred<unknown>();
        apiMocks.freeggPost
            .mockReturnValueOnce(first.promise)
            .mockReturnValueOnce(second.promise);
        const onOpenChange = vi.fn();
        const { rerender } = render(
            <LinkParseDialog
                open
                prefill="BV1aaaaaaaaa"
                onOpenChange={onOpenChange}
            />
        );
        await screen.findByTestId('link-parse-loading');

        // 关掉，立刻带着另一个链接重新打开。
        rerender(
            <LinkParseDialog
                open={false}
                prefill="BV1aaaaaaaaa"
                onOpenChange={onOpenChange}
            />
        );
        rerender(
            <LinkParseDialog
                open
                prefill="BV1bbbbbbbbb"
                onOpenChange={onOpenChange}
            />
        );
        await screen.findByTestId('link-parse-loading');

        // 第一次的解析迟到成功：不能写进状态。
        await act(async () => {
            first.resolve(biliVideoResponse({ title: '旧结果' }));
        });
        expect(screen.queryByTestId('link-parse-result')).toBeNull();
        expect(screen.queryByTestId('link-parse-error')).toBeNull();
        expect(screen.getByTestId('link-parse-loading')).toBeTruthy();

        await act(async () => {
            second.resolve(biliVideoResponse({ title: '新结果' }));
        });
        expect(screen.getByTestId('link-parse-title').textContent).toBe(
            '新结果'
        );
    });

    it('关闭后迟到的失败不会在重新打开时冒出来', async () => {
        const pending = deferred<unknown>();
        apiMocks.freeggPost.mockReturnValueOnce(pending.promise);
        const onOpenChange = vi.fn();
        const { rerender } = render(
            <LinkParseDialog
                open
                prefill="BV1aaaaaaaaa"
                onOpenChange={onOpenChange}
            />
        );
        await screen.findByTestId('link-parse-loading');

        rerender(
            <LinkParseDialog
                open={false}
                prefill="BV1aaaaaaaaa"
                onOpenChange={onOpenChange}
            />
        );
        await act(async () => {
            pending.reject(apiError(502, '解析失败'));
        });

        rerender(
            <LinkParseDialog open prefill={null} onOpenChange={onOpenChange} />
        );
        expect(screen.queryByTestId('link-parse-error')).toBeNull();
        expect(screen.queryByTestId('link-parse-loading')).toBeNull();
        expect(
            (screen.getByTestId('link-parse-input') as HTMLInputElement).value
        ).toBe('');
    });
});
