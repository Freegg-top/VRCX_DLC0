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
    loadUpdateSourceSpeed,
    normalizeUpdateSourceSpeed,
    saveUpdateSourceSpeed,
    updateSourceSpeedConfigKey
} from './sourceSpeed';

beforeEach(() => {
    mocks.getString.mockReset();
    mocks.setString.mockReset();
    mocks.publishPreferenceChanged.mockReset();
    mocks.setString.mockResolvedValue(null);
});

describe('updateSourceSpeedConfigKey', () => {
    it('keeps one config key per source', () => {
        expect(updateSourceSpeedConfigKey('s3')).toBe('updateSourceSpeed_s3');
        expect(updateSourceSpeedConfigKey('github')).toBe(
            'updateSourceSpeed_github'
        );
    });
});

describe('normalizeUpdateSourceSpeed', () => {
    it('only accepts positive finite speeds', () => {
        expect(normalizeUpdateSourceSpeed('1048576')).toBe(1048576);
        expect(normalizeUpdateSourceSpeed(' 512.5 ')).toBe(512.5);
        expect(normalizeUpdateSourceSpeed(1024)).toBe(1024);
        expect(normalizeUpdateSourceSpeed('')).toBeNull();
        expect(normalizeUpdateSourceSpeed('s3')).toBeNull();
        expect(normalizeUpdateSourceSpeed('0')).toBeNull();
        expect(normalizeUpdateSourceSpeed('-5')).toBeNull();
        expect(normalizeUpdateSourceSpeed(null)).toBeNull();
    });
});

describe('loadUpdateSourceSpeed', () => {
    it('reads the stored speed of the source', async () => {
        mocks.getString.mockImplementation(async (key: string) =>
            key === 'updateSourceSpeed_github' ? '2048' : ''
        );

        await expect(loadUpdateSourceSpeed('github')).resolves.toBe(2048);
        await expect(loadUpdateSourceSpeed('s3')).resolves.toBeNull();
    });

    it('has no speed when the config read fails', async () => {
        mocks.getString.mockRejectedValue(new Error('db down'));

        await expect(loadUpdateSourceSpeed('s3')).resolves.toBeNull();
    });
});

describe('saveUpdateSourceSpeed', () => {
    it('writes the speed before broadcasting it', async () => {
        const order: string[] = [];
        mocks.setString.mockImplementation(async () => {
            order.push('write');
            return null;
        });
        mocks.publishPreferenceChanged.mockImplementation(() => {
            order.push('publish');
        });

        await saveUpdateSourceSpeed('s3', 1048576.4);

        expect(order).toEqual(['write', 'publish']);
        expect(mocks.setString).toHaveBeenCalledWith(
            'updateSourceSpeed_s3',
            '1048576'
        );
        expect(mocks.publishPreferenceChanged).toHaveBeenCalledWith(
            'updateSourceSpeed_s3',
            1048576.4
        );
    });

    it('never stores an unusable speed', async () => {
        await saveUpdateSourceSpeed('s3', 0);
        await saveUpdateSourceSpeed('s3', Number.NaN);

        expect(mocks.setString).not.toHaveBeenCalled();
        expect(mocks.publishPreferenceChanged).not.toHaveBeenCalled();
    });
});
