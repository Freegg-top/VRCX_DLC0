// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    getString: vi.fn(),
    setString: vi.fn(),
    publishPreferenceChanged: vi.fn()
}));

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getString: mocks.getString,
        setString: mocks.setString
    }
}));

vi.mock('@/shared/events/preferenceEvents', () => ({
    onPreferenceChanged: vi.fn(() => () => undefined),
    publishPreferenceChanged: mocks.publishPreferenceChanged
}));

import {
    LEGACY_UPDATE_SOURCE_CONFIG_KEY,
    UPDATE_SOURCE_CONFIG_KEY,
    loadUpdateSource,
    normalizeUpdateSource,
    saveUpdateSource
} from './updateSource';

beforeEach(() => {
    mocks.getString.mockReset();
    mocks.setString.mockReset();
    mocks.publishPreferenceChanged.mockReset();
    mocks.setString.mockResolvedValue(undefined);
});

describe('normalizeUpdateSource', () => {
    it('only accepts github, everything else falls back to s3', () => {
        expect(normalizeUpdateSource('github')).toBe('github');
        expect(normalizeUpdateSource(' GitHub ')).toBe('github');
        expect(normalizeUpdateSource('s3')).toBe('s3');
        expect(normalizeUpdateSource('')).toBe('s3');
        expect(normalizeUpdateSource(null)).toBe('s3');
        expect(normalizeUpdateSource('https://example.test')).toBe('s3');
    });
});

describe('loadUpdateSource', () => {
    it('uses the stored value when the new key exists', async () => {
        mocks.getString.mockImplementation(async (key: string) =>
            key === UPDATE_SOURCE_CONFIG_KEY ? 'github' : ''
        );

        await expect(loadUpdateSource()).resolves.toBe('github');
        expect(mocks.setString).not.toHaveBeenCalled();
    });

    it('migrates the legacy VRCX-DLC preference once', async () => {
        mocks.getString.mockImplementation(async (key: string) =>
            key === LEGACY_UPDATE_SOURCE_CONFIG_KEY ? 'github' : ''
        );

        await expect(loadUpdateSource()).resolves.toBe('github');
        expect(mocks.setString).toHaveBeenCalledWith(
            UPDATE_SOURCE_CONFIG_KEY,
            'github'
        );
    });

    it('falls back to the default source when neither key exists', async () => {
        mocks.getString.mockResolvedValue('');

        await expect(loadUpdateSource()).resolves.toBe('s3');
        expect(mocks.setString).not.toHaveBeenCalled();
    });
});

describe('saveUpdateSource', () => {
    it('writes the config before broadcasting the change', async () => {
        const order: string[] = [];
        mocks.setString.mockImplementation(async () => {
            order.push('write');
        });
        mocks.publishPreferenceChanged.mockImplementation(() => {
            order.push('publish');
        });

        await saveUpdateSource('github');

        expect(order).toEqual(['write', 'publish']);
        expect(mocks.setString).toHaveBeenCalledWith(
            UPDATE_SOURCE_CONFIG_KEY,
            'github'
        );
    });
});
