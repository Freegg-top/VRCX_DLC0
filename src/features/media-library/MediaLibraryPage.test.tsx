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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MediaJob } from '@/features/media-tools/mediaToolsRepository';
import type {
    MediaDownloadJob,
    MediaParseHistoryRow
} from '@/platform/tauri/bindings';

const repoMocks = vi.hoisted(() => ({
    listHistory: vi.fn(),
    removeHistory: vi.fn(),
    clearHistory: vi.fn(),
    upsertHistory: vi.fn(),
    listDownloads: vi.fn(),
    startDownload: vi.fn(),
    pauseDownload: vi.fn(),
    resumeDownload: vi.fn(),
    cancelDownload: vi.fn(),
    removeDownload: vi.fn(),
    revealDownload: vi.fn(),
    getDownloadDir: vi.fn(),
    setDownloadDir: vi.fn(),
    pickFolder: vi.fn(),
    getServerStatus: vi.fn(),
    setServerLan: vi.fn(),
    getServerUrlFor: vi.fn()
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

const serviceMocks = vi.hoisted(() => ({
    addToast: vi.fn(),
    copyTextToClipboard: vi.fn()
}));

const navigateMock = vi.hoisted(() => vi.fn());

const linkParseMocks = vi.hoisted(() => ({
    openDialog: vi.fn()
}));

vi.mock('@/features/media-library/mediaTransferRepository', () => repoMocks);
vi.mock('@/features/media-tools/mediaToolsRepository', () => mediaToolMocks);
vi.mock('@/features/link-parse/linkParseStore', () => ({
    useLinkParseStore: {
        getState: () => linkParseMocks
    }
}));
vi.mock('@/platform/tauri/events', () => ({
    onTauriEvent: eventMocks.onTauriEvent
}));
vi.mock('@/services/toastService', () => ({
    toast: { add: serviceMocks.addToast, close: vi.fn() }
}));
vi.mock('@/services/clipboardService', () => ({
    copyTextToClipboard: serviceMocks.copyTextToClipboard
}));
vi.mock('react-router', () => ({
    useNavigate: () => navigateMock
}));

import { MediaLibraryPage } from './MediaLibraryPage';

function job(overrides: Partial<MediaDownloadJob> = {}): MediaDownloadJob {
    return {
        id: 'dl-1',
        url: 'https://cdn/a.mp4',
        fileName: 'a.mp4',
        targetPath: 'C:/dl/a.mp4',
        totalBytes: 2097152,
        receivedBytes: 0,
        status: 'queued',
        error: null,
        createdAt: 1,
        bytesPerSecond: null,
        ...overrides
    };
}

function historyRow(
    overrides: Partial<MediaParseHistoryRow> = {}
): MediaParseHistoryRow {
    return {
        id: 1,
        createdAt: new Date().toISOString(),
        kind: 'video',
        platform: 'bili',
        itemKey: 'BV1GJ411x7h7',
        input: 'BV1GJ411x7h7',
        title: 'Never Gonna Give You Up',
        owner: '索尼音乐中国',
        coverUrl: '',
        extra: '{}',
        ...overrides
    };
}

const defaultDir = { dir: 'D:\\VRCX_DLC0\\Downloads', isDefault: true };
const serverStopped = {
    running: true,
    port: 8787,
    loopbackBaseUrl: 'http://127.0.0.1:8787',
    lanBaseUrl: null
};

function mediaJob(overrides: Partial<MediaJob> = {}): MediaJob {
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

function toolStatus(overrides: Record<string, unknown> = {}) {
    return {
        installed: false,
        installing: false,
        version: null,
        path: null,
        progress: null,
        error: null,
        ...overrides
    };
}

beforeEach(() => {
    for (const mock of Object.values(repoMocks)) {
        mock.mockReset();
    }
    eventMocks.handlers.clear();
    eventMocks.onTauriEvent.mockClear();
    serviceMocks.addToast.mockReset();
    serviceMocks.copyTextToClipboard.mockReset();
    navigateMock.mockReset();
    linkParseMocks.openDialog.mockReset();

    repoMocks.listHistory.mockResolvedValue([historyRow()]);
    repoMocks.removeHistory.mockResolvedValue(1);
    repoMocks.clearHistory.mockResolvedValue(1);
    repoMocks.listDownloads.mockResolvedValue([
        job({
            id: 'dl-done',
            fileName: 'done.mp4',
            status: 'completed',
            receivedBytes: 2097152
        })
    ]);
    repoMocks.removeDownload.mockResolvedValue(null);
    repoMocks.revealDownload.mockResolvedValue(null);
    repoMocks.getDownloadDir.mockResolvedValue(defaultDir);
    repoMocks.getServerStatus.mockResolvedValue(serverStopped);

    for (const mock of Object.values(mediaToolMocks)) {
        mock.mockReset();
    }
    mediaToolMocks.getToolStatus.mockResolvedValue(toolStatus());
    mediaToolMocks.listJobs.mockResolvedValue([]);
    window.location.hash = '';
});

afterEach(() => {
    cleanup();
    window.location.hash = '';
});

describe('MediaLibraryPage 解析历史', () => {
    it('渲染标题、说明与历史列表', async () => {
        render(<MediaLibraryPage />);

        expect(screen.getByText('view.media_library.title')).toBeTruthy();
        expect(screen.getByText('view.media_library.description')).toBeTruthy();
        await waitFor(() =>
            expect(screen.getByText('Never Gonna Give You Up')).toBeTruthy()
        );
        expect(screen.getByText('索尼音乐中国')).toBeTruthy();
        expect(
            screen.getByText('view.freegg_video.platform_bili')
        ).toBeTruthy();
        expect(screen.getByText('view.media_library.kind_video')).toBeTruthy();
        expect(
            screen.getByText('view.media_library.time_just_now')
        ).toBeTruthy();
    });

    it('没有历史时显示空态', async () => {
        repoMocks.listHistory.mockResolvedValue([]);
        render(<MediaLibraryPage />);

        await waitFor(() =>
            expect(
                screen.getByText('view.media_library.history_empty_title')
            ).toBeTruthy()
        );
    });

    it('「重新解析」打开链接解析弹窗并预填原来的输入', async () => {
        render(<MediaLibraryPage />);
        await waitFor(() =>
            expect(
                screen.getByTestId('media-library-history-reparse')
            ).toBeTruthy()
        );

        fireEvent.click(screen.getByTestId('media-library-history-reparse'));

        expect(linkParseMocks.openDialog).toHaveBeenCalledWith('BV1GJ411x7h7');
        // 解析页已经删掉：不再跳路由，弹窗由全局宿主打开。
        expect(navigateMock).not.toHaveBeenCalled();
    });

    it('「复制链接」复制的是原始输入', async () => {
        render(<MediaLibraryPage />);
        await waitFor(() =>
            expect(
                screen.getByTestId('media-library-history-copy')
            ).toBeTruthy()
        );

        fireEvent.click(screen.getByTestId('media-library-history-copy'));

        expect(serviceMocks.copyTextToClipboard).toHaveBeenCalledWith(
            'BV1GJ411x7h7',
            {
                successMessage: 'view.freegg_parse.copied',
                errorMessage: 'view.freegg_parse.copy_failed'
            }
        );
    });

    it('删除单条历史', async () => {
        render(<MediaLibraryPage />);
        await waitFor(() =>
            expect(
                screen.getByTestId('media-library-history-delete')
            ).toBeTruthy()
        );

        fireEvent.click(screen.getByTestId('media-library-history-delete'));

        await waitFor(() =>
            expect(repoMocks.removeHistory).toHaveBeenCalledWith(1)
        );
        await waitFor(() =>
            expect(screen.queryByTestId('media-library-history-row')).toBeNull()
        );
    });

    it('清空历史要先确认', async () => {
        render(<MediaLibraryPage />);
        await waitFor(() =>
            expect(
                screen.getByTestId('media-library-history-clear')
            ).toBeTruthy()
        );

        fireEvent.click(screen.getByTestId('media-library-history-clear'));
        await waitFor(() =>
            expect(
                screen.getByText('view.media_library.clear_history_title')
            ).toBeTruthy()
        );
        expect(repoMocks.clearHistory).not.toHaveBeenCalled();

        fireEvent.click(
            screen.getByTestId('media-library-history-clear-confirm')
        );

        await waitFor(() =>
            expect(repoMocks.clearHistory).toHaveBeenCalledTimes(1)
        );
        await waitFor(() =>
            expect(screen.queryByTestId('media-library-history-row')).toBeNull()
        );
    });
});

describe('MediaLibraryPage 下载', () => {
    async function openDownloadsTab() {
        render(<MediaLibraryPage />);
        fireEvent.click(screen.getByTestId('media-library-tab-downloads'));
        await waitFor(() =>
            expect(repoMocks.listDownloads).toHaveBeenCalledTimes(1)
        );
        await waitFor(() =>
            expect(
                screen.getByTestId('media-library-downloads-table')
            ).toBeTruthy()
        );
    }

    it('列表里的任务渲染成表格行，已完成的给出打开位置与删除', async () => {
        await openDownloadsTab();

        expect(screen.getByText('done.mp4')).toBeTruthy();
        expect(screen.getByText('2.0 MB / 2.0 MB')).toBeTruthy();
        // 「已完成」在筛选按钮里也出现一次，这里只看行内的状态徽标。
        expect(
            within(screen.getByTestId('media-library-download-row')).getByText(
                'view.media_library.status_completed'
            )
        ).toBeTruthy();
        expect(
            screen.getByTestId('media-library-download-reveal')
        ).toBeTruthy();
        expect(
            screen.getByTestId('media-library-download-delete-file')
        ).toBeTruthy();
        expect(
            screen.getByTestId('media-library-download-remove-record')
        ).toBeTruthy();
        expect(screen.queryByTestId('media-library-download-pause')).toBeNull();
    });

    it('进度事件更新表格：字节、进度条、速度与状态', async () => {
        await openDownloadsTab();

        act(() => {
            eventMocks.emit(
                'media-download-progress',
                job({
                    id: 'dl-live',
                    fileName: 'live.mp4',
                    status: 'downloading',
                    receivedBytes: 1048576,
                    bytesPerSecond: 524288,
                    createdAt: 2
                })
            );
        });

        await waitFor(() => expect(screen.getByText('live.mp4')).toBeTruthy());
        expect(screen.getByText('1.0 MB / 2.0 MB')).toBeTruthy();
        expect(screen.getByText('512 KB/s')).toBeTruthy();
        expect(
            screen.getByText('view.media_library.status_downloading')
        ).toBeTruthy();
    });

    it('进行中的任务可以暂停与取消', async () => {
        await openDownloadsTab();
        repoMocks.pauseDownload.mockResolvedValue(
            job({ id: 'dl-live', status: 'paused' })
        );

        act(() => {
            eventMocks.emit(
                'media-download-progress',
                job({
                    id: 'dl-live',
                    fileName: 'live.mp4',
                    status: 'downloading'
                })
            );
        });
        await waitFor(() =>
            expect(
                screen.getByTestId('media-library-download-pause')
            ).toBeTruthy()
        );

        fireEvent.click(screen.getByTestId('media-library-download-pause'));

        await waitFor(() =>
            expect(repoMocks.pauseDownload).toHaveBeenCalledWith('dl-live')
        );
        await waitFor(() =>
            expect(
                screen.getByText('view.media_library.status_paused')
            ).toBeTruthy()
        );
        expect(
            screen.getByTestId('media-library-download-resume')
        ).toBeTruthy();
    });

    it('失败的任务显示错误原因', async () => {
        await openDownloadsTab();

        act(() => {
            eventMocks.emit(
                'media-download-progress',
                job({
                    id: 'dl-fail',
                    fileName: 'fail.mp4',
                    status: 'failed',
                    error: '连接被重置'
                })
            );
        });

        await waitFor(() =>
            expect(
                screen.getByTestId('media-library-download-error').textContent
            ).toBe('连接被重置')
        );
    });

    it('删除文件要确认，确认后连文件一起删', async () => {
        await openDownloadsTab();

        fireEvent.click(
            screen.getByTestId('media-library-download-delete-file')
        );
        await waitFor(() =>
            expect(
                screen.getByText('view.media_library.delete_file_title')
            ).toBeTruthy()
        );
        expect(repoMocks.removeDownload).not.toHaveBeenCalled();

        fireEvent.click(
            screen.getByTestId('media-library-download-delete-confirm')
        );

        await waitFor(() =>
            expect(repoMocks.removeDownload).toHaveBeenCalledWith(
                'dl-done',
                true
            )
        );
        await waitFor(() => expect(screen.queryByText('done.mp4')).toBeNull());
    });

    it('移除记录只删记录，不动文件', async () => {
        await openDownloadsTab();

        fireEvent.click(
            screen.getByTestId('media-library-download-remove-record')
        );

        await waitFor(() =>
            expect(repoMocks.removeDownload).toHaveBeenCalledWith(
                'dl-done',
                false
            )
        );
    });

    it('没有任务时显示空态', async () => {
        repoMocks.listDownloads.mockResolvedValue([]);
        render(<MediaLibraryPage />);
        fireEvent.click(screen.getByTestId('media-library-tab-downloads'));

        await waitFor(() =>
            expect(
                screen.getByText('view.media_library.downloads_empty_title')
            ).toBeTruthy()
        );
    });
});

describe('MediaLibraryPage 下载信息与筛选', () => {
    async function openDownloadsTab() {
        render(<MediaLibraryPage />);
        fireEvent.click(screen.getByTestId('media-library-tab-downloads'));
        await waitFor(() =>
            expect(repoMocks.listDownloads).toHaveBeenCalledTimes(1)
        );
        await waitFor(() =>
            expect(
                screen.getByTestId('media-library-downloads-table')
            ).toBeTruthy()
        );
    }

    function emit(overrides: Partial<MediaDownloadJob>) {
        act(() => {
            eventMocks.emit('media-download-progress', job(overrides));
        });
    }

    /** 按文件名找到那一行，后面的断言都只看这一行。 */
    function rowFor(fileName: string): HTMLElement {
        const row = screen
            .getAllByTestId('media-library-download-row')
            .find((item) => within(item).queryByText(fileName));
        if (!row) {
            throw new Error(`找不到 ${fileName} 那一行`);
        }
        return row;
    }

    function rowNames(): string[] {
        return screen
            .getAllByTestId('media-library-download-row')
            .map((row) => within(row).getByText(/\.mp4$/).textContent ?? '');
    }

    it('进行中的任务给出百分比、速度、剩余时间与已用时', async () => {
        await openDownloadsTab();

        emit({
            id: 'dl-live',
            fileName: 'live.mp4',
            status: 'downloading',
            receivedBytes: 1048576,
            totalBytes: 2097152,
            bytesPerSecond: 524288,
            createdAt: Date.now()
        });

        await waitFor(() => expect(screen.getByText('live.mp4')).toBeTruthy());
        const row = rowFor('live.mp4');
        expect(
            within(row).getByTestId('media-library-download-percent')
                .textContent
        ).toBe('50%');
        expect(
            within(row).getByTestId('media-library-download-speed').textContent
        ).toBe('512 KB/s');
        expect(
            within(row).getByTestId('media-library-download-eta').textContent
        ).toBe('view.media_library.eta_remaining');
        expect(
            within(row).getByTestId('media-library-download-time').textContent
        ).toBe('view.media_library.elapsed');
    });

    it('速度取最近几个采样的平均，不跟着单次抖动跳', async () => {
        await openDownloadsTab();

        emit({
            id: 'dl-live',
            fileName: 'live.mp4',
            status: 'downloading',
            receivedBytes: 1,
            totalBytes: 2097152,
            bytesPerSecond: 1048576
        });
        await waitFor(() => expect(screen.getByText('live.mp4')).toBeTruthy());

        emit({
            id: 'dl-live',
            fileName: 'live.mp4',
            status: 'downloading',
            receivedBytes: 2,
            totalBytes: 2097152,
            bytesPerSecond: 3145728
        });

        await waitFor(() =>
            expect(
                within(rowFor('live.mp4')).getByTestId(
                    'media-library-download-speed'
                ).textContent
            ).toBe('2.0 MB/s')
        );
    });

    it('总大小未知时只给已收与速度，不给百分比也不给「最长剩余」', async () => {
        await openDownloadsTab();

        emit({
            id: 'dl-live',
            fileName: 'live.mp4',
            status: 'downloading',
            receivedBytes: 4096,
            totalBytes: null,
            bytesPerSecond: 1024
        });

        await waitFor(() => expect(screen.getByText('live.mp4')).toBeTruthy());
        const row = rowFor('live.mp4');
        expect(
            within(row).getByTestId('media-library-download-size').textContent
        ).toBe('4.0 KB');
        expect(
            within(row).getByTestId('media-library-download-speed').textContent
        ).toBe('1.0 KB/s');
        expect(
            within(row).queryByTestId('media-library-download-percent')
        ).toBeNull();
        expect(within(row).queryByText('0%')).toBeNull();
        expect(
            within(row).getByTestId('media-library-download-eta').textContent
        ).toBe('view.media_library.eta_unknown');
        expect(
            screen.queryByText('view.media_library.summary_longest_remaining')
        ).toBeNull();
    });

    it('暂停的任务给占位速度与「已暂停 · 已接收」', async () => {
        await openDownloadsTab();

        emit({
            id: 'dl-paused',
            fileName: 'paused.mp4',
            status: 'paused',
            receivedBytes: 1048576,
            totalBytes: 2097152,
            bytesPerSecond: 524288
        });

        await waitFor(() =>
            expect(screen.getByText('paused.mp4')).toBeTruthy()
        );
        const row = rowFor('paused.mp4');
        expect(
            within(row).getByTestId('media-library-download-speed').textContent
        ).toBe('—');
        expect(
            within(row).getByTestId('media-library-download-paused-note')
        ).toBeTruthy();
        expect(
            within(row).queryByTestId('media-library-download-eta')
        ).toBeNull();
    });

    it('失败的任务给出重试，按原地址与文件名重新排队', async () => {
        await openDownloadsTab();
        repoMocks.startDownload.mockResolvedValue(
            job({ id: 'dl-retry', fileName: 'retry.mp4', status: 'queued' })
        );

        emit({
            id: 'dl-fail',
            fileName: 'fail.mp4',
            status: 'failed',
            error: '连接被重置'
        });

        await waitFor(() =>
            expect(
                screen.getByTestId('media-library-download-retry')
            ).toBeTruthy()
        );
        fireEvent.click(screen.getByTestId('media-library-download-retry'));

        await waitFor(() =>
            expect(repoMocks.startDownload).toHaveBeenCalledWith({
                url: 'https://cdn/a.mp4',
                fileName: 'fail.mp4'
            })
        );
        await waitFor(() => expect(screen.getByText('retry.mp4')).toBeTruthy());
    });

    it('汇总行：进行中数量、总速度与最长剩余；没有进行中的任务时不显示', async () => {
        await openDownloadsTab();
        expect(
            screen.queryByTestId('media-library-downloads-summary')
        ).toBeNull();

        emit({
            id: 'dl-live',
            fileName: 'live.mp4',
            status: 'downloading',
            receivedBytes: 0,
            totalBytes: 2097152,
            bytesPerSecond: 524288
        });

        await waitFor(() =>
            expect(
                screen.getByTestId('media-library-downloads-summary')
            ).toBeTruthy()
        );
        const summary = screen.getByTestId('media-library-downloads-summary');
        expect(
            within(summary).getByText('view.media_library.summary_active_count')
        ).toBeTruthy();
        expect(
            within(summary).getByText('view.media_library.summary_total_speed')
        ).toBeTruthy();
        expect(
            within(summary).getByText(
                'view.media_library.summary_longest_remaining'
            )
        ).toBeTruthy();
    });

    it('筛选：全部 / 进行中 / 已完成', async () => {
        await openDownloadsTab();
        emit({
            id: 'dl-live',
            fileName: 'live.mp4',
            status: 'downloading'
        });
        await waitFor(() => expect(screen.getByText('live.mp4')).toBeTruthy());

        fireEvent.click(
            screen.getByTestId('media-library-downloads-filter-active')
        );
        await waitFor(() => expect(screen.queryByText('done.mp4')).toBeNull());
        expect(screen.getByText('live.mp4')).toBeTruthy();

        fireEvent.click(
            screen.getByTestId('media-library-downloads-filter-completed')
        );
        await waitFor(() => expect(screen.queryByText('live.mp4')).toBeNull());
        expect(screen.getByText('done.mp4')).toBeTruthy();

        fireEvent.click(
            screen.getByTestId('media-library-downloads-filter-all')
        );
        await waitFor(() => expect(screen.getByText('live.mp4')).toBeTruthy());
    });

    it('筛选下没有任务时给提示，不留一张空表', async () => {
        await openDownloadsTab();

        fireEvent.click(
            screen.getByTestId('media-library-downloads-filter-active')
        );

        await waitFor(() =>
            expect(
                screen.getByTestId('media-library-downloads-filter-empty')
            ).toBeTruthy()
        );
        expect(
            screen.queryByTestId('media-library-downloads-table')
        ).toBeNull();
    });

    it('排序：下载中 → 排队 / 暂停 → 已完成 → 失败 / 取消', async () => {
        await openDownloadsTab();

        emit({
            id: 'dl-cancelled',
            fileName: 'cancelled.mp4',
            status: 'cancelled',
            createdAt: 5
        });
        emit({
            id: 'dl-failed',
            fileName: 'failed.mp4',
            status: 'failed',
            createdAt: 6
        });
        emit({
            id: 'dl-queued',
            fileName: 'queued.mp4',
            status: 'queued',
            createdAt: 8
        });
        emit({
            id: 'dl-paused',
            fileName: 'paused.mp4',
            status: 'paused',
            createdAt: 9
        });
        emit({
            id: 'dl-live',
            fileName: 'downloading.mp4',
            status: 'downloading',
            createdAt: 10
        });

        await waitFor(() =>
            expect(
                screen.getAllByTestId('media-library-download-row')
            ).toHaveLength(6)
        );
        expect(rowNames()).toEqual([
            'downloading.mp4',
            'paused.mp4',
            'queued.mp4',
            'done.mp4',
            'failed.mp4',
            'cancelled.mp4'
        ]);
    });
});

describe('MediaLibraryPage 设置', () => {
    async function openSettingsTab() {
        render(<MediaLibraryPage />);
        fireEvent.click(screen.getByTestId('media-library-tab-settings'));
        await waitFor(() =>
            expect(screen.getByTestId('media-library-dir')).toBeTruthy()
        );
    }

    it('显示当前保存位置与本机地址', async () => {
        await openSettingsTab();

        expect(screen.getByTestId('media-library-dir').textContent).toBe(
            defaultDir.dir
        );
        expect(
            screen.getByText('view.media_library.dir_default_note')
        ).toBeTruthy();
        expect(
            screen.getByTestId('media-library-server-loopback').textContent
        ).toBe('http://127.0.0.1:8787');
        expect(screen.queryByTestId('media-library-server-lan')).toBeNull();
        expect(
            screen.getByText('view.media_library.server_description')
        ).toBeTruthy();
    });

    it('「更改…」选完文件夹后写入保存位置', async () => {
        repoMocks.pickFolder.mockResolvedValue('E:\\Media');
        repoMocks.setDownloadDir.mockResolvedValue({
            dir: 'E:\\Media',
            isDefault: false
        });
        await openSettingsTab();

        fireEvent.click(screen.getByTestId('media-library-dir-change'));

        await waitFor(() =>
            expect(repoMocks.setDownloadDir).toHaveBeenCalledWith('E:\\Media')
        );
        await waitFor(() =>
            expect(screen.getByTestId('media-library-dir').textContent).toBe(
                'E:\\Media'
            )
        );
    });

    it('系统对话框被取消时不改保存位置', async () => {
        repoMocks.pickFolder.mockResolvedValue(null);
        await openSettingsTab();

        fireEvent.click(screen.getByTestId('media-library-dir-change'));

        await waitFor(() =>
            expect(repoMocks.pickFolder).toHaveBeenCalledTimes(1)
        );
        expect(repoMocks.setDownloadDir).not.toHaveBeenCalled();
    });

    it('「恢复默认」把保存位置交回后端', async () => {
        repoMocks.getDownloadDir.mockResolvedValue({
            dir: 'E:\\Media',
            isDefault: false
        });
        repoMocks.setDownloadDir.mockResolvedValue(defaultDir);
        await openSettingsTab();

        fireEvent.click(screen.getByTestId('media-library-dir-reset'));

        await waitFor(() =>
            expect(repoMocks.setDownloadDir).toHaveBeenCalledWith(null)
        );
        await waitFor(() =>
            expect(screen.getByTestId('media-library-dir').textContent).toBe(
                defaultDir.dir
            )
        );
    });

    it('打开局域网访问后显示局域网地址', async () => {
        repoMocks.setServerLan.mockResolvedValue({
            running: true,
            port: 8787,
            loopbackBaseUrl: 'http://127.0.0.1:8787',
            lanBaseUrl: 'http://192.168.1.5:8787'
        });
        await openSettingsTab();

        fireEvent.click(screen.getByTestId('media-library-lan-switch'));

        await waitFor(() =>
            expect(repoMocks.setServerLan).toHaveBeenCalledWith(true)
        );
        await waitFor(() =>
            expect(
                screen.getByTestId('media-library-server-lan').textContent
            ).toBe('http://192.168.1.5:8787')
        );
    });
});

describe('MediaLibraryPage 下载转码', () => {
    it('已完成的下载可以「转成通用格式」，并给出「查看任务」', async () => {
        render(<MediaLibraryPage />);
        fireEvent.click(screen.getByTestId('media-library-tab-downloads'));
        await waitFor(() =>
            expect(
                screen.getByTestId('media-library-downloads-table')
            ).toBeTruthy()
        );
        mediaToolMocks.startJob.mockResolvedValue(
            mediaJob({ kind: 'transcode', label: 'done.通用格式.mp4' })
        );

        fireEvent.click(screen.getByTestId('media-library-download-transcode'));

        await waitFor(() =>
            expect(mediaToolMocks.startJob).toHaveBeenCalledWith({
                kind: 'transcode',
                inputPath: 'C:/dl/a.mp4',
                fileName: 'done.通用格式.mp4'
            })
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

        // toast 上的「查看任务」跳到处理任务页签。
        const toastCall = serviceMocks.addToast.mock.calls.at(-1);
        toastCall?.[0].actionProps.onClick();
        expect(window.location.hash).toBe('#/media-library?tab=jobs');
    });

    it('没下完的任务不给「转成通用格式」', async () => {
        repoMocks.listDownloads.mockResolvedValue([
            job({ id: 'dl-live', status: 'downloading' })
        ]);
        render(<MediaLibraryPage />);
        fireEvent.click(screen.getByTestId('media-library-tab-downloads'));

        await waitFor(() => expect(screen.getByText('a.mp4')).toBeTruthy());
        expect(
            screen.queryByTestId('media-library-download-transcode')
        ).toBeNull();
    });
});

describe('MediaLibraryPage 处理任务', () => {
    async function openJobsTab() {
        render(<MediaLibraryPage />);
        fireEvent.click(screen.getByTestId('media-library-tab-jobs'));
        await waitFor(() =>
            expect(screen.getByTestId('media-library-jobs-table')).toBeTruthy()
        );
    }

    it('任务渲染成表格：类型、名称、阶段与产出操作', async () => {
        mediaToolMocks.listJobs.mockResolvedValue([
            mediaJob({
                id: 'job-done',
                label: '合并.mp4',
                status: 'completed',
                stage: 'completed',
                progress: 1,
                outputPath: 'C:/dl/合并.mp4',
                outputUrl: 'http://127.0.0.1:8787/合并.mp4',
                createdAt: 2
            }),
            mediaJob({
                id: 'job-run',
                kind: 'transcode',
                label: 'a.通用格式.mp4',
                status: 'running',
                stage: 'transcoding',
                progress: 0.4,
                createdAt: 1
            })
        ]);
        await openJobsTab();

        expect(
            screen.getByText('view.media_tools.kind_merge_dash')
        ).toBeTruthy();
        expect(
            screen.getByText('view.media_tools.kind_transcode')
        ).toBeTruthy();
        expect(screen.getByText('合并.mp4')).toBeTruthy();
        expect(
            screen.getByText('view.media_tools.stage_completed')
        ).toBeTruthy();
        expect(
            screen.getByText('view.media_tools.stage_transcoding')
        ).toBeTruthy();
        // 进行中的那条给「取消」，完成的那条给产出操作。
        expect(screen.getByTestId('media-library-job-cancel')).toBeTruthy();
        expect(screen.getByTestId('media-library-job-remove')).toBeTruthy();
        expect(screen.getByTestId('media-job-copy-local-link')).toBeTruthy();
        expect(screen.getByTestId('media-job-upload')).toBeTruthy();
    });

    it('进度事件会更新表格，失败的任务显示后端文案', async () => {
        render(<MediaLibraryPage />);
        fireEvent.click(screen.getByTestId('media-library-tab-jobs'));
        await waitFor(() =>
            expect(mediaToolMocks.listJobs).toHaveBeenCalledTimes(1)
        );

        act(() => {
            eventMocks.emit(
                'media-job-progress',
                mediaJob({
                    id: 'job-live',
                    kind: 'danmaku_burn',
                    label: '标题.弹幕.mp4',
                    status: 'failed',
                    stage: 'failed',
                    message: 'ffmpeg 退出码 1'
                })
            );
        });

        await waitFor(() =>
            expect(screen.getByText('标题.弹幕.mp4')).toBeTruthy()
        );
        expect(screen.getByText('view.media_tools.stage_failed')).toBeTruthy();
        expect(screen.getByTestId('media-library-job-error').textContent).toBe(
            'ffmpeg 退出码 1'
        );
    });

    it('进行中的任务可以取消，结束的任务可以移除', async () => {
        mediaToolMocks.listJobs.mockResolvedValue([
            mediaJob({
                id: 'job-run',
                label: 'running.mp4',
                status: 'running',
                stage: 'merging'
            }),
            mediaJob({
                id: 'job-done',
                label: 'done.mp4',
                status: 'completed',
                stage: 'completed'
            })
        ]);
        mediaToolMocks.cancelJob.mockResolvedValue(
            mediaJob({
                id: 'job-run',
                label: 'running.mp4',
                status: 'cancelled',
                stage: 'cancelled'
            })
        );
        mediaToolMocks.removeJob.mockResolvedValue(null);
        await openJobsTab();

        fireEvent.click(screen.getByTestId('media-library-job-cancel'));
        await waitFor(() =>
            expect(mediaToolMocks.cancelJob).toHaveBeenCalledWith('job-run')
        );
        await waitFor(() =>
            expect(
                screen.getByText('view.media_tools.stage_cancelled')
            ).toBeTruthy()
        );

        // 取消之后两条都结束了：按行找「移除」，只删已完成的那条。
        const doneRow = screen.getByText('done.mp4').closest('tr');
        fireEvent.click(
            within(doneRow as HTMLElement).getByTestId(
                'media-library-job-remove'
            )
        );
        await waitFor(() =>
            expect(mediaToolMocks.removeJob).toHaveBeenCalledWith('job-done')
        );
        await waitFor(() =>
            expect(screen.getAllByTestId('media-library-job-row')).toHaveLength(
                1
            )
        );
        expect(screen.queryByText('done.mp4')).toBeNull();
    });

    it('没有任务时显示空态', async () => {
        render(<MediaLibraryPage />);
        fireEvent.click(screen.getByTestId('media-library-tab-jobs'));

        await waitFor(() =>
            expect(
                screen.getByText('view.media_tools.jobs_empty_title')
            ).toBeTruthy()
        );
    });

    it('#/media-library?tab=jobs 直接打开处理任务', async () => {
        window.location.hash = '#/media-library?tab=jobs';
        mediaToolMocks.listJobs.mockResolvedValue([mediaJob()]);

        render(<MediaLibraryPage />);

        await waitFor(() =>
            expect(screen.getByTestId('media-library-jobs-table')).toBeTruthy()
        );
    });
});

describe('MediaLibraryPage 媒体处理组件', () => {
    async function openSettingsTab() {
        render(<MediaLibraryPage />);
        fireEvent.click(screen.getByTestId('media-library-tab-settings'));
        await waitFor(() =>
            expect(screen.getByTestId('media-library-tool-card')).toBeTruthy()
        );
    }

    it('未安装时给出「安装」，装完显示版本与路径', async () => {
        await openSettingsTab();

        await waitFor(() =>
            expect(
                screen.getByTestId('media-library-tool-status').textContent
            ).toBe('view.media_tools.tool_not_installed')
        );
        expect(
            screen.getByTestId('media-library-tool-install').textContent
        ).toContain('view.media_tools.tool_install');

        mediaToolMocks.installTool.mockResolvedValue(
            toolStatus({
                installed: true,
                version: '7.1',
                path: 'C:/app/tools/ffmpeg.exe'
            })
        );
        fireEvent.click(screen.getByTestId('media-library-tool-install'));

        await waitFor(() =>
            expect(mediaToolMocks.installTool).toHaveBeenCalledTimes(1)
        );
        await waitFor(() =>
            expect(
                screen.getByTestId('media-library-tool-status').textContent
            ).toBe('view.media_tools.tool_installed')
        );
        expect(screen.getByTestId('media-library-tool-path').textContent).toBe(
            'C:/app/tools/ffmpeg.exe'
        );
        expect(
            screen.getByTestId('media-library-tool-install').textContent
        ).toContain('view.media_tools.tool_reinstall');
    });

    it('安装失败时提示后端文案', async () => {
        await openSettingsTab();
        mediaToolMocks.installTool.mockRejectedValue(
            new Error('下载失败：连接被重置')
        );

        fireEvent.click(screen.getByTestId('media-library-tool-install'));

        await waitFor(() =>
            expect(serviceMocks.addToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: 'error',
                    title: '下载失败：连接被重置'
                })
            )
        );
    });

    it('自定义路径交给后端，「重置」恢复默认', async () => {
        await openSettingsTab();
        mediaToolMocks.setToolPath.mockResolvedValue(
            toolStatus({ installed: true, path: 'D:/ffmpeg/ffmpeg.exe' })
        );

        fireEvent.click(screen.getByTestId('media-library-tool-custom-toggle'));
        fireEvent.change(screen.getByTestId('media-library-tool-custom-path'), {
            target: { value: ' D:/ffmpeg/ffmpeg.exe ' }
        });
        fireEvent.click(screen.getByTestId('media-library-tool-custom-apply'));

        await waitFor(() =>
            expect(mediaToolMocks.setToolPath).toHaveBeenCalledWith(
                'D:/ffmpeg/ffmpeg.exe'
            )
        );

        fireEvent.click(screen.getByTestId('media-library-tool-custom-toggle'));
        fireEvent.click(screen.getByTestId('media-library-tool-custom-reset'));

        await waitFor(() =>
            expect(mediaToolMocks.setToolPath).toHaveBeenLastCalledWith(null)
        );
    });
});
