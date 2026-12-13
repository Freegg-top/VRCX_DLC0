// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useShellStore } from '@/state/shellStore';

const mocks = vi.hoisted(() => ({
    listValues: vi.fn(),
    setValues: vi.fn()
}));

vi.mock('../../bindings', () => ({
    commands: {
        appConfigListValues: () => mocks.listValues(),
        appConfigSetValues: (entries: unknown) => mocks.setValues(entries)
    }
}));

import { useMobileInterfacePreferencesStore } from './interface/interfacePreferencesStore';
import { InterfaceSettingsSection } from './InterfaceSettingsSection';

const hostWindow = window as unknown as { __TAURI_INTERNALS__?: unknown };

function setHostAvailable(available: boolean): void {
    if (available) {
        hostWindow.__TAURI_INTERNALS__ = {};
        return;
    }
    delete hostWindow.__TAURI_INTERNALS__;
}

function renderSection() {
    return render(
        <MemoryRouter>
            <InterfaceSettingsSection />
        </MemoryRouter>
    );
}

function switchRow(name: string): HTMLElement {
    return screen.getByRole('switch', { name });
}

function chip(name: string): HTMLElement {
    return screen.getByRole('button', { name });
}

async function waitForReady(): Promise<void> {
    await waitFor(() =>
        expect(
            switchRow('settingsinterface.reduced_motion_title').hasAttribute(
                'disabled'
            )
        ).toBe(false)
    );
}

beforeEach(() => {
    mocks.listValues.mockReset().mockResolvedValue([]);
    mocks.setValues.mockReset().mockResolvedValue(null);
    setHostAvailable(true);
    useMobileInterfacePreferencesStore.getState().reset();
    document.documentElement.classList.remove(
        'reduce-effects',
        'accessible-status-indicators'
    );
    useShellStore.getState().setDatePreferences({
        dateCulture: 'en-gb',
        dateIsoFormat: false,
        dateHour12: false
    });
});

afterEach(() => {
    cleanup();
    setHostAvailable(false);
});

describe('InterfaceSettingsSection', () => {
    it('reflects the stored preferences on the page and on the app', async () => {
        mocks.listValues.mockResolvedValue([
            { key: 'config:vrcx_reducedmotionandblur', value: 'true' },
            { key: 'config:vrcx_accessiblestatusindicators', value: 'true' },
            { key: 'config:vrcx_dthour12', value: 'true' }
        ]);
        renderSection();

        await waitFor(() =>
            expect(
                switchRow(
                    'settingsinterface.reduced_motion_title'
                ).getAttribute('aria-checked')
            ).toBe('true')
        );
        expect(
            switchRow('settingsinterface.accessible_status_title').getAttribute(
                'aria-checked'
            )
        ).toBe('true');
        expect(
            switchRow('settingsinterface.iso_date_title').getAttribute(
                'aria-checked'
            )
        ).toBe('false');
        expect(
            chip('settingsinterface.time_format_12').getAttribute(
                'aria-pressed'
            )
        ).toBe('true');

        // 读到的配置同时落到界面真正生效的地方。
        expect(
            document.documentElement.classList.contains('reduce-effects')
        ).toBe(true);
        expect(
            document.documentElement.classList.contains(
                'accessible-status-indicators'
            )
        ).toBe(true);
        expect(useShellStore.getState().dateHour12).toBe(true);
    });

    it('writes one config row per toggle and applies it immediately', async () => {
        renderSection();
        await waitForReady();

        await userEvent.click(
            switchRow('settingsinterface.reduced_motion_title')
        );

        await waitFor(() =>
            expect(mocks.setValues).toHaveBeenCalledWith([
                { key: 'config:vrcx_reducedmotionandblur', value: 'true' }
            ])
        );
        expect(
            switchRow('settingsinterface.reduced_motion_title').getAttribute(
                'aria-checked'
            )
        ).toBe('true');
        expect(
            document.documentElement.classList.contains('reduce-effects')
        ).toBe(true);
    });

    it('switches the time format through the shared date preferences', async () => {
        renderSection();
        await waitForReady();

        await userEvent.click(chip('settingsinterface.time_format_12'));

        await waitFor(() =>
            expect(mocks.setValues).toHaveBeenCalledWith([
                { key: 'config:vrcx_dthour12', value: 'true' }
            ])
        );
        expect(useShellStore.getState().dateHour12).toBe(true);
        expect(
            chip('settingsinterface.time_format_12').getAttribute(
                'aria-pressed'
            )
        ).toBe('true');
    });

    it('rolls the value back and explains the failure when the write fails', async () => {
        mocks.setValues.mockRejectedValue(
            new Error('Tauri command failed: boom')
        );
        renderSection();
        await waitForReady();

        await userEvent.click(
            switchRow('settingsinterface.reduced_motion_title')
        );

        await waitFor(() =>
            expect(
                screen.getByText('settingsinterface.save_failed')
            ).toBeTruthy()
        );
        // 界面与副作用一起回滚，不停在「看起来改成功了」。
        expect(
            switchRow('settingsinterface.reduced_motion_title').getAttribute(
                'aria-checked'
            )
        ).toBe('false');
        expect(
            document.documentElement.classList.contains('reduce-effects')
        ).toBe(false);
        expect(screen.getByText('settings.error_detail_show')).toBeTruthy();
        await userEvent.click(
            screen.getByRole('button', {
                name: /settingsinterface.save_failed/
            })
        );
        expect(screen.getByText('Tauri command failed: boom')).toBeTruthy();
    });

    it('shows a localized failure with a retry when loading fails', async () => {
        mocks.listValues.mockRejectedValue(
            new Error('Tauri command failed: read boom')
        );
        renderSection();

        await waitFor(() =>
            expect(
                screen.getByText('settingsinterface.load_failed')
            ).toBeTruthy()
        );
        // 没读到配置之前不让改：默认值会把用户真实偏好盖掉。
        expect(
            switchRow('settingsinterface.reduced_motion_title').hasAttribute(
                'disabled'
            )
        ).toBe(true);

        mocks.listValues.mockResolvedValue([]);
        await userEvent.click(
            screen.getByRole('button', { name: 'settingsinterface.retry' })
        );

        await waitFor(() => expect(mocks.listValues).toHaveBeenCalledTimes(2));
        await waitForReady();
        expect(screen.queryByText('settingsinterface.load_failed')).toBeNull();
    });

    it('falls back to the host-unavailable notice without calling commands', async () => {
        setHostAvailable(false);
        renderSection();

        await waitFor(() =>
            expect(
                screen.getByText('settingsinterface.host_unavailable')
            ).toBeTruthy()
        );
        expect(mocks.listValues).not.toHaveBeenCalled();
        expect(
            switchRow('settingsinterface.reduced_motion_title').hasAttribute(
                'disabled'
            )
        ).toBe(true);
    });

    it('only links to the themes page instead of implementing themes', async () => {
        renderSection();

        expect(screen.getByRole('link').getAttribute('href')).toBe('/themes');
    });
});
