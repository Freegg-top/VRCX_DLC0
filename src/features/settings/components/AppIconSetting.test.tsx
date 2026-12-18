// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppIconMode, AppIconState } from '@/platform/tauri/bindings';

const mocks = vi.hoisted(() => ({
    get: vi.fn<() => Promise<AppIconState>>(),
    set: vi.fn<(mode: AppIconMode) => Promise<AppIconState>>(),
    pickCustom: vi.fn<(path: string | null) => Promise<AppIconState>>(),
    toastAdd: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appAppIconGet: mocks.get,
        appAppIconSet: mocks.set,
        appAppIconPickCustom: mocks.pickCustom
    }
}));
vi.mock('@/services/toastService', () => ({
    toast: { add: mocks.toastAdd, close: vi.fn() }
}));

import { AppIconSetting } from './AppIconSetting';

const KEY = {
    default: 'view.settings.general.application.app_icon_mode_default',
    light: 'view.settings.general.application.app_icon_mode_light',
    transparent: 'view.settings.general.application.app_icon_mode_transparent',
    custom: 'view.settings.general.application.app_icon_mode_custom',
    choose: 'view.settings.general.application.app_icon_choose_image',
    noCustom: 'view.settings.general.application.app_icon_no_custom_image',
    warning: 'view.settings.general.application.app_icon_shortcut_warning',
    windowWarning: 'view.settings.general.application.app_icon_window_warning',
    trayWarning: 'view.settings.general.application.app_icon_tray_warning',
    invalid: 'view.settings.general.application.app_icon_invalid_image',
    applyFailed: 'view.settings.general.application.app_icon_apply_failed',
    applying: 'view.settings.general.application.app_icon_applying',
    loadFailed: 'view.settings.toast.failed_to_load_settings',
    retry: 'common.action.retry'
};

const CUSTOM_ICON = {
    customSourcePath: 'C:\\Users\\me\\Pictures\\my icon.png',
    customPreviewDataUrl: 'data:image/png;base64,CUSTOM'
};

function iconState(overrides: Partial<AppIconState> = {}): AppIconState {
    return {
        mode: 'default',
        customSourcePath: null,
        customPreviewDataUrl: null,
        shortcutCount: 0,
        warning: null,
        ...overrides
    };
}

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((done, fail) => {
        resolve = done;
        reject = fail;
    });
    return { promise, resolve, reject };
}

function radio(mode: 'default' | 'light' | 'transparent' | 'custom') {
    return screen.getByRole('radio', { name: KEY[mode] });
}

function chooseButton() {
    return screen.getByRole('button', {
        name: KEY.choose
    }) as HTMLButtonElement;
}

function checkedMode() {
    return screen
        .getAllByRole('radio')
        .filter((option) => option.getAttribute('aria-checked') === 'true')
        .map((option) => option.textContent);
}

async function renderReady(overrides: Partial<AppIconState> = {}) {
    mocks.get.mockResolvedValue(iconState(overrides));
    render(<AppIconSetting />);
    await waitFor(() => expect(mocks.get).toHaveBeenCalled());
    await waitFor(() =>
        expect(radio('default').getAttribute('aria-disabled')).toBeNull()
    );
}

afterEach(cleanup);
beforeEach(() => {
    vi.resetAllMocks();
    mocks.get.mockResolvedValue(iconState());
    mocks.set.mockImplementation(async (mode) => iconState({ mode }));
    mocks.pickCustom.mockResolvedValue(iconState());
});

describe('app icon setting', () => {
    it('reads the state once and selects the mode the backend reports', async () => {
        await renderReady({ mode: 'transparent' });

        expect(mocks.get).toHaveBeenCalledOnce();
        expect(screen.getAllByRole('radio')).toHaveLength(4);
        expect(checkedMode()).toEqual([KEY.transparent]);
        expect(
            radio('default').querySelector('img')?.getAttribute('src')
        ).toContain('VRCX_DLC0.png');
        expect(
            radio('light').querySelector('img')?.getAttribute('src')
        ).toContain('VRCX_DLC0_light.png');
        expect(
            radio('transparent').querySelector('img')?.getAttribute('src')
        ).toContain('VRCX_DLC0_transparent.png');
        expect(radio('custom').querySelector('img')).toBeNull();
        expect(screen.getByText(KEY.noCustom)).toBeTruthy();
    });

    it('applies the clicked built-in mode and follows the returned state', async () => {
        await renderReady();

        fireEvent.click(radio('transparent'));

        await waitFor(() =>
            expect(mocks.set).toHaveBeenCalledWith('transparent')
        );
        await waitFor(() => expect(checkedMode()).toEqual([KEY.transparent]));

        fireEvent.click(radio('default'));

        await waitFor(() =>
            expect(mocks.set).toHaveBeenLastCalledWith('default')
        );
        await waitFor(() => expect(checkedMode()).toEqual([KEY.default]));
        expect(mocks.set).toHaveBeenCalledTimes(2);
    });

    it('keeps the mode the backend returned even when it differs from the request', async () => {
        mocks.set.mockResolvedValue(iconState({ mode: 'default' }));
        await renderReady();

        fireEvent.click(radio('transparent'));

        await waitFor(() =>
            expect(mocks.set).toHaveBeenCalledWith('transparent')
        );
        await waitFor(() =>
            expect(screen.queryByText(KEY.applying)).toBeNull()
        );
        expect(checkedMode()).toEqual([KEY.default]);
    });

    it('shows the shortcut warning only while the backend reports one', async () => {
        await renderReady({ warning: 'shortcut-update-failed' });
        expect(screen.getByText(KEY.warning)).toBeTruthy();

        cleanup();
        await renderReady();
        expect(screen.queryByText(KEY.warning)).toBeNull();

        mocks.set.mockResolvedValue(
            iconState({
                mode: 'transparent',
                warning: 'shortcut-update-failed'
            })
        );
        fireEvent.click(radio('transparent'));

        await screen.findByText(KEY.warning);
        expect(checkedMode()).toEqual([KEY.transparent]);
    });

    it.each([
        ['shortcut-update-failed', KEY.warning],
        ['window-icon-failed', KEY.windowWarning],
        ['tray-icon-failed', KEY.trayWarning]
    ] as const)(
        'shows only the text that matches the %s warning',
        async (warning, expectedKey) => {
            await renderReady({ warning });

            expect(screen.getByText(expectedKey)).toBeTruthy();
            for (const key of [
                KEY.warning,
                KEY.windowWarning,
                KEY.trayWarning
            ]) {
                if (key !== expectedKey) {
                    expect(screen.queryByText(key)).toBeNull();
                }
            }
        }
    );

    it('reports a failed apply with the localized message instead of the backend text', async () => {
        // 切换模式失败与图片内容无关：提示「应用图标失败」，而不是「图片无法用作图标」。
        mocks.set.mockRejectedValue(
            new Error('shortcut update failed: access denied')
        );
        await renderReady();

        fireEvent.click(radio('transparent'));

        await waitFor(() =>
            expect(mocks.toastAdd).toHaveBeenCalledWith({
                type: 'error',
                title: KEY.applyFailed
            })
        );
        expect(mocks.toastAdd).not.toHaveBeenCalledWith({
            type: 'error',
            title: KEY.invalid
        });
        expect(screen.queryByText(/shortcut update failed/)).toBeNull();
        expect(checkedMode()).toEqual([KEY.default]);
        expect(radio('default').getAttribute('aria-disabled')).toBeNull();
    });

    it('disables every control while a request is in flight', async () => {
        const request = deferred<AppIconState>();
        mocks.set.mockReturnValue(request.promise);
        await renderReady();

        fireEvent.click(radio('transparent'));
        await screen.findByText(KEY.applying);

        for (const mode of [
            'default',
            'light',
            'transparent',
            'custom'
        ] as const) {
            expect(radio(mode).getAttribute('aria-disabled')).toBe('true');
        }
        expect(chooseButton().disabled).toBe(true);

        fireEvent.click(radio('default'));
        fireEvent.click(chooseButton());
        fireEvent.keyDown(radio('default'), { key: 'ArrowRight' });
        expect(mocks.set).toHaveBeenCalledTimes(1);
        expect(mocks.pickCustom).not.toHaveBeenCalled();

        request.resolve(iconState({ mode: 'transparent' }));

        await waitFor(() => expect(checkedMode()).toEqual([KEY.transparent]));
        expect(screen.queryByText(KEY.applying)).toBeNull();
        expect(radio('transparent').getAttribute('aria-disabled')).toBeNull();
        expect(chooseButton().disabled).toBe(false);
    });

    it('keeps the custom option unselectable until an image exists', async () => {
        await renderReady();

        expect(radio('custom').getAttribute('aria-disabled')).toBe('true');
        fireEvent.click(radio('custom'));
        expect(mocks.set).not.toHaveBeenCalled();
        expect(mocks.pickCustom).not.toHaveBeenCalled();
    });

    it('switches to the custom icon when its preview is clicked', async () => {
        mocks.set.mockImplementation(async (mode) =>
            iconState({ mode, ...CUSTOM_ICON })
        );
        await renderReady(CUSTOM_ICON);

        expect(screen.getByText('my icon.png')).toBeTruthy();
        expect(radio('custom').getAttribute('aria-disabled')).toBeNull();
        expect(radio('custom').querySelector('img')?.getAttribute('src')).toBe(
            CUSTOM_ICON.customPreviewDataUrl
        );

        fireEvent.click(radio('custom'));

        await waitFor(() => expect(mocks.set).toHaveBeenCalledWith('custom'));
        await waitFor(() => expect(checkedMode()).toEqual([KEY.custom]));
        expect(mocks.pickCustom).not.toHaveBeenCalled();
    });

    it('picks an image through the backend dialog and switches to custom mode', async () => {
        mocks.pickCustom.mockResolvedValue(
            iconState({
                mode: 'custom',
                customSourcePath: 'D:\\icons\\brand.png',
                customPreviewDataUrl: 'data:image/png;base64,PICKED'
            })
        );
        await renderReady();

        fireEvent.click(chooseButton());

        await waitFor(() =>
            expect(mocks.pickCustom).toHaveBeenCalledWith(null)
        );
        await waitFor(() => expect(checkedMode()).toEqual([KEY.custom]));
        expect(screen.getByText('brand.png')).toBeTruthy();
        expect(radio('custom').querySelector('img')?.getAttribute('src')).toBe(
            'data:image/png;base64,PICKED'
        );
        expect(mocks.set).not.toHaveBeenCalled();
    });

    it('keeps the current state when the dialog is cancelled', async () => {
        mocks.pickCustom.mockResolvedValue(iconState({ mode: 'transparent' }));
        await renderReady({ mode: 'transparent' });

        fireEvent.click(chooseButton());

        await waitFor(() =>
            expect(mocks.pickCustom).toHaveBeenCalledWith(null)
        );
        await waitFor(() =>
            expect(screen.queryByText(KEY.applying)).toBeNull()
        );
        expect(checkedMode()).toEqual([KEY.transparent]);
        expect(screen.getByText(KEY.noCustom)).toBeTruthy();
        expect(mocks.toastAdd).not.toHaveBeenCalled();
    });

    it('reports a failed pick with the localized message', async () => {
        mocks.pickCustom.mockRejectedValue(
            new Error('image is smaller than 64x64')
        );
        await renderReady();

        fireEvent.click(chooseButton());

        await waitFor(() =>
            expect(mocks.toastAdd).toHaveBeenCalledWith({
                type: 'error',
                title: KEY.invalid
            })
        );
        expect(screen.queryByText(/smaller than 64x64/)).toBeNull();
        expect(screen.getByText(KEY.noCustom)).toBeTruthy();
        expect(checkedMode()).toEqual([KEY.default]);
    });

    it('moves the selection with the arrow keys and keeps focus on it', async () => {
        await renderReady();
        radio('default').focus();

        // 顺序：默认 → 浅色 → 透明 → 自定义
        fireEvent.keyDown(radio('default'), { key: 'ArrowRight' });

        await waitFor(() => expect(mocks.set).toHaveBeenCalledWith('light'));
        await waitFor(() => expect(checkedMode()).toEqual([KEY.light]));
        expect(document.activeElement).toBe(radio('light'));

        fireEvent.keyDown(radio('light'), { key: 'ArrowLeft' });

        await waitFor(() =>
            expect(mocks.set).toHaveBeenLastCalledWith('default')
        );
        await waitFor(() => expect(checkedMode()).toEqual([KEY.default]));
        expect(document.activeElement).toBe(radio('default'));
    });

    it('skips the custom option in keyboard navigation while it has no image', async () => {
        await renderReady({ mode: 'transparent' });
        radio('transparent').focus();

        fireEvent.keyDown(radio('transparent'), { key: 'ArrowRight' });

        await waitFor(() => expect(mocks.set).toHaveBeenCalledWith('default'));
        await waitFor(() => expect(checkedMode()).toEqual([KEY.default]));

        fireEvent.keyDown(radio('default'), { key: 'End' });

        await waitFor(() =>
            expect(mocks.set).toHaveBeenLastCalledWith('transparent')
        );
        await waitFor(() => expect(checkedMode()).toEqual([KEY.transparent]));
        expect(mocks.set).toHaveBeenCalledTimes(2);
    });

    it('waits for the first read before enabling the options', async () => {
        const read = deferred<AppIconState>();
        mocks.get.mockReturnValue(read.promise);
        render(<AppIconSetting />);

        expect(screen.getByText('common.loading')).toBeTruthy();
        expect(radio('default').getAttribute('aria-disabled')).toBe('true');
        fireEvent.click(radio('transparent'));
        expect(mocks.set).not.toHaveBeenCalled();

        read.resolve(iconState({ mode: 'transparent' }));

        await waitFor(() => expect(checkedMode()).toEqual([KEY.transparent]));
        expect(screen.queryByText('common.loading')).toBeNull();
    });

    it('offers a retry when the first read fails', async () => {
        mocks.get.mockRejectedValueOnce(new Error('command not found'));
        render(<AppIconSetting />);

        await screen.findByText(KEY.loadFailed);
        expect(radio('default').getAttribute('aria-disabled')).toBe('true');
        expect(mocks.toastAdd).not.toHaveBeenCalled();

        mocks.get.mockResolvedValue(iconState({ mode: 'transparent' }));
        fireEvent.click(screen.getByRole('button', { name: KEY.retry }));

        await waitFor(() => expect(checkedMode()).toEqual([KEY.transparent]));
        expect(screen.queryByText(KEY.loadFailed)).toBeNull();
        expect(mocks.get).toHaveBeenCalledTimes(2);
    });
});
