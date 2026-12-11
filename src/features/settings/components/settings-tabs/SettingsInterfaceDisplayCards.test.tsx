// @vitest-environment jsdom

import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type ChildrenProps = { children?: ReactNode };

const mocks = vi.hoisted(() => ({
    getBool: vi.fn(),
    setBool: vi.fn()
}));

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getBool: mocks.getBool,
        setBool: mocks.setBool
    }
}));

vi.mock('../SettingsViewParts', () => ({
    SettingsTabContent: ({ children }: ChildrenProps) => <div>{children}</div>
}));

vi.mock('../SettingsField', () => ({
    Field: ({
        children,
        settingId
    }: ChildrenProps & { settingId?: string }) => (
        <section data-setting-id={settingId}>{children}</section>
    ),
    SegmentedPreference: ({
        options,
        value,
        onChange
    }: {
        options: readonly { value: string; label: string }[];
        value?: string;
        onChange?: (value: string) => void;
    }) => (
        <div>
            {options.map((option) => (
                <button
                    key={option.value}
                    type="button"
                    aria-pressed={value === option.value}
                    onClick={() => onChange?.(option.value)}
                >
                    {option.label}
                </button>
            ))}
        </div>
    )
}));

vi.mock('./SettingsInterfaceProfileAppearanceCard', () => ({
    SettingsInterfaceProfileAppearanceCard: () => null
}));

vi.mock('./SettingsInterfaceUserDialogCard', () => ({
    SettingsInterfaceUserDialogCard: () => null
}));

import { SettingsInterfaceDisplayCards } from './SettingsInterfaceDisplayCards';

const noop = () => {};

function renderCards() {
    return render(
        <SettingsInterfaceDisplayCards
            prefs={{
                showInstanceIdInLocation: false,
                isAgeGatedInstancesVisible: true,
                showMutualFriendsBadge: true,
                showNewDashboardButton: true,
                dtHour12: false,
                dtIsoFormat: false,
                weekStartsOn: 1,
                feedTimeDisplayMode: 'relative',
                navPeekOnHover: false
            }}
            onShowInstanceIdInLocationChange={noop}
            onAgeGatedInstancesVisibleChange={noop}
            onShowMutualFriendsBadgeChange={noop}
            onShowNewDashboardButtonChange={noop}
            onOpenTablePageSizes={noop}
            onOpenTableLimits={noop}
            onHour12Change={noop}
            onIsoFormatChange={noop}
            onWeekStartsOnChange={noop}
            onFeedTimeDisplayModeChange={noop}
            onNavPeekOnHoverChange={noop}
        />
    );
}

describe('SettingsInterfaceDisplayCards instance preferences', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.getBool.mockResolvedValue(false);
        mocks.setBool.mockResolvedValue(null);
    });

    afterEach(cleanup);

    it('writes the closed instances preference back to config', async () => {
        const { container } = renderCards();

        await waitFor(() =>
            expect(mocks.getBool).toHaveBeenCalledWith(
                'VRCX_isClosedInstancesVisible',
                true
            )
        );

        const toggle = container.querySelector(
            '[data-setting-id="interface.display.closed-instances"] [role="switch"]'
        );
        expect(toggle).toBeTruthy();

        fireEvent.click(toggle!);

        expect(mocks.setBool).toHaveBeenCalledWith(
            'VRCX_isClosedInstancesVisible',
            true
        );
    });

    it('writes the instance users sort preference back to config', async () => {
        const { container } = renderCards();

        await waitFor(() =>
            expect(mocks.getBool).toHaveBeenCalledWith(
                'VRCX_instanceUsersSortAlphabetical',
                false
            )
        );

        const sortField = container.querySelector(
            '[data-setting-id="interface.tables.instance-users-sort"]'
        );
        expect(sortField).toBeTruthy();

        fireEvent.click(
            sortField!.querySelector(
                'button[aria-pressed="false"]:last-of-type'
            ) as Element
        );

        expect(mocks.setBool).toHaveBeenCalledWith(
            'VRCX_instanceUsersSortAlphabetical',
            true
        );
    });
});
