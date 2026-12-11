// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    getString: vi.fn(),
    setString: vi.fn()
}));

vi.mock('@tauri-apps/plugin-fs', () => ({
    BaseDirectory: { AppCache: 1 },
    mkdir: vi.fn().mockResolvedValue(undefined),
    readTextFile: vi.fn().mockRejectedValue(new Error('missing')),
    writeTextFile: vi.fn().mockResolvedValue(undefined)
}));

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getString: mocks.getString,
        setString: mocks.setString
    }
}));

import { useNavigationCacheStore } from '@/state/navigationCacheStore';

import { parseToolsCategoryCollapsed } from './toolsPageHelpers';
import { useToolsCategoryCollapsedState } from './useToolsCategoryCollapsedState';

describe('parseToolsCategoryCollapsed', () => {
    it('keeps boolean entries and drops everything else', () => {
        expect(
            parseToolsCategoryCollapsed('{"image":true,"data":false,"x":1}')
        ).toEqual({ image: true, data: false });
        expect(parseToolsCategoryCollapsed('not json')).toEqual({});
        expect(parseToolsCategoryCollapsed(null)).toEqual({});
    });
});

describe('useToolsCategoryCollapsedState', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.getString.mockResolvedValue('{}');
        mocks.setString.mockResolvedValue(null);
        useNavigationCacheStore.setState({
            settingsCards: {},
            hydrated: true
        });
    });

    afterEach(cleanup);

    it('applies the stored collapsed categories to the tool sections', async () => {
        mocks.getString.mockResolvedValue('{"image":true}');

        renderHook(() => useToolsCategoryCollapsedState());

        await waitFor(() =>
            expect(
                useNavigationCacheStore.getState().settingsCards[
                    'tools-section-image'
                ]
            ).toBe(false)
        );
        expect(mocks.getString).toHaveBeenCalledWith(
            'VRCX_toolsCategoryCollapsed',
            '{}'
        );
    });

    it('writes the collapsed state back to config when a category is toggled', async () => {
        renderHook(() => useToolsCategoryCollapsedState());
        await waitFor(() => expect(mocks.getString).toHaveBeenCalled());
        await act(async () => {});

        act(() => {
            useNavigationCacheStore
                .getState()
                .setSettingsCardOpen('tools-section-image', false);
        });

        await waitFor(() => expect(mocks.setString).toHaveBeenCalled());
        const [key, value] = mocks.setString.mock.calls.at(-1) ?? [];
        expect(key).toBe('VRCX_toolsCategoryCollapsed');
        expect(JSON.parse(String(value))).toMatchObject({ image: true });
    });
});
