// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor,
    within
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MediaJob } from './mediaToolsRepository';
import type { MediaJobsController } from './useMediaJobs';

const repoMocks = vi.hoisted(() => ({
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

const serviceMocks = vi.hoisted(() => ({
    copyTextToClipboard: vi.fn(),
    addToast: vi.fn()
}));

vi.mock('./mediaToolsRepository', () => repoMocks);
vi.mock('@/platform/tauri/events', () => ({
    onTauriEvent: vi.fn(() => Promise.resolve(() => undefined))
}));
vi.mock('@/services/clipboardService', () => ({
    copyTextToClipboard: serviceMocks.copyTextToClipboard
}));
vi.mock('@/services/toastService', () => ({
    toast: { add: serviceMocks.addToast, close: vi.fn() }
}));

import { JobsTab } from './JobsTab';

function job(overrides: Partial<MediaJob> = {}): MediaJob {
    return {
        id: 'job-1',
        kind: 'merge_dash',
        label: 'a.mp4',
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

function controller(jobs: MediaJob[]): MediaJobsController {
    return {
        jobs,
        byId: new Map(jobs.map((item) => [item.id, item])),
        loading: false,
        error: null,
        refresh: vi.fn(() => Promise.resolve()),
        upsertJob: vi.fn(),
        removeJob: vi.fn()
    };
}

const recordingJob = job({
    id: 'job-rec',
    kind: 'record_live',
    label: '【预告】今晚 8 点',
    status: 'running',
    stage: 'recording',
    progress: null,
    message: '00:12:34 · 128.4 MB'
});

const burnedPlaylistJob = job({
    id: 'job-hls',
    kind: 'music_hls',
    label: '我的歌单',
    status: 'completed',
    stage: 'completed',
    progress: 1,
    outputPath: 'C:/dl/music/我的歌单',
    outputUrl: 'http://127.0.0.1:8787/music/我的歌单/index.m3u8'
});

beforeEach(() => {
    for (const mock of Object.values(repoMocks)) {
        mock.mockReset();
    }
    repoMocks.getToolStatus.mockResolvedValue({
        installed: true,
        installing: false,
        version: '7.1',
        path: 'C:/app/tools/ffmpeg.exe',
        progress: null,
        error: null
    });
    serviceMocks.copyTextToClipboard.mockReset();
    serviceMocks.addToast.mockReset();
    window.location.hash = '';
});

afterEach(() => {
    cleanup();
    window.location.hash = '';
});

describe('JobsTab 录制直播', () => {
    it('录制中：显示类型、录制阶段、实时文案与停止（取消）按钮', () => {
        render(<JobsTab mediaJobs={controller([recordingJob])} />);

        expect(
            screen.getByText('view.media_tools.kind_record_live')
        ).toBeTruthy();
        expect(
            screen.getByText('view.media_tools.stage_recording')
        ).toBeTruthy();
        // 没有进度可言：显示后端给的时长与体积，而不是百分比。
        expect(
            screen.getByTestId('media-library-job-message').textContent
        ).toBe('00:12:34 · 128.4 MB');
        expect(screen.queryByText('%')).toBeNull();

        const row = screen.getByText('【预告】今晚 8 点').closest('tr');
        expect(
            within(row as HTMLElement).getByTestId('media-library-job-cancel')
        ).toBeTruthy();
        expect(
            within(row as HTMLElement).queryByTestId('media-library-job-remove')
        ).toBeNull();
    });

    it('点「取消」停止录制，任务表按返回的快照更新', async () => {
        repoMocks.cancelJob.mockResolvedValue(
            job({
                id: 'job-rec',
                kind: 'record_live',
                label: '【预告】今晚 8 点',
                status: 'completed',
                stage: 'completed',
                message: '已停止录制，文件已保存',
                outputPath: 'C:/dl/【预告】今晚 8 点.mp4',
                outputUrl: 'http://127.0.0.1:8787/【预告】今晚 8 点.mp4'
            })
        );
        const mediaJobs = controller([recordingJob]);

        render(<JobsTab mediaJobs={mediaJobs} />);
        fireEvent.click(screen.getByTestId('media-library-job-cancel'));

        await waitFor(() =>
            expect(repoMocks.cancelJob).toHaveBeenCalledWith('job-rec')
        );
        await waitFor(() =>
            expect(mediaJobs.upsertJob).toHaveBeenCalledWith(
                expect.objectContaining({
                    id: 'job-rec',
                    status: 'completed'
                })
            )
        );
    });
});

describe('JobsTab 歌单发布', () => {
    it('烧录完成的歌单可以从任务列表上传公开链接', async () => {
        repoMocks.startJob.mockResolvedValue(
            job({
                id: 'job-up',
                kind: 'upload_playlist',
                label: '我的歌单',
                stage: 'signing'
            })
        );
        const mediaJobs = controller([burnedPlaylistJob]);

        render(<JobsTab mediaJobs={mediaJobs} />);
        fireEvent.click(screen.getByTestId('media-job-publish-playlist'));

        await waitFor(() =>
            expect(repoMocks.startJob).toHaveBeenCalledWith({
                kind: 'upload_playlist',
                inputPath: 'C:/dl/music/我的歌单',
                outputName: '我的歌单'
            })
        );
        await waitFor(() =>
            expect(mediaJobs.upsertJob).toHaveBeenCalledWith(
                expect.objectContaining({ id: 'job-up' })
            )
        );
        expect(serviceMocks.addToast).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'info',
                title: 'view.media_tools.job_started'
            })
        );
    });

    it('歌单上传任务完成后在任务列表里给出公开链接', () => {
        render(
            <JobsTab
                mediaJobs={controller([
                    job({
                        id: 'job-up',
                        kind: 'upload_playlist',
                        label: '我的歌单',
                        status: 'completed',
                        stage: 'completed',
                        outputPath: 'C:/dl/music/我的歌单',
                        outputUrl: 'https://cdn.example/s/index.m3u8'
                    })
                ])}
            />
        );

        const field = screen.getByTestId(
            'media-job-public-url'
        ) as HTMLInputElement;
        expect(field.value).toBe('https://cdn.example/s/index.m3u8');
        expect(screen.queryByTestId('media-job-publish-playlist')).toBeNull();
    });

    it('其它完成的任务不给歌单发布入口', () => {
        render(
            <JobsTab
                mediaJobs={controller([
                    job({
                        status: 'completed',
                        stage: 'completed',
                        progress: 1,
                        outputPath: 'C:/dl/a.mp4',
                        outputUrl: 'http://127.0.0.1:8787/a.mp4'
                    })
                ])}
            />
        );

        expect(screen.getByTestId('media-job-upload')).toBeTruthy();
        expect(screen.queryByTestId('media-job-publish-playlist')).toBeNull();
    });
});
