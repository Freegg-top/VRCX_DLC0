// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    waitFor
} from '@testing-library/react';
import type { PropsWithChildren, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appWebExecuteExternal: vi.fn()
    }
}));

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getString: vi.fn(() => Promise.resolve(null)),
        getBool: vi.fn(() => Promise.resolve(false)),
        setString: vi.fn(() => Promise.resolve(null)),
        setBool: vi.fn(() => Promise.resolve(null))
    }
}));

vi.mock('@/features/cloud-lookup/dlcxIsolated', () => ({
    clearIsolatedUserCache: vi.fn()
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: vi.fn(), close: vi.fn() }
}));

vi.mock('@/lib/dateTime', () => ({
    formatDateFilter: (value: unknown) => (value ? 'absolute date' : '-'),
    formatRelativeTime: (value: unknown) => (value ? 'relative date' : '')
}));

vi.mock('@/components/layout/SettingsCard', () => ({
    SettingsCard: ({
        title,
        description,
        children
    }: PropsWithChildren<{ title?: ReactNode; description?: ReactNode }>) => (
        <section data-card-title={String(title)}>
            {description}
            {children}
        </section>
    )
}));

vi.mock('../SettingsField', () => ({
    Field: ({ children, label }: PropsWithChildren<{ label?: ReactNode }>) => (
        <div data-field-label={String(label)}>{children}</div>
    )
}));

vi.mock('../SettingsViewParts', () => ({
    SettingsTabContent: ({ children }: PropsWithChildren) => (
        <div>{children}</div>
    )
}));

vi.mock('@/ui/shadcn/switch', () => ({
    Switch: ({
        checked = false,
        onCheckedChange,
        'aria-label': ariaLabel
    }: {
        checked?: boolean;
        onCheckedChange(value: boolean): void;
        'aria-label'?: string;
    }) => (
        <input
            type="checkbox"
            aria-label={ariaLabel}
            checked={checked}
            onChange={(event) => onCheckedChange(event.currentTarget.checked)}
        />
    )
}));

vi.mock('@/ui/secret-input', () => ({
    SecretInput: ({
        id,
        value,
        placeholder,
        onChange,
        onKeyDown
    }: {
        id?: string;
        value?: string;
        placeholder?: string;
        onChange(event: { target: { value: string } }): void;
        onKeyDown?(event: { key: string; preventDefault(): void }): void;
    }) => (
        <input
            id={id}
            type="password"
            value={value ?? ''}
            placeholder={placeholder}
            onChange={(event) => onChange(event)}
            onKeyDown={(event) => onKeyDown?.(event)}
        />
    )
}));

import {
    resetOnboardingStoreForTests,
    useOnboardingStore
} from '@/features/onboarding/onboardingStore';
import { commands } from '@/platform/tauri/bindings';
import configRepository from '@/repositories/configRepository';
import { toast } from '@/services/toastService';
import {
    resetDLCXIngestStoreForTests,
    useDLCXIngestStore,
    type DLCXIngestChannel,
    type DLCXIngestChannelState,
    type DLCXIngestStatus
} from '@/state/dlcxIngestStore';
import {
    DLCX_API_BASE,
    DLCX_CONFIG_KEYS,
    resetDLCXSettingsStoreForTests,
    useDLCXSettingsStore,
    type DLCXLicenseStatus
} from '@/state/dlcxSettingsStore';

import { SettingsDlcxTab } from './SettingsDlcxTab';

const mocks = {
    execute: vi.mocked(commands.appWebExecuteExternal),
    setString: vi.mocked(configRepository.setString),
    setBool: vi.mocked(configRepository.setBool),
    toast: vi.mocked(toast.add)
};

function preset(
    state: Partial<{
        licenseKey: string;
        apiBase: string;
        licenseStatus: DLCXLicenseStatus;
        enableTrace: boolean;
        enableWatchPush: boolean;
        enableBlockAlerts: boolean;
        ingestEnabled: boolean;
        discoveryEnabled: boolean;
    }> = {}
) {
    resetDLCXSettingsStoreForTests();
    // status 置为 ready: 组件挂载时的 ensureLoaded 直接短路, 预设值不被覆盖。
    useDLCXSettingsStore.setState({
        status: 'ready',
        licenseKey: 'stored-key',
        apiBase: DLCX_API_BASE,
        licenseStatus: 'ok',
        ...state
    });
}

function field(label: string) {
    const element = document.querySelector(`[data-field-label="${label}"]`);
    expect(element).not.toBeNull();
    return element as HTMLElement;
}

function toastTitles() {
    return mocks.toast.mock.calls.map(([options]) => options.title);
}

const STATUS_KEY = 'view.settings.dlcx.data_reporting.status';

function setChannel(
    channel: DLCXIngestChannel,
    patch: Partial<DLCXIngestChannelState>
) {
    useDLCXIngestStore.getState().setChannel(channel, patch);
}

function channelRow(channel: DLCXIngestChannel) {
    const element = document.querySelector(`[data-channel="${channel}"]`);
    expect(element).not.toBeNull();
    return element as HTMLElement;
}

function channelDot(channel: DLCXIngestChannel) {
    return (
        channelRow(channel)
            .querySelector('[aria-hidden="true"]')
            ?.className?.toString() ?? ''
    );
}

beforeEach(() => {
    mocks.execute.mockReset().mockResolvedValue({
        status: 200,
        data: '{}',
        raw: {}
    });
    mocks.setString.mockReset().mockResolvedValue(null);
    mocks.setBool.mockReset().mockResolvedValue(null);
    mocks.toast.mockReset();
    resetDLCXIngestStoreForTests();
    resetOnboardingStoreForTests();
    preset();
});

afterEach(() => {
    cleanup();
    resetOnboardingStoreForTests();
});

describe('SettingsDlcxTab', () => {
    it('shows the stored license key and license status', () => {
        render(<SettingsDlcxTab />);

        const licenseField = field('view.settings.dlcx.license.key_label');
        const input = licenseField.querySelector('input');
        expect(input?.value).toBe('stored-key');
        expect(
            field('view.settings.dlcx.license.status_label').textContent
        ).toContain('view.settings.dlcx.license.status_ok');
        expect(
            document.querySelector(
                '[data-card-title="view.settings.dlcx.license.header"]'
            )?.textContent
        ).toContain('view.settings.dlcx.license.how_to_get');
    });

    it('saves a trimmed license key and probes it', async () => {
        render(<SettingsDlcxTab />);

        const licenseField = field('view.settings.dlcx.license.key_label');
        const input = licenseField.querySelector('input') as HTMLInputElement;
        fireEvent.change(input, { target: { value: '  new-key  ' } });
        fireEvent.click(
            licenseField.querySelectorAll('button')[0] as HTMLButtonElement
        );

        await waitFor(() => {
            expect(mocks.setString).toHaveBeenCalledWith(
                DLCX_CONFIG_KEYS.licenseKey,
                'new-key'
            );
        });
        expect(mocks.execute).toHaveBeenCalledTimes(1);
        await waitFor(() => {
            expect(toastTitles()).toContain('view.settings.dlcx.license.saved');
        });
        expect(toastTitles()).toContain('view.settings.dlcx.license.result_ok');
    });

    it('refuses to save an empty license key', async () => {
        render(<SettingsDlcxTab />);

        const licenseField = field('view.settings.dlcx.license.key_label');
        const input = licenseField.querySelector('input') as HTMLInputElement;
        fireEvent.change(input, { target: { value: '   ' } });
        fireEvent.click(
            licenseField.querySelectorAll('button')[0] as HTMLButtonElement
        );

        await waitFor(() => {
            expect(toastTitles()).toContain(
                'view.settings.dlcx.license.not_configured'
            );
        });
        expect(mocks.setString).not.toHaveBeenCalled();
        expect(mocks.execute).not.toHaveBeenCalled();
    });

    it('maps a rejected license to the invalid status', async () => {
        mocks.execute.mockResolvedValue({ status: 401, data: '', raw: {} });
        render(<SettingsDlcxTab />);

        const licenseField = field('view.settings.dlcx.license.key_label');
        fireEvent.click(
            licenseField.querySelectorAll('button')[1] as HTMLButtonElement
        );

        await waitFor(() => {
            expect(useDLCXSettingsStore.getState().licenseStatus).toBe(
                'invalid'
            );
        });
        expect(toastTitles()).toContain(
            'view.settings.dlcx.license.result_invalid'
        );
        expect(
            field('view.settings.dlcx.license.status_label').textContent
        ).toContain('view.settings.dlcx.license.status_invalid');
    });

    it('rejects an api base that is not an http(s) url', async () => {
        render(<SettingsDlcxTab />);

        const endpointField = field('view.settings.dlcx.endpoint.base_label');
        const input = endpointField.querySelector('input') as HTMLInputElement;
        fireEvent.change(input, { target: { value: 'ftp://example.com' } });
        fireEvent.click(
            endpointField.querySelector('button') as HTMLButtonElement
        );

        await waitFor(() => {
            expect(toastTitles()).toContain(
                'view.settings.dlcx.endpoint.invalid'
            );
        });
        expect(mocks.setString).not.toHaveBeenCalled();
    });

    it('saves a valid api base and restores the default when cleared', async () => {
        render(<SettingsDlcxTab />);

        const endpointField = field('view.settings.dlcx.endpoint.base_label');
        const input = endpointField.querySelector('input') as HTMLInputElement;
        fireEvent.change(input, { target: { value: 'https://dlcx.test' } });
        fireEvent.click(
            endpointField.querySelector('button') as HTMLButtonElement
        );

        await waitFor(() => {
            expect(mocks.setString).toHaveBeenCalledWith(
                DLCX_CONFIG_KEYS.apiBase,
                'https://dlcx.test'
            );
        });
        expect(toastTitles()).toContain('view.settings.dlcx.endpoint.saved');

        fireEvent.change(input, { target: { value: '   ' } });
        fireEvent.click(
            endpointField.querySelector('button') as HTMLButtonElement
        );

        await waitFor(() => {
            expect(mocks.setString).toHaveBeenLastCalledWith(
                DLCX_CONFIG_KEYS.apiBase,
                DLCX_API_BASE
            );
        });
        expect(input.value).toBe(DLCX_API_BASE);
    });

    it('persists the data reporting and feature toggles', async () => {
        render(<SettingsDlcxTab />);

        const ingest = field(
            'view.settings.dlcx.data_reporting.ingest.enable'
        ).querySelector('input') as HTMLInputElement;
        fireEvent.click(ingest);
        await waitFor(() => {
            expect(mocks.setBool).toHaveBeenCalledWith(
                DLCX_CONFIG_KEYS.ingestEnabled,
                true
            );
        });

        const discovery = field(
            'view.settings.dlcx.data_reporting.discovery.enable'
        ).querySelector('input') as HTMLInputElement;
        fireEvent.click(discovery);
        await waitFor(() => {
            expect(mocks.setBool).toHaveBeenCalledWith(
                DLCX_CONFIG_KEYS.discoveryEnabled,
                true
            );
        });

        const trace = field('view.settings.dlcx.features.trace').querySelector(
            'input'
        ) as HTMLInputElement;
        fireEvent.click(trace);
        await waitFor(() => {
            expect(mocks.setBool).toHaveBeenCalledWith(
                DLCX_CONFIG_KEYS.enableTrace,
                false
            );
        });

        const watchPush = field(
            'view.settings.dlcx.features.watch_push'
        ).querySelector('input') as HTMLInputElement;
        fireEvent.click(watchPush);
        await waitFor(() => {
            expect(mocks.setBool).toHaveBeenCalledWith(
                DLCX_CONFIG_KEYS.enableWatchPush,
                false
            );
        });

        const blockAlerts = field(
            'view.settings.dlcx.features.block_alerts'
        ).querySelector('input') as HTMLInputElement;
        fireEvent.click(blockAlerts);
        await waitFor(() => {
            expect(mocks.setBool).toHaveBeenCalledWith(
                DLCX_CONFIG_KEYS.enableBlockAlerts,
                false
            );
        });
    });

    it('shows the off status for both channels while the switches are off', () => {
        render(<SettingsDlcxTab />);

        const status = document.querySelector(
            '[data-testid="dlcx-ingest-status"]'
        );
        expect(status?.textContent).toContain(`${STATUS_KEY}.label`);
        expect(channelRow('ingest').textContent).toContain(`${STATUS_KEY}.off`);
        expect(channelRow('discovery').textContent).toContain(
            `${STATUS_KEY}.off`
        );
        expect(channelDot('ingest')).toContain('bg-muted-foreground/40');
        // 状态区只有展示: 没有「立即上报」按钮, 也不新增开关。
        expect(status?.querySelector('button')).toBeNull();
        expect(status?.querySelector('input')).toBeNull();
    });

    it('renders each channel with its own status, dot and last success', () => {
        const now = Date.now();
        setChannel('ingest', {
            status: 'ok',
            lastAttemptAt: now,
            lastSuccessAt: now - 3 * 60_000,
            lastStatus: 202
        });
        setChannel('discovery', {
            status: 'retrying',
            lastAttemptAt: now,
            lastStatus: 0,
            retryAttempt: 2,
            nextRetryAt: now + 60_000
        });
        render(<SettingsDlcxTab />);

        const ingest = channelRow('ingest');
        expect(ingest.textContent).toContain(
            'view.settings.dlcx.data_reporting.ingest.enable'
        );
        expect(ingest.textContent).toContain(`${STATUS_KEY}.ok`);
        expect(ingest.textContent).toContain(`${STATUS_KEY}.last_success`);
        expect(ingest.textContent).toContain('relative date');
        expect(channelDot('ingest')).toContain('bg-[var(--status-online)]');

        const discovery = channelRow('discovery');
        expect(discovery.textContent).toContain(
            'view.settings.dlcx.data_reporting.discovery.enable'
        );
        expect(discovery.textContent).toContain(`${STATUS_KEY}.retrying`);
        expect(discovery.textContent).not.toContain(
            `${STATUS_KEY}.last_success`
        );
        expect(channelDot('discovery')).toContain('bg-[var(--status-askme)]');
    });

    it('maps every ingest status to its i18n key', () => {
        render(<SettingsDlcxTab />);

        const cases: Array<[DLCXIngestStatus, string]> = [
            ['off', 'off'],
            ['notConfigured', 'not_configured'],
            ['idle', 'idle'],
            ['sending', 'sending'],
            ['ok', 'ok'],
            ['retrying', 'retrying'],
            ['deferred', 'deferred'],
            ['rejected', 'rejected']
        ];

        for (const [status, suffix] of cases) {
            act(() => {
                setChannel('discovery', { status });
            });
            expect(channelRow('discovery').textContent).toContain(
                `${STATUS_KEY}.${suffix}`
            );
        }
    });

    it('refreshes the status as soon as the ingest store changes', () => {
        render(<SettingsDlcxTab />);
        expect(channelRow('ingest').textContent).toContain(`${STATUS_KEY}.off`);

        act(() => {
            setChannel('ingest', {
                status: 'sending',
                lastAttemptAt: Date.now()
            });
        });
        expect(channelRow('ingest').textContent).toContain(
            `${STATUS_KEY}.sending`
        );

        act(() => {
            setChannel('ingest', {
                status: 'ok',
                lastStatus: 202,
                lastSuccessAt: Date.now()
            });
        });
        expect(channelRow('ingest').textContent).toContain(`${STATUS_KEY}.ok`);
        expect(channelRow('ingest').textContent).toContain('relative date');
    });

    it('shows the rejected hint inline without toasting', () => {
        setChannel('ingest', {
            status: 'rejected',
            lastAttemptAt: Date.now(),
            lastStatus: 401
        });
        render(<SettingsDlcxTab />);

        const ingest = channelRow('ingest');
        expect(ingest.textContent).toContain(`${STATUS_KEY}.rejected`);
        expect(ingest.querySelector('.text-destructive')).not.toBeNull();
        expect(channelDot('ingest')).toContain('bg-destructive');
        expect(mocks.toast).not.toHaveBeenCalled();
    });

    it('opens the onboarding guide from the replay button', () => {
        render(<SettingsDlcxTab />);

        const onboarding = field('view.settings.dlcx.onboarding.replay_label');
        // 占位文案已移除: 只剩按钮。
        expect(onboarding.textContent).not.toContain(
            'view.settings.dlcx.onboarding.coming_soon'
        );
        expect(useOnboardingStore.getState().open).toBe(false);

        fireEvent.click(
            onboarding.querySelector('button') as HTMLButtonElement
        );

        expect(useOnboardingStore.getState().open).toBe(true);
        expect(mocks.toast).not.toHaveBeenCalled();
    });
});
