// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
    ActivityFilterProfile,
    ActivityTypeDefinition
} from '../../bindings';
import { NotificationActivitySettingsSection } from './NotificationActivitySettingsSection';

const definitionsGet = vi.fn();
const filtersGet = vi.fn();
const filtersSet = vi.fn();

vi.mock('../../bindings', () => ({
    commands: {
        appOverlayActivityDefinitionsGet: (...args: unknown[]) =>
            definitionsGet(...args),
        appNotificationActivityFiltersGet: (...args: unknown[]) =>
            filtersGet(...args),
        appNotificationActivityFiltersSet: (...args: unknown[]) =>
            filtersSet(...args)
    }
}));

const INVITE: ActivityTypeDefinition = {
    key: 'invite',
    category: 'actionRequired',
    allowedScopes: [
        'off',
        'on',
        'friends',
        'selectedFavorites',
        'allFavorites'
    ],
    wristDefaultScope: 'friends',
    alertDefaultScope: 'friends',
    desktopDefaultScope: 'friends',
    ttsDefaultScope: 'friends',
    widgetDefaultScope: 'friends',
    aliases: []
};

const ONLINE: ActivityTypeDefinition = {
    key: 'Online',
    category: 'favoriteMovement',
    allowedScopes: ['off', 'friends', 'selectedFavorites', 'allFavorites'],
    wristDefaultScope: 'friends',
    alertDefaultScope: 'allFavorites',
    desktopDefaultScope: 'allFavorites',
    ttsDefaultScope: 'off',
    widgetDefaultScope: 'allFavorites',
    aliases: []
};

function profiles(desktop: ActivityFilterProfile) {
    const empty: ActivityFilterProfile = { version: 1, types: {} };
    return {
        wrist: empty,
        vr: empty,
        hmd: empty,
        desktop,
        webhook: empty,
        tts: empty,
        widget: empty
    };
}

const SCOPE_KEYS = {
    off: 'settings.notifications_activity_scopes.off',
    friends: 'settings.notifications_activity_scopes.friends',
    allFavorites: 'settings.notifications_activity_scopes.allFavorites',
    selectedFavorites:
        'settings.notifications_activity_scopes.selectedFavorites'
};

beforeEach(() => {
    definitionsGet.mockReset().mockResolvedValue([INVITE, ONLINE]);
    filtersGet.mockReset();
    filtersSet.mockReset();
});

afterEach(() => {
    cleanup();
});

describe('NotificationActivitySettingsSection', () => {
    it('reads the desktop filters and explains the favourites default', async () => {
        filtersGet.mockResolvedValue(
            profiles({
                version: 1,
                types: {
                    invite: { scope: 'friends', favoriteGroupKeys: 'all' },
                    Online: {
                        scope: 'allFavorites',
                        favoriteGroupKeys: 'all'
                    }
                }
            })
        );
        render(<NotificationActivitySettingsSection />);

        await waitFor(() =>
            expect(
                screen.getByText('settings.notifications_activity_types.invite')
            ).toBeTruthy()
        );
        expect(definitionsGet).toHaveBeenCalled();
        expect(filtersGet).toHaveBeenCalled();

        // 切到「好友动态」分类：上线项 + 默认范围说明。
        await userEvent.click(
            screen.getByRole('button', {
                name: 'settings.notifications_activity_categories.favoriteMovement.label'
            })
        );
        expect(
            screen.getByText('settings.notifications_activity_types.Online')
        ).toBeTruthy();
        expect(
            screen.getByText('settings.notifications_activity_favorites_note')
        ).toBeTruthy();
        expect(
            screen
                .getByRole('button', { name: SCOPE_KEYS.allFavorites })
                .getAttribute('aria-pressed')
        ).toBe('true');
        // 手机端不提供「仅选中的分组」（分组键只在桌面侧）。
        expect(
            screen.queryByRole('button', { name: SCOPE_KEYS.selectedFavorites })
        ).toBeNull();
    });

    it('writes the whole profile back to the desktop surface', async () => {
        const desktop: ActivityFilterProfile = {
            version: 1,
            types: {
                invite: { scope: 'friends', favoriteGroupKeys: 'all' },
                Online: { scope: 'allFavorites', favoriteGroupKeys: 'all' }
            }
        };
        filtersGet.mockResolvedValue(profiles(desktop));
        filtersSet.mockImplementation(
            async ({ filters }: { filters: ActivityFilterProfile }) => filters
        );
        render(<NotificationActivitySettingsSection />);

        await waitFor(() =>
            expect(
                screen.getByText('settings.notifications_activity_types.invite')
            ).toBeTruthy()
        );
        await userEvent.click(
            screen.getByRole('button', {
                name: 'settings.notifications_activity_categories.favoriteMovement.label'
            })
        );
        await userEvent.click(
            screen.getByRole('button', { name: SCOPE_KEYS.friends })
        );

        await waitFor(() => expect(filtersSet).toHaveBeenCalledTimes(1));
        expect(filtersSet).toHaveBeenCalledWith({
            surface: 'desktop',
            filters: {
                version: 1,
                types: {
                    invite: { scope: 'friends', favoriteGroupKeys: 'all' },
                    Online: { scope: 'friends', favoriteGroupKeys: 'all' }
                }
            }
        });
        await waitFor(() =>
            expect(
                screen
                    .getByRole('button', { name: SCOPE_KEYS.friends })
                    .getAttribute('aria-pressed')
            ).toBe('true')
        );
    });

    it('keeps a locked selectedFavorites scope visible and still switchable', async () => {
        filtersGet.mockResolvedValue(
            profiles({
                version: 1,
                types: {
                    Online: {
                        scope: 'selectedFavorites',
                        favoriteGroupKeys: ['fav-a']
                    }
                }
            })
        );
        filtersSet.mockImplementation(
            async ({ filters }: { filters: ActivityFilterProfile }) => filters
        );
        render(<NotificationActivitySettingsSection />);

        await waitFor(() =>
            expect(
                screen.getByText('settings.notifications_activity_types.invite')
            ).toBeTruthy()
        );
        await userEvent.click(
            screen.getByRole('button', {
                name: 'settings.notifications_activity_categories.favoriteMovement.label'
            })
        );

        expect(
            screen.getByText('settings.notifications_activity_scope_locked')
        ).toBeTruthy();
        await userEvent.click(
            screen.getByRole('button', { name: SCOPE_KEYS.off })
        );
        await waitFor(() => expect(filtersSet).toHaveBeenCalledTimes(1));
        expect(filtersSet.mock.calls[0][0].filters.types.Online).toEqual({
            scope: 'off',
            favoriteGroupKeys: ['fav-a']
        });
    });

    it('shows a localized failure with expandable details when loading fails', async () => {
        filtersGet.mockRejectedValue(new Error('Tauri command failed: boom'));
        render(<NotificationActivitySettingsSection />);

        await waitFor(() =>
            expect(
                screen.getByText('settings.notifications_activity_load_failed')
            ).toBeTruthy()
        );
        expect(screen.getByText('settings.error_detail_show')).toBeTruthy();
        await userEvent.click(
            screen.getByRole('button', {
                name: /settings.notifications_activity_load_failed/
            })
        );
        expect(screen.getByText('Tauri command failed: boom')).toBeTruthy();
    });
});
