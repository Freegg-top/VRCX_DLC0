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
    )
}));

vi.mock('../LinuxRenderingSetting', () => ({
    LinuxRenderingSetting: () => null
}));

vi.mock('../PrivacyLockSetting', () => ({
    PrivacyLockSetting: () => null
}));

vi.mock('../TrayShortcutSetting', () => ({
    TrayShortcutSetting: () => null
}));

import { SettingsSystemTabContent } from './SettingsSystemTab';

const noop = () => {};

describe('SettingsSystemTab avatar switch confirmation', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.getBool.mockResolvedValue(false);
        mocks.setBool.mockResolvedValue(null);
    });

    afterEach(cleanup);

    it('writes the confirm-before-switch preference back to config', async () => {
        const { container } = render(
            <SettingsSystemTabContent
                hostPlatform="windows"
                onAutoInstallUpdatesOnStartupChange={noop}
                onAutoLoginDelayEnabledChange={noop}
                onBackgroundModeEnabledChange={noop}
                onBackgroundModeDelayEnabledChange={noop}
                onCloseToTrayChange={noop}
                onFocusVrchatOnJoinChange={noop}
                onPromptAutoLoginDelaySeconds={noop}
                onPromptBackgroundModeDelayMinutes={noop}
                onProxyEnabledChange={noop}
                onProxySettings={noop}
                onPostUpdateChangelogToastChange={noop}
                onRelaunchVRChatAfterCrashChange={noop}
                onStartAsMinimizedChange={noop}
                onStartAtWindowsStartupChange={noop}
                onSystemWindowFrameChange={noop}
                onVrcQuitFixChange={noop}
            />
        );

        await waitFor(() =>
            expect(mocks.getBool).toHaveBeenCalledWith(
                'VRCX_showConfirmationOnSwitchAvatar',
                false
            )
        );

        const toggle = container.querySelector(
            '[data-setting-id="system.vrchat.confirm-avatar-switch"] [role="switch"]'
        );
        expect(toggle).toBeTruthy();

        fireEvent.click(toggle!);

        expect(mocks.setBool).toHaveBeenCalledWith(
            'VRCX_showConfirmationOnSwitchAvatar',
            true
        );
    });
});
