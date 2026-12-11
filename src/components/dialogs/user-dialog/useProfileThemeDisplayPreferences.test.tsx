// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    getBool: vi.fn(),
    setBool: vi.fn(),
    getFloat: vi.fn(),
    setFloat: vi.fn()
}));

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getBool: mocks.getBool,
        setBool: mocks.setBool,
        getFloat: mocks.getFloat,
        setFloat: mocks.setFloat
    }
}));

import { useProfileThemeDisplayPreferences } from './useProfileThemeDisplayPreferences';

describe('useProfileThemeDisplayPreferences', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.getBool.mockResolvedValue(true);
        mocks.getFloat.mockResolvedValue(0.5);
        mocks.setBool.mockResolvedValue(null);
        mocks.setFloat.mockResolvedValue(null);
    });

    afterEach(cleanup);

    it('reads both machine-level keys with the legacy defaults', async () => {
        const { result } = renderHook(() =>
            useProfileThemeDisplayPreferences()
        );

        await waitFor(() => expect(result.current.backgroundOpacity).toBe(0.5));
        expect(mocks.getBool).toHaveBeenCalledWith(
            'VRCX_displayVRCProfileThemes',
            true
        );
        expect(mocks.getFloat).toHaveBeenCalledWith(
            'VRCX_profileBackgroundOpacity',
            0.5
        );
        expect(result.current.displayThemes).toBe(true);
    });

    it('writes changes back to config', async () => {
        const { result } = renderHook(() =>
            useProfileThemeDisplayPreferences()
        );
        await waitFor(() => expect(mocks.getFloat).toHaveBeenCalled());

        act(() => {
            result.current.setDisplayThemes(false);
            result.current.setBackgroundOpacity(0.8);
        });

        expect(result.current.displayThemes).toBe(false);
        expect(result.current.backgroundOpacity).toBe(0.8);
        expect(mocks.setBool).toHaveBeenCalledWith(
            'VRCX_displayVRCProfileThemes',
            false
        );
        expect(mocks.setFloat).toHaveBeenCalledWith(
            'VRCX_profileBackgroundOpacity',
            0.8
        );
    });

    it('follows preference changes published by other components', async () => {
        const { result } = renderHook(() =>
            useProfileThemeDisplayPreferences()
        );
        await waitFor(() => expect(mocks.getFloat).toHaveBeenCalled());

        act(() => {
            window.dispatchEvent(
                new CustomEvent('vrcx:preference-changed', {
                    detail: {
                        key: 'VRCX_profileBackgroundOpacity',
                        normalizedKey: 'profileBackgroundOpacity',
                        value: 0.2
                    }
                })
            );
        });

        expect(result.current.backgroundOpacity).toBe(0.2);
    });
});
