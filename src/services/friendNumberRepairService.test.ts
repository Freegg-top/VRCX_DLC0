import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    commands: {} as Record<string, unknown>,
    repair: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: mocks.commands
}));

import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import {
    FriendNumberRepairError,
    normalizeFriendNumberRepairResult,
    repairFriendNumbers
} from './friendNumberRepairService';

const RESULT = {
    total: 120,
    renumbered: 37,
    // 故意和 renumbered 不同：命中官方好友序的行数 ≠ 真正被改号的行数。
    changed: 21,
    appended: 2,
    orderedCount: 118
};

describe('repairFriendNumbers', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.commands.appFriendNumbersRepair = mocks.repair;
        seedOwnerScopeAccounts(['usr_self']);
    });

    afterEach(() => {
        delete mocks.commands.appFriendNumbersRepair;
        resetOwnerScopeStores();
    });

    it('calls the command with the acting account and returns the result', async () => {
        mocks.repair.mockResolvedValue(RESULT);

        await expect(repairFriendNumbers('usr_self')).resolves.toEqual(RESULT);
        expect(mocks.repair).toHaveBeenCalledWith('usr_self');
    });

    it('trims the acting account id', async () => {
        mocks.repair.mockResolvedValue(RESULT);

        await repairFriendNumbers('  usr_self  ');

        expect(mocks.repair).toHaveBeenCalledWith('usr_self');
    });

    it('runs for a focused account in multi-account mode', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        mocks.repair.mockResolvedValue(RESULT);

        await expect(repairFriendNumbers('usr_other')).resolves.toEqual(RESULT);
        expect(mocks.repair).toHaveBeenCalledWith('usr_other');
    });

    it('refuses to run in the aggregate view', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        await expect(repairFriendNumbers('usr_self')).rejects.toThrow(
            'accounts.aggregate.actions_locked'
        );
        expect(mocks.repair).not.toHaveBeenCalled();
    });

    it('rejects an empty acting account id', async () => {
        await expect(repairFriendNumbers('   ')).rejects.toMatchObject({
            reason: 'no_account'
        });
        expect(mocks.repair).not.toHaveBeenCalled();
    });

    it('reports a missing command instead of crashing', async () => {
        delete mocks.commands.appFriendNumbersRepair;

        await expect(repairFriendNumbers('usr_self')).rejects.toMatchObject({
            name: 'FriendNumberRepairError',
            reason: 'command_unavailable'
        });
    });

    it('rejects a malformed command result', async () => {
        mocks.repair.mockResolvedValue(null);

        await expect(repairFriendNumbers('usr_self')).rejects.toBeInstanceOf(
            FriendNumberRepairError
        );
    });

    it('propagates backend failures', async () => {
        const failure = new Error('credentials expired');
        mocks.repair.mockRejectedValue(failure);

        await expect(repairFriendNumbers('usr_self')).rejects.toBe(failure);
    });

    it('normalizes a missing changed count to 0', async () => {
        // 旧返回体没有 changed：归一到 0，绝不拿 renumbered 顶替。
        mocks.repair.mockResolvedValue({
            total: 9,
            renumbered: 9,
            appended: 0,
            orderedCount: 9
        });

        await expect(repairFriendNumbers('usr_self')).resolves.toEqual({
            total: 9,
            renumbered: 9,
            changed: 0,
            appended: 0,
            orderedCount: 9
        });
    });
});

describe('normalizeFriendNumberRepairResult', () => {
    it('keeps non-negative integer counts', () => {
        expect(
            normalizeFriendNumberRepairResult({
                total: 12.9,
                renumbered: -3,
                changed: 7.8,
                appended: '4',
                orderedCount: Number.NaN
            })
        ).toEqual({
            total: 12,
            renumbered: 0,
            changed: 7,
            appended: 4,
            orderedCount: 0
        });
    });

    it('rejects values that are not a result object', () => {
        expect(() => normalizeFriendNumberRepairResult(null)).toThrow(
            FriendNumberRepairError
        );
        expect(() => normalizeFriendNumberRepairResult('done')).toThrow(
            FriendNumberRepairError
        );
    });
});
