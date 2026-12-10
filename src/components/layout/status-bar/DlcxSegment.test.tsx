// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { PropsWithChildren, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/platform/tauri/bindings', async () =>
    (await import('@/test/mockCommands')).mockBindingsModule()
);

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getString: vi.fn(() => Promise.resolve(null)),
        getBool: vi.fn(() => Promise.resolve(false)),
        setString: vi.fn(() => Promise.resolve()),
        setBool: vi.fn(() => Promise.resolve())
    }
}));

vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string, options?: Record<string, unknown>) =>
            options ? `${key} ${Object.values(options).join(' ')}` : key,
        i18n: { language: 'en' },
        ready: true
    })
}));

const navigate = vi.fn();

vi.mock('react-router', () => ({
    useNavigate: () => navigate
}));

vi.mock('@/ui/shadcn/tooltip', () => ({
    Tooltip: ({ children }: PropsWithChildren) => <>{children}</>,
    TooltipContent: ({ children }: PropsWithChildren) => (
        <div role="tooltip">{children}</div>
    ),
    TooltipTrigger: ({ render }: { render?: ReactNode }) => <>{render}</>
}));

const watchBridge = vi.hoisted(() => ({ connectionState: 'off' }));

vi.mock('./dlcxWatchStoreBridge', () => ({
    useDlcxWatchConnectionState: () => watchBridge.connectionState
}));

import {
    resetDLCXSettingsStoreForTests,
    useDLCXSettingsStore,
    type DLCXLicenseStatus
} from '@/state/dlcxSettingsStore';

import { DlcxSegment } from './DlcxSegment';

function configureDlcx(
    state: Partial<{
        licenseKey: string;
        apiBase: string;
        licenseStatus: DLCXLicenseStatus;
    }> = {}
) {
    useDLCXSettingsStore.setState({
        status: 'ready',
        licenseKey: 'key',
        apiBase: 'https://api.example.com',
        licenseStatus: 'ok',
        ...state
    });
}

function dotClassName() {
    return (
        screen
            .getByTestId('dlcx-status')
            .querySelector('span')
            ?.className?.toString() ?? ''
    );
}

beforeEach(() => {
    navigate.mockReset();
    watchBridge.connectionState = 'off';
    resetDLCXSettingsStoreForTests();
});

afterEach(cleanup);

describe('DlcxSegment', () => {
    it('renders nothing when no license key is configured', () => {
        render(<DlcxSegment />);
        expect(screen.queryByTestId('dlcx-status')).toBeNull();
    });

    it('shows the paused state when the stream is idle', () => {
        configureDlcx();
        render(<DlcxSegment />);

        const segment = screen.getByTestId('dlcx-status');
        expect(segment.textContent).toBe('status_bar.dlcx_paused');
        expect(dotClassName()).toContain('bg-muted-foreground/40');
    });

    it('maps the realtime stream states', () => {
        configureDlcx();

        watchBridge.connectionState = 'live';
        const { rerender } = render(<DlcxSegment />);
        expect(screen.getByTestId('dlcx-status').textContent).toBe(
            'status_bar.dlcx_live'
        );
        expect(dotClassName()).toContain('bg-[var(--status-online)]');

        watchBridge.connectionState = 'connecting';
        rerender(<DlcxSegment />);
        expect(screen.getByTestId('dlcx-status').textContent).toBe(
            'status_bar.dlcx_connecting'
        );
        expect(dotClassName()).toContain('bg-[var(--status-askme)]');

        watchBridge.connectionState = 'reconnecting';
        rerender(<DlcxSegment />);
        expect(screen.getByTestId('dlcx-status').textContent).toBe(
            'status_bar.dlcx_connecting'
        );

        watchBridge.connectionState = 'error';
        rerender(<DlcxSegment />);
        expect(screen.getByTestId('dlcx-status').textContent).toBe(
            'status_bar.dlcx_error'
        );
        expect(dotClassName()).toContain('bg-destructive');
    });

    it('short-circuits on invalid and expired licenses', () => {
        configureDlcx({ licenseStatus: 'invalid' });
        watchBridge.connectionState = 'live';
        const { rerender } = render(<DlcxSegment />);
        expect(screen.getByTestId('dlcx-status').textContent).toBe(
            'status_bar.dlcx_invalid'
        );
        expect(dotClassName()).toContain('bg-destructive');

        configureDlcx({ licenseStatus: 'expired' });
        rerender(<DlcxSegment />);
        expect(screen.getByTestId('dlcx-status').textContent).toBe(
            'status_bar.dlcx_expired'
        );
        expect(dotClassName()).toContain('bg-destructive');
    });

    it('shows the api base on the second tooltip line', () => {
        configureDlcx();
        render(<DlcxSegment />);

        const tooltip = screen.getByRole('tooltip');
        expect(tooltip.textContent).toContain('status_bar.dlcx_paused');
        expect(tooltip.textContent).toContain(
            'status_bar.dlcx_api https://api.example.com'
        );
    });

    it('opens the DLCX settings tab on click', () => {
        configureDlcx();
        render(<DlcxSegment />);

        fireEvent.click(screen.getByTestId('dlcx-status'));
        expect(navigate).toHaveBeenCalledWith('/settings?tab=dlcx');
    });
});
