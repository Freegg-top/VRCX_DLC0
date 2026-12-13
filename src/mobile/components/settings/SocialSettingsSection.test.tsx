// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SocialSettingsSection } from './SocialSettingsSection';

const configList = vi.fn();
const configSet = vi.fn();
let hostAvailable = true;

vi.mock('../../bindings', () => ({
    commands: {
        appConfigListValues: (...args: unknown[]) => configList(...args),
        appConfigSetValues: (...args: unknown[]) => configSet(...args)
    }
}));

vi.mock('../../runtime/mobileHost', () => ({
    isMobileHostAvailable: () => hostAvailable,
    describeMobileCommandError: (error: unknown) =>
        error instanceof Error ? error.message : String(error ?? '').trim()
}));

function dbKey(name: string): string {
    return `config:vrcx_${name.toLowerCase()}`;
}

function configRows(entries: Record<string, string>) {
    return Object.entries(entries).map(([key, value]) => ({
        key: dbKey(key),
        value
    }));
}

beforeEach(() => {
    hostAvailable = true;
    configList.mockReset().mockResolvedValue(configRows({}));
    configSet.mockReset().mockResolvedValue(null);
});

afterEach(() => {
    cleanup();
});

describe('SocialSettingsSection', () => {
    it('reflects the stored config', async () => {
        configList.mockResolvedValue(
            configRows({
                autoDeclineFriendRequests: 'true',
                autoDeclineGroupInvites: 'NonFriends',
                profileBioScanEnabled: 'true',
                mutualSyncIntervalMinutes: '0',
                feedHiddenUsersHideNotifications: 'false',
                hidePrivateFromFeed: 'true'
            })
        );
        render(<SocialSettingsSection />);

        await waitFor(() =>
            expect(
                screen
                    .getByRole('switch', {
                        name: 'settings.social_auto_decline_friends_title'
                    })
                    .getAttribute('aria-checked')
            ).toBe('true')
        );
        expect(
            screen
                .getByRole('button', {
                    name: 'settings.social_auto_decline_groups_non_friends'
                })
                .getAttribute('aria-pressed')
        ).toBe('true');
        expect(
            screen
                .getByRole('switch', {
                    name: 'settings.social_bio_scan_title'
                })
                .getAttribute('aria-checked')
        ).toBe('true');
        expect((screen.getByRole('spinbutton') as HTMLInputElement).value).toBe(
            '0'
        );
        expect(
            screen.getByText('settings.social_mutual_interval_disabled')
        ).toBeTruthy();
        expect(
            screen
                .getByRole('switch', {
                    name: 'settings.social_hidden_feed_notifications_title'
                })
                .getAttribute('aria-checked')
        ).toBe('false');
        expect(
            screen
                .getByRole('switch', {
                    name: 'settings.social_hidden_feed_private_title'
                })
                .getAttribute('aria-checked')
        ).toBe('true');
    });

    it('writes a switch to its config key', async () => {
        render(<SocialSettingsSection />);

        const row = await screen.findByRole('switch', {
            name: 'settings.social_hidden_feed_private_title'
        });
        await userEvent.click(row);

        await waitFor(() =>
            expect(configSet).toHaveBeenCalledWith([
                { key: dbKey('hidePrivateFromFeed'), value: 'true' }
            ])
        );
        expect(row.getAttribute('aria-checked')).toBe('true');
    });

    it('normalizes the group invite mode before writing it', async () => {
        render(<SocialSettingsSection />);

        await userEvent.click(
            await screen.findByRole('button', {
                name: 'settings.social_auto_decline_groups_everyone'
            })
        );

        await waitFor(() =>
            expect(configSet).toHaveBeenCalledWith([
                { key: dbKey('autoDeclineGroupInvites'), value: 'Everyone' }
            ])
        );
    });

    it('commits the mutual friends interval on blur and clamps it', async () => {
        configList.mockResolvedValue(
            configRows({ mutualSyncIntervalMinutes: '5' })
        );
        render(<SocialSettingsSection />);

        const input = (await screen.findByRole(
            'spinbutton'
        )) as HTMLInputElement;
        await userEvent.clear(input);
        await userEvent.type(input, '99999');
        fireEvent.blur(input);

        await waitFor(() =>
            expect(configSet).toHaveBeenCalledWith([
                { key: dbKey('mutualSyncIntervalMinutes'), value: '1440' }
            ])
        );
        await waitFor(() => expect(input.value).toBe('1440'));
    });

    it('steps the mutual friends interval and can turn detection off', async () => {
        configList.mockResolvedValue(
            configRows({ mutualSyncIntervalMinutes: '1' })
        );
        render(<SocialSettingsSection />);

        await userEvent.click(
            await screen.findByRole('button', {
                name: 'settings.social_mutual_interval_decrease'
            })
        );

        await waitFor(() =>
            expect(configSet).toHaveBeenCalledWith([
                { key: dbKey('mutualSyncIntervalMinutes'), value: '0' }
            ])
        );
        await waitFor(() =>
            expect(
                screen.getByText('settings.social_mutual_interval_disabled')
            ).toBeTruthy()
        );
    });

    it('rolls back and reports a failed write with expandable details', async () => {
        configSet.mockRejectedValue(new Error('Tauri command failed: boom'));
        render(<SocialSettingsSection />);

        const row = await screen.findByRole('switch', {
            name: 'settings.social_auto_decline_friends_title'
        });
        await userEvent.click(row);

        await waitFor(() =>
            expect(screen.getByText('settings.config_save_failed')).toBeTruthy()
        );
        expect(row.getAttribute('aria-checked')).toBe('false');
        await userEvent.click(
            screen.getByRole('button', {
                name: /settings.config_save_failed/
            })
        );
        expect(screen.getByText('Tauri command failed: boom')).toBeTruthy();
    });

    it('shows a localized load failure and retries', async () => {
        configList.mockRejectedValueOnce(new Error('read failed'));
        render(<SocialSettingsSection />);

        await waitFor(() =>
            expect(screen.getByText('settings.load_failed')).toBeTruthy()
        );
        expect(screen.queryByRole('switch')).toBeNull();

        configList.mockResolvedValue(configRows({}));
        await userEvent.click(
            screen.getByRole('button', { name: 'settings.retry' })
        );
        await waitFor(() =>
            expect(
                screen.getByRole('switch', {
                    name: 'settings.social_bio_scan_title'
                })
            ).toBeTruthy()
        );
    });

    it('never draws fake switches when the host is unavailable', async () => {
        hostAvailable = false;
        render(<SocialSettingsSection />);

        expect(
            screen.getByText('settings.config_host_unavailable')
        ).toBeTruthy();
        expect(screen.queryByRole('switch')).toBeNull();
        expect(configList).not.toHaveBeenCalled();
    });
});
