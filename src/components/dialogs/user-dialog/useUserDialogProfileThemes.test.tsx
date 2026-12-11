// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    fetchProfileThemeCatalog: vi.fn(),
    createProfileTheme: vi.fn(),
    updateProfileTheme: vi.fn(),
    deleteProfileTheme: vi.fn(),
    toastAdd: vi.fn()
}));

vi.mock('./profileThemeService', () => ({
    fetchProfileThemeCatalog: mocks.fetchProfileThemeCatalog,
    createProfileTheme: mocks.createProfileTheme,
    updateProfileTheme: mocks.updateProfileTheme,
    deleteProfileTheme: mocks.deleteProfileTheme
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: mocks.toastAdd }
}));

import {
    PROFILE_THEME_SAVE_DEBOUNCE_MS,
    useUserDialogProfileThemes
} from './useUserDialogProfileThemes';

const CATALOG = {
    themes: [
        {
            id: 'thm_1',
            name: 'One',
            buttonColor: '064b5c',
            iconColor: '6ae3f9',
            subtextColor: 'a9a9a9'
        },
        {
            id: 'thm_2',
            name: 'Two',
            buttonColor: '111111',
            iconColor: '222222',
            subtextColor: '333333'
        }
    ],
    selectedThemeId: 'thm_1',
    colors: {
        name: 'One',
        buttonColor: '064b5c',
        iconColor: '6ae3f9',
        subtextColor: 'a9a9a9'
    }
};

describe('useUserDialogProfileThemes', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        mocks.fetchProfileThemeCatalog.mockResolvedValue(CATALOG);
        mocks.updateProfileTheme.mockImplementation(
            async (themeId: string, draft: unknown) => ({
                id: themeId,
                ...(draft as Record<string, string>)
            })
        );
    });

    afterEach(cleanup);

    it('loads the catalog and highlights the current theme', async () => {
        const { result } = renderHook(() => useUserDialogProfileThemes());

        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.themes.map((theme) => theme.id)).toEqual([
            'thm_1',
            'thm_2'
        ]);
        expect(result.current.selectedThemeId).toBe('thm_1');
        expect(result.current.draft).toEqual(CATALOG.colors);
    });

    it('fills the draft from the selected theme without saving', async () => {
        const { result } = renderHook(() => useUserDialogProfileThemes());
        await waitFor(() => expect(result.current.loading).toBe(false));

        act(() => {
            result.current.selectTheme('thm_2');
        });

        expect(result.current.selectedThemeId).toBe('thm_2');
        expect(result.current.draft).toEqual({
            name: 'Two',
            buttonColor: '111111',
            iconColor: '222222',
            subtextColor: '333333'
        });
        expect(mocks.updateProfileTheme).not.toHaveBeenCalled();
    });

    it('debounces draft edits into one update and syncs the list name', async () => {
        const { result } = renderHook(() => useUserDialogProfileThemes());
        await waitFor(() => expect(result.current.loading).toBe(false));

        act(() => {
            result.current.updateDraft({ name: 'Renamed' });
            result.current.updateDraft({ iconColor: '#445566' });
        });

        expect(result.current.draft).toEqual({
            name: 'Renamed',
            buttonColor: '064b5c',
            iconColor: '#445566',
            subtextColor: 'a9a9a9'
        });
        expect(result.current.themes[0].name).toBe('Renamed');
        expect(mocks.updateProfileTheme).not.toHaveBeenCalled();

        await waitFor(
            () => expect(mocks.updateProfileTheme).toHaveBeenCalledTimes(1),
            { timeout: PROFILE_THEME_SAVE_DEBOUNCE_MS * 4 }
        );
        expect(mocks.updateProfileTheme).toHaveBeenCalledWith('thm_1', {
            name: 'Renamed',
            buttonColor: '064b5c',
            iconColor: '#445566',
            subtextColor: 'a9a9a9'
        });
    });

    it('appends and selects a created theme', async () => {
        mocks.createProfileTheme.mockResolvedValue({
            id: 'thm_3',
            name: 'New theme',
            buttonColor: '064b5c',
            iconColor: '6ae3f9',
            subtextColor: 'a9a9a9'
        });
        const { result } = renderHook(() => useUserDialogProfileThemes());
        await waitFor(() => expect(result.current.loading).toBe(false));

        await act(async () => {
            await result.current.createTheme('New theme');
        });

        expect(mocks.createProfileTheme).toHaveBeenCalledWith('New theme');
        expect(result.current.themes.map((theme) => theme.id)).toEqual([
            'thm_1',
            'thm_2',
            'thm_3'
        ]);
        expect(result.current.selectedThemeId).toBe('thm_3');
        expect(result.current.draft.name).toBe('New theme');
    });

    it('removes the deleted theme and falls back to the last one', async () => {
        mocks.deleteProfileTheme.mockResolvedValue(undefined);
        const { result } = renderHook(() => useUserDialogProfileThemes());
        await waitFor(() => expect(result.current.loading).toBe(false));

        await act(async () => {
            await result.current.deleteTheme();
        });

        expect(mocks.deleteProfileTheme).toHaveBeenCalledWith('thm_1');
        expect(result.current.themes.map((theme) => theme.id)).toEqual([
            'thm_2'
        ]);
        expect(result.current.selectedThemeId).toBe('thm_2');
        expect(result.current.draft.name).toBe('Two');
    });

    it('clears the selection when the last theme is deleted', async () => {
        mocks.fetchProfileThemeCatalog.mockResolvedValue({
            ...CATALOG,
            themes: [CATALOG.themes[0]]
        });
        mocks.deleteProfileTheme.mockResolvedValue(undefined);
        const { result } = renderHook(() => useUserDialogProfileThemes());
        await waitFor(() => expect(result.current.loading).toBe(false));

        await act(async () => {
            await result.current.deleteTheme();
        });

        expect(result.current.themes).toEqual([]);
        expect(result.current.selectedThemeId).toBe('');
        expect(result.current.draft).toEqual({
            name: '',
            buttonColor: '',
            iconColor: '',
            subtextColor: ''
        });
    });

    it('reports backend errors as toasts', async () => {
        mocks.deleteProfileTheme.mockRejectedValue(
            new Error('theme is in use')
        );
        const { result } = renderHook(() => useUserDialogProfileThemes());
        await waitFor(() => expect(result.current.loading).toBe(false));

        await act(async () => {
            await result.current.deleteTheme();
        });

        expect(mocks.toastAdd).toHaveBeenCalledWith({
            type: 'error',
            title: 'theme is in use'
        });
        expect(result.current.selectedThemeId).toBe('thm_1');
    });
});
