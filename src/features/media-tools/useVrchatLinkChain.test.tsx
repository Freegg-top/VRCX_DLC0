// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MediaDownloadJob } from '@/platform/tauri/bindings';

import type { MediaJob } from './mediaToolsRepository';

const repoMocks = vi.hoisted(() => ({
    startJob: vi.fn(),
    listJobs: vi.fn(),
    cancelJob: vi.fn(),
    removeJob: vi.fn(),
    getBiliSession: vi.fn(),
    getBiliDash: vi.fn(),
    getToolStatus: vi.fn(),
    installTool: vi.fn(),
    setToolPath: vi.fn()
}));

const transferMocks = vi.hoisted(() => ({
    startDownload: vi.fn()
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

vi.mock('./mediaToolsRepository', () => repoMocks);
vi.mock(
    '@/features/media-library/mediaTransferRepository',
    () => transferMocks
);
vi.mock('@/platform/tauri/events', () => ({
    onTauriEvent: eventMocks.onTauriEvent
}));

import { useVrchatLinkChain, type VrchatLinkChain } from './useVrchatLinkChain';

const BVID = 'BV1GJ411x7h7';
const CID = 137649199;
const TITLE = 'Never Gonna Give You Up';
const PLAIN_URL = 'https://cn.bilivideo.com/part1.mp4?sign=abc';

let jobSeq = 0;

function mediaJob(overrides: Partial<MediaJob> = {}): MediaJob {
    return {
        id: 'job-1',
        kind: 'merge_dash',
        label: `${TITLE}.mp4`,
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

function downloadJob(
    overrides: Partial<MediaDownloadJob> = {}
): MediaDownloadJob {
    return {
        id: 'dl-1',
        url: PLAIN_URL,
        fileName: `${TITLE}.mp4`,
        targetPath: `C:/dl/${TITLE}.mp4`,
        totalBytes: 100,
        receivedBytes: 0,
        status: 'queued',
        error: null,
        createdAt: 1,
        bytesPerSecond: null,
        ...overrides
    };
}

function chainInput(overrides: Record<string, unknown> = {}) {
    return {
        bvid: BVID,
        cid: CID,
        title: TITLE,
        withDanmaku: true,
        plainUrl: PLAIN_URL,
        quality: 80,
        hasDash: true,
        ...overrides
    } as Parameters<VrchatLinkChain['start']>[0];
}

/** 已经起过的任务：按 kind 给一个稳定的 id，断言时好认。 */
function startedKinds(): string[] {
    return repoMocks.startJob.mock.calls.map(
        (call) => (call[0] as { kind?: string }).kind ?? ''
    );
}

async function mount() {
    const view = renderHook(() => useVrchatLinkChain());
    await act(async () => {});
    return view;
}

async function startChain(
    result: { current: VrchatLinkChain },
    input = chainInput()
) {
    await act(async () => {
        result.current.start(input);
    });
}

function emitJob(job: MediaJob) {
    act(() => {
        eventMocks.emit('media-job-progress', job);
    });
}

function emitDownload(job: MediaDownloadJob) {
    act(() => {
        eventMocks.emit('media-download-progress', job);
    });
}

beforeEach(() => {
    jobSeq = 0;
    for (const mock of Object.values(repoMocks)) {
        mock.mockReset();
    }
    for (const mock of Object.values(transferMocks)) {
        mock.mockReset();
    }
    eventMocks.handlers.clear();
    eventMocks.onTauriEvent.mockClear();

    repoMocks.listJobs.mockResolvedValue([]);
    repoMocks.getToolStatus.mockResolvedValue({
        installed: true,
        installing: false,
        version: '7.1',
        path: 'C:/app/tools/ffmpeg.exe',
        progress: null,
        error: null
    });
    repoMocks.getBiliSession.mockResolvedValue({
        loggedIn: true,
        uid: 1,
        uname: '小明',
        face: null,
        vip: false,
        level: 6
    });
    repoMocks.getBiliDash.mockResolvedValue({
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
    repoMocks.startJob.mockImplementation(
        async (input: { kind?: string; fileName?: string }) => {
            jobSeq += 1;
            return mediaJob({
                id: `job-${jobSeq}`,
                kind: input.kind ?? '',
                label: input.fileName ?? ''
            });
        }
    );
    transferMocks.startDownload.mockImplementation(async () =>
        downloadJob({ id: `dl-${(jobSeq += 1)}` })
    );
});

afterEach(() => {
    cleanup();
});

describe('useVrchatLinkChain 带弹幕', () => {
    it('合并 → 烧录 → 上传依次自动开始，最后给出公开链接与有效期', async () => {
        const { result } = await mount();
        await startChain(result);

        expect(startedKinds()).toEqual(['merge_dash']);
        expect(repoMocks.startJob).toHaveBeenLastCalledWith({
            kind: 'merge_dash',
            videoUrl: 'https://cdn/h264-1080.mp4',
            audioUrl: 'https://cdn/audio.m4s',
            referer: 'https://www.bilibili.com/',
            fileName: `${TITLE}.mp4`
        });
        expect(result.current.state.phase).toBe('running');
        expect(result.current.state.step).toBe('source');

        // 合并完成 → 自动起烧录
        emitJob(
            mediaJob({
                id: 'job-1',
                kind: 'merge_dash',
                status: 'completed',
                stage: 'completed',
                progress: 1,
                outputPath: `C:/dl/${TITLE}.mp4`
            })
        );
        await act(async () => {});
        expect(startedKinds()).toEqual(['merge_dash', 'danmaku_burn']);
        expect(repoMocks.startJob).toHaveBeenLastCalledWith({
            kind: 'danmaku_burn',
            inputPath: `C:/dl/${TITLE}.mp4`,
            cid: CID,
            fileName: `${TITLE}.弹幕.mp4`
        });
        expect(result.current.state.step).toBe('danmaku');

        // 烧录完成 → 自动起上传
        emitJob(
            mediaJob({
                id: 'job-2',
                kind: 'danmaku_burn',
                status: 'completed',
                stage: 'completed',
                progress: 1,
                outputPath: `C:/dl/${TITLE}.弹幕.mp4`
            })
        );
        await act(async () => {});
        expect(startedKinds()).toEqual([
            'merge_dash',
            'danmaku_burn',
            'upload_public'
        ]);
        expect(repoMocks.startJob).toHaveBeenLastCalledWith({
            kind: 'upload_public',
            path: `C:/dl/${TITLE}.弹幕.mp4`
        });
        expect(result.current.state.step).toBe('upload');

        // 上传完成 → 公开链接
        emitJob(
            mediaJob({
                id: 'job-3',
                kind: 'upload_public',
                status: 'completed',
                stage: 'completed',
                progress: 1,
                outputUrl: 'https://egg.freegg.top/p/abc.mp4',
                message: '2026-12-17T12:00:00.000Z'
            })
        );
        await act(async () => {});

        expect(result.current.state.phase).toBe('done');
        expect(result.current.state.publicUrl).toBe(
            'https://egg.freegg.top/p/abc.mp4'
        );
        expect(result.current.state.expiry).toBe('2026-12-17T12:00:00.000Z');
        expect(startedKinds()).toHaveLength(3);
    });

    it('不带弹幕时合并完成后直接上传', async () => {
        const { result } = await mount();
        await startChain(result, chainInput({ withDanmaku: false }));

        emitJob(
            mediaJob({
                id: 'job-1',
                kind: 'merge_dash',
                status: 'completed',
                stage: 'completed',
                progress: 1,
                outputPath: `C:/dl/${TITLE}.mp4`
            })
        );
        await act(async () => {});

        expect(startedKinds()).toEqual(['merge_dash', 'upload_public']);
        expect(repoMocks.startJob).toHaveBeenLastCalledWith({
            kind: 'upload_public',
            path: `C:/dl/${TITLE}.mp4`
        });
    });
});

describe('useVrchatLinkChain 第一步的两种来源', () => {
    it('最佳档位没有分流时走下载管理，下载完成后接着烧录与上传', async () => {
        const { result } = await mount();
        await startChain(result, chainInput({ hasDash: false, quality: null }));

        expect(repoMocks.startJob).not.toHaveBeenCalled();
        expect(transferMocks.startDownload).toHaveBeenCalledWith({
            url: PLAIN_URL,
            fileName: `${TITLE}.mp4`,
            referer: 'https://www.bilibili.com/'
        });
        expect(result.current.state.step).toBe('source');

        emitDownload(
            downloadJob({
                id: 'dl-1',
                status: 'completed',
                receivedBytes: 100
            })
        );
        await act(async () => {});
        expect(startedKinds()).toEqual(['danmaku_burn']);
        expect(repoMocks.startJob).toHaveBeenLastCalledWith({
            kind: 'danmaku_burn',
            inputPath: `C:/dl/${TITLE}.mp4`,
            cid: CID,
            fileName: `${TITLE}.弹幕.mp4`
        });

        emitJob(
            mediaJob({
                id: 'job-2',
                kind: 'danmaku_burn',
                status: 'completed',
                stage: 'completed',
                progress: 1,
                outputPath: `C:/dl/${TITLE}.弹幕.mp4`
            })
        );
        await act(async () => {});
        expect(startedKinds()).toEqual(['danmaku_burn', 'upload_public']);
    });

    it('合并起不来（没有分流）时退回直链下载', async () => {
        repoMocks.getBiliDash.mockResolvedValue({ video: [], audio: [] });
        const { result } = await mount();
        await startChain(result, chainInput({ hasDash: undefined }));

        expect(repoMocks.startJob).not.toHaveBeenCalled();
        expect(transferMocks.startDownload).toHaveBeenCalledTimes(1);
        expect(result.current.state.phase).toBe('running');
    });

    it('B 站没登录时退回直链下载', async () => {
        repoMocks.getBiliSession.mockResolvedValue({
            loggedIn: false,
            uid: null,
            uname: null,
            face: null,
            vip: false,
            level: null
        });
        const { result } = await mount();
        await startChain(result);

        expect(transferMocks.startDownload).toHaveBeenCalledTimes(1);
        expect(result.current.state.phase).toBe('running');
    });

    it('没有直链可退回时，合并起不来就停在报错上', async () => {
        repoMocks.getBiliDash.mockResolvedValue({ video: [], audio: [] });
        const { result } = await mount();
        await startChain(result, chainInput({ plainUrl: null }));

        expect(transferMocks.startDownload).not.toHaveBeenCalled();
        expect(result.current.state.phase).toBe('error');
        expect(result.current.state.failedStep).toBe('source');
        expect(result.current.state.error).toContain('没有可用的音视频流');
    });
});

describe('useVrchatLinkChain 失败与重试', () => {
    it('某一步失败就停住，重试从这一步继续，不重跑已完成的步骤', async () => {
        const { result } = await mount();
        await startChain(result);

        emitJob(
            mediaJob({
                id: 'job-1',
                kind: 'merge_dash',
                status: 'completed',
                stage: 'completed',
                progress: 1,
                outputPath: `C:/dl/${TITLE}.mp4`
            })
        );
        await act(async () => {});
        expect(startedKinds()).toEqual(['merge_dash', 'danmaku_burn']);

        emitJob(
            mediaJob({
                id: 'job-2',
                kind: 'danmaku_burn',
                status: 'failed',
                stage: 'failed',
                message: '弹幕烧录失败'
            })
        );
        await act(async () => {});

        expect(result.current.state.phase).toBe('error');
        expect(result.current.state.failedStep).toBe('danmaku');
        expect(result.current.state.error).toBe('弹幕烧录失败');
        // 失败后不会自己往下走。
        expect(startedKinds()).toEqual(['merge_dash', 'danmaku_burn']);

        await act(async () => {
            result.current.retry();
        });

        expect(startedKinds()).toEqual([
            'merge_dash',
            'danmaku_burn',
            'danmaku_burn'
        ]);
        expect(repoMocks.startJob).toHaveBeenLastCalledWith({
            kind: 'danmaku_burn',
            inputPath: `C:/dl/${TITLE}.mp4`,
            cid: CID,
            fileName: `${TITLE}.弹幕.mp4`
        });
        expect(result.current.state.phase).toBe('running');
        expect(result.current.state.failedStep).toBeNull();
    });

    it('任务被取消时同样停住并可重试', async () => {
        const { result } = await mount();
        await startChain(result);

        emitJob(
            mediaJob({
                id: 'job-1',
                kind: 'merge_dash',
                status: 'cancelled',
                stage: 'cancelled'
            })
        );
        await act(async () => {});

        expect(result.current.state.phase).toBe('error');
        expect(result.current.state.failedStep).toBe('source');
        expect(startedKinds()).toEqual(['merge_dash']);

        await act(async () => {
            result.current.retry();
        });
        expect(startedKinds()).toEqual(['merge_dash', 'merge_dash']);
    });

    it('下载失败时停在第一步，重试重新下载', async () => {
        const { result } = await mount();
        await startChain(result, chainInput({ hasDash: false }));

        emitDownload(
            downloadJob({ id: 'dl-1', status: 'failed', error: '连接被重置' })
        );
        await act(async () => {});

        expect(result.current.state.phase).toBe('error');
        expect(result.current.state.error).toBe('连接被重置');
        expect(repoMocks.startJob).not.toHaveBeenCalled();

        await act(async () => {
            result.current.retry();
        });
        expect(transferMocks.startDownload).toHaveBeenCalledTimes(2);
    });

    it('上传要登录网站账号时给出登录入口', async () => {
        const { result } = await mount();
        await startChain(result, chainInput({ withDanmaku: false }));

        repoMocks.startJob.mockRejectedValueOnce(new Error('请先登录'));
        emitJob(
            mediaJob({
                id: 'job-1',
                kind: 'merge_dash',
                status: 'completed',
                stage: 'completed',
                progress: 1,
                outputPath: `C:/dl/${TITLE}.mp4`
            })
        );
        await act(async () => {});

        expect(result.current.state.phase).toBe('error');
        expect(result.current.state.failedStep).toBe('upload');
        expect(result.current.state.login).toBe('website');
        expect(result.current.state.error).toBe('请先登录');
    });

    it('完成的任务没给出本机文件时停下来，不去起下一步', async () => {
        const { result } = await mount();
        await startChain(result);

        emitJob(
            mediaJob({
                id: 'job-1',
                kind: 'merge_dash',
                status: 'completed',
                stage: 'completed',
                progress: 1,
                outputPath: null
            })
        );
        await act(async () => {});

        expect(result.current.state.phase).toBe('error');
        expect(result.current.state.failedStep).toBe('source');
        expect(result.current.state.error).toBe(
            'view.media_tools.vrchat_link_no_output'
        );
        expect(startedKinds()).toEqual(['merge_dash']);
    });
});

describe('useVrchatLinkChain 不会重复起步骤', () => {
    it('同一条完成快照重复到达也只起一次下一步', async () => {
        const { result } = await mount();
        await startChain(result);

        const completed = mediaJob({
            id: 'job-1',
            kind: 'merge_dash',
            status: 'completed',
            stage: 'completed',
            progress: 1,
            outputPath: `C:/dl/${TITLE}.mp4`
        });
        emitJob(completed);
        await act(async () => {});
        emitJob(completed);
        await act(async () => {});
        emitJob(completed);
        await act(async () => {});

        expect(startedKinds()).toEqual(['merge_dash', 'danmaku_burn']);
    });

    it('任务列表刷新（listJobs 回来重盖一遍）不会让链重跑或卡住', async () => {
        let resolveList: (jobs: MediaJob[]) => void = () => {};
        repoMocks.listJobs.mockImplementation(
            () =>
                new Promise<MediaJob[]>((resolve) => {
                    resolveList = resolve;
                })
        );
        const { result } = renderHook(() => useVrchatLinkChain());

        await startChain(result);
        expect(startedKinds()).toEqual(['merge_dash']);

        // 列表接口回来：带上链上那条任务的完成快照。
        await act(async () => {
            resolveList([
                mediaJob({
                    id: 'job-1',
                    kind: 'merge_dash',
                    status: 'completed',
                    stage: 'completed',
                    progress: 1,
                    outputPath: `C:/dl/${TITLE}.mp4`
                })
            ]);
        });
        await act(async () => {});

        expect(startedKinds()).toEqual(['merge_dash', 'danmaku_burn']);
        expect(result.current.state.step).toBe('danmaku');
    });

    it('链还在跑时再点「生成」不会另起一条链', async () => {
        const { result } = await mount();
        await startChain(result);
        await startChain(result);

        expect(startedKinds()).toEqual(['merge_dash']);
    });

    it('无关的任务不影响链', async () => {
        const { result } = await mount();
        await startChain(result);

        emitJob(
            mediaJob({
                id: 'unrelated',
                kind: 'upload_public',
                status: 'completed',
                stage: 'completed',
                outputUrl: 'https://egg.freegg.top/p/other.mp4'
            })
        );
        await act(async () => {});

        expect(startedKinds()).toEqual(['merge_dash']);
        expect(result.current.state.publicUrl).toBeNull();
        expect(result.current.state.phase).toBe('running');
    });
});
