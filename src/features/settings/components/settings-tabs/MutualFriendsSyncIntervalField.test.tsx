// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    setInt: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appLanguageChanged: vi.fn(),
        appRestartApplication: vi.fn(),
        appSetStartup: vi.fn(),
        appFeedPersistenceSetDisabled: vi.fn(),
        appGameLogPersistenceSetDisabled: vi.fn()
    }
}));

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getRawValue: vi.fn(),
        getBool: vi.fn(),
        getString: vi.fn(),
        getInt: vi.fn(),
        getArray: vi.fn(),
        getObject: vi.fn(),
        setBool: vi.fn(),
        setString: vi.fn(),
        setInt: mocks.setInt,
        setArray: vi.fn(),
        setMany: vi.fn(),
        setObject: vi.fn(),
        applyServerEntry: vi.fn()
    }
}));

vi.mock('@/repositories/storageRepository', () => ({
    default: {
        getString: vi.fn(),
        setString: vi.fn()
    }
}));

// 只把真实写入逻辑透传进来，避免把整个偏好服务桶（快照加载器等）拉进这个用例。
vi.mock('@/services/preferencesService', async () => {
    const actual =
        await import('@/services/preferences/preferenceGenericSetters');
    return { setIntConfigPreference: actual.setIntConfigPreference };
});

import { ConfigKeys } from '@/repositories/configKeys';
import {
    DEFAULT_PREFERENCES,
    normalizeMutualSyncIntervalMinutes,
    usePreferencesStore
} from '@/state/preferencesStore';

import { MutualFriendsSyncIntervalField } from './MutualFriendsSyncIntervalField';

const LABEL_KEY = 'settings.social.mutual_friends.sync_interval';
const HELP_KEY = 'settings.social.mutual_friends.sync_interval_help';
const DISABLED_KEY = 'settings.social.mutual_friends.sync_disabled';

async function commitInput(value: string) {
    const input = screen.getByLabelText(LABEL_KEY);
    await userEvent.clear(input);
    if (value) {
        await userEvent.type(input, value);
    }
    await userEvent.tab();
}

describe('mutual friends sync interval setting', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.setInt.mockResolvedValue(null);
        usePreferencesStore.getState().hydratePreferences(DEFAULT_PREFERENCES);
    });

    afterEach(() => {
        cleanup();
    });

    it('defaults to 5 minutes when the config key is absent', () => {
        expect(ConfigKeys.mutualSyncIntervalMinutes).toEqual({
            type: 'int',
            default: 5
        });
        expect(DEFAULT_PREFERENCES.mutualSyncIntervalMinutes).toBe(5);
        expect(normalizeMutualSyncIntervalMinutes(undefined)).toBe(5);

        // 键不存在时（空快照）依然回落到 5。
        usePreferencesStore.getState().hydratePreferences({});
        expect(usePreferencesStore.getState().mutualSyncIntervalMinutes).toBe(
            5
        );

        render(<MutualFriendsSyncIntervalField />);

        expect(
            (screen.getByLabelText(LABEL_KEY) as HTMLInputElement).value
        ).toBe('5');
        expect(screen.getByText(HELP_KEY)).toBeTruthy();
        expect(screen.queryByText(DISABLED_KEY)).toBeNull();
    });

    it('persists 0 and shows the disabled hint', async () => {
        render(<MutualFriendsSyncIntervalField />);

        await commitInput('0');

        expect(mocks.setInt).toHaveBeenCalledWith(
            'mutualSyncIntervalMinutes',
            0
        );
        expect(usePreferencesStore.getState().mutualSyncIntervalMinutes).toBe(
            0
        );
        expect(screen.getByText(DISABLED_KEY)).toBeTruthy();
    });

    it('clamps out-of-range input into 0..1440', async () => {
        render(<MutualFriendsSyncIntervalField />);

        await commitInput('9999');
        expect(mocks.setInt).toHaveBeenLastCalledWith(
            'mutualSyncIntervalMinutes',
            1440
        );
        expect(usePreferencesStore.getState().mutualSyncIntervalMinutes).toBe(
            1440
        );

        await commitInput('-5');
        expect(mocks.setInt).toHaveBeenLastCalledWith(
            'mutualSyncIntervalMinutes',
            0
        );
        expect(usePreferencesStore.getState().mutualSyncIntervalMinutes).toBe(
            0
        );
    });

    it('falls back to the default when the input is cleared', async () => {
        render(<MutualFriendsSyncIntervalField />);

        await commitInput('');

        expect(mocks.setInt).toHaveBeenLastCalledWith(
            'mutualSyncIntervalMinutes',
            5
        );
        expect(usePreferencesStore.getState().mutualSyncIntervalMinutes).toBe(
            5
        );
    });
});
