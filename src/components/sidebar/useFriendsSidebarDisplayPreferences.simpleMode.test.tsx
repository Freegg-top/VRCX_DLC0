// @vitest-environment jsdom

import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';

import {
    DEFAULT_PREFERENCES,
    usePreferencesStore
} from '@/state/preferencesStore';

import { useFriendsSidebarDisplayPreferences } from './useFriendsSidebarDisplayPreferences';

function hydrate(overrides: Record<string, unknown>) {
    usePreferencesStore
        .getState()
        .hydratePreferences({ ...DEFAULT_PREFERENCES, ...overrides });
}

beforeEach(() => {
    hydrate({
        showSidebarAvatarFrame: true,
        showSidebarNameplate: true
    });
});

describe('useFriendsSidebarDisplayPreferences simple mode', () => {
    it('keeps the sidebar decorations in full mode', () => {
        const { result } = renderHook(() =>
            useFriendsSidebarDisplayPreferences()
        );

        expect(result.current.simpleMode).toBe(false);
        expect(result.current.showSidebarAvatarFrame).toBe(true);
        expect(result.current.showSidebarNameplate).toBe(true);
    });

    it('overrides the decorations off in simple mode without touching the saved preferences', () => {
        hydrate({
            simpleMode: true,
            showSidebarAvatarFrame: true,
            showSidebarNameplate: true
        });

        const { result } = renderHook(() =>
            useFriendsSidebarDisplayPreferences()
        );

        expect(result.current.simpleMode).toBe(true);
        expect(result.current.showSidebarAvatarFrame).toBe(false);
        expect(result.current.showSidebarNameplate).toBe(false);
        // 用户保存的装扮开关原样保留（只在模式生效时被覆盖）。
        expect(usePreferencesStore.getState().showSidebarAvatarFrame).toBe(
            true
        );
        expect(usePreferencesStore.getState().showSidebarNameplate).toBe(true);
    });
});
