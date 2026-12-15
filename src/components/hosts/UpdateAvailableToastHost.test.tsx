// @vitest-environment jsdom

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppToastOptions } from '@/services/toastService';

const mocks = vi.hoisted(() => ({
    toastAdd: vi.fn<(options: AppToastOptions) => void>(),
    toastClose: vi.fn<(id: string) => void>(),
    openDialog: vi.fn(),
    t: (key: string, values?: Record<string, unknown>) =>
        values ? `${key}:${JSON.stringify(values)}` : key
}));

vi.mock('react-i18next', async (importOriginal) => ({
    ...(await importOriginal<typeof import('react-i18next')>()),
    useTranslation: () => ({ t: mocks.t })
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: mocks.toastAdd, close: mocks.toastClose }
}));

vi.mock('@/services/updateInstallService', async (importOriginal) => ({
    ...(await importOriginal<
        typeof import('@/services/updateInstallService')
    >()),
    openLatestAvailableUpdateDialog: mocks.openDialog
}));

import { useRuntimeStore } from '@/state/runtimeStore';

import { UpdateAvailableToastHost } from './UpdateAvailableToastHost';

type UpdateLoopRelease = NonNullable<
    ReturnType<
        typeof useRuntimeStore.getState
    >['updateLoop']['latestUpdaterRelease']
>;

function updateRelease(
    overrides: Partial<UpdateLoopRelease> = {}
): UpdateLoopRelease {
    return {
        displayName: 'VRCX_DLC0 2.7.0',
        tagName: 'v2.7.0',
        htmlUrl: 'https://github.com/Map1en/VRCX-0/releases/tag/v2.7.0',
        publishedAt: '2026-08-20T00:00:00.000Z',
        body: '',
        canonicalVersion: '2.7.0',
        displayVersion: '2.7.0',
        channel: 'stable',
        manifestUrl: '',
        target: '',
        updaterType: 'manual',
        currentVersion: '2.6.0',
        latestVersion: 'v2.7.0',
        title: 'VRCX_DLC0 2.7.0',
        source: 's3',
        alternateManifestUrl: '',
        installerSizeBytes: null,
        ...overrides
    };
}

type ToastActionClickEvent = Parameters<
    NonNullable<NonNullable<AppToastOptions['actionProps']>['onClick']>
>[0];

function lastToast(): AppToastOptions {
    const call = mocks.toastAdd.mock.calls.at(-1);
    if (!call) {
        throw new Error('No toast was shown');
    }
    return call[0];
}

describe('UpdateAvailableToastHost', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useRuntimeStore.getState().resetRuntimeState();
    });

    afterEach(() => {
        cleanup();
        useRuntimeStore.getState().resetRuntimeState();
    });

    it('only notifies about the available version and opens the dialog from the action', () => {
        useRuntimeStore.getState().setUpdateLoopState({
            hasAvailableUpdate: true,
            latestUpdaterRelease: updateRelease()
        });

        render(<UpdateAvailableToastHost />);

        const options = lastToast();
        expect(options).toMatchObject({
            type: 'info',
            title: 'dialog.vrcx_updater.new_version_available',
            id: 'vrcx-update-available',
            description: '2.7.0',
            timeout: 0,
            position: 'bottom-right'
        });
        // 按钮只说「查看更新」：点了不会开始更新。
        expect(options.actionProps?.children).toBe(
            'dialog.vrcx_updater.view_update'
        );
        options.actionProps?.onClick?.(
            new MouseEvent('click') as unknown as ToastActionClickEvent
        );
        expect(mocks.openDialog).toHaveBeenCalledOnce();
    });

    it('does not bring the toast back when a later check reports the same version', () => {
        useRuntimeStore.getState().setUpdateLoopState({
            hasAvailableUpdate: true,
            latestUpdaterRelease: updateRelease()
        });

        render(<UpdateAvailableToastHost />);
        expect(mocks.toastAdd).toHaveBeenCalledOnce();

        // 后台每次检查都会给一个新对象，但版本没变：用户关掉 / 点掉之后不能再弹回来。
        act(() => {
            useRuntimeStore.getState().setUpdateLoopState({
                hasAvailableUpdate: true,
                latestUpdaterRelease: updateRelease()
            });
        });

        expect(mocks.toastAdd).toHaveBeenCalledOnce();
    });

    it('shows the toast again for a newer version', () => {
        useRuntimeStore.getState().setUpdateLoopState({
            hasAvailableUpdate: true,
            latestUpdaterRelease: updateRelease()
        });

        render(<UpdateAvailableToastHost />);
        expect(mocks.toastAdd).toHaveBeenCalledOnce();

        act(() => {
            useRuntimeStore.getState().setUpdateLoopState({
                hasAvailableUpdate: true,
                latestUpdaterRelease: updateRelease({
                    canonicalVersion: '2.8.0',
                    latestVersion: 'v2.8.0'
                })
            });
        });

        expect(mocks.toastAdd).toHaveBeenCalledTimes(2);
        expect(lastToast().description).toBe('2.8.0');
    });

    it('keeps the same notify-only toast for a Tauri update that is already downloaded', () => {
        useRuntimeStore.getState().setUpdateLoopState({
            hasAvailableUpdate: true,
            latestUpdaterRelease: updateRelease({ updaterType: 'tauri' }),
            downloadState: 'downloaded',
            downloadedVersion: '2.7.0'
        });

        render(<UpdateAvailableToastHost />);

        expect(mocks.toastAdd).toHaveBeenCalledOnce();
        expect(lastToast()).toMatchObject({
            type: 'info',
            title: 'dialog.vrcx_updater.new_version_available',
            description: '2.7.0'
        });
    });

    it('closes the update toast when the update disappears', () => {
        useRuntimeStore.getState().setUpdateLoopState({
            hasAvailableUpdate: true,
            latestUpdaterRelease: updateRelease()
        });

        render(<UpdateAvailableToastHost />);
        expect(mocks.toastAdd).toHaveBeenCalledOnce();

        mocks.toastClose.mockClear();
        act(() => {
            useRuntimeStore
                .getState()
                .setUpdateLoopState({ hasAvailableUpdate: false });
        });

        expect(mocks.toastClose).toHaveBeenCalledExactlyOnceWith(
            'vrcx-update-available'
        );
        expect(mocks.toastAdd).toHaveBeenCalledOnce();
    });
});
