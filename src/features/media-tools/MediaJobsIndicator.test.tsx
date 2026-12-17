// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MediaJob } from './mediaToolsRepository';

const repoMocks = vi.hoisted(() => ({
    getToolStatus: vi.fn(),
    installTool: vi.fn(),
    setToolPath: vi.fn(),
    startJob: vi.fn(),
    listJobs: vi.fn(),
    cancelJob: vi.fn(),
    removeJob: vi.fn()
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

import { MediaJobResultActions } from './MediaJobResultActions';
import { MediaJobsIndicator } from './MediaJobsIndicator';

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

const COPY_OPTIONS = {
    successMessage: 'view.freegg_parse.copied',
    errorMessage: 'view.freegg_parse.copy_failed'
};

const TOOL_MISSING = new Error(
    'Tauri command failed: media__job_start: media:tool_missing: 未找到 ffmpeg'
);

/** 烧录完成的歌单：产出目录 + 本机 m3u8 链接。 */
function burnedPlaylistJob(overrides: Partial<MediaJob> = {}): MediaJob {
    return job({
        kind: 'music_hls',
        label: '我的歌单',
        status: 'completed',
        stage: 'completed',
        progress: 1,
        outputPath: 'C:/dl/music/我的歌单',
        outputUrl: 'http://127.0.0.1:8787/music/我的歌单/index.m3u8',
        ...overrides
    });
}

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

describe('MediaJobsIndicator', () => {
    it('进行中显示阶段、百分比与「取消」', async () => {
        const onUpdated = vi.fn();
        repoMocks.cancelJob.mockResolvedValue(
            job({ status: 'cancelled', stage: 'cancelled' })
        );

        render(
            <MediaJobsIndicator
                job={job({
                    status: 'running',
                    stage: 'downloading',
                    progress: 0.5
                })}
                onUpdated={onUpdated}
            />
        );

        expect(screen.getByTestId('media-job-stage').textContent).toBe(
            'view.media_tools.stage_downloading'
        );
        expect(screen.getByTestId('media-job-percent').textContent).toBe('50%');

        fireEvent.click(screen.getByTestId('media-job-cancel'));

        await waitFor(() =>
            expect(repoMocks.cancelJob).toHaveBeenCalledWith('job-1')
        );
        await waitFor(() =>
            expect(onUpdated).toHaveBeenCalledWith(
                expect.objectContaining({ status: 'cancelled' })
            )
        );
    });

    it('失败时原样显示后端文案，不给「取消」', () => {
        render(
            <MediaJobsIndicator
                job={job({
                    status: 'failed',
                    stage: 'failed',
                    message: 'ffmpeg 退出码 1'
                })}
            />
        );

        expect(screen.getByTestId('media-job-error').textContent).toBe(
            'ffmpeg 退出码 1'
        );
        expect(screen.queryByTestId('media-job-cancel')).toBeNull();
    });

    it('后端加了新阶段时显示原值', () => {
        render(
            <MediaJobsIndicator
                job={job({ status: 'running', stage: 'probing' })}
            />
        );

        expect(screen.getByTestId('media-job-stage').textContent).toBe(
            'probing'
        );
    });
});

describe('MediaJobResultActions', () => {
    it('本地 mp4：复制本机链接、复制文件路径、上传公开链接', async () => {
        const onJobStarted = vi.fn();
        repoMocks.startJob.mockResolvedValue(
            job({ id: 'job-2', kind: 'upload_public', label: 'a.mp4' })
        );

        render(
            <MediaJobResultActions
                job={job({
                    status: 'completed',
                    stage: 'completed',
                    progress: 1,
                    outputPath: 'C:/dl/a.mp4',
                    outputUrl: 'http://127.0.0.1:8787/a.mp4'
                })}
                onJobStarted={onJobStarted}
            />
        );

        fireEvent.click(screen.getByTestId('media-job-copy-local-link'));
        expect(serviceMocks.copyTextToClipboard).toHaveBeenCalledWith(
            'http://127.0.0.1:8787/a.mp4',
            COPY_OPTIONS
        );

        fireEvent.click(screen.getByTestId('media-job-copy-path'));
        expect(serviceMocks.copyTextToClipboard).toHaveBeenCalledWith(
            'C:/dl/a.mp4',
            COPY_OPTIONS
        );

        expect(
            screen.getByText('view.media_tools.local_link_note')
        ).toBeTruthy();

        fireEvent.click(screen.getByTestId('media-job-upload'));

        await waitFor(() =>
            expect(repoMocks.startJob).toHaveBeenCalledWith({
                kind: 'upload_public',
                path: 'C:/dl/a.mp4'
            })
        );
        await waitFor(() =>
            expect(onJobStarted).toHaveBeenCalledWith(
                expect.objectContaining({ id: 'job-2' })
            )
        );
        expect(serviceMocks.addToast).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'info',
                title: 'view.media_tools.job_started'
            })
        );
        // 上传公开链接只给 mp4，歌单发布只给烧录好的歌单。
        expect(screen.queryByTestId('media-job-publish-playlist')).toBeNull();
    });

    it('非 mp4 产出不给上传', () => {
        render(
            <MediaJobResultActions
                job={job({
                    kind: 'music_hls',
                    status: 'completed',
                    stage: 'completed',
                    outputPath: 'C:/dl/music/index.m3u8',
                    outputUrl: 'http://127.0.0.1:8787/music/index.m3u8'
                })}
            />
        );

        expect(screen.getByTestId('media-job-copy-local-link')).toBeTruthy();
        expect(screen.queryByTestId('media-job-upload')).toBeNull();
    });

    it('调用方自己管上传时不重复起任务', () => {
        const onUpload = vi.fn();
        render(
            <MediaJobResultActions
                job={job({
                    status: 'completed',
                    stage: 'completed',
                    outputPath: 'C:/dl/a.mp4',
                    outputUrl: 'http://127.0.0.1:8787/a.mp4'
                })}
                onUpload={onUpload}
            />
        );

        fireEvent.click(screen.getByTestId('media-job-upload'));

        expect(onUpload).toHaveBeenCalledTimes(1);
        expect(repoMocks.startJob).not.toHaveBeenCalled();
    });

    it('上传任务：公开链接只读框、复制与有效期', () => {
        render(
            <MediaJobResultActions
                job={job({
                    kind: 'upload_public',
                    status: 'completed',
                    stage: 'completed',
                    outputPath: 'C:/dl/a.mp4',
                    outputUrl: 'https://cdn.example/s/a.mp4',
                    message: '2026-12-17T08:00:00.000Z'
                })}
            />
        );

        const field = screen.getByTestId(
            'media-job-public-url'
        ) as HTMLInputElement;
        expect(field.value).toBe('https://cdn.example/s/a.mp4');
        expect(field.readOnly).toBe(true);
        expect(screen.getByTestId('media-job-valid-until').textContent).toBe(
            'view.media_tools.valid_until'
        );

        fireEvent.click(screen.getByTestId('media-job-public-copy'));
        expect(serviceMocks.copyTextToClipboard).toHaveBeenCalledWith(
            'https://cdn.example/s/a.mp4',
            COPY_OPTIONS
        );
    });

    it('没完成或没有产出时什么都不渲染', () => {
        const { container, rerender } = render(
            <MediaJobResultActions job={job({ status: 'running' })} />
        );
        expect(container.textContent).toBe('');

        rerender(
            <MediaJobResultActions
                job={job({ status: 'completed', stage: 'completed' })}
            />
        );
        expect(container.textContent).toBe('');
    });

    it('烧录好的歌单：上传歌单公开链接，跳过组件守卫并跳到任务页签', async () => {
        const onJobStarted = vi.fn();
        repoMocks.startJob.mockResolvedValue(
            job({ id: 'job-2', kind: 'upload_playlist', label: '我的歌单' })
        );

        render(
            <MediaJobResultActions
                job={burnedPlaylistJob()}
                onJobStarted={onJobStarted}
            />
        );

        fireEvent.click(screen.getByTestId('media-job-publish-playlist'));

        await waitFor(() =>
            expect(repoMocks.startJob).toHaveBeenCalledWith({
                kind: 'upload_playlist',
                inputPath: 'C:/dl/music/我的歌单',
                outputName: '我的歌单'
            })
        );
        await waitFor(() =>
            expect(onJobStarted).toHaveBeenCalledWith(
                expect.objectContaining({ id: 'job-2' })
            )
        );
        expect(serviceMocks.addToast).toHaveBeenCalledWith(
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

    it('歌单上传不需要 ffmpeg：报缺组件也不弹安装对话框', async () => {
        repoMocks.startJob.mockRejectedValue(TOOL_MISSING);

        render(<MediaJobResultActions job={burnedPlaylistJob()} />);
        fireEvent.click(screen.getByTestId('media-job-publish-playlist'));

        await waitFor(() =>
            expect(serviceMocks.addToast).toHaveBeenCalledWith(
                expect.objectContaining({ type: 'error' })
            )
        );
        expect(screen.queryByTestId('media-tool-install-dialog')).toBeNull();
        expect(repoMocks.installTool).not.toHaveBeenCalled();
        expect(window.location.hash).toBe('');
    });

    it('调用方自己管歌单发布时不重复起任务', () => {
        const onPublish = vi.fn();
        render(
            <MediaJobResultActions
                job={burnedPlaylistJob()}
                onUpload={vi.fn()}
                onPublish={onPublish}
            />
        );

        fireEvent.click(screen.getByTestId('media-job-publish-playlist'));

        expect(onPublish).toHaveBeenCalledTimes(1);
        expect(repoMocks.startJob).not.toHaveBeenCalled();
    });

    it('歌单上传任务：公开链接只读框与复制，没有过期时间就不显示有效期', () => {
        render(
            <MediaJobResultActions
                job={job({
                    kind: 'upload_playlist',
                    label: '我的歌单',
                    status: 'completed',
                    stage: 'completed',
                    outputPath: 'C:/dl/music/我的歌单',
                    outputUrl: 'https://cdn.example/s/index.m3u8',
                    message: null
                })}
            />
        );

        const field = screen.getByTestId(
            'media-job-public-url'
        ) as HTMLInputElement;
        expect(field.value).toBe('https://cdn.example/s/index.m3u8');
        expect(screen.queryByTestId('media-job-valid-until')).toBeNull();
        expect(screen.queryByTestId('media-job-copy-path')).toBeNull();
        expect(screen.queryByTestId('media-job-publish-playlist')).toBeNull();

        fireEvent.click(screen.getByTestId('media-job-public-copy'));
        expect(serviceMocks.copyTextToClipboard).toHaveBeenCalledWith(
            'https://cdn.example/s/index.m3u8',
            COPY_OPTIONS
        );
    });
});
