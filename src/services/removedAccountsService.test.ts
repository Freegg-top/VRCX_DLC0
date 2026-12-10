import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    getString: vi.fn(),
    setString: vi.fn()
}));

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getString: mocks.getString,
        setString: mocks.setString
    }
}));

import {
    isAccountRemoved,
    markAccountRemoved,
    readRemovedAccountIds,
    restoreRemovedAccount,
    sanitizeRemovedAccountIds
} from './removedAccountsService';

/** 配置仓库的内存镜像：写入后立刻可读。 */
const configValues = new Map<string, string>();

describe('removedAccountsService', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        configValues.clear();
        mocks.getString.mockImplementation(
            async (key: string, fallback: string | null = null) =>
                configValues.has(key) ? configValues.get(key)! : fallback
        );
        mocks.setString.mockImplementation(
            async (key: string, value: string) => {
                configValues.set(key, value);
                return null;
            }
        );
    });

    it('sanitizes dirty lists', () => {
        // 非数组 / 空白 / 重复 / 非字符串一律剔除；坏 JSON 按空名单处理。
        expect(sanitizeRemovedAccountIds(null)).toEqual([]);
        expect(sanitizeRemovedAccountIds('not json')).toEqual([]);
        expect(sanitizeRemovedAccountIds({ usr_a: true })).toEqual([]);
        expect(
            sanitizeRemovedAccountIds([' usr_a ', '', 'usr_a', 42, 'usr_b'])
        ).toEqual(['usr_a', 'usr_b']);
    });

    it('reads an empty list when the config key is missing', async () => {
        await expect(readRemovedAccountIds()).resolves.toEqual([]);
        await expect(isAccountRemoved('usr_a')).resolves.toBe(false);
    });

    it('marks an account as removed and reads it back', async () => {
        await markAccountRemoved(' usr_a ');

        expect(configValues.get('removedAccounts')).toBe('["usr_a"]');
        await expect(readRemovedAccountIds()).resolves.toEqual(['usr_a']);
        await expect(isAccountRemoved('usr_a')).resolves.toBe(true);
    });

    it('keeps the list stable when marking twice', async () => {
        await markAccountRemoved('usr_a');
        await markAccountRemoved('usr_a');

        expect(mocks.setString).toHaveBeenCalledTimes(1);
        await expect(readRemovedAccountIds()).resolves.toEqual(['usr_a']);
    });

    it('restores a removed account and skips writes for unknown ids', async () => {
        configValues.set('removedAccounts', '["usr_a","usr_b"]');

        await restoreRemovedAccount('usr_a');
        expect(configValues.get('removedAccounts')).toBe('["usr_b"]');
        await expect(isAccountRemoved('usr_a')).resolves.toBe(false);

        mocks.setString.mockClear();
        await restoreRemovedAccount('usr_ghost');
        expect(mocks.setString).not.toHaveBeenCalled();
    });
});
