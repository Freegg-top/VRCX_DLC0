// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
    MobileUpdateCheckResult,
    MobileUpdateDownloadResult
} from '../../bindings';

const mocks = vi.hoisted(() => {
    const handlers = new Map<string, (payload: unknown) => void>();
    return {
        check: vi.fn(),
        download: vi.fn(),
        cancel: vi.fn(),
        install: vi.fn(),
        handlers,
        subscribe: vi.fn(
            (name: string, handler: (payload: unknown) => void) => {
                handlers.set(name, handler);
                return Promise.resolve(() => {
                    handlers.delete(name);
                });
            }
        )
    };
});

vi.mock('../../bindings', () => ({
    commands: {
        appMobileUpdateCheck: (manifestUrl: string | null) =>
            mocks.check(manifestUrl),
        appMobileUpdateDownload: (manifestUrl: string | null) =>
            mocks.download(manifestUrl),
        appMobileUpdateCancel: () => mocks.cancel(),
        appMobileUpdateInstall: () => mocks.install()
    }
}));

vi.mock('@/platform/tauri/client', () => ({
    tauriClient: {
        events: {
            subscribe: mocks.subscribe
        }
    }
}));

import { UpdateSettingsSection } from './UpdateSettingsSection';

const BASE_CHECK: MobileUpdateCheckResult = {
    recognized: true,
    recognizedReason: null,
    updateAvailable: false,
    currentVersion: '1.2.3',
    currentVersionCode: 123,
    manifestUrl: 'https://s3.freegg.top/vrcx/latest_android.json',
    manifest: null,
    deviceSdk: 34,
    minSdkSatisfied: null
};

function availableCheck(
    overrides: Partial<MobileUpdateCheckResult> = {}
): MobileUpdateCheckResult {
    return {
        ...BASE_CHECK,
        updateAvailable: true,
        minSdkSatisfied: true,
        manifest: {
            version: '1.3.0',
            versionCode: 130,
            url: 'https://s3.freegg.top/vrcx/VRCX_DLC0-1.3.0-130.apk',
            sha256: 'abc123',
            minSdk: 30,
            notes: 'Fixes things.',
            publishedAt: '2026-12-01T00:00:00Z'
        },
        ...overrides
    };
}

const DOWNLOADED: MobileUpdateDownloadResult = {
    path: '/data/cache/updates/VRCX_DLC0-1.3.0-130.apk',
    sizeBytes: 2048,
    sha256: 'abc123',
    version: '1.3.0',
    versionCode: 130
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

function emitProgress(payload: unknown): void {
    const handler = mocks.handlers.get('mobileUpdateProgress');
    expect(handler).toBeDefined();
    act(() => {
        handler?.(payload);
    });
}

function button(name: string | RegExp): HTMLElement {
    return screen.getByRole('button', { name });
}

async function checkForUpdate(): Promise<void> {
    await userEvent.click(button('mobileupdate.check_action'));
}

async function downloadUpdate(): Promise<void> {
    await userEvent.click(button('mobileupdate.download_action'));
}

beforeEach(() => {
    mocks.check.mockReset();
    mocks.download.mockReset();
    mocks.cancel.mockReset();
    mocks.install.mockReset();
    mocks.subscribe.mockClear();
    mocks.handlers.clear();
});

afterEach(() => {
    cleanup();
});

describe('UpdateSettingsSection', () => {
    it('recognizes an available update and enables the download', async () => {
        mocks.check.mockResolvedValue(availableCheck());
        render(<UpdateSettingsSection />);

        await checkForUpdate();

        await waitFor(() =>
            expect(screen.getByText('mobileupdate.available')).toBeTruthy()
        );
        // 不填自定义地址时走后端默认清单。
        expect(mocks.check).toHaveBeenCalledWith(null);
        expect(screen.getByText('Fixes things.')).toBeTruthy();
        expect(screen.getByText('mobileupdate.release_notes')).toBeTruthy();
        expect(
            (button('mobileupdate.download_action') as HTMLButtonElement)
                .disabled
        ).toBe(false);
    });

    it('says "up to date" only for a recognized manifest without a newer build', async () => {
        mocks.check.mockResolvedValue(BASE_CHECK);
        render(<UpdateSettingsSection />);

        await checkForUpdate();

        await waitFor(() =>
            expect(screen.getByText('mobileupdate.up_to_date')).toBeTruthy()
        );
        expect(screen.queryByText('mobileupdate.available')).toBeNull();
        expect(
            screen.queryByRole('button', {
                name: 'mobileupdate.download_action'
            })
        ).toBeNull();
    });

    it('shows the reason for an unrecognized manifest instead of "up to date"', async () => {
        mocks.check.mockResolvedValue({
            ...BASE_CHECK,
            recognized: false,
            recognizedReason:
                'The manifest is not a VRCX_DLC0 Android manifest.',
            updateAvailable: false
        });
        render(<UpdateSettingsSection />);

        await checkForUpdate();

        await waitFor(() =>
            expect(screen.getByText('mobileupdate.unrecognized')).toBeTruthy()
        );
        // 原因直接可见，不折叠。
        expect(
            screen.getByText(
                'The manifest is not a VRCX_DLC0 Android manifest.'
            )
        ).toBeTruthy();
        expect(screen.queryByText('mobileupdate.up_to_date')).toBeNull();
        expect(
            screen.queryByRole('button', {
                name: 'mobileupdate.download_action'
            })
        ).toBeNull();
    });

    it('keeps a failed check behind a localized message with expandable details', async () => {
        mocks.check.mockRejectedValue(
            new Error('Tauri command failed: network down')
        );
        render(<UpdateSettingsSection />);

        await checkForUpdate();

        await waitFor(() =>
            expect(screen.getByText('mobileupdate.check_failed')).toBeTruthy()
        );
        expect(screen.queryByText('mobileupdate.up_to_date')).toBeNull();
        await userEvent.click(button(/mobileupdate.check_failed/));
        expect(
            screen.getByText('Tauri command failed: network down')
        ).toBeTruthy();
    });

    it('blocks the download when the device SDK is too low', async () => {
        mocks.check.mockResolvedValue(
            availableCheck({ minSdkSatisfied: false })
        );
        render(<UpdateSettingsSection />);

        await checkForUpdate();

        await waitFor(() =>
            expect(
                screen.getByText('mobileupdate.min_sdk_blocked')
            ).toBeTruthy()
        );
        expect(
            (button('mobileupdate.download_action') as HTMLButtonElement)
                .disabled
        ).toBe(true);
        expect(mocks.download).not.toHaveBeenCalled();
    });

    it('shows download progress and reports a cancelled download honestly', async () => {
        mocks.check.mockResolvedValue(availableCheck());
        const pending = deferred<MobileUpdateDownloadResult>();
        mocks.download.mockReturnValue(pending.promise);
        mocks.cancel.mockResolvedValue(true);
        render(<UpdateSettingsSection />);

        await checkForUpdate();
        await waitFor(() =>
            expect(screen.getByText('mobileupdate.available')).toBeTruthy()
        );
        await downloadUpdate();

        expect(mocks.download).toHaveBeenCalledWith(null);
        await waitFor(() =>
            expect(screen.getByText('mobileupdate.downloading')).toBeTruthy()
        );

        emitProgress({ phase: 'started', receivedBytes: 0, totalBytes: 1000 });
        emitProgress({
            phase: 'progress',
            receivedBytes: 500,
            totalBytes: 1000
        });
        expect(
            screen.getByRole('progressbar').getAttribute('aria-valuenow')
        ).toBe('50');
        expect(screen.getByText('50%')).toBeTruthy();

        await userEvent.click(button('mobileupdate.download_cancel'));
        expect(mocks.cancel).toHaveBeenCalledTimes(1);

        // 后端删掉半截文件并让命令报错：界面只能说「已取消」。
        await act(async () => {
            pending.reject(
                new Error(
                    'Tauri command failed: The update download was cancelled.'
                )
            );
        });

        await waitFor(() =>
            expect(
                screen.getByText('mobileupdate.download_cancelled')
            ).toBeTruthy()
        );
        expect(screen.queryByText('mobileupdate.download_done')).toBeNull();
        expect(screen.queryByText('mobileupdate.download_failed')).toBeNull();
        expect(screen.queryByRole('progressbar')).toBeNull();
        expect(
            screen.queryByRole('button', {
                name: 'mobileupdate.install_action'
            })
        ).toBeNull();
    });

    it('keeps a plain download failure as a failure', async () => {
        mocks.check.mockResolvedValue(availableCheck());
        mocks.download.mockRejectedValue(
            new Error('Tauri command failed: Update artifact is invalid')
        );
        render(<UpdateSettingsSection />);

        await checkForUpdate();
        await waitFor(() =>
            expect(screen.getByText('mobileupdate.available')).toBeTruthy()
        );
        await downloadUpdate();

        await waitFor(() =>
            expect(
                screen.getByText('mobileupdate.download_failed')
            ).toBeTruthy()
        );
        expect(screen.queryByText('mobileupdate.download_done')).toBeNull();
        expect(
            screen.queryByRole('button', {
                name: 'mobileupdate.install_action'
            })
        ).toBeNull();
        await userEvent.click(button(/mobileupdate.download_failed/));
        expect(
            screen.getByText('Tauri command failed: Update artifact is invalid')
        ).toBeTruthy();
    });

    it('offers the installer after a verified download', async () => {
        mocks.check.mockResolvedValue(availableCheck());
        mocks.download.mockResolvedValue(DOWNLOADED);
        render(<UpdateSettingsSection />);

        await checkForUpdate();
        await waitFor(() =>
            expect(screen.getByText('mobileupdate.available')).toBeTruthy()
        );
        await downloadUpdate();

        await waitFor(() =>
            expect(screen.getByText('mobileupdate.download_done')).toBeTruthy()
        );
        expect(screen.getByText('mobileupdate.download_path')).toBeTruthy();
        expect(
            screen.queryByRole('button', {
                name: 'mobileupdate.download_action'
            })
        ).toBeNull();
        expect(
            (button('mobileupdate.install_action') as HTMLButtonElement)
                .disabled
        ).toBe(false);
    });

    it('reports the three install outcomes without inventing success', async () => {
        mocks.check.mockResolvedValue(availableCheck());
        mocks.download.mockResolvedValue(DOWNLOADED);
        mocks.install.mockResolvedValue({
            started: true,
            permissionRequired: false,
            message: null
        });
        const { unmount } = render(<UpdateSettingsSection />);

        await checkForUpdate();
        await waitFor(() =>
            expect(screen.getByText('mobileupdate.available')).toBeTruthy()
        );
        await downloadUpdate();
        await waitFor(() =>
            expect(screen.getByText('mobileupdate.download_done')).toBeTruthy()
        );

        await userEvent.click(button('mobileupdate.install_action'));
        await waitFor(() =>
            expect(
                screen.getByText('mobileupdate.install_started')
            ).toBeTruthy()
        );
        expect(mocks.install).toHaveBeenCalledTimes(1);
        unmount();

        // 缺「安装未知应用」权限：系统设置已打开，回来还能再点一次安装。
        mocks.install.mockResolvedValue({
            started: false,
            permissionRequired: true,
            message: 'Allow this app to install unknown apps, then try again.'
        });
        render(<UpdateSettingsSection />);
        await checkForUpdate();
        await waitFor(() =>
            expect(screen.getByText('mobileupdate.available')).toBeTruthy()
        );
        await downloadUpdate();
        await waitFor(() =>
            expect(screen.getByText('mobileupdate.download_done')).toBeTruthy()
        );
        await userEvent.click(button('mobileupdate.install_action'));

        await waitFor(() =>
            expect(
                screen.getByText('mobileupdate.install_permission_required')
            ).toBeTruthy()
        );
        expect(screen.queryByText('mobileupdate.install_started')).toBeNull();
        expect(
            (button('mobileupdate.install_action') as HTMLButtonElement)
                .disabled
        ).toBe(false);
        await userEvent.click(
            button(/mobileupdate.install_permission_required/)
        );
        expect(
            screen.getByText(
                'Allow this app to install unknown apps, then try again.'
            )
        ).toBeTruthy();

        // 命令报错：按失败显示，并回到「下载」让用户重来。
        mocks.install.mockRejectedValue(
            new Error('Tauri command failed: The downloaded APK is missing')
        );
        await userEvent.click(button('mobileupdate.install_action'));

        await waitFor(() =>
            expect(screen.getByText('mobileupdate.install_failed')).toBeTruthy()
        );
        expect(screen.queryByText('mobileupdate.install_started')).toBeNull();
        expect(
            screen.queryByRole('button', {
                name: 'mobileupdate.install_action'
            })
        ).toBeNull();
        expect(
            screen.getByRole('button', { name: 'mobileupdate.download_action' })
        ).toBeTruthy();
    });

    it('passes a custom manifest URL and drops the result of the previous one', async () => {
        mocks.check.mockResolvedValue(availableCheck());
        render(<UpdateSettingsSection />);

        await checkForUpdate();
        await waitFor(() =>
            expect(screen.getByText('mobileupdate.available')).toBeTruthy()
        );

        await userEvent.click(button('mobileupdate.manifest_toggle'));
        const input = screen.getByLabelText('mobileupdate.manifest_label');
        await userEvent.type(input, 'https://example.test/manifest.json');

        // 上一份结论属于旧地址：改地址就作废。
        expect(screen.queryByText('mobileupdate.available')).toBeNull();

        await checkForUpdate();
        await waitFor(() =>
            expect(mocks.check).toHaveBeenLastCalledWith(
                'https://example.test/manifest.json'
            )
        );
    });
});
