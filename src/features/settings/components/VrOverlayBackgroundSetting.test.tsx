// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { VrOverlayWristBackgroundSnapshot } from '@/platform/tauri/bindings';

const mocks = vi.hoisted(() => ({
    get: vi.fn<() => Promise<VrOverlayWristBackgroundSnapshot>>(),
    set: vi.fn<
        (enabled: boolean) => Promise<VrOverlayWristBackgroundSnapshot>
    >()
}));
vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appVrOverlayBackgroundGet: mocks.get,
        appVrOverlayBackgroundSet: mocks.set
    }
}));

import { VrOverlayBackgroundSetting } from './VrOverlayBackgroundSetting';

afterEach(cleanup);
beforeEach(() => {
    vi.resetAllMocks();
    mocks.get.mockResolvedValue({ enabled: true });
    mocks.set.mockImplementation(async (enabled) => ({ enabled }));
});

function toggle() {
    return screen.getByRole('switch');
}

describe('VR overlay background setting', () => {
    it.each([true, false])(
        'takes the initial state from the backend (enabled: %s)',
        async (enabled) => {
            mocks.get.mockResolvedValue({ enabled });
            render(<VrOverlayBackgroundSetting />);

            const control = toggle();
            await waitFor(() =>
                expect(control.hasAttribute('data-disabled')).toBe(false)
            );
            expect(control.getAttribute('aria-checked')).toBe(String(enabled));
            expect(mocks.get).toHaveBeenCalledOnce();
        }
    );

    it('writes the toggle through the backend command and follows the returned snapshot', async () => {
        mocks.get.mockResolvedValue({ enabled: false });
        // 后端返回值与请求值不同：界面以后端返回为准。
        mocks.set.mockResolvedValue({ enabled: true });
        render(<VrOverlayBackgroundSetting />);

        const control = toggle();
        await waitFor(() =>
            expect(control.hasAttribute('data-disabled')).toBe(false)
        );
        fireEvent.click(control);

        await waitFor(() => expect(mocks.set).toHaveBeenCalledWith(true));
        await waitFor(() =>
            expect(control.getAttribute('aria-checked')).toBe('true')
        );
        expect(mocks.get).toHaveBeenCalledOnce();
    });

    it('shows the backend error text and keeps the previous value when saving fails', async () => {
        mocks.get.mockResolvedValue({ enabled: true });
        mocks.set.mockRejectedValue(
            new Error('VR overlay background task failed: database is locked')
        );
        render(<VrOverlayBackgroundSetting />);

        const control = toggle();
        await waitFor(() =>
            expect(control.hasAttribute('data-disabled')).toBe(false)
        );
        fireEvent.click(control);

        await screen.findByText(
            'VR overlay background task failed: database is locked'
        );
        expect(control.getAttribute('aria-checked')).toBe('true');
        await waitFor(() =>
            expect(control.hasAttribute('data-disabled')).toBe(false)
        );
    });

    it('surfaces a failed read and keeps the switch unusable', async () => {
        mocks.get.mockRejectedValue(new Error('config read failed'));
        render(<VrOverlayBackgroundSetting />);

        await screen.findByText('config read failed');
        const control = toggle();
        expect(control.hasAttribute('data-disabled')).toBe(true);
        fireEvent.click(control);
        expect(mocks.set).not.toHaveBeenCalled();
    });
});
