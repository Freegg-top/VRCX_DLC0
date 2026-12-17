// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MediaToolStatus } from './mediaToolsRepository';

const repoMocks = vi.hoisted(() => ({
    getToolStatus: vi.fn(),
    installTool: vi.fn(),
    setToolPath: vi.fn()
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
vi.mock('@/platform/tauri/events', () => ({
    onTauriEvent: eventMocks.onTauriEvent
}));

import { isToolInstallCancelled } from './mediaJobActions';
import { useMediaToolGuard } from './MediaToolInstallDialog';

const TOOL_MISSING = new Error(
    'Tauri command failed: media__job_start: media:tool_missing: 未找到 ffmpeg'
);

function toolStatus(overrides: Partial<MediaToolStatus> = {}): MediaToolStatus {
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

function Harness({
    action,
    onSettled
}: {
    action: () => Promise<unknown>;
    onSettled: (result: unknown, error: unknown) => void;
}) {
    const guard = useMediaToolGuard();
    return (
        <>
            <button
                type="button"
                data-testid="run"
                onClick={() => {
                    guard.run(action).then(
                        (value) => onSettled(value, null),
                        (error: unknown) => onSettled(null, error)
                    );
                }}
            >
                run
            </button>
            {guard.dialog}
        </>
    );
}

beforeEach(() => {
    repoMocks.getToolStatus.mockReset();
    repoMocks.installTool.mockReset();
    repoMocks.setToolPath.mockReset();
    repoMocks.getToolStatus.mockResolvedValue(toolStatus());
    repoMocks.installTool.mockResolvedValue(
        toolStatus({ installed: true, version: '7.1', path: 'C:/app/tools' })
    );
    eventMocks.handlers.clear();
    eventMocks.onTauriEvent.mockClear();
});

afterEach(() => {
    cleanup();
});

describe('useMediaToolGuard', () => {
    it('缺组件时弹对话框，装完自动重试同一个动作', async () => {
        const action = vi
            .fn()
            .mockRejectedValueOnce(TOOL_MISSING)
            .mockResolvedValueOnce({ id: 'job-1' });
        const settled = vi.fn();

        render(<Harness action={action} onSettled={settled} />);
        fireEvent.click(screen.getByTestId('run'));

        await screen.findByTestId('media-tool-install-dialog');
        expect(action).toHaveBeenCalledTimes(1);
        expect(repoMocks.installTool).not.toHaveBeenCalled();

        fireEvent.click(screen.getByTestId('media-tool-install-confirm'));

        await waitFor(() =>
            expect(repoMocks.installTool).toHaveBeenCalledTimes(1)
        );
        await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
        await waitFor(() =>
            expect(settled).toHaveBeenCalledWith({ id: 'job-1' }, null)
        );
        await waitFor(() =>
            expect(screen.queryByTestId('media-tool-install-dialog')).toBeNull()
        );
    });

    it('取消时不安装也不重试，调用方拿到可识别的取消错误', async () => {
        const action = vi.fn().mockRejectedValue(TOOL_MISSING);
        const settled = vi.fn();

        render(<Harness action={action} onSettled={settled} />);
        fireEvent.click(screen.getByTestId('run'));
        await screen.findByTestId('media-tool-install-dialog');

        fireEvent.click(screen.getByTestId('media-tool-install-cancel'));

        await waitFor(() => expect(settled).toHaveBeenCalledTimes(1));
        expect(isToolInstallCancelled(settled.mock.calls[0][1])).toBe(true);
        expect(repoMocks.installTool).not.toHaveBeenCalled();
        expect(action).toHaveBeenCalledTimes(1);
        await waitFor(() =>
            expect(screen.queryByTestId('media-tool-install-dialog')).toBeNull()
        );
    });

    it('不是缺组件的报错原样抛给调用方，不弹对话框', async () => {
        const action = vi.fn().mockRejectedValue(new Error('输入文件不存在'));
        const settled = vi.fn();

        render(<Harness action={action} onSettled={settled} />);
        fireEvent.click(screen.getByTestId('run'));

        await waitFor(() => expect(settled).toHaveBeenCalledTimes(1));
        expect(settled.mock.calls[0][1]).toBeInstanceOf(Error);
        expect((settled.mock.calls[0][1] as Error).message).toBe(
            '输入文件不存在'
        );
        expect(screen.queryByTestId('media-tool-install-dialog')).toBeNull();
    });

    it('安装期间显示下载进度', async () => {
        let resolveInstall: (status: MediaToolStatus) => void = () => {};
        repoMocks.installTool.mockImplementation(
            () =>
                new Promise<MediaToolStatus>((resolve) => {
                    resolveInstall = resolve;
                })
        );
        const action = vi
            .fn()
            .mockRejectedValueOnce(TOOL_MISSING)
            .mockResolvedValueOnce({ id: 'job-1' });

        render(<Harness action={action} onSettled={vi.fn()} />);
        fireEvent.click(screen.getByTestId('run'));
        await screen.findByTestId('media-tool-install-dialog');
        fireEvent.click(screen.getByTestId('media-tool-install-confirm'));

        await waitFor(() =>
            expect(eventMocks.handlers.get('media-tool-progress')?.size).toBe(1)
        );
        act(() => {
            eventMocks.emit('media-tool-progress', {
                receivedBytes: 10 * 1024 * 1024,
                totalBytes: 40 * 1024 * 1024
            });
        });

        await waitFor(() =>
            expect(
                screen.getByTestId('media-tool-install-progress').textContent
            ).toContain('10.0 MB / 40.0 MB')
        );

        await act(async () => {
            resolveInstall(toolStatus({ installed: true }));
        });
        await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
        await waitFor(() =>
            expect(
                eventMocks.handlers.get('media-tool-progress')?.size ?? 0
            ).toBe(0)
        );
    });

    it('安装失败时显示后端原因并留在对话框里', async () => {
        repoMocks.installTool.mockRejectedValue(
            new Error('下载失败：连接被重置')
        );
        const action = vi.fn().mockRejectedValue(TOOL_MISSING);

        render(<Harness action={action} onSettled={vi.fn()} />);
        fireEvent.click(screen.getByTestId('run'));
        await screen.findByTestId('media-tool-install-dialog');
        fireEvent.click(screen.getByTestId('media-tool-install-confirm'));

        await waitFor(() =>
            expect(
                screen.getByTestId('media-tool-install-error').textContent
            ).toBe('下载失败：连接被重置')
        );
        expect(action).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('media-tool-install-dialog')).toBeTruthy();
    });

    it('装完仍然不可用时显示状态里的原因，不重试', async () => {
        repoMocks.installTool.mockResolvedValue(
            toolStatus({ installed: false, error: '解压失败' })
        );
        const action = vi.fn().mockRejectedValue(TOOL_MISSING);

        render(<Harness action={action} onSettled={vi.fn()} />);
        fireEvent.click(screen.getByTestId('run'));
        await screen.findByTestId('media-tool-install-dialog');
        fireEvent.click(screen.getByTestId('media-tool-install-confirm'));

        await waitFor(() =>
            expect(
                screen.getByTestId('media-tool-install-error').textContent
            ).toBe('解压失败')
        );
        expect(action).toHaveBeenCalledTimes(1);
    });
});
