// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef } from 'react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { WatchItem } from '@/features/party/channel/channelProtocol';
import type { ChannelResult } from '@/features/party/channel/channelStore';

const controllerMocks = vi.hoisted(() => ({
    enqueueWatchItems: vi.fn(
        (_items: WatchItem[], _playNow: boolean): Promise<ChannelResult> =>
            Promise.resolve({ ok: true })
    )
}));

const repositoryMocks = vi.hoisted(() => ({
    biliVideoDetail: vi.fn(),
    biliPlayUrls: vi.fn()
}));

const toastMocks = vi.hoisted(() => ({ add: vi.fn(), close: vi.fn() }));

const confirmMocks = vi.hoisted(() => ({
    confirm: vi.fn(
        (_options?: unknown): Promise<{ ok: boolean; reason: string }> =>
            Promise.resolve({ ok: true, reason: 'confirm' })
    )
}));

vi.mock('@/features/party/channel/channelController', () => ({
    channelController: controllerMocks
}));

vi.mock('@/features/mini-bili/miniBiliRepository', () => repositoryMocks);

vi.mock('@/features/mini-bili/player/BiliPlayer', () => ({
    BiliPlayer: () => <div data-testid="bili-player-stub" />
}));

vi.mock('@/features/mini-bili/CommentsPanel', () => ({
    CommentsPanel: () => <div data-testid="comments-stub" />
}));

vi.mock('@/features/media-library/mediaTransferRepository', () => ({
    startDownload: vi.fn()
}));

vi.mock('@/features/media-tools/mediaJobActions', () => ({
    BILI_REFERER: 'https://www.bilibili.com/',
    mediaErrorText: () => '',
    startBiliMerge: vi.fn(),
    startUpload: vi.fn()
}));

vi.mock('@/features/media-tools/MediaJobResultActions', () => ({
    MediaJobResultActions: () => null
}));

vi.mock('@/features/media-tools/MediaJobsIndicator', () => ({
    MediaJobsIndicator: () => null
}));

vi.mock('@/features/media-tools/useJobStarter', () => ({
    useJobStarter: () => ({ start: vi.fn(), dialog: null })
}));

vi.mock('@/features/media-tools/useMediaJobs', () => ({
    useMediaJobs: () => ({
        jobs: [],
        byId: new Map(),
        upsertJob: vi.fn()
    })
}));

vi.mock('@/features/media-tools/useVrchatLinkChain', () => ({
    useVrchatLinkChain: () => ({})
}));

vi.mock('@/features/media-tools/VrchatLinkChainPanel', () => ({
    VrchatLinkChainPanel: () => null
}));

vi.mock('@/services/entityMediaService', () => ({
    openExternalLink: vi.fn()
}));

vi.mock('@/services/toastService', () => ({ toast: toastMocks }));

import { VideoPage } from '@/features/mini-bili/VideoPage';
import {
    resetChannelStoreForTests,
    useChannelStore
} from '@/features/party/channel/channelStore';
import { useModalStore } from '@/state/modalStore';
import { useRuntimeStore } from '@/state/runtimeStore';

const ME = 'usr_me';
const BVID = 'BV1test00000';

function LocationProbe() {
    const location = useLocation();
    return (
        <>
            <div data-testid="location">{location.pathname}</div>
            <div data-testid="location-state">
                {JSON.stringify(location.state ?? null)}
            </div>
        </>
    );
}

function Harness() {
    const scrollRef = useRef<HTMLDivElement>(null);
    return (
        <div ref={scrollRef}>
            <VideoPage
                target={{ bvid: BVID, cid: null }}
                loggedIn
                onBack={vi.fn()}
                onCopyLink={vi.fn()}
                onOpenUploader={vi.fn()}
                pendingLink={null}
                describeError={() => '出错了'}
                scrollRef={scrollRef}
            />
            <LocationProbe />
        </div>
    );
}

function renderVideoPage() {
    return render(
        <MemoryRouter initialEntries={['/mini-bili']}>
            <Harness />
        </MemoryRouter>
    );
}

/** 已经在频道里（`members` 为空：确认文案只数频道成员）。 */
function joinChannel() {
    useChannelStore.setState({
        channel: {
            id: 'channel-1',
            code: 'ABC123',
            title: '摸鱼频道',
            hostUserId: ME,
            createdAtMs: 0,
            hostOnlyControls: false,
            vipSongPolicy: 'skip',
            pinned: [],
            eventSeq: 0,
            members: [],
            listen: {
                state: null,
                rev: 0,
                anchorServerMs: 0,
                participants: []
            },
            watch: {
                state: null,
                rev: 0,
                anchorServerMs: 0,
                participants: []
            }
        },
        myStage: null
    });
}

beforeEach(() => {
    resetChannelStoreForTests();
    useRuntimeStore.setState((state) => ({
        auth: { ...state.auth, currentUserId: ME }
    }));
    useModalStore.setState({ confirm: confirmMocks.confirm });
    confirmMocks.confirm.mockReset();
    confirmMocks.confirm.mockResolvedValue({ ok: true, reason: 'confirm' });
    controllerMocks.enqueueWatchItems.mockReset();
    controllerMocks.enqueueWatchItems.mockResolvedValue({ ok: true });
    repositoryMocks.biliVideoDetail.mockReset();
    repositoryMocks.biliVideoDetail.mockResolvedValue({
        bvid: BVID,
        aid: 1,
        title: '测试视频',
        desc: '',
        pic: '//img.test/cover.jpg',
        ownerName: 'UP主',
        ownerMid: 2,
        ownerFace: null,
        duration: 120,
        pubdate: 0,
        cid: 9001,
        pages: [{ page: 1, part: '第一P', cid: 9001, duration: 120 }],
        stat: { view: 1, danmaku: 2, like: 3, coin: 4, favorite: 5 }
    });
    repositoryMocks.biliPlayUrls.mockReset();
    repositoryMocks.biliPlayUrls.mockResolvedValue({
        durl: [{ url: 'https://video.test/a.mp4', size: 1, length: 120 }],
        quality: 64,
        acceptQuality: [],
        acceptDescription: [],
        dashQualityIds: []
    });
    toastMocks.add.mockReset();
});

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

describe('VideoPage cinema actions', () => {
    it('在放映厅播放：先确认，确认后点播并跳到放映厅页（记住来的页面）', async () => {
        const user = userEvent.setup();
        joinChannel();
        renderVideoPage();
        await screen.findByTestId('mini-bili-video-title');

        await user.click(screen.getByTestId('mini-bili-video-cinema-play'));
        await waitFor(() => {
            expect(confirmMocks.confirm).toHaveBeenCalledTimes(1);
        });
        expect(confirmMocks.confirm.mock.calls[0][0]).toMatchObject({
            title: 'view.channel.cinema.confirm_play_title',
            description: 'view.channel.cinema.confirm_play_description'
        });

        await waitFor(() => {
            expect(controllerMocks.enqueueWatchItems).toHaveBeenCalledTimes(1);
        });
        const [items, playNow] =
            controllerMocks.enqueueWatchItems.mock.calls[0];
        expect(playNow).toBe(true);
        expect(items).toHaveLength(1);
        expect(items[0]).toMatchObject({
            bvid: BVID,
            cid: 9001,
            title: '测试视频',
            cover: 'https://img.test/cover.jpg',
            durationMs: 120_000,
            live: false,
            addedBy: ME
        });
        expect(typeof items[0].uid).toBe('string');
        expect(items[0].uid.length).toBeGreaterThan(0);
        // 成功后直接进放映厅（视频在那儿播），并记住来的页面给返回按钮用。
        await waitFor(() => {
            expect(screen.getByTestId('location').textContent).toBe(
                '/channel/cinema'
            );
        });
        expect(screen.getByTestId('location-state').textContent).toContain(
            '/mini-bili'
        );
        expect(toastMocks.add).not.toHaveBeenCalled();
    });

    it('点播到放映厅：确认后只排进待播清单', async () => {
        const user = userEvent.setup();
        joinChannel();
        renderVideoPage();
        await screen.findByTestId('mini-bili-video-title');

        await user.click(screen.getByTestId('mini-bili-video-cinema-queue'));
        await waitFor(() => {
            expect(controllerMocks.enqueueWatchItems).toHaveBeenCalledTimes(1);
        });
        expect(confirmMocks.confirm.mock.calls[0][0]).toMatchObject({
            title: 'view.channel.cinema.confirm_queue_title',
            description: 'view.channel.cinema.confirm_queue_description'
        });
        const [, playNow] = controllerMocks.enqueueWatchItems.mock.calls[0];
        expect(playNow).toBe(false);
        await waitFor(() => {
            expect(screen.getByTestId('location').textContent).toBe(
                '/channel/cinema'
            );
        });
    });

    it('取消确认：什么都不做', async () => {
        const user = userEvent.setup();
        joinChannel();
        confirmMocks.confirm.mockResolvedValue({ ok: false, reason: 'cancel' });
        renderVideoPage();
        await screen.findByTestId('mini-bili-video-title');

        await user.click(screen.getByTestId('mini-bili-video-cinema-play'));
        await waitFor(() => {
            expect(confirmMocks.confirm).toHaveBeenCalledTimes(1);
        });
        expect(controllerMocks.enqueueWatchItems).not.toHaveBeenCalled();
        expect(screen.getByTestId('location').textContent).toBe('/mini-bili');
        expect(toastMocks.add).not.toHaveBeenCalled();
    });

    it('没在频道里：先确认，确认后才跳频道页', async () => {
        const user = userEvent.setup();
        renderVideoPage();
        await screen.findByTestId('mini-bili-video-title');

        await user.click(screen.getByTestId('mini-bili-video-cinema-play'));
        await waitFor(() => {
            expect(confirmMocks.confirm).toHaveBeenCalledTimes(1);
        });
        expect(confirmMocks.confirm.mock.calls[0][0]).toMatchObject({
            title: 'view.channel.cinema.confirm_join_title',
            description: 'view.channel.cinema.confirm_join_description',
            confirmText: 'view.channel.cinema.go_to_channel'
        });
        expect(controllerMocks.enqueueWatchItems).not.toHaveBeenCalled();
        await waitFor(() => {
            expect(screen.getByTestId('location').textContent).toBe('/channel');
        });
    });

    it('没在频道里：取消确认就不跳频道页', async () => {
        const user = userEvent.setup();
        confirmMocks.confirm.mockResolvedValue({ ok: false, reason: 'cancel' });
        renderVideoPage();
        await screen.findByTestId('mini-bili-video-title');

        await user.click(screen.getByTestId('mini-bili-video-cinema-play'));
        await waitFor(() => {
            expect(confirmMocks.confirm).toHaveBeenCalledTimes(1);
        });
        expect(controllerMocks.enqueueWatchItems).not.toHaveBeenCalled();
        expect(screen.getByTestId('location').textContent).toBe('/mini-bili');
    });

    it('点播失败：弹原因，不跳放映厅', async () => {
        const user = userEvent.setup();
        controllerMocks.enqueueWatchItems.mockResolvedValue({
            ok: false,
            code: 'network'
        });
        joinChannel();
        renderVideoPage();
        await screen.findByTestId('mini-bili-video-title');

        await user.click(screen.getByTestId('mini-bili-video-cinema-queue'));
        await waitFor(() => {
            expect(toastMocks.add).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: 'error',
                    title: 'view.channel.errors.network'
                })
            );
        });
        expect(screen.getByTestId('location').textContent).toBe('/mini-bili');
    });
});
