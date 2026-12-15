// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    getCloudObservationSummary: vi.fn(),
    dlcxState: {
        licenseKey: 'license-key',
        licenseStatus: 'ok' as string,
        enableTrace: true as boolean | undefined
    }
}));

vi.mock('@/components/economy/useEconomyBalance', () => ({
    useEconomyBalance: () => ({ data: 0, refetch: vi.fn() })
}));

vi.mock('@/services/dlcxUserCardData', () => ({
    getCloudObservationSummary: mocks.getCloudObservationSummary,
    isDLCXLicenseAvailable: (settings: {
        licenseKey?: string;
        licenseStatus?: string;
    }) =>
        Boolean(String(settings?.licenseKey || '').trim()) &&
        ['ok', 'unknown', 'checking'].includes(String(settings?.licenseStatus))
}));

vi.mock('@/state/dlcxSettingsStore', () => ({
    useDLCXSettingsStore: <T,>(
        selector: (state: typeof mocks.dlcxState) => T
    ) => selector(mocks.dlcxState)
}));

vi.mock('@/lib/dateTime', () => ({
    formatDateTime: () => 'formatted date',
    formatDateFilter: () => 'formatted long date',
    formatRelativeTime: (value: unknown) => (value ? 'relative date' : '')
}));

import { UserDialogActivitySummaryPanel } from './UserDialogInfoTab';

function renderPanel(overrides: { isCurrentUser?: boolean } = {}) {
    return render(
        <UserDialogActivitySummaryPanel
            friendedAt={undefined}
            relationshipHistory={[]}
            isCurrentUser={overrides.isCurrentUser ?? false}
            isOnline={false}
            lastSeen={undefined}
            offlineDurationMs={0}
            onlineDurationMs={0}
            profile={{ id: 'usr_target' }}
            userTimeSpent={0}
            userJoinCount={0}
        />
    );
}

describe('UserDialogActivitySummaryPanel cloud observation', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.dlcxState.licenseKey = 'license-key';
        mocks.dlcxState.licenseStatus = 'ok';
        mocks.dlcxState.enableTrace = true;
        mocks.getCloudObservationSummary.mockResolvedValue({
            firstSeen: '2026-01-01T00:00:00Z',
            lastSeen: '2026-03-01T00:00:00Z',
            count: 7
        });
    });

    afterEach(cleanup);

    it('renders the cloud observation row from the summary', async () => {
        renderPanel();

        expect(
            await screen.findByText('dialog.user.info.cloud_observation')
        ).not.toBeNull();
        await waitFor(() =>
            expect(
                screen.getByText('dialog.user.info.cloud_observation_last')
            ).not.toBeNull()
        );
        expect(mocks.getCloudObservationSummary).toHaveBeenCalledWith(
            'usr_target'
        );
    });

    it('shows a dash when the cloud has no observation', async () => {
        mocks.getCloudObservationSummary.mockResolvedValue(null);

        renderPanel();

        expect(
            await screen.findByText('dialog.user.info.cloud_observation')
        ).not.toBeNull();
        await waitFor(() =>
            expect(mocks.getCloudObservationSummary).toHaveBeenCalled()
        );
        expect(
            screen.queryByText('dialog.user.info.cloud_observation_last')
        ).toBeNull();
    });

    it('hides the row when the trace switch is off', async () => {
        mocks.dlcxState.enableTrace = false;

        renderPanel();

        await waitFor(() =>
            expect(
                screen.queryByText('dialog.user.info.cloud_observation')
            ).toBeNull()
        );
        expect(mocks.getCloudObservationSummary).not.toHaveBeenCalled();
    });

    it('hides the row without a usable license', async () => {
        mocks.dlcxState.licenseStatus = 'invalid';

        renderPanel();

        await waitFor(() =>
            expect(
                screen.queryByText('dialog.user.info.cloud_observation')
            ).toBeNull()
        );
        expect(mocks.getCloudObservationSummary).not.toHaveBeenCalled();
    });

    it('defaults to enabled when the trace key has not landed yet', async () => {
        mocks.dlcxState.enableTrace = undefined;

        renderPanel();

        expect(
            await screen.findByText('dialog.user.info.cloud_observation')
        ).not.toBeNull();
    });

    it('does not query the cloud for the current user', async () => {
        renderPanel({ isCurrentUser: true });

        await waitFor(() =>
            expect(
                screen.queryByText('dialog.user.info.cloud_observation')
            ).toBeNull()
        );
        expect(mocks.getCloudObservationSummary).not.toHaveBeenCalled();
    });

    it('exposes the observation count in a tooltip', async () => {
        const user = userEvent.setup();
        renderPanel();

        const label = await screen.findByText(
            'dialog.user.info.cloud_observation'
        );
        await user.hover(label);
        expect(
            await screen.findByText(
                'dialog.user.info.cloud_observation_tooltip'
            )
        ).not.toBeNull();
    });
});
