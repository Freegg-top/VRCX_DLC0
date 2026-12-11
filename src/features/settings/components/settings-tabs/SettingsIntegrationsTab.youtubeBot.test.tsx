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

vi.mock('../../SettingsPageStateContext', () => ({
    useSettingsPageSection: () => ({
        discordPrefs: {},
        integrationPrefs: { youtubeAPI: false, translationAPI: false },
        avatarProviderConfig: { enabled: false },
        onDiscordActiveChange: vi.fn(),
        onDiscordWorldIntegrationChange: vi.fn(),
        onDiscordInstanceChange: vi.fn(),
        onDiscordShowPlayerCountChange: vi.fn(),
        onDiscordListeningModeChange: vi.fn(),
        onDiscordListeningTextCommit: vi.fn(),
        onDiscordShowPlatformChange: vi.fn(),
        onDiscordShowPrivateDetailsChange: vi.fn(),
        onDiscordJoinButtonChange: vi.fn(),
        onDiscordShowImagesChange: vi.fn(),
        onDiscordWorldNameAsStatusChange: vi.fn(),
        onTranslationApiEnabledChange: vi.fn(),
        onOpenTranslationApiDialog: vi.fn(),
        onYoutubeApiEnabledChange: vi.fn(),
        onOpenYoutubeApiDialog: vi.fn(),
        onAvatarProviderEnabledChange: vi.fn(),
        onOpenAvatarProviderDialog: vi.fn()
    })
}));

vi.mock('./IntegrationApiSettingsGroup', () => ({
    IntegrationApiSettingsGroup: () => null
}));

import { SettingsIntegrationsTab } from './SettingsIntegrationsTab';

describe('SettingsIntegrationsTab YouTube bot prompt', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.getBool.mockResolvedValue(false);
        mocks.setBool.mockResolvedValue(null);
    });

    afterEach(cleanup);

    it('writes the hide YouTube bot error prompt preference back to config', async () => {
        const { container } = render(<SettingsIntegrationsTab />);

        await waitFor(() =>
            expect(mocks.getBool).toHaveBeenCalledWith(
                'VRCX_hideYoutubeBotErrorPrompt',
                false
            )
        );

        const toggle = container.querySelector(
            '[data-setting-id="integrations.youtube.bot-error-prompt"] [role="switch"]'
        );
        expect(toggle).toBeTruthy();

        fireEvent.click(toggle!);

        expect(mocks.setBool).toHaveBeenCalledWith(
            'VRCX_hideYoutubeBotErrorPrompt',
            true
        );
    });
});
