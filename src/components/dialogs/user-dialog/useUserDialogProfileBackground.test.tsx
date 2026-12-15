// @vitest-environment jsdom

import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { profileBackgroundAssetUrl } from '@/shared/constants/profileBackgrounds';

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

import { useUserDialogProfileBackground } from './useUserDialogProfileBackground';

afterEach(cleanup);

describe('useUserDialogProfileBackground', () => {
    const textureProfile = {
        backgroundType: 'texture',
        backgroundTextureId: 'grid'
    };

    beforeEach(() => {
        vi.clearAllMocks();
        mocks.getBool.mockResolvedValue(true);
        mocks.setBool.mockResolvedValue(null);
        mocks.getFloat.mockResolvedValue(0.5);
        mocks.setFloat.mockResolvedValue(null);
    });

    it('renders no page background while the switch is off', () => {
        const { result } = renderHook(() =>
            useUserDialogProfileBackground(textureProfile, false)
        );

        expect(result.current).toBeUndefined();
    });

    it('resolves the page background while the switch is on', async () => {
        const { result } = renderHook(() =>
            useUserDialogProfileBackground(textureProfile, true)
        );

        await waitFor(() => expect(mocks.getFloat).toHaveBeenCalled());
        expect(result.current?.backgroundImage).toContain(
            `${profileBackgroundAssetUrl}BG_Grid.png`
        );
    });

    it('drops the overlay layer when the opacity is maxed out', async () => {
        mocks.getFloat.mockResolvedValue(1);
        const { result } = renderHook(() =>
            useUserDialogProfileBackground(textureProfile, true)
        );

        await waitFor(() =>
            expect(result.current?.backgroundImage).toBe(
                `url("${profileBackgroundAssetUrl}BG_Grid.png")`
            )
        );
    });

    it('renders no page background for a profile without a decoration background', () => {
        const { result } = renderHook(() =>
            useUserDialogProfileBackground({ id: 'usr_test' }, true)
        );

        expect(result.current).toBeUndefined();
    });
});
