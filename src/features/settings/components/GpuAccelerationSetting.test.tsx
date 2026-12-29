// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GpuAccelerationSnapshot } from '@/platform/tauri/bindings';

const mocks = vi.hoisted(() => ({
    get: vi.fn<() => Promise<GpuAccelerationSnapshot>>(),
    set: vi.fn<
        (desktopDisabled: boolean) => Promise<GpuAccelerationSnapshot>
    >(),
    setVrOverlay:
        vi.fn<(disabled: boolean) => Promise<GpuAccelerationSnapshot>>(),
    restart: vi.fn<() => Promise<void>>()
}));
vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appGpuAccelerationGet: mocks.get,
        appGpuAccelerationSet: mocks.set,
        appVrOverlayGpuAccelerationSet: mocks.setVrOverlay
    }
}));
vi.mock('@/services/shellIntegrationService', () => ({
    restartApplication: mocks.restart
}));

import { useRestartPendingStore } from '@/state/restartPendingStore';

import { GpuAccelerationSetting } from './GpuAccelerationSetting';

const VR_OVERLAY_NOTE =
    '新版 VR overlay 使用 Slint 软件渲染，没有可切换的 GPU 路径；该开关仅为兼容旧版配置保留，不产生实际影响。';

function snapshot(
    overrides: Partial<GpuAccelerationSnapshot> = {}
): GpuAccelerationSnapshot {
    return {
        desktopDisabled: false,
        desktopSupported: true,
        desktopApplied: false,
        desktopRestartRequired: false,
        vrOverlayDisabled: false,
        vrOverlaySupported: false,
        vrOverlayNote: VR_OVERLAY_NOTE,
        ...overrides
    };
}

function switches() {
    const [desktop, vrOverlay] = screen.getAllByRole('switch');
    return { desktop, vrOverlay };
}

async function renderReady(
    overrides: Partial<GpuAccelerationSnapshot> = {}
): Promise<{ desktop: HTMLElement; vrOverlay: HTMLElement }> {
    mocks.get.mockResolvedValue(snapshot(overrides));
    render(<GpuAccelerationSetting />);
    const controls = switches();
    await waitFor(() => expect(mocks.get).toHaveBeenCalledOnce());
    return controls;
}

afterEach(cleanup);
beforeEach(() => {
    vi.resetAllMocks();
    mocks.get.mockResolvedValue(snapshot());
    mocks.set.mockImplementation(async (desktopDisabled) =>
        snapshot({ desktopDisabled, desktopRestartRequired: desktopDisabled })
    );
    mocks.setVrOverlay.mockImplementation(async (vrOverlayDisabled) =>
        snapshot({ vrOverlayDisabled })
    );
    mocks.restart.mockResolvedValue(undefined);
    useRestartPendingStore.setState({ pending: false });
});

describe('GPU acceleration setting', () => {
    it('writes the desktop switch through the backend command', async () => {
        const { desktop } = await renderReady();

        await waitFor(() =>
            expect(desktop.hasAttribute('data-disabled')).toBe(false)
        );
        expect(desktop.getAttribute('aria-checked')).toBe('false');
        fireEvent.click(desktop);

        await waitFor(() => expect(mocks.set).toHaveBeenCalledWith(true));
        await waitFor(() =>
            expect(desktop.getAttribute('aria-checked')).toBe('true')
        );
    });

    it('asks for a restart when the backend reports the window is out of sync', async () => {
        const { desktop } = await renderReady();

        await waitFor(() =>
            expect(desktop.hasAttribute('data-disabled')).toBe(false)
        );
        expect(
            screen.queryByText(
                'view.settings.general.application.gpu_acceleration_restart_required'
            )
        ).toBeNull();
        expect(useRestartPendingStore.getState().pending).toBe(false);

        fireEvent.click(desktop);

        await screen.findByText(
            'view.settings.general.application.gpu_acceleration_restart_required'
        );
        expect(
            screen.getByText('view.settings.field.restart_required')
        ).toBeTruthy();
        // 提示文字与 store 更新不是同一步完成的：等 store 跟上再继续（全量并行跑时更稳）。
        await waitFor(() =>
            expect(useRestartPendingStore.getState().pending).toBe(true)
        );

        fireEvent.click(
            screen.getByRole('button', {
                name: 'view.settings.restart_pending.restart_now'
            })
        );
        await waitFor(() => expect(mocks.restart).toHaveBeenCalledOnce());
    });

    it('keeps the restart hint while the backend still reports a pending restart', async () => {
        mocks.get.mockResolvedValue(
            snapshot({ desktopDisabled: true, desktopRestartRequired: true })
        );
        render(<GpuAccelerationSetting />);

        await screen.findByText(
            'view.settings.general.application.gpu_acceleration_restart_required'
        );
        expect(useRestartPendingStore.getState().pending).toBe(true);
        expect(mocks.set).not.toHaveBeenCalled();
    });

    it('disables the desktop switch and explains it off Windows', async () => {
        const { desktop } = await renderReady({ desktopSupported: false });

        expect(desktop.hasAttribute('data-disabled')).toBe(true);
        expect(
            screen.getByText(
                'view.settings.general.application.gpu_acceleration_unsupported'
            )
        ).toBeTruthy();
        fireEvent.click(desktop);
        expect(mocks.set).not.toHaveBeenCalled();
    });

    it('shows the VR overlay item as read-only with the backend note', async () => {
        const { vrOverlay } = await renderReady({ vrOverlayDisabled: true });

        expect(vrOverlay.hasAttribute('data-disabled')).toBe(true);
        expect(vrOverlay.getAttribute('aria-checked')).toBe('true');
        expect(screen.getByText(VR_OVERLAY_NOTE)).toBeTruthy();
        fireEvent.click(vrOverlay);
        expect(mocks.setVrOverlay).not.toHaveBeenCalled();
    });

    it('falls back to the localized note when the backend sends none', async () => {
        await renderReady({ vrOverlayNote: undefined });

        expect(
            screen.getByText(
                'view.settings.general.application.vr_overlay_gpu_acceleration_unsupported'
            )
        ).toBeTruthy();
    });

    it('writes the VR overlay switch when the backend reports support', async () => {
        const { vrOverlay } = await renderReady({ vrOverlaySupported: true });

        await waitFor(() =>
            expect(vrOverlay.hasAttribute('data-disabled')).toBe(false)
        );
        fireEvent.click(vrOverlay);

        await waitFor(() =>
            expect(mocks.setVrOverlay).toHaveBeenCalledWith(true)
        );
    });

    it('shows the backend error text when saving fails', async () => {
        mocks.set.mockRejectedValue(
            new Error('GPU acceleration task failed: database is locked')
        );
        const { desktop } = await renderReady();

        await waitFor(() =>
            expect(desktop.hasAttribute('data-disabled')).toBe(false)
        );
        fireEvent.click(desktop);

        await screen.findByText(
            'GPU acceleration task failed: database is locked'
        );
        expect(desktop.getAttribute('aria-checked')).toBe('false');
    });

    it('surfaces a failed read without offering either switch', async () => {
        mocks.get.mockRejectedValue(new Error('config read failed'));
        render(<GpuAccelerationSetting />);

        await screen.findByText('config read failed');
        const { desktop, vrOverlay } = switches();
        expect(desktop.hasAttribute('data-disabled')).toBe(true);
        expect(vrOverlay.hasAttribute('data-disabled')).toBe(true);
        fireEvent.click(desktop);
        fireEvent.click(vrOverlay);
        expect(mocks.set).not.toHaveBeenCalled();
        expect(mocks.setVrOverlay).not.toHaveBeenCalled();
    });
});
