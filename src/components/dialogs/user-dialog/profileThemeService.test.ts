import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const commandMocks = vi.hoisted(() => ({
    appVrchatProfileThemesGet: vi.fn(),
    appVrchatProfileThemeCreate: vi.fn(),
    appVrchatProfileThemeUpdate: vi.fn(),
    appVrchatProfileThemeDelete: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: commandMocks
}));

import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { ProfileThemeValidationError } from './profileThemeModel';
import {
    createProfileTheme,
    deleteProfileTheme,
    fetchProfileThemeCatalog,
    updateProfileTheme
} from './profileThemeService';

const DRAFT = {
    name: 'Renamed',
    buttonColor: '064b5c',
    iconColor: '6ae3f9',
    subtextColor: 'a9a9a9'
};

describe('profileThemeService', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        vi.resetAllMocks();
        commandMocks.appVrchatProfileThemesGet.mockResolvedValue({
            themes: [{ id: 'thm_1', name: 'One' }],
            themeId: 'thm_1'
        });
        commandMocks.appVrchatProfileThemeCreate.mockResolvedValue({
            status: 200,
            data: JSON.stringify({
                id: 'thm_2',
                name: 'New theme',
                buttonColor: '064b5c',
                iconColor: '6ae3f9',
                subtextColor: 'a9a9a9'
            })
        });
        commandMocks.appVrchatProfileThemeUpdate.mockResolvedValue({
            status: 200,
            data: '"ok"'
        });
        commandMocks.appVrchatProfileThemeDelete.mockResolvedValue({
            status: 200,
            data: '"ok"'
        });
    });

    afterEach(() => {
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
    });

    it('reads the catalog on the main session', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        const catalog = await fetchProfileThemeCatalog();

        expect(commandMocks.appVrchatProfileThemesGet).toHaveBeenCalledWith(
            null
        );
        expect(catalog.selectedThemeId).toBe('thm_1');
        expect(catalog.themes).toHaveLength(1);
    });

    it('reads the catalog as the focused account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeSessionStateStore.getState().setRuntimeSessionState({
            activeAccountUserId: 'usr_self',
            onlineAccountIds: ['usr_self', 'usr_other'],
            source: 'command'
        });
        focusOwnerScopeAccount('usr_other');

        await fetchProfileThemeCatalog();

        expect(commandMocks.appVrchatProfileThemesGet).toHaveBeenCalledWith(
            'usr_other'
        );
    });

    it('creates a theme with the default colors and returns the new entry', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        const theme = await createProfileTheme('New theme');

        expect(commandMocks.appVrchatProfileThemeCreate).toHaveBeenCalledWith(
            {
                name: 'New theme',
                buttonColor: '064b5c',
                iconColor: '6ae3f9',
                subtextColor: 'a9a9a9'
            },
            null
        );
        expect(theme).toEqual({
            id: 'thm_2',
            name: 'New theme',
            buttonColor: '064b5c',
            iconColor: '6ae3f9',
            subtextColor: 'a9a9a9'
        });
    });

    it('rejects an invalid name before touching the command', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        await expect(createProfileTheme('x'.repeat(13))).rejects.toThrow(
            ProfileThemeValidationError
        );
        expect(commandMocks.appVrchatProfileThemeCreate).not.toHaveBeenCalled();
    });

    it('updates a theme with themeId and params', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        const theme = await updateProfileTheme('thm_1', DRAFT);

        expect(commandMocks.appVrchatProfileThemeUpdate).toHaveBeenCalledWith(
            {
                themeId: 'thm_1',
                params: DRAFT
            },
            null
        );
        expect(theme).toEqual({ id: 'thm_1', ...DRAFT });
    });

    it('accepts a plain-text ok body on update', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        commandMocks.appVrchatProfileThemeUpdate.mockResolvedValue({
            status: 200,
            data: 'ok'
        });

        await expect(updateProfileTheme('thm_1', DRAFT)).resolves.toEqual({
            id: 'thm_1',
            ...DRAFT
        });
    });

    it('rejects an invalid color before touching the command', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        await expect(
            updateProfileTheme('thm_1', { ...DRAFT, iconColor: 'nope' })
        ).rejects.toThrow(ProfileThemeValidationError);
        expect(commandMocks.appVrchatProfileThemeUpdate).not.toHaveBeenCalled();
    });

    it('deletes a theme by id', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        await deleteProfileTheme('thm_1');

        expect(commandMocks.appVrchatProfileThemeDelete).toHaveBeenCalledWith(
            'thm_1',
            null
        );
    });

    it('writes as the focused account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeSessionStateStore.getState().setRuntimeSessionState({
            activeAccountUserId: 'usr_self',
            onlineAccountIds: ['usr_self', 'usr_other'],
            source: 'command'
        });
        focusOwnerScopeAccount('usr_other');

        await deleteProfileTheme('thm_1');

        expect(commandMocks.appVrchatProfileThemeDelete).toHaveBeenCalledWith(
            'thm_1',
            'usr_other'
        );
    });

    it('never writes while the aggregate view is locked', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        await expect(createProfileTheme('New theme')).rejects.toThrow(
            'accounts.aggregate.actions_locked'
        );
        await expect(updateProfileTheme('thm_1', DRAFT)).rejects.toThrow(
            'accounts.aggregate.actions_locked'
        );
        await expect(deleteProfileTheme('thm_1')).rejects.toThrow(
            'accounts.aggregate.actions_locked'
        );
        expect(commandMocks.appVrchatProfileThemeCreate).not.toHaveBeenCalled();
        expect(commandMocks.appVrchatProfileThemeUpdate).not.toHaveBeenCalled();
        expect(commandMocks.appVrchatProfileThemeDelete).not.toHaveBeenCalled();
    });

    it('surfaces the backend error text', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        commandMocks.appVrchatProfileThemeUpdate.mockResolvedValue({
            status: 400,
            data: JSON.stringify({
                error: { message: 'theme name is too long' }
            })
        });

        await expect(updateProfileTheme('thm_1', DRAFT)).rejects.toThrow(
            'theme name is too long'
        );
    });

    it('fails when the create response has no id', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        commandMocks.appVrchatProfileThemeCreate.mockResolvedValue({
            status: 200,
            data: JSON.stringify({ name: 'No id' })
        });

        await expect(createProfileTheme('New theme')).rejects.toThrow(
            'Profile theme create response is missing an id.'
        );
    });
});
