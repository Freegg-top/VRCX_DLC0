// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

import { useConfigBoolPreference } from './useConfigPreference';

describe('useConfigBoolPreference', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.getBool.mockResolvedValue(false);
        mocks.setBool.mockResolvedValue(null);
    });

    afterEach(cleanup);

    it('loads the stored value and writes changes back to config', async () => {
        mocks.getBool.mockResolvedValue(true);
        const { result } = renderHook(() =>
            useConfigBoolPreference(
                'VRCX_showConfirmationOnSwitchAvatar',
                false
            )
        );

        await waitFor(() => expect(result.current[0]).toBe(true));
        expect(mocks.getBool).toHaveBeenCalledWith(
            'VRCX_showConfirmationOnSwitchAvatar',
            false
        );

        act(() => {
            result.current[1](false);
        });

        expect(result.current[0]).toBe(false);
        expect(mocks.setBool).toHaveBeenCalledWith(
            'VRCX_showConfirmationOnSwitchAvatar',
            false
        );
    });

    it('follows preference changes published by other components', async () => {
        const { result } = renderHook(() =>
            useConfigBoolPreference('VRCX_isClosedInstancesVisible', true)
        );

        await waitFor(() => expect(mocks.getBool).toHaveBeenCalled());

        act(() => {
            window.dispatchEvent(
                new CustomEvent('vrcx:preference-changed', {
                    detail: {
                        key: 'VRCX_isClosedInstancesVisible',
                        normalizedKey: 'isClosedInstancesVisible',
                        value: false
                    }
                })
            );
        });

        expect(result.current[0]).toBe(false);
    });
});
