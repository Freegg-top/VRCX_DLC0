// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    getBool: vi.fn(),
    setBool: vi.fn(),
    getFloat: vi.fn(),
    setFloat: vi.fn(),
    onShowUserDialogProfileBackgroundChange: vi.fn()
}));

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getBool: mocks.getBool,
        setBool: mocks.setBool,
        getFloat: mocks.getFloat,
        setFloat: mocks.setFloat
    }
}));

vi.mock('../../SettingsPageStateContext', () => ({
    useSettingsPageSection: () =>
        new Proxy(
            {},
            {
                get: (_target, key) =>
                    key === 'onShowUserDialogProfileBackgroundChange'
                        ? mocks.onShowUserDialogProfileBackgroundChange
                        : vi.fn()
            }
        )
}));

import {
    DEFAULT_PREFERENCES,
    usePreferencesStore
} from '@/state/preferencesStore';

import { SettingsInterfaceProfileAppearanceCard } from './SettingsInterfaceProfileAppearanceCard';

const SWITCH_LABEL =
    'view.settings.appearance.appearance.vrc_profile_backgrounds';
const OPACITY_LABEL =
    'view.settings.appearance.appearance.vrc_profile_backgrounds_opacity';
const OPACITY_DESCRIPTION =
    'view.settings.appearance.appearance.vrc_profile_backgrounds_opacity_description';

function hydrate(showProfileBackground: boolean) {
    usePreferencesStore.getState().hydratePreferences({
        ...DEFAULT_PREFERENCES,
        showUserDialogProfileBackground: showProfileBackground
    });
}

describe('SettingsInterfaceProfileAppearanceCard profile background', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.getBool.mockResolvedValue(true);
        mocks.setBool.mockResolvedValue(null);
        mocks.getFloat.mockResolvedValue(1);
        mocks.setFloat.mockResolvedValue(null);
    });

    afterEach(cleanup);

    it('hides the opacity field while the switch is off', () => {
        hydrate(false);
        render(<SettingsInterfaceProfileAppearanceCard />);

        expect(screen.getByText(SWITCH_LABEL)).toBeTruthy();
        expect(screen.queryByText(OPACITY_LABEL)).toBeNull();
        expect(screen.queryByText(OPACITY_DESCRIPTION)).toBeNull();
    });

    it('shows the opacity field right under the switch', async () => {
        hydrate(true);
        render(<SettingsInterfaceProfileAppearanceCard />);

        await waitFor(() =>
            expect(
                (screen.getByLabelText(OPACITY_LABEL) as HTMLInputElement).value
            ).toBe('1')
        );
        expect(screen.getByText(OPACITY_DESCRIPTION)).toBeTruthy();
    });

    it('writes the opacity back to the legacy config key', async () => {
        hydrate(true);
        render(<SettingsInterfaceProfileAppearanceCard />);

        const input = await screen.findByLabelText(OPACITY_LABEL);
        await userEvent.clear(input);
        await userEvent.type(input, '0.5');
        await userEvent.tab();

        expect(mocks.setFloat).toHaveBeenLastCalledWith(
            'VRCX_profileBackgroundOpacity',
            0.5
        );
    });
});
