// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const telemetryMocks = vi.hoisted(() => ({
    recordRouteError: vi.fn()
}));

vi.mock('@/services/telemetry/telemetryPageReach', () => ({
    recordRouteError: telemetryMocks.recordRouteError
}));

import { FeedColumnsErrorBoundary } from './FeedColumnsErrorBoundary';

function ThrowingColumns({ shouldThrow }: { shouldThrow: boolean }) {
    if (shouldThrow) {
        throw new TypeError('column crashed');
    }
    return <span>columns</span>;
}

describe('FeedColumnsErrorBoundary', () => {
    afterEach(() => {
        cleanup();
        vi.restoreAllMocks();
        telemetryMocks.recordRouteError.mockReset();
    });

    it('keeps the crash inside the columns area and offers switching back to the table', () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const onSwitchToTable = vi.fn();

        render(
            <FeedColumnsErrorBoundary
                onSwitchToTable={onSwitchToTable}
                resetKey="columns-a"
            >
                <ThrowingColumns shouldThrow />
            </FeedColumnsErrorBoundary>
        );

        expect(screen.getByText('common.error.page_crashed')).toBeTruthy();
        expect(screen.queryByText('columns')).toBeNull();
        fireEvent.click(screen.getByText('view.feed.modes.table'));
        expect(onSwitchToTable).toHaveBeenCalledTimes(1);
        expect(telemetryMocks.recordRouteError).toHaveBeenCalledWith(
            'render_crash',
            expect.any(TypeError),
            expect.stringContaining('ThrowingColumns')
        );
    });

    it('renders the columns again after the configuration changes', () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);

        const { rerender } = render(
            <FeedColumnsErrorBoundary
                onSwitchToTable={vi.fn()}
                resetKey="columns-a"
            >
                <ThrowingColumns shouldThrow />
            </FeedColumnsErrorBoundary>
        );
        expect(screen.getByText('common.error.page_crashed')).toBeTruthy();

        rerender(
            <FeedColumnsErrorBoundary
                onSwitchToTable={vi.fn()}
                resetKey="columns-b"
            >
                <ThrowingColumns shouldThrow={false} />
            </FeedColumnsErrorBoundary>
        );

        expect(screen.getByText('columns')).toBeTruthy();
        expect(screen.queryByText('common.error.page_crashed')).toBeNull();
    });
});
